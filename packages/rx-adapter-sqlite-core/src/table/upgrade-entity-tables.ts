import {
  assertEntityColumns,
  type EntityMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { check_entity_constraints_sqlite } from './check-entity-constraints.js';
import { add_nullable_column_statements } from './create_table_sql.js';
import { create_tables_sql } from './create_tables_sql.js';
import { read_entity_columns } from './read-entity-columns.js';
import { remove_trigger_sql } from './remove_trigger_sql.js';
import { generate_table_trigger_sql } from './trigger_sql.js';

/** 引导只动主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/** 删列之前要先摘掉变更触发器：SQLite 不让删触发器还引用着的列。升级收尾会按新结构重建它们。 */
const drop_column_statements = (metadata: EntityMetadata, column: string): string[] => [
  ...(metadata.log === false ?
    []
  : remove_trigger_sql(metadata, tableSet)
      .split('\n')
      .map(sql => sql.replace(/;$/, ''))),
  `ALTER TABLE ${quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet))} DROP COLUMN ${quote_sql_identifier(column)}`
];

/**
 * 在调用方的事务里，把已有的业务表升级到实体现在的结构（契约见 `AiaoRxAdapterLocalBase.upgradeEntityTables`）。
 *
 * @param adapter - 适配器实例
 * @param executor - 本适配器上一个事务的执行器；应用迁移已经在里面跑完
 * @param EntityTypes - 全部业务实体
 * @param branchId - 库此刻停着的分支，变更触发器记到它名下
 * @throws AiaoRxColumnDriftError 列对不上
 * @throws AiaoRxConstraintDriftError 存储约束对不上
 */
export const upgrade_entity_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  branchId: string
): Promise<void> => {
  const storageOf = (EntityType: EntityType) => getEntityStorageMetadata(adapter.rx, EntityType);
  const columns = await read_entity_columns(executor, tableSet, EntityTypes.map(storageOf));
  assertEntityColumns(
    columns.filter((table): table is EntityTableColumns => table !== undefined),
    {
      add: (metadata, column) => add_nullable_column_statements(adapter, metadata, column, tableSet),
      drop: drop_column_statements
    }
  );

  const missingTables = EntityTypes.filter((_, index) => columns[index] === undefined);
  if (missingTables.length > 0) {
    await executor.execute(await create_tables_sql(adapter, tableSet, missingTables, branchId));
  }
  await check_entity_constraints_sqlite(executor, tableSet, EntityTypes, storageOf);

  const triggers = EntityTypes.filter((_, index) => columns[index] !== undefined)
    .map(storageOf)
    .filter(({ log }) => log !== false)
    .map(metadata =>
      generate_table_trigger_sql(metadata, {
        branchId,
        tableSet,
        resolveEntityMetadata: adapter.encryptionContext.resolveEntityMetadata
      })
    );
  if (triggers.length > 0) await executor.execute(triggers.join('\n'));
};
