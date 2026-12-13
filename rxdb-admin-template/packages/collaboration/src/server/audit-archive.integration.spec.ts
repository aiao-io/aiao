import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Audit, AuditPage, AuditQuery, Command, Identity } from '../model.js';
import { CollaborationReader } from '../reader.js';
import { assetSchema } from '../schema.testing.js';
import { archiveAudit } from './audit-archive.js';
import { applyMigrations, readMigrations } from './migrate.js';
import { pgReadSource } from './pg-read.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';

/**
 * ADMIN-US-217 AC#6 的审计归档：热表 public.admin_audit 里满足策略（早于若干天，或不在本工作区最新的若干条之内）的事件，
 * 由迁移所有者调用 admin_private.archive_audit() 分批移入归档表 admin_private.audit_archive；只读投影 public.admin_audit_events
 * 合并两张表，浏览器同一个 CollaborationReader 的审计分页与最近一窗在归档前后读到完全相同的结果，可见范围仍只属于可读成员。
 * 归档表与归档函数对客户端角色与协作专用角色一概不可用；审计总数（admin_workspace_versions.audit_count）不随归档变化。
 * 用例按顺序共享同一个库：每一步的策略作用于全部工作区，所以各工作区的事件量与时间都按顺序设计成只有当前用例的工作区受影响。
 */
const run = promisify(execFile);
const container = `admin-audit-archive-${randomUUID()}`;
let started = false;
let pool: pg.Pool;
let repository: CollaborationRepository;
let connection: { host: string; port: number; password: string; database: string };

type Workspace = { teamId: string; appId: string };
const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('archive-admin');
const outsider = person('archive-outsider');
const revoked = person('archive-revoked');
const workspace = (): Workspace => ({ teamId: randomUUID(), appId: 'assets' });
/** 按天数归档：60 条事件从 60 天前排到 1 天前，其中 31 条早于 30 天。 */
const aged = workspace();
/** 按条数归档：301 条近期事件，远多于每个工作区保留的 100 条。 */
const crowded = workspace();
/** 两项策略同时给出：最新的 100 条里也有早于期限的事件，满足任一条件即归档。 */
const mixed = workspace();
/** 归档时有事件被别的事务锁着：跳过它们，下一次再移。 */
const locked = workspace();
const otherTeam = workspace();
const day = 1440;

const entry = (target: Workspace) => ({ ...target, name: 'Archive' });
const reader = (who: Identity) => new CollaborationReader(() => pgReadSource(pool, who.id));
const op = (actor: Identity, target: Workspace, data: Record<string, unknown>) =>
  repository.operation(actor, target.teamId, target.appId, { operationId: randomUUID(), ...data } as Command);

/** 以 PostgREST 的方式在一个只读事务里扮演某个身份：登录用户为 authenticated 角色加 JWT 声明，未登录为 anon。 */
async function as<T>(who: Identity | 'anon', work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (who === 'anon') await client.query('SET LOCAL ROLE anon');
    else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
    }
    return await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
/** 单独一个事务里执行一条语句：成功返回 'ok'，失败返回错误消息。 */
const attempt = (who: Identity | 'anon', sql: string) =>
  as(who, async client => {
    try {
      await client.query(sql);
      return 'ok';
    } catch (error) {
      return (error as Error).message;
    }
  });
/** 某个身份能看到的、属于 `target` 的行数。 */
const visible = (who: Identity, relation: string, target: Workspace) =>
  as(who, async client => {
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.${relation} WHERE team_id = $1 AND app_id = $2`,
      [target.teamId, target.appId]
    );
    return result.rows[0].count;
  });

/** 一条直接写入热表的审计事件：`minutes` 是距今多少分钟；按给出的顺序写入，seq 随之递增。 */
interface Seeded {
  id: string;
  minutes: number;
  prId: string | null;
  threadId: string | null;
}
/** `count` 条事件：每隔 `every.pr` 条属于 `pr-<组>`，每隔 `every.thread` 条属于 `thread-<组>`。 */
const events = (
  prefix: string,
  count: number,
  minutes: (index: number) => number,
  every: { pr: number; thread: number },
  group = prefix
): Seeded[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    minutes: minutes(index),
    prId: index % every.pr === 0 ? `pr-${group}` : null,
    threadId: index % every.thread === 0 ? `thread-${group}` : null
  }));
async function seed(target: Workspace, rows: readonly Seeded[]) {
  await pool.query(
    `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at, pr_id, thread_id)
     SELECT $1, $2, e.id, $3, 'reply',
       jsonb_build_object('id', e.id, 'actorId', $3::text, 'action', 'reply', 'operationId', 'op-' || e.id,
         'at', e.ordinal, 'details', '{}'::jsonb),
       now() - make_interval(mins => e.minutes), e.pr_id, e.thread_id
     FROM unnest($4::text[], $5::integer[], $6::text[], $7::text[]) WITH ORDINALITY AS e(id, minutes, pr_id, thread_id, ordinal)
     ORDER BY e.ordinal`,
    [
      target.teamId,
      target.appId,
      admin.id,
      rows.map(row => row.id),
      rows.map(row => row.minutes),
      rows.map(row => row.prId),
      rows.map(row => row.threadId)
    ]
  );
}

/** 一种查询从新到旧逐页读完：每一页的事件与游标都记下。 */
async function pages(who: Identity, target: Workspace, query: Omit<AuditQuery, 'before'>) {
  const found: { events: Audit[]; nextBefore: string | null }[] = [];
  let before: string | null = null;
  do {
    const page = await reader(who).audit(entry(target), before === null ? query : { ...query, before });
    found.push(page);
    before = page.nextBefore;
  } while (before !== null);
  return found;
}
/** 浏览器读到的全部审计：最近一窗、全部事件，以及按 PR、按线程筛选的分页（页大小各不相同，游标会落在冷热两边）。 */
async function readings(who: Identity, target: Workspace, group: string) {
  return {
    recent: await reader(who).recentAudit(entry(target)),
    all: await pages(who, target, { limit: 7 }),
    pr: await pages(who, target, { prId: `pr-${group}`, limit: 4 }),
    thread: await pages(who, target, { threadId: `thread-${group}`, limit: 3 })
  };
}
/** 热表或归档表里某个工作区的事件 ID（按 seq）。 */
const ids = async (relation: 'public.admin_audit' | 'admin_private.audit_archive', target: Workspace) =>
  (
    await pool.query<{ id: string }>(`SELECT id FROM ${relation} WHERE team_id = $1 AND app_id = $2 ORDER BY seq`, [
      target.teamId,
      target.appId
    ])
  ).rows.map(row => row.id);
/** 一个工作区全部审计行的原样内容（热表与归档表合起来，按 seq）：归档只是搬家，任何一列都不变。 */
const rowsOf = async (target: Workspace) =>
  (
    await pool.query(
      `SELECT team_id, app_id, id, actor_id, action, details, created_at, seq, pr_id, thread_id FROM public.admin_audit
         WHERE team_id = $1 AND app_id = $2
       UNION ALL
       SELECT team_id, app_id, id, actor_id, action, details, created_at, seq, pr_id, thread_id FROM admin_private.audit_archive
         WHERE team_id = $1 AND app_id = $2
       ORDER BY seq`,
      [target.teamId, target.appId]
    )
  ).rows;
/** 以迁移所有者调用一次归档函数，返回这一批移动的行数。 */
const archive = async (olderThan: string | null, keepLatest: number | null, batch: number | null) =>
  (
    await pool.query<{ moved: number }>(
      'SELECT admin_private.archive_audit($1::interval, $2::integer, $3::integer) AS moved',
      [olderThan, keepLatest, batch]
    )
  ).rows[0].moved;
/** 全部工作区的版本行：修订号与审计总数。 */
const versions = async () =>
  (
    await pool.query(
      'SELECT team_id, app_id, revision, audit_count FROM public.admin_workspace_versions ORDER BY team_id, app_id'
    )
  ).rows;
let initialVersions: unknown[] = [];

/**
 * 归档涉及的结构（列、索引、约束、行级安全开关与授权、策略、投影定义、函数定义与授权）与两张表的数据：
 * 授权按（受权者, 权限）排序后比较，重复 REVOKE / GRANT 只会改变 ACL 里的先后，不算变化。
 */
async function signature() {
  const structure = await pool.query<{ kind: string; name: string; detail: string }>(`
    WITH relations(relation) AS (
      VALUES ('admin_private.audit_archive'::regclass), ('public.admin_audit_events'::regclass), ('public.admin_audit'::regclass)
    )
    SELECT 'column' AS kind, a.attrelid::regclass::text || '.' || a.attname AS name,
      format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
        || ':' || a.attidentity::text AS detail
    FROM pg_attribute a JOIN relations r ON r.relation = a.attrelid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped
    UNION ALL SELECT 'index', i.indexrelid::regclass::text, pg_get_indexdef(i.indexrelid)
    FROM pg_index i JOIN relations r ON r.relation = i.indrelid
    UNION ALL SELECT 'constraint', k.conrelid::regclass::text || '.' || k.conname, pg_get_constraintdef(k.oid)
    FROM pg_constraint k JOIN relations r ON r.relation = k.conrelid
    UNION ALL SELECT 'relation', c.oid::regclass::text, c.relrowsecurity || ':' || coalesce(array_to_string(c.reloptions, ','), '')
      || ':' || coalesce((SELECT string_agg(e.entry, ',' ORDER BY e.entry) FROM (SELECT
          CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE x.grantee::regrole::text END || '=' || x.privilege_type AS entry
          FROM aclexplode(c.relacl) x) e), '')
    FROM pg_class c JOIN relations r ON r.relation = c.oid
    UNION ALL SELECT 'policy', p.polrelid::regclass::text || '.' || p.polname,
      p.polcmd::text || ':' || p.polroles::regrole[]::text || ':' || coalesce(pg_get_expr(p.polqual, p.polrelid), '')
        || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
    FROM pg_policy p JOIN relations r ON r.relation = p.polrelid
    UNION ALL SELECT 'view', 'public.admin_audit_events', pg_get_viewdef('public.admin_audit_events'::regclass)
    UNION ALL SELECT 'function', f.oid::regprocedure::text, pg_get_functiondef(f.oid) || ':'
      || coalesce((SELECT string_agg(e.entry, ',' ORDER BY e.entry) FROM (SELECT
          CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE x.grantee::regrole::text END || '=' || x.privilege_type AS entry
          FROM aclexplode(f.proacl) x) e), '')
    FROM pg_proc f WHERE f.oid = 'admin_private.archive_audit(interval, integer, integer)'::regprocedure
      OR (f.proname = 'admin_audit_page' AND f.pronamespace = 'public'::regnamespace)
    ORDER BY 1, 2`);
  const data = await pool.query(`SELECT
    (SELECT md5(coalesce(string_agg(to_jsonb(a)::text, ',' ORDER BY a.team_id, a.app_id, a.id), '')) FROM public.admin_audit a) AS hot,
    (SELECT md5(coalesce(string_agg(to_jsonb(r)::text, ',' ORDER BY r.team_id, r.app_id, r.id), ''))
      FROM admin_private.audit_archive r) AS archived,
    (SELECT count(*)::int FROM admin_private.audit_archive) AS archived_rows`);
  return { structure: structure.rows, data: data.rows[0] as Record<string, unknown> };
}

beforeAll(async () => {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    'supabase/postgres:17.6.1.136'
  ]);
  started = true;
  const { stdout } = await run('docker', ['port', container, '5432']);
  connection = { host: '127.0.0.1', port: Number(stdout.trim().split(':').at(-1)), password, database: 'postgres' };
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 6, connectionTimeoutMillis: 2000 });
  await vi.waitFor(
    async () => {
      await pool.query('SELECT 1');
    },
    { timeout: 45000, interval: 500 }
  );
  const superuser = new pg.Client({ ...connection, user: 'supabase_admin' });
  await superuser.connect();
  try {
    await installRealtime(superuser);
  } finally {
    await superuser.end();
  }
  await applyMigrations(pool);
  repository = new CollaborationRepository(pool);
  for (const [target, owner] of [
    [aged, admin],
    [crowded, admin],
    [mixed, admin],
    [locked, admin],
    [otherTeam, outsider]
  ] as const)
    await repository.initialize({
      ...target,
      name: 'Archive',
      bootstrapKey: randomUUID(),
      admin: owner,
      schema: assetSchema
    });
  // 按天数归档的工作区：初始化事件（最早写入、时间是现在）之后是 60 条从 60 天前到 1 天前的事件（错开半天，避开期限边界），
  // 再由真实命令写下几条近期事件：邀请、接受与撤销一名成员
  await seed(
    aged,
    events('aged', 60, index => (60 - index) * day + day / 2, { pr: 3, thread: 4 })
  );
  await op(admin, aged, {
    type: 'invite',
    id: 'revoked',
    email: revoked.email,
    permissions: ['read'],
    tokenHash: 'token-hash-revoked',
    expiresAt: Date.now() + 3600000,
    expectedVersion: 0
  });
  await op(revoked, aged, { type: 'accept_invite', id: 'revoked', tokenHash: 'token-hash-revoked' });
  await op(admin, aged, { type: 'member', userId: revoked.id, permissions: [], active: false, expectedGeneration: 1 });
  await seed(
    crowded,
    events('crowded', 300, index => 300 - index, { pr: 5, thread: 7 })
  );
  initialVersions = await versions();
}, 90000);
afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['stop', container]);
}, 20000);

describe('ADMIN-US-217 AC#6：审计按策略归档且仍可查询', () => {
  it('按天数：早于期限的事件整行移入归档表，其余留在热表；浏览器读到的审计与归档前完全相同', async () => {
    const before = await readings(admin, aged, 'aged');
    const rows = await rowsOf(aged);
    const hot = await ids('public.admin_audit', aged);
    const expected = (
      await pool.query<{ id: string }>(
        `SELECT id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND created_at < now() - interval '30 days'
         ORDER BY seq`,
        [aged.teamId, aged.appId]
      )
    ).rows.map(row => row.id);
    expect(expected).toEqual(Array.from({ length: 31 }, (_, index) => `aged-${index}`));
    expect(await archive('30 days', null, 1000)).toBe(31);
    expect(await ids('admin_private.audit_archive', aged)).toEqual(expected);
    expect(await ids('public.admin_audit', aged)).toEqual(hot.filter(id => !expected.includes(id)));
    expect(await rowsOf(aged)).toEqual(rows);
    // 最近一窗（50 条）与分页的游标都跨过冷热边界：归档前后逐页、逐条相同
    expect(before.recent.map(event => event.id)).toContain('aged-30');
    expect(await readings(admin, aged, 'aged')).toEqual(before);
    // 投影合并两张表；只读热表（旧版前端读的 admin_audit）的话，归档的事件就读不到了
    expect(await visible(admin, 'admin_audit_events', aged)).toBe(rows.length);
    expect(await visible(admin, 'admin_audit', aged)).toBe(rows.length - 31);
  });

  it('按条数：每个工作区热表只留最新的若干条；一次至多移一批（从最旧的起），重复执行把剩余的移完', async () => {
    const before = await readings(admin, crowded, 'crowded');
    const rows = await rowsOf(crowded);
    const hot = await ids('public.admin_audit', crowded);
    expect(hot).toHaveLength(301);
    // 其余工作区的热表都不超过 100 条，不受影响
    expect(await archive(null, 100, 50)).toBe(50);
    expect(await ids('admin_private.audit_archive', crowded)).toEqual(hot.slice(0, 50));
    expect(await archiveAudit(pool, { afterDays: null, keepLatest: 100, batch: 50 })).toBe(151);
    expect(await ids('public.admin_audit', crowded)).toEqual(hot.slice(201));
    expect(await ids('admin_private.audit_archive', crowded)).toEqual(hot.slice(0, 201));
    expect(await rowsOf(crowded)).toEqual(rows);
    expect(await readings(admin, crowded, 'crowded')).toEqual(before);
  });

  it('两项都给时满足任一条件即归档：最新的若干条里早于期限的事件也移走', async () => {
    // 120 条近期事件之后，再写入 10 条时间早于 40 天的事件（例如补录）：它们的 seq 最大，在最新的 100 条之内
    await seed(mixed, [
      ...events('mixed', 120, index => 120 - index, { pr: 6, thread: 8 }),
      ...events('mixed-old', 10, index => 40 * day + index * 60, { pr: 2, thread: 3 }, 'mixed')
    ]);
    const before = await readings(admin, mixed, 'mixed');
    const rows = await rowsOf(mixed);
    const hot = await ids('public.admin_audit', mixed);
    expect(hot).toHaveLength(131);
    // 不在最新 100 条之内的：初始化事件与最早的 30 条近期事件；早于 30 天的：最后写入的 10 条
    expect(await archiveAudit(pool, { afterDays: 30, keepLatest: 100, batch: 5000 })).toBe(41);
    expect(await ids('admin_private.audit_archive', mixed)).toEqual([...hot.slice(0, 31), ...hot.slice(121)]);
    expect(await ids('public.admin_audit', mixed)).toEqual(hot.slice(31, 121));
    expect(await rowsOf(mixed)).toEqual(rows);
    expect(await readings(admin, mixed, 'mixed')).toEqual(before);
  });

  it('选行时跳过被其他事务锁住的事件：下一次再移，读取照常', async () => {
    await seed(
      locked,
      events('locked', 6, index => (45 + index) * day, { pr: 2, thread: 3 })
    );
    const before = await readings(admin, locked, 'locked');
    const hot = await ids('public.admin_audit', locked);
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM public.admin_audit WHERE team_id = $1 AND id = ANY($2::text[]) FOR UPDATE', [
        locked.teamId,
        ['locked-1', 'locked-4']
      ]);
      expect(await archive('30 days', null, 100)).toBe(4);
      expect(await ids('public.admin_audit', locked)).toEqual([hot[0], 'locked-1', 'locked-4']);
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
    expect(await archive('30 days', null, 100)).toBe(2);
    expect(await ids('public.admin_audit', locked)).toEqual([hot[0]]);
    expect(await readings(admin, locked, 'locked')).toEqual(before);
  });

  it('策略已满足时重跑不再移动任何行；审计总数（含归档）与修订号不随归档变化', async () => {
    for (const [olderThan, keepLatest] of [
      ['30 days', null],
      [null, 100],
      ['30 days', 100]
    ] as const)
      expect(await archive(olderThan, keepLatest, 5000), `${olderThan} / ${keepLatest}`).toBe(0);
    expect(await versions()).toEqual(initialVersions);
  });

  it('归档的事件只对本工作区的可读成员可见：跨团队、被撤成员读不到，匿名无权，归档表本身谁都不能直接读', async () => {
    expect(await ids('admin_private.audit_archive', aged)).toHaveLength(31);
    expect(await visible(admin, 'admin_audit_events', aged)).toBe((await rowsOf(aged)).length);
    for (const who of [outsider, revoked]) expect(await visible(who, 'admin_audit_events', aged), who.email).toBe(0);
    // 跨团队的身份本身有效：它看得到自己的工作区
    expect(await visible(outsider, 'admin_audit_events', otherTeam)).toBe(1);
    expect(await visible(admin, 'admin_audit_events', otherTeam)).toBe(0);
    expect(await attempt('anon', 'SELECT 1 FROM public.admin_audit_events LIMIT 1')).toMatch(/permission denied/);
    for (const who of [admin, 'anon'] as const)
      expect(await attempt(who, 'SELECT 1 FROM admin_private.audit_archive LIMIT 1')).toMatch(/permission denied/);
    for (const sql of ['DELETE FROM public.admin_audit_events', "UPDATE public.admin_audit_events SET action = 'x'"])
      expect(await attempt(admin, sql), sql).toMatch(/permission denied|cannot (delete from|update) view/);
  });

  it('归档函数只给迁移所有者：登录用户、匿名与协作专用角色都不能调用，专用角色也读不到归档表与投影', async () => {
    const fn = 'admin_private.archive_audit(interval, integer, integer)';
    for (const role of ['public', 'anon', 'authenticated', serviceRole])
      expect(
        (await pool.query('SELECT has_function_privilege($1, $2, $3) AS allowed', [role, fn, 'EXECUTE'])).rows[0],
        role
      ).toEqual({ allowed: false });
    for (const role of ['anon', 'authenticated', serviceRole])
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])
        expect(
          (
            await pool.query('SELECT has_table_privilege($1, $2, $3) AS allowed', [
              role,
              'admin_private.audit_archive',
              privilege
            ])
          ).rows[0],
          `${role} ${privilege}`
        ).toEqual({ allowed: false });
    expect(await attempt(admin, "SELECT admin_private.archive_audit(interval '1 day')")).toMatch(/permission denied/);
    const password = randomUUID();
    await pool.query(await servicePasswordStatement(password));
    const service = new pg.Client({ ...connection, user: serviceRole, password });
    await service.connect();
    try {
      for (const sql of [
        'SELECT * FROM admin_private.audit_archive',
        'DELETE FROM admin_private.audit_archive',
        'SELECT * FROM public.admin_audit_events',
        "SELECT admin_private.archive_audit(interval '1 day')"
      ])
        await expect(service.query(sql), sql).rejects.toThrow(/permission denied/);
    } finally {
      await service.end();
    }
  });

  it('参数不合法时报错，什么都不移：两项都为空、保留条数为负、期限不为正、批量小于 1', async () => {
    const archived = await signature();
    for (const [olderThan, keepLatest, batch] of [
      [null, null, 10],
      [null, -1, 10],
      ['0 days', null, 10],
      ['-1 day', null, 10],
      ['30 days', null, 0],
      ['30 days', null, null]
    ] as const)
      await expect(archive(olderThan, keepLatest, batch), `${olderThan} / ${keepLatest} / ${batch}`).rejects.toThrow(
        /archive_audit/
      );
    expect(await signature()).toEqual(archived);
  });

  it('迁移整套重跑（正序两次、再倒序一次）后归档表、投影、函数与授权不变，热表与归档里的数据一行不动', async () => {
    const before = await signature();
    expect(before.structure.filter(row => row.kind === 'index').map(row => row.name)).toEqual(
      expect.arrayContaining([
        'admin_private.audit_archive_pkey',
        'admin_private.audit_archive_order',
        'admin_private.audit_archive_pr',
        'admin_private.audit_archive_thread',
        'admin_audit_age',
        // 审计筛选（ADMIN-US-259，202612060259）：两张表各有按动作、按操作者（排除订阅与已读的部分索引）、按操作者加动作的索引，
        // 与不带筛选时沿用的部分索引
        ...['action', 'actor', 'actor_action', 'visible'].flatMap(suffix => [
          `admin_audit_${suffix}`,
          `admin_private.audit_archive_${suffix}`
        ])
      ])
    );
    expect(before.data['archived_rows']).toBeGreaterThan(0);
    /** 审计分页读取函数的全部签名：只剩带动作与操作者的一个（旧的六参数签名留着会让 PostgREST 在两个重载之间无法裁决）。 */
    const pageSignatures = async () =>
      (
        await pool.query<{ signature: string }>(
          `SELECT oid::regprocedure::text AS signature FROM pg_proc
           WHERE proname = 'admin_audit_page' AND pronamespace = 'public'::regnamespace`
        )
      ).rows.map(row => row.signature);
    const single = ['admin_audit_page(text,text,bigint,integer,text,text,text[],text)'];
    expect(await pageSignatures()).toEqual(single);
    await applyMigrations(pool);
    await applyMigrations(pool);
    expect(await signature()).toEqual(before);
    expect(await pageSignatures()).toEqual(single);
    for (const migration of [...(await readMigrations())].reverse()) await pool.query(migration.sql);
    expect(await signature()).toEqual(before);
    expect(await pageSignatures()).toEqual(single);
    expect(
      (
        await pool.query(
          "SELECT to_regprocedure('public.admin_audit_page(text, text, bigint, integer, text, text)') AS legacy"
        )
      ).rows[0]
    ).toEqual({ legacy: null });
  });
  it('审计分页每页只读一页附近的行：读的行数只与页大小有关，与审计总量、冷热两边各有多少条无关', async () => {
    // AC#6 的部署预演里发现：经 security_barrier 的合并投影分页时，排序与上限推不进 UNION ALL 的两支，每页都要读出游标之前的
    // 全部事件再排序（5 万条审计上每页约 0.2 秒）。这里以 auto_explain 收集每条语句（含读取函数里的嵌套语句）的实际执行计划，
    // 数出扫描热表与归档表读出的行数
    const bulky = workspace();
    await repository.initialize({ ...bulky, name: 'Archive', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    await seed(
      bulky,
      events('bulky', 3000, index => 3000 - index, { pr: 9, thread: 11 })
    );
    // 只有这个工作区超过 1000 条：最旧的 2000 多条移入归档，热表留最新的 1000 条
    while ((await archive(null, 1000, 1000)) === 1000);
    expect((await ids('public.admin_audit', bulky)).length).toBe(1000);
    // 与生产库一样带上统计信息（自动 ANALYZE）：游标按事件 ID 经投影查写入顺序，没有统计时规划器可能放着主键不用、改走只按工作区的索引
    // 再逐行比对 ID（ADMIN-US-259 起读的行数连被过滤掉的一并计入，这种计划会被数出来）
    await pool.query('ANALYZE public.admin_audit, admin_private.audit_archive');
    const scanned = await scanCounter();
    try {
      const measured = new CollaborationReader(() => pgReadSource(scanned.pool, admin.id));
      const limit = 100;
      const bound = 2 * (limit + 1) + 4;
      let before: string | null = null;
      const perPage: number[] = [];
      do {
        scanned.reset();
        const page = await measured.audit(entry(bulky), before === null ? { limit } : { limit, before });
        // 采集自检：读出的事件必然来自扫描过的行，扫描行数不少于本页事件数；执行计划没采到时这里就失败，不让上界断言真空通过
        expect(scanned.rows(), `page ${perPage.length}`).toBeGreaterThanOrEqual(page.events.length);
        perPage.push(scanned.rows());
        before = page.nextBefore;
      } while (before !== null);
      expect(perPage.length).toBeGreaterThan(30);
      expect(Math.min(...perPage), JSON.stringify(perPage)).toBeGreaterThan(0);
      expect(Math.max(...perPage), JSON.stringify(perPage)).toBeLessThanOrEqual(bound);
      for (const query of [{ prId: 'pr-bulky' }, { threadId: 'thread-bulky' }]) {
        scanned.reset();
        const page = await measured.audit(entry(bulky), { ...query, limit });
        expect(page.events.length, JSON.stringify(query)).toBeGreaterThan(0);
        expect(scanned.rows(), JSON.stringify(query)).toBeGreaterThanOrEqual(page.events.length);
        expect(scanned.rows(), JSON.stringify(query)).toBeLessThanOrEqual(bound);
      }
      scanned.reset();
      expect(await measured.recentAudit(entry(bulky))).toHaveLength(50);
      expect(scanned.rows()).toBeGreaterThanOrEqual(50);
      expect(scanned.rows()).toBeLessThanOrEqual(2 * 50 + 4);
    } finally {
      await scanned.pool.end();
    }
  });
});

/** 一条直接写入热表的审计事件：动作与操作者各不相同（ADMIN-US-259 的筛选）。 */
interface Varied {
  id: string;
  action: string;
  actorId: string;
}
/** 按给出的顺序写入热表（seq 随之递增），时间都是现在。 */
async function seedVaried(target: Workspace, rows: readonly Varied[]) {
  await pool.query(
    `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at)
     SELECT $1, $2, e.id, e.actor_id, e.action,
       jsonb_build_object('id', e.id, 'actorId', e.actor_id, 'action', e.action, 'operationId', 'op-' || e.id,
         'at', e.ordinal, 'details', '{}'::jsonb),
       now()
     FROM unnest($3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS e(id, action, actor_id, ordinal)
     ORDER BY e.ordinal`,
    [target.teamId, target.appId, rows.map(row => row.id), rows.map(row => row.action), rows.map(row => row.actorId)]
  );
}
/** 只把这个工作区热表里最旧的 `count` 条原样移入归档表（与归档函数同一种搬法；不经策略，别的工作区不受影响）。 */
async function archiveOldest(target: Workspace, count: number) {
  await pool.query(
    `WITH picked AS (
       SELECT id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 ORDER BY seq LIMIT $3
     ), removed AS (
       DELETE FROM public.admin_audit a USING picked p WHERE a.team_id = $1 AND a.app_id = $2 AND a.id = p.id
       RETURNING a.team_id, a.app_id, a.id, a.actor_id, a.action, a.details, a.created_at, a.seq, a.pr_id, a.thread_id
     )
     INSERT INTO admin_private.audit_archive(team_id, app_id, id, actor_id, action, details, created_at, seq, pr_id, thread_id)
     SELECT * FROM removed`,
    [target.teamId, target.appId, count]
  );
}
/** 一组筛选条件下应读到的事件 ID（新到旧）：直接按两张表的行算，排除升级前写下的订阅与标记通知已读。 */
async function expectedIds(target: Workspace, query: { actions?: readonly string[]; actorId?: string }) {
  return (
    await pool.query<{ id: string }>(
      `SELECT id FROM (
         SELECT id, seq, action, actor_id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2
         UNION ALL
         SELECT id, seq, action, actor_id FROM admin_private.audit_archive WHERE team_id = $1 AND app_id = $2
       ) e
       WHERE e.action NOT IN ('subscribe', 'read_notice')
         AND ($3::text[] IS NULL OR e.action = ANY($3::text[]))
         AND ($4::text IS NULL OR e.actor_id = $4)
       ORDER BY e.seq DESC`,
      [target.teamId, target.appId, query.actions ?? null, query.actorId ?? null]
    )
  ).rows.map(row => row.id);
}
/** 审计页「成员与邀请」类别展开成的动作名（与 `client/audit-text.ts` 的登记表相同）。 */
const memberActions = ['invite', 'revoke_invite', 'accept_invite', 'decline_invite', 'member', 'leave'];
/** 筛选用的动作：各类别的几种，加上升级前写下的订阅与标记通知已读。 */
const variedActions = [
  'invite',
  'member',
  'task',
  'upload',
  'reply',
  'subscribe',
  'merge',
  'read_notice',
  'leave',
  'policy'
];
const variedActors = [admin.id, outsider.id, revoked.id];
/** `count` 条事件：动作与操作者按两种不同的步长轮换，各种组合都出现；最新的 `legacy` 条全是订阅与标记通知已读。 */
const varied = (prefix: string, count: number, legacy: number): Varied[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    action:
      index >= count - legacy ? ['subscribe', 'read_notice'][index % 2] : variedActions[index % variedActions.length],
    actorId: variedActors[index % variedActors.length]
  }));
/** 函数被拒时的 SQLSTATE，成功时为 'ok'（以 `who` 的身份在只读事务里调用读取函数，参数按名传）。 */
const pageCall = (who: Identity, target: Workspace, args: string, values: unknown[] = []) =>
  as(who, async client => {
    try {
      const result = await client.query<{ value: unknown }>(
        `SELECT public.admin_audit_page(p_team_id => $1, p_app_id => $2, p_before => NULL, ${args}) AS value`,
        [target.teamId, target.appId, ...values]
      );
      return { code: 'ok', value: result.rows[0].value };
    } catch (error) {
      return { code: (error as { code?: string }).code, value: undefined };
    }
  });

describe('ADMIN-US-259 AC#4：审计按类别与操作者在服务端筛选', () => {
  const filtered = workspace();
  const queries = [
    {},
    { actions: memberActions },
    { actorId: outsider.id },
    { actions: memberActions, actorId: outsider.id }
  ] as const;
  beforeAll(async () => {
    await repository.initialize({
      ...filtered,
      name: 'Archive',
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
    // 400 条：最旧的 200 条移入归档，游标跨过冷热两边；最新的 40 条是升级前写下的订阅与标记通知已读
    await seedVaried(filtered, varied('filtered', 400, 40));
    await archiveOldest(filtered, 201);
  }, 30000);

  it('四种条件（不带筛选、单类别、单操作者、类别加操作者）逐页读完：跨热表与归档表不漏不重，与直接按两张表的行筛出的结果相同', async () => {
    expect((await ids('admin_private.audit_archive', filtered)).length).toBe(201);
    for (const query of queries) {
      const found = await pages(admin, filtered, { ...query, limit: 9 });
      const read = found.flatMap(page => page.events.map(event => event.id));
      const expected = await expectedIds(filtered, query);
      expect(expected.length, JSON.stringify(query)).toBeGreaterThan(9);
      expect(read, JSON.stringify(query)).toEqual(expected);
      expect(new Set(read).size).toBe(read.length);
      expect(found.every(page => page.events.length <= 9)).toBe(true);
      expect(found.at(-1)!.nextBefore).toBeNull();
    }
  }, 60000);

  it('升级前写下的订阅与标记通知已读不出现：不带筛选、按操作者、点名要这两种动作时都没有；投影 admin_audit_events 同样不含', async () => {
    const legacy = new Set(
      (
        await pool.query<{ id: string }>(
          `SELECT id FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action IN ('subscribe', 'read_notice')
           UNION ALL
           SELECT id FROM admin_private.audit_archive WHERE team_id = $1 AND app_id = $2 AND action IN ('subscribe', 'read_notice')`,
          [filtered.teamId, filtered.appId]
        )
      ).rows.map(row => row.id)
    );
    expect(legacy.size).toBeGreaterThan(40);
    for (const query of [{}, { actorId: admin.id }, { actions: ['subscribe', 'read_notice', 'reply'] }]) {
      const read = (await pages(admin, filtered, { ...query, limit: 100 })).flatMap(page => page.events);
      expect(read.length, JSON.stringify(query)).toBeGreaterThan(0);
      expect(
        read.filter(event => legacy.has(event.id)),
        JSON.stringify(query)
      ).toEqual([]);
    }
    const projected = await as(
      admin,
      async client =>
        (
          await client.query<{ action: string; count: number }>(
            `SELECT action, count(*)::int AS count FROM public.admin_audit_events WHERE team_id = $1 AND app_id = $2
             GROUP BY action`,
            [filtered.teamId, filtered.appId]
          )
        ).rows
    );
    expect(projected.map(row => row.action)).not.toContain('subscribe');
    expect(projected.map(row => row.action)).not.toContain('read_notice');
    expect(projected.reduce((total, row) => total + row.count, 0)).toBe((await expectedIds(filtered, {})).length);
  });

  it('热表的行级策略与审计页同口径（202612100259）：成员直接读热表读不到升级前写下的订阅与标记通知已读，其余动作的行照常读到；热表里确实还有这些行，非成员读到空、匿名被拒', async () => {
    const stored = await pool.query<{ id: string; action: string }>(
      'SELECT id, action FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 ORDER BY seq',
      [filtered.teamId, filtered.appId]
    );
    const legacy = stored.rows.filter(row => ['subscribe', 'read_notice'].includes(row.action));
    // 迁移所有者数得到：热表里这两种动作的行都在（最新的 40 条加按动作轮换里的那些，不是没插进去），其余动作的行也在（不是整张表都读不到）
    expect(legacy.length).toBeGreaterThan(40);
    expect(stored.rows.length).toBeGreaterThan(legacy.length);
    const direct = (who: Identity) =>
      as(
        who,
        async client =>
          (
            await client.query<{ id: string; action: string }>(
              'SELECT id, action FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 ORDER BY seq',
              [filtered.teamId, filtered.appId]
            )
          ).rows
      );
    expect(await direct(admin)).toEqual(stored.rows.filter(row => !legacy.includes(row)));
    for (const who of [outsider, revoked]) expect(await direct(who), who.email).toEqual([]);
    expect(await attempt('anon', 'SELECT id FROM public.admin_audit LIMIT 1')).toMatch(/permission denied/);
  });

  it('入参不合法时报 22023：页大小越界、动作为空、超过 32 个、含空值或是多维数组、按变更请求或讨论筛选时又带动作或操作者；非成员先得到 NULL', async () => {
    const many = Array.from({ length: 33 }, (_, index) => `action_${index}`);
    for (const [args, values] of [
      ['p_limit => 0', []],
      ['p_limit => 102', []],
      ['p_limit => 10, p_actions => $3', [[]]],
      ['p_limit => 10, p_actions => $3', [many]],
      ['p_limit => 10, p_actions => $3', [['invite', null]]],
      ["p_limit => 10, p_actions => '{{invite},{member}}'::text[]", []],
      ["p_limit => 10, p_pr_id => 'pr', p_actions => ARRAY['invite']", []],
      ["p_limit => 10, p_thread_id => 'thread', p_actor_id => $3", [admin.id]]
    ] as const)
      expect((await pageCall(admin, filtered, args, [...values])).code, args).toBe('22023');
    // 32 个动作照常读
    expect((await pageCall(admin, filtered, 'p_limit => 10, p_actions => $3', [many.slice(0, 32)])).code).toBe('ok');
    // 不是这个工作区成员的身份（各自是别的工作区的成员、被撤的成员）：先判定成员资格，入参不合法也只得到 NULL，不泄露任何信息
    for (const who of [outsider, revoked])
      expect(await pageCall(who, filtered, 'p_limit => 10, p_actions => $3', [[]]), who.email).toEqual({
        code: 'ok',
        value: null
      });
  });

  it('筛选后每页只读一页附近的行：不带筛选与按操作者时与审计总量、升级前写下的订阅与已读多少无关，按类别时只再乘以所选的动作数', async () => {
    const heavy = workspace();
    await repository.initialize({ ...heavy, name: 'Archive', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    // 2000 条，最新的 400 条全是订阅与标记通知已读（升级前写下的）；最旧的 1000 条移入归档
    await seedVaried(heavy, varied('heavy', 2000, 400));
    await archiveOldest(heavy, 1001);
    // 与生产库一样带上统计信息（自动 ANALYZE），规划器按真实的分布选索引
    await pool.query('ANALYZE public.admin_audit, admin_private.audit_archive');
    const scanned = await scanCounter();
    try {
      const measured = new CollaborationReader(() => pgReadSource(scanned.pool, admin.id));
      // 页大小取小、最新的 400 条又全是订阅与已读，上界才分得出走没走对索引：不走排除这两类的部分索引时第一页要先读过这 400 条；
      // 按动作筛选不走按动作的索引、或同时按操作者却先按动作取再筛操作者时，读的行数随该动作的总量增长，都超过上界
      const limit = 20;
      const conditions = [...queries, { actions: ['policy'] }, { actions: ['policy'], actorId: outsider.id }] as const;
      for (const query of conditions) {
        const actions = 'actions' in query ? query.actions.length : 1;
        const bound = actions * 2 * (limit + 1) + 4;
        // 按动作筛选时每个动作各扫一次（LATERAL 的循环）：执行计划里的实际行数是每次循环的平均值、取整到整数，乘回循环次数后与真实
        // 行数相差不到循环次数，采集自检按这个误差放宽
        const rounding = 'actions' in query ? 2 * actions : 0;
        let before: string | null = null;
        const perPage: number[] = [];
        do {
          scanned.reset();
          const page: AuditPage = await measured.audit(
            entry(heavy),
            before === null ? { ...query, limit } : { ...query, limit, before }
          );
          expect(scanned.rows() + rounding, `${JSON.stringify(query)} page ${perPage.length}`).toBeGreaterThanOrEqual(
            page.events.length
          );
          perPage.push(scanned.rows());
          before = page.nextBefore;
        } while (before !== null);
        expect(perPage.length, JSON.stringify(query)).toBeGreaterThan(1);
        expect(Math.min(...perPage), JSON.stringify(perPage)).toBeGreaterThan(0);
        expect(Math.max(...perPage), `${JSON.stringify(query)} ${JSON.stringify(perPage)}`).toBeLessThanOrEqual(bound);
      }
    } finally {
      await scanned.pool.end();
    }
  }, 90000);
});

describe('ADMIN-US-259 AC#9：存量评论类事件的正文清除（202612060259 的第 4 步）', () => {
  const legacy = workspace();
  /** 升级前写下的事件：命令字段在详情的 details 里，评论类带正文；`task-b` 不是评论类，带一个同名的键，不该动。 */
  const written: { id: string; action: string; details: Record<string, unknown> }[] = [
    {
      id: 'thread-a',
      action: 'thread',
      details: { type: 'thread', id: 'ta', prId: 'p', body: '旧正文 A', required: true }
    },
    { id: 'reply-a', action: 'reply', details: { type: 'reply', threadId: 'ta', body: '旧回复 A', mentions: ['u'] } },
    { id: 'pr-a', action: 'pr', details: { type: 'pr', id: 'p', title: '标题', description: '旧说明' } },
    { id: 'thread-b', action: 'thread', details: { type: 'thread', id: 'tb', prId: 'p', body: '旧正文 B' } },
    {
      id: 'edit-b',
      action: 'edit_comment',
      details: { type: 'edit_comment', threadId: 'tb', body: '', deleted: true }
    },
    { id: 'task-b', action: 'task', details: { type: 'task', id: 'b', name: '分支', body: '不是评论' } },
    { id: 'reply-c', action: 'reply', details: { type: 'reply', threadId: 'tb', mentions: [] } }
  ];
  const withoutBody = (details: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(details).filter(([key]) => key !== 'body'));
  type Row = { id: string; details: { details: Record<string, unknown> } & Record<string, unknown> };
  beforeAll(async () => {
    await repository.initialize({ ...legacy, name: 'Archive', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    await pool.query(
      `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at)
       SELECT $1, $2, e.id, $3, e.action,
         jsonb_build_object('id', e.id, 'actorId', $3::text, 'action', e.action, 'operationId', 'op-' || e.id,
           'at', e.ordinal, 'details', e.details),
         now()
       FROM unnest($4::text[], $5::text[], $6::jsonb[]) WITH ORDINALITY AS e(id, action, details, ordinal)
       ORDER BY e.ordinal`,
      [
        legacy.teamId,
        legacy.appId,
        admin.id,
        written.map(row => row.id),
        written.map(row => row.action),
        written.map(row => JSON.stringify(row.details))
      ]
    );
    // 最旧的四条（初始化、thread-a、reply-a、pr-a）移入归档表：两张表里都有带正文的行
    await archiveOldest(legacy, 4);
  }, 30000);

  it('只删两张表里发起讨论、回复与编辑评论详情的 body 一个键，其余列与其余键原样（说明不在这一步）；别的动作带同名的键也不动；重跑与整套重跑都一行不动', async () => {
    expect(await ids('admin_private.audit_archive', legacy)).toEqual(expect.arrayContaining(['thread-a', 'reply-a']));
    expect(await ids('public.admin_audit', legacy)).toEqual(expect.arrayContaining(['thread-b', 'edit-b', 'task-b']));
    const before = (await rowsOf(legacy)) as Row[];
    const scrubbed = ['thread-a', 'reply-a', 'thread-b', 'edit-b'];
    const migration = (await readMigrations()).find(item => item.name === '202612060259_audit_log.sql')!;
    await pool.query(migration.sql);
    const after = (await rowsOf(legacy)) as Row[];
    expect(after).toEqual(
      before.map(row =>
        scrubbed.includes(row.id) ?
          { ...row, details: { ...row.details, details: withoutBody(row.details.details) } }
        : row
      )
    );
    expect(after.filter(row => Object.hasOwn(row.details.details, 'body')).map(row => row.id)).toEqual(['task-b']);
    expect(after.find(row => row.id === 'pr-a')!.details.details).toMatchObject({ description: '旧说明' });
    await pool.query(migration.sql);
    expect(await rowsOf(legacy)).toEqual(after);
    await applyMigrations(pool);
    expect(await rowsOf(legacy)).toEqual(after);
  }, 60000);

  it('清除之后读取函数、投影与热表读到的评论类事件都没有正文（可读成员以页面会话读）', async () => {
    const page = await pages(admin, legacy, { limit: 100 });
    const read = JSON.stringify(page.flatMap(item => item.events));
    const projected = await as(admin, async client =>
      JSON.stringify(
        (
          await client.query('SELECT details FROM public.admin_audit_events WHERE team_id = $1 AND app_id = $2', [
            legacy.teamId,
            legacy.appId
          ])
        ).rows
      )
    );
    const hot = await as(admin, async client =>
      JSON.stringify(
        (
          await client.query('SELECT details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2', [
            legacy.teamId,
            legacy.appId
          ])
        ).rows
      )
    );
    for (const text of [read, projected, hot])
      for (const body of ['旧正文 A', '旧回复 A', '旧正文 B']) expect(text).not.toContain(body);
    expect(read).toContain('不是评论');
  });
});

/**
 * 计划树里扫描审计热表与归档表的节点读出的行数之和：交出的行加上被过滤条件或索引复查丢掉的行（ADMIN-US-259：筛选条件没走索引时，
 * 读过又丢掉的行同样要计入），乘以循环次数。
 */
function auditRowsIn(plan: Record<string, unknown>): number {
  const read = ['Actual Rows', 'Rows Removed by Filter', 'Rows Removed by Index Recheck'].reduce(
    (total, key) => total + Number(plan[key] ?? 0),
    0
  );
  const own =
    ['admin_audit', 'audit_archive'].includes(String(plan['Relation Name'])) ? read * Number(plan['Actual Loops']) : 0;
  const children = (plan['Plans'] as Record<string, unknown>[] | undefined) ?? [];
  return own + children.reduce((total, child) => total + auditRowsIn(child), 0);
}
/**
 * 一个只有一条连接的读取池：以超级用户连接并加载 auto_explain，每条语句（含读取函数里的嵌套语句）的实际执行计划以 NOTICE 发回；
 * pgReadSource 在这条连接上照常切换成 authenticated 角色执行浏览器的查询。`rows()` 是上次 `reset()` 以来扫描审计两张表读出的行数。
 */
async function scanCounter() {
  const plans: Record<string, unknown>[] = [];
  const counted = new pg.Pool({ ...connection, user: 'supabase_admin', max: 1 });
  counted.on('connect', client => {
    client.on('notice', notice => {
      const text = notice.message ?? '';
      const start = text.indexOf('{');
      if (text.startsWith('duration:') && start >= 0)
        plans.push(JSON.parse(text.slice(start)) as Record<string, unknown>);
    });
  });
  const client = await counted.connect();
  try {
    await client.query("LOAD 'auto_explain'");
    for (const setting of [
      'auto_explain.log_min_duration = 0',
      'auto_explain.log_analyze = on',
      'auto_explain.log_nested_statements = on',
      'auto_explain.log_level = notice',
      'auto_explain.log_format = json'
    ])
      await client.query(`SET ${setting}`);
  } finally {
    client.release();
  }
  return {
    pool: counted,
    reset: () => void plans.splice(0),
    rows: () => plans.reduce((total, entry) => total + auditRowsIn(entry['Plan'] as Record<string, unknown>), 0)
  };
}
