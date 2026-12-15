/**
 * 改角色与移除成员的后果（ADMIN-US-241 的确认框）：纯函数，由已加载的团队页（成员与审批阶段）推导，不读服务端。
 * 名下进行中的分支与变更请求数不在这里：它们要现读（`CollaborationReader.ownedWork`）。
 */
import type { Member, Permission, WorkspaceSummary } from '../model.js';

/** 这次变动之后成员的状态：改角色是启用加新权限集合，移除是停用且不带权限。 */
export interface MemberOutcome {
  readonly active: boolean;
  readonly permissions: readonly Permission[];
}

/** 一个审批阶段受这次变动的影响：他今天计入这个阶段的合格审核者，改后不再计入。 */
export interface StageEffect {
  readonly stageId: string;
  readonly stageName: string;
  /** 他在阶段的指定审核人名单里（名单为空的阶段不限审核人，他只是其中之一） */
  readonly designated: boolean;
  /** 改后这个阶段的合格审核者人数：有效、持有审核权、在名单内（名单为空则不限名单） */
  readonly remaining: number;
  /** 阶段所需的批准人数 */
  readonly minimum: number;
  /** 改后人数少于所需人数：该阶段将没有足够的人能批准 */
  readonly short: boolean;
}

/** 一次变动要在确认框里写明的后果。 */
export interface MemberEffects {
  /** 失去编辑权：不能再编辑与推送，设备上未推送的修改保留 */
  readonly noEdit: boolean;
  /** 他当前持有审核权：已有的批准会失效（任何角色调整都使他已有的批准失效，不区分新角色是否仍有审核权） */
  readonly approvals: boolean;
  /** 他今天计入合格审核者、改后不再计入的审批阶段 */
  readonly stages: readonly StageEffect[];
  /** 改的是自己且改后没有成员管理权：保存后不能再管理成员与主干保护 */
  readonly selfManage: boolean;
}

/** 成员此刻（或变动之后）是否以有效身份持有某项权限。 */
const holds = (state: MemberOutcome, permission: Permission): boolean =>
  state.active && state.permissions.includes(permission);

/**
 * 推导一次成员变动的后果。
 *
 * @param data - 已加载的团队页：有效成员与审批策略
 * @param actorId - 操作者的用户标识（判断是不是改自己）
 * @param member - 被调整或移除的成员（变动之前的状态）
 * @param next - 变动之后他的状态
 * @returns 要写明的后果
 */
export function memberEffects(
  data: Pick<WorkspaceSummary, 'members' | 'policy'>,
  actorId: string | undefined,
  member: Member,
  next: MemberOutcome
): MemberEffects {
  const losesReview = holds(member, 'review') && !holds(next, 'review');
  const after = (other: Member): MemberOutcome => (other.id === member.id ? next : other);
  const stages =
    losesReview ?
      data.policy.stages.filter(stage => !stage.reviewers.length || stage.reviewers.includes(member.id))
    : [];
  return {
    noEdit: holds(member, 'edit') && !holds(next, 'edit'),
    approvals: holds(member, 'review'),
    stages: stages.map(stage => {
      const remaining = data.members.filter(
        other => holds(after(other), 'review') && (!stage.reviewers.length || stage.reviewers.includes(other.id))
      ).length;
      return {
        stageId: stage.id,
        stageName: stage.name,
        designated: stage.reviewers.includes(member.id),
        remaining,
        minimum: stage.minimum,
        short: remaining < stage.minimum
      };
    }),
    selfManage: member.id === actorId && holds(member, 'manage') && !holds(next, 'manage')
  };
}
