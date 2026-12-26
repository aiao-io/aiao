import {
  AiaoRxError,
  assertIndexesReplaceable,
  declaredColumnNames,
  type EntityMetadata,
  planIndexRebuild,
  type RebuiltIndexes,
  sameColumns,
  type StoredIndex,
  type WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { asStoredIdentifier, MAX_IDENTIFIER_BYTES } from '../stored-identifier.js';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';
import { type DeclaredIndex, declaredIndexes, normalizedIndexColumns } from './create_table_sql.js';

/**
 * 库里叫这些名字的索引，与这张表上别的唯一索引。索引名在一个 schema 里只能有一个，所以叫这些名字的，连别的表上的也读出来。
 *
 * 名字按 `name` 类型比，超长的按同一条规则截短；`INCLUDE` 带上的列不算。没建成的索引（`indisvalid`）什么都保证不了，
 * 当成只管一部分行的。
 */
const STORED_INDEXES_SQL = `
  SELECT coalesce(w."name", i.relname::text) AS "name", CASE WHEN t.relname <> $2::text::name THEN t.relname::text END AS "otherTable",
    x.indisunique AS "unique", x.indpred IS NOT NULL OR NOT x.indisvalid AS "partial",
    to_jsonb(ARRAY(
      SELECT a.attname::text FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k("attnum", "position")
      LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid = x.indrelid AND a.attnum = k."attnum"
      WHERE k."position" <= x.indnkeyatts ORDER BY k."position"
    )) AS "columns",
    to_jsonb(ARRAY(
      SELECT pg_get_indexdef(i.oid, k."position", true) FROM generate_series(1, x.indnkeyatts) AS k("position")
      ORDER BY k."position"
    )) AS "expressions",
    x.indnkeyatts = 1 AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_opclass AS o WHERE o.oid = x.indclass[0] AND o.opcname = 'bpchar_ops'
    ) AS "ignoresTrailingSpaces",
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.contype = 'f' AND k.conindid = i.oid) AS "referenced"
  FROM pg_catalog.pg_index AS x
  JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid
  JOIN pg_catalog.pg_namespace AS n ON n.oid = i.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_class AS t ON t.oid = x.indrelid
  LEFT JOIN jsonb_array_elements_text($3::jsonb) AS w("name") ON i.relname = w."name"::name
  WHERE w."name" IS NOT NULL OR (x.indisunique AND t.relname = $2::text::name)
`;

interface StoredIndexRow {
  readonly name: string;
  readonly otherTable: string | null;
  readonly unique: boolean;
  readonly partial: boolean;
  /** 是表达式的那一列没有列名 */
  readonly columns: readonly (string | null)[];
  /** 每一列在建索引的语句里怎么写 */
  readonly expressions: readonly string[];
  readonly ignoresTrailingSpaces: boolean;
  readonly referenced: boolean;
}

interface PGliteStoredIndex extends StoredIndex {
  /** 有外键正靠着它：PostgreSQL 不让删 */
  readonly referenced: boolean;
}

/**
 * 库里与声明的索引同名的那些，与这张表上别的唯一索引。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 索引所在的实体
 * @param names - 索引名，不带命名空间
 * @param tableSet - 哪一套业务表
 */
export const readStoredIndexes = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  names: readonly string[],
  tableSet: WorktreeTableSet
): Promise<PGliteStoredIndex[]> => {
  if (names.length === 0) return [];
  const { rows } = await reader.query<StoredIndexRow>(STORED_INDEXES_SQL, [
    getSchemaName(metadata, tableSet),
    metadata.tableName,
    JSON.stringify(names)
  ]);
  const declared = new Map(declaredColumnNames(metadata).map(column => [asStoredIdentifier(column), column]));
  return rows.map(({ otherTable, columns, expressions, ...index }) => {
    const normalized = normalizedIndexColumns(expressions);
    return {
      ...index,
      ...(otherTable !== null && { otherTable }),
      columns: (normalized ?? columns).map(column => (column === null ? undefined : (declared.get(column) ?? column))),
      ...(normalized && { normalized: true })
    };
  });
};

const isUpToDate = (index: DeclaredIndex, stored: PGliteStoredIndex): boolean =>
  index.normalized === (stored.normalized === true) &&
  stored.otherTable === undefined &&
  !stored.partial &&
  stored.unique === index.unique &&
  stored.columns.length === index.columns.length &&
  stored.columns.every((column, position) => column === index.columns[position]);

/** 只是换了列的先后，又有外键正靠着、换不掉的：留着不换，管的是同样几列。 */
const isReordered = (
  index: DeclaredIndex,
  { otherTable, unique, partial, columns, referenced }: PGliteStoredIndex
): boolean =>
  referenced &&
  otherTable === undefined &&
  index.unique &&
  !index.normalized &&
  unique &&
  !partial &&
  sameColumns(columns.map(String), index.columns);

/**
 * 要建的索引与另一个声明的唯一索引，截短之后是同一个名字：建了这个就删了那个。
 *
 * 全新的库上连表都建不出来，所以只有旧库会走到这里；删掉的那个管的字段从此可以重复，不能不报错。
 */
const assertNamesDistinct = (
  { namespace, name }: EntityMetadata,
  indexes: readonly DeclaredIndex[],
  declared: readonly DeclaredIndex[]
): void => {
  for (const index of indexes) {
    const twin = declared.find(
      other =>
        other.unique && other.name !== index.name && asStoredIdentifier(other.name) === asStoredIdentifier(index.name)
    );
    if (!twin) continue;
    throw new AiaoRxError(
      `建不了 ${namespace}/${name} 的索引 ${index.name}：PostgreSQL 的名字最多 ${MAX_IDENTIFIER_BYTES} 字节，` +
        `截短之后与 ${twin.name} 是同一个，库停在升级之前。给新的字段、关系或索引换一个短一点的名字，再重新连接。`
    );
  }
};

/**
 * 怎么按声明建几个索引：库里已经一样的不动，名字还被旧的占着的先让开（见核心的 `planIndexRebuild`）。只出语句，不查旧数据满不满足。
 *
 * @param adapter - 适配器实例
 * @param reader - 当前事务的连接
 * @param metadata - 索引所在的实体
 * @param indexes - 要建的索引
 * @param tableSet - 哪一套业务表
 * @throws AiaoRxError 名字让不开、截短之后与另一个唯一索引同名，或者要换掉的那个有外键正靠着
 *
 * @remarks
 * 一样的不能照样删了重建：有别的表的外键引用着它时，PostgreSQL 不让删。迁移给列改名就是这种情况，索引跟着列走。
 *
 * 有外键正靠着、又换了列的，报错说明怎么改：照着删的话，PostgreSQL 只说有别的对象依赖它。
 */
export const rebuildIndexes = async (
  adapter: AiaoRxAdapterPGlite,
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  indexes: readonly DeclaredIndex[],
  tableSet: WorktreeTableSet
): Promise<RebuiltIndexes<DeclaredIndex>> => {
  if (indexes.length === 0) return { indexes: [], replaced: [], successors: new Map(), statements: [] };
  const declared = declaredIndexes(adapter, metadata, tableSet);
  const names = declared.map(({ name }) => name);
  const stored = await readStoredIndexes(reader, metadata, names, tableSet);
  const stale = indexes.filter(index => {
    const existing = stored.find(({ name }) => name === index.name);
    return !existing || (!isUpToDate(index, existing) && !isReordered(index, existing));
  });
  const rebuilt = planIndexRebuild(metadata, stale, declared, stored);
  assertNamesDistinct(metadata, rebuilt.indexes, declared);
  const replaced = new Set(rebuilt.replaced.map(({ name }) => name));
  assertIndexesReplaceable(
    metadata,
    stored
      .filter(({ name, referenced }) => referenced && replaced.has(name))
      .map(({ name, columns }) => ({ name, columns: columns.map(String) }))
  );
  return rebuilt;
};
