/**
 * @fileoverview 被远端拒绝的行在本机退不退、怎么退。
 *
 * @remarks
 * 能退的整行换成远端的样子，远端没有就删掉。被拒的值留在业务表里，后面的拉取会和它撞上：别人删掉的文件夹下面还挂着它，
 * 别人用上的名字还被它占着。所以别的分支只是接着改过这一行的，照样退，它们的改动在日志里，切过去照样重放。
 * 停在子分支上推送时，子分支自己后来写过的字段不动，只退其余的：那是用户眼前的内容。还没推完的改动写过的字段也一样。
 *
 * 退回只改业务表，变更日志里没有这一步，切换分支照日志原样重放。下面几种退了就接不上，只标记被拒，本机的行不动：
 *
 * - 当前分支的数据里没有这条改动。
 * - 远端没有这一行，被拒之后又有分支改过它：删掉的话，那几次改动就没有行可落，写的内容切过去、合并回来都看不到。
 *   上级已经被别人删掉的除外：它推不上去，留着又会让拉取这次删除时报错。
 * - 被拒之后，别的分支删掉或重建过它。
 */
import type { AiaoRxChange, SwitchVersionActions } from '@aiao/rx';

type Row = Readonly<Record<string, unknown>>;

/** 被拒的一行 */
export interface RejectedRow {
  /** 见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 这一轮被拒的变更，按变更号升序 */
  readonly refused: readonly AiaoRxChange[];
  /** 这一行上没撤销、没被拒的变更，哪条分支上的都有，按变更号升序 */
  readonly standing: readonly AiaoRxChange[];
  /** 其中还要再推的：远端没有收下，本机的值以它们为准 */
  readonly pending: ReadonlySet<number>;
  /** 远端现在的这一行，按属性名；没有时为 `undefined` */
  readonly remote: Row | undefined;
  /** 本机业务表里有没有这一行 */
  readonly isLocal: boolean;
  /** 被拒是因为它的上级已经不在远端，不是上级自己这一次也被拒 */
  readonly isOrphan: boolean;
}

/** 一条变更在不在当前分支的数据里 */
export type ChangeVisibility = (change: Pick<AiaoRxChange, 'id' | 'branchId'>) => boolean;

/** 一行怎么退 */
export type RowAlignment = { readonly kind: 'deletes' } | { readonly kind: 'updates' | 'inserts'; readonly patch: Row };

/**
 * 一行怎么退
 *
 * @param row - 见 {@link RejectedRow}
 * @param isInData - 见 {@link ChangeVisibility}
 * @returns 只标记、不动的，和两边都没有、不用动的，都是 `undefined`
 */
export function alignmentOf(
  { refused, standing, pending, remote, isLocal, isOrphan }: RejectedRow,
  isInData: ChangeVisibility
): RowAlignment | undefined {
  if (!refused.some(isInData)) return undefined;
  const [first] = refused;
  // 一行可以连着被拒几条，别的分支的改动可能夹在中间：从最早那条算起。同一条分支上后来收下的不算，远端已经是它的样子
  const later = standing.filter(
    ({ id, branchId }) => pending.has(id) || (id > first.id && branchId !== first.branchId)
  );
  if (later.some(({ type }) => type !== 'UPDATE')) return undefined;
  if (!remote) {
    const isEdited = isOrphan ? later.some(({ id }) => pending.has(id)) : later.length > 0;
    const isRemoved = isLocal && refused.at(-1)!.type !== 'DELETE' && !isEdited;
    return isRemoved ? { kind: 'deletes' } : undefined;
  }
  const own: Row = Object.assign({}, ...later.filter(isInData).map(({ patch }) => patch));
  if (!isLocal) return { kind: 'inserts', patch: { ...remote, ...own } };
  return { kind: 'updates', patch: Object.fromEntries(Object.entries(remote).filter(([field]) => !(field in own))) };
}

/** 把一行的对齐动作加进去 */
export const addAlignment = (actions: SwitchVersionActions, key: string, alignment: RowAlignment): void => {
  // 删除的前像由适配器在落库之前从本地行取得，不在这里伪造
  const patch = alignment.kind === 'deletes' ? null : alignment.patch;
  actions[alignment.kind].set(key, { patch, inversePatch: null });
};
