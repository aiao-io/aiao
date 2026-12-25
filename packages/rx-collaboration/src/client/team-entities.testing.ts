import {
  describeEntityFields,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  type EntityMetadataOptions,
  type EntityMetadataResolver,
  type EntityType
} from '@aiao/rx';
import type { SchemaManifest } from '../model.js';
import { parseSchemaManifest } from '../schema.js';

/**
 * 测试用的业务实体：与三端应用的资产实体定义相同（分类 → 资产 → 维护记录），清单 `collaboration-schema.json` 就是它们的
 * `describeEntityFields()` 输出；协作包的源码不认识它们，只在测试里出现。
 */
@Entity({
  name: 'AssetCategory',
  namespace: 'assets',
  tableName: 'asset_category',
  displayName: '资产分类',
  properties: [
    { name: 'name', type: PropertyType.string, unique: true, required: true, searchable: true, displayName: '分类名' },
    { name: 'description', type: PropertyType.string, displayName: '说明', nullable: true }
  ],
  relations: [
    {
      name: 'assets',
      displayName: '资产',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'Asset',
      mappedProperty: 'category'
    }
  ]
})
export class AssetCategory extends EntityBase {
  name!: string;
  description?: string | null;
}
@Entity({
  name: 'Asset',
  namespace: 'assets',
  tableName: 'asset',
  displayName: '资产',
  properties: [
    { name: 'name', type: PropertyType.string, unique: true, required: true, searchable: true, displayName: '名称' },
    { name: 'status', type: PropertyType.string, displayName: '状态', default: '在用', nullable: true },
    {
      name: 'purchasePrice',
      type: PropertyType.number,
      format: { kind: 'number', min: 0 },
      displayName: '购入价',
      nullable: true
    },
    {
      name: 'purchaseDate',
      type: PropertyType.date,
      format: { kind: 'dateTime', display: 'date' },
      displayName: '购入日期',
      nullable: true
    }
  ],
  relations: [
    {
      name: 'category',
      displayName: '分类',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'AssetCategory',
      mappedProperty: 'assets'
    },
    {
      name: 'events',
      displayName: '维护记录',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'AssetEvent',
      mappedProperty: 'asset'
    }
  ]
})
export class Asset extends EntityBase {
  name!: string;
  status?: string | null;
  purchasePrice?: number | null;
  purchaseDate?: string | null;
  categoryId!: string;
}
@Entity({
  name: 'AssetEvent',
  namespace: 'assets',
  tableName: 'asset_event',
  displayName: '维护记录',
  properties: [
    { name: 'summary', type: PropertyType.string, required: true, searchable: true, displayName: '事项' },
    {
      name: 'cost',
      type: PropertyType.number,
      format: { kind: 'number', min: 0 },
      displayName: '费用',
      nullable: true
    },
    {
      name: 'happenedAt',
      type: PropertyType.date,
      format: { kind: 'dateTime', display: 'date' },
      required: true,
      displayName: '日期'
    }
  ],
  relations: [
    {
      name: 'asset',
      displayName: '所属资产',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Asset',
      mappedProperty: 'events'
    }
  ]
})
export class AssetEvent extends EntityBase {
  summary!: string;
  cost?: number | null;
  happenedAt!: string;
  assetId!: string;
}
/** 资产实体（注册顺序即清单顺序）。 */
export const assetEntities: readonly EntityType[] = [AssetCategory, Asset, AssetEvent];

/**
 * 下一版应用的资产实体（ADMIN-US-292）：资产多了给定的字段与关联，其余不变。
 *
 * @param properties - 加的字段
 * @param relations - 加的关联
 * @param indexes - 资产上的索引
 * @returns 注册清单，顺序与 {@link assetEntities} 相同
 */
export function assetEntitiesWith(
  properties: EntityMetadataOptions['properties'] = [],
  relations: EntityMetadataOptions['relations'] = [],
  indexes: EntityMetadataOptions['indexes'] = []
): readonly EntityType[] {
  const asset = getEntityMetadata(Asset);
  @Entity({
    name: asset.name,
    namespace: asset.namespace,
    tableName: asset.tableName,
    displayName: asset.displayName,
    properties: [...asset.properties, ...properties],
    relations: [...asset.relations, ...relations],
    indexes
  } as EntityMetadataOptions)
  class NextAsset extends EntityBase {}
  return [AssetCategory, NextAsset, AssetEvent];
}

/**
 * 另一套业务实体（ADMIN-US-221 AC#4）：项目 → 里程碑，字段类型覆盖文本、整数、布尔与日期。协作包不为它们改任何代码，
 * 清单由 `describeEntityFields()` 生成，服务端按它校验，团队库照样建分支、提交、同步与合并。
 */
@Entity({
  name: 'Project',
  namespace: 'planning',
  tableName: 'planning_project',
  displayName: '项目',
  properties: [
    { name: 'title', type: PropertyType.string, unique: true, required: true, displayName: '项目名' },
    { name: 'active', type: PropertyType.boolean, displayName: '进行中', nullable: true }
  ],
  relations: [
    {
      name: 'milestones',
      displayName: '里程碑',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'Milestone',
      mappedProperty: 'project'
    }
  ]
})
export class Project extends EntityBase {
  title!: string;
  active?: boolean | null;
}
@Entity({
  name: 'Milestone',
  namespace: 'planning',
  tableName: 'planning_milestone',
  displayName: '里程碑',
  properties: [
    { name: 'label', type: PropertyType.string, required: true, displayName: '名称' },
    { name: 'points', type: PropertyType.integer, displayName: '点数', nullable: true },
    { name: 'due', type: PropertyType.date, displayName: '截止', nullable: true }
  ],
  relations: [
    {
      name: 'project',
      displayName: '项目',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Project',
      mappedProperty: 'milestones'
    }
  ]
})
export class Milestone extends EntityBase {
  label!: string;
  points?: number | null;
  due?: string | null;
  projectId!: string;
}
/** 另一套实体（注册顺序即清单顺序）。 */
export const planningEntities: readonly EntityType[] = [Project, Milestone];

/** 一组实体的数据模式清单：逐个实体的 `describeEntityFields()` 输出（与三端应用生成产品清单的做法相同）。 */
export function manifestOf(entities: readonly EntityType[], schemaVersion = 1): SchemaManifest {
  const metadata = entities.map(entity => getEntityMetadata(entity));
  const resolve: EntityMetadataResolver = (entity, namespace) =>
    metadata.find(item => item.name === entity && item.namespace === namespace);
  return parseSchemaManifest(
    JSON.parse(JSON.stringify({ schemaVersion, entities: metadata.map(item => describeEntityFields(item, resolve)) }))
  );
}

/**
 * 带一对一关联的资产清单：资产多一个可空的「备机」，指向另一条资产。本机库给这个外键建唯一约束，字段描述里的 `unique` 却是 false
 * （平台的 `describeEntityFields()` 只照抄声明），只有关联种类说得出它唯一。
 */
export const twinSchema: SchemaManifest = manifestOf(
  assetEntitiesWith([], [
    { name: 'twin', displayName: '备机', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'Asset', nullable: true }
  ] as EntityMetadataOptions['relations'])
);
