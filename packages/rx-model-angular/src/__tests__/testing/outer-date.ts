/**
 * @fileoverview PGlite 用例的日期判定。
 *
 * Angular 包的用例跑在独立的 VM 上下文里，structuredClone 来自外层：它复制出的日期不是这里的 Date 的实例，PGlite 会拒收。
 * 浏览器里两者同源，没有这回事，所以按内部标签认日期。
 *
 * @internal 仅测试使用，不随库发布。
 */

/** 让 `instanceof Date` 也认外层上下文的日期。几个用例文件共用一个上下文，重复调用只生效一次。 */
export const acceptOuterDates = (): void => {
  if (Object.hasOwn(Date, Symbol.hasInstance)) return;
  Object.defineProperty(Date, Symbol.hasInstance, {
    value: (value: unknown) => Object.prototype.toString.call(value) === '[object Date]'
  });
};
