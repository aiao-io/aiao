import {
  canReplaceIndex,
  declaredColumnNames,
  type EntityMetadata,
  planIndexRebuild,
  type RebuiltIndexes,
  type StoredIndex,
  type WorktreeTableSet
} from '@aiao/rx';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { declared_indexes, type DeclaredIndex } from './create_table_sql.js';
import { assert_indexes_replaceable } from './referenced-index.js';

/** 库里叫这些名字的索引。索引名全库只能有一个，所以连别的表上的也读出来。 */
const STORED_INDEXES_SQL = `
  SELECT w.value, m.tbl_name, l."unique", l.partial, (
    SELECT json_group_array(i.name) FROM (SELECT name FROM pragma_index_xinfo(m.name) WHERE key = 1 ORDER BY seqno) AS i
  )
  FROM json_each(?) AS w
  JOIN sqlite_master AS m ON m.type = 'index' AND m.name = w.value COLLATE NOCASE
  JOIN pragma_index_list(m.tbl_name) AS l ON l.name = m.name`;

const read_stored_indexes = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  names: readonly string[],
  tableSet: WorktreeTableSet
): Promise<StoredIndex[]> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet).toLowerCase();
  const { results } = await executor.execute(STORED_INDEXES_SQL, [JSON.stringify(names)]);
  const declared = new Map(declaredColumnNames(metadata).map(column => [column.toLowerCase(), column]));
  return results
    .flatMap(({ rows }) => rows)
    .map(([name, table, unique, partial, columns]) => ({
      name: String(name),
      ...(String(table).toLowerCase() !== tableName && { otherTable: String(table) }),
      unique: Number(unique) === 1,
      partial: Number(partial) === 1,
      columns: (JSON.parse(String(columns)) as (string | null)[]).map(column =>
        column === null ? undefined : (declared.get(column.toLowerCase()) ?? column)
      )
    }));
};

/**
 * 要建的索引，名字让不让得开。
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
): Promise<boolean> =>
  canReplaceIndex(index, (await read_stored_indexes(executor, metadata, [index.name], tableSet))[0]);

/**
 * 按声明重建几个索引：名字还被旧的占着的先让开（见核心的 `planIndexRebuild`）。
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
  if (indexes.length === 0) return { indexes: [], replaced: [], statements: [] };
  const declared = declared_indexes(metadata, tableSet);
  const names = declared.map(({ name }) => name);
  const stored = await read_stored_indexes(executor, metadata, names, tableSet);
  const rebuilt = planIndexRebuild(metadata, indexes, declared, stored);
  await assert_indexes_replaceable(executor, tableSet, metadata, rebuilt.replaced);
  return rebuilt;
};
