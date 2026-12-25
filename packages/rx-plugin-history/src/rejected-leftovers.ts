/**
 * @fileoverview 被远端拒绝的改动，写进业务表的值还有哪些留在那里。
 *
 * @remarks
 * 推送一侧在同一笔事务里标记被拒、把本机的行对齐成远端的样子（`rx-plugin-sync` 的 `push-repository.ts`）。
 * 有两种情形不整行对齐：
 *
 * - **别的分支上还有同一行没推的改动**，而且写在这次推送读到的最后一条之后：整行不动。
 * - **同一轮里下级分支也写了这一行，被接受了**：只退回下级没再写过的字段；这一行是新建的、
 *   或者下级把它删了、重建过，就整行不动。
 *
 * 对没对齐不进日志，这里照日志把当时的情形推回来。凭据是变更行的 `updatedAt`：它随回执更新，一轮推送的回执在一笔事务里
 * 先写被接受的、后标记被拒的，所以这一轮接受的都落在被拒那条的 `rejectedAt` 与 `updatedAt` 之间。
 *
 * 日志里推不回来的，前三种最坏是业务表里成了被拒那条记下的旧值，比远端的旧；要等别人再改到这个字段才对上：
 *
 * - **远端的值不在日志里。** 没对齐的字段只能写回被拒那条记下的旧值。别人改过、拉取时又留下了本机的，它就与远端不同。
 * - **没对齐，业务表里却早就没有它了。** 切走时已经撤掉，或者推送时停在更早分出去的下级分支上、本来就没有。
 *   日志里不记切换，每次从这条分支切走都再写一次旧值，盖掉这期间拉到的。
 * - **推送往返的那一小段时间里写下的，或者推到一半断掉、没送到的那几条。** 它们算不算这一轮读到的，日志里分不清。
 *
 * 新建被拒、远端却已有同一个 id 的行，没对齐时当成远端没有：切走时这一行从本机去掉，也要等别人再改到它才回来。
 *
 * 还有一种反过来，没对齐的当成对齐了，切走之后被拒的值还在：推送时停在下级的下级上，而它是在下级又改这个字段之前分出去的；
 * 或者同一条分支上的几条改动分几段发，被拒了不止一次，下级又有被接受的。
 */
import type { AiaoRxChange } from '@aiao/rx';
import type { LineageSegment } from './rejected-changes.js';
import type { BranchChangeReader } from './switch-branch-actions.js';

/**
 * 被拒的一条在标记之后还留在业务表里的部分。
 *
 * @internal
 */
export interface Leftover {
  /** `'row'` 是整行（新建的还在、删除的还没回来），否则是这几个字段 */
  readonly extent: 'row' | ReadonlySet<string>;
  /** 留到什么时候：同一行后来又被拒、那次整行对齐过；缺省为现在还在 */
  readonly until?: Date;
}

/** 这条变更的回执是不是与 `rejected` 在同一轮推送里写下的 */
const isSettledWith = (rejected: AiaoRxChange, { remoteId, rejectedAt, updatedAt }: AiaoRxChange): boolean => {
  const at = rejected.rejectedAt as Date;
  if (rejectedAt != null) return rejectedAt.getTime() === at.getTime();
  return remoteId != null && updatedAt >= at && updatedAt <= rejected.updatedAt;
};

/** 标记 `rejected` 的那笔事务里，这条变更是不是还待推：已经写下，没撤销，也没有回执 */
const isPendingAt = (rejected: AiaoRxChange, change: AiaoRxChange): boolean => {
  const { createdAt, remoteId, rejectedAt, revertChangeId, revertChangedAt, updatedAt } = change;
  const at = rejected.updatedAt;
  if (createdAt > at) return false;
  if (revertChangeId != null && revertChangedAt != null && revertChangedAt <= at) return false;
  if (rejectedAt != null) return rejectedAt > at;
  return remoteId == null || updatedAt > at;
};

const fieldsOf = (changes: readonly AiaoRxChange[]): string[] =>
  changes.flatMap(({ patch }) => Object.keys(patch ?? {}));

/** 被拒的一条，与推送一侧处理它时看得到的情形 */
interface RejectedCase {
  readonly rejected: AiaoRxChange;
  /** 同一轮里下级分支对这一行的改动，按 id 升序；推送一侧把它们排在后面 */
  readonly later: readonly AiaoRxChange[];
  /** 别的分支上没推的改动拦住了对齐，整行没动 */
  readonly isSkipped: boolean;
  /** 远端没有这一行：这一轮里才新建，或者别人已经删了 */
  readonly isAbsent: boolean;
}

/** 整行对齐过：没有拦住，下级也没有后来被接受的改动 */
const isWhollyAligned = ({ later, isSkipped }: RejectedCase): boolean =>
  !isSkipped && (later.length === 0 || later.at(-1)!.rejectedAt != null);

/** @returns 没有留下的为 `undefined` */
const extentOf = (item: RejectedCase): Leftover['extent'] | undefined => {
  const { rejected, later, isSkipped, isAbsent } = item;
  if (isWhollyAligned(item)) return undefined;
  if (rejected.type === 'INSERT' && (isSkipped || isAbsent)) return 'row';
  // 只对齐最后被拒的那条写过的字段；远端没有这一行，就什么都没动
  const isLastRejected = later.every(({ rejectedAt }) => rejectedAt == null);
  if (!isSkipped && !isAbsent && isLastRejected) return undefined;
  if (rejected.type === 'DELETE') return later.length === 0 ? 'row' : undefined;
  // 下级又写过的字段，退下级那条时已经写回旧值
  if (later.some(({ type }) => type !== 'UPDATE')) return undefined;
  const rewritten = new Set(fieldsOf(later));
  return new Set(fieldsOf([rejected]).filter(field => !rewritten.has(field)));
};

/**
 * 标记 `rejected` 的那一轮推送有没有读到这条变更
 *
 * @remarks
 * 新建又删掉、互相抵消的几条也读到了，却永远没有回执：同一条分支上、那之前写下、至今没有回执的一并算上。
 */
const isReadWith = (rejected: AiaoRxChange, change: AiaoRxChange): boolean => {
  if (isSettledWith(rejected, change)) return true;
  const { branchId, createdAt, remoteId, rejectedAt, revertChangeId } = change;
  const isUnanswered = remoteId == null && rejectedAt == null && revertChangeId == null;
  return isUnanswered && branchId === rejected.branchId && createdAt <= (rejected.rejectedAt as Date);
};

/** 被拒的一条，与当时别的分支上同一行最后那条没推的改动 */
interface Contested {
  readonly rejected: AiaoRxChange;
  readonly pending: AiaoRxChange;
}

/**
 * 别的分支上没推的改动拦住了对齐的那些：没推的写在那一轮读到的最后一条之后。
 *
 * @returns 被拒的变更 id
 */
const readSkipped = async (
  changeRepository: BranchChangeReader,
  contested: readonly Contested[]
): Promise<ReadonlySet<number>> => {
  const skipped = new Set<number>();
  const byEntity = Map.groupBy(contested, ({ rejected: { namespace, entity } }) => JSON.stringify([namespace, entity]));
  for (const group of byEntity.values()) {
    const { namespace, entity } = group[0].rejected;
    const earliest = group.reduce((least, { pending }) => Math.min(least, pending.id), Number.POSITIVE_INFINITY);
    const changes = await changeRepository.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'namespace', operator: '=', value: namespace },
          { field: 'entity', operator: '=', value: entity },
          { field: 'id', operator: '>', value: earliest }
        ]
      }
    });
    const rounds = Map.groupBy(group, ({ rejected }) => `${rejected.rejectedAt?.getTime()} ${rejected.branchId}`);
    for (const round of rounds.values()) {
      const read = changes.filter(change => isReadWith(round[0].rejected, change));
      const lastId = read.reduce((last, { id }) => Math.max(last, id), 0);
      for (const { rejected, pending } of round) if (pending.id > lastId) skipped.add(rejected.id);
    }
  }
  return skipped;
};

/**
 * 算出一条谱系上被拒的变更各留下了什么。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param segments - 谱系的每一段，从分支往根排
 * @param history - 这几行在全部分支上的变更，每一行按 id 升序
 * @returns 变更 id → 留下的部分；整行对齐过的不在里面。谱系外的也在里面，不用管
 *
 * @remarks
 * 只有当时别的分支上真有同一行没推的改动，才多读一段日志：同一张表从最早那条没推的往后。
 *
 * @internal
 */
export const read_leftovers = async (
  changeRepository: BranchChangeReader,
  segments: readonly LineageSegment[],
  history: readonly (readonly AiaoRxChange[])[]
): Promise<ReadonlyMap<number, Leftover>> => {
  const lineage = segments.map(({ branchId }) => branchId);
  /** 别处的分支对这一行的改动；谱系外的分支看不出祖先是哪些，都算别处的：只会少认出几次整行对齐，不会多认 */
  const elsewhereOf = (rejected: AiaoRxChange, row: readonly AiaoRxChange[]): AiaoRxChange[] => {
    const position = lineage.indexOf(rejected.branchId!);
    const ownLine = new Set(position < 0 ? [rejected.branchId] : lineage.slice(position));
    return row.filter(({ branchId }) => !ownLine.has(branchId));
  };
  const rejectedOf = (row: readonly AiaoRxChange[]) => row.filter(({ rejectedAt }) => rejectedAt != null);
  const contested = history.flatMap(row =>
    rejectedOf(row).flatMap(rejected => {
      const pending = elsewhereOf(rejected, row).findLast(change => isPendingAt(rejected, change));
      return pending ? [{ rejected, pending }] : [];
    })
  );
  const skipped = await readSkipped(changeRepository, contested);
  const caseOf = (rejected: AiaoRxChange, row: readonly AiaoRxChange[]): RejectedCase => {
    const first = row.find(change => change.branchId === rejected.branchId && isSettledWith(rejected, change))!;
    return {
      rejected,
      later: elsewhereOf(rejected, row).filter(change => isSettledWith(rejected, change)),
      isSkipped: skipped.has(rejected.id),
      isAbsent: first.type === 'INSERT' || rejected.rejection?.reason === 'gone'
    };
  };
  const leftovers = new Map<number, Leftover>();
  for (const row of history) {
    const cases = rejectedOf(row).map(rejected => caseOf(rejected, row));
    const alignments = cases.filter(isWhollyAligned).map(({ rejected }) => rejected);
    for (const item of cases) {
      const { id, rejectedAt } = item.rejected;
      const extent = extentOf(item);
      const next = alignments.find(rejected => (rejected.rejectedAt as Date) > (rejectedAt as Date));
      if (extent) leftovers.set(id, { extent, until: next?.updatedAt });
    }
  }
  return leftovers;
};
