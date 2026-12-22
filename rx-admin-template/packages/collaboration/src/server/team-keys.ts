/**
 * @fileoverview 记录在 Admin 与平台之间的翻译（ADMIN-US-290 阶段 C，构建计划 C20、§3.5、T9）：Admin 的记录只以标识为键，平台的以（命名
 * 空间、实体、主键）为键。冲突位置与冲突选择的翻译浏览器也用，在 `team-commands/resolutions.ts`，这里原样交出。
 */
import type { TeamRecordKey } from '@aiao/rx-plugin-team';
import type { TeamRecord, TeamRecordDelta } from '@aiao/rx-plugin-team/server';
import type { ChangedRecord } from '../checks.js';
import type { ChangeSet, Records, Value } from '../model.js';
import { rowAt } from '../records.js';

export {
  adminConflictOf,
  adminKeyOf,
  adminResolutionOf,
  platformResolutionOf,
  recordIndexOf,
  type TeamEntityRef,
  type TeamRecordIndex
} from '../team-commands/resolutions.js';

/**
 * Admin 的记录翻成平台的：按清单补上命名空间，记录标识即主键。
 *
 * @param records - Admin 的记录
 * @param namespaceOf - 实体所属的命名空间（`schema.ts` 的 `namespaceOf()`）
 * @returns 平台的记录，按 `records` 的顺序
 */
export function teamRecordsOf(records: Records, namespaceOf: (entity: string) => string): TeamRecord[] {
  return Object.entries(records).map(([entityId, row]) => ({
    namespace: namespaceOf(row.entity),
    entity: row.entity,
    entityId,
    fields: { ...row.fields }
  }));
}

/**
 * 平台的记录翻成 Admin 的：以主键为键。
 *
 * @param records - 平台的记录
 * @returns Admin 的记录
 * @throws Error 同一个主键落在两个实体里
 */
export function adminRecordsOf(records: readonly TeamRecord[]): Records {
  const result: Records = {};
  for (const record of records) {
    const existing = Object.hasOwn(result, record.entityId) ? result[record.entityId] : undefined;
    if (existing !== undefined) throw new Error(`record ${record.entityId} is ambiguous across entities`);
    result[record.entityId] = { entity: record.entity, fields: { ...(record.fields as Record<string, Value>) } };
  }
  return result;
}

/**
 * 增量改到的记录，前后都是 Admin 的整行（特殊业务检查与合并的变更日志读它）：按记录标识排，新增的没有之前，删除的没有之后。
 *
 * @param delta - 平台的增量
 * @returns 每条记录一项
 */
export function changedRecordsOf({ inserts, updates, deletes }: TeamRecordDelta): ChangedRecord[] {
  const before = adminRecordsOf([...deletes, ...updates.map(update => update.before)]);
  const after = adminRecordsOf([...inserts, ...updates.map(update => update.after)]);
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return ids.map(id => ({ id, before: rowAt(before, id), after: rowAt(after, id) }));
}

type Fields = Record<string, Value>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 同一条记录前后的字段级变更（`changes.ts` 的写法）：`patch` 取新值，`inversePatch` 取旧值，没有变化为 `null`。 */
function updateOf(before: TeamRecord, after: TeamRecord): ChangeSet | null {
  const patch: Fields = {};
  const inversePatch: Fields = {};
  const old = before.fields as Fields;
  const next = after.fields as Fields;
  for (const field of new Set([...Object.keys(old), ...Object.keys(next)])) {
    const had = Object.hasOwn(old, field);
    const has = Object.hasOwn(next, field);
    if (had && has && same(old[field], next[field])) continue;
    if (has) patch[field] = next[field];
    if (had) inversePatch[field] = old[field];
  }
  if (Object.keys(patch).length === 0 && Object.keys(inversePatch).length === 0) return null;
  return {
    namespace: after.namespace,
    entity: after.entity,
    entityId: after.entityId,
    operation: 'update',
    patch,
    inversePatch
  };
}

/**
 * 平台候选的结果增量翻成 Admin 候选的字段级变更（相对主干头）：按记录标识排序，同一标识先删除、再新增（`diffRecords()` 的顺序），
 * 修改只列变了的字段。
 *
 * @param delta - 平台的增量
 * @returns Admin 的字段级变更
 */
export function adminChangesOf(delta: TeamRecordDelta): ChangeSet[] {
  const ordered: { readonly id: string; readonly rank: number; readonly change: ChangeSet }[] = [];
  for (const record of delta.deletes)
    ordered.push({
      id: record.entityId,
      rank: 0,
      change: { ...keyOf(record), operation: 'delete', patch: null, inversePatch: { ...(record.fields as Fields) } }
    });
  for (const { before, after } of delta.updates) {
    const change = updateOf(before, after);
    if (change !== null) ordered.push({ id: after.entityId, rank: 1, change });
  }
  for (const record of delta.inserts)
    ordered.push({
      id: record.entityId,
      rank: 2,
      change: { ...keyOf(record), operation: 'insert', patch: { ...(record.fields as Fields) }, inversePatch: null }
    });
  return ordered
    .sort((a, b) =>
      a.id < b.id ? -1
      : a.id > b.id ? 1
      : a.rank - b.rank
    )
    .map(item => item.change);
}

/** 记录位置（去掉字段）。 */
const keyOf = (record: TeamRecordKey) => ({
  namespace: record.namespace,
  entity: record.entity,
  entityId: record.entityId
});
