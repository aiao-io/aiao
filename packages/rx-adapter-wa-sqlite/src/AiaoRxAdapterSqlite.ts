import type { AiaoRx, AiaoRxStorageState } from '@aiao/rx';
import {
  AiaoRxAdapterSqliteBase,
  AiaoRxAdapterSqliteError,
  opfsFileExists,
  removeOpfsFiles,
  type SqliteBackupStorage,
  type SqliteClientLike
} from '@aiao/rx-adapter-sqlite-core';
import { createSqliteClient } from './create_sqlite_client.js';
import { deleteIdbVfsFiles, idbVfsFileExists } from './drop-storage.utils.js';
import { DEFAULT_VFS } from './sqlite-load.utils.js';
import { ADAPTER_NAME, type WaSqliteOptions } from './sqlite.interface.js';

/**
 * 浏览器 wa-sqlite 适配器。
 *
 * 复用 {@link AiaoRxAdapterSqliteBase} 提供的能力（DDL / 仓库代理 / 改动分发），
 * 仅在 {@link AiaoRxAdapterWaSqlite.createClient} 处注入 wa-sqlite 的
 * {@link createSqliteClient} 与 VFS 加载逻辑。
 */
export class AiaoRxAdapterWaSqlite extends AiaoRxAdapterSqliteBase {
  /** 数据库名直接从 AiaoRx 配置读取，避免与多个 AiaoRx 实例串号。 */
  readonly #dbName: string;
  override readonly name: string = ADAPTER_NAME;

  /**
   * 别的标签页提交的内容，本连接读得到吗（决定它离开之后要不要重读，US-009）。
   *
   * @returns 内存 VFS 不走 SharedWorker 时为 `false`：每个标签页各有一份；其余为 `true`
   *
   * @remarks
   * `IDBMirrorVFS` 也把库放在内存里，但每笔提交都由 VFS 自己广播给别的连接、补进它们那一份，读得到。
   */
  override get seesPeerCommits(): boolean {
    const vfs = this.options.vfs ?? DEFAULT_VFS;
    return this.options.sharedWorker === true || (vfs !== 'MemoryVFS' && vfs !== 'MemoryAsyncVFS');
  }

  constructor(
    rx: AiaoRx,
    readonly options: WaSqliteOptions
  ) {
    super(rx, options);
    this.#dbName = rx.config.dbName;
  }

  /**
   * 按当前 VFS，`dropStorage()` 删不删得掉本库（US-042；只读检出位建快照库之前也问一次，US-313）。
   *
   * @returns `AccessHandlePoolVFS` 为 `false`，其余 VFS 为 `true`
   */
  override canDropStorage(): boolean {
    return this.#storage() !== undefined;
  }

  /**
   * 不连接、不建库，报告本库在本机的状态（US-243）。
   *
   * @returns 不存在、存在但业务表为空、业务表里有数据
   * @throws {@link AiaoRxAdapterSqliteError} 还连着；`AccessHandlePoolVFS`（文件藏在池里，要把池打开才认得出）
   *
   * @remarks
   * IndexedDB 系 VFS 看共用库里有没有这个路径的记录，OPFS 系看根目录下有没有库文件，内存 VFS 断开即无。
   * 在的话临时开一条连接读业务表，见 `AiaoRxAdapterSqliteBase.inspectSqliteStorage()`。
   */
  override inspectStorage(): Promise<AiaoRxStorageState> {
    return this.inspectSqliteStorage();
  }

  /**
   * 删掉本库的持久存储（受支持的移除入口，US-042；只读检出位回收快照库也用它，US-313）。
   *
   * @throws {@link AiaoRxAdapterSqliteError} 还连着；OPFS 文件仍被占用；VFS 不支持删除
   *
   * @remarks
   * 位置与连接时同一套推导（库文件 `<库名>.sqlite`）：IndexedDB 系 VFS 在以 VFS 命名的共用库里按路径删记录，
   * OPFS 系删根目录下的库文件与日志旁文件（`-journal` / `-wal` / `OPFSWriteAheadVFS` 的 `-wa0` / `-wa1`），
   * 内存 VFS 断开即无。`AccessHandlePoolVFS` 的文件藏在池里，要把池打开才认得出哪几个属于这个库，不支持。
   */
  override async dropStorage(): Promise<void> {
    this.assertDisconnectedForDrop();
    const storage = this.#storage();
    if (!storage) throw new AiaoRxAdapterSqliteError(`dropStorage: vfs ${this.options.vfs} 不支持删除存储`);
    await storage.drop();
  }

  /**
   * 本库的存储在不在（US-242 / US-243），判断本身不建库。
   *
   * @returns 存储在时为 `true`
   * @throws {@link AiaoRxAdapterSqliteError} `AccessHandlePoolVFS`：文件藏在池里，要把池打开才认得出
   */
  protected override storageExists(): Promise<boolean> {
    const storage = this.#storage();
    if (!storage) {
      return Promise.reject(new AiaoRxAdapterSqliteError(`inspectStorage: vfs ${this.options.vfs} 不支持判断存储`));
    }
    return storage.exists();
  }

  /**
   * 备份 / 恢复支持的 VFS：`MemoryVFS` / `MemoryAsyncVFS`（内存）与 `IDBBatchAtomicVFS`（IndexedDB）。
   * 其余 VFS 报 `unsupported_combination`。
   *
   * @remarks
   * 只交付了主线程连接：dedicated Worker / SharedWorker 传输下的备份与恢复还没有实测，
   * 设置了其中任一选项都报 `unsupported_combination`（`field` 为 `transport`）。
   */
  protected override backupStorage(): SqliteBackupStorage {
    const { worker, workerInstance, sharedWorker, sharedWorkerInstance } = this.options;
    if (worker === true || workerInstance !== undefined)
      return { kind: 'unsupported', field: 'transport', actual: 'worker' };
    if (sharedWorker === true || sharedWorkerInstance !== undefined) {
      return { kind: 'unsupported', field: 'transport', actual: 'sharedWorker' };
    }
    const vfs = this.options.vfs ?? DEFAULT_VFS;
    if (vfs === 'MemoryVFS' || vfs === 'MemoryAsyncVFS') return { kind: 'memory', label: 'memory' };
    if (vfs === 'IDBBatchAtomicVFS') return this.persistentBackupStorage('idb');
    return { kind: 'unsupported', field: 'vfs', actual: vfs };
  }

  protected override async createClient(): Promise<SqliteClientLike> {
    return createSqliteClient(this.#dbName, this.options, this.clientOwner);
  }

  /**
   * SharedWorker 传输下多个标签页共用 worker 里那一个客户端：给出跨标签页串行事务的锁名（US-314 B2.3b）。
   *
   * @returns 按库名区分的锁名；不走 SharedWorker 时为 `undefined`
   */
  protected override sharedClientLockName(): string | undefined {
    return this.options.sharedWorker === true ? `rx-sqlite-shared-client:${ADAPTER_NAME}:${this.#dbName}` : undefined;
  }

  /**
   * 本库存储的删法与判断在不在的办法；`canDropStorage()`、`dropStorage()` 与 `inspectStorage()` 共用这一份，
   * 认不出本库文件的 VFS 交回 `undefined`。
   */
  #storage(): { drop: () => Promise<void>; exists: () => Promise<boolean> } | undefined {
    const vfs = this.options.vfs ?? DEFAULT_VFS;
    const path = new URL(`${this.#dbName}.sqlite`, 'file://').pathname;
    switch (vfs) {
      case 'MemoryVFS':
      case 'MemoryAsyncVFS':
        return { drop: async () => undefined, exists: async () => false };
      case 'IDBBatchAtomicVFS':
      case 'IDBMirrorVFS':
        return {
          drop: () => deleteIdbVfsFiles(vfs, [path, `${path}-journal`]),
          exists: () => idbVfsFileExists(vfs, path)
        };
      case 'AccessHandlePoolVFS':
        return undefined;
      case 'OPFSAdaptiveVFS':
      case 'OPFSAnyContextVFS':
      case 'OPFSCoopSyncVFS':
      case 'OPFSWriteAheadVFS': {
        const file = path.slice(1);
        return {
          drop: () => removeOpfsFiles([file, `${file}-journal`, `${file}-wal`, `${file}-wa0`, `${file}-wa1`]),
          exists: () => opfsFileExists(file)
        };
      }
    }
  }
}

declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    [ADAPTER_NAME]: AiaoRxAdapterWaSqlite;
  }
}
