import { Entity, EntityBase, PropertyType, RelationKind, type EntityType } from '@aiao/rxdb';
import { describe, expect, it } from 'vitest';
import {
  channelEntityProblems,
  channelManifest,
  validateChannelEntities,
  WorkbenchEntityError
} from './channel-entities.js';
import { assetEntities, manifestOf, planningEntities } from './client/team-entities.testing.js';
import { supportedValueTypes } from './schema.js';
import { assetSchema } from './schema.testing.js';

/** 提交通道放不下的五种取值类型，各一个夹具实体（命名空间 `bad`）。 */
const unsupported = ['json', 'stringArray', 'numberArray', 'keyValue', 'bigint', 'binary'] as const;
const typed = unsupported.map(type => {
  // 键值属性要声明它的键（平台的键值形状）
  const nested = type === 'keyValue' ? { properties: [{ name: 'note', type: PropertyType.string }] } : {};
  @Entity({
    name: `Typed_${type}` as const,
    namespace: 'bad',
    tableName: `typed_${type}`,
    properties: [
      { name: 'title', type: PropertyType.string, required: true },
      { name: 'payload', type: PropertyType[type], nullable: true, ...nested } as never
    ]
  })
  class Typed extends EntityBase {}
  return Typed as EntityType;
});

@Entity({
  name: 'Owner',
  namespace: 'bad',
  tableName: 'bad_owner',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'secret', type: PropertyType.string, encrypted: true, nullable: true }
  ]
})
class Owner extends EntityBase {}

@Entity({
  name: 'Pet',
  namespace: 'bad',
  tableName: 'bad_pet',
  properties: [{ name: 'title', type: PropertyType.string, required: true }],
  relations: [
    // 平台的类型不让关联加密（`encrypted?: never`），运行时仍能读到这一位：清单与启动期校验都按它拒绝
    {
      name: 'owner',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Owner',
      mappedProperty: 'pets',
      encrypted: true as never
    }
  ]
})
class Pet extends EntityBase {}

@Entity({
  name: 'Orphan',
  namespace: 'bad',
  tableName: 'bad_orphan',
  properties: [{ name: 'title', type: PropertyType.string, required: true }],
  relations: [{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Missing', mappedProperty: 'orphans' }]
})
class Orphan extends EntityBase {}

@Entity({
  name: 'AssetCategory',
  namespace: 'other',
  tableName: 'other_asset_category',
  properties: [{ name: 'title', type: PropertyType.string, required: true }]
})
class SameName extends EntityBase {}

describe('注册实体进提交通道的启动期校验（ADMIN-US-246 AC#2）', () => {
  it('资产与 planning 都能进工作台：生成的清单是按注册顺序逐个实体的 describeEntityFields() 输出，资产部分与产品清单逐字相同', () => {
    const entities = [...assetEntities, ...planningEntities];
    expect(channelEntityProblems(entities)).toEqual([]);
    const manifest = channelManifest(entities, 2);
    expect(manifest).toEqual(manifestOf(entities, 2));
    expect(manifest.entities.map(entity => `${entity.namespace}/${entity.entity}`)).toEqual([
      'assets/AssetCategory',
      'assets/Asset',
      'assets/AssetEvent',
      'planning/Project',
      'planning/Milestone'
    ]);
    expect(manifest.entities.slice(0, 3)).toEqual(assetSchema.entities);
  });

  it('协作包用例的资产清单（产品清单里资产的部分，即编号 1 的内容）就是测试用资产实体生成的结果：三端与测试的资产实体同一份定义', () => {
    expect(channelManifest(assetEntities, 1)).toEqual(assetSchema);
  });

  it('含 JSON、数组、键值、大整数或二进制字段的实体：报配置错误，写明实体、字段、取值类型，以及这类实体本轮不能进工作台', () => {
    expect(supportedValueTypes).not.toEqual(expect.arrayContaining([...unsupported]));
    typed.forEach((entity, index) => {
      const type = unsupported[index];
      expect(channelEntityProblems([...assetEntities, entity])).toEqual([
        {
          entity: `bad/Typed_${type}`,
          field: 'payload',
          reason: 'value-type',
          message: expect.stringContaining(`value type "${type}" cannot travel the commit channel`)
        }
      ]);
      expect(() => validateChannelEntities([...assetEntities, entity])).toThrow(
        `workbench entity "bad/Typed_${type}" field "payload"`
      );
      expect(() => validateChannelEntities([entity])).toThrow(
        'entities with JSON, array, key-value, bigint or binary fields cannot join the workbench in this release ' +
          '(there is no local-only fallback)'
      );
    });
  });

  it('加密的记录字段与单值关联：报配置错误并定位到实体与字段', () => {
    expect(channelEntityProblems([Owner, Pet])).toEqual([
      expect.objectContaining({ entity: 'bad/Owner', field: 'secret', reason: 'encrypted' }),
      expect.objectContaining({ entity: 'bad/Pet', field: 'owner', reason: 'encrypted' })
    ]);
    expect(() => validateChannelEntities([Owner])).toThrow(
      'workbench entity "bad/Owner" field "secret": encrypted fields cannot travel the commit channel'
    );
    expect(() => validateChannelEntities([Owner, Pet])).toThrow(
      'workbench entity "bad/Pet" relation "owner": encrypted fields cannot travel the commit channel'
    );
  });

  it('单值关联指向不在注册清单里的实体：报配置错误，写明实体、关联名与指向的实体', () => {
    expect(channelEntityProblems([Orphan])).toEqual([
      expect.objectContaining({ entity: 'bad/Orphan', field: 'parent', reason: 'unregistered-target' })
    ]);
    expect(() => validateChannelEntities([Orphan])).toThrow(
      'workbench entity "bad/Orphan" relation "parent": points to "bad/Missing", which is not in the registration list'
    );
    // 资产的维护记录指向资产：只注册维护记录（资产不在清单里）同样报错，不悄悄生成一份指向清单外实体的清单
    const [, , assetEvent] = assetEntities;
    expect(channelEntityProblems([assetEvent])).toEqual([
      expect.objectContaining({ entity: 'assets/AssetEvent', field: 'asset', reason: 'unregistered-target' })
    ]);
  });

  it('实体名在工作台里必须唯一，命名空间不同也不行（清单与修改单元只按实体名区分实体）', () => {
    expect(channelEntityProblems([...assetEntities, SameName])).toEqual([
      expect.objectContaining({ entity: 'other/AssetCategory', field: '', reason: 'duplicate-name' })
    ]);
    expect(() => validateChannelEntities([...assetEntities, SameName])).toThrow(
      'entity name "AssetCategory" is already registered as "assets/AssetCategory"'
    );
  });

  it('一次列出全部问题；错误是 WorkbenchEntityError，带着每一处问题；生成清单之前先做同一项校验', () => {
    const entities = [...typed.slice(0, 2), Owner, Orphan];
    const error = (() => {
      try {
        channelManifest(entities, 1);
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(WorkbenchEntityError);
    expect((error as WorkbenchEntityError).problems.map(problem => [problem.entity, problem.reason])).toEqual([
      ['bad/Typed_json', 'value-type'],
      ['bad/Typed_stringArray', 'value-type'],
      ['bad/Owner', 'encrypted'],
      ['bad/Orphan', 'unregistered-target']
    ]);
    expect((error as Error).message.split('\n')).toHaveLength(5);
  });
});
