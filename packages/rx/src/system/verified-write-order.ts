/**
 * @fileoverview 次序排得开的一批，写完核对被上级带动的下级。
 *
 * 唯一值「先让出、后接手」的次序只管谁占着什么，不管数据库的级联。三种会带歪，而且都不报错：
 *
 * - 几条上级接力改号，刚写到新号下面的下级，又被还没轮到的旧主人带走；
 * - 旧上级删掉、号由别人接手，留在原号的下级被一起删掉；
 * - 外键引用自己这张表，一条语句里既让出旧号、又引用接手旧号的那一条，把自己也带了过去。
 *
 * 可能带动的一批照排好的次序写，写完核对，对上了什么也不改；对不上就退回，改成从上级到下级重写（见
 * `temporary-handover.ts`），那条路也写不对就拒绝。
 *
 * `RESTRICT` 带不歪下级，只是不让上级改。有的后端当场就拦（PostgreSQL），这一批里的下级刚写到新号下面，占着那个号的上级
 * 就让不出来了。同样退回重写：那条路先把下级松开。
 */

import type { EntityMetadata } from '../entity/metadata.interface.js';
import {
  ACTING,
  entityKeyOf,
  finalKeyOf,
  isSame,
  readLayer,
  readLayers,
  referencesOf,
  writeTemporaryHandover,
  type Layer,
  type OrderedWrite,
  type PendingRow,
  type Reference,
  type TemporaryHandover,
  type UniqueWriteStep,
  type UniqueWriteTarget
} from './temporary-handover.js';

/** 一条可能带歪下级、或者拦下上级的外键 */
export interface CarryingReference extends Reference {
  /** 删掉的上级，号会不会由这一批里的别人接手 */
  readonly isInherited: boolean;
}

/** 每个实体这一批写了哪些列 */
const writtenFieldsOf = (steps: readonly UniqueWriteStep[]): Map<string, Set<string>> => {
  const written = new Map<string, Set<string>>();
  for (const { metadata, row } of steps) {
    const entity = entityKeyOf(metadata);
    if (row) written.set(entity, new Set([...(written.get(entity) ?? []), ...Object.keys(row.values)]));
  }
  return written;
};

/**
 * 找出照次序写可能写不对的外键：下级写了外键的列，上级又在同一批里改号，或删掉之后号由别人接手。
 *
 * @param steps - 这一批的插入与更新
 * @param removed - 有行要删的实体
 * @returns 只看元数据与写了哪些列，不读库；没有时为空，照次序写就行
 */
export const carryingReferencesOf = (
  steps: readonly UniqueWriteStep[],
  removed: readonly EntityMetadata[]
): CarryingReference[] => {
  const written = writtenFieldsOf(steps);
  const updated = writtenFieldsOf(steps.filter(({ row }) => !row?.inserted));
  const removedEntities = new Set(removed.map(entityKeyOf));
  const children = new Set(steps.flatMap(({ metadata, row }) => (row ? [metadata] : [])));
  return [...children].flatMap(referencesOf).flatMap(reference => {
    const { child, fields, parent, parentFields, onUpdate, deletes } = reference;
    const touches = (entities: ReadonlyMap<string, ReadonlySet<string>>, entity: string, of: readonly string[]) =>
      of.some(field => entities.get(entity)?.has(field));
    if (!touches(written, child, fields)) return [];
    const isMoving = ACTING.has(onUpdate) && touches(updated, parent, parentFields);
    const isInherited = deletes && removedEntities.has(parent) && touches(written, parent, parentFields);
    return isMoving || isInherited ? [{ ...reference, isInherited }] : [];
  });
};

/** 排好次序、写完要核对的一批 */
export interface VerifiedWrites<R, T> {
  readonly order: readonly OrderedWrite<R, T>[];
  /** 要核对的外键 */
  readonly references: readonly CarryingReference[];
  /** 核对不上时，改成这样重写 */
  readonly handover: TemporaryHandover<R, T>;
}

/** 几条外键的下级里，有没有哪一行被带歪了 */
const findMisplaced = async <R, T>(
  references: readonly CarryingReference[],
  layers: readonly Layer<T>[],
  { read, includesCascades }: UniqueWriteTarget<R, T>
): Promise<boolean> => {
  for (const { child, fields, parent, parentFields } of references) {
    const { metadata, rows } = layers.find(({ entity }) => entity === child)!;
    const written = rows.filter(({ values }) => fields.some(field => values[field] !== undefined));
    const stored = await readLayer(read, metadata, written);
    const parents = layers.find(({ entity }) => entity === parent)?.rows ?? [];
    const held = new Set(parents.map(row => finalKeyOf(parentFields, row)));
    const isWrong = (row: PendingRow<T>, index: number): boolean => {
      const current = stored[index];
      // 原来就没有、也不是插入的，更新落空本来就是这样
      if (!current && row.before === undefined && !row.inserted) return false;
      if (!current) return includesCascades || held.has(finalKeyOf(fields, row));
      // 服务端的级联改动不进日志：没记齐的，说不准写下的外键是不是最后的值
      const expected = { ...row.before, ...row.values };
      return includesCascades && fields.some(field => !isSame(current[field], expected[field]));
    };
    if (written.some(isWrong)) return true;
  }
  return false;
};

/**
 * 照排好的次序写，写完核对；下级被带歪、或上级被下级当场拦下了就退回，改成从上级到下级重写。
 *
 * @param writes - 排好的一批
 * @param target - 怎么读写库；失败时由调用方整批退回，退回之后可以重写
 * @throws {@link AiaoRxUniqueHandoverError} 两条路都写不对时
 */
export const writeVerified = async <R extends { readonly metadata: EntityMetadata }, T extends UniqueWriteStep>(
  { order, references, handover }: VerifiedWrites<R, T>,
  target: UniqueWriteTarget<R, T>
): Promise<void> => {
  const checked = references.filter(
    ({ isInherited, restricts }) => isInherited || (target.includesCascades && !restricts)
  );
  const entities = new Set(checked.flatMap(({ child, parent }) => [child, parent]));
  const layers = await readLayers(
    handover.steps.filter(({ metadata }) => entities.has(entityKeyOf(metadata))),
    target.read
  );
  let isMisplaced = false;
  try {
    await target.attempt(async () => {
      for (const step of order) {
        if ('write' in step) await target.write(step.write);
        else await target.remove(step.removal, step.ids);
      }
      isMisplaced = await findMisplaced(checked, layers, target);
      if (isMisplaced) throw new Error('下级被带歪了，退回重写');
    });
  } catch (error) {
    if (!isMisplaced && target.restrictedBy?.(error) === undefined) throw error;
    await writeTemporaryHandover(handover, target);
  }
};
