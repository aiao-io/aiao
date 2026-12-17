/**
 * `@aiao/rx-adapter-pglite` — AiaoRx 适配器（PGlite / WebAssembly PostgreSQL 后端）。
 *
 * 公开三层 API：
 * - 适配器与客户端：{@link AiaoRxAdapterPGlite}, {@link PGliteClient}
 * - 数据访问：通过 {@link AiaoRxAdapterPGlite} 获取的 Repository
 * - SQL 生成（纯函数）：`create_tables_sql`, `generate_trigger_sql`,
 *   `notify_function_sql`，以及 PG 原生 FTS 模块（`fts/`）
 *
 * 测试工具单独从 `@aiao/rx-adapter-pglite/testing` 子路径导入，避免污染运行时包。
 *
 * @packageDocumentation
 */

export {
  PGLITE_BACKUP_ENGINE,
  toPGliteEngineInfo,
  type PGliteBackupStorage,
  type PGliteEngineInfo,
  type PGliteQueryable
} from './backup/pglite-backup-compat.js';
export { PGLITE_BACKUP_LOCK_TIMEOUT_MS } from './backup/pglite-backup.js';
export { PGLITE_EXCLUDED_FILES, type PGliteDataDirItem } from './backup/pglite-data-dir.js';
export { PGliteRestoredDatabase } from './backup/pglite-restored-database.js';
export {
  cleanupIncompletePGliteRestore,
  restorePGliteDatabase,
  verifyPGliteRestored,
  type PGliteRestoreOptions,
  type PGliteRestoreResult,
  type PGliteRestoreStage,
  type PGliteRestoreTarget
} from './backup/restore-pglite-database.js';
export * from './fts/index.js';
export { PGliteRepository } from './repository/PGliteRepository.js';
// 批量窗口是**跨运行时共享**的语义：US-208 的桌面客户端把主进程转发来的裸 NOTIFY
// 喂进同一个批量器，浏览器与 Electron 因此对「同一行在一个窗口内只派发一次」有完全
// 相同的行为。不导出的话桌面侧只能照抄一份，而分叉的表征是「桌面下变更事件比浏览器多」。
export * from './notify/notification-batcher.js';
export * from './pglite.interface.js';
// 适配器按实体元数据装载的服务端扩展（区间排他要的 btree_gist）。桌面端的 PGlite 由宿主应用在
// 主进程创建，宿主据 `pgliteServerExtensionRequirementsOf(entities)` 决定要不要装载它。
export type { PGliteServerExtensionRequirements } from './pglite-server-extensions.js';
export * from './pglite.utils.js';
export { AiaoRxAdapterPGliteError } from './pglite.utils.js';
export * from './PGliteClient.js';
// QueryCache 的行契约：远端后端的实现者要能 `instanceof` 出「远端给的数据不对」这一类
// 失败（修法在后端，重试多少次都不会变），并能在写协议实现前先算出「这个实体要带哪些列」。
export * from './AiaoRxAdapterPGlite.js';
export {
  AiaoRxQueryCacheRowContractError,
  assertQueryCacheRowContract,
  requiredQueryCacheColumns
} from './query-cache/query_cache_row_contract.js';
export * from './sql_dialect.js';
export * from './table-name-resolver.js';
export { create_tables_sql, create_tables_statements } from './table/create_tables_sql.js';
export * from './table/notify_function_sql.js';
export { remove_all_triggers_sql, remove_trigger_sql } from './table/remove_trigger_sql.js';
export { generate_trigger_sql } from './table/trigger_sql.js';
