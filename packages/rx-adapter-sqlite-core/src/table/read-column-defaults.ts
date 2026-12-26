import {
  type ColumnDefaults,
  type EntityMetadata,
  type EntityPropertyMetadata,
  PropertyType,
  WorktreeTableSet
} from '@aiao/rx';
import type { SQLiteCompatibleType, SqliteResult } from '../sqlite-core.interface.js';
import { transformValueSqliteToJs } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';

/** 能读表结构的一方：适配器，或者它在事务里的门面。 */
interface SqliteReader {
  query(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult>;
}

/** 括在引号、方括号里的文字。 */
const QUOTED = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/g;

/** `CAST` 里类型的长度与精度，如 `AS VARCHAR(10)`；不是函数调用。 */
const TYPE_LENGTH = /\bas\s+[a-z][\w\s]*\([\d\s,]+\)/gi;

/** 要到写入时才算得出来的：当前时刻，以及 `cast` 之外的函数。给已有的表加列时 SQLite 不收，旧行没有这样的值。 */
const EVALUATED = /\bcurrent_(?:time|date|timestamp)\b|\b(?!cast\b)[a-z_]\w*\s*\(/i;

/** 应用手写的语句里，双引号、反引号、方括号括着的，还有不带引号的词，SQLite 都当成文本。非 ASCII 的字符都算词的一部分。 */
const NAME =
  /^(?:"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]|(?!(?:null|true|false)$)([a-z_\u{80}-\u{10ffff}][\w$\u{80}-\u{10ffff}]*))$/iu;

/** 十进制的数字，正号不算在里面。 */
const NUMBER = /^\+?(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/i;

/** 列的类型对应的存储倾向，按 SQLite 判断的先后排；`undefined` 是照原样存。 */
const AFFINITIES: readonly (readonly [RegExp, string | undefined])[] = [
  [/int/i, 'INTEGER'],
  [/char|clob|text/i, 'TEXT'],
  [/blob|^$/i, undefined],
  [/real|floa|doub/i, 'REAL'],
  [/^/, 'NUMERIC']
];

const constantSql = (expression: string): string => {
  if (EVALUATED.test(expression.replace(QUOTED, "''").replace(TYPE_LENGTH, ''))) return 'NULL';
  const [, quoted, backquoted, bracketed, word] = NAME.exec(expression) ?? [];
  const text = quoted?.replaceAll('""', '"') ?? backquoted?.replaceAll('``', '`') ?? bracketed ?? word;
  // 括号另起一行：表达式可能以行注释结尾
  return text === undefined ? `(${expression}\n)` : `'${text.replaceAll("'", "''")}'`;
};

/** 默认值存进这一列之后的样子：转得成列的类型就转，转不成的照原样存；文本列里的数字存的是原文。 */
const storedSql = (type: string, expression: string): string => {
  const affinity = AFFINITIES.find(([pattern]) => pattern.test(type))?.[1];
  const number = NUMBER.exec(expression)?.[1];
  if (affinity === 'TEXT' && number !== undefined) return `'${number}'`;
  const constant = constantSql(expression);
  if (affinity === undefined) return constant;
  const converted = `CAST(${constant} AS ${affinity})`;
  return `CASE WHEN ${constant} IS ${converted} THEN ${converted} ELSE ${constant} END`;
};

/** 存着的是不是这个字段的值。`json` 是文本里那段 JSON 的类型，不是合法的 JSON 时为空。 */
const isValueOf = (type: EntityPropertyMetadata['type'], value: unknown, storage: unknown, json: unknown): boolean => {
  switch (type) {
    case PropertyType.boolean:
      return storage === 'integer' && (Number(value) === 0 || Number(value) === 1);
    case PropertyType.integer:
    case PropertyType.bigint:
      return storage === 'integer';
    case PropertyType.number:
      return storage === 'integer' || storage === 'real';
    case PropertyType.binary:
      return storage === 'blob';
    case PropertyType.json:
      return typeof json === 'string';
    case PropertyType.keyValue:
      return json === 'object';
    case PropertyType.numberArray:
    case PropertyType.stringArray:
      return json === 'array';
    default:
      return storage === 'text';
  }
};

/** `undefined` 是当作列上没有默认值。 */
const readValue = (property: EntityPropertyMetadata, [value, storage, json]: readonly unknown[]): unknown => {
  if (value === null) return property.nullable ? null : undefined;
  if (!isValueOf(property.type, value, storage, json)) return undefined;
  return transformValueSqliteToJs(value, property) ?? undefined;
};

/**
 * 从表结构里读出主表各列给旧行的值（见 {@link ColumnDefaults}）。
 *
 * @param reader - 要读的库
 * @param metadata - 实体元数据
 * @returns 值已经转成属性的 JS 类型；加密字段不在里面
 *
 * @remarks
 * 总是读主表集：可写检出位的表按现在的声明新建，列上的默认值不是旧行当时得到的那个。
 *
 * 目录里存的是 SQL 文本，交给库自己求值；按列在库里的类型转一次，与写进表里得到的值一样。
 *
 * SQLite 改不了已有列的默认值，字段换过类型的，留着的还是旧类型的。它不是现在这个类型的值就不列，当作列上没有默认值。
 */
export const read_column_defaults = async (reader: SqliteReader, metadata: EntityMetadata): Promise<ColumnDefaults> => {
  const { results } = await reader.query(
    'SELECT name, dflt_value, type FROM pragma_table_xinfo(?) WHERE dflt_value IS NOT NULL',
    [get_table_name_by_metadata(metadata, WorktreeTableSet.MAIN)]
  );
  // 大小写在这里转：SQLite 的 lower() 只认英文字母，与下面查的时候对不上
  const stored = new Map(
    results
      .flatMap(({ rows }) => rows)
      .map(([name, sql, type]) => [String(name).toLowerCase(), storedSql(String(type), String(sql))])
  );
  const filled = Array.from(metadata.propertyMap.values()).flatMap(property => {
    const sql = stored.get(property.columnName.toLowerCase());
    return property.encrypted === true || sql === undefined ? [] : [{ property, sql }];
  });
  if (filled.length === 0) return new Map();
  const values = await reader.query(
    'SELECT value, typeof(value), ' +
      `CASE WHEN typeof(value) = 'text' AND json_valid(value) THEN json_type(value) END FROM (` +
      filled.map(({ sql }, position) => `SELECT ${position} AS position, ${sql} AS value`).join(' UNION ALL ') +
      ') ORDER BY position'
  );
  const rows = values.results.flatMap(result => result.rows);
  return new Map(
    filled.flatMap(({ property }, position) => {
      const value = readValue(property, rows[position]);
      return value === undefined ? [] : [[property.name, value] as const];
    })
  );
};
