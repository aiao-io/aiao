/**
 * @fileoverview `@aiao/rx-adapter-sqlite-wasm` 包入口。
 *
 * 浏览器侧 @subframe7536/sqlite-wasm 适配器。结构与 `rx-adapter-wa-sqlite` 一一对应，
 * 只是底层 SQLite 实现换成 sqlite-wasm + 派生 VFS 加载逻辑。
 *
 * 入口分层：
 * - core 共享类型与函数（从 `@aiao/rx-adapter-sqlite-core` 再导出）
 * - 适配器主体 `AiaoRxAdapterSqlite`
 * - 客户端 `SqliteClient`，负责 SQLite 连接、变更拦截与批量派发
 * - 加载工具 `sqliteLoad`：按 VFS 选型懒加载 sqlite-wasm 产物
 *
 * @module @aiao/rx-adapter-sqlite-wasm
 */

// 从 core 重新导出共享类型和函数。
export {
  AiaoRxAdapterSqliteError,
  ROWID,
  SqliteRepository,
  buildRuleGroup,
  releaseComlinkProxy,
  get_table_name as sqliteGetTableName,
  get_table_name_by_metadata as sqliteGetTableNameByMetadata
} from '@aiao/rx-adapter-sqlite-core';
export type { AiaoRxAdapterSqliteBase, GenerateSqlResult } from '@aiao/rx-adapter-sqlite-core';

// sqlite-wasm（@subframe7536/sqlite-wasm）专用导出。
export { AiaoRxAdapterSqlite } from './AiaoRxAdapterSqlite.js';
export { createSqliteClient } from './create_sqlite_client.js';
export { SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES } from './database-name.js';
export { SQLITE_WASM_VFS_LIST, sqliteLoad } from './sqlite-load.utils.js';
export type { SqliteOptions, SupportVFS } from './sqlite.interface.js';
export { SqliteClient } from './SqliteClient.js';
