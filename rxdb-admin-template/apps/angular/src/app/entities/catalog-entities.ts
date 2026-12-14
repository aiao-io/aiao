import { Entity, EntityBase, PropertyType } from '@aiao/rxdb';

/**
 * 商品（ADMIN-US-282，命名空间 `catalog`）：工作台实体，像其他实体一样在分支上修改、经变更请求进主干；「谁能让商品进主干」由合并权决定。
 *
 * @remarks 主干上可见范围为公开的商品在合并的同一个事务里进入公开投影 `published_catalog_items`（迁移 `202612130282_public_catalog.sql`
 * 的发布触发器按实体名 `CatalogItem` 匹配，改名时触发器同改），对外只有名称、分类与售价；成本价与内部商品不出工作台。可见范围缺失时按内部处理。
 * 商品的记录标识跨工作台唯一，只收规范的小写 UUID（工作台实体的记录标识由客户端生成，本来就是）。三端这个文件逐字相同。
 */
@Entity({
  name: 'CatalogItem',
  namespace: 'catalog',
  tableName: 'catalog_item',
  displayName: '商品',
  properties: [
    { name: 'name', type: PropertyType.string, required: true, searchable: true, displayName: '名称' },
    { name: 'category', type: PropertyType.string, required: true, searchable: true, displayName: '分类' },
    {
      name: 'price',
      type: PropertyType.number,
      // 售价不能为负：协作服务按数据模式清单校验，规则从这里的 format 下界来
      format: { kind: 'number', min: 0 },
      required: true,
      displayName: '售价'
    },
    {
      name: 'cost',
      type: PropertyType.number,
      format: { kind: 'number', min: 0 },
      displayName: '成本价',
      nullable: true
    },
    {
      name: 'visibility',
      type: PropertyType.enum,
      enum: ['internal', 'public'],
      default: 'internal',
      displayName: '可见范围',
      nullable: true
    }
  ]
})
export class CatalogItem extends EntityBase {
  name!: string;
  category!: string;
  price!: number;
  cost?: number;
  visibility?: 'internal' | 'public';
}

/** 商品的实体。 */
export const CATALOG_ENTITIES = [CatalogItem] as const;
