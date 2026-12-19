/**
 * 本地开发的测试账号。登录是邮箱验证码（passwordless），没有密码：验证码邮件进本地收件服务，开发导航显示每个账号的最新验证码。
 * 管理员是本地栈的初始管理员（`local-up` 在 Auth 里建好，初始化时成为团队管理员）；其余账号每次 `nx dev` 都确认在 Auth 里存在、
 * 邮箱已验证，并经邀请与接受邀请成为团队成员——与页面上邀请、接受走同一套协作命令与事务，审计里看得到这两条记录。
 */
import { createHash, randomUUID } from 'node:crypto';
import { ownerEmail } from '../../deploy/scripts/lib/paths.mjs';
import { permissions } from '../../packages/collaboration/dist/server/model.js';
import { rolePresets as presets } from '../../packages/collaboration/dist/server/roles.js';

/**
 * 协作的全部权限：取自协作包服务端产物里 `model.ts` 的 `permissions`（ADMIN-US-241 AC#8，要先 `admin-collaboration:build-server`）。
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

/**
 * 让测试账号成为团队的有效成员：不是的，由管理员发邀请、账号本人接受；已是有效成员的保持原样（包括在页面上改过的权限）。
 * 命令直接交给仓储执行——与命令入口经 HTTP 解析后交给仓储的是同一份命令（邀请令牌只存摘要，这里直接给出摘要）。
 *
 * @param {object} options
 * @param {{ operation(user: object, teamId: string, appId: string, command: object): Promise<unknown> }} options.repository
 * @param {{ teamId: string, appId: string }} options.workspace
 * @param {{ id: string, email: string, verified: true }} options.owner 发邀请的管理员
 * @param {Array<{ id: string, email: string, permissions: string[] }>} options.members
 * @param {Set<string>} options.activeMembers 当前有效成员的账号 ID
 * @returns {Promise<string[]>} 这次加入团队的邮箱
 */
export async function ensureMemberships({ repository, workspace, owner, members, activeMembers }) {
  const added = [];
  for (const member of members.filter(item => !activeMembers.has(item.id))) {
    const id = randomUUID();
    const tokenHash = createHash('sha256').update(randomUUID()).digest('hex');
    const command = (user, body) =>
      repository.operation(user, workspace.teamId, workspace.appId, { ...body, operationId: randomUUID() });
    await command(owner, {
      type: 'invite',
      id,
      email: member.email,
      permissions: member.permissions,
      tokenHash,
      expiresAt: Date.now() + 3_600_000,
      expectedVersion: 0
    });
    await command({ id: member.id, email: member.email, verified: true }, { type: 'accept_invite', id, tokenHash });
    added.push(member.email);
  }
  return added;
}
