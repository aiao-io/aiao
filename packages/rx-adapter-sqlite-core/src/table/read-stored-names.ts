import { sameColumns, type StoredNames } from '@aiao/rx';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { type DeclaredIndex, normalized_index_columns } from './create_table_sql.js';

/** 改表名不换根页，迁移前后靠它认出是同一张表。 */
const STORED_NAMES_SQL = `
  SELECT m.type, m.name, m.rootpage, m.tbl_name, m.sql,
    (SELECT "unique" FROM pragma_index_list(m.tbl_name) AS l WHERE l.name = m.name),
    (SELECT json_group_array(i.name) FROM pragma_index_info(m.name) AS i)
  FROM sqlite_master AS m WHERE m.type IN ('table', 'index')`;

/** 某一刻库里的一个索引。 */
interface NamedIndex {
  /** 小写的 */
  readonly name: string;
  readonly unique: boolean;
  /** 小写的；认不出是哪一列的不在里面 */
  readonly columns: readonly string[];
}

/** 某一刻库里有哪些表与索引；名字都是小写的。 */
export interface SqliteStoredNames extends StoredNames {
  /** 物理表名 → 它的索引 */
  readonly indexes: ReadonlyMap<string, readonly NamedIndex[]>;
}

/**
 * 读出库里有哪些表与索引，给迁移前后比对（见核心的 `lostIndexes`）。
 *
 * @param executor - 当前事务的执行器
 * @returns 名字都是小写的：SQLite 的名字不分大小写
 */
export const read_stored_names = async (executor: SqlExecutor): Promise<SqliteStoredNames> => {
  const { results } = await executor.execute(STORED_NAMES_SQL);
  const tables = new Map<string, number>();
  const indexes = new Map<string, NamedIndex[]>();
  for (const [type, name, rootpage, owner, sql, unique, columns] of results.flatMap(({ rows }) => rows)) {
    const [key, table] = [String(name).toLowerCase(), String(owner).toLowerCase()];
    if (type === 'table') {
      tables.set(key, Number(rootpage));
      continue;
    }
    const known = normalized_index_columns(String(sql)) ?? (JSON.parse(String(columns)) as (string | null)[]);
    const index: NamedIndex = {
      name: key,
      unique: Number(unique) === 1,
      columns: known.flatMap(column => (column === null ? [] : [column.toLowerCase()]))
    };
    indexes.set(table, [...(indexes.get(table) ?? []), index]);
  }
  const names = new Set([...indexes.values()].flat().map(({ name }) => name));
  return { tables, indexes, hasIndex: name => names.has(name.toLowerCase()) };
};

/** 条件唯一索引的名字以定义的哈希结尾，见核心的 `storageConstraintName`；去掉它，结尾就是声明时的名字。 */
const CONDITIONAL_UNIQUE_INDEX = /^(uq_.*)_[0-9a-f]{8}$/s;

/** 不见了的索引是不是这个声明以前的样子：声明只会比它少几列；声明是唯一的，它也得是。 */
const was_declared_as = (lost: NamedIndex, { unique, ofColumn, columns }: DeclaredIndex): boolean => {
  const declared = columns.map(column => column.toLowerCase());
  if (unique && !lost.unique) return false;
  return ofColumn ? sameColumns(declared, lost.columns) : declared.every(column => lost.columns.includes(column));
};

/**
 * 迁移之后不见了的索引里，按表名拼不出名字、只能按结尾认是哪个声明的（拼得出的见核心的 `lostIndexes`）：
 *
 * - 表在以前的升级里改过名，索引的名字不跟着改，还带着更早的表名；
 * - 原来是条件唯一索引，现在同一个名字声明成普通的。
 *
 * 光看结尾会认错：`…_user_name` 也以 `_name` 结尾。所以还要看它管哪几列、是不是唯一的。
 *
 * @param table - 物理表名，小写
 * @param declared - 实体声明的索引
 * @param before - 迁移之前
 * @param after - 迁移之后
 */
export const lost_under_other_names = (
  table: string,
  declared: readonly DeclaredIndex[],
  before: SqliteStoredNames,
  after: SqliteStoredNames
): DeclaredIndex[] => {
  const rootpage = after.tables.get(table);
  const former = before.tables.has(table) ? table : [...before.tables].find(([, page]) => page === rootpage)?.[0];
  if (former === undefined) return [];
  const ending_of = ({ name }: DeclaredIndex): string => name.slice(`idx_${table}`.length).toLowerCase();
  const byEnding = [...declared].sort((a, b) => ending_of(b).length - ending_of(a).length);
  const conditionalTable = former.slice(former.indexOf('$') + 1);
  const has_name = (stored: string, index: DeclaredIndex): boolean => {
    const conditional = CONDITIONAL_UNIQUE_INDEX.exec(stored)?.[1];
    if (conditional === undefined) return stored.endsWith(ending_of(index));
    return !index.ofColumn && conditional === `uq_${conditionalTable}${ending_of(index)}`;
  };
  const lost = (before.indexes.get(former) ?? [])
    .filter(({ name }) => !after.hasIndex(name))
    .map(index => byEnding.find(candidate => has_name(index.name, candidate) && was_declared_as(index, candidate)));
  return declared.filter(index => lost.includes(index) && !after.hasIndex(index.name));
};
