/**
 * @fileoverview 同步的一批落库：事务提交了就记进度，没写进持久存储也算提交。
 */

import { settleCommitted, type AiaoRxAdapterLocalBase, type TransactionExecutor } from '@aiao/rx';

/**
 * 是不是「写不进持久存储，写入被拒绝」：这次写没有执行，腾出空间之后要重做。
 *
 * @param error - 任意错误
 *
 * @remarks
 * PGlite 用 IndexedDB 存储、配额用满时抛这个码。插件不依赖适配器包，与 `DURABILITY_LOST` 一样按错误码认。
 *
 * @internal
 */
export const isStorageNotWritableError = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'STORAGE_NOT_WRITABLE';

/**
 * 在一个本地事务里落一批，提交之后把结果交给 `record`。
 *
 * @param localAdapter - 本地适配器
 * @param run - 事务体
 * @param record - 记下已提交的结果：计数、游标与撤销边界
 * @returns 事务体的结果
 * @throws 事务的错误原样抛出。`DURABILITY_LOST`（已提交、没写进持久存储）也照抛，抛之前已经交给 `record`
 *
 * @remarks
 * 只写 `const result = await transaction(...)` 再记账，没写进持久存储时会把这一批漏掉：行与游标都在库里，
 * 撤销边界却没推进，用户能撤销到合并之前。
 *
 * @internal
 */
export const commitAndRecord = async <T>(
  localAdapter: AiaoRxAdapterLocalBase,
  run: (executor: TransactionExecutor) => Promise<T>,
  record: (result: T) => void
): Promise<T> => {
  const results: T[] = [];
  const transaction = localAdapter.transaction(async executor => {
    const result = await run(executor);
    results.push(result);
    return result;
  });
  return settleCommitted(transaction, () => results.forEach(record));
};
