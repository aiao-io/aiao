/**
 * @fileoverview 让一个 IndexedDB 库像配额用满那样写不进去。
 */
import { vi } from 'vitest';

/** 一个库在 IndexedDB 里的位置 */
export interface StoredDatabase {
  /** IndexedDB 里的库名（`pgliteIdbDatabaseName(dbName)`） */
  readonly storage: string;
}

/**
 * 从此刻起，这个库的写入一律失败：整个写事务中止，抛浏览器配额用满时的错误。别的库照常写。
 *
 * @returns `restore()` 恢复写入
 */
export const exhaustQuota = ({ storage }: StoredDatabase): { restore(): void } => {
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    if (this.transaction.db.name !== storage) return put.call(this, value, key);
    this.transaction.abort();
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
  return { restore: () => spy.mockRestore() };
};
