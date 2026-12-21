import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { permissions, type Command, type Identity, type Records } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { CollaborationRepository } from './repository.js';
import { asMember, inviteLifetime, joinTeam } from './team-members.testing.js';
import { teamTables } from './team-tables.testing.js';
import {
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';

/**
 * ADMIN-US-279：`public` 里的 `admin_*` 只读投影在结构上只读，不取决于表权限。
 *
 * 投影以属主身份读 `admin_private` 的表，其中大半按 PostgreSQL 的规则可以直接更新；原先挡住写入的只有迁移里的 `REVOKE`。
 * 这里先模拟一次误授权（与平台系统表脚本末尾相同的整库 `GRANT ALL`），再以只读成员与访客的身份逐个视图写入：
 * 每一条都被拒写触发器以权限错误拒绝，`admin_private` 与三张产品表的内容前后相同。身份按 PostgREST 的做法注入
 * （同 `read-projections.integration.spec.ts`），写入在自己的事务里提交，被放行的写入会真的落库。
 *
 * 数据库层的验证是 AC#1～AC#3 的补充，不替代带 PostgREST 的一次性栈上以真实账号的复验（`e2e/projection-guard.spec.ts`，入口 `rx-admin-template-fullstack-e2e:e2e:guard`）。
 */
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('guard-admin');
const reader = person('guard-reader');
const reviewer = person('guard-reviewer');
const teamId = randomUUID();
const own = { teamId, appId: 'assets' };

const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
const op = (actor: Identity, data: Record<string, unknown>) =>
  repository.operation(actor, own.teamId, own.appId, command(data));

/**
 * 三张开着行级安全、只有读策略的产品表：不是视图，不挂拒写触发器，由行级安全守住（AC#3）。ADMIN-US-290 阶段 C 起主干记录在平台的
 * `rx_team.records`（`public.shared_records` 不在了），阶段 E2 起 `admin_shared` 也不在了，客户端读平台的引用视图。
 */
const productTables = ['admin_changes', 'admin_audit', 'admin_workspace_versions'];
/** 拒写触发器给出的原因。 */
const readOnly = /admin projections are read-only/;
/** 平台的只读视图（`rx_team_refs`、`rx_team_candidates`）的拒写触发器给出的原因。 */
const platformReadOnly = /rx_team projections are read-only/;

type Caller = Identity | 'anon';
interface Outcome {
  code: string | null;
  message: string;
  rows: number;
}

/** 以 PostgREST 的方式扮演某个身份执行一条语句并提交：被放行的写入真的落库，被拒的整条回滚。 */
async function write(who: Caller, sql: string, params: unknown[] = []): Promise<Outcome> {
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
    const result = await client.query(sql, params);
    await client.query('COMMIT');
    return { code: null, message: 'ok', rows: result.rowCount ?? 0 };
  } catch (error) {
    await client.query('ROLLBACK');
    const failure = error as Error & { code?: string };
    return { code: failure.code ?? null, message: failure.message, rows: 0 };
  } finally {
    client.release();
  }
}

/** 以某个登录用户的身份读：只读事务，结束即回滚。 */
async function read<T extends pg.QueryResultRow>(who: Identity, sql: string, params: unknown[] = []): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** `public` 里现有的全部 `admin_*` 视图：按目录取，之后新增的视图自动进入矩阵。 */
async function projectionViews(): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_catalog.pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' AND c.relname LIKE 'admin\\_%' ORDER BY 1`
  );
  return rows.map(row => row.name);
}

/** `admin_private` 的全部表与三张产品表：各自的行数与内容摘要（以属主身份读，同迁移核对的数据摘要）。 */
async function dataDigest(): Promise<Record<string, { rows: number; md5: string }>> {
  const { rows: tables } = await pool.query<{ schema: string; name: string }>(
    `SELECT n.nspname AS schema, c.relname AS name FROM pg_catalog.pg_class c
     JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND (n.nspname = 'admin_private' OR (n.nspname = 'public' AND c.relname = ANY($1)))
     ORDER BY 1, 2`,
    [productTables]
  );
  const digest: Record<string, { rows: number; md5: string }> = {};
  for (const { schema, name } of tables) {
    const { rows } = await pool.query<{ rows: number; md5: string }>(
      `SELECT count(*)::int AS rows, coalesce(md5(string_agg(t::text, ',' ORDER BY t::text)), '') AS md5 FROM ${schema}.${name} t`
    );
    digest[`${schema}.${name}`] = rows[0];
  }
  return digest;
}

/** 某一行的 JSON：取管理员经投影看得到的第一行，看不到就是空对象（插入一行全空的记录）。 */
async function sampleRow(relation: string): Promise<string> {
  const rows = await read<{ row: unknown }>(admin, `SELECT row_to_json(v) AS row FROM public.${relation} v LIMIT 1`);
  return JSON.stringify(rows[0]?.row ?? {});
}

/**
 * 插入一行已有行的副本。产品表的 `seq` 是 `GENERATED ALWAYS` 自增列，带上 `OVERRIDING SYSTEM VALUE` 才走到行级安全的检查；
 * 视图上照原样插入，由拒写触发器裁决。
 */
const insertCopy = (relation: string, table = false) =>
  `INSERT INTO public.${relation} ${table ? 'OVERRIDING SYSTEM VALUE ' : ''}` +
  `SELECT * FROM json_populate_record(NULL::public.${relation}, $1::json)`;

const membersOf = async () =>
  (
    await pool.query<{ user_id: string; permissions: string[]; generation: number; active: boolean }>(
      `SELECT user_id, permissions, generation, active FROM admin_private.memberships
       WHERE team_id = $1 AND app_id = $2 ORDER BY user_id`,
      [own.teamId, own.appId]
    )
  ).rows;

/** 模拟误授权：与平台系统表脚本 `docker/sql/01-rx-system-tables.sql` 末尾相同的整库授权。 */
async function misgrant(): Promise<void> {
  await pool.query(`
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon;
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
  `);
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-read-only-projections', poolSize: 4 });
  pool = db.pool;
  // 授权函数按 GoTrue 维护的邮箱验证列判定：临时库没有 GoTrue，这里登记每个人（同 caller-grants 的集成用例）
  await registerUsers(db, [admin, reader, reviewer]);
  repository = new CollaborationRepository(pool);
  // AC#4 的数据库层部分：下面整条协作链路都经引擎以专用角色写私有表，跑在已加固的库上
  await repository.initialize({ ...own, name: 'Guard', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  await op(admin, { type: 'policy', stages: [], expectedVersion: 1 });
  // 成员与邀请经平台的成员与邀请命令（ADMIN-US-290 阶段 M）
  await joinTeam(pool, own.teamId, admin, reader, ['read']);
  await joinTeam(pool, own.teamId, admin, reviewer, ['read', 'comment', 'review']);
  await asMember(pool, admin, 'rx_team_invite', {
    p_team_id: own.teamId,
    p_invitation_id: 'pending',
    p_email: 'guard-pending@example.test',
    p_permissions: ['read'],
    p_expires_at: Date.now() + inviteLifetime,
    p_expected_version: 0
  });
  const root = (
    await pool.query<{ id: string }>(
      `SELECT id FROM ${teamTables.commits} WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'`,
      [own.teamId, own.appId]
    )
  ).rows[0].id;
  const category: Records = { category: { entity: 'AssetCategory', fields: { name: 'Computers' } } };
  await op(admin, { type: 'task', id: 'task', name: 'Task', expectedHead: root });
  await op(admin, {
    type: 'upload',
    register: null,
    taskId: 'task',
    expectedHead: root,
    commits: [
      taskCommit({
        id: 'commit-1',
        parent: root,
        authorId: admin.id,
        message: 'First',
        changes: diffAssets({}, category)
      })
    ]
  });
  await op(admin, { type: 'pr', id: 'pr', taskId: 'task', title: 'First', description: '', target: 'shared' });
  await op(admin, { type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 });
  const candidate = await op(admin, { type: 'candidate', prId: 'pr', expectedRevision: 1, resolutions: [] });
  await op(reviewer, {
    type: 'review',
    prId: 'pr',
    candidateId: candidate['candidateId'],
    expectedSource: 'commit-1',
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await op(admin, {
    type: 'thread',
    id: 'thread',
    prId: 'pr',
    candidateId: null,
    recordId: null,
    field: null,
    body: 'Guard discussion',
    required: false,
    mentions: [reviewer.id]
  });
  await op(reviewer, { type: 'reply', threadId: 'thread', body: 'Guard reply', mentions: [admin.id] });
  await op(admin, {
    type: 'merge',
    prId: 'pr',
    candidateId: candidate['candidateId'],
    expectedSource: 'commit-1',
    expectedTarget: root
  });
}, 120_000);
afterAll(async () => {
  await db?.stop();
}, 20000);

describe('ADMIN-US-279 read-only projections after a mistaken bulk grant', () => {
  let before: Awaited<ReturnType<typeof dataDigest>>;
  let views: string[];

  beforeAll(async () => {
    views = await projectionViews();
    await misgrant();
    before = await dataDigest();
  });

  it('AC#1: a read-only member can neither promote themselves nor demote the admin through the members projection', async () => {
    const members = await membersOf();
    // 误授权确实放开了表权限：挡住写入的只剩投影自己
    const granted = await pool.query<{ allowed: boolean }>(
      "SELECT has_table_privilege('authenticated', 'public.admin_members', 'UPDATE') AS allowed"
    );
    expect(granted.rows[0].allowed).toBe(true);

    const promote = await write(reader, 'UPDATE public.admin_members SET permissions = $1 WHERE user_id = $2', [
      [...permissions],
      reader.id
    ]);
    const demote = await write(reader, "UPDATE public.admin_members SET permissions = '{read}' WHERE user_id = $1", [
      admin.id
    ]);
    for (const outcome of [promote, demote]) {
      expect(outcome.code).toBe('42501');
      expect(outcome.message).toMatch(readOnly);
    }
    expect(await membersOf()).toEqual(members);
    const audit = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND action = 'member'",
      [own.teamId, own.appId]
    );
    expect(audit.rows[0].count).toBe(0);
    // 工作台的授权仍只有 read（ADMIN-US-285 之后另有调用者自己的个人分区 user:<id>，不属于工作台）；ADMIN-US-290 阶段 A 起另有团队的
    // 作用域 team:<团队>，读成员表的镜像，同样只有 read
    const grants = await read<{ permissions: string[] }>(
      reader,
      "SELECT permissions FROM public.rx_caller_grants() WHERE scope LIKE 'team:%'"
    );
    expect(grants.map(row => row.permissions)).toEqual([['read'], ['read']]);
  });

  it('AC#2: every admin_* view rejects inserts, updates and deletes from a read-only member and a visitor', async () => {
    // 阶段 E2 收尾删掉 5 个 admin_* 视图之后剩 14 个
    expect(views.length).toBeGreaterThanOrEqual(14);
    const visibleToReader: string[] = [];
    for (const relation of views) {
      const row = await sampleRow(relation);
      const seen = await read<{ count: number }>(reader, `SELECT count(*)::int AS count FROM public.${relation}`);
      if (seen[0].count > 0) visibleToReader.push(relation);
      for (const who of [reader, 'anon'] as const) {
        const label = `${relation} as ${who === 'anon' ? 'anon' : 'reader'}`;
        const inserted = await write(who, insertCopy(relation), [row]);
        expect(inserted.code, `INSERT ${label}: ${inserted.message}`).toBe('42501');
        expect(inserted.message, `INSERT ${label}`).toMatch(readOnly);
        for (const sql of [`UPDATE public.${relation} SET team_id = team_id`, `DELETE FROM public.${relation}`]) {
          const outcome = await write(who, sql);
          const target = `${sql.split(' ')[0]} ${label}`;
          // 行级触发器按行触发：调用者经投影看得到行时整条被拒，看不到的行不会被命中（0 行）
          if (who !== 'anon' && visibleToReader.includes(relation)) {
            expect(outcome.code, `${target}: ${outcome.message}`).toBe('42501');
            expect(outcome.message, target).toMatch(readOnly);
          } else expect(outcome, target).toMatchObject({ rows: 0 });
        }
      }
    }
    // 只读成员看得到大半投影：拒写不是因为看不到。他只经平台的邀请命令加入过（ADMIN-US-290 阶段 M），成员与邀请动作不留回执，
    // 回执投影里没有他的行
    expect(visibleToReader).toEqual(
      expect.arrayContaining(['admin_workspaces', 'admin_members', 'admin_tasks', 'admin_pull_meta'])
    );
    expect(await dataDigest()).toEqual(before);
  });

  it('AC#3: the three product tables reject inserts by row-level security and match no row on update or delete', async () => {
    for (const relation of productTables) {
      const row = await sampleRow(relation);
      for (const who of [reader, 'anon'] as const) {
        const label = `${relation} as ${who === 'anon' ? 'anon' : 'reader'}`;
        const inserted = await write(who, insertCopy(relation, true), [row]);
        expect(inserted.code, `INSERT ${label}: ${inserted.message}`).toBe('42501');
        expect(inserted.message, `INSERT ${label}`).toMatch(/row-level security/);
        expect(await write(who, `UPDATE public.${relation} SET team_id = team_id`), `UPDATE ${label}`).toMatchObject({
          code: null,
          rows: 0
        });
        expect(await write(who, `DELETE FROM public.${relation}`), `DELETE ${label}`).toMatchObject({
          code: null,
          rows: 0
        });
      }
    }
    expect(await dataDigest()).toEqual(before);
  });

  it('AC#3b: the platform read-only views rx_team_refs and rx_team_candidates reject writes after the mistaken grant too', async () => {
    // 平台的两个公开视图是单表的简单视图，按 PostgreSQL 的规则可自动更新、以属主身份写 rx_team 的表：整库误授权之后只剩拒写触发器挡着
    const platformViews = ['rx_team_refs', 'rx_team_candidates'];
    const digest = async () =>
      (
        await pool.query<{ rows: number; md5: string }>(
          `SELECT count(*)::int AS rows, md5(string_agg(t::text, ',' ORDER BY t::text)) AS md5 FROM (
             SELECT r::text FROM rx_team.refs r UNION ALL SELECT c::text FROM rx_team.candidates c) t(t)`
        )
      ).rows[0];
    const baseline = await digest();
    expect(baseline.rows).toBeGreaterThan(1);
    for (const relation of platformViews) {
      const granted = await pool.query<{ allowed: boolean }>('SELECT has_table_privilege($1, $2, $3) AS allowed', [
        'authenticated',
        `public.${relation}`,
        'UPDATE'
      ]);
      expect(granted.rows[0].allowed, `${relation} 的 UPDATE 被误授权放开`).toBe(true);
      const row = await sampleRow(relation);
      for (const who of [reader, 'anon'] as const) {
        const label = `${relation} as ${who === 'anon' ? 'anon' : 'reader'}`;
        const inserted = await write(who, insertCopy(relation), [row]);
        expect(inserted.code, `INSERT ${label}: ${inserted.message}`).toBe('42501');
        expect(inserted.message, `INSERT ${label}`).toMatch(platformReadOnly);
        for (const sql of [`UPDATE public.${relation} SET team_id = team_id`, `DELETE FROM public.${relation}`]) {
          const outcome = await write(who, sql);
          const target = `${sql.split(' ')[0]} ${label}`;
          // 同 AC#2：行级触发器按行触发，访客看不到行
          if (who === 'anon') expect(outcome, target).toMatchObject({ rows: 0 });
          else {
            expect(outcome.code, `${target}: ${outcome.message}`).toBe('42501');
            expect(outcome.message, target).toMatch(platformReadOnly);
          }
        }
      }
    }
    expect(await digest()).toEqual(baseline);
  });

  it('AC#4: members still read through the projections and the engine still writes the private tables', async () => {
    const members = await read<{ user_id: string }>(reader, 'SELECT user_id FROM public.admin_members');
    expect(members.map(row => row.user_id).sort()).toEqual([admin.id, reader.id, reviewer.id].sort());
    await op(admin, { type: 'task', id: 'after-guard', name: 'After guard', expectedHead: await sharedHead() });
    const tasks = await read<{ id: string }>(reader, "SELECT id FROM public.admin_tasks WHERE id = 'after-guard'");
    expect(tasks).toHaveLength(1);
  });

  it('re-running the product migrations takes the mistaken grants back', async () => {
    await rerunProductMigrationsOn(pool);
    const { rows } = await pool.query<{ relation: string; grantee: string; privilege: string }>(
      `SELECT c.relname AS relation, g.grantee, p.privilege
       FROM pg_catalog.pg_class c,
         (VALUES ('anon'), ('authenticated')) AS g(grantee),
         (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS p(privilege)
       WHERE c.relnamespace = 'public'::regnamespace
         AND c.relname LIKE 'admin\\_%' AND c.relkind IN ('r', 'v', 'p')
         AND has_table_privilege(g.grantee, c.oid, p.privilege)
       ORDER BY 1, 2, 3`
    );
    expect(rows).toEqual([]);
  });
});

async function sharedHead(): Promise<string> {
  const { rows } = await pool.query<{ head: string }>(
    "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    [own.teamId, own.appId]
  );
  return rows[0].head;
}

describe('ADMIN-US-279 AC#5: the guard is part of the migrated structure', () => {
  it('puts exactly one reject-write trigger on every admin_* view, and none on the product tables', async () => {
    const { rows } = await pool.query<{ relation: string; kind: string; triggers: string[] }>(
      `SELECT c.relname AS relation, c.relkind::text AS kind,
         coalesce(array_agg(t.tgname::text ORDER BY t.tgname) FILTER (WHERE t.tgname IS NOT NULL), '{}'::text[]) AS triggers
       FROM pg_catalog.pg_class c
       LEFT JOIN pg_catalog.pg_trigger t ON t.tgrelid = c.oid AND NOT t.tgisinternal
       WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'admin\\_%' AND c.relkind IN ('r', 'v', 'p')
       GROUP BY 1, 2 ORDER BY 1`
    );
    const views = rows.filter(row => row.kind === 'v');
    // 阶段 E2 收尾删掉 5 个 admin_* 视图之后剩 14 个
    expect(views.length).toBeGreaterThanOrEqual(14);
    for (const row of views) expect(row.triggers, row.relation).toEqual(['reject_write']);
    expect(rows.filter(row => row.kind !== 'v' && row.triggers.includes('reject_write'))).toEqual([]);
    expect(await unguarded()).toEqual([]);
  });

  it('keeps the structure unchanged when the migrations run again', async () => {
    const before = await structure();
    await rerunProductMigrationsOn(pool);
    expect(await structure()).toEqual(before);
  });
});

/** 迁移核对读的同一个函数：没有恰好一个生效的拒写触发器的 admin_* 视图。 */
const unguarded = async () =>
  (await pool.query<{ name: string }>('SELECT name FROM admin_private.unguarded_projections() AS name')).rows.map(
    row => row.name
  );

/** 投影上的触发器与三个函数的定义：重跑迁移前后比较。 */
const structure = async () =>
  (
    await pool.query(
      `SELECT c.relname, t.tgname, t.tgtype, t.tgenabled, t.tgfoid::regprocedure::text AS fn
       FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
       WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
       UNION ALL
       SELECT p.proname, md5(pg_get_functiondef(p.oid)), NULL, NULL, coalesce(array_to_string(p.proacl, ','), '')
       FROM pg_catalog.pg_proc p
       WHERE p.pronamespace = 'admin_private'::regnamespace
         AND p.proname IN ('reject_projection_write', 'guard_projection', 'unguarded_projections')
       ORDER BY 1, 2`
    )
  ).rows;

describe('ADMIN-US-279 AC#6: a new admin_* view without the guard is caught', () => {
  const fixture = 'admin_fixture_unguarded';
  afterAll(async () => {
    await pool.query(`DROP VIEW IF EXISTS public.${fixture}`);
  });

  it('names the view a migration added without the reject-write trigger, and passes once it is guarded', async () => {
    // 夹具：一个新增 admin_* 视图的迁移，按旧写法建视图、只 REVOKE，没有挂拒写触发器
    await pool.query(`
      CREATE VIEW public.${fixture} WITH (security_barrier = true) AS
        SELECT m.team_id, m.app_id, m.user_id FROM admin_private.memberships m
        WHERE admin_private.can_read(m.team_id, m.app_id);
      REVOKE ALL ON public.${fixture} FROM PUBLIC, anon, authenticated;
      GRANT SELECT ON public.${fixture} TO authenticated;
    `);
    expect(await unguarded()).toEqual([fixture]);
    // 同名但只拦插入的触发器不算：更新与删除仍会穿过投影
    await pool.query(`
      CREATE TRIGGER reject_write INSTEAD OF INSERT ON public.${fixture}
        FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write()
    `);
    expect(await unguarded()).toEqual([fixture]);
    // 补上之后通过：辅助函数把它替换成完整的拒写触发器
    await pool.query(`SELECT admin_private.guard_projection('public.${fixture}')`);
    expect(await unguarded()).toEqual([]);
  });

  it('refuses to guard anything that is not a public admin_* view', async () => {
    await expect(pool.query("SELECT admin_private.guard_projection('public.admin_changes')")).rejects.toMatchObject({
      code: '42809'
    });
  });
});
