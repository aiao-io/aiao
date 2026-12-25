/**
 * @fileoverview 锁被别的连接占着（`SQLITE_BUSY`）时的退避：写事务序幕、`COMMIT` 与开库共用一组（US-241、US-249）。
 */

import { sleep } from '@aiao/utils';
import type { AiaoRxAdapterDesktopErrorCode } from './desktop/desktop-error.js';
import type { SqliteClientLike } from './sqlite-core.types.js';

/**
 * 撞上锁时的退避（毫秒）：同一个库文件的另一条连接（浏览器里另一个标签页）占着锁时，`idb` 等 VFS 等过上限就报
 * `database is locked`、不排队。
 *
 * @remarks
 * 写事务序幕在事务体之前，一行没写，回滚之后重来是安全的；全部用完、或者到了 {@link BUSY_RETRY_DEADLINE_MS} 仍拿不到锁时照原错误失败。
 * `COMMIT` 用同一份退避，但不回滚、只重发 `COMMIT`：此刻事务仍开着。开库途中的语句见 {@link retryWhileSqliteBusy}。
 */
export const PRELUDE_BUSY_BACKOFF_MS = [25, 50, 100, 200, 400, 800, 1200] as const;

/**
 * 一次撞锁重试从头到尾的总时限（毫秒），每次尝试自己等锁的时间也算在内。
 *
 * @remarks
 * 只数退避次数不够：桌面宿主每次先等 5 秒才报忙，8 次叠起来要四十多秒。取值卡在两头之间：
 *
 * - 大于主线程 `idb` 用满 8 次的约 4.8 秒，还要给主线程卡顿留余量；大于 wa-sqlite 单次等锁的 5 秒，锁在它放弃之后放开仍要再试一次（US-249）
 * - 小于桌面宿主等满两遍的 10 秒：宿主按自己的预算等满 5 秒，这边就报忙（US-207、US-210）
 */
export const BUSY_RETRY_DEADLINE_MS = 8_000;

/** 桌面宿主报忙的错误码；主入口不带桌面协议的代码，只借类型 */
const HOST_BUSY_CODE: AiaoRxAdapterDesktopErrorCode = 'database_busy';

/** 是不是桌面宿主报的忙：它在自己那头已经按预算等过锁，再发一次多半又等同样久 */
const isHostBusy = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === HOST_BUSY_CODE;

/**
 * 是不是锁被别的连接占着（SQLite 的 `SQLITE_BUSY`）。
 *
 * @param error - 执行 SQL 抛出的错误
 * @returns 消息里带 SQLite 的忙错误时为 `true`
 */
export const isSqliteBusy = (error: unknown): boolean =>
  /database is locked|SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error));

/**
 * 一次撞锁重试的计时：每次尝试之前 {@link SqliteBusyBackoff.begin}，撞忙之后问 {@link SqliteBusyBackoff.next} 还等不等。
 *
 * @remarks
 * 桌面宿主的下一次尝试按「和这次等得一样久」估，装不进总时限就不发，免得宿主从头再等一遍。
 * 页面里的 VFS 不这样估：一次等得久可能是主线程自己卡住了，锁并没有人占，再试一次马上就成（US-249）。
 */
export class SqliteBusyBackoff {
  readonly #deadline = performance.now() + BUSY_RETRY_DEADLINE_MS;
  #attempt = 0;
  #attemptStartedAt = 0;

  /** 开始一次尝试。 */
  begin(): void {
    this.#attemptStartedAt = performance.now();
  }

  /**
   * 这次尝试撞忙之后还等不等。
   *
   * @param error - 这次尝试报的忙错误
   * @returns 再等多少毫秒重来；退避用尽或装不进总时限时为 `undefined`
   */
  next(error: unknown): number | undefined {
    const delay = PRELUDE_BUSY_BACKOFF_MS[this.#attempt++];
    if (delay === undefined) return undefined;
    const now = performance.now();
    const hostWait = isHostBusy(error) ? now - this.#attemptStartedAt : 0;
    return now + delay + hostWait > this.#deadline ? undefined : delay;
  }
}

/**
 * 跑一步 SQL，撞上别的连接占着的锁就按 {@link PRELUDE_BUSY_BACKOFF_MS} 退避、原样重来。
 *
 * @param run - 要跑的一步；撞锁那次必须什么都没留下，重来才安全：事务之外的只读语句、开事务的语句、连接级 PRAGMA、`COMMIT`
 * @returns `run` 的结果
 * @throws 退避用尽或到了 {@link BUSY_RETRY_DEADLINE_MS} 时抛最后一次的忙错误；不是忙的错误当场原样抛出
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
  const backoff = new SqliteBusyBackoff();
  for (;;) {
    backoff.begin();
    try {
      return await run();
    } catch (error) {
      const delay = isSqliteBusy(error) ? backoff.next(error) : undefined;
      if (delay === undefined) throw error;
      await sleep(delay);
    }
  }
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
