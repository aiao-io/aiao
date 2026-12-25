/**
 * @fileoverview 同一批里父行改掉被引用的值、子行也要写：父行先改，子行再写。
 *
 * 复合外键写明了 `onUpdate` 的动作时，父行一改被引用的值，数据库就顺手改引用着旧值的子行。先写的子行因此会被带偏，
 * 而且不报错：乙号位要改成丙号位，这一批又把甲号位的包裹写到乙号位，包裹先写就跟着去了丙号位。
 *
 * `SET NULL` 把外键的几列一起清空，而子行那条更新只写变了的列：没变的几列要在写它之前补回来。
 *
 * `RESTRICT` 不改子行，而是不让改：还有子行引用着旧值，父行就写不下去。原来的设备是先把子行摘下来、改完父行再挂上的，
 * 折叠之后看不出来，所以这里也先让子行换成不引用谁的值。SQLite 推迟外键检查时不拦，两边照样走同一个次序。
 *
 * 这里只找出先后要求，和唯一值换手放进同一张图里排（见 `unique-write-order.ts`）。
 */

import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { EntityForeignKeyMetadata } from '../entity/property-types.interface.js';
import { OnUpdateAction } from '../entity/relation-types.interface.js';
import { comparable, groupByEntity, readRowsById, type CurrentRowsReader, type RowValues } from './current-rows.js';
import { temporaryValueFieldsOf, temporaryValuesOf } from './temporary-value.js';

/** 一条写入：写的是哪一行、写下去的字段 */
interface WrittenRow {
  readonly metadata: EntityMetadata;
  readonly id: AiaoRxEntityId;
  readonly values: RowValues;
}

/** 一条写入，连同它在清单里的下标 */
interface IndexedRow extends WrittenRow {
  readonly index: number;
}

/** {@link collectFollowers} 找出的先后要求；数字是写入清单里的下标。 */
export interface Followers {
  /** 父行改完，子行再写 */
  readonly waits: ReadonlyArray<readonly [parent: number, child: number]>;
  /** 全部写入之前，要先松开父行的子行，连同松开时写的值 */
  readonly detached: ReadonlyMap<number, RowValues>;
  /** 写这条子行之前要补回的几列 */
  readonly restored: ReadonlyMap<number, RowValues>;
}

/** 父行改了被引用的值，数据库会顺手改子行的动作 */
const FOLLOWING_ACTIONS: ReadonlySet<unknown> = new Set([
  OnUpdateAction.CASCADE,
  OnUpdateAction.SET_NULL,
  OnUpdateAction.SET_DEFAULT
]);

/** 有子行引用着就不让父行改值 */
const isRefusing = ({ onUpdate }: EntityForeignKeyMetadata): boolean => onUpdate === OnUpdateAction.RESTRICT;

/** 关系的外键引用主键，主键不会变；只有实体级外键要看 */
const followingKeysOf = (metadata: EntityMetadata) =>
  (metadata.foreignKeys ?? []).filter(key => FOLLOWING_ACTIONS.has(key.onUpdate) || isRefusing(key));

/**
 * 判断一行会不会跟着父行变要看的字段。
 *
 * @param metadata - 实体元数据
 * @returns 父行改值时会改子行、或不让父行改的复合外键的全部列
 */
export const followingFieldsOf = (metadata: EntityMetadata): string[] =>
  followingKeysOf(metadata).flatMap(({ properties }) => properties);

/** 几列合起来的值；含 NULL 就是没有引用，也没人能引用 */
const keyOf = (fields: readonly string[], row: RowValues): string | undefined => {
  const values = fields.map(field => row[field]);
  if (values.some(value => value === null || value === undefined)) return undefined;
  return JSON.stringify(values.map(comparable));
};

/** 一条外键上，这一批里被引用的值怎么变 */
interface KeyMoves {
  /** 原来占着这个值、写完就不占了的父行 */
  readonly leaving: ReadonlyMap<string, readonly number[]>;
  /** 写完之后有父行占着的值，只算改过值的父行 */
  readonly taken: ReadonlySet<string>;
}

const readKeyMoves = async (
  read: CurrentRowsReader,
  parents: readonly IndexedRow[],
  fields: readonly string[]
): Promise<KeyMoves> => {
  const leaving = new Map<string, number[]>();
  const taken = new Set<string>();
  if (parents.length === 0) return { leaving, taken };
  const ids = parents.map(({ id }) => id);
  const current = await readRowsById(read, parents[0].metadata, ids, fields);
  for (const { index, id, values } of parents) {
    const before = current.get(String(id));
    const held = before && keyOf(fields, before);
    const next = keyOf(fields, { ...before, ...values });
    if (held === next) continue;
    if (next !== undefined) taken.add(next);
    if (held === undefined) continue;
    const rows = leaving.get(held);
    if (rows) rows.push(index);
    else leaving.set(held, [index]);
  }
  return { leaving, taken };
};

/** 一条子行要等哪些父行 */
interface Follower {
  readonly child: number;
  readonly parents: readonly number[];
  /** 父行动手之前先写成的值 */
  readonly detached?: RowValues;
  /** 写这条子行之前补回的列 */
  readonly restored?: RowValues;
}

/** 一条子行原来的外键值，与它这次写下去的值 */
interface ChildChange {
  readonly metadata: EntityMetadata;
  readonly before: RowValues;
  readonly values: RowValues;
}

/** 数据库顺手改子行的：子行会丢掉、自己那条写入又不写的几列，要补回来 */
const restoreFollowed = (
  { properties }: EntityForeignKeyMetadata,
  { before, values }: ChildChange,
  isTaken: boolean
): Pick<Follower, 'restored'> => {
  const unwritten = properties.filter(field => values[field] === undefined);
  if (unwritten.length === 0) return {};
  // 外键一列都没写：值还有父行接着占，说明子行改挂到了接手的那一行；没有就照数据库的动作跟着父行走
  if (unwritten.length === properties.length && !isTaken) return {};
  return { restored: Object.fromEntries(unwritten.map(field => [field, before[field]])) };
};

/** 数据库不让父行改的：子行先写成不引用谁的值，父行改完再写成最终的值；给不出这样的值时照旧，由数据库拒绝 */
const detachRefusing = (
  { properties }: EntityForeignKeyMetadata,
  { metadata, before, values }: ChildChange
): Pick<Follower, 'detached' | 'restored'> => {
  const detached = temporaryValuesOf(metadata, before, properties, true);
  if (!detached) return {};
  const unwritten = Object.keys(detached).filter(field => values[field] === undefined);
  return { detached, restored: Object.fromEntries(unwritten.map(field => [field, before[field]])) };
};

/** 一条外键上，哪些子行要等哪些父行，等的前后各要写什么 */
const followersOf = async (
  read: CurrentRowsReader,
  children: readonly IndexedRow[],
  parents: readonly IndexedRow[],
  foreignKey: EntityForeignKeyMetadata
): Promise<readonly Follower[]> => {
  const { properties, mappedProperties } = foreignKey;
  const { leaving, taken } = await readKeyMoves(read, parents, mappedProperties);
  if (leaving.size === 0) return [];
  const [{ metadata }] = children;
  const checked = isRefusing(foreignKey) ? temporaryValueFieldsOf(metadata, properties) : [];
  const ids = children.map(({ id }) => id);
  const current = await readRowsById(read, metadata, ids, [...new Set([...properties, ...checked])]);
  return children.map(({ index, id, values }): Follower => {
    const before = current.get(String(id));
    const held = before && keyOf(properties, before);
    const keys = new Set([held, keyOf(properties, { ...before, ...values })]);
    const waited = [...keys].flatMap(key => (key === undefined ? [] : (leaving.get(key) ?? [])));
    const follower = { child: index, parents: waited.filter(parent => parent !== index) };
    if (before === undefined || held === undefined || !leaving.has(held)) return follower;
    const change = { metadata, before, values };
    if (isRefusing(foreignKey)) return { ...follower, ...detachRefusing(foreignKey, change) };
    return { ...follower, ...restoreFollowed(foreignKey, change, taken.has(held)) };
  });
};

/**
 * 找出父行改值与子行写入之间的先后要求。
 *
 * @param writes - 这一批的插入与更新；不写行的步骤给 `undefined`
 * @param read - 读库里现在的值，此时这一批还一行没动
 * @returns 先后要求；没有实体的复合外键写明 `onUpdate` 动作，或父行没有写被引用的列时，不读库
 */
export const collectFollowers = async (
  writes: ReadonlyArray<WrittenRow | undefined>,
  read: CurrentRowsReader
): Promise<Followers> => {
  const waits: Array<readonly [number, number]> = [];
  const detached = new Map<number, RowValues>();
  const restored = new Map<number, RowValues>();
  /** 一行可能有几条外键，要写的列合在一起 */
  const addTo = (patches: Map<number, RowValues>, child: number, values: RowValues | undefined): void => {
    if (values && Object.keys(values).length > 0) patches.set(child, { ...patches.get(child), ...values });
  };
  const groups = groupByEntity(
    writes.flatMap((written, index): IndexedRow[] => (written ? [{ ...written, index }] : []))
  );
  const parentsOf = ({ mappedNamespace, mappedEntity, mappedProperties }: EntityForeignKeyMetadata): IndexedRow[] => {
    const isParent = ({ namespace, name }: EntityMetadata) => namespace === mappedNamespace && name === mappedEntity;
    const rows = [...groups].find(([metadata]) => isParent(metadata))?.[1] ?? [];
    return rows.filter(({ values }) => mappedProperties.some(field => values[field] !== undefined));
  };
  const references = [...groups].flatMap(([metadata, children]) =>
    followingKeysOf(metadata).map(foreignKey => ({ children, foreignKey }))
  );
  for (const { children, foreignKey } of references) {
    for (const follower of await followersOf(read, children, parentsOf(foreignKey), foreignKey)) {
      waits.push(...follower.parents.map(parent => [parent, follower.child] as const));
      addTo(detached, follower.child, follower.detached);
      addTo(restored, follower.child, follower.restored);
    }
  }
  return { waits, detached, restored };
};
