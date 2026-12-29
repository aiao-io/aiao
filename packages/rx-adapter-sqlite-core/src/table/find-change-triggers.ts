import { AiaoRxChange, getEntityMetadata, WorktreeTableSet } from '@aiao/rx';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';

/** 认触发器的两条：名字以事件结尾、正文往变更日志里插行。全文检索、区间排他与应用自己的触发器都对不上。 */
const FIND_CHANGE_TRIGGERS_SQL = `
  SELECT m.name
  FROM json_each(?) AS t
  JOIN sqlite_master AS m ON m.type = 'trigger' AND m.tbl_name = t.value COLLATE NOCASE
  WHERE instr(m.sql, ?) > 0
    AND (m.name LIKE '%\\_insert' ESCAPE '\\' OR m.name LIKE '%\\_update' ESCAPE '\\' OR m.name LIKE '%\\_delete' ESCAPE '\\')
`;

/** 变更触发器往变更日志里插行的那一句，表名带着引号。 */
const change_log_insert_sql = (): string =>
  `INSERT INTO ${quote_sql_identifier(get_table_name_by_metadata(getEntityMetadata(AiaoRxChange), WorktreeTableSet.MAIN))}`;

/**
 * 是不是平台的变更触发器，认法与 {@link find_change_triggers} 一样。
 *
 * @param name - 触发器名，不带引号
 * @param sql - 建它的语句
 */
export const is_change_trigger = (name: string, sql: string): boolean =>
  sql.includes(change_log_insert_sql()) && /_(?:insert|update|delete)$/i.test(name);

/**
 * 挂在这些表上的变更触发器，不管名字是不是按现在的表名起的。
 *
 * @param executor - 当前事务的执行器
 * @param tableNames - 物理表名，不带引号；库里没有的表不算
 * @returns 触发器名，不带引号
 *
 * @remarks
 * `ALTER TABLE … RENAME TO` 之后触发器跟着表走，名字仍是旧表名的。只按现在的表名删就删不掉它。
 * 一次查完全部表：客户端常在 Worker 或另一个进程里，逐表查就是逐表往返。
 */
export const find_change_triggers = async (executor: SqlExecutor, tableNames: readonly string[]): Promise<string[]> => {
  const { results } = await executor.execute(FIND_CHANGE_TRIGGERS_SQL, [
    JSON.stringify(tableNames),
    change_log_insert_sql()
  ]);
  return results.flatMap(result => result.rows).map(([name]) => String(name));
};
