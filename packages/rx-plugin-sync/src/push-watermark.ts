/**
 * @fileoverview 推送从哪条变更之后挑起。
 *
 * @remarks
 * 挑变更与判断「这一行还有没有要推的」必须是同一条规则：判断得比挑的多，被拒的就会去等一条永远不会推的改动，每次推送都重发。
 */

/** 只挑比它大的变更；`null` 表示从头挑 */
export interface PushStart {
  /** 当前分支自己的变更 */
  readonly own: number | null;
  /** 祖先分支的变更 */
  readonly ancestors: number | null;
}

/**
 * 一个仓库在当前分支上推送时的起点
 *
 * @param own - 当前分支推到哪条变更；没推过为 `null`
 * @param ancestors - 各祖先分支推到哪条变更；没推过为 `null`
 *
 * @remarks
 * 有祖先没推过就都从头挑，否则取最小的。
 *
 * 当前分支自己没推过的，只有它自己的变更从头挑：它的改动可以比祖先推到的地方更早。祖先的仍从推到的地方挑起，
 * 前面那一段已经处理过，里面抵消掉的永远没有回执，从头挑就会再翻出来。
 *
 * @internal
 */
export function pushStartOf(own: number | null, ancestors: readonly (number | null)[]): PushStart {
  if (ancestors.includes(null)) return { own: null, ancestors: null };
  const pushed = [own, ...ancestors].filter(watermark => watermark !== null);
  const least = pushed.length === 0 ? null : Math.min(...pushed);
  return { own: own === null ? null : least, ancestors: least };
}
