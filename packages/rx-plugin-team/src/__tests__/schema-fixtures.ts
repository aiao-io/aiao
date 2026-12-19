/**
 * US-340 用例的夹具：带取值规则的价目表清单（类型、格式、范围与规范化的唯一值）与同字段不带规则的清单。
 * 只用标准库：`pull-handler.spec.ts` 也在 Edge Runtime 里跑，真栈用例 `stack/schema.stack.spec.ts` 同样引用。
 */
import type { TeamSchemaField, TeamSchemaManifest } from '../pull-protocol.js';
import { priceSchema } from './pull-fixtures.js';

/** 带规则的字段：库存是 1～100 的整数、联系人是邮箱、上架日期是日期、推荐位是唯一的布尔、首发时刻是唯一的日期。 */
export const typedFields: readonly TeamSchemaField[] = [
  { name: 'stock', type: 'integer', min: 1, max: 100 },
  { name: 'contact', type: 'string', format: 'email' },
  { name: 'listed', type: 'date' },
  { name: 'featured', type: 'boolean', unique: true },
  { name: 'launch', type: 'date', unique: true }
];

/** 与 {@link typedFields} 同名、不带任何规则的字段：先按它把不合规的值合进主干，再登记带规则的新版本。 */
export const plainFields: readonly TeamSchemaField[] = typedFields.map(field => ({ name: field.name }));

/** 价目表清单的某个版本：价格实体在 US-322 的字段之后加上 `extra`，分类实体不变。 */
export function priceSchemaWith(version: number, extra: readonly TeamSchemaField[]): TeamSchemaManifest {
  const [price, category] = priceSchema.entities;
  return { version, entities: [{ ...price, fields: [...price.fields, ...extra] }, category] };
}

/** 同一份清单换一种键序（每个对象的键倒过来写）：按规范化的 JSON 比较时与原清单相同。 */
export function reordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reordered);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, item]) => [key, reordered(item)])
  );
}
