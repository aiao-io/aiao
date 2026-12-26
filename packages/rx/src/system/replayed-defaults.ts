/**
 * @fileoverview 重放一条旧的新增记录时，记录里没有的字段写什么（US-045 AC#12）。
 *
 * 记录里没有的，多半是写下它之后才加的字段。补列时旧行得到的值就是那一列自己的默认值，写在表结构里，之后改声明不会动它。
 * 按现在的声明补的话，应用改过默认值之后，同一行切一次分支就换一个值。
 */
import { isFunction } from '@aiao/utils';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { EntityPropertyMetadata } from '../entity/property-types.interface.js';
import { currentTimestampValue, isCurrentTimestampDefault } from './column-drift.js';

/**
 * 给一张表补列时，各列会给旧行什么值：属性名 → 值。
 *
 * 列上有常量默认值的，就是它。默认值要在写入时才算得出来的，可空列是空，必填列不在里面。没有默认值的列也不在里面。
 */
export type ColumnDefaults = ReadonlyMap<string, unknown>;

/** 几张表的 {@link ColumnDefaults}，键见 {@link columnDefaultsKey}；不在里面的表按没有默认值算。 */
export type EntityColumnDefaults = ReadonlyMap<string, ColumnDefaults>;

/** 哪一列都没有默认值。 */
export const NO_COLUMN_DEFAULTS: ColumnDefaults = new Map();

/**
 * 实体在 {@link EntityColumnDefaults} 里的键。
 *
 * @param identity - 实体元数据，或者它的命名空间与名字；同一个实体的克隆类得到同一个键
 *
 * @internal
 */
export const columnDefaultsKey = ({ namespace, name }: { readonly namespace: string; readonly name: string }): string =>
  `${namespace}:${name}`;

/**
 * 一条新增记录里有没有要靠列默认值补的字段；没有就不用去读表结构。
 *
 * @param metadata - 实体元数据
 * @param row - 记录里的值，以属性名为键；主键另记，不在里面也不算缺
 *
 * @internal
 */
export const lacksColumnValues = (metadata: EntityMetadata, row: Readonly<Record<string, unknown>>): boolean =>
  Array.from(metadata.propertyMap.values()).some(property => {
    if (property.encrypted === true || ('primary' in property && property.primary)) return false;
    // 只认自有键：字段名恰好叫 `valueOf` 时，直接取值会读到继承来的函数
    return !Object.hasOwn(row, property.name) || row[property.name] === undefined;
  });

/**
 * 写入时才算得出来的默认值：函数，或者当前时刻。
 *
 * @param property - 属性元数据
 * @param now - 这次写入的时刻
 */
const evaluatedDefault = (property: EntityPropertyMetadata, now: Date): unknown =>
  isFunction(property.default) ? property.default() : currentTimestampValue(property, now);

/** 列上的默认值现在还能不能用：枚举后来可能去掉了这个值，写不进按现在的声明新建的表。 */
const isDeclaredValue = (property: EntityPropertyMetadata, value: unknown): boolean => {
  const options = 'enum' in property ? property.enum : undefined;
  return value === null || options === undefined || options.some(option => option === value);
};

/**
 * 重放一条没给这个字段的新增记录时，这一列写什么。
 *
 * @param property - 属性元数据
 * @param columnDefaults - 主表各列给旧行的值
 * @param evaluate - 默认值要在写入时才算得出来的必填字段，由它给值
 * @returns `undefined` 是不写这一列
 *
 * @remarks
 * 列上有默认值的按它，枚举已经去掉了那个值的不算。没有的，可空字段留空：旧行当时就是空的，或者由迁移、应用自己填，重放时都不知道是什么。
 * 必填字段不能为空，取现在声明的默认值。
 *
 * 可空字段现在声明了常量默认值的，要写明是空：可写检出位与快照库的表按现在的声明新建，不写就会得到这个默认值。
 *
 * 加密字段的默认值从来不写在列上；可空的不写，不解锁也能重放。
 *
 * 用户新建记录不经过这里，默认值由 `save()` 补。
 *
 * @internal
 */
export const replayedMissingValue = (
  property: EntityPropertyMetadata,
  columnDefaults: ColumnDefaults,
  evaluate: (property: EntityPropertyMetadata) => unknown
): unknown => {
  const { default: declared, encrypted, name, nullable } = property;
  const filled = encrypted === true ? undefined : columnDefaults.get(name);
  if (filled !== undefined && isDeclaredValue(property, filled)) return filled;
  if (nullable) return encrypted === true || declared === undefined || isFunction(declared) ? undefined : null;
  return isFunction(declared) || isCurrentTimestampDefault(declared) ? evaluate(property) : declared;
};

/**
 * 给一条要重放的新增记录补上缺的字段，见 {@link replayedMissingValue}。
 *
 * @param metadata - 实体元数据
 * @param row - 记录里的值，以属性名为键；补上的值直接写进去
 * @param columnDefaults - 主表各列给旧行的值
 * @param now - 这次写入的时刻
 * @returns 补了哪些列（物理列名）。库里已经有这一行时不能写它们：记录里没有的字段，用户后来可能改过
 *
 * @remarks
 * 补上的 `updatedAt` 不在返回值里：它记的是这次写入的时刻，已有的行也要跟着变。
 *
 * @internal
 */
export const fillReplayedValues = (
  metadata: EntityMetadata,
  row: Record<string, unknown>,
  columnDefaults: ColumnDefaults,
  now: Date
): ReadonlySet<string> => {
  const filled = new Set<string>();
  for (const property of metadata.propertyMap.values()) {
    if (Object.hasOwn(row, property.name) && row[property.name] !== undefined) continue;
    const value = replayedMissingValue(property, columnDefaults, missing => evaluatedDefault(missing, now));
    if (value === undefined) continue;
    row[property.name] = value;
    if (property.name !== 'updatedAt') filled.add(property.columnName);
  }
  return filled;
};

const CHANGES_TABLE = /\b(?:(?:alter|create|drop)\s+table|rollback)\b/i;

/**
 * 这段 SQL 会不会改表结构，退回到保存点也算；改了的话，同一个事务里读过的列默认值要重读。
 *
 * @param sql - 一条或多条语句。文本值里恰好有这几个词也算，多读一次而已
 *
 * @internal
 */
export const changesTableStructure = (sql: string): boolean => CHANGES_TABLE.test(sql);
