import { describe, expect, it } from 'vitest';
import type { SchemaManifest } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { writeOrder } from './write-order.js';

/** 资产清单里给 `entity` 加一条指向 `target` 的单值关联（外键字段 `<name>Id`），关联描述照抄资产的「分类」。 */
function withRelation(schema: SchemaManifest, entity: string, name: string, target: string): SchemaManifest {
  const copy = structuredClone(schema) as unknown as {
    entities: { entity: string; fields: Record<string, unknown>[] }[];
  };
  const template = copy.entities
    .find(item => item.entity === 'Asset')!
    .fields.find(field => field['field'] === 'category')!;
  copy.entities
    .find(item => item.entity === entity)!
    .fields.push({
      ...template,
      field: name,
      relation: { ...(template['relation'] as object), entity: target, writeField: `${name}Id` }
    });
  return copy as unknown as SchemaManifest;
}
const reverseManifest = (schema: SchemaManifest): SchemaManifest => ({
  ...schema,
  entities: [...schema.entities].reverse()
});
describe('写进团队库的实体顺序（ADMIN-US-221）', () => {
  it('被单值关联引用的实体排在引用方前面：资产清单是分类、资产、维护记录，与清单里的顺序无关', () => {
    expect(writeOrder(assetSchema)).toEqual(['AssetCategory', 'Asset', 'AssetEvent']);
    const reversed = { ...assetSchema, entities: [...assetSchema.entities].reverse() };
    expect(writeOrder(reversed)).toEqual(['AssetCategory', 'Asset', 'AssetEvent']);
  });
  it('自引用不算先后依赖：分类引用自己（上级分类）时仍在第一批，排序与没有自引用时相同', () => {
    const nested = withRelation(assetSchema, 'AssetCategory', 'parent', 'AssetCategory');
    expect(writeOrder(nested)).toEqual(['AssetCategory', 'Asset', 'AssetEvent']);
    expect(writeOrder(reverseManifest(nested))).toEqual(['AssetCategory', 'Asset', 'AssetEvent']);
  });
  it('互相引用成环的实体排不出先后：排在不成环的实体之后，按清单顺序', () => {
    const cyclic = withRelation(assetSchema, 'Asset', 'lastEvent', 'AssetEvent');
    expect(writeOrder(cyclic)).toEqual(['AssetCategory', 'Asset', 'AssetEvent']);
    expect(writeOrder(reverseManifest(cyclic))).toEqual(['AssetCategory', 'AssetEvent', 'Asset']);
  });
});
