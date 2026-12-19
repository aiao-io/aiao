import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { permissions, teamAccessScope, type Command, type Identity, type Member, type Permission } from '../model.js';
import { roleOf } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { authorize } from './access.js';
import { emptyState } from './pg-workspace.js';
import { CollaborationRepository } from './repository.js';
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
 * 两边读同一份成员数据（`admin_private.memberships` 与 `auth.users` 的邮箱验证），对六项权限逐项比对：同一个人在同一个团队应用上，
 * 函数交出的权限里有它 ⇔ `authorize()` 放行。身份按 PostgREST 的做法注入（同 `read-projections.integration.spec.ts`）。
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

const teamId = randomUUID();
const own = { teamId, appId: 'assets' };
const otherApp = { teamId, appId: 'other-app' };
const workspaces = [own, otherApp];

const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
const op = (actor: Identity, data: Record<string, unknown>, workspace = own) =>
  repository.operation(actor, workspace.teamId, workspace.appId, command(data));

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

/** 引擎读到的成员：与命令事务里装载的同一张表 */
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

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-caller-grants', poolSize: 4 });
  pool = db.pool;
  // GoTrue 维护的邮箱验证列由临时库按 GoTrue 的口径补上，这里登记每个人：只有 unverified 的邮箱未验证
  await registerUsers(
    db,
    people.map(who => ({ ...who, verified: who !== unverified }))
  );
  repository = new CollaborationRepository(pool);
  for (const workspace of workspaces) {
    await repository.initialize({
      ...workspace,
      name: workspace.appId,
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
  }
  // 邀请只接受五个预设角色（ADMIN-US-245）：矩阵里不是预设的权限组合，先以只读成员加入，再由管理员用成员命令改成所需的权限
  // （改完成员的代数是 2）
  const join = async (who: Identity, granted: string[], workspace = own) => {
    const id = randomUUID();
    const custom = roleOf(granted as Permission[]) === 'custom';
    await op(
      admin,
      {
        type: 'invite',
        id,
        email: who.email,
        permissions: custom ? ['read'] : granted,
        tokenHash: `token-hash-${id}`,
        expiresAt: Date.now() + 3600000,
        expectedVersion: 0
      },
      workspace
    );
    await op(who, { type: 'accept_invite', id, tokenHash: `token-hash-${id}` }, workspace);
    if (custom)
      await op(
        admin,
        { type: 'member', userId: who.id, permissions: granted, active: true, expectedGeneration: 1 },
        workspace
      );
  };
  await join(editor, ['read', 'edit']);
  await join(reviewer, ['read', 'comment', 'review']);
  await join(reader, ['read']);
  await join(revoked, ['read', 'edit']);
  await join(noRead, ['read', 'edit']);
  await join(unverified, ['read', 'edit']);
  // 另一个应用里编辑者只能看：同一个团队、不同应用是两个作用域
  await join(editor, ['read'], otherApp);
  await op(admin, {
    type: 'member',
    userId: revoked.id,
    permissions: ['read', 'edit'],
    active: false,
    expectedGeneration: 2
  });
  // 只有 edit、没有 read 的成员行：引擎与授权函数都不放行（can_read 为假）
  await pool.query(
    "UPDATE admin_private.memberships SET permissions = ARRAY['edit'] WHERE team_id = $1 AND app_id = $2 AND user_id = $3",
    [own.teamId, own.appId, noRead.id]
  );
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
    // 矩阵不是空的：管理员在两个应用上各六项、编辑者 read+edit 与另一个应用的 read、审核者三项、只读者一项
    expect(granted).toBe(6 + 6 + 2 + 1 + 3 + 1);
  });

  // ADMIN-US-285 起，邮箱已验证的账号另得到自己的个人分区 user:<id>（read 与 edit），不属于任何工作台；邮箱未验证的什么都没有。
  // ADMIN-US-290 AC#2 起另有团队的作用域 team:<团队>（平台的读取函数与团队私有频道认它）：读 rx_team.members，阶段 A 里它是 Admin
  // 成员表的镜像，同一个人在一个团队几个工作区里的有效成员行，权限取并集
  it('作用域键是团队库的库级作用域与团队；只交出调用者自己的成员行，被撤、没有 read、邮箱未验证与非成员都没有工作台与团队的授权', async () => {
    const personal = (who: Identity) => ({ scope: `user:${who.id}`, permissions: ['read', 'edit'] });
    expect(await grantsOf(editor)).toEqual([
      { scope: `team:${teamId}`, permissions: ['read', 'edit'] },
      { scope: teamAccessScope(own), permissions: ['read', 'edit'] },
      { scope: teamAccessScope(otherApp), permissions: ['read'] },
      personal(editor)
    ]);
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

/** 团队的镜像行（ADMIN-US-290 阶段 A）：rx_team.members 里这个团队的全部成员行。 */
async function mirrorOf(): Promise<Record<string, { permissions: string[]; active: boolean; email: string }>> {
  const { rows } = await pool.query<{ user_id: string; permissions: string[]; active: boolean; email: string }>(
    'SELECT user_id, permissions, active, email FROM rx_team.members WHERE team_id = $1',
    [teamId]
  );
  return Object.fromEntries(
    rows.map(row => [row.user_id, { permissions: row.permissions, active: row.active, email: row.email }])
  );
}
const revisionOf = async () =>
  Number((await pool.query('SELECT revision FROM rx_team.teams WHERE team_id = $1', [teamId])).rows[0]?.revision);

describe('团队的作用域与成员表的镜像（ADMIN-US-290 AC#2，阶段 A 成员仍由 Admin 的成员表写）', () => {
  it('团队的作用域 ⇔ 至少一个工作区里 authorize() 放行 read；权限是各工作区放行的权限的并集', async () => {
    const mismatches: string[] = [];
    const allowsIn = await Promise.all(
      workspaces.map(async workspace => engineAllows(await membersOf(workspace), workspace))
    );
    for (const who of people) {
      const identity = await identityOf(who);
      const team = (await grantsOf(who)).find(row => row.scope === `team:${teamId}`);
      const union = permissions.filter(permission =>
        allowsIn.some(allows => allows(identity, 'read') && allows(identity, permission))
      );
      if (JSON.stringify(team?.permissions ?? []) !== JSON.stringify(union))
        mismatches.push(
          `${who.email}: team=${JSON.stringify(team?.permissions ?? null)} engine=${JSON.stringify(union)}`
        );
    }
    expect(mismatches).toEqual([]);
  });

  it('镜像：团队行随第一个工作区建出；每名成员一行，邮箱照抄，有效成员行的权限取并集、全部停用时照抄停用的权限', async () => {
    expect(
      (await pool.query('SELECT name FROM rx_team.teams WHERE team_id = $1', [teamId])).rows.map(row => row['name'])
    ).toEqual(['assets']);
    const mirror = await mirrorOf();
    expect(Object.keys(mirror).sort()).toEqual(
      [admin, editor, reviewer, reader, revoked, noRead, unverified].map(who => who.id).sort()
    );
    expect(mirror[admin.id]).toEqual({ permissions: [...permissions], active: true, email: admin.email });
    expect(mirror[editor.id]).toEqual({ permissions: ['read', 'edit'], active: true, email: editor.email });
    expect(mirror[revoked.id]).toEqual({ permissions: ['read', 'edit'], active: false, email: revoked.email });
    // 只有 edit、没有 read：镜像照抄，can_read 为假，授权函数照样不交出团队
    expect(mirror[noRead.id]).toEqual({ permissions: ['edit'], active: true, email: noRead.email });
  });

  it('改成员（调权限、移出、再加回）镜像随之改，团队修订号加一；只改配额用量的成员行写入不碰镜像、不加修订号', async () => {
    const revision = await revisionOf();
    await pool.query(
      'UPDATE admin_private.memberships SET branch_versions = branch_versions + 1, branch_bytes = branch_bytes + 10 WHERE team_id = $1 AND user_id = $2',
      [teamId, editor.id]
    );
    expect(await revisionOf()).toBe(revision);
    const generation = Number(
      (
        await pool.query(
          'SELECT generation FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
          [own.teamId, own.appId, reader.id]
        )
      ).rows[0]['generation']
    );
    await op(admin, {
      type: 'member',
      userId: reader.id,
      permissions: ['read', 'comment'],
      active: true,
      expectedGeneration: generation
    });
    expect((await mirrorOf())[reader.id]).toMatchObject({ permissions: ['read', 'comment'], active: true });
    expect(await revisionOf()).toBe(revision + 1);
    expect(await grantsOf(reader)).toContainEqual({ scope: `team:${teamId}`, permissions: ['read', 'comment'] });
    // 另一个工作区里的编辑者只读：在本工作区移出之后团队的权限只剩另一个工作区的 read
    const editorGeneration = Number(
      (
        await pool.query(
          'SELECT generation FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
          [own.teamId, own.appId, editor.id]
        )
      ).rows[0]['generation']
    );
    await op(admin, {
      type: 'member',
      userId: editor.id,
      permissions: ['read', 'edit'],
      active: false,
      expectedGeneration: editorGeneration
    });
    expect((await mirrorOf())[editor.id]).toMatchObject({ permissions: ['read'], active: true });
    expect(await grantsOf(editor)).toContainEqual({ scope: `team:${teamId}`, permissions: ['read'] });
    expect(await grantsOf(editor)).not.toContainEqual(expect.objectContaining({ scope: teamAccessScope(own) }));
  });

  it('删掉一个团队的全部工作区（测试与演练的清理）：镜像的成员行与团队行一起删掉', async () => {
    const lone = { teamId: randomUUID(), appId: 'assets' };
    await repository.initialize({ ...lone, name: 'lone', bootstrapKey: randomUUID(), admin, schema: assetSchema });
    expect(
      (await pool.query('SELECT count(*)::int AS n FROM rx_team.members WHERE team_id = $1', [lone.teamId])).rows[0][
        'n'
      ]
    ).toBe(1);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const table of workspaceTables) await client.query(`DELETE FROM ${table} WHERE team_id = $1`, [lone.teamId]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const { rows } = await pool.query(
      'SELECT (SELECT count(*)::int FROM rx_team.members WHERE team_id = $1) AS members, (SELECT count(*)::int FROM rx_team.teams WHERE team_id = $1) AS teams',
      [lone.teamId]
    );
    expect(rows[0]).toEqual({ members: 0, teams: 0 });
  });
});
