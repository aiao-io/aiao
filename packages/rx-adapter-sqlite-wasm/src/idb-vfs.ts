/**
 * @fileoverview `idb` 档的 VFS：`IDBBatchAtomicVFS` 换上 {@link IdbVfsLocks} 的跨连接锁（US-249）
 *
 * `IDBBatchAtomicVFS` 自己的锁逻辑来自 wa-sqlite 的 `WebLocksMixin`，写在私有方法里，子类换不掉；
 * 它的 `jLock` 还要在取到共享锁后刷新 IndexedDB 里的元数据，所以也不能整段跳过。做法：
 * 让它的锁名带上本实例独占的随机后缀、等待不设上限，这些锁不跨连接相争，等于空转；
 * 跨连接的互斥由本类先行完成，锁名与 wa-sqlite 相同。
 *
 * 异步的 `j*` 方法不能拒绝：wa-sqlite 的 `handleAsync` 只接 `then`，拒绝之后这次 SQLite 调用永远不返回，
 * 连接挂住、跨连接的锁也一直占着。出错一律记进 `lastError`，交回错误码。
 */

import type { FacadeVFS } from '@subframe7536/sqlite-wasm';
import { IDBBatchAtomicVFS } from '@subframe7536/sqlite-wasm/idb';
import { IdbVfsLocks, SQLITE_OK, type IdbLockPolicy } from './idb-vfs-locks.js';

const SQLITE_FCNTL_PRAGMA = 14;
const SQLITE_IOERR_UNLOCK = 2058;
const SQLITE_IOERR_CHECKRESERVEDLOCK = 3594;
const SQLITE_IOERR_LOCK = 3850;

/** `useIdbStorage` 交给 VFS 构造函数的选项。 */
export interface IdbVfsOptions {
  /** IndexedDB 库名 */
  readonly idbName?: string;
  /** 锁策略，默认 `shared+hint` */
  readonly lockPolicy?: IdbLockPolicy;
  /** 每次锁等待的上限（毫秒），默认 `Infinity` */
  readonly lockTimeout?: number;
}

interface IdbVfsInstance extends FacadeVFS {
  lastError: unknown;
}

type IdbVfsConstructor = new (name: string, module: unknown, options: IdbVfsOptions) => IdbVfsInstance;

/** `@subframe7536/sqlite-wasm/idb` 的类型只声明了 `create`，运行时它就是 `IDBBatchAtomicVFS` 类本身。 */
const IdbBatchAtomicVfs = IDBBatchAtomicVFS as unknown as IdbVfsConstructor;

/** 本实例独占的锁名后缀：Web Lock 跨标签页共享，后缀要全局唯一，否则父类的空转锁会在标签页之间相争。 */
const privateSuffix = (): string =>
  `##rx-private-${Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('')}`;

/** `pArg` 指向 `[错误消息, 名称, 值]` 三个 C 字符串指针，取第二个。 */
function pragmaName(pArg: DataView): string {
  const pointer = pArg.getUint32(4, true);
  if (!pointer) return '';
  const bytes = new Uint8Array(pArg.buffer, pointer);
  return new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0))).toLowerCase();
}

/**
 * `idb` 档的 VFS。锁的协议与锁名同 wa-sqlite，差别见 {@link IdbVfsLocks}。
 *
 * @remarks
 * 交给 `initSQLiteCore` 的 `vfsFn` 用 {@link AiaoRxIdbVfs.create}。
 */
export class AiaoRxIdbVfs extends IdbBatchAtomicVfs {
  readonly #innerSuffix = privateSuffix();
  readonly #locks: IdbVfsLocks;

  /**
   * @param name - VFS 名
   * @param module - wa-sqlite 的 Emscripten 模块
   * @param options - `useIdbStorage` 给出的选项
   */
  constructor(name: string, module: unknown, options: IdbVfsOptions = {}) {
    super(name, module, { ...options, lockPolicy: 'exclusive', lockTimeout: Infinity });
    this.#locks = new IdbVfsLocks({
      policy: options.lockPolicy ?? 'shared+hint',
      timeout: options.lockTimeout ?? Infinity,
      locks: navigator.locks
    });
  }

  /**
   * 建出 VFS 并等 IndexedDB 打开。
   *
   * @param name - VFS 名
   * @param module - wa-sqlite 的 Emscripten 模块
   * @param options - `useIdbStorage` 给出的选项
   * @returns 可以注册的 VFS
   */
  static async create(name: string, module: unknown, options: IdbVfsOptions = {}): Promise<AiaoRxIdbVfs> {
    const vfs = new AiaoRxIdbVfs(name, module, options);
    await vfs.isReady();
    return vfs;
  }

  /** 父类锁逻辑用的文件名：带本实例独占的后缀。 */
  override getFilename(fileId: number): string {
    return `${this.#sharedName(fileId)}${this.#innerSuffix}`;
  }

  /** 先拿跨连接的锁，再让父类加锁、刷新 IndexedDB 元数据；任一步没成，跨连接的锁退回原级别。 */
  override async jLock(fileId: number, lockType: number): Promise<number> {
    const previous = this.#locks.level(fileId);
    const result = await this.#lockBoth(fileId, lockType);
    if (result !== SQLITE_OK) await this.#unlock(fileId, previous);
    return result;
  }

  /** 父类先把改动同步进 IndexedDB，再放跨连接的锁；父类出错时锁照样放。 */
  override async jUnlock(fileId: number, lockType: number): Promise<number> {
    const result = await this.#unlockParent(fileId, lockType);
    const released = await this.#unlock(fileId, lockType);
    return result === SQLITE_OK ? released : result;
  }

  override async jCheckReservedLock(fileId: number, pResOut: DataView): Promise<number> {
    try {
      const reserved = await this.#locks.checkReserved(fileId, this.#sharedName(fileId));
      pResOut.setInt32(0, reserved ? 1 : 0, true);
      return SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return SQLITE_IOERR_CHECKRESERVEDLOCK;
    }
  }

  override jFileControl(fileId: number, op: number, pArg: DataView): number | Promise<number> {
    if (op === SQLITE_FCNTL_PRAGMA && pragmaName(pArg) === 'write_hint') {
      this.#locks.hint(fileId, this.#sharedName(fileId));
    }
    return super.jFileControl(fileId, op, pArg);
  }

  override async jClose(fileId: number): Promise<number> {
    try {
      return await super.jClose(fileId);
    } finally {
      this.#locks.forget(fileId);
    }
  }

  /** 跨连接共用的文件名，即父类原本的 `getFilename`。 */
  #sharedName(fileId: number): string {
    return super.getFilename(fileId);
  }

  /** 跨连接的锁与父类的加锁；出错记下原因，交回 `SQLITE_IOERR_LOCK`。 */
  async #lockBoth(fileId: number, lockType: number): Promise<number> {
    try {
      const result = await this.#locks.lock(fileId, this.#sharedName(fileId), lockType);
      return result === SQLITE_OK ? await super.jLock(fileId, lockType) : result;
    } catch (error) {
      this.lastError = error;
      return SQLITE_IOERR_LOCK;
    }
  }

  /** 父类解锁，降到 NONE 时先把改动同步进 IndexedDB；出错记下原因，交回 `SQLITE_IOERR_UNLOCK`。 */
  async #unlockParent(fileId: number, lockType: number): Promise<number> {
    try {
      return await super.jUnlock(fileId, lockType);
    } catch (error) {
      this.lastError = error;
      return SQLITE_IOERR_UNLOCK;
    }
  }

  /** 放跨连接的锁；降回共享态没能重新拿到访问锁时记下原因，交回 `SQLITE_IOERR_UNLOCK`。 */
  async #unlock(fileId: number, lockType: number): Promise<number> {
    try {
      await this.#locks.unlock(fileId, lockType);
      return SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return SQLITE_IOERR_UNLOCK;
    }
  }
}
