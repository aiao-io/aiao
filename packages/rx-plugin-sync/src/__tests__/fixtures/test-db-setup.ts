/**
 * @fileoverview 测试数据库配置（unit 层假适配器）
 *
 * ## 测试分层说明（重要 — 避免误判重构）
 *
 * AiaoRx 项目采用两层测试架构：
 *
 * 1. **Unit 层（本包内 `__tests__/`）**：使用 {@link createMockAdapter} —— 只有形状、没有存储的假适配器
 *    - 跑得快、零外部依赖、覆盖**纯逻辑**：query merging / scope filter / entity status / patch 计算 等
 *    - 不验证真实存储行为（SQL/事务/并发/序列）
 *
 * 2. **Integration 层（位于 `packages/rx-adapter-pglite/__tests__/`，41 个 spec）**：使用真 PGlite
 *    - 覆盖**真实业务流**：shop / tree-incremental / cascade-delete / relation-cache / cursor / change-queue
 *    - 适配器特定行为也由各自 adapter 包内 spec 覆盖（wa-sqlite / sqlite / sqliteai / supabase）
 *
 * 共享 fixtures（实体定义 / 清理工具 / Observable 断言）由 `@aiao/rx-test` 提供。
 *
 * ## 与核心 / 历史包那两份的差别（US-025 阶段 C、D）
 *
 * 本包这份在 `init()` 之前多两句 `use()`：`aiaoRxPluginHistory` 与 `aiaoRxPluginSync`。
 * 推拉同步搬进插件之后 `rx.syncManager` 不再由核心装配，而同步插件
 * `inject: ['plugin:history']` —— 少装历史那一句，同步插件整个不会安装，槽位也就不存在。
 * 三份各自成立、不是复制粘贴的遗留：核心那份**有意一个插件都不装**，守的是「不装插件时
 * 核心照样跑得起来」；历史包那份只装历史，守的是「没有同步也能撤销重做」。
 *
 * **不要把 unit 层的 mock 测试改为真集成测试** —— 它们各司其职，
 * mock 是为了快速验证纯逻辑，真行为在 adapter 包里已充分覆盖。
 */

import type {
  AiaoRxChange,
  AiaoRxOptions,
  EntityType,
  IRepository,
  SwitchVersionActions,
  TransactionExecutor
} from '@aiao/rx';
import {
  AiaoRx,
  AiaoRxAdapterLocalBase,
  type AiaoRxMutationsMap,
  type IAiaoRxAdapter,
  type SwitchBranchOptions,
  SyncType,
  type TransactionFun
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { type Observable, of } from 'rxjs';
import { type Mock, vi } from 'vitest';
import { aiaoRxPluginSync } from '../../plugin.js';
import { fakeTableRef } from './fake-table-ref.js';
import { TEST_ENTITIES } from './test-entities.js';

/**
 * 假适配器交给 `getRepository()` 的仓库桩。
 *
 * @remarks
 * 类型是**真的** {@link IRepository}，不是 `as never` 糊出来的：该接口只有五个成员，
 * 全部实现的成本几乎为零，而换来的是「仓库接口一旦加成员，这里立刻编译失败」。
 */
function createStubRepository(): IRepository<EntityType> {
  return {
    find: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    create: vi.fn(async entity => entity),
    update: vi.fn(async entity => entity),
    remove: vi.fn(async entity => entity)
  };
}

/**
 * unit 层用的本地适配器替身。
 *
 * @remarks
 * **它是 {@link AiaoRxAdapterLocalBase} 的真子类，而不是一个被 `as unknown as IAiaoRxAdapter`
 * 强行认领的对象字面量。** 这一条是本文件唯一重要的设计决定：
 *
 * - 强转版本长期实现着 `create` / `update` / `remove` / `findOne` / `findMany` / `count`
 *   —— 真适配器接口里**根本没有这六个方法**，任何依赖它们的用例验证的都是替身自己；
 *   同时缺着 `name` / `version` / `saveMany` / `removeMany` / `mutations` 和本地基类的
 *   全部抽象成员，而 tsc 被那句强转堵住了嘴。
 * - 现在基类往接口里加一个抽象成员，**编译在这里就断**，而不是等到某个用例在运行时
 *   撞见 `undefined is not a function`。
 * - `bootstrapTransaction()` / `migrateSystemSchema()` / `completeBootstrap()` 直接**继承**
 *   基类的真实现。从前是手抄一份并注释「与基类同口径」—— 口径是否真的一致，没有任何东西在保证。
 *
 * 只保留形状，不保留存储：这里没有 Map 后备表。真正的读写语义由 PGlite / wa-sqlite 等
 * adapter 包的集成层验证，unit 层复制一份内存实现只会多出一个谁都不信的第三方版本。
 *
 * 不实现可选的 `rawQuery` —— 它在接口里就是可选的，而 `Repository.rawQuery()` 在适配器
 * 没有它时抛「not supported」。补一个假的等于把那条路径永久遮住。
 */
export class MockLocalAdapter extends AiaoRxAdapterLocalBase implements IAiaoRxAdapter {
  /**
   * 所有 `getRepository()` 调用共享同一个仓库桩。
   *
   * @remarks
   * 稳定的对象标识是用例依赖的：多处用例先取一次默认仓库，再用
   * `mockImplementation` 只替换某个实体的仓库、其余原样返回。每次新建会让这种
   * 「只替换一个」的写法退化成「每次都换」。
   */
  readonly #repository = createStubRepository();

  name = 'mock';

  connect: Mock<() => Promise<IAiaoRxAdapter>> = vi.fn(async () => this);

  disconnect = vi.fn<() => Promise<void>>(async () => undefined);

  version = vi.fn<() => Promise<string>>(async () => 'mock');

  /**
   * 远端身份：`createTestDBWithRemote()` 拿本替身兼任远端，同步入口会先核对它。
   *
   * @remarks
   * 本地基类没有这个成员，是远端基类的抽象成员；替身两头都要演，所以在这里补上。
   */
  backendId = vi.fn<() => Promise<string>>(async () => 'mock-backend');

  isTableExisted = vi.fn<(EntityType: EntityType) => Promise<boolean>>(async () => false);

  createTables = vi.fn<(EntityTypes: EntityType[], entities?: InstanceType<EntityType>[]) => Promise<boolean>>(
    async () => true
  );

  switchBranch = vi.fn<(options: SwitchBranchOptions) => Promise<void>>(async () => undefined);

  getAiaoRxChangeSequence = vi.fn<() => Promise<number>>(async () => 0);

  mergeChanges = vi.fn<
    (
      actions: SwitchVersionActions,
      localChanges?: Omit<AiaoRxChange, 'id'>[],
      disableTriggers?: boolean
    ) => Promise<number | void>
  >(async () => undefined);

  getMetadataByIds = vi.fn<(entityName: string, ids: string[]) => Observable<Map<string, string>>>(() => of(new Map()));

  upsertMany = vi.fn<(entityName: string, data: unknown[]) => Observable<void>>(() => of(undefined));

  deleteByIds = vi.fn<(entityName: string, ids: string[]) => Observable<void>>(() => of(undefined));

  saveMany = vi.fn<(entities: InstanceType<EntityType>[]) => Promise<InstanceType<EntityType>[]>>(
    async entities => entities
  );

  removeMany = vi.fn<(entities: InstanceType<EntityType>[]) => Promise<InstanceType<EntityType>[]>>(
    async entities => entities
  );

  mutations = vi.fn<(options: AiaoRxMutationsMap<EntityType>) => Promise<InstanceType<EntityType>[]>>(async options =>
    [...options.create.values(), ...options.update.values(), ...options.remove.values()].flatMap(set => [...set])
  );

  /**
   * 全包唯一一处「窄转」，理由在类型系统本身，不在这个替身。
   *
   * @remarks
   * 真签名的返回值是**调用方**挑的类型参数（`getRepository<T, RT>(…): RT`），而 vitest 的
   * `Mock<T>` 把调用签名重写成 `(...args: MockParameters<T>) => MockReturnType<T>` ——
   * 泛型在这一步就被抹平了，任何 `Mock<…>` 都不可能满足一个返回 `RT` 的成员。
   *
   * 所以这里把两半拼起来：调用签名取**真接口上的那一个**（`IAiaoRxAdapter['getRepository']`，
   * 接口一改这里就崩），mock 那套方法取 `Mock<…>`。转换发生在两个描述同一个值的类型之间，
   * 不是拿它盖住某个缺失的成员 —— 与被删掉的 `as unknown as IAiaoRxAdapter` 完全是两回事。
   */
  getRepository: IAiaoRxAdapter['getRepository'] & Mock<(EntityType: EntityType) => IRepository<EntityType>> = vi.fn(
    () => this.#repository
  ) as IAiaoRxAdapter['getRepository'] & Mock<(EntityType: EntityType) => IRepository<EntityType>>;

  /**
   * 事务替身：把回调放进一个最小 {@link TransactionExecutor} 里同步跑掉，不做任何隔离。
   *
   * @remarks
   * executor 的 `getRepository` / `saveMany` / `removeMany` / `mutations` 一律转发回适配器
   * 自身，因此「打桩 `adapter.getRepository` 再断言事务内读写」的既有用例语义不变。
   */
  transaction = vi.fn<(fun: TransactionFun, transactionLog?: boolean) => Promise<unknown>>(async fun => {
    const executor: TransactionExecutor = {
      id: 'mock-executor',
      state: 'active',
      tableSet: this.tableSet,
      query: vi.fn(async () => ({ rowsAffected: 0, rows: [], columns: [] })),
      tableRef: fakeTableRef,
      mutations: options => this.mutations(options as AiaoRxMutationsMap<EntityType>),
      getRepository: EntityType => this.getRepository(EntityType),
      saveMany: entities => this.saveMany(entities),
      removeMany: entities => this.removeMany(entities),
      mergeChanges: async (actions, localChanges, disableTriggers) => {
        await this.mergeChanges(actions, localChanges, disableTriggers);
      },
      run: fn => fn(executor)
    };
    return fun(executor);
  });
}

/**
 * 创建假适配器。
 *
 * @param rx - 该适配器所属的数据库实例
 *
 * @remarks
 * `rx` 是**必填**的，因为 {@link AiaoRxAdapterLocalBase} 的构造函数就要它，而真适配器
 * 一律经 `AdapterFactory`（`rx.adapter(name, db => new XxxAdapter(db))`）拿到同一个实例。
 * 替身自己造一个占位数据库会让 `adapter.rx` 指向一个谁都没在用的对象 —— 那比 `undefined`
 * 更难查。注册时照真适配器的写法传工厂参数即可：`db => createMockAdapter(db)`。
 */
export function createMockAdapter(rx: AiaoRx): MockLocalAdapter {
  return new MockLocalAdapter(rx);
}

/**
 * 测试数据库选项
 */
export interface TestDBOptions {
  /** 数据库名称（默认生成唯一名称） */
  dbName?: string;
  /** 要注册的实体类（默认使用 TEST_ENTITIES） */
  entities?: EntityType[];
}

/**
 * 创建测试用 AiaoRx 实例
 *
 * @example
 * ```ts
 * const { rx, cleanup } = await createTestDB();
 * // ... run tests
 * await cleanup();
 * ```
 */
export async function createTestDB(options: TestDBOptions = {}): Promise<{
  rx: AiaoRx;
  adapter: MockLocalAdapter;
  cleanup: () => Promise<void>;
}> {
  const { dbName = `test-db-${Date.now()}-${Math.random().toString(36).slice(2)}`, entities = TEST_ENTITIES } = options;

  const rxOptions: AiaoRxOptions = {
    dbName,
    entities,
    sync: {
      local: {
        adapter: 'sqlite'
      },
      type: SyncType.None
    }
  };

  const rx = new AiaoRx(rxOptions);
  const adapter = createMockAdapter(rx);

  rx.adapter('sqlite', () => adapter);
  // 顺序随意：宿主按 `inject` 拓扑排序，历史插件一定先于同步插件装完。
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.init();
  // `init()` 之后**还不能**读 `rx.syncManager`：同步插件声明了 `inject: ['plugin:history']`，
  // 而历史插件的状态要等它自己的 `install()` 落地才转 `active`，同步插件的 `install()`
  // 因此排在 `init()` 之后的微任务里。`connect()` 是这条链唯一的公开静止点——它内部
  // `await` 调度器 settle，返回时本纪元该装的插件全部装完。
  await rx.connect('sqlite');

  // 经 `rx.disconnectAll()` 拆，而不是直接叫 `adapter.disconnect()`：
  // 后者只关了连接，插件销毁、gateway、syncManager、全局监听器全部留在原地，
  // 泄漏会跨用例累积到下一个 spec 里去。
  const cleanup = async (): Promise<void> => {
    await rx.disconnectAll();
  };

  return { rx, adapter, cleanup };
}

/**
 * 创建带有远程同步配置的测试数据库
 */
export async function createTestDBWithRemote(options: TestDBOptions = {}): Promise<{
  rx: AiaoRx;
  localAdapter: MockLocalAdapter;
  remoteAdapter: MockLocalAdapter;
  cleanup: () => Promise<void>;
}> {
  const { dbName = `test-db-${Date.now()}-${Math.random().toString(36).slice(2)}`, entities = TEST_ENTITIES } = options;

  const rxOptions: AiaoRxOptions = {
    dbName,
    entities,
    sync: {
      local: {
        adapter: 'sqlite'
      },
      remote: {
        adapter: 'remote'
      },
      type: SyncType.Full
    }
  };

  const rx = new AiaoRx(rxOptions);
  const localAdapter = createMockAdapter(rx);
  const remoteAdapter = createMockAdapter(rx);

  rx.adapter('sqlite', () => localAdapter);
  rx.adapter('remote', () => remoteAdapter);
  // 顺序随意：宿主按 `inject` 拓扑排序，历史插件一定先于同步插件装完。
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.init();
  // 同 `createTestDB()`：等本地适配器连上，插件安装才尘埃落定。远端不在这里连——
  // 用例各自决定要不要连，提前连会把「离线起步」那一类场景测没了。
  await rx.connect('sqlite');

  const cleanup = async (): Promise<void> => {
    await rx.disconnectAll();
  };

  return { rx, localAdapter, remoteAdapter, cleanup };
}

/**
 * 等待微任务队列清空
 */
export function flushMicrotasks(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * 等待指定时间
 */
export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
