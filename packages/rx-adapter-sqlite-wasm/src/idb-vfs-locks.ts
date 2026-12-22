/**
 * @fileoverview `idb` VFS 跨连接锁协议（US-249）
 *
 * 协议、锁名与 wa-sqlite 的 `WebLocksMixin` 相同，新旧代码的连接照样互斥。改了四处：
 * - 等过上限不当场放弃，先问一次锁管理器。上游定时器一到就放弃；自己的线程卡过上限时，早已批下的锁回调还排在定时器后面，
 *   没人占的锁也被报成 `database is locked`。
 * - 等待超时之后才批下的锁当场放掉。上游超时只交回「没拿到」，迟到的锁照样记账、一直占着；
 *   主线程卡过等待上限时，这把锁挡住同库所有连接、也挡住自己之后的提交。
 * - 每一步取锁都看结果。上游开读时不看访问锁拿没拿到，没拿到也进入共享态，升保留锁时调用空的放锁函数，报 `disk I/O error`。
 * - 升级没成（等过上限、轮询没拿到或 `LockManager` 报错）就退回原级别。上游中途失败时，已拿的闸门可能一直占着，
 *   回滚热日志没拿到独占访问锁时，自己的共享访问锁也丢了。
 */

/** SQLite 结果码：成功。 */
export const SQLITE_OK = 0;
/** SQLite 结果码：锁被占，调用方可以重试。 */
export const SQLITE_BUSY = 5;

const LOCK_NONE = 0;
const LOCK_SHARED = 1;
const LOCK_RESERVED = 2;
const LOCK_EXCLUSIVE = 4;

/** `setTimeout` 能表示的最长延时（毫秒）；更长的会溢出成立即触发。 */
const MAX_TIMER_DELAY = 2 ** 31 - 1;

const SHARED: LockOptions = { mode: 'shared' };
const EXCLUSIVE: LockOptions = { mode: 'exclusive' };
const POLL_SHARED: LockOptions = { ifAvailable: true, mode: 'shared' };
const POLL_EXCLUSIVE: LockOptions = { ifAvailable: true, mode: 'exclusive' };

/** 等过上限时拿来问锁管理器的锁名：只以共享、轮询方式请求，不挡任何人，也不在 wa-sqlite 的 `lock##` 名下。 */
const FENCE_NAME = 'rx-idb-lock##fence';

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
  /** 每次等待的上限（毫秒）；`Infinity` 或超过 `setTimeout` 能表示的最大值（约 24.8 天）表示一直等 */
  readonly timeout: number;
  /** 取锁的 `LockManager`，浏览器里是 `navigator.locks` */
  readonly locks: IdbLockManager;
}

type Release = () => void;
type LockKind = 'gate' | 'access' | 'reserved' | 'hint';
type HeldLocks = Partial<Record<LockKind, Release>>;

const LOCK_KINDS: readonly LockKind[] = ['access', 'gate', 'reserved', 'hint'];

interface FileLocks {
  readonly baseName: string;
  type: number;
  writeHint: boolean;
  held: HeldLocks;
}

const isAbortError = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

/**
 * 请求一把锁：等待上限内批下就交回放锁函数，超时或轮询没拿到交回 `undefined`。
 *
 * @remarks
 * 定时器到点只说明本线程过了这么久，不说明锁被占着：线程卡过上限时，已经批下的锁回调排在定时器后面；浏览器进程忙时，
 * 请求还没轮到处理。所以到点先向同一个锁管理器再发一次不等待的请求：它按先后处理请求，这次答复到了、要的锁还没批下，
 * 才是真被占着，这时放弃。锁真被占着时只比上限多一次往返。
 * 放弃之后才批下的锁，回调直接返回，锁当场放开，不交给调用方。
 * 等待上限超过 `setTimeout` 能表示的最大值时不设定时器，一直等。
 */
function acquire(
  locks: IdbLockManager,
  name: string,
  options: LockOptions,
  timeout: number
): Promise<Release | undefined> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = options.ifAvailable || timeout > MAX_TIMER_DELAY ? undefined : new AbortController();
    const finish = (release: Release | undefined) => {
      settled = true;
      clearTimeout(timer);
      resolve(release);
    };
    const fail = (error: unknown) => {
      if (settled) throw error;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer =
      controller &&
      setTimeout(() => {
        const giveUp = () => {
          if (settled) return;
          finish(undefined);
          controller.abort();
        };
        locks.request(FENCE_NAME, POLL_SHARED, giveUp).catch((error: unknown) => {
          fail(error);
          controller.abort();
        });
      }, timeout);
    const callback = (lock: Lock | null) => {
      if (settled) return undefined;
      if (!lock) return finish(undefined);
      return new Promise<void>(release => finish(release));
    };
    locks.request(name, controller ? { ...options, signal: controller.signal } : options, callback).catch(error => {
      if (!isAbortError(error)) fail(error);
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
   * 文件现在的锁级别。
   *
   * @param fileId - SQLite 的文件句柄
   * @returns 没加过锁或已经关闭的文件为 `0`（NONE）
   */
  level(fileId: number): number {
    return this.#files.get(fileId)?.type ?? LOCK_NONE;
  }

  /**
   * 把文件的锁升到 `lockType`。
   *
   * @param fileId - SQLite 的文件句柄
   * @param baseName - 跨连接共用的文件名
   * @param lockType - 目标锁级别
   * @returns 拿到交回 `SQLITE_OK`；等过上限或轮询没拿到交回 `SQLITE_BUSY`
   * @throws Error SQLite 请求了协议之外的升级路径，或 `LockManager` 报错
   *
   * @remarks
   * 交回 `SQLITE_BUSY` 或抛错时都退回原级别：这一轮新拿的锁放开，放掉的共享访问锁拿回来。
   */
  async lock(fileId: number, baseName: string, lockType: number): Promise<number> {
    const file = this.#file(fileId, baseName);
    if (lockType <= file.type) return SQLITE_OK;
    const before = { ...file.held };
    let raised = false;
    try {
      raised = await this.#raise(file, lockType);
    } finally {
      if (raised) file.type = lockType;
      else await this.#restore(file, before);
    }
    return raised ? SQLITE_OK : SQLITE_BUSY;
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

  /** 拿一把锁，拿到就记进 `held`，升级没成时 {@link IdbVfsLocks.lock} 据此放开。 */
  async #take(file: FileLocks, kind: LockKind, options: LockOptions, timeout?: number): Promise<boolean> {
    const release = await this.#acquire(file, kind, options, timeout);
    if (release) file.held[kind] = release;
    return !!release;
  }

  #release(file: FileLocks, kind: LockKind): void {
    file.held[kind]?.();
    delete file.held[kind];
  }

  #releaseAll(file: FileLocks): void {
    for (const kind of LOCK_KINDS) this.#release(file, kind);
    file.writeHint = false;
  }

  /** 按策略升一级；拿到交回 `true`。 */
  async #raise(file: FileLocks, lockType: number): Promise<boolean> {
    if (this.#options.policy === 'exclusive') return !!file.held.access || this.#take(file, 'access', EXCLUSIVE);
    if (file.type === LOCK_NONE && lockType === LOCK_SHARED) return this.#enterShared(file);
    if (file.type === LOCK_SHARED && lockType === LOCK_RESERVED) return this.#reserve(file);
    if (file.type !== LOCK_NONE && lockType === LOCK_EXCLUSIVE) return this.#exclusive(file);
    throw new Error(`unsupported lock transition ${file.type} -> ${lockType}`);
  }

  /** NONE → SHARED：写者先拿写提示，再过闸门拿共享访问锁，过了闸门随即放开它。 */
  async #enterShared(file: FileLocks): Promise<boolean> {
    if (file.writeHint && !(await this.#take(file, 'hint', EXCLUSIVE))) return false;
    if (!(await this.#take(file, 'gate', SHARED)) || !(await this.#take(file, 'access', SHARED))) return false;
    this.#release(file, 'gate');
    return true;
  }

  /** SHARED → RESERVED：只轮询不等待，两个持共享锁的连接互等就是死锁。 */
  async #reserve(file: FileLocks): Promise<boolean> {
    const needsHint = this.#options.policy === 'shared+hint' && !file.held.hint;
    if (needsHint && !(await this.#take(file, 'hint', POLL_EXCLUSIVE))) return false;
    if (!(await this.#take(file, 'reserved', POLL_EXCLUSIVE))) return false;
    this.#release(file, 'access');
    return true;
  }

  /**
   * SHARED / RESERVED → EXCLUSIVE：关上闸门，等其他连接读完。
   *
   * @remarks
   * 从 SHARED 来只在回滚热日志时发生：访问锁不能原地升级，先放开自己的共享访问锁再等独占的。RESERVED 时本来就不持访问锁。
   */
  async #exclusive(file: FileLocks): Promise<boolean> {
    if (!(await this.#take(file, 'gate', EXCLUSIVE))) return false;
    this.#release(file, 'access');
    return this.#take(file, 'access', EXCLUSIVE);
  }

  /**
   * 升级没成，退回原级别：先趁闸门还关着拿回放掉的共享访问锁，写者在这个空当提交不了；再放开这一轮新拿的锁。
   */
  async #restore(file: FileLocks, before: HeldLocks): Promise<void> {
    try {
      if (before.access && !file.held.access) await this.#reacquireShared(file);
    } finally {
      for (const kind of LOCK_KINDS) if (file.held[kind] && !before[kind]) this.#release(file, kind);
    }
  }

  /** EXCLUSIVE / RESERVED → SHARED：换回共享访问锁，再放开闸门、保留锁与写提示。 */
  async #downgradeToShared(file: FileLocks): Promise<void> {
    this.#release(file, 'access');
    await this.#reacquireShared(file);
    this.#release(file, 'gate');
    this.#release(file, 'reserved');
    this.#release(file, 'hint');
  }

  /** 重新拿共享访问锁。此时没有别的连接能持有访问锁的独占锁，不设上限，一定拿得到。 */
  async #reacquireShared(file: FileLocks): Promise<void> {
    if (!(await this.#take(file, 'access', SHARED, Infinity))) {
      throw new Error(`failed to reacquire shared access lock for ${file.baseName}`);
    }
  }
}
