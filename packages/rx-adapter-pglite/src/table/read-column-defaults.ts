import {
  type ColumnDefaults,
  type EntityMetadata,
  type EntityPropertyMetadata,
  PropertyType,
  WorktreeTableSet
} from '@aiao/rx';
import { transformValuePGliteToJs } from '../pglite.utils.js';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';

/** 列名按 `name` 类型比，超过 63 字节的名字才认得出来（同 {@link readEntityColumns}）。 */
const DEFAULTS_SQL = `
  SELECT d."position", a.attnotnull AS "notNull", pg_catalog.pg_get_expr(x.adbin, x.adrelid) AS "expression",
    pg_catalog.format_type(a.atttypid, a.atttypmod) AS "type"
  FROM jsonb_to_recordset($3::jsonb) AS d("position" integer, "column" name)
  JOIN pg_catalog.pg_namespace AS n ON n.nspname = $1::name
  JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = $2::name AND c.relkind IN ('r', 'p')
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attname = d."column" AND a.attgenerated = ''
  LEFT JOIN pg_catalog.pg_attrdef AS x ON x.adrelid = c.oid AND x.adnum = a.attnum
`;

interface ColumnRow {
  readonly position: number;
  readonly notNull: boolean;
  /** 列上没有默认值就是空 */
  readonly expression: string | null;
  readonly type: string;
}

const QUOTED = /'(?:[^']|'')*'|"(?:[^"]|"")*"/g;

/** 要到写入时才算得出来：调用函数，或者当前时刻、当前用户。类型的长度与精度也写在括号里，里面只有数字。 */
const EVALUATED = /\w\s*\((?![\d\s,]+\))|\b(?:current_\w+|localtime\w*|session_user|user)\b/i;

const isConstant = (expression: string): boolean => !EVALUATED.test(expression.replace(QUOTED, "''"));

/**
 * 列上的默认值转成属性的值。
 *
 * 0.0.32 及更早的版本建表时，把 JSON 字段默认的空数组写成了 `'{}'`，存进去是空对象；那里的旧记录要补的还是空数组。
 */
const readValue = (property: EntityPropertyMetadata, stored: unknown): unknown => {
  const value: unknown = transformValuePGliteToJs(stored, property);
  const declared: unknown = property.default;
  const isEmptyList = property.type === PropertyType.json && Array.isArray(declared) && declared.length === 0;
  return isEmptyList && JSON.stringify(value) === '{}' ? [] : value;
};

/**
 * 从表结构里读出主表各列在重放旧记录时要用到的情况（见 {@link ColumnDefaults}）。
 *
 * @param reader - 要读的库
 * @param metadata - 实体元数据
 * @returns 值已经转成属性的 JS 类型
 *
 * @remarks
 * 与 sqlite-core 的同名函数同一口径：总是读主表集；目录里存的是表达式，交给库自己求值，按列的类型转一次。
 * 不转的话，`double precision` 列上的 `0.25` 单独求值是 `numeric`，读回来成了字符串。
 *
 * PostgreSQL 换列的类型时，默认值跟着换，所以用不上的只有加密列上的明文。
 */
export const readColumnDefaults = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata
): Promise<ColumnDefaults> => {
  const properties = Array.from(metadata.propertyMap.values());
  const foreignKeys = metadata.foreignKeyNames.map((name, index) => ({
    name,
    columnName: metadata.foreignKeyColumnNames[index]
  }));
  const fields = [...properties, ...foreignKeys];
  const { rows } = await reader.query<ColumnRow>(DEFAULTS_SQL, [
    getSchemaName(metadata, WorktreeTableSet.MAIN),
    metadata.tableName,
    JSON.stringify(fields.map(({ columnName }, position) => ({ position, column: columnName })))
  ]);
  const notNull = new Set(rows.filter(row => row.notNull).map(({ position }) => fields[position].name));
  const columns = rows
    .filter(({ position }) => position < properties.length)
    .map(row => ({ ...row, property: properties[row.position] }));
  const unusable = new Set(
    columns
      .filter(({ property, expression }) => property.encrypted === true && expression !== null)
      .map(({ property }) => property.name)
  );
  const readable = columns.flatMap(({ position, property, expression, type }) => {
    if (expression === null || property.encrypted === true) return [];
    if (isConstant(expression)) return [{ property, sql: `(${expression})::${type} AS "${position}"`, position }];
    // 非空的列上，写入时才算得出来的默认值给不了旧行
    const isEmpty = property.nullable && !notNull.has(property.name);
    return isEmpty ? [{ property, sql: `NULL::${type} AS "${position}"`, position }] : [];
  });
  if (readable.length === 0) return { values: new Map(), unusable, notNull };
  const list = readable.map(({ sql }) => sql).join(', ');
  const [evaluated] = (await reader.query<Record<string, unknown>>(`SELECT ${list}`)).rows;
  const values = new Map(
    readable.map(({ property, position }) => [property.name, readValue(property, evaluated[position])])
  );
  return { values, unusable, notNull };
};
