import { firstValueFrom, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../AiaoRx.js';
import { SyncType } from '../entity/metadata-options.interface.js';
import { AiaoRxTabsGateway } from '../gateway/AiaoRxTabsGateway.js';
import { ENTITY_LOCAL_CREATE_EVENT, EntityLocalCreatedEvent, type AiaoRxEvent } from '../rx-events.js';
import type { AiaoRxSystemContribution } from '../rx-plugin-system.js';
import type { Plugin } from '../rx-plugin.js';
import type { AiaoRxOptions } from '../rx.interface.js';
import { SyncStateHub } from '../sync-state.js';
import { capabilityWatermarkName } from '../system/capability-watermark.js';
import { AiaoRxMigration } from '../system/migration.js';
import { createMockAdapter } from './fixtures/test-db-setup.js';

type DatabaseOverrides = {
  context?: AiaoRxOptions['context'];
  migrations?: AiaoRxOptions['migrations'];
  sync?: AiaoRxOptions['sync'];
};

const databases = new Set<AiaoRx>();
let databaseSequence = 0;

const createDatabase = (overrides: DatabaseOverrides = {}): AiaoRx => {
  databaseSequence += 1;
  const database = new AiaoRx({
    dbName: `rx-connect-lifecycle-${databaseSequence}`,
    entities: [],
    sync: overrides.sync ?? {
      local: { adapter: 'local' },
      type: SyncType.None
    },
    context: overrides.context,
    migrations: overrides.migrations
  });
  database.adapter('local', db => createMockAdapter(db));
  databases.add(database);
  return database;
};

const disposeDatabase = async (database: AiaoRx): Promise<void> => {
  databases.delete(database);
  await database.disconnectAll();
};

afterEach(async () => {
  const pending = Array.from(databases);
  databases.clear();
  try {
    await Promise.all(pending.map(database => database.disconnectAll()));
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

/**
 * 一个只为「让系统迁移链非空」而存在的假贡献方。
 *
 * @remarks
 * 核心今天**自带零条系统迁移**——十张表随 `@aiao/rx-plugin-working-tree` 走了，
 * `createSystemMigrations()` 对一个没装插件的库返回空数组。而 `runMigrations()` 开头
 * 就是 `if (!migrations || migrations.length === 0) return;`：空链**一次读都不发**。
 *
 * 于是重试那条用例不能就这么把插件名删掉了事：系统那一次 `runMigrations` 会整个消失，
 * `rx_migration` 的读次数从 6 掉到 4，而它要守的恰恰是「系统迁移与接入方迁移是**两条
 * 独立的** `runMigrations`，中间隔着 `migrateSystemSchema()` / `completeBootstrap()`，
 * 不能合并成一次读」。断言改成 4 不会报错，只会让这条用例从此不再看着那个接缝。
 *
 * 所以这里补一个本地假贡献，把系统链填成非空。它刻意**不带任何实体**：
 * `entities: []` 让 `registerSystemEntities()` 无事可做，不会往模块级注册表里塞
 * 一个只属于本文件的身份——那张表是进程全局的、追加式的，污染它会让同一次 vitest 里
 * 别的用例对 `isSystemEntity()` 得到不同答案。
 */
const RETRY_PROBE_PACKAGE = '@example/rx-plugin-retry-probe';
const RETRY_PROBE_MIGRATION_NAME = '0001-retry-probe';

const retryProbeContribution: AiaoRxSystemContribution = {
  capability: 'retryProbe',
  version: 1,
  packageSpecifier: RETRY_PROBE_PACKAGE,
  entities: [],
  createInitialRows: () => [],
  createMigrations: () => [
    { name: RETRY_PROBE_MIGRATION_NAME, up: async () => undefined, down: async () => undefined }
  ],
  bootstrapExisting: async () => undefined,
  writeBranchRows: async () => undefined,
  removeBranchRows: async () => undefined,
  prepareBranchSwitch: async () => undefined,
  takeOverBranchSwitch: async () => 'not_applicable' as const,
  settleBranchSwitchFailure: async () => undefined
};

const retryProbePlugin: Plugin = () => ({
  name: 'retryProbe',
  system: retryProbeContribution,
  install: () => undefined
});

/** 贡献方的能力认领行；它与迁移同链，因此也会被认领执行权。 */
const RETRY_PROBE_CLAIM_ROW = capabilityWatermarkName(retryProbeContribution);

describe('AiaoRX 连接、迁移与插件生命周期', () => {
  it('registers and retrieves repository configuration', () => {
    const database = createDatabase();
    const repositoryConfig = database.getRepositoryConfig('Repository');

    expect(repositoryConfig).toBeDefined();
    if (!repositoryConfig) throw new Error('Repository config missing');

    expect(database.repository('CoverageRepository', repositoryConfig)).toBe(database);
    expect(database.getRepositoryConfig('CoverageRepository')).toBe(repositoryConfig);
    expect(database.getRepositoryConfig('UnknownRepository')).toBeUndefined();
  });

  it('initializes a remote-only adapter stream without replacing a supplied client id', async () => {
    const database = createDatabase({
      context: { clientId: 'lifecycle-client' },
      sync: {
        remote: { adapter: 'remote' },
        type: SyncType.None
      }
    });
    const remoteAdapter = createMockAdapter(database);
    database.adapter('remote', () => remoteAdapter);

    database.init();

    await expect(firstValueFrom(database.remoteAdapter$)).resolves.toBe(remoteAdapter);
    expect(database.context.clientId).toBe('lifecycle-client');
  });

  it('routes gateway callbacks through the event API and exposes firstConnectedAt', async () => {
    let gatewayCallbacks: Parameters<AiaoRxTabsGateway['init']> | undefined;
    const connectedAt = new Date('2026-01-02T03:04:05.000Z');
    vi.spyOn(AiaoRxTabsGateway.prototype, 'init').mockImplementation((...callbacks) => {
      gatewayCallbacks = callbacks;
    });
    vi.spyOn(AiaoRxTabsGateway.prototype, 'firstConnectedAt', 'get').mockReturnValue(connectedAt);

    const database = createDatabase({ context: { clientId: 'gateway-client' } });
    expect(database.firstConnectedAt).toBeUndefined();

    database.init();

    expect(database.firstConnectedAt).toBe(connectedAt);
    if (!gatewayCallbacks) throw new Error('Gateway callbacks missing');

    const [dispatch, add, remove] = gatewayCallbacks;
    const listener = vi.fn<(event: AiaoRxEvent) => void>();
    const event = new EntityLocalCreatedEvent([]);
    add(ENTITY_LOCAL_CREATE_EVENT, listener);
    dispatch(event);

    expect(listener).toHaveBeenCalledWith(event);
    if (!remove) throw new Error('Gateway remove callback missing');
    remove(ENTITY_LOCAL_CREATE_EVENT, listener);
    dispatch(event);
    expect(listener).toHaveBeenCalledTimes(1);

    await disposeDatabase(database);
  });

  it('single-instance mode does not require BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const database = new AiaoRx({
      dbName: 'rx-single-instance',
      entities: [],
      multiInstance: false,
      sync: { local: { adapter: 'local' }, type: SyncType.None }
    });
    database.adapter('local', db => createMockAdapter(db));
    databases.add(database);

    expect(() => database.init()).not.toThrow();
    expect(database.firstConnectedAt).toBeUndefined();
  });

  it('shares an in-flight connection failure and retries migrations with the cached adapter', async () => {
    const migrationFailure = new Error('migration failed once');
    const alreadyApplied = vi.fn<() => Promise<void>>(async () => undefined);
    const retryMigration = vi.fn<() => Promise<void>>(async () => undefined);
    retryMigration.mockRejectedValueOnce(migrationFailure);
    const database = createDatabase({
      migrations: [
        { name: 'z-retry', up: retryMigration, down: vi.fn<() => Promise<void>>(async () => undefined) },
        { name: 'a-applied', up: alreadyApplied, down: vi.fn<() => Promise<void>>(async () => undefined) }
      ]
    });
    const adapter = createMockAdapter(database);
    const adapterFactory = vi.fn(() => adapter);
    vi.mocked(adapter.isTableExisted).mockResolvedValue(true);
    database.adapter('local', adapterFactory);
    // 系统迁移链非空是这条用例的前置，不是背景装饰——理由见 `retryProbeContribution`。
    database.use(retryProbePlugin);
    database.init();

    const appliedRecord = new AiaoRxMigration();
    appliedRecord.name = 'a-applied';
    // C2 起迁移记录的读写都经 executor.getRepository(AiaoRxMigration)（一次性 find，
    // 不再是 entityManager 的活查询 findAll），因此桩要打在适配器仓库上
    const created: AiaoRxMigration[] = [];
    const repository = {
      find: vi.fn(async () => [appliedRecord]),
      count: vi.fn(async () => 1),
      create: vi.fn(async (record: AiaoRxMigration) => {
        created.push(record);
        return record;
      }),
      update: vi.fn(),
      remove: vi.fn()
    };
    // 只替换 AiaoRxMigration 的仓库：getRepository 是通用入口，全量替换会让无关实体
    // （AiaoRxSync / AiaoRxBranch 等）也命中这个桩，find 的调用次数断言随之失真
    const defaultGetRepository = adapter.getRepository.getMockImplementation();
    adapter.getRepository.mockImplementation(EntityType =>
      EntityType === AiaoRxMigration ? (repository as never) : (defaultGetRepository?.(EntityType) as never)
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const firstConnection = database.connect('local');
    const concurrentConnection = database.connect('local');
    await Promise.all([
      expect(firstConnection).rejects.toBe(migrationFailure),
      expect(concurrentConnection).rejects.toBe(migrationFailure)
    ]);
    await Promise.resolve();

    await expect(database.connect('local')).resolves.toBe(adapter);

    expect(adapterFactory).toHaveBeenCalledTimes(1);
    expect(vi.mocked(adapter.connect)).toHaveBeenCalledTimes(2);
    // 每次 connect 读三次 rx_migration。后两次是两条独立的 runMigrations（系统迁移与接入方
    // 迁移中间隔着 migrateSystemSchema() / completeBootstrap()，不能合并成一次读）；第一次是
    // 「未认领能力守卫」——它要在**任何写之前**判定这个库该不该由本进程打开，因此宁可多读一次，
    // 也不把它折进 runMigrations 里换成「靠行文顺序维持」的保证。
    expect(repository.find).toHaveBeenCalledTimes(6);
    expect(alreadyApplied).not.toHaveBeenCalled();
    expect(retryMigration).toHaveBeenCalledTimes(2);
    // 每次尝试都先认领执行权再执行（RXD-036），失败的那次连同认领执行权一起回滚 —— 但这里的
    // `created` 是内存数组，回滚不到它，所以两次尝试各留下一条。真库上只会剩最后一条。
    // 关键契约是：只有 z-retry 认领了执行权，已执行的 a-applied 一次都没碰。
    // 系统链两条（能力认领行按 localeCompare 排在迁移前面），接入方链一条，末尾是引导指纹行
    // （第二次尝试成功走完完整引导才写，第一次在迁移里失败、写不到它）。
    expect(created.map(record => record.name)).toEqual([
      RETRY_PROBE_CLAIM_ROW,
      RETRY_PROBE_MIGRATION_NAME,
      'z-retry',
      RETRY_PROBE_CLAIM_ROW,
      RETRY_PROBE_MIGRATION_NAME,
      'z-retry',
      expect.stringMatching(/^__rx_bootstrap__/)
    ]);
    expect(vi.mocked(adapter.createTables)).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith('Migration failed: z-retry', migrationFailure);
  });

  it('runs the adapter system migration before application migrations and retries without leaking forward', async () => {
    const callOrder: string[] = [];
    const systemFailure = new Error('system migration failed once');
    const migrateSystemSchema = vi.fn(async () => {
      callOrder.push('system');
    });
    migrateSystemSchema.mockRejectedValueOnce(systemFailure);
    const applicationMigration = vi.fn(async () => {
      callOrder.push('application');
    });
    const database = createDatabase({
      migrations: [
        {
          name: 'application-migration',
          up: applicationMigration,
          down: vi.fn<() => Promise<void>>(async () => undefined)
        }
      ]
    });
    const adapter = Object.assign(createMockAdapter(database), { migrateSystemSchema });
    vi.mocked(adapter.isTableExisted).mockResolvedValue(true);
    database.adapter('local', () => adapter);
    database.init();
    vi.spyOn(database.entityManager, 'getRepository').mockReturnValue({ findAll: vi.fn(() => of([])) } as never);
    vi.spyOn(AiaoRxMigration.prototype, 'save').mockResolvedValue(new AiaoRxMigration());

    await expect(database.connect('local')).rejects.toBe(systemFailure);
    expect(applicationMigration).not.toHaveBeenCalled();

    await expect(database.connect('local')).resolves.toBe(adapter);
    expect(migrateSystemSchema).toHaveBeenCalledTimes(2);
    expect(callOrder).toEqual(['system', 'application']);
  });

  it('rejects an existing database when the migration repository is unavailable', async () => {
    const database = createDatabase({
      migrations: [
        {
          name: 'missing-repository',
          up: vi.fn<() => Promise<void>>(async () => undefined),
          down: vi.fn<() => Promise<void>>(async () => undefined)
        }
      ]
    });
    const adapter = createMockAdapter(database);
    vi.mocked(adapter.isTableExisted).mockResolvedValue(true);
    database.adapter('local', () => adapter);
    database.init();
    // C2 起迁移仓库由 executor.getRepository() 提供；取不到仓库时的错误由适配器抛出，
    // 契约是**不得被吞掉**——connect() 必须带着原因失败，而不是静默跳过迁移
    const repositoryFailure = new Error('Repository for AiaoRxMigration is not registered');
    const defaultGetRepository = adapter.getRepository.getMockImplementation();
    // 只对 AiaoRxMigration 抛：getRepository 是通用入口，全局抛会让无关代码路径产生
    // 未捕获拒绝并污染同文件的其他用例
    adapter.getRepository.mockImplementation(EntityType => {
      if (EntityType === AiaoRxMigration) throw repositoryFailure;
      return defaultGetRepository?.(EntityType) as never;
    });

    await expect(database.connect('local')).rejects.toBe(repositoryFailure);
  });

  it('keeps global resources alive until the final adapter disconnects', async () => {
    const database = createDatabase();
    const localAdapter = createMockAdapter(database);
    const auxiliaryAdapter = createMockAdapter(database);
    const plugin = {
      name: 'lifecycle' as const,
      install: vi.fn(),
      destroy: vi.fn()
    };
    const pluginFactory: Plugin = () => plugin;
    const connectionStates: boolean[] = [];
    const connectionSubscription = database.connected$.subscribe(state => connectionStates.push(state));

    database
      .adapter('local', () => localAdapter)
      .adapter('auxiliary', () => auxiliaryAdapter)
      .use(pluginFactory);
    await database.connect('local');
    await database.connect('auxiliary');

    await database.disconnect('auxiliary');
    expect(plugin.destroy).not.toHaveBeenCalled();
    expect(connectionStates[connectionStates.length - 1]).toBe(true);

    await database.disconnect('local');
    expect(plugin.destroy).toHaveBeenCalledTimes(1);
    expect(vi.mocked(auxiliaryAdapter.disconnect)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(localAdapter.disconnect)).toHaveBeenCalledTimes(1);
    expect(connectionStates[connectionStates.length - 1]).toBe(false);

    connectionSubscription.unsubscribe();
    databases.delete(database);
  });

  it('ignores disconnect for an adapter that was never created', async () => {
    const database = createDatabase();

    await expect(database.disconnect('missing')).resolves.toBeUndefined();
  });

  // `reachability` 在字段初始化里 new，但**不**碰宿主：自 US-025 D2 起 online / offline
  // 改成按需挂，只有 `watch()` 才注册，引用计数归零才摘。核心自己一个 `watch()` 都不开，
  // 唯一的持有者是 `@aiao/rx-plugin-sync` 的作用域。
  //
  // 它仍跟随**实例**而不是连接纪元（见 AiaoRx.ts 该字段的 @remarks），所以 disconnectAll()
  // 故意不摘；那就必须另有一个终态出口来摘，否则一个漏了 unwatch 的宿主每 new 一次
  // 就往全局上净增一对监听，多实例 / HMR / 测试按实例数线性累积。
  describe('终态 destroy()', () => {
    /** 只看 online / offline 这两类，globalThis 上还有别人的监听 */
    const networkListenerCalls = (calls: readonly unknown[][]) =>
      calls.filter(([type]) => type === 'online' || type === 'offline');

    // US-025 D2：只配 local、不装同步插件时，宿主上应当干净得像没来过。
    it('不装同步插件就一个 online/offline 都不挂', async () => {
      const addSpy = vi.spyOn(globalThis, 'addEventListener');

      const database = createDatabase();
      await database.connect('local');
      expect(networkListenerCalls(addSpy.mock.calls)).toHaveLength(0);

      databases.delete(database);
      await database.destroy();
      expect(networkListenerCalls(addSpy.mock.calls)).toHaveLength(0);
    });

    it('摘掉 watch() 挂在全局上的 online/offline 监听，而 disconnectAll() 不摘', async () => {
      const addSpy = vi.spyOn(globalThis, 'addEventListener');
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');

      const database = createDatabase();
      // 手工顶一个 `watch()` 替插件的位：本包不依赖 `@aiao/rx-plugin-sync`，
      // 但终态出口该摘的是**任何**持有者留下的监听，与谁开的无关。
      database.reachability.watch();
      await database.connect('local');
      // 注册确实发生了——不然下面的「已摘干净」会因为压根没挂而假绿
      expect(networkListenerCalls(addSpy.mock.calls)).toHaveLength(2);

      // 断连不摘：面板要在断连期间继续显示「离线、待推 N 条」，那正是它最该出声的时候
      await database.disconnectAll();
      expect(networkListenerCalls(removeSpy.mock.calls)).toHaveLength(0);

      databases.delete(database);
      await database.destroy();

      // 逐对配平：`removeEventListener` 只有拿到与注册时同一个函数引用才真的摘得掉，
      // 所以断言 (type, listener) 二元组集合相等，而不是只数个数
      expect(networkListenerCalls(removeSpy.mock.calls)).toEqual(networkListenerCalls(addSpy.mock.calls));
    });

    it('不依赖先 disconnectAll()，自己把适配器断干净', async () => {
      const addSpy = vi.spyOn(globalThis, 'addEventListener');
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');

      const database = createDatabase();
      const localAdapter = createMockAdapter(database);
      database.adapter('local', () => localAdapter);
      // 同上：先开一个 watch()，配平断言才有东西可配
      database.reachability.watch();
      await database.connect('local');
      databases.delete(database);

      await database.destroy();

      expect(vi.mocked(localAdapter.disconnect)).toHaveBeenCalledTimes(1);
      expect(networkListenerCalls(addSpy.mock.calls)).toHaveLength(2);
      expect(networkListenerCalls(removeSpy.mock.calls)).toEqual(networkListenerCalls(addSpy.mock.calls));
    });

    it('重复调用只拆一轮', async () => {
      const database = createDatabase();
      const localAdapter = createMockAdapter(database);
      const plugin = { name: 'destroy-idempotent' as const, install: vi.fn(), destroy: vi.fn() };
      database.adapter('local', () => localAdapter).use(() => plugin);
      await database.connect('local');
      databases.delete(database);

      // 并发的两次：终态标志必须在第一个 await 之前置位，否则第二次会跟第一次
      // 并排跑一遍 #shutdown()，把插件销毁、versionManager 拆卸各重入一次
      await Promise.all([database.destroy(), database.destroy()]);
      await database.destroy();

      expect(plugin.destroy).toHaveBeenCalledTimes(1);
      expect(vi.mocked(localAdapter.disconnect)).toHaveBeenCalledTimes(1);
    });

    it('销毁后 connect() / init() 拒绝，而不是交出一个空壳实例', async () => {
      const database = createDatabase();
      databases.delete(database);
      await database.destroy();

      // 复用一个 reachability 已销毁、syncState 上游已断的实例，症状是「面板永远停在
      // 销毁那一刻」——静默且极难排查，所以在入口处就拒绝
      expect(() => database.init()).toThrow(/destroyed/);
      await expect(database.connect('local')).rejects.toThrow(/destroyed/);
    });

    it('拆卸进行中进来的 connect() 也被拒，不会把实例复活', async () => {
      const database = createDatabase();
      await database.connect('local');
      databases.delete(database);

      // 不 await：`destroy()` 里 disconnectAll() 的每个 await 都是一次让路，
      // 终态标志若排在它后面，这条 connect() 会在拆完之后醒来把已连接集合重新填上
      const destroying = database.destroy();
      await expect(database.connect('local')).rejects.toThrow(/destroyed/);
      await destroying;

      expect(await firstValueFrom(database.connected$)).toBe(false);
    });

    it('断开 syncState 的上游订阅', async () => {
      // 「断开之后上游再发值也不再更新」由 sync-state.spec.ts 在单元层面盯着；
      // 这里只钉组合点——AiaoRx 得真的调它。放在 AiaoRx 侧观察不了：syncState 的两路上游
      // 一路是 reachability.online$（销毁时一并 complete，看不出是谁停的），
      // 一路是 connected$ 派生的 pushableCount$（销毁后没有公开入口再推它）
      const destroySpy = vi.spyOn(SyncStateHub.prototype, 'destroy');

      const database = createDatabase();
      await database.connect('local');
      databases.delete(database);
      await database.destroy();

      expect(destroySpy).toHaveBeenCalledTimes(1);
    });
  });

  // RXD-003 残留：最后一个适配器的判定必须按「已连接」而非「已实例化」。
  // localAdapter$ / remoteAdapter$ 的订阅会经 getAdapter() 把从未 connect 的适配器
  // 塞进 #adapter_map，若按 map.size 判断，唯一连接的适配器断开时会跳过全局拆卸，
  // 插件 / gateway / versionManager 永远留在活着的状态。
  it('tears down global resources when the last connected adapter disconnects, ignoring merely instantiated ones', async () => {
    const database = createDatabase();
    const localAdapter = createMockAdapter(database);
    const auxiliaryAdapter = createMockAdapter(database);
    const plugin = {
      name: 'lifecycle-connected' as const,
      install: vi.fn(),
      destroy: vi.fn()
    };
    const pluginFactory: Plugin = () => plugin;

    database
      .adapter('local', () => localAdapter)
      .adapter('auxiliary', () => auxiliaryAdapter)
      .use(pluginFactory);

    await database.connect('local');
    // 只实例化不连接——等价于 remoteAdapter$ 订阅触发的 getAdapter()
    await database.getAdapter('auxiliary');

    await database.disconnect('local');

    expect(plugin.destroy).toHaveBeenCalledTimes(1);
    expect(vi.mocked(auxiliaryAdapter.disconnect)).not.toHaveBeenCalled();

    databases.delete(database);
    await database.disconnectAll();
  });

  it('deduplicates plugins and contains install and destroy failures', async () => {
    const installFailure = new Error('async install failed');
    const destroyFailure = new Error('async destroy failed');
    const asyncPlugin = {
      name: 'asyncCoverage' as const,
      install: vi.fn<() => Promise<void>>(() => Promise.reject(installFailure)),
      destroy: vi.fn<() => Promise<void>>(() => Promise.reject(destroyFailure))
    };
    const synchronousInstallFailure = new Error('sync install failed');
    const synchronousPlugin = {
      name: 'syncCoverage' as const,
      install: vi.fn(() => {
        throw synchronousInstallFailure;
      }),
      destroy: vi.fn()
    };
    const asyncFactory: Plugin = vi.fn(() => asyncPlugin);
    const synchronousFactory: Plugin = vi.fn(() => synchronousPlugin);
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const database = createDatabase();

    expect(database.use(asyncFactory).use(asyncFactory).use(synchronousFactory)).toBe(database);
    database.init();

    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith("[AiaoRX] Plugin 'asyncCoverage' install failed:", installFailure);
    });
    expect(consoleWarn).toHaveBeenCalledWith('plugin already installed');
    expect(vi.mocked(asyncFactory)).toHaveBeenCalledTimes(1);
    expect(asyncPlugin.install).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "[AiaoRX] Plugin 'syncCoverage' install failed:",
      synchronousInstallFailure
    );

    await expect(database.connect('local')).rejects.toBe(installFailure);

    await disposeDatabase(database);

    expect(consoleError).toHaveBeenCalledWith("[AiaoRX] Plugin 'asyncCoverage' destroy failed:", destroyFailure);
  });

  it('init 之后 use() 立即安装插件，install/destroy 保持对称', async () => {
    const plugin = {
      name: 'lateCoverage' as const,
      install: vi.fn(),
      destroy: vi.fn()
    };
    const factory: Plugin = vi.fn(() => plugin);
    const database = createDatabase();

    database.init();
    expect(database.use(factory)).toBe(database);

    expect(plugin.install).toHaveBeenCalledTimes(1);

    await disposeDatabase(database);

    expect(plugin.destroy).toHaveBeenCalledTimes(1);
  });

  it('init 之后 use() 的插件 install 失败不阻断调用方', async () => {
    const installFailure = new Error('late install failed');
    const plugin = {
      name: 'lateFailure' as const,
      install: vi.fn(() => {
        throw installFailure;
      }),
      destroy: vi.fn()
    };
    const factory: Plugin = vi.fn(() => plugin);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const database = createDatabase();

    database.init();

    expect(() => database.use(factory)).not.toThrow();
    expect(consoleError).toHaveBeenCalledWith("[AiaoRX] Plugin 'lateFailure' install failed:", installFailure);
    await expect(database.connect('local')).rejects.toBe(installFailure);

    await disposeDatabase(database);
  });

  /**
   * 插件安装失败后的重试路径：**必须先断开**。
   *
   * 裸 `connect()` 重试拿到的是同一个 rejected promise，不会重跑 `install()` ——
   * `install()` 没有幂等契约（搜索插件可能已经建了一半 FTS 表），在半成品上再跑一遍
   * 只会让第二次的报错盖掉第一次的真实原因。`disconnectAll()` 先 `destroy()` 掉插件
   * 再清空安装记录，重装才有干净的起点。
   */
  it('connect() 在插件安装失败后经断开重试', async () => {
    let shouldFail = true;
    const transient = new Error('transient install failed');
    const plugin = {
      name: 'retryCoverage' as const,
      install: vi.fn(async () => {
        if (shouldFail) throw transient;
      }),
      destroy: vi.fn()
    };
    const factory: Plugin = vi.fn(() => plugin);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const database = createDatabase();
    database.use(factory);

    await expect(database.connect('local')).rejects.toBe(transient);
    expect(plugin.install).toHaveBeenCalledTimes(1);

    shouldFail = false;
    // 没断开就重连：错误原样重放，install() 不再被调用
    await expect(database.connect('local')).rejects.toBe(transient);
    expect(plugin.install).toHaveBeenCalledTimes(1);

    await database.disconnectAll();
    await expect(database.connect('local')).resolves.toBeDefined();
    expect(plugin.install).toHaveBeenCalledTimes(2);

    await disposeDatabase(database);
  });

  it('rejects a local adapter that cannot run the system bootstrap instead of skipping it', async () => {
    const database = createDatabase();
    const base = createMockAdapter(database);
    // 不继承 `AiaoRxAdapterLocalBase` 的自定义适配器对象：基类的默认实现在原型链上被遮成
    // `undefined`。`connect()` 里那句 `as unknown as AiaoRxAdapterLocalBase` 是无校验的，
    // 从前配上 `?.()` 的后果是**静默跳过系统迁移与引导收尾**，不报错也不告警。
    const ducked = Object.assign(Object.create(base) as typeof base, {
      migrateSystemSchema: undefined,
      completeBootstrap: undefined
    });
    database.adapter('local', () => ducked as never);
    database.init();

    await expect(database.connect('local')).rejects.toThrow(
      /local adapter 'local'.*migrateSystemSchema, completeBootstrap/s
    );

    await disposeDatabase(database);
  });

  it('keeps reconcileEntityIndexes optional: the contract marks it so, absence is not a defect', async () => {
    const database = createDatabase();
    const adapter = createMockAdapter(database);
    expect(adapter.reconcileEntityIndexes, '基类把它声明成可选，替身不实现是合法形态').toBeUndefined();
    database.adapter('local', () => adapter);
    database.init();

    await expect(database.connect('local')).resolves.toBe(adapter);

    await disposeDatabase(database);
  });
});
