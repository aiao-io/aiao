/**
 * @fileoverview 全部分支的汇总（US-330）：一次读出每条分支的头、未提交条数，以及相对一条基准分支的领先与落后。
 *
 * @remarks
 * 分支、分支头与工作树状态各一次整表读（行数是分支数），领先落后按分支各涂一次色（`commit-ahead-behind.ts`），
 * 读到的提交数约等于各分支与基准分叉之后的提交数，不随公共历史长度增长。
 */

import type { TransactionExecutor } from '@aiao/rx';
import { AiaoRxBranch, AiaoRxError } from '@aiao/rx';
import { countCommitAheadBehind, type CommitAncestryLoader } from '../commit/commit-ahead-behind.js';
import { CommitBranchRef } from '../commit/commit-branch-ref.entity.js';
import { loadCommitsByIds } from '../commit/list-commits.js';
import { WorkingTreeState } from './working-tree-state.entity.js';

/**
 * 汇总里的一条分支。
 *
 * @public
 */
export interface WorkingTreeBranchSummaryEntry {
  /** 分支 id；分支表没有另外的名称列，id 就是名称 */
  readonly branchId: string;
  /** 是不是主检出位上的激活分支 */
  readonly activated: boolean;
  /** 分支头；还没有任何提交为 `null` */
  readonly headCommitId: string | null;
  /** 分支头的 revision：导入到这条分支（`importCommitsToBranch()`）要带的那个捕获位 */
  readonly headRevision: number;
  /** 未提交条目数，与切到这条分支后 `status().entryCount` 相同 */
  readonly entryCount: number;
  /** 这条分支可达、基准分支不可达的提交数 */
  readonly ahead: number;
  /** 基准分支可达、这条分支不可达的提交数 */
  readonly behind: number;
}

/**
 * `workingTree.branchSummary(baseBranchId)` 的结果。
 *
 * @public
 */
export interface WorkingTreeBranchSummary {
  /** 领先落后的基准分支 */
  readonly baseBranchId: string;
  /** 全部本地分支，按创建时间升序；基准分支自己的领先落后为 0 */
  readonly branches: readonly WorkingTreeBranchSummaryEntry[];
}

const ALL = { combinator: 'and' as const, rules: [] };

/** 按 id 取一行，取不到就抛：每条分支都有头行与工作树状态行，缺了不是「0」。 */
const requireRow = <T>(rows: ReadonlyMap<string, T>, branchId: string, table: string): T => {
  const row = rows.get(branchId);
  if (row === undefined) {
    throw new AiaoRxError(
      `分支 ${branchId} 缺 ${table} 行：迁移 0004-working-tree-commits 为每条分支建一行，缺行不是空历史。`
    );
  }
  return row;
};

/**
 * 读全部分支的汇总，在调用方那一个事务里。
 *
 * @param executor - 事务执行器
 * @param baseBranchId - 领先落后的基准分支
 * @returns 见 {@link WorkingTreeBranchSummary}
 * @throws {@link AiaoRxError} 基准分支不存在，或某条分支缺头行、工作树状态行时
 */
export const readWorkingTreeBranchSummary = async (
  executor: TransactionExecutor,
  baseBranchId: string
): Promise<WorkingTreeBranchSummary> => {
  const branches = await executor.getRepository(AiaoRxBranch).find({
    where: ALL,
    orderBy: [{ field: 'createdAt', sort: 'asc' }],
    limit: Number.MAX_SAFE_INTEGER
  });
  if (!branches.some(branch => branch.id === baseBranchId)) {
    throw new AiaoRxError(`基准分支 ${baseBranchId} 不存在`);
  }
  const refs = new Map(
    (await executor.getRepository(CommitBranchRef).find({ where: ALL, limit: Number.MAX_SAFE_INTEGER })).map(row => [
      row.id,
      row
    ])
  );
  const states = new Map(
    (await executor.getRepository(WorkingTreeState).find({ where: ALL, limit: Number.MAX_SAFE_INTEGER })).map(row => [
      row.id,
      row
    ])
  );
  const load: CommitAncestryLoader = ids => loadCommitsByIds(executor, ids);
  const baseHead = requireRow(refs, baseBranchId, 'rx_commit_branch_ref').headCommitId ?? null;
  const entries: WorkingTreeBranchSummaryEntry[] = [];
  for (const branch of branches) {
    const ref = requireRow(refs, branch.id, 'rx_commit_branch_ref');
    const headCommitId = ref.headCommitId ?? null;
    const { entryCount } = requireRow(states, branch.id, 'rx_working_tree_state');
    const { ahead, behind } = await countCommitAheadBehind(load, headCommitId, baseHead);
    entries.push({
      branchId: branch.id,
      activated: branch.activated,
      headCommitId,
      headRevision: ref.headRevision,
      entryCount,
      ahead,
      behind
    });
  }
  return { baseBranchId, branches: entries };
};
