import {
  assertEntityColumns,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  migratedColumns,
  type MigrationColumn,
  migrationColumnProperty,
  type MigrationExecutor,
  resolveSchemaEntities,
  type SchemaEntities,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';
import { check_entity_constraints_pglite } from './check-entity-constraints.js';
import {
  addColumnStatements,
  addNullableColumnStatements,
  addNullablePropertySql,
  newColumnIndexStatements
} from './create_table_sql.js';
import { create_tables_statements } from './create_tables_sql.js';
import { hasTableColumn, readEntityColumns } from './read-entity-columns.js';

/** 引导只动主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/** 事务里的外键检查推迟到提交；迁移写过的表有没检查完的外键时，PostgreSQL 不让改它的结构。 */
const CHECK_CONSTRAINTS_NOW = 'SET CONSTRAINTS ALL IMMEDIATE';

/** 一个实体与它那张表的现状；表还没建时是 `undefined`。 */
type TableState = readonly [EntityType, EntityTableColumns | undefined];

const readTableStates = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<TableState[]> => {
  const metadatas = EntityTypes.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
  const columns = await readEntityColumns(executor.adapter, tableSet, metadatas);
  return EntityTypes.map((EntityType, index) => [EntityType, columns[index]]);
};

const missingTables = (states: readonly TableState[]): EntityType[] =>
  states.filter(([, columns]) => columns === undefined).map(([EntityType]) => EntityType);

/**
 * 在迁移途中改表结构：先把推迟的外键检查做完再改，改完还给迁移，后面的写入仍可以先写子行、再写父行。
 *
 * 中途出错不用还原：这个后端上任何一条语句失败，整个事务都不能再用了。
 */
const alterDuringMigration = async (executor: PGliteTransactionExecutor, alter: () => Promise<void>): Promise<void> => {
  await executor.queryRaw(CHECK_CONSTRAINTS_NOW);
  await alter();
  await executor.queryRaw('SET CONSTRAINTS ALL DEFERRED');
};

/** 应用迁移里的 `addColumn`（契约见 `MigrationExecutor.addColumn`）。 */
const addEntityColumn = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityType: EntityType,
  column: MigrationColumn
): Promise<boolean> => {
  const metadata = getEntityStorageMetadata(adapter.rx, EntityType);
  if ((await hasTableColumn(executor.adapter, tableSet, metadata, column.name)) !== false) return false;
  const property = migrationColumnProperty(metadata, column, () =>
    addNullableColumnStatements(adapter, metadata, column.name, tableSet)
  );
  await alterDuringMigration(executor, async () => {
    await executor.queryRaw(addNullablePropertySql(metadata, property, tableSet));
    await adapter.rebuildChangeTriggers([EntityType], executor);
  });
  return true;
};

/** 应用迁移里的 `ensureSchema`（契约见 `MigrationExecutor.ensureSchema`）：只建还没有的表，已有的表不比对。 */
const ensureEntityTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  { requested, referenced }: SchemaEntities
): Promise<void> => {
  const missing = missingTables(await readTableStates(adapter, executor, [...requested, ...referenced]));
  await alterDuringMigration(executor, async () => {
    // 触发器先记到根分支，紧接着就按库此刻停着的分支重建
    const statements = missing.length > 0 ? await create_tables_statements(adapter, tableSet, missing) : [];
    for (const statement of statements) await executor.queryRaw(statement);
    await adapter.rebuildChangeTriggers([...new Set([...requested, ...missing])], executor);
  });
};

/** 在普通事务的执行器上加上只有应用迁移能用的方法；返回的是同一个对象。 */
const withSchemaChanges = (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  registered: readonly EntityType[]
): MigrationExecutor => {
  const methods: Pick<MigrationExecutor, 'addColumn' | 'ensureSchema'> = {
    addColumn: async (EntityType, column) => {
      const [requested] = resolveSchemaEntities([EntityType], registered).requested;
      return addEntityColumn(adapter, executor, requested, column);
    },
    ensureSchema: async EntityTypes =>
      ensureEntityTables(adapter, executor, resolveSchemaEntities(EntityTypes, registered))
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
export const upgradeEntityTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  migrate: (executor: MigrationExecutor) => Promise<void>
): Promise<void> => {
  const before = await readTableStates(adapter, executor, EntityTypes);
  await migrate(withSchemaChanges(adapter, executor, EntityTypes));
  await executor.queryRaw(CHECK_CONSTRAINTS_NOW);
  const states = await readTableStates(adapter, executor, EntityTypes);
  const existing = states.flatMap(([, columns], index) =>
    columns ? [{ ...columns, migrated: migratedColumns(before[index][1], columns) }] : []
  );
  await assertEntityColumns(existing, {
    add: (metadata, column) => addNullableColumnStatements(adapter, metadata, column, tableSet),
    drop: async (metadata, column) => [
      `ALTER TABLE ${getTableNameByMetadata(metadata, tableSet)} DROP COLUMN ${quoteIdentifier(column)}`
    ]
  });
  const missing = missingTables(states);
  const added = existing.map(table => addColumnStatements(adapter, table.metadata, table.missing, tableSet));
  const statements = [
    ...added.flatMap(({ columns }) => columns),
    ...existing.flatMap(table =>
      newColumnIndexStatements(adapter, table.metadata, table.missing, table.migrated, tableSet)
    ),
    ...(missing.length > 0 ? await create_tables_statements(adapter, tableSet, missing) : []),
    ...added.flatMap(({ foreignKeys }) => foreignKeys)
  ];
  for (const statement of statements) await executor.queryRaw(statement);
  await check_entity_constraints_pglite(executor, tableSet, [...EntityTypes], EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
