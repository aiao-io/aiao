import { type EntityMetadata, type EntityType, getEntityMetadata, type WorktreeTableSet } from '@aiao/rx';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';

/** SQLite 的标识符不分大小写：应用手写的 `ADD COLUMN Level` 与声明的 `level` 是同一列。 */
const columnKey = (table: string, column: string): string => `${table}\u0000${column.toLowerCase()}`;

const declaredColumns = (metadata: EntityMetadata): string[] => [
  ...Array.from(metadata.propertyMap.values(), property => property.columnName),
  ...(metadata.foreignKeyColumnNames ?? metadata.foreignKeyNames)
];

/**
 * 表已经在库里、声明的列也一列不缺的实体。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param EntityTypes - 候选实体
 * @returns 结构齐了的那些，保持原来的顺序
 *
 * @remarks
 * 一次查完全部表：客户端常在 Worker 或另一个进程里，逐表查就是逐表往返。
 */
export const entities_with_all_columns = async (
  executor: SqlExecutor,
  tableSet: WorktreeTableSet,
  EntityTypes: readonly EntityType[]
): Promise<EntityType[]> => {
  const tableOf = (EntityType: EntityType) => get_table_name_by_metadata(getEntityMetadata(EntityType), tableSet);
  const { results } = await executor.execute(
    `SELECT t.value, c.name FROM json_each(?) AS t JOIN pragma_table_info(t.value) AS c`,
    [JSON.stringify(EntityTypes.map(tableOf))]
  );
  const existing = new Set(
    results.flatMap(result => result.rows).map(([table, column]) => columnKey(String(table), String(column)))
  );
  return EntityTypes.filter(EntityType =>
    declaredColumns(getEntityMetadata(EntityType)).every(column => existing.has(columnKey(tableOf(EntityType), column)))
  );
};
