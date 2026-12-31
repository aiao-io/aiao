/**
 * @fileoverview 重放里的删除、插入与更新：唯一值先让出、后接手，子行先离开、父行再删；排不开时暂时拆掉唯一索引，
 * 索引被外键引用着拆不得的，经临时值写。
 *
 * 次序由核心 `unique-write-order` 排，这里给它库里现在的值，再按排好的次序写。占着什么值算不出来的唯一索引
 * （表达式、生成列）排不了次序：写到撞上再整批退回，拆掉它重写一遍，写完重建时才知道是不是真的重复。对照的是
 * `packages/rx-adapter-sqlite-core/src/version/switch-writes.ts`：那边没有「建索引要先结清外键」这回事，两份各写。
 */

import type { Results } from '@electric-sql/pglite';

import {
  type AiaoRxEntityId,
  AiaoRxUniqueHandoverError,
  type CurrentRowsReader,
  type EntityMetadata,
  getEntityColumnName,
  type LiftedUniqueConstraint,
  opaqueUniqueIndexesOf,
  orderUniqueWrites,
  PropertyType,
  uniqueWriteFieldsOf,
  type UniqueWriteRowPatch,
  type UniqueWriteTarget
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier, transformValueJsToPGlite, transformValuePGliteToJs } from '../pglite.utils.js';
import { primaryKeyColumnSql, primaryKeyInArraySql } from '../primary-key-column.js';
import { advancedIndexNameOf, storedUniqueIndexNameOf, toReplayWriteError } from '../repository/unique-violation.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import { executeSwitchStatements, splitSwitchStatements } from './execute_switch_statements.js';
import { withMergedChangeLog } from './replay-change-log.js';
import type { SwitchVersionSqlItem, SwitchWriteRow, SwitchWriteTarget } from './switch-result.interface.js';

const FOREIGN_KEYS_SAVEPOINT = '"rx_unique_handover"';

/** 整批写入前后套的保存点：撞上了退回来重写 */
const WRITES_SAVEPOINT = '"rx_handover_writes"';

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
  return property ? transformValuePGliteToJs(value, property) : value;
};

const toStorage = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const property = metadata.propertyMap.get(field);
  return property ? transformValueJsToPGlite(value, property) : value;
};

/** 写下去的值变成从库里读出来的样子：JSON 列写的是文本，读出来的是对象 */
const asStored = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const stored = toStorage(metadata, field, value);
  const type = metadata.propertyMap.get(field)?.type;
  const isJson = type === PropertyType.json || type === PropertyType.keyValue;
  return fromStorage(metadata, field, isJson && stored !== null ? JSON.parse(String(stored)) : stored);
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
  return Object.fromEntries(written.map(field => [field, asStored(metadata, field, entity[field])]));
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

/** 补写一行的几列：占临时值，或把占过临时值的列写回去 */
const runPatch = async (
  sink: AiaoRxAdapterPGlite,
  { metadata, id, values }: UniqueWriteRowPatch,
  { tableSet }: SwitchWriteTarget
): Promise<void> => {
  const assignments = Object.keys(values).map(
    (field, index) => `${quoteIdentifier(getEntityColumnName(metadata, field)!)} = $${index + 2}`
  );
  const params = Object.entries(values).map(([field, value]) => toStorage(metadata, field, value));
  try {
    await sink.query(
      `UPDATE ${getTableNameByMetadata(metadata, tableSet)} SET ${assignments.join(', ')} ` +
        `WHERE ${primaryKeyInArraySql(metadata)};`,
      [[id], ...params]
    );
  } catch (error) {
    throw toReplayWriteError(error, metadata, [values], [id]);
  }
};

/** 当场就报的外键错误：外键检查都推迟到提交，写入时只有 `RESTRICT` 会拦。错误经 worker 或桌面端转发会丢掉别的字段，只认消息 */
const RESTRICTED_PATTERN =
  /update or delete on table .+ violates (?:RESTRICT setting of )?foreign key constraint "([^"]+)"/;

const restrictedBy = (error: unknown): string | undefined => {
  const [, name] = (error instanceof Error && RESTRICTED_PATTERN.exec(error.message)) || [];
  return name && `外键 ${name}`;
};

/** 读出一条索引的定义；库里没有的交回空，没有就无从拆起 */
const readIndex = async (
  sink: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  name: string | undefined,
  ids: readonly AiaoRxEntityId[],
  { tableSet }: SwitchWriteTarget
): Promise<LiftedIndex[]> => {
  if (name === undefined) return [];
  const schema = getSchemaName(metadata, tableSet);
  const { rows } = await sink.query<{ indexdef: string }>(
    'SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = $2;',
    [schema, name]
  );
  const qualified = `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;
  return rows.map(({ indexdef }) => ({ metadata, name: qualified, definition: indexdef, ids }));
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
  for (const { metadata, definition, ids } of indexes) {
    try {
      await sink.query(definition);
    } catch (error) {
      throw toReplayWriteError(error, metadata, [], ids);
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

/** 在保存点里写，失败时整批退回：PG 的事务一出错就作废，不退回保存点没法重写 */
const inSavepoint = async (sink: AiaoRxAdapterPGlite, write: () => Promise<void>): Promise<void> => {
  await sink.query(`SAVEPOINT ${WRITES_SAVEPOINT}`);
  try {
    await write();
  } catch (error) {
    await sink.query(`ROLLBACK TO SAVEPOINT ${WRITES_SAVEPOINT}`);
    await sink.query(`RELEASE SAVEPOINT ${WRITES_SAVEPOINT}`);
    throw error;
  }
  await sink.query(`RELEASE SAVEPOINT ${WRITES_SAVEPOINT}`);
};

/**
 * 整批写入；撞上占着什么值算不出来的唯一索引时退回，拆掉它再写一遍。
 *
 * @param indexes - 已知要在写入期间拆掉的索引
 * @param opaque - 撞上了再拆的索引；拆过的不再列，重建时还撞上就是真的重复
 * @param write - 整批写入，可以重来；失败时整批退回
 */
const writeUntilSettled = async (
  sink: AiaoRxAdapterPGlite,
  indexes: readonly LiftedIndex[],
  opaque: readonly OpaqueIndex[],
  target: SwitchWriteTarget,
  write: () => Promise<void>
): Promise<void> => {
  try {
    await inSavepoint(sink, () => withIndexesLifted(sink, indexes, write));
  } catch (error) {
    if (!(error instanceof AiaoRxUniqueHandoverError)) throw error;
    const { namespace, entity, index, entityIds } = error;
    const isHit = (candidate: OpaqueIndex): boolean =>
      candidate.index === index && candidate.metadata.namespace === namespace && candidate.metadata.name === entity;
    const hit = opaque.find(isHit);
    if (!hit) throw error;
    const lifted = await readIndex(sink, hit.metadata, advancedIndexNameOf(hit.metadata, index), entityIds, target);
    const rest = opaque.filter(candidate => candidate !== hit);
    await writeUntilSettled(sink, [...indexes, ...lifted], rest, target, write);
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
  sink: AiaoRxAdapterPGlite,
  lifted: readonly LiftedUniqueConstraint[],
  items: readonly SwitchVersionSqlItem[],
  target: SwitchWriteTarget
): Promise<LiftedIndex[]> => {
  const indexes: LiftedIndex[] = [];
  for (const { metadata, constraint } of lifted) {
    const ids = items.filter(item => item.metadata === metadata).flatMap(item => [...item.ids]);
    indexes.push(...(await readIndex(sink, metadata, storedUniqueIndexNameOf(metadata, constraint), ids, target)));
  }
  return indexes;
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
 * 要经临时值写的，还要读这一批写到的行，写完再读一遍核对。
 */
export const applySwitchWrites = async (
  sink: AiaoRxAdapterPGlite,
  removals: readonly SwitchVersionSqlItem[],
  items: readonly SwitchVersionSqlItem[],
  target: SwitchWriteTarget
): Promise<void> => {
  for (const removal of removals) removal.successResults = await readRemovedRows(sink, removal, target);
  const read = currentRowsReader(sink, target);
  const plan = await orderUniqueWrites(removals, items.flatMap(stepsOf), read, target.schema);
  const indexes = await readLiftedIndexes(sink, plan.lifted, items, target);
  const opaque = opaqueIndexesOf([...removals, ...items]);
  const clearResults = (): void => {
    for (const item of items) item.successResults = { rows: [], affectedRows: 0, fields: [] };
  };
  const remove = async (removal: SwitchVersionSqlItem, ids: readonly AiaoRxEntityId[]): Promise<void> => {
    await executeSwitchStatements(sink, removal.sql, [ids]);
  };
  if ('write' in plan) {
    const relay: UniqueWriteTarget<SwitchVersionSqlItem, SwitchStep> = {
      read,
      includesCascades: target.includesCascades,
      write: step => runStep(sink, step),
      patch: patch => runPatch(sink, patch, target),
      remove,
      restrictedBy,
      attempt: work => inSavepoint(sink, work),
      mergeLog: work => {
        // 经临时值重写之前，上一趟已经退回保存点：它读回的行也要丢掉，不然事件成倍发出
        clearResults();
        return withMergedChangeLog(sink, work);
      }
    };
    return writeUntilSettled(sink, indexes, opaque, target, () => {
      clearResults();
      return plan.write(relay);
    });
  }
  const write = async (): Promise<void> => {
    clearResults();
    for (const step of plan.order) {
      if ('write' in step) await runStep(sink, step.write);
      else await remove(step.removal, step.ids);
    }
  };
  await (opaque.length === 0 ?
    withIndexesLifted(sink, indexes, write)
  : writeUntilSettled(sink, indexes, opaque, target, write));
};
