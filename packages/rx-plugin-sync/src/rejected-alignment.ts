/**
 * @fileoverview 被远端拒绝的行，在一条分支上退不退、怎么退。
 *
 * @remarks
 * 能退的整行换成远端的样子，远端没有就删掉。被拒的值留着，后面的拉取会和它撞上：别人删掉的文件夹下面还挂着它，
 * 别人用上的名字还被它占着。退的那一步也进变更日志（见 `rejected-branches.ts`），切换分支照日志重放就对得上。
 *
 * 一条分支自己后来写过的字段不动，只退其余的：那是用户在这条分支上的内容。还没推完的改动写过的字段也一样。
 * 被拒之后，这条分支上又删掉或重建过它的，整行不动。
 *
 * 远端没有这一行，分两种：
 *
 * - 原来有、被别人删掉了，或者它的上级已经被别人删掉、推不上去：哪条分支上都留不住，拉取也会把它带走，一律删掉。
 * - 新建没有被收下：没人动过才删。分支自己接着写过的留着，删掉的话那几次改动就没有行可落。
 */
import { type AiaoRxChange, LOCAL_ONLY_REMOTE_ID, type SwitchVersionActions } from '@aiao/rx';
import type { BranchReach } from './branch-reach.js';
import type { Row } from './push-unique-values.js';
import type { RowLog } from './row-log.js';

/** 被拒的一行 */
export interface RejectedRow {
  /** 见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 这一轮要结清的被拒变更，按变更号升序 */
  readonly refused: readonly AiaoRxChange[];
  /** 这一行上没撤销、没被拒的变更，哪条分支上的都有，按变更号升序 */
  readonly standing: readonly AiaoRxChange[];
  /** 其中还要再推的：远端没有收下，本机的值以它们为准 */
  readonly pending: ReadonlySet<number>;
  /** 远端现在的这一行，按属性名；没有时为 `undefined` */
  readonly remote: Row | undefined;
  /** 被拒是因为它的上级已经不在远端，不是上级自己这一次也被拒 */
  readonly isOrphan: boolean;
  readonly log: RowLog;
  /** 被拒的变更所在的那条分支 */
  readonly refusedOn: BranchReach;
}

/** 看的是哪条分支 */
export interface AlignedBranch {
  readonly reach: BranchReach;
  /** 当前分支或它的祖先：这次推送连它的改动一起推 */
  readonly isPushed: boolean;
}

/** 一行怎么退：删掉，或者换成远端的样子、`own` 里是这条分支自己后来写过的 */
export type RowAlignment =
  { readonly kind: 'deletes' } | { readonly kind: 'restores'; readonly remote: Row; readonly own: Row };

/**
 * 这条分支上，在一条被拒的变更之后又写过的
 *
 * @remarks
 * 同一条分支上后来收下的不算，远端已经是它的样子；退回时补记的也不算，那就是远端的样子。
 */
const writtenAfter = ({ standing, pending }: RejectedRow, reach: BranchReach, start: AiaoRxChange): AiaoRxChange[] =>
  standing.filter(
    change =>
      reach.sees(change) &&
      change.remoteId !== LOCAL_ONLY_REMOTE_ID &&
      (pending.has(change.id) || (change.id > start.id && change.branchId !== start.branchId))
  );

/** 这样新建的它，是远端曾经有过的那一行：远端收下过的，或者退回时照远端补回来的 */
const wasOnRemote = (created: AiaoRxChange, refusedOn: BranchReach): boolean =>
  created.remoteId === LOCAL_ONLY_REMOTE_ID || (created.remoteId != null && refusedOn.sees(created));

/** 别的分支接着改过这次没被收下的新行 */
const isEditedElsewhere = ({ refused: [first], standing }: RejectedRow, reach: BranchReach): boolean =>
  standing.some(
    change =>
      change.type === 'UPDATE' && change.id > first.id && change.branchId !== first.branchId && !reach.sees(change)
  );

/** 新建没有被收下的，这条分支上删不删；几次被拒的，从新建那次算起有没有写过 */
function isDropped(row: RejectedRow, { reach, isPushed }: AlignedBranch, created: AiaoRxChange): boolean {
  if (created.rejectedAt == null && !row.refused.some(({ id }) => id === created.id)) return false;
  if (row.isOrphan) return true;
  if (!isPushed) return false;
  return writtenAfter(row, reach, created).length === 0 && !isEditedElsewhere(row, reach);
}

/** 远端没有这一行，这条分支上删不删 */
function isRemoved(row: RejectedRow, branch: AlignedBranch, later: readonly AiaoRxChange[]): boolean {
  const { isPresent, created } = row.log.on(branch.reach);
  if (!isPresent || later.some(({ id }) => row.pending.has(id))) return false;
  if (created === undefined || wasOnRemote(created, row.refusedOn)) return true;
  return isDropped(row, branch, created);
}

/**
 * 一行在一条分支上怎么退
 *
 * @param row - 见 {@link RejectedRow}
 * @param branch - 见 {@link AlignedBranch}
 * @returns 只标记、不动的，和这条分支上本来就没有的，都是 `undefined`
 */
export function alignmentOf(row: RejectedRow, branch: AlignedBranch): RowAlignment | undefined {
  // 一行可以连着被拒几条，这条分支的改动可能夹在中间：从最早那条算起
  const later = writtenAfter(row, branch.reach, row.refused[0]);
  if (later.some(({ type }) => type !== 'UPDATE')) return undefined;
  if (!row.remote) return isRemoved(row, branch, later) ? { kind: 'deletes' } : undefined;
  if (!branch.isPushed || !row.refused.some(change => branch.reach.sees(change))) return undefined;
  return { kind: 'restores', remote: row.remote, own: Object.assign({}, ...later.map(({ patch }) => patch)) };
}

/**
 * 把一行的对齐动作加进去
 *
 * @param actions - 就地改
 * @param key - 见 `getAiaoRxChangeKey`
 * @param alignment - 见 {@link RowAlignment}
 * @param isPresent - 要写的那份数据里有没有这一行；没有就不用删，要退回的整行新建
 */
export const addAlignment = (
  actions: SwitchVersionActions,
  key: string,
  alignment: RowAlignment,
  isPresent: boolean
): void => {
  if (alignment.kind === 'deletes') {
    // 删除的前像由适配器在落库之前从本地行取得，不在这里伪造
    if (isPresent) actions.deletes.set(key, { patch: null, inversePatch: null });
    return;
  }
  const { remote, own } = alignment;
  if (!isPresent) actions.inserts.set(key, { patch: { ...remote, ...own }, inversePatch: null });
  else {
    const patch = Object.fromEntries(Object.entries(remote).filter(([field]) => !(field in own)));
    actions.updates.set(key, { patch, inversePatch: null });
  }
};
