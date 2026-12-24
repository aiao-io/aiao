/**
 * @fileoverview IndexedDB 存储上「提交」与「落盘」是两步，中间那一步失败时的错误口径；收尾用核心的 `settleCommitted`。
 */

import { DURABILITY_LOST_ERROR_CODE } from '@aiao/rx';
import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';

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
  new AiaoRxAdapterPGliteError(message, DURABILITY_LOST_ERROR_CODE, toError(error));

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
