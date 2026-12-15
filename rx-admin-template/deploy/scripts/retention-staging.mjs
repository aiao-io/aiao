import { randomUUID } from 'node:crypto';
import { request } from './lib/process.mjs';

/** 一天的毫秒数：回执保留期（30 天）与预演里「几天前」的时刻都按它换算。 */
export const day = 86_400_000;
export const fixtureScale = Object.freeze({ receipts: 20_000, expired: 5_000, audit: 50_000, notices: 10_000 });
export const stagingPolicy = Object.freeze({ afterDays: 90, keepLatest: 20_000, batch: 5_000 });
export const scheduledArchiveJob = 'admin-audit-archive';
export const scheduledArchiveCommand = `SELECT admin_private.archive_audit(interval '${stagingPolicy.afterDays} days', ${stagingPolicy.keepLatest}, ${stagingPolicy.batch})`;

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
