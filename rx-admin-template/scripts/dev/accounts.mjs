/**
 * 本地开发的测试账号。登录是邮箱验证码（passwordless），没有密码：验证码邮件进本地收件服务，开发导航显示每个账号的最新验证码。
 * 管理员是本地栈的初始管理员（`local-up` 在 Auth 里建好，初始化时成为团队管理员）；其余账号每次 `nx dev` 都确认在 Auth 里存在、
 * 邮箱已验证，并经邀请与接受邀请成为团队成员——与页面上邀请、接受走同一组平台成员与邀请 RPC 与事务（ADMIN-US-290 阶段 M），
 * 审计里看得到这两条记录。
 */
import { randomUUID } from 'node:crypto';
import { permissions } from '../../../packages/rx-collaboration/dist/server/model.js';
import { rolePresets as presets } from '../../../packages/rx-collaboration/dist/server/roles.js';
import { ownerEmail } from '../../deploy/scripts/lib/paths.mjs';

/**
 * 协作的全部权限：取自协作包服务端产物里 `model.ts` 的 `permissions`（ADMIN-US-241 AC#8，要先 `rx-collaboration:build-server`）。
 */
export const allPermissions = [...permissions];

/**
 * 五个角色预设（计划「角色与显隐」，ADMIN-US-225）：管理员、合并者、编辑者、审核者、只读成员各自的权限组合。
 * 种子与三端全栈用例的角色夹具都从这里取；取自协作包角色常量 `roles.ts` 的导出（ADMIN-US-241 AC#8），不另写一份。
 */
export const rolePresets = presets;

/** 团队管理员：全部权限。 */
export const ownerAccount = {
  key: 'owner',
  role: '管理员',
  email: ownerEmail,
  permissions: rolePresets.admin,
  duty: '成员、邀请与主干保护；合并变更请求'
};

/** 管理员以外的成员：合并者、编辑者、审核者与只读成员四个角色，权限各取一个角色预设。 */
export const memberAccounts = [
  {
    key: 'merger',
    role: '合并者',
    email: 'merger@admin-template.local',
    permissions: rolePresets.merger,
    duty: '编辑与推送；审核变更请求并合并到主干'
  },
  {
    key: 'editor',
    role: '编辑者',
    email: 'editor@admin-template.local',
    permissions: rolePresets.editor,
    duty: '在分支上修改并推送、送审'
  },
  {
    key: 'reviewer',
    role: '审核者',
    email: 'reviewer@admin-template.local',
    permissions: rolePresets.reviewer,
    duty: '审核与批准变更请求（不能批准自己发起的）'
  },
  {
    key: 'viewer',
    role: '只读成员',
    email: 'viewer@admin-template.local',
    permissions: rolePresets.viewer,
    duty: '只能查看，用来验证权限边界'
  }
];

export const developmentAccounts = [ownerAccount, ...memberAccounts];

/** 在 Auth 里备好测试账号（已有的保留 ID、重新确认邮箱，缺的新建）：`@aiao/supabase-dev` 的 `ensureAuthUsers`。 */
export { ensureAuthUsers } from '@aiao/supabase-dev';

/** 邀请的有效期：七天减一小时（与页面上发邀请的写法相同，服务端上限是七天）。 */
const inviteLifetime = 7 * 86_400_000 - 3_600_000;

/**
 * 平台成员与邀请 RPC 的调用方（{@link ensureMemberships} 用到的两个）：以 `actor` 本人的身份调用。
 * @typedef {object} TeamMembersPort
 * @property {(actor: { id: string, email: string }, teamId: string, invitation: { id: string, email: string, permissions: string[], expiresAt: number, expectedVersion: number }) => Promise<{ token: string }>} invite
 *   发邀请，交回服务端生成的令牌
 * @property {(actor: { id: string, email: string }, teamId: string, invitationId: string, token: string) => Promise<unknown>} accept 接受邀请
 */
/**
 * {@link sqlTeamMembers} 另带的调整权限（基准脚本测平台的调整权限命令用）。
 * @typedef {TeamMembersPort & { setPermissions(actor: { id: string, email: string }, teamId: string, userId: string, permissions: string[], expectedGeneration: number): Promise<{ generation: number, previousPermissions: string[] }> }} SqlTeamMembers
 */

/**
 * 让测试账号成为团队的有效成员：不是的，由管理员发邀请、账号本人接受；已是有效成员的保持原样（包括在页面上改过的权限）。
 * 两步都是平台的成员与邀请 RPC（`rx_team_invite`、`rx_team_invitation_accept`，ADMIN-US-290 阶段 M），令牌由服务端生成、只在邀请的结果里出现。
 *
 * @param {object} options
 * @param {TeamMembersPort} options.teamMembers 平台成员与邀请 RPC 的调用方（{@link sqlTeamMembers}）
 * @param {{ teamId: string, appId: string }} options.workspace
 * @param {{ id: string, email: string, verified: true }} options.owner 发邀请的管理员
 * @param {Array<{ id: string, email: string, permissions: string[] }>} options.members
 * @param {Set<string>} options.activeMembers 当前有效成员的账号 ID
 * @returns {Promise<string[]>} 这次加入团队的邮箱
 */
export async function ensureMemberships({ teamMembers, workspace, owner, members, activeMembers }) {
  const added = [];
  for (const member of members.filter(item => !activeMembers.has(item.id))) {
    const id = randomUUID();
    const { token } = await teamMembers.invite(owner, workspace.teamId, {
      id,
      email: member.email,
      permissions: member.permissions,
      expiresAt: Date.now() + inviteLifetime,
      expectedVersion: 0
    });
    await teamMembers.accept({ id: member.id, email: member.email }, workspace.teamId, id, token);
    added.push(member.email);
  }
  return added;
}

/**
 * 以迁移所有者的连接、按账号本人的身份调平台的成员与邀请 RPC：一个事务里切到 `authenticated`、写入本人的 JWT 声明（PostgREST 的做法），
 * 按参数名调用，成功提交、失败回滚并原样抛出数据库的错误。本地开发的种子用它：不必为每个账号签令牌，规则照样在平台的事务里裁决。
 *
 * @param {{ connect(): Promise<{ query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>, release(): void }> }} pool 迁移所有者的连接池
 * @returns {SqlTeamMembers}
 */
export function sqlTeamMembers(pool) {
  // PostgREST 写进声明的角色与受众（登录用户）
  const signedIn = 'authenticated';
  async function call(actor, fn, args) {
    const names = Object.keys(args);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: actor.id, role: signedIn, aud: signedIn }), actor.id]
      );
      const parameters = names.map((name, index) => `${name} => $${index + 1}`).join(', ');
      const { rows } = await client.query(
        `SELECT public.${fn}(${parameters}) AS result`,
        names.map(name => args[name])
      );
      await client.query('COMMIT');
      return rows[0].result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  return {
    invite: (actor, teamId, invitation) =>
      call(actor, 'rx_team_invite', {
        p_team_id: teamId,
        p_invitation_id: invitation.id,
        p_email: invitation.email,
        p_permissions: invitation.permissions,
        p_expires_at: invitation.expiresAt,
        p_expected_version: invitation.expectedVersion
      }),
    accept: (actor, teamId, invitationId, token) =>
      call(actor, 'rx_team_invitation_accept', { p_team_id: teamId, p_invitation_id: invitationId, p_token: token }),
    setPermissions: (actor, teamId, userId, permissions, expectedGeneration) =>
      call(actor, 'rx_team_set_permissions', {
        p_team_id: teamId,
        p_user_id: userId,
        p_permissions: permissions,
        p_expected_generation: expectedGeneration
      })
  };
}
