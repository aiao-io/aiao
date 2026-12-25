import {
  assertEntityColumns,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';
import { executeSwitchStatements } from '../version/execute_switch_statements.js';
import { readBranchIdForNewTables } from '../version/read_current_branch_id.js';
import { generateBranchTriggerSqlFor } from '../version/switch_branch.js';
import { check_entity_constraints_pglite } from './check-entity-constraints.js';
import { addNullableColumnStatements } from './create_table_sql.js';
import { create_tables_statements } from './create_tables_sql.js';
import { readEntityColumns } from './read-entity-columns.js';

/** 引导只动主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/**
 * 在调用方的事务里，把已有的业务表升级到实体现在的结构（契约见 `AiaoRxAdapterLocalBase.upgradeEntityTables`）。
 *
 * @param adapter - 适配器实例
 * @param executor - 本适配器上一个事务的执行器；应用迁移已经在里面跑完
 * @param EntityTypes - 全部业务实体
 * @throws AiaoRxColumnDriftError 列对不上
 * @throws AiaoRxConstraintDriftError 存储约束对不上
 */
export const upgradeEntityTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<void> => {
  // 事务里的外键检查推迟到提交；迁移写过的表有没检查完的外键时，PostgreSQL 不让改它的结构
  await executor.queryRaw('SET CONSTRAINTS ALL IMMEDIATE');

  const storageOf = (EntityType: EntityType) => getEntityStorageMetadata(adapter.rx, EntityType);
  const columns = await readEntityColumns(executor, tableSet, EntityTypes.map(storageOf));
  assertEntityColumns(
    columns.filter((table): table is EntityTableColumns => table !== undefined),
    {
      add: (metadata, column) => addNullableColumnStatements(adapter, metadata, column, tableSet),
      drop: (metadata, column) => [
        `ALTER TABLE ${getTableNameByMetadata(metadata, tableSet)} DROP COLUMN ${quoteIdentifier(column)}`
      ]
    }
  );

  const missingTables = EntityTypes.filter((_, index) => columns[index] === undefined);
  if (missingTables.length > 0) {
    for (const statement of await create_tables_statements(adapter, tableSet, missingTables)) {
      await executor.queryRaw(statement);
    }
  }
  await check_entity_constraints_pglite(executor, tableSet, [...EntityTypes], storageOf);

  // 必须用执行器的门面读写：队列只有一个槽位，正被本事务占着
  const branchId = await readBranchIdForNewTables(executor.adapter);
  const triggers = generateBranchTriggerSqlFor(adapter, tableSet, branchId, [...EntityTypes]);
  await executeSwitchStatements(executor.adapter, triggers);
};
