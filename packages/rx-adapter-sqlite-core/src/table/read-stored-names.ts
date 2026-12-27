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
const CONDITIONAL_UNIQUE_INDEX = /^uq_(.*)_[0-9a-f]{8}$/s;
const PLAIN_INDEX = /^idx_(.*)$/s;

/** 去掉命名空间的表名；条件唯一索引的名字里只有这一段。 */
const without_namespace = (table: string): string => table.slice(table.indexOf('$') + 1);

/** 不见了的索引能不能是这个声明以前的样子：声明是唯一的，它也得是；单列的列名就是它的声明，换不了列。 */
const could_be_declared_as = (lost: NamedIndex, { unique, ofColumn, columns }: DeclaredIndex): boolean => {
  if (unique && !lost.unique) return false;
  return (
    !ofColumn ||
    sameColumns(
      columns.map(column => column.toLowerCase()),
      lost.columns
    )
  );
};

/**
 * 迁移之后不见了的索引里，按表名拼不出名字、只能按结尾认是哪个声明的（拼得出的见核心的 `lostIndexes`）：
 *
 * - 表在以前的升级里改过名，索引的名字不跟着改，还带着更早的表名；
 * - 原来是条件唯一索引，现在同一个名字声明成普通的。
 *
 * 光看结尾会认错：`idx_app$note_user_pair` 也以 `_pair` 结尾。去掉结尾，剩下的应当是这张表叫过的名字：现在的、升级之前的，
 * 以及刚建表时的，写在主键的索引名里。
 *
 * 剩下的是表名又多出一段的，只有表在升级之前就叫刚建表时的名字，才是名字更长的另一个索引，不算。改过名的，或者库里没有
 * 主键的索引、不知道建表时叫什么的，可能是它以前用过的名字，分不清就算它丢了：建回来，建不了就报错，好过唯一性悄悄没了。
 * 几个声明的结尾都对得上的，同样分不清，都算。
 *
 * 改成别的名字、后来又改了回来的，看不出改过；那中间建的索引，这里认不出。
 *
 * 管的列对不上照样算：声明可以留着名字换列，删掉的那一列换成了已经有的，看不出少了什么。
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
  const stored = before.indexes.get(former) ?? [];
  const ending_of = ({ name }: DeclaredIndex): string => name.slice(`idx_${table}`.length).toLowerCase();
  /** 索引名去掉声明时的名字之后剩下的；名字对不上就是 `undefined` */
  const table_in = ({ name }: NamedIndex, index: DeclaredIndex): string | undefined => {
    const conditional = CONDITIONAL_UNIQUE_INDEX.exec(name)?.[1];
    if (conditional !== undefined && index.ofColumn) return undefined;
    const rest = conditional ?? PLAIN_INDEX.exec(name)?.[1];
    return rest?.endsWith(ending_of(index)) ? without_namespace(rest.slice(0, -ending_of(index).length)) : undefined;
  };
  const primaryKey = declared.find(index => index.ofColumn && ending_of(index) === '_id');
  const created = stored.map(
    index => primaryKey && could_be_declared_as(index, primaryKey) && table_in(index, primaryKey)
  );
  const known = [table, former].map(without_namespace).concat(created.filter(name => typeof name === 'string'));
  const hasFirstName = created.includes(without_namespace(former));
  const can_be_table = (name: string): boolean =>
    known.includes(name) || !(hasFirstName && known.some(other => name.startsWith(`${other}_`)));
  const lost = stored.filter(({ name }) => !after.hasIndex(name));
  const is_lost = (candidate: DeclaredIndex): boolean =>
    lost.some(index => {
      const name = could_be_declared_as(index, candidate) ? table_in(index, candidate) : undefined;
      return name !== undefined && can_be_table(name);
    });
  return declared.filter(index => is_lost(index) && !after.hasIndex(index.name));
};
