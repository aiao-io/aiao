import type { EntityMetadata, WorktreeTableSet } from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { asStoredIdentifier, isMaybeTruncated } from '../stored-identifier.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';
import { declaredForeignKeys, foreignKeyConstraintName } from './create_table_sql.js';

/** 表上的单列外键：约束名与它管的列。 */
const FOREIGN_KEYS_SQL = `
  SELECT k.conname::text AS "name", a.attname::text AS "column"
  FROM pg_catalog.pg_constraint AS k
  JOIN pg_catalog.pg_class AS t ON t.oid = k.conrelid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = k.conkey[1]
  WHERE k.contype = 'f' AND cardinality(k.conkey) = 1
`;

/**
 * 给已有的外键列建外键约束的语句。约束名还被别的列占着的，先把那一条改成它自己那一列的名字。
 *
 * @param adapter - 适配器实例
 * @param reader - 当前事务的连接
 * @param metadata - 实体元数据
 * @param columnNames - 物理列名；不是外键的不出语句。列可以还没补上
 * @param tableSet - 哪一套业务表
 * @returns 每条语句带分号
 *
 * @remarks
 * PostgreSQL 给列改名时不改约束名：关系改了名、新关系又叫旧名字，旧的那条管的仍是改过名的列，删掉它，
 * 那一列从此可以引用不存在的行。让出来的名字也可能被占着（一连改了几次名），所以一路让下去，从最后一条改起。
 *
 * 占着名字的就是这几列自己的，先删掉再建：迁移可能手写过一条，级联配置不一定与声明一样。
 */
export const foreignKeyConstraintStatements = async (
  adapter: AiaoRxAdapterPGlite,
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  columnNames: readonly string[],
  tableSet: WorktreeTableSet
): Promise<string[]> => {
  const declared = declaredForeignKeys(adapter, metadata, columnNames, tableSet);
  if (declared.length === 0) return [];
  const bindings = [getSchemaName(metadata, tableSet), metadata.tableName];
  const { rows } = await reader.query<{ name: string; column: string }>(FOREIGN_KEYS_SQL, bindings);
  const holders = new Map(rows.map(({ name, column }) => [name, column]));
  const nameOf = (column: string): string => asStoredIdentifier(foreignKeyConstraintName(metadata, column));
  const alter = `ALTER TABLE ${getTableNameByMetadata(metadata, tableSet)}`;
  const drop = (name: string): string => `${alter} DROP CONSTRAINT ${quoteIdentifier(name)};`;

  const own = new Set(declared.map(({ column }) => asStoredIdentifier(column)));
  const moved: string[] = [];
  /** 已经分到自己名字的列；同一列上再有一条，是多余的 */
  const settled = new Set<string>();
  // 这几列要用的名字，与途中让出来的名字；Set 遍历时能走到新加进来的项
  const wanted = new Set(declared.map(({ column }) => nameOf(column)));
  for (const name of wanted) {
    const holder = holders.get(name);
    if (holder === undefined) continue;
    const target = nameOf(holder);
    // 截短之后是同一个名字，让不开：不动它，由建约束的那条语句报错
    if (target === name && !own.has(holder)) continue;
    if (own.has(holder) || settled.has(holder) || holders.get(target) === holder) {
      moved.push(drop(name));
      continue;
    }
    settled.add(holder);
    moved.push(`${alter} RENAME CONSTRAINT ${quoteIdentifier(name)} TO ${quoteIdentifier(target)};`);
    wanted.add(target);
  }
  return [...moved.reverse(), ...declared.map(({ create }) => create)];
};

/** 表上用着这一列的外键，不管有几列。 */
const FOREIGN_KEYS_USING_SQL = `
  SELECT k.conname::text AS "name"
  FROM pg_catalog.pg_constraint AS k
  JOIN pg_catalog.pg_class AS t ON t.oid = k.conrelid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = ANY (k.conkey) AND a.attname = $3::text::name
  WHERE k.contype = 'f'
  ORDER BY 1
`;

/**
 * 用着这一列的外键里，实体的 `foreignKeys` 仍用同一个名字声明着的。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 列所在的实体
 * @param column - 物理列名
 * @param tableSet - 哪一套业务表
 * @returns 约束名
 *
 * @remarks
 * 删掉这一列，PostgreSQL 会把约束一起删掉，级联也没了，不报错；平台不给已有的表补复合外键，所以不会建回来。
 *
 * 约束名里带着建表时的表名，表改了名它不变。名字的开头是现在的表名又多出一段的，是名字更长的另一条外键，不算；其余对不上
 * 表名的，与截短过、看不出结尾的，都当成仍声明着的。
 */
export const declaredForeignKeysUsing = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  column: string,
  tableSet: WorktreeTableSet
): Promise<string[]> => {
  const { tableName, foreignKeys = [] } = metadata;
  if (foreignKeys.length === 0) return [];
  const bindings = [getSchemaName(metadata, tableSet), tableName, column];
  const { rows } = await reader.query<{ name: string }>(FOREIGN_KEYS_USING_SQL, bindings);
  const isDeclared = (stored: string): boolean =>
    foreignKeys.some(({ name }) => {
      const ending = `_${name}_fk`;
      if (stored === asStoredIdentifier(`${tableName}${ending}`)) return true;
      if (stored.startsWith(`${tableName}_`)) return false;
      return stored.endsWith(ending) || isMaybeTruncated(stored);
    });
  return rows.map(({ name }) => name).filter(isDeclared);
};
