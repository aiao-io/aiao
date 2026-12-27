/**
 * @fileoverview 重放里的删除、插入与更新：唯一值先让出、后接手，子行先离开、父行再删；排不开时暂时拆掉唯一索引，
 * 索引被外键引用着拆不得的，经临时值写。
 *
 * 次序由核心 `unique-write-order` 排，这里给它库里现在的值，再按排好的次序写。占着什么值算不出来的唯一索引
 * （表达式、生成列）排不了次序：写到撞上再整批退回，拆掉它重写一遍，写完重建时才知道是不是真的重复。对照的是
 * `packages/rx-adapter-pglite/src/version/switch-writes.ts`：那边建索引要先结清外键，两份各写。
 */

import {
  type AiaoRxEntityId,
  AiaoRxUniqueHandoverError,
  type CurrentRowsReader,
  type EntityMetadata,
  getEntityColumnName,
  type LiftedUniqueConstraint,
  opaqueUniqueIndexesOf,
  orderUniqueWrites,
  uniqueWriteFieldsOf,
  type UniqueWriteRowPatch,
  type UniqueWriteTarget,
  type WorktreeTableSet
} from '@aiao/rx';
import {
  advancedIndexOf,
  toReplayWriteError,
  toWriteViolationError,
  uniqueIndexNameOf
} from '../repository/unique-violation.js';
import type { SQLiteCompatibleType } from '../sqlite-core.interface.js';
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
import { withMergedChangeLog } from './replay-change-log.js';
import {
  buildDeleteStatements,
  type SqliteStatement,
  type SwitchVersionSqlItem,
  type SwitchWriteRow,
  type SwitchWriteTarget
} from './switch-result.utils.js';

/** 整批写入前后套的保存点：写到一半失败、调用方又接住错误继续提交时，数据（连同临时值）与索引也已经回来了 */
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
  /** 重建时发现真的重复，错误里报哪几条记录 */
  readonly ids: readonly AiaoRxEntityId[];
}

/** 占着什么值算不出来的一条唯一索引：撞上了再拆 */
interface OpaqueIndex {
  readonly metadata: EntityMetadata;
  /** 声明时的索引名 */
  readonly index: string;
}

const fromStorage = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const property = metadata.propertyMap.get(field);
  return property ? transformValueSqliteToJs(value, property) : value;
};

const toStorage = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const property = metadata.propertyMap.get(field);
  return property ? transformValueJsToSqlite(value, property) : value;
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
    written.map(field => [field, fromStorage(metadata, field, toStorage(metadata, field, entity[field]))])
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

/** 删掉一项里的几行 */
const runRemoval = async (
  tx: SqlStatementSink,
  item: SwitchVersionSqlItem,
  ids: readonly AiaoRxEntityId[],
  tableSet: WorktreeTableSet
): Promise<void> => {
  // 整项一起删的用现成的语句；有几行要等子行先离开时才拆开另拼
  const whole = ids.length === item.ids.size;
  await executeSqliteStatements(tx, whole ? item.statements : buildDeleteStatements(item.metadata, tableSet, ids));
};

/** 补写一行的几列：占临时值，或把占过临时值的列写回去 */
const runPatch = async (
  tx: SqlStatementSink,
  { metadata, id, values }: UniqueWriteRowPatch,
  tableSet: WorktreeTableSet
): Promise<void> => {
  const table = quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet));
  const primaryKey = quote_sql_identifier(get_primary_key_column(metadata));
  const assignments = Object.keys(values).map(
    field => `${quote_sql_identifier(getEntityColumnName(metadata, field)!)} = ?`
  );
  const params = [
    ...Object.entries(values).map(([field, value]) => toStorage(metadata, field, value)),
    id
  ] as SQLiteCompatibleType[];
  try {
    await tx.execute(`UPDATE ${table} SET ${assignments.join(', ')} WHERE ${primaryKey} = ?;`, params);
  } catch (error) {
    throw toWriteViolationError(error, metadata, tableSet, [values]);
  }
};

/** 读出一条索引的定义；库里没有的交回空，没有就无从拆起 */
const readIndex = async (
  tx: SqlStatementSink,
  metadata: EntityMetadata,
  name: string | undefined,
  ids: readonly AiaoRxEntityId[]
): Promise<LiftedIndex[]> => {
  if (name === undefined) return [];
  const { results } = await tx.execute(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?;`, [name]);
  const [row] = results.flatMap(result => result.rows);
  return row ? [{ metadata, name, definition: String(row[0]), ids }] : [];
};

const rebuildIndex = async (
  tx: SqlStatementSink,
  { definition, metadata, ids }: LiftedIndex,
  tableSet: WorktreeTableSet
): Promise<void> => {
  try {
    await tx.execute(definition);
  } catch (error) {
    throw toReplayWriteError(error, metadata, tableSet, [], ids);
  }
};

/** 拆掉几条唯一索引，写完按原定义重建；重建时数据库重新校验整张表，真重复照样报出来。 */
const withIndexesLifted = async (
  tx: SqlStatementSink,
  indexes: readonly LiftedIndex[],
  tableSet: WorktreeTableSet,
  write: () => Promise<void>
): Promise<void> => {
  for (const { name } of indexes) await tx.execute(`DROP INDEX ${quote_sql_identifier(name)};`);
  await write();
  for (const index of indexes) await rebuildIndex(tx, index, tableSet);
};

/**
 * 在保存点里写，失败时整批退回。
 *
 * SQLite 一条语句失败不会作废整个事务，调用方接住错误再提交的话，写了一半的数据留在库里，拆掉的索引也永远没了。
 */
const inSavepoint = async (tx: SqlStatementSink, write: () => Promise<void>): Promise<void> => {
  await tx.execute(`SAVEPOINT ${HANDOVER_SAVEPOINT};`);
  try {
    await write();
  } catch (error) {
    await tx.execute(`ROLLBACK TO ${HANDOVER_SAVEPOINT};`).catch((rollbackError: unknown) => {
      throw new AggregateError([error, rollbackError], '写入失败，且没能退回这一批写入之前', { cause: error });
    });
    await tx.execute(`RELEASE ${HANDOVER_SAVEPOINT};`);
    throw error;
  }
  await tx.execute(`RELEASE ${HANDOVER_SAVEPOINT};`);
};

/**
 * 整批写入；撞上占着什么值算不出来的唯一索引时退回，拆掉它再写一遍。
 *
 * @param indexes - 已知要在写入期间拆掉的索引
 * @param opaque - 撞上了再拆的索引；拆过的不再列，重建时还撞上就是真的重复
 * @param write - 整批写入，可以重来
 */
const writeUntilSettled = async (
  tx: SqlStatementSink,
  indexes: readonly LiftedIndex[],
  opaque: readonly OpaqueIndex[],
  tableSet: WorktreeTableSet,
  write: () => Promise<void>
): Promise<void> => {
  try {
    await inSavepoint(tx, () => withIndexesLifted(tx, indexes, tableSet, write));
  } catch (error) {
    if (!(error instanceof AiaoRxUniqueHandoverError)) throw error;
    const { namespace, entity, index, entityIds } = error;
    const isHit = (candidate: OpaqueIndex): boolean =>
      candidate.index === index && candidate.metadata.namespace === namespace && candidate.metadata.name === entity;
    const hit = opaque.find(isHit);
    if (!hit) throw error;
    const lifted = await readIndex(tx, hit.metadata, advancedIndexOf(hit.metadata, index, tableSet)?.name, entityIds);
    const rest = opaque.filter(candidate => candidate !== hit);
    await writeUntilSettled(tx, [...indexes, ...lifted], rest, tableSet, write);
  }
};

/** 这一批可能在哪些算不出值的唯一索引上换手；只写一行时没有谁和谁换手 */
const opaqueIndexesOf = (items: readonly SwitchVersionSqlItem[]): OpaqueIndex[] => {
  const written = items.reduce((count, { ids }) => count + ids.size, 0);
  if (written < 2) return [];
  return [...new Set(items.map(({ metadata }) => metadata))].flatMap(metadata =>
    opaqueUniqueIndexesOf(metadata).map(({ name }) => ({ metadata, index: name }))
  );
};

/** 读出排不开、要在写入期间拆掉的索引；真有重复时，报这一批写了的那几条 */
const readLiftedIndexes = async (
  tx: SqlStatementSink,
  lifted: readonly LiftedUniqueConstraint[],
  items: readonly SwitchVersionSqlItem[],
  tableSet: WorktreeTableSet
): Promise<LiftedIndex[]> => {
  const indexes: LiftedIndex[] = [];
  for (const { metadata, constraint } of lifted) {
    const ids = items.filter(item => item.metadata === metadata).flatMap(item => [...item.ids]);
    indexes.push(...(await readIndex(tx, metadata, uniqueIndexNameOf(metadata, constraint, tableSet), ids)));
  }
  return indexes;
};

/**
 * 执行重放里的删除、插入与更新，并回填各项的 SELECT 结果；插入与更新的违约归一后上抛。
 *
 * @param tx - 当前事务的执行器
 * @param removals - 按原次序排列的删除项；`successResults` 就地写回这一批落库之前库里有的那几行
 * @param items - 按原次序排列的插入项与更新项；`successResults` 就地写回
 * @param target - 写到哪一套表上、库里还有哪些实体
 *
 * @remarks
 * 没有先后要求时，先删除、再逐条照原次序写入，删除仍按绑定上限分段。为排次序按主键多读一两次：
 * 有唯一约束的实体读一次；这一批删了父行、又改了子行的外键时，再读子行原来挂在谁下面。
 * 要经临时值写的，还要读这一批写到的行，写完再读一遍核对。
 */
export const applySwitchWrites = async (
  tx: SqlStatementSink,
  removals: readonly SwitchVersionSqlItem[],
  items: readonly SwitchVersionSqlItem[],
  { tableSet, schema, includesCascades }: SwitchWriteTarget
): Promise<void> => {
  // 删除事件只发给库里真有的行，并带上它们删之前的样子（见 `dispatch_switch_events`）。在这一批落库之前就读：
  // 同一批里父行先删、子行被级联带走时，轮到子行已经读不到它，和本来就没有这一行分不开
  for (const removal of removals) {
    removal.successResults = await executeSqliteSelectStatements(tx, removal.selectStatements);
  }
  const read = currentRowsReader(tx, tableSet);
  const plan = await orderUniqueWrites(removals, items.flatMap(stepsOf), read, schema);
  const indexes = await readLiftedIndexes(tx, plan.lifted, items, tableSet);
  const opaque = opaqueIndexesOf([...removals, ...items]);
  if ('write' in plan) {
    const target: UniqueWriteTarget<SwitchVersionSqlItem, SwitchStep> = {
      read,
      includesCascades,
      write: step => runStep(tx, step, tableSet),
      patch: patch => runPatch(tx, patch, tableSet),
      remove: (removal, ids) => runRemoval(tx, removal, ids, tableSet),
      attempt: work => inSavepoint(tx, work),
      mergeLog: work => withMergedChangeLog(tx, work)
    };
    return writeUntilSettled(tx, indexes, opaque, tableSet, () => plan.write(target));
  }
  const write = async (): Promise<void> => {
    for (const step of plan.order) {
      if ('write' in step) await runStep(tx, step.write, tableSet);
      else await runRemoval(tx, step.removal, step.ids, tableSet);
    }
  };
  const needsHandover = indexes.length > 0 || opaque.length > 0;
  await (needsHandover ? writeUntilSettled(tx, indexes, opaque, tableSet, write) : write());
};
