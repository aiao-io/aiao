/**
 * @fileoverview 给一批写入排次序时，库里现在的行怎么读、值怎么比。
 */

import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';

/** 一行的几个字段，值是 JS 形态。 */
export type RowValues = Readonly<Record<string, unknown>>;

/**
 * 按主键读几行现在的值。
 *
 * @param metadata - 实体元数据
 * @param ids - 要读的主键
 * @param fields - 要读的字段，外键是 `${关系名}Id`
 * @returns 主键与各字段的 JS 形态；库里没有的行不列出
 */
export type CurrentRowsReader = (
  metadata: EntityMetadata,
  ids: readonly AiaoRxEntityId[],
  fields: readonly string[]
) => Promise<ReadonlyArray<readonly [id: unknown, row: RowValues]>>;

/** 对象的键按名字排好；`jsonb` 存下来会改键的次序，值还是同一个 */
const sortKeys = (_key: string, value: unknown): unknown => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1)));
};

/** 把一个值变成可以比较的文本；同一个整数，变更里可能是 number，库里读出来是 bigint。 */
export const comparable = (value: unknown): string => {
  if (value instanceof Date) return String(value.getTime());
  if (value instanceof Uint8Array) return Array.from(value).join(',');
  return typeof value === 'object' ? JSON.stringify(value, sortKeys) : String(value);
};

/** 按实体归到一起，组内保持原次序。 */
export const groupByEntity = <T extends { readonly metadata: EntityMetadata }>(
  items: readonly T[]
): Map<EntityMetadata, T[]> => {
  const groups = new Map<EntityMetadata, T[]>();
  for (const item of items) {
    const group = groups.get(item.metadata);
    if (group) group.push(item);
    else groups.set(item.metadata, [item]);
  }
  return groups;
};

/** 读几行现在的值，按主键的文本取。 */
export const readRowsById = async (
  read: CurrentRowsReader,
  metadata: EntityMetadata,
  ids: readonly AiaoRxEntityId[],
  fields: readonly string[]
): Promise<ReadonlyMap<string, RowValues>> =>
  new Map((await read(metadata, ids, fields)).map(([id, row]) => [String(id), row]));
