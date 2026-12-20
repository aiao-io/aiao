import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { memberActions, type Command, type Identity, type Permission } from '../model.js';
import { CollaborationReader } from '../reader.js';
import { canGrant, roleIds, roleOf, rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { spaceFeatures, spaceFeatureState } from '../space-features.js';
import { maskEmail } from './audit-details.js';
import { pgReadSource } from './pg-read.js';
import { CollaborationRepository } from './repository.js';
import {
  asMember,
  inviteLifetime,
  joinTeam,
  memberGeneration,
  rowsAsMember,
  rpcFailure,
  setTeamMember
} from './team-members.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

const { workspaceTables } = (await import(new URL('../../scripts/e2e-fixtures.mjs', import.meta.url).href)) as {
  workspaceTables: string[];
};

/**
 * 成员与邀请改走平台 SQL 之后的规则（ADMIN-US-290 阶段 M，AC#3；构建计划 T4，移植自 `invitations.spec.ts`、`invitation-preview.spec.ts`、
 * `leave.spec.ts` 与 `engine.spec.ts` 里成员的用例）。全部经平台的 `rx_team_*` RPC，以登录用户身份调用（PostgREST 的写法）：
 *
 * - 六个成员与邀请命令登录账号能执行、访客不能；
 * - Admin 的成员规则在初始化时写进平台（`rx_team.set_member_rules()`）：最后一名持有六项权限的成员不能降级、移出或退出（唯一成员同理），
 *   邀请只能授予五个角色预设之一（重复的权限按预设去重存下），持 read + manage 的管理者降级唯一的管理员同样以 `state` 拒绝（构建计划
 *   M16 第 4 项）；
 * - Admin 补的三条：邀请人失权之后拒绝邀请以 `voided` 拒绝，邮箱未验证的成员退出以 `forbidden` 拒绝，邀请权限按词表顺序去重；
 * - 重复接受、重复拒绝什么都不写；接受时邮箱存小写；邀请列表超过一千条照样按序号分页读完，只有管理者读得到；预览只收令牌摘要。
 */
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const person = (name: string, domain = 'example.test'): Identity => ({
  id: randomUUID(),
  email: `${name}+${randomUUID().slice(0, 8)}@${domain}`,
  verified: true
});
const full = rolePresets.admin;

/** 一个新工作台：初始管理员与它的团队。 */
async function workbench(name = 'team') {
  const admin = person(`${name}-admin`);
  const teamId = `${name}-${randomUUID()}`;
  await registerUsers(db, [admin]);
  await repository.initialize({
    teamId,
    appId: 'assets',
    name,
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  });
  return { teamId, appId: 'assets', admin };
}
type Bench = Awaited<ReturnType<typeof workbench>>;

/** 认证服务里登记几个人，再按权限加入团队。 */
async function join(bench: Bench, members: readonly [Identity, readonly Permission[]][]) {
  await registerUsers(
    db,
    members.map(([who]) => who)
  );
  for (const [who, permissions] of members) await joinTeam(pool, bench.teamId, bench.admin, who, permissions);
}

/** 发一份邀请，返回服务端给的令牌。 */
async function invite(bench: Bench, inviter: Identity, id: string, email: string, permissions: readonly string[]) {
  const issued = await asMember<{ token: string; version: number }>(pool, inviter, 'rx_team_invite', {
    p_team_id: bench.teamId,
    p_invitation_id: id,
    p_email: email,
    p_permissions: [...permissions],
    p_expires_at: Date.now() + inviteLifetime,
    p_expected_version: 0
  });
  return issued.token;
}

/** 版本行：修订号与审计条数。 */
async function versions(bench: Bench) {
  const { rows } = await pool.query<{ revision: string; audit_count: string }>(
    'SELECT revision, audit_count FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
    [bench.teamId, bench.appId]
  );
  return { revision: Number(rows[0].revision), auditCount: Number(rows[0].audit_count) };
}

async function teamMember(bench: Bench, userId: string) {
  const { rows } = await pool.query<{ email: string; permissions: string[]; active: boolean }>(
    'SELECT email, permissions, active FROM rx_team.members WHERE team_id = $1 AND user_id = $2',
    [bench.teamId, userId]
  );
  return rows[0];
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-team-members' });
  pool = db.pool;
  repository = new CollaborationRepository(pool);
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

/** 阶段 M 开放的六个成员与邀请命令（签名同 `install-check.ts` 的 `openTeamCommands`）。 */
const commands = [
  'public.rx_team_invite(text, text, text, text[], bigint, integer)',
  'public.rx_team_invitation_revoke(text, text, integer)',
  'public.rx_team_invitation_accept(text, text, text)',
  'public.rx_team_invitation_decline(text, text, text)',
  'public.rx_team_set_permissions(text, text, text[], integer)',
  'public.rx_team_leave(text)'
];

describe('成员与邀请命令的执行权（ADMIN-US-290 阶段 M，AC#3）', () => {
  it('六个命令登录账号能执行、访客不能；访客调用以 permission denied 拒绝', async () => {
    const { rows } = await pool.query<{ signature: string; authenticated: boolean; anon: boolean }>(
      `SELECT s AS signature, has_function_privilege('authenticated', s, 'EXECUTE') AS authenticated,
         has_function_privilege('anon', s, 'EXECUTE') AS anon
       FROM unnest($1::text[]) AS s`,
      [commands]
    );
    expect(rows).toEqual(commands.map(signature => ({ signature, authenticated: true, anon: false })));
    const bench = await workbench('grants');
    const refused = await rpcFailure(asMember(pool, null, 'rx_team_leave', { p_team_id: bench.teamId }));
    expect(refused.sqlState).toBe('42501');
    expect(refused.code).toMatch(/permission denied for function rx_team_leave/);
  });
});

describe('Admin 的成员规则写进平台（ADMIN-US-290 阶段 M，M2）', () => {
  it('初始化写下规则：最后一名管理员要持有六项权限，邀请只能授予五个角色预设；再次初始化不改团队行', async () => {
    const bench = await workbench('rules');
    const read = async () =>
      (
        await pool.query<{ last: string[]; sets: string[][]; xmin: string }>(
          `SELECT last_admin_permissions AS last, invitation_permission_sets AS sets, xmin::text FROM rx_team.teams
           WHERE team_id = $1`,
          [bench.teamId]
        )
      ).rows[0];
    const first = await read();
    expect(first.last).toEqual([...full]);
    expect(first.sets).toEqual(roleIds.map(id => [...rolePresets[id]]));
    await repository
      .initialize({
        teamId: bench.teamId,
        appId: bench.appId,
        name: 'rules',
        bootstrapKey: randomUUID(),
        admin: bench.admin,
        schema: assetSchema
      })
      .catch(() => undefined);
    expect(await read()).toEqual(first);
  });

  it('绕过界面发自定义权限的邀请：invalid，邀请表没有这一行', async () => {
    const bench = await workbench('custom');
    const refused = await rpcFailure(invite(bench, bench.admin, 'custom', 'x@example.test', ['read', 'edit']));
    expect(refused).toMatchObject({ code: 'invalid', sqlState: '22023' });
    const { rows } = await pool.query('SELECT 1 FROM rx_team.invitations WHERE team_id = $1', [bench.teamId]);
    expect(rows).toEqual([]);
  });

  it('邀请的权限重复或乱序：按预设去重、按词表顺序存下，接受之后成员的权限同样去重', async () => {
    const bench = await workbench('dedupe');
    const invitee = person('dedupe-invitee');
    await registerUsers(db, [invitee]);
    const token = await invite(bench, bench.admin, 'dup', invitee.email, ['comment', 'read', 'read', 'edit']);
    const { rows } = await pool.query<{ permissions: string[] }>(
      'SELECT permissions FROM rx_team.invitations WHERE team_id = $1 AND id = $2',
      [bench.teamId, 'dup']
    );
    expect(rows[0].permissions).toEqual([...rolePresets.editor]);
    await asMember(pool, invitee, 'rx_team_invitation_accept', {
      p_team_id: bench.teamId,
      p_invitation_id: 'dup',
      p_token: token
    });
    expect((await teamMember(bench, invitee.id)).permissions).toEqual([...rolePresets.editor]);
  });

  it('最后一名持有六项权限的成员不能降级、移出或退出（另有一名 read + manage 的成员也一样）', async () => {
    const bench = await workbench('last');
    const manager = person('last-manager');
    await join(bench, [[manager, ['read', 'manage']]]);
    const generation = await memberGeneration(pool, bench.teamId, bench.admin.id);
    for (const permissions of [rolePresets.merger, []]) {
      const refused = await rpcFailure(
        asMember(pool, bench.admin, 'rx_team_set_permissions', {
          p_team_id: bench.teamId,
          p_user_id: bench.admin.id,
          p_permissions: [...permissions],
          p_expected_generation: generation
        })
      );
      expect(refused).toMatchObject({ code: 'state', sqlState: '22023' });
    }
    expect(await rpcFailure(asMember(pool, bench.admin, 'rx_team_leave', { p_team_id: bench.teamId }))).toMatchObject({
      code: 'state'
    });
    // 持 read + manage 的管理者降级唯一的管理员：最后一名管理员的检查排在「不能调整权限比自己多的成员」之前（M16 第 4 项）
    const demoted = await rpcFailure(
      asMember(pool, manager, 'rx_team_set_permissions', {
        p_team_id: bench.teamId,
        p_user_id: bench.admin.id,
        p_permissions: [...rolePresets.viewer],
        p_expected_generation: generation
      })
    );
    expect(demoted).toMatchObject({ code: 'state' });
    expect((await teamMember(bench, bench.admin.id)).permissions).toEqual([...full]);
  });

  it('唯一的成员不能退出：state', async () => {
    const bench = await workbench('alone');
    expect(await rpcFailure(asMember(pool, bench.admin, 'rx_team_leave', { p_team_id: bench.teamId }))).toMatchObject({
      code: 'state',
      sqlState: '22023'
    });
    expect((await teamMember(bench, bench.admin.id)).active).toBe(true);
  });

  it('先让编辑者接任管理员再退出：两步依次生效', async () => {
    const bench = await workbench('handover');
    const editor = person('handover-editor');
    await join(bench, [[editor, rolePresets.editor]]);
    await setTeamMember(pool, bench.teamId, bench.admin, editor.id, full);
    await asMember(pool, bench.admin, 'rx_team_leave', { p_team_id: bench.teamId });
    expect(await teamMember(bench, bench.admin.id)).toMatchObject({ active: false, permissions: [] });
    expect((await teamMember(bench, editor.id)).permissions).toEqual([...full]);
  });
});

describe('Admin 补在平台成员命令上的三条规则（ADMIN-US-290 阶段 M，M12）', () => {
  it('邀请人失权之后拒绝邀请：voided（与接受同一个错误码与说明），邀请仍待接受', async () => {
    const bench = await workbench('voided');
    const manager = person('voided-manager');
    const invitee = person('voided-invitee');
    await join(bench, [[manager, full]]);
    await registerUsers(db, [invitee]);
    const token = await invite(bench, manager, 'inv', invitee.email, rolePresets.editor);
    await setTeamMember(pool, bench.teamId, bench.admin, manager.id, rolePresets.viewer);
    const args = { p_team_id: bench.teamId, p_invitation_id: 'inv', p_token: token };
    const declined = await rpcFailure(asMember(pool, invitee, 'rx_team_invitation_decline', args));
    const accepted = await rpcFailure(asMember(pool, invitee, 'rx_team_invitation_accept', args));
    expect(declined).toEqual(accepted);
    expect(declined).toMatchObject({ code: 'voided', sqlState: 'P0001' });
    const { rows } = await pool.query<{ state: string }>(
      'SELECT state FROM rx_team.invitations WHERE team_id = $1 AND id = $2',
      [bench.teamId, 'inv']
    );
    expect(rows[0].state).toBe('pending');
  });

  it('邮箱未验证的成员退出：forbidden，成员行不变', async () => {
    const bench = await workbench('unverified');
    const editor = person('unverified-editor');
    await join(bench, [[editor, rolePresets.editor]]);
    await registerUsers(db, [{ ...editor, verified: false }]);
    expect(await rpcFailure(asMember(pool, editor, 'rx_team_leave', { p_team_id: bench.teamId }))).toMatchObject({
      code: 'forbidden',
      sqlState: '42501'
    });
    expect(await teamMember(bench, editor.id)).toMatchObject({ active: true, permissions: [...rolePresets.editor] });
  });
});

describe('邀请的接受、拒绝、列表与预览（ADMIN-US-290 阶段 M，AC#3）', () => {
  it('重复接受与重复拒绝什么都不写：修订号与审计条数不变', async () => {
    const bench = await workbench('replay');
    const joined = person('replay-joined');
    const declined = person('replay-declined');
    await registerUsers(db, [joined, declined]);
    const joinToken = await invite(bench, bench.admin, 'join', joined.email, rolePresets.editor);
    const declineToken = await invite(bench, bench.admin, 'decline', declined.email, rolePresets.viewer);
    const accept = () =>
      asMember(pool, joined, 'rx_team_invitation_accept', {
        p_team_id: bench.teamId,
        p_invitation_id: 'join',
        p_token: joinToken
      });
    const decline = () =>
      asMember(pool, declined, 'rx_team_invitation_decline', {
        p_team_id: bench.teamId,
        p_invitation_id: 'decline',
        p_token: declineToken
      });
    const first = [await accept(), await decline()];
    const before = await versions(bench);
    expect([await accept(), await decline()]).toEqual(first);
    expect(await versions(bench)).toEqual(before);
  });

  it('撤销已撤销的邀请：平台照样放行（版本加一），审计照旧记一条撤销邀请，修订号与审计条数各加一，不报错（与阶段 M 之前的引擎相同）', async () => {
    const bench = await workbench('revoke-twice');
    await invite(bench, bench.admin, 'twice', `twice+${randomUUID().slice(0, 8)}@example.test`, rolePresets.viewer);
    const revoke = (expected: number) =>
      asMember<{ invitationId: string; version: number }>(pool, bench.admin, 'rx_team_invitation_revoke', {
        p_team_id: bench.teamId,
        p_invitation_id: 'twice',
        p_expected_version: expected
      });
    expect(await revoke(1)).toEqual({ invitationId: 'twice', version: 2 });
    const before = await versions(bench);
    expect(await revoke(2)).toEqual({ invitationId: 'twice', version: 3 });
    expect(await versions(bench)).toEqual({ revision: before.revision + 1, auditCount: before.auditCount + 1 });
    const { rows } = await pool.query<{ action: string; actor_id: string; details: Record<string, unknown> }>(
      `SELECT action, actor_id, details FROM public.admin_audit
        WHERE team_id = $1 AND app_id = $2 AND action = 'revoke_invite' ORDER BY seq`,
      [bench.teamId, bench.appId]
    );
    expect(rows.map(row => [row.action, row.actor_id])).toEqual([
      ['revoke_invite', bench.admin.id],
      ['revoke_invite', bench.admin.id]
    ]);
    expect(rows.map(row => row.details['details'])).toEqual([
      expect.objectContaining({
        type: 'revoke_invite',
        id: 'twice',
        expectedVersion: 1,
        result: { invitationId: 'twice' }
      }),
      expect.objectContaining({
        type: 'revoke_invite',
        id: 'twice',
        expectedVersion: 2,
        result: { invitationId: 'twice' }
      })
    ]);
  });

  it('接受时成员的邮箱存小写', async () => {
    const bench = await workbench('lower');
    const mixed = person('Mixed.Case', 'Example.test');
    await join(bench, [[mixed, rolePresets.viewer]]);
    expect((await teamMember(bench, mixed.id)).email).toBe(mixed.email.toLowerCase());
  });

  it('邀请列表：超过一千条照样按序号分页读完，与平台的邀请列表同一份；只读成员读不到', async () => {
    const bench = await workbench('paging');
    const viewer = person('paging-viewer');
    await join(bench, [[viewer, rolePresets.viewer]]);
    // 夹具以迁移所有者直接写平台的邀请表（审计触发器只记登录用户的动作，这里不写审计）
    await pool.query(
      `INSERT INTO rx_team.invitations (team_id, id, email, permissions, inviter_id, token_hash, version, expires_at, state)
       SELECT $1, 'bulk-' || lpad(n::text, 4, '0'), 'bulk' || n || '@example.test', $2::text[], $3, md5(n::text), 1, $4, 'pending'
       FROM generate_series(1, 1005) AS n`,
      [bench.teamId, [...rolePresets.viewer], bench.admin.id, Date.now() + inviteLifetime]
    );
    const paged: { id: string; email: string; permissions: string[]; version: number; state: string }[] = [];
    for (let after = 0; ;) {
      const page = await rowsAsMemberView(bench.admin, bench.teamId, after);
      paged.push(
        ...page.map(row => ({
          id: row.id,
          email: row.email,
          permissions: row.permissions,
          version: row.version,
          state: row.state
        }))
      );
      if (page.length < 1000) break;
      after = Number(page.at(-1)?.seq);
    }
    const viewerJoin = paged.find(row => row.email === viewer.email.toLowerCase());
    expect(viewerJoin?.state).toBe('accepted');
    expect(paged).toHaveLength(1006);
    const platform = await rowsAsMember<{
      invitation_id: string;
      email: string;
      permissions: string[];
      version: number;
      state: string;
    }>(pool, bench.admin, 'rx_team_invitations', { p_team_id: bench.teamId });
    expect(paged).toEqual(
      platform.map(row => ({
        id: row.invitation_id,
        email: row.email,
        permissions: row.permissions,
        version: row.version,
        state: row.state
      }))
    );
    expect(await rowsAsMemberView(viewer, bench.teamId, 0)).toEqual([]);
  });

  it('预览只收令牌摘要：摘要读到可加入，原始令牌读不到', async () => {
    const bench = await workbench('preview');
    const invitee = person('preview-invitee');
    await registerUsers(db, [invitee]);
    const token = await invite(bench, bench.admin, 'inv', invitee.email, rolePresets.reviewer);
    const preview = (secret: string) =>
      asMember<Record<string, unknown> | null>(pool, invitee, 'admin_invitation_preview', {
        p_team_id: bench.teamId,
        p_invitation_id: 'inv',
        p_token_hash: secret
      });
    expect(await preview(sha256(token))).toMatchObject({
      status: 'joinable',
      workbench: 'preview',
      permissions: [...rolePresets.reviewer]
    });
    expect(await preview(token)).toBeNull();
  });
});

describe('工作区删除时清理团队（ADMIN-US-290 阶段 M，M15）', () => {
  it('删掉团队的最后一个工作区：平台的邀请、成员与团队行一起删；团队没有工作区时登录用户的成员命令报错', async () => {
    const bench = await workbench('cleanup');
    const editor = person('cleanup-editor');
    await join(bench, [[editor, rolePresets.editor]]);
    // 团队行在、工作区不在（夹具绕过外键之外的路径直接删工作区相关的行）：成员命令找不到可以审计的工作区，报错而不是悄悄跳过
    await pool.query('ALTER TABLE admin_private.workspaces DISABLE TRIGGER USER');
    try {
      await deleteWorkspace(bench);
    } finally {
      await pool.query('ALTER TABLE admin_private.workspaces ENABLE TRIGGER USER');
    }
    const orphaned = await rpcFailure(setTeamMember(pool, bench.teamId, bench.admin, editor.id, rolePresets.viewer));
    expect(orphaned.code).toMatch(/workspace/);
    const second = await workbench('cleanup-2');
    await join(second, [[person('cleanup-2-editor'), rolePresets.editor]]);
    await invite(second, second.admin, 'pending', 'pending@example.test', rolePresets.viewer);
    await deleteWorkspace(second);
    const { rows } = await pool.query<{ teams: number; members: number; invitations: number }>(
      `SELECT (SELECT count(*)::int FROM rx_team.teams WHERE team_id = $1) AS teams,
         (SELECT count(*)::int FROM rx_team.members WHERE team_id = $1) AS members,
         (SELECT count(*)::int FROM rx_team.invitations WHERE team_id = $1) AS invitations`,
      [second.teamId]
    );
    expect(rows[0]).toEqual({ teams: 0, members: 0, invitations: 0 });
  });
});

describe('引擎命令与平台成员命令的锁（ADMIN-US-290 阶段 M，M7）', () => {
  it('降级与审核同时到达：审核等在审核人的成员行上，降级提交之后读到新的权限，批准以 forbidden 拒绝', async () => {
    const bench = await workbench('demote');
    const editor = person('demote-editor');
    const reviewer = person('demote-reviewer');
    await join(bench, [
      [editor, rolePresets.editor],
      [reviewer, rolePresets.reviewer]
    ]);
    const request = await openRequest(bench, editor);
    const held = await holdOpen(async client => {
      await rpcIn(client, bench.admin, 'rx_team_set_permissions', {
        p_team_id: bench.teamId,
        p_user_id: reviewer.id,
        p_permissions: [...rolePresets.viewer],
        p_expected_generation: await memberGeneration(pool, bench.teamId, reviewer.id)
      });
    });
    const review = engineOp(bench, reviewer, {
      type: 'review',
      prId: request.prId,
      candidateId: request.candidateId,
      expectedSource: request.source,
      decision: 'approve',
      reason: '',
      expectedRevision: request.revision
    });
    expect(await outcomeWithin(review, 600)).toBe('pending');
    await held.commit();
    await expect(review).rejects.toMatchObject({ code: 'forbidden' });
    const { rows } = await pool.query(
      'SELECT 1 FROM admin_private.reviews WHERE team_id = $1 AND app_id = $2 AND pr_id = $3',
      [bench.teamId, bench.appId, request.prId]
    );
    expect(rows).toEqual([]);
  });

  it('改主干保护与改成员权限交错（先拿成员行、再写审计）：不成死锁，两条都完成；保护命令等成员命令提交', async () => {
    const bench = await workbench('policy');
    const editor = person('policy-editor');
    await join(bench, [[editor, rolePresets.editor]]);
    const generation = await memberGeneration(pool, bench.teamId, editor.id);
    // 成员命令先持有成员行（RPC 里同样会锁它），保护命令随后取工作区行、等成员行；成员命令再写审计（对工作区行取 KEY SHARE）
    const held = await holdOpen(async client => {
      await client.query('SET LOCAL lock_timeout = 5000');
      await client.query('SELECT 1 FROM rx_team.members WHERE team_id = $1 AND user_id = $2 FOR UPDATE', [
        bench.teamId,
        editor.id
      ]);
    });
    const { rows } = await pool.query<{ policy_version: number }>(
      'SELECT policy_version FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2',
      [bench.teamId, bench.appId]
    );
    const policy = engineOp(bench, bench.admin, {
      type: 'policy',
      stages: [],
      expectedVersion: rows[0].policy_version
    });
    expect(await outcomeWithin(policy, 600)).toBe('pending');
    await held.run(client =>
      rpcIn(client, bench.admin, 'rx_team_set_permissions', {
        p_team_id: bench.teamId,
        p_user_id: editor.id,
        p_permissions: [...rolePresets.reviewer],
        p_expected_generation: generation
      })
    );
    await held.commit();
    await expect(policy).resolves.toMatchObject({ policyVersion: rows[0].policy_version + 1 });
    expect((await teamMember(bench, editor.id)).permissions).toEqual([...rolePresets.reviewer]);
  });
});

describe('触发器用的 SQL 函数与 TypeScript 同口径（ADMIN-US-290 阶段 M，T8）', () => {
  it('role_of() 与 roleOf()：五个预设、乱序与重复、自定义组合与空集合逐个相同', async () => {
    const fixtures: Permission[][] = [
      ...roleIds.map(id => [...rolePresets[id]]),
      ['comment', 'read', 'edit'],
      ['read', 'read', 'review', 'comment'],
      ['read', 'edit'],
      ['read', 'manage'],
      ['edit'],
      []
    ];
    const { rows } = await pool.query<{ position: number; role: string }>(
      `SELECT f.position::int, admin_private.role_of(ARRAY(SELECT jsonb_array_elements_text(f.value))) AS role
       FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS f(value, position) ORDER BY f.position`,
      [JSON.stringify(fixtures)]
    );
    expect(rows.map(row => row.role)).toEqual(fixtures.map(roleOf));
  });

  it('mask_email() 与 maskEmail()：大小写、加号与多个 @ 的写法相同；不是邮箱时两边都报错', async () => {
    const masked = async (email: string) =>
      (await pool.query<{ masked: string }>('SELECT admin_private.mask_email($1) AS masked', [email])).rows[0].masked;
    for (const email of [
      'Jane@Example.com',
      'a@b.c',
      'x+tag@Sub.Example.org',
      'we@ird@double.test',
      'Ünïcode@例子.测试'
    ])
      expect(await masked(email), email).toBe(maskEmail(email));
    for (const email of ['noat', '@example.test', 'user@'])
      await expect(masked(email), email).rejects.toThrow(/mask_email expects a validated email address/);
    for (const email of ['noat', '@example.test', 'user@']) expect(() => maskEmail(email), email).toThrow();
  });

  it('owned_work() 与浏览器读取的 ownedWork() 相同：进行中的分支与变更请求计入，已归档、已删除、已合并与已被接替的不计', async () => {
    const bench = await workbench('owned');
    const editor = person('owned-editor');
    await join(bench, [[editor, rolePresets.editor]]);
    await engineOp(bench, bench.admin, { type: 'policy', stages: [], expectedVersion: 1 });
    // 审核中：一条分支、一条变更请求；只推送：一条分支；归档：不计；合并：不计
    await openRequest(bench, editor);
    await pushedTask(bench, editor);
    const archived = await pushedTask(bench, editor);
    const { rows: state } = await pool.query<{ revision: number }>(
      'SELECT revision FROM admin_private.task_states WHERE team_id = $1 AND app_id = $2 AND task_id = $3',
      [bench.teamId, bench.appId, archived]
    );
    await engineOp(bench, editor, { type: 'archive_task', taskId: archived, expectedRevision: state[0].revision });
    const deleted = await pushedTask(bench, editor);
    await engineOp(bench, editor, { type: 'delete_task', taskId: deleted, expectedRevision: 0 });
    // 接替登记（ADMIN-US-256）：被接替的那一条不计，接替它的那一条计
    const replaced = await pushedTask(bench, editor);
    const { rows: refs } = await pool.query<{ ref: string; head: string }>(
      "SELECT ref, head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref IN ('shared', $3)",
      [bench.teamId, bench.appId, `tasks/${replaced}`]
    );
    const headOf = (ref: string) => refs.find(row => row.ref === ref)?.head;
    await engineOp(bench, editor, {
      type: 'succeed',
      id: randomUUID(),
      taskId: replaced,
      expectedHead: headOf(`tasks/${replaced}`),
      base: headOf('shared'),
      commits: []
    });
    const merged = await openRequest(bench, editor);
    const { rows: candidate } = await pool.query<{ target: string }>(
      'SELECT target FROM admin_private.candidates WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [bench.teamId, bench.appId, merged.candidateId]
    );
    await engineOp(bench, bench.admin, {
      type: 'merge',
      prId: merged.prId,
      candidateId: merged.candidateId,
      expectedSource: merged.source,
      expectedTarget: candidate[0].target
    });
    const sql = (
      await pool.query<{ branches: string; requests: string }>(
        'SELECT branches, requests FROM admin_private.owned_work($1, $2, $3)',
        [bench.teamId, bench.appId, editor.id]
      )
    ).rows.map(row => ({ branches: Number(row.branches), requests: Number(row.requests) }))[0];
    expect(sql).toEqual({ branches: 3, requests: 1 });
    const reader = new CollaborationReader(() => pgReadSource(pool, bench.admin.id));
    expect(await reader.ownedWork({ teamId: bench.teamId, appId: bench.appId, name: 'owned' }, editor.id)).toEqual(sql);
  });
});

describe('授予校验与功能权限表在平台成员命令上逐项成立（ADMIN-US-241 AC#8、ADMIN-US-242 AC#7，ADMIN-US-290 阶段 M）', () => {
  it('改角色与邀请：操作者持有 read + manage 加其余四项的任意组合，平台接受当且仅当 canGrant，拒绝一律是 forbidden', async () => {
    const bench = await workbench('grants');
    const actor = person('grants-actor');
    const target = person('grants-target');
    await join(bench, [
      [actor, full],
      [target, rolePresets.viewer]
    ]);
    const generation = await memberGeneration(pool, bench.teamId, target.id);
    const mismatches: string[] = [];
    for (const held of withRead(['edit', 'comment', 'review', 'merge']).map(set => [...set, 'manage' as const])) {
      await setTeamMember(pool, bench.teamId, bench.admin, actor.id, held);
      for (const granted of withRead(['edit', 'comment', 'review', 'merge', 'manage'])) {
        const outcome = await probe(actor, 'rx_team_set_permissions', {
          p_team_id: bench.teamId,
          p_user_id: target.id,
          p_permissions: granted,
          p_expected_generation: generation
        });
        const wanted = canGrant(held, granted) ? 'ok' : 'forbidden';
        if (outcome !== wanted) mismatches.push(`[${held.join(',')}] 改成 ${granted.join(',')}: ${outcome}`);
      }
      for (const role of roleIds) {
        const outcome = await probe(actor, 'rx_team_invite', {
          p_team_id: bench.teamId,
          p_invitation_id: randomUUID(),
          p_email: `${role}-${randomUUID().slice(0, 8)}@example.test`,
          p_permissions: [...rolePresets[role]],
          p_expires_at: Date.now() + inviteLifetime,
          p_expected_version: 0
        });
        const wanted = canGrant(held, rolePresets[role]) ? 'ok' : 'forbidden';
        if (outcome !== wanted) mismatches.push(`[${held.join(',')}] 邀请 ${role}: ${outcome}`);
      }
    }
    expect(mismatches).toEqual([]);
  }, 120_000);

  it('含查看权的 32 种权限组合：成员、邀请、邀请记录与退出四行的每条动作「判为可用」当且仅当平台不以 forbidden 拒绝，邀请投影只对判为可用的成员返回行', async () => {
    const bench = await workbench('features');
    const actor = person('features-actor');
    const target = person('features-target');
    await join(bench, [
      [actor, full],
      [target, rolePresets.viewer]
    ]);
    await invite(bench, bench.admin, 'pending', `pending-${randomUUID().slice(0, 8)}@example.test`, rolePresets.viewer);
    const rows = spaceFeatures.filter(
      feature =>
        feature.commands.some(command => (memberActions as readonly string[]).includes(command)) ||
        feature.reads.includes('admin_invitations')
    );
    expect(rows.map(feature => feature.key)).toEqual(['members', 'invite', 'invitations', 'leave-workbench']);
    const generation = await memberGeneration(pool, bench.teamId, target.id);
    const actions: Record<string, () => [fn: string, args: Record<string, unknown>]> = {
      member: () => [
        'rx_team_set_permissions',
        { p_team_id: bench.teamId, p_user_id: target.id, p_permissions: ['read'], p_expected_generation: generation }
      ],
      invite: () => [
        'rx_team_invite',
        {
          p_team_id: bench.teamId,
          p_invitation_id: randomUUID(),
          p_email: `probe-${randomUUID().slice(0, 8)}@example.test`,
          p_permissions: [...rolePresets.viewer],
          p_expires_at: Date.now() + inviteLifetime,
          p_expected_version: 0
        }
      ],
      revoke_invite: () => [
        'rx_team_invitation_revoke',
        { p_team_id: bench.teamId, p_invitation_id: 'pending', p_expected_version: 1 }
      ],
      leave: () => ['rx_team_leave', { p_team_id: bench.teamId }]
    };
    const mismatches: string[] = [];
    for (const held of withRead(['edit', 'comment', 'review', 'merge', 'manage'])) {
      await setTeamMember(pool, bench.teamId, bench.admin, actor.id, held);
      for (const feature of rows) {
        const ui = spaceFeatureState(feature.key, { status: 'known', permissions: held }).state === 'available';
        const report = (what: string, server: boolean) => {
          if (ui !== server)
            mismatches.push(`[${held.join(',')}] ${feature.key} › ${what}: 界面 ${ui}，平台 ${server}`);
        };
        for (const command of feature.commands) {
          const [fn, args] = actions[command]();
          report(command, (await probe(actor, fn, args)) !== 'forbidden');
        }
        for (const read of feature.reads) report(read, (await rowsAsMemberView(actor, bench.teamId, 0)).length > 0);
      }
    }
    expect(mismatches).toEqual([]);
  }, 120_000);
});

describe('预览与接受同一口径（ADMIN-US-245 AC#17，ADMIN-US-290 阶段 M 起是平台的接受命令）', () => {
  it('预览的状态与平台接受命令的结果逐个场景一致：可加入的接受成功，其余接受的错误码就是预览的状态', async () => {
    /** 一个场景：建好邀请并做完前置动作，返回团队、邀请标识、令牌与受邀人。 */
    type Scenario = () => Promise<{ bench: Bench; id: string; token: string; invitee: Identity }>;
    const invited = async (name: string, inviter?: readonly Permission[], role: RoleId = 'viewer') => {
      const bench = await workbench(name);
      const invitee = person(`${name}-invitee`);
      const manager = person(`${name}-manager`);
      await registerUsers(db, [invitee]);
      if (inviter) await join(bench, [[manager, inviter]]);
      const from = inviter ? manager : bench.admin;
      const id = randomUUID();
      const token = await invite(bench, from, id, invitee.email, rolePresets[role]);
      return { bench, id, token, invitee, manager };
    };
    const accept = (state: { bench: Bench; id: string; token: string; invitee: Identity }) =>
      asMember(pool, state.invitee, 'rx_team_invitation_accept', {
        p_team_id: state.bench.teamId,
        p_invitation_id: state.id,
        p_token: state.token
      });
    const scenarios: [string, Scenario][] = [
      ['待接受', () => invited('preview-pending')],
      [
        '待接受但已过期',
        async () => {
          const state = await invited('preview-expired');
          await pool.query('UPDATE rx_team.invitations SET expires_at = $3 WHERE team_id = $1 AND id = $2', [
            state.bench.teamId,
            state.id,
            Date.now() - 1000
          ]);
          return state;
        }
      ],
      [
        '已拒绝',
        async () => {
          const state = await invited('preview-declined');
          await asMember(pool, state.invitee, 'rx_team_invitation_decline', {
            p_team_id: state.bench.teamId,
            p_invitation_id: state.id,
            p_token: state.token
          });
          return state;
        }
      ],
      [
        '已撤销',
        async () => {
          const state = await invited('preview-revoked');
          await asMember(pool, state.bench.admin, 'rx_team_invitation_revoke', {
            p_team_id: state.bench.teamId,
            p_invitation_id: state.id,
            p_expected_version: 1
          });
          return state;
        }
      ],
      [
        '已被使用（接受之后被移出）',
        async () => {
          const state = await invited('preview-used');
          await accept(state);
          await setTeamMember(pool, state.bench.teamId, state.bench.admin, state.invitee.id, []);
          return state;
        }
      ],
      [
        '邀请人被移出',
        async () => {
          const state = await invited('preview-removed', full);
          await setTeamMember(pool, state.bench.teamId, state.bench.admin, state.manager.id, []);
          return state;
        }
      ],
      [
        '邀请人失去成员管理权',
        async () => {
          const state = await invited('preview-demoted', full);
          await setTeamMember(pool, state.bench.teamId, state.bench.admin, state.manager.id, rolePresets.merger);
          return state;
        }
      ],
      [
        '邀请人失去所邀角色里的一项',
        async () => {
          const state = await invited('preview-narrowed', full, 'merger');
          await setTeamMember(pool, state.bench.teamId, state.bench.admin, state.manager.id, [
            'read',
            'edit',
            'comment',
            'review',
            'manage'
          ]);
          return state;
        }
      ]
    ];
    const outcomes: [string, string, string][] = [];
    for (const [name, scenario] of scenarios) {
      const state = await scenario();
      const preview = await asMember<{ status: string } | null>(pool, state.invitee, 'admin_invitation_preview', {
        p_team_id: state.bench.teamId,
        p_invitation_id: state.id,
        p_token_hash: sha256(state.token)
      });
      const joined = await accept(state).then(
        () => 'joinable',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      );
      outcomes.push([name, preview?.status ?? 'null', joined]);
    }
    expect(
      outcomes.map(([name, status, joined]) => [name, status === joined ? status : `${status} ≠ ${joined}`])
    ).toEqual([
      ['待接受', 'joinable'],
      ['待接受但已过期', 'expired'],
      ['已拒绝', 'declined'],
      ['已撤销', 'voided'],
      ['已被使用（接受之后被移出）', 'voided'],
      ['邀请人被移出', 'voided'],
      ['邀请人失去成员管理权', 'voided'],
      ['邀请人失去所邀角色里的一项', 'voided']
    ]);
  }, 120_000);
});

/** 带查看权的组合：read 加 `others` 的每个子集（按六项权限的顺序）。 */
function withRead(others: readonly Permission[]): Permission[][] {
  return Array.from({ length: 2 ** others.length }, (_, mask) => [
    'read' as const,
    ...others.filter((_, bit) => mask & (1 << bit))
  ]);
}

/** 平台成员与邀请命令的错误码（异常消息）。 */
const platformCodes = [
  'forbidden',
  'invalid',
  'exists',
  'conflict',
  'state',
  'not_found',
  'declined',
  'voided',
  'expired'
];

/**
 * 以 `who` 的身份调用一个平台 RPC，结果读出之后一律回滚：矩阵的探针不改任何状态，同一个夹具可以逐个探。成功为 `ok`，平台拒绝为它的
 * 错误码；不是平台错误码的失败（例如函数没有执行权）原样抛出，不当成「放行」或「拒绝」。
 */
async function probe(who: Identity, fn: string, args: Record<string, unknown>): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return await rpcIn(client, who, fn, args).then(
      () => 'ok',
      (error: unknown) => {
        const code = error instanceof Error ? error.message : String(error);
        if (!platformCodes.includes(code)) throw error;
        return code;
      }
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** 建一条已推送一个版本的分支（不送审），返回分支标识。 */
async function pushedTask(bench: Bench, who: Identity): Promise<string> {
  const taskId = randomUUID();
  const { rows } = await pool.query<{ head: string }>(
    "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    [bench.teamId, bench.appId]
  );
  const parent = rows[0].head;
  await engineOp(bench, who, { type: 'task', id: taskId, name: 'owned', expectedHead: parent });
  const commit = taskCommit({
    id: randomUUID(),
    parent,
    authorId: who.id,
    message: 'owned',
    changes: diffAssets({}, { [randomUUID()]: { entity: 'AssetCategory', fields: { name: `owned-${randomUUID()}` } } })
  });
  await engineOp(bench, who, { type: 'upload', register: null, taskId, expectedHead: parent, commits: [commit] });
  return taskId;
}

/** 经 Admin 的命令入口执行一条引擎命令（分支、变更请求、审核、主干保护：阶段 M 之后仍由 Admin 引擎执行）。 */
function engineOp(bench: Bench, who: Identity, data: Record<string, unknown>) {
  return repository.operation(who, bench.teamId, bench.appId, { operationId: randomUUID(), ...data } as Command);
}

/** 建一条已推送一个版本的分支并送审，返回变更请求、预览、修订号与来源头。 */
async function openRequest(bench: Bench, who: Identity) {
  const taskId = randomUUID();
  const { rows } = await pool.query<{ head: string }>(
    "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    [bench.teamId, bench.appId]
  );
  const parent = rows[0].head;
  await engineOp(bench, who, { type: 'task', id: taskId, name: 'locks', expectedHead: parent });
  const commit = taskCommit({
    id: randomUUID(),
    parent,
    authorId: who.id,
    message: 'locks',
    changes: diffAssets({}, { [randomUUID()]: { entity: 'AssetCategory', fields: { name: `locks-${randomUUID()}` } } })
  });
  await engineOp(bench, who, { type: 'upload', register: null, taskId, expectedHead: parent, commits: [commit] });
  const prId = randomUUID();
  await engineOp(bench, who, {
    type: 'submit',
    id: prId,
    taskId,
    title: 'locks',
    description: '',
    expectedSource: commit.commitId
  });
  const pr = await pool.query<{ candidate_id: string; revision: number; source: string }>(
    `SELECT p.candidate_id, p.revision, c.source FROM admin_private.prs p
     JOIN admin_private.candidates c ON c.team_id = p.team_id AND c.app_id = p.app_id AND c.id = p.candidate_id
     WHERE p.team_id = $1 AND p.app_id = $2 AND p.id = $3`,
    [bench.teamId, bench.appId, prId]
  );
  return { prId, candidateId: pr.rows[0].candidate_id, revision: pr.rows[0].revision, source: pr.rows[0].source };
}

/** 开一个事务执行 `work` 之后不提交：返回的 `run` 在同一个事务里接着执行，`commit` 提交并归还连接。 */
async function holdOpen(work: (client: pg.PoolClient) => Promise<void>) {
  const client = await pool.connect();
  await client.query('BEGIN');
  try {
    await work(client);
  } catch (error) {
    await client.query('ROLLBACK');
    client.release();
    throw error;
  }
  return {
    run: (more: (client: pg.PoolClient) => Promise<unknown>) => more(client),
    commit: async () => {
      try {
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    }
  };
}

/** 在已经开着的事务里以登录用户身份调用一个 RPC（PostgREST 的写法），调用之后切回迁移所有者。 */
async function rpcIn(client: pg.PoolClient, who: Identity, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  await client.query('SET LOCAL ROLE authenticated');
  await client.query(
    "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
    [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
  );
  await client.query(
    `SELECT public.${fn}(${names.map((name, index) => `${name} => $${index + 1}`).join(', ')})`,
    names.map(name => args[name])
  );
  await client.query('RESET ROLE');
}

/** 时限内的结果：成功、失败或仍在等待；用于断言某个调用是否被行锁挡住。 */
const outcomeWithin = (pending: Promise<unknown>, ms: number) =>
  Promise.race([
    pending.then(
      () => 'resolved' as const,
      () => 'rejected' as const
    ),
    new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), ms))
  ]);

/** 以登录用户身份读 `public.admin_invitations` 的一页（按序号，`after` 之后的一千条）。 */
async function rowsAsMemberView(who: Identity, teamId: string, after: number) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    const { rows } = await client.query<{
      id: string;
      email: string;
      permissions: string[];
      version: number;
      state: string;
      seq: string;
    }>(
      `SELECT id, email, permissions, version,
         CASE WHEN state = 'pending' AND expires_at <= (extract(epoch FROM now()) * 1000)::bigint THEN 'expired' ELSE state END
           AS state, seq
       FROM public.admin_invitations WHERE team_id = $1 AND seq > $2 ORDER BY seq LIMIT 1000`,
      [teamId, after]
    );
    return rows;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** 删掉一个工作区连同引用它的行（夹具：产品没有删工作区的入口，按全栈夹具的清理顺序删）。 */
async function deleteWorkspace(bench: Bench): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const table of workspaceTables)
      await client.query(`DELETE FROM ${table} WHERE team_id = $1 AND app_id = $2`, [bench.teamId, bench.appId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
