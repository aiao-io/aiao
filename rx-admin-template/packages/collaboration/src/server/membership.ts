import {
  demand,
  type Command,
  type Environment,
  type Identity,
  type Member,
  type Permission,
  type Stage,
  type Workspace
} from '../model.js';
import { protectionOf } from '../protection.js';
import { authorize, expected } from './access.js';

/**
 * 修改主干保护的命令（ADMIN-US-243）。成员与邀请动作 ADMIN-US-290 阶段 M 起改由平台的 `rx_team_*` RPC 执行（规则在平台的事务里、Admin 的
 * 补充规则与审计、通知在平台成员表与邀请表的触发器里），这里只剩策略命令。
 */

/** 成员此刻是否以有效身份持有某项权限：停用成员存储的权限不算。 */
const holds = (member: Pick<Member, 'active' | 'permissions'>, permission: Permission) =>
  member.active && member.permissions.includes(permission);
/** 一个有效成员此刻是否持有某项权限（有效成员必有查看权，除查看外的权限以它为前提）。 */
const effective = (member: Member | undefined, permission: Permission): member is Member =>
  !!member && holds(member, 'read') && holds(member, permission);

/**
 * 执行策略命令；其余命令返回 undefined，交给下一个处理者。
 *
 * @param state - 引擎的副本
 * @param user - 操作者
 * @param command - 命令
 * @param env - 执行环境
 * @returns 策略命令的结果；不是策略命令时为 undefined
 */
export function policyCommand(
  state: Workspace,
  user: Identity,
  command: Command,
  env: Environment
): Record<string, unknown> | undefined {
  return command.type === 'policy' ? policy(state, user, command, env) : undefined;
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
