import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { teamAccessScope, type Command, type Identity, type Permission, type Records } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import {
  installOn,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';

/**
 * ADMIN-US-280：读取判定与授权函数、引擎同口径——成员启用、带 read、邮箱已验证。
 * - AC#1、AC#2：邮箱未验证的成员读主干记录、每个 admin_* 投影、读取函数与私有频道，结果与登录的非成员逐项相同；成员照旧读得到；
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
const otherApp = { teamId: own.teamId, appId: 'other-app' };
const workspaces = [own, otherApp];
const topicOf = (workspace: { teamId: string; appId: string }) => `collab:${workspace.teamId}:${workspace.appId}`;

const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
const op = (actor: Identity, data: Record<string, unknown>, workspace = own) =>
  repository.operation(actor, workspace.teamId, workspace.appId, command(data));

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
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'r') AND (c.relname LIKE 'admin\\_%' OR c.relname = 'shared_records')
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
  surface['topic'] = await outcome(who, 'SELECT admin_private.can_read_topic($1) AS ok', [topicOf(workspace)], pool);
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

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-read-policy', poolSize: 6 });
  await registerUsers(
    db,
    people.map(who => ({ ...who, verified: who !== unverified }))
  );
  repository = new CollaborationRepository(db.pool);
  for (const workspace of workspaces)
    await repository.initialize({
      ...workspace,
      name: workspace.appId,
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
  await op(admin, { type: 'policy', stages: [], expectedVersion: 1 });
  const join = async (who: Identity, granted: readonly Permission[], workspace = own) => {
    const id = randomUUID();
    await op(
      admin,
      {
        type: 'invite',
        id,
        email: who.email,
        permissions: granted,
        tokenHash: `token-hash-${id}`,
        expiresAt: Date.now() + 3600000,
        expectedVersion: 0
      },
      workspace
    );
    await op(who, { type: 'accept_invite', id, tokenHash: `token-hash-${id}` }, workspace);
  };
  await join(editor, rolePresets.editor);
  await join(reviewer, rolePresets.reviewer);
  await join(reader, rolePresets.viewer);
  await join(revoked, rolePresets.editor);
  await join(noRead, rolePresets.editor);
  // 邮箱未验证的成员持有 manage（AC#5）：加入时邮箱已验证，之后被改成未验证
  await join(unverified, rolePresets.admin);
  await join(editor, rolePresets.viewer, otherApp);
  await op(admin, {
    type: 'member',
    userId: revoked.id,
    permissions: [...rolePresets.editor],
    active: false,
    expectedGeneration: 1
  });
  await db.pool.query(
    "UPDATE admin_private.memberships SET permissions = ARRAY['edit'] WHERE team_id = $1 AND app_id = $2 AND user_id = $3",
    [own.teamId, own.appId, noRead.id]
  );
  // 一份主干数据、一条待接受的邀请与一条提及邮箱未验证的成员的讨论（他的通知）
  await op(admin, {
    type: 'invite',
    id: 'pending',
    email: 'policy-pending@example.test',
    permissions: ['read'],
    tokenHash: 'token-hash-pending',
    expiresAt: Date.now() + 3600000,
    expectedVersion: 0
  });
  const root = (
    await db.pool.query<{ id: string }>(
      "SELECT id FROM admin_private.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'",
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
  await op(admin, {
    type: 'thread',
    id: 'thread',
    prId: 'pr',
    candidateId: null,
    recordId: null,
    field: null,
    body: 'Policy discussion',
    required: false,
    mentions: [unverified.id, reader.id]
  });
  await op(admin, {
    type: 'merge',
    prId: 'pr',
    candidateId: candidate['candidateId'],
    expectedSource: 'commit-1',
    expectedTarget: root
  });
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('邮箱未验证的成员与登录的非成员读到的一样（AC#1），成员照旧读得到（AC#2）', () => {
  it('主干记录、每个 admin_* 投影、每个读取函数与私有频道：邮箱未验证的成员与非成员逐项相同', async () => {
    const stranger = await readSurface(outsider);
    expect(Object.keys(stranger).length).toBeGreaterThan(15);
    expect(await readSurface(unverified)).toEqual(stranger);
    expect(stranger['view shared_records']).toBe(JSON.stringify([{ n: 0 }]));
    expect(stranger['topic']).toBe(JSON.stringify([{ ok: false }]));
  });

  it('管理员、编辑者与只读成员读得到各自有权读的数据，频道判定放行', async () => {
    for (const who of [admin, editor, reader]) {
      const surface = await readSurface(who);
      expect(surface['view shared_records'], who.email).not.toBe(JSON.stringify([{ n: 0 }]));
      expect(surface['view admin_workspaces'], who.email).toBe(JSON.stringify([{ n: 1 }]));
      expect(surface['topic'], who.email).toBe(JSON.stringify([{ ok: true }]));
      expect(surface['topic messages'], who.email).not.toBe(JSON.stringify([{ n: 0 }]));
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
            `SELECT admin_private.can_read($1, $2) AS read, admin_private.can_read_topic($3) AS topic,
               EXISTS (SELECT 1 FROM public.admin_workspaces w WHERE w.team_id = $1 AND w.app_id = $2) AS listed`,
            [workspace.teamId, workspace.appId, topicOf(workspace)]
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
        /admin_private\.(can_read|can_manage|can_read_topic)\(wanted|VIEW public\.admin_workspaces|FUNCTION public\.admin_review_inbox/.test(
          migration.sql
        )
      )
      .map(migration => migration.name);

  it('至少覆盖首个迁移、202611170004 与 admin_workspaces 的三处定义', async () => {
    expect(await readCheckFiles()).toEqual(
      expect.arrayContaining([
        '202611160001_collaboration.sql',
        '202611170004_supabase_native.sql',
        '202611180002_exchange_commits.sql',
        // 配额那一份改由模板生成之后，工作台投影的这一处定义拆在紧随其后的回填迁移里（US-915）
        '202612070248_quota_usage_backfill.sql',
        '202612080265_review_inbox.sql',
        '202612090264_approval_retention.sql'
      ])
    );
  });

  // 全量重跑两轮产品迁移、每个文件之后核对一遍：机器忙时远超默认的 20 秒
  it('在每个定义读取判定的文件提交之后暂停：另一条连接上邮箱未验证的成员读不到、频道判定拒绝，只读成员读到的不变；中途中止之后同样', async () => {
    const watcher = new pg.Pool({ ...db.connection, user: 'postgres', max: 2 });
    try {
      // 重跑途中旧文件会暂时换回读取函数的旧形状（例如 admin_commit_exchange 在 202612030239 之前没有 remaining）：只读成员一侧比对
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
        expect(stranger['view shared_records'], where).toBe(JSON.stringify([{ n: 0 }]));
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
  it('Admin 建的、客户端调得到的函数读 rx_team.members 却不核对邮箱验证：核对报出；只给专用角色的 lock_members、兼容视图与平台自己的 rx_team_* 函数不算', async () => {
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
      expect(lock.rows[0].found).toBe('admin_private.lock_members(text)');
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
    expect(surface['view shared_records']).not.toBe(JSON.stringify([{ n: 0 }]));
    expect(surface['topic']).toBe(JSON.stringify([{ ok: true }]));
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
