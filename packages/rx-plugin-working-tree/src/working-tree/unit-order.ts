/**
 * @fileoverview 提交里变更单元的次序，说明下级写着的外键能不能当成最后的值。
 *
 * @remarks
 * 上级改号时数据库带着下级一起改，而这一步不一定记得下来。提交里一个号有人让出、又有下级写着它时，可能是下级后来才挂上去的，
 * 也可能它跟着旧上级走了、只是没有记，单看值分不出来。所以拿次序说明：
 *
 * - 让出号的排在前面，写着它的排在后面：外键是照业务表核对过的，写着多少就是多少；
 * - 反过来：说不准，写的时候照拉取的规则来，下级先跟着原来的上级。
 *
 * 0.0.32 及更早的提交没有排过，是改动先后的次序。撤销或合并带动了下级而没有记的，下级几乎都写在前面，正好落进说不准的那一种。
 */

import { deterministicStringify, type EntityMetadata } from '@aiao/rx';
import type { CommitChangeUnitContent } from '../commit/change-unit.js';
import type { WorkingTreePatchCodecContext } from './working-tree-patch-codec.js';

/** 看次序要用的几项；条目、提交里的单元、解码前后的都接得住 */
export type OrderedUnit = Pick<CommitChangeUnitContent, 'namespace' | 'entity' | 'patch' | 'inversePatch'>;

/** 实体的名字 */
export type EntityName = Pick<OrderedUnit, 'namespace' | 'entity'>;

/** 按名字找实体元数据 */
export type EntityResolver = Pick<WorkingTreePatchCodecContext, 'resolveTargetMetadata'>;

/** 实体名字拼成的比较键 */
export const entityNameKeyOf = ({ namespace, entity }: EntityName): string => `${namespace} ${entity}`;

/** 一个实体的复合外键；没注册的实体没有 */
export const foreignKeysOf = (
  codec: EntityResolver,
  { namespace, entity }: EntityName
): EntityMetadata['foreignKeys'] => codec.resolveTargetMetadata(entity, namespace)?.foreignKeys ?? [];

const valueKeyOf = (fieldKey: string, value: unknown): string => `${fieldKey} ${deterministicStringify(value)}`;

const fieldKeyOf = (namespace: string, entity: string, field: string): string => `${namespace} ${entity} ${field}`;

/** 写下的外键引用着上级的哪些值。几列各看各的：单元里只有改过的列，拼不出整个号 */
const referencedValuesOf = (codec: EntityResolver, unit: OrderedUnit): string[] =>
  foreignKeysOf(codec, unit).flatMap(({ properties, mappedNamespace, mappedEntity, mappedProperties }) =>
    properties.flatMap((field, index) => {
      const value = unit.patch?.[field] ?? null;
      return value === null ?
          []
        : [valueKeyOf(fieldKeyOf(mappedNamespace, mappedEntity, mappedProperties[index]), value)];
    })
  );

/** 这一条让出了哪些值：改掉的，与跟着行一起删掉的；只看被引用着的列 */
const leftValuesOf = ({ namespace, entity, patch, inversePatch }: OrderedUnit, referred: ReadonlySet<string>) =>
  Object.entries(inversePatch ?? {}).flatMap(([field, value]) => {
    const fieldKey = fieldKeyOf(namespace, entity, field);
    if (!referred.has(fieldKey)) return [];
    const before = valueKeyOf(fieldKey, value);
    return patch && valueKeyOf(fieldKey, patch[field]) === before ? [] : [before];
  });

const referredFieldsOf = (codec: EntityResolver, units: readonly OrderedUnit[]): ReadonlySet<string> => {
  const names = new Map(units.map(unit => [entityNameKeyOf(unit), unit] as const));
  return new Set(
    [...names.values()].flatMap(name =>
      foreignKeysOf(codec, name).flatMap(({ mappedNamespace, mappedEntity, mappedProperties }) =>
        mappedProperties.map(field => fieldKeyOf(mappedNamespace, mappedEntity, field))
      )
    )
  );
};

/** 每一条写着的、让出的是哪些值 */
const valuesOf = (codec: EntityResolver, units: readonly OrderedUnit[]) => {
  const referred = referredFieldsOf(codec, units);
  if (referred.size === 0) return [];
  return units.map(unit => ({ written: referencedValuesOf(codec, unit), left: leftValuesOf(unit, referred) }));
};

/**
 * 倒着看同一个单元：撤回去时写的是改之前的值
 *
 * @param unit - 一条变更单元
 */
export const undoneUnitOf = <T extends Pick<OrderedUnit, 'patch' | 'inversePatch'>>(unit: T): T => ({
  ...unit,
  patch: unit.inversePatch,
  inversePatch: unit.patch
});

/**
 * 写着的外键，是不是都排在让出那个号的上级后面，见文件说明。
 *
 * @param codec - 按名字找实体元数据
 * @param units - 一个提交的全部单元，按次序
 * @returns 有一条排在前面就是 `false`：它可能跟着上级走了，而这里还写着旧号
 */
export const attachesLast = (codec: EntityResolver, units: readonly OrderedUnit[]): boolean => {
  const leftLater = new Set<string>();
  for (const { written, left } of valuesOf(codec, units).toReversed()) {
    if (written.some(value => leftLater.has(value))) return false;
    for (const value of left) leftLater.add(value);
  }
  return true;
};

/** 写着别人让出的号的那几条 */
const attachedUnitsOf = <T extends OrderedUnit>(codec: EntityResolver, units: readonly T[]): T[] => {
  const values = valuesOf(codec, units);
  const leavers = new Map<string, Set<number>>();
  for (const [index, { left }] of values.entries()) {
    for (const value of left) leavers.set(value, (leavers.get(value) ?? new Set()).add(index));
  }
  const isAttached = (index: number): boolean =>
    (values[index]?.written ?? []).some(value => [...(leavers.get(value) ?? [])].some(leaver => leaver !== index));
  return units.filter((_, index) => isAttached(index));
};

/** 沿复合外键往上有几层；绕回自己的分不出上下，不往上数 */
const depthOf = (codec: EntityResolver, name: EntityName, below: ReadonlySet<string> = new Set()): number => {
  const path = new Set([...below, entityNameKeyOf(name)]);
  const uppers = foreignKeysOf(codec, name)
    .map(({ mappedNamespace, mappedEntity }) => ({ namespace: mappedNamespace, entity: mappedEntity }))
    .filter(upper => !path.has(entityNameKeyOf(upper)));
  return uppers.length === 0 ? 0 : 1 + Math.max(...uppers.map(upper => depthOf(codec, upper, path)));
};

/**
 * 给一个提交的单元排好次序，见文件说明。
 *
 * @param codec - 按名字找实体元数据
 * @param units - 一个提交的全部单元
 * @param isSettled - 写着的外键都照业务表核对过
 * @returns 没有谁写着别人让出的号时，次序说明不了什么，原样交回；同一层里保持原来的先后
 *
 * @remarks
 * 往前写与撤回去都要说得准，两个方向一起排：上级改号的那一条，两头都排在下级前面（或后面）。
 */
export const orderCommitUnits = <T extends OrderedUnit>(
  codec: EntityResolver,
  units: readonly T[],
  isSettled: boolean
): readonly T[] => {
  const undone = units.map(undoneUnitOf);
  const attached = new Set(attachedUnitsOf(codec, units));
  for (const unit of attachedUnitsOf(codec, undone)) attached.add(units[undone.indexOf(unit)]);
  if (attached.size === 0) return units;
  if (isSettled && attachesLast(codec, units) && attachesLast(codec, undone)) return units;

  const depths = new Map<string, number>();
  for (const unit of units) {
    const key = entityNameKeyOf(unit);
    if (!depths.has(key)) depths.set(key, depthOf(codec, unit));
  }
  // 引用自己这张表的都在一层，写着别人让出的号的排在这一层最后
  const rankOf = (unit: T): number => depths.get(entityNameKeyOf(unit))! * 2 + (attached.has(unit) ? 1 : 0);
  const direction = isSettled ? 1 : -1;
  return units.toSorted((left, right) => (rankOf(left) - rankOf(right)) * direction);
};
