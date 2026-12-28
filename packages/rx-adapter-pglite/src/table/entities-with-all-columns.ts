import { type EntityMetadata, type EntityType, getEntityMetadata, type WorktreeTableSet } from '@aiao/rx';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';

/**
 * 每个候选实体声明的列是不是都在它那张表上；表不在就是一列都不在。
 *
 * @remarks
 * 名字按 `name` 类型比：超过 63 字节的标识符建表时被 PostgreSQL 截短，转成 `name` 时按同一条规则截短，两边才对得上。
 */
const COMPLETE_ENTITIES_SQL = `
  SELECT declared."position"
  FROM jsonb_to_recordset($1::jsonb)
    AS declared("position" integer, "schema" name, "table" name, "column" name)
  LEFT JOIN (
    pg_catalog.pg_attribute AS a
    JOIN pg_catalog.pg_class AS c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  ) ON n.nspname = declared."schema" AND c.relname = declared."table" AND a.attname = declared."column"
    AND a.attnum > 0 AND NOT a.attisdropped
  GROUP BY declared."position"
  HAVING bool_and(a.attname IS NOT NULL)
`;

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
 * 与 sqlite-core 的同名函数同一口径。一次查完全部表：客户端常在 Worker 或另一个进程里，逐表查就是逐表往返。
 */
export const entitiesWithAllColumns = async (
  executor: PGliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  EntityTypes: readonly EntityType[]
): Promise<EntityType[]> => {
  const declared = EntityTypes.flatMap((EntityType, position) => {
    const metadata = getEntityMetadata(EntityType);
    const schema = getSchemaName(metadata, tableSet);
    return declaredColumns(metadata).map(column => ({ position, schema, table: metadata.tableName, column }));
  });
  const { rows } = await executor.queryRaw<{ position: number }>(COMPLETE_ENTITIES_SQL, [JSON.stringify(declared)]);
  const complete = new Set(rows.map(row => row.position));
  return EntityTypes.filter((_, position) => complete.has(position));
};
