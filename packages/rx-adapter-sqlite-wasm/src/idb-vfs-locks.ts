/**
 * @fileoverview `idb` VFS 跨连接锁协议（US-249）
 *
 * 协议、锁名与 wa-sqlite 的 `WebLocksMixin` 相同，新旧代码的连接照样互斥。改了两处：
 * - 等待超时之后才批下的锁当场放掉。上游超时只交回「没拿到」，迟到的锁照样记账、一直占着；
 *   主线程卡过等待上限时，这把锁挡住同库所有连接、也挡住自己之后的提交。
 * - 每一步取锁都看结果。上游开读时不看访问锁拿没拿到，没拿到也进入共享态，升保留锁时调用空的放锁函数，报 `disk I/O error`。
 */

/** SQLite 结果码：成功。 */
export const SQLITE_OK = 0;
/** SQLite 结果码：锁被占，调用方可以重试。 */
export const SQLITE_BUSY = 5;

const LOCK_NONE = 0;
const LOCK_SHARED = 1;
const LOCK_RESERVED = 2;
const LOCK_EXCLUSIVE = 4;

const SHARED: LockOptions = { mode: 'shared' };
const EXCLUSIVE: LockOptions = { mode: 'exclusive' };
const POLL_SHARED: LockOptions = { ifAvailable: true, mode: 'shared' };
const POLL_EXCLUSIVE: LockOptions = { ifAvailable: true, mode: 'exclusive' };

/** 锁策略，与 `idbLockPolicy` 同义。 */
export type IdbLockPolicy = 'exclusive' | 'shared' | 'shared+hint';

/** 取锁用到的 `LockManager` 子集。 */
export interface IdbLockManager {
  request(name: string, options: LockOptions, callback: (lock: Lock | null) => unknown): Promise<unknown>;
}

/** {@link IdbVfsLocks} 的选项。 */
export interface IdbVfsLocksOptions {
  /** 锁策略 */
  readonly policy: IdbLockPolicy;
  /** 每次等待的上限（毫秒）；`Infinity` 表示一直等 */
  readonly timeout: number;
  /** 取锁的 `LockManager`，浏览器里是 `navigator.locks` */
  readonly locks: IdbLockManager;
}

type Release = () => void;
type LockKind = 'gate' | 'access' | 'reserved' | 'hint';

interface FileLocks {
  readonly baseName: string;
  type: number;
  writeHint: boolean;
  held: Partial<Record<LockKind, Release>>;
}

const isAbortError = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

/**
 * 请求一把锁：等待上限内批下就交回放锁函数，超时或轮询没拿到交回 `undefined`。
 *
 * @remarks
 * 超时之后才批下的锁，回调直接返回，锁当场放开，不交给调用方。
 */
function acquire(
  locks: IdbLockManager,
  name: string,
  options: LockOptions,
  timeout: number
): Promise<Release | undefined> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = options.ifAvailable || timeout === Infinity ? undefined : new AbortController();
    const finish = (release: Release | undefined) => {
      settled = true;
      clearTimeout(timer);
      resolve(release);
    };
    const timer =
      controller &&
      setTimeout(() => {
        if (settled) return;
        finish(undefined);
        controller.abort();
      }, timeout);
    const callback = (lock: Lock | null) => {
      if (settled) return undefined;
      if (!lock) return finish(undefined);
      return new Promise<void>(release => finish(release));
    };
    locks.request(name, controller ? { ...options, signal: controller.signal } : options, callback).catch(error => {
      if (isAbortError(error)) return;
      if (settled) throw error;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}

/**
 * 一个 VFS 实例上各文件的锁状态与升降级。
 *
 * @remarks
 * 锁级别沿用 SQLite：NONE → SHARED → RESERVED → EXCLUSIVE。每个文件用四把 Web Lock：
 * `gate`（进入共享态的闸门）、`access`（读写访问）、`reserved`（写意向）、`hint`（写提示，`shared+hint` 策略下写者在起点排队）。
 * 锁名 `lock##<文件>##<锁>` 与 wa-sqlite 相同。
 */
export class IdbVfsLocks {
  readonly #options: IdbVfsLocksOptions;
  readonly #files = new Map<number, FileLocks>();

  /**
   * @param options - 锁策略、等待上限与 `LockManager`
   */
  constructor(options: IdbVfsLocksOptions) {
    this.#options = options;
  }

  /**
   * 记下这个文件的下一个事务要写（`PRAGMA write_hint`）；只有 `shared+hint` 策略用得上。
   *
   * @param fileId - SQLite 的文件句柄
   * @param baseName - 跨连接共用的文件名
   */
  hint(fileId: number, baseName: string): void {
    if (this.#options.policy === 'shared+hint') this.#file(fileId, baseName).writeHint = true;
  }

  /**
   * 把文件的锁升到 `lockType`。
   *
   * @param fileId - SQLite 的文件句柄
   * @param baseName - 跨连接共用的文件名
   * @param lockType - 目标锁级别
   * @returns 拿到交回 `SQLITE_OK`；等过上限或轮询没拿到交回 `SQLITE_BUSY`，已拿的锁退回原级别
   * @throws Error SQLite 请求了协议之外的升级路径
   */
  async lock(fileId: number, baseName: string, lockType: number): Promise<number> {
    const file = this.#file(fileId, baseName);
    if (lockType <= file.type) return SQLITE_OK;
    const result =
      this.#options.policy === 'exclusive' ? await this.#lockExclusive(file) : await this.#lockShared(file, lockType);
    if (result === SQLITE_OK) file.type = lockType;
    return result;
  }

  /**
   * 把文件的锁降到 `lockType`（`NONE` 或 `SHARED`）。
   *
   * @param fileId - SQLite 的文件句柄
   * @param lockType - 目标锁级别
   * @throws Error 降回共享态时没能重新拿到访问锁
   */
  async unlock(fileId: number, lockType: number): Promise<void> {
    const file = this.#files.get(fileId);
    if (!file || lockType >= file.type) return;
    if (lockType === LOCK_NONE) {
      this.#releaseAll(file);
    } else if (this.#options.policy !== 'exclusive') {
      await this.#downgradeToShared(file);
    }
    file.type = lockType;
  }

  /**
   * 别的连接是否持有这个文件的保留锁。
   *
   * @param fileId - SQLite 的文件句柄
   * @param baseName - 跨连接共用的文件名
   * @returns 有连接持有保留锁时为 `true`
   */
  async checkReserved(fileId: number, baseName: string): Promise<boolean> {
    if (this.#options.policy === 'exclusive') return false;
    const reserved = await this.#acquire(this.#file(fileId, baseName), 'reserved', POLL_SHARED);
    reserved?.();
    return !reserved;
  }

  /**
   * 文件关闭：放开它还占着的锁，丢掉状态。
   *
   * @param fileId - SQLite 的文件句柄
   */
  forget(fileId: number): void {
    const file = this.#files.get(fileId);
    if (file) this.#releaseAll(file);
    this.#files.delete(fileId);
  }

  #file(fileId: number, baseName: string): FileLocks {
    let file = this.#files.get(fileId);
    if (!file) {
      file = { baseName, type: LOCK_NONE, writeHint: false, held: {} };
      this.#files.set(fileId, file);
    }
    return file;
  }

  #acquire(file: FileLocks, kind: LockKind, options: LockOptions, timeout = this.#options.timeout) {
    return acquire(this.#options.locks, `lock##${file.baseName}##${kind}`, options, timeout);
  }

  #release(file: FileLocks, kind: LockKind): void {
    file.held[kind]?.();
    delete file.held[kind];
  }

  #releaseAll(file: FileLocks): void {
    for (const kind of ['access', 'gate', 'reserved', 'hint'] as const) this.#release(file, kind);
    file.writeHint = false;
  }

  async #lockExclusive(file: FileLocks): Promise<number> {
    if (file.held.access) return SQLITE_OK;
    const access = await this.#acquire(file, 'access', EXCLUSIVE);
    if (!access) return SQLITE_BUSY;
    file.held.access = access;
    return SQLITE_OK;
  }

  #lockShared(file: FileLocks, lockType: number): Promise<number> {
    if (file.type === LOCK_NONE && lockType === LOCK_SHARED) return this.#enterShared(file);
    if (file.type === LOCK_SHARED && lockType === LOCK_RESERVED) return this.#reserve(file);
    if (file.type === LOCK_SHARED && lockType === LOCK_EXCLUSIVE) return this.#exclusiveFromShared(file);
    if (file.type === LOCK_RESERVED && lockType === LOCK_EXCLUSIVE) return this.#exclusiveFromReserved(file);
    throw new Error(`unsupported lock transition ${file.type} -> ${lockType}`);
  }

  /** NONE → SHARED：写者先拿写提示，再过闸门拿共享访问锁；任一步没拿到就退回 NONE。 */
  async #enterShared(file: FileLocks): Promise<number> {
    if (file.writeHint) {
      const hint = await this.#acquire(file, 'hint', EXCLUSIVE);
      if (!hint) return SQLITE_BUSY;
      file.held.hint = hint;
    }
    const gate = await this.#acquire(file, 'gate', SHARED);
    if (!gate) {
      this.#release(file, 'hint');
      return SQLITE_BUSY;
    }
    const access = await this.#acquire(file, 'access', SHARED);
    gate();
    if (!access) {
      this.#release(file, 'hint');
      return SQLITE_BUSY;
    }
    file.held.access = access;
    return SQLITE_OK;
  }

  /** SHARED → RESERVED：只轮询不等待，两个持共享锁的连接互等就是死锁。 */
  async #reserve(file: FileLocks): Promise<number> {
    if (this.#options.policy === 'shared+hint' && !file.held.hint) {
      const hint = await this.#acquire(file, 'hint', POLL_EXCLUSIVE);
      if (!hint) return SQLITE_BUSY;
      file.held.hint = hint;
    }
    const reserved = await this.#acquire(file, 'reserved', POLL_EXCLUSIVE);
    if (!reserved) {
      this.#release(file, 'hint');
      return SQLITE_BUSY;
    }
    file.held.reserved = reserved;
    this.#release(file, 'access');
    return SQLITE_OK;
  }

  /** SHARED → EXCLUSIVE：只在回滚热日志时发生。 */
  async #exclusiveFromShared(file: FileLocks): Promise<number> {
    const gate = await this.#acquire(file, 'gate', EXCLUSIVE);
    if (!gate) return SQLITE_BUSY;
    this.#release(file, 'access');
    const access = await this.#acquire(file, 'access', EXCLUSIVE);
    if (!access) {
      gate();
      return SQLITE_BUSY;
    }
    file.held.gate = gate;
    file.held.access = access;
    return SQLITE_OK;
  }

  /** RESERVED → EXCLUSIVE：关上闸门，等其他连接读完。 */
  async #exclusiveFromReserved(file: FileLocks): Promise<number> {
    const gate = await this.#acquire(file, 'gate', EXCLUSIVE);
    if (!gate) return SQLITE_BUSY;
    const access = await this.#acquire(file, 'access', EXCLUSIVE);
    if (!access) {
      gate();
      return SQLITE_BUSY;
    }
    file.held.gate = gate;
    file.held.access = access;
    return SQLITE_OK;
  }

  /**
   * EXCLUSIVE / RESERVED → SHARED：重新拿共享访问锁。此时没有别的连接能持有访问锁的独占锁，不设上限，一定拿得到。
   */
  async #downgradeToShared(file: FileLocks): Promise<void> {
    this.#release(file, 'access');
    const access = await this.#acquire(file, 'access', SHARED, Infinity);
    if (!access) throw new Error(`failed to reacquire shared access lock for ${file.baseName}`);
    file.held.access = access;
    this.#release(file, 'gate');
    this.#release(file, 'reserved');
    this.#release(file, 'hint');
  }
}
