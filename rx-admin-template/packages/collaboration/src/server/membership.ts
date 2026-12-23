import {
  type Command,
  type Environment,
  type Identity,
  type Member,
  type Permission,
  type Workspace
} from '../model.js';
import { protectionOf } from '../protection.js';

/**
 * 改主干保护之后的通知与结果（ADMIN-US-243）。规则在 `team-rules.ts` 的 `policyGuards()`，策略由平台写；成员与邀请动作由平台的
 * `rx_team_*` RPC 执行（ADMIN-US-290 阶段 M），也不在这里。
 */

/** 成员此刻是否以有效身份持有某项权限：停用成员存储的权限不算。 */
const holds = (member: Pick<Member, 'active' | 'permissions'>, permission: Permission) =>
  member.active && member.permissions.includes(permission);
/** 一个有效成员此刻是否持有某项权限（有效成员必有查看权，除查看外的权限以它为前提）。 */
const effective = (member: Member | undefined, permission: Permission): member is Member =>
  !!member && holds(member, 'read') && holds(member, permission);

/**
 * 主干保护改过之后：给除操作者之外的每名有效成员写「主干保护」通知，它不进「需要处理」（不影响本机未推送的内容，C07）；交回命令的结果——
 * 新旧修订号、旧的阶段、档位的前后，以及写明了或之前开着保留批准时它的前后。
 *
 * @param state - 改过之后的局部状态（`policy` 已是新的）
 * @param previous - 改之前的策略
 * @param user - 操作者
 * @param command - 改主干保护的命令
 * @param env - 当前时间与标识生成器
 * @returns 命令的结果
 */
export function announcePolicy(
  state: Workspace,
  previous: Workspace['policy'],
  user: Identity,
  command: Extract<Command, { type: 'policy' }>,
  env: Environment
): Record<string, unknown> {
  const keepApprovals = state.policy.keepApprovals === true;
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
