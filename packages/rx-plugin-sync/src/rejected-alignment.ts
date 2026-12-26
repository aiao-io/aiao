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
 * - 原来有、被别人删掉了：哪条分支上都留不住，拉取也会把它带走，一律删掉。是自己在另一条分支上删的不算：子行的删除被拒、
 *   上级的删除被收下，远端按外键把子行带走，看不到那次删除的分支上它还在，和没有被拒时一样。
 * - 新建没有被收下：这条分支自己接着写过的留着，删掉的话那几次改动就没有行可落；没写过的删。别的分支写过不算：
 *   那几次改动在那条分支上，行也在那里，合并回来时整行带过来、再推一次。它在这条分支上还挂在别人已经删掉的上级下面的，
 *   写过也删：拉取会把它连同上级一起带走。
 */
import { type AiaoRxChange, LOCAL_ONLY_REMOTE_ID, type SwitchVersionActions } from '@aiao/rx';
import type { BranchReach, RowLog } from '@aiao/rx-plugin-history';
import type { Row } from './push-unique-values.js';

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
  /** 照这样的值，它挂在已经不在远端的上级下面：被拒就是因为没有那个上级，不是上级自己这一次也被拒 */
  readonly isOrphanWith: (values: Row) => boolean;
  readonly log: RowLog;
  /** 被拒的变更所在的那条分支 */
  readonly refusedOn: BranchReach;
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

/** 远端没有它，是自己在被拒的那条分支上删的，这条分支看不到那次删除 */
const isDeletedElsewhere = ({ refused, standing, refusedOn }: RejectedRow, reach: BranchReach): boolean =>
  [...refused, ...standing].some(change => change.type === 'DELETE' && refusedOn.sees(change) && !reach.sees(change));

/** 新建没有被收下的，这条分支上删不删；几次被拒的，从新建那次算起有没有写过 */
function isDropped(row: RejectedRow, reach: BranchReach, created: AiaoRxChange, values: Row): boolean {
  if (created.rejectedAt == null && !row.refused.some(({ id }) => id === created.id)) return false;
  return row.isOrphanWith(values) || writtenAfter(row, reach, created).length === 0;
}

/** 远端没有这一行，这条分支上删不删 */
function isRemoved(row: RejectedRow, reach: BranchReach, later: readonly AiaoRxChange[]): boolean {
  const { isPresent, created, values } = row.log.on(reach);
  if (!isPresent || later.some(({ id }) => row.pending.has(id))) return false;
  if (created === undefined || wasOnRemote(created, row.refusedOn)) return !isDeletedElsewhere(row, reach);
  return isDropped(row, reach, created, values);
}

/**
 * 一行在一条分支上怎么退
 *
 * @param row - 见 {@link RejectedRow}
 * @param reach - 哪条分支
 * @returns 只标记、不动的，和这条分支上本来就没有的，都是 `undefined`
 */
export function alignmentOf(row: RejectedRow, reach: BranchReach): RowAlignment | undefined {
  // 一行可以连着被拒几条，这条分支的改动可能夹在中间：从最早那条算起
  const later = writtenAfter(row, reach, row.refused[0]);
  if (later.some(({ type }) => type !== 'UPDATE')) return undefined;
  if (!row.remote) return isRemoved(row, reach, later) ? { kind: 'deletes' } : undefined;
  if (!row.refused.some(change => reach.sees(change))) return undefined;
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
