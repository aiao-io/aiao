/**
 * @fileoverview 冲突位置与冲突选择在 Admin 与平台之间的翻译（ADMIN-US-290 阶段 C、E2，构建计划 C20、§3.5、T9、T13）。
 *
 * Admin 的记录只以标识为键（`Records`、冲突选择的 `记录/字段` 与 `记录/$record`），平台的以（命名空间、实体、主键）为键。Admin 上传时按
 * 记录标识核对内容，所以一个工作台里记录标识与（命名空间、实体、主键）一一对应；读到同一个标识落在两个实体里说明数据不是 Admin 写的，
 * 直接报错，不猜。记录与增量的翻译只有命令入口用，在 `server/team-keys.ts`。
 */
import type { TeamConflict, TeamConflictLocation, TeamRecordKey, TeamResolution } from '@aiao/rx-plugin-team';
import { demand, type Conflict, type DataRow, type Resolution, type Value } from '../model.js';

/** 平台的字段名：字母开头的字母、数字与下划线（Admin 的键允许数字或下划线开头，那样的字段不会是冲突）。 */
const identifierPattern = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
/** 整条记录的冲突位置在 Admin 键里的写法。 */
const wholeRecord = '$record';
/** 冲突位置已变化：与 Admin 现行对「选择指向的位置不是冲突」的回答相同（金样钉住）。 */
const moved = '冲突位置已变化，请刷新预览';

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
 * 由一批记录位置（任务分支与主干自共同起点以来改到的记录）建出按标识找实体的索引。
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

/** Admin 的冲突键拆成记录与字段（`$record` 为 `null`）；键的写法已由命令解析核对过。 */
function parseKey(key: string): { readonly recordId: string; readonly field: string | null } {
  const slash = key.indexOf('/');
  const field = key.slice(slash + 1);
  return { recordId: key.slice(0, slash), field: field === wholeRecord ? null : field };
}

/**
 * 平台冲突位置在 Admin 里的键。
 *
 * @param location - 平台的冲突位置
 * @returns `记录/字段`，整条记录为 `记录/$record`
 */
export const adminKeyOf = (location: TeamConflictLocation): string =>
  `${location.entityId}/${location.field ?? wholeRecord}`;

/** 整条记录的手动取值：Admin 是 `{ entity, fields }` 或 `null`，平台是字段对象或 `null`；实体对不上即不合规。 */
function recordValueOf(value: Resolution['value'], entity: string): unknown {
  if (value === null) return null;
  const row = value as Partial<DataRow> | undefined;
  demand(
    typeof row === 'object' && row.entity === entity && typeof row.fields === 'object' && row.fields !== null,
    'invalid',
    '记录格式错误'
  );
  return { ...row.fields };
}

/**
 * Admin 的一个冲突选择翻成平台的：按索引补上记录所在的实体，整条记录的手动取值换成字段对象。
 *
 * @param resolution - Admin 的冲突选择
 * @param index - 任务分支与主干自共同起点以来改到的记录
 * @returns 平台的冲突选择
 * @throws CollaborationError `stale`（字段不是标识符，或记录不在改动里：都不可能是冲突）、`invalid`（整条记录的取值实体对不上）
 * @throws Error 同一个记录标识落在两个实体里
 */
export function platformResolutionOf(resolution: Resolution, index: TeamRecordIndex): TeamResolution {
  const { recordId, field } = parseKey(resolution.key);
  demand(field === null || identifierPattern.test(field), 'stale', moved);
  const located = index.locate(recordId);
  demand(located, 'stale', moved);
  const position = { ...located, entityId: recordId, field, choice: resolution.choice };
  if (!Object.hasOwn(resolution, 'value')) return position;
  return { ...position, value: field === null ? recordValueOf(resolution.value, located.entity) : resolution.value };
}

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
