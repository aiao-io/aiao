/**
 * @fileoverview 重放一条旧的新增记录时，记录里没有的字段写什么（US-045 AC#12）。
 *
 * 记录里没有的，多半是写下它之后才加的字段。补列时旧行得到的值就是那一列自己的默认值，写在表结构里，之后改声明不会动它。
 * 按现在的声明补的话，应用改过默认值之后，同一行切一次分支就换一个值。
 */
import { isFunction } from '@aiao/utils';
import { PropertyType } from '../entity/metadata-options.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { EntityPropertyMetadata } from '../entity/property-types.interface.js';
import { isUuidText } from '../entity/uuid-text.js';
import { currentTimestampValue, isCurrentTimestampDefault } from './column-drift.js';

/** 主表的各列在重放旧记录时要用到的情况，都按属性名记，外键列按外键的字段名。 */
export interface ColumnDefaults {
  /**
   * 给一张表补列时，各列给旧行的值。列上有常量默认值的，就是它；默认值要在写入时才算得出来的，可空列是空，非空的列不在里面。
   * 没有默认值的列也不在里面
   */
  readonly values: ReadonlyMap<string, unknown>;
  /**
   * 列上有默认值，但它不是这个字段的值，不能用：字段换过类型，SQLite 改不了已有列的默认值；或者字段是加密的，
   * 以前的版本把默认值明文写在了列上
   */
  readonly unusable: ReadonlySet<string>;
  /** 表里仍是非空的列，外键列也算：字段后来改成可空的，旧表上的列还是非空 */
  readonly notNull: ReadonlySet<string>;
}

/** 几张表的 {@link ColumnDefaults}，键见 {@link columnDefaultsKey}；不在里面的表按没有默认值算。 */
export type EntityColumnDefaults = ReadonlyMap<string, ColumnDefaults>;

/** 哪一列都没有默认值，可空的字段在表里也是可空的。 */
export const NO_COLUMN_DEFAULTS: ColumnDefaults = { values: new Map(), unusable: new Set(), notNull: new Set() };

/**
 * 实体在 {@link EntityColumnDefaults} 里的键。
 *
 * @param identity - 实体元数据，或者它的命名空间与名字；同一个实体的克隆类得到同一个键
 *
 * @internal
 */
export const columnDefaultsKey = ({ namespace, name }: { readonly namespace: string; readonly name: string }): string =>
  `${namespace}:${name}`;

/** 记录里给了这个字段。只认自有键：字段名恰好叫 `valueOf` 时，直接取值会读到继承来的函数。 */
const isGiven = (row: Readonly<Record<string, unknown>>, name: string): boolean =>
  Object.hasOwn(row, name) && row[name] !== undefined;

/**
 * 一条新增记录里有没有要补的字段；没有就不用去读表结构。
 *
 * @param metadata - 实体元数据
 * @param row - 记录里的值，以属性名为键；主键另记，不在里面也不算缺
 *
 * @internal
 */
export const lacksColumnValues = (metadata: EntityMetadata, row: Readonly<Record<string, unknown>>): boolean =>
  Array.from(metadata.propertyMap.values()).some(
    property => !('primary' in property && property.primary) && !isGiven(row, property.name)
  ) || metadata.foreignKeyNames.some(name => !isGiven(row, name));

/**
 * 写入时才算得出来的默认值：函数，或者当前时刻。
 *
 * @param property - 属性元数据
 * @param now - 这次写入的时刻
 */
const evaluatedDefault = (property: EntityPropertyMetadata, now: Date): unknown =>
  isFunction(property.default) ? property.default() : currentTimestampValue(property, now);

/** 列上的默认值还是不是现在声明的值：枚举后来可能去掉了它，写不进按现在的声明新建的表。 */
const isDeclaredValue = (property: EntityPropertyMetadata, value: unknown): boolean => {
  const options = 'enum' in property ? property.enum : undefined;
  return value === null || options === undefined || options.some(option => option === value);
};

/**
 * 列上有默认值，但不能用：适配器认出来的，以及字段后来才换成 UUID、列上留着的文本。UUID 也按文本存，适配器看存储的类型分不出来。
 *
 * 声明的默认值本来就不是 UUID、又与列上的一样，不是留下来的：SQLite 收它，旧行里存的就是它。
 */
const isUnusable = (
  { name, type, default: declared }: EntityPropertyMetadata,
  { values, unusable }: ColumnDefaults
): boolean => {
  if (unusable.has(name)) return true;
  const value = values.get(name);
  return type === PropertyType.uuid && typeof value === 'string' && !isUuidText(value) && value !== declared;
};

/**
 * 重放一条没给这个字段的新增记录时，这一列写什么。
 *
 * @param property - 属性元数据
 * @param columnDefaults - 主表各列的情况
 * @param evaluate - 默认值要在写入时才算得出来的，由它给值
 * @returns `undefined` 是没有值可写。列上的默认值用不上的，不能就这样不写，见 {@link fillReplayedValues}
 *
 * @remarks
 * 列上有默认值的按它，枚举已经去掉了那个值的不算。没有的，可空字段留空：旧行当时就是空的，或者由迁移、应用自己填，重放时都不知道是什么。
 * 不能为空的，取现在声明的默认值。
 *
 * 留空要写明是空，不能不写：列上可能留着用不上的默认值（见 {@link ColumnDefaults.unusable}），可写检出位与快照库的表
 * 又是按现在的声明新建的，不写就会得到这些默认值。加密字段写空不用解锁。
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
  const { default: declared, name, nullable } = property;
  const { values, notNull } = columnDefaults;
  const filled = isUnusable(property, columnDefaults) ? undefined : values.get(name);
  if (filled !== undefined && isDeclaredValue(property, filled)) return filled;
  if (nullable && !notNull.has(name)) return null;
  return isFunction(declared) || isCurrentTimestampDefault(declared) ? evaluate(property) : declared;
};

/** {@link fillReplayedValues} 替一条记录定下来的列，都是物理列名。 */
export interface ReplayedColumns {
  /** 不是记录里给的列。库里已经有这一行时不能写它们：记录里没有的字段，用户后来可能改过 */
  readonly filled: ReadonlySet<string>;
  /**
   * 其中没有值可写的：不能为空，现在没有默认值，列上的默认值又用不上。写入时取这一行现在的值；库里没有这一行就是空，
   * 非空的列会拦下这次写入。不写的话，新的行会得到用不上的那个默认值，读不出来
   */
  readonly kept: readonly string[];
}

/**
 * 给一条要重放的新增记录补上缺的字段，见 {@link replayedMissingValue}。
 *
 * @param metadata - 实体元数据
 * @param row - 记录里的值，以属性名为键；补上的值直接写进去
 * @param columnDefaults - 主表各列的情况
 * @param now - 这次写入的时刻
 * @returns 补了哪些列，以及哪些没有值可补
 *
 * @remarks
 * 补成这次写入的时刻的 `updatedAt` 不算补的：已有的行也要跟着变。补成空、补成固定的值的照算，不能盖掉已有的。
 *
 * 外键没给就是空，写明是空的理由同上：这一列以前可能是普通的文本字段，列上还留着它的默认值，不指着任何一行。
 * 关系声明了默认值的、旧表上的列空不了的，照旧不写。
 *
 * @internal
 */
export const fillReplayedValues = (
  metadata: EntityMetadata,
  row: Record<string, unknown>,
  columnDefaults: ColumnDefaults,
  now: Date
): ReplayedColumns => {
  const filled = new Set<string>();
  const kept: string[] = [];
  const evaluated = new Set<string>();
  for (const property of metadata.propertyMap.values()) {
    const { name, columnName } = property;
    if (isGiven(row, name)) continue;
    const value = replayedMissingValue(property, columnDefaults, missing => {
      evaluated.add(missing.name);
      return evaluatedDefault(missing, now);
    });
    if (value !== undefined) row[name] = value;
    else if (isUnusable(property, columnDefaults)) kept.push(columnName);
    else continue;
    if (name !== 'updatedAt' || !evaluated.has(name)) filled.add(columnName);
  }
  for (const [index, name] of metadata.foreignKeyNames.entries()) {
    if (isGiven(row, name) || columnDefaults.notNull.has(name)) continue;
    const relation = metadata.foreignKeyRelationMap.get(name);
    if (relation && 'default' in relation && relation.default !== undefined) continue;
    row[name] = null;
    filled.add(metadata.foreignKeyColumnNames[index]);
  }
  return { filled, kept };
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
