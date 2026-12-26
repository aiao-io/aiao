import {
  type EntityMetadata,
  type EntityTableColumns,
  planReferencedIndexes,
  referencedColumnsOf,
  type ReferencedIndexPlan,
  type ReferencedKey,
  type WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';
import { type DeclaredIndex, declaredIndexes } from './create_table_sql.js';
import { readStoredIndexes } from './rebuild-indexes.js';

/**
 * 恰好由这几列组成的唯一索引有几个，不算点了名的那几个。带谓词的、按表达式建的、推迟检查的，外键引用不了。
 *
 * 列名按 `name` 类型比，超长的按同一条规则截短；`INCLUDE` 带上的列不算。
 */
const UNIQUE_INDEXES_SQL = `
  SELECT count(*)::integer AS "count"
  FROM pg_catalog.pg_index AS x
  JOIN pg_catalog.pg_class AS t ON t.oid = x.indrelid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid
  WHERE x.indisunique AND x.indimmediate AND x.indisvalid AND x.indexprs IS NULL AND x.indpred IS NULL
    AND i.relname <> ALL (ARRAY(SELECT r."name"::name FROM jsonb_array_elements_text($4::jsonb) AS r("name")))
    AND ARRAY(
      SELECT a.attname FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k("attnum", "position")
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = k."attnum"
      WHERE k."position" <= x.indnkeyatts ORDER BY a.attname
    ) = ARRAY(SELECT c."name"::name FROM jsonb_array_elements_text($3::jsonb) AS c("name") ORDER BY c."name"::name)
`;

const duplicatesSql = ({ target, columns }: ReferencedKey, tableSet: WorktreeTableSet): string => {
  const names = columns.map(quoteIdentifier);
  return (
    `SELECT count(*)::integer AS "count" FROM (SELECT 1 FROM ${getTableNameByMetadata(target, tableSet)} ` +
    `WHERE ${names.map(name => `${name} IS NOT NULL`).join(' AND ')} GROUP BY ${names.join(', ')} HAVING count(*) > 1) AS d`
  );
};

/**
 * 这些实体的复合外键引用着的旧列上，缺哪些唯一索引、能不能建。
 *
 * @param adapter - 适配器实例
 * @param reader - 当前事务的连接
 * @param tableSet - 看哪一套表
 * @param referencing - 外键所在的实体
 * @param tables - 旧表的现状
 *
 * @remarks
 * 只用看马上要建的表：已经带着外键的表，建它的时候 PostgreSQL 就要求有这个索引了。
 */
export const planReferencedIndexStatements = async (
  adapter: AiaoRxAdapterPGlite,
  reader: PGliteRowReader,
  tableSet: WorktreeTableSet,
  referencing: readonly EntityMetadata[],
  tables: readonly EntityTableColumns[]
): Promise<ReferencedIndexPlan<DeclaredIndex>> => {
  const count = async (sql: string, bindings: string[] = []): Promise<number> =>
    (await reader.query<{ count: number }>(sql, bindings)).rows[0].count;
  return planReferencedIndexes(referencedColumnsOf(referencing, tables), {
    dialect: 'postgres',
    isIndexed: async ({ target, columns }, except) => {
      const names = [JSON.stringify(columns), JSON.stringify(except)];
      return (await count(UNIQUE_INDEXES_SQL, [getSchemaName(target, tableSet), target.tableName, ...names])) > 0;
    },
    isOccupied: async (target, name) =>
      (await readStoredIndexes(reader, target, [name], tableSet)).some(({ referenced }) => referenced),
    declared: target => declaredIndexes(adapter, target, tableSet),
    countDuplicates: key => count(duplicatesSql(key, tableSet))
  });
};
