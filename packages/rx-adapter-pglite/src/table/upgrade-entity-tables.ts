import {
  assertEntityColumns,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  resolveSchemaEntities,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';
import { check_entity_constraints_pglite } from './check-entity-constraints.js';
import { addColumnStatements, addNullableColumnStatements } from './create_table_sql.js';
import { create_tables_statements } from './create_tables_sql.js';
import { readEntityColumns } from './read-entity-columns.js';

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
  const columns = await readEntityColumns(executor, tableSet, metadatas);
  return EntityTypes.map((EntityType, index) => [EntityType, columns[index]]);
};

/**
 * 补上缺的列、缺的表，再建新列的外键约束与索引；有补不了的列就抛错，一条语句都不执行。
 *
 * 新表的变更触发器先记到根分支：两个调用方随后都会按库此刻停着的分支重建它们。
 */
const completeTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  states: readonly TableState[]
): Promise<void> => {
  const existing = states.map(([, columns]) => columns).filter(columns => columns !== undefined);
  assertEntityColumns(existing, {
    add: (metadata, column) => addNullableColumnStatements(adapter, metadata, column, tableSet),
    drop: (metadata, column) => [
      `ALTER TABLE ${getTableNameByMetadata(metadata, tableSet)} DROP COLUMN ${quoteIdentifier(column)}`
    ]
  });
  const missingTables = states.filter(([, columns]) => columns === undefined).map(([EntityType]) => EntityType);
  const added = existing.map(({ metadata, missing }) => addColumnStatements(adapter, metadata, missing, tableSet));
  const statements = [
    ...added.flatMap(({ columns }) => columns),
    ...(missingTables.length > 0 ? await create_tables_statements(adapter, tableSet, missingTables) : []),
    ...added.flatMap(({ constraints }) => constraints)
  ];
  for (const statement of statements) await executor.queryRaw(statement);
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
export const ensureEntityTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  registered: readonly EntityType[]
): Promise<void> => {
  const { requested, referenced } = resolveSchemaEntities(EntityTypes, registered);
  const states = (await readTableStates(adapter, executor, [...requested, ...referenced]))
    .filter(([EntityType, columns]) => columns === undefined || requested.includes(EntityType))
    .map(([EntityType, columns]): TableState => [EntityType, columns && { ...columns, extra: [] }]);
  await executor.queryRaw(CHECK_CONSTRAINTS_NOW);
  await completeTables(adapter, executor, states);
  await adapter.rebuildChangeTriggers(
    states.map(([EntityType]) => EntityType),
    executor
  );
  // 还给迁移：后面的写入仍可以先写子行、再写父行
  await executor.queryRaw('SET CONSTRAINTS ALL DEFERRED');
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
export const upgradeEntityTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<void> => {
  await executor.queryRaw(CHECK_CONSTRAINTS_NOW);
  await completeTables(adapter, executor, await readTableStates(adapter, executor, EntityTypes));
  await check_entity_constraints_pglite(executor, tableSet, [...EntityTypes], EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
