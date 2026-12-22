/**
 * US-341 AC#1～#8 的真栈用例：团队成员规则可配（最后一名管理员须保留的权限集合、邀请可授予的权限组合）与给 manage 成员的邀请列表。
 * 同 `team.stack.spec.ts`，由 `scripts/stack.mjs` 起一次性 Supabase 栈并经环境变量给出连接信息（`pnpm nx run rx-plugin-team:test-stack`）。
 *
 * 规则以迁移所有者经 `rx_team.set_member_rules()` 设置（部署方的入口，客户端没有）；成员命令、邀请命令与邀请列表全部经
 * `TeamMembersClient`（PostgREST RPC），不用 mock。团队与第一批成员以迁移所有者在库里建。
 */
import { TeamCommandError, TeamMembersClient } from '../../members.js';
import type { TeamInvitation, TeamPermission } from '../../types.js';
import { account, clientOf, container, literal, member, runId, sql, team, url, type Account } from './stack-env.js';

const all: TeamPermission[] = ['read', 'edit', 'comment', 'review', 'merge', 'manage'];
/** Admin 的五个角色预设：管理员、合并者、编辑者、审核者、只读成员。 */
const presets: TeamPermission[][] = [
  all,
  ['read', 'edit', 'comment', 'review', 'merge'],
  ['read', 'edit', 'comment'],
  ['read', 'comment', 'review'],
  ['read']
];
const day = 86_400_000;

async function failure(promise: Promise<unknown>): Promise<TeamCommandError> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommandError);
  return error as TeamCommandError;
}
const membersOf = (who: Account) => new TeamMembersClient(clientOf(who.id));

/** 以迁移所有者设置团队的成员规则（部署脚本的做法），交出这次是否改了配置（psql 的 `t` / `f`）。 */
function setRules(
  teamId: string,
  lastAdmin: readonly string[],
  invitationSets: readonly (readonly string[])[] | null
): Promise<string> {
  const sets = invitationSets === null ? 'NULL' : `${literal(JSON.stringify(invitationSets))}::jsonb`;
  return sql(
    `SELECT rx_team.set_member_rules(${literal(teamId)}, ARRAY[${lastAdmin.map(literal).join(', ')}]::text[], ${sets})`
  );
}
/** 团队的两项配置，原样读出（迁移所有者）。 */
const rulesOf = (teamId: string) =>
  sql(`SELECT last_admin_permissions::text || ' ' || coalesce(invitation_permission_sets::text, 'NULL')
    FROM rx_team.teams WHERE team_id = ${literal(teamId)}`);
/** 一名成员的权限、代次与有效状态（迁移所有者读成员表）。 */
const rowOf = (teamId: string, who: Account) =>
  sql(`SELECT permissions::text || ' ' || generation || ' ' || active
    FROM rx_team.members WHERE team_id = ${literal(teamId)} AND user_id = ${literal(who.id)}`);
async function generationOf(teamId: string, who: Account): Promise<number> {
  return Number(
    await sql(
      `SELECT generation FROM rx_team.members WHERE team_id = ${literal(teamId)} AND user_id = ${literal(who.id)}`
    )
  );
}
/** jsonb 的文本形式（元素之间是逗号加空格），细节里列出的允许组合就是这个形式。 */
const jsonbText = (value: unknown) => JSON.stringify(value).replaceAll(',', ', ');

describe.skipIf(!url || !container)('US-341 团队成员规则可配与邀请列表（一次性 Supabase 栈）', () => {
  let alice: Account;
  let bob: Account;
  let carol: Account;
  let dave: Account;
  let stranger: Account;
  let xavier: Account;
  let yvonne: Account;

  beforeAll(async () => {
    [alice, bob, carol, dave, stranger, xavier, yvonne] = await Promise.all(
      ['r-alice', 'r-bob', 'r-carol', 'r-dave', 'r-stranger', 'r-x', 'r-y'].map(name => account(name))
    );
  });

  it('AC#1 最后一名管理员须持六项：甲持六项、乙只持 read 与 manage；降级甲、甲退出、移出甲都以 state 拒绝，甲不变', async () => {
    const teamId = `rules1-${runId}`;
    await team(teamId, alice);
    await member(teamId, bob, ['read', 'manage']);
    expect(await setRules(teamId, all, null)).toBe('t');
    const before = await rowOf(teamId, alice);
    const generation = await generationOf(teamId, alice);
    const demoted = await failure(membersOf(bob).setPermissions(teamId, alice.id, ['read', 'manage'], generation));
    const left = await failure(membersOf(alice).leave(teamId));
    const removed = await failure(membersOf(bob).setPermissions(teamId, alice.id, [], generation));
    for (const error of [demoted, left, removed]) {
      expect(error.code).toBe('state');
      // 细节写明配置的权限集合
      expect(error.detail).toContain(all.join(', '));
    }
    expect(await rowOf(teamId, alice)).toBe(before);
    expect(before).toBe(`{${all.join(',')}} 1 true`);
  });

  it('AC#2 另有丙也持六项：降级甲成功（持六项的从两名变成一名，不触发规则）；之后降级最后一名才拒绝', async () => {
    const teamId = `rules2-${runId}`;
    await team(teamId, alice);
    await member(teamId, bob, ['read', 'manage']);
    await member(teamId, carol, all);
    await setRules(teamId, all, null);
    const generation = await generationOf(teamId, alice);
    // 乙做同一改动仍按 US-239 拒绝：不能调整权限比自己多的成员（这条与本故事的规则无关，不变）
    expect((await failure(membersOf(bob).setPermissions(teamId, alice.id, ['read', 'manage'], generation))).code).toBe(
      'forbidden'
    );
    const demoted = await membersOf(carol).setPermissions(teamId, alice.id, ['read', 'manage'], generation);
    expect(demoted).toMatchObject({ generation: generation + 1, previousPermissions: all });
    expect(await rowOf(teamId, alice)).toBe(`{read,manage} ${generation + 1} true`);
    // 丙成了最后一名持六项的成员：再把他降级就是从一名变成零名
    const last = await failure(
      membersOf(alice).setPermissions(teamId, carol.id, ['read', 'manage'], await generationOf(teamId, carol))
    );
    expect(last.code).toBe('state');
  });

  it('规则在团队行的锁下判：两名持六项的成员同时互相降级，只有一个成功', async () => {
    const teamId = `rules-race-${runId}`;
    await team(teamId, alice);
    await member(teamId, carol, all);
    await setRules(teamId, all, null);
    const [aliceGeneration, carolGeneration] = [await generationOf(teamId, alice), await generationOf(teamId, carol)];
    const results = await Promise.allSettled([
      membersOf(alice).setPermissions(teamId, carol.id, ['read', 'manage'], carolGeneration),
      membersOf(carol).setPermissions(teamId, alice.id, ['read', 'manage'], aliceGeneration)
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    expect(rejected.map(result => (result.reason as TeamCommandError).code)).toEqual(['state']);
    expect(
      await sql(`SELECT count(*) FROM rx_team.members WHERE team_id = ${literal(teamId)}
        AND can_read AND permissions @> ARRAY[${all.map(literal).join(', ')}]::text[]`)
    ).toBe('1');
  });

  it('AC#3 默认配置（未设）：两项配置是 {manage} 与不限；只要求至少一名有效的 manage 成员', async () => {
    const teamId = `rules3-${runId}`;
    await team(teamId, alice);
    await member(teamId, bob, ['read', 'manage']);
    expect(await rulesOf(teamId)).toBe('{manage} NULL');
    // 持六项的唯一成员降成 read 与 manage：默认规则不管六项，成功
    await membersOf(alice).setPermissions(teamId, alice.id, ['read', 'manage'], await generationOf(teamId, alice));
    await membersOf(bob).setPermissions(teamId, alice.id, ['read'], await generationOf(teamId, alice));
    // 乙成了最后一名 manage 成员：退出被拒，细节写明默认的集合
    const left = await failure(membersOf(bob).leave(teamId));
    expect(left).toMatchObject({ code: 'state', detail: 'the last member holding manage cannot leave' });
    // 默认不限邀请组合：邀请人权限之内、含 read 的任意组合
    await expect(
      membersOf(bob).invite(teamId, {
        id: `inv3-${runId}`,
        email: `free-${runId}@team.test`,
        permissions: ['read', 'manage'],
        expiresAt: Date.now() + day
      })
    ).resolves.toMatchObject({ version: 1 });
  });

  it('AC#4 邀请只能授予五个组合：read + merge 以 invalid 拒绝并列出允许的组合，「编辑者」组合成功；重发成不允许的组合同样拒绝', async () => {
    const teamId = `rules4-${runId}`;
    await team(teamId, alice);
    await setRules(teamId, ['manage'], presets);
    const rejected = await failure(
      membersOf(alice).invite(teamId, {
        id: `inv4-merge-${runId}`,
        email: `merge-${runId}@team.test`,
        permissions: ['read', 'merge'],
        expiresAt: Date.now() + day
      })
    );
    expect(rejected.code).toBe('invalid');
    expect(rejected.detail).toContain(jsonbText(presets));
    expect(
      await sql(
        `SELECT count(*) FROM rx_team.invitations WHERE team_id = ${literal(teamId)} AND id = ${literal(`inv4-merge-${runId}`)}`
      )
    ).toBe('0');
    const editor = {
      id: `inv4-editor-${runId}`,
      email: `editor-${runId}@team.test`,
      permissions: ['read', 'edit', 'comment'] as TeamPermission[],
      expiresAt: Date.now() + day
    };
    const issued = await membersOf(alice).invite(teamId, editor);
    expect(issued.version).toBe(1);
    // 按集合比较：同一组合换个顺序也认
    await expect(
      membersOf(alice).invite(teamId, {
        ...editor,
        permissions: ['comment', 'read', 'edit'],
        expectedVersion: issued.version
      })
    ).resolves.toMatchObject({ version: 2 });
    const resent = await failure(
      membersOf(alice).invite(teamId, { ...editor, permissions: ['read', 'merge'], expectedVersion: 2 })
    );
    expect(resent.code).toBe('invalid');
    expect(
      await sql(
        `SELECT version FROM rx_team.invitations WHERE team_id = ${literal(teamId)} AND id = ${literal(editor.id)}`
      )
    ).toBe('2');
  });

  it('AC#5 / AC#8 五种状态的邀请：manage 成员经 TeamMembersClient 看到五条与各自的状态、没有令牌摘要，形状与 SQL 函数一致；只读成员与非成员读不到', async () => {
    const teamId = `rules5-${runId}`;
    await team(teamId, alice);
    await member(teamId, dave, ['read']);
    const invite = (id: string, email: string, permissions: TeamPermission[] = ['read']) =>
      membersOf(alice).invite(teamId, { id, email, permissions, expiresAt: Date.now() + day });
    await invite('pending', `pending-${runId}@team.test`, ['read', 'edit']);
    const accepted = await invite('accepted', xavier.email);
    await membersOf(xavier).acceptInvitation(teamId, 'accepted', accepted.token);
    const declined = await invite('declined', yvonne.email);
    await membersOf(yvonne).declineInvitation(teamId, 'declined', declined.token);
    const revoked = await invite('revoked', `revoked-${runId}@team.test`);
    await membersOf(alice).revokeInvitation(teamId, 'revoked', revoked.version);
    await invite('expired', `expired-${runId}@team.test`);
    await sql(`UPDATE rx_team.invitations SET expires_at = 1 WHERE team_id = ${literal(teamId)} AND id = 'expired'`);

    const listed = await membersOf(alice).listInvitations(teamId);
    expect(listed.map(({ id, state }) => [id, state])).toEqual([
      ['pending', 'pending'],
      ['accepted', 'accepted'],
      ['declined', 'declined'],
      ['revoked', 'revoked'],
      ['expired', 'expired']
    ]);
    expect(listed[0]).toEqual({
      id: 'pending',
      email: `pending-${runId}@team.test`,
      permissions: ['read', 'edit'],
      state: 'pending',
      inviterId: alice.id,
      expiresAt: expect.any(Number),
      version: 1,
      acceptedBy: null
    } satisfies Record<keyof TeamInvitation, unknown>);
    expect(listed[1]).toMatchObject({ email: xavier.email, acceptedBy: xavier.id });
    expect(listed[3]).toMatchObject({ version: 2 });
    // 与 SQL 函数的行一一对应（列名改成驼峰），没有令牌与摘要
    const { data, error } = await clientOf(alice.id).rpc('rx_team_invitations', { p_team_id: teamId });
    expect(error).toBeNull();
    const rows = data as Record<string, unknown>[];
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      ['accepted_by', 'email', 'expires_at', 'invitation_id', 'inviter_id', 'permissions', 'state', 'version'].sort()
    );
    expect(
      rows.map(row => ({
        id: row['invitation_id'],
        email: row['email'],
        permissions: row['permissions'],
        state: row['state'],
        inviterId: row['inviter_id'],
        expiresAt: row['expires_at'],
        version: row['version'],
        acceptedBy: row['accepted_by']
      }))
    ).toEqual(listed);
    expect(JSON.stringify(rows)).not.toMatch(/token|hash/);
    // 只读成员与非成员读不到
    expect(await membersOf(dave).listInvitations(teamId)).toEqual([]);
    expect(await membersOf(stranger).listInvitations(teamId)).toEqual([]);
  });

  it('AC#6 成员会话经 PostgREST 改团队的两项配置：没有入口、被拒，配置不变', async () => {
    const teamId = `rules6-${runId}`;
    await team(teamId, alice);
    const before = await rulesOf(teamId);
    const client = clientOf(alice.id);
    const args = { p_team_id: teamId, p_last_admin_permissions: all, p_invitation_permission_sets: [['read']] };
    // 设置函数在 rx_team 里：schema 不经 PostgREST 暴露，public 下也没有同名入口
    expect((await client.schema('rx_team').rpc('set_member_rules', args)).error).not.toBeNull();
    expect((await client.rpc('set_member_rules', args)).error).not.toBeNull();
    expect(
      (
        await client
          .schema('rx_team')
          .from('teams')
          .update({ last_admin_permissions: all, invitation_permission_sets: [['read']] })
          .eq('team_id', teamId)
      ).error
    ).not.toBeNull();
    // 库里的权限：客户端角色执行不了设置函数，也写不了团队表
    expect(
      await sql(`SELECT has_function_privilege('authenticated', 'rx_team.set_member_rules(text, text[], jsonb)', 'EXECUTE')
        OR has_function_privilege('anon', 'rx_team.set_member_rules(text, text[], jsonb)', 'EXECUTE')
        OR has_table_privilege('authenticated', 'rx_team.teams', 'UPDATE')`)
    ).toBe('f');
    expect(await rulesOf(teamId)).toBe(before);
    expect(before).toBe('{manage} NULL');
  });

  it('AC#7 部署脚本重复设置同一份配置：第二遍无变化（团队行不被重写）', async () => {
    const teamId = `rules7-${runId}`;
    await team(teamId, alice);
    expect(await setRules(teamId, all, presets)).toBe('t');
    const stored = await rulesOf(teamId);
    const xmin = await sql(`SELECT xmin::text FROM rx_team.teams WHERE team_id = ${literal(teamId)}`);
    expect(await setRules(teamId, all, presets)).toBe('f');
    // 同一份配置换个写法（权限乱序、重复，组合重复）也是同一份
    expect(
      await setRules(teamId, ['manage', 'merge', 'review', 'comment', 'edit', 'read', 'manage'], [...presets, ['read']])
    ).toBe('f');
    expect(await sql(`SELECT xmin::text FROM rx_team.teams WHERE team_id = ${literal(teamId)}`)).toBe(xmin);
    expect(await rulesOf(teamId)).toBe(stored);
    expect(stored).toBe(`{${all.join(',')}} ${jsonbText(presets)}`);
  });

  it('比较交换的预期值为 NULL（直接调 PostgREST）：改权限、撤销与邀请都以 invalid 拒绝并点名参数，成员与邀请不变', async () => {
    const teamId = `rules-null-${runId}`;
    await team(teamId, alice);
    await member(teamId, bob, ['read', 'edit', 'comment']);
    const before = await rowOf(teamId, bob);
    const issued = await membersOf(alice).invite(teamId, {
      id: 'null-cas',
      email: `null-cas-${runId}@team.test`,
      permissions: ['read'],
      expiresAt: Date.now() + day
    });
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      const { error, status } = await clientOf(alice.id).rpc(fn, args);
      return { status, message: error?.message, details: error?.details, code: error?.code };
    };
    expect(
      await rpc('rx_team_set_permissions', {
        p_team_id: teamId,
        p_user_id: bob.id,
        p_permissions: ['read'],
        p_expected_generation: null
      })
    ).toEqual({ status: 400, message: 'invalid', details: 'p_expected_generation must not be null', code: '22023' });
    expect(await rowOf(teamId, bob)).toBe(before);
    expect(
      await rpc('rx_team_invitation_revoke', {
        p_team_id: teamId,
        p_invitation_id: 'null-cas',
        p_expected_version: null
      })
    ).toEqual({ status: 400, message: 'invalid', details: 'p_expected_version must not be null', code: '22023' });
    expect(
      await rpc('rx_team_invite', {
        p_team_id: teamId,
        p_invitation_id: 'null-cas',
        p_email: `null-cas-${runId}@team.test`,
        p_permissions: ['read'],
        p_expires_at: Date.now() + day,
        p_expected_version: null
      })
    ).toEqual({ status: 400, message: 'invalid', details: 'p_expected_version must not be null', code: '22023' });
    const [stored] = (await membersOf(alice).listInvitations(teamId)).filter(item => item.id === 'null-cas');
    expect(stored).toMatchObject({ state: 'pending', version: issued.version });
    // 不传预期版本的邀请照旧按默认的 0：同一个标识已有版本 1，以 conflict 拒绝
    expect(
      await rpc('rx_team_invite', {
        p_team_id: teamId,
        p_invitation_id: 'null-cas',
        p_email: `null-cas-${runId}@team.test`,
        p_permissions: ['read'],
        p_expires_at: Date.now() + day
      })
    ).toMatchObject({ message: 'conflict' });
  });

  it('设置的校验：集合须含 manage、只取六项权限、组合须含 read 且不能是空表；没有成员持有的集合以 state 拒绝；团队不存在为 not_found', async () => {
    const teamId = `rules-check-${runId}`;
    await team(teamId, alice);
    await member(teamId, bob, ['read', 'manage']);
    const rejected = (work: Promise<string>) =>
      work.then(
        () => '',
        (error: Error) => error.message
      );
    expect(await rejected(setRules(teamId, ['read', 'merge'], null))).toMatch(/ERROR: {2}invalid/);
    expect(await rejected(setRules(teamId, ['manage', 'owner'], null))).toMatch(/ERROR: {2}invalid/);
    expect(await rejected(setRules(teamId, ['manage'], [['edit']]))).toMatch(/ERROR: {2}invalid/);
    expect(await rejected(setRules(teamId, ['manage'], [['read', 'owner']]))).toMatch(/ERROR: {2}invalid/);
    expect(await rejected(setRules(teamId, ['manage'], []))).toMatch(/ERROR: {2}invalid/);
    expect(await rejected(setRules(`missing-${runId}`, ['manage'], null))).toMatch(/ERROR: {2}not_found/);
    // 甲把自己降成 read 与 manage 之后没人持六项：设置成六项会让规则从一开始就不成立
    await membersOf(alice).setPermissions(teamId, alice.id, ['read', 'manage'], await generationOf(teamId, alice));
    expect(await rejected(setRules(teamId, all, null))).toMatch(/ERROR: {2}state/);
    expect(await rulesOf(teamId)).toBe('{manage} NULL');
  });

  it('命令入口锁成员时按主键核对邮箱：不随账号总数扫描 auth.users；用户标识不是 uuid 的成员照旧不算有效成员，不报错', async () => {
    const teamId = `rules-lookup-${runId}`;
    await team(teamId, alice);
    await member(teamId, { id: 'not-a-uuid', email: `odd-${runId}@team.test` }, ['read', 'edit']);
    // 一个会回滚的事务：先添两千个账号并更新统计信息，再数锁成员这一次顺序扫描读了 auth.users 几行
    const answer = await sql(`BEGIN;
      INSERT INTO auth.users (id, email) SELECT gen_random_uuid(), 'crowd-' || i || '-${runId}@team.test' FROM generate_series(1, 2000) AS i;
      ANALYZE auth.users;
      CREATE TEMP TABLE seen ON COMMIT DROP AS
        SELECT seq_tup_read AS before FROM pg_stat_xact_all_tables WHERE relid = 'auth.users'::regclass;
      CREATE TEMP TABLE locked ON COMMIT DROP AS
        SELECT user_id FROM rx_team.pull_members(${literal(teamId)}, ARRAY[${literal(alice.id)}, 'not-a-uuid']);
      SELECT 'members=' || (SELECT string_agg(user_id, ',') FROM locked) || ' scanned=' || (seq_tup_read - before)
        FROM pg_stat_xact_all_tables, seen WHERE relid = 'auth.users'::regclass;
      ROLLBACK;`);
    expect(answer).toContain(`members=${alice.id} scanned=0`);
  });
});
