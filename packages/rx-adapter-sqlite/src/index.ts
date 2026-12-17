export {
  AiaoRxAdapterSqliteError,
  BATCH_TIMEOUT,
  ROWID,
  SqliteRepository,
  buildRuleGroup,
  get_table_name as sqliteGetTableName,
  get_table_name_by_metadata as sqliteGetTableNameByMetadata
} from '@aiao/rx-adapter-sqlite-core';
export type { AiaoRxAdapterSqliteBase, GenerateSqlResult } from '@aiao/rx-adapter-sqlite-core';

export {
  AiaoRxAdapterSqlite,
  AiaoRxAdapterSqlite as AiaoRxAdapterSqliteOfficial
} from './AiaoRxAdapterSqliteOfficial.js';
export { createSqliteClient } from './create_sqlite_client.js';
export {
  resetSqliteLoadCache,
  resetSqliteLoadCache as resetSqliteOfficialLoadCache,
  sqliteLoad,
  sqliteLoad as sqliteOfficialLoad
} from './sqlite-official-load.utils.js';
export type {
  SqliteLoadOptions,
  SqliteLoadOptions as SqliteOfficialLoadOptions,
  SqliteOptions as SqliteOfficialOptions,
  SqliteRepositoryConstructor as SqliteOfficialRepositoryConstructor,
  SqliteOptions,
  SqliteRepositoryConstructor
} from './sqlite-official.interface.js';
export { SqliteClient, SqliteClient as SqliteOfficialClient } from './SqliteOfficialClient.js';
