/**
 * @packageDocumentation
 * 拉取落在子分支上时，没推的改动各在哪条分支上、当前分支看不看得到。
 *
 * @remarks
 * 从子分支推送会带上祖先分支没推的改动，各推各的分支，见 `arrangePushSteps`。所以在子分支上拉取，祖先分支没推的改动
 * 也要裁决，结局与在那条分支上拉取一样：
 *
 * - 一条分支上的改动，只和它自己与它的祖先分支上别人的改动比；下级分支上别人改的，动不了它；
 * - 补记的写在那条改动自己的分支上，下级分支才有的内容不带进去，见 `pending-authors.ts` 的 `recreateRow`。
 *
 * 看不看得到照变更的位置算，见 `changePositionOf`：照抄、补记的排在日志末尾，号比分叉点大，位置不是。
 */
import {
  AiaoRxBranch,
  changePositionOf,
  getAiaoRxChangeKey,
  type AiaoRxChange,
  type AiaoRxChangeRuleGroup,
  type TransactionExecutor
} from '@aiao/rx';
import { cancelsOut } from './pending-merge.js';

/**
 * 每条分支上，本机的变更到哪个位置为止已经在当前分支的数据里；当前分支在最前，往后一条条往上
 *
 * @remarks
 * 当前分支上的全在；祖先分支上的只到分叉点。分出来之后在祖先分支上改的不在当前分支的数据里，
 * 拿来挡，当前分支就收不到别人的值。
 */
export type OwnChangeReach = ReadonlyMap<string, number>;

type BranchLink = Pick<AiaoRxBranch, 'id' | 'parentId' | 'fromChangeId'>;

/**
 * 照父链算出 {@link OwnChangeReach}
 *
 * @param branchIds - 当前分支及其全部祖先
 *
 * @remarks
 * 分叉点总是父分支自己的一条变更；没有分叉点，是停在父分支自己的分叉点上：父分支的变更一条都不算，
 * 再往上那条的截止点由父分支的分叉点给出，不受影响。
 */
export function reachAlong(
  [current, ...ancestors]: readonly string[],
  branches: readonly Pick<BranchLink, 'id' | 'fromChangeId'>[]
): OwnChangeReach {
  const forkPoints = new Map(branches.map(({ id, fromChangeId }) => [id, fromChangeId ?? 0]));
  const reach = new Map([[current, Infinity]]);
  let child = current;
  for (const ancestor of ancestors) {
    reach.set(ancestor, forkPoints.get(child) ?? 0);
    child = ancestor;
  }
  return reach;
}

/** 在事务里读出 {@link OwnChangeReach} */
export async function readReach(executor: TransactionExecutor, branchId: string): Promise<OwnChangeReach> {
  const branches = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [] },
    limit: Number.MAX_SAFE_INTEGER
  });
  const parents = new Map(branches.map(({ id, parentId }) => [id, parentId]));
  const line = new Set<string>();
  for (let id: string | null | undefined = branchId; id && !line.has(id); id = parents.get(id)) line.add(id);
  return reachAlong([...line], branches);
}

/** 一条变更在日志里的位置 */
type Positioned = Pick<AiaoRxChange, 'id' | 'branchId' | 'localId'>;

/** 本机日志里的一条在不在当前分支的数据里 */
export const isSeen = (change: Positioned, reach: OwnChangeReach): boolean => {
  const through = reach.get(change.branchId ?? '');
  return through !== undefined && changePositionOf(change) <= through;
};

/** {@link isSeen} 的查询写法；当前分支没有祖先时不用写 */
export function seenRules(reach: OwnChangeReach): AiaoRxChangeRuleGroup['rules'] {
  const [[current], ...ancestors] = reach;
  if (ancestors.length === 0) return [];
  const onAncestor = ancestors.map(([branchId, through]) => ({
    combinator: 'and' as const,
    rules: [
      { field: 'branchId' as const, operator: '=' as const, value: branchId },
      {
        combinator: 'or' as const,
        rules: [
          { field: 'id' as const, operator: '<=' as const, value: through },
          { field: 'localId' as const, operator: '<=' as const, value: through }
        ]
      }
    ]
  }));
  return [{ combinator: 'or', rules: [{ field: 'branchId', operator: '=', value: current }, ...onAncestor] }];
}

/**
 * `branchId` 是不是 `other` 的下级分支
 *
 * @returns 不在当前分支这条线上的，或者变更里没有写分支的，不算谁的下级
 */
export function isBelow(reach: OwnChangeReach, branchId: string | null | undefined, other: string): boolean {
  const line = [...reach.keys()];
  const index = line.indexOf(branchId ?? '');
  return index >= 0 && index < line.indexOf(other);
}

/** 两条分支里更靠下的那一条；没有写分支的不算 */
export const lowerOf = (reach: OwnChangeReach, branchId: string, other: string | null | undefined): string =>
  other != null && isBelow(reach, other, branchId) ? other : branchId;

/** 这几条分支里最靠上的；一条都没有时为 `undefined` */
export const uppermostOf = (
  reach: OwnChangeReach,
  branchIds: Iterable<string | null | undefined>
): string | undefined => {
  const wanted = new Set(branchIds);
  return [...reach.keys()].findLast(id => wanted.has(id));
};

/** 一行没推的改动，按分支分开，祖先在前 */
export const layersOf = (pending: readonly AiaoRxChange[]): readonly (readonly AiaoRxChange[])[] => [
  ...Map.groupBy(pending, ({ branchId }) => branchId).values()
];

/**
 * 推送真的会带上的那些
 *
 * @param pending - 一行在一条分支上还没推的变更，按本地 id 递增
 *
 * @remarks
 * 推送按分支各自压缩（见 push-repository.ts 的 `compactPushEntriesByBranch`），没推过的新建又删掉就整个抵消，
 * 远端永远收不到。拿它们当「后来的」去挡，别人用同一个 id 建的行就再也落不下来。抵消之后同一个 id 又有改动的，从那之后算起。
 */
export function pushable(pending: readonly AiaoRxChange[]): AiaoRxChange[] {
  let kept: AiaoRxChange[] = [];
  for (const change of pending) {
    kept.push(change);
    if (change.type === 'DELETE' && cancelsOut(kept)) kept = [];
  }
  return kept;
}

/** 几行没推的改动，分成当前分支看得到的与看不到的 */
export interface SortedPending {
  /** 看得到的：祖先分支的在前，同一条分支按本地 id 递增 */
  readonly seen: readonly AiaoRxChange[];
  /** 祖先分支上、当前分支分出来之后才改的 */
  readonly later: readonly AiaoRxChange[];
}

/**
 * 祖先分支上没推的改动，当前分支看不看得到
 *
 * @param pending - 当前分支与祖先分支上没推的改动，按本地 id 递增
 *
 * @remarks
 * 先抵消再按分叉点截：分出来之后才删的，推送时一样和分出来之前的新建抵消。
 */
export function sortPending(pending: readonly AiaoRxChange[], reach: OwnChangeReach): SortedPending {
  const [current] = reach.keys();
  const onBranch = Map.groupBy(pending, ({ branchId }) => branchId);
  const sorted = [...reach.keys()].toReversed().flatMap(branchId => {
    const changes = onBranch.get(branchId) ?? [];
    if (branchId === current) return changes;
    return [...Map.groupBy(changes, getAiaoRxChangeKey).values()].flatMap(pushable);
  });
  return {
    seen: sorted.filter(change => isSeen(change, reach)),
    later: sorted.filter(change => !isSeen(change, reach))
  };
}
