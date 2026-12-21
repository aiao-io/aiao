import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assetSchema } from '../schema.testing.js';
import { readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import {
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestConnection,
  type TestDatabase
} from './test-database.testing.js';

/**
 * 协作专用数据库角色的权限边界（ADMIN-US-220 AC#4）：它能执行全部命令（见 `contract.integration.spec.ts` 的「全部 28 种命令」，
 * 两个入口都以它连库），这里证明它做不了协作之外的事——不是超级用户、不能绕过行级安全、读写不了 auth 等其他 schema、
 * 改不了表结构与行级策略、读不到初始化密钥、不能改写只追加的表、不能直接写 realtime、不能借别的角色的身份；
 * 迁移里没有口令，角色只在部署步骤设置口令之后才能登录。
 */
let db: TestDatabase;
let owner: pg.Pool;
/** 临时库的连接参数；以专用角色连接时口令换成部署步骤设置的 `password`。 */
let connection: TestConnection;
let password: string;
/** 部署步骤设置口令之前角色的属性与登录结果（beforeAll 里记下，第一个用例断言）。 */
let initial: { attributes: Record<string, unknown>; login: string };
/** 第一次执行迁移之后产品对象的 ACL 原文（含顺序），重复执行之后与它比对。 */
let firstAcls: { name: string; acl: string }[];
/** admin_private schema、产品的表与视图、产品函数的 ACL 原文：顺序也算，pg_dump 按这个顺序写 GRANT。 */
const acls = async () =>
  (
    await owner.query<{ name: string; acl: string }>(
      `SELECT 'schema ' || n.nspname AS name, coalesce(n.nspacl::text, '') AS acl FROM pg_namespace n
       WHERE n.nspname = 'admin_private'
       UNION ALL SELECT 'relation ' || c.oid::regclass::text, coalesce(c.relacl::text, '')
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'v', 'p')
         AND (n.nspname = 'admin_private' OR (n.nspname = 'public' AND c.relname LIKE 'admin\\_%'))
       UNION ALL SELECT 'function ' || p.oid::regprocedure::text, coalesce(p.proacl::text, '')
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'admin_private' OR (n.nspname = 'public' AND p.proname LIKE 'admin\\_%')
       ORDER BY 1`
    )
  ).rows;
const workspace = { teamId: randomUUID(), appId: 'assets' };
const attributesOf = async () =>
  (
    await owner.query(
      `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolinherit
       FROM pg_roles WHERE rolname = $1`,
      [serviceRole]
    )
  ).rows[0] as Record<string, unknown>;

/** 以专用角色单独执行一条语句：成功返回 'ok'，失败返回错误消息。 */
async function asService(sql: string, params: unknown[] = []): Promise<string> {
  const client = new pg.Client({ ...connection, user: serviceRole, password });
  await client.connect();
  try {
    await client.query(sql, params);
    return 'ok';
  } catch (error) {
    return (error as Error).message;
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-service-role', poolSize: 3 });
  owner = db.pool;
  connection = db.connection;
  firstAcls = await acls();
  await new CollaborationRepository(owner).initialize({
    ...workspace,
    name: '权限边界',
    bootstrapKey: 'bootstrap-key-that-must-stay-private',
    admin: { id: randomUUID(), email: 'role-admin@example.test', verified: true },
    schema: assetSchema
  });
  // 一张应用自己的表：Supabase 给 public 下的新表默认授权给 anon / authenticated / service_role，不给协作角色
  await owner.query('CREATE TABLE IF NOT EXISTS public.app_private_data (id int PRIMARY KEY, secret text)');
  password = randomUUID();
  const early = new pg.Client({ ...connection, user: serviceRole, password });
  const login = await early.connect().then(
    async () => {
      await early.end();
      return 'connected';
    },
    (error: Error) => error.message
  );
  initial = { attributes: await attributesOf(), login };
  // 部署步骤：设置口令并允许登录
  await owner.query(await servicePasswordStatement(password));
}, 120_000);
afterAll(async () => {
  await db?.stop();
});

describe('协作专用数据库角色只拥有协作所需的权限（ADMIN-US-220 AC#4）', () => {
  it('迁移只建 NOLOGIN、无口令的角色，迁移文件里没有口令；部署步骤设置口令之后才能登录', async () => {
    for (const migration of await readMigrations()) {
      const statements = migration.sql.replace(/--.*$/gm, '');
      expect(statements, migration.name).not.toMatch(/PASSWORD/i);
      expect(statements, migration.name).not.toMatch(/(?<!NO)LOGIN/);
    }
    expect(initial.attributes).toEqual({
      rolcanlogin: false,
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolinherit: false
    });
    // 没有口令时连口令校验都过不了（PostgreSQL 先校验口令再看登录权）
    expect(initial.login).toMatch(/password authentication failed|not permitted to log in/);
    expect(await attributesOf()).toMatchObject({ rolcanlogin: true, rolsuper: false, rolbypassrls: false });
    await expect(asService('SELECT 1')).resolves.toBe('ok');
  });
  it('读得到命令需要的治理字段，读不到也改不了初始化密钥，不能新建或删除工作区', async () => {
    const scope = [workspace.teamId, workspace.appId];
    expect(
      await asService(
        'SELECT name, initial_admin_id, quota_versions, quota_storage FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2',
        scope
      )
    ).toBe('ok');
    for (const sql of [
      'SELECT bootstrap_key FROM admin_private.workspaces',
      'SELECT * FROM admin_private.workspaces',
      "UPDATE admin_private.workspaces SET bootstrap_key = 'x'",
      "UPDATE admin_private.workspaces SET name = 'x'",
      'UPDATE admin_private.workspaces SET quota_versions = 1',
      // ADMIN-US-290 阶段 C：数据模式与规则的版本在平台的工作台行上，锁顺序随平台、没有治理行锁，专用角色因此也锁不了治理行
      'SELECT name FROM admin_private.workspaces FOR SHARE',
      "INSERT INTO admin_private.workspaces(team_id, app_id) VALUES ('t', 'a')",
      'DELETE FROM admin_private.workspaces'
    ])
      expect(await asService(sql), sql).toMatch(/permission denied/);
    // 审计详情里也不给它读（只追加，不可读）
    expect(await asService('SELECT details FROM public.admin_audit')).toMatch(/permission denied/);
  });
  it('只追加的表不能改写或删除；公开投影与读取函数、应用自己的表都不可读', async () => {
    // ADMIN-US-290 阶段 C：提交与变更在平台的 rx_team（交换格式），专用角色经继承的 rx_team_commands 成员资格读整条记录并追加，
    // 改写与删除照旧不行（平台只给命令入口的角色 SELECT、INSERT）
    for (const sql of [
      'SELECT commit_id, parent_ids, first_parent, kind, author_id, created_at, content_fingerprint FROM rx_team.commits',
      'SELECT sequence, unit_id, transaction_id, namespace, entity, entity_id, operation, patch, inverse_patch, origin FROM rx_team.commit_changes'
    ])
      expect(await asService(sql), sql).toBe('ok');
    for (const sql of [
      'DELETE FROM rx_team.commits',
      "UPDATE rx_team.commits SET message = 'x'",
      "UPDATE rx_team.commits SET parent_ids = '{}'",
      "UPDATE rx_team.commits SET kind = 'normal'",
      "UPDATE rx_team.commits SET content_fingerprint = repeat('0', 64)",
      'DELETE FROM rx_team.commit_changes',
      "UPDATE rx_team.commit_changes SET patch = '{}'::jsonb",
      "UPDATE rx_team.commit_changes SET unit_id = 'x'",
      "UPDATE rx_team.candidates SET created_by = 'x'",
      'DELETE FROM rx_team.reviews',
      "UPDATE public.admin_audit SET action = 'x'",
      'DELETE FROM public.admin_audit',
      'DELETE FROM public.admin_changes',
      "UPDATE admin_private.operations SET result = '{}'",
      'SELECT * FROM public.admin_workspaces',
      'SELECT * FROM public.admin_receipts',
      'SELECT * FROM public.admin_pull_meta',
      // 审计归档（ADMIN-US-217 AC#6）：归档表、合并冷热两表的投影与归档函数都只属于迁移所有者与登录成员
      'SELECT * FROM admin_private.audit_archive',
      'DELETE FROM admin_private.audit_archive',
      'SELECT * FROM public.admin_audit_events',
      "SELECT admin_private.archive_audit(interval '1 day', NULL, 10)",
      "SELECT public.admin_branch_overview('t', 'a', ARRAY['x'])",
      "SELECT public.admin_task_page('t', 'a', 'u', NULL, 10)",
      'SELECT * FROM public.app_private_data'
    ])
      expect(await asService(sql), sql).toMatch(/permission denied/);
  });
  it('分支登记表仍只追加（ADMIN-US-256）：专用角色对 tasks 只有 SELECT、INSERT，读得到接替自与原起点两列，改写与删除分支行一律被拒；重跑迁移后这两项授权不变', async () => {
    const grants = async () =>
      (
        await owner.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
           WHERE grantee = $1 AND table_schema = 'admin_private' AND table_name = 'tasks' ORDER BY 1`,
          [serviceRole]
        )
      ).rows.map(row => row.privilege_type);
    expect(await grants()).toEqual(['INSERT', 'SELECT']);
    expect(await asService('SELECT id, succeeded_from, origin_base FROM admin_private.tasks')).toBe('ok');
    // 接替只新建接替分支的行，不改被接替的那一行：「被谁接替」由读取现算，专用角色因此用不着改写分支行
    for (const sql of [
      "UPDATE admin_private.tasks SET succeeded_from = 'x'",
      "UPDATE admin_private.tasks SET origin_base = 'x'",
      "UPDATE admin_private.tasks SET name = 'x'",
      'DELETE FROM admin_private.tasks',
      // 投影只给登录成员读
      'SELECT succeeded_by FROM public.admin_tasks'
    ])
      expect(await asService(sql), sql).toMatch(/permission denied/);
    await rerunProductMigrationsOn(owner);
    expect(await grants()).toEqual(['INSERT', 'SELECT']);
  });
  it('分支的可变状态（ADMIN-US-253）：专用角色对 task_states 只有 SELECT、INSERT 与七列的 UPDATE，改不了标识三列、不能删除；anon 与 authenticated 没有任何权限；登记分支时插入后触发器以专用角色的权限写下初始状态行；重跑迁移后授权不变', async () => {
    const grants = async () => {
      const table = await owner.query<{ grantee: string; privilege_type: string }>(
        `SELECT grantee, privilege_type FROM information_schema.role_table_grants
         WHERE table_schema = 'admin_private' AND table_name = 'task_states' AND grantee <> 'postgres' ORDER BY 1, 2`
      );
      const columns = await owner.query<{ grantee: string; column_name: string }>(
        `SELECT grantee, column_name FROM information_schema.column_privileges
         WHERE table_schema = 'admin_private' AND table_name = 'task_states' AND privilege_type = 'UPDATE'
           AND grantee <> 'postgres' ORDER BY 1, 2`
      );
      return {
        table: table.rows.map(row => `${row.grantee}:${row.privilege_type}`),
        update: columns.rows.map(row => `${row.grantee}:${row.column_name}`)
      };
    };
    const expected = {
      table: [`${serviceRole}:INSERT`, `${serviceRole}:SELECT`],
      // 分支移交（ADMIN-US-254）加的两份名单与待接收移交的三列同样只授 UPDATE
      update: [
        'archived_at',
        'changed_at',
        'changed_by',
        'deleted_at',
        'name',
        'owner_id',
        'past_owners',
        'revision',
        'transfer_at',
        'transfer_by',
        'transfer_to',
        'version_authors'
      ].map(column => `${serviceRole}:${column}`)
    };
    expect(await grants()).toEqual(expected);
    for (const sql of [
      'SELECT task_id, name, owner_id, archived_at, deleted_at, revision, changed_at, changed_by FROM admin_private.task_states',
      "UPDATE admin_private.task_states SET name = 'x', archived_at = 1, deleted_at = 1, revision = revision + 1 WHERE false"
    ])
      expect(await asService(sql), sql).toBe('ok');
    for (const sql of [
      "UPDATE admin_private.task_states SET task_id = 'x'",
      "UPDATE admin_private.task_states SET team_id = 'x'",
      'DELETE FROM admin_private.task_states',
      'TRUNCATE admin_private.task_states'
    ])
      expect(await asService(sql), sql).toMatch(/permission denied/);
    // 专用角色登记一条分支（命令路径的 task、fork、首次推送登记与接替登记都只往分支表插一行）：同一事务里得到初始状态行
    const root = await owner.query<{ id: string }>(
      "SELECT commit_id AS id FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'",
      [workspace.teamId, workspace.appId]
    );
    const client = new pg.Client({ ...connection, user: serviceRole, password });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO admin_private.tasks(team_id, app_id, id, name, owner_id, base) VALUES ($1, $2, 'states', '状态', 'owner', $3)`,
        [workspace.teamId, workspace.appId, root.rows[0].id]
      );
      const states = await client.query(
        `SELECT name, owner_id, archived_at, deleted_at, revision, changed_at, changed_by FROM admin_private.task_states
         WHERE team_id = $1 AND app_id = $2 AND task_id = 'states'`,
        [workspace.teamId, workspace.appId]
      );
      expect(states.rows).toEqual([
        {
          name: '状态',
          owner_id: 'owner',
          archived_at: null,
          deleted_at: null,
          revision: 0,
          changed_at: null,
          changed_by: null
        }
      ]);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
    await rerunProductMigrationsOn(owner);
    expect(await grants()).toEqual(expected);
  });
  it('单独重跑 202611180001 后专用角色的表与列权限逐项不变：之后的迁移在 admin_private 里建的表（分支的可变状态，ADMIN-US-253）在同一个事务里授回，按名称重跑全部迁移期间命令入口不失去权限', async () => {
    // 202611180001 先 REVOKE ALL ON ALL TABLES IN SCHEMA admin_private，再只授回它列出的表；部署按名称重跑全部迁移、每个文件一个事务，
    // 之后的迁移建的表若不在这里授回，从它提交到建表的迁移再次授予之间，专用角色读不了、也插不进这些表（命令入口报内部错误）
    const privileges = async () =>
      (
        await owner.query<{ relation: string; privilege: string; column_name: string }>(
          `SELECT table_schema || '.' || table_name AS relation, privilege_type AS privilege, '' AS column_name
             FROM information_schema.table_privileges WHERE grantee = $1
           UNION ALL SELECT table_schema || '.' || table_name, privilege_type, column_name
             FROM information_schema.column_privileges WHERE grantee = $1
           ORDER BY 1, 2, 3`,
          [serviceRole]
        )
      ).rows;
    const before = await privileges();
    expect(before).toContainEqual({ relation: 'admin_private.task_states', privilege: 'INSERT', column_name: '' });
    expect(before).toContainEqual({
      relation: 'admin_private.task_states',
      privilege: 'UPDATE',
      column_name: 'revision'
    });
    const migration = (await readMigrations()).find(item => item.name === '202611180001_service_role.sql')!;
    await owner.query(migration.sql);
    expect(await privileges()).toEqual(before);
  });

  it('读写不了 auth、storage、vault 与 realtime，只能经定义者函数向团队私有频道广播 Admin 的失效通知', async () => {
    for (const sql of [
      'SELECT * FROM auth.users',
      'INSERT INTO auth.users(id) VALUES (gen_random_uuid())',
      'SELECT * FROM storage.objects',
      'SELECT * FROM vault.secrets',
      'SELECT * FROM realtime.messages',
      "INSERT INTO realtime.messages(topic, extension, payload) VALUES ('rx:team:x', 'broadcast', '{}')",
      "SELECT realtime.send('{}', 'changed', 'rx:team:x', true)"
    ])
      expect(await asService(sql), sql).toMatch(/permission denied|does not exist/);
    // ADMIN-US-290 阶段 E1：Admin 的载荷编码成平台的形状（类别加 admin: 前缀，标识分 app:、pr:、notice:），经平台的
    // rx_team_broadcast() 发到团队频道 rx:team:<团队>
    const payload = { revision: 7, kinds: ['prs', 'notices'], prIds: ['pr-1'], noticeUserIds: ['user-1'] };
    expect(await asService('SELECT admin_private.broadcast($1, $2, $3)', [workspace.teamId, 'assets', payload])).toBe(
      'ok'
    );
    const { rows } = await owner.query<{ event: string; payload: Record<string, unknown>; private: boolean }>(
      `SELECT event, payload, private FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'
       ORDER BY inserted_at DESC, id DESC LIMIT 1`,
      [`rx:team:${workspace.teamId}`]
    );
    expect(rows).toEqual([
      {
        event: 'changed',
        private: true,
        payload: {
          id: expect.any(String),
          revision: 7,
          kinds: ['admin:prs', 'admin:notices'],
          ids: ['app:assets', 'pr:pr-1', 'notice:user-1']
        }
      }
    ]);
    // 平台的校验照旧把关：没有修订号、不认识的团队都拒绝
    for (const [team, body] of [
      [workspace.teamId, { kinds: ['prs'], prIds: [], noticeUserIds: [] }],
      [randomUUID(), payload]
    ] as const)
      expect(await asService('SELECT admin_private.broadcast($1, $2, $3)', [team, 'assets', body])).toBe('invalid');
    // 普通登录用户不能调用这个广播函数
    expect(
      (
        await owner.query(
          "SELECT has_function_privilege('authenticated', 'admin_private.broadcast(text, text, jsonb)', 'EXECUTE') AS allowed"
        )
      ).rows[0]
    ).toEqual({ allowed: false });
  });
  it('改不了表结构与行级策略，不能建表，也不能借用别的角色的身份', async () => {
    for (const sql of [
      'ALTER TABLE admin_private.member_usage DISABLE ROW LEVEL SECURITY',
      'ALTER TABLE admin_private.pull_meta NO FORCE ROW LEVEL SECURITY',
      'ALTER TABLE rx_team.records DISABLE ROW LEVEL SECURITY',
      'CREATE POLICY open ON admin_private.member_usage USING (true)',
      'DROP POLICY admin_collaboration_service ON admin_private.member_usage',
      'ALTER TABLE admin_private.pull_meta ADD COLUMN extra text',
      'ALTER TABLE rx_team.pulls ADD COLUMN extra text',
      'ALTER TABLE rx_team.records DISABLE TRIGGER publish_catalog_item',
      'DROP TABLE public.admin_audit',
      'CREATE TABLE public.leak(id int)',
      'CREATE TABLE admin_private.leak(id int)',
      'SET ROLE postgres',
      'SET ROLE service_role',
      'SET ROLE authenticated',
      "CREATE OR REPLACE FUNCTION admin_private.broadcast(p_team_id text, p_app_id text, p_payload jsonb) RETURNS void LANGUAGE sql AS 'SELECT 1'"
    ])
      expect(await asService(sql), sql).toMatch(/permission denied|must be owner|must be member/);
    // 没有授权选项：转授只得到「没有授予任何权限」的警告，anon 仍然没有权限
    await asService('GRANT SELECT ON admin_private.memberships TO anon');
    expect(
      (
        await owner.query(
          "SELECT has_table_privilege('anon', 'admin_private.memberships', 'SELECT') AS anon, has_table_privilege('authenticated', 'admin_private.memberships', 'SELECT') AS authenticated"
        )
      ).rows[0]
    ).toEqual({ anon: false, authenticated: false });
  });
  it('成员表变成兼容视图（ADMIN-US-290 阶段 M）：专用角色只读 admin_private.memberships，对成员份额表 member_usage 只有 SELECT、INSERT、UPDATE；anon 与 authenticated 都没有；admin_private.invitations 不在了；单独重跑 202611180001 后授权不变', async () => {
    const privileges = async () =>
      (
        await owner.query<{ relation: string; kind: string; role: string; granted: string[] }>(
          `SELECT r.relation, c.relkind::text AS kind, g.role,
             ARRAY(SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p
               WHERE has_table_privilege(g.role, c.oid, p)) AS granted
           FROM unnest(ARRAY['admin_private.memberships', 'admin_private.member_usage']) AS r(relation)
           JOIN pg_class c ON c.oid = r.relation::regclass
           CROSS JOIN unnest(ARRAY['admin_collaboration', 'anon', 'authenticated']) AS g(role)
           ORDER BY 1, 3`
        )
      ).rows;
    const expected = [
      {
        relation: 'admin_private.member_usage',
        kind: 'r',
        role: 'admin_collaboration',
        granted: ['SELECT', 'INSERT', 'UPDATE']
      },
      { relation: 'admin_private.member_usage', kind: 'r', role: 'anon', granted: [] },
      { relation: 'admin_private.member_usage', kind: 'r', role: 'authenticated', granted: [] },
      { relation: 'admin_private.memberships', kind: 'v', role: 'admin_collaboration', granted: ['SELECT'] },
      { relation: 'admin_private.memberships', kind: 'v', role: 'anon', granted: [] },
      { relation: 'admin_private.memberships', kind: 'v', role: 'authenticated', granted: [] }
    ];
    expect(await privileges()).toEqual(expected);
    expect((await owner.query("SELECT to_regclass('admin_private.invitations') AS found")).rows[0]).toEqual({
      found: null
    });
    // 视图读得到初始管理员（团队成员 × 团队的工作区），专用角色经它读，按行级策略对成员份额表读写
    expect(
      await asService(
        `SELECT 1 FROM admin_private.memberships WHERE team_id = '${workspace.teamId}' AND app_id = '${workspace.appId}'`
      )
    ).toBe('ok');
    const migration = (await readMigrations()).find(item => item.name === '202611180001_service_role.sql');
    if (!migration) throw new Error('202611180001_service_role.sql is missing');
    await owner.query(migration.sql);
    expect(await privileges()).toEqual(expected);
  });

  it('接替比对表（ADMIN-US-257 步骤三）：专用角色只有 SELECT、INSERT，不能改写与删除；anon 与 authenticated 没有任何权限；单独重跑 202611180001 后授权不变', async () => {
    const grants = () =>
      owner.query<{ grantee: string; privilege_type: string }>(
        `SELECT grantee, privilege_type FROM information_schema.role_table_grants
         WHERE table_schema = 'admin_private' AND table_name = 'task_comparisons' AND grantee <> 'postgres' ORDER BY 1, 2`
      );
    const before = await grants();
    expect(before.rows).toEqual([
      { grantee: serviceRole, privilege_type: 'INSERT' },
      { grantee: serviceRole, privilege_type: 'SELECT' }
    ]);
    expect(await asService('SELECT task_id, counts, marks FROM admin_private.task_comparisons')).toBe('ok');
    expect(await asService('UPDATE admin_private.task_comparisons SET overrides = 1 WHERE false')).toMatch(
      /permission denied/
    );
    expect(await asService('DELETE FROM admin_private.task_comparisons')).toMatch(/permission denied/);
    const migrations = await readMigrations();
    await owner.query(migrations.find(migration => migration.name === '202611180001_service_role.sql')!.sql);
    expect((await grants()).rows).toEqual(before.rows);
  });

  it('平台存储上 Admin 缺的列（ADMIN-US-290 阶段 C）：pull_meta 可读、可加、只改修订号、当前预览与订阅者三列；candidate_meta 与 review_meta 只追加；schema_meta 只读；catalog_item_ids 谁都不给；anon 与 authenticated 都没有；平台的表经继承可读可写；单独重跑 202611180001 后授权不变', async () => {
    const privileges = async () => {
      const tables = await owner.query<{ relation: string; role: string; granted: string[] }>(
        `SELECT r.relation, g.role,
           ARRAY(SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p
             WHERE has_table_privilege(g.role, r.relation, p)) AS granted
         FROM unnest(ARRAY['admin_private.pull_meta', 'admin_private.candidate_meta', 'admin_private.review_meta',
           'admin_private.schema_meta', 'admin_private.catalog_item_ids']) AS r(relation)
         CROSS JOIN unnest(ARRAY['admin_collaboration', 'anon', 'authenticated']) AS g(role)
         ORDER BY 1, 2`
      );
      const columns = await owner.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.column_privileges
         WHERE grantee = $1 AND table_schema = 'admin_private' AND table_name = 'pull_meta' AND privilege_type = 'UPDATE'
         ORDER BY 1`,
        [serviceRole]
      );
      return { tables: tables.rows, update: columns.rows.map(row => row.column_name) };
    };
    const role = (relation: string, granted: string[]) =>
      ['admin_collaboration', 'anon', 'authenticated'].map(name => ({
        relation,
        role: name,
        granted: name === 'admin_collaboration' ? granted : []
      }));
    const expected = {
      tables: [
        ...role('admin_private.candidate_meta', ['SELECT', 'INSERT']),
        ...role('admin_private.catalog_item_ids', []),
        ...role('admin_private.pull_meta', ['SELECT', 'INSERT']),
        ...role('admin_private.review_meta', ['SELECT', 'INSERT']),
        ...role('admin_private.schema_meta', ['SELECT'])
      ],
      update: ['candidate_id', 'revision', 'subscribers']
    };
    expect(await privileges()).toEqual(expected);
    for (const sql of [
      'SELECT pull_id, revision, candidate_id, subscribers FROM admin_private.pull_meta',
      'UPDATE admin_private.pull_meta SET revision = revision + 1, candidate_id = NULL, subscribers = subscribers WHERE false',
      'SELECT seq, resolutions, conflicts, checks, changes, overrides FROM admin_private.candidate_meta',
      'SELECT id, source, revision, stage_id FROM admin_private.review_meta',
      'SELECT version, manifest FROM admin_private.schema_meta',
      // 平台的表经继承的 rx_team_commands 成员资格读写（命令入口在阶段 C 起以它写 rx_team）
      'SELECT pull_id, state, draft FROM rx_team.pulls',
      'UPDATE rx_team.pulls SET title = title WHERE false'
    ])
      expect(await asService(sql), sql).toBe('ok');
    for (const sql of [
      "UPDATE admin_private.pull_meta SET pull_id = 'x'",
      'DELETE FROM admin_private.pull_meta',
      "UPDATE admin_private.candidate_meta SET checks = '[]'",
      'DELETE FROM admin_private.candidate_meta',
      "UPDATE admin_private.review_meta SET source = 'x'",
      'DELETE FROM admin_private.review_meta',
      "INSERT INTO admin_private.schema_meta(team_id, app_id, version, manifest) VALUES ('t', 'a', 9, '{}')",
      "UPDATE admin_private.schema_meta SET manifest = '{}'",
      'SELECT * FROM admin_private.catalog_item_ids',
      "INSERT INTO admin_private.catalog_item_ids(entity_id, team_id, app_id) VALUES ('x', 't', 'a')"
    ])
      expect(await asService(sql), sql).toMatch(/permission denied/);
    const migration = (await readMigrations()).find(item => item.name === '202611180001_service_role.sql');
    if (!migration) throw new Error('202611180001_service_role.sql is missing');
    await owner.query(migration.sql);
    expect(await privileges()).toEqual(expected);
  });

  it('重复执行全部迁移后权限不变：仍读不到初始化密钥，策略与授权不会累积', async () => {
    const before = await owner.query(
      `SELECT table_schema, table_name, privilege_type FROM information_schema.role_table_grants
       WHERE grantee = $1 ORDER BY 1, 2, 3`,
      [serviceRole]
    );
    await rerunProductMigrationsOn(owner);
    const after = await owner.query(
      `SELECT table_schema, table_name, privilege_type FROM information_schema.role_table_grants
       WHERE grantee = $1 ORDER BY 1, 2, 3`,
      [serviceRole]
    );
    expect(after.rows).toEqual(before.rows);
    expect(after.rows.length).toBeGreaterThan(0);
    expect(await asService('SELECT bootstrap_key FROM admin_private.workspaces')).toMatch(/permission denied/);
    const policies = await owner.query(
      "SELECT count(*)::int AS count FROM pg_policies WHERE policyname = 'admin_collaboration_service'"
    );
    // 202611180001 循环建的 10 张表（ADMIN-US-290 阶段 C：搬进 rx_team 的存储表、共享记录与共享头不在了），加上分支的可变状态表
    // （ADMIN-US-253，202612050253 自己建策略）、接替比对表（ADMIN-US-257，202612070257 自己建策略）与阶段 C 的四张附表
    // （202612200290 自己建策略）
    expect(policies.rows[0]).toEqual({ count: 16 });
  });
  it('第一次迁移之后再重复执行，schema、表与函数的 ACL 逐项相同（含顺序），结构导出因此逐字节一致（ADMIN-US-217 AC#1）', async () => {
    // pg_dump 按 ACL 数组的顺序逐条写 GRANT：语义相同但顺序变了，两次导出就不一样。上一个用例已经重跑过一次，这里再跑一次，
    // 两次重跑之后都与第一次执行之后（beforeAll 里记下）逐项相同
    await rerunProductMigrationsOn(owner);
    expect(await acls()).toEqual(firstAcls);
    expect(firstAcls.find(row => row.name === 'schema admin_private')?.acl).toContain('admin_collaboration=U/');
  });
});
