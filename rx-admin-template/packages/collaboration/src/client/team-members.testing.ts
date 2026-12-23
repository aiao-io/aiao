import { TeamCommandError, type TeamErrorCode, type TeamInvitationIssued } from '@aiao/rx-plugin-team';
import type { Identity, InvitationSummary, Permission, Workspace } from '../model.js';
import { canAdjustMember, canGrant, dropsLastFullMember, roleOf } from '../roles.js';
import type { TeamMembersApi } from './team-members.js';

/**
 * 平台成员与邀请命令的内存替身（ADMIN-US-290 阶段 M，构建计划 T11）：照平台参考 SQL 03、04 与 Admin 写进平台的成员规则（最后一名六项俱全的
 * 成员、邀请只授予五个角色预设）裁决，失败抛与 `TeamMembersClient` 同形的 `TeamCommandError`（错误码、说明、状态 400 与平台的 SQLSTATE）。
 * 成员行就是内存工作区的 `state.members`，引擎命令与这里看到的是同一份成员关系；邀请存在替身自己这里，令牌由替身生成、只在邀请的结果里
 * 出现一次。客户端的用例（控制器、页面）经它走真实的规则，不必逐个手写平台的应答。
 */

/** 替身里的一份邀请：管理者可见的字段加上令牌。 */
interface StoredInvitation extends InvitationSummary {
  token: string;
}

/** 平台各错误码的 SQLSTATE（与参考 SQL 相同）。 */
const sqlStates: Readonly<Record<Exclude<TeamErrorCode, 'unknown'>, string>> = {
  forbidden: '42501',
  invalid: '22023',
  exists: '23505',
  conflict: 'P0001',
  state: '22023',
  not_found: 'P0002',
  declined: 'P0001',
  voided: 'P0001',
  expired: 'P0001'
};
/** 抛出平台的拒绝（同 `TeamMembersClient` 收到 PostgREST 的 400）。 */
function refuse(code: Exclude<TeamErrorCode, 'unknown'>, detail: string): never {
  throw new TeamCommandError(code, detail, code === 'forbidden' ? 403 : 400, sqlStates[code]);
}
/** 一个有效、能读的成员此刻是否持有某项权限。 */
const holds = (member: Workspace['members'][string] | undefined, permission: Permission) =>
  !!member && member.active && member.permissions.includes('read') && member.permissions.includes(permission);
/** 64 位十六进制的一次性令牌（与平台生成的同一种写法）。 */
const freshToken = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');

/**
 * 平台成员与邀请命令的内存替身（规则见文件开头）。
 *
 * @example
 * ```ts
 * const members = new MemoryTeamMembers(space.state, () => admin);
 * const { token } = await members.invite('team', { id: 'i', email: 'b@example.test', permissions: rolePresets.editor, expiresAt });
 * ```
 */
export class MemoryTeamMembers implements TeamMembersApi {
  /** 团队的邀请，以邀请标识为键。 */
  readonly invitations = new Map<string, StoredInvitation>();

  /**
   * @param state - 内存工作区的完整状态（成员行在这里）
   * @param caller - 此刻的登录用户
   * @param now - 当前时刻（毫秒）
   */
  constructor(
    private readonly state: Workspace,
    private readonly caller: () => Identity,
    private readonly now: () => number = Date.now
  ) {}

  /** 管理者可见的邀请列表（不含令牌），按创建顺序。 */
  summaries(): InvitationSummary[] {
    return [...this.invitations.values()].map(invitation => {
      const summary: Partial<StoredInvitation> = structuredClone(invitation);
      delete summary.token;
      return summary as InvitationSummary;
    });
  }

  async invite(teamId: string, invitation: Parameters<TeamMembersApi['invite']>[1]): Promise<TeamInvitationIssued> {
    this.team(teamId);
    const actor = this.manager('only a verified member with manage can invite');
    if (!invitation.permissions.includes('read') || !canGrant(actor.permissions, invitation.permissions))
      refuse('forbidden', 'cannot grant a permission you do not hold');
    if (invitation.expiresAt > this.now() + 7 * 86_400_000)
      refuse('invalid', 'the invitation must expire within the allowed lifetime');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invitation.email)) refuse('invalid', 'the email address is malformed');
    const email = invitation.email.trim().toLowerCase();
    if (Object.values(this.state.members).some(member => member.active && member.email.toLowerCase() === email))
      refuse('exists', 'the invitee is already a member');
    const previous = this.invitations.get(invitation.id);
    if ((previous?.version ?? 0) !== (invitation.expectedVersion ?? 0))
      refuse('conflict', 'the invitation changed since it was read');
    if (previous?.state === 'accepted') refuse('state', 'an accepted invitation cannot be resent');
    if (roleOf(invitation.permissions) === 'custom')
      refuse('invalid', 'the invitation must grant one of the allowed permission sets: [five role presets]');
    const stored: StoredInvitation = {
      id: invitation.id,
      email,
      permissions: [...invitation.permissions],
      inviterId: actor.id,
      version: (previous?.version ?? 0) + 1,
      expiresAt: invitation.expiresAt,
      state: 'pending',
      acceptedBy: null,
      token: freshToken()
    };
    this.invitations.set(invitation.id, stored);
    return { invitationId: stored.id, version: stored.version, token: stored.token };
  }

  async revokeInvitation(teamId: string, invitationId: string, expectedVersion: number): Promise<{ version: number }> {
    this.team(teamId);
    this.manager('only a verified member with manage can revoke');
    const invitation = this.invitations.get(invitationId);
    if (!invitation) refuse('not_found', 'no such invitation');
    if (invitation.version !== expectedVersion) refuse('conflict', 'the invitation changed since it was read');
    if (invitation.state === 'accepted')
      refuse('state', 'remove the member instead of revoking an accepted invitation');
    invitation.state = 'revoked';
    invitation.version++;
    return { version: invitation.version };
  }

  async acceptInvitation(
    teamId: string,
    invitationId: string,
    token: string
  ): Promise<{ teamId: string; userId: string }> {
    this.team(teamId);
    const user = this.caller();
    const invitation = this.identified(invitationId, token);
    const existing = Object.hasOwn(this.state.members, user.id) ? this.state.members[user.id] : undefined;
    if (invitation.state === 'accepted' && invitation.acceptedBy === user.id && existing?.active)
      return { teamId, userId: user.id };
    this.usable(invitation);
    this.state.members[user.id] = {
      id: user.id,
      email: user.email.trim().toLowerCase(),
      permissions: [...invitation.permissions],
      generation: (existing?.generation ?? 0) + 1,
      active: true
    };
    invitation.state = 'accepted';
    invitation.acceptedBy = user.id;
    return { teamId, userId: user.id };
  }

  async declineInvitation(teamId: string, invitationId: string, token: string): Promise<{ invitationId: string }> {
    this.team(teamId);
    const invitation = this.identified(invitationId, token);
    if (invitation.state !== 'declined') {
      this.usable(invitation);
      invitation.state = 'declined';
    }
    return { invitationId };
  }

  async setPermissions(
    teamId: string,
    userId: string,
    permissions: readonly Permission[],
    expectedGeneration: number
  ): Promise<{ generation: number; previousPermissions: Permission[] }> {
    this.team(teamId);
    const actor = this.manager('only a verified member with manage can change permissions');
    const member = Object.hasOwn(this.state.members, userId) ? this.state.members[userId] : undefined;
    if (!member) refuse('not_found', 'no such member');
    if (member.generation !== expectedGeneration) refuse('conflict', 'the member changed since it was read');
    const active = permissions.length > 0;
    if (dropsLastFullMember(Object.values(this.state.members), { userId, active, permissions }))
      refuse('state', 'the team needs at least one member holding read, edit, comment, review, merge, manage');
    if (!canAdjustMember(actor.permissions, member.active ? member.permissions : []))
      refuse('forbidden', 'cannot adjust a member who holds more than you');
    if (!canGrant(actor.permissions, permissions)) refuse('forbidden', 'cannot grant a permission you do not hold');
    if (active && !permissions.includes('read')) refuse('invalid', 'an active member needs read');
    const previousPermissions = [...member.permissions];
    member.permissions = [...permissions];
    member.active = active;
    member.generation++;
    return { generation: member.generation, previousPermissions };
  }

  async leave(teamId: string): Promise<{ generation: number }> {
    this.team(teamId);
    const user = this.caller();
    const member = Object.hasOwn(this.state.members, user.id) ? this.state.members[user.id] : undefined;
    if (!holds(member, 'read') || !member) refuse('forbidden', 'not a member of this team');
    if (dropsLastFullMember(Object.values(this.state.members), { userId: user.id, active: false, permissions: [] }))
      refuse('state', 'the last member holding read, edit, comment, review, merge, manage cannot leave');
    member.active = false;
    member.permissions = [];
    member.generation++;
    return { generation: member.generation };
  }

  /** 只认内存工作区所在的团队，别的团队按不存在拒绝。 */
  private team(teamId: string): void {
    if (teamId !== this.state.teamId) refuse('not_found', 'no such team');
  }
  /** 调用者是有效、能读、持有成员管理权的已验证成员，否则以 `forbidden` 拒绝。 */
  private manager(detail: string) {
    const user = this.caller();
    const member = Object.hasOwn(this.state.members, user.id) ? this.state.members[user.id] : undefined;
    if (!user.verified || !holds(member, 'manage') || !member) refuse('forbidden', detail);
    return member;
  }
  /** 受邀人的身份核对：邀请存在、令牌相同、登录邮箱与受邀邮箱相同且已验证；不满足时不区分原因。 */
  private identified(invitationId: string, token: string): StoredInvitation {
    const user = this.caller();
    const invitation = this.invitations.get(invitationId);
    if (!user.verified || !invitation || invitation.token !== token || invitation.email !== user.email.toLowerCase())
      refuse('forbidden', 'the invitation is invalid or the signed-in email does not match');
    return invitation;
  }
  /** 邀请此刻能否使用：已拒绝、已失效（撤销、已被使用、邀请人失权）、已过期各自一种拒绝。 */
  private usable(invitation: StoredInvitation): void {
    if (invitation.state === 'declined') refuse('declined', 'the invitation was declined');
    if (invitation.state !== 'pending') refuse('voided', 'the invitation is no longer valid');
    if (invitation.expiresAt <= this.now()) refuse('expired', 'the invitation has expired');
    const inviter =
      Object.hasOwn(this.state.members, invitation.inviterId) ? this.state.members[invitation.inviterId] : undefined;
    if (!holds(inviter, 'manage') || !inviter || !canGrant(inviter.permissions, invitation.permissions))
      refuse('voided', 'the invitation is no longer valid');
  }
}
