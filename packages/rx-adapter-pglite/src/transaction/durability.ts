/**
 * @fileoverview IndexedDB 存储上「提交」与「落盘」是两步，中间那一步失败时的错误口径与收尾。
 */

import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';

const DURABILITY_LOST = 'DURABILITY_LOST';
const STORAGE_NOT_WRITABLE = 'STORAGE_NOT_WRITABLE';

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/**
 * 写入已经提交在内存库里，但没写进 IndexedDB。
 *
 * @param message - 错误描述
 * @param error - 落盘的原始错误
 * @returns `DURABILITY_LOST`：调用方不该重做这次写入
 */
export const durabilityLost = (message: string, error: unknown): AiaoRxAdapterPGliteError =>
  new AiaoRxAdapterPGliteError(message, DURABILITY_LOST, toError(error));

/**
 * 之前的提交还写不进 IndexedDB，这一次的事务没有开始。
 *
 * @param error - 落盘的原始错误
 * @returns `STORAGE_NOT_WRITABLE`：腾出空间之后由调用方重做
 */
export const storageNotWritable = (error: unknown): AiaoRxAdapterPGliteError =>
  new AiaoRxAdapterPGliteError(
    'PGlite did not run this operation: earlier commits still cannot be written to IndexedDB. Retry after freeing storage space',
    STORAGE_NOT_WRITABLE,
    toError(error)
  );

/**
 * @param error - 任意错误
 * @returns 是否「已经提交、没写进 IndexedDB」
 */
export const isDurabilityLost = (error: unknown): boolean =>
  error instanceof AiaoRxAdapterPGliteError && error.code === DURABILITY_LOST;

/**
 * 等一笔事务，提交了就收尾；落盘失败也算提交了，收尾之后再把错误抛出去。
 *
 * @param transaction - 适配器开出的事务
 * @param settle - 提交之后要补的缓存刷新与事件
 * @throws 事务自己的错误；回滚的事务不收尾
 *
 * @remarks
 * 只写 `await transaction` 再收尾，落盘失败时会把收尾跳过：行已经在库里，缓存与活查询却停在旧值。
 */
export const settleCommitted = async (
  transaction: Promise<unknown>,
  settle: () => void | Promise<void>
): Promise<void> => {
  let lost: unknown;
  try {
    await transaction;
  } catch (error) {
    if (!isDurabilityLost(error)) throw error;
    lost = error;
  }
  await settle();
  if (lost) throw lost;
};
