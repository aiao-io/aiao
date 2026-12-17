/**
 * 主动作的判定（ADMIN-US-262「主动作的判定：一份纯函数，前后端共用」）：送审、推送并送审、请求合并、推送并请求合并与查看变更请求。
 *
 * @remarks
 * 放在 `src/` 而不是 `client/`，做法同 `approval.ts`：服务端的送审命令（`server/tasks.ts`）取判定表里它能知道的部分裁决
 * （未推送条数只有本机知道，服务端按 0 算），「我的修改」页与分支菜单里的主动作读同一份判定。表自上而下取第一条命中的；
 * 离线、进行中、结果待确认与推送本身的停用原因不在这里，由界面按停用原因表（`client/sync-reasons.ts`）叠加。
 * 一键「合并到主干」（无需审核且有合并权，契约 C12）由 ADMIN-US-262 步骤四接入：服务端的 `merge_branch` 同样取这张表里它能知道的部分。
 */
import type { PullRequest } from './model.js';
import type { ProtectionLevel } from './protection.js';

/** 主动作：与入口的 `data-action` 同名。 */
export const mainActionKinds = [
  'submit',
  'push-and-submit',
  'request-merge',
  'push-and-request-merge',
  'merge-to-main',
  'view-change-request'
] as const;

/** 一种主动作，见 {@link mainActionKinds}。 */
export type MainActionKind = (typeof mainActionKinds)[number];

/** 判定要知道的分支：调用者是不是当前所有者、有没有已推送的版本、是不是终态。 */
export interface SubmissionBranch {
  /** 调用者是这条分支的当前所有者 */
  readonly owner: boolean;
  /** 云端分支头不等于起点：有已推送的版本 */
  readonly pushed: boolean;
  /** 已合并、已归档、已删除或已被接替（终态） */
  readonly closed: boolean;
}

/** 判定的入参。 */
export interface SubmissionInput {
  /** 主干保护档位（`protectionOf()`）：无需审核时送审读作请求合并 */
  readonly protection: ProtectionLevel;
  /** 调用者有编辑权 */
  readonly canEdit: boolean;
  /** 调用者有合并权：无需审核时可以一键合并到主干（ADMIN-US-262 步骤四） */
  readonly canMerge: boolean;
  /** 当前分支；在主干位置（还没有命名的工作分支）时为 null */
  readonly branch: SubmissionBranch | null;
  /** 这条分支的变更请求（标识与状态） */
  readonly prs: readonly Pick<PullRequest, 'id' | 'status'>[];
  /** 未推送条数（↑N）；服务端不知道，按 0 算 */
  readonly unpushed: number;
}

/**
 * 判定表自己给出的停用原因：没有已推送的版本也没有未推送修改（送审与请求合并）；合并到主干时还有未推送修改（先推送，C12 不组合成
 * 「推送并合并到主干」），或没有已推送的版本（没有可合并的修改）。
 */
export type SubmissionBlock = 'nothing-to-submit' | 'push-first' | 'nothing-to-merge';

/** 判定结果：主动作、它作用于哪条变更请求，以及判定表自己的停用原因。 */
export interface MainActionDecision {
  readonly action: MainActionKind;
  /** 查看时是审核中的那一条，送审升级前未送审的那一条时是它；新建时为 null */
  readonly prId: string | null;
  /** 判定表自己的停用原因；可用时为 null（离线等原因由界面另外叠加） */
  readonly blocked: SubmissionBlock | null;
}

/**
 * 当前分支的主动作，按判定表自上而下取第一条命中的：
 * 在主干位置、不是分支所有者或没有编辑权 → 无；分支已合并（终态）→ 无；有审核中的变更请求 → 查看它；有升级前未送审的那一条 →
 * 送审（无需审核时请求合并）作用于它；无需审核且有合并权 → 合并到主干（有未推送修改时停用：先推送；没有已推送的版本时停用：没有可
 * 合并的修改）；没有已推送的版本也没有未推送修改 → 送审或请求合并，停用；有未推送修改 → 推送并送审（无需审核时推送并请求合并）；
 * 其余 → 送审（无需审核时请求合并）。
 *
 * @param input - 主干保护档位、编辑权与合并权、分支、它的变更请求与未推送条数
 * @returns 主动作；没有主动作时为 null
 */
export function mainActionOf(input: SubmissionInput): MainActionDecision | null {
  const { branch, prs } = input;
  if (!branch || !branch.owner || !input.canEdit) return null;
  if (branch.closed || prs.some(pr => pr.status === 'merged')) return null;
  const reviewing = prs.find(pr => pr.status === 'review');
  if (reviewing) return { action: 'view-change-request', prId: reviewing.id, blocked: null };
  const merge = input.protection === 'none';
  const draft = prs.find(pr => pr.status === 'draft');
  if (draft) return { action: merge ? 'request-merge' : 'submit', prId: draft.id, blocked: null };
  if (merge && input.canMerge) return { action: 'merge-to-main', prId: null, blocked: mergeBlock(input) };
  if (input.unpushed)
    return { action: merge ? 'push-and-request-merge' : 'push-and-submit', prId: null, blocked: null };
  return {
    action: merge ? 'request-merge' : 'submit',
    prId: null,
    blocked: branch.pushed ? null : 'nothing-to-submit'
  };
}

/** 合并到主干那一行自己的停用原因：先推送优先于没有可合并的修改。 */
function mergeBlock(input: SubmissionInput): SubmissionBlock | null {
  if (input.unpushed) return 'push-first';
  return input.branch?.pushed ? null : 'nothing-to-merge';
}
