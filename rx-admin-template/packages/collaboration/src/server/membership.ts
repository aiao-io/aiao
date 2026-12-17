import {
  demand,
  type Command,
  type Environment,
  type Identity,
  type Invitation,
  type Member,
  type OwnedWork,
  type Permission,
  type Stage,
  type Workspace
} from '../model.js';
import { protectionOf } from '../protection.js';
import { canAdjustMember, canGrant, dropsLastFullMember, roleOf, rolePresets } from '../roles.js';
import { authorize, expected } from './access.js';

/** 邀请的最长有效期：七天。 */
const inviteLifetime = 7 * 86_400_000;
/**
 * 邀请到期时刻允许超出七天的余量：客户端按本机时钟取「现在 + 七天」，本机时钟比服务端快几分钟时不应被拒；
 * 余量之外仍按超期拒绝，邀请链接最多比七天多有效这么久。
 */
const inviteClockSkew = 5 * 60_000;
/** 成员（或成员命令给出的新状态）此刻是否以有效身份持有某项权限：停用成员存储的权限不算。 */
const holds = (member: Pick<Member, 'active' | 'permissions'>, permission: Permission) =>
  member.active && member.permissions.includes(permission);
/** 状态重放的结果（{@link stateReplay}）。 */
const replays = new WeakSet<object>();
/** 把结果标为状态重放：命令没有改变任何状态，只按现有状态返回原结果。 */
function replay<T extends object>(result: T): T {
  replays.add(result);
  return result;
}
/**
 * 结果是不是状态重放（已拒绝的邀请再拒绝、同一人再接受已接受的邀请）：引擎据此不追加审计与回执、不推进修订号，
 * 非成员因此不能借一份已拒绝的邀请无限写入工作台（RV-01a23558153a7b788b7716c64697eb6b）。
 * @param result 成员命令的结果
 */
export function stateReplay(result: unknown): boolean {
  return typeof result === 'object' && result !== null && replays.has(result);
}

export function membershipCommand(
  state: Workspace,
  user: Identity,
  command: Command,
  env: Environment
): Record<string, unknown> | undefined {
  if (command.type === 'accept_invite') return accept(state, user, command, env);
  if (command.type === 'decline_invite') return decline(state, user, command, env);
  if (command.type === 'invite') return invite(state, user, command, env);
  if (command.type === 'revoke_invite') {
    authorize(state, user, 'manage');
    const invitation = state.invitations[command.id];
    demand(invitation, 'not_found', '邀请不存在');
    expected(invitation.version, command.expectedVersion);
    demand(invitation.state !== 'accepted', 'state', '已接受的邀请不能撤回成员关系，请使用移除成员');
    invitation.state = 'revoked';
    invitation.version++;
    return { invitationId: invitation.id };
  }
  // 撤权与停用不因审批策略受阻：移除成员（尤其是被盗用的账号）必须随时生效。被撤掉的成员若是某阶段的指定审核人，
  // 该阶段凑不够批准时合并以 approval 拒绝、详情里指出卡住的阶段，管理者改审批策略即可解开
  if (command.type === 'member') {
    const actor = authorize(state, user, 'manage');
    const member = state.members[command.userId];
    demand(member, 'not_found', '成员不存在');
    expected(member.generation, command.expectedGeneration);
    // 不能调整或移除权限比自己多的成员（与「不能授予自己没有的权限」是同一个子集判断）；停用成员存储的权限不算
    // （ADMIN-US-241，契约 C08）。调整自己不受影响：自己的权限总是自己的子集
    demand(
      canAdjustMember(actor.permissions, member.active ? member.permissions : []),
      'forbidden',
      '不能调整权限比自己多的成员'
    );
    demand(canGrant(actor.permissions, command.permissions), 'forbidden', '不能授予自己没有的权限');
    demand(!command.active || command.permissions.includes('read'), 'invalid', '有效成员必须有查看权限');
    // 不能让工作台失去最后一名六项俱全的有效成员：授予任何一项都要授予者本人持有它，没有这样的成员时
    // merge 与 review 再也无法授予，主干永久无人能合并。只持有成员管理的自定义成员不算；只拦「从有到无」，
    // 升级前就没有这类成员的工作台照常调整成员（见 dropsLastFullMember）
    demand(
      !dropsLastFullMember(Object.values(state.members), {
        userId: member.id,
        active: command.active,
        permissions: command.permissions
      }),
      'state',
      '工作台里至少要保留一名管理员（六项权限俱全）'
    );
    // 结果带上变更前的权限集合与启用状态：审计详情与回执都保存它，能还原「原角色 → 新角色」（ADMIN-US-233、ADMIN-US-259 读同一份）
    const before = { previousPermissions: [...member.permissions], previousActive: member.active };
    const removed = effective(member, 'read') && !(command.active && command.permissions.includes('read'));
    member.active = command.active;
    member.permissions = [...command.permissions];
    member.generation++;
    noticeRoleChange(state, user, member, before.previousActive ? before.previousPermissions : null, env);
    if (removed) noticeLeftover(state, member, ownedOf(state, member.id), env, user.id);
    return { userId: member.id, generation: member.generation, ...before };
  }
  if (command.type === 'leave') return leave(state, user, env);
  if (command.type === 'policy') return policy(state, user, command, env);
  return undefined;
}
/**
 * 退出工作台（ADMIN-US-272，契约 C01 修订第 ④ 项、C08「降权、撤权与退出」）：有效成员把自己的成员行置为停用、清空权限并递增代次，
 * 已有的批准随之失效（C05），写回时按现有规则广播撤权事件。只剩本人一名有效成员时不能退出：工作台由部署方经可信初始化建立，不随成员
 * 退出而删除，也没有归档的出路（D-25）。退出之后不再有六项俱全的有效成员时同样以 `state` 拒绝，与 `member` 命令同一个不变式函数
 * （{@link dropsLastFullMember}），只持有成员管理的自定义成员不能让唯一的管理员免于接任。
 *
 * @remarks
 * 名下还有进行中的分支或变更请求时（加载器按成员计数读出，C09 阶段 3 的口径），给退出之后全部持有成员管理权的有效成员各写一条
 * 「成员离开后的遗留」通知（`member-left`），详情是离开者的标识与当时的邮箱、两个数，不含业务内容；两个数都为 0 时不写，成员变动
 * 仍在成员表与审计里可查。结果带上变更前的权限与名下的两个数：审计详情是命令加结果，不含邮箱。
 */
function leave(state: Workspace, user: Identity, env: Environment) {
  const member = authorize(state, user, 'read');
  const owned = ownedOf(state, user.id);
  demand(
    Object.values(state.members).some(item => item.id !== user.id && effective(item, 'read')),
    'state',
    '工作台里只剩你一名成员，不能退出：先邀请一名成员并让他接任管理员'
  );
  demand(
    !dropsLastFullMember(Object.values(state.members), { userId: user.id, active: false, permissions: [] }),
    'state',
    '退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员'
  );
  const previousPermissions = [...member.permissions];
  member.active = false;
  member.permissions = [];
  member.generation++;
  noticeLeftover(state, member, owned, env);
  return { userId: user.id, generation: member.generation, previousPermissions, ...owned };
}
/** 加载器按成员计数读出的名下进行中的工作；没读时说明命令的加载清单与引擎不一致，按内部错误处理。 */
function ownedOf(state: Workspace, userId: string): OwnedWork {
  const owned = state.owned?.[userId];
  if (!owned) throw new Error(`The owned work of ${userId} was not loaded`);
  return owned;
}
/**
 * 成员离开后的遗留通知（ADMIN-US-272 退出、ADMIN-US-254 AC#16 被移出）：名下还有进行中的分支或变更请求时，给此刻全部持有成员管理权的
 * 有效成员各写一条 `member-left`（含执行移出的管理员本人：这是待办，不是告知），详情是离开者的标识与当时的邮箱、两个数，被移出时另带
 * 执行移出的管理员；两个数都为 0 时不写。
 */
function noticeLeftover(
  state: Workspace,
  member: Member,
  owned: OwnedWork,
  env: Environment,
  removedBy?: string
): void {
  if (!owned.branches && !owned.requests) return;
  const details = {
    userId: member.id,
    email: member.email,
    branches: owned.branches,
    requests: owned.requests,
    ...(removedBy === undefined ? {} : { removedBy })
  };
  for (const manager of Object.values(state.members).filter(item => effective(item, 'manage')))
    state.notifications.push({
      id: env.id(),
      userId: manager.id,
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: env.now,
      kind: 'member-left',
      details: { ...details }
    });
}
/** 阶段配置的服务端校验：标识不重复、人数是 1～100 的整数、前置阶段排在前面、指定审核人是有效且持有审核权的成员。 */
function assertStages(state: Workspace, stages: readonly Stage[]): void {
  const seen = new Set<string>();
  for (const stage of stages) {
    demand(
      !seen.has(stage.id) && stage.minimum > 0 && Number.isInteger(stage.minimum) && stage.minimum <= 100,
      'invalid',
      '审批阶段或人数无效'
    );
    demand(
      stage.after.every(id => seen.has(id)),
      'invalid',
      '审批前置阶段必须位于当前阶段之前'
    );
    demand(
      stage.reviewers.every(id => Object.hasOwn(state.members, id) && holds(state.members[id], 'review')),
      'invalid',
      '阶段审核人没有审核权限'
    );
    seen.add(stage.id);
  }
}
/**
 * 修改主干保护（ADMIN-US-243，契约 C10「修改保护级别」）：只有成员管理者，带预期的策略修订号，过期即拒；配置不合法时被拒，
 * 修订号不变。每次修改都产生新的策略修订（内容相同也一样，旧合并预览与批准随之过期）。
 *
 * @remarks
 * 结果带上变更前的修订号与阶段配置，以及由 {@link protectionOf} 推导的原档与新档：审计详情是命令加结果，因此同时有新旧两份配置。
 * 给除操作者之外、有效且持有查看权的成员各写一条主干保护变更通知，详情只有调整人、原档、新档与新修订号，不含业务内容；
 * 它不进「需要处理」（不影响本机未推送的内容，C07）。
 */
function policy(state: Workspace, user: Identity, command: Extract<Command, { type: 'policy' }>, env: Environment) {
  authorize(state, user, 'manage');
  expected(state.policy.version, command.expectedVersion);
  assertStages(state, command.stages);
  const previous = state.policy;
  demand(command.keepApprovals !== true || command.stages.length > 0, 'invalid', '需要审核时才能开启保留批准');
  const keepApprovals = command.stages.length > 0 && (command.keepApprovals ?? previous.keepApprovals ?? false);
  state.policy = {
    version: previous.version + 1,
    stages: structuredClone(command.stages),
    ...(keepApprovals && { keepApprovals })
  };
  const changedKeep =
    command.keepApprovals === undefined && !previous.keepApprovals ?
      {}
    : {
        previousKeepApprovals: previous.keepApprovals === true,
        keepApprovals
      };
  const details = {
    actorId: user.id,
    from: protectionOf(previous.stages),
    to: protectionOf(state.policy.stages),
    policyVersion: state.policy.version,
    ...changedKeep
  };
  for (const member of Object.values(state.members).filter(item => item.id !== user.id && effective(item, 'read')))
    state.notifications.push({
      id: env.id(),
      userId: member.id,
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: env.now,
      kind: 'protection',
      details: { ...details }
    });
  return {
    policyVersion: state.policy.version,
    previousVersion: previous.version,
    previousStages: previous.stages,
    ...changedKeep,
    from: details.from,
    to: details.to
  };
}
/**
 * 角色变更通知（ADMIN-US-233 AC#2，契约 C07）：调整前后都是有效成员、权限集合确实变了、被调整的不是操作者本人时，给他写一条，
 * 详情只有调整人、原角色、新角色与变更后的权限集合。权限集合没变、移除与重新启用都不写（移除后读不到通知；重新加入走邀请）。
 *
 * @param previous - 调整前的权限集合；调整前是停用的成员时为 null
 */
function noticeRoleChange(
  state: Workspace,
  user: Identity,
  member: Member,
  previous: readonly Permission[] | null,
  env: Environment
): void {
  if (!previous || !member.active || member.id === user.id || sameSet(previous, member.permissions)) return;
  state.notifications.push({
    id: env.id(),
    userId: member.id,
    prId: null,
    threadId: null,
    candidateId: null,
    read: false,
    at: env.now,
    kind: 'role-changed',
    details: {
      actorId: user.id,
      from: roleOf(previous),
      to: roleOf(member.permissions),
      permissions: [...member.permissions]
    }
  });
}
const sameSet = (a: readonly Permission[], b: readonly Permission[]) =>
  a.length === b.length && a.every(item => b.includes(item));
/** 失效类拒绝（已撤销、邀请人失权、已被使用）共用的消息：绕过界面直接调用也看不出是哪一种（ADMIN-US-245）。 */
const voidedMessage = '邀请已失效，请管理员重新邀请';
/** 一个有效成员此刻是否持有某项权限（有效成员必有查看权，除查看外的权限以它为前提）。 */
const effective = (member: Member | undefined, permission: Permission): member is Member =>
  !!member && holds(member, 'read') && holds(member, permission);
function invite(state: Workspace, user: Identity, command: Extract<Command, { type: 'invite' }>, env: Environment) {
  const member = authorize(state, user, 'manage');
  const previous = state.invitations[command.id];
  expected(previous?.version ?? 0, command.expectedVersion);
  demand(!previous || previous.state !== 'accepted', 'state', '已接受的邀请不能重发');
  demand(
    command.permissions.includes('read') && canGrant(member.permissions, command.permissions),
    'forbidden',
    '邀请权限超出可授予范围'
  );
  const role = roleOf(command.permissions);
  demand(role !== 'custom', 'invalid', '邀请只能授予五个预设角色之一');
  demand(
    command.expiresAt > env.now && command.expiresAt <= env.now + inviteLifetime + inviteClockSkew,
    'invalid',
    '邀请有效期必须在七天内'
  );
  demand(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(command.email), 'invalid', '邮箱格式无效');
  const email = command.email.trim().toLowerCase();
  // 邀请只用于加入：对方已是有效成员时改角色只有成员表一条路径，这里不写邀请行也不留审计
  demand(
    !Object.values(state.members).some(item => item.active && item.email.trim().toLowerCase() === email),
    'exists',
    '对方已是工作台成员，要改角色请在「成员与权限」页调整'
  );
  state.invitations[command.id] = {
    id: command.id,
    email,
    permissions: [...rolePresets[role]],
    inviterId: user.id,
    tokenHash: command.tokenHash,
    version: (previous?.version ?? 0) + 1,
    expiresAt: command.expiresAt,
    state: 'pending',
    acceptedBy: null
  };
  return { invitationId: command.id, version: state.invitations[command.id].version };
}
/** 受邀人的身份核对：认证服务确认的邮箱已验证、令牌摘要相同、邮箱与邀请相同；任何一项不满足都是同一句拒绝，不区分原因。 */
function invitationOf(state: Workspace, user: Identity, command: { id: string; tokenHash: string }): Invitation {
  const invitation = state.invitations[command.id];
  demand(
    user.verified &&
      invitation &&
      invitation.tokenHash === command.tokenHash &&
      invitation.email === user.email.trim().toLowerCase(),
    'forbidden',
    '邀请无效或登录邮箱不匹配，请切换账号'
  );
  return invitation;
}
/**
 * 邀请此刻能否使用（接受与拒绝共用，与预览函数 `public.admin_invitation_preview()` 同一组判断）：待接受、未过期，
 * 且邀请人当下仍是有效的成员管理者、仍持有邀请里的每一项权限。已撤销、邀请人失权、已被使用三者共用同一个错误码与同一句消息，
 * 绕过界面直接调用也推知不了邀请人被降权或移出；已拒绝与已过期各单独一句。判断顺序先看状态再看有效期，最后才看邀请人。
 */
function demandUsable(state: Workspace, invitation: Invitation, env: Environment): void {
  demand(invitation.state !== 'declined', 'declined', '邀请已被拒绝，如需加入请管理员重发邀请');
  demand(invitation.state === 'pending', 'voided', voidedMessage);
  demand(invitation.expiresAt > env.now, 'expired', '邀请已过期，请管理员重发邀请');
  const inviter = state.members[invitation.inviterId];
  demand(
    effective(inviter, 'manage') && canGrant(inviter.permissions, invitation.permissions),
    'voided',
    voidedMessage
  );
}
function accept(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'accept_invite' }>,
  env: Environment
) {
  const invitation = invitationOf(state, user, command);
  const existing = state.members[user.id];
  // 同用户重复接受已成功的邀请返回原结果；其余已接受的邀请（含成员后来被移除）与已撤销同样是已失效
  if (invitation.state === 'accepted' && invitation.acceptedBy === user.id && existing?.active)
    return replay({ userId: user.id, teamId: state.teamId });
  demandUsable(state, invitation, env);
  if (!existing?.active)
    state.members[user.id] = {
      id: user.id,
      email: user.email,
      permissions: [...invitation.permissions],
      generation: (existing?.generation ?? 0) + 1,
      active: true
    };
  invitation.state = 'accepted';
  invitation.acceptedBy = user.id;
  return { userId: user.id, teamId: state.teamId };
}
/**
 * 受邀人拒绝邀请：只对待接受、未过期且邀请人仍有权的邀请生效（失效类拒绝同接受）；邀请作废为已拒绝，管理员可以重发。
 * 给当时全部持有成员管理权的有效成员各写一条「邀请被拒绝」通知，详情只有邀请标识。同一人对已拒绝的邀请再次拒绝按邀请状态
 * 返回原结果，是纯读的状态重放（{@link stateReplay}）：不通知、不写审计与回执。
 */
function decline(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'decline_invite' }>,
  env: Environment
) {
  const invitation = invitationOf(state, user, command);
  const result = { invitationId: invitation.id };
  if (invitation.state === 'declined') return replay(result);
  demandUsable(state, invitation, env);
  invitation.state = 'declined';
  for (const manager of Object.values(state.members).filter(item => effective(item, 'manage')))
    state.notifications.push({
      id: env.id(),
      userId: manager.id,
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: env.now,
      kind: 'invite-declined',
      details: { invitationId: invitation.id }
    });
  return result;
}
