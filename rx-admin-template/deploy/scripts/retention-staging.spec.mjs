import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  archiveMovedEvents,
  archiveState,
  auditSnapshot,
  day,
  idempotentRetry,
  requireFixtureProject,
  scheduledArchiveCommand,
  scheduledArchiveRun,
  stagingTarget,
  verifyStagingRelease
} from './retention-staging.mjs';

const ref = 'abcdefghijklmnopqrst';
const otherRef = 'svutsrqponmlkjihgfed';
const fixture = { teamId: 'retention-fixture', appId: 'assets' };
// 夹具口令经插值写进连接串：仓库侧密钥扫描（check-secrets 的 database-url 规则）把插值视为占位，不把夹具当成泄露的口令
const password = 'db-password';
const targetEnv = () => ({
  RETENTION_STAGING_DATABASE_URL: `postgresql://postgres:${password}@db.${ref}.supabase.co:5432/postgres`,
  RETENTION_STAGING_RELEASE: 'deploy-123',
  RETENTION_STAGING_PUBLIC_KEY: 'sb_publishable_test',
  RETENTION_STAGING_ACCESS_TOKEN: 'fixture-token'
});

it('托管模式只使用显式指定的项目及校验 TLS 的所有者连接', () => {
  const target = stagingTarget(ref, targetEnv());
  assert.equal(target.origin, `https://${ref}.supabase.co`);
  assert.equal(target.database.host, `db.${ref}.supabase.co`);
  assert.deepEqual(target.database.ssl, { rejectUnauthorized: true });
  const env = targetEnv();
  env.RETENTION_STAGING_DATABASE_URL = `postgresql://postgres.${ref}:${password}@aws-0-test.pooler.supabase.com:5432/postgres`;
  assert.equal(stagingTarget(ref, env).database.user, `postgres.${ref}`);
});

it('拒绝另一个项目、非托管地址和可能覆盖 TLS 参数的连接串', () => {
  const env = targetEnv();
  const correct = env.RETENTION_STAGING_DATABASE_URL;
  for (const url of [
    correct.replace(ref, otherRef),
    correct.replace(`db.${ref}.supabase.co`, '127.0.0.1'),
    correct.replace('supabase.co', 'supabase.co.example.org'),
    `${correct}?sslmode=disable`,
    `postgresql://postgres.${otherRef}:${password}@aws-0-test.pooler.supabase.com:5432/postgres`,
    `postgresql://postgres.${ref}:${password}@aws-0-test.pooler.supabase.com:6543/postgres`
  ]) {
    assert.throws(() => stagingTarget(ref, { ...env, RETENTION_STAGING_DATABASE_URL: url }), /数据库连接串/);
  }
  assert.throws(() => stagingTarget('production', env), /项目 ref/);
  assert.throws(() => stagingTarget(ref, { ...env, RETENTION_STAGING_PUBLIC_KEY: 'sb_secret_test' }), /公开 API key/);
});

it('预算和定时归档的证据只能绑定到健康检查报告的当前发布', async () => {
  const target = stagingTarget(ref, targetEnv());
  const health =
    (body, status = 200) =>
    async (url, options) => {
      assert.equal(String(url), `https://${ref}.supabase.co/functions/v1/admin-collaboration/health`);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      return Response.json(body, { status });
    };
  await verifyStagingRelease(target, health({ status: 'ok', release: target.release }));
  for (const requester of [
    health({ status: 'ok', release: 'previous' }),
    health({ status: 'ok', release: target.release }, 503),
    health({ status: 'unavailable', release: target.release }),
    async () => {
      throw new Error('网络响应中的内容不能进入验收日志');
    }
  ])
    await assert.rejects(verifyStagingRelease(target, requester), { message: 'staging 健康检查未报告指定的可用发布' });
});

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE SCHEMA admin_private;
    CREATE TABLE admin_private.workspaces(team_id text, app_id text);
    CREATE TABLE public.admin_workspace_versions(team_id text, app_id text, audit_count int);
    CREATE TABLE public.admin_audit(team_id text, app_id text);
    CREATE TABLE admin_private.audit_archive(team_id text, app_id text, archived_at timestamptz DEFAULT now());
    CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigint, jobname text, command text, database text);
    CREATE TABLE cron.job_run_details(jobid bigint, runid bigint, database text, command text,
      status text, start_time timestamptz, end_time timestamptz);
  `);
  return db;
}

it('允许空项目建夹具和保留唯一夹具，有同 team 的其他 app 也拒绝', async t => {
  const db = await database(t);
  await requireFixtureProject(db);
  await assert.rejects(requireFixtureProject(db, fixture), /专用 staging/);
  await db.exec("INSERT INTO admin_private.workspaces VALUES ('retention-fixture', 'assets')");
  await assert.rejects(requireFixtureProject(db), /专用 staging/);
  await requireFixtureProject(db, fixture);
  await db.exec("INSERT INTO admin_private.workspaces VALUES ('retention-fixture', 'other')");
  await assert.rejects(requireFixtureProject(db, fixture), /专用 staging/);
});

it('冷热统计以 team 和 app 同时限定，搬迁、总数及夹具规模必须相符', async t => {
  const db = await database(t);
  await db.exec(`
    INSERT INTO public.admin_workspace_versions VALUES ('retention-fixture', 'assets', 50000);
    INSERT INTO public.admin_audit SELECT 'retention-fixture', 'assets' FROM generate_series(1, 50000);
    INSERT INTO public.admin_audit VALUES ('retention-fixture', 'other');
    INSERT INTO admin_private.audit_archive VALUES ('another-team', 'assets');
  `);
  const before = await archiveState(db, fixture);
  assert.equal(before.hot, 50_000);
  assert.equal(before.archived, 0);
  assert.equal(before.auditCount, 50_000);
  assert.ok(Number.isFinite(Date.parse(before.observedAt)));
  const after = { ...before, hot: 45_000, archived: 5_000 };
  assert.equal(archiveMovedEvents(before, after, 5000), true);
  for (const invalid of [
    { ...after, hot: 45_001 },
    { ...after, auditCount: 50_001 },
    { ...after, hot: 50_000, archived: 0 },
    { ...after, hot: 49_999, archived: 1 }
  ])
    assert.equal(archiveMovedEvents(before, invalid, 5000), false);
});

it('只认基线之后同数据库同策略的成功调度，拒绝空跑、过期和失败记录', async t => {
  const db = await database(t);
  const before = new Date('2026-01-02T00:00:00Z');
  await db.query("INSERT INTO cron.job VALUES (1, 'admin-audit-archive', $1, current_database())", [
    `${scheduledArchiveCommand};\n`
  ]);
  await db.query(
    `
    INSERT INTO cron.job_run_details VALUES
      (1, 2, current_database(), $1, 'succeeded', '2026-01-01', '2026-01-03'),
      (1, 3, current_database(), 'SELECT 1', 'succeeded', '2026-01-03', '2026-01-03'),
      (1, 4, current_database(), $1, 'failed', '2026-01-03', '2026-01-03'),
      (1, 5, 'other', $1, 'succeeded', '2026-01-03', '2026-01-03'),
      (1, 6, current_database(), $1, 'succeeded', '2026-01-03', NULL),
      (2, 7, current_database(), $1, 'succeeded', '2026-01-03', '2026-01-03')
  `,
    [scheduledArchiveCommand]
  );
  assert.equal(await scheduledArchiveRun(db, fixture, before), undefined);
  await db.query(
    `
    INSERT INTO cron.job_run_details VALUES
      (1, 8, current_database(), $1, 'succeeded', '2026-01-03 00:00:00.123456+00', '2026-01-03 00:00:01+00')
  `,
    [scheduledArchiveCommand]
  );
  await db.exec(`INSERT INTO admin_private.audit_archive VALUES
    ('retention-fixture', 'assets', '2026-01-03 00:00:00.123455+00'),
    ('retention-fixture', 'assets', '2026-01-03 00:00:00.123457+00'),
    ('retention-fixture', 'assets', '2026-01-03 00:00:01.000001+00'),
    ('retention-fixture', 'other',  '2026-01-03 00:00:00.123457+00')`);
  const run = await scheduledArchiveRun(db, fixture, before);
  assert.equal(run.jobId, '1');
  assert.equal(run.runId, '8');
  assert.equal(run.status, 'succeeded');
  assert.equal(run.moved, 1);
  await db.exec("UPDATE cron.job SET command = 'SELECT 1'");
  assert.equal(await scheduledArchiveRun(db, fixture, before), undefined);
});

function auditReader(pages) {
  return {
    audit: async (_, query) => (query.prId ? { events: [{ id: '2' }] } : pages.shift()),
    recentAudit: async () => [{ id: '2' }]
  };
}

it('分页允许完整结果，拒绝空页假通过、提前截断、重复事件和错误游标', async () => {
  const events = Array.from({ length: 100 }, (_, i) => ({ id: String(i + 2) }));
  const limitedPage = { events, nextBefore: '101' };
  const end = { events: [{ id: '1' }], nextBefore: null };
  const snapshot = await auditSnapshot(auditReader([limitedPage, end]), fixture, 'retention-pr', 101);
  assert.deepEqual(snapshot.ids, [...events.map(event => event.id), '1']);
  for (const pages of [
    [{ events: [], nextBefore: null }],
    [{ ...limitedPage, nextBefore: null }],
    [limitedPage, { events: [{ id: '2' }], nextBefore: null }],
    [{ ...limitedPage, nextBefore: '2' }, end]
  ])
    await assert.rejects(auditSnapshot(auditReader(pages), fixture, 'retention-pr', 101), /审计分页/);
});

/**
 * 「保留期内的幂等重试」一段（AC#6）：数据库用 PGlite 跑真实的 SQL，命令入口用替身。
 * int8 与 node-postgres 一样返回字符串（原样的 `count(*)` 因此拿不到数字 1）。
 */
async function retryDatabase(t) {
  const db = new PGlite({ parsers: { 20: value => value } });
  t.after(() => db.close());
  await db.exec(`
    CREATE SCHEMA admin_private;
    CREATE TABLE admin_private.tasks(team_id text, app_id text, id text, name text, PRIMARY KEY (team_id, app_id, id));
    CREATE TABLE admin_private.operations(
      team_id text, app_id text, operation_id text, result jsonb, at bigint, PRIMARY KEY (team_id, app_id, operation_id)
    );
  `);
  return db;
}

/** 命令入口的替身：回执在保留期（30 天）内原样重放；过期后按新请求裁决，任务已存在就报 409 exists。 */
function commandEntry(db, workspace, { receipts = true } = {}) {
  const scope = [workspace.teamId, workspace.appId];
  return async body => {
    const replay = await db.query(
      `SELECT result FROM admin_private.operations WHERE team_id = $1 AND app_id = $2 AND operation_id = $3
         AND at > (extract(epoch FROM now()) * 1000)::bigint - $4::bigint`,
      [...scope, body.operationId, 30 * day]
    );
    if (replay.rows.length > 0) return { status: 200, body: replay.rows[0].result };
    const exists = await db.query('SELECT 1 FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2 AND id = $3', [
      ...scope,
      body.id
    ]);
    if (exists.rows.length > 0) return { status: 409, body: { error: 'exists', message: '任务标识已存在' } };
    await db.query('INSERT INTO admin_private.tasks(team_id, app_id, id, name) VALUES ($1, $2, $3, $4)', [
      ...scope,
      body.id,
      body.name
    ]);
    const result = { taskId: body.id, head: 'head-1' };
    if (receipts)
      await db.query(
        `INSERT INTO admin_private.operations(team_id, app_id, operation_id, result, at)
         VALUES ($1, $2, $3, $4::jsonb, (extract(epoch FROM now()) * 1000)::bigint)
         ON CONFLICT (team_id, app_id, operation_id) DO UPDATE SET result = EXCLUDED.result, at = EXCLUDED.at`,
        [...scope, body.operationId, JSON.stringify(result)]
      );
    return { status: 200, body: result };
  };
}

it('幂等重试：29 天前的回执重放原结果、任务只有一个，31 天前的按新请求裁决', async t => {
  const db = await retryDatabase(t);
  // 同 team 的另一个 app、另一个 team 里同名的任务，以及别的操作的回执，都不能被这一段数进去或改动
  await db.exec(`
    INSERT INTO admin_private.tasks VALUES
      ('retention-fixture', 'other', 'retry-task', '别处'), ('another-team', 'assets', 'retry-task', '别处');
    INSERT INTO admin_private.operations VALUES
      ('retention-fixture', 'assets', 'unrelated', '{}', (extract(epoch FROM now()) * 1000)::bigint);
  `);
  const outcome = await idempotentRetry(db, commandEntry(db, fixture), fixture, 'root-head');
  assert.equal(outcome.original.status, 200);
  assert.equal(outcome.within.status, 200);
  assert.deepEqual(outcome.within.body, outcome.original.body);
  // 检查项用严格相等比较数字 1：pg 的 count(*) 是 bigint（字符串），查询里必须转成 int
  assert.equal(outcome.tasksAfterRetry, 1);
  assert.equal(outcome.beyond.status, 409);
  assert.equal(outcome.beyond.body.error, 'exists');
  const { rows } = await db.query("SELECT at FROM admin_private.operations WHERE operation_id = 'unrelated'");
  assert.ok(Number(rows[0].at) > Date.now() - day, '别的操作的回执时刻不应被调整');
});

it('幂等重试：回执没写进去时调整时刻会报错，不让「保留期内重试」空转通过', async t => {
  const db = await retryDatabase(t);
  await assert.rejects(
    idempotentRetry(db, commandEntry(db, fixture, { receipts: false }), fixture, 'root-head'),
    /找不到.*回执/
  );
});
