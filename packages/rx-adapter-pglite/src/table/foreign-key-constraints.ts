import type { EntityMetadata, WorktreeTableSet } from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { asStoredIdentifier } from '../stored-identifier.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';
import { type CompositeForeignKey, declaredForeignKeys, foreignKeyConstraintName } from './create_table_sql.js';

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

/** 表上用着这一列的复合外键。编号用 `oid` 与列号：表、约束、列后来改了名也认得出。 */
const COMPOSITE_FOREIGN_KEYS_SQL = `
  SELECT k.oid::integer AS "id", k.conname::text AS "name", k.conrelid::integer AS "table",
    k.confrelid::integer AS "target", to_jsonb(k.conkey) AS "columns"
  FROM pg_catalog.pg_constraint AS k
  JOIN pg_catalog.pg_class AS t ON t.oid = k.conrelid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = ANY (k.conkey) AND a.attname = $3::text::name
  WHERE k.contype = 'f' AND cardinality(k.conkey) > 1
  ORDER BY 2
`;

/** 一条复合外键：约束名，以及它自己、所在的表、引用的表与管的列在系统目录里的编号。 */
export interface StoredCompositeForeignKey {
  readonly id: number;
  readonly name: string;
  readonly table: number;
  readonly target: number;
  readonly columns: readonly number[];
}

/**
 * 用着这一列的复合外键。删掉这一列，PostgreSQL 会把它们一起删掉，级联也没了，不报错。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 列所在的实体
 * @param column - 物理列名
 * @param tableSet - 哪一套业务表
 */
export const compositeForeignKeysUsing = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  column: string,
  tableSet: WorktreeTableSet
): Promise<StoredCompositeForeignKey[]> => {
  const bindings = [getSchemaName(metadata, tableSet), metadata.tableName, column];
  return (await reader.query<StoredCompositeForeignKey>(COMPOSITE_FOREIGN_KEYS_SQL, bindings)).rows;
};

/** 一张表上现在的外键，管的列与引用的列两两对应。 */
const COLUMN_PAIRS_SQL = `
  SELECT k.oid::integer AS "id", k.confrelid::integer AS "target",
    jsonb_agg(jsonb_build_array(a.attname::text, r.attname::text)) AS "pairs"
  FROM pg_catalog.pg_constraint AS k
  CROSS JOIN LATERAL unnest(k.conkey, k.confkey) AS c("own", "other")
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = k.conrelid AND a.attnum = c."own"
  JOIN pg_catalog.pg_attribute AS r ON r.attrelid = k.confrelid AND r.attnum = c."other"
  WHERE k.contype = 'f' AND k.conrelid = $1::integer::oid
  GROUP BY k.oid, k.confrelid
`;

/** 这几个列号里还在的列，按现在的名字。 */
const REMAINING_COLUMNS_SQL = `
  SELECT a.attname::text AS "column"
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = $1::integer::oid AND NOT a.attisdropped
    AND a.attnum IN (SELECT n."number"::smallint FROM jsonb_array_elements_text($2::jsonb) AS n("number"))
`;

const pairsKey = (pairs: readonly (readonly string[])[]): string =>
  JSON.stringify(pairs.map(pair => JSON.stringify(pair)).sort());

/** 实体声明的复合外键，连同它引用的那张表的编号；那张表还没建的是 `undefined`。 */
export type TargetedForeignKey = CompositeForeignKey & { readonly target: number | undefined };

/**
 * 随列一起删掉的这条复合外键，实体仍声明着、现在却不在的是哪几条。
 *
 * @param reader - 当前事务的连接
 * @param lost - 删列时一起没了的那一条
 * @param declared - 那张表的实体声明的复合外键
 * @returns 要建回来的；实体不再声明它，或者已经建回来了，就是空的
 *
 * @remarks
 * 约束名里带着建表时的表名，对不上，所以按引用的表与管的列认：引用同一张表、管的列都在它剩下的列里的，就是它。
 * 还管着别的列的不算：那是另一条，列是后来用 `addColumn` 补的话，这个库里从来没有过它的约束，不是这次丢的。
 *
 * 有没有建回来只看列与引用的列是不是一一对得上，叫什么名字都行。
 */
export const lostDeclaredForeignKeys = async (
  reader: PGliteRowReader,
  lost: StoredCompositeForeignKey,
  declared: readonly TargetedForeignKey[]
): Promise<TargetedForeignKey[]> => {
  const candidates = declared.filter(({ target }) => target === lost.target);
  if (candidates.length === 0) return [];
  const present = (
    await reader.query<{ id: number; target: number; pairs: [string, string][] }>(COLUMN_PAIRS_SQL, [lost.table])
  ).rows;
  if (present.some(({ id }) => id === lost.id)) return [];
  const bindings = [lost.table, JSON.stringify(lost.columns)];
  const { rows } = await reader.query<{ column: string }>(REMAINING_COLUMNS_SQL, bindings);
  const remaining = new Set(rows.map(({ column }) => column));
  const kept = new Set(present.filter(({ target }) => target === lost.target).map(({ pairs }) => pairsKey(pairs)));
  return candidates.filter(({ columns, mappedColumns }) => {
    const pairs = columns.map((column, index) => [column, mappedColumns[index]].map(asStoredIdentifier));
    return pairs.every(([column]) => remaining.has(column)) && !kept.has(pairsKey(pairs));
  });
};
