/**
 * @fileoverview Supabase 数据转换工具
 */

import type { EntityMetadata, EntityPropertyMetadata, EntityType, KeyValuePropertyMetadata } from '@aiao/rx';
import { PropertyType } from '@aiao/rx';

/**
 * 将 Supabase 返回的值转换为 JS 类型
 * Supabase 的 timestamptz 返回字符串，需要转换为 Date
 */
function transform_value(value: unknown, property: EntityPropertyMetadata | KeyValuePropertyMetadata): unknown {
  if (value === null || value === undefined) return value;

  switch (property.type) {
    case PropertyType.date:
      return value instanceof Date ? value : new Date(value as string | number);

    case PropertyType.keyValue:
      if (typeof value === 'object' && property.properties) {
        const obj = value as Record<string, unknown>;
        const transformed: Record<string, unknown> = {};
        for (const nested of property.properties) {
          if (obj[nested.name] !== undefined) {
            transformed[nested.name] = transform_value(obj[nested.name], nested);
          }
        }
        return transformed;
      }
      return value;

    case PropertyType.boolean:
      return Boolean(value);

    case PropertyType.json:
    case PropertyType.stringArray:
    case PropertyType.numberArray:
    default:
      return value;
  }
}

/**
 * 将 Supabase 行数据转换为实体实例
 */
export function transform_row_to_entity<T extends EntityType>(
  EntityType: T,
  metadata: EntityMetadata,
  row: Record<string, unknown>
): InstanceType<T> {
  const entity = new EntityType() as InstanceType<T>;

  for (const columnName of Object.keys(row)) {
    const propertyName = metadata.columnNameToPropertyName?.get(columnName) ?? columnName;
    const property = metadata.propertyMap.get(propertyName);
    Object.defineProperty(entity, propertyName, {
      value: property ? transform_value(row[columnName], property) : row[columnName],
      writable: true,
      enumerable: true,
      configurable: true
    });
  }

  return entity;
}
