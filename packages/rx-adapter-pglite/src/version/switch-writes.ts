/**
 * @fileoverview 重放里的删除、插入与更新：唯一值先让出、后接手，子行先离开、父行再删；排不开时暂时拆掉唯一索引。
 *
 * 次序由核心 `unique-write-order` 排，这里给它库里现在的值，再按排好的次序写。对照的是
 * `packages/rx-adapter-sqlite-core/src/version/switch-writes.ts`：那边没有「建索引要先结清外键」这回事，两份各写。
 */

import type { Results } from '@electric-sql/pglite';

import {
  type AiaoRxEntityId,
  type CurrentRowsReader,
  type EntityMetadata,
  getEntityColumnName,
  type LiftedUniqueConstraint,
  orderUniqueWrites,
  uniqueWriteFieldsOf
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier, transformValueJsToPGlite, transformValuePGliteToJs } from '../pglite.utils.js';
import { primaryKeyColumnSql, primaryKeyInArraySql } from '../primary-key-column.js';
import { storedUniqueIndexNameOf, toReplayWriteError, toUniqueViolationError } from '../repository/unique-violation.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import { executeSwitchStatements, splitSwitchStatements } from './execute_switch_statements.js';
import type { SwitchVersionSqlItem, SwitchWriteRow, SwitchWriteTarget } from './switch-result.interface.js';

const FOREIGN_KEYS_SAVEPOINT = '"rx_unique_handover"';

/** 一步：写一行，并收下它的 `RETURNING` */
interface SwitchStep {
  readonly metadata: EntityMetadata;
  readonly item: SwitchVersionSqlItem;
  readonly statement: string;
  readonly row?: SwitchWriteRow;
}

/** 要拆掉的一条唯一索引，连同库里记着的定义 */
interface LiftedIndex {
  readonly metadata: EntityMetadata;
  /** 带 schema 的索引名，已加引号 */
  readonly name: string;
  readonly definition: string;
}

const fromStorage = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const property = metadata.propertyMap.get(field);
  return property ? transformValuePGliteToJs(value, property) : value;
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
      const stored = property ? transformValueJsToPGlite(entity[field], property) : entity[field];
      return [field, fromStorage(metadata, field, stored)];
    })
  );
};

const currentRowsReader =
  (sink: AiaoRxAdapterPGlite, { tableSet }: SwitchWriteTarget): CurrentRowsReader =>
  async (metadata, ids, fields) => {
    // 按位置起别名：物理列名可以和主键列、和彼此的字段名相同
    const columns = fields.map(
      (field, index) => `${quoteIdentifier(getEntityColumnName(metadata, field)!)} AS "f${index}"`
    );
    const { rows } = await sink.query<Record<string, unknown>>(
      `SELECT ${[`${primaryKeyColumnSql(metadata)} AS "id"`, ...columns].join(', ')} ` +
        `FROM ${getTableNameByMetadata(metadata, tableSet)} WHERE ${primaryKeyInArraySql(metadata)};`,
      [ids]
    );
    return rows.map(row => [
      row['id'],
      Object.fromEntries(fields.map((field, index) => [field, fromStorage(metadata, field, row[`f${index}`])]))
    ]);
  };

const stepsOf = (item: SwitchVersionSqlItem): SwitchStep[] =>
  splitSwitchStatements(item.sql).map((statement, index) => ({
    metadata: item.metadata,
    item,
    statement,
    row: item.rows?.[index]
  }));

/** 把一段结果接到这一项已有的结果后面 */
const appendResults = (item: SwitchVersionSqlItem, result: Results<Record<string, unknown>>): void => {
  const combined = item.successResults!;
  combined.rows.push(...result.rows);
  combined.affectedRows = (combined.affectedRows ?? 0) + (result.affectedRows ?? result.rows.length);
  combined.fields = result.fields;
};

const runStep = async (sink: AiaoRxAdapterPGlite, { metadata, item, statement, row }: SwitchStep): Promise<void> => {
  try {
    appendResults(item, await sink.query<Record<string, unknown>>(statement));
  } catch (error) {
    const patches = Array.from(item.changes.values()).map(change => change.patch ?? {});
    const ids: AiaoRxEntityId[] = row ? [row.id] : [...item.ids];
    throw toReplayWriteError(error, metadata, patches, ids);
  }
};

/**
 * 读出要删的行：删除事件只发给库里真有的行，并带上它们删之前的样子（见 `dispatch_switch_events`）。
 *
 * 在这一批落库之前读，不用 `DELETE … RETURNING`：同一批里父行先删、子行被级联带走时，轮到子行那条 `DELETE` 已经读不回它，
 * 和本来就没有这一行分不开。
 */
const readRemovedRows = (
  sink: AiaoRxAdapterPGlite,
  { metadata, ids }: SwitchVersionSqlItem,
  { tableSet }: SwitchWriteTarget
): Promise<Results<Record<string, unknown>>> =>
  sink.query<Record<string, unknown>>(
    `SELECT * FROM ${getTableNameByMetadata(metadata, tableSet)} WHERE ${primaryKeyInArraySql(metadata)};`,
    [[...ids]]
  );

/** 读出要拆的索引；库里没有的不列，没有就无从拆起 */
const readLiftedIndexes = async (
  sink: AiaoRxAdapterPGlite,
  lifted: readonly LiftedUniqueConstraint[],
  { tableSet }: SwitchWriteTarget
): Promise<LiftedIndex[]> => {
  const indexes: LiftedIndex[] = [];
  for (const { metadata, constraint } of lifted) {
    const schema = getSchemaName(metadata, tableSet);
    const name = storedUniqueIndexNameOf(metadata, constraint);
    const { rows } = await sink.query<{ indexdef: string }>(
      'SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = $2;',
      [schema, name]
    );
    if (rows.length === 0) continue;
    indexes.push({
      metadata,
      name: `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`,
      definition: rows[0].indexdef
    });
  }
  return indexes;
};

/**
 * 当场结清推迟到提交的外键检查：有检查悬着的表，PG 不让建索引。
 *
 * @returns 是否结清；指向的行要到同一事务的后一批才写进来时结不清，退回原样
 */
const settleForeignKeys = async (sink: AiaoRxAdapterPGlite): Promise<boolean> => {
  await sink.query(`SAVEPOINT ${FOREIGN_KEYS_SAVEPOINT}`);
  const settled = await sink.query('SET CONSTRAINTS ALL IMMEDIATE').then(
    () => true,
    () => false
  );
  if (!settled) await sink.query(`ROLLBACK TO SAVEPOINT ${FOREIGN_KEYS_SAVEPOINT}`);
  await sink.query(`RELEASE SAVEPOINT ${FOREIGN_KEYS_SAVEPOINT}`);
  return settled;
};

const rebuildIndexes = async (sink: AiaoRxAdapterPGlite, indexes: readonly LiftedIndex[]): Promise<void> => {
  for (const { metadata, definition } of indexes) {
    try {
      await sink.query(definition);
    } catch (error) {
      throw toUniqueViolationError(error, metadata);
    }
  }
  await sink.query('SET CONSTRAINTS ALL DEFERRED');
};

/**
 * 拆掉几条唯一索引，写完按原定义重建；重建时数据库重新校验整张表，真重复照样报出来。
 *
 * 外键在这一批写完时还没成立的（同一事务里分表、分页落的批，指向的行还在后一批），推迟到这个事务提交前重建：
 * 那时外键必须成立，重建不了就整个事务回滚。写到一半失败不用另外恢复，PG 的事务一出错就只能回滚。
 */
const withIndexesLifted = async (
  sink: AiaoRxAdapterPGlite,
  indexes: readonly LiftedIndex[],
  write: () => Promise<void>
): Promise<void> => {
  if (indexes.length === 0) return write();
  for (const { name } of indexes) await sink.query(`DROP INDEX ${name}`);
  await write();
  if (await settleForeignKeys(sink)) return rebuildIndexes(sink, indexes);
  sink.runBeforeCommit(async () => {
    await sink.query('SET CONSTRAINTS ALL IMMEDIATE');
    await rebuildIndexes(sink, indexes);
  });
};

/**
 * 执行重放里的删除、插入与更新，并回填各项的结果；插入与更新的违约归一后上抛。
 *
 * @param sink - 当前事务的门面
 * @param removals - 按原次序排列的删除项；`successResults` 就地写回这一批落库之前库里有的那几行
 * @param items - 按原次序排列的插入项与更新项；`successResults` 就地写回
 * @param target - 写到哪一套表上、库里还有哪些实体
 *
 * @remarks
 * 没有先后要求时，先删除、再逐条照原次序写入，每一项删除仍是一条语句。为排次序按主键多读一两次：
 * 有唯一约束的实体读一次；这一批删了父行、又改了子行的外键时，再读子行原来挂在谁下面。
 */
export const applySwitchWrites = async (
  sink: AiaoRxAdapterPGlite,
  removals: readonly SwitchVersionSqlItem[],
  items: readonly SwitchVersionSqlItem[],
  target: SwitchWriteTarget
): Promise<void> => {
  for (const removal of removals) removal.successResults = await readRemovedRows(sink, removal, target);
  for (const item of items) item.successResults = { rows: [], affectedRows: 0, fields: [] };
  const { order, lifted } = await orderUniqueWrites(
    removals,
    items.flatMap(stepsOf),
    currentRowsReader(sink, target),
    target.schema
  );
  const indexes = await readLiftedIndexes(sink, lifted, target);
  await withIndexesLifted(sink, indexes, async () => {
    for (const step of order) {
      if ('write' in step) await runStep(sink, step.write);
      else await executeSwitchStatements(sink, step.removal.sql, [step.ids]);
    }
  });
};
