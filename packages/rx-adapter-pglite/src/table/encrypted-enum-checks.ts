import { type EntityMetadata, PropertyType, type WorktreeTableSet } from '@aiao/rx';
import { quoteIdentifier } from '../pglite.utils.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';

/**
 * 这几列上由数据库起名、把取值限定成几个明文的检查：以前的建表语句给枚举列写的都是这个样子。只有一个取值的，
 * PostgreSQL 存成等于它；列是 `varchar` 的（后来才改成加密），前面多一层转换。
 *
 * 应用自己写的检查都有名字，或者写的是别的条件，对不上。
 */
const PLAINTEXT_CHECKS_SQL = `
  SELECT k.conname::text AS "name"
  FROM pg_catalog.pg_constraint AS k
  JOIN pg_catalog.pg_class AS t ON t.oid = k.conrelid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND k.conkey = ARRAY[a.attnum]
  JOIN jsonb_array_elements_text($3::jsonb) AS c("name") ON a.attname = c."name"::name
  CROSS JOIN LATERAL (
    VALUES ('CHECK ((' || quote_ident(a.attname)), ('CHECK (((' || quote_ident(a.attname) || ')::text')
  ) AS p("value")
  WHERE k.contype = 'c' AND k.conname ~ '_check[0-9]*$' AND (
    starts_with(pg_get_constraintdef(k.oid), p."value" || ' = ANY (')
    OR starts_with(pg_get_constraintdef(k.oid), p."value" || ' = ''')
  )
`;

/**
 * 删掉加密枚举列上的明文取值检查的语句。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 实体元数据
 * @param tableSet - 哪一套业务表
 * @returns 每条语句带分号；没有加密的枚举字段时不查
 *
 * @remarks
 * 列里存的是密文，永远不在明文的取值里：带着这条检查的列，除了空什么都写不进去。
 */
export const plaintextEnumCheckStatements = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
): Promise<string[]> => {
  const columns = Array.from(metadata.propertyMap.values())
    .filter(({ type, encrypted }) => type === PropertyType.enum && encrypted === true)
    .map(({ columnName }) => columnName);
  if (columns.length === 0) return [];
  const bindings = [getSchemaName(metadata, tableSet), metadata.tableName, JSON.stringify(columns)];
  const { rows } = await reader.query<{ name: string }>(PLAINTEXT_CHECKS_SQL, bindings);
  return rows.map(
    ({ name }) => `ALTER TABLE ${getTableNameByMetadata(metadata, tableSet)} DROP CONSTRAINT ${quoteIdentifier(name)};`
  );
};
