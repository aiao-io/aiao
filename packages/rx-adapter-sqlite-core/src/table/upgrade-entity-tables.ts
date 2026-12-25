import {
  assertEntityColumns,
  type EntityMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  MAIN_BRANCH_ID,
  resolveSchemaEntities,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { check_entity_constraints_sqlite } from './check-entity-constraints.js';
import { add_column_sql, add_nullable_column_statements, added_column_index_sql } from './create_table_sql.js';
import { create_tables_sql } from './create_tables_sql.js';
import { read_entity_columns } from './read-entity-columns.js';
import { remove_trigger_sql } from './remove_trigger_sql.js';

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

/** 一个实体与它那张表的现状；表还没建时是 `undefined`。 */
type TableState = readonly [EntityType, EntityTableColumns | undefined];

const read_table_states = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<TableState[]> => {
  const metadatas = EntityTypes.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
  const columns = await read_entity_columns(executor, tableSet, metadatas);
  return EntityTypes.map((EntityType, index) => [EntityType, columns[index]]);
};

/**
 * 补上缺的列、缺的表，再建新列的索引；有补不了的列就抛错，一条语句都不执行。
 *
 * 新表的变更触发器先记到根分支：两个调用方随后都会按库此刻停着的分支重建它们。
 */
const complete_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  states: readonly TableState[]
): Promise<void> => {
  const existing = states.map(([, columns]) => columns).filter(columns => columns !== undefined);
  assertEntityColumns(existing, {
    add: (metadata, column) => add_nullable_column_statements(adapter, metadata, column, tableSet),
    drop: drop_column_statements
  });
  const missingTables = states.filter(([, columns]) => columns === undefined).map(([EntityType]) => EntityType);
  const statements = [
    ...existing.flatMap(({ metadata, missing }) =>
      missing.map(column => add_column_sql(adapter, metadata, column, tableSet))
    ),
    ...(missingTables.length > 0 ? [await create_tables_sql(adapter, tableSet, missingTables, MAIN_BRANCH_ID)] : []),
    ...existing.flatMap(({ metadata, missing }) => added_column_index_sql(metadata, missing, tableSet))
  ];
  if (statements.length > 0) await executor.execute(statements.join('\n'));
};

/**
 * 应用迁移里的 `ensureSchema`（契约见 `MigrationExecutor.ensureSchema`）：只补这些实体，不查多出来的列与约束。
 *
 * @param adapter - 适配器实例
 * @param executor - 应用迁移所在的事务
 * @param EntityTypes - 迁移点名的实体
 * @param registered - 全部业务实体；点名的实体引用到、表还没建的从这里找
 * @throws AiaoRxColumnDriftError 有不能自动补的缺列
 */
export const ensure_entity_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  registered: readonly EntityType[]
): Promise<void> => {
  const { requested, referenced } = resolveSchemaEntities(EntityTypes, registered);
  const states = (await read_table_states(adapter, executor, [...requested, ...referenced]))
    .filter(([EntityType, columns]) => columns === undefined || requested.includes(EntityType))
    .map(([EntityType, columns]): TableState => [EntityType, columns && { ...columns, extra: [] }]);
  await complete_tables(adapter, executor, states);
  await adapter.rebuildChangeTriggers(
    states.map(([EntityType]) => EntityType),
    executor
  );
};

/**
 * 在调用方的事务里，把已有的业务表升级到实体现在的结构（契约见 `AiaoRxAdapterLocalBase.upgradeEntityTables`）。
 *
 * @param adapter - 适配器实例
 * @param executor - 本适配器上一个事务的执行器；应用迁移已经在里面跑完
 * @param EntityTypes - 全部业务实体
 * @throws AiaoRxColumnDriftError 有平台处理不了的列
 * @throws AiaoRxConstraintDriftError 存储约束对不上
 */
export const upgrade_entity_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<void> => {
  await complete_tables(adapter, executor, await read_table_states(adapter, executor, EntityTypes));
  await check_entity_constraints_sqlite(executor, tableSet, EntityTypes, EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
