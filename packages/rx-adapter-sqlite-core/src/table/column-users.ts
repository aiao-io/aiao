import { EXCLUSION_VIOLATION_MESSAGE_PREFIX } from '@aiao/rx';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { is_change_trigger } from './find-change-triggers.js';

const PROBE = 'rx_probe_column';

const USERS_SQL = `
  SELECT type, name, tbl_name, sql FROM sqlite_master
  WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL
  ORDER BY type, name`;

/** 搜索插件的触发器叫什么，见 `buildFtsTriggersSql`。 */
const SEARCH_TRIGGER = /^_fts_.*_a[iud]$/s;

/** 库里的一个索引、触发器或视图。 */
interface StoredObject {
  readonly type: string;
  readonly name: string;
  readonly sql: string;
  /** 就在要删列的这张表上 */
  readonly onTable: boolean;
}

/** 这一列改名成 {@link PROBE} 之后，库里的索引、触发器与视图；改名本身撤回。 */
const read_renamed = async (executor: SqlExecutor, tableName: string, column: string): Promise<StoredObject[]> => {
  const [table, from, to] = [tableName, column, PROBE].map(quote_sql_identifier);
  await executor.execute(`SAVEPOINT ${PROBE}`);
  try {
    await executor.execute(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`);
    const { results } = await executor.execute(USERS_SQL);
    return results
      .flatMap(({ rows }) => rows)
      .map(([type, name, owner, sql]) => ({
        type: String(type),
        name: String(name),
        sql: String(sql),
        onTable: String(owner).toLowerCase() === tableName.toLowerCase()
      }));
  } finally {
    await executor.execute(`ROLLBACK TO ${PROBE}`);
    await executor.execute(`RELEASE ${PROBE}`);
  }
};

const is_platform = ({ name, sql }: Pick<StoredObject, 'name' | 'sql'>): boolean =>
  is_change_trigger(name, sql) || SEARCH_TRIGGER.test(name) || sql.includes(EXCLUSION_VIOLATION_MESSAGE_PREFIX);

/** 删一列之前要管的东西，按名字；都不带引号。 */
export interface ColumnUsers {
  /** 用着这一列的索引，跟着列一起删 */
  readonly indexes: readonly string[];
  /** 平台自己的触发器，跟着列一起删：变更触发器、搜索插件的，与区间排他的 */
  readonly platformTriggers: readonly string[];
  /** 应用自己的触发器与视图，前面写着是哪一种。删了列，SQLite 不一定拦，之后用到它们就失败 */
  readonly others: readonly string[];
}

/**
 * 库里哪些索引、触发器、视图用着这一列。
 *
 * @param executor - 当前事务的执行器
 * @param tableName - 列所在的物理表
 * @param column - 物理列名
 * @throws 库里有坏掉的触发器或视图，例如指着一张没有的表：SQLite 这时改不了名，也删不了列
 *
 * @remarks
 * 目录只给得出索引里直接写着的列，表达式、索引的条件与触发器的正文里用没用不知道。所以在保存点里给这一列改个名：
 * SQLite 会改写每一处用着它的语句，带不带引号、在哪张表上都认得，与关键字、别的表的同名列也分得清。
 *
 * 用 `*` 抄整行、插行不写列名的改写不出来，删了列再看，见 {@link read_broken_objects}。
 *
 * 平台的触发器没用这一列的不删：搜索的删了要重算整张表的索引。
 */
export const read_column_users = async (
  executor: SqlExecutor,
  tableName: string,
  column: string
): Promise<ColumnUsers> => {
  const stored = await read_renamed(executor, tableName, column);
  const using = stored.filter(({ sql }) => sql.includes(PROBE));
  return {
    indexes: using.filter(({ type }) => type === 'index').map(({ name }) => name),
    platformTriggers: using
      .filter(entry => entry.type === 'trigger' && entry.onTable && is_platform(entry))
      .map(({ name }) => name),
    others: using
      .filter(entry => entry.type !== 'index' && !is_platform(entry))
      .map(({ type, name }) => `${type} ${name}`)
  };
};

/** 触发器与视图；`columns` 是触发器所在的表里能写的列，生成列不算。 */
const COMPILED_SQL = `
  SELECT type, name, tbl_name, sql,
    CASE WHEN type = 'trigger' THEN
      (SELECT json_group_array(c.name) FROM pragma_table_xinfo(m.tbl_name) AS c WHERE c.hidden = 0)
    END,
    (SELECT o.type FROM sqlite_master AS o WHERE o.name = m.tbl_name AND o.type IN ('table', 'view'))
  FROM sqlite_master AS m WHERE type IN ('trigger', 'view') ORDER BY type, name`;

/** 只编译不执行；结果只有几行查询计划。 */
const COMPILE = 'EXPLAIN QUERY PLAN';

const compiles = async (executor: SqlExecutor, sql: string): Promise<boolean> => {
  try {
    await executor.execute(`${COMPILE} ${sql}`);
    return true;
  } catch {
    return false;
  }
};

/** 往这张表写一次的三种语句，用到每一列；`UPDATE OF` 的触发器也编译得到。 */
const write_statements = (tableName: string, columns: readonly string[]): string[] => {
  const table = quote_sql_identifier(tableName);
  const assignments = columns.map(quote_sql_identifier).map(column => `${column} = ${column}`);
  return [
    `INSERT INTO ${table} DEFAULT VALUES`,
    `UPDATE ${table} SET ${assignments.join(', ')}`,
    `DELETE FROM ${table}`
  ];
};

/**
 * 应用自己的触发器与视图里，现在编译不过的：一触发、一读就失败。
 *
 * @param executor - 当前事务的执行器
 * @returns 每项是哪一个、哪一种用法编译不过；删列前后各读一次，多出来的就是删列弄坏的
 *
 * @remarks
 * 列数对不上只有编译时才看得出来：`INSERT … SELECT *`、插行不写列名、整行赋值、经过视图的 `*`，SQLite 删列时都不拦。
 * 猜语句的写法猜不全，还会错怪没用到这一列的，所以交给 SQLite 编译一遍。
 *
 * 数据库的报错不说是哪个触发器，所以在保存点里先把各表的触发器都摘掉，一次只放回一个。视图上的留着：别的触发器可能
 * 正是经过它写视图的。
 */
export const read_broken_objects = async (executor: SqlExecutor): Promise<Map<string, string>> => {
  const { results } = await executor.execute(COMPILED_SQL);
  const stored = results.flatMap(({ rows }) => rows).map(row => row.map(String));
  const objects = stored.filter(([, name, , sql]) => !is_platform({ name, sql }));
  const broken = new Map<string, string>();
  if (objects.length === 0) return broken;
  const onTables = stored.filter(([type, , , , , owner]) => type === 'trigger' && owner === 'table');
  await executor.execute(`SAVEPOINT ${PROBE}`);
  try {
    const removed = onTables.map(([, name]) => `DROP TRIGGER ${quote_sql_identifier(name)};`);
    if (removed.length > 0) await executor.execute(removed.join('\n'));
    for (const [type, name, tableName, sql, columns, owner] of objects) {
      const isRestored = type === 'trigger' && owner === 'table';
      if (isRestored) await executor.execute(sql);
      const statements =
        type === 'view' ?
          [`SELECT * FROM ${quote_sql_identifier(name)}`]
        : write_statements(tableName, JSON.parse(columns) as string[]);
      for (const [position, statement] of statements.entries()) {
        if (!(await compiles(executor, statement))) broken.set(`${type} ${name} ${position}`, `${type} ${name}`);
      }
      if (isRestored) await executor.execute(`DROP TRIGGER ${quote_sql_identifier(name)}`);
    }
  } finally {
    await executor.execute(`ROLLBACK TO ${PROBE}`);
    await executor.execute(`RELEASE ${PROBE}`);
  }
  return broken;
};
