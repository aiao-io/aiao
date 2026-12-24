/**
 * @fileoverview 「已经提交、没写进持久存储」这一种失败的错误码与收尾。
 *
 * @remarks
 * 多数后端提交即落盘。提交与落盘分两步的后端（PGlite 的 IndexedDB 存储）在第二步失败时，事务已经成立、
 * 重做就是写两遍，而错误还得让调用方知道。提交之后要补记账的代码都经这里判断，不各写一份。
 */

/**
 * 错误码：写入已经提交、之后的读都看得见，但还没写进持久存储，现在刷新或关掉页面会丢。
 *
 * @remarks
 * 适配器的 `transaction()`、`switchBranch()` 与各写入口抛它时**没有回滚**，调用方不该重做。
 * 核心不依赖任何适配器包，所以只约定错误码，不约定错误类。
 */
export const DURABILITY_LOST_ERROR_CODE = 'DURABILITY_LOST';

/**
 * 判断一个错误是不是「已经提交、没写进持久存储」。
 *
 * @param error - 任意错误
 * @returns `code` 是 {@link DURABILITY_LOST_ERROR_CODE} 的 `Error` 为 `true`
 *
 * @remarks
 * 只看错误本身，不顺着 `cause` 找：外层把它包起来，说的就是另一件事了。
 *
 * @example
 * ```ts
 * try {
 *   await rx.versionManager.switchBranch('feature');
 * } catch (error) {
 *   if (!isDurabilityLostError(error)) throw error;
 *   // 已经切过去了：不要再切一次，提示用户腾出存储空间
 * }
 * ```
 */
export const isDurabilityLostError = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === DURABILITY_LOST_ERROR_CODE;

/**
 * 等一笔事务，提交了就收尾；没写进持久存储也算提交了，收尾之后再把错误原样抛出。
 *
 * @param transaction - 适配器开出的事务
 * @param settle - 提交之后要补的记账：缓存、内存视图与事件
 * @returns 事务的结果
 * @throws 事务自己的错误，回滚的事务不收尾；提交且落盘之后，收尾抛的错误也会抛出
 *
 * @remarks
 * 只写 `await transaction` 再收尾，没写进持久存储时会把收尾跳过：行已经在库里，内存视图却停在旧值。
 *
 * 没写进持久存储、收尾又抛错时，抛的仍是前者，收尾的错误打到控制台：调用方靠错误码知道不该重做，这个码不能丢。
 *
 * @internal
 */
export const settleCommitted = async <T>(transaction: Promise<T>, settle: () => void | Promise<void>): Promise<T> => {
  try {
    await transaction;
  } catch (error) {
    if (!isDurabilityLostError(error)) throw error;
    await Promise.resolve()
      .then(settle)
      .catch((settleError: unknown) => console.error('[settleCommitted] 已提交但没落盘，收尾又失败:', settleError));
    throw error;
  }
  await settle();
  return transaction;
};
