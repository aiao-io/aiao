/**
 * @fileoverview 记录标识与冲突位置在 Admin 与平台之间的翻译（ADMIN-US-290 阶段 C，构建计划 C20、§3.5、T9）。
 *
 * Admin 的记录只以标识为键（`Records`、冲突选择的 `记录/字段` 与 `记录/$record`），平台的以（命名空间、实体、主键）为键。Admin 上传时按
 * 记录标识核对内容，所以一个工作台里记录标识与（命名空间、实体、主键）一一对应。这里只有平台翻回 Admin 的一半（扩展写候选附表、读取层
 * 交回 Admin 形状）；Admin 的冲突选择翻成平台的一半在客户端（`../team-commands.ts` 的 `platformResolutionOf()`，ADMIN-US-290 阶段 E2）。
 */
import type { TeamConflict, TeamConflictLocation, TeamRecordKey, TeamResolution } from '@aiao/rx-plugin-team';
import type { TeamRecord, TeamRecordDelta } from '@aiao/rx-plugin-team/server';
import { type ChangeSet, type Conflict, type DataRow, type Records, type Resolution, type Value } from '../model.js';

/** 整条记录的冲突位置在 Admin 键里的写法。 */
const wholeRecord = '$record';

/** 记录所在的实体。 */
export type TeamEntityRef = Pick<TeamRecordKey, 'namespace' | 'entity'>;

/** 按记录标识找它所在的实体。 */
export interface TeamRecordIndex {
  /**
   * @param recordId - 记录标识
   * @returns 它所在的实体；不在索引里为 `null`
   * @throws Error 同一个标识落在两个实体里
   */
  locate(recordId: string): TeamEntityRef | null;
}

/**
 * 由一批记录位置建出按标识找实体的索引（`team-history.ts` 按候选增量、旧预览的改动与主干合并的单元找锚定讨论的记录）。
 *
 * @param keys - 记录位置
 * @returns 索引；同一个标识落在两个实体里时，查它才报错
 */
export function recordIndexOf(keys: Iterable<TeamRecordKey>): TeamRecordIndex {
  const found = new Map<string, Map<string, TeamEntityRef>>();
  for (const { namespace, entity, entityId } of keys) {
    const entities = found.get(entityId) ?? new Map<string, TeamEntityRef>();
    entities.set(JSON.stringify([namespace, entity]), { namespace, entity });
    found.set(entityId, entities);
  }
  return {
    locate(recordId) {
      const entities = found.get(recordId);
      if (entities === undefined) return null;
      if (entities.size > 1)
        throw new Error(`record ${recordId} is ambiguous across ${[...entities.keys()].join(', ')}`);
      return [...entities.values()][0];
    }
  };
}

/**
 * 平台冲突位置在 Admin 里的键。
 *
 * @param location - 平台的冲突位置
 * @returns `记录/字段`，整条记录为 `记录/$record`
 */
export const adminKeyOf = (location: TeamConflictLocation): string =>
  `${location.entityId}/${location.field ?? wholeRecord}`;

/** 平台整条记录一侧的取值换成 Admin 的 `{ entity, fields }`；不存在的一侧仍不存在。 */
const rowOf = (entity: string, side: unknown): DataRow | undefined =>
  side === undefined ? undefined : { entity, fields: { ...(side as Record<string, Value>) } };

/**
 * 平台的冲突选择翻回 Admin 的（候选附表存 Admin 形状的选择）。
 *
 * @param resolution - 平台的冲突选择
 * @returns Admin 的冲突选择
 */
export function adminResolutionOf(resolution: TeamResolution): Resolution {
  const choice = { key: adminKeyOf(resolution), choice: resolution.choice };
  if (!Object.hasOwn(resolution, 'value')) return choice;
  const value =
    resolution.field === null && resolution.value !== null ?
      rowOf(resolution.entity, resolution.value)
    : (resolution.value as Value);
  return { ...choice, value };
}

/**
 * 平台的一个冲突翻成 Admin 的：字段级的三处取值原样，整条记录的换成 `{ entity, fields }`，不存在的一侧不出现。
 *
 * @param conflict - 平台的冲突
 * @returns Admin 的冲突
 */
export function adminConflictOf(conflict: TeamConflict): Conflict {
  const side = (value: unknown) =>
    conflict.field === null ? rowOf(conflict.entity, value) : (value as Value | undefined);
  const sides = { base: side(conflict.base), source: side(conflict.source), target: side(conflict.target) };
  return {
    key: adminKeyOf(conflict),
    recordId: conflict.entityId,
    field: conflict.field,
    ...Object.fromEntries(Object.entries(sides).filter(([, value]) => value !== undefined))
  } as Conflict;
}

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
