import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { ENTITY_STATIC_TYPES, type EntityType, UUID } from '../../entity/entity.interface.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import { AiaoRxMissingPrimaryAdapterError, AiaoRxMixedPrimaryAdapterError } from '../../entity/primary-adapter.js';
import { AiaoRxGrantSnapshot } from '../../grants/grant-snapshot.js';
import { Repository } from '../../repository/Repository.js';
import type { AiaoRxMutationsMap, IAiaoRxAdapter } from '../../rx-adapter.js';
import {
  ENTITY_LOCAL_NEW_EVENT,
  type EntityLocalNewEvent,
  TransactionBeginEvent,
  TransactionCommitEvent,
  TransactionRollbackEvent
} from '../../rx-events.js';
import { getEntityStatus, uuid } from '../../rx-utils.js';
import type { TransactionExecutor } from '../../transaction/transaction-executor.interface.js';
import { collectGarbageUntil } from '../fixtures/gc.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';

// 用于测试的模拟适配器。
type ManagedEntity = InstanceType<EntityType>;

const mockAdapter = {
  name: 'sqlite',
  create: async (entity: ManagedEntity) => {
    const status = getEntityStatus(entity);
    status.local = true;
    status.modified = false;
    return entity;
  },
  createMany: async (entities: ManagedEntity[]) => {
    entities.forEach(entity => {
      const status = getEntityStatus(entity);
      status.local = true;
      status.modified = false;
    });
    return entities;
  },
  update: async (entity: ManagedEntity) => {
    const status = getEntityStatus(entity);
    status.modified = false;
    return entity;
  },
  updateMany: async (entities: ManagedEntity[]) => {
    entities.forEach(entity => {
      const status = getEntityStatus(entity);
      status.modified = false;
    });
    return entities;
  },
  remove: async (entity: ManagedEntity) => {
    const status = getEntityStatus(entity);
    status.removed = true;
    status.local = false;
    return entity;
  },
  removeMany: async (entities: ManagedEntity[]) => {
    entities.forEach(entity => {
      const status = getEntityStatus(entity);
      status.removed = true;
      status.local = false;
    });
    return entities;
  },
  find: async () => [],
  count: async () => 0,
  saveMany: async (entities: ManagedEntity[]) => {
    entities.forEach(entity => {
      const status = getEntityStatus(entity);
      if (!status.local) {
        status.local = true;
      }
      status.modified = false;
    });
    return entities;
  },
  mutations: async (options: AiaoRxMutationsMap) => {
    const results: ManagedEntity[] = [];
    if (options.create) {
      for (const [, entities] of options.create) {
        const created = await mockAdapter.createMany(Array.from(entities));
        results.push(...created);
      }
    }
    if (options.update) {
      for (const [, entities] of options.update) {
        const updated = await mockAdapter.updateMany(Array.from(entities));
        results.push(...updated);
      }
    }
    if (options.remove) {
      for (const [, entities] of options.remove) {
        const removed = await mockAdapter.removeMany(Array.from(entities));
        results.push(...removed);
      }
    }
    return results;
  },
  disconnect: async () => undefined,
  getRepository: () => mockAdapter
};

const { trackAiaoRx, trackSharedAiaoRx } = registerAiaoRxTeardown();

describe('EntityManager', () => {
  @Entity({
    name: 'Todo',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'completed', type: PropertyType.boolean, default: false }
    ]
  })
  class Todo extends EntityBase {
    static [ENTITY_STATIC_TYPES]: { idType: UUID };
    title!: string;
    completed!: boolean;
  }

  // 主键由调用方指定、没有默认值的实体（与 AiaoRxBranch 同形）。
  // Todo 继承 EntityBase，id 在构造期就有 uuid 默认值，盖不住「构造后才有身份」这条路径。
  @Entity({
    name: 'Tag',
    properties: [
      { name: 'id', type: PropertyType.string, primary: true },
      { name: 'label', type: PropertyType.string }
    ]
  })
  class Tag {
    static [ENTITY_STATIC_TYPES]: { idType: string };
    id!: string;
    label!: string;
  }

  let rx: AiaoRx;
  beforeAll(async () => {
    rx = trackSharedAiaoRx(
      new AiaoRx({
        dbName: 'Todo',
        entities: [Todo, Tag],
        sync: {
          local: {
            adapter: 'sqlite'
          },
          type: SyncType.None
        }
      })
    );

    // 注册模拟适配器。
    rx.adapter('sqlite', () => mockAdapter as unknown as IAiaoRxAdapter);
    rx.init();
  });

  it('同一 tick 内 new 出来的实体立刻可被 createEntityRef 命中（不产生第二个实例）', () => {
    const id = uuid();
    const created = rx.entityManager.instantiate(Todo, { id, title: 'first' });

    // 关键在「不 await」：从前 PROXY 工厂把 addEntityCache 塞进 nextMicroTask，
    // 于是这一行在缓存里什么都读不到，转而造出**第二个** Todo 并把它写进缓存 ——
    // 调用方手上那个 `created` 从此成了孤儿，两个对象各自持有同一 id 的不同状态，
    // 对其中一个的编辑另一个永远看不见。
    const referenced = rx.entityManager.createEntityRef(Todo, { id, title: 'second' });

    expect(referenced).toBe(created);
    expect(rx.entityManager.getEntityRef(Todo, id)).toBe(created);

    rx.entityManager.removeEntityCache(created);
  });

  // 主键无默认值时，构造那一刻实体还没有身份。从前 PROXY 工厂照样按 `entity.id` 登记，
  // 于是它落进 `undefined` 这个所有无主键实体共用的槽，之后 `branch.id = 'main'` 也不会补登记 ——
  // 缓存里永远查不到它。`create_branch` / `resolve_current_branch` 正是这个写法：
  // 调用方拿到的引用从此是孤儿，后续 hydrate 只会另造一个实例去更新，
  // 于是 `switchBranch()` 之后调用方手上那个 branch 的 `activated` 永远停在 false（RXD-070）。
  it('构造后才赋主键的实体，赋值时补登记身份缓存', () => {
    const tag = rx.entityManager.instantiate(Tag);

    // 没有身份就不该占槽：`undefined` 槽被占住时，任何 id 缺失的稀疏水合都会命中一个随机实体
    expect(rx.entityManager.getEntityRef(Tag, undefined as unknown as string)).toBeUndefined();

    tag.id = 'tag_01';

    expect(rx.entityManager.getEntityRef(Tag, 'tag_01')).toBe(tag);
    // 水合走的就是这条路：命中同一个引用，而不是另造一个实例
    expect(rx.entityManager.createEntityRef(Tag, { id: 'tag_01', label: 'hydrated' })).toBe(tag);
    expect(tag.label).toBe('hydrated');

    rx.entityManager.removeEntityCache(tag);
  });

  it('主键改名后身份缓存跟着搬家，旧槽不留下指向新 id 的引用', () => {
    const tag = rx.entityManager.instantiate(Tag, { id: 'tag_before' });
    expect(rx.entityManager.getEntityRef(Tag, 'tag_before')).toBe(tag);

    tag.id = 'tag_after';

    expect(rx.entityManager.getEntityRef(Tag, 'tag_after')).toBe(tag);
    // 不清旧槽的话，`tag_before` 会查出一个 id 已经是 `tag_after` 的实体
    expect(rx.entityManager.getEntityRef(Tag, 'tag_before')).toBeUndefined();

    rx.entityManager.removeEntityCache(tag);
  });

  it('实体创建事件仍然延后到微任务，不在构造函数里同步派发', async () => {
    const seen: string[] = [];
    const listener = () => seen.push('event');
    rx.addEventListener(ENTITY_LOCAL_NEW_EVENT, listener);

    const id = uuid();
    rx.entityManager.instantiate(Todo, { id, title: 'deferred' });

    // 缓存是同步进去的，事件不是：监听器若在构造过程中就被叫醒，
    // 拿到的是一个还没完成初始化的实例
    expect(rx.entityManager.getEntityRef(Todo, id)).toBeDefined();
    expect(seen).toEqual([]);

    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual(['event']);

    rx.removeEventListener(ENTITY_LOCAL_NEW_EVENT, listener);
    rx.entityManager.removeEntityCache(rx.entityManager.getEntityRef(Todo, id)!);
  });

  it('NEW 的微任务执行后仍受事件事务上下文约束，COMMIT 后才交给监听器', async () => {
    const id = uuid();
    const transactionId = uuid();
    const seen: string[] = [];
    const delivered = Promise.withResolvers<void>();
    const listener = (event: EntityLocalNewEvent) => {
      if (!event.entities.some(entity => entity.id === id)) return;
      seen.push(id);
      delivered.resolve();
    };
    rx.addEventListener(ENTITY_LOCAL_NEW_EVENT, listener);
    rx.dispatchEvent(new TransactionBeginEvent(transactionId));
    try {
      rx.entityManager.instantiate(Todo, { id, title: 'queued-new' });
      await Promise.resolve();
      expect(seen).toEqual([]);

      rx.dispatchEvent(new TransactionCommitEvent(transactionId));
      await delivered.promise;
      expect(seen).toEqual([id]);
    } finally {
      rx.dispatchEvent(new TransactionRollbackEvent(transactionId));
      rx.removeEventListener(ENTITY_LOCAL_NEW_EVENT, listener);
      rx.entityManager.removeEntityCache(rx.entityManager.getEntityRef(Todo, id)!);
    }
  });

  it('操作实体缓存', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'todo',
      id: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
    });
    expect(todo).toBeInstanceOf(Todo);
    const todo2 = rx.entityManager.getEntityRef(Todo, todo.id);
    expect(todo).toEqual(todo2);
    const has = rx.entityManager.hasEntityRef(Todo, todo.id);
    expect(has).toEqual(true);
    rx.entityManager.removeEntityCache(todo2);
    const has2 = rx.entityManager.hasEntityRef(Todo, todo.id);
    expect(has2).toEqual(false);
  });

  it('getRepository', async () => {
    const todoRepo = rx.entityManager.getRepository(Todo);
    expect(todoRepo).toBeInstanceOf(Repository);
  });

  it('getRepository Err', async () => {
    class Todo2 {}
    try {
      rx.entityManager.getRepository(Todo2);
    } catch (error) {
      expect(error).toBeInstanceOf(AiaoRxError);
    }
  });

  it('cleanAllCache 应清空所有缓存', () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'test',
      id: uuid()
    });
    expect(rx.entityManager.hasEntityRef(Todo, todo.id)).toBe(true);

    rx.entityManager.cleanAllCache();

    expect(rx.entityManager.hasEntityRef(Todo, todo.id)).toBe(false);
  });

  it('createEntityRef 应创建新实体引用', () => {
    const id = uuid();
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'New Todo',
      id,
      completed: false
    });

    expect(todo).toBeInstanceOf(Todo);
    expect(todo.title).toBe('New Todo');
    expect(todo.completed).toBe(false);
    expect(rx.entityManager.hasEntityRef(Todo, id)).toBe(true);
  });

  it('createEntityRef 应更新已存在的实体', () => {
    const id = uuid();
    const todo1 = rx.entityManager.createEntityRef(Todo, {
      title: 'Original',
      id
    });

    const todo2 = rx.entityManager.createEntityRef(Todo, {
      title: 'Updated',
      id
    });

    expect(todo1).toBe(todo2); // 应该是同一个实例
    expect(todo1.title).toBe('Updated');
  });

  it('createEntityRef 更新缓存实体时不应误标记为 modified', () => {
    const id = uuid();
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Original',
      id
    });

    const status = getEntityStatus(todo);
    status.modified = false;

    rx.entityManager.createEntityRef(Todo, {
      title: 'Synced',
      id
    });

    expect(todo.title).toBe('Synced');
    expect(status.modified).toBe(false);
    expect(status.patch).toEqual({});
    expect(status.patches).toEqual([]);
    expect(status.origin.title).toBe('Synced');
  });

  it('addEntityCache 应添加实体到缓存', () => {
    const id = uuid();
    rx.entityManager.createEntityRef(Todo, {
      id,
      title: 'Test'
    });

    expect(rx.entityManager.hasEntityRef(Todo, id)).toBe(true);
  });

  it('save 应为新实体调用 create', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Save Test',
      id: uuid()
    });

    const status = getEntityStatus(todo);
    expect(status.local).toBe(false);

    await rx.entityManager.save(todo);

    // save 方法成功执行
    expect(todo.title).toBe('Save Test');
  });

  it('create 应创建新实体', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Create Test',
      id: uuid()
    });

    await rx.entityManager.create(todo);

    const status = getEntityStatus(todo);
    expect(status.local).toBe(true);
    expect(status.modified).toBe(false);
  });

  it('update 应更新已修改的实体', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Original Title',
      id: uuid()
    });

    await rx.entityManager.create(todo);

    // 修改实体
    todo.title = 'Updated Title';
    const status = getEntityStatus(todo);
    expect(status.modified).toBe(true);

    await rx.entityManager.update(todo);

    expect(status.modified).toBe(false);
  });

  it('update 不应更新未修改的实体', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Unchanged',
      id: uuid()
    });

    await rx.entityManager.create(todo);

    const status = getEntityStatus(todo);
    status.modified = false;

    const result = await rx.entityManager.update(todo);

    expect(result).toBe(todo);
  });

  it('update 对改回原值的实体应 no-op（空 patch 不产生 UPDATE）', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Keep',
      id: uuid()
    });

    await rx.entityManager.create(todo);

    // 改后又改回原值：modified 标记为 true，但 patch 为空
    todo.title = 'Changed';
    todo.title = 'Keep';
    const status = getEntityStatus(todo);
    expect(status.modified).toBe(true);
    expect(status.patch).toEqual({});

    const result = await rx.entityManager.update(todo);

    expect(result).toBe(todo);
    // adapter.update 未被调用时，mock 不会重置 modified 标记
    expect(status.modified).toBe(true);
  });

  it('reset 应重置已修改的实体', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'Original',
      id: uuid()
    });

    await rx.entityManager.create(todo);

    todo.title = 'Modified';
    const status = getEntityStatus(todo);
    expect(status.modified).toBe(true);

    await rx.entityManager.reset(todo);

    expect(status.modified).toBe(false);
    expect(todo.title).toBe('Original');
  });

  it('remove 应删除实体', async () => {
    const todo = rx.entityManager.createEntityRef(Todo, {
      title: 'To Delete',
      id: uuid()
    });

    await rx.entityManager.create(todo);

    await rx.entityManager.remove(todo);

    const status = getEntityStatus(todo);
    expect(status.removed).toBe(true);
  });

  it('saveMany 应批量保存实体', async () => {
    const todo1 = rx.entityManager.createEntityRef(Todo, {
      title: 'Todo 1',
      id: uuid()
    });

    const todo2 = rx.entityManager.createEntityRef(Todo, {
      title: 'Todo 2',
      id: uuid()
    });

    const status1 = getEntityStatus(todo1);
    const status2 = getEntityStatus(todo2);
    expect(status1.local).toBe(false);
    expect(status2.local).toBe(false);

    await rx.entityManager.saveMany([todo1, todo2]);

    // saveMany 成功执行
    expect(todo1.title).toBe('Todo 1');
    expect(todo2.title).toBe('Todo 2');
  });

  // RXD-055：单条 save 走 sync-aware 的 Repository.primary$，批量入口却硬等 localAdapter$。
  // remote-only 配置下该流永不发射，`firstValueFrom` 永久挂起——调用方拿到一个永远
  // 不 settle 的 Promise。修完之后两个入口共用同一个主适配器选择器。
  describe('批量与单条共用主适配器选择器（RXD-055）', () => {
    /** 记录自己收到过哪些批量写入的替身；local / remote 各建一个才分得清写去了哪边 */
    const createRecordingAdapter = (name: string) => {
      const seen: AiaoRxMutationsMap[] = [];
      const adapter = {
        ...mockAdapter,
        name,
        mutations: async (options: AiaoRxMutationsMap) => {
          seen.push(options);
          return mockAdapter.mutations(options);
        }
      };
      adapter.getRepository = () => adapter;
      return { adapter, seen };
    };

    it('remote-only 配置下批量入口写到 remote 适配器，与单条 save 同一去向', async () => {
      const remote = createRecordingAdapter('supabase');
      const remoteOnly = trackAiaoRx(
        new AiaoRx({
          dbName: 'RemoteOnlyBatch',
          entities: [Todo],
          // 类型上合法的 remote-only：`Remote` 变体的 `local` 是可选的
          sync: { remote: { adapter: 'supabase' }, type: SyncType.None }
        })
      );
      remoteOnly.adapter('supabase', () => remote.adapter as unknown as IAiaoRxAdapter);
      remoteOnly.init();

      const todo = remoteOnly.entityManager.createEntityRef(Todo, { title: 'x', id: uuid() });
      todo.title = 'dirty'; // 只有 modified 的实体才会进批量集合
      await remoteOnly.entityManager.saveMany([todo]);

      expect(remote.seen).toHaveLength(1);
      expect(getEntityStatus(todo).local).toBe(true);
    });

    it('实体自带的 remote-only sync 覆盖数据库级 local 配置', async () => {
      @Entity({
        name: 'RemoteNote',
        properties: [{ name: 'title', type: PropertyType.string }],
        sync: { type: SyncType.None, remote: { adapter: 'supabase' } }
      })
      class RemoteNote extends EntityBase {
        static [ENTITY_STATIC_TYPES]: { idType: UUID };
        title!: string;
      }

      const local = createRecordingAdapter('sqlite');
      const remote = createRecordingAdapter('supabase');
      const mixed = trackAiaoRx(
        new AiaoRx({
          dbName: 'PerEntitySync',
          entities: [Todo, RemoteNote],
          sync: { local: { adapter: 'sqlite' }, remote: { adapter: 'supabase' }, type: SyncType.Full }
        })
      );
      mixed.adapter('sqlite', () => local.adapter as unknown as IAiaoRxAdapter);
      mixed.adapter('supabase', () => remote.adapter as unknown as IAiaoRxAdapter);
      mixed.init();

      const note = mixed.entityManager.createEntityRef(RemoteNote, { title: 'n', id: uuid() });
      note.title = 'dirty';
      await mixed.entityManager.saveMany([note]);

      expect(remote.seen).toHaveLength(1);
      expect(local.seen).toHaveLength(0);
    });

    // 一次 mutations 是一个原子事务，跨适配器无法原子。宁可抛错也不能悄悄拆成两半写。
    it('一批里的实体主端不一致时抛错', async () => {
      @Entity({
        name: 'RemoteMemo',
        properties: [{ name: 'title', type: PropertyType.string }],
        sync: { type: SyncType.None, remote: { adapter: 'supabase' } }
      })
      class RemoteMemo extends EntityBase {
        static [ENTITY_STATIC_TYPES]: { idType: UUID };
        title!: string;
      }

      const local = createRecordingAdapter('sqlite');
      const remote = createRecordingAdapter('supabase');
      const mixed = trackAiaoRx(
        new AiaoRx({
          dbName: 'MixedPrimaryBatch',
          entities: [Todo, RemoteMemo],
          sync: { local: { adapter: 'sqlite' }, remote: { adapter: 'supabase' }, type: SyncType.Full }
        })
      );
      mixed.adapter('sqlite', () => local.adapter as unknown as IAiaoRxAdapter);
      mixed.adapter('supabase', () => remote.adapter as unknown as IAiaoRxAdapter);
      mixed.init();

      const todo = mixed.entityManager.createEntityRef(Todo, { title: 't', id: uuid() });
      const memo = mixed.entityManager.createEntityRef(RemoteMemo, { title: 'm', id: uuid() });
      todo.title = 'dirty';
      memo.title = 'dirty';

      await expect(mixed.entityManager.saveMany([todo, memo])).rejects.toThrow(AiaoRxMixedPrimaryAdapterError);
      // 抛错前不能写出去任何一半
      expect(local.seen).toHaveLength(0);
      expect(remote.seen).toHaveLength(0);
    });

    it('两端都没配适配器时立即抛错，而不是挂在永不发射的流上', async () => {
      @Entity({ name: 'OrphanDoc', properties: [{ name: 'title', type: PropertyType.string }] })
      class OrphanDoc extends EntityBase {
        static [ENTITY_STATIC_TYPES]: { idType: UUID };
        title!: string;
      }

      const orphan = trackAiaoRx(
        new AiaoRx({
          dbName: 'NoAdapterBatch',
          entities: [OrphanDoc],
          sync: { type: SyncType.None } as never
        })
      );
      orphan.schemaManager.init();
      orphan.entityManager.init();

      const doc = orphan.entityManager.createEntityRef(OrphanDoc, { title: 'x', id: uuid() });
      doc.title = 'dirty';
      await expect(orphan.entityManager.saveMany([doc])).rejects.toThrow(AiaoRxMissingPrimaryAdapterError);
    });

    it('空批次不需要任何适配器', async () => {
      const orphan = trackAiaoRx(
        new AiaoRx({
          dbName: 'EmptyBatch',
          entities: [Todo],
          sync: { type: SyncType.None } as never
        })
      );
      orphan.schemaManager.init();
      orphan.entityManager.init();

      await expect(orphan.entityManager.saveMany([])).resolves.toEqual([]);
    });
  });

  describe('门面仓储的批量写钩子（writeMutations）', () => {
    const log: string[] = [];
    let afterWrite: () => void = () => undefined;

    class GuardedRepository<T extends EntityType> extends Repository<T> {
      override async writeMutations<M extends EntityType>(
        _executor: TransactionExecutor,
        mutations: AiaoRxMutationsMap<M>,
        next: () => Promise<InstanceType<M>[]>
      ): Promise<InstanceType<M>[]> {
        log.push(`hook:before:${[...mutations.create.values()].reduce((count, set) => count + set.size, 0)}`);
        const saved = await next();
        log.push('hook:after');
        afterWrite();
        return saved;
      }
    }

    @Entity({
      name: 'GuardedNote',
      repository: 'GuardedRepository',
      properties: [{ name: 'title', type: PropertyType.string }]
    })
    class GuardedNote extends EntityBase {
      static [ENTITY_STATIC_TYPES]: { idType: UUID };
      title!: string;
    }

    @Entity({
      name: 'RuleGuardedNote',
      access: { scope: { property: 'title' } },
      permissions: { create: { requires: 'edit' } }
    })
    class RuleGuardedNote extends GuardedNote {}

    /** 带事务的替身：记下批量写入走的是 adapter.mutations 还是事务内的 executor.mutations */
    const createGuardedDb = (dbName: string): AiaoRx => {
      const executor = {
        getRepository: () => mockAdapter,
        mutations: async (options: AiaoRxMutationsMap) => {
          log.push('executor.mutations');
          return mockAdapter.mutations(options);
        }
      };
      const adapter = {
        ...mockAdapter,
        mutations: async (options: AiaoRxMutationsMap) => {
          log.push('adapter.mutations');
          return mockAdapter.mutations(options);
        },
        transaction: async <R>(work: (value: typeof executor) => Promise<R>): Promise<R> => {
          log.push('begin');
          try {
            const result = await work(executor);
            log.push('commit');
            return result;
          } catch (error) {
            log.push('rollback');
            throw error;
          }
        }
      };
      adapter.getRepository = () => adapter;
      const db = trackAiaoRx(
        new AiaoRx({
          dbName,
          entities: [Todo, GuardedNote, RuleGuardedNote],
          sync: { local: { adapter: 'sqlite' }, type: SyncType.None }
        })
      );
      db.repository('GuardedRepository', { class: GuardedRepository });
      db.adapter('sqlite', () => adapter as unknown as IAiaoRxAdapter);
      db.init();
      return db;
    };

    const dirtyNote = (db: AiaoRx): GuardedNote => {
      const note = db.entityManager.createEntityRef(GuardedNote, { title: 'n', id: uuid() });
      note.title = 'dirty';
      return note;
    };

    beforeEach(() => {
      log.length = 0;
      afterWrite = () => undefined;
    });

    it('批内有门面实现钩子：同一事务里由钩子包住 executor.mutations，不走 adapter.mutations', async () => {
      const db = createGuardedDb('GuardedBatch');

      await db.entityManager.saveMany([dirtyNote(db)]);

      expect(log).toEqual(['begin', 'hook:before:1', 'executor.mutations', 'hook:after', 'commit']);
    });

    it('成员权限通过后仍在同一事务调用门面批量写钩子', async () => {
      const db = createGuardedDb('RuleGuardedBatch');
      const snapshot = AiaoRxGrantSnapshot.known([{ scope: 'dirty', permissions: ['edit'] }], 'app', new Date(0));
      Object.defineProperty(db.grants, 'snapshot', { get: () => snapshot });
      const note = db.entityManager.createEntityRef(RuleGuardedNote, { title: 'n', id: uuid() });
      note.title = 'dirty';

      await db.entityManager.saveMany([note]);

      expect(log).toEqual(['begin', 'hook:before:1', 'executor.mutations', 'hook:after', 'commit']);
    });

    it('钩子在写入之后拒绝：整批随事务回滚，调用方拿到钩子的错误', async () => {
      const db = createGuardedDb('GuardedBatchRejected');
      afterWrite = () => {
        throw new AiaoRxError('批量校验拒绝');
      };

      await expect(db.entityManager.saveMany([dirtyNote(db)])).rejects.toThrow('批量校验拒绝');

      expect(log).toEqual(['begin', 'hook:before:1', 'executor.mutations', 'hook:after', 'rollback']);
    });

    it('混合批次只调用实现了钩子的门面一次，整批仍是一次 executor.mutations', async () => {
      const db = createGuardedDb('GuardedBatchMixed');
      const todo = db.entityManager.createEntityRef(Todo, { title: 't', id: uuid() });
      todo.title = 'dirty';

      await db.entityManager.saveMany([todo, dirtyNote(db)]);

      expect(log).toEqual(['begin', 'hook:before:2', 'executor.mutations', 'hook:after', 'commit']);
    });

    it('批内没有门面实现钩子时照旧走 adapter.mutations，不额外开事务', async () => {
      const db = createGuardedDb('GuardedBatchPlain');
      const todo = db.entityManager.createEntityRef(Todo, { title: 't', id: uuid() });
      todo.title = 'dirty';

      await db.entityManager.saveMany([todo]);

      expect(log).toEqual(['adapter.mutations']);
    });
  });

  it('removeMany 应批量删除实体', async () => {
    const todo1 = rx.entityManager.createEntityRef(Todo, {
      title: 'Delete 1',
      id: uuid()
    });

    const todo2 = rx.entityManager.createEntityRef(Todo, {
      title: 'Delete 2',
      id: uuid()
    });

    await rx.entityManager.create(todo1);
    await rx.entityManager.create(todo2);

    await rx.entityManager.removeMany([todo1, todo2]);

    const status1 = getEntityStatus(todo1);
    const status2 = getEntityStatus(todo2);
    expect(status1.removed).toBe(true);
    expect(status2.removed).toBe(true);
  });

  // RXD-011：身份缓存曾是无界强引用 Map，进过缓存的实体到进程结束都不会被回收，
  // 长生命周期应用（列表反复翻页、长期在线的编辑器）内存只增不减。
  describe('身份缓存回收（RXD-011）', () => {
    /** 建一个用完即弃的实体，只把 id 交出来——调用方拿不到强引用 */
    const createUnreferenced = (title: string) => {
      const id = uuid();
      rx.entityManager.createEntityRef(Todo, { title, id });
      return id;
    };

    it('没人再引用的实体会被回收，缓存不再返回它', async () => {
      const id = createUnreferenced('garbage');
      expect(rx.entityManager.hasEntityRef(Todo, id)).toBe(true);

      expect(await collectGarbageUntil(() => rx.entityManager.hasEntityRef(Todo, id) === false)).toBe(true);
      expect(rx.entityManager.getEntityRef(Todo, id)).toBeUndefined();
    });

    // 这条守卫的是「删除时直接驱逐」这个错误解法：驱逐会让已订阅的 UI 读不到
    // removed=true，删除态在界面上表现为「这行凭空消失了」而不是「已删除」。
    it('订阅者还持有引用时，被删除的实体依旧读得到 removed=true', async () => {
      const todo = rx.entityManager.createEntityRef(Todo, { title: 'kept', id: uuid() });
      await rx.entityManager.create(todo);
      await rx.entityManager.removeMany([todo]);

      // 反过来断言：完整跑一次 GC 也回收不掉，因为 `todo` 还被这个作用域强引用着。
      // 反向断言只给 1 次：重试只对「还没来得及回收」有意义，强引用再跑多少次也不会变，
      // 白等的每一次都是一次全量 GC（跑完整个 suite 时够慢到把用例拖超时）。
      expect(await collectGarbageUntil(() => rx.entityManager.getEntityRef(Todo, todo.id) === undefined, 1)).toBe(
        false
      );
      expect(rx.entityManager.getEntityRef(Todo, todo.id)).toBe(todo);
      expect(getEntityStatus(todo).removed).toBe(true);
    });

    // 回收掉的是「实例」，不是「身份」：同 id 再来一次必须拿到一个干净的新实例，
    // 而不是复活一个 removed=true 的僵尸。
    it('实体被回收后同 id 重建，拿到的是全新实例', async () => {
      const id = createUnreferenced('first');
      expect(await collectGarbageUntil(() => rx.entityManager.hasEntityRef(Todo, id) === false)).toBe(true);

      const rebuilt = rx.entityManager.createEntityRef(Todo, { title: 'second', id });
      expect(rebuilt.title).toBe('second');
      expect(getEntityStatus(rebuilt).removed).toBe(false);
      expect(rx.entityManager.getEntityRef(Todo, id)).toBe(rebuilt);
    });
  });
});
