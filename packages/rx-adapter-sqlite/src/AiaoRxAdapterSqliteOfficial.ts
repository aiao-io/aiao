import type { AiaoRx, AiaoRxStorageState } from '@aiao/rx';
import {
  AiaoRxAdapterSqliteBase,
  get_persistent_db_file_name,
  opfsFileExists,
  removeOpfsFiles,
  type SqliteBackupStorage,
  type SqliteClientLike
} from '@aiao/rx-adapter-sqlite-core';
import { createSqliteClient } from './create_sqlite_client.js';
import { ADAPTER_NAME, type SqliteOptions } from './sqlite-official.interface.js';

/**
 * 基于官方 `@sqlite.org/sqlite-wasm` 的 AiaoRx 本地存储适配器。
 *
 * @remarks
 * adapter 按 AiaoRx 数据库名创建客户端。调用方传入的 worker 实例仍由调用方负责终止。
 */
export class AiaoRxAdapterSqlite extends AiaoRxAdapterSqliteBase {
  readonly #dbName: string;
  override readonly name: string = ADAPTER_NAME;

  /**
   * 别的标签页提交的内容，本连接读得到吗（决定它离开之后要不要重读，US-009）。
   *
   * @returns 开 OPFS，或走 SharedWorker 时为 `true`；不开 OPFS 是内存库，每个标签页各有一份，为 `false`
   *
   * @remarks
   * `opfsFallback: 'memory'` 会在 OPFS 打不开时静默落到内存，说不准读不读得到，按读不到算：
   * 多重读一次会让转发来的行消失，少重读一次只是晚一点看到。
   */
  override get seesPeerCommits(): boolean {
    const { opfs, opfsFallback, sharedWorker, sharedWorkerInstance } = this.options;
    if (sharedWorker === true || sharedWorkerInstance !== undefined) return true;
    return opfs === true && opfsFallback !== 'memory';
  }

  /**
   * @param rx - 绑定的 AiaoRx 实例
   * @param options - 官方 sqlite-wasm、OPFS、批处理与 worker 选项
   */
  constructor(
    rx: AiaoRx,
    readonly options: SqliteOptions
  ) {
    super(rx, options);
    this.#dbName = rx.config.dbName;
  }

  /**
   * `dropStorage()` 删不删得掉本库（US-042；只读检出位建快照库之前也问一次，US-313）。
   *
   * @returns 恒为 `true`：不开 OPFS 是内存库，断开即无；开 OPFS 删根目录下的库文件
   */
  override canDropStorage(): boolean {
    return true;
  }

  /**
   * 不连接、不建库，报告本库在本机的状态（US-243）。
   *
   * @returns 不存在、存在但业务表为空、业务表里有数据
   * @throws {@link AiaoRxAdapterSqliteError} 还连着
   *
   * @remarks
   * 不开 OPFS 是内存库，断开即无；开 OPFS 看根目录下有没有库文件 `<库名>.sqlite3`（文件名与连接时同一个推导）。
   * 在的话临时开一条连接读业务表，见 `AiaoRxAdapterSqliteBase.inspectSqliteStorage()`。
   */
  override inspectStorage(): Promise<AiaoRxStorageState> {
    return this.inspectSqliteStorage();
  }

  /**
   * 删掉本库的持久存储（受支持的移除入口，US-042；只读检出位回收快照库也用它，US-313）。
   *
   * @throws {@link AiaoRxAdapterSqliteError} 还连着；OPFS 文件重试用尽仍被占用
   *
   * @remarks
   * 不开 OPFS 是内存库，断开即无。开 OPFS 删根目录下的库文件 `<库名>.sqlite3` 与 `-journal` / `-wal` / `-shm`
   * （文件名与连接时同一个推导）；`opfsFallback: 'memory'` 落到过内存时文件本就不存在，删不存在的文件什么都不做。
   * 断开时 `db.close()` 已让 OPFS 代理放开同步访问句柄，放开有延迟，删除带退避重试。
   */
  override async dropStorage(): Promise<void> {
    this.assertDisconnectedForDrop();
    if (!this.options.opfs) return;
    const file = get_persistent_db_file_name(this.#dbName).slice(1);
    await removeOpfsFiles([file, `${file}-journal`, `${file}-wal`, `${file}-shm`]);
  }

  /**
   * 本库的存储在不在（US-242 / US-243），判断本身不建文件。
   *
   * @returns 开 OPFS 且根目录下有库文件时为 `true`；不开 OPFS 是内存库，断开即无
   */
  protected override async storageExists(): Promise<boolean> {
    return this.options.opfs === true && (await opfsFileExists(get_persistent_db_file_name(this.#dbName).slice(1)));
  }

  /**
   * 不开 OPFS 时是内存库；开 OPFS 时是持久化库。
   * `opfsFallback: 'memory'` 会在 OPFS 打不开时静默落到内存，恢复目标不确定，报 `unsupported_combination`。
   */
  protected override backupStorage(): SqliteBackupStorage {
    if (!this.options.opfs) return { kind: 'memory', label: 'memory' };
    if (this.options.opfsFallback === 'memory') return { kind: 'unsupported', field: 'opfsFallback', actual: 'memory' };
    return this.persistentBackupStorage('opfs');
  }

  protected override async createClient(): Promise<SqliteClientLike> {
    return createSqliteClient(this.#dbName, this.options);
  }
}

declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    [ADAPTER_NAME]: AiaoRxAdapterSqlite;
  }
}
