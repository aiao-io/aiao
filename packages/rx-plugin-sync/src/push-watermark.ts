/**
 * @fileoverview 推送从哪条变更之后挑起。
 *
 * @remarks
 * 挑变更与判断「这一行还有没有要推的」必须是同一条规则：判断得比挑的多，被拒的就会去等一条永远不会推的改动，每次推送都重发。
 */

/**
 * 一个仓库在当前分支上推送时的起点
 *
 * @param own - 当前分支推到哪条变更；没推过为 `null`
 * @param ancestors - 各祖先分支推到哪条变更；没推过为 `null`
 * @returns 只挑比它大的变更；`null` 表示从头挑
 *
 * @remarks
 * 有祖先没推过就从头挑，否则取最小的。当前分支自己没推过的，从祖先推到的地方挑起，它更早的改动因此挑不到。
 *
 * @internal
 */
export function pushStartOf(own: number | null, ancestors: readonly (number | null)[]): number | null {
  if (ancestors.includes(null)) return null;
  const pushed = [own, ...ancestors].filter(watermark => watermark !== null);
  return pushed.length === 0 ? null : Math.min(...pushed);
}
