/**
 * 健康检查与错误监控的预演（ADMIN-US-217 AC#7），Nx 目标 `rx-admin-template:monitor-drill`：
 *
 * 1. 健康检查：经网关访问函数的 `GET /health`，以及经三端静态站点的 `/collaboration-api/health`（生产的改写规则），都是 200 且
 *    数据库与 Auth 都可用；响应里不含 `.env.local` 的任何密钥原值；
 * 2. 依赖不可用：停掉连接池（数据库不可达）→ 503、数据库 unavailable、Auth 仍 ok；恢复后回到 200。停掉 Auth → 503、Auth
 *    unavailable；恢复后回到 200（只操作本栈自己的容器）；
 * 3. 人为触发命令入口的未处理错误：以迁移所有者在分支表上临时装一个触发器，让写入时抛出带分支名（一个邮箱）、6 位数字与令牌形状
 *    字符串的异常；以真实会话发一条登记分支的命令 → 500 `internal`；错误经 HTTP 上报器进入收集器（`.state/monitor/errors.jsonl`），同时写
 *    函数日志（`AIAO_ERROR <JSON>`，`@aiao/error-reporting` 的控制台行标签）。断言收集器与日志里有这次错误、发布 ID 与请求路径正确，
 *    且都不含 access token、验证码、那个邮箱与任何密钥原值；最后删掉触发器。
 * 4. 成员与邀请命令的错误（ADMIN-US-290 阶段 M：邀请与拒绝不再经命令入口，由浏览器经 PostgREST 直接调平台的 `rx_team_*` RPC）：以迁移
 *    所有者在平台的邀请表上临时装一个触发器，写入时抛出不带任何业务内容的异常；以真实会话经 PostgREST 发一份邀请（请求体带受邀邮箱）、
 *    再以受邀人的会话拒绝一份真实的待接受邀请（请求体带明文邀请令牌，ADMIN-US-245 AC#17）→ 各是确定失败（400，SQLSTATE `P0001`，应用
 *    按 `failed` 照实显示、不当成可能已生效）。断言数据库与 PostgREST 这段时间的日志里有这两次错误，且不含 access token、受邀邮箱、明文
 *    邀请令牌与它的摘要和任何密钥原值；最后删掉触发器。
 * 结果写到 `.state/acceptance/monitor-<时刻>.json`：只有判定、本机的元数据与按固定词表归一的摘要（`lib/monitor-report.mjs`），
 * 网络上读回的响应正文只在内存里用来算判定，不原样落盘。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { command, signIn } from './lib/clients.mjs';
import { loadEnv, ownerDatabaseUrl, secretNames } from './lib/env.mjs';
import { monitorReport } from './lib/monitor-report.mjs';
import { composeProject, deployedWorkspace, frameworks, local, ownerEmail, siteRoot, stateRoot } from './lib/paths.mjs';
import { compose, request, run, waitFor } from './lib/process.mjs';
import { linkedRelease } from './lib/releases.mjs';
import { functionHealth } from './lib/stack.mjs';

/** 函数日志里错误报告那一行的标签：`@aiao/error-reporting` 的 `consoleTag`（本脚本不经工作区链接导入包，这里按值对照）。 */
const consoleTag = 'AIAO_ERROR';
/** 平台邀请表上演练触发器抛出的异常消息：不带任何业务内容（数据库会把错误消息写进日志）。 */
const memberFault = 'monitor drill member fault';

/** 以某个账号经本地预演栈的 PostgREST 调一个平台 RPC（公开 key 加账号本人的令牌，与浏览器同一条路径），返回状态与正文。 */
async function restRpc(secrets, token, fn, args) {
  const response = await request(`${local.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: secrets.ANON_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(args)
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
/** 本栈一个容器从 `since` 起的日志（标准输出与标准错误合在一起）。 */
const containerLogs = (service, since) =>
  run('docker', ['logs', '--since', since.toISOString(), `${composeProject}-${service}-1`], {
    capture: true,
    quiet: true,
    combined: true
  });

/** 在一段文本里找出出现过的敏感值（只返回名字）。 */
const leaked = (text, values) =>
  Object.entries(values)
    .filter(([, value]) => value && text.includes(value))
    .map(([name]) => name);

async function waitHealth(expected) {
  return waitFor(
    `健康检查变为 ${expected}`,
    async () => {
      const health = await functionHealth();
      return health.status === expected ? health : undefined;
    },
    { timeoutMs: 60_000, intervalMs: 1000 }
  );
}
/** 停掉本栈的一个服务，取一次健康检查，再恢复并等健康检查回到 200。 */
async function outage(secrets, release, service) {
  await compose(['stop', service], { secrets, release, quiet: true });
  try {
    return await waitHealth(503);
  } finally {
    await compose(['start', service], { secrets, release, quiet: true });
    await waitHealth(200);
  }
}

async function main() {
  const secrets = await loadEnv();
  const release = await linkedRelease(siteRoot, 'current');
  const functions = (await linkedRelease(siteRoot, 'functions')) ?? 'none';
  const secretValues = Object.fromEntries(
    secretNames.filter(name => name !== 'ANON_KEY').map(name => [name, secrets[name]])
  );
  const result = { kind: 'monitor', at: new Date().toISOString(), release, functions };

  // 1. 健康检查：函数直连网关与经三端静态站点的改写
  const direct = await functionHealth();
  const viaSites = {};
  for (const framework of frameworks) {
    const response = await request(`${local.web[framework]}/collaboration-api/health`);
    viaSites[framework] = { status: response.status, body: await response.json() };
  }
  result.health = { direct, viaSites, leaked: leaked(JSON.stringify({ direct, viaSites }), secretValues) };

  // 2. 依赖不可用：数据库（停连接池）与 Auth
  result.outages = {
    database: (await outage(secrets, functions, 'pooler')).body,
    auth: (await outage(secrets, functions, 'auth')).body,
    recovered: (await functionHealth()).body
  };

  // 3. 人为触发一次命令入口的未处理错误
  const owner = new pg.Pool({ connectionString: ownerDatabaseUrl(secrets), max: 1 });
  const { token } = await signIn(secrets, ownerEmail);
  const invitee = `invitee-${randomUUID().slice(0, 8)}@example.com`;
  const fakeOtp = String(100000 + Math.floor(Math.random() * 899999));
  // 异常里放一个令牌形状的假串（不把真实 access token 写进数据库日志）；真实令牌在请求头里，同样不得出现在任何报告中
  const fakeToken = `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: randomUUID() })).toString('base64url')}.c2lnbmF0dXJl`;
  // 4 的准备（ADMIN-US-245 AC#17）：受邀人的会话与一份真实的待接受邀请要在装触发器之前建好；令牌由服务端生成，只在这次响应里
  const decliner = `decliner-${randomUUID().slice(0, 8)}@example.com`;
  const declineId = `drill-decline-${randomUUID().slice(0, 8)}`;
  const issued = await restRpc(secrets, token, 'rx_team_invite', {
    p_team_id: deployedWorkspace.teamId,
    p_invitation_id: declineId,
    p_email: decliner,
    p_permissions: ['read'],
    p_expires_at: Date.now() + 3600000,
    p_expected_version: 0
  });
  if (issued.status !== 200 || typeof issued.body?.token !== 'string')
    throw new Error(`演练的邀请没有建成：${issued.status} ${JSON.stringify(issued.body)}`);
  const declineToken = issued.body.token;
  const declinerSession = await signIn(secrets, decliner);
  // 名字与 lib/monitor-report.mjs 的 drillSensitiveNames 一致：报告里的泄露项只列登记过的名字
  const sensitive = {
    accessToken: token,
    declinerAccessToken: declinerSession.token,
    invitationToken: declineToken,
    invitationDigest: createHash('sha256').update(declineToken).digest('hex'),
    decliner,
    fakeToken,
    invitee,
    otp: fakeOtp,
    ...secretValues
  };
  const [{ rows: shared }, collectorBefore] = await Promise.all([
    owner.query("SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'", [
      deployedWorkspace.teamId,
      deployedWorkspace.appId
    ]),
    (await request(`${local.collectorUrl}/events`)).json()
  ]);
  try {
    await owner.query(`CREATE OR REPLACE FUNCTION admin_private.monitor_drill_fault() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'monitor drill fault for % code % token %', NEW.name, '${fakeOtp}', '${fakeToken}'
          USING ERRCODE = 'P0001', DETAIL = 'Key (name)=(' || NEW.name || ') rejected by the drill';
      END $$`);
    await owner.query(
      `CREATE TRIGGER monitor_drill_fault BEFORE INSERT ON admin_private.tasks
       FOR EACH ROW EXECUTE FUNCTION admin_private.monitor_drill_fault()`
    );
    const head = shared[0]?.head;
    if (!head) throw new Error(`部署的工作台 ${deployedWorkspace.teamId} 没有主干头：先 deploy-local 初始化`);
    const started = new Date();
    // 分支名是一个邮箱：异常消息带上它，收集器与函数日志里只能看到打码之后的 [email]
    const failed = await command(token, deployedWorkspace, {
      type: 'task',
      id: `drill-${randomUUID().slice(0, 8)}`,
      name: invitee,
      expectedHead: head,
      operationId: randomUUID()
    });
    result.fault = { status: failed.status, body: failed.body };
    const collected = await waitFor('收集器收到这次错误', async () => {
      const events = await (await request(`${local.collectorUrl}/events`)).json();
      return events.length >= collectorBefore.length + 1 ? events.slice(collectorBefore.length) : undefined;
    });
    const logs = await run('docker', ['logs', '--since', started.toISOString(), `${composeProject}-functions-1`], {
      capture: true,
      quiet: true,
      // 函数日志写在容器的标准错误里，docker logs 原样写到自己的标准错误
      combined: true
    });
    const logLines = logs
      .split('\n')
      .filter(line => line.includes(`${consoleTag} `))
      .map(line => line.slice(line.indexOf(`${consoleTag} `)));
    const report = collected.at(-1).report;
    const commandPath = `/admin-collaboration/workspaces/${deployedWorkspace.teamId}/${deployedWorkspace.appId}/commands`;
    result.collector = { events: collected.length, report };
    result.logs = { lines: logLines.length, sample: logLines.at(-1) ?? null };
    const everything = JSON.stringify({ collected, logLines, responses: [failed.body] });

    // 4. 成员与邀请命令的错误：平台的邀请表上装一个不带业务内容的故障触发器，经 PostgREST 邀请与拒绝
    await owner.query(`CREATE OR REPLACE FUNCTION admin_private.monitor_drill_member_fault() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION '${memberFault}' USING ERRCODE = 'P0001';
      END $$`);
    await owner.query(
      `CREATE TRIGGER monitor_drill_member_fault BEFORE INSERT OR UPDATE ON rx_team.invitations
       FOR EACH ROW EXECUTE FUNCTION admin_private.monitor_drill_member_fault()`
    );
    const memberStarted = new Date();
    const invited = await restRpc(secrets, token, 'rx_team_invite', {
      p_team_id: deployedWorkspace.teamId,
      p_invitation_id: `drill-${randomUUID().slice(0, 8)}`,
      p_email: invitee,
      p_permissions: ['read'],
      p_expires_at: Date.now() + 3600000,
      p_expected_version: 0
    });
    const declined = await restRpc(secrets, declinerSession.token, 'rx_team_invitation_decline', {
      p_team_id: deployedWorkspace.teamId,
      p_invitation_id: declineId,
      p_token: declineToken
    });
    result.memberFaults = { invite: invited, decline: declined };
    // PostgREST 与数据库写日志有延迟：等数据库日志里出现两次故障再取
    const memberLogs = await waitFor('数据库日志记下两次成员命令的故障', async () => {
      const [database, rest] = await Promise.all([
        containerLogs('db', memberStarted),
        containerLogs('rest', memberStarted)
      ]);
      return database.split(memberFault).length - 1 >= 2 ? { database, rest } : undefined;
    });
    const memberEverything = JSON.stringify({ ...memberLogs, responses: [invited.body, declined.body] });
    result.memberLogs = {
      databaseFaults: memberLogs.database.split(memberFault).length - 1,
      restLines: memberLogs.rest.split('\n').filter(Boolean).length
    };
    const refusedByFault = response =>
      response.status === 400 && response.body?.code === 'P0001' && response.body?.message === memberFault;
    result.checks = {
      returns500Internal: failed.status === 500 && failed.body.error === 'internal',
      responseHasNoDetails: JSON.stringify(failed.body.details) === '{}',
      collectorReceived: collected.length === 1,
      logSinkReceived: logLines.length >= 1,
      releaseAndPath: collected.every(
        ({ report: item }) => item.release === functions && item.entry === 'edge' && item.request?.path === commandPath
      ),
      redactedPlaceholders: ['[email]', '[digits]', '[jwt]'].every(marker => report.error.message.includes(marker)),
      noSensitiveValues: leaked(everything, sensitive).length === 0,
      memberFaultsRefusedDefinitely: refusedByFault(invited) && refusedByFault(declined),
      memberFaultsLogged: result.memberLogs.databaseFaults >= 2,
      memberLogsHaveNoSensitiveValues: leaked(memberEverything, sensitive).length === 0,
      healthHasNoSecrets: result.health.leaked.length === 0,
      healthOk:
        direct.status === 200 &&
        Object.values(viaSites).every(item => item.status === 200 && item.body.status === 'ok'),
      databaseOutageReported:
        result.outages.database.status === 'unavailable' &&
        result.outages.database.checks.database.status === 'unavailable' &&
        result.outages.database.checks.auth.status === 'ok',
      authOutageReported:
        result.outages.auth.status === 'unavailable' && result.outages.auth.checks.auth.status === 'unavailable',
      recovered: result.outages.recovered.status === 'ok'
    };
    result.leaked = [...new Set([...leaked(everything, sensitive), ...leaked(memberEverything, sensitive)])];
  } finally {
    await owner.query('DROP TRIGGER IF EXISTS monitor_drill_fault ON admin_private.tasks');
    await owner.query('DROP FUNCTION IF EXISTS admin_private.monitor_drill_fault()');
    await owner.query('DROP TRIGGER IF EXISTS monitor_drill_member_fault ON rx_team.invitations');
    await owner.query('DROP FUNCTION IF EXISTS admin_private.monitor_drill_member_fault()');
    await owner.end();
  }
  await mkdir(path.join(stateRoot, 'acceptance'), { recursive: true });
  const file = path.join(stateRoot, 'acceptance', `monitor-${result.at.replace(/[-:.]/g, '').slice(0, 15)}.json`);
  // 验收报告只写入本机私有状态目录：形状固定，响应正文里的取值按词表归一之后才落盘
  await writeFile(file, `${JSON.stringify(monitorReport(result), null, 2)}\n`, { mode: 0o600 });
  for (const [name, passed] of Object.entries(result.checks)) console.info(`${passed ? '✅' : '❌'} ${name}`);
  console.info(`结果：${path.relative(process.cwd(), file)}`);
  if (!Object.values(result.checks).every(Boolean)) process.exitCode = 1;
}

await main();
