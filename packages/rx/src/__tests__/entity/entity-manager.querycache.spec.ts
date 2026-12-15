/**
 * US-020 阶段 A —— 批量入口（`EntityManager.mutations` / `saveMany` / `removeMany`）的 QueryCache 去向。
 *
 * 断言全部经 **`EntityManager`** 而不是直接调 `primary-adapter.ts` 的纯函数：
 * 病灶 1 的形态就是「判定函数是对的，生产入口没接上」，只测纯函数无法证伪（AC#10）。
 */
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxMixedVersionedCacheTransactionError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { ENTITY_STATIC_TYPES, type EntityType, UUID } from '../../entity/entity.interface.js';
import { PropertyType, RelationKind, SyncType } from '../../entity/metadata-options.interface.js';
import { AiaoRxMixedPrimaryAdapterError } from '../../entity/primary-adapter.js';
import type { SyncOptions } from '../../entity/sync-options.interface.js';
import type {
  QueryCacheEngineFactory,
  QueryCachePrimary,
  QueryCacheSession
} from '../../repository/query-cache-engine.interface.js';
import { Repository } from '../../repository/Repository.js';
import type { IAiaoRxAdapter, RepositoryConstructor } from '../../rx-adapter.js';
import { getEntityMetadata, uuid } from '../../rx-utils.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';

@Entity({
  name: 'CachedProduct',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'supabase' }
  }
})
class CachedProduct extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

@Entity({
  name: 'VersionedTodo',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: {
    type: SyncType.Full,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'supabase' }
  }
})
class VersionedTodo extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

/**
 * 声明自己撑不住 QueryCache 的替身仓储。
 *
 * @remarks
 * 这里不用 `TreeRepository`：US-025 阶段 E 起树在 `@aiao/rx-plugin-tree`，核心测试
 * 不该为了造一条违规去装一个插件。被测的本来就不是「树」，而是**核心**把
 * {@link IRepositoryConfig.unsupportedSyncTypes} 的声明在 `init()` 期翻成违规这条链路——
 * 谁声明的限制对这条链路没有区别，随便哪个注册过的仓储都能把它跑满。
 */
const RESTRICTED_REPOSITORY = 'RestrictedRepository';
const RESTRICTED_REASON = '该仓储的查询要递归本地表，而缓存只覆盖查过的 where 命中的行。';

/** 违规实体 + QueryCache：实体级 sync 就写死了 QueryCache */
@Entity({
  name: 'CachedMenu',
  repository: RESTRICTED_REPOSITORY,
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'supabase' }
  }
})
class CachedMenu extends EntityBase {}

/** 不写 sync 的违规实体：生效的是数据库级配置 */
@Entity({
  name: 'PlainMenu',
  repository: RESTRICTED_REPOSITORY,
  properties: [{ name: 'title', type: PropertyType.string }]
})
class PlainMenu extends EntityBase {}

@Entity({
  name: 'RemoteOnlyNote',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: { type: SyncType.None, remote: { adapter: 'supabase' } }
})
class RemoteOnlyNote extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

type AnyEntity = { id: string };

const createLocalAdapter = () => {
  const rows: AnyEntity[] = [];
  const adapter = {
    name: 'sqlite',
    mutations: vi.fn(async () => []),
    // 本地行仓储：QueryCache 的读出口（D8），批量写路径不应经过它的 create/update/remove
    create: vi.fn(async (entity: AnyEntity) => entity),
    update: vi.fn(async (entity: AnyEntity) => entity),
    remove: vi.fn(async (entity: AnyEntity) => entity),
    find: vi.fn(async () => rows),
    // QueryCacheLocalAdapter 的三个必需 duck
    getMetadataByIds: vi.fn(() => of(new Map<string, string>())),
    upsertMany: vi.fn((_entityName: string, data: AnyEntity[]) => {
      rows.push(...data);
      return of(undefined);
    }),
    deleteByIds: vi.fn(() => of(undefined)),
    disconnect: vi.fn(async () => undefined),
    getRepository: () => adapter
  };
  return adapter;
};

const createRemoteAdapter = () => {
  const adapter = {
    name: 'supabase',
    mutations: vi.fn(async () => []),
    create: vi.fn((_entityName: string, data: AnyEntity) => of(data)),
    update: vi.fn((_entityName: string, id: string, patch: Partial<AnyEntity>) => of({ ...patch, id })),
    delete: vi.fn(() => of(undefined)),
    fetchMetadata: vi.fn(() => of([])),
    findByIds: vi.fn(() => of([])),
    disconnect: vi.fn(async () => undefined),
    getRepository: () => adapter
  };
  return adapter;
};

/** `create` 收敛：新实体必须先进 identity cache 再被标脏，否则不会进批量集合 */
const dirtyEntity = <T extends { title: string }>(entity: T): T => {
  entity.title = 'dirty';
  return entity;
};

/** 把替身仓储登记进门面轴，`@Entity({ repository: RESTRICTED_REPOSITORY })` 才解析得到 */
const registerRestrictedRepository = (rx: AiaoRx): void => {
  rx.repository(RESTRICTED_REPOSITORY, {
    class: Repository as RepositoryConstructor,
    unsupportedSyncTypes: { [SyncType.QueryCache]: RESTRICTED_REASON }
  });
};

const createDatabase = (dbName: string, entities: ConstructorParameters<typeof AiaoRx>[0]['entities']) => {
  const local = createLocalAdapter();
  const remote = createRemoteAdapter();
  const rx = trackAiaoRx(
    new AiaoRx({
      dbName,
      entities,
      sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'supabase' } }
    })
  );
  rx.adapter('sqlite', () => local as unknown as IAiaoRxAdapter);
  rx.adapter('supabase', () => remote as unknown as IAiaoRxAdapter);
  registerRestrictedRepository(rx);
  rx.init();
  return { rx, local, remote };
};

const { trackAiaoRx } = registerAiaoRxTeardown();

describe('US-020 阶段 A：批量入口的 QueryCache 去向', () => {
  let ctx: ReturnType<typeof createDatabase>;

  beforeEach(() => {
    ctx = createDatabase('QueryCacheBatch', [CachedProduct, VersionedTodo, RemoteOnlyNote]);
  });

  // AC#6：两种写语义不可调和，入口拒绝，不得写出去一半
  it('AC#6 QueryCache 与 Full/Filter 同批时抛 AiaoRxMixedVersionedCacheTransactionError', async () => {
    const product = dirtyEntity(ctx.rx.entityManager.createEntityRef(CachedProduct, { title: 'p', id: uuid() }));
    const todo = dirtyEntity(ctx.rx.entityManager.createEntityRef(VersionedTodo, { title: 't', id: uuid() }));

    await expect(ctx.rx.entityManager.saveMany([product, todo])).rejects.toThrow(
      AiaoRxMixedVersionedCacheTransactionError
    );
    expect(ctx.local.mutations).not.toHaveBeenCalled();
    expect(ctx.remote.mutations).not.toHaveBeenCalled();
    expect(ctx.remote.create).not.toHaveBeenCalled();
  });

  // AC#6：错误码由 US-306 FR-046 指定，跨故事复用，不得改名
  it('AC#6 错误码是 US-306 FR-046 指定的 mixed_versioned_cache_transaction', async () => {
    const product = dirtyEntity(ctx.rx.entityManager.createEntityRef(CachedProduct, { title: 'p', id: uuid() }));
    const todo = dirtyEntity(ctx.rx.entityManager.createEntityRef(VersionedTodo, { title: 't', id: uuid() }));

    const error = await ctx.rx.entityManager.saveMany([product, todo]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AiaoRxMixedVersionedCacheTransactionError);
    expect((error as AiaoRxMixedVersionedCacheTransactionError).code).toBe('mixed_versioned_cache_transaction');
    expect((error as AiaoRxMixedVersionedCacheTransactionError).cacheEntities).toEqual(['CachedProduct']);
    expect((error as AiaoRxMixedVersionedCacheTransactionError).versionedEntities).toEqual(['VersionedTodo']);
  });

  // AC#5：主端不一致仍是既有错误，本故事不放宽，也不被新预检抢走
  it('AC#5 local-primary 与 remote-only 同批仍抛 AiaoRxMixedPrimaryAdapterError', async () => {
    const todo = dirtyEntity(ctx.rx.entityManager.createEntityRef(VersionedTodo, { title: 't', id: uuid() }));
    const note = dirtyEntity(ctx.rx.entityManager.createEntityRef(RemoteOnlyNote, { title: 'n', id: uuid() }));

    await expect(ctx.rx.entityManager.saveMany([todo, note])).rejects.toThrow(AiaoRxMixedPrimaryAdapterError);
  });

  // AC#3：纯 Full 批次照旧走 adapter.mutations（一次事务写 local changelog），新预检不得改道
  it('AC#3 纯 Full 批次仍走 local adapter.mutations', async () => {
    const one = dirtyEntity(ctx.rx.entityManager.createEntityRef(VersionedTodo, { title: 'a', id: uuid() }));
    const two = dirtyEntity(ctx.rx.entityManager.createEntityRef(VersionedTodo, { title: 'b', id: uuid() }));

    await ctx.rx.entityManager.saveMany([one, two]);

    expect(ctx.local.mutations).toHaveBeenCalledTimes(1);
    // remote-then-local 的三个出口一个都不该亮
    expect(ctx.remote.create).not.toHaveBeenCalled();
    expect(ctx.local.upsertMany).not.toHaveBeenCalled();
  });

  // AC#3：Full 的批量删除同样留在 mutations 事务里
  it('AC#3 纯 Full 批量删除仍走 local adapter.mutations', async () => {
    const one = ctx.rx.entityManager.createEntityRef(VersionedTodo, { title: 'a', id: uuid() }, { local: true });

    await ctx.rx.entityManager.removeMany([one]);

    expect(ctx.local.mutations).toHaveBeenCalledTimes(1);
    expect(ctx.remote.delete).not.toHaveBeenCalled();
    expect(ctx.local.deleteByIds).not.toHaveBeenCalled();
  });

  // AC#8 + D12：纯元数据就能判定的组合，在配置期拒绝，不拖到首次调用
  it('AC#8 受限仓储 + QueryCache 在 init() 即 fail-fast', () => {
    expect(() => createDatabase('RestrictedQueryCache', [CachedMenu])).toThrow(/QueryCache/);
  });

  // AC#8：违规来自数据库级 sync 时同样在配置期拒绝——实体不写 sync 就继承它
  it('AC#8 数据库级 QueryCache 撞上受限仓储也在 init() 拒绝', () => {
    const local = createLocalAdapter();
    const remote = createRemoteAdapter();
    const rx = trackAiaoRx(
      new AiaoRx({
        dbName: 'RestrictedQueryCacheDatabaseLevel',
        entities: [PlainMenu],
        sync: { type: SyncType.QueryCache, local: { adapter: 'sqlite' }, remote: { adapter: 'supabase' } }
      })
    );
    rx.adapter('sqlite', () => local as unknown as IAiaoRxAdapter);
    rx.adapter('supabase', () => remote as unknown as IAiaoRxAdapter);
    registerRestrictedRepository(rx);

    expect(() => rx.init()).toThrow(/QueryCache/);
  });

  // AC#8：一条违规则一条都不绑定，不提供半套「受限仓储 + 缓存」
  it('AC#8 违规时同批其他实体也不绑定', () => {
    expect(() => createDatabase('RestrictedQueryCacheMixed', [CachedProduct, CachedMenu])).toThrow(/QueryCache/);
  });
});

@Entity({
  name: 'CachedLabel',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'items', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'CachedLabeledItem', mappedProperty: 'labels' }
  ]
})
class CachedLabel extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

@Entity({
  name: 'CachedLabeledItem',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'labels', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'CachedLabel', mappedProperty: 'items' }]
})
class CachedLabeledItem extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

/**
 * QueryCache 引擎替身：主仓库只记下交给它的实体。
 *
 * @remarks
 * 真引擎在 `@aiao/rx-plugin-querycache`，核心包不能 devDepend 它；这里只要证明写落到了主仓库、且只落一次。
 */
const createRecordingEngine = (created: unknown[]): QueryCacheEngineFactory => ({
  createSession: <T extends EntityType>(): QueryCacheSession<T> => ({
    createPrimary: () =>
      ({
        create: (entity: InstanceType<T>) => {
          created.push(entity);
          return Promise.resolve(entity);
        },
        invalidateInflight: () => undefined
      }) as unknown as QueryCachePrimary<T>,
    clear: () => undefined
  })
});

// 分支深度评审 minor：库级 QueryCache 时中间表也是 QueryCache。中间表的 create() 转进批量写，QueryCache 批次
// 又逐条回调 create()，无限递归到栈溢出；QueryCache 批次改为逐条直接走仓库（主仓库由引擎提供）
describe('多对多中间表走 QueryCache', () => {
  it('中间表的 create() 逐条走 QueryCache 的主仓库，不再绕回 create() 递归到栈溢出', async () => {
    const local = createLocalAdapter();
    const remote = createRemoteAdapter();
    const rx = trackAiaoRx(
      new AiaoRx({
        dbName: 'QueryCacheJunction',
        entities: [CachedLabel, CachedLabeledItem],
        sync: { type: SyncType.QueryCache, local: { adapter: 'sqlite' }, remote: { adapter: 'supabase' } }
      })
    );
    rx.adapter('sqlite', () => local as unknown as IAiaoRxAdapter);
    rx.adapter('supabase', () => remote as unknown as IAiaoRxAdapter);
    const created: unknown[] = [];
    rx.queryCacheEngine(createRecordingEngine(created));
    rx.queryCacheOutbox({ pendingWriteIds: () => Promise.resolve(new Set<string>()) });
    rx.init();
    const relation = getEntityMetadata(CachedLabel).relationMap.get('items');
    if (relation?.kind !== RelationKind.MANY_TO_MANY) throw new Error('CachedLabel.items 不是多对多');
    const Junction = relation.junctionEntityType as unknown as new (data: object) => EntityBase;
    const junction = new Junction({ id: uuid(), itemsId: uuid(), labelsId: uuid() });

    await expect(rx.entityManager.create(junction)).resolves.toBe(junction);

    expect(created).toEqual([junction]);
    expect(local.mutations).not.toHaveBeenCalled();
    expect(remote.mutations).not.toHaveBeenCalled();
  });
});

/**
 * US-021 —— QueryCache 生效但库级 sync 没注册适配器时，配置期就得拒绝。
 *
 * 断言全部走 `rx.init()` 而不是直接调 `validateEntityMetadata()`：这条故事修的正是
 * 「实体写对了、库级配漏了」这条从配置到查询的链路，只测纯函数证不了它接在生产入口上。
 */
describe('US-021：QueryCache 缺库级适配器在 init() fail-fast', () => {
  // `sync` 在 `AiaoRxOptions` 上必填。允许这里省略是为了断言「整个 sync 缺席」这一支：
  // JS 调用方或从旧配置反序列化出来的对象都能走到，`init()` 会当场拒绝（见最后一条用例）。
  // 断言这一支必须绕过类型，故显式 cast。
  const initWith = (dbName: string, sync?: SyncOptions) => {
    const rx = trackAiaoRx(new AiaoRx({ dbName, entities: [CachedProduct], sync: sync as SyncOptions }));
    rx.adapter('sqlite', () => createLocalAdapter() as unknown as IAiaoRxAdapter);
    rx.adapter('supabase', () => createRemoteAdapter() as unknown as IAiaoRxAdapter);
    return () => rx.init();
  };

  it('AC#1 库级 sync 缺 remote 时 init() 抛错，不进入任何查询', () => {
    expect(initWith('QueryCacheNoRemote', { type: SyncType.None, local: { adapter: 'sqlite' } })).toThrow(
      /missingQueryCacheAdapter/
    );
  });

  it('AC#1 消息点名实体与缺失的一侧', () => {
    expect(initWith('QueryCacheNoRemoteMessage', { type: SyncType.None, local: { adapter: 'sqlite' } })).toThrow(
      /CachedProduct[\s\S]*remote/
    );
  });

  it('AC#2 缺 local 时同样拒绝', () => {
    expect(initWith('QueryCacheNoLocal', { type: SyncType.None, remote: { adapter: 'supabase' } })).toThrow(
      /missingQueryCacheAdapter/
    );
  });

  // D3：不写这句，读者会回去反复确认他已经写对了的实体装饰器。
  // 这里给的是「sync 在、但两侧都没配」——实体级 adapter 名齐全也不顶用。
  it('AC#3 消息点破实体级 adapter 名不参与注册', () => {
    expect(initWith('QueryCacheNoSides', { type: SyncType.None })).toThrow(/AiaoRx\.init\(\)[\s\S]*库级/);
  });

  // 整个 sync 缺席不再被静默当成 `{}`：那样要么在 isLocalAdapter 里炸个看不懂的
  // TypeError，要么造出一个没有任何适配器的空实例。
  it('AC#6 整个 sync 缺席时 init() 直接拒绝并点名 sync', () => {
    expect(initWith('QueryCacheNoSync')).toThrow(/配置缺少库级 sync/);
  });

  it('AC#4 库级两侧齐全时 init() 正常通过', () => {
    expect(
      initWith('QueryCacheBothSides', {
        type: SyncType.Full,
        local: { adapter: 'sqlite' },
        remote: { adapter: 'supabase' }
      })
    ).not.toThrow();
  });

  it('AC#5 非 QueryCache 实体在同一份缺失配置下不被误伤', () => {
    const rx = trackAiaoRx(
      new AiaoRx({
        dbName: 'RemoteOnlyUnaffected',
        entities: [RemoteOnlyNote],
        sync: { type: SyncType.None, remote: { adapter: 'supabase' } }
      })
    );
    rx.adapter('supabase', () => createRemoteAdapter() as unknown as IAiaoRxAdapter);
    expect(() => rx.init()).not.toThrow();
  });

  // AC#6：撞见第一条就抛会让人修一轮跑一轮
  it('AC#6 多个实体同时违规时一次性列出', () => {
    const rx = trackAiaoRx(
      new AiaoRx({
        dbName: 'QueryCacheMultipleViolations',
        entities: [CachedProduct, CachedMenu],
        sync: { type: SyncType.None, local: { adapter: 'sqlite' } }
      })
    );
    rx.adapter('sqlite', () => createLocalAdapter() as unknown as IAiaoRxAdapter);
    registerRestrictedRepository(rx);

    let message = '';
    try {
      rx.init();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('CachedProduct');
    expect(message).toContain('CachedMenu');
    // CachedMenu 挂在受限仓储上：两条规则各报一条，加上 CachedProduct 共 3 项
    expect(message).toContain('（3 项）');
    expect(message.indexOf('CachedMenu')).toBeLessThan(message.indexOf('CachedProduct'));
  });
});
