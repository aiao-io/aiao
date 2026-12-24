import { createHash, randomUUID } from 'node:crypto';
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
 * - AC#1、AC#2：邮箱未验证的成员读主干记录、每个 admin_* 投影、读取函数与私有频道，结果与登录的非成员逐项相同；成员照旧读得到；
 * - AC#3：八类人 × 两个工作台，读取判定（can_read、频道判定、工作区投影）与授权函数是否交出这个工作台逐项一致；
 * - AC#4：邮箱通过验证之后读得到，成员行、权限与代次不变；AC#5：邮箱未验证、持有 manage 的成员读不到邀请；
 * - AC#7：没有认证服务（auth.users 没有邮箱验证列）的临时库上连续安装两次不报错、结构不变，读取判定只有加固后的一份；
 * - AC#10：全量重跑产品迁移，在每个定义或改写过读取判定的文件之后暂停、以及中途中止，邮箱未验证的成员都读不到；
 * - AC#11：读取判定每条语句只做一次；AC#12：宿主的准入函数答 NULL 或抛错时不放行；AC#13：调用方的筛选不会先于读取判定求值；
 * - AC#14：别的工作台的成员来试探时，问宿主几次与筛选命中什么无关，宿主抛错或很慢都不透露这里有没有某一行。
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
/** 只在另一个团队里的管理员（AC#14）：不在八类人里。 */
const elsewhere = person('policy-elsewhere');
/** 只有 manage、没有 read 的成员行（AC#3）：不在八类人里。平台的命令建不出来，只能由迁移所有者直接改表得到。 */
const manageOnly = person('policy-manage-only');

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
  await registerUsers(db, [...registered(() => true), elsewhere, manageOnly]);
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
  await join(manageOnly, rolePresets.admin);
  // 邮箱未验证的成员持有 manage（AC#5）：加入时邮箱已验证，之后被改成未验证
  await join(unverified, rolePresets.admin);
  await join(editor, rolePresets.viewer, otherApp);
  await join(elsewhere, rolePresets.admin, otherApp);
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
  await db.pool.query("UPDATE rx_team.members SET permissions = ARRAY['manage'] WHERE team_id = $1 AND user_id = $2", [
    own.teamId,
    manageOnly.id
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
  // 只在另一个团队里的管理员在自己的工作台里也有一条分支：联接视图的一侧有他自己的行，另一侧按筛选取别人的行（AC#14）
  await new TeamBench(db.pool, otherApp).register(elsewhere.id, 'elsewhere-task', [
    {
      unitId: randomUUID(),
      transactionId: null,
      namespace: 'assets',
      entity: 'AssetCategory',
      entityId: randomUUID(),
      operation: 'insert',
      patch: { name: 'Elsewhere' },
      inversePatch: null,
      origin: 'local'
    }
  ]);
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('邮箱未验证的成员与登录的非成员读到的一样（AC#1），成员照旧读得到（AC#2）', () => {
  it('主干记录、每个 admin_* 投影、每个读取函数与私有频道：邮箱未验证的成员与非成员逐项相同', async () => {
    const stranger = await readSurface(outsider);
    expect(Object.keys(stranger).length).toBeGreaterThan(15);
    expect(await readSurface(unverified)).toEqual(stranger);
    expect(stranger['function admin_shared_records/3']).toBe(JSON.stringify([{ r: null }]));
    expect(stranger['topic']).toBe(JSON.stringify([{ ok: false }]));
  });

  it('管理员、编辑者与只读成员读得到各自有权读的数据，频道判定放行', async () => {
    for (const who of [admin, editor, reader]) {
      const surface = await readSurface(who);
      expect(surface['function admin_shared_records/3'], who.email).not.toBe(JSON.stringify([{ r: null }]));
      expect(surface['view admin_workspaces'], who.email).toBe(JSON.stringify([{ n: 1 }]));
      expect(surface['topic'], who.email).toBe(JSON.stringify([{ ok: true }]));
      expect(surface['topic messages'], who.email).not.toBe(JSON.stringify([{ n: 0 }]));
    }
    expect((await readSurface(admin))['view admin_invitations']).not.toBe(JSON.stringify([{ n: 0 }]));
  });
});

describe('八类人 × 两个工作台：读取判定与授权函数逐项一致（AC#3）', () => {
  it('can_read、它的整表写法、频道判定与工作区投影放行 ⇔ 授权函数交出这个工作台；can_manage 与它的整表写法一致', async () => {
    const mismatches: string[] = [];
    let granted = 0;
    let managed = 0;
    for (const workspace of workspaces) {
      const scope = teamAccessScope(workspace);
      for (const who of [...people, manageOnly]) {
        const byGrants = (await grantsOf(who)).some(row => row.scope === scope);
        if (byGrants) granted++;
        const reads = await as(who, async client => {
          const { rows } = await client.query<{ read: boolean; listedRead: boolean; topic: boolean; listed: boolean }>(
            `SELECT admin_private.can_read($2, $3) AS read, $4 = ANY (admin_private.caller_can_read()) AND admin_private.caller_verified() AS "listedRead",
               ${channelCheck} AS topic,
               EXISTS (SELECT 1 FROM public.admin_workspaces w WHERE w.team_id = $2 AND w.app_id = $3) AS listed`,
            [topicOf(workspace), workspace.teamId, workspace.appId, scope]
          );
          return rows[0];
        });
        const [manage] = await as(
          who,
          async client =>
            (
              await client.query<{ one: boolean; all: boolean }>(
                `SELECT admin_private.can_manage($1, $2) AS one, $3 = ANY (admin_private.caller_can_manage()) AND admin_private.caller_verified() AS "all"`,
                [workspace.teamId, workspace.appId, scope]
              )
            ).rows
        );
        if (manage.one !== manage.all) mismatches.push(`${who.email} ${workspace.appId} can_manage`);
        if (manage.one) managed++;
        for (const [check, value] of Object.entries(reads))
          if (value !== byGrants)
            mismatches.push(`${who.email} ${workspace.appId} ${check}=${value} grants=${byGrants}`);
      }
    }
    expect(mismatches).toEqual([]);
    // 管理员两个工作台；编辑者、审核者、只读者在本工作台，编辑者另在另一个应用
    expect(granted).toBe(2 + 3 + 1);
    // 能管理成员的只有管理员（两个工作台）：邮箱未验证的成员也持有 manage，不算
    expect(managed).toBe(2);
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

/** 用整表写法判定的投影与带策略的表，连同判定所在的条件。 */
async function wholeTableChecks(): Promise<{ name: string; kind: 'view' | 'policy'; body: string }[]> {
  const { rows } = await db.pool.query<{ name: string; kind: 'view' | 'policy'; body: string }>(`
    SELECT c.relname AS name, 'view' AS kind, pg_get_viewdef(c.oid) AS body FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
    UNION ALL
    SELECT p.tablename, 'policy', coalesce(p.qual, '') || coalesce(p.with_check, '') FROM pg_policies p
    WHERE p.schemaname IN ('public', 'rx_team', 'admin_private', 'realtime')
    ORDER BY 1`);
  const perRow = rows.filter(({ body }) => /(?<!caller_)can_(?:read|manage)\(/.test(body));
  expect(perRow.map(({ name }) => name)).toEqual([]);
  return rows.filter(({ body }) => /caller_can_(?:read|manage)\(/.test(body));
}

type CountedRead = (
  who: Identity,
  sql: string,
  values?: unknown[]
) => Promise<{ rows: number; calls: number; values: unknown[] }>;
/** 在一个回滚的事务里把宿主的准入函数换成会计数的版本：每次读取交回行数、问了宿主几次与 `value` 列的值。 */
async function countingHost(work: (read: CountedRead, client: pg.PoolClient) => Promise<void>): Promise<void> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('CREATE SEQUENCE public.host_calls');
    await client.query(`CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
      BEGIN PERFORM pg_catalog.nextval('public.host_calls'); RETURN true; END $$`);
    const asked = async () =>
      Number(
        (await client.query('SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS n FROM public.host_calls'))
          .rows[0].n
      );
    await work(async (who, sql, values = []) => {
      const before = await asked();
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
      await client.query('SET LOCAL ROLE authenticated');
      const { rows } = await client.query<{ value?: unknown }>(sql, values);
      await client.query('RESET ROLE');
      return { rows: rows.length, calls: (await asked()) - before, values: rows.map(row => row.value) };
    }, client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

type Plan = { 'Node Type': string; 'Parent Relationship'?: string; 'One-Time Filter'?: string; Plans?: Plan[] };
/** 不自己取数据、只转交下层结果的节点：条件可能在它下面的每一支上（审计投影由两张表合成）。 */
const passThrough = new Set(['Subquery Scan', 'Append', 'Merge Append']);
/** 执行计划里排在取数据之前、整条语句只求值一次的条件，每一支一个；没有就是空串。 */
const gatesOf = (node: Plan): string[] =>
  passThrough.has(node['Node Type']) ?
    (node.Plans ?? []).filter(child => child['Parent Relationship'] !== 'InitPlan').flatMap(gatesOf)
  : [node['One-Time Filter'] ?? ''];

describe('读取判定每条语句只做一次（AC#11）', () => {
  it('装好的视图与策略里没有逐行调用的 can_read() / can_manage()；视图把核对调用者写成与行无关的条件，策略先看这一行的工作台', async () => {
    const once = await wholeTableChecks();
    expect(once.filter(({ kind }) => kind === 'view')).toHaveLength(14);
    expect(once.filter(({ kind }) => kind === 'policy')).toHaveLength(3);
    const workspace = String.raw`= ANY \(\(+ ?SELECT admin_private\.caller_can_(?:read|manage)\(\) AS .+`;
    const verified = String.raw`\( ?SELECT admin_private\.caller_verified\(\) AS caller_verified\)`;
    const forms = {
      view: new RegExp(`${workspace}\\) AND ${verified}`),
      policy: new RegExp(`CASE WHEN \\(.+ ${workspace}\\) THEN ${verified} ELSE false END`)
    };
    for (const { name, kind, body } of once) expect(body.replace(/\s+/g, ' '), name).toMatch(forms[kind]);
  });

  it('视图：核对调用者排在整个执行计划的最前面，联接的哪一侧先扫描都轮不到它前面', async () => {
    const views = (await wholeTableChecks()).filter(({ kind }) => kind === 'view').map(({ name }) => name);
    await as(outsider, async client => {
      for (const name of [...views, 'admin_workspaces']) {
        const { rows } = await client.query<{ 'QUERY PLAN': { Plan: Plan }[] }>(
          `EXPLAIN (FORMAT JSON) SELECT * FROM public.${name}`
        );
        const gates = gatesOf(rows[0]['QUERY PLAN'][0].Plan);
        expect(gates, name).toHaveLength(name === 'admin_audit_events' ? 2 : 1);
        for (const gate of gates) expect(gate, name).toMatch(/InitPlan/);
      }
    });
  });

  it('宿主的准入函数在一条语句里最多被问一次，与行数无关：读视图不论是谁、读到几行都恰好一次；读带策略的表，读得到行才问', async () => {
    const relations = await wholeTableChecks();
    let several = 0;
    await countingHost(async read => {
      for (const { name, kind } of relations) {
        const member = await read(admin, `SELECT * FROM public.${name}`);
        expect(member.calls, `${name}：${member.rows} 行`).toBe(kind === 'view' || member.rows ? 1 : 0);
        if (member.rows > 1) several++;
        expect(await read(outsider, `SELECT * FROM public.${name}`), name).toMatchObject({
          rows: 0,
          calls: kind === 'view' ? 1 : 0
        });
      }
    });
    // 只有一行的投影看不出是不是逐行判：至少有几个投影读到了多行
    expect(several).toBeGreaterThan(3);
  });

  it('只写了成员资格那一半的视图与策略，核对函数报出它们', async () => {
    const half = "('team:' || team_id || ':app:' || app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])";
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE VIEW public.admin_half AS SELECT id FROM public.admin_audit WHERE ${half}`);
      await client.query(`CREATE POLICY half ON public.admin_audit FOR SELECT TO authenticated USING (${half})`);
      const { rows } = await client.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path');
      expect(rows.map(row => row.path)).toEqual(['policy public.admin_audit.half', 'view public.admin_half']);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

/** 换着法子让规划器选不同的扫描与联接方式：结果不能随执行计划变。 */
const planShapes = [
  '',
  'SET LOCAL enable_seqscan = off',
  'SET LOCAL enable_nestloop = off; SET LOCAL enable_hashjoin = off'
];

describe('别的工作台的成员来试探（AC#14）', () => {
  it('用任何一列筛选，命中这里的行与谁也不命中，问宿主的次数都相同：宿主抛错或很慢，也看不出这里有没有这样的行', async () => {
    const relations = await wholeTableChecks();
    const differ: string[] = [];
    let probed = 0;
    await countingHost(async (read, client) => {
      for (const { name } of relations) {
        // 这里有、试探的人读不到的值
        const { rows: columns } = await client.query<{ name: string }>(
          `SELECT column_name AS name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1 AND data_type = 'text' ORDER BY ordinal_position`,
          [name]
        );
        for (const column of columns) {
          // 常量列：条件成不成立只看参数，不读任何行，规划时就算完了
          if (`${name}.${column.name}` === 'admin_prs.target') continue;
          const seen = async (who: Identity) =>
            (await read(who, `SELECT DISTINCT ${column.name} AS value FROM public.${name}`)).values as (
              string | null
            )[];
          const theirs = await seen(elsewhere);
          const hidden = (await seen(admin)).find(value => value !== null && !theirs.includes(value));
          if (hidden === undefined || hidden === null) continue;
          probed++;
          for (const shape of planShapes) {
            await client.query(`SAVEPOINT shape; ${shape}`);
            const sql = `SELECT 1 FROM public.${name} WHERE ${column.name} = $1`;
            const hit = await read(elsewhere, sql, [hidden]);
            const miss = await read(elsewhere, sql, ['no such value']);
            expect([hit.rows, miss.rows], `${name}.${column.name}`).toEqual([0, 0]);
            if (hit.calls !== miss.calls) differ.push(`${name}.${column.name} [${shape}] ${hit.calls} / ${miss.calls}`);
            await client.query('ROLLBACK TO SAVEPOINT shape');
          }
        }
      }
    });
    expect(differ).toEqual([]);
    // 这里确有别人读不到的值的列占多数，否则没有差别说明不了什么
    expect(probed).toBeGreaterThan(40);
  }, 180_000);
});

/** 宿主写错了或故意抛错的准入函数。 */
const raisingHost =
  "LANGUAGE plpgsql STABLE SET search_path = '' AS $$ BEGIN RAISE EXCEPTION 'account suspended' USING ERRCODE = '42501'; END $$";
/** 把宿主的准入函数换成 `definition`（语言、属性与函数体），做完换回来。 */
async function withHost(definition: string, work: () => Promise<void>): Promise<void> {
  const { rows } = await db.pool.query<{ body: string }>(
    "SELECT pg_get_functiondef('admin_private.host_admits_caller()'::regprocedure) AS body"
  );
  try {
    await db.pool.query(`CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean ${definition}`);
    await work();
  } finally {
    await db.pool.query(rows[0].body);
  }
}

/** 以 `who` 的身份问一次准入，交回其间数据库日志里写的准入函数出错：把 LOG 级别的消息也发给这条连接。 */
const admissionLog = (who: Identity) =>
  as(who, async client => {
    const logged: string[] = [];
    const listen = ({ message = '' }: { message?: string }) =>
      void (message.includes('host_admits_caller failed') && logged.push(message));
    client.on('notice', listen);
    try {
      await client.query('SET LOCAL client_min_messages = log');
      await client.query('SELECT admin_private.caller_verified()');
    } finally {
      client.off('notice', listen);
    }
    return logged;
  });
/** 准入函数出错时日志里的那一条。 */
const failed = (reason: string) => `admin_private.host_admits_caller failed, the caller is not admitted: ${reason}`;

describe('宿主的准入函数只有答 true 才放行（AC#12）', () => {
  it('答 false、答 NULL（例如宿主的账号表里没有这一行）与抛错：成员的整个读面与登录的非成员相同，读取函数也不交出数据，个人分区不受影响；抛错的原因写进数据库日志', async () => {
    const stranger = await readSurface(outsider);
    for (const [definition, logged] of [
      ["LANGUAGE sql STABLE SET search_path = '' AS 'SELECT false'", []],
      ["LANGUAGE sql STABLE SET search_path = '' AS 'SELECT NULL::boolean'", []],
      [raisingHost, [failed('account suspended (42501)')]],
      [
        "LANGUAGE plpgsql STABLE SET search_path = '' AS $$ BEGIN ASSERT false, 'broken'; RETURN true; END $$",
        [failed('broken (P0004)')]
      ]
    ] as const)
      await withHost(definition, async () => {
        expect(await readSurface(reader), definition).toEqual(stranger);
        expect(await readSurface(outsider), definition).toEqual(stranger);
        expect(await grantsOf(reader), definition).toEqual([{ scope: `user:${reader.id}` }]);
        expect(await admissionLog(reader), definition).toEqual(logged);
      });
  });

  it('准入函数绕回来问到自己：写成「没有被拦下的都放行」也一个都不放行，读取函数与视图都不交出数据；日志写明原因，之后换回正确的写法照常放行', async () => {
    const stranger = await readSurface(outsider);
    const members = `EXISTS (SELECT 1 FROM public.admin_members m WHERE m.user_id = auth.uid()::text AND m.email = 'nobody')`;
    const swallowing = (work: string) =>
      `LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
        BEGIN ${work} EXCEPTION WHEN OTHERS THEN RETURN true; END $$`;
    for (const definition of [
      `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT NOT ${members} $$`,
      "LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS 'SELECT NOT admin_private.caller_verified()'",
      `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
        $$ SELECT NOT EXISTS (SELECT 1 FROM public.rx_caller_grants() g WHERE g.scope LIKE 'team:%') $$`,
      `LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS
        $$ BEGIN EXECUTE 'SELECT admin_private.caller_verified()'; RETURN true; END $$`,
      swallowing('RETURN NOT admin_private.caller_verified();'),
      swallowing(`RETURN NOT ${members};`)
    ])
      await withHost(definition, async () => {
        expect(await readSurface(reader), definition).toEqual(stranger);
        expect(await grantsOf(reader), definition).toEqual([{ scope: `user:${reader.id}` }]);
        expect(await admissionLog(reader), definition).toEqual([
          failed('it leads back to itself, read rx_team.members instead of the collaboration checks and views (P0004)')
        ]);
      });
    expect(await admissionLog(reader)).toEqual([]);
    expect(await readSurface(reader)).not.toEqual(stranger);
    expect(await grantsOf(reader)).not.toEqual([{ scope: `user:${reader.id}` }]);
  });

  it('同一个事务里先抛错、再放行、再问：前一次的结果不留给后一次', async () => {
    const client = await db.pool.connect();
    const host = (definition: string) =>
      client.query(`CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean ${definition}`);
    const answer = async () =>
      (await client.query<{ admitted: boolean }>('SELECT admin_private.admitted_by_host() AS admitted')).rows[0]
        .admitted;
    try {
      await client.query('BEGIN');
      const answers: boolean[] = [];
      for (const definition of [
        raisingHost,
        "LANGUAGE sql STABLE SET search_path = '' AS 'SELECT true'",
        "LANGUAGE sql STABLE SET search_path = '' AS 'SELECT NOT admin_private.admitted_by_host()'",
        "LANGUAGE sql STABLE SET search_path = '' AS 'SELECT true'"
      ]) {
        await host(definition);
        answers.push(await answer(), await answer());
      }
      expect(answers).toEqual([false, false, true, true, false, false, true, true]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('绕回来的一段在并行进程里执行也认得出，一样不放行；并行进程里先问到的照常放行，不报错', async () => {
    const client = await db.pool.connect();
    try {
      await client.query(`BEGIN;
        SET LOCAL parallel_setup_cost = 0; SET LOCAL parallel_tuple_cost = 0; SET LOCAL min_parallel_table_scan_size = 0;
        SET LOCAL parallel_leader_participation = off; SET LOCAL max_parallel_workers_per_gather = 2;
        CREATE TABLE public.parallel_probe AS SELECT n FROM generate_series(1, 20000) n;
        ANALYZE public.parallel_probe;
        CREATE FUNCTION public.parallel_ask(p_n integer) RETURNS boolean LANGUAGE plpgsql STABLE PARALLEL SAFE AS
          'BEGIN RETURN admin_private.admitted_by_host(); END'`);
      const asking =
        'SELECT count(*)::int AS asked FROM public.parallel_probe WHERE n % 5000 = 0 AND public.parallel_ask(n)';
      const { rows: plan } = await client.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${asking}`);
      expect(plan.map(row => row['QUERY PLAN']).join('\n')).toContain('Parallel Seq Scan');
      expect((await client.query(asking)).rows).toEqual([{ asked: 4 }]);
      await client.query(`CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean LANGUAGE plpgsql STABLE AS $$
        BEGIN PERFORM 1 FROM public.parallel_probe p WHERE p.n % 5000 = 0 AND public.parallel_ask(p.n); RETURN NOT FOUND; END $$`);
      for (let round = 0; round < 4; round++)
        expect((await client.query('SELECT admin_private.admitted_by_host() AS admitted')).rows).toEqual([
          { admitted: false }
        ]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('调用方在自己的查询里写什么都改不了答案：文字里带着认「绕回来」的记号时，命中与不命中也都不报错', async () => {
    const { rows } = await db.pool.query<{ record: string }>(
      'SELECT record_id AS record FROM public.admin_changes WHERE team_id = $1 LIMIT 1',
      [own.teamId]
    );
    // pg_graphql 这样把调用方起的别名写进它经 SPI 执行的语句
    await db.pool.query(`CREATE FUNCTION public.aliased(p_record text) RETURNS integer LANGUAGE plpgsql AS $$
      DECLARE v_found integer;
      BEGIN
        EXECUTE 'SELECT count(*) FROM (SELECT ''admin_asking_host SELECT admin_private.host_admits_caller() admin_private.ask_host()'' FROM public.admin_changes WHERE record_id = $1) q'
          INTO v_found USING p_record;
        RETURN v_found;
      END $$`);
    try {
      for (const [value, found] of [
        [rows[0].record, true],
        ['no such record', false]
      ] as const) {
        const seen = await outcome(reader, 'SELECT public.aliased($1) > 0 AS found', [value]);
        expect(JSON.parse(seen), value).toEqual([{ found }]);
      }
    } finally {
      await db.pool.query('DROP FUNCTION public.aliased(text)');
    }
  });

  it('宿主抛错时，命中与不命中都得到空，不报错：被宿主拒绝的成员读带策略的产品表，非成员读平台的引用视图、读嵌入在一起的两个投影（AC#14）', async () => {
    const { rows } = await db.pool.query<{ record: string }>(
      'SELECT record_id AS record FROM public.admin_changes WHERE team_id = $1 LIMIT 1',
      [own.teamId]
    );
    // PostgREST 把 `select=record_id,admin_workspaces!inner(name)` 写成这样的联接
    const embedded = `SELECT c.record_id, w.name FROM public.admin_changes c
      INNER JOIN LATERAL (SELECT v.name FROM public.admin_workspaces v WHERE v.team_id = c.team_id AND v.app_id = c.app_id) w ON true
      WHERE c.team_id = $1`;
    const probes: [Identity, string, string][] = [
      [reader, 'SELECT id FROM public.admin_audit WHERE actor_id = $1', admin.id],
      [reader, 'SELECT record_id FROM public.admin_changes WHERE record_id = $1', rows[0].record],
      [reader, 'SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1', own.teamId],
      [outsider, 'SELECT ref FROM public.rx_team_refs WHERE team_id = $1', own.teamId],
      [outsider, embedded, own.teamId],
      [reader, embedded, own.teamId]
    ];
    // 宿主放行时成员读得到这些行：下面的「空」才说明问题
    for (const [, sql, hit] of probes) expect(await outcome(admin, sql, [hit]), sql).not.toBe('[]');
    await withHost(raisingHost, async () => {
      for (const [who, sql, hit] of probes)
        for (const value of [hit, 'no such value'])
          expect(await outcome(who, sql, [value]), `${who.email} ${sql} ${value}`).toBe('[]');
    });
  });

  it('两个邀请预览（协作包的与平台的）都问它：不放行的受邀人什么都看不到；一个库只装 Admin 时没有宿主自己的团队，没有工作区的团队也照样问（ADMIN-US-291）', async () => {
    const bare = `bare-${randomUUID()}`;
    await db.pool.query('SELECT rx_team.ensure_team($1, $2, $3, $4)', [bare, '没有工作区', admin.id, admin.email]);
    const previewsIn = async (teamId: string, id: string, token: string) => {
      const digest = createHash('sha256').update(token).digest('hex');
      const own = await outcome(outsider, 'SELECT public.admin_invitation_preview($1, $2, $3) ->> $4 AS seen', [
        teamId,
        id,
        digest,
        'status'
      ]);
      const platform = await outcome(outsider, 'SELECT public.rx_team_invitation_preview($1, $2, $3) ->> $4 AS seen', [
        teamId,
        id,
        token,
        'status'
      ]);
      return [own, platform].map(result => (JSON.parse(result) as { seen: string | null }[])[0].seen);
    };
    const { token } = await asMember<{ token: string }>(db.pool, admin, 'rx_team_invite', {
      p_team_id: own.teamId,
      p_invitation_id: 'preview-gate',
      p_email: outsider.email,
      p_permissions: [...rolePresets.viewer],
      p_expires_at: Date.now() + 3_600_000,
      p_expected_version: 0
    });
    // 没有工作区的团队：Admin 的守卫不让平台的命令写它（失败关闭），邀请由迁移所有者在停掉守卫的事务里放一行
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query(
        `INSERT INTO rx_team.invitations (team_id, id, email, permissions, inviter_id, token_hash, version, expires_at, state)
         SELECT $1, i.id, i.email, i.permissions, i.inviter_id, i.token_hash, i.version, i.expires_at, i.state
         FROM rx_team.invitations i WHERE i.team_id = $2 AND i.id = 'preview-gate'`,
        [bare, own.teamId]
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    for (const teamId of [own.teamId, bare]) {
      expect(await previewsIn(teamId, 'preview-gate', token), teamId).toEqual(['joinable', 'joinable']);
      for (const definition of ["LANGUAGE sql STABLE SET search_path = '' AS 'SELECT false'", raisingHost])
        await withHost(definition, async () => {
          expect(await previewsIn(teamId, 'preview-gate', token), `${teamId} ${definition}`).toEqual([null, null]);
        });
    }
    await db.pool.query('DELETE FROM rx_team.invitations WHERE id = $1', ['preview-gate']);
  });
});

describe('调用方的筛选不会先于读取判定求值（AC#13）', () => {
  it('非成员用会报错的筛选试探每个投影与产品表，命中与不命中都只得到空；审计投影由两张表合成，同样如此', async () => {
    // 以反斜杠结尾的 LIKE 只在前面的文字对得上某一行时才报错：先于判定求值的话，报错与否就说出了有没有这样的行。
    // 接一个空串：直接比 team_id 会被规划器换成索引上的等值查找，不求 LIKE
    const probe = [`${own.teamId.slice(0, 8)}\\`];
    const scoped = (await projections()).filter(projection => projection.scoped);
    expect(scoped.map(({ name }) => name)).toContain('admin_audit_events');
    for (const { name } of scoped)
      expect(await outcome(outsider, `SELECT 1 FROM public.${name} WHERE team_id || '' LIKE $1`, probe), name).toBe(
        '[]'
      );
    expect(await outcome(admin, "SELECT 1 FROM public.admin_audit_events WHERE team_id || '' LIKE $1", probe)).toMatch(
      /^error: /
    );
  });
});

describe('全量重跑不回退（AC#10）', () => {
  /** 定义或改写读取判定的迁移文件（以全文检索为准）。 */
  const readCheckFiles = async () =>
    (await readMigrations())
      .filter(migration =>
        /admin_private\.(can_read|can_manage)\(wanted|VIEW public\.admin_workspaces|FUNCTION public\.admin_review_inbox/.test(
          migration.sql
        )
      )
      .map(migration => migration.name);

  it('覆盖首个迁移、202611170004 与 admin_workspaces、审核收件箱的唯一一处定义（ADMIN-US-290 阶段 C 起在 202612200290）', async () => {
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
      // 重跑途中旧文件会暂时换回读取函数的旧形状：只读成员一侧比对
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
        expect(stranger['function admin_shared_records/3'], where).toBe(JSON.stringify([{ r: null }]));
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
    expect(surface['function admin_shared_records/3']).not.toBe(JSON.stringify([{ r: null }]));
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
  }, 180_000);
});
