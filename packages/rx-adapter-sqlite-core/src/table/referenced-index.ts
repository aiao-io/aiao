import {
  declaredColumnNames,
  type EntityMetadata,
  type EntityTableColumns,
  planReferencedIndexes,
  referencedColumnsOf,
  type ReferencedIndexDeclaration,
  type ReferencedIndexPlan,
  type ReferencedIndexReader,
  type ReferencedKey,
  referencedKeyOf,
  sameColumns,
  type WorktreeTableSet
} from '@aiao/rx';
import type { SQLiteCompatibleType } from '../sqlite-core.interface.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { declared_indexes, type DeclaredIndex, duplicate_groups_sql } from './create_table_sql.js';

/**
 * 恰好由这几列组成的唯一索引有几个，不算点了名的那几个。
 *
 * 带谓词的、按表达式建的，外键引用不了；表达式那一列没有列名，对不上任何一列。比较规则与列不同的也用不了，平台建的列
 * 都是默认的 `BINARY`。
 */
const UNIQUE_INDEXES_SQL = `
  SELECT count(*) FROM pragma_index_list(?) AS x
  WHERE x."unique" = 1 AND x.partial = 0
    AND NOT EXISTS (SELECT 1 FROM json_each(?) AS r WHERE x.name = r.value COLLATE NOCASE)
    AND (SELECT count(*) FROM pragma_index_xinfo(x.name) AS i WHERE i.key = 1) = json_array_length(?)
    AND NOT EXISTS (
      SELECT 1 FROM pragma_index_xinfo(x.name) AS i
      WHERE i.key = 1 AND (
        i.coll <> 'BINARY' COLLATE NOCASE
        OR NOT EXISTS (SELECT 1 FROM json_each(?) AS c WHERE i.name = c.value COLLATE NOCASE)
      )
    )`;

/** 库里全部的外键：在哪张表上、第几条、引用哪张表的哪一列。引用主键而没写列名的，列是空。 */
const FOREIGN_KEYS_SQL = `
  SELECT m.name, f.id, f."table", f."to"
  FROM sqlite_master AS m JOIN pragma_foreign_key_list(m.name) AS f
  WHERE m.type = 'table'
  ORDER BY m.name, f.id, f.seq`;

/** 引用着这一列的外键在哪些表上。 */
const REFERENCING_TABLES_SQL = `
  SELECT DISTINCT m.name FROM sqlite_master AS m JOIN pragma_foreign_key_list(m.name) AS f
  WHERE m.type = 'table' AND f."table" = ? COLLATE NOCASE AND f."to" = ? COLLATE NOCASE
  ORDER BY m.name`;

/** 库里的一条外键，与它在旧表上引用的几列。 */
export interface ConstraintKey extends ReferencedKey {
  /** 外键所在的表；它的实体可能已经停用了，或者不再声明这条外键 */
  readonly table: string;
}

const read_rows = async (
  executor: SqliteTransactionExecutor,
  sql: string,
  bindings: string[] = []
): Promise<SQLiteCompatibleType[][]> => {
  const { results } = await executor.execute(sql, bindings);
  return results.flatMap(({ rows }) => rows);
};

const count = async (executor: SqliteTransactionExecutor, sql: string, bindings?: string[]): Promise<number> =>
  Number((await read_rows(executor, sql, bindings))[0][0]);

/**
 * 数一个唯一索引眼里有几组重复的值；不归一化的，带空值的行不算。
 *
 * @param executor - 当前事务的执行器
 * @param metadata - 索引所在的实体
 * @param index - 索引管的列，表里要已经有了
 * @param tableSet - 哪一套业务表
 */
export const count_duplicates = (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  { columns, normalized }: Pick<ReferencedIndexDeclaration, 'columns' | 'normalized'>,
  tableSet: WorktreeTableSet
): Promise<number> =>
  count(executor, duplicate_groups_sql(get_table_name_by_metadata(metadata, tableSet), columns, normalized));

/**
 * 引用着这一列的外键在哪些表上：删了这一列，外键两头的表都写不了，SQLite 却照样让删。
 *
 * @param executor - 当前事务的执行器
 * @param tableName - 列所在的物理表
 * @param column - 物理列名
 */
export const read_referencing_tables = async (
  executor: SqliteTransactionExecutor,
  tableName: string,
  column: string
): Promise<string[]> =>
  (await read_rows(executor, REFERENCING_TABLES_SQL, [tableName, column])).map(([name]) => String(name));

/**
 * 表上有没有外键。
 *
 * @param executor - 当前事务的执行器
 * @param tableName - 物理表名
 */
export const has_foreign_keys = async (executor: SqliteTransactionExecutor, tableName: string): Promise<boolean> =>
  (await count(executor, 'SELECT count(*) FROM pragma_foreign_key_list(?)', [tableName])) > 0;

/** 库里引用着这些表的外键；引用主键的、引用的列还没有的不列。引用的列现在还声不声明都算，外键照样靠着它们。 */
const read_constraint_keys = async (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  tables: readonly EntityTableColumns[]
): Promise<ConstraintKey[]> => {
  const constraints = new Map<string, { table: string; parent: string; columns: SQLiteCompatibleType[] }>();
  for (const [table, id, parent, column] of await read_rows(executor, FOREIGN_KEYS_SQL)) {
    const key = JSON.stringify([table, Number(id)]);
    const constraint = constraints.get(key) ?? { table: String(table), parent: String(parent), columns: [] };
    constraint.columns.push(column);
    constraints.set(key, constraint);
  }
  return [...constraints.values()].flatMap(({ table, parent, columns }) => {
    const target = tables.find(
      ({ metadata }) => get_table_name_by_metadata(metadata, tableSet).toLowerCase() === parent.toLowerCase()
    );
    if (!target) return [];
    const declared = new Map(declaredColumnNames(target.metadata).map(name => [name.toLowerCase(), name]));
    const key = referencedKeyOf(
      target,
      columns.map(column => (typeof column === 'string' ? (declared.get(column.toLowerCase()) ?? column) : undefined))
    );
    return key ? [{ ...key, table }] : [];
  });
};

const is_indexed = async (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  { target, columns }: ReferencedKey,
  except: readonly string[] = []
): Promise<boolean> => {
  const names = JSON.stringify(columns);
  const bindings = [get_table_name_by_metadata(target, tableSet), JSON.stringify(except), names, names];
  return (await count(executor, UNIQUE_INDEXES_SQL, bindings)) > 0;
};

/** 正靠着这个索引的外键。SQLite 的外键不记自己靠的是哪个：少了它就对不上的，就是靠着它。 */
const read_dependent_keys = async (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  tables: readonly EntityTableColumns[],
  target: EntityMetadata,
  name: string
): Promise<ConstraintKey[]> => {
  const dependent: ConstraintKey[] = [];
  for (const key of await read_constraint_keys(executor, tableSet, tables)) {
    if (key.target !== target || !(await is_indexed(executor, tableSet, key))) continue;
    if (!(await is_indexed(executor, tableSet, key, [name]))) dependent.push(key);
  }
  return dependent;
};

const index_reader = (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  tables: readonly EntityTableColumns[]
): ReferencedIndexReader<DeclaredIndex> => ({
  dialect: 'sqlite',
  isIndexed: (key, except) => is_indexed(executor, tableSet, key, except),
  isOccupied: async (target, name) => (await read_dependent_keys(executor, tableSet, tables, target, name)).length > 0,
  declared: target => declared_indexes(target, tableSet),
  countDuplicates: ({ target, columns }) => count_duplicates(executor, target, { columns, normalized: false }, tableSet)
});

/**
 * 给新列建索引时要换掉的索引里，有外键正靠着、换完就对不上的。
 *
 * 外键用的几列另有声明着的唯一索引的不算：旧的那个保证了没有重复，换掉之后由 {@link plan_constraint_indexes} 补上那一个。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param metadata - 索引所在的实体
 * @param replaced - 要先删掉同名的再建的索引
 * @returns 换不掉的，列是外键引用的那几列
 */
export const read_occupied_indexes = async (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  metadata: EntityMetadata,
  replaced: readonly DeclaredIndex[]
): Promise<ReferencedIndexDeclaration[]> => {
  const table: EntityTableColumns = { metadata, missing: [], extra: [] };
  const declared = declared_indexes(metadata, tableSet).filter(({ unique, normalized }) => unique && !normalized);
  const occupied: ReferencedIndexDeclaration[] = [];
  for (const index of replaced) {
    const dependent = await read_dependent_keys(executor, tableSet, [table], metadata, index.name);
    const broken = dependent.filter(key => !declared.some(({ columns }) => sameColumns(columns, key.columns)));
    if (broken.length > 0) occupied.push({ ...index, columns: broken.flatMap(({ columns }) => columns) });
  }
  return occupied;
};

/**
 * 这些实体的复合外键引用着的旧列上，缺哪些唯一索引、能不能建。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param creating - 马上要建表的实体，按声明看
 * @param created - 途中建过表的实体，只看库里真有的外键：后来的迁移可能已经换成了改过名、没有外键的旧表
 * @param tables - 旧表的现状
 */
export const plan_referenced_indexes = async (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  creating: readonly EntityMetadata[],
  created: readonly EntityMetadata[],
  tables: readonly EntityTableColumns[]
): Promise<ReferencedIndexPlan<DeclaredIndex>> => {
  const constraints = created.length > 0 ? await read_constraint_keys(executor, tableSet, tables) : [];
  const existing = referencedColumnsOf(created, tables).filter(({ metadata, target, columns }) => {
    const name = get_table_name_by_metadata(metadata, tableSet).toLowerCase();
    return constraints.some(
      key => key.table.toLowerCase() === name && key.target === target && sameColumns(key.columns, columns)
    );
  });
  return planReferencedIndexes(
    [...existing, ...referencedColumnsOf(creating, tables)],
    index_reader(executor, tableSet, tables)
  );
};

/**
 * 库里已有的外键引用着的列上，缺哪些唯一索引、能不能建：以前的版本不查就建了表，外键两头从那时起都写不了。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param tables - 旧表的现状
 *
 * @remarks
 * 看的是库里实际的外键，不是现在的声明：外键所在的实体停用了、不再声明它了，被引用的表照样写不了。
 * 反过来，声明了、表里却没有的不管：已有的表不会补外键约束，用不着这个索引。
 *
 * 建不了的不要报错：这样的库一直打得开、读得出，报错就连数据都读不到了。
 */
export const plan_constraint_indexes = async (
  executor: SqliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  tables: readonly EntityTableColumns[]
): Promise<ReferencedIndexPlan<DeclaredIndex, ConstraintKey>> =>
  planReferencedIndexes(
    await read_constraint_keys(executor, tableSet, tables),
    index_reader(executor, tableSet, tables)
  );
