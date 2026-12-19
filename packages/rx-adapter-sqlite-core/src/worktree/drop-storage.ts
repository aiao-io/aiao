/**
 * @fileoverview SQLite 系 `dropStorage()` 共用的删存储工具（US-042，最早为只读检出位回收快照库加入，US-313），
 * 以及 `inspectStorage()` 不建库地判断存储在不在（US-243）。
 *
 * @remarks
 * 各后端只决定「这个库落在哪」（IndexedDB 库名、OPFS 文件名），删的动作与判断在这里写一次：
 * 被别的连接挡住要报错而不是一直等，OPFS 的同步访问句柄在 Worker 退出后还会占一会儿，要按退避重试。
 */

import { OPFS_OPEN_RETRY_DELAYS_MS } from '../opfs-open-retry.js';
import { AiaoRxAdapterSqliteError } from '../sqlite-core.utils.js';

/** 退避时长（毫秒），与 OPFS 打开重试同一组：句柄通常在百毫秒内放开。 */
const OPFS_REMOVE_RETRY_DELAYS_MS = OPFS_OPEN_RETRY_DELAYS_MS;

/** 删 IndexedDB 库时被别的连接挡住多久就放弃。 */
const IDB_BLOCKED_GRACE_MS = 3000;

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 删一个 IndexedDB 库；库不存在时什么都不做。
 *
 * @param name - IndexedDB 库名
 * @throws {@link AiaoRxAdapterSqliteError} 库被别的连接挡住超过宽限期；或删除本身失败
 */
export const deleteIndexedDatabase = (name: string): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(
        new AiaoRxAdapterSqliteError(`IndexedDB database "${name}" could not be deleted`, { cause: request.error })
      );
    };
    request.onblocked = () => {
      timer = setTimeout(
        () => reject(new AiaoRxAdapterSqliteError(`IndexedDB database "${name}" is still open elsewhere`)),
        IDB_BLOCKED_GRACE_MS
      );
    };
  });

const isDomError = (error: unknown, ...names: readonly string[]): boolean =>
  error instanceof DOMException && names.includes(error.name);

/**
 * 删 OPFS 根目录下的一组文件；不存在的跳过。
 *
 * @param names - 文件名（库文件与它的日志旁文件）
 * @throws {@link AiaoRxAdapterSqliteError} 重试用尽仍被占用；原错误挂在 `cause` 上
 *
 * @remarks
 * 断开之后同步访问句柄要等 VFS 关文件、或持有它的 Worker 退出才放开，这中间 `removeEntry` 报
 * `NoModificationAllowedError`（Chromium 在部分版本报 `InvalidModificationError`），按退避重试。
 */
export const removeOpfsFiles = async (names: readonly string[]): Promise<void> => {
  const root = await navigator.storage.getDirectory();
  for (const name of names) {
    for (let attempt = 0; ; attempt++) {
      try {
        await root.removeEntry(name);
        break;
      } catch (error) {
        if (isDomError(error, 'NotFoundError')) break;
        const busy = isDomError(error, 'NoModificationAllowedError', 'InvalidModificationError');
        if (!busy) throw error;
        if (attempt >= OPFS_REMOVE_RETRY_DELAYS_MS.length) {
          throw new AiaoRxAdapterSqliteError(`OPFS file "${name}" is still held by another context`, { cause: error });
        }
        await wait(OPFS_REMOVE_RETRY_DELAYS_MS[attempt]);
      }
    }
  }
};

/**
 * 一个 IndexedDB 库在不在；判断本身不建库（US-243）。
 *
 * @param name - IndexedDB 库名
 * @returns 库在时为 `true`
 *
 * @remarks
 * 不带版本号打开一个不存在的库会先触发 `upgradeneeded`，在那里中止升级事务，库就不会被建出来。
 * 库在时只开一条连接马上关掉，不碰里面的对象仓库，别的上下文的读写不受影响。
 */
export const indexedDatabaseExists = (name: string): Promise<boolean> =>
  new Promise<boolean>((resolve, reject) => {
    let absent = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      request.result.close();
      resolve(true);
    };
    request.onerror = () => (absent ? resolve(false) : reject(request.error));
  });

/**
 * OPFS 根目录下的一个文件在不在；判断本身不建文件（US-243）。
 *
 * @param name - 文件名
 * @returns 文件在时为 `true`
 */
export const opfsFileExists = async (name: string): Promise<boolean> => {
  const root = await navigator.storage.getDirectory();
  try {
    await root.getFileHandle(name);
    return true;
  } catch (error) {
    if (isDomError(error, 'NotFoundError')) return false;
    throw error;
  }
};
