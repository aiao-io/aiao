// 从 core 重新导出共享类型和函数。
export {
  AiaoRxAdapterSqliteError,
  BATCH_TIMEOUT,
  ROWID,
  SqliteRepository,
  buildRuleGroup,
  get_table_name as sqliteGetTableName,
  get_table_name_by_metadata as sqliteGetTableNameByMetadata
} from '@aiao/rx-adapter-sqlite-core';
export type { GenerateSqlResult } from '@aiao/rx-adapter-sqlite-core';

// sqliteai 专用导出。
export { AiaoRxAdapterSqliteai } from './AiaoRxAdapterSqliteai.js';
export { createSqliteClient } from './create_sqlite_client.js';
export { sqliteaiLoad } from './sqliteai-load.utils.js';
export type { SqliteaiLoadOptions, SqliteaiOptions, SqliteaiRepositoryConstructor } from './sqliteai.interface.js';
export { SqliteaiClient } from './SqliteaiClient.js';
