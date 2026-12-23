/**
 * @fileoverview 一份合并预览的 Admin 检查（ADMIN-US-290 阶段 C、E2，构建计划 X9、X11）：平台只查得出它认得的规则，这里按 Admin 的清单把候选的
 * 结果再查一遍，部署注入了特殊业务检查时追加在后面。写进 `candidate_meta` 的、与合并之前判定拦截项的（{@link adminChecksOf} 的两个
 * 调用方，`team-side-data.ts` 与 `team-extension.ts`）是同一份算法。清单规则的结果只取决于候选相对主干头的增量与主干上受牵连的记录，存下的就是
 * 此刻的；注入的检查随部署的代码变，合并之前重算。
 */
import type { TeamRecordKey } from '@aiao/rx-plugin-team';
import type { TeamCommitPartition, TeamHookReads, TeamRecord, TeamRecordDelta } from '@aiao/rx-plugin-team/server';
import { checkMerged, extensionChecksOf, type RecordCheck } from '../checks.js';
import type { Check, DataRow, Records, SchemaManifest, Value } from '../model.js';
import { isMissing, schemaModel, uniqueKey, type EntityModel, type RecordField, type SchemaModel } from '../schema.js';
import { adminRecordsOf, changedRecordsOf } from './team-keys.js';
import { teamValueTypeOf } from './team-schema.js';

/** 检查读得到的主干内容。 */
type CheckReads = Pick<TeamHookReads, 'findRecords' | 'readRecords'>;

/** 几行记录在一个唯一字段上的取值，以唯一键（{@link uniqueKey}）为键。 */
interface UniqueLookup {
  readonly entity: EntityModel;
  readonly field: RecordField;
  readonly values: Map<string, Value>;
}

/** 几行记录要的跨记录数据（{@link needsOf}）。 */
interface RowNeeds {
  /** 每个实体的每个唯一字段一项 */
  readonly unique: readonly UniqueLookup[];
  /** 关联的目标记录，同一条只出现一次 */
  readonly targets: readonly TeamRecordKey[];
}

/** 几行记录各有取值的唯一字段与单值关联：按实体与字段并在一起，一次读完。 */
function needsOf(model: SchemaModel, rows: readonly DataRow[]): RowNeeds {
  const unique = new Map<string, UniqueLookup>();
  const targets = new Map<string, TeamRecordKey>();
  const collect = (entity: EntityModel, field: RecordField, value: Value) => {
    if (field.descriptor.unique) {
      const where = JSON.stringify([entity.entity, field.name]);
      const lookup = unique.get(where) ?? { entity, field, values: new Map<string, Value>() };
      unique.set(where, lookup);
      lookup.values.set(uniqueKey(entity.entity, field, value), value);
    }
    const target = field.target === undefined ? undefined : model.entity(field.target);
    if (target === undefined || typeof value !== 'string' || targets.has(value)) return;
    targets.set(value, { namespace: target.namespace, entity: target.entity, entityId: value });
  };
  for (const row of rows) {
    const entity = model.entity(row.entity);
    if (entity === undefined) continue;
    for (const field of entity.fields.filter(item => !isMissing(row.fields[item.name])))
      collect(entity, field, row.fields[field.name]);
  }
  return { unique: [...unique.values()], targets: [...targets.values()] };
}

/**
 * 改动过、但唯一字段的取值没变的记录：主干的内容总是通过检查，取这个值的只有它自己，不必再到主干去找。
 *
 * @returns 唯一键（{@link uniqueKey}）到它在主干里的持有者
 */
function keptHolders(model: SchemaModel, { updates }: TeamRecordDelta): Record<string, string[]> {
  const holders: Record<string, string[]> = {};
  for (const { before, after } of updates) {
    const fields = model.entity(after.entity)?.fields ?? [];
    for (const field of fields.filter(item => item.descriptor.unique)) {
      const [was, is] = [before, after].map(record => record.fields[field.name] as Value | undefined);
      if (isMissing(was) || isMissing(is)) continue;
      const key = uniqueKey(after.entity, field, is!);
      if (was === is || uniqueKey(after.entity, field, was!) === key) holders[key] = [after.entityId];
    }
  }
  return holders;
}

/**
 * 会被新增的记录顶掉的主干记录：Admin 的记录以标识为键，新增的标识在主干上属于另一种实体、那一条又没在这次合并里删掉时，合并之后一个标识就有
 * 两条。推送时按那一刻的主干拦过一次（`team-extension.ts` 的 `insertedKeys()`），两条分支都在第一条合并之前推送时拦不到。平台以命名空间、
 * 实体与主键为键，要逐种实体去读；标识都空着时一条也读不到。
 */
async function displacedBy(
  reads: CheckReads,
  partition: TeamCommitPartition,
  { entities }: SchemaModel,
  { inserts, deletes }: TeamRecordDelta
): Promise<TeamRecord[]> {
  const dropped = new Map(deletes.map(record => [record.entityId, record.entity]));
  const keys = inserts.flatMap(({ entity, entityId }) =>
    entities
      .filter(other => other.entity !== entity && other.entity !== dropped.get(entityId))
      .map((other): TeamRecordKey => ({ namespace: other.namespace, entity: other.entity, entityId }))
  );
  return keys.length ? reads.readRecords(partition, keys) : [];
}

/** 标识被占用的那几条新增，按记录标识排序：整条记录的检查，字段处写 `$record`（同登记数据模式时的「实体不受支持」）。 */
const takenChecks = (displaced: readonly TeamRecord[]): Check[] =>
  [...new Set(displaced.map(record => record.entityId))]
    .sort()
    .map(recordId => ({ recordId, field: '$record', message: '记录标识已被主干上另一种实体的记录占用' }));

/**
 * 清单规则的检查（`checks.ts` 的 `checkMerged()`）：改动过的记录取候选结果，跨记录的检查经平台分两轮读主干：
 * 1. 改动过的记录取了新值的唯一键（持有者读整行，都是受牵连的记录；没变的见 {@link keptHolders}）与关联目标，再读谁引用了主干上不再在的
 *    那几条——删掉的，与被新增的记录顶掉的（{@link displacedBy}）；引用它们的也是受牵连的记录。只改了字段的记录还在，引用它的不受牵连；
 * 2. 受牵连的记录自己的唯一键（只要持有者）与关联目标——`checkMerged()` 连同它们一起检查，缺了哪个都是内部错误。
 *
 * 每一轮按实体与字段一次读完、互不相干的同时发出：读取次数至多与清单里的字段数有关，与改动了多少条记录无关（一次改一万条也是这几次）。新增的
 * 标识被占用的（{@link takenChecks}）排在前面。
 */
async function manifestChecks(
  reads: CheckReads,
  partition: TeamCommitPartition,
  schema: SchemaManifest,
  delta: TeamRecordDelta
): Promise<Check[]> {
  const model = schemaModel(schema);
  const after = [...delta.inserts, ...delta.updates.map(update => update.after)];
  const merged = adminRecordsOf(after);
  const touched = new Set([...after, ...delta.deletes].map(record => record.entityId));
  const related: Records = {};
  const known = new Set(touched);
  const suspects = new Set<string>();
  const holders = keptHolders(model, delta);
  const relate = (records: readonly TeamRecord[], suspect: boolean) => {
    for (const record of records.filter(item => !touched.has(item.entityId))) {
      Object.assign(related, adminRecordsOf([record]));
      known.add(record.entityId);
      if (suspect) suspects.add(record.entityId);
    }
  };
  /** 几个唯一字段在主干里的持有者，读过的键不再读；`suspect` 时持有者整行读进来、算受牵连的记录。 */
  const loadHolders = async (lookups: readonly UniqueLookup[], suspect: boolean) => {
    const asked = lookups
      .map(lookup => ({ ...lookup, wanted: [...lookup.values].filter(([key]) => !Object.hasOwn(holders, key)) }))
      .filter(({ wanted }) => wanted.length > 0);
    const answers = await Promise.all(
      asked.map(({ entity, field, wanted }) => {
        const values = wanted.map(([, value]) => value);
        return reads.findRecords(partition, entity, field.name, values, teamValueTypeOf(field));
      })
    );
    for (const [index, { entity, field, values, wanted }] of asked.entries()) {
      const found = answers[index];
      // 平台与清单归一取值的规则相同：读回来的每一条都落在要找的某个键上
      const byKey = Map.groupBy(found, record => uniqueKey(entity.entity, field, record.fields[field.name] as Value));
      for (const key of byKey.keys())
        if (!values.has(key)) throw new Error(`the trunk answered a unique key nobody asked for: ${key}`);
      for (const [key] of wanted) holders[key] = (byKey.get(key) ?? []).map(record => record.entityId).sort();
      if (suspect) relate(found, true);
    }
  };
  /** 关联目标，读过的、改动过的不再读。 */
  const loadTargets = async (targets: readonly TeamRecordKey[]) => {
    const missing = targets.filter(({ entityId }) => !known.has(entityId));
    if (!missing.length) return;
    for (const { entityId } of missing) known.add(entityId);
    relate(await reads.readRecords(partition, missing), false);
  };
  /** 主干上引用了不再在的那几条（`gone`）的记录，每个指得到它们的关联字段一份；都是受牵连的记录。 */
  const referrersOf = (gone: readonly TeamRecord[]) => {
    const lost = Map.groupBy(gone, record => record.entity);
    const pointing = model.entities.flatMap(entity =>
      entity.fields.map(field => ({
        entity,
        field,
        targets: field.target === undefined ? [] : (lost.get(field.target) ?? [])
      }))
    );
    return Promise.all(
      pointing
        .filter(({ targets }) => targets.length > 0)
        .map(({ entity, field, targets }) => {
          const ids = targets.map(record => record.entityId);
          return reads.findRecords(partition, entity, field.name, ids);
        })
    );
  };
  const own = needsOf(model, Object.values(merged));
  // 主干的内容总是通过检查：没改动的记录引用的那一条只要还在、还是同一种实体，这处引用就不会出错，不必读它；空着的标识没有谁引用。
  // 三样互不相干，同时发出：平台合成一条语句
  const [displaced, referring] = await Promise.all([
    displacedBy(reads, partition, model, delta),
    referrersOf(delta.deletes),
    loadHolders(own.unique, true)
  ]);
  await loadTargets(own.targets);
  // 标识极少被占用，占用了才另读谁引用了被顶掉的
  for (const records of [...referring, ...(await referrersOf(displaced))]) relate(records, true);
  // 第二轮：受牵连的记录自己的唯一键与关联目标
  const others = needsOf(
    model,
    [...suspects].map(id => related[id])
  );
  await loadHolders(others.unique, false);
  await loadTargets(others.targets);
  const found = checkMerged(schema, {
    touched: [...touched].sort(),
    merged,
    related,
    known: [...known],
    suspects: [...suspects],
    holders
  });
  return [...takenChecks(displaced), ...found];
}

/**
 * 一份合并预览的 Admin 检查：清单规则在前，部署注入的特殊业务检查追加在后。只读。
 *
 * @param reads - 钩子的读法（只读主干的内容）
 * @param partition - 分区
 * @param schema - 工作台当前的清单
 * @param delta - 候选的结果相对它绑定的主干头的增量
 * @param hook - 部署注入的特殊业务检查；没有为 `undefined`
 * @returns 全部检查；空数组是通过
 * @throws Error 注入的检查交回的形状不对（内部错误）
 */
export async function adminChecksOf(
  reads: CheckReads,
  partition: TeamCommitPartition,
  schema: SchemaManifest,
  delta: TeamRecordDelta,
  hook: RecordCheck | undefined
): Promise<Check[]> {
  const checks = await manifestChecks(reads, partition, schema, delta);
  return hook === undefined ? checks : [...checks, ...extensionChecksOf(hook, schema, changedRecordsOf(delta))];
}
