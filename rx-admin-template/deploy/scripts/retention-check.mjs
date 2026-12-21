/**
 * 保留期与预算的预演（ADMIN-US-217 AC#6），Nx 目标 `rx-admin-template:retention-check`，对部署出的命令入口与 PostgREST 执行：
 *
 * 规模（可用环境变量调整，默认值即本次预演的规模）：一个工作区里
 * - 回执 `RETENTION_RECEIPTS`（默认 20000）条在保留期内（0～29 天前），另有 `RETENTION_EXPIRED`（默认 5000）条已过期（31～60 天前）；
 * - 审计 `RETENTION_AUDIT`（默认 50000）条，时间均匀分布在最近 180 天，三成带 PR 归属；
 * - 管理员的通知 `RETENTION_NOTICES`（默认 10000）条，一半已读。
 * 数据经迁移所有者连接批量写入（只造历史规模，不经命令），审计总数随之调整。
 *
 * 验收：
 * 1. 普通命令（发评论、标记通知已读、订阅 PR）经网关的函数各执行 100 次：服务端耗时（命令入口自报的 `Server-Timing`，计划的
 *    预算口径）的 p95 对照预算 50 ms；端到端耗时（含网关、worker 按 CPU 限额回收后的冷启动与本机负载）另记中位数、p95 与最大值；
 * 2. 团队页经 PostgREST 读取（浏览器同一个 CollaborationReader），体积对照预算 50 KB；
 * 3. 保留期内用原操作 ID 重试返回原结果、不重复执行；超出保留期（31 天前）的同一 ID 按新请求裁决；
 * 4. 过期回执由写事务顺手清理（每个写事务至多 20 条）；
 * 5. 审计按策略归档（`admin-collaboration:audit-archive`，早于 `RETENTION_ARCHIVE_DAYS`（默认 90）天或每工作区超出最近
 *    `RETENTION_KEEP_LATEST`（默认 20000）条），归档前后审计分页（全部翻完）、最近一窗与按 PR 筛选的结果逐条相同，审计总数不变；
 *    归档之后再测一次普通命令与团队页。
 * 本地结果写到 `.state/acceptance/retention-<时刻>.json`，默认结束时删除本次夹具（`--keep` 保留）。
 * `--staging <project-ref>`（ADMIN-US-270 AC#8）：只在获准的空 staging 项目中创建一个夹具，复用造数、计时和读取。
 * 等待运维启用的 pg_cron 作业完成一批，验证归档前后分页。脚本保留夹具，结果单独写到 `.state/acceptance/staging/`。
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import pg from 'pg';
import { workspaceTables } from '../../packages/collaboration/scripts/e2e-fixtures.mjs';
import {
  browserPlatformReads,
  CollaborationReader,
  command,
  countingFetch,
  createClient,
  readerFor,
  signIn,
  stats,
  supabaseReadSource,
  taskCommit
} from './lib/clients.mjs';
import { loadEnv, ownerDatabaseUrl } from './lib/env.mjs';
import { ownerEmail, schemaFile, siteRoot, stackFile, stateRoot } from './lib/paths.mjs';
import { nx, waitFor } from './lib/process.mjs';
import { linkedRelease } from './lib/releases.mjs';
import {
  archiveMovedEvents,
  archiveState,
  auditSnapshot,
  day,
  fixtureScale,
  idempotentRetry,
  requireFixtureProject,
  RetentionCheckError,
  scheduledArchiveCommand,
  scheduledArchiveJob,
  scheduledArchiveRun,
  stagingPolicy,
  stagingTarget,
  verifyStagingRelease
} from './retention-staging.mjs';

const setting = (name, value) => Number(process.env[name] ?? value);
const localScale = {
  receipts: setting('RETENTION_RECEIPTS', fixtureScale.receipts),
  expired: setting('RETENTION_EXPIRED', fixtureScale.expired),
  audit: setting('RETENTION_AUDIT', fixtureScale.audit),
  notices: setting('RETENTION_NOTICES', fixtureScale.notices)
};
const localPolicy = {
  afterDays: setting('RETENTION_ARCHIVE_DAYS', stagingPolicy.afterDays),
  keepLatest: setting('RETENTION_KEEP_LATEST', stagingPolicy.keepLatest)
};
const budgets = { commandMs: 50, teamPageBytes: 50 * 1024 };
/** 每种普通命令执行的次数：100 次时 p95 不会被个别 worker 回收后的冷启动左右（最大值另列）。 */
const rounds = 100;

async function seed(owner, workspace, userId, prId, scale) {
  const now = Date.now();
  // 参数一律显式标注类型：INSERT … SELECT 的选择列表与 jsonb_build_object 的参数推不出类型
  // 回执：保留期内的分布在 0～29 天前，过期的在 31～60 天前；结果只是占位（这些操作 ID 不会被重试）
  const receipts = await owner.query(
    `INSERT INTO admin_private.operations(team_id, app_id, operation_id, actor_id, fingerprint, result, at)
     SELECT $1::text, $2::text, 'seed-receipt-' || i, $3::text, md5(i::text), '{"seed":true}'::jsonb,
       $4::bigint - (CASE WHEN i <= $5::int THEN (i % 29) ELSE 31 + (i % 29) END) * ${day}::bigint - (i % 1000)
     FROM generate_series(1, $5::int + $6::int) AS i`,
    [workspace.teamId, workspace.appId, userId, now, scale.receipts, scale.expired]
  );
  // 审计：时间均匀分布在最近 180 天，三成带 PR 归属
  const audit = await owner.query(
    `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at, pr_id)
     SELECT $1::text, $2::text, 'seed-audit-' || i, $3::text, 'reply',
       jsonb_build_object('id', 'seed-audit-' || i, 'actorId', $3::text, 'action', 'reply', 'operationId', 'seed-op-' || i,
         'at', (extract(epoch FROM t.ts) * 1000)::bigint, 'details', '{}'::jsonb), t.ts,
       CASE WHEN i % 10 < 3 THEN $4::text END
     FROM generate_series(1, $5::int) AS i,
       LATERAL (SELECT now() - make_interval(secs => 180.0 * 86400 * ($5::int - i) / $5::int)) AS t(ts)`,
    [workspace.teamId, workspace.appId, userId, prId, scale.audit]
  );
  const count = await owner.query(
    'UPDATE public.admin_workspace_versions SET audit_count = audit_count + $3::int WHERE team_id = $1 AND app_id = $2',
    [workspace.teamId, workspace.appId, scale.audit]
  );
  const notices = await owner.query(
    `INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at)
     SELECT $1::text, $2::text, 'seed-notice-' || i, $3::text, $4::text, NULL, NULL, i % 2 = 0, $5::bigint - i * 1000
     FROM generate_series(1, $6::int) AS i`,
    [workspace.teamId, workspace.appId, userId, prId, now, scale.notices]
  );
  if (
    receipts.rowCount !== scale.receipts + scale.expired ||
    audit.rowCount !== scale.audit ||
    count.rowCount !== 1 ||
    notices.rowCount !== scale.notices
  )
    throw new RetentionCheckError('未写入完整的保留期夹具规模');
}

/**
 * 普通命令各执行 `rounds` 次（先各热身一次，worker 与连接都已建好），返回每种命令的耗时统计。
 * `offset` 让归档前后标记不同的未读通知（种子里奇数号的通知未读）。
 */
async function ordinaryCommands(sendCommand, prId, label, offset) {
  const kinds = {
    thread: index => ({
      type: 'thread',
      id: `${label}-thread-${index}`,
      prId,
      candidateId: null,
      recordId: null,
      field: null,
      body: `预演评论 ${index}`,
      required: false,
      mentions: []
    }),
    read_notice: index => ({ type: 'read_notice', id: `seed-notice-${2 * index + 1}` }),
    subscribe: index => ({ type: 'subscribe', prId, subscribed: index % 2 === 0 })
  };
  const result = {};
  for (const [kind, build] of Object.entries(kinds)) {
    const warm = await sendCommand({ ...build(offset + rounds), operationId: randomUUID() });
    if (warm.status !== 200) throw new Error(`${kind} 热身失败：${warm.status} ${JSON.stringify(warm.body)}`);
    const times = [];
    const server = [];
    for (let index = 0; index < rounds; index += 1) {
      const response = await sendCommand({ ...build(offset + index), operationId: randomUUID() });
      if (response.status !== 200) throw new Error(`${kind} 失败：${response.status} ${JSON.stringify(response.body)}`);
      if (!Number.isFinite(response.serverMs) || response.serverMs < 0)
        throw new RetentionCheckError(`${kind} 的响应缺少有效的 Server-Timing`);
      times.push(response.ms);
      server.push(response.serverMs);
    }
    result[kind] = { server: stats(server), endToEnd: stats(times) };
  }
  return result;
}
async function teamPage(createReader, workspace, userId) {
  const { fetch, stats: counted } = countingFetch();
  const reader = createReader(fetch);
  const started = performance.now();
  const page = await reader.team(workspace, userId, { prs: 50, tasks: 50, notices: 50, taskIds: [], prIds: [] });
  return {
    ms: Math.round(performance.now() - started),
    pageBytes: Buffer.byteLength(JSON.stringify(page)),
    responseBytes: counted.bytes,
    requests: counted.requests,
    unread: page.notices.unread,
    auditCount: page.auditCount
  };
}
async function prepare(owner, sendCommand, reader, workspace, userId, scale) {
  const act = async body => {
    const response = await sendCommand({ operationId: randomUUID(), ...body });
    if (response.status !== 200)
      throw new Error(`${body.type} 失败：${response.status} ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const root = (await reader.team(workspace, userId, { prs: 1, tasks: 1, notices: 1, taskIds: [], prIds: [] })).head;
  await act({ type: 'task', id: 'retention-task', name: '保留期预演', expectedHead: root });
  const commit = taskCommit({
    id: 'retention-commit',
    parent: root,
    authorId: userId,
    message: 'seed',
    before: {},
    after: { 'retention-category': { entity: 'AssetCategory', fields: { name: '保留期' } } }
  });
  await act({ type: 'upload', register: null, taskId: 'retention-task', expectedHead: root, commits: [commit] });
  await act({
    type: 'pr',
    id: 'retention-pr',
    taskId: 'retention-task',
    title: '保留期预演',
    description: '',
    target: 'shared'
  });
  console.info('写入预设规模的回执、审计与通知');
  const seedStarted = performance.now();
  await transaction(owner, client => seed(client, workspace, userId, 'retention-pr', scale));
  return { root, seedMs: Math.round(performance.now() - seedStarted) };
}

async function initialize(owner, workspace, admin) {
  const { CollaborationRepository } = await import('../../packages/collaboration/dist/server/server/repository.js');
  const { parseSchemaManifest } = await import('../../packages/collaboration/dist/server/schema.js');
  const schema = parseSchemaManifest(JSON.parse(await readFile(schemaFile, 'utf8')));
  await new CollaborationRepository(owner).initialize({ ...workspace, bootstrapKey: randomUUID(), admin, schema });
}

const newFixture = () => ({ teamId: `retention-${randomUUID()}`, appId: 'assets', name: '保留期预演' });

async function transaction(owner, work) {
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function removeLocalFixture(owner, workspace) {
  const scope = [workspace.teamId, workspace.appId];
  await transaction(owner, async client => {
    for (const table of workspaceTables)
      await client.query(`DELETE FROM ${table} WHERE team_id = $1 AND app_id = $2`, scope);
    // 团队私有频道上的广播：Admin 的失效通知（ADMIN-US-290 阶段 E1）与平台成员表上的触发器发的成员变动
    await client.query("DELETE FROM realtime.messages WHERE topic = 'rx:team:' || $1", [workspace.teamId]);
  });
}

async function localCheck(keep) {
  const secrets = await loadEnv();
  const release = await linkedRelease(siteRoot, 'current');
  const stack = JSON.parse(await readFile(stackFile, 'utf8'));
  const workspace = newFixture();
  const owner = new pg.Pool({ connectionString: ownerDatabaseUrl(secrets), max: 2 });
  const scale = localScale;
  const policy = localPolicy;
  const result = { kind: 'retention', at: new Date().toISOString(), release, scale, policy, budgets, rounds };
  let initialized = false;
  try {
    await initialize(owner, workspace, { id: stack.ownerId, email: ownerEmail, verified: true });
    initialized = true;
    const { token, userId } = await signIn(secrets, ownerEmail);
    const sendCommand = body => command(token, workspace, body);
    const createReader = fetcher => readerFor(secrets, token, fetcher);
    const reader = createReader();
    const { root, seedMs } = await prepare(owner, sendCommand, reader, workspace, userId, scale);
    result.seedMs = seedMs;
    await owner.query('ANALYZE admin_private.operations, public.admin_audit, admin_private.notifications');
    const scope = [workspace.teamId, workspace.appId];
    const expiredReceipts = async () => {
      const { rows } = await owner.query(
        `SELECT count(*)::int AS count FROM admin_private.operations WHERE team_id = $1 AND app_id = $2
           AND at <= (extract(epoch FROM now()) * 1000)::bigint - ${30 * day}`,
        scope
      );
      return rows[0].count;
    };
    result.expiredBefore = await expiredReceipts();

    console.info('普通命令与团队页（归档前）');
    result.commandsBefore = await ordinaryCommands(sendCommand, 'retention-pr', 'before', 0);
    result.teamPageBefore = await teamPage(createReader, workspace, userId);

    console.info('保留期内的幂等重试');
    const { original, within, tasksAfterRetry, beyond } = await idempotentRetry(owner, sendCommand, workspace, root);
    result.idempotency = {
      original: { status: original.status, body: original.body },
      // 回执存在 JSONB 里，重放时键的顺序可能不同：按值比较
      within29Days: {
        status: within.status,
        body: within.body,
        sameResult: isDeepStrictEqual(within.body, original.body)
      },
      tasksAfterRetry,
      beyond31Days: { status: beyond.status, error: beyond.body.error ?? null, message: beyond.body.message ?? null }
    };
    result.expiredAfter = await expiredReceipts();

    console.info('审计归档：归档前快照');
    const baseline = await archiveState(owner, workspace);
    const before = await auditSnapshot(reader, workspace, 'retention-pr', baseline.auditCount);
    const archiveStarted = performance.now();
    await nx(['run', 'admin-collaboration:audit-archive'], {
      ADMIN_OWNER_DATABASE_URL: ownerDatabaseUrl(secrets),
      ADMIN_AUDIT_ARCHIVE_AFTER_DAYS: String(policy.afterDays),
      ADMIN_AUDIT_KEEP_LATEST: String(policy.keepLatest)
    });
    const archiveMs = Math.round(performance.now() - archiveStarted);
    const archivedState = await archiveState(owner, workspace);
    const after = await auditSnapshot(reader, workspace, 'retention-pr', archivedState.auditCount);
    const oldestHot = (
      await owner.query(
        'SELECT min(created_at) AS oldest FROM public.admin_audit WHERE team_id = $1 AND app_id = $2',
        scope
      )
    ).rows[0].oldest;
    result.archive = {
      ...auditComparison(baseline, archivedState, before, after),
      archiveCommandMs: archiveMs,
      oldestHotEvent: oldestHot
    };
    console.info('普通命令与团队页（归档后）');
    result.commandsAfter = await ordinaryCommands(sendCommand, 'retention-pr', 'after', rounds + 1);
    result.teamPageAfter = await teamPage(createReader, workspace, userId);
    result.auditCountUnchanged = baseline.auditCount === archivedState.auditCount;
    result.checks = {
      ...budgetChecks([result.commandsBefore, result.commandsAfter], [result.teamPageBefore, result.teamPageAfter]),
      retryReturnsOriginal:
        original.status === 200 &&
        within.status === 200 &&
        result.idempotency.within29Days.sameResult &&
        tasksAfterRetry === 1,
      expiredRetryIsNewRequest: beyond.status === 409 && beyond.body.error === 'exists',
      expiredReceiptsCleaned: result.expiredAfter < result.expiredBefore,
      archiveMovedEvents: archiveMovedEvents(baseline, archivedState, 1),
      archivedStillQueryable: sameAudit(result.archive),
      auditCountUnchanged: result.auditCountUnchanged
    };
  } finally {
    try {
      if (initialized && !keep) await removeLocalFixture(owner, workspace);
    } finally {
      await owner.end();
    }
  }
  const file = `retention-${result.at.replace(/[-:.]/g, '').slice(0, 15)}.json`;
  await report(result, path.join(stateRoot, 'acceptance', file));
}

function auditComparison(baseline, archivedState, before, after) {
  return {
    hotBefore: baseline.hot,
    hotAfter: archivedState.hot,
    archived: archivedState.archived,
    pagesIdentical: isDeepStrictEqual(before.ids, after.ids),
    recentIdentical: isDeepStrictEqual(before.recent, after.recent),
    byPrIdentical: isDeepStrictEqual(before.byPr, after.byPr),
    events: after.ids.length,
    walkMsBefore: before.walkMs,
    walkMsAfter: after.walkMs
  };
}

const sameAudit = archive => archive.pagesIdentical && archive.recentIdentical && archive.byPrIdentical;

function budgetChecks(commandGroups, pages) {
  return {
    commandsWithinBudget: commandGroups.every(group =>
      Object.values(group).every(({ server }) => server.count === rounds && server.p95 <= budgets.commandMs)
    ),
    teamPageWithinBudget: pages.every(page => page.responseBytes > 0 && page.responseBytes <= budgets.teamPageBytes)
  };
}

async function report(result, file) {
  await mkdir(path.dirname(file), { recursive: true });
  // 验收报告只写入本机私有状态目录，内容用于离线取证。
  // codeql[js/http-to-file-access]
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  for (const [name, passed] of Object.entries(result.checks)) console.info(`${passed ? '✅' : '❌'} ${name}`);
  console.info(
    JSON.stringify({
      commandsBefore: result.commandsBefore,
      teamPageBefore: result.teamPageBefore,
      archive: result.archive
    })
  );
  console.info(`结果：${path.relative(process.cwd(), file)}`);
  if (!Object.values(result.checks).every(Boolean)) process.exitCode = 1;
}

function hostedClients(target, workspace) {
  const request = (runFetch, input, init) =>
    runFetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  const client = (fetcher = fetch) =>
    createClient(target.origin, target.key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => request(fetcher, input, init),
        headers: { Authorization: `Bearer ${target.token}` }
      }
    });
  const createReader = fetcher => {
    const supabase = client(fetcher);
    const platform = browserPlatformReads({
      supabase,
      url: `${target.origin}/functions/v1/admin-collaboration`,
      accessToken: async () => target.token,
      fetch: fetcher
    });
    return new CollaborationReader(
      () => supabaseReadSource(supabase),
      () => platform
    );
  };
  const endpoint = `${target.origin}/functions/v1/admin-collaboration/workspaces/${workspace.teamId}/${workspace.appId}/commands`;
  const sendCommand = async cmd => {
    const started = performance.now();
    const response = await request(fetch, endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${target.token}`,
        apikey: target.key,
        'content-type': 'application/json'
      },
      body: JSON.stringify(cmd)
    });
    const body = await response.json();
    const duration = /(?:^|,)\s*app;dur=(\d+(?:\.\d+)?)(?=\s*(?:[,;]|$))/.exec(
      response.headers.get('server-timing') ?? ''
    );
    return { status: response.status, body, ms: performance.now() - started, serverMs: Number(duration?.[1]) };
  };
  return { client: client(), createReader, sendCommand };
}

async function stagingCheck(target) {
  await verifyStagingRelease(target);
  const workspace = newFixture();
  const owner = new pg.Pool({ ...target.database, max: 2, connectionTimeoutMillis: 10_000, query_timeout: 30_000 });
  const result = {
    kind: 'retention-staging',
    at: new Date().toISOString(),
    projectRef: target.projectRef,
    release: target.release,
    workspace,
    scale: fixtureScale,
    policy: stagingPolicy,
    budgets,
    rounds
  };
  try {
    await requireFixtureProject(owner);
    await owner.query('SELECT 1 FROM cron.job, cron.job_run_details LIMIT 0');
    const { client, createReader, sendCommand } = hostedClients(target, workspace);
    const { data, error } = await client.auth.getUser(target.token);
    if (error || !data.user?.email || !data.user.email_confirmed_at)
      throw new RetentionCheckError('需要此 staging 项目中已验证邮箱的夹具账号 access token');
    const { id: userId, email } = data.user;
    await initialize(owner, workspace, { id: userId, email, verified: true });
    await requireFixtureProject(owner, workspace);
    console.info(`staging ${target.projectRef} · ${workspace.teamId}/${workspace.appId}`);
    const reader = createReader();
    const { seedMs } = await prepare(owner, sendCommand, reader, workspace, userId, fixtureScale);
    result.seedMs = seedMs;
    result.commandsBefore = await ordinaryCommands(sendCommand, 'retention-pr', 'before', 0);
    result.teamPageBefore = await teamPage(createReader, workspace, userId);

    console.info('读取归档前的全部审计分页');
    const before = await auditSnapshot(reader, workspace, 'retention-pr', result.teamPageBefore.auditCount);
    await requireFixtureProject(owner, workspace);
    const baseline = await archiveState(owner, workspace);
    if (
      baseline.archived !== 0 ||
      baseline.hot !== baseline.auditCount ||
      baseline.auditCount !== before.ids.length ||
      baseline.hot < fixtureScale.audit
    )
      throw new RetentionCheckError('归档基线须含全部审计且尚未归档，请在基线完成后才启用作业');
    console.info(`基线已记录，在专用项目中启用定时作业 ${scheduledArchiveJob}，命令为 ${scheduledArchiveCommand}`);
    const run = await waitFor('定时审计归档', () => scheduledArchiveRun(owner, workspace, baseline.observedAt), {
      timeoutMs: 180_000,
      intervalMs: 2_000
    }).catch(() => {
      throw new RetentionCheckError('180 秒内未发现基线之后成功执行对应策略的 pg_cron 记录');
    });
    await requireFixtureProject(owner, workspace);
    const archived = await archiveState(owner, workspace);
    const after = await auditSnapshot(reader, workspace, 'retention-pr', archived.auditCount);
    await verifyStagingRelease(target);
    result.archive = {
      ...auditComparison(baseline, archived, before, after),
      baselineAt: baseline.observedAt,
      auditCountBefore: baseline.auditCount,
      auditCountAfter: archived.auditCount,
      run
    };
    result.checks = {
      ...budgetChecks([result.commandsBefore], [result.teamPageBefore]),
      archiveMovedEvents:
        run.moved === stagingPolicy.batch && archiveMovedEvents(baseline, archived, stagingPolicy.batch),
      archivedStillQueryable: sameAudit(result.archive)
    };
  } finally {
    await owner.end();
  }
  await report(result, path.join(stateRoot, 'acceptance', 'staging', `${workspace.teamId}.json`));
}

const args = process.argv.slice(2);
if (args.length === 2 && args[0] === '--staging') {
  try {
    await stagingCheck(stagingTarget(args[1], process.env));
  } catch (error) {
    console.error(
      error instanceof RetentionCheckError ?
        error.message
      : 'staging 复验未完成，请检查数据库、Auth、部署函数与 PostgREST。'
    );
    process.exitCode = 1;
  }
} else if (args.length === 0 || (args.length === 1 && args[0] === '--keep')) {
  await localCheck(args.length === 1);
} else {
  throw new Error('用法：retention-check.mjs [--keep | --staging <project-ref>]');
}
