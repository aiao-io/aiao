import {
  assertEntityColumns,
  type EntityMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  MAIN_BRANCH_ID,
  migratedColumns,
  type MigrationColumn,
  migrationColumnProperty,
  type MigrationExecutor,
  resolveSchemaEntities,
  type SchemaEntities,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { check_entity_constraints_sqlite } from './check-entity-constraints.js';
import {
  add_column_sql,
  add_nullable_column_statements,
  add_nullable_property_sql,
  new_column_index_sql
} from './create_table_sql.js';
import { create_tables_sql } from './create_tables_sql.js';
import { has_table_column, read_entity_columns } from './read-entity-columns.js';
import { remove_trigger_sql } from './remove_trigger_sql.js';

/** 引导只动主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/** 试跑删列语句用的保存点。 */
const DROP_TRIAL = 'rx_drop_column_trial';

/** 用到这一列的索引。归一化索引里是表达式，目录不给列名，只能看建索引语句括号里的部分。 */
const INDEXES_USING_COLUMN_SQL = `
  SELECT name FROM sqlite_master AS m
  WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL
    AND (instr(substr(sql, instr(sql, '(')), ?) > 0
      OR EXISTS (SELECT 1 FROM pragma_index_info(m.name) AS i WHERE i.name = ? COLLATE NOCASE))`;

/**
 * 删掉一列的语句：SQLite 不让删触发器、索引还引用着的列，先摘掉它们；触发器在升级收尾时按新结构重建。
 *
 * 表级约束用到的列删不掉（建表时布尔、枚举、JSON 字段的取值检查就是表级的），目录里看不出来，所以在保存点里试跑
 * 一遍再还原，跑不通就没有语句可给。两列共用一个索引时两边都会列出它，所以带 `IF EXISTS`。
 */
const drop_column_statements = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  column: string
): Promise<string[]> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  const quotedColumn = quote_sql_identifier(column);
  const { results } = await executor.execute(INDEXES_USING_COLUMN_SQL, [tableName, quotedColumn, column]);
  const statements = [
    ...(metadata.log === false ?
      []
    : remove_trigger_sql(metadata, tableSet)
        .split('\n')
        .map(sql => sql.replace(/;$/, ''))),
    ...results
      .flatMap(({ rows }) => rows)
      .map(([name]) => `DROP INDEX IF EXISTS ${quote_sql_identifier(String(name))}`),
    `ALTER TABLE ${quote_sql_identifier(tableName)} DROP COLUMN ${quotedColumn}`
  ];
  await executor.execute(`SAVEPOINT ${DROP_TRIAL}`);
  try {
    for (const statement of statements) await executor.execute(statement);
    return statements;
  } catch {
    return [];
  } finally {
    await executor.execute(`ROLLBACK TO ${DROP_TRIAL}`);
    await executor.execute(`RELEASE ${DROP_TRIAL}`);
  }
};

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

const missing_tables = (states: readonly TableState[]): EntityType[] =>
  states.filter(([, columns]) => columns === undefined).map(([EntityType]) => EntityType);

/** 应用迁移里的 `addColumn`（契约见 `MigrationExecutor.addColumn`）。 */
const add_entity_column = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityType: EntityType,
  column: MigrationColumn
): Promise<boolean> => {
  const metadata = getEntityStorageMetadata(adapter.rx, EntityType);
  if ((await has_table_column(executor, tableSet, metadata, column.name)) !== false) return false;
  const property = migrationColumnProperty(metadata, column, () =>
    add_nullable_column_statements(adapter, metadata, column.name, tableSet)
  );
  await executor.execute(add_nullable_property_sql(metadata, property, tableSet));
  await adapter.rebuildChangeTriggers([EntityType], executor);
  return true;
};

/** 应用迁移里的 `ensureSchema`（契约见 `MigrationExecutor.ensureSchema`）：只建还没有的表，已有的表不比对。 */
const ensure_entity_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  { requested, referenced }: SchemaEntities
): Promise<void> => {
  const missing = missing_tables(await read_table_states(adapter, executor, [...requested, ...referenced]));
  // 触发器先记到根分支，紧接着就按库此刻停着的分支重建
  if (missing.length > 0) await executor.execute(await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID));
  await adapter.rebuildChangeTriggers([...new Set([...requested, ...missing])], executor);
};

/** 在普通事务的执行器上加上只有应用迁移能用的方法；返回的是同一个对象。 */
const with_schema_changes = (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  registered: readonly EntityType[]
): MigrationExecutor => {
  const methods: Pick<MigrationExecutor, 'addColumn' | 'ensureSchema'> = {
    addColumn: async (EntityType, column) => {
      const [requested] = resolveSchemaEntities([EntityType], registered).requested;
      return add_entity_column(adapter, executor, requested, column);
    },
    ensureSchema: async EntityTypes =>
      ensure_entity_tables(adapter, executor, resolveSchemaEntities(EntityTypes, registered))
  };
  return Object.assign(executor, methods);
};

/**
 * 在调用方的事务里跑完应用迁移，再把已有的业务表升级到实体现在的结构（契约见 `AiaoRxAdapterLocalBase.upgradeEntityTables`）。
 *
 * @param adapter - 适配器实例
 * @param executor - 本适配器上一个事务的执行器
 * @param EntityTypes - 全部业务实体
 * @param migrate - 执行应用迁移
 * @throws AiaoRxColumnDriftError 有平台处理不了的列；抛出前平台自己的改表语句一条都没执行
 * @throws AiaoRxConstraintDriftError 存储约束对不上
 *
 * @remarks
 * 新表的变更触发器先记到根分支：引导收尾会按库此刻停着的分支重建它们。
 */
export const upgrade_entity_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  migrate: (executor: MigrationExecutor) => Promise<void>
): Promise<void> => {
  const before = await read_table_states(adapter, executor, EntityTypes);
  await migrate(with_schema_changes(adapter, executor, EntityTypes));
  const states = await read_table_states(adapter, executor, EntityTypes);
  const existing = states.flatMap(([, columns], index) =>
    columns ? [{ ...columns, migrated: migratedColumns(before[index][1], columns) }] : []
  );
  await assertEntityColumns(existing, {
    add: (metadata, column) => add_nullable_column_statements(adapter, metadata, column, tableSet),
    drop: (metadata, column) => drop_column_statements(executor, metadata, column)
  });
  const missing = missing_tables(states);
  const statements = [
    ...existing.flatMap(table =>
      table.missing.map(column => add_column_sql(adapter, table.metadata, column, tableSet))
    ),
    ...(missing.length > 0 ? [await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID)] : []),
    ...existing.flatMap(table => new_column_index_sql(table.metadata, table.missing, table.migrated, tableSet))
  ];
  if (statements.length > 0) await executor.execute(statements.join('\n'));
  await check_entity_constraints_sqlite(executor, tableSet, EntityTypes, EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
