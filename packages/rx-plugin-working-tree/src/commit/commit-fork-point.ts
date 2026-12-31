/**
 * @fileoverview 提交的分叉点：提交时记下，从提交建分支时读回并核对（US-314 阶段 A）
 *
 * @remarks
 * 从提交建分支，新分支就是变更日志上的一条线：父分支是提交所在的分支，分叉点是提交那一刻那条分支停下的位置。
 * 切过去时数据由历史插件沿谱系折叠出来（`compute_switch_branch_actions`），所以「切过去读到的」等于
 * 「提交刚完成时的」，要求这段谱系的回滚状态从那以后没变过——撤销能改动已经提交的变更（FR-018），
 * 改过就只能拒绝，否则新分支会带着一份与那个提交对不上的数据。
 */

import type { AiaoRxChangeRuleGroup, EntityManager, TransactionExecutor } from '@aiao/rx';
import { AiaoRxBranch, AiaoRxChange, AiaoRxError, changePositionOf, RESTATED_LOCAL_ID } from '@aiao/rx';
import { find_branch_path_to_root, forkPointOf, get_branch_max_change } from '@aiao/rx-plugin-history';
import { CommitForkPoint } from './commit-fork-point.entity.js';
import { loadCommitsByIds } from './list-commits.js';

/** 谱系上不晚于分叉点那一段的回滚状态，见 {@link CommitForkPoint.revertedCount}。 */
interface LineageRevertState {
  readonly revertedCount: number;
  readonly maxRevertChangeId: number | null;
}

/** 变更日志上的一个位置；`changeId` 为 `null` 是停在这条分支自己的分叉点上。 */
export type LineagePosition = Pick<CommitForkPoint, 'branchId' | 'changeId'>;

/** 谱系上的一段：一条分支，与新分支从这一段继承的最大变更 id（含）。 */
export interface LineageSegment {
  readonly branchId: string;
  readonly upTo: number;
}

/**
 * 从分叉点往根走，列出新分支会继承的每一段。
 *
 * @param executor - 当前事务执行器
 * @param branchId - 分叉点所在的分支
 * @param changeId - 分叉点；`null` 是停在这条分支自己的分叉点上
 * @returns 继承范围非空的那几段，分叉点所在的分支在前
 * @throws {@link AiaoRxError} 分叉点所在的分支不在库里，或父链断裂、成环时
 *
 * @remarks
 * 第一段到分叉点为止，往上每一段到下一级分支的分叉点为止，与切分支同一份父链遍历、同一个「分叉于根记 0」的约定，
 * 取全量分支集合——那个遍历把断链当作完整性错误，传进去的集合必须是全量。
 */
export const lineageSegmentsOf = async (
  executor: TransactionExecutor,
  branchId: string,
  changeId: number | null
): Promise<LineageSegment[]> => {
  const branches = await executor.getRepository(AiaoRxBranch).find({ where: { combinator: 'and', rules: [] } });
  const branchMap = new Map(branches.map(branch => [branch.id, branch]));
  const branch = branchMap.get(branchId);
  if (!branch) {
    throw new AiaoRxError(`分叉点所在的分支 ${branchId} 不在库里：先用 isForkPointDangling() 判过再读它的谱系`);
  }
  const path = find_branch_path_to_root(branch, branchMap);
  return path
    .map((segment, index) => ({
      branchId: segment.id,
      upTo: index === 0 ? (changeId ?? 0) : forkPointOf(path[index - 1])
    }))
    .filter(segment => segment.upTo > 0);
};

type ChangeRules = AiaoRxChangeRuleGroup['rules'];

const IS_REVERTED: ChangeRules = [{ field: 'revertChangeId', operator: '!=', value: null }];

/** 一条分支上由拉取补记、算在这个位置之前某一处的 */
export const placedRules = (branchId: string, upTo: number) => [
  { field: 'branchId' as const, operator: '=' as const, value: branchId },
  { field: 'localId' as const, operator: '>' as const, value: RESTATED_LOCAL_ID },
  { field: 'localId' as const, operator: '<=' as const, value: upTo }
];

/** 几段里不晚于分叉点的变更；拉取照抄的一条按原来那条的位置算，一直都是这样的没有改过什么，不在里面 */
const withinSegments = (segments: readonly LineageSegment[]): ChangeRules[number] => ({
  combinator: 'or',
  rules: segments.flatMap(({ branchId, upTo }) => [
    {
      combinator: 'and' as const,
      rules: [
        { field: 'branchId' as const, operator: '=' as const, value: branchId },
        { field: 'localId' as const, operator: '=' as const, value: null },
        { field: 'id' as const, operator: '<=' as const, value: upTo }
      ]
    },
    { combinator: 'and' as const, rules: placedRules(branchId, upTo) }
  ])
});

/**
 * 标着回滚、其实由拉取照抄了一份接着算数的变更，见 `changePositionOf`
 *
 * @remarks
 * 拉取把没推的改动挪到重新建的后面，原来那条作废、在同一个位置上照抄一份，数据没有变。作废的回滚号是它自己的编号，
 * 与用户撤销的分得开；照抄的那一份也作废了、又没有再照抄的，就不在里面。
 */
const readReplaced = async (
  executor: TransactionExecutor,
  segments: readonly LineageSegment[]
): Promise<readonly number[]> => {
  const changes = executor.getRepository(AiaoRxChange);
  const placed = await changes.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'revertChangeId', operator: '=', value: null },
        {
          combinator: 'or',
          rules: segments.map(({ branchId, upTo }) => ({
            combinator: 'and' as const,
            rules: placedRules(branchId, upTo)
          }))
        }
      ]
    }
  });
  if (placed.length === 0) return [];
  const value = [...new Set(placed.map(changePositionOf))];
  const reverted = await changes.find({
    where: {
      combinator: 'and',
      rules: [
        ...IS_REVERTED,
        {
          combinator: 'or',
          rules: [
            { field: 'id', operator: 'in', value },
            { field: 'localId', operator: 'in', value }
          ]
        }
      ]
    }
  });
  return reverted.filter(({ id, revertChangeId }) => revertChangeId === id).map(({ id }) => id);
};

/**
 * 读谱系上不晚于分叉点那一段的回滚状态。
 *
 * @param executor - 当前事务执行器
 * @param branchId - 分叉点所在的分支
 * @param changeId - 分叉点
 * @returns 处于回滚状态的条数与最大回滚号；拉取照抄过的不算，见 {@link readReplaced}
 *
 * @remarks
 * 走事务内的仓库，不发原始语句：提交路径上不许有指名变更日志的原始 SQL（FR-018 的守卫就是按语句文本查的），
 * 这里只读。先计数，有回滚时才「按回滚号倒序取一条」，不把那几段的回滚行整批读回来。
 */
const readLineageRevertState = async (
  executor: TransactionExecutor,
  branchId: string,
  changeId: number | null
): Promise<LineageRevertState> => {
  const segments = await lineageSegmentsOf(executor, branchId, changeId);
  if (segments.length === 0) return { revertedCount: 0, maxRevertChangeId: null };

  const changes = executor.getRepository(AiaoRxChange);
  const reverted: ChangeRules = [...IS_REVERTED, withinSegments(segments)];
  const count = await changes.count({ where: { combinator: 'and', rules: reverted } });
  if (count === 0) return { revertedCount: 0, maxRevertChangeId: null };
  const replaced = await readReplaced(executor, segments);
  const revertedCount = count - replaced.length;
  if (revertedCount === 0) return { revertedCount, maxRevertChangeId: null };
  const others: ChangeRules =
    replaced.length === 0 ? reverted : [...reverted, { field: 'id', operator: 'notIn', value: [...replaced] }];
  const [latest] = await changes.find({
    where: { combinator: 'and', rules: others },
    orderBy: [{ field: 'revertChangeId', sort: 'desc' }],
    limit: 1
  });
  return { revertedCount, maxRevertChangeId: latest?.revertChangeId ?? null };
};

/**
 * 一条分支此刻停在哪：它未回滚的最大一条自有变更。
 *
 * @param executor - 当前事务执行器
 * @param branchId - 分支 id
 * @returns 见 {@link LineagePosition}
 */
export const branchTipOf = async (executor: TransactionExecutor, branchId: string): Promise<LineagePosition> => {
  const tip = await get_branch_max_change(executor.getRepository(AiaoRxChange), branchId);
  return { branchId, changeId: tip ? tip.id : null };
};

/**
 * 在提交落库的同一事务里记下它的分叉点。
 *
 * @param executor - 提交那笔事务的执行器
 * @param entityManager - 用于 `instantiate()` 的实体管理器
 * @param commitId - 刚写下的提交
 * @param branchId - 提交所在的分支（ref 的分支）
 *
 * @remarks
 * 分叉点取「这条分支未回滚的最大一条自有变更」，与 `switchBranch` 判「一条分支停在哪」同一个函数：
 * 另写一条同义查询，迟早会在「回滚标记算不算」上与切换路径分叉。
 */
export const recordCommitForkPoint = async (
  executor: TransactionExecutor,
  entityManager: EntityManager,
  commitId: string,
  branchId: string
): Promise<void> => {
  const { changeId } = await branchTipOf(executor, branchId);
  const state = await readLineageRevertState(executor, branchId, changeId);
  const row = entityManager.instantiate(CommitForkPoint);
  row.id = commitId;
  row.branchId = branchId;
  row.changeId = changeId;
  row.revertedCount = state.revertedCount;
  row.maxRevertChangeId = state.maxRevertChangeId;
  await executor.saveMany([row]);
};

/**
 * 读一个提交的分叉点。
 *
 * @param executor - 当前事务执行器
 * @param commitId - 提交 id
 * @returns 分叉点；这个提交没有记录时为 `undefined`
 */
export const readCommitForkPoint = async (
  executor: TransactionExecutor,
  commitId: string
): Promise<CommitForkPoint | undefined> => {
  const [row] = await executor.getRepository(CommitForkPoint).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: commitId }] },
    limit: 1
  });
  return row;
};

/**
 * 分叉点指着的那个位置还在不在。
 *
 * @param executor - 当前事务执行器
 * @param forkPoint - 提交记下的分叉点
 * @returns 位置已经不在时为 `true`
 *
 * @remarks
 * 提交时所在的分支可以删掉，而提交已经导入到了别的分支上：分叉点主键是提交 id，不跟着那条分支走，于是指空。
 *
 * 只看分支在不在不够：删掉之后重建了同名分支，分叉点会指到新的那一条上，建出来的分支数据是错的、还不报错。
 * 变更 id 全局递增、不复用，那条分支的变更行随它一起删了，所以「那条变更还在不在这条分支名下」认得出是不是原来那一条。
 * 没有变更可查（`changeId` 为 `null`）时看先后：比提交还晚建的分支，不会是提交时所在的那一条。
 */
export const isForkPointDangling = async (
  executor: TransactionExecutor,
  forkPoint: CommitForkPoint
): Promise<boolean> => {
  const { branchId, changeId } = forkPoint;
  const [branch] = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  if (!branch) return true;
  if (changeId === null) {
    const [commit] = await loadCommitsByIds(executor, [forkPoint.id]);
    return !!branch.createdAt && !!commit && branch.createdAt > commit.createdAt;
  }
  const remaining = await executor.getRepository(AiaoRxChange).count({
    where: {
      combinator: 'and',
      rules: [
        { field: 'id', operator: '=', value: changeId },
        { field: 'branchId', operator: '=', value: branchId }
      ]
    }
  });
  return remaining === 0;
};

/**
 * 把一个指空的分叉点改指到新的位置，回滚状态按新位置的谱系重算。
 *
 * @param executor - 调用方那个写事务的执行器
 * @param forkPoint - 库里那一行，已经由 {@link isForkPointDangling} 判过
 * @param position - 数据与那次提交相同的位置
 */
export const moveCommitForkPoint = async (
  executor: TransactionExecutor,
  forkPoint: CommitForkPoint,
  position: LineagePosition
): Promise<void> => {
  const state = await readLineageRevertState(executor, position.branchId, position.changeId);
  await executor
    .getRepository(CommitForkPoint)
    .update(forkPoint, { branchId: position.branchId, changeId: position.changeId, ...state });
};

/**
 * 提交之后，撤销 / 重做有没有改过新分支要继承的那段谱系。
 *
 * @param executor - 当前事务执行器
 * @param forkPoint - 提交记下的分叉点
 * @returns 改过时为 `true`
 *
 * @remarks
 * 只认得出建分支**之前**的改动。建完之后再在父分支上撤销分叉点之前的变更，新分支的数据跟着变，
 * 这与今天任何一条子分支一样（FR-017），不在这里管。
 */
export const isForkPointLineageRewritten = async (
  executor: TransactionExecutor,
  forkPoint: CommitForkPoint
): Promise<boolean> => {
  const now = await readLineageRevertState(executor, forkPoint.branchId, forkPoint.changeId);
  return now.revertedCount !== forkPoint.revertedCount || now.maxRevertChangeId !== forkPoint.maxRevertChangeId;
};
