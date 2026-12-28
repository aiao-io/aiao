/**
 * @fileoverview 删一列之前，应用自己的哪些触发器、视图要先让开（US-045），两种后端共用。
 *
 * 用没用到这一列看不全：抄整行、插行不写列名、把行放进变量或者拼进要执行的文本，列名都不出现；反过来，光有 `*` 又不等于
 * 用到。认漏了，删完列这张表就写不进去。所以不判断，提到就算，由应用自己先删掉、删完列再建回来。
 */

/** 标识符里能有的字；前后挨着它们的，是另一个更长的名字。 */
const WORD = String.raw`[\p{L}\p{N}_$]`;

/**
 * 语句里有没有提到这个名字；注释与文本里的也算。
 *
 * @param text - 触发器、它的函数或者视图的语句
 * @param name - 不带引号的名字；不分大小写
 * @param isMaybeCut - 名字存进库里时可能截短过：语句里写的还是全名，后面可以接着有
 *
 * @internal
 */
export const mentionsIdentifier = (text: string, name: string, isMaybeCut = false): boolean => {
  const escaped = name.replace(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
  const end = isMaybeCut ? '' : `(?!${WORD})`;
  // 名字里有引号的，语句里写成两个
  return new RegExp(`(?<!${WORD})${escaped}${end}`, 'iu').test(text.replace(/(["'`])\1/g, '$1'));
};

/**
 * 应用自己的触发器、视图挡着，删不了这一列的原因。
 *
 * @param objects - 是哪几个，前面写着是触发器还是视图
 *
 * @internal
 */
export const appObjectsReason = (objects: readonly string[]): string =>
  `blocked by the app's own ${objects.join(', ')}`;
