import { EXCLUSION_VIOLATION_MESSAGE_PREFIX, mentionsIdentifier } from '@aiao/rx';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { is_change_trigger } from './find-change-triggers.js';

const PROBE = 'rx_probe_column';

/** 搜索插件的触发器叫什么，见 `buildFtsTriggersSql`。 */
const SEARCH_TRIGGER = /^_fts_.*_a[iud]$/s;

const OBJECTS_SQL = `
  SELECT type, name, tbl_name, sql FROM sqlite_master
  WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL
  ORDER BY type, name`;

/** 库里的一个索引、触发器或视图。 */
interface StoredObject {
  readonly type: string;
  readonly name: string;
  /** 在哪张表上，照建它时的写法；视图是它自己 */
  readonly owner: string;
  readonly sql: string;
}

const read_objects = async (executor: SqlExecutor): Promise<StoredObject[]> => {
  const { results } = await executor.execute(OBJECTS_SQL);
  return results
    .flatMap(({ rows }) => rows)
    .map(row => row.map(String))
    .map(([type, name, owner, sql]) => ({ type, name, owner, sql }));
};

const is_platform = ({ name, sql }: StoredObject): boolean =>
  is_change_trigger(name, sql) || SEARCH_TRIGGER.test(name) || sql.includes(EXCLUSION_VIOLATION_MESSAGE_PREFIX);

const is_same_name = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * 删这一列之前，应用自己的哪些触发器与视图要先让开：建在这张表上的，或者语句里提到这张表、这一列的。
 *
 * @param executor - 当前事务的执行器
 * @param tableName - 列所在的物理表
 * @param column - 物理列名
 * @returns 每项写着是触发器还是视图
 *
 * @remarks
 * 不看用没用到，理由见核心的 `mentionsIdentifier`。SQLite 删列时只拦得下直接点着列名的：抄整行、插行不写列名的它不管，
 * 删完列，这张表就写不进去。
 */
export const read_app_objects = async (executor: SqlExecutor, tableName: string, column: string): Promise<string[]> => {
  const objects = await read_objects(executor);
  return objects
    .filter(({ type }) => type !== 'index')
    .filter(object => !is_platform(object))
    .filter(
      ({ owner, sql }) =>
        is_same_name(owner, tableName) || [tableName, column].some(name => mentionsIdentifier(sql, name))
    )
    .map(({ type, name, owner }) => (type === 'view' ? `view ${name}` : `trigger ${name} on ${owner}`));
};

/** 这一列改名成 {@link PROBE} 之后，库里的索引、触发器与视图；改名本身撤回。 */
const read_renamed = async (executor: SqlExecutor, tableName: string, column: string): Promise<StoredObject[]> => {
  const [table, from, to] = [tableName, column, PROBE].map(quote_sql_identifier);
  await executor.execute(`SAVEPOINT ${PROBE}`);
  try {
    await executor.execute(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`);
    return await read_objects(executor);
  } finally {
    await executor.execute(`ROLLBACK TO ${PROBE}`);
    await executor.execute(`RELEASE ${PROBE}`);
  }
};

/** 跟着一列一起删的东西，按名字；都不带引号。 */
export interface ColumnUsers {
  /** 用着这一列的索引 */
  readonly indexes: readonly string[];
  /** 平台自己的触发器：变更触发器、搜索插件的，与区间排他的 */
  readonly platformTriggers: readonly string[];
}

/**
 * 库里哪些索引、平台的哪些触发器用着这一列；应用自己的见 {@link read_app_objects}。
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
      .filter(entry => entry.type === 'trigger' && is_same_name(entry.owner, tableName) && is_platform(entry))
      .map(({ name }) => name)
  };
};
