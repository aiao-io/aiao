import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamAccessScope, type Identity, type Permission } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { teamTopic } from './team-broadcast.testing.js';
import { asMember, joinTeam, setTeamMember } from './team-members.testing.js';
import { TeamBench } from './team-storage.testing.js';
import {
  installOn,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';

/**
 * ADMIN-US-280：读取判定与授权函数、引擎同口径——成员启用、带 read、邮箱已验证。
 * - AC#1、AC#2：邮箱未验证的成员读每个 admin_* 投影、读取函数与私有频道，结果与登录的非成员逐项相同；成员照旧读得到；
 * - AC#3：八类人 × 两个工作台，读取判定（can_read、频道判定、工作区投影）与授权函数是否交出这个工作台逐项一致；
 * - AC#4：邮箱通过验证之后读得到，成员行、权限与代次不变；AC#5：邮箱未验证、持有 manage 的成员读不到邀请；
 * - AC#7：没有认证服务（auth.users 没有邮箱验证列）的临时库上连续安装两次不报错、结构不变，读取判定只有加固后的一份；
 * - AC#10：全量重跑产品迁移，在每个定义或改写过读取判定的文件之后暂停、以及中途中止，邮箱未验证的成员都读不到。
 */
let db: TestDatabase;
let repository: CollaborationRepository;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('policy-admin');
const editor = person('policy-editor');
const reviewer = person('policy-reviewer');
const reader = person('policy-reader');
const revoked = person('policy-revoked');
const noRead = person('policy-no-read');
const unverified = person('policy-unverified');
const outsider = person('policy-outsider');
const people = [admin, editor, reviewer, reader, revoked, noRead, unverified, outsider];

const own = { teamId: randomUUID(), appId: 'assets' };
// 成员资格按团队算（ADMIN-US-290 阶段 M）：第二个工作台在另一个团队里，两个工作台的成员才互不相同
const otherApp = { teamId: randomUUID(), appId: 'other-app' };
const workspaces = [own, otherApp];
/** 工作台所在团队的频道（ADMIN-US-290 阶段 E1 起实时在平台的团队频道上）。 */
const topicOf = (workspace: { teamId: string; appId: string }) => teamTopic(workspace.teamId);
/** 平台的频道判定（团队 SQL 05 的 realtime.messages 策略同一个条件）：频道名去掉 rx: 是调用者带 read 的作用域。 */
const channelCheck = "substr($1, 4) = ANY ((SELECT public.rx_caller_scopes('read'))::text[])";

/** 以 PostgREST 的方式在只读事务里扮演某个登录用户或访客；`pool` 默认是夹具的连接池（AC#10 换成另一条连接）。 */
async function as<T>(who: Identity | 'anon', work: (client: pg.PoolClient) => Promise<T>, pool = db.pool): Promise<T> {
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
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}
/** 同 {@link as}，结果或错误都变成可比的文本（被拒与得到空都算一种结果）。 */
const outcome = (who: Identity | 'anon', sql: string, values: unknown[] = [], pool = db.pool) =>
  as(
    who,
    async client => {
      await client.query('SAVEPOINT attempt');
      try {
        return JSON.stringify((await client.query(sql, values)).rows);
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT attempt');
        return `error: ${(error as Error).message}`;
      }
    },
    pool
  );

/** public 里的 admin_* 投影（视图与产品表）。 */
async function projections(): Promise<{ name: string; scoped: boolean }[]> {
  const { rows } = await db.pool.query<{ name: string; scoped: boolean }>(`
    SELECT c.relname AS name,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'team_id' AND NOT a.attisdropped) AS scoped
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'r') AND c.relname LIKE 'admin\\_%'
    ORDER BY 1`);
  return rows;
}
/** public 里以 (p_team_id, p_app_id, …) 开头、登录角色可执行的读取函数：其余参数取 NULL。 */
async function readFunctions(): Promise<{ name: string; arity: number }[]> {
  const { rows } = await db.pool.query<{ name: string; arity: number }>(`
    SELECT p.proname AS name, p.pronargs AS arity FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'admin\\_%' AND p.prokind = 'f'
      AND p.proargnames[1:2] = ARRAY['p_team_id', 'p_app_id'] AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    ORDER BY 1, 2`);
  return rows;
}
/** 平台的只读视图：分支头与候选的归属。 */
const platformViews = ['rx_team_refs', 'rx_team_candidates'] as const;
/** 平台的读取函数（只收团队与应用两个参数的形态）：主干记录与分区的根提交；不可读的调用者得到 NULL。 */
const platformFunctions = ['rx_team_records', 'rx_team_commit_root'] as const;
/** 一个人对工作台的整套读面：每个投影、每个读取函数、私有频道的读取判定与频道里的消息。 */
async function readSurface(who: Identity | 'anon', workspace = own, pool = db.pool): Promise<Record<string, string>> {
  const surface: Record<string, string> = {};
  for (const { name, scoped } of await projections())
    surface[`view ${name}`] = await outcome(
      who,
      scoped ?
        `SELECT count(*)::int AS n FROM public.${name} WHERE team_id = $1 AND app_id = $2`
      : `SELECT count(*)::int AS n FROM public.${name}`,
      scoped ? [workspace.teamId, workspace.appId] : [],
      pool
    );
  for (const { name, arity } of await readFunctions()) {
    const args = ['$1', '$2', ...Array.from({ length: arity - 2 }, () => 'NULL')].join(', ');
    surface[`function ${name}/${arity}`] = await outcome(
      who,
      `SELECT to_jsonb(r) AS r FROM public.${name}(${args}) AS r`,
      [workspace.teamId, workspace.appId],
      pool
    );
  }
  // 浏览器读主干记录、根提交、分支头与候选归属走的平台读取（ADMIN-US-290 阶段 E2 起 admin_shared_records 等已删）：放行靠平台的授权快照
  // rx_caller_grants()，读面里要有它们，邮箱未验证的成员才与非成员逐项相同
  for (const name of platformViews)
    surface[`platform view ${name}`] = await outcome(
      who,
      `SELECT count(*)::int AS n FROM public.${name} WHERE team_id = $1 AND app_id = $2`,
      [workspace.teamId, workspace.appId],
      pool
    );
  for (const name of platformFunctions)
    surface[`platform function ${name}`] = await outcome(
      who,
      `SELECT to_jsonb(r) AS r FROM public.${name}($1, $2) AS r`,
      [workspace.teamId, workspace.appId],
      pool
    );
  surface['topic'] = await outcome(who, `SELECT ${channelCheck} AS ok`, [topicOf(workspace)], pool);
  surface['topic messages'] = await outcome(
    who,
    "SELECT count(*)::int AS n FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'",
    [topicOf(workspace)],
    pool
  );
  return surface;
}
const grantsOf = (who: Identity) =>
  as(who, async client => (await client.query<{ scope: string }>('SELECT scope FROM public.rx_caller_grants()')).rows);
const membershipOf = async (who: Identity) =>
  (
    await db.pool.query(
      'SELECT permissions, generation, active, can_read FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
      [own.teamId, own.appId, who.id]
    )
  ).rows;
/** 邮箱验证的状态：邮箱未验证的成员加入时先登记为已验证（平台的接受邀请要求已验证），加入之后改成未验证。 */
const registered = (verified: (who: Identity) => boolean) => people.map(who => ({ ...who, verified: verified(who) }));

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-read-policy', poolSize: 6 });
  await registerUsers(
    db,
    registered(() => true)
  );
  repository = new CollaborationRepository(db.pool);
  // 本工作台无需审核（管理员自己送审、自己合并）
  for (const workspace of workspaces)
    await repository.initialize({
      ...workspace,
      name: workspace.appId,
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema,
      ...(workspace === own ? { protection: 'none' as const } : {})
    });
  // 成员经平台的成员与邀请命令加入（ADMIN-US-290 阶段 M）
  const join = (who: Identity, granted: readonly Permission[], workspace = own) =>
    joinTeam(db.pool, workspace.teamId, admin, who, granted);
  await join(editor, rolePresets.editor);
  await join(reviewer, rolePresets.reviewer);
  await join(reader, rolePresets.viewer);
  await join(revoked, rolePresets.editor);
  await join(noRead, rolePresets.editor);
  // 邮箱未验证的成员持有 manage（AC#5）：加入时邮箱已验证，之后被改成未验证
  await join(unverified, rolePresets.admin);
  await join(editor, rolePresets.viewer, otherApp);
  await setTeamMember(db.pool, own.teamId, admin, revoked.id, []);
  await registerUsers(
    db,
    registered(who => who !== unverified)
  );
  // 只有 edit、没有 read 的成员行（只能由迁移所有者直接改表得到）
  await db.pool.query("UPDATE rx_team.members SET permissions = ARRAY['edit'] WHERE team_id = $1 AND user_id = $2", [
    own.teamId,
    noRead.id
  ]);
  // 一份主干数据、一条待接受的邀请与一条提及邮箱未验证的成员的讨论（他的通知）
  await asMember(db.pool, admin, 'rx_team_invite', {
    p_team_id: own.teamId,
    p_invitation_id: 'pending',
    p_email: 'policy-pending@example.test',
    p_permissions: ['read'],
    p_expires_at: Date.now() + 3600000,
    p_expected_version: 0
  });
  // 主干数据经平台的引擎写（ADMIN-US-290 阶段 C：存储在 rx_team，Admin 的常设扩展写附表）；讨论与提及是 Admin 专属命令，阶段 C 的 S4
  // 才改到平台存储之上，这里直接写 Admin 自己的讨论、评论与两条提及通知（邮箱未验证的成员与只读成员各一条）
  const bench = new TeamBench(db.pool, own);
  await bench.register(admin.id, 'task', [
    {
      unitId: randomUUID(),
      transactionId: null,
      namespace: 'assets',
      entity: 'AssetCategory',
      entityId: randomUUID(),
      operation: 'insert',
      patch: { name: 'Computers' },
      inversePatch: null,
      origin: 'local'
    }
  ]);
  const { candidate } = await bench.submit(admin.id, 'task', 'pr');
  const scope = [own.teamId, own.appId];
  await db.pool.query(
    `INSERT INTO admin_private.threads (team_id, app_id, id, pr_id, candidate_id, record_id, field, required, resolved,
       resolved_candidate_id, revision) VALUES ($1, $2, 'thread', 'pr', NULL, NULL, NULL, false, false, NULL, 0)`,
    scope
  );
  await db.pool.query(
    `INSERT INTO admin_private.comments (team_id, app_id, id, thread_id, author_id, body, deleted, revision, at)
     VALUES ($1, $2, 'comment', 'thread', $3, 'Policy discussion', false, 0, $4)`,
    [...scope, admin.id, Date.now()]
  );
  for (const who of [unverified, reader])
    await db.pool.query(
      `INSERT INTO admin_private.notifications (team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at)
       VALUES ($1, $2, $3, $4, 'pr', 'thread', NULL, false, $5)`,
      [...scope, randomUUID(), who.id, Date.now()]
    );
  await bench.merge(admin.id, 'pr', candidate);
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('邮箱未验证的成员与登录的非成员读到的一样（AC#1），成员照旧读得到（AC#2）', () => {
  it('每个 admin_* 投影、每个读取函数与私有频道：邮箱未验证的成员与非成员逐项相同', async () => {
    const stranger = await readSurface(outsider);
    expect(Object.keys(stranger).length).toBeGreaterThan(15);
    expect(await readSurface(unverified)).toEqual(stranger);
    expect(stranger['function admin_branch_overview/3']).toBe(JSON.stringify([{ r: null }]));
    expect(stranger['topic']).toBe(JSON.stringify([{ ok: false }]));
    // 平台读取（主干记录、根提交、引用与候选）同样：视图读到空，函数得到 NULL
    for (const name of platformViews) expect(stranger[`platform view ${name}`]).toBe(JSON.stringify([{ n: 0 }]));
    for (const name of platformFunctions)
      expect(stranger[`platform function ${name}`]).toBe(JSON.stringify([{ r: null }]));
  });

  it('管理员、编辑者与只读成员读得到各自有权读的数据，频道判定放行', async () => {
    for (const who of [admin, editor, reader]) {
      const surface = await readSurface(who);
      expect(surface['function admin_branch_overview/3'], who.email).not.toBe(JSON.stringify([{ r: null }]));
      expect(surface['view admin_workspaces'], who.email).toBe(JSON.stringify([{ n: 1 }]));
      expect(surface['topic'], who.email).toBe(JSON.stringify([{ ok: true }]));
      expect(surface['topic messages'], who.email).not.toBe(JSON.stringify([{ n: 0 }]));
      // 对照：成员读得到平台的引用、候选归属、主干记录与根提交（不是读面的夹具从没写进数据）
      for (const name of platformViews)
        expect(surface[`platform view ${name}`], `${who.email} ${name}`).not.toBe(JSON.stringify([{ n: 0 }]));
      for (const name of platformFunctions)
        expect(surface[`platform function ${name}`], `${who.email} ${name}`).not.toBe(JSON.stringify([{ r: null }]));
    }
    expect((await readSurface(admin))['view admin_invitations']).not.toBe(JSON.stringify([{ n: 0 }]));
  });
});

describe('八类人 × 两个工作台：读取判定与授权函数逐项一致（AC#3）', () => {
  it('can_read、频道判定与工作区投影放行 ⇔ 授权函数交出这个工作台', async () => {
    const mismatches: string[] = [];
    let granted = 0;
    for (const workspace of workspaces) {
      const scope = teamAccessScope(workspace);
      for (const who of people) {
        const byGrants = (await grantsOf(who)).some(row => row.scope === scope);
        if (byGrants) granted++;
        const reads = await as(who, async client => {
          const { rows } = await client.query<{ read: boolean; topic: boolean; listed: boolean }>(
            `SELECT admin_private.can_read($2, $3) AS read, ${channelCheck} AS topic,
               EXISTS (SELECT 1 FROM public.admin_workspaces w WHERE w.team_id = $2 AND w.app_id = $3) AS listed`,
            [topicOf(workspace), workspace.teamId, workspace.appId]
          );
          return rows[0];
        });
        for (const [check, value] of Object.entries(reads))
          if (value !== byGrants)
            mismatches.push(`${who.email} ${workspace.appId} ${check}=${value} grants=${byGrants}`);
      }
    }
    expect(mismatches).toEqual([]);
    // 管理员两个工作台；编辑者、审核者、只读者在本工作台，编辑者另在另一个应用
    expect(granted).toBe(2 + 3 + 1);
  });
});

describe('邀请记录（AC#5）', () => {
  it('邮箱未验证、持有 manage 的成员读邀请记录得到空，与登录的非成员相同；管理员读得到', async () => {
    const invitations = 'SELECT id FROM public.admin_invitations WHERE team_id = $1 AND app_id = $2 ORDER BY id';
    const values = [own.teamId, own.appId];
    expect(await outcome(unverified, invitations, values)).toBe('[]');
    expect(await outcome(outsider, invitations, values)).toBe('[]');
    expect(await outcome(admin, invitations, values)).toContain('pending');
  });
});

describe('全量重跑不回退（AC#10）', () => {
  /** 定义或改写读取判定的迁移文件（以全文检索为准）。 */
  const readCheckFiles = async () =>
    (await readMigrations())
      .filter(migration =>
        /admin_private\.(can_read|can_manage)\(wanted|VIEW public\.admin_workspaces/.test(migration.sql)
      )
      .map(migration => migration.name);

  it('覆盖首个迁移、202611170004 与 admin_workspaces 的唯一一处定义（ADMIN-US-290 阶段 C 起在 202612200290）', async () => {
    expect(await readCheckFiles()).toEqual([
      '202611160001_collaboration.sql',
      '202611170004_supabase_native.sql',
      '202612200290_team_storage.sql'
    ]);
  });

  // 全量重跑两轮产品迁移、每个文件之后核对一遍：机器忙时远超默认的 20 秒
  it('在每个定义读取判定的文件提交之后暂停：另一条连接上邮箱未验证的成员读不到、频道判定拒绝，只读成员读到的不变；中途中止之后同样', async () => {
    const watcher = new pg.Pool({ ...db.connection, user: 'postgres', max: 2 });
    try {
      // 重跑途中旧文件会暂时换回读取函数的旧形状（例如分支窗口函数在早先的迁移里是旧的形状）：只读成员一侧比对
      // 读得到的内容（投影的行数与频道判定），邮箱未验证的成员一侧与同一时刻的非成员逐项比对整个读面
      const stable = (surface: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(surface).filter(([key]) => key.startsWith('view ') || key.startsWith('topic'))
        );
      const readerBaseline = stable(await readSurface(reader, own, watcher));
      const files = new Set(await readCheckFiles());
      const migrations = await readMigrations();
      const checkpoint = async (where: string) => {
        const stranger = await readSurface(outsider, own, watcher);
        expect(stranger['function admin_branch_overview/3'], where).toBe(JSON.stringify([{ r: null }]));
        expect(await readSurface(unverified, own, watcher), `${where}：邮箱未验证的成员`).toEqual(stranger);
        expect(stable(await readSurface(reader, own, watcher)), `${where}：只读成员`).toEqual(readerBaseline);
      };
      // 一轮完整重跑：每个文件自带事务，逐个提交
      for (const migration of migrations) {
        await db.pool.query(migration.sql);
        if (files.has(migration.name)) await checkpoint(`重跑到 ${migration.name}`);
      }
      // 另一轮在 202611170004 之后注入失败：后面的文件都不执行
      const abortAfter = migrations.findIndex(migration => migration.name === '202611170004_supabase_native.sql');
      for (const migration of migrations.slice(0, abortAfter + 1)) await db.pool.query(migration.sql);
      await checkpoint('中止于 202611170004 之后');
      const { rows } = await db.pool.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path');
      expect(rows).toEqual([]);
    } finally {
      await watcher.end();
      // 补完中止的那一轮
      await rerunProductMigrationsOn(db.pool);
    }
  }, 180_000);
});

describe('读平台成员表与邀请表的读取路径（ADMIN-US-290 阶段 M，M19）', () => {
  it('Admin 建的、客户端调得到的函数读 rx_team 却不核对邮箱验证：核对报出；只给迁移所有者的函数、兼容视图与平台自己的 rx_team_* 函数不算；阶段 M 的 lock_members 随阶段 C 删掉', async () => {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE FUNCTION public.admin_scratch_team_emails(p_team_id text) RETURNS SETOF text
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
          SELECT m.email FROM rx_team.members m WHERE m.team_id = p_team_id $$`);
      await client.query('GRANT EXECUTE ON FUNCTION public.admin_scratch_team_emails(text) TO authenticated');
      await client.query(`CREATE FUNCTION admin_private.scratch_invitations(p_team_id text) RETURNS bigint
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
          SELECT count(*) FROM rx_team.invitations i WHERE i.team_id = p_team_id $$`);
      await client.query(
        'REVOKE ALL ON FUNCTION admin_private.scratch_invitations(text) FROM PUBLIC, anon, authenticated'
      );
      const { rows } = await client.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path');
      expect(rows.map(row => row.path)).toEqual(['function public.admin_scratch_team_emails']);
      const lock = await client.query<{ found: string | null }>(
        "SELECT to_regprocedure('admin_private.lock_members(text)')::text AS found"
      );
      expect(lock.rows[0].found).toBeNull();
      // 阶段 C：读平台存储的任何对象（不只是成员表与邀请表）同样要核对
      await client.query(`CREATE FUNCTION public.admin_scratch_heads(p_team_id text) RETURNS SETOF text
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
          SELECT r.head FROM rx_team.refs r WHERE r.team_id = p_team_id $$`);
      await client.query('GRANT EXECUTE ON FUNCTION public.admin_scratch_heads(text) TO authenticated');
      const after = await client.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path');
      expect(after.rows.map(row => row.path)).toEqual([
        'function public.admin_scratch_heads',
        'function public.admin_scratch_team_emails'
      ]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

describe('邮箱通过验证之后（AC#4）', () => {
  it('验证前读不到；验证后读得到，成员行、权限与授权代次都没有变化', async () => {
    const before = await membershipOf(unverified);
    expect(await outcome(unverified, 'SELECT admin_private.can_read($1, $2) AS ok', [own.teamId, own.appId])).toBe(
      JSON.stringify([{ ok: false }])
    );
    await db.asSuperuser(client =>
      client.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [unverified.id])
    );
    const surface = await readSurface(unverified);
    expect(surface['function admin_branch_overview/3']).not.toBe(JSON.stringify([{ r: null }]));
    expect(surface['topic']).toBe(JSON.stringify([{ ok: true }]));
    // 平台读取靠授权快照里的邮箱验证：验证之后读得到
    for (const name of platformViews)
      expect(surface[`platform view ${name}`], name).not.toBe(JSON.stringify([{ n: 0 }]));
    for (const name of platformFunctions)
      expect(surface[`platform function ${name}`], name).not.toBe(JSON.stringify([{ r: null }]));
    expect(await membershipOf(unverified)).toEqual(before);
    await db.asSuperuser(client =>
      client.query('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [unverified.id])
    );
  });
});

describe('没有认证服务的临时库（AC#7）', () => {
  it('auth.users 没有邮箱验证列：连续安装两次不报错、结构不变；读取判定只有加固后的一份', async () => {
    const bare = await startTestDatabase({ name: 'admin-read-policy-bare', install: false, poolSize: 2 });
    try {
      await bare.asSuperuser(client => client.query('ALTER TABLE auth.users DROP COLUMN IF EXISTS email_confirmed_at'));
      const definitions = async () =>
        (
          await bare.pool.query<{ item: string }>(`
            SELECT n.nspname || '.' || p.proname || ':' || md5(pg_get_functiondef(p.oid)) AS item
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'admin_private') AND p.prokind = 'f'
            UNION ALL
            SELECT c.relname || ':' || md5(pg_get_viewdef(c.oid)) FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' ORDER BY 1`)
        ).rows.map(row => row.item);
      await installOn(bare.pool);
      const first = await definitions();
      await installOn(bare.pool);
      expect(await definitions()).toEqual(first);
      expect((await bare.pool.query('SELECT admin_private.unverified_read_paths() AS path')).rows).toEqual([]);
    } finally {
      await bare.stop();
    }
  });
});
