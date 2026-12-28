import { declaredColumnNames, type EntityMetadata, type EntityTableColumns, type WorktreeTableSet } from '@aiao/rx';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';

/**
 * 声明的列与表里的列对起来：两边都有的、只有声明的、只有表里的各一行。
 *
 * @remarks
 * 名字按 `name` 类型比：超过 63 字节的标识符建表时被 PostgreSQL 截短，转成 `name` 时按同一条规则截短，两边才对得上。
 */
const COLUMNS_SQL = `
  WITH declared AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb)
      AS d("position" integer, "schema" name, "table" name, "column" name, "label" text)
  ), existing AS (
    SELECT t."position", a.attname,
      a.attnotnull AND NOT a.atthasdef AND a.attidentity = '' AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_index AS x WHERE x.indrelid = c.oid AND x.indisprimary AND a.attnum = ANY (x.indkey)
      ) AS "required"
    FROM (SELECT DISTINCT "position", "schema", "table" FROM declared) AS t
    JOIN pg_catalog.pg_namespace AS n ON n.nspname = t."schema"
    JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = t."table" AND c.relkind IN ('r', 'p')
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  )
  SELECT COALESCE(d."position", e."position") AS "position", d."label" AS "declared",
    e.attname::text AS "existing", COALESCE(e."required", false) AS "required"
  FROM declared AS d
  FULL JOIN existing AS e ON e."position" = d."position" AND e.attname = d."column"
`;

interface ColumnRow {
  readonly position: number;
  readonly declared: string | null;
  readonly existing: string | null;
  /** 非空又没有默认值：没列出它的新增一律失败。主键不算：它改了名时报缺主键列，不能让人把旧的删掉 */
  readonly required: boolean;
}

/**
 * 读出已有的表与声明对不对得上。
 *
 * @param reader - 当前事务的连接
 * @param tableSet - 看哪一套表
 * @param metadatas - 要看的实体
 * @returns 每个实体一项，顺序与传入的相同；表还没建的是 `undefined`
 *
 * @remarks
 * 与 sqlite-core 的同名函数同一口径。一次查完全部表：客户端常在 Worker 或另一个进程里，逐表查就是逐表往返。
 */
export const readEntityColumns = async (
  reader: PGliteRowReader,
  tableSet: WorktreeTableSet,
  metadatas: readonly EntityMetadata[]
): Promise<(EntityTableColumns | undefined)[]> => {
  const declared = metadatas.flatMap((metadata, position) => {
    const schema = getSchemaName(metadata, tableSet);
    return declaredColumnNames(metadata).map(column => ({
      position,
      schema,
      table: metadata.tableName,
      column,
      label: column
    }));
  });
  const { rows } = await reader.query<ColumnRow>(COLUMNS_SQL, [JSON.stringify(declared)]);
  return metadatas.map((metadata, position) => {
    const columns = rows.filter(row => row.position === position);
    if (!columns.some(({ existing }) => existing !== null)) return undefined;
    const missing = new Set(columns.filter(({ existing }) => existing === null).map(row => row.declared));
    return {
      metadata,
      missing: declaredColumnNames(metadata).filter(column => missing.has(column)),
      extra: columns
        .filter(row => row.declared === null && row.required)
        .map(row => row.existing)
        .filter(column => column !== null)
    };
  });
};

const COLUMN_EXISTS_SQL = `
  SELECT count(*)::int AS "columns", (count(*) FILTER (WHERE a.attname = $3::text::name))::int AS "matches"
  FROM pg_catalog.pg_namespace AS n
  JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relkind IN ('r', 'p')
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE n.nspname = $1::text::name AND c.relname = $2::text::name
`;

/**
 * 表里有没有这一列；不看实体怎么声明。
 *
 * @param reader - 当前事务的连接
 * @param tableSet - 看哪一套表
 * @param metadata - 表所属的实体
 * @param column - 物理列名；超过 63 字节的按 PostgreSQL 截短后的名字比
 * @returns 表还没建时是 `undefined`
 */
export const hasTableColumn = async (
  reader: PGliteRowReader,
  tableSet: WorktreeTableSet,
  metadata: EntityMetadata,
  column: string
): Promise<boolean | undefined> => {
  const { rows } = await reader.query<{ columns: number; matches: number }>(COLUMN_EXISTS_SQL, [
    getSchemaName(metadata, tableSet),
    metadata.tableName,
    column
  ]);
  const [{ columns, matches }] = rows;
  return columns === 0 ? undefined : matches > 0;
};
