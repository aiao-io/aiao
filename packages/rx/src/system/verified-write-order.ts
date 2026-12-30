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
 *
 * 下级自己也有唯一索引或 CHECK 的，被带动的那一刻可能过不了它们，写到一半就报约束错误。写完的样子未必有错，也退回重写；
 * 重写也不成，报原来的错误：真有重复时，说得清楚的是它。
 */

import { AiaoRxUniqueHandoverError } from '../AiaoRxError.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import {
  ACTING,
  entityKeyOf,
  finalKeyOf,
  isConstraintViolation,
  isSame,
  keyOf,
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

/** 这一批里的上级，动手之前各占着哪个号，写完又各占着哪个号 */
interface ParentKeys {
  /** 改了号的：原来的号 → 后来的号 */
  readonly moved: ReadonlyMap<string, string | undefined>;
  /** 写完之后还有主的号 */
  readonly held: ReadonlySet<string>;
  /** 腾出来又没人接手的号 */
  readonly vacated: ReadonlySet<string>;
  /** 原来的主人删掉了，由别人接手的号 */
  readonly inherited: ReadonlySet<string>;
}

const parentKeysOf = (
  fields: readonly string[],
  rows: readonly PendingRow<unknown>[],
  removedKeys: ReadonlySet<string>
): ParentKeys => {
  const held = new Set(rows.flatMap(row => finalKeyOf(fields, row) ?? []));
  const moved = new Map<string, string | undefined>();
  for (const row of rows) {
    const left = row.before && keyOf(fields, row.before);
    const taken = finalKeyOf(fields, row);
    if (left !== undefined && left !== taken) moved.set(left, taken);
  }
  return {
    moved,
    held,
    vacated: new Set([...moved.keys()].filter(key => !held.has(key))),
    inherited: new Set([...removedKeys].filter(key => held.has(key)))
  };
};

/**
 * 几条外键的下级里，有没有哪一行被带歪了。
 *
 * @param removedKeysOf - 动手之前，这条外键引用的、这一批要删掉的上级各占着哪个号
 */
const findMisplaced = async <R, T>(
  references: readonly CarryingReference[],
  layers: readonly Layer<T>[],
  removedKeysOf: (reference: Reference) => ReadonlySet<string>,
  { read, includesCascades }: UniqueWriteTarget<R, T>
): Promise<boolean> => {
  for (const reference of references) {
    const { child, fields, parent, parentFields } = reference;
    const { metadata, rows } = layers.find(({ entity }) => entity === child)!;
    const written = rows.filter(({ values }) => fields.some(field => values[field] !== undefined));
    const stored = await readLayer(read, metadata, written);
    const parents = layers.find(({ entity }) => entity === parent);
    // 上级自己也可能跟着再上一层删掉了，它的号就没有主了
    const kept = parents ? await readLayer(read, parents.metadata, parents.rows) : [];
    const surviving = parents?.rows.filter((_, index) => kept[index]) ?? [];
    const { moved, vacated, inherited } = parentKeysOf(parentFields, surviving, removedKeysOf(reference));
    const isWrong = (row: PendingRow<T>, index: number): boolean => {
      const current = stored[index];
      // 原来就没有、也不是插入的，更新落空本来就是这样
      if (!current && row.before === undefined && !row.inserted) return false;
      const expectedKey = finalKeyOf(fields, row) ?? '';
      // 上级删掉、号没人接手，下级跟着删掉是对的；也可能是被另一条外键的上级带走的
      if (!current) return inherited.has(expectedKey);
      // 写下的号空出来了，只能是跟着旧上级改了号
      if (vacated.has(expectedKey)) return false;
      // 级联改动没记齐的，说不准写下的外键是不是最后的值；只有跟着原来的上级、正好到了它的新号的，说得准
      const hasFollowed = row.before !== undefined && moved.get(keyOf(fields, row.before) ?? '') === expectedKey;
      if (!includesCascades && !hasFollowed) return false;
      // 只清空了其中几列的，别的几列也不能被带走
      const expected = { ...row.before, ...row.values };
      return fields.some(field => !isSame(current[field], expected[field]));
    };
    if (written.some(isWrong)) return true;
  }
  return false;
};

/** 动手之前，要删掉的上级各占着哪个号；只读号会由别人接手的那几条外键 */
const readRemovedKeys = async <R extends { readonly metadata: EntityMetadata }, T>(
  references: readonly CarryingReference[],
  { early, late }: Pick<TemporaryHandover<R, T>, 'early' | 'late'>,
  read: UniqueWriteTarget<R, T>['read']
): Promise<(reference: Reference) => ReadonlySet<string>> => {
  const keys = new Map<Reference, ReadonlySet<string>>();
  for (const reference of references.filter(({ isInherited }) => isInherited)) {
    const removals = [...early, ...late].filter(({ removal }) => entityKeyOf(removal.metadata) === reference.parent);
    const removed = removals.flatMap(({ ids }) => ids.map(id => ({ id })));
    const leaving = removals.length > 0 ? await readLayer(read, removals[0].removal.metadata, removed) : [];
    keys.set(reference, new Set(leaving.flatMap(row => (row && keyOf(reference.parentFields, row)) ?? [])));
  }
  return reference => keys.get(reference) ?? new Set();
};

/**
 * 照排好的次序写，写完核对；下级被带歪、上级被下级当场拦下、或中途过不了约束就退回，改成从上级到下级重写。
 *
 * @param writes - 排好的一批
 * @param target - 怎么读写库；失败时由调用方整批退回，退回之后可以重写
 * @throws {@link AiaoRxUniqueHandoverError} 两条路都写不对时；中途过不了约束、重写也不成的，抛原来的错误
 */
export const writeVerified = async <R extends { readonly metadata: EntityMetadata }, T extends UniqueWriteStep>(
  { order, references, handover }: VerifiedWrites<R, T>,
  target: UniqueWriteTarget<R, T>
): Promise<void> => {
  const checked = references.filter(({ isInherited, restricts }) => isInherited || !restricts);
  const entities = new Set(checked.flatMap(({ child, parent }) => [child, parent]));
  const layers = await readLayers(
    handover.steps.filter(({ metadata }) => entities.has(entityKeyOf(metadata))),
    target.read
  );
  const removedKeysOf = await readRemovedKeys(checked, handover, target.read);
  let isMisplaced = false;
  try {
    await target.attempt(async () => {
      for (const step of order) {
        if ('write' in step) await target.write(step.write);
        else await target.remove(step.removal, step.ids);
      }
      isMisplaced = await findMisplaced(checked, layers, removedKeysOf, target);
      if (isMisplaced) throw new Error('下级被带歪了，退回重写');
    });
  } catch (error) {
    // 适配器要靠换手错误认出占着什么值算不出来的索引，拆掉它再写
    if (error instanceof AiaoRxUniqueHandoverError) throw error;
    const isWriteOrder = isMisplaced || target.restrictedBy?.(error) !== undefined;
    if (!isWriteOrder && !isConstraintViolation(error)) throw error;
    await writeTemporaryHandover(handover, target).catch((refusal: unknown) => {
      throw isWriteOrder ? refusal : error;
    });
  }
};
