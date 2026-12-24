/**
 * @fileoverview 锁被别的连接占着（`SQLITE_BUSY`）时的退避：写事务序幕、`COMMIT` 与开库共用一组（US-241、US-249）。
 */

import { sleep } from '@aiao/utils';
import type { SqliteClientLike } from './sqlite-core.types.js';

/**
 * 撞上锁时的退避（毫秒）：同一个库文件的另一条连接（浏览器里另一个标签页）占着锁时，`idb` 等 VFS 等过上限就报
 * `database is locked`、不排队。
 *
 * @remarks
 * 写事务序幕在事务体之前，一行没写，回滚之后重来是安全的；全部用完仍拿不到锁时照原错误失败。
 * `COMMIT` 用同一份退避，但不回滚、只重发 `COMMIT`：此刻事务仍开着。开库途中的语句见 {@link retryWhileSqliteBusy}。
 */
export const PRELUDE_BUSY_BACKOFF_MS = [25, 50, 100, 200, 400, 800, 1200] as const;

/**
 * 是不是锁被别的连接占着（SQLite 的 `SQLITE_BUSY`）。
 *
 * @param error - 执行 SQL 抛出的错误
 * @returns 消息里带 SQLite 的忙错误时为 `true`
 */
export const isSqliteBusy = (error: unknown): boolean =>
  /database is locked|SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error));

/**
 * 跑一步 SQL，撞上别的连接占着的锁就按 {@link PRELUDE_BUSY_BACKOFF_MS} 退避、原样重来。
 *
 * @param run - 要跑的一步；撞锁那次必须什么都没留下，重来才安全：事务之外的只读语句、开事务的语句、连接级 PRAGMA、`COMMIT`
 * @returns `run` 的结果
 * @throws 退避用尽时抛最后一次的忙错误；不是忙的错误当场原样抛出
 *
 * @remarks
 * 开库途中用它（US-249）：连接上的 PRAGMA、恢复标记、旧名目录、表在不在，以及系统迁移开事务。
 * 要包在最里层的 `execute` 上——外层可能把忙错误包成别的类型，消息里就认不出来了。
 *
 * @example
 * ```typescript
 * await retryWhileSqliteBusy(() => client.execute('SELECT name FROM sqlite_master'));
 * ```
 */
export const retryWhileSqliteBusy = async <T>(run: () => Promise<T>): Promise<T> => {
  for (const delay of PRELUDE_BUSY_BACKOFF_MS) {
    try {
      return await run();
    } catch (error) {
      if (!isSqliteBusy(error)) throw error;
      await sleep(delay);
    }
  }
  return run();
};

/**
 * 开库途中发只读语句用的执行器：每条语句撞上锁都退避重来。
 *
 * @param client - 当前客户端
 * @returns 只有 `execute` 的执行器；只能发只读语句
 */
export const openingReader = (client: Pick<SqliteClientLike, 'execute'>): Pick<SqliteClientLike, 'execute'> => ({
  execute: (sql, bindings) => retryWhileSqliteBusy(() => client.execute(sql, bindings))
});
