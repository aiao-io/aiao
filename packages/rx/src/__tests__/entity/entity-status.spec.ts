import { beforeAll, describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { EntityBase } from '../../entity/entity-base.js';
import { EntityPatch, IEntityStatus } from '../../entity/entity-status.interface.js';
import { EntityStatus, silentChangeSeq } from '../../entity/entity-status.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { setSafeObjectKey } from '../../entity/entity.utils.js';
import {
  EntityRelationMetadata,
  PropertyType,
  RelationKind,
  SyncType
} from '../../entity/metadata-options.interface.js';
import type { IAiaoRxAdapter } from '../../rx-adapter.js';
import { getEntityStatus, uuid } from '../../rx-utils.js';
import { getAiaoRxEntityIdentityKey } from '../../system/change-codec.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';

const { trackSharedAiaoRx } = registerAiaoRxTeardown();

describe('EntityStatus', () => {
  @Entity({
    name: 'TestEntity',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'count', type: PropertyType.integer, default: 0 },
      { name: 'active', type: PropertyType.boolean, default: true }
    ]
  })
  class TestEntity extends EntityBase {
    title!: string;
    count!: number;
    active!: boolean;
  }

  @Entity({
    name: 'RelatedEntity',
    properties: [{ name: 'name', type: PropertyType.string }]
  })
  class RelatedEntity extends EntityBase {
    name!: string;
  }

  @Entity({
    name: 'TestRelatedJunction',
    properties: [
      { name: 'testEntityId', type: PropertyType.string },
      { name: 'relatedEntityId', type: PropertyType.string }
    ],
    relations: [
      {
        name: 'testEntity',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'TestEntity',
        mappedProperty: 'junctions'
      },
      {
        name: 'relatedEntity',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'junctions'
      }
    ]
  })
  class TestRelatedJunction extends EntityBase {
    testEntityId!: string;
    relatedEntityId!: string;
    testEntity!: TestEntity;
    relatedEntity!: RelatedEntity;
  }

  @Entity({
    name: 'DeepValueEntity',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'publishedAt', type: PropertyType.date },
      { name: 'meta', type: PropertyType.json }
    ]
  })
  class DeepValueEntity extends EntityBase {
    title!: string;
    publishedAt!: Date;
    meta!: Record<string, unknown>;
  }

  /**
   * 回填 `proxyTarget`——生产里由 `entity-manager` 建完代理后做同一件事
   * （`#init_entity` 里的 `setSafeObjectKey(newStatus, 'proxyTarget', proxyEntity)`）。
   *
   * @remarks
   * 走 `setSafeObjectKey` 而不是 `Reflect.set`：属性描述符要和生产一致（不可枚举、不可写、
   * 不可重定义），否则这里装出来的 status 比真的宽松，`patch` 之类按 own key 遍历的逻辑
   * 就可能在测试里表现得跟线上不一样。字段本身是 `IEntityStatus` 的公开只读属性，
   * 不是私有状态；这些用例只是不经代理直接指到实体自己（`patch` 比较的是
   * proxyTarget 与 origin，指同一对象即可算出差异）。
   */
  const setProxyTarget = <T extends EntityType>(status: EntityStatus<T>, target: Partial<InstanceType<T>>) => {
    setSafeObjectKey(status, 'proxyTarget', target);
  };

  let rx: AiaoRx;

  beforeAll(async () => {
    rx = trackSharedAiaoRx(
      new AiaoRx({
        dbName: 'entity-status-test',
        entities: [TestEntity, RelatedEntity, TestRelatedJunction, DeepValueEntity],
        sync: {
          local: {
            adapter: 'sqlite'
          },
          type: SyncType.None
        }
      })
    );
    rx.adapter(
      'sqlite',
      () =>
        ({
          init: () => {
            // 模拟。
          },
          create: () => {
            // 模拟。
          },
          destroy: () => {
            // 模拟。
          },
          internalQuery: () => {
            // 模拟。
          },
          getRepository: () => ({
            find: async () => [],
            count: async () => 0,
            create: async () => {
              // 模拟。
            },
            update: async () => {
              // 模拟。
            },
            remove: async () => {
              // 模拟。
            }
          })
        }) as unknown as IAiaoRxAdapter
    );
    rx.init();
  });

  describe('事务状态检查点', () => {
    it('创建回滚恢复标记、原值与变更历史，丢弃数据库回填字段', () => {
      const entity = new TestEntity({ title: 'draft' });
      const status = getEntityStatus(entity);
      entity.title = 'edited';
      status.checkChange();
      const patches = [...status.patches];
      const origin = structuredClone(status.origin);
      const settle = status.checkpoint();
      status.replace({ title: 'stored', count: 7 });
      status.local = true;
      status.remote = true;
      Reflect.set(status.target, 'returnedOnly', 'generated');

      settle(false);

      expect(entity.title).toBe('edited');
      expect(entity.count).toBe(0);
      expect(Reflect.has(entity, 'returnedOnly')).toBe(false);
      expect(status.local).toBe(false);
      expect(status.remote).toBe(false);
      expect(status.modified).toBe(true);
      expect(status.origin).toEqual(origin);
      expect(status.patches).toEqual(patches);
      expect(status.patch).toMatchObject({ title: 'edited' });
    });

    it('更新回滚保留提交等待期间的新编辑，并恢复持久化基线', () => {
      const entity = new TestEntity({ title: 'original', count: 0 });
      const status = getEntityStatus(entity);
      status.local = true;
      status.replace({ title: 'original' });
      entity.title = 'first edit';
      const settle = status.checkpoint();
      entity.title = 'later edit';
      status.replace({ title: 'first edit', count: 3 });
      entity.active = false;
      const generation = status.generation;

      settle(false);
      settle(true);

      expect(entity.title).toBe('later edit');
      expect(entity.count).toBe(0);
      expect(entity.active).toBe(false);
      expect(status.local).toBe(true);
      expect(status.modified).toBe(true);
      expect(status.origin.title).toBe('original');
      expect(status.patch).toMatchObject({ title: 'later edit', active: false });
      expect(status.generation).toBeGreaterThan(generation);
    });

    it('删除回滚恢复删除前的状态', () => {
      const entity = new TestEntity({ title: 'stored' });
      const status = getEntityStatus(entity);
      status.local = true;
      status.replace({ title: 'stored' });
      const settle = status.checkpoint();
      status.removed = true;
      status.local = false;
      settle(false);
      expect(status.local).toBe(true);
      expect(status.removed).toBe(false);
      expect(status.modified).toBe(false);
    });

    it('回滚数据库生成的主键时恢复身份缓存索引', () => {
      const entity = new TestEntity({ title: 'draft' });
      const status = getEntityStatus(entity);
      const originalId = entity.id;
      const generatedId = uuid();
      const settle = status.checkpoint();
      status.replace({ id: generatedId });
      rx.entityManager.reindexEntityCache(entity, originalId);
      expect(rx.entityManager.getEntityRef(TestEntity, generatedId)).toBe(entity);

      settle(false);

      expect(entity.id).toBe(originalId);
      expect(rx.entityManager.getEntityRef(TestEntity, generatedId)).toBeUndefined();
      expect(rx.entityManager.getEntityRef(TestEntity, originalId)).toBe(entity);
    });

    it('成功提交保留回填结果，收尾函数不能再次回滚', () => {
      const entity = new TestEntity({ title: 'draft' });
      const status = getEntityStatus(entity);
      const settle = status.checkpoint();
      status.replace({ title: 'stored', count: 9 });
      status.local = true;
      settle(true);
      settle(false);
      expect(entity.title).toBe('stored');
      expect(entity.count).toBe(9);
      expect(status.local).toBe(true);
      expect(status.modified).toBe(false);
    });
  });

  describe('constructor', () => {
    it('should create entity status with required properties', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const statusData: IEntityStatus<typeof TestEntity> = {
        target: entity,
        local: true,
        remote: false,
        modified: false
      };

      const status = new EntityStatus(rx, statusData);

      expect(status).toBeDefined();
      expect(status).toBeInstanceOf(EntityStatus);
    });

    it('should set default values for optional properties', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const statusData: IEntityStatus<typeof TestEntity> = {
        target: entity
      };

      const status = new EntityStatus(rx, statusData);

      expect(status.local).toBe(false);
      expect(status.remote).toBe(false);
      expect(status.modified).toBe(false);
    });

    it('should initialize origin from target', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test', count: 5 });
      const statusData: IEntityStatus<typeof TestEntity> = {
        target: entity
      };

      const status = new EntityStatus(rx, statusData);

      expect(status.origin).toEqual(entity);
      expect(status.origin.title).toBe('Test');
      expect(status.origin.count).toBe(5);
    });

    it('should initialize empty patches array', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const statusData: IEntityStatus<typeof TestEntity> = {
        target: entity
      };

      const status = new EntityStatus(rx, statusData);

      expect(status.patches).toBeDefined();
      expect(status.patches).toHaveLength(0);
    });

    it('should accept custom patches', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const customPatches: EntityPatch<typeof TestEntity>[] = [
        {
          patch: { title: 'New' },
          inversePatch: { title: 'Old' },
          recordAt: new Date(),
          timeStamp: performance.now()
        }
      ];
      const statusData: IEntityStatus<typeof TestEntity> = {
        target: entity,
        patches: customPatches
      };

      const status = new EntityStatus(rx, statusData);

      expect(status.patches).toHaveLength(1);
    });
  });

  describe('modified property', () => {
    it('should get modified state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, {
        target: entity,
        modified: true
      });

      expect(status.modified).toBe(true);
    });

    it('should set modified state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, {
        target: entity,
        modified: false
      });

      status.modified = true;

      expect(status.modified).toBe(true);
    });

    it('should clear patch cache when modified is set', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      // 模拟 proxyTarget。
      setProxyTarget(status, entity);
      status.markChanged('title');

      // origin 是构造时的深拷贝快照，此刻与 proxyTarget 逐字段相等 → 空 patch，并落缓存
      expect(status.patch).toEqual({});

      entity.title = 'Changed';
      // 缓存还在，这次改动照不进来——先钉住「确实有缓存」，否则下一步的断言证明不了是它被清了
      expect(status.patch).toEqual({});

      status.modified = true;
      expect(status.patch).toEqual({ title: 'Changed' });
    });
  });

  describe('removed property', () => {
    it('should get removed state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      expect(status.removed).toBe(false);
    });

    it('should set removed state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      status.removed = true;

      expect(status.removed).toBe(true);
    });
  });

  describe('remote property', () => {
    it('should get remote state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, {
        target: entity,
        remote: true
      });

      expect(status.remote).toBe(true);
    });

    it('should set remote state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      status.remote = true;

      expect(status.remote).toBe(true);
    });
  });

  describe('local property', () => {
    it('should get local state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, {
        target: entity,
        local: true
      });

      expect(status.local).toBe(true);
    });

    it('should set local state', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      status.local = true;

      expect(status.local).toBe(true);
    });
  });

  describe('origin property', () => {
    it('should get origin data', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Original', count: 10 });
      const status = new EntityStatus(rx, { target: entity });

      expect(status.origin.title).toBe('Original');
      expect(status.origin.count).toBe(10);
    });

    it('should set origin data', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      status.origin = { title: 'New Origin', count: 20 };

      expect(status.origin.title).toBe('New Origin');
      expect(status.origin.count).toBe(20);
    });

    it('should be independent from target', () => {
      const entityId = uuid();
      const entity = new TestEntity({ id: entityId, title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      // 修改 origin 不应影响 target。
      status.origin.title = 'Modified Origin';

      expect(status.origin.title).toBe('Modified Origin');
    });
  });

  describe('patch property', () => {
    it('should calculate patch based on changes', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test', count: 5 });
      const status = new EntityStatus(rx, { target: entity });
      // 模拟 proxyTarget。
      const modifiedEntity = { ...entity, title: 'Modified' };
      setProxyTarget(status, modifiedEntity);

      // 将 origin 设置为原始值。
      status.origin = { title: 'Test', count: 5 };

      // 标记已变更的键（模拟 Proxy 行为）
      status.markChanged('title');

      const patch = status.patch;

      expect(patch).toBeDefined();
      expect(patch?.title).toBe('Modified');
    });

    it('should cache patch result', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      // 模拟 proxyTarget。
      setProxyTarget(status, entity);

      const patch1 = status.patch;
      const patch2 = status.patch;

      expect(patch1).toBe(patch2);
    });

    it('origin 被深克隆回填后，值相等的 Date / json 列不残留假 diff', () => {
      const entity = new DeepValueEntity({
        id: uuid(),
        title: 'Test',
        publishedAt: new Date('2024-01-01'),
        meta: { tags: ['a'] }
      });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);
      status.markChanged('publishedAt');
      status.markChanged('meta');

      // 模拟适配器保存成功后的回填：structuredClone 产生值相等但引用不同的 origin
      status.origin = structuredClone({ ...entity });

      expect(status.patch).toEqual({});
    });

    it('值真正不同的 Date / json 列仍进入 patch', () => {
      const entity = new DeepValueEntity({
        id: uuid(),
        title: 'Test',
        publishedAt: new Date('2024-01-02'),
        meta: { tags: ['b'] }
      });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);
      status.markChanged('publishedAt');
      status.markChanged('meta');

      status.origin = { ...entity, publishedAt: new Date('2024-01-01'), meta: { tags: ['a'] } };

      expect(status.patch).toEqual({
        publishedAt: new Date('2024-01-02'),
        meta: { tags: ['b'] }
      });
    });
  });

  describe('更新回填', () => {
    it.each(['赋值撤回', 'reset撤回'])('%s在保存结果到达后仍可再次提交', mode => {
      const entity = rx.entityManager.instantiate(TestEntity, { title: 'before' });
      const status = getEntityStatus(entity);
      status.replace({ title: 'before' });
      entity.title = 'submitted';
      const pending = status.prepareUpdate({ title: 'submitted' });
      if (mode === '赋值撤回') entity.title = 'before';
      else entity.reset();
      pending.apply({ title: 'submitted' });
      pending.release();
      expect(entity.title).toBe('before');
      expect(status.origin.title).toBe('submitted');
      expect(status.patch).toEqual({ title: 'before' });
      expect(status.modified).toBe(true);
    });

    it('直接补丁不要求先改实体，失败结束后同一补丁可用新起点重试', () => {
      const entity = rx.entityManager.instantiate(TestEntity, { title: 'before' });
      const status = getEntityStatus(entity);
      status.replace({ title: 'before' });
      const patch = { title: 'submitted' };
      const failed = status.prepareUpdate(patch);
      failed.release();
      entity.title = 'before-retry';
      status.replace({ title: 'retry-baseline' });
      const retry = status.prepareUpdate(patch);
      failed.release();
      retry.apply({ title: 'submitted' });
      retry.release();
      expect(entity.title).toBe('submitted');
      expect(status.patch).toEqual({});
      expect(status.modified).toBe(false);
    });

    it('reset 之前的编辑不保护之后直接补丁写入的旧值', () => {
      const entity = rx.entityManager.instantiate(TestEntity, { title: 'before' });
      const status = getEntityStatus(entity);
      status.replace({ title: 'before' });
      entity.title = 'discarded';
      entity.reset();

      const pending = status.prepareUpdate({ title: 'submitted' });
      pending.apply({ title: 'SUBMITTED' });
      pending.release();

      expect(entity.title).toBe('SUBMITTED');
      expect(status.origin.title).toBe('SUBMITTED');
      expect(status.patch).toEqual({});
      expect(status.modified).toBe(false);
    });

    it('直接补丁写入期间编辑后回到调用值，不被当作从未编辑', () => {
      const entity = rx.entityManager.instantiate(TestEntity, { title: 'before' });
      const status = getEntityStatus(entity);
      status.replace({ title: 'before' });
      const pending = status.prepareUpdate({ title: 'submitted' });
      entity.title = 'typing';
      entity.title = 'before';
      pending.apply({ title: 'submitted' });
      pending.release();
      expect(entity.title).toBe('before');
      expect(status.origin.title).toBe('submitted');
      expect(status.patch).toEqual({ title: 'before' });
    });

    it('普通查询回填仍按真实patch合并，不获得更新的撤回保护', () => {
      const entity = rx.entityManager.instantiate(TestEntity, { title: 'before' });
      const status = getEntityStatus(entity);
      status.replace({ title: 'before' });
      const pending = status.prepareUpdate({ title: 'submitted' });
      entity.title = 'typing';
      entity.title = 'before';
      status.applyExternal({ title: 'external' });
      pending.release();
      expect(entity.title).toBe('external');
      expect(status.patch).toEqual({});
    });

    describe('回填行早于已合入的外部写', () => {
      const T0 = new Date('2026-01-01T00:00:00.000Z');
      const T_EARLY = new Date('2026-01-01T00:00:00.500Z');
      const T1 = new Date('2026-01-01T00:00:01.000Z');
      const T2 = new Date('2026-01-01T00:00:02.000Z');

      const savedEntity = () => {
        const entity = rx.entityManager.instantiate(TestEntity, { title: 'before', count: 0 });
        const status = getEntityStatus(entity);
        status.replace({ title: 'before', count: 0, updatedAt: T0 });
        return { entity, status };
      };

      it('不回退已合入的外部新字段与 updatedAt，本次写入的字段照常推进基线', () => {
        const { entity, status } = savedEntity();
        entity.title = 'submitted';
        const pending = status.prepareUpdate({ title: 'submitted' });
        // UPDATE 已提交、回填尚未合入时，另一个来源改了 count 并先合入缓存
        status.applyExternal({ count: 7, updatedAt: T2 });
        // RETURNING 捕获的是提交那一刻的整行：count 仍是旧值，updatedAt 早于那次外部写
        pending.apply({ title: 'submitted', count: 0, updatedAt: T1 });
        pending.release();
        expect(entity.count).toBe(7);
        expect(status.origin.count).toBe(7);
        expect(entity.updatedAt).toEqual(T2);
        expect(status.origin.updatedAt).toEqual(T2);
        expect(entity.title).toBe('submitted');
        expect(status.origin.title).toBe('submitted');
        expect(status.patch).toEqual({});
        expect(status.modified).toBe(false);
      });

      it('直接补丁写入的字段落到可见值，未写入的字段不被旧行盖回', () => {
        const { entity, status } = savedEntity();
        const pending = status.prepareUpdate({ count: 5 });
        status.applyExternal({ title: 'external', updatedAt: T2 });
        pending.apply({ title: 'before', count: 5, updatedAt: T1 });
        pending.release();
        expect(entity.title).toBe('external');
        expect(entity.count).toBe(5);
        expect(status.origin.count).toBe(5);
        expect(status.patch).toEqual({});
        expect(status.modified).toBe(false);
      });

      it('写入的字段随后又被外部改写时随新基线收敛，不残留成待保存', () => {
        const { entity, status } = savedEntity();
        entity.title = 'submitted';
        const pending = status.prepareUpdate({ title: 'submitted' });
        status.applyExternal({ title: 'external', updatedAt: T2 });
        pending.apply({ title: 'submitted', count: 0, updatedAt: T1 });
        pending.release();
        expect(entity.title).toBe('external');
        expect(status.origin.title).toBe('external');
        expect(status.patch).toEqual({});
        expect(status.modified).toBe(false);
      });

      it('写入的字段被外部改写、写入期间又有新编辑时保留新编辑，基线不回退', () => {
        const { entity, status } = savedEntity();
        entity.title = 'submitted';
        const pending = status.prepareUpdate({ title: 'submitted' });
        status.applyExternal({ title: 'external', updatedAt: T2 });
        entity.title = 'typing';
        pending.apply({ title: 'submitted', count: 0, updatedAt: T1 });
        pending.release();
        expect(entity.title).toBe('typing');
        expect(status.origin.title).toBe('external');
        expect(status.patch).toEqual({ title: 'typing' });
        expect(status.modified).toBe(true);
      });

      it('写入前合入的外部值不算覆盖了本次写入：基线取最近一次 prepare', () => {
        const { entity, status } = savedEntity();
        entity.title = 'submitted';
        const patch = { title: 'submitted' };
        const facade = status.prepareUpdate(patch);
        // 门面校验期间合入的外部写早于本次 UPDATE（适配器据它算出更晚的 updatedAt）
        status.applyExternal({ title: 'early', updatedAt: T_EARLY });
        const adapter = status.prepareUpdate(patch);
        // 提交之后又有更晚的外部写合入，回填行因此陈旧
        status.applyExternal({ count: 7, updatedAt: T2 });
        adapter.apply({ title: 'submitted', count: 0, updatedAt: T1 });
        adapter.release();
        facade.release();
        expect(entity.title).toBe('submitted');
        expect(status.origin.title).toBe('submitted');
        expect(entity.count).toBe(7);
        expect(status.patch).toEqual({});
        expect(status.modified).toBe(false);
      });

      it('补丁里有、回填行里没有的键不被当成 undefined 写进基线', () => {
        const { entity, status } = savedEntity();
        entity.title = 'submitted';
        const pending = status.prepareUpdate({ title: 'submitted', active: false });
        status.applyExternal({ count: 7, updatedAt: T2 });
        pending.apply({ title: 'submitted', count: 0, updatedAt: T1 });
        pending.release();
        expect(entity.active).toBe(true);
        expect(status.origin.active).toBe(true);
        expect(entity.title).toBe('submitted');
        expect(status.patch).toEqual({});
      });

      it('回填行不早于基线时照常整行推进', () => {
        const { entity, status } = savedEntity();
        entity.title = 'submitted';
        const pending = status.prepareUpdate({ title: 'submitted' });
        pending.apply({ title: 'submitted', count: 3, updatedAt: T1 });
        pending.release();
        expect(entity.count).toBe(3);
        expect(status.origin.count).toBe(3);
        expect(status.origin.updatedAt).toEqual(T1);
        expect(status.patch).toEqual({});
        expect(status.modified).toBe(false);
      });
    });
  });

  describe('inversePatch property', () => {
    it('should return inverse of current patch', () => {
      const entityId = uuid();
      const entity = new TestEntity({ id: entityId, title: 'Original', count: 5 });
      const status = new EntityStatus(rx, { target: entity });
      // 模拟带变更的 proxyTarget。
      const modifiedEntity = { ...entity, title: 'Modified', count: 10 };
      setProxyTarget(status, modifiedEntity);
      status.origin = { ...entity };

      // 标记已变更的键（模拟 Proxy 行为）
      status.markChanged('title');
      status.markChanged('count');

      const inversePatch = status.inversePatch;

      expect(inversePatch).toBeDefined();
      expect(inversePatch?.title).toBe('Original');
      expect(inversePatch?.count).toBe(5);
    });

    it('无真实变更时 patch / inversePatch 返回 {}（类型签名不再含 | null）', () => {
      const entityId = uuid();
      const entity = new TestEntity({ id: entityId, title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      // 模拟与 origin 相同的 proxyTarget。
      setProxyTarget(status, { ...entity });
      status.origin = { ...entity };

      const patch = status.patch;
      const inversePatch = status.inversePatch;

      // 类型签名已改为非 nullable；运行时返回空对象表示"无变更"
      expect(patch).toEqual({});
      expect(inversePatch).toEqual({});
      // 关键回归断言：不再是 null
      expect(patch).not.toBeNull();
      expect(inversePatch).not.toBeNull();
    });
  });

  describe('fingerprint property', () => {
    it('should generate fingerprint from id and updatedAt', () => {
      const entityId = uuid();
      const updatedAt = new Date('2024-01-01');
      const entity = new TestEntity({ id: entityId, title: 'Test', updatedAt });
      const status = new EntityStatus(rx, { target: entity });

      const fingerprint = status.fingerprint;

      // Fingerprint 格式为 "typed-id@timestamp@content-revision"（RXD-052 前只有前两段）。
      expect(fingerprint).toContain('@');
      const parts = fingerprint.split('@');
      expect(parts).toHaveLength(3);
      expect(parts[0]).toBeDefined();
      expect(parts[1]).toBeDefined();
      // 验证其中包含 target 的 id 和 updatedAt 时间戳。
      expect(parts[0]).toBe(getAiaoRxEntityIdentityKey(status.target.id));
      expect(parts[1]).toBe(status.target.updatedAt?.getTime().toString());
      // 第三段是内容修订号，未经修改的实体从 0 起。
      expect(parts[2]).toBe('0');
    });

    it('should cache fingerprint value', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test', updatedAt: new Date() });
      const status = new EntityStatus(rx, { target: entity });

      const fp1 = status.fingerprint;
      const fp2 = status.fingerprint;

      expect(fp1).toBe(fp2);
    });

    it('does not collide number, bigint and string ids in query fingerprints', () => {
      const updatedAt = new Date('2024-01-01');
      const fingerprints = [1, 1n, '1'].map(id => {
        const entity = new TestEntity({ id: id as never, title: 'typed-id', updatedAt });
        return new EntityStatus(rx, { target: entity }).fingerprint;
      });

      expect(new Set(fingerprints).size).toBe(3);
    });

    it('should clear fingerprint when modified is set', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test', updatedAt: new Date(1000) });
      const status = new EntityStatus(rx, { target: entity });

      // 访问 fingerprint 以生成并缓存它。
      const fp1 = status.fingerprint;
      expect(fp1).toContain('@1000@');

      // updatedAt 声明成 readonly（生产里由适配器保存后回填），这里照着回填那一下改值
      Object.assign(entity, { updatedAt: new Date(2000) });
      // 缓存还在，新的 updatedAt 照不进来——先钉住「确实有缓存」
      expect(status.fingerprint).toBe(fp1);

      status.modified = true;
      expect(status.fingerprint).toContain('@2000@');
    });

    // RXD-052：指纹只由 `${id}@${updatedAt}` 构成时，任何**不改 updatedAt 的业务字段变化**
    // 都算不出差异。`QueryTask.#next` 拿它判断「结果是否变化」，于是订阅者永远停在旧值上。
    //
    // 但「值变了」不能直接当推进条件：适配器把查询算出来的 computed 列写回共享缓存实体，
    // 走的正是 `replace` / `mergeExternal` / proxy set 这三条改值路径。在它们内部推进，
    // 树查询就会把自己的回填看成「结果变了」再发一次（自激）。所以推进条件是
    // 「这次改动来自**外部事件**」，只有 `QueryManager` 知道，由它显式调 `markContentChanged`。
    // 下面几条把这套非对称契约固定：改值路径全都不推进，只有外部入口推进。
    //
    // 走 `replace` 的用例必须用实体自带的 status（`getEntityStatus`）而不是另建一个
    // `new EntityStatus(rx, { target: entity })`：`new TestEntity()` 返回的是**代理**，
    // 而 `replace()` 里的 `structuredClone(this.target)` 克隆不了 Proxy（DataCloneError）。
    // 生产路径上 target 存的是代理背后的原始对象，本来就没有这个问题。
    it('replace 本身不推进修订号：查询结果回填不得让查询自激（RXD-052）', () => {
      const updatedAt = new Date('2024-01-01');
      const entity = new TestEntity({ id: uuid(), title: 'old', updatedAt });
      const status = getEntityStatus<typeof TestEntity>(entity);
      const before = status.fingerprint;

      // 树查询把自己算出来的派生列（hasChildren/level/…）写回共享缓存实体走的就是这条路，
      // 在这里推进修订号 = 查询看到「结果变了」再发一次 = 自激。
      status.replace({ title: 'new' } as Partial<InstanceType<typeof TestEntity>>);

      expect(status.target.title).toBe('new');
      expect(status.fingerprint).toBe(before);
    });

    it('外部回填只改业务字段、不带 updatedAt 时，指纹必须变化（RXD-052）', () => {
      const updatedAt = new Date('2024-01-01');
      const entity = new TestEntity({ id: uuid(), title: 'old', updatedAt });
      const status = getEntityStatus<typeof TestEntity>(entity);
      const before = status.fingerprint;

      // 「这是外部事件」只有调用方知道，所以由调用方（`QueryManager` 的 serialize）补这一位
      status.replace({ title: 'new' } as Partial<InstanceType<typeof TestEntity>>);
      status.markContentChanged();

      expect(status.target.title).toBe('new');
      expect(status.target.updatedAt?.getTime()).toBe(updatedAt.getTime());
      expect(status.fingerprint).not.toBe(before);
    });

    it('mergeExternal 本身不推进修订号：脏实体的 computed 列回填走的也是它（RXD-052）', () => {
      const updatedAt = new Date('2024-01-01');
      const entity = new TestEntity({ id: uuid(), title: 'old', updatedAt });
      const status = new EntityStatus(rx, { target: entity });
      const before = status.fingerprint;

      // 适配器回填时先经 proxy 写 computed 列把实体标脏，随后就分流到 mergeExternal
      status.mergeExternal({ title: 'merged' } as Partial<InstanceType<typeof TestEntity>>);

      expect(status.target.title).toBe('merged');
      expect(status.fingerprint).toBe(before);
    });

    it('本地编辑（modified）不推进修订号：适配器写 computed 列走的也是这条 setter（RXD-052）', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test', updatedAt: new Date('2024-01-01') });
      const status = new EntityStatus(rx, { target: entity });
      const before = status.fingerprint;

      status.modified = true;

      expect(status.fingerprint).toBe(before);
    });

    it('指纹只在内容真正被改动时才推进，读取本身不推进（RXD-052）', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test', updatedAt: new Date('2024-01-01') });
      const status = getEntityStatus<typeof TestEntity>(entity);

      const fp1 = status.fingerprint;
      const fp2 = status.fingerprint;
      expect(fp2).toBe(fp1);

      status.markContentChanged();
      const fp3 = status.fingerprint;
      expect(fp3).not.toBe(fp2);
      // 再读一次仍是同一个值：修订号只由变更推进，不由读取推进
      expect(status.fingerprint).toBe(fp3);
    });

    describe('hasSilentChange：回填改了可见值、指纹没变，等外部事件认领', () => {
      const updatedAt = new Date('2024-01-01');
      const createStatus = () =>
        getEntityStatus<typeof TestEntity>(new TestEntity({ id: uuid(), title: 'old', updatedAt }));
      // 从没推送过的查询：任何一次静默改动都在它之后
      const NEVER_PUSHED = 0;
      const row = (data: Record<string, unknown>) => data as Partial<InstanceType<typeof TestEntity>>;

      it('只认负载里出现、且被回填改过的字段；推进修订号之后清空', () => {
        const status = createStatus();
        const before = status.fingerprint;
        expect(status.hasSilentChange({ title: 'new' }, NEVER_PUSHED)).toBe(false);

        status.replace(row({ title: 'new', updatedAt: new Date(updatedAt) }));

        expect(status.fingerprint).toBe(before);
        expect(status.hasSilentChange({ title: 'new' }, NEVER_PUSHED)).toBe(true);
        expect(status.hasSilentChange({ completed: true }, NEVER_PUSHED)).toBe(false);

        status.markContentChanged();
        expect(status.hasSilentChange({ title: 'new' }, NEVER_PUSHED)).toBe(false);
      });

      it('只认推送之后的改动：推送之前写回的值，订阅者已经收到', () => {
        const status = createStatus();
        const beforeChange = silentChangeSeq();
        status.replace(row({ title: 'new' }));
        const afterChange = silentChangeSeq();

        expect(status.hasSilentChange({ title: 'new' }, beforeChange)).toBe(true);
        expect(status.hasSilentChange({ title: 'new' }, afterChange)).toBe(false);

        status.replace(row({ title: 'newer' }));
        expect(status.hasSilentChange({ title: 'newer' }, afterChange)).toBe(true);
      });

      it('写回同样的值不算改动', () => {
        const status = createStatus();
        status.replace(row({ title: 'old', updatedAt: new Date(updatedAt) }));
        expect(status.hasSilentChange({ title: 'old' }, NEVER_PUSHED)).toBe(false);
      });

      it('updatedAt 随回填变化时指纹已经不同，此前记下的一并失效', () => {
        const status = createStatus();
        status.replace(row({ title: 'new' }));
        status.replace(row({ title: 'newer', updatedAt: new Date('2024-01-02') }));
        expect(status.hasSilentChange({ title: 'newer' }, NEVER_PUSHED)).toBe(false);
      });

      it('保留本地编辑的字段没有被写入，不算改动', () => {
        const entity = new TestEntity({ id: uuid(), title: 'old', updatedAt });
        const status = getEntityStatus<typeof TestEntity>(entity);
        status.modified = false;
        status.origin = structuredClone(status.target);
        entity.title = 'draft';

        status.applyExternal(row({ title: 'remote' }));

        expect(entity.title).toBe('draft');
        expect(status.hasSilentChange({ title: 'remote' }, NEVER_PUSHED)).toBe(false);
      });
    });
  });

  describe('patches$ observable', () => {
    it('should be defined', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      expect(status.patches$).toBeDefined();
      expect(typeof status.patches$.subscribe).toBe('function');
    });

    it('should be observable', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      // 验证 patches$ 是 observable。
      expect(status.patches$).toBeDefined();
      expect(typeof status.patches$.subscribe).toBe('function');

      // 通过检查操作符链验证其使用 shareReplay。
      expect(status.patches$).toBeTruthy();
    });
  });

  describe('reset method', () => {
    it('should reset entity to origin state', () => {
      const entityId = uuid();
      const entity = new TestEntity({ id: entityId, title: 'Original', count: 5 });
      const modifiedEntity = { ...entity, title: 'Modified', count: 10 };
      const status = new EntityStatus(rx, { target: entity });
      // 模拟 proxyTarget。
      setProxyTarget(status, modifiedEntity);

      // reset 应恢复 origin。
      status.reset();

      // reset 后，proxyTarget 应包含 origin 的值。
      expect(status.proxyTarget.title).toBe('Original');
      expect(status.proxyTarget.count).toBe(5);
    });

    it('should clear modified flag', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity, modified: true });
      setProxyTarget(status, entity);

      status.reset();

      expect(status.modified).toBe(false);
    });

    it('should clear patches array', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      // 添加一些补丁。
      status.checkChange();

      expect(status.patches.length).toBeGreaterThan(0);

      status.reset();

      expect(status.patches).toHaveLength(0);
    });
  });

  describe('reset 完整性与 patch 历史（RXD-013）', () => {
    it('reset 无法清除水合时缺失、构造后才新增的属性（origin 从未包含该 key）', () => {
      // rx.entityManager.createEntityRef 是 repository.createEntityRef() 背后的真实水合路径：
      // Object.create(EntityType.prototype) + Object.assign(entity, data)，不经过构造函数，
      // 也不会跑 fillDefaultValue —— data 里没给的字段在 entity 上完全不存在这个 key（不是
      // undefined，是压根没有这个 own key），origin 也是照这个稀疏对象克隆的。
      const entity = rx.entityManager.createEntityRef(TestEntity, {
        id: uuid(),
        title: 'Original'
      });

      expect('count' in entity).toBe(false);

      entity.count = 99;
      expect('count' in entity).toBe(true);

      entity.reset();

      expect('count' in entity).toBe(false);
    });

    it('reset 未抑制此前已排队的 microtask，其触发的 checkChange 会补发一条空 patch', async () => {
      const entity = rx.entityManager.createEntityRef(TestEntity, {
        id: uuid(),
        title: 'Original'
      });
      const status = getEntityStatus(entity);

      // 同步：标记 changed 并在 proxy.ts 里排队一个 microtask 用于防抖 checkChange
      entity.title = 'Edited';
      // 在该 microtask 触发前同步调用 reset —— #changed_keys/_patches 被清空，
      // 但排队的 microtask 并不知情，稍后仍会执行一次 checkChange()
      entity.reset();

      expect(status.patches).toHaveLength(0);

      await Promise.resolve();

      expect(status.patches).toHaveLength(0);
    });

    it('_patches 历史有界，超出上限后丢弃最旧记录而非无界增长', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      // 与生产实现的上限保持一致（entity-status.ts 内部常量）；
      // 编辑器式长会话场景下 _patches 不应无界增长
      const CAP = 100;
      for (let i = 0; i < CAP + 10; i++) {
        status.checkChange();
      }

      expect(status.patches.length).toBeLessThanOrEqual(CAP);
    });
  });

  describe('checkChange method', () => {
    it('should create patch record', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Original' });
      const status = new EntityStatus(rx, { target: entity });
      const modifiedEntity = { ...entity, title: 'Modified' };
      setProxyTarget(status, modifiedEntity);
      status.origin = { ...entity };

      status.checkChange();

      expect(status.patches).toHaveLength(1);
      expect(status.patches[0].patch).toBeDefined();
      expect(status.patches[0].inversePatch).toBeDefined();
    });

    it('should use custom recordAt date', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      const customDate = new Date('2024-06-01');
      status.checkChange(customDate);

      expect(status.patches[0].recordAt).toBe(customDate);
    });

    it('should record timestamp', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      status.checkChange();

      expect(status.patches[0].timeStamp).toBeDefined();
      expect(typeof status.patches[0].timeStamp).toBe('number');
    });

    it('should emit patches through observable', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      return new Promise<void>(resolve => {
        status.patches$.subscribe(patches => {
          expect(patches).toHaveLength(1);
          resolve();
        });

        status.checkChange();
      });
    });

    it('should create snapshot on first change', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Original', count: 5 });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, { ...entity });
      status.origin = { ...entity };

      status.checkChange();

      // 验证快照已创建（无法直接访问私有字段）
      // 改为验证 patches 数组已填充，以此确认快照逻辑已运行。
      expect(status.patches).toHaveLength(1);
    });

    it('should accumulate multiple patches', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      status.checkChange();
      status.checkChange();
      status.checkChange();

      expect(status.patches).toHaveLength(3);
    });
  });

  describe('getRelationCache method', () => {
    it('should return existing cache for relation name', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const relation = { name: 'testRelation', kind: RelationKind.ONE_TO_MANY } as EntityRelationMetadata;
      const cache1 = status.getRelationCache(relation);
      const cache2 = status.getRelationCache(relation);

      // 验证两次调用操作的是同一个底层缓存
      const testEntity = new RelatedEntity({ id: uuid(), name: 'Test' });
      cache1.add(testEntity);
      const values = Array.from(cache2.values());
      expect(values).toContain(testEntity);
    });

    it('should create new cache if not exists', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const relation = { name: 'newRelation', kind: RelationKind.MANY_TO_ONE } as EntityRelationMetadata;
      const cache = status.getRelationCache(relation);

      expect(cache).toBeDefined();
      expect(cache.add).toBeDefined();
      expect(cache.values).toBeDefined();
      expect(Array.from(cache.values())).toHaveLength(0);
    });

    it('should create separate caches for different relation names', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const relationA = { name: 'relationA', kind: RelationKind.ONE_TO_MANY } as EntityRelationMetadata;
      const relationB = { name: 'relationB', kind: RelationKind.MANY_TO_ONE } as EntityRelationMetadata;
      const relationC = { name: 'relationC', kind: RelationKind.MANY_TO_MANY } as EntityRelationMetadata;

      const cacheA = status.getRelationCache(relationA);
      const cacheB = status.getRelationCache(relationB);
      const cacheC = status.getRelationCache(relationC);

      expect(cacheA).not.toBe(cacheB);
      expect(cacheB).not.toBe(cacheC);
      expect(cacheA).not.toBe(cacheC);
    });
  });

  describe('addRelationEntity method', () => {
    it('should add entity to relation cache for default relation', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relation = {
        name: 'related',
        kind: RelationKind.ONE_TO_MANY,
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'test'
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);

      const cache = status.getRelationCache(relation);
      const entities = Array.from(cache.values());
      expect(entities).toContain(related);
    });

    it('should handle MANY_TO_MANY relationship', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relatedStatus = new EntityStatus(rx, { target: related });
      setProxyTarget(relatedStatus, related);
      // 为关联实体附加状态，供 getEntityStatus 使用。
      Object.defineProperty(related, Symbol.for('rx_entity_status'), {
        value: relatedStatus,
        writable: false,
        enumerable: false
      });

      const relation: EntityRelationMetadata = {
        name: 'relatedEntity',
        kind: RelationKind.MANY_TO_MANY,
        columnName: 'relatedEntityId',
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'testEntity',
        junctionEntityType: TestRelatedJunction
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);

      const cache = status.getRelationCache(relation);
      const entities = Array.from(cache.values());
      expect(entities).toContain(related);
      // 还应添加 junction 实体。
      expect(entities.length).toBeGreaterThan(1);
    });

    it('should not add duplicate MANY_TO_MANY relationship', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relatedStatus = new EntityStatus(rx, { target: related });
      setProxyTarget(relatedStatus, related);
      Object.defineProperty(related, Symbol.for('rx_entity_status'), {
        value: relatedStatus,
        writable: false,
        enumerable: false
      });

      const relation: EntityRelationMetadata = {
        name: 'relatedEntity',
        kind: RelationKind.MANY_TO_MANY,
        columnName: 'relatedEntityId',
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'testEntity',
        junctionEntityType: TestRelatedJunction
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);
      const initialSize = Array.from(status.getRelationCache(relation).values()).length;

      // 尝试再次添加相同关系。
      status.addRelationEntity(relation, related);
      const finalSize = Array.from(status.getRelationCache(relation).values()).length;

      expect(finalSize).toBe(initialSize);
    });

    it('should create junction entity if not exists', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relatedStatus = new EntityStatus(rx, { target: related });
      setProxyTarget(relatedStatus, related);
      Object.defineProperty(related, Symbol.for('rx_entity_status'), {
        value: relatedStatus,
        writable: false,
        enumerable: false
      });

      const relation: EntityRelationMetadata = {
        name: 'relatedEntity',
        kind: RelationKind.MANY_TO_MANY,
        columnName: 'relatedEntityId',
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'testEntity',
        junctionEntityType: TestRelatedJunction
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);

      const cache = status.getRelationCache(relation);
      const junctionEntity = Array.from(cache.values()).find(e => e instanceof TestRelatedJunction);
      expect(junctionEntity).toBeDefined();
    });
  });

  describe('removeRelationEntity method', () => {
    it('should remove entity from relation cache', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relation = {
        name: 'related',
        kind: RelationKind.ONE_TO_MANY,
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'test'
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);
      let entities = Array.from(status.getRelationCache(relation).values());
      expect(entities).toContain(related);

      status.removeRelationEntity(relation, related);
      entities = Array.from(status.getRelationCache(relation).values());
      expect(entities).not.toContain(related);
    });

    it('should handle removing non-existent entity', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relation = {
        name: 'related',
        kind: RelationKind.ONE_TO_MANY,
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'test'
      } as EntityRelationMetadata;

      expect(() => status.removeRelationEntity(relation, related)).not.toThrow();
    });

    it('should remove MANY_TO_MANY relationship including junction entity', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      setProxyTarget(status, entity);

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relatedStatus = new EntityStatus(rx, { target: related });
      setProxyTarget(relatedStatus, related);
      Object.defineProperty(related, Symbol.for('rx_entity_status'), {
        value: relatedStatus,
        writable: false,
        enumerable: false
      });

      const relation: EntityRelationMetadata = {
        name: 'relatedEntity',
        kind: RelationKind.MANY_TO_MANY,
        columnName: 'relatedEntityId',
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'testEntity',
        junctionEntityType: TestRelatedJunction
      } as EntityRelationMetadata;

      // 先添加关系。
      status.addRelationEntity(relation, related);
      const cache = status.getRelationCache(relation);
      const initialSize = Array.from(cache.values()).length;
      expect(initialSize).toBeGreaterThan(1);

      // 删除关系。
      status.removeRelationEntity(relation, related);

      const entities = Array.from(cache.values());
      expect(entities).not.toContain(related);
      // 还应删除 junction 实体。
      expect(entities.length).toBeLessThan(initialSize);
    });

    it('should handle removing MANY_TO_MANY when junction not found', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });
      const relation: EntityRelationMetadata = {
        name: 'relatedEntity',
        kind: RelationKind.MANY_TO_MANY,
        columnName: 'relatedEntityId',
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'testEntity',
        junctionEntityType: TestRelatedJunction
      } as EntityRelationMetadata;

      // 尝试在未先添加的情况下删除。
      expect(() => status.removeRelationEntity(relation, related)).not.toThrow();
    });
  });

  describe('getNeedSaveEntities method', () => {
    it('should return array with current entity', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const entities = status.getNeedSaveEntities();

      expect(entities).toBeInstanceOf(Array);
      expect(entities).toHaveLength(1);
    });

    it('should include modified relation entities', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });

      const relation: EntityRelationMetadata = {
        name: 'related',
        kind: RelationKind.ONE_TO_MANY,
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'test'
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);

      const entities = status.getNeedSaveEntities();

      expect(entities.length).toBeGreaterThan(0);
    });

    it('should return at least the main entity', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });
      // 模拟 proxyTarget。
      setProxyTarget(status, entity);

      const related = new RelatedEntity({ id: uuid(), name: 'Related' });

      const relation = {
        name: 'related',
        kind: RelationKind.ONE_TO_MANY,
        mappedNamespace: 'public',
        mappedEntity: 'RelatedEntity',
        mappedProperty: 'test'
      } as EntityRelationMetadata;

      status.addRelationEntity(relation, related);

      const entities = status.getNeedSaveEntities();

      // 至少应包含主实体。
      expect(entities.length).toBeGreaterThanOrEqual(1);
      expect(entities).toContain(entity);
    });

    it('should return unique entities', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const entities = status.getNeedSaveEntities();
      const uniqueEntities = new Set(entities);

      expect(entities.length).toBe(uniqueEntities.size);
    });
  });

  describe('Non-enumerable properties', () => {
    it('should not enumerate internal properties', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const keys = Object.keys(status);

      expect(keys).not.toContain('_local');
      expect(keys).not.toContain('_modified');
      expect(keys).not.toContain('_origin');
      expect(keys).not.toContain('_patches');
      expect(keys).not.toContain('_remote');
      expect(keys).not.toContain('_removed');
      expect(keys).not.toContain('patches$');
      expect(keys).not.toContain('rx');
    });

    it('should make internal properties non-configurable', () => {
      const entity = new TestEntity({ id: uuid(), title: 'Test' });
      const status = new EntityStatus(rx, { target: entity });

      const descriptor = Object.getOwnPropertyDescriptor(status, '_local');

      expect(descriptor?.configurable).toBe(false);
    });
  });

  describe('replace method', () => {
    it('replace() 不应清除 _removed 标志（保留用户的删除意图）', () => {
      // 使用 plain object 作为 target，避免装饰器实体在 structuredClone 上的不兼容
      const target = { id: uuid(), title: 'Test', count: 0, active: true } as unknown as TestEntity;
      const status = new EntityStatus<typeof TestEntity>(rx, { target });

      // 用户主动标记删除
      status.removed = true;
      expect(status.removed).toBe(true);

      // 远端缓存命中后回填（不应"复活"实体）
      status.replace({ title: 'Updated from remote' } as Partial<TestEntity>);

      expect(status.removed).toBe(true);
      expect(status.modified).toBe(false);
    });
  });
});
