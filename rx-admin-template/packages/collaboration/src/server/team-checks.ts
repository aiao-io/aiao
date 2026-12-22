/**
 * @fileoverview 一份合并预览的 Admin 检查（ADMIN-US-290 阶段 C、E2，构建计划 X9、X11）：平台只查得出它认得的规则，这里按 Admin 的清单把候选的
 * 结果再查一遍，部署注入了特殊业务检查时追加在后面。写进 `candidate_meta` 的、与合并之前判定拦截项的（{@link adminChecksOf} 的两个
 * 调用方，`team-side-data.ts` 与 `team-extension.ts`）是同一份算法。清单规则的结果只取决于候选相对主干头的增量与主干上受牵连的记录，存下的就是
 * 此刻的；注入的检查随部署的代码变，合并之前重算。
 */
import type { TeamCommitPartition, TeamHookReads, TeamRecord, TeamRecordDelta } from '@aiao/rx-plugin-team/server';
import { checkMerged, extensionChecksOf, type RecordCheck } from '../checks.js';
import type { Check, DataRow, Records, SchemaManifest, Value } from '../model.js';
import { isMissing, schemaModel, uniqueKey, type EntityModel, type RecordField } from '../schema.js';
import { adminRecordsOf, changedRecordsOf } from './team-keys.js';
import { teamValueTypeOf } from './team-schema.js';

/** 检查读得到的主干内容。 */
type CheckReads = Pick<TeamHookReads, 'findRecords' | 'readRecords'>;

/**
 * 清单规则的检查（`checks.ts` 的 `checkMerged()`）：改动过的记录取候选结果，跨记录的检查经平台分两轮读主干（同阶段 C 之前的
 * `merge-inputs.ts`）：
 * 1. 改动过的记录取值涉及的唯一键（持有者读整行，都是受牵连的记录）与关联目标，引用了改动记录的记录（也是受牵连的记录）；
 * 2. 受牵连的记录自己的唯一键（只要持有者）与关联目标——`checkMerged()` 连同它们一起检查，缺了哪个都是内部错误。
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
  const holders: Record<string, string[]> = {};
  const relate = (records: readonly TeamRecord[], suspect: boolean) => {
    for (const record of records.filter(item => !touched.has(item.entityId))) {
      Object.assign(related, adminRecordsOf([record]));
      known.add(record.entityId);
      if (suspect) suspects.add(record.entityId);
    }
  };
  /** 唯一键在主干里的持有者；`suspect` 时持有者整行读进来、算受牵连的记录。读过的键不再读。 */
  const loadHolders = async (entity: EntityModel, field: RecordField, value: Value, suspect: boolean) => {
    const key = uniqueKey(entity.entity, field, value);
    if (Object.hasOwn(holders, key)) return;
    const found = await reads.findRecords(partition, entity, field.name, [value], teamValueTypeOf(field));
    holders[key] = found.map(record => record.entityId).sort();
    if (suspect) relate(found, true);
  };
  /** 一行要的跨记录数据：唯一键的持有者与关联目标（读过的、改动过的不再读）。 */
  const preload = async (row: DataRow, suspect: boolean) => {
    const entity = model.entity(row.entity);
    for (const field of entity?.fields ?? []) {
      const value = row.fields[field.name];
      if (entity === undefined || isMissing(value)) continue;
      if (field.descriptor.unique) await loadHolders(entity, field, value, suspect);
      const target = field.target === undefined ? undefined : model.entity(field.target);
      if (target === undefined || typeof value !== 'string' || known.has(value)) continue;
      known.add(value);
      relate(
        await reads.readRecords(partition, [{ namespace: target.namespace, entity: target.entity, entityId: value }]),
        false
      );
    }
  };
  for (const row of Object.values(merged)) await preload(row, true);
  const changedEntities = new Set([...after, ...delta.deletes].map(record => record.entity));
  for (const entity of model.entities)
    for (const field of entity.fields.filter(item => item.target !== undefined && changedEntities.has(item.target)))
      relate(await reads.findRecords(partition, entity, field.name, [...touched]), true);
  // 第二轮：受牵连的记录自己的唯一键与关联目标
  for (const id of [...suspects]) await preload(related[id], false);
  return checkMerged(schema, {
    touched: [...touched].sort(),
    merged,
    related,
    known: [...known],
    suspects: [...suspects],
    holders
  });
}

/**
 * 一份合并预览的 Admin 检查：清单规则在前，部署注入的特殊业务检查追加在后（同内存引擎）。只读。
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
