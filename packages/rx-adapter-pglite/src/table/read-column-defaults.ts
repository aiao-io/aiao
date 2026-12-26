import { type ColumnDefaults, type EntityMetadata, WorktreeTableSet } from '@aiao/rx';
import { transformValuePGliteToJs } from '../pglite.utils.js';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';

/** 列名按 `name` 类型比，超过 63 字节的名字才认得出来（同 {@link readEntityColumns}）。 */
const DEFAULTS_SQL = `
  SELECT d."position", pg_catalog.pg_get_expr(x.adbin, x.adrelid) AS "expression",
    pg_catalog.format_type(a.atttypid, a.atttypmod) AS "type"
  FROM jsonb_to_recordset($3::jsonb) AS d("position" integer, "column" name)
  JOIN pg_catalog.pg_namespace AS n ON n.nspname = $1::name
  JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = $2::name AND c.relkind IN ('r', 'p')
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attname = d."column" AND a.attgenerated = ''
  JOIN pg_catalog.pg_attrdef AS x ON x.adrelid = c.oid AND x.adnum = a.attnum
`;

const QUOTED = /'(?:[^']|'')*'|"(?:[^"]|"")*"/g;

/** 要到写入时才算得出来：调用函数，或者当前时刻、当前用户。类型的长度与精度也写在括号里，里面只有数字。 */
const EVALUATED = /\w\s*\((?![\d\s,]+\))|\b(?:current_\w+|localtime\w*|session_user|user)\b/i;

const isConstant = (expression: string): boolean => !EVALUATED.test(expression.replace(QUOTED, "''"));

/**
 * 从表结构里读出主表各列给旧行的值（见 {@link ColumnDefaults}）。
 *
 * @param reader - 要读的库
 * @param metadata - 实体元数据
 * @returns 值已经转成属性的 JS 类型；加密字段不在里面
 *
 * @remarks
 * 与 sqlite-core 的同名函数同一口径：总是读主表集；目录里存的是表达式，交给库自己求值，按列的类型转一次。
 * 不转的话，`double precision` 列上的 `0.25` 单独求值是 `numeric`，读回来成了字符串。
 */
export const readColumnDefaults = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata
): Promise<ColumnDefaults> => {
  const properties = Array.from(metadata.propertyMap.values()).filter(({ encrypted }) => encrypted !== true);
  const { rows } = await reader.query<{ position: number; expression: string; type: string }>(DEFAULTS_SQL, [
    getSchemaName(metadata, WorktreeTableSet.MAIN),
    metadata.tableName,
    JSON.stringify(properties.map(({ columnName }, position) => ({ position, column: columnName })))
  ]);
  const filled = rows.filter(({ position, expression }) => isConstant(expression) || properties[position].nullable);
  if (filled.length === 0) return new Map();
  const list = filled
    .map(
      ({ position, expression, type }) => `(${isConstant(expression) ? expression : 'NULL'})::${type} AS "${position}"`
    )
    .join(', ');
  const [values] = (await reader.query<Record<string, unknown>>(`SELECT ${list}`)).rows;
  return new Map(
    filled.map(({ position }) => {
      const property = properties[position];
      return [property.name, transformValuePGliteToJs(values[position], property)];
    })
  );
};
