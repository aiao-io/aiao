import { AiaoRxBackupError, hasAiaoRxBackupWebLocks, tryAcquireAiaoRxBackupLock, type AiaoRx } from '@aiao/rx';
import {
  AiaoRxAdapterSqliteBase,
  AiaoRxAdapterSqliteError,
  deleteIndexedDatabase,
  removeOpfsFiles,
  sqliteStorageLockName,
  type SqliteBackupStorage,
  type SqliteClientLike
} from '@aiao/rx-adapter-sqlite-core';
import { createSqliteClient } from './create_sqlite_client.js';
import { detectRuntimeContext } from './sqlite-load.utils.js';
import { ADAPTER_NAME, type SqliteOptions } from './sqlite.interface.js';
import { resolveSqliteWasmTransport, type SqliteWasmTransport } from './transport.js';

/**
 * 浏览器 @subframe7536/sqlite-wasm 适配器。
 *
 * 复用 {@link AiaoRxAdapterSqliteBase} 提供的能力（DDL / 仓库代理 / 改动分发），
 * 仅在 {@link AiaoRxAdapterSqlite.createClient} 处注入 sqlite-wasm 的
 * {@link createSqliteClient} 与 VFS 加载逻辑。
 */
export class AiaoRxAdapterSqlite extends AiaoRxAdapterSqliteBase {
  /** 数据库名直接从 AiaoRx 配置读取，避免与多个 AiaoRx 实例串号。 */
  readonly #dbName: string;
  /** 连接实际走的 transport：锁名、交还持有者、备份拒绝都按它判，与 `createSqliteClient` 同一个判据。 */
  readonly #transport: SqliteWasmTransport;
  override readonly name: string = ADAPTER_NAME;

  constructor(
    rx: AiaoRx,
    readonly options: SqliteOptions
  ) {
    super(rx, options);
    this.#dbName = rx.config.dbName;
    this.#transport = resolveSqliteWasmTransport(options);
  }

  /**
   * 按当前 VFS，`dropStorage()` 删不删得掉本库（只读检出位建快照库之前问一次，US-313）。
   *
   * @returns `fs-handle` 为 `false`，其余 VFS 为 `true`
   */
  override canDropStorage(): boolean {
    return this.#storageDrop() !== undefined;
  }

  /**
   * 删掉本库的持久存储（只读检出位回收快照库，US-313）。
   *
   * @throws {@link AiaoRxAdapterSqliteError} 还连着；IndexedDB 库被别处挡住、OPFS 文件仍被占用；VFS 不支持删除
   *
   * @remarks
   * 位置与连接时同一套推导（库文件 `<库名>.sqlite`）：`idb` / `idb-memory` 是独立的 IndexedDB 库
   * `<库名>.sqlite.db`，`opfs` 是 OPFS 根目录下的库文件与 `-journal` / `-wal`；`memory` 断开即无。
   * `fs-handle` 的根目录由调用方给，不知道删哪里。
   * 连接持有共享存储锁时，先拿独占锁再删库，避免 IndexedDB 的删除请求被挡住后仍留在队列中。
   */
  override async dropStorage(): Promise<void> {
    this.assertDisconnectedForDrop();
    const drop = this.#storageDrop();
    if (!drop) throw new AiaoRxAdapterSqliteError(`dropStorage: vfs ${this.options.vfs} 不支持删除存储`);
    const storage = this.backupStorage();
    if (storage.kind !== 'persistent' || !hasAiaoRxBackupWebLocks()) return drop();

    const lock = await tryAcquireAiaoRxBackupLock(sqliteStorageLockName(storage.storageKey), 'exclusive');
    if (!lock) throw new AiaoRxAdapterSqliteError(`dropStorage: SQLite 存储 "${storage.storageKey}" 仍被占用`);
    try {
      await drop();
    } finally {
      await lock.release();
    }
  }

  /**
   * 备份与恢复矩阵：主线程 memory / idb，以及专用 Worker 上的 opfs。
   *
   * @remarks
   * OPFS 走专用 Worker 的真实持久化套件；SharedWorker 与其余组合仍明确拒绝。
   */
  protected override backupStorage(): SqliteBackupStorage {
    if (this.#transport.sharedWorker) return { kind: 'unsupported', field: 'transport', actual: 'sharedWorker' };
    const vfs = this.options.vfs ?? 'idb';
    if (vfs === 'opfs' && (this.#transport.worker || detectRuntimeContext() === 'worker'))
      return this.persistentBackupStorage('opfs');
    if (this.#transport.worker) return { kind: 'unsupported', field: 'transport', actual: 'worker' };
    if (vfs === 'memory') return { kind: 'memory', label: 'memory' };
    if (vfs === 'idb') return this.persistentBackupStorage('idb');
    return { kind: 'unsupported', field: 'vfs', actual: vfs };
  }

  /** 恢复需要关闭临时连接后重连；一次性 Worker 必须在写入前拒绝。 */
  protected override createRestoreTargetClient(): Promise<SqliteClientLike> {
    if (this.#transport.worker && this.options.workerOwnership === 'client')
      return Promise.reject(
        new AiaoRxBackupError(
          'unsupported_combination',
          'Restore requires a caller-owned Worker so it can reconnect after verification.',
          { details: { field: 'workerOwnership', actual: 'client' } }
        )
      );
    return super.createRestoreTargetClient();
  }

  protected override async createClient(): Promise<SqliteClientLike> {
    const options =
      this.#mainThreadIdb() && this.options.idbLockTimeout === undefined ?
        { ...this.options, idbLockTimeout: 250 }
      : this.options;
    return createSqliteClient(this.#dbName, options, this.clientOwner);
  }

  /**
   * SharedWorker 传输下多个标签页共用 worker 里那一个客户端：给出跨标签页串行事务的锁名（US-314 B2.3b）。
   *
   * @returns 按库名区分的锁名；不走 SharedWorker 时为 `undefined`
   *
   * @remarks
   * 判据与连接时实际走的 transport 同一份：只给 `sharedWorkerInstance`、没写 `sharedWorker: true` 也是共用连接。
   */
  protected override sharedClientLockName(): string | undefined {
    return this.#transport.sharedWorker ? `rx-sqlite-shared-client:${ADAPTER_NAME}:${this.#dbName}` : undefined;
  }

  /** 主线程 IndexedDB 的写事务耗尽序幕退避时，交回可以重试的类型化超时。 */
  protected override transactionBusyError(error: unknown): unknown {
    if (!this.#mainThreadIdb()) return error;
    return new AiaoRxAdapterSqliteError('等待 SQLite 跨连接写锁超时', { cause: error, code: 'lock_timeout' });
  }

  #mainThreadIdb(): boolean {
    return !this.#transport.worker && !this.#transport.sharedWorker && (this.options.vfs ?? 'idb') === 'idb';
  }

  /** 本库存储的删法；`canDropStorage()` 与 `dropStorage()` 共用这一份，删不掉的 VFS 交回 `undefined`。 */
  #storageDrop(): (() => Promise<void>) | undefined {
    const vfs = this.options.vfs ?? 'idb';
    const file = `${this.#dbName}.sqlite`;
    switch (vfs) {
      case 'memory':
        return async () => undefined;
      case 'idb':
      case 'idb-memory':
        return () => deleteIndexedDatabase(`${file}.db`);
      case 'opfs': {
        const path = new URL(file, 'file://').pathname.slice(1);
        return () => removeOpfsFiles([path, `${path}-journal`, `${path}-wal`]);
      }
      case 'fs-handle':
        return undefined;
    }
  }
}

declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    [ADAPTER_NAME]: AiaoRxAdapterSqlite;
  }
}
