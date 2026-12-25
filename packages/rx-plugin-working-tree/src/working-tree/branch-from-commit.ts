/**
 * @fileoverview 从提交建分支（US-314 阶段 A）：判一个提交能不能当分叉点，能就在它那里建一条分支。
 *
 * @remarks
 * 新分支的 HEAD 就是那个提交、工作树为空，数据就是那次 `commit()` 刚完成时的业务表：分叉点在提交时记下
 * （`commit/commit-fork-point.ts`），切过去由历史插件沿谱系折叠出来。只建不切，切换由调用方接着调 `switchBranch()`。
 *
 * 判定：目标必须在当前分支 HEAD 沿**全部父链**的可达集里（`isCommitReachable`），提交图损坏先抛。被拒的三种成因走返回值，
 * 与 `restore()` 一样不是崩溃。给了 `sourceBranchId` 时这几样都换到那条分支上判（US-332：拉取把远端提交导入非激活的主干镜像之后，
 * 不切过去就从它的新头建工作分支）。
 *
 * 可达性在这里**不**与 restore 同口径（US-319 起两者才分开）：restore 要从这条分支的数据**撤销**到目标，只能沿第一父链；
 * 从提交建分支不撤销任何东西，数据由那个提交自己记下的分叉点给出。合并进来的侧枝上的提交只要有分叉点
 * （它是在本库某条分支上提交的），建出来的分支照样读到它刚提交时的数据；导入进来、从没在本库落过业务表的侧枝提交
 * 没有分叉点，落在 `fork_point_unknown` 上。
 *
 * 提交时所在的分支后来可能删掉了，而提交已经导入到源分支上：记下的分叉点指空，改在源分支的变更日志上按数据找回那个位置
 * （`commit-position.ts`），建分支时一并写回。这一步放在用到的时候做，而不是删分支的时候：删的时候要替每一个提交、
 * 每一条够得到它的分支各找一遍，绝大多数永远用不上；也只有放在这里，早先已经指空的库才同样好用。
 */

import type { TransactionExecutor } from '@aiao/rx';
import { AiaoRxBranch, AiaoRxError } from '@aiao/rx';
import { isBeyondShallowBoundary, isCommitReachable } from '../commit/commit-ancestry.js';
import type { CommitForkPoint } from '../commit/commit-fork-point.entity.js';
import type { LineagePosition } from '../commit/commit-fork-point.js';
import { isForkPointDangling, isForkPointLineageRewritten, readCommitForkPoint } from '../commit/commit-fork-point.js';
import { assertCommitGraphIntact } from '../commit/commit-graph-guard.js';
import { readCommitBranchRef } from '../commit/list-commits.js';
import { readActiveBranchToken } from './capture-runtime.js';
import { locateCommitPosition, type CommitPositionScope } from './commit-position.js';

/**
 * 一个提交不能拿来建分支的成因
 *
 * @remarks
 * - `unreachable_target`：不在当前分支 HEAD 沿全部父链的可达集里（与 restore 同名；侧枝提交在这里算可达，见文件头）；
 * - `beyond_shallow_boundary`：本库没有这个提交，而当前分支的历史截在浅边界上——它在还没下载的更早历史里（US-329）；
 * - `fork_point_unknown`：这个提交没有记下分叉点——分叉点表出现之前的提交、metadata-only 分支首次物化写下的基线，
 *   或导入进来、只作为合并侧枝入库的提交（US-319：它的 ChangeSet 从没在本库落过业务表）；
 *   提交时所在的分支已经删掉时，位置要在源分支的变更日志上按数据找回，两种情形找不回也是它：提交只经合并侧枝可达
 *   （日志上从没有过只含它的那一点）；它之后导入进来的提交改过加密列（落库时重新加密过，不解密就判不出是不是同一个值）；
 * - `history_rewritten`：提交之后有过撤销或重做，或者其中有改动被远端拒绝，新分支要继承的那段变更日志变了，
 *   切过去读到的已经不是那次提交时的数据。
 *
 * @public
 */
export type WorkingTreeBranchFromCommitRejection =
  'unreachable_target' | 'beyond_shallow_boundary' | 'fork_point_unknown' | 'history_rewritten';

/**
 * {@link WorkingTreeManager.checkBranchFromCommit} 的结果
 *
 * @public
 */
export type WorkingTreeBranchFromCommitCheck =
  | {
      /** 判别位：能拿来建分支 */
      readonly ok: true;
    }
  | {
      /** 判别位：不能拿来建分支 */
      readonly ok: false;
      /** 不能建的成因 */
      readonly reason: WorkingTreeBranchFromCommitRejection;
    };

/**
 * {@link WorkingTreeManager.createBranchFromCommit} 的结果
 *
 * @public
 */
export type WorkingTreeCreateBranchFromCommitResult =
  | {
      /** 判别位：建好了 */
      readonly ok: true;
      /** 刚建好的分支；没有切过去 */
      readonly branch: AiaoRxBranch;
    }
  | {
      /** 判别位：没建，一行都没写 */
      readonly ok: false;
      /** 没建的成因 */
      readonly reason: WorkingTreeBranchFromCommitRejection;
    };

/**
 * {@link WorkingTreeManager.checkBranchFromCommit} 与 {@link WorkingTreeManager.createBranchFromCommit} 的选项
 *
 * @public
 */
export interface WorkingTreeBranchFromCommitOptions {
  /**
   * 判可达性用的分支：提交须在它的 HEAD 沿全部父链可达，损坏守卫与浅边界也在它上面判；缺省是当前激活分支。
   * 拉取把远端提交导入非激活分支（`importCommitsToBranch()`）之后，不切过去就从它的新头建分支（US-332）。
   */
  readonly sourceBranchId?: string;
}

/** 判定通过时交回的分叉点；被拒时同 {@link WorkingTreeBranchFromCommitCheck}。 */
type BranchFromCommitPlan =
  | {
      readonly ok: true;
      /** 新分支在变更日志上分叉的位置 */
      readonly position: LineagePosition;
      /** 记下的分叉点指空了，`position` 是重新找到的：建分支之前要先把这一行改指过去 */
      readonly dangling?: CommitForkPoint;
    }
  | { readonly ok: false; readonly reason: WorkingTreeBranchFromCommitRejection };

/**
 * 判一个提交能不能拿来建分支。
 *
 * @param executor - 受管事务的执行器；只读
 * @param scope - 分叉点指空、要按数据找回位置时用，见 {@link CommitPositionScope}
 * @param commitId - 目标提交
 * @param options - 见 {@link WorkingTreeBranchFromCommitOptions}
 * @returns 能建时交回它在变更日志上的位置，否则交回成因
 * @throws CommitGraphCorruptedError 源分支（缺省为当前分支）的提交图已损坏（FR-051）
 * @throws {@link AiaoRxError} 源分支不存在时
 *
 * @remarks
 * 不看当前分支的工作树与恢复会话：新分支只继承那个提交，当前分支一格都不动。
 */
export const planBranchFromCommit = async (
  executor: TransactionExecutor,
  scope: CommitPositionScope,
  commitId: string,
  options: WorkingTreeBranchFromCommitOptions = {}
): Promise<BranchFromCommitPlan> => {
  const branchId = options.sourceBranchId ?? (await readActiveBranchToken(executor)).branchId;
  await assertCommitGraphIntact(executor, branchId);
  const { headCommitId } = await readCommitBranchRef(executor, branchId);
  if (!(await isCommitReachable(executor, headCommitId, commitId))) {
    const beyond = await isBeyondShallowBoundary(executor, headCommitId, commitId);
    return { ok: false, reason: beyond ? 'beyond_shallow_boundary' : 'unreachable_target' };
  }
  const forkPoint = await readCommitForkPoint(executor, commitId);
  if (!forkPoint) return { ok: false, reason: 'fork_point_unknown' };
  if (await isForkPointDangling(executor, forkPoint)) {
    const located = await locateCommitPosition(executor, scope, { branchId, headCommitId, commitId });
    if (located.kind === 'found') return { ok: true, position: located.position, dangling: forkPoint };
    return { ok: false, reason: located.kind === 'rewritten' ? 'history_rewritten' : 'fork_point_unknown' };
  }
  if (await isForkPointLineageRewritten(executor, forkPoint)) return { ok: false, reason: 'history_rewritten' };
  return { ok: true, position: { branchId: forkPoint.branchId, changeId: forkPoint.changeId } };
};

/**
 * 本地已有同名分支就抛，文案与 `createBranch()` 相同。
 *
 * @param executor - 受管事务的执行器
 * @param branchId - 要建的分支 id
 * @throws {@link AiaoRxError} 本地已有同名分支时
 */
export const assertBranchIdFreeLocally = async (executor: TransactionExecutor, branchId: string): Promise<void> => {
  const existing = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  if (existing.length > 0) throw new AiaoRxError(`Branch id (${branchId}) already exists`);
};
