import {
  assertIndexesReplaceable,
  canRebuildIndex,
  declaredColumnNames,
  type EntityMetadata,
  hasUniqueValues,
  planIndexRebuild,
  type RebuiltIndexes,
  type StoredIndex,
  type WorktreeTableSet
} from '@aiao/rx';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { declared_indexes, type DeclaredIndex, normalized_index_columns } from './create_table_sql.js';
import { count_duplicates, read_occupied_indexes } from './referenced-index.js';

/**
 * 库里叫这些名字的索引，与这张表上别的唯一索引。索引名全库只能有一个，所以叫这些名字的，连别的表上的也读出来。
 */
const STORED_INDEXES_SQL = `
  SELECT coalesce(w.value, m.name), m.tbl_name, m.sql, l."unique", l.partial, (
    SELECT json_group_array(i.name) FROM (SELECT name FROM pragma_index_xinfo(m.name) WHERE key = 1 ORDER BY seqno) AS i
  )
  FROM sqlite_master AS m
  LEFT JOIN json_each(?) AS w ON m.name = w.value COLLATE NOCASE
  JOIN pragma_index_list(m.tbl_name) AS l ON l.name = m.name
  WHERE m.type = 'index' AND (w.value IS NOT NULL OR (l."unique" = 1 AND m.tbl_name = ? COLLATE NOCASE))`;

const read_stored_indexes = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  declared: readonly DeclaredIndex[],
  tableSet: WorktreeTableSet
): Promise<StoredIndex[]> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet).toLowerCase();
  const names = JSON.stringify(declared.map(({ name }) => name));
  const { results } = await executor.execute(STORED_INDEXES_SQL, [names, tableName]);
  const columnNames = new Map(declaredColumnNames(metadata).map(column => [column.toLowerCase(), column]));
  return results
    .flatMap(({ rows }) => rows)
    .map(([name, table, sql, unique, partial, columns]) => {
      const normalized = normalized_index_columns(String(sql));
      const stored = normalized ?? (JSON.parse(String(columns)) as (string | null)[]);
      return {
        name: String(name),
        ...(String(table).toLowerCase() !== tableName && { otherTable: String(table) }),
        unique: Number(unique) === 1,
        partial: Number(partial) === 1,
        columns: stored.map(column =>
          column === null ? undefined : (columnNames.get(column.toLowerCase()) ?? column)
        ),
        ...(normalized && { normalized: true })
      };
    });
};

/**
 * 要建的索引现在能不能建：名字让得开，要换掉的没有外键正靠着，旧数据也满足它与要一起重建的那些。
 *
 * @param executor - 当前事务的执行器
 * @param metadata - 索引所在的实体
 * @param index - 要建的索引
 * @param tableSet - 哪一套业务表
 */
export const can_rebuild_index = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  index: DeclaredIndex,
  tableSet: WorktreeTableSet
): Promise<boolean> => {
  const declared = declared_indexes(metadata, tableSet);
  const stored = await read_stored_indexes(executor, metadata, declared, tableSet);
  if (!canRebuildIndex(index, declared, stored)) return false;
  const rebuilt = planIndexRebuild(metadata, [index], declared, stored);
  if ((await read_occupied_indexes(executor, tableSet, metadata, rebuilt.replaced)).length > 0) return false;
  return hasUniqueValues(rebuilt, candidate => count_duplicates(executor, metadata, candidate, tableSet));
};

/**
 * 怎么按声明重建几个索引：名字还被旧的占着的先让开（见核心的 `planIndexRebuild`）。只出语句，不查旧数据满不满足。
 *
 * @param executor - 当前事务的执行器
 * @param metadata - 索引所在的实体
 * @param indexes - 要建的索引
 * @param tableSet - 哪一套业务表
 * @throws AiaoRxError 名字让不开，或者要换掉的那个有外键正靠着
 */
export const rebuild_indexes = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  indexes: readonly DeclaredIndex[],
  tableSet: WorktreeTableSet
): Promise<RebuiltIndexes<DeclaredIndex>> => {
  if (indexes.length === 0) return { indexes: [], replaced: [], successors: new Map(), statements: [] };
  const declared = declared_indexes(metadata, tableSet);
  const stored = await read_stored_indexes(executor, metadata, declared, tableSet);
  const rebuilt = planIndexRebuild(metadata, indexes, declared, stored);
  assertIndexesReplaceable(metadata, await read_occupied_indexes(executor, tableSet, metadata, rebuilt.replaced));
  return rebuilt;
};
