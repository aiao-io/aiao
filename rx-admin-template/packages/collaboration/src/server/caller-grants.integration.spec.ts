import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { permissions, teamAccessScope, type Identity, type Member, type Permission } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { authorize } from './access.js';
import { emptyState } from './pg-workspace.js';
import { CollaborationRepository } from './repository.js';
import { joinTeam, memberGeneration, setTeamMember } from './team-members.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 夹具服务里按外键从叶到根排的工作区表（纯 JS 的 Node 脚本，没有类型声明）：清理一个团队的全部行用的就是这一张清单。
 */
const { workspaceTables } = (await import(new URL('../../scripts/e2e-fixtures.mjs', import.meta.url).href)) as {
  workspaceTables: string[];
};

/**
 * ADMIN-US-224 AC#7：团队库的授权快照来源 `public.rx_caller_grants()` 与领域引擎的 `authorize()` 同口径。
 *
 * 平台的 Supabase 适配器在团队库连接、刷新时读这个函数（平台 US-029），本机写判定与三端显隐都按它；服务端命令按 `authorize()` 裁决。
 * 两边读同一份成员数据（ADMIN-US-290 阶段 M 起是平台的 `rx_team.members`：授权函数的 `team:<团队>` 直接读它，团队 × 应用的键与引擎读
 * 成员的兼容视图 `admin_private.memberships`，即团队成员 × 团队的工作区），加上 `auth.users` 的邮箱验证，对六项权限逐项比对：同一个人在
 * 同一个团队应用上，函数交出的权限里有它 ⇔ `authorize()` 放行。身份按 PostgREST 的做法注入（同 `read-projections.integration.spec.ts`）。
 *
 * 成员资格按团队算（ADMIN-US-290 阶段 M，M4）：两个工作区的矩阵分在两个团队；同一个团队里的第二个工作区拿到与第一个完全相同的键与权限
 * （部署里一个团队只有一个工作区，D-25 第 1 项，这种情形只在用例里出现）。成员只经平台的成员与邀请命令加入与改动。
 */
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('grants-admin');
const editor = person('grants-editor');
const reviewer = person('grants-reviewer');
const reader = person('grants-reader');
const revoked = person('grants-revoked');
const noRead = person('grants-no-read');
const unverified = person('grants-unverified');
const outsider = person('grants-outsider');
const people = [admin, editor, reviewer, reader, revoked, noRead, unverified, outsider];

const own = { teamId: randomUUID(), appId: 'assets' };
const otherTeam = { teamId: randomUUID(), appId: 'other-app' };
const workspaces = [own, otherTeam];

/** 以 PostgREST 的方式在一个只读事务里扮演某个登录用户（同 read-projections.integration.spec.ts 的 `as`） */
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

/** 调用者经 `rx_caller_grants()` 拿到的授权 */
const grantsOf = (who: Identity) =>
  as(who, async client => {
    const { rows } = await client.query<{ scope: string; permissions: string[] }>(
      'SELECT scope, permissions FROM public.rx_caller_grants()'
    );
    return rows;
  });

/** 引擎看到的身份：`verified` 取自 `auth.users.email_confirmed_at`，与 GoTrue 交给命令入口的一致 */
async function identityOf(who: Identity): Promise<Identity> {
  const { rows } = await pool.query<{ verified: boolean }>(
    'SELECT email_confirmed_at IS NOT NULL AS verified FROM auth.users WHERE id = $1',
    [who.id]
  );
  return { ...who, verified: rows[0]?.verified === true };
}

/** 引擎读到的成员：与命令事务里装载的同一份（成员的兼容视图） */
async function membersOf(workspace: { teamId: string; appId: string }): Promise<Record<string, Member>> {
  const { rows } = await pool.query<{
    user_id: string;
    email: string;
    permissions: Permission[];
    generation: number;
    active: boolean;
  }>(
    'SELECT user_id, email, permissions, generation, active FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2',
    [workspace.teamId, workspace.appId]
  );
  return Object.fromEntries(
    rows.map(row => [
      row.user_id,
      {
        id: row.user_id,
        email: row.email,
        permissions: row.permissions,
        generation: row.generation,
        active: row.active
      }
    ])
  );
}

const engineAllows = (members: Record<string, Member>, workspace: { teamId: string; appId: string }) => {
  const state = { ...emptyState(workspace.teamId, workspace.appId), members };
  return (who: Identity, permission: Permission): boolean => {
    try {
      authorize(state, who, permission);
      return true;
    } catch {
      return false;
    }
  };
};

/** 按作用域键排序（授权函数按键排序交出）。 */
const byScope = (rows: { scope: string; permissions: string[] }[]) =>
  [...rows].sort((a, b) =>
    a.scope < b.scope ? -1
    : a.scope > b.scope ? 1
    : 0
  );

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-caller-grants', poolSize: 4 });
  pool = db.pool;
  // GoTrue 维护的邮箱验证列由临时库按 GoTrue 的口径补上；邮箱未验证的成员加入时先登记为已验证，加入之后改成未验证
  await registerUsers(db, people);
  repository = new CollaborationRepository(pool);
  for (const workspace of workspaces)
    await repository.initialize({
      ...workspace,
      name: workspace.appId,
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
  const join = (who: Identity, granted: Permission[], workspace = own) =>
    joinTeam(pool, workspace.teamId, admin, who, granted);
  await join(editor, ['read', 'edit']);
  await join(reviewer, ['read', 'comment', 'review']);
  await join(reader, ['read']);
  await join(revoked, ['read', 'edit']);
  await join(noRead, ['read', 'edit']);
  await join(unverified, ['read', 'edit']);
  // 另一个团队里编辑者只能看：两个团队是两组作用域
  await join(editor, ['read'], otherTeam);
  await setTeamMember(pool, own.teamId, admin, revoked.id, []);
  await registerUsers(db, [{ ...unverified, verified: false }]);
  // 只有 edit、没有 read 的成员行（只能由迁移所有者直接改表得到）：引擎与授权函数都不放行（can_read 为假）
  await pool.query("UPDATE rx_team.members SET permissions = ARRAY['edit'] WHERE team_id = $1 AND user_id = $2", [
    own.teamId,
    noRead.id
  ]);
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

describe('rx_caller_grants() 与 authorize() 同口径（ADMIN-US-224 AC#7）', () => {
  it('每个人、每个团队应用、六项权限逐项比对：函数交出的权限里有它 ⇔ authorize() 放行', async () => {
    const mismatches: string[] = [];
    let granted = 0;
    for (const workspace of workspaces) {
      const allows = engineAllows(await membersOf(workspace), workspace);
      const scope = teamAccessScope(workspace);
      for (const who of people) {
        const rows = await grantsOf(who);
        const identity = await identityOf(who);
        for (const permission of permissions) {
          const sql = rows.some(row => row.scope === scope && row.permissions.includes(permission));
          if (sql) granted++;
          if (sql !== allows(identity, permission)) {
            mismatches.push(`${who.email} ${workspace.appId} ${permission}: sql=${sql}`);
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
    // 矩阵不是空的：管理员在两个团队上各六项、编辑者 read+edit 与另一个团队的 read、审核者三项、只读者一项
    expect(granted).toBe(6 + 6 + 2 + 1 + 3 + 1);
  });

  // ADMIN-US-285 起，邮箱已验证的账号另得到自己的个人分区 user:<id>（read 与 edit），不属于任何工作台；邮箱未验证的什么都没有。
  // ADMIN-US-290 AC#2 起另有团队的作用域 team:<团队>（平台的读取函数与团队私有频道认它），读 rx_team.members
  it('作用域键是团队库的库级作用域与团队；只交出调用者自己的成员行，被撤、没有 read、邮箱未验证与非成员都没有工作台与团队的授权', async () => {
    const personal = (who: Identity) => ({ scope: `user:${who.id}`, permissions: ['read', 'edit'] });
    expect(await grantsOf(editor)).toEqual(
      byScope([
        { scope: `team:${own.teamId}`, permissions: ['read', 'edit'] },
        { scope: teamAccessScope(own), permissions: ['read', 'edit'] },
        { scope: `team:${otherTeam.teamId}`, permissions: ['read'] },
        { scope: teamAccessScope(otherTeam), permissions: ['read'] },
        personal(editor)
      ])
    );
    for (const who of [revoked, noRead, outsider]) {
      expect(await grantsOf(who), who.email).toEqual([personal(who)]);
    }
    expect(await grantsOf(unverified)).toEqual([]);
  });

  it('未登录（anon）调用被拒：函数只授给 authenticated', async () => {
    const error = await as('anon', client => client.query('SELECT * FROM public.rx_caller_grants()')).catch(
      (caught: unknown) => caught
    );

    expect(String(error)).toMatch(/permission denied/);
  });
});

const revisionOf = async (teamId: string) =>
  Number((await pool.query('SELECT revision FROM rx_team.teams WHERE team_id = $1', [teamId])).rows[0]?.revision);

describe('团队的作用域与按团队算的成员资格（ADMIN-US-290 AC#2，阶段 M）', () => {
  it('团队的作用域 ⇔ 团队工作区里 authorize() 放行 read；权限就是成员行的权限', async () => {
    const mismatches: string[] = [];
    for (const workspace of workspaces) {
      const allows = engineAllows(await membersOf(workspace), workspace);
      for (const who of people) {
        const identity = await identityOf(who);
        const team = (await grantsOf(who)).find(row => row.scope === `team:${workspace.teamId}`);
        const engine = allows(identity, 'read') ? permissions.filter(permission => allows(identity, permission)) : [];
        if (JSON.stringify(team?.permissions ?? []) !== JSON.stringify(engine))
          mismatches.push(
            `${who.email} ${workspace.appId}: team=${JSON.stringify(team?.permissions ?? null)} engine=${JSON.stringify(engine)}`
          );
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('同一个团队的第二个工作区：团队成员也是它的成员，两种键与权限都与第一个工作区相同', async () => {
    const second = { teamId: own.teamId, appId: 'second' };
    await repository.initialize({ ...second, name: 'second', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    for (const who of people) {
      const rows = await grantsOf(who);
      const first = rows.find(row => row.scope === teamAccessScope(own));
      const next = rows.find(row => row.scope === teamAccessScope(second));
      expect(next?.permissions, who.email).toEqual(first?.permissions);
    }
    expect(Object.keys(await membersOf(second)).sort()).toEqual(Object.keys(await membersOf(own)).sort());
  });

  it('经平台的成员命令改权限：两种键当场跟着变，团队修订号加一；移出之后团队与工作台的作用域都没了', async () => {
    const revision = await revisionOf(own.teamId);
    await setTeamMember(pool, own.teamId, admin, reader.id, ['read', 'comment']);
    expect(await revisionOf(own.teamId)).toBe(revision + 1);
    expect(await grantsOf(reader)).toEqual(
      expect.arrayContaining([
        { scope: `team:${own.teamId}`, permissions: ['read', 'comment'] },
        { scope: teamAccessScope(own), permissions: ['read', 'comment'] }
      ])
    );
    await setTeamMember(pool, own.teamId, admin, reader.id, []);
    expect(
      (await grantsOf(reader)).filter(row => row.scope.startsWith(`team:${own.teamId}`)).map(row => row.scope)
    ).toEqual([]);
    expect(await memberGeneration(pool, own.teamId, reader.id)).toBeGreaterThan(1);
  });

  it('删掉一个团队的全部工作区（测试与演练的清理）：平台的成员行、邀请与团队行一起删掉', async () => {
    const lone = { teamId: randomUUID(), appId: 'assets' };
    await repository.initialize({ ...lone, name: 'lone', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    await joinTeam(pool, lone.teamId, admin, outsider, ['read']);
    await pool.query(
      `INSERT INTO rx_team.invitations (team_id, id, email, permissions, inviter_id, token_hash, version, expires_at, state)
       VALUES ($1, 'stray', 'stray@example.test', ARRAY['read'], $2, repeat('0', 64), 1, $3, 'pending')`,
      [lone.teamId, admin.id, Date.now() + 3600000]
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const table of workspaceTables) await client.query(`DELETE FROM ${table} WHERE team_id = $1`, [lone.teamId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    const { rows } = await pool.query(
      `SELECT (SELECT count(*)::int FROM rx_team.members WHERE team_id = $1) AS members,
        (SELECT count(*)::int FROM rx_team.invitations WHERE team_id = $1) AS invitations,
        (SELECT count(*)::int FROM rx_team.teams WHERE team_id = $1) AS teams`,
      [lone.teamId]
    );
    expect(rows[0]).toEqual({ members: 0, invitations: 0, teams: 0 });
    expect(await grantsOf(outsider)).toEqual([{ scope: `user:${outsider.id}`, permissions: ['read', 'edit'] }]);
  });
});
