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
 *
 * 存储配额（US-537 AC#9）：父类的 IndexedDB 事务中止时只抛「transaction aborted」，丢掉了事务上的 `QuotaExceededError`，
 * 同步失败交回的是 `SQLITE_IOERR` 一族，上层分不出「空间不足」。本类在父类打开 IndexedDB 时截住那个库对象，
 * 听冒泡上来的事务 `abort`，记下配额错误；父类交回 IO 错误而原因是配额时改交 `SQLITE_FULL`（「database or disk is full」）。
 */

import type { FacadeVFS } from '@subframe7536/sqlite-wasm';
import { IDBBatchAtomicVFS } from '@subframe7536/sqlite-wasm/idb';
import { IdbVfsLocks, SQLITE_OK, type IdbLockPolicy } from './idb-vfs-locks.js';

const SQLITE_FCNTL_PRAGMA = 14;
const SQLITE_IOERR = 10;
const SQLITE_FULL = 13;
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

/** 结果码是不是 `SQLITE_IOERR` 一族（含扩展码） */
const isIoError = (result: number): boolean => (result & 0xff) === SQLITE_IOERR;

/** `abort` 事件里事务带的原因 */
const abortError = (event: Event): DOMException | null =>
  (event.target as Partial<IDBTransaction> | null)?.error ?? null;

/** 构造期间父类打开 IndexedDB 的请求：`super()` 实参求值时装一次性的拦截，父类同步调用 `indexedDB.open` 时取走 */
let capturedOpen: IDBOpenDBRequest | undefined;

/**
 * 截住紧接着的那一次 `indexedDB.open`，原样转交、只记下请求
 *
 * @param options - 原样交回，好放进 `super()` 的实参
 */
function captureNextOpen<T>(options: T): T {
  const factory = globalThis.indexedDB;
  const open = factory.open.bind(factory);
  factory.open = (...args: Parameters<IDBFactory['open']>) => {
    factory.open = open;
    capturedOpen = open(...args);
    return capturedOpen;
  };
  return options;
}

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
  /** 最近一次因配额中止的事务的原因，换算一次就清掉 */
  #quotaError: DOMException | null = null;

  /**
   * @param name - VFS 名
   * @param module - wa-sqlite 的 Emscripten 模块
   * @param options - `useIdbStorage` 给出的选项
   */
  constructor(name: string, module: unknown, options: IdbVfsOptions = {}) {
    super(name, module, captureNextOpen({ ...options, lockPolicy: 'exclusive', lockTimeout: Infinity }));
    this.#watchQuota(capturedOpen);
    capturedOpen = undefined;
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
    const result = this.#full(await this.#unlockParent(fileId, lockType));
    const released = await this.#unlock(fileId, lockType);
    return result === SQLITE_OK ? released : result;
  }

  /** 同步进 IndexedDB；事务因配额中止时交回 `SQLITE_FULL`。 */
  override async jSync(fileId: number, flags: number): Promise<number> {
    return this.#full(await super.jSync(fileId, flags));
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
    const result = super.jFileControl(fileId, op, pArg);
    return typeof result === 'number' ? this.#full(result) : result.then(code => this.#full(code));
  }

  override async jClose(fileId: number): Promise<number> {
    try {
      return await super.jClose(fileId);
    } finally {
      this.#locks.forget(fileId);
    }
  }

  /**
   * 在父类那个 IndexedDB 库上听事务的 `abort`（捕获阶段），记下配额错误
   *
   * @param request - 父类打开库的请求；测试替身没走 `indexedDB.open` 时没有
   */
  #watchQuota(request: IDBOpenDBRequest | undefined): void {
    request?.addEventListener('success', () => {
      // 捕获阶段：父类挂在事务本身上的 abort 监听一 reject，错误码可能在冒泡到库之前就交回去了
      request.result.addEventListener(
        'abort',
        event => {
          const error = abortError(event);
          if (error?.name === 'QuotaExceededError') this.#quotaError = error;
        },
        { capture: true }
      );
    });
  }

  /** 父类交回 IO 错误、而最近一次中止的原因是配额时，换成 `SQLITE_FULL`，原因记进 `lastError`。 */
  #full(result: number): number {
    if (!isIoError(result) || this.#quotaError === null) return result;
    this.lastError = this.#quotaError;
    this.#quotaError = null;
    return SQLITE_FULL;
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
