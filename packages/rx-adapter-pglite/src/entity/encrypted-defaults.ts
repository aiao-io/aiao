import { isCurrentTimestampDefault, PropertyType, type EntityMetadata, type EntityPropertyMetadata } from '@aiao/rx';
import { isFunction } from '@aiao/utils';

/** 默认值是当前时刻的列要写的值：文本字段存 ISO 时间，与 SQLite 系列一样。 */
const currentTime = ({ type }: EntityPropertyMetadata, now: Date): Date | string =>
  type === PropertyType.date ? now : now.toISOString();

/**
 * 补上缺省的加密列默认值。
 *
 * @param metadata - 实体元数据
 * @param columns - 以物理列名为键的待写入字段（`normalizeCreateEntity` 的产物），就地补齐
 * @param now - 本次写入的时刻，`CURRENT_TIMESTAMP` / `now()` 取它
 *
 * @remarks
 * 加密列不在 DDL 里写 DEFAULT（那是明文，会留在 pg catalog，缺省时还会让库端把明文落进密文列，读取即解密失败），
 * 而 INSERT 只写定义了的列、批量 INSERT 对缺省的行写 `DEFAULT`：缺省的加密列只能在这里按元数据补上，
 * 随整行封成信封。补的正是 DDL 原先会写的那类默认值（非函数、非 binary），单条与批量 INSERT 共用这一处，
 * 两条路径才不会各补各的。显式给了值（含 `null`）的列不动。
 */
export const fillEncryptedDefaults = (metadata: EntityMetadata, columns: Record<string, unknown>, now: Date): void => {
  for (const property of metadata.propertyMap.values()) {
    if (property.encrypted !== true || columns[property.columnName] !== undefined) continue;
    const value = property.default;
    if (value === undefined || isFunction(value) || property.type === PropertyType.binary) continue;
    columns[property.columnName] = isCurrentTimestampDefault(value) ? currentTime(property, now) : value;
  }
};

/**
 * 新增一行之前，补上不能留给库的默认值：缺省的加密列，以及默认值是当前时刻的列。
 *
 * @param metadata - 实体元数据
 * @param columns - 以物理列名为键的待写入字段（`normalizeCreateEntity` 的产物），就地补齐
 * @param now - 本次写入的时刻
 *
 * @remarks
 * 当前时刻不能只靠列的默认值：字段早就有、后来才把默认值改成当前时刻的，旧库的列上没有这个默认值，
 * 或者还是以前的常量。给了值（含 `null`）的列不动。
 */
export const fillInsertDefaults = (metadata: EntityMetadata, columns: Record<string, unknown>, now: Date): void => {
  fillEncryptedDefaults(metadata, columns, now);
  for (const property of metadata.propertyMap.values()) {
    if (columns[property.columnName] !== undefined || !isCurrentTimestampDefault(property.default)) continue;
    columns[property.columnName] = currentTime(property, now);
  }
};
