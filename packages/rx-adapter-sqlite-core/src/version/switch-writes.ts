/**
 * @fileoverview 重放里的删除、插入与更新：唯一值先让出、后接手，子行先离开、父行再删；排不开时暂时拆掉唯一索引。
 *
 * 次序由核心 `unique-write-order` 排，这里给它库里现在的值，再按排好的次序写。对照的是
 * `packages/rx-adapter-pglite/src/version/switch-writes.ts`：那边建索引要先结清外键，两份各写。
 */

import {
  type AiaoRxEntityId,
  type CurrentRowsReader,
  type EntityMetadata,
  getEntityColumnName,
  type LiftedUniqueConstraint,
  orderUniqueWrites,
  uniqueWriteFieldsOf,
  type WorktreeTableSet
} from '@aiao/rx';
import { toReplayWriteError, toUniqueViolationError, uniqueIndexNameOf } from '../repository/unique-violation.js';
import {
  chunkBySqliteBindLimit,
  get_primary_key_column,
  quote_sql_identifier,
  transformValueJsToSqlite,
  transformValueSqliteToJs
} from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import {
  executeSqliteSelectStatements,
  executeSqliteStatements,
  type SqlStatementSink
} from './execute-sql-statements.js';
import {
  buildDeleteStatements,
  buildSelectStatements,
  type SqliteStatement,
  type SwitchVersionSqlItem,
  type SwitchWriteRow,
  type SwitchWriteTarget
} from './switch-result.utils.js';

/** 拆索引前后套的保存点：写到一半失败、调用方又接住错误继续提交时，索引也已经回来了 */
const HANDOVER_SAVEPOINT = '"rx_unique_handover"';

/** 一步：写一行；没有 `statement` 的是把这一项写过的行读回来 */
interface SwitchStep {
  readonly metadata: EntityMetadata;
  readonly item: SwitchVersionSqlItem;
  readonly statement?: SqliteStatement;
  readonly row?: SwitchWriteRow;
}

/** 要拆掉的一条唯一索引，连同库里记着的定义 */
interface LiftedIndex {
  readonly metadata: EntityMetadata;
  readonly name: string;
  readonly definition: string;
}

const fromStorage = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const property = metadata.propertyMap.get(field);
  return property ? transformValueSqliteToJs(value, property) : value;
};

/**
 * 一行写下去的、排次序要看的字段，变成从库里读出来的样子，才好和库里现在的值比。
 *
 * @param metadata - 实体元数据
 * @param entity - 要写的字段
 * @returns 只含 {@link uniqueWriteFieldsOf} 里、这次又要写的字段
 */
export const uniqueWriteValuesOf = (
  metadata: EntityMetadata,
  entity: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const written = uniqueWriteFieldsOf(metadata).filter(field => entity[field] !== undefined);
  return Object.fromEntries(
    written.map(field => {
      const property = metadata.propertyMap.get(field);
      const stored = property ? transformValueJsToSqlite(entity[field], property) : entity[field];
      return [field, fromStorage(metadata, field, stored)];
    })
  );
};

const currentRowsReader =
  (tx: SqlStatementSink, tableSet: WorktreeTableSet): CurrentRowsReader =>
  async (metadata, ids, fields) => {
    const table = quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet));
    const primaryKey = quote_sql_identifier(get_primary_key_column(metadata));
    const columns = fields.map(field => quote_sql_identifier(getEntityColumnName(metadata, field)!));
    const rows: Array<readonly [unknown, Record<string, unknown>]> = [];
    for (const chunk of chunkBySqliteBindLimit(ids)) {
      const { results } = await tx.execute(
        `SELECT ${[primaryKey, ...columns].join(', ')} FROM ${table} WHERE ${primaryKey} IN (${chunk.map(() => '?').join(',')});`,
        chunk
      );
      for (const [id, ...values] of results.flatMap(result => result.rows)) {
        rows.push([
          id,
          Object.fromEntries(fields.map((field, index) => [field, fromStorage(metadata, field, values[index])]))
        ]);
      }
    }
    return rows;
  };

const stepsOf = (item: SwitchVersionSqlItem): SwitchStep[] => {
  const { metadata, statements, rows } = item;
  return [
    ...statements.map((statement, index) => ({ metadata, item, statement, row: rows?.[index] })),
    { metadata, item }
  ];
};

const runStep = async (tx: SqlStatementSink, step: SwitchStep, tableSet: WorktreeTableSet): Promise<void> => {
  const { metadata, item, statement, row } = step;
  if (!statement) {
    item.successResults = await executeSqliteSelectStatements(tx, item.selectStatements);
    return;
  }
  try {
    await tx.execute(statement.sql, statement.params);
  } catch (error) {
    const patches = Array.from(item.changes.values()).map(change => change.patch ?? {});
    const ids: AiaoRxEntityId[] = row ? [row.id] : [...item.ids];
    throw toReplayWriteError(error, metadata, tableSet, patches, ids);
  }
};

/**
 * 删掉一项里的几行。
 *
 * 删除事件要用删除时行的真实状态（见 `dispatch_switch_events`）：在 DELETE 之前读回行。
 */
const runRemoval = async (
  tx: SqlStatementSink,
  item: SwitchVersionSqlItem,
  ids: readonly AiaoRxEntityId[],
  tableSet: WorktreeTableSet
): Promise<void> => {
  // 整项一起删的用现成的语句；有几行要等子行先离开时才拆开另拼
  const { statements, selectStatements } =
    ids.length === item.ids.size ?
      item
    : {
        statements: buildDeleteStatements(item.metadata, tableSet, ids),
        selectStatements: buildSelectStatements(item.metadata, tableSet, ids)
      };
  const captured = await executeSqliteSelectStatements(tx, selectStatements);
  const previous = item.successResults;
  item.successResults =
    previous && captured ? { ...captured, results: [...previous.results, ...captured.results] } : captured;
  await executeSqliteStatements(tx, statements);
};

/** 读出要拆的索引；库里没有的不列，没有就无从拆起 */
const readLiftedIndexes = async (
  tx: SqlStatementSink,
  lifted: readonly LiftedUniqueConstraint[],
  tableSet: WorktreeTableSet
): Promise<LiftedIndex[]> => {
  const indexes: LiftedIndex[] = [];
  for (const { metadata, constraint } of lifted) {
    const name = uniqueIndexNameOf(metadata, constraint, tableSet);
    const { results } = await tx.execute(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?;`, [name]);
    const [row] = results.flatMap(result => result.rows);
    if (row) indexes.push({ metadata, name, definition: String(row[0]) });
  }
  return indexes;
};

const rebuildIndex = async (tx: SqlStatementSink, index: LiftedIndex, tableSet: WorktreeTableSet): Promise<void> => {
  try {
    await tx.execute(index.definition);
  } catch (error) {
    throw toUniqueViolationError(error, index.metadata, tableSet);
  }
};

/**
 * 拆掉几条唯一索引，写完按原定义重建；重建时数据库重新校验整张表，真重复照样报出来。
 *
 * 失败时退回保存点：SQLite 一条语句失败不会作废整个事务，调用方接住错误再提交的话，索引就永远没了。
 */
const withIndexesLifted = async (
  tx: SqlStatementSink,
  indexes: readonly LiftedIndex[],
  tableSet: WorktreeTableSet,
  write: () => Promise<void>
): Promise<void> => {
  if (indexes.length === 0) return write();
  await tx.execute(`SAVEPOINT ${HANDOVER_SAVEPOINT};`);
  try {
    for (const { name } of indexes) await tx.execute(`DROP INDEX ${quote_sql_identifier(name)};`);
    await write();
    for (const index of indexes) await rebuildIndex(tx, index, tableSet);
  } catch (error) {
    await tx.execute(`ROLLBACK TO ${HANDOVER_SAVEPOINT};`).catch((rollbackError: unknown) => {
      throw new AggregateError([error, rollbackError], '写入失败，且拆开的唯一索引没能恢复', { cause: error });
    });
    await tx.execute(`RELEASE ${HANDOVER_SAVEPOINT};`);
    throw error;
  }
  await tx.execute(`RELEASE ${HANDOVER_SAVEPOINT};`);
};

/**
 * 执行重放里的删除、插入与更新，并回填各项的 SELECT 结果；插入与更新的违约归一后上抛。
 *
 * @param tx - 当前事务的执行器
 * @param removals - 按原次序排列的删除项；`successResults` 就地写回
 * @param items - 按原次序排列的插入项与更新项；`successResults` 就地写回
 * @param target - 写到哪一套表上、库里还有哪些实体
 *
 * @remarks
 * 没有先后要求时，先删除、再逐条照原次序写入，删除仍按绑定上限分段。为此按主键多读一两次：
 * 有唯一约束的实体读一次；这一批删了父行、又改了子行的外键时，再读子行原来挂在谁下面。
 */
export const applySwitchWrites = async (
  tx: SqlStatementSink,
  removals: readonly SwitchVersionSqlItem[],
  items: readonly SwitchVersionSqlItem[],
  { tableSet, schema }: SwitchWriteTarget
): Promise<void> => {
  const { order, lifted } = await orderUniqueWrites(
    removals,
    items.flatMap(stepsOf),
    currentRowsReader(tx, tableSet),
    schema
  );
  const indexes = await readLiftedIndexes(tx, lifted, tableSet);
  await withIndexesLifted(tx, indexes, tableSet, async () => {
    for (const step of order) {
      if ('write' in step) await runStep(tx, step.write, tableSet);
      else await runRemoval(tx, step.removal, step.ids, tableSet);
    }
  });
};
