import { EXCLUSION_VIOLATION_MESSAGE_PREFIX, insertsAllColumns } from '@aiao/rx';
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

const is_platform = ({ name, sql }: StoredObject): boolean =>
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
 * 用 `*` 把整行抄进另一张表的改写不出来，应用的触发器里有就算用着：少了一列，抄的列数就对不上了。
 *
 * 平台的触发器没用这一列的不删：搜索的删了要重算整张表的索引。
 */
export const read_column_users = async (
  executor: SqlExecutor,
  tableName: string,
  column: string
): Promise<ColumnUsers> => {
  const stored = await read_renamed(executor, tableName, column);
  const copies_row = ({ type, sql, onTable }: StoredObject): boolean =>
    type === 'trigger' && insertsAllColumns(sql) && (onTable || sql.toLowerCase().includes(tableName.toLowerCase()));
  const using = stored.filter(({ sql }) => sql.includes(PROBE));
  return {
    indexes: using.filter(({ type }) => type === 'index').map(({ name }) => name),
    platformTriggers: using
      .filter(entry => entry.type === 'trigger' && entry.onTable && is_platform(entry))
      .map(({ name }) => name),
    others: stored
      .filter(entry => entry.type !== 'index' && !is_platform(entry) && (using.includes(entry) || copies_row(entry)))
      .map(({ type, name }) => `${type} ${name}`)
  };
};
