import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { stats } from './lib/clients.mjs';
import { request } from './lib/process.mjs';

/** 一天的毫秒数：回执保留期（30 天）与预演里「几天前」的时刻都按它换算。 */
export const day = 86_400_000;
export const fixtureScale = Object.freeze({ receipts: 20_000, expired: 5_000, audit: 50_000, notices: 10_000 });
export const stagingPolicy = Object.freeze({ afterDays: 90, keepLatest: 20_000, batch: 5_000 });
export const scheduledArchiveJob = 'admin-audit-archive';
export const scheduledArchiveCommand = `SELECT admin_private.archive_audit(interval '${stagingPolicy.afterDays} days', ${stagingPolicy.keepLatest}, ${stagingPolicy.batch})`;

/**
 * 普通命令耗时的判法（AC#6）。机器的磁盘偶尔停住几十到几百毫秒，正好在提交事务的命令就跟着慢，与代码无关：
 * - 每种命令先量一组，p95 不超出 `budgetMs` 就照它判；
 * - 超出了再量几组凑成 `groups` 组，每组之前歇 `pauseMs`，按各组 p95 的中位数判：停一次只影响一两组，代码变慢则组组都慢；
 * - 有的机器停得很勤，光多量几组分不开。补量的几组旁边因此另有一条连接不停地做空提交：命令超出预算、扣掉空提交同时卡住的时间
 *   又回到预算内的，这一条不算数，重做一条。每组最多重做 `redo` 条，再有就照数算。
 */
export const commandRule = Object.freeze({
  budgetMs: 50,
  rounds: 100,
  groups: 5,
  pauseMs: 5_000,
  redo: 50,
  /** 空提交平时不到 1 毫秒，用了这么久算磁盘停住。 */
  stallMs: 25,
  /** 停住的那段时间里库里写下的 WAL 到了这么多，就可能是命令自己写停的，不替它开脱。 */
  stallWalBytes: 1024 * 1024
});

/**
 * 这条命令执行期间磁盘停住了多久（毫秒）。
 * @param {{ at: number, ms: number }} command 发出的时刻与端到端耗时
 * @param {{ at: number, ms: number, wal: number }[]} probes 空提交的开始时刻、耗时与它结束之前库里新写下的 WAL 字节数
 */
export const stalledDuring = (command, probes) =>
  probes
    .filter(probe => probe.ms >= commandRule.stallMs && probe.wal < commandRule.stallWalBytes)
    .map(probe => Math.min(command.at + command.ms, probe.at + probe.ms) - Math.max(command.at, probe.at))
    .reduce((total, overlap) => total + Math.max(0, overlap), 0);

/** 这条命令是不是被磁盘停住拖出预算的：超出预算，扣掉停住的 `stalledMs` 毫秒又回到预算内。 */
export const slowedByDisk = ({ server }, stalledMs) =>
  server > commandRule.budgetMs && server - stalledMs <= commandRule.budgetMs;

/** 几组里 p95 居中的那一组（组数为奇数）。 */
export const judgedGroup = groups =>
  groups.toSorted((a, b) => a.server.p95 - b.server.p95)[Math.floor(groups.length / 2)];

/** 量一组：满 `rounds` 条为止，被磁盘拖出预算的重做。`serverMs` 按执行顺序，看得出慢的是连在一起还是散开的。 */
async function commandGroup(run, disk) {
  const counted = [];
  const setAside = [];
  while (counted.length < commandRule.rounds) {
    const command = await run();
    await disk.settled();
    const stalledMs = stalledDuring(command, disk.probes);
    if (setAside.length < commandRule.redo && slowedByDisk(command, stalledMs))
      setAside.push({ serverMs: command.server, stalledMs: Math.round(stalledMs) });
    else counted.push(command);
  }
  return {
    server: stats(counted.map(command => command.server)),
    endToEnd: stats(counted.map(command => command.ms)),
    serverMs: counted.map(command => command.server),
    setAside
  };
}

/** 不看磁盘：第一组，以及量不到磁盘的托管项目。 */
const unwatched = () => ({ probes: [], settled: () => Promise.resolve(), stop: () => Promise.resolve() });

/**
 * 按 {@link commandRule} 量一种命令。结果的 `server` 与 `endToEnd` 是据以判定的那一组的统计；补量过的另有 `groups`，每一组的数字都在。
 * @param {() => Promise<{ at: number, ms: number, server: number }>} run 执行下一条命令
 * @param {{ pause?: (ms: number) => Promise<void>, watchDisk?: typeof unwatched }} [options] 组间的等待与看磁盘的办法，见 {@link watchCommits}
 */
export async function measureCommand(run, { pause = setTimeout, watchDisk = unwatched } = {}) {
  const groups = [await commandGroup(run, unwatched())];
  if (groups[0].server.p95 > commandRule.budgetMs)
    while (groups.length < commandRule.groups) {
      await pause(commandRule.pauseMs);
      const disk = watchDisk();
      const group = await commandGroup(run, disk).finally(() => disk.stop());
      if (disk.probes.length > 0) group.emptyCommits = stats(disk.probes.map(probe => probe.ms));
      groups.push(group);
    }
  const { server, endToEnd } = judgedGroup(groups);
  return groups.length === 1 ? { server, endToEnd } : { server, endToEnd, groups };
}

/**
 * 看着磁盘：用一条单独的连接一个接一个地做空提交（只写一条几十字节的 WAL 消息，与产品的表和代码无关），记下每一次的耗时。
 * 提交要等 WAL 落盘，磁盘停住时它与命令一起卡住；代码慢时它照旧很快。
 * @param {{ query: (sql: string) => Promise<{ rows: any[] }> }} db 迁移所有者连接
 */
export function watchCommits(db) {
  const probes = [];
  let open = true;
  let written;
  const position = async () => {
    const { rows } = await db.query("SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), '0/0')::float8 AS bytes");
    return rows[0].bytes;
  };
  const probe = async () => {
    const before = written ?? (await position());
    const at = performance.now();
    await db.query("SELECT pg_logical_emit_message(true, 'retention-check', '')");
    const ms = performance.now() - at;
    written = await position();
    probes.push({ at, ms, wal: written - before });
  };
  let current = probe();
  const watching = (async () => {
    while (open) {
      await current;
      await setTimeout(2);
      current = probe();
    }
    await current;
  })();
  // 空提交失败时错误由 settled() 与 stop() 交出；命令还在途时没有人等着它，不能让进程当场结束、跳过清理
  watching.catch(() => undefined);
  return {
    probes,
    settled: () => current,
    stop: async () => {
      open = false;
      await watching;
    }
  };
}

export class RetentionCheckError extends Error {}

function requireStaging(condition, message) {
  if (!condition) throw new RetentionCheckError(message);
}

function publicKey(key) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon';
  } catch {
    return false;
  }
}

/** 只接受显式指定的托管项目。API 由 ref 派生，数据库连接也必须指向同一 ref。 */
export function stagingTarget(projectRef, env) {
  requireStaging(/^[a-z0-9]{20}$/.test(projectRef), '--staging 需要获准专用于复验的托管项目 ref');
  const origin = `https://${projectRef}.supabase.co`;
  const dsn = URL.parse(env.RETENTION_STAGING_DATABASE_URL ?? '');
  const direct = dsn?.hostname === `db.${projectRef}.supabase.co` && dsn.username === 'postgres';
  const sessionPooler =
    /^[\w-]+\.pooler\.supabase\.com$/.test(dsn?.hostname) && dsn.username === `postgres.${projectRef}`;
  requireStaging(
    dsn?.protocol === 'postgresql:' &&
      (direct || sessionPooler) &&
      (dsn.port === '' || dsn.port === '5432') &&
      dsn.pathname === '/postgres' &&
      dsn.password &&
      !dsn.search &&
      !dsn.hash,
    'RETENTION_STAGING_DATABASE_URL 须是同项目的所有者数据库连接串（直连或 5432 会话池，去掉 URI 查询参数）'
  );
  const password = decodePassword(dsn.password);
  requireStaging(password, 'RETENTION_STAGING_DATABASE_URL 的数据库连接串口令编码无效');
  const {
    RETENTION_STAGING_RELEASE: release,
    RETENTION_STAGING_PUBLIC_KEY: key,
    RETENTION_STAGING_ACCESS_TOKEN: token
  } = env;
  requireStaging(/^[\w][\w.-]{0,127}$/.test(release ?? ''), 'RETENTION_STAGING_RELEASE 需要有效的部署标识');
  requireStaging(publicKey(key ?? ''), 'RETENTION_STAGING_PUBLIC_KEY 需要项目的公开 API key');
  requireStaging(token?.trim(), 'RETENTION_STAGING_ACCESS_TOKEN 需要专用夹具账号的 access token');
  return {
    projectRef,
    origin,
    release,
    key,
    token,
    database: {
      host: dsn.hostname,
      port: 5432,
      database: 'postgres',
      user: dsn.username,
      password,
      ssl: { rejectUnauthorized: true }
    }
  };
}

function decodePassword(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** 核对托管函数报告的发布标识，证据跟随实际运行的版本。 */
export async function verifyStagingRelease({ origin, release }, fetcher = request) {
  const url = new URL('/functions/v1/admin-collaboration/health', origin);
  try {
    const response = await fetcher(url, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
    if (response.ok) {
      const health = await response.json();
      if (health?.status === 'ok' && health.release === release) return;
    }
  } catch {
    // 诊断只报告已验证的检查项。
  }
  throw new RetentionCheckError('staging 健康检查未报告指定的可用发布');
}

/** 归档函数以数据库为范围，复验项目只能包含这次新建的夹具。 */
export async function requireFixtureProject(db, workspace) {
  const { rows } = await db.query('SELECT team_id, app_id FROM admin_private.workspaces LIMIT 2');
  const matches =
    workspace ?
      rows.length === 1 && rows[0].team_id === workspace.teamId && rows[0].app_id === workspace.appId
    : rows.length === 0;
  requireStaging(matches, '定时归档需要专用 staging 项目，库中只能有本次夹具');
}

export async function archiveState(db, workspace) {
  const { rows } = await db.query(
    `SELECT v.audit_count::int AS "auditCount", statement_timestamp()::text AS "observedAt",
       (SELECT count(*)::int FROM public.admin_audit WHERE team_id = $1 AND app_id = $2) AS hot,
       (SELECT count(*)::int FROM admin_private.audit_archive WHERE team_id = $1 AND app_id = $2) AS archived
     FROM public.admin_workspace_versions v WHERE v.team_id = $1 AND v.app_id = $2`,
    [workspace.teamId, workspace.appId]
  );
  requireStaging(rows.length === 1, '找不到保留期夹具的审计总数');
  return rows[0];
}

/** 读取基线后的调度与夹具在该次运行期间归档的行数。 */
export async function scheduledArchiveRun(db, workspace, observedAt) {
  const { rows } = await db.query(
    `SELECT r.jobid::text AS "jobId", r.runid::text AS "runId", r.start_time AS "startedAt",
       r.end_time AS "finishedAt", r.status,
       (SELECT count(*)::int FROM admin_private.audit_archive a
        WHERE a.team_id = $4 AND a.app_id = $5 AND a.archived_at BETWEEN r.start_time AND r.end_time) AS moved
     FROM cron.job_run_details r JOIN cron.job j USING (jobid)
     WHERE j.jobname = $1 AND j.database = current_database() AND r.database = j.database
       AND r.status = 'succeeded' AND r.start_time >= $3::timestamptz AND r.end_time >= r.start_time
       AND btrim(regexp_replace(j.command, '[[:space:]]+', ' ', 'g'), ' ;') = $2
       AND btrim(regexp_replace(r.command, '[[:space:]]+', ' ', 'g'), ' ;') = $2
     ORDER BY r.runid LIMIT 1`,
    [scheduledArchiveJob, scheduledArchiveCommand, observedAt, workspace.teamId, workspace.appId]
  );
  return rows[0];
}

export function archiveMovedEvents(before, after, minimum) {
  const moved = after.archived - before.archived;
  return (
    moved >= minimum &&
    before.hot + before.archived === before.auditCount &&
    after.hot + after.archived === after.auditCount &&
    before.auditCount === after.auditCount &&
    before.hot - after.hot === moved
  );
}

/** 用数据库计数约束分页。两次都截断或都返回空列表时不能通过。 */
export async function auditSnapshot(reader, workspace, prId, expectedCount) {
  const ids = new Set();
  const started = performance.now();
  let before;
  for (;;) {
    const page = await reader.audit(workspace, { limit: 100, ...(before ? { before } : {}) });
    for (const { id } of page.events) {
      requireStaging(typeof id === 'string' && id.length > 0 && !ids.has(id), '审计分页返回空或重复事件 ID');
      ids.add(id);
    }
    requireStaging(ids.size <= expectedCount, '审计分页超出数据库事件总数');
    if (page.nextBefore === null) break;
    requireStaging(
      page.events.length === 100 && page.nextBefore === page.events.at(-1).id && ids.size < expectedCount,
      '审计分页游标无效'
    );
    before = page.nextBefore;
  }
  requireStaging(ids.size === expectedCount, '审计分页未读到数据库中的所有事件');
  const walkMs = Math.round(performance.now() - started);
  const recent = (await reader.recentAudit(workspace)).map(event => event.id);
  const byPr = (await reader.audit(workspace, { limit: 100, prId })).events.map(event => event.id);
  requireStaging(
    recent.length > 0 && byPr.length > 0 && [...recent, ...byPr].every(id => ids.has(id)),
    '审计分页的最近一窗或 PR 筛选未读到夹具事件'
  );
  return { ids: [...ids], recent, byPr, walkMs };
}

/**
 * 保留期内的幂等重试（AC#6 第 3 项）：同一个操作 ID 提交三次——
 * 1. 首次提交：建任务 `retry-task`；
 * 2. 把回执的时刻改成 29 天前再提交：仍在保留期（30 天）内，应返回原结果、不重复建任务；
 * 3. 把回执的时刻改成 31 天前再提交：已超出保留期，按新请求裁决（任务已存在，应报 409 exists）。
 * 查询连接与命令入口都由调用方注入，单测用 PGlite 与替身命令入口跑同一份 SQL。
 * @param {{ query: (sql: string, params: unknown[]) => Promise<{ rows: any[], rowCount: number | null }> }} owner 迁移所有者连接
 * @param {(body: object) => Promise<{ status: number, body: any }>} sendCommand 命令入口
 * @param {{ teamId: string, appId: string }} workspace 夹具工作区
 * @param {string} root 工作区主干头（提交任务时的预期头）
 * @param {string} [operationId] 重试用的操作 ID，默认新生成
 */
export async function idempotentRetry(owner, sendCommand, workspace, root, operationId = randomUUID()) {
  const scope = [workspace.teamId, workspace.appId];
  const submit = () => sendCommand({ operationId, type: 'task', id: 'retry-task', name: '重试', expectedHead: root });
  // 数量转成 int：node-postgres 把 bigint 当字符串返回，检查项按数字 1 严格比较
  const tasksOf = async () => {
    const { rows } = await owner.query(
      "SELECT count(*)::int AS count FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2 AND id = 'retry-task'",
      scope
    );
    return rows[0].count;
  };
  // 把这次操作的回执改成「几天前」；找不到回执时报错，免得时刻没调成却把重试当成通过
  const age = async days => {
    const { rowCount } = await owner.query(
      'UPDATE admin_private.operations SET at = (extract(epoch FROM now()) * 1000)::bigint - $4::bigint WHERE team_id = $1 AND app_id = $2 AND operation_id = $3',
      [...scope, operationId, days * day]
    );
    if (rowCount !== 1) throw new RetentionCheckError(`找不到操作 ${operationId} 的回执，无法把它改成 ${days} 天前`);
  };
  const original = await submit();
  await age(29);
  const within = await submit();
  const tasksAfterRetry = await tasksOf();
  await age(31);
  const beyond = await submit();
  return { original, within, tasksAfterRetry, beyond };
}
