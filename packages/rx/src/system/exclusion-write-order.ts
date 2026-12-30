/**
 * @fileoverview 声明了区间排他的实体在批量写入与切换重放里的执行顺序（US-030 AC#14）。
 *
 * 区间排他按行即时检查（两后端都不延迟）。两类适配器的切换重放（undo / redo / 切分支 /
 * 同步拉取）按 删除 → 插入 → 更新 执行，批量 `mutations` 按 插入 → 更新 → 删除 执行：
 * 「截止旧行 `to` + 新开一行 `from`」一起重放或一起保存时，先插新行、后截旧行，中间态重叠被拒，
 * 而终态完全合法。
 *
 * 对**声明了区间排他的实体**改为 删除 → 更新 → 插入：
 * - 删除与更新执行完时，这张表恰好是终态去掉本批新插的行——合法终态的子集；插入逐行加回去，
 *   每一步仍是终态的子集，不可能撞上排他（唯一约束同理）；
 * - 更新内部把收窄类（相等列不变、每一维只缩不扩）排最前：收窄不可能造出新的重叠，却能为后面
 *   扩区间的更新腾出空间，「调整两行分界点」的重放因此两个方向都能过；其余更新保持原相对顺序；
 * - 外键不受影响：两后端的外键都在提交时检查（SQLite 事务内 `defer_foreign_keys`、PG 外键
 *   `DEFERRABLE INITIALLY DEFERRED`），更新先于本批插入、暂时引用到还没插入的行不会当场报错。
 *
 * 不放宽约束：「无论什么顺序都要经过重叠」的写入（两行互换区间）仍被拒，调用方经中间值分两步写。
 * 没有声明区间排他的实体顺序不变。
 */

import type { EntityType } from '../entity/entity.interface.js';
import {
  compileExclusionConstraint,
  type CompiledExclusionColumn,
  type CompiledExclusionConstraint,
  type CompiledExclusionRange,
  type ExclusionBounds
} from '../entity/exclusion-constraint.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { AiaoRxMutationsMap } from '../rx-adapter.js';
import { getEntityMetadata, getEntityStatus } from '../rx-utils.js';
import type { RowValues } from './current-rows.js';
import { uniqueFieldsOf, type UniqueWrite } from './unique-handover.js';
import { planUniqueWrites } from './unique-write-order.js';

/**
 * 实体的写入是否按「删除 → 更新 → 插入」排（声明了区间排他即是）。
 *
 * @param metadata - 实体元数据
 */
export const ordersWritesForExclusion = (metadata: EntityMetadata): boolean => metadata.exclusionMap.size > 0;

/** 一条更新的前后值：`patch` 是写下去的新值，`inversePatch` 是被替换的旧值（都可只含变更列）。 */
export interface ExclusionUpdateChange {
  readonly patch: Readonly<Record<string, unknown>> | null;
  readonly inversePatch: Readonly<Record<string, unknown>> | null;
}

const has = (record: Readonly<Record<string, unknown>> | null, key: string): boolean =>
  record !== null && Object.prototype.hasOwnProperty.call(record, key);

/**
 * 两个端点值的大小：`Date` 按时刻、`number` / `bigint` 按数值、字符串按字节序（ISO 时间文本同序）。
 *
 * @returns 负数 / 0 / 正数；类型对不上时为 `undefined`（调用方按「不是收窄」处理）
 */
const compareEndpoint = (a: unknown, b: unknown): number | undefined => {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'bigint' && typeof b === 'bigint') return a < b ? -1 : Number(a > b);
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : Number(a > b);
  return undefined;
};

/** 起点在终点之前；有一个是 NULL 就是那一侧无界，算在之前。类型对不上、比不出先后的也算 */
const startsBefore = (from: unknown, to: unknown, bounds: ExclusionBounds): boolean => {
  if (from == null || to == null) return true;
  const order = compareEndpoint(from, to);
  return order === undefined || (bounds === '[)' ? order < 0 : order <= 0);
};

/**
 * 两行能不能一起在库里：撞上一条区间排他就不能，与两个后端的判法一致。
 *
 * @param exclusion - 编译后的区间排他，见 {@link compileExclusionConstraint}
 * @param left - 一行，值是 JS 形态
 * @param right - 另一行；不能是同一行
 * @returns 相等列全部相等、每一维区间都相交时为 `true`；相等列有 NULL、区间为空或倒置时为 `false`
 */
export const breaksExclusion = (
  { equal, ranges }: CompiledExclusionConstraint,
  left: RowValues,
  right: RowValues
): boolean => {
  const isEqual = ({ field }: CompiledExclusionColumn): boolean => {
    const [one, other] = [left[field], right[field]];
    return one != null && (Object.is(one, other) || compareEndpoint(one, other) === 0);
  };
  const intersects = ({ from, to, bounds }: CompiledExclusionRange): boolean =>
    [
      [left, left],
      [right, right],
      [left, right],
      [right, left]
    ].every(([start, end]) => startsBefore(start[from.field], end[to.field], bounds));
  return equal.every(isEqual) && ranges.every(intersects);
};

/** 一个端点只缩不扩：起点不前移（NULL 起点即 −∞），终点不后移（NULL 终点即 +∞）。 */
const endpointNarrows = (change: ExclusionUpdateChange, field: string, side: 'from' | 'to'): boolean => {
  if (!has(change.patch, field)) return true;
  if (!has(change.inversePatch, field)) return false;
  const next = change.patch![field];
  const previous = change.inversePatch![field];
  if (previous === null) return true;
  if (next === null) return false;
  const order = compareEndpoint(next, previous);
  return order !== undefined && (side === 'from' ? order >= 0 : order <= 0);
};

/** 相等列没变（不在 patch 里，或新旧值相同）。 */
const equalUnchanged = (change: ExclusionUpdateChange, field: string): boolean => {
  if (!has(change.patch, field)) return true;
  if (!has(change.inversePatch, field)) return false;
  return (
    compareEndpoint(change.patch![field], change.inversePatch![field]) === 0 ||
    Object.is(change.patch![field], change.inversePatch![field])
  );
};

const touchesExclusion = (exclusion: CompiledExclusionConstraint, change: ExclusionUpdateChange): boolean =>
  [...exclusion.equal, ...exclusion.ranges.flatMap(range => [range.from, range.to])].some(column =>
    has(change.patch, column.field)
  );

const narrowsExclusion = (exclusion: CompiledExclusionConstraint, change: ExclusionUpdateChange): boolean =>
  exclusion.equal.every(column => equalUnchanged(change, column.field)) &&
  exclusion.ranges.every(
    range => endpointNarrows(change, range.from.field, 'from') && endpointNarrows(change, range.to.field, 'to')
  );

const compiledExclusionsOf = (metadata: EntityMetadata): CompiledExclusionConstraint[] =>
  Array.from(metadata.exclusionMap.values(), exclusion => compileExclusionConstraint(metadata, exclusion));

const narrowsAll = (exclusions: readonly CompiledExclusionConstraint[], change: ExclusionUpdateChange): boolean =>
  exclusions.some(exclusion => touchesExclusion(exclusion, change)) &&
  exclusions.every(exclusion => narrowsExclusion(exclusion, change));

/**
 * 一条更新对实体的全部区间排他而言是否「收窄」：至少碰了一列排他列，相等列不变，
 * 每一维新区间都落在旧区间之内（端点比较；倒置 / 空区间收窄后仍是空区间）。
 *
 * @param metadata - 实体元数据
 * @param change - 更新的新旧值（属性名为键）
 */
export const isExclusionNarrowingUpdate = (metadata: EntityMetadata, change: ExclusionUpdateChange): boolean =>
  narrowsAll(compiledExclusionsOf(metadata), change);

/**
 * 给一个实体的一组更新排序：收窄类在前，其余保持原相对顺序（稳定分组，不做全排序）。
 *
 * @param metadata - 实体元数据；没有区间排他时原样返回
 * @param items - 待执行的更新
 * @param changeOf - 取一条更新的新旧值；取不到时按「不是收窄」处理
 * @returns 排好序的新数组
 */
export const orderExclusionUpdates = <T>(
  metadata: EntityMetadata,
  items: readonly T[],
  changeOf: (item: T) => ExclusionUpdateChange | undefined
): T[] => {
  if (!ordersWritesForExclusion(metadata)) return [...items];
  // 一组更新只编译一次排他声明（批量重放可能有成千上万条）
  const exclusions = compiledExclusionsOf(metadata);
  const narrowing: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    const change = changeOf(item);
    (change && narrowsAll(exclusions, change) ? narrowing : rest).push(item);
  }
  return [...narrowing, ...rest];
};

/** 批量写入的一步：某个实体类型的一组创建 / 更新 / 删除。 */
export interface EntityWriteStep<T extends EntityType = EntityType> {
  /** 写入种类 */
  readonly kind: 'create' | 'update' | 'remove';
  /** 实体类型 */
  readonly EntityType: T;
  /** 这一步写入的实体（同类型内保持原顺序） */
  readonly entities: InstanceType<T>[];
}

const hasEntity = <T extends EntityType>(
  map: Map<T, Set<InstanceType<T>>>,
  EntityType: T,
  entity: InstanceType<T>
): boolean => map.get(EntityType)?.has(entity) === true;

/** 只取 `fields` 里在实体上有的那几个 */
const pickFields = (source: object, fields: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(fields.filter(field => field in source).map(field => [field, Reflect.get(source, field)]));

/** 一条写入，连同它原来所在的那一步 */
interface PlannedWrite<T extends EntityType> {
  readonly step: EntityWriteStep<T>;
  readonly entity: InstanceType<T>;
}

/** 相邻的同种写入并回一步 */
const regroup = <T extends EntityType>(writes: readonly PlannedWrite<T>[]): EntityWriteStep<T>[] => {
  const steps: EntityWriteStep<T>[] = [];
  let source: EntityWriteStep<T> | undefined;
  for (const { step, entity } of writes) {
    if (step !== source) steps.push({ ...step, entities: [] });
    source = step;
    steps[steps.length - 1].entities.push(entity);
  }
  return steps;
};

/**
 * 唯一值换手：让出旧值的更新提到接手它的写入之前（见 `unique-write-order.ts`）。
 *
 * @remarks
 * 只调次序，不拆索引：这一批可能跑在调用方自己的事务里，索引拆掉之后同一事务里别的写入就没人查唯一了。
 * 互换因此仍由数据库报唯一冲突。写入前的值取实体上记着的基线，不为排次序多读一次库。
 *
 * 删除不提前：删父行会按外键级联删掉同一批里正要改挂到别处的子行，而且不报错。
 */
const orderUniqueHandovers = <T extends EntityType>(steps: EntityWriteStep<T>[]): EntityWriteStep<T>[] => {
  // 只有更新会让出旧值；新建的行同时又在更新里的，插入时写的就是最后的样子
  const created = new Set(steps.filter(step => step.kind === 'create').flatMap(step => step.entities));
  const writeOf = ({ step, entity }: PlannedWrite<T>): UniqueWrite | undefined => {
    if (step.kind === 'remove' || (step.kind === 'update' && created.has(entity))) return undefined;
    const metadata = getEntityMetadata(step.EntityType);
    const fields = uniqueFieldsOf(metadata);
    if (fields.length === 0) return undefined;
    if (step.kind === 'create') return { metadata, id: entity.id, values: pickFields(entity, fields) };
    const { origin, patch } = getEntityStatus<T>(entity);
    return { metadata, id: entity.id, before: pickFields(origin, fields), values: pickFields(patch, fields) };
  };
  const writes = steps.flatMap(step => step.entities.map(entity => ({ step, entity })));
  const { order } = planUniqueWrites(writes, writeOf, () => []);
  // 插入不占任何旧值，没有谁要等它：整组留在一起，批量 INSERT 不被拆散
  const isCreate = ({ step }: PlannedWrite<T>): boolean => step.kind === 'create';
  const lastCreate = order.findLastIndex(isCreate);
  const untilLastCreate = order.slice(0, lastCreate + 1);
  return regroup([
    ...untilLastCreate.filter(write => !isCreate(write)),
    ...writes.filter(isCreate),
    ...order.slice(lastCreate + 1)
  ]);
};

/**
 * 给一次批量写入（`mutations`）排执行顺序。
 *
 * @param mutations - 批量写入
 * @returns 依次执行的步骤
 *
 * @remarks
 * 没有区间排他的实体维持原顺序：插入 → 更新 → 删除。声明了区间排他的实体，删除与更新提到
 * 全部插入之前（删除 → 更新 → 插入），更新内部收窄类在前（见本文件 @fileoverview）。
 *
 * 唯一值换手（改名后把旧名给另一条）时，让出旧值的更新再提到接手它的写入之前；互换排不出次序，由数据库报唯一冲突。
 *
 * 同一批里**既被创建、又被更新 / 删除**的同一个实例不提前——提前会改写它的语义
 * （先更新一行还不存在的行、再插入，终态就丢了那次更新）；它们留在原来的位置。
 */
export const planMutationWrites = <T extends EntityType>(mutations: AiaoRxMutationsMap<T>): EntityWriteStep<T>[] => {
  const early: EntityWriteStep<T>[] = [];
  const lateUpdates: EntityWriteStep<T>[] = [];
  const lateRemoves: EntityWriteStep<T>[] = [];
  const split = (
    kind: 'update' | 'remove',
    map: Map<T, Set<InstanceType<T>>>,
    heldBack: (EntityType: T, entity: InstanceType<T>) => boolean,
    late: EntityWriteStep<T>[]
  ): void => {
    for (const [EntityType, set] of map) {
      const entities = Array.from(set);
      const metadata = getEntityMetadata(EntityType);
      if (!ordersWritesForExclusion(metadata)) {
        late.push({ kind, EntityType, entities });
        continue;
      }
      const moved = entities.filter(entity => !heldBack(EntityType, entity));
      const kept = entities.filter(entity => heldBack(EntityType, entity));
      if (moved.length > 0) {
        const ordered =
          kind === 'update' ?
            orderExclusionUpdates(metadata, moved, entity => {
              const status = getEntityStatus<T>(entity);
              return { patch: status.patch, inversePatch: status.inversePatch };
            })
          : moved;
        early.push({ kind, EntityType, entities: ordered });
      }
      if (kept.length > 0) late.push({ kind, EntityType, entities: kept });
    }
  };
  split(
    'remove',
    mutations.remove,
    (EntityType, entity) =>
      hasEntity(mutations.create, EntityType, entity) || hasEntity(mutations.update, EntityType, entity),
    lateRemoves
  );
  split(
    'update',
    mutations.update,
    (EntityType, entity) => hasEntity(mutations.create, EntityType, entity),
    lateUpdates
  );
  const creates = Array.from(mutations.create, ([EntityType, set]) => ({
    kind: 'create' as const,
    EntityType,
    entities: Array.from(set)
  }));
  const steps = [...early, ...creates, ...lateUpdates, ...lateRemoves];
  return mutations.update.size > 0 ? orderUniqueHandovers(steps) : steps;
};
