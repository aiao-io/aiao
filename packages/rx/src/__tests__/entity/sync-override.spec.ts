/**
 * US-026 —— 实例级实体同步覆盖（核心侧）。
 *
 * 断言尽量经生产入口（`AiaoRx` 构造 / `init()` / `connect()` / `EntityManager` 批量写 / 仓储），
 * 不只测解析器纯函数：本故事要防的正是「解析器是对的，某个消费者还在回读 `metadata.sync`」。
 */
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError, AiaoRxMissingPluginError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { ENTITY_STATIC_TYPES, type EntityType, type UUID } from '../../entity/entity.interface.js';
import { PropertyType, RelationKind, SyncType, type SyncOptions } from '../../entity/metadata-options.interface.js';
import { AiaoRxMixedPrimaryAdapterError } from '../../entity/primary-adapter.js';
import {
  AiaoRxSyncOverrideError,
  assertNoSystemEntityOverride,
  type EntitySyncOverride
} from '../../entity/sync-override.js';
import { Repository } from '../../repository/Repository.js';
import type { IAiaoRxAdapter, RepositoryConstructor } from '../../rx-adapter.js';
import { getEntityMetadata, uuid } from '../../rx-utils.js';
import type { AiaoRxOptions } from '../../rx.interface.js';
import {
  createEntitySyncResolver,
  isEntitySyncResolver,
  toEntitySyncResolver
} from '../../sync-contract/entity-sync-resolver.js';
import { getSyncConfig, getSyncType } from '../../sync-contract/sync-type-utils.js';
import { AiaoRxChange } from '../../system/change.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';
import { createMockAdapter } from '../fixtures/test-db-setup.js';

const QUERY_CACHE_SYNC: SyncOptions = {
  type: SyncType.QueryCache,
  local: { adapter: 'sqlite' },
  remote: { adapter: 'http' }
};
const LOCAL_ONLY: SyncOptions = { type: SyncType.None, local: { adapter: 'sqlite' } };

/** 前端声明：QueryCache，local + remote 都写死 */
@Entity({
  name: 'Recipe',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: QUERY_CACHE_SYNC
})
class Recipe extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

/** 对照实体：不写 sync，继承数据库默认配置 */
@Entity({
  name: 'Plain',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class Plain extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

/** 声明为 remote-only 的实体：批量写的主端判定要按覆盖后的配置走 */
@Entity({
  name: 'RemoteNote',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: { type: SyncType.None, remote: { adapter: 'http' } }
})
class RemoteNote extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

/** 两个 namespace 下同名的实体：按类引用区分，名字相同不是同一个目标 */
@Entity({ name: 'Item', namespace: 'alpha', properties: [{ name: 'title', type: PropertyType.string }] })
class AlphaItem extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

@Entity({ name: 'Item', namespace: 'beta', properties: [{ name: 'title', type: PropertyType.string }] })
class BetaItem extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
}

const RESTRICTED_REPOSITORY = 'SyncOverrideRestrictedRepository';

/** 声明撑不住 QueryCache 的仓储上的实体：原声明是纯本地 */
@Entity({
  name: 'Menu',
  repository: RESTRICTED_REPOSITORY,
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: LOCAL_ONLY
})
class Menu extends EntityBase {}

/** 同一个受限仓储上、原声明就是 QueryCache 的实体 */
@Entity({
  name: 'CachedMenu',
  repository: RESTRICTED_REPOSITORY,
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: QUERY_CACHE_SYNC
})
class CachedMenu extends EntityBase {}

type Row = { id: string };

/** 记录批量写去向的最小适配器替身 */
const createRecordingAdapter = (name: string) => {
  const adapter = {
    name,
    mutations: vi.fn(async () => []),
    find: vi.fn(async (): Promise<Row[]> => []),
    create: vi.fn(async (entity: Row) => entity),
    update: vi.fn(async (entity: Row) => entity),
    remove: vi.fn(async (entity: Row) => entity),
    disconnect: vi.fn(async () => undefined),
    getMetadataByIds: vi.fn(() => of(new Map<string, string>())),
    upsertMany: vi.fn(() => of(undefined)),
    deleteByIds: vi.fn(() => of(undefined)),
    getRepository: (): unknown => adapter
  };
  return adapter;
};

const registerRestrictedRepository = (rx: AiaoRx): void => {
  rx.repository(RESTRICTED_REPOSITORY, {
    class: Repository as RepositoryConstructor,
    unsupportedSyncTypes: { [SyncType.QueryCache]: '递归查询只能跑在完整的本地表上' }
  });
};

/** 标脏：只有 modified 的实体才会进批量集合 */
const dirty = <T extends { title: string }>(entity: T): T => {
  entity.title = 'dirty';
  return entity;
};

const { trackAiaoRx } = registerAiaoRxTeardown();

/** 服务端形态：数据库只有本地 sqlite，Recipe 被覆盖成纯本地 */
const serverOptions = (dbName: string, overrides: AiaoRxOptions['syncOverrides']): AiaoRxOptions => ({
  dbName,
  entities: [Recipe, Plain],
  sync: LOCAL_ONLY,
  syncOverrides: overrides
});

const catchError = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected to throw');
};

describe('US-026 实例级实体同步覆盖', () => {
  describe('AC#1 QueryCache 实体被覆盖成纯本地', () => {
    it('init() 不再要求原声明里的 remote 适配器', () => {
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-local-init', [{ entity: Recipe, sync: LOCAL_ONLY }])));
      rx.adapter('sqlite', createMockAdapter);

      expect(() => rx.init()).not.toThrow();
    });

    it('对照：不覆盖时同一组配置在 init() 就被原声明的 QueryCache 拦下', () => {
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-local-control', undefined)));
      rx.adapter('sqlite', createMockAdapter);

      expect(() => rx.init()).toThrow(/QueryCache/);
    });

    it('connect() 不要求 QueryCache 插件，仓储走本地且不认识 remote', async () => {
      const rx = trackAiaoRx(
        new AiaoRx(serverOptions('override-local-connect', [{ entity: Recipe, sync: LOCAL_ONLY }]))
      );
      rx.adapter('sqlite', createMockAdapter);

      await expect(rx.connect('sqlite')).resolves.toBeDefined();
      const repository = rx.entityManager.getRepository(Recipe);
      expect(repository.sync).toEqual(LOCAL_ONLY);
      expect(rx.entitySync.resolveType(Recipe)).toBe('local');
    });

    it('批量写落到本地适配器', async () => {
      const local = createRecordingAdapter('sqlite');
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-local-batch', [{ entity: Recipe, sync: LOCAL_ONLY }])));
      rx.adapter('sqlite', () => local as unknown as IAiaoRxAdapter);
      rx.init();

      await rx.entityManager.saveMany([dirty(rx.entityManager.createEntityRef(Recipe, { title: 'r', id: uuid() }))]);

      expect(local.mutations).toHaveBeenCalledTimes(1);
      expect(local.upsertMany).not.toHaveBeenCalled();
    });
  });

  describe('AC#2 无覆盖时行为不变', () => {
    const databaseSync: SyncOptions = {
      type: SyncType.None,
      local: { adapter: 'sqlite' },
      remote: { adapter: 'http' }
    };

    it.each([
      ['省略', undefined],
      ['空列表', []]
    ])('%s：解析结果与既有 getSyncConfig / getSyncType 逐字相同', (_label, overrides) => {
      const rx = trackAiaoRx(
        new AiaoRx({
          dbName: `override-none-${String(overrides)}`,
          entities: [Recipe, Plain],
          sync: databaseSync,
          syncOverrides: overrides
        })
      );

      for (const EntityClass of [Recipe, Plain] as EntityType[]) {
        const metadata = getEntityMetadata(EntityClass);
        expect(rx.entitySync.resolve(EntityClass)).toBe(getSyncConfig(metadata, databaseSync));
        expect(rx.entitySync.resolveType(EntityClass)).toBe(getSyncType(metadata, databaseSync));
      }
    });

    it('继承数据库默认 None + local + remote 仍判为 full；声明为该组合则按字面判 none', () => {
      const resolver = createEntitySyncResolver(databaseSync);

      expect(resolver.resolveType(Plain)).toBe('full');
      expect(resolver.resolveType(Recipe)).toBe('querycache');
      expect(createEntitySyncResolver(undefined).resolveType(Plain)).toBe('none');
    });

    it('覆盖与装饰器一样是显式声明：None + local + remote 不借用继承特例', () => {
      const resolver = createEntitySyncResolver(databaseSync, new Map([[getEntityMetadata(Plain), databaseSync]]));

      expect(resolver.resolveType(Plain)).toBe('none');
    });

    it('旧签名传数据库级 sync 照常工作；解析器原样透传', () => {
      const resolver = createEntitySyncResolver(databaseSync);

      expect(toEntitySyncResolver(resolver)).toBe(resolver);
      expect(isEntitySyncResolver(databaseSync)).toBe(false);
      expect(isEntitySyncResolver(undefined)).toBe(false);
      expect(toEntitySyncResolver(databaseSync).resolve(Plain)).toBe(databaseSync);
    });

    it('只带 resolveType 键、或键不是函数的对象不算解析器', () => {
      const resolveTypeOnly = { resolveType: () => 'none' } as unknown as SyncOptions;
      const notFunctions = { resolve: 1, resolveType: 1 } as unknown as SyncOptions;

      expect(isEntitySyncResolver(resolveTypeOnly)).toBe(false);
      expect(isEntitySyncResolver(notFunctions)).toBe(false);
    });
  });

  describe('AC#3 整体替换，不深合并', () => {
    it('低优先级的 remote、adapter 名与类型都不残留', () => {
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-replace', [{ entity: Recipe, sync: LOCAL_ONLY }])));

      const effective = rx.entitySync.resolve(Recipe);
      expect(effective).toEqual(LOCAL_ONLY);
      expect(effective).not.toHaveProperty('remote');
      expect(rx.entitySync.resolve(getEntityMetadata(Recipe))).toBe(effective);
    });
  });

  describe('AC#4 实例隔离', () => {
    it('同一实体类在两个实例里各走各的策略，原始元数据不变', async () => {
      const declared = getEntityMetadata(Recipe).sync;
      const server = trackAiaoRx(
        new AiaoRx(serverOptions('override-isolation-server', [{ entity: Recipe, sync: LOCAL_ONLY }]))
      );
      const browser = trackAiaoRx(
        new AiaoRx({
          dbName: 'override-isolation-browser',
          entities: [Recipe, Plain],
          sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } }
        })
      );

      expect(server.entitySync.resolveType(Recipe)).toBe('local');
      expect(browser.entitySync.resolveType(Recipe)).toBe('querycache');

      await server.destroy();

      expect(browser.entitySync.resolveType(Recipe)).toBe('querycache');
      expect(getEntityMetadata(Recipe).sync).toBe(declared);
      expect(getEntityMetadata(Recipe).sync).toEqual(QUERY_CACHE_SYNC);
    });
  });

  describe('AC#5 配置在构造时快照', () => {
    it('调用方随后改原始条目与嵌套选项，运行中的策略不变', () => {
      const local = { adapter: 'sqlite' };
      const sync = { type: SyncType.None, local } as SyncOptions;
      const entry = { entity: Recipe as EntityType, sync };
      const overrides = [entry];
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-snapshot', overrides)));

      local.adapter = 'hijacked';
      (sync as { type: SyncType }).type = SyncType.Full;
      entry.entity = Plain;
      overrides.push({ entity: Plain, sync: QUERY_CACHE_SYNC });

      expect(rx.entitySync.resolve(Recipe)).toEqual(LOCAL_ONLY);
      expect(rx.entitySync.resolveType(Plain)).toBe('local');
    });

    it('冻的是实例副本，不冻调用方对象与实体类', () => {
      const sync: SyncOptions = { type: SyncType.None, local: { adapter: 'sqlite' } };
      const overrides: EntitySyncOverride[] = [{ entity: Recipe, sync }];
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-freeze', overrides)));
      const snapshot = rx.config.syncOverrides;

      expect(snapshot).not.toBe(overrides);
      expect(Object.isFrozen(snapshot)).toBe(true);
      expect(Object.isFrozen(snapshot?.[0])).toBe(true);
      expect(Object.isFrozen(snapshot?.[0].sync)).toBe(true);
      expect(Object.isFrozen(snapshot?.[0].sync.local)).toBe(true);
      expect(snapshot?.[0].entity).toBe(Recipe);
      expect(Object.isFrozen(overrides)).toBe(false);
      expect(Object.isFrozen(sync)).toBe(false);
      expect(Object.isFrozen(Recipe)).toBe(false);
    });

    it('Filter 的 filter 函数保留原引用，不被冻结', () => {
      const filter = Object.assign(() => ({ combinator: 'and', rules: [] }), { calls: 0 });
      const sync = {
        type: SyncType.Filter,
        local: { adapter: 'sqlite' },
        remote: { adapter: 'http', filter }
      } as unknown as SyncOptions;
      const rx = trackAiaoRx(
        new AiaoRx({
          ...serverOptions('override-filter-fn', [{ entity: Recipe, sync }]),
          sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } }
        })
      );

      const effective = rx.entitySync.resolve(Recipe) as { remote: { filter: unknown } };
      expect(effective.remote.filter).toBe(filter);
      expect(Object.isFrozen(filter)).toBe(false);
    });

    it('init() 冻结配置后覆盖快照不被深冻结波及调用方实体类', () => {
      const rx = trackAiaoRx(new AiaoRx(serverOptions('override-init-freeze', [{ entity: Recipe, sync: LOCAL_ONLY }])));
      rx.adapter('sqlite', createMockAdapter);
      rx.init();

      expect(Object.isFrozen(Recipe)).toBe(false);
      expect(() => new Recipe()).not.toThrow();
    });
  });

  describe('AC#6 按类引用命中', () => {
    it('不同 namespace 的同名实体分别覆盖，未覆盖实体照旧继承', () => {
      const rx = trackAiaoRx(
        new AiaoRx({
          dbName: 'override-namespace',
          entities: [AlphaItem, BetaItem, Plain],
          sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
          syncOverrides: [
            { entity: AlphaItem, sync: LOCAL_ONLY },
            { entity: BetaItem, sync: QUERY_CACHE_SYNC }
          ]
        })
      );

      expect(rx.entitySync.resolveType(AlphaItem)).toBe('local');
      expect(rx.entitySync.resolveType(BetaItem)).toBe('querycache');
      expect(rx.entitySync.resolveType(Plain)).toBe('full');
    });

    it('元数据的拷贝（如 transitionMetadata 产出的新对象）同样命中覆盖', () => {
      const rx = trackAiaoRx(
        new AiaoRx(serverOptions('override-metadata-copy', [{ entity: Recipe, sync: LOCAL_ONLY }]))
      );
      const copy = { ...getEntityMetadata(Recipe) };

      expect(rx.entitySync.resolve(copy)).toEqual(LOCAL_ONLY);
      expect(rx.entitySync.resolveType(copy)).toBe('local');
    });
  });

  describe('AC#7 非法配置在构造期失败', () => {
    const construct = (overrides: unknown) => () =>
      new AiaoRx(serverOptions('override-invalid', overrides as AiaoRxOptions['syncOverrides']));

    it.each([
      ['未注册目标', [{ entity: AlphaItem, sync: LOCAL_ONLY }], 'unregistered', 0, 'alpha.Item'],
      ['系统实体', [{ entity: AiaoRxChange, sync: LOCAL_ONLY }], 'system-entity', 0, 'rx.AiaoRxChange'],
      [
        '重复条目',
        [
          { entity: Recipe, sync: LOCAL_ONLY },
          { entity: Recipe, sync: QUERY_CACHE_SYNC }
        ],
        'duplicate',
        1,
        'public.Recipe'
      ],
      ['sync 为 null', [{ entity: Recipe, sync: null }], 'invalid-sync', 0, 'public.Recipe'],
      [
        'sync 缺 type',
        [{ entity: Recipe, sync: { local: { adapter: 'sqlite' } } }],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      ['type 写错', [{ entity: Recipe, sync: { type: 'bogus' } }], 'invalid-sync', 0, 'public.Recipe'],
      [
        'local 形状不对',
        [{ entity: Recipe, sync: { type: SyncType.None, local: 'sqlite' } }],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      [
        'remote 形状不对',
        [{ entity: Recipe, sync: { type: SyncType.None, remote: {} } }],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      ['Full 缺两侧', [{ entity: Recipe, sync: { type: SyncType.Full } }], 'invalid-sync', 0, 'public.Recipe'],
      [
        'QueryCache 缺 remote',
        [{ entity: Recipe, sync: { type: SyncType.QueryCache, local: { adapter: 'sqlite' } } }],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      [
        'Filter 缺 remote.filter',
        [
          { entity: Recipe, sync: { type: SyncType.Filter, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } } }
        ],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      [
        'Filter 的 remote.filter 不是函数',
        [
          {
            entity: Recipe,
            sync: { type: SyncType.Filter, local: { adapter: 'sqlite' }, remote: { adapter: 'http', filter: {} } }
          }
        ],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      [
        'local 适配器名与库级不同',
        [{ entity: Recipe, sync: { type: SyncType.None, local: { adapter: 'pglite' } } }],
        'invalid-sync',
        0,
        'public.Recipe'
      ],
      ['条目不是对象', [null], 'invalid-entry', 0, undefined],
      ['稀疏数组的空位', Array(1), 'invalid-entry', 0, undefined],
      [
        '空位排在合法条目之后',
        // eslint-disable-next-line no-sparse-arrays
        [{ entity: Recipe, sync: LOCAL_ONLY }, ,],
        'invalid-entry',
        1,
        undefined
      ],
      ['entity 不是实体类', [{ entity: class NotAnEntity {}, sync: LOCAL_ONLY }], 'invalid-entry', 0, undefined],
      ['容器不是数组', null, 'invalid-entry', 0, undefined]
    ])('%s → %s', (_label, overrides, reason, index, entity) => {
      const error = catchError(construct(overrides));

      expect(error).toBeInstanceOf(AiaoRxSyncOverrideError);
      expect(error).toBeInstanceOf(AiaoRxError);
      expect(error).toMatchObject({ name: 'AiaoRxSyncOverrideError', reason, index });
      if (entity) expect((error as AiaoRxSyncOverrideError).entity).toBe(entity);
      expect((error as Error).message).toContain(`[${reason}]`);
    });

    it.each<[string, SyncOptions]>([
      ['remote-only', { type: SyncType.None, remote: { adapter: 'http' } }],
      ['Full', { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } }],
      [
        'Filter',
        {
          type: SyncType.Filter,
          local: { adapter: 'sqlite' },
          remote: { adapter: 'http', filter: () => ({ combinator: 'and', rules: [] }) }
        }
      ]
    ])('库级只有 local 时拒绝 %s 覆盖声明的 remote', (_label, sync) => {
      const error = catchError(construct([{ entity: Recipe, sync }]));
      expect(error).toMatchObject({ reason: 'invalid-sync', index: 0, entity: 'public.Recipe' });
      expect((error as Error).message).toMatch(/remote/);
    });

    it('库级只有 remote 时拒绝覆盖声明的 local', () => {
      const error = catchError(
        () =>
          new AiaoRx({
            dbName: 'override-missing-local',
            entities: [Plain],
            sync: { type: SyncType.None, remote: { adapter: 'http' } },
            syncOverrides: [{ entity: Plain, sync: LOCAL_ONLY }]
          })
      );
      expect(error).toMatchObject({ reason: 'invalid-sync', index: 0, entity: 'public.Plain' });
      expect((error as Error).message).toMatch(/local/);
    });

    it('remote 适配器名与库级不同：构造期拒绝，不让写入落到库级那一个适配器', () => {
      const error = catchError(
        () =>
          new AiaoRx({
            dbName: 'override-remote-mismatch',
            entities: [Plain],
            sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
            syncOverrides: [{ entity: Plain, sync: { type: SyncType.None, remote: { adapter: 'supabase' } } }]
          })
      );

      expect(error).toMatchObject({ reason: 'invalid-sync', index: 0, entity: 'public.Plain' });
      expect((error as Error).message).toMatch(/supabase/);
      expect((error as Error).message).toMatch(/http/);
    });

    it.each<[string, SyncOptions]>([
      ['SyncDisabled：None 不带任何一侧', { type: SyncType.None }],
      ['纯本地覆盖', LOCAL_ONLY]
    ])('合法覆盖照常构造：%s', (_label, sync) => {
      expect(() => construct([{ entity: Recipe, sync }])()).not.toThrow();
    });

    it('库级两侧都有同名适配器时允许 Filter 覆盖', () => {
      expect(
        () =>
          new AiaoRx({
            dbName: 'override-filter-registered',
            entities: [Plain],
            sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
            syncOverrides: [
              {
                entity: Plain,
                sync: {
                  type: SyncType.Filter,
                  local: { adapter: 'sqlite' },
                  remote: { adapter: 'http', filter: () => ({ combinator: 'and', rules: [] }) }
                }
              }
            ]
          })
      ).not.toThrow();
    });

    it('子类不继承基类的覆盖资格：未注册的子类被拒', () => {
      class RecipeDraft extends Recipe {}

      expect(() => construct([{ entity: RecipeDraft, sync: LOCAL_ONLY }])()).toThrow(/\[unregistered\]/);
    });

    it('插件在 use() 时贡献的系统实体由 init() 复核拒绝', () => {
      const overrides: readonly EntitySyncOverride[] = [
        { entity: Plain, sync: LOCAL_ONLY },
        { entity: Recipe, sync: LOCAL_ONLY }
      ];

      expect(() => assertNoSystemEntityOverride(overrides, [AiaoRxChange])).not.toThrow();
      const error = catchError(() => assertNoSystemEntityOverride(overrides, [Recipe]));
      expect(error).toMatchObject({ reason: 'system-entity', index: 1, entity: 'public.Recipe' });
    });
  });

  describe('AC#8 覆盖成 QueryCache 时既有 fail-fast 按生效配置触发', () => {
    it('库级没有 remote：构造期拒绝 QueryCache 覆盖，而非等到 init()', () => {
      const error = catchError(
        () =>
          new AiaoRx({
            dbName: 'override-qc-no-remote',
            entities: [Plain],
            sync: LOCAL_ONLY,
            syncOverrides: [{ entity: Plain, sync: QUERY_CACHE_SYNC }]
          })
      );
      expect(error).toMatchObject({ reason: 'invalid-sync', index: 0, entity: 'public.Plain' });
      expect((error as Error).message).toMatch(/remote/);
    });

    it('缺 QueryCache 插件：connect() 抛 AiaoRxMissingPluginError 并点名被覆盖的实体', async () => {
      const rx = trackAiaoRx(
        new AiaoRx({
          dbName: 'override-qc-no-plugin',
          entities: [Plain],
          sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
          syncOverrides: [{ entity: Plain, sync: QUERY_CACHE_SYNC }]
        })
      );
      rx.adapter('sqlite', createMockAdapter);
      rx.adapter('http', createMockAdapter);

      await expect(rx.connect('sqlite')).rejects.toThrow(AiaoRxMissingPluginError);
      await expect(rx.connect('sqlite')).rejects.toThrow(/Plain/);
    });
  });

  describe('AC#9 单条写、批量写与主端判定用同一份生效配置', () => {
    const createDatabase = (dbName: string, overrides: AiaoRxOptions['syncOverrides']) => {
      const local = createRecordingAdapter('sqlite');
      const remote = createRecordingAdapter('http');
      const rx = trackAiaoRx(
        new AiaoRx({
          dbName,
          entities: [Plain, RemoteNote],
          sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
          syncOverrides: overrides
        })
      );
      rx.adapter('sqlite', () => local as unknown as IAiaoRxAdapter);
      rx.adapter('http', () => remote as unknown as IAiaoRxAdapter);
      rx.init();
      return { rx, local, remote };
    };

    it('单条 save()：remote-only 声明被覆盖成本地后写到本地', async () => {
      const { rx, local, remote } = createDatabase('override-single-local', [{ entity: RemoteNote, sync: LOCAL_ONLY }]);
      const note = rx.entityManager.createEntityRef(RemoteNote, { title: 'n', id: uuid() });

      await dirty(note).save();

      expect(local.create).toHaveBeenCalledTimes(1);
      expect(remote.create).not.toHaveBeenCalled();
    });

    it('单条 save()：本地实体被覆盖成 remote-only 后写到 remote', async () => {
      const { rx, local, remote } = createDatabase('override-single-remote', [
        { entity: Plain, sync: { type: SyncType.None, remote: { adapter: 'http' } } }
      ]);
      const plain = rx.entityManager.createEntityRef(Plain, { title: 'p', id: uuid() });

      await dirty(plain).save();

      expect(remote.create).toHaveBeenCalledTimes(1);
      expect(local.create).not.toHaveBeenCalled();
    });

    it('remote-only 声明被覆盖成本地后，与本地实体同批写入同一个事务', async () => {
      const { rx, local, remote } = createDatabase('override-batch-local', [{ entity: RemoteNote, sync: LOCAL_ONLY }]);
      const note = dirty(rx.entityManager.createEntityRef(RemoteNote, { title: 'n', id: uuid() }));
      const plain = dirty(rx.entityManager.createEntityRef(Plain, { title: 'p', id: uuid() }));

      await rx.entityManager.saveMany([note, plain]);

      expect(local.mutations).toHaveBeenCalledTimes(1);
      expect(remote.mutations).not.toHaveBeenCalled();
      expect(rx.entityManager.getRepository(RemoteNote).sync).toEqual(LOCAL_ONLY);
    });

    it('对照：不覆盖时同一批仍按既有契约拒绝混主端', async () => {
      const { rx } = createDatabase('override-batch-control', undefined);
      const note = dirty(rx.entityManager.createEntityRef(RemoteNote, { title: 'n', id: uuid() }));
      const plain = dirty(rx.entityManager.createEntityRef(Plain, { title: 'p', id: uuid() }));

      await expect(rx.entityManager.saveMany([note, plain])).rejects.toThrow(AiaoRxMixedPrimaryAdapterError);
    });

    it('本地实体被覆盖成 remote-only 后，与 remote-only 实体同批落到 remote', async () => {
      const { rx, local, remote } = createDatabase('override-batch-remote', [
        { entity: Plain, sync: { type: SyncType.None, remote: { adapter: 'http' } } }
      ]);
      const note = dirty(rx.entityManager.createEntityRef(RemoteNote, { title: 'n', id: uuid() }));
      const plain = dirty(rx.entityManager.createEntityRef(Plain, { title: 'p', id: uuid() }));

      await rx.entityManager.saveMany([note, plain]);

      expect(remote.mutations).toHaveBeenCalledTimes(1);
      expect(local.mutations).not.toHaveBeenCalled();
    });
  });

  describe('AC#11 不支持组合按生效策略拒绝', () => {
    const createDatabase = (dbName: string, entities: EntityType[], overrides: AiaoRxOptions['syncOverrides']) => {
      const rx = trackAiaoRx(
        new AiaoRx({
          dbName,
          entities,
          sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
          syncOverrides: overrides
        })
      );
      rx.adapter('sqlite', createMockAdapter);
      rx.adapter('http', createMockAdapter);
      registerRestrictedRepository(rx);
      return rx;
    };

    it('原声明合法、覆盖成 QueryCache：init() 拒绝', () => {
      const rx = createDatabase('override-restricted-qc', [Menu], [{ entity: Menu, sync: QUERY_CACHE_SYNC }]);

      expect(() => rx.init()).toThrow(/QueryCache/);
    });

    it('原声明非法、覆盖成纯本地：init() 放行', () => {
      const rx = createDatabase('override-restricted-local', [CachedMenu], [{ entity: CachedMenu, sync: LOCAL_ONLY }]);

      expect(() => rx.init()).not.toThrow();
    });

    it('对照：原声明非法且不覆盖：init() 拒绝', () => {
      const rx = createDatabase('override-restricted-control', [CachedMenu], undefined);

      expect(() => rx.init()).toThrow(/QueryCache/);
    });
  });
});

/** 多对多的两端：中间表 `JunctionPost_JunctionTag` 由 SchemaManager 在 init() 时生成 */
@Entity({
  name: 'JunctionTag',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'posts', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'JunctionPost', mappedProperty: 'tags' }]
})
class JunctionTag extends EntityBase {}

@Entity({
  name: 'JunctionPost',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'tags', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'JunctionTag', mappedProperty: 'posts' }]
})
class JunctionPost extends EntityBase {}

describe('US-228 中间表的同步类型跟随两端', () => {
  const FULL_SYNC: SyncOptions = { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } };

  const open = (dbName: string, overrides: AiaoRxOptions['syncOverrides']) => {
    const rx = trackAiaoRx(
      new AiaoRx({ dbName, entities: [JunctionTag, JunctionPost], sync: FULL_SYNC, syncOverrides: overrides })
    );
    rx.init();
    const junction = rx.schemaManager.getEntityType('JunctionPost_JunctionTag', 'public');
    if (!junction) throw new Error('多对多中间表没有生成');
    return { rx, junction };
  };

  it('AC#4 两端都覆盖成 None + local：中间表也只在本地，不推不拉', () => {
    const { rx, junction } = open('junction-sync-both-local', [
      { entity: JunctionTag, sync: LOCAL_ONLY },
      { entity: JunctionPost, sync: LOCAL_ONLY }
    ]);

    expect(rx.entitySync.resolveType(junction)).toBe('local');
    expect(rx.entitySync.resolve(junction)).toEqual(LOCAL_ONLY);
    expect(rx.entitySync.resolveType(getEntityMetadata(junction))).toBe('local');
  });

  it.each([
    ['JunctionTag', JunctionTag],
    ['JunctionPost', JunctionPost]
  ])('AC#5 只有 %s 一端是 local、另一端 Full：中间表取 local 那一端的配置', (_label, entity) => {
    const { rx, junction } = open(`junction-sync-one-local-${_label}`, [{ entity, sync: LOCAL_ONLY }]);

    expect(rx.entitySync.resolveType(junction)).toBe('local');
    expect(rx.entitySync.resolve(junction)).toEqual(LOCAL_ONLY);
  });

  it('AC#6 两端都是 Full：中间表照旧继承数据库默认（Full）', () => {
    const { rx, junction } = open('junction-sync-both-full', undefined);

    expect(rx.entitySync.resolveType(junction)).toBe('full');
    expect(rx.entitySync.resolve(junction)).toBe(FULL_SYNC);
  });

  it('不能用 syncOverrides 直接指向中间表：它不是接入方注册的实体，构造时按未注册拒绝', () => {
    const { junction } = open('junction-sync-source', undefined);

    expect(
      () =>
        new AiaoRx({
          dbName: 'junction-sync-direct-override',
          entities: [JunctionTag, JunctionPost],
          sync: FULL_SYNC,
          syncOverrides: [{ entity: junction, sync: LOCAL_ONLY }]
        })
    ).toThrow(AiaoRxSyncOverrideError);
  });

  it('解析器的第三个参数缺省时不认中间表（旧签名逐字不变）', () => {
    const { junction } = open('junction-sync-legacy-signature', [{ entity: JunctionTag, sync: LOCAL_ONLY }]);
    const resolver = createEntitySyncResolver(FULL_SYNC, new Map([[getEntityMetadata(JunctionTag), LOCAL_ONLY]]));

    expect(resolver.resolveType(junction)).toBe('full');
  });
});
