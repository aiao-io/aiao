/**
 * @fileoverview 经临时值写完一批之后，把变更日志折回「写之前 → 写之后」。
 *
 * 触发器照实记下每一步：同一行先记一条改成临时值、再记一条改成最终的值，被带动的下级也一样。临时值不是使用者写的，
 * 留在日志里会被推到服务端，别的设备分页拉取时看得到，从日志恢复记录时还会写成它。所以在同一个事务里，把这一批新增的条目
 * 按行合并。触发器关着时没有新增的条目，无事可做。
 */

import type { RowValues } from './current-rows.js';

/** 变更日志里的一条，只取合并要看的几列。 */
export interface LoggedRowChange {
  /** 日志的自增编号 */
  readonly id: number;
  /** `INSERT`、`UPDATE` 或 `DELETE` */
  readonly type: string;
  /** 是哪一行：命名空间、实体与主键拼成的文本，相同即同一行 */
  readonly row: string;
  /** 写之后的值，落库的形态 */
  readonly patch: RowValues | null;
  /** 写之前的值，落库的形态 */
  readonly inversePatch: RowValues | null;
}

/** 合并之后日志要怎么改。 */
export interface MergedRowChanges {
  /** 要删掉的条目 */
  readonly removed: readonly number[];
  /** 要改写两份补丁的条目 */
  readonly rewritten: readonly LoggedRowChange[];
}

/** 前一条改过的行，后一条又改或删了：写之前的值取最早的 */
const mergeInto = (earlier: LoggedRowChange, later: LoggedRowChange): LoggedRowChange => ({
  ...later,
  patch: later.type === 'DELETE' ? null : { ...earlier.patch, ...later.patch },
  inversePatch: { ...later.inversePatch, ...earlier.inversePatch }
});

/**
 * 把一批新增的变更日志按行合并。
 *
 * @param changes - 这一批新增的条目，按编号从小到大
 * @returns 要删掉与要改写的条目；没有哪一行记了两条时都为空
 *
 * @remarks
 * 合并到同一行最后的那一条：上级的在前、下级的在后，与写下去的次序一致。插入不参与合并：新插入的行写的就是最后的样子。
 *
 * 改来改去又回到原样的列照样留着，两份补丁里是同一个值。上级换了号、下级留在原来的号，这时号下面已经换了主人：
 * 撤销、推送或再切换分支时上级还要换一次，日志里没有这一列，下级就被带走了。
 */
export const mergeRowChanges = (changes: readonly LoggedRowChange[]): MergedRowChanges => {
  const removed: number[] = [];
  const merged = new Map<string, LoggedRowChange>();
  const rewritten = new Map<string, LoggedRowChange>();
  for (const change of changes) {
    const earlier = merged.get(change.row);
    if (earlier?.type !== 'UPDATE' || change.type === 'INSERT') {
      merged.set(change.row, change);
      continue;
    }
    const joined = mergeInto(earlier, change);
    removed.push(earlier.id);
    merged.set(change.row, joined);
    rewritten.set(change.row, joined);
  }
  return { removed, rewritten: [...rewritten.values()] };
};
