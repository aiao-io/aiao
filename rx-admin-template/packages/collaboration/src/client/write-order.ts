import type { SchemaManifest } from '../model.js';
import { schemaModel } from '../schema.js';

/**
 * 记录写进团队库的实体顺序（ADMIN-US-221；带着修改重放到新起点时按它写）：被单值关联引用的实体排在引用方前面（外键指向的记录先写），同一层按清单顺序。
 * 自引用不算先后依赖（同一实体内的记录按读取顺序写入），自引用的实体按它的其他关联排序，没有其他关联时在第一批；
 * 互相引用成环的实体排不出先后，连同依赖它们的实体一起按清单顺序排在最后。
 */
export function writeOrder(schema: SchemaManifest): string[] {
  const entities = schemaModel(schema).entities;
  const placed: string[] = [];
  const targets = (entity: (typeof entities)[number]) =>
    entity.fields.flatMap(field =>
      field.target === undefined || field.target === entity.entity ? [] : [field.target]
    );
  for (let round = 0; round < entities.length; round++) {
    const ready = entities.filter(
      entity => !placed.includes(entity.entity) && targets(entity).every(target => placed.includes(target))
    );
    if (!ready.length) break;
    placed.push(...ready.map(entity => entity.entity));
  }
  return [...placed, ...entities.map(entity => entity.entity).filter(entity => !placed.includes(entity))];
}
