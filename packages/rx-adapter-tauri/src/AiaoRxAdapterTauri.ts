/**
 * Tauri 本地 SQLite 适配器。
 *
 * @module AiaoRxAdapterTauri
 */

import type { AiaoRx } from '@aiao/rx';
import { AiaoRxAdapterSqliteBase, type SqliteBackupStorage, type SqliteClientLike } from '@aiao/rx-adapter-sqlite-core';
import {
  DEFAULT_DATABASE_SUFFIX,
  DesktopSqliteClient,
  assertValidDesktopDatabaseName,
  connectDesktopRestoreTarget
} from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { ADAPTER_NAME } from './tauri-adapter.interface.js';
import type { TauriOptions } from './tauri-options.interface.js';

/**
 * 把 AiaoRx 接到 Tauri 应用私有目录里的真实 SQLite 文件上。
 *
 * @remarks
 * 数据落在 Rust 宿主的 `rusqlite` 连接里，WebView 只通过一条窄传输层发 command，
 * 因此它既拿不到文件系统句柄，也拿不到物理路径（AC#3）。
 *
 * 适配器本身没有自己的查询实现：它复用 {@link AiaoRxAdapterSqliteBase} 的全套 SQL、事务
 * 与分支切换逻辑，只把「客户端从哪来」换成了桌面 host。Electron 侧是同构的另一个类
 * （`@aiao/rx-adapter-electron` 的 `AiaoRxAdapterElectron`），两者共用同一份线协议与
 * renderer client——差别只在宿主用什么语言实现，以及 transport 怎么建。
 */
export class AiaoRxAdapterTauri extends AiaoRxAdapterSqliteBase {
  readonly #databaseName: string;
  /** 备份与恢复争用的锁名，按库文件而不是 `dbName` 区分（见 {@link backupStorage}）。 */
  readonly #storageKey: string;
  override readonly name: string = ADAPTER_NAME;

  /** 解析出的逻辑数据库名，与 host 侧的物理文件一一对应。 */
  get databaseName(): string {
    return this.#databaseName;
  }

  /**
   * 别的窗口提交的内容，本连接读得到吗（决定它离开之后要不要重读，US-009）。
   *
   * @returns 恒为 `true`：几个窗口打开的是 Rust 宿主上同一个库文件
   */
  override get seesPeerCommits(): boolean {
    return true;
  }

  /**
   * @param rx - 绑定的 AiaoRx 实例
   * @param options - 传输层与逻辑数据库名
   * @throws {@link AiaoRxAdapterDesktopError} 逻辑数据库名越出应用作用域时抛 `invalid_database_name`
   */
  constructor(
    rx: AiaoRx,
    readonly options: TauriOptions
  ) {
    super(rx, options);
    this.#databaseName = options.databaseName ?? `${rx.config.dbName}${DEFAULT_DATABASE_SUFFIX}`;
    // 在构造期就校验：名字非法时根本没有能打开的库，等发出 command 才报错只会让原因离现场更远。
    assertValidDesktopDatabaseName(this.#databaseName);
    this.#storageKey = `${this.name}:file:${this.#databaseName}`;
  }

  /**
   * `dropStorage()` 删不删得掉本库（按身份移除本机的库之前核对一次，US-042；只读检出位建快照库之前也问，US-313）。
   *
   * @returns 恒为 `true`：库文件由 Rust 宿主删；还有会话开着同名库时，宿主在删的那一刻拒绝
   */
  override canDropStorage(): boolean {
    return true;
  }

  /**
   * 删掉本库在 Rust 宿主上的库文件及其日志旁文件（US-042）。
   *
   * @throws {@link AiaoRxAdapterSqliteError} 还连着
   * @throws {@link AiaoRxAdapterDesktopError} 宿主上还有会话开着这个库时抛 `database_busy`；删除失败
   *
   * @remarks
   * 删的动作在宿主上：WebView 拿不到文件系统，也不知道库文件的物理位置（AC#3）。
   * 库文件本就不存在时什么都不做。与 Electron 的同名方法同一条线协议请求（`drop`）。
   */
  override async dropStorage(): Promise<void> {
    this.assertDisconnectedForDrop();
    await DesktopSqliteClient.drop(this.options.transport, { engine: 'sqlite', databaseName: this.#databaseName });
  }

  protected override async createClient(): Promise<DesktopSqliteClient> {
    return DesktopSqliteClient.connect(
      this.options.transport,
      { engine: 'sqlite', databaseName: this.#databaseName },
      { batchTimeout: this.options.batchTimeout }
    );
  }

  /**
   * 桌面库是应用数据目录里的一个库文件，备份与恢复都按它支持。
   *
   * @remarks
   * `storageKey` 用库文件名而不是 `dbName`：配了同一个 `databaseName` 的两个实例打开的是同一个文件，
   * 必须争同一把锁；同名实例恢复到另一个 `databaseName`（新的数据位置）则与原库互不相干。
   *
   * @returns 持久化存储后端，`label` 为 `file`
   */
  protected override backupStorage(): SqliteBackupStorage {
    return { kind: 'persistent', label: 'file', storageKey: this.#storageKey };
  }

  /**
   * 别的窗口、别的进程可能开着同一个库文件，Web Lock 挡不住它们：恢复与清理前先让这条连接独占库文件。
   *
   * @returns 独占库文件的连接
   */
  protected override createRestoreTargetClient(): Promise<SqliteClientLike> {
    return connectDesktopRestoreTarget(() => this.createClient(), this.#storageKey);
  }
}

declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    [ADAPTER_NAME]: AiaoRxAdapterTauri;
  }
}
