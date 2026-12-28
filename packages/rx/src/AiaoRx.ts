import { isPromise, LifecycleScope } from '@aiao/utils';
import { BehaviorSubject, defer, distinctUntilChanged, filter, map, Observable, shareReplay, switchMap } from 'rxjs';
import { AiaoRxError, AiaoRxLocalAdapterCapabilityError } from './AiaoRxError.js';
import type { WorkingTreeCaptureHook } from './capture/capture-interceptor.js';
import { holdStoragePresence } from './device-data/storage-presence.js';
import { EntityManager } from './entity/entity-manager.js';
import { assertAiaoRxAccessOptions, assertSystemEntityPermissions } from './entity/entity-permissions.js';
import { EntityType } from './entity/entity.interface.js';
import { SyncType } from './entity/metadata-options.interface.js';
import { selectPrimaryAdapter } from './entity/primary-adapter.js';
import { getEntityStorageMetadata, snapshotEntityStorage } from './entity/storage-override.js';
import { assertNoSystemEntityOverride, snapshotSyncOverrides } from './entity/sync-override.js';
import { AiaoRxTabsGateway } from './gateway/AiaoRxTabsGateway.js';
import { AiaoRxGrants } from './grants/grants.js';
import { ReachabilityMonitor } from './network/reachability.js';
import { assertPluginDependencyGraph, resolveUniqueProvider } from './plugin/dependency-graph.js';
import { PluginDependencyScheduler } from './plugin/dependency-scheduler.js';
import {
  missingQueryCacheEngineError,
  type QueryCacheEngineFactory
} from './repository/query-cache-engine.interface.js';
import {
  missingQueryCacheOutboxError,
  type QueryCacheOutboxProvider
} from './repository/query-cache-outbox.interface.js';
import {
  AdapterFactory,
  AiaoRxAdapterLocalBase,
  AiaoRxAdapterName,
  AiaoRxAdapters,
  IAiaoRxAdapter,
  LocalAiaoRxAdapter,
  RemoteAiaoRxAdapter,
  RepositoryInstance
} from './rx-adapter.js';
import {
  AiaoRxEvent,
  AiaoRxEventMap,
  PEER_LEFT_EVENT,
  RemoteEntityInvalidatedEvent,
  TRANSACTION_BEGIN,
  TRANSACTION_COMMIT,
  TRANSACTION_ROLLBACK
} from './rx-events.js';
import { assertValidSystemContribution, type AiaoRxSystemContribution } from './rx-plugin-system.js';
import { AiaoRxPluginDependency, IAiaoRxPlugin, Plugin } from './rx-plugin.js';
import { getEntityMetadata, uuid } from './rx-utils.js';
import { AiaoRxContext, AiaoRxOptions, MigrationType } from './rx.interface.js';
import {
  awaitPluginInstalls,
  createPluginScope,
  destroyPlugin,
  discardPluginScope,
  freezeConfig,
  installOnePlugin,
  installPlugin,
  releaseConnectionScope,
  resetPluginScheduling,
  trackPluginInstall,
  unregisterRepository,
  type PluginLifecycleHost
} from './rx.plugin-lifecycle.js';
import { assertLocalAdapterCapabilities, isLocalAdapter, isTransactionEvent } from './rx.private.js';
import {
  emitEvent,
  handleTransactionBegin,
  handleTransactionCommit,
  handleTransactionRollback,
  runIsolated
} from './rx.transaction.js';
import type { AiaoRxConfig, EventListener, IRepositoryConfig, TransactionContext } from './rx.types.js';
import { SchemaManager } from './schema/SchemaManager.js';
import type { BranchMaterializationSource } from './sync-contract/branch-materialization-source.js';
import { createEntitySyncResolver, type EntitySyncResolver } from './sync-contract/entity-sync-resolver.js';
import { SyncStateHub } from './sync-state.js';
import { ACTIVE_BRANCH_KEY, MAIN_BRANCH_ID } from './system/active-branch-guard.js';
import {
  BOOTSTRAP_FINGERPRINT_PREFIX,
  bootstrapFingerprintName,
  clearBootstrapFingerprintsSql,
  computeBootstrapFingerprint,
  isBootstrapComplete,
  readBootstrapFingerprints
} from './system/bootstrap-fingerprint.js';
import { AiaoRxBranch } from './system/branch.js';
import { assertClaimedCapabilities } from './system/capability-watermark.js';
import { declaresStorageConstraints } from './system/constraint-drift.js';
import {
  assertAiaoRxIdentity,
  assertCallerIdentity,
  assertIdentityBinding,
  getAiaoRxIdentityKeys,
  identityClaimName,
  identityWatermarkName,
  type AiaoRxIdentity,
  type AiaoRxIdentityKeys,
  type CallerIdentityReporter
} from './system/identity-binding.js';
import {
  applyMigrations,
  createMigrationWatermarks,
  retryMigrationClaims,
  runMigrations
} from './system/migration-runner.js';
import { AiaoRxMigration, isUniqueConstraintViolation } from './system/migration.js';
import { createSystemMigrations } from './system/migrations/index.js';
import { sha256Hex } from './system/sha256.js';
import { CORE_SYSTEM_ENTITIES, isSystemEntity, registerSystemEntities } from './system/system-entities.js';
import { WorktreeTableSet } from './system/worktree-table-set.js';
import type { TransactionExecutor } from './transaction/transaction-executor.interface.js';
import { RX_DB_NAME_SUFFIX, RX_VERSION } from './version.js';
export type { IRepositoryConfig } from './rx.types.js';

/**
 * AiaoRx 是个单例对象，负责管理插件、适配器、事件以及上下文等全局功能
 * 全局只能创建一个 AiaoRx 实例，所有 entity 都通过这个实例进行管理
 * 所有 Entity 的 Class 也只能被注册一次
 */
export class AiaoRx {
  #local_adapter_sub = new BehaviorSubject<string>('');
  /** 本实例挂的那一套业务表（US-314），见 {@link AiaoRx.mountWorktreeTableSet} */
  #worktree_table_set: WorktreeTableSet = WorktreeTableSet.MAIN;
  /** {@link AiaoRx.worktreeTableSet$} 的源：换挂收尾、实体缓存清空之后才发（US-314 B2.3） */
  readonly #worktree_table_set$ = new BehaviorSubject<WorktreeTableSet>(WorktreeTableSet.MAIN);
  #remote_adapter_sub = new BehaviorSubject<string>('');
  #config!: AiaoRxConfig;

  #rx_initialized = false;

  /**
   * 停机窗口标记：{@link AiaoRx.#shutdown} 一进来就置位，与 `#rx_initialized` 一起复位。
   *
   * @remarks
   * `#rx_initialized` 在整个异步拆卸期间都还是 `true`——它标的是「本纪元已初始化」，
   * 复位必须等拆完。于是拆卸的这段时间里两个判断重合不了：已初始化 ≠ 可以往里装东西。
   * 少了这个标记，窗口内的 `use()` 会把插件装进正在释放的纪元（随后被总闸一起释放），
   * 或者更糟——`#ensure_connection_scope()` 在 {@link AiaoRx.#release_connection_scope}
   * 置空之后建出一个**脱离本次停机**的新作用域，安装在停机结束后继续跑，而这一纪元
   * 已经没有任何拆卸入口会经过它了。
   */
  #shutting_down = false;

  /**
   * 正在进行的那一轮 {@link AiaoRx.#shutdown}，拆完即清。
   *
   * @remarks
   * 停机有两个入口：单点 `disconnect()` 断掉最后一个已连接适配器，以及 `disconnectAll()`。两者会重叠——
   * 单点停机卡在插件销毁上时进来一个 `disconnectAll()`，或两次 `disconnectAll()` 并发。各跑一轮的话，
   * legacy 插件的 `destroy()` 会被调两次（作用域只摘得掉一次，`everInstalled` 要到收尾才复位）；
   * 先跑完的那一轮复位之后实例已经可以重连，迟到的那一轮醒来接着拆的就是新纪元。后到的一律共用这一轮。
   */
  #shutdown_running: Promise<void> | undefined;

  /**
   * 终态标记：{@link AiaoRx.destroy} 置位，**不复位**。
   *
   * @remarks
   * 与 `#shutting_down` 是两回事。停机窗口是可逆的——`#shutdown()` 把实例复位成
   * 「可重新 `init()`」，重连拿到的是一个新纪元。而 `destroy()` 释放的是**跟随实例**的
   * 那部分资源（{@link AiaoRx.reachability} 的退避定时器与状态流、
   * {@link AiaoRx.syncState} 的上游订阅），它们没有第二次装配的入口，复位就等于交出空壳。
   */
  #destroyed = false;

  #repository_config_map = new Map<string, IRepositoryConfig>();

  /**
   * QueryCache 读引擎工厂 —— 由 `@aiao/rx-plugin-querycache` 经 {@link AiaoRx.queryCacheEngine} 填入。
   *
   * @remarks
   * 与 {@link AiaoRx.#repository_config_map} 同为插件注册槽，但**不做成表**：策略轴的
   * `SyncType` 是闭合联合（US-025 Out of Scope），这个槽的成员恒为 QueryCache 一个。
   * 做成表只会凭空造出一个没人能往里加第二项的注册表。
   */
  #query_cache_engine: QueryCacheEngineFactory | undefined;

  /**
   * 查询出站队列提供者 —— 由 `@aiao/rx-plugin-sync` 经 {@link AiaoRx.queryCacheOutbox} 填入。
   *
   * @remarks
   * 与 {@link AiaoRx.#query_cache_engine} 是同一条策略轴上的两半，不合并成一个槽：
   * 读引擎与出站队列分属两个包，装了一个不蕴含装了另一个（只推不读、只读不写的
   * 配置都是合法的应用形态），合并成一槽会逼着两个插件互相依赖。
   */
  #query_cache_outbox: QueryCacheOutboxProvider | undefined;

  /**
   * metadata-only 分支的首次物化来源 —— 由 `@aiao/rx-plugin-sync` 经
   * {@link AiaoRx.branchMaterializationSource} 填入。
   *
   * @remarks
   * 工作树插件切到 metadata-only 分支时来这里取。两个插件互不依赖，这一格是它们唯一的会合点；
   * 一条连接至多一个来源，见 {@link AiaoRx.branchMaterializationSource}。
   */
  #branch_materialization_source: BranchMaterializationSource | undefined;

  #plugin_map = new Map<Plugin, IAiaoRxPlugin>();

  /**
   * 已注册的系统贡献，按能力名去重。
   *
   * @remarks
   * 同时是「未认领能力守卫」的认领集合：键就是能力名。因此它必须在**任何适配器动作之前**
   * 填好——守卫要在既有库的第一次写之前跑，而贡献的表要跟新库的建表同批出来。
   * 填充点是 {@link AiaoRx.use}，见那里的 fail-closed 判定。
   */
  #system_contributions = new Map<string, AiaoRxSystemContribution>();

  /**
   * 本实例的插件贡献的系统表，按 {@link AiaoRx.use} 顺序。
   *
   * @remarks
   * 与模块级登记簿（`system-entities.ts`）分开的理由是两者回答的问题不同：登记簿回答
   * 「这个类是不是系统表」，必须是模块级的——`isSystemEntity()`（`system/system-entities.ts`）有跨包消费者，它们
   * 手里没有 AiaoRx 实例。这份则回答「**这个库**该建哪些系统表」，而那必须按实例算。
   *
   * 混用的代价是跨实例污染：登记簿只增不减，拿它去注入会让进程里任何一个库 `use()` 过的
   * 贡献落到**所有**库上——没装插件的库被建出一整套自己既不写也不拦的表，还要吃它们的迁移，
   * 而它在类型上与真正装了插件的库完全一样。
   *
   * 按类引用去重，不按身份：身份撞车（同 `namespace:name` 的两个不同类）该由
   * {@link SchemaManager.init} 当场抛「实体命名冲突」，在这里按身份吞掉会把它变成静默缺表。
   */
  #contributed_system_entities: EntityType[] = [];

  /**
   * 插件名 → 同名候选（按 {@link AiaoRx.use} 顺序），`plugin:*` 依赖的唯一解析来源。
   *
   * @remarks
   * 存**数组**而不是单值：重名本身不是错（D4），只有该名字真被 `plugin:*` 注入时才无从裁决，
   * 那一刻要把全部候选列进错误里，使用者才知道是哪两个包撞了名。
   * 名字索引整个留在宿主侧 —— 调度器按实例引用记账（INV-3），它不需要认识任何名字。
   */
  #plugin_by_name = new Map<string, IAiaoRxPlugin[]>();

  /**
   * 插件激活状态与安装 Promise 的唯一持有者。
   *
   * @remarks
   * 「什么时候装哪个插件」全部收口在这里，`#install_one_plugin` / `#destroy_plugin`
   * 都不做纪元比较（US-015 实现约束）。宿主只提供四件事：解析依赖、建作用域、
   * 释放作用域、跑 `install()`。
   */
  #scheduler: PluginDependencyScheduler = new PluginDependencyScheduler({
    resolveDependency: dependency => this.#resolve_dependency(dependency),
    createScope: plugin => this.#create_plugin_scope(plugin),
    releaseScope: (plugin, scope) => this.#discard_plugin_scope(plugin, scope),
    runInstall: (plugin, scope) => this.#track_plugin_install(plugin, scope)
  });

  /**
   * 连接纪元作用域与上一纪元尚未结算的释放。
   *
   * @remarks
   * `scope` 是「本次连接期间产生的宿主改动」的总闸。`#shutdown()` 里即便 {@link AiaoRx.#destroy_plugin}
   * 漏掉了谁，这一闸也会把整棵子树释放掉，并把字段置空——**不跨纪元复用**是 `init()` 能重跑的前提。
   *
   * `init()` 建、`#shutdown()` 释放。抽到盒子里是为了让 {@link PluginLifecycleHost}
   * 能写回，而不把 `#` 字段泄漏出本类。
   *
   * `release` 存在的唯一理由是 `init()` 是**同步** API：失败回滚只能 `void` 掉释放 Promise
   * （见 {@link AiaoRx.#release_connection_scope}），而紧接着的**同步**重试是被明确支持的路径
   * （修好 repository 配置后再 `init()` 一次）。此时上一纪元的撤销动作大多还排在微任务里——
   * 逆序释放只有**最后登记**的那一条落在同步段内，其余都在 `await` 之后。
   *
   * 插件普遍用「某个实例字段是否有值」判断「本纪元已装」（`workspace` 的 store、
   * `storage` 挂在 `rx` 上的属性）。不等这批撤销跑完就开新纪元，守卫读到的是上一纪元的
   * 残值，`install()` 直接跳过；随后旧撤销再把字段清空，新纪元就成了一个什么都没登记的空壳，
   * 而且**不报错**。所以新纪元的 `install()` 统一在这个 Promise 之后才执行。
   */
  #connection: { scope?: LifecycleScope; release?: Promise<void> } = {};

  /**
   * 插件 → 它在本纪元的激活作用域。
   *
   * @remarks
   * 与调度器里的安装记录一样按纪元清空。不放到插件实例上：插件实例跨纪元存活
   * （`#plugin_map` 不清），作用域不跨纪元存活，放一起必然读到上一轮的死对象。
   */
  #plugin_scopes = new Map<IAiaoRxPlugin, LifecycleScope>();

  /** 插件生命周期宿主：构造函数在 `#config` 赋值后创建，getter 捕获类实例。 */
  #pluginHost!: PluginLifecycleHost;

  #connected_sub = new BehaviorSubject<boolean>(false);

  #event_map = new Map<keyof AiaoRxEventMap, Set<EventListener<AiaoRxEvent>>>();

  /**
   * 多 Tab 通信网关
   *
   * @remarks
   * `#shutdown()` 后会被清空 —— 已销毁的网关不能继续对外暴露状态（如 {@link firstConnectedAt}），
   * 也不能被重连复用（其 `LeaderElection` 已 dispose，再次 `elect()` 会抛错）。
   */
  #gateway?: AiaoRxTabsGateway;

  /** 本实例的创建时刻：还没有网关给出会话起点时拿它当起点 */
  readonly #created_at = new Date();

  /** 库最近一次完整引导收尾的时刻，取自引导指纹那一行；应用迁移的写入都在它之前 */
  #bootstrapped_at?: Date;

  /**
   * 事件系统初始化状态标记
   *
   * @remarks
   * 与 {@link AiaoRx.#rx_initialized} 不同，这个标记**不随断连复位**：
   * 事务监听器只读写实例自身的事务游标，与连接无关，装一次即可覆盖实例整个生命周期。
   * 若跟着 `init()` 重复注册，监听器集合会随重连次数无限增长（它们是匿名箭头函数，
   * 每次都是新实例，`Set` 去重不掉）。
   */
  #event_initialized = false;

  /**
   * 打开中的事务上下文栈
   *
   * @remarks
   * 每个上下文自带身份、嵌套深度与事件队列。此前三者都是全实例各一份，两个适配器
   * 并发 BEGIN 会被当成嵌套：其中一个 ROLLBACK 就能清空另一个的队列。
   * 匿名事务（未带身份）仍共用栈顶那一个上下文，行为与改造前一致。
   */
  #transaction_stack: TransactionContext[] = [];

  #adapters = new Map<string, AdapterFactory>();

  #adapter_map = new Map<string, Promise<IAiaoRxAdapter>>();

  #connect_promise_map = new Map<string, Promise<IAiaoRxAdapter>>();

  /**
   * 适配器名 → 正在进行的拆卸：拆的是哪一份缓存实例，以及拆完的信号。
   *
   * @remarks
   * `disconnect()` / `disconnectAll()` 同步登记、拆完按身份摘除。用途有二：
   * - `connect()` 先查它再查连接缓存：拆卸已经摘掉连接状态、还在等底层 `adapter.disconnect()` 时，
   *   {@link AiaoRx.#connect_promise_map} 里留着的是上一次早已 resolve 的 Promise，命中它就把一个
   *   正在关闭的实例交了出去。拆卸中的同名 `connect()` 改为等它结束再重新引导；
   * - 同一份实例的并发 `disconnect()` 共用一次拆卸，不把同一个连接关两次。
   *
   * `disconnectAll()` 覆盖它开始时缓存着的每个名字：卡在插件释放上的单点 `disconnect()` 由它接管，
   * 拆完即摘，重连不必等那条可能永远等不到的旧释放。两边重叠的那部分——停机本身与关同一个实例——
   * 不另跑一遍，共用进行中的那一次（见 {@link AiaoRx.#shutdown_running}、{@link AiaoRx.#close_adapter}）。
   */
  #teardown_map = new Map<string, { readonly adapter: Promise<IAiaoRxAdapter>; readonly done: Promise<void> }>();

  /** 适配器实例 → 正在进行的 `adapter.disconnect()`，关完即清（见 {@link AiaoRx.#close_adapter}）。 */
  #closing_adapters = new WeakMap<IAiaoRxAdapter, Promise<void>>();

  /**
   * 适配器名 → 连接纪元。
   *
   * @remarks
   * `disconnect()` / `disconnectAll()` 推进它，`connect()` 在同步段取一次快照，并在引导链的
   * 每个 await 边界比对（见 {@link AiaoRx.#assert_connect_alive}）。少了这层比对，引导链会在
   * 拆卸**完成之后**才醒来并调用 {@link AiaoRx.#set_adapter_connected}，把刚断开的适配器重新
   * 标成已连接——`disconnect()` 于是成了一句没有效力的声明：调用方以为停机完成，
   * 而 `#shutdown()` 根本没被触发（拆卸时它还不在已连接集合里），插件、网关与查询缓存全部留存。
   *
   * 断开后立刻重连时更糟：旧链路的写回排在新链路之后，{@link AiaoRx.#connected_adapter_instances}
   * 最终留下的是那个已经关掉的实例，而它正是 {@link AiaoRx.localAdapterSync} 交给插件的东西。
   *
   * 永远只增不清。跟着 `#shutdown()` 复位就等于让在飞的旧链路重新对上自己的快照，
   * 这张表要挡的恰恰是那一条链。
   */
  #connect_epochs = new Map<string, number>();

  /**
   * 已成功 `connect()` 的适配器名。
   *
   * @remarks
   * 全局拆卸的时机必须按「已连接」判定，不能用 `#adapter_map.size`：后者统计的是「已实例化」，
   * 而 `localAdapter$` / `remoteAdapter$` 的订阅会经 {@link AiaoRx.getAdapter} 把从未 `connect()`
   * 的适配器也塞进去。用 map 大小判断时，唯一连接的适配器断开会被误判成「还有别的适配器在」，
   * 插件与 gateway 就永远拆不掉。
   *
   * 只能经 {@link AiaoRx.#set_adapter_connected} 增删 —— 它负责同步推送
   * {@link AiaoRx.#adapter_connected_sub}，直接改这个 Set 会让订阅者读到陈旧值。
   */
  #connected_adapters = new Set<string>();

  /**
   * 已连接适配器名 → **实例引用**。
   *
   * @remarks
   * 与 {@link AiaoRx.#connected_adapters} 一一对应，增删点完全相同。多出来的这份是给
   * {@link PluginDependencyScheduler} 用的：依赖纪元按实例引用判定（US-015 INV-3），
   * 只看名字会漏掉「同名换了新实例」这一类变化——名字没变、布尔位没变，而插件手里
   * 握着的却是一条已经作废的连接。
   *
   * 也是 {@link AiaoRx.localAdapterSync} 的唯一数据源：插件读到的一定是调度器为本纪元
   * 绑定的那个实例，而不是按名字重新解析出来的另一个。
   */
  #connected_adapter_instances = new Map<string, IAiaoRxAdapter>();

  /** {@link AiaoRx.#connected_adapters} 的快照流，供 {@link AiaoRx.adapterConnected$} 派生。 */
  #adapter_connected_sub = new BehaviorSubject<ReadonlySet<string>>(new Set<string>());

  /**
   * 还在引导中的 `connect()` 数量。
   *
   * @remarks
   * 只服务一件事：判断「依赖来源是否已经尘埃落定」，即
   * {@link PluginDependencyScheduler.reportUnsatisfied} 的开闸条件。计数在 `connect()` 同步段自增，在该适配器
   * **建表完成、置位已连接之后**归零一次——不是在整条 `connect()` 结束时，因为那时插件
   * 安装已经跑完了，报告永远等不到开闸。
   *
   * 并行 `connect('local')` / `connect('remote')` 时这个计数是唯一能把两条链联系起来的东西：
   * 先落地的那条看到计数不为零就闭嘴，声明了 `adapter:remote` 的插件才不会在 remote 还在
   * 建表的时候被喊一句「装不上」。
   */
  #bootstrapping_connects = 0;

  /**
   * AiaoRx 上下文
   */
  #context: AiaoRxContext = {};

  /** `init()` 或重新连接时自动生成的客户端编号；应用自己指定编号时一直为空 */
  #generated_client_id: string | undefined;

  /** 当前的客户端编号已经配着一次本地库连接用过了，见 {@link AiaoRx.#renew_client_id} */
  #client_id_used = false;

  /**
   * 本地适配器
   *
   * @remarks
   * 缓存带引用计数：订阅者归零时连同缓冲一起释放。无 `refCount` 的 `shareReplay(1)` 会把
   * 首个适配器实例钉在缓冲里直到实例销毁 —— 断连重连后每个仓储都会拿到那个已断开的旧适配器。
   * 释放后重新订阅会走回 {@link AiaoRx.getAdapter}，它自身有 `#adapter_map` 缓存，不会重复建实例。
   *
   * `distinctUntilChanged` 必须排在 `filter` **之前**：断连时 `#shutdown()` 会把适配器名复位成 `''`，
   * 只有让这个空值参与去重，重连时同名的适配器才会被认作一次变化并重新求值。反过来先 filter，
   * 空值被吞掉，去重看到的永远是同一个名字，仍在订阅中的实时查询就会一直挂在已断开的适配器上。
   */
  /**
   * {@link AiaoRx.worktreeTableSet} 的流：订阅时先交出当前那一套，换挂时发出新的一套（US-314 B1.4）
   *
   * @remarks
   * 换挂收尾之后才发：实体缓存已经清空、活查询已经开始按新那套重跑（US-314 B2.3）。订阅方拿到信号按新那套重填自己的缓存
   * （草稿、全文检索的句柄），不会被随后的清空抹掉。
   */
  public readonly worktreeTableSet$: Observable<WorktreeTableSet> = this.#worktree_table_set$.asObservable();

  public readonly localAdapter$: Observable<LocalAiaoRxAdapter> = this.#local_adapter_sub.asObservable().pipe(
    distinctUntilChanged(),
    filter(Boolean),
    switchMap(localAdapter =>
      defer(() => this.getAdapter(localAdapter)).pipe(map(adapter => adapter as LocalAiaoRxAdapter))
    ),
    shareReplay({ bufferSize: 1, refCount: true })
  );

  /**
   * 远程适配器
   *
   * @remarks
   * 缓存语义同 {@link AiaoRx.localAdapter$}。
   */
  public readonly remoteAdapter$: Observable<RemoteAiaoRxAdapter> = this.#remote_adapter_sub.asObservable().pipe(
    distinctUntilChanged(),
    filter(Boolean),
    switchMap(localAdapter =>
      defer(() => this.getAdapter(localAdapter)).pipe(map(adapter => adapter as RemoteAiaoRxAdapter))
    ),
    shareReplay({ bufferSize: 1, refCount: true })
  );

  /**
   * 连接状态 Observable
   *
   * @remarks
   * 这是**全实例聚合**信号：任意一个适配器连上就是 `true`。要等某个具体适配器的表结构就绪，
   * 必须用 {@link AiaoRx.adapterConnected$} —— 多适配器配置下，远程适配器先连上就会把这里
   * 置 `true`，此时本地适配器可能还停在 `createTables()`。
   *
   * 去重后发射：多适配器下每一次单独的连/断都会重算聚合值，但聚合值没变时不该通知订阅者。
   */
  public readonly connected$ = this.#connected_sub.pipe(distinctUntilChanged());

  /**
   * 远端可达性监视器，与 {@link AiaoRx.connected$} **并列**而不是合并。
   *
   * @remarks
   * 两者语义不同：`connected$` 是**适配器生命周期**（某个 adapter 的 `connect()` 完成没有），
   * 而 HTTP 适配器的 `connect()` 不发任何网络请求 —— 断网时它照样报 connected。
   * 合并会让「适配器已连接但网断了」这个最常见的状态变得不可表达，而那正是
   * local-first 写入唯一需要区分的状态。
   *
   * **生命周期跟随实例而不是连接纪元**：`#shutdown()` 把实例复位成「可重新 `init()`」，
   * 但网络并不会因为某个适配器断开而重置。在这里 `destroy()` 会让复位后的实例拿到一个
   * 永远停在旧状态、`report()` 也不再生效的监视器。
   */
  public readonly reachability = new ReachabilityMonitor();

  public readonly schemaManager!: SchemaManager;

  public readonly entityManager!: EntityManager;

  /**
   * 同步状态汇聚面：网通不通、还有多少没推上去、这会儿在不在推、上一次错在哪、上一次谁判负。
   *
   * @remarks
   * 三框架的 `useSyncState()` 直接绑这一份快照。生命周期与 {@link AiaoRx.reachability} 同理 ——
   * 跟随实例而不是连接纪元，`#shutdown()` 不销毁它：面板要在断连期间继续显示「离线、待推 N 条」，
   * 那正是它最该出声的时候。
   */
  public readonly syncState!: SyncStateHub;

  /**
   * 授权快照：调用者在各作用域上有哪些成员权限（US-029）
   *
   * @remarks
   * 声明了规则形式写权限（`permissions: { update: { requires: 'edit' } }`）的实体，公开写入口按它判定；
   * 未取到时一律拒绝。快照写进本地库，`connect()` 打开既有库时读回。生命周期跟随实例，断连不清：
   * 它属于这个库，重连读回的就是同一份。
   */
  public readonly grants: AiaoRxGrants;

  /**
   * 本实例的实体同步配置解析器 —— 「某个实体在这个库里走哪种同步策略」的唯一答案。
   *
   * @remarks
   * 优先级：`syncOverrides` 里的实例覆盖 > 实体装饰器 `sync` > 库级 `sync`。核心与插件的
   * 同步消费者都必须经它取值，不能自己回读 `metadata.sync`：同一实体在两个实例里可以走
   * 不同策略，元数据上那一份只是装饰器的声明，不是本库的生效配置。
   */
  public readonly entitySync: EntitySyncResolver;

  /**
   * 当前已连接的本地适配器实例，**同步**读取。
   *
   * @returns 本地适配器实例
   * @throws 本地适配器未配置或尚未连接时抛错
   *
   * @remarks
   * 给声明了 `inject: ['adapter:local']` 的插件用：`install()` 被调用时依赖必然已就绪，
   * 再走一次 `await firstValueFrom(localAdapter$)` 只是把一个确定的值绕成异步的。
   *
   * 与 {@link AiaoRx.localAdapter$} 的分工：这里读的是**调度器为本纪元绑定的那个实例**，
   * 而 `localAdapter$` 按名字经 {@link AiaoRx.getAdapter} 重新解析。纪元交替时两者可能
   * 指向不同对象，依赖纪元身份的代码（US-015 INV-3）必须用这个。需要跨纪元持续跟踪
   * 适配器变化的响应式代码仍然用 `localAdapter$`。
   *
   * 未连接时**抛错而不是返回 `undefined`**：没有依赖声明就来同步取适配器是调用方的时序
   * 错误，返回空值只会把它推迟到某个更远的地方再炸。
   */
  public get localAdapterSync(): LocalAiaoRxAdapter {
    const adapterName = this.#config.sync.local?.adapter;
    if (adapterName === undefined) {
      throw new Error('[AiaoRX] local adapter is not configured (sync.local.adapter)');
    }
    const adapter = this.#connected_adapter_instances.get(adapterName);
    if (adapter === undefined) {
      throw new Error(
        `[AiaoRX] local adapter '${adapterName}' is not connected; await connect('${adapterName}') first`
      );
    }
    // 这里不重复判定：能进 #connected_adapter_instances 就说明 `connect()` 的 local 分支
    // 已经过了 assertLocalAdapterCapabilities，缺成员的适配器在那一步就抛掉了。
    return adapter as LocalAiaoRxAdapter;
  }

  get context() {
    return this.#context;
  }

  set context(context: AiaoRxContext) {
    // clientId 是 init() 生成、重新连上本地库时换新、供 pull/push/realtime 自消息过滤动态读取的托管字段
    // （见 pull-repository.ts / pull-batch.ts / AiaoRxAdapterSupabase.ts / handle_supabase_change.ts）。
    // 业务方整体替换 context（如登录后设置 userId）若直接整体覆盖，会把它一起抹掉，
    // 后续拉取会把自己刚推送的变更误判成"他人的变更"。这里合并保留既有 clientId，
    // 其余字段仍按业务传入的对象整体生效（含被省略字段的清除）。
    this.#context = { ...context, clientId: this.#context.clientId ?? context.clientId };
  }

  /**
   * 这次会话从什么时候算起，撤销只看这之后的改动；还不知道时为 `undefined`。
   *
   * @remarks
   * 多个标签页共用最早那一个的连接时刻。库在那之后升级过的话，改取升级收尾的时刻：
   * 应用迁移写的值不是用户的操作，撤销不该碰到。升级时刻记在库里，后打开的标签页读到的是同一个。
   */
  get firstConnectedAt(): Date | undefined {
    const connectedAt = this.#gateway?.firstConnectedAt;
    const upgradedAt = this.#bootstrapped_at;
    return upgradedAt && upgradedAt >= (connectedAt ?? this.#created_at) ? upgradedAt : connectedAt;
  }

  get version() {
    return RX_VERSION;
  }

  get config() {
    return this.#config;
  }

  /**
   * 是否只读实例（{@link AiaoRxOptions.readOnly}）
   *
   * @remarks
   * 只读实例的公开写入口一律抛 {@link AiaoRxReadOnlyError}；工作树插件的只读检出位用它打开快照库。
   */
  get readOnly(): boolean {
    return this.#config.readOnly === true;
  }

  /**
   * 本连接纪元是否已走过 {@link AiaoRx.init}（`connect()` 的第一步）
   *
   * @remarks
   * 实体只在 `init()` 时绑定、建表；往 `config.entities` 补实体的插件靠它判断 `use()` 是否已经太晚。
   * 停机窗口内仍为 `true`，拆完复位为 `false`；`init()` 抛错回滚后同样为 `false`。
   */
  get initialized(): boolean {
    return this.#rx_initialized;
  }

  /**
   * 本实例挂的那一套业务表（US-314 可写检出位）：没换挂过就是主表集
   *
   * @remarks
   * 一个实例同一时刻只挂一套表，状态只存在这里；适配器的 `tableSet` 转读它。
   */
  get worktreeTableSet(): WorktreeTableSet {
    return this.#worktree_table_set;
  }

  /**
   * 已登记的系统贡献，按注册顺序
   *
   * @remarks
   * 给核心内部那些**不在 `connect()` 链路上**、却必须让贡献方插一脚的写入口用——今天只有
   * `version/create-branch.ts`：它在自己的事务里建分支，而贡献方的分支级行必须写进**同一个**
   * 事务（见 {@link AiaoRxSystemContribution.writeBranchRows}）。`connect()` 自己不走这个 getter，
   * 它在局部变量里持有同一份快照。
   *
   * 返回数组而不是内部的 Map：调用方要的是「挨个过一遍」，拿到 Map 只会让它多知道一件
   * 与它无关的事——贡献是按能力名去重的。
   *
   * @internal
   */
  get systemContributions(): readonly AiaoRxSystemContribution[] {
    return [...this.#system_contributions.values()];
  }

  /**
   * **本库**的系统表：核心自带的五张 + 本实例 `use()` 过的插件贡献的那些
   *
   * @remarks
   * 建表这一侧的唯一真相，两个消费者共用：{@link SchemaManager.init} 把它补进
   * `config.entities`，{@link AiaoRx.#ensureSystemTables} 拿它划既有库的系统补建批次。
   * 两处都**不能**改读模块级的 `SYSTEM_ENTITIES`——那份是判定用的活视图，只增不减，
   * 见 {@link AiaoRx.#contributed_system_entities}。
   *
   * 顺序即建表顺序，核心五张在前：贡献方的表允许引用 `AiaoRxBranch`（分支级行就是这么来的），
   * 反过来不成立。
   *
   * 每次返回新数组：`SchemaManager.init()` 会往 `config.entities` 里推东西，拿到内部数组
   * 就等于让它写回这里。
   *
   * @internal
   */
  get systemEntities(): readonly EntityType[] {
    return [...CORE_SYSTEM_ENTITIES, ...this.#contributed_system_entities];
  }

  /**
   * 本库当前生效的工作树捕获钩子；未启用提交能力时为 `undefined`
   *
   * @remarks
   * **这条路不抛。** 它服务的是核心包里那些拦不住、只能由调用点自己接门禁的写入口
   * （`EntityManager.notifyExternalUpdate()` 是第一个，写入口语义矩阵行 11）。那些方法今天在
   * 「没配本地适配器」和「还没连上」的实例上都能调，所以取钩子走**非抛**的
   * {@link AiaoRx.#resolve_adapter_instance}，而不是 {@link AiaoRx.localAdapterSync}——后者在这两种
   * 情形下各抛一次，接上门禁就等于给它们凭空加一个「未连接」异常，而 FR-046 要求未启用能力的库
   * 行为逐字节不变。
   *
   * 钩子挂在**适配器实例**上（{@link AiaoRxAdapterLocalBase.workingTreeCaptureHook}），不在本类里
   * 另存一份：`connect()` / `disconnect()` 会换掉实例，存一份就会在换代之后指着上一纪元的运行时。
   *
   * @internal
   */
  get workingTreeCaptureHook(): WorkingTreeCaptureHook | undefined {
    const adapter = this.#resolve_adapter_instance(this.#config.sync.local?.adapter);
    // 与 localAdapterSync 同一条理由不重复判定：能进 #connected_adapter_instances 就说明
    // `connect()` 的 local 分支已经过了 assertLocalAdapterCapabilities。
    return (adapter as LocalAiaoRxAdapter | undefined)?.workingTreeCaptureHook;
  }

  /**
   * 已连接的本地适配器实例；未配置或尚未连接时为 `undefined`
   *
   * @remarks
   * **这条路不抛**，与 {@link AiaoRx.localAdapterSync} 的分工只在这一点上：那个服务的是
   * 声明了 `inject: ['adapter:local']` 的插件，被调用时依赖必然已就绪，取不到就是调用方
   * 的时序错误，该炸；这个服务的是**事件到达时**才执行的代码 —— 事件什么时候来不由接收方
   * 决定，一条在断连期间飘到的通知不该变成一次异常。
   *
   * 今天的唯一消费方是能力插件的 {@link CAPABILITY_ENABLED_EVENT} 处理器（FR-037）：
   * 处理器本身**同步**把捕获钩子装到本纪元的适配器上——不 `await`，走
   * `await firstValueFrom(localAdapter$)` 会让出一个微任务，而那个缝隙里的写入不留痕迹。
   *
   * 但这只保证处理器自己不让出，不保证处理器**何时**跑：接收端若正处于一笔打开的事务中，
   * {@link AiaoRx.dispatchEvent} 会把这条非事务事件压进队列，直到那笔事务 COMMIT 才派发，
   * 钩子的安装随之延后一个事务窗口。事件不会丢，而且那笔事务本就开始于能力启用之前——
   * 它不需要被新装的钩子看见。
   *
   * 读的是**调度器为本纪元绑定的那个实例**（与 `localAdapterSync` 同一份来源），不是按名字
   * 重新解析：纪元交替时两者可能指向不同对象，而钩子必须装在当前纪元的那一个上。
   *
   * @internal
   */
  get localAdapterIfConnected(): LocalAiaoRxAdapter | undefined {
    const adapter = this.#resolve_adapter_instance(this.#config.sync.local?.adapter);
    // 与 localAdapterSync 同一条理由不重复判定：能进 #connected_adapter_instances 就说明
    // `connect()` 的 local 分支已经过了 assertLocalAdapterCapabilities。
    return adapter as LocalAiaoRxAdapter | undefined;
  }

  /**
   * @param options - AiaoRx 配置选项
   */
  constructor(options: AiaoRxOptions) {
    // 持有自有副本而非调用方对象：原地改名 + 冻结会让调用方读到被改过的 dbName，
    // 同一个 options 常量构造第二个实例时更会在给已冻结属性赋值处抛 TypeError。
    // 后缀取自 {@link RX_DB_NAME_SUFFIX} 而非 `this.version`：库名是用户数据的物理地址，
    // 不能跟着版本号漂。见该常量的 @remarks。
    this.#config = {
      ...options,
      dbName: `${options.dbName}@${RX_DB_NAME_SUFFIX}`,
      entities: [...options.entities]
    };
    // 身份声明在构造时就校验并取自有副本：形状不对不等到连接才发现，之后改调用方的对象也影响不到本实例
    if (options.identity !== undefined) {
      assertAiaoRxIdentity(options.identity);
      this.#config.identity = { scope: options.identity.scope, subject: options.identity.subject };
    }
    // 库级作用域同一个理由（US-039）：构造时校验、取自有副本，调用方的对象不随配置一起被冻结
    if (options.access !== undefined) {
      assertAiaoRxAccessOptions(options.access);
      this.#config.access = { scope: options.access.scope };
    }
    // 覆盖在这里就校验并快照：早于实体绑定与任何数据库写入，之后调用方改原对象也影响不到本实例。
    // 冻结数组与解析器索引出自同一次快照，共用同一批 `sync` 副本
    const overrides =
      options.syncOverrides === undefined ?
        undefined
      : snapshotSyncOverrides(options.syncOverrides, options.entities, isSystemEntity, this.#config.sync);
    if (overrides) this.#config.syncOverrides = overrides.entries;
    if (options.entityStorage !== undefined) {
      this.#config.entityStorage = snapshotEntityStorage(options.entityStorage, options.entities, isSystemEntity);
    }
    // 中间表跟随两端（US-228）：中间表在 init() 时才生成，解析时经 schemaManager 现查两端
    this.entitySync = createEntitySyncResolver(this.#config.sync, overrides?.index, metadata =>
      this.schemaManager.junctionEndpointsOf(metadata)
    );
    this.schemaManager = new SchemaManager(this);
    this.entityManager = new EntityManager(this);
    // changelog 路径的待推数由 `@aiao/rx-plugin-history` 在安装时经
    // `syncState.bindPushableCount()` 接上（US-025 阶段 C）：那条流的主人随连接纪元来去，
    // 而本汇聚器跟随实例，构造期没有也不该有它。
    this.syncState = new SyncStateHub({ online$: this.reachability.online$ });
    this.grants = new AiaoRxGrants(this);
    this.context = { ...this.#config.context };
    this.#pluginHost = this.#createPluginHost();
    this.#freeze_config();
  }

  /**
   * 与远端交换数据之前核对：远端会话的调用者就是本实例声明的身份（US-035）
   *
   * @param remote - 远端适配器
   * @throws `AiaoRxIdentityMismatchError` 远端会话是别的身份
   *
   * @remarks
   * 没有声明 {@link AiaoRxOptions.identity} 时什么都不做，也不问远端。每次都问、不缓存：令牌可能在
   * 两次请求之间换了主人。同步插件在每个与远端交换数据的入口、每一轮落库之前调它。
   *
   * @internal
   */
  async assertCallerIdentity(remote: CallerIdentityReporter): Promise<void> {
    await assertCallerIdentity(this.#config.identity, remote);
  }

  /**
   * 在调用方的事务里把本地库绑定给 `identity`（US-035）：库已绑定这个身份就不写，
   * 绑定行是它在 0.0.29 的旧身份键就换成现行键
   *
   * @param executor - 调用方事务的 executor；绑定行随这个事务一起提交或回滚
   * @param identity - 要绑定的身份；同步插件在没有声明 {@link AiaoRxOptions.identity} 时传第一次同步的会话身份
   * @throws `AiaoRxIdentityMismatchError` 库已绑定别的身份，一行不写
   * @throws `AiaoRxError` 身份不是两个非空字符串
   *
   * @remarks
   * 与打开既有库时的就地绑定同一份写法、同一组行（竞争行 + 绑定行），之后带声明打开时由打开守卫核对。
   * 同步插件只写自己那一行绑定的话，应用之后改为声明身份打开同一个库，打开守卫看不到绑定，会把装着
   * 上一个身份数据的库就地绑给打开它的那个身份（RV-01a2118227d9715ab33e8ef2556bb4b6）。
   *
   * @internal
   */
  async bindIdentity(executor: TransactionExecutor, identity: AiaoRxIdentity): Promise<void> {
    assertAiaoRxIdentity(identity);
    await this.#writeIdentityBinding(executor, getAiaoRxIdentityKeys(identity));
  }

  /**
   * 初始化实例：装配插件、拉起 Schema / Entity / Version 管理器、开网关与事件系统。
   *
   * 幂等：已初始化时直接返回。`connect()` 会在同步段自行调用它，通常无需手动调用。
   *
   * @throws 实例正处于 `#shutdown()` 的拆卸窗口内时抛出。
   *
   * @remarks
   * 任一管理器初始化抛错都会把初始化标志、插件登记与连接作用域一并回滚，
   * 调用方修好问题后重新 `init()` 能真正重跑剩余步骤，而不是被半套状态挡住。
   */
  init() {
    // 拆卸窗口内不能重新初始化：此刻 #rx_initialized 仍为 true，早退会让调用方拿到一个
    // 「已初始化」的承诺，而 #shutdown() 随后会把插件、网关、versionManager 逐个销毁，
    // 留下一个空壳。抛错让调用方等拆卸结束后重来。
    if (this.#shutting_down) {
      throw new Error('[AiaoRX] init() rejected: instance is shutting down');
    }
    // 终态不可逆，与停机窗口分开判：destroy() 之后 reachability / syncState 已经释放，
    // 放行只会交出一个「面板永远停在销毁那一刻」的空壳，而那种故障静默且极难排查。
    // connect() 会把这个同步抛出转成 reject（见其尾部对 init() 的 try/catch）。
    if (this.#destroyed) {
      throw new Error('[AiaoRX] init() rejected: instance is destroyed');
    }
    if (this.#rx_initialized) return;
    // `sync` 在 AiaoRxOptions 上是必填，且 `rx.private.ts` 的 isLocalAdapter 直接
    // 解引用 `options.sync.local`。从前这里写 `|| {}`，同一个字段两套契约：JS 调用方
    // 或反序列化出来的旧配置漏了 sync 时，这里静默当成空对象放行，随后要么在
    // isLocalAdapter 里炸一个看不懂的 TypeError，要么造出一个没有任何适配器的空实例。
    // 在入口点破，错误信息指向真正该改的地方。
    //
    // 校验排在置位之前：它在下面回滚用的 try 之外，置位之后再抛，标志就停在 true，
    // 再次 init() 命中上一行的早退，交出的是一个没装插件、没绑实体的空壳。
    if (!this.#config.sync) {
      throw new Error('[AiaoRX] init() 失败：配置缺少库级 sync，无法确定 local / remote 适配器');
    }
    this.#rx_initialized = true;
    if (!this.#context.clientId) this.#generate_client_id();
    // 初始化本地和远程适配器名称
    const { local, remote } = this.#config.sync;
    if (local) this.#local_adapter_sub.next(local.adapter);
    if (remote) this.#remote_adapter_sub.next(remote.adapter);
    // 安装插件并初始化各个管理器
    // #install_plugin 同步不抛（错误记进调度器的安装记录），故意留在 try 外——
    // Schema/Entity 初始化失败仍只回滚管理器；插件失败由 connect() 传播。
    this.#ensure_connection_scope();
    this.#install_plugin();
    try {
      // 插件贡献的系统表要等 use() 之后才认得出来，构造期那一轮只核得了模块级登记簿
      assertNoSystemEntityOverride(this.#config.syncOverrides ?? [], this.systemEntities);
      // 同一时点核对系统表的权限声明：漏写的表在 UI 上会露出新增 / 编辑 / 删除入口
      assertSystemEntityPermissions(this.systemEntities);
      this.schemaManager.init();
      this.entityManager.init();
      if (this.#config.multiInstance !== false) {
        this.#init_gateway();
        this.#init_storage_presence();
      }
      this.#init_event();
    } catch (error) {
      // 任一步骤抛错，本实例并未真正初始化完成——复位标记，让调用方修复问题
      // （如补齐 repository 配置）后重新 init()/connect() 时能真正重跑剩余步骤，
      // 而不是被这里提前置 true 的标记挡住，之后每次都静默空跑。
      this.#rx_initialized = false;
      // 插件已经装了半套（#install_plugin 在 try 之外），这批登记必须跟着一起回滚，
      // 否则重新 init() 会把第二份登记叠在第一份上。init() 是同步 API 不能 await，
      // 但字段置空发生在同步段内，重跑一定拿到全新作用域。
      void this.#release_connection_scope();
      // 与上一行同步成对：作用域没了而调度记录还停在 active，重新 init() 时调度器会认为
      // 「依赖纪元没变、插件还装着」而一个都不重装，拿到的是个从没重新登记过的空壳。
      this.#reset_plugin_scheduling();
      // 这个管理器的资源释放与 {@link AiaoRx.#shutdown} 逐条对称——它不在连接作用域里，
      // 漏掉就没有第二个人会拆。
      //
      // 网关与 `versionManager`（现由 `@aiao/rx-plugin-history` 提供）**都不在这里点名**：
      // 前者已登记进上面刚释放的连接作用域，且作为最晚登记的一条由 `dispose()` 在第一个
      // await 让路之前同步拆掉——正是 `init()` 这条同步路径需要的时序；后者随插件作用域
      // 一并释放，上面 `#release_connection_scope()` 已经覆盖。
      // Repository 身份缓存与实体类绑定：未 init 完就抛时是空操作，init 完之后抛才有东西可清。
      this.entityManager.destroy();
      throw error;
    }
  }

  /**
   * 注册 Repository
   * 统一接口，所有 repository 配置存储在 AiaoRx 中
   *
   * @param repositoryName - Repository 名称
   * @param config - Repository 配置对象
   * @param scope - 传入时，本次注册会随作用域释放而撤销；不传则永久有效（与改造前一致）
   *
   * @remarks
   * 撤销按**配置对象身份**守卫：释放时表里已经换成别人的配置，说明有更晚的注册覆盖了本次，
   * 此时什么都不做——否则先装后卸的插件会把后来者的注册一并删掉。
   *
   * 传了 `scope` 时**写表这一步本身**就在 `setup` 里：作用域已不是 `active` 时
   * `acquire()` 同步抛且不执行 `setup`，注册于是也不发生。写在 `acquire()` 之外的话，
   * 这条注册会留在表里而没有任何人能撤销它——正是本原语「setup 抛错时这一条不进清单」
   * 要杜绝的那种孤儿。
   */
  public repository<RT extends RepositoryInstance>(
    repositoryName: string,
    config: IRepositoryConfig<RT>,
    scope?: LifecycleScope
  ): this;
  public repository(repositoryName: string, config: IRepositoryConfig, scope?: LifecycleScope): this {
    if (scope === undefined) {
      this.#repository_config_map.set(repositoryName, config);
      return this;
    }
    scope.acquire(() => {
      this.#repository_config_map.set(repositoryName, config);
      return () => this.#unregister_repository(repositoryName, config);
    }, `rx:repository:${repositoryName}`);
    return this;
  }

  /**
   * 注册 QueryCache 读引擎工厂
   *
   * @param factory - 引擎工厂，见 {@link QueryCacheEngineFactory}
   * @param scope - 传入时，本次注册会随作用域释放而撤销；不传则永久有效
   *
   * @remarks
   * 形状逐条对齐 {@link AiaoRx.repository}：撤销按**工厂对象身份**守卫（释放时槽里已换成
   * 别人的工厂，说明有更晚的注册覆盖了本次，此时什么都不做），且**写槽这一步本身**放在
   * `acquire()` 的 `setup` 里 —— 作用域已不是 `active` 时 `acquire()` 同步抛且不执行
   * `setup`，注册于是也不发生，不会留下一条没人能撤销的孤儿登记。
   *
   * 与门面轴的 `repository()` 的区别只在被登记的东西：那一条决定 `getRepository(E)` 的
   * 公开面，这一条只填 `SyncType.QueryCache` 的读实现，不改任何公开面。
   *
   * @example
   * ```typescript
   * import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';
   *
   * rx.use(aiaoRxPluginQueryCache);
   * ```
   */
  public queryCacheEngine(factory: QueryCacheEngineFactory, scope?: LifecycleScope): this {
    if (scope === undefined) {
      this.#query_cache_engine = factory;
      return this;
    }
    scope.acquire(() => {
      this.#query_cache_engine = factory;
      return () => this.#unregister_query_cache_engine(factory);
    }, 'rx:query-cache-engine');
    return this;
  }

  /**
   * 注册查询出站队列提供者
   *
   * @param provider - 出站队列提供者，见 {@link QueryCacheOutboxProvider}
   * @param scope - 传入时，本次注册会随作用域释放而撤销；不传则永久有效
   *
   * @remarks
   * 形状与 {@link AiaoRx.queryCacheEngine} 逐条相同（身份守卫撤销、写槽放在 `setup` 里）。
   *
   * 分成两个注册口而不是让 sync 插件把两样东西一起交上来：出站队列随 sync 插件走，
   * 读引擎随 querycache 插件走，两个包各自登记各自的那一半，谁都不必认识对方。
   *
   * @example
   * ```typescript
   * import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
   *
   * rx.use(aiaoRxPluginSync);
   * ```
   */
  public queryCacheOutbox(provider: QueryCacheOutboxProvider, scope?: LifecycleScope): this {
    if (scope === undefined) {
      this.#query_cache_outbox = provider;
      return this;
    }
    scope.acquire(() => {
      this.#query_cache_outbox = provider;
      return () => this.#unregister_query_cache_outbox(provider);
    }, 'rx:query-cache-outbox');
    return this;
  }

  /**
   * 登记 metadata-only 分支的首次物化来源
   *
   * @param source - 物化来源，见 {@link BranchMaterializationSource}
   * @param scope - 传入时，本次登记会随作用域释放而撤销；不传则永久有效
   * @throws Error 这条连接上已经登记了另一个来源
   *
   * @remarks
   * 形状与 {@link AiaoRx.queryCacheOutbox} 相同（身份守卫撤销、写槽放在 `setup` 里），多一道
   * 冲突检查：一条连接**至多一个**来源。两个来源意味着同一条分支可以被两份互不相识的快照
   * 各物化一次，所以后到的那个当场抛错，而不是静默顶掉前一个；同一个来源重复登记是幂等的。
   *
   * 官方同步插件在每个连接期的 `install` 里登记：断连时随作用域撤销，重连时重新登记，
   * 重复 `use()` 由插件去重、走不到第二次登记。业务代码不需要调它。
   *
   * @example
   * ```typescript
   * import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
   *
   * rx.use(aiaoRxPluginSync); // 装配时自动登记
   * ```
   */
  public branchMaterializationSource(source: BranchMaterializationSource, scope?: LifecycleScope): this {
    if (scope === undefined) {
      this.#assign_branch_materialization_source(source);
      return this;
    }
    scope.acquire(() => {
      this.#assign_branch_materialization_source(source);
      return () => this.#unregister_branch_materialization_source(source);
    }, 'rx:branch-materialization-source');
    return this;
  }

  /**
   * 注册 adapter
   * @param adapterName - 适配器名称
   * @param adapter - 适配器工厂函数
   * @returns 返回 AiaoRx 实例，支持链式调用
   */
  public adapter(adapterName: AiaoRxAdapterName, adapter: AdapterFactory): this {
    this.#adapters.set(adapterName, adapter);
    return this;
  }

  /**
   * 安装插件
   *
   * `init()` 之前注册的插件在 `init()` 时统一安装；
   * 普通插件在 `init()` 之后注册会立即安装，保证与 `shutdown` 时的 destroy 对称。
   * 贡献仓储的插件必须在 `init()` 之前 `use()`，否则实体按旧的仓储注册表初始化。
   * 带系统贡献的插件也必须在 `init()` 之前登记，晚装会直接拒绝。
   * 首次 `connect()` 会同步调用 `init()`，因此这两类插件必须在首次 `connect()` 前安装。
   *
   * 停机窗口（`disconnect()` / `disconnectAll()` 已开始拆卸、尚未拆完）内调用只**登记**，
   * 安装推迟到下一次 `init()`——本纪元正在退场，往里装的东西没有对称的拆卸入口。
   * 见 {@link AiaoRx.#shutting_down}。
   *
   * **安装**失败不从这里出去：同步 `install()` 失败只 `console.error`，异步或同步失败都会记入
   * 安装 Promise，由后续 `connect()` 传播 —— 包括**同一个适配器的重复 `connect()`**：命中缓存
   * 那一路也会补跑一趟安装等待，否则连上之后 `use()` 的插件失败就永远出不来（`use()` 同步返回
   * `this`，自己没有报错的出口）。
   *
   * **规划期**错误则相反，同步从这里抛：依赖成环（{@link AiaoRxPluginDependencyCycleError}）与
   * 依赖歧义（{@link AiaoRxPluginAmbiguousDependencyError}）都在写进注册表**之前**判，抛出时本次
   * 注册整个不发生。两者都是声明本身不自洽，等到 `connect()` 再报已经晚了 —— 而且调用方手里
   * 并没有摘除插件的入口，让它落进注册表就等于永久毒化后面每一次 `init()`。
   *
   * @param plugin - 插件构造函数
   * @param options - 插件选项
   * @returns 返回 AiaoRx 实例，支持链式调用
   * @throws {@link AiaoRxPluginDependencyCycleError} 加入本插件后依赖图成环
   * @throws {@link AiaoRxPluginAmbiguousDependencyError} 某个被注入的插件名有多个候选
   */
  public use<Options = never>(plugin: Plugin<Options>, options?: Options) {
    if (this.#plugin_map.has(plugin)) {
      console.warn('plugin already installed');
      return this;
    }
    const plugin_instance = plugin(this, options);
    // 先校验后提交：校验用的是「现有注册表 + 本实例」，不通过就当这次 use() 没发生过
    this.#assert_plugin_graph(plugin_instance);
    // 系统贡献要赶在建表之前登记，所以它在 #install_one_plugin **之前**读。
    this.#register_system_contribution(plugin_instance);
    this.#plugin_map.set(plugin, plugin_instance);
    this.#index_plugin_name(plugin_instance);
    // 装不装由 #install_one_plugin 自己判：本纪元已经退场时它是空操作。
    this.#install_one_plugin(plugin_instance);
    return this;
  }

  /**
   * 按名字取已注册的插件实例。
   *
   * @param name - 插件的 {@link IAiaoRxPlugin.name}
   * @returns 同名候选全集的快照，按 {@link AiaoRx.use} 顺序；没有则为空数组
   *
   * @remarks
   * 返回**数组**而不是单个实例：重名允许存在（D4），调用方要自己决定拿哪一个。插件工厂用它
   * 做「我是不是已经装过了」的自检，比在数据库实例上挂自有属性再 `hasOwnProperty` 探测可靠 ——
   * 那种门面属性是给使用者的，不是给探测用的，重命名门面就会把自检探空。
   *
   * 每次返回新数组：调用方往里推东西不会写回宿主索引。
   */
  public getPlugins(name: string): readonly IAiaoRxPlugin[] {
    const candidates = this.#plugin_by_name.get(name);
    return candidates === undefined ? [] : [...candidates];
  }

  /**
   * 获取适配器实例
   * @param adapterName - 适配器名称
   * @returns 返回适配器实例的 Promise
   * @throws 当适配器未注册时抛出错误
   */
  public getAdapter<K extends keyof AiaoRxAdapters>(adapterName: K): Promise<AiaoRxAdapters[K]>;
  public getAdapter(adapterName: AiaoRxAdapterName): Promise<IAiaoRxAdapter>;
  public async getAdapter(adapterName: string): Promise<IAiaoRxAdapter> {
    // 如果已经实例化，直接从缓存的 Observable 中获取
    const cached = this.#adapter_map.get(adapterName);
    if (cached) {
      return cached;
    }
    // 检查适配器是否已注册
    const adapterFactory = this.#adapters.get(adapterName);
    if (!adapterFactory) {
      throw new Error(`Adapter "${String(adapterName)}" not found. Please register it first using rx.adapter()`);
    }
    // 创建适配器实例
    const adapterInstance = adapterFactory(this);
    const adapter = isPromise(adapterInstance) ? adapterInstance : Promise.resolve(adapterInstance);
    // 缓存为 Promise 以保持兼容性
    this.#adapter_map.set(adapterName, adapter);
    try {
      return await adapter;
    } catch (error) {
      if (this.#adapter_map.get(adapterName) === adapter) this.#adapter_map.delete(adapterName);
      this.#connect_promise_map.delete(adapterName);
      throw error;
    }
  }

  /**
   * 获取 Repository 配置
   *
   * @param repositoryName - Repository 名称
   * @returns Repository 配置对象，如果不存在返回 undefined
   */
  getRepositoryConfig(repositoryName: string): IRepositoryConfig | undefined {
    return this.#repository_config_map.get(repositoryName);
  }

  /**
   * 列出当前已注册的 Repository 名称
   *
   * @returns 按注册顺序排列的仓储名数组
   *
   * @remarks
   * 给报错用的。实体声明的 `repository` 找不到时，只说「没找到」等于让人猜是拼错了
   * 还是插件没装；列出当前有什么，调用方一眼看得出缺的是哪一类。核心自身只注册
   * `Repository`，其余全由插件在 `install()` 里挂上来。
   */
  getRepositoryNames(): string[] {
    return Array.from(this.#repository_config_map.keys());
  }

  /**
   * 取已注册的 QueryCache 读引擎工厂
   *
   * @returns 装了插件时是工厂本身，否则 `undefined`
   *
   * @remarks
   * `undefined` 是有意暴露出来的：调用方要自己抛 {@link AiaoRxMissingPluginError}，
   * 而不是在这里代抛 —— `connect()` 的启动护栏要点名**具体哪个实体**，这一层不知道。
   */
  getQueryCacheEngine(): QueryCacheEngineFactory | undefined {
    return this.#query_cache_engine;
  }

  /**
   * 取已注册的查询出站队列提供者
   *
   * @returns 装了插件时是提供者本身，否则 `undefined`
   *
   * @remarks
   * 与 {@link AiaoRx.getQueryCacheEngine} 同理，`undefined` 交给调用方去抛
   * {@link AiaoRxMissingPluginError} —— 点名哪个实体这一层不知道。
   */
  getQueryCacheOutbox(): QueryCacheOutboxProvider | undefined {
    return this.#query_cache_outbox;
  }

  /**
   * 取已登记的首次物化来源
   *
   * @returns 装了同步插件且处于连接期时是来源本身，否则 `undefined`
   *
   * @remarks
   * `undefined` 交给工作树插件去抛 `branch_not_materialized`（`source_unavailable`）——
   * 点名哪条分支这一层不知道。
   */
  getBranchMaterializationSource(): BranchMaterializationSource | undefined {
    return this.#branch_materialization_source;
  }

  /**
   * 连接适配器
   *
   * 首次 `connect()` 会在异步引导前同步调用 `init()`，先安装已登记的插件再初始化实体。
   * 贡献仓储或带系统贡献的插件必须先 `use()` 再连接；普通插件仍允许连接后安装。
   *
   * 同名适配器正在拆卸（`disconnect()` / `disconnectAll()` 已开始、尚未拆完）时，等这次拆卸结束再
   * 重新引导一条新连接，不交出正在关闭的旧实例。
   *
   * @param adapterName - 适配器名称
   * @returns 返回连接的适配器实例
   * @throws 引导期间被 `disconnect()` / `disconnectAll()` 中止时抛出（见 {@link AiaoRx.#connect_epochs}）
   */
  connect<K extends keyof AiaoRxAdapters>(adapterName: K): Promise<AiaoRxAdapters[K]>;
  connect(adapterName: AiaoRxAdapterName): Promise<IAiaoRxAdapter>;
  connect(adapterName: string): Promise<IAiaoRxAdapter> {
    // 终态判在重入缓存**之前**：已经引导完的适配器在 #connect_promise_map 里留着一条
    // resolved 的 Promise，下面命中它就直接返回了，`init()` 的终态守卫在这条路径上走不到。
    // 于是 destroy() 的拆卸窗口内（disconnectAll 尚未清空该 map）连一个正要被断开的
    // 适配器会被交出去，而这个实例已经没有第二次 init() 了。
    if (this.#destroyed) {
      return Promise.reject(new Error('[AiaoRX] connect() rejected: instance is destroyed'));
    }
    // 拆卸仲裁同样排在缓存之前，理由相同：拆卸窗口里缓存交出去的是正在关闭的那一份（见 #teardown_map）。
    // 拆卸成败都要重来一遍，失败的拆卸也已经把缓存清掉了。
    const teardown = this.#teardown_map.get(adapterName);
    if (teardown !== undefined) {
      const retry = () => this.connect(adapterName);
      return teardown.done.then(retry, retry);
    }
    // 防重入：如果已经在连接中，直接返回缓存的 Promise
    const pending = this.#connect_promise_map.get(adapterName);
    if (pending) {
      // 还在引导中的那条链**原样**返回：`install()` 里同步回调 `connect()` 必须命中同一条
      // Promise，派生一条出去会绕开 `connectPromise.catch()` 那份兜底。
      if (!this.#connected_adapters.has(adapterName)) return pending;
      // 已经引导完的适配器再 `connect()`：缓存里那条 Promise 早就 resolve 了，插件安装那一段
      // 一步都不会重跑。连上之后 `use()` 进来的插件正是落在这个缝里 —— 它的安装失败此前只剩
      // 一行 console.error，而 `use()` 是同步的、返回 `this`，自己没有报错的出口。这里补上
      // 那一趟，`use()` 文档承诺的「由后续 connect() 传播」才是真的。
      //
      // 不回滚 `#connected_adapters`：与引导期失败不同，本适配器的引导已经**整个走完**，
      // 拆掉一条健康的连接来惩罚一个后来者插件是错的。
      return pending.then(async adapter => {
        await this.#await_plugin_installs();
        return adapter;
      });
    }

    // 引导链全程是 await，断连可以插进任何一个缝里。纪元在同步段取快照，之后每个 await
    // 边界比对一次；比对失败就地中止，且**不做任何清理**——连接一律由 disconnect() 按
    // #adapter_map 关闭（见 #invalidate_connect）。这条链自己再关一遍就是两次 disconnect()。
    const epoch = this.#connect_epochs.get(adapterName) ?? 0;

    // 先入缓存再启动：插件 install 可能同步回调 connect()，必须命中同一条 Promise。
    // init() 必须在 connect() 返回前同步跑完，同一轮 `new Entity()` 才能命中 registry。
    let startConnect!: () => void;
    let failConnect!: (error: unknown) => void;
    const started = new Promise<void>((resolve, reject) => {
      startConnect = resolve;
      failConnect = reject;
    });
    // 引导计数：恰好归零一次，成功与失败两条路都要走到（见 #bootstrapping_connects）
    this.#bootstrapping_connects += 1;
    let counted = true;
    const bootstrapDone = () => {
      if (!counted) return;
      counted = false;
      this.#bootstrapping_connects -= 1;
    };
    const connectPromise = (async () => {
      await started;
      this.#assert_connect_alive(adapterName, epoch);
      const adapter = await this.getAdapter(adapterName);
      // 挡「断连已经发生，本链却刚从工厂里建出新实例」：放行就会 open 一条谁都不会关的连接——
      // disconnect() 清空 #adapter_map 的那一刻，这个实例还没被建出来。
      this.#assert_connect_alive(adapterName, epoch);
      // US-030 AC#6：实体声明了存储约束（checks / 条件唯一 where / exclusions）而适配器没有
      // 漂移检查能力（本地适配器未实现 checkEntityConstraints；远端适配器上主存储在它那里的实体），
      // init 即抛错，不静默降级为应用层校验。
      // 判定排在 adapter.connect() **之前**：它是纯元数据 + 能力判定，不需要连接；
      // 放在 connect 之后抛错时已连上的适配器没有 disconnect 路径，SQLite 族的
      // 文件存储锁会被占住，同一文件的第二个进程打不开。
      this.#assert_storage_constraint_support(adapterName, adapter);
      await adapter.connect();
      // 建表与迁移是重活，且要写一条可能已被 disconnect() 关掉的连接，先拦一道。
      this.#assert_connect_alive(adapterName, epoch);
      if (isLocalAdapter(adapterName, this.#config)) {
        // 在 local 分支入口一次性判定，判定过了后面全部直调 —— 见 assertLocalAdapterCapabilities。
        const localAdapter = assertLocalAdapterCapabilities(adapterName, adapter);
        // `@aiao/rxdb` 时代的旧名系统对象先就地升级成现名：排在读迁移表**之前**，否则下一行用现名问旧库
        // 得到「不存在」，会走建新库的分支，旧库里的数据于是看不见。新库与已升级的库上它是空操作。
        await localAdapter.upgradeLegacySystemNames?.();
        this.#assert_connect_alive(adapterName, epoch);
        // 初始化
        const existed = await adapter.isTableExisted(AiaoRxMigration);
        const contributions = [...this.#system_contributions.values()];
        const systemMigrations = createSystemMigrations(this.entityManager, contributions);
        const bootstrapFingerprint = this.#bootstrapFingerprint(systemMigrations);
        const identityKeys =
          this.#config.identity === undefined ? undefined : getAiaoRxIdentityKeys(this.#config.identity);
        let identityBound = false;
        if (existed) {
          // 守卫排在这一切之前，包括 #ensureSystemTables：它要回答的是「这个库该不该由本进程打开」，
          // 而所有后续步骤都已经在写了。放到 runMigrations 里顺带做会省一次读事务，但那样守卫与
          // 第一次写之间就只剩「同一个函数里靠前几行」这种靠读代码维持的保证。
          const state = await this.#readBootstrapState(localAdapter);
          assertClaimedCapabilities(state.claimedNames, new Set(this.#system_contributions.keys()));
          // 身份守卫与能力守卫同一个位置、同一个理由：它回答「这个库该不该由这个身份打开」，
          // 而之后的迁移与建表都已经在写了。对不上就在这里拒绝，库里一行都不动
          identityBound = await this.#refuseOnIdentityFailure(adapterName, () =>
            assertIdentityBinding(state.claimedNames, identityKeys)
          );
          const bootstrapComplete = isBootstrapComplete(state.bootstrapFingerprints, bootstrapFingerprint);
          // 指纹只证明迁移链执行过；物理表与约束仍须每次连接检查。
          await this.#ensureSystemTables(localAdapter);
          if (bootstrapComplete) {
            this.#bootstrapped_at = state.bootstrappedAt;
            // 指纹命中只跳过迁移事务，不能把历史成功当成当前物理结构有效。
            await localAdapter.migrateSystemSchema();
            localAdapter.completeBootstrap();
            await this.#ensureEntityTables(localAdapter);
            await localAdapter.checkEntityConstraints?.(this.#config.entities);
            await localAdapter.reconcileEntityIndexes?.(this.#config.entities);
          } else {
            // 已存在表结构，执行升级流程。
            //
            // 系统表与系统迁移一律排在 migrateSystemSchema() **之前**：水位线一旦写下
            // `__rx_system_schema__:N`，后面任何一步失败都会把库留在「标成 N、内容却没到位」
            // 的状态——旧客户端被 UnsupportedAiaoRxSystemVersionError 拒之门外，新能力也没拿到。
            // 反过来则是可重试的：水位线停在旧值，下次启动重跑整段（data-model.md §8「全有或全无」）。
            await runMigrations(systemMigrations, localAdapter, this.entityManager);
            await localAdapter.migrateSystemSchema();
            localAdapter.completeBootstrap();
            await retryMigrationClaims(() =>
              localAdapter.upgradeEntityTables(this.#businessEntities(), executor =>
                applyMigrations(this.#config.migrations, executor, this.entityManager)
              )
            );
            // 漂移检查（只读）排在索引收敛之前：不一致时 fail-fast，不先做任何写入。
            // 与 reconcileEntityIndexes 同一时机——用户迁移与缺表补建之后（US-030 AC#10）。
            // 业务表在升级事务里已经查过一遍，这里连系统表一起查。
            await localAdapter.checkEntityConstraints?.(this.#config.entities);
            await localAdapter.reconcileEntityIndexes?.(this.#config.entities);
            // 完整引导收尾才写指纹：半途失败（水位线停旧值）下次启动重跑整段。
            await this.#finishFullBootstrap(localAdapter, bootstrapFingerprint);
          }
        } else {
          // 创建表结构
          const branch = this.entityManager.instantiate(AiaoRxBranch);
          branch.id = MAIN_BRANCH_ID;
          branch.activated = true;
          // 冗余列与 `activated` 必须同写（`system/branch.ts` 的可空唯一列就架在它上面）。
          // 漏写这一处，新库的 main 从第一天起就不受「至多一个 active」约束，且不报任何错。
          branch.activeKey = ACTIVE_BRANCH_KEY;
          await localAdapter.createTables(this.#config.entities, [
            branch,
            // 插件贡献的初始行必须挤进**这一次**调用：建表与初始行不同批的话，中间断电留下的是
            // 一张「表在、行不在」的库，而空表与缺行的表在形态上完全一样，没有任何东西能事后分辨。
            ...contributions.flatMap(contribution =>
              contribution.createInitialRows(this.entityManager, { branchIds: [branch.id] })
            ),
            // 新库不跑系统迁移：初始行已在上一行随建表写入，链里的名字在这里直接写成已执行水位。
            // 漏掉这批水位线，下次启动会在一张**已经初始化过**的库上重跑 up()，撞主键。
            ...createMigrationWatermarks([...systemMigrations, ...(this.#config.migrations ?? [])], this.entityManager),
            // 首轮引导即完成：指纹随建表同批写入，第二次连接直接走指纹跳过。
            this.#bootstrapFingerprintRow(bootstrapFingerprint),
            // 新库在建库时就记下身份：与表同批原子提交，不存在「库建好了、还没绑定」的窗口
            ...(identityKeys === undefined ?
              []
            : [this.#identityBindingClaimRow(), this.#identityBindingRow(identityKeys.current)])
          ]);
          await localAdapter.migrateSystemSchema();
          localAdapter.completeBootstrap();
          // 漂移检查（只读）排在索引收敛之前：不一致时 fail-fast，不先做任何写入。
          // 与 reconcileEntityIndexes 同一时机——用户迁移与缺表补建之后（US-030 AC#10）。
          await localAdapter.checkEntityConstraints?.(this.#config.entities);
          await localAdapter.reconcileEntityIndexes?.(this.#config.entities);
        }
        if (existed && identityKeys !== undefined && !identityBound) {
          // 本功能之前建的库没有绑定：第一次带身份打开时就地绑给这个身份。
          // 0.0.29 绑定过的库记的是旧身份键：同一步里改写成现行键
          await this.#refuseOnIdentityFailure(adapterName, () =>
            this.#recordIdentityBinding(localAdapter, identityKeys)
          );
        }
        if (existed) {
          // 既有库才把贡献的能力接到这条连接上。新库不调：它的贡献行全是上面那次
          // `createTables()` 刚由本进程写下的，取值当场就已知道，读回来问的是自己一行之前
          // 写了什么；何况那次建表是一次原子提交，在它之外再开事务会破掉「表与初始行同批」。
          //
          // 位置排在 `#set_adapter_connected` **之前**且不可下移：置位同时是 `adapter:local`
          // 的就绪判据，声明了该依赖的插件在它之后才被安装——挪到那之后就会留下一个
          // 「别的插件已经在写、本能力还没接通」的窗口，而那批写入不留痕迹。
          for (const contribution of contributions) {
            await contribution.bootstrapExisting({ adapter: localAdapter });
          }
          // 授权快照随身份的库走（US-029）：读回上次的快照，离线重开照样按它判定。排在置位已连接之前，
          // 与上面的贡献接线同一个理由——置位之后插件与应用就开始写了，那时判定必须已经看得见快照。
          // 新库不读：那张表刚随建表建出来，是空的
          await this.grants.load(localAdapter);
        }
      } else if (this.#config.sync.remote?.adapter === adapterName) {
        // 远端连上时刷新一次授权快照（US-029）：只在有实体声明了作用域、远端又报告授权时问。排在置位已连接之前：
        // 远端没部署授权函数是配置错误，连接就此失败、撤回适配器名，与身份对不上同一种处置（刷新先核对身份）；
        // 连不上远端（离线）沿用上次的快照，连接照常完成
        await this.#refuseOnIdentityFailure(adapterName, () => this.grants.refreshOnConnect(adapter));
      }
      // 引导已经跑完，只剩写回。这是纪元比对的最后一道，也是最关键的一道：整个机制要防的
      // 就是拆卸之后才落下的这一笔（见 #connect_epochs）。
      this.#assert_connect_alive(adapterName, epoch);
      // 先于 #await_plugin_installs 置位：这一步同时是「adapter:local / adapter:remote 就绪」
      // 的判据（见 #resolve_dependency），调度器要靠它才会放行声明了该依赖的插件，
      // 而那批安装恰好跑在下一行的 await 里面。
      this.#set_adapter_connected(adapterName, adapter);
      if (isLocalAdapter(adapterName, this.#config)) this.#client_id_used = true;
      // 与 disconnect() 里的解绑成对：那一侧把名字置回 `''`，这里填回来，
      // localAdapter$ / remoteAdapter$ 的去重环节才会认出「换了一个实例」。
      // 只断一个适配器时 #shutdown() 不会跑，init() 也因幂等早退而不再填名字，
      // 少了这一行，持续订阅者会一直攥着重连前那个已断开的实例。
      this.#publish_adapter_name(adapterName);
      // 本条链的引导到此为止，剩下的是插件安装。先归零再装，最后一条链才有机会开闸报告。
      bootstrapDone();
      try {
        await this.#await_plugin_installs();
        // 与上一行同一个 try：护栏抛出时，下面那段回滚（摘出已连接集合 + 让调度器释放
        // 依赖它的插件）与插件安装失败走的是同一条路——连接已经建起来了，不能留着。
        this.#assert_query_cache_engine();
        this.#assert_query_cache_outbox();
      } catch (error) {
        // 本适配器的引导没有走完，不能留在已连接集合里。聚合信号只在真的一个都不剩时才落下，
        // 否则别的连着的适配器会被一起误报成断开。
        this.#set_adapter_connected(adapterName, undefined);
        // 依赖已经作废：让调度器把靠它装起来的插件释放掉，别留着一份绑在死连接上的登记。
        this.#scheduler.reconcile();
        await this.#scheduler.settle();
        throw error;
      }
      // 插件安装是整条引导链里唯一可以无限期挂起的一段（install() 等外部资源），
      // 因此也是最可能被停机横穿的一段：拆卸会先作废纪元、销毁插件，再解锁这里的等待。
      // 少了这道比对，被拆卸横穿的 connect() 会在插件已销毁、已连接集合已清空之后
      // 「成功」返回一个适配器，调用方据此以为连接可用。与前几道同口径：只抛错、不清理。
      this.#assert_connect_alive(adapterName, epoch);
      return adapter;
    })();

    // 连接失败时清除缓存的 rejected promise，允许后续重试（不吞掉错误）
    connectPromise.catch(() => {
      // 半路失败（getAdapter / 建表 / init 抛错）时补一次归零：否则计数永远挂着，
      // 后续所有 connect() 都以为还有链在引导，报告再也开不了闸。
      bootstrapDone();
      if (this.#connect_promise_map.get(adapterName) === connectPromise) {
        this.#connect_promise_map.delete(adapterName);
      }
    });
    this.#connect_promise_map.set(adapterName, connectPromise);
    // 排在 init() 之前：网关按当前编号建
    this.#renew_client_id(adapterName);
    try {
      this.init();
    } catch (error) {
      failConnect(error);
      return connectPromise;
    }
    startConnect();
    return connectPromise;
  }

  /**
   * 指定适配器的连接状态流。
   *
   * @param adapterName - 适配器名称
   * @returns 该适配器连上（表结构已就绪）时发 `true`，断开时发 `false`；去重后发射
   *
   * @remarks
   * 与聚合的 {@link AiaoRx.connected$} 的区别是这里**认适配器**。插件的 `install()` 要等的是
   * 「我要用的那个适配器建好表了」，用聚合信号会被另一个先连上的适配器提前放行。
   *
   * 置位时机在插件安装**之前** —— 引导期的插件正是靠它解除等待，等到插件安装之后就死锁了。
   * 因此它表示的是「表结构可用」，不是「整个 `connect()` 已完成」。
   */
  adapterConnected$(adapterName: string): Observable<boolean> {
    return this.#adapter_connected_sub.pipe(
      map(connected => connected.has(adapterName)),
      distinctUntilChanged()
    );
  }

  /**
   * 断开适配器连接
   *
   * 仅断开指定适配器；只有当所有**已连接**的适配器都已断开时，才执行全局拆卸
   * （插件、网关、versionManager 与初始化状态）。避免单适配器断开误拆全局资源。
   *
   * 该适配器的 `connect()` 还在引导中时，本方法会作废它：那条链在下一个 await 边界以
   * 中止错误 reject，而不是在拆完之后把适配器标回已连接。作废是同步的，不等它落地
   * （理由见 {@link AiaoRx.#invalidate_connect}）。
   *
   * 同一份实例的并发 `disconnect()` 共用一次拆卸；拆卸途中被 `disconnectAll()` 接管时，
   * 本次调用不再关第二次，也不清理之后新建的连接。
   *
   * @param adapterName - 适配器名称
   */
  async disconnect(adapterName: AiaoRxAdapterName): Promise<void> {
    this.#invalidate_connect(adapterName);
    const cached = this.#adapter_map.get(adapterName);
    if (!cached) return; // 未实例化，无需断开
    const running = this.#teardown_map.get(adapterName);
    if (running?.adapter === cached) return running.done;
    return this.#track_teardown([adapterName], cached, this.#disconnect_adapter(adapterName, cached));
  }

  /**
   * 换挂一套业务表（US-314 B1.4）：此后本实例的读写都落在这套表上，当前分支是它持有的那条分支。
   *
   * @param tableSet - 要挂的表集；给 {@link WorktreeTableSet.MAIN} 即挂回主检出位
   * @throws {@link AiaoRxError} 影子表集没有持有任何分支时（检出位还没打开，或已经关掉）
   *
   * @remarks
   * 一个实例同一时刻只挂一套表。换挂在适配器的事务队列里完成，与在飞的读写串行：排在它前面的事务按旧那一套跑完，
   * 排在后面的一律按新的一套。换完清掉实体身份缓存（同一个 id 在两套表里是两份数据），并让全部活查询重跑——
   * 订阅原样保留，发出的是新那套表里的结果。
   *
   * 「持有」按 {@link WorktreeTableSet.heldBranchWhere} 核对：没有持有分支的表集挂上之后连当前分支都读不出来。
   * 表集本身（建表、写持有键、播种）由打开检出位的流程准备，这里只管挂。
   */
  async mountWorktreeTableSet(tableSet: WorktreeTableSet): Promise<void> {
    if (tableSet === this.worktreeTableSet) return;
    const adapter = this.localAdapterSync;
    await adapter.transaction(async executor => {
      if (!tableSet.isMain) {
        const held = await executor.getRepository(AiaoRxBranch).find({ where: tableSet.heldBranchWhere });
        if (held.length === 0) throw new AiaoRxError(`表集 ${tableSet.suffix} 没有持有任何分支，挂不上`);
      }
      // 在适配器的事务队列里换：排在后面的读写一律按新的一套（适配器的 tableSet 读的就是这个字段）
      this.#worktree_table_set = tableSet;
      adapter.worktreeTableSetMounted();
    }, false);
    this.entityManager.resetForWorktreeTableSet();
    // 流在清空实体缓存之后才发：订阅方按新那套重填的缓存不会被清空抹掉（US-314 B2.3）
    this.#worktree_table_set$.next(tableSet);
  }

  /**
   * 一套可写检出位的表刚建好：在建它的那笔事务里，按 `use()` 的顺序调各插件的 `worktreeTableSet.created`（US-314 B2.5，见 `WorktreeTableSetHooks`）。
   *
   * @param executor - 建表的那笔事务
   * @param tableSet - 刚建好、播完种的那套表
   *
   * @remarks
   * 插件在业务表上建的附属对象（全文索引这类）要在每套影子表上各有一份。任一插件抛错整笔回滚：检出位要么连同这些
   * 附属对象一起建好，要么一处不留。由建表集的一方（工作树插件的 `checkouts.add()`）在 `createWorktreeTableSet` 之后调。
   */
  async notifyWorktreeTableSetCreated(executor: TransactionExecutor, tableSet: WorktreeTableSet): Promise<void> {
    for (const plugin of this.#plugin_map.values()) {
      await plugin.worktreeTableSet?.created(executor, tableSet);
    }
  }

  /**
   * 一套可写检出位的表的指纹（US-314 B2.6）：成员实体的结构指纹（{@link WorktreeTableSet.schemaFingerprintOf}，
   * 含本实例给成员的存储声明 `entityStorage`），并上各插件建表集钩子的指纹（`WorktreeTableSetHooks.fingerprint`）。
   *
   * @param tableSet - 那套表；只看它的成员，不看后缀
   * @returns 64 位十六进制 SHA-256
   *
   * @remarks
   * 开检出位时记在登记行上，挂上时不符就整套重建：实体结构变了，或插件建在表上的附属对象变了（全文索引的分词版本这类），
   * 旧的那套表都对不上了。插件按名字排序，`use()` 的顺序不影响它。
   */
  worktreeTableSetFingerprint(tableSet: WorktreeTableSet): string {
    const members = this.config.entities.filter(EntityType => tableSet.has(getEntityMetadata(EntityType)));
    const plugins = [...this.#plugin_map.values()]
      .flatMap(plugin =>
        plugin.worktreeTableSet ? [[plugin.name, plugin.worktreeTableSet.fingerprint(tableSet)] as const] : []
      )
      .sort(([left], [right]) => (left < right ? -1 : Number(left > right)));
    return sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([WorktreeTableSet.schemaFingerprintOf(members, this.config.entityStorage), plugins])
      )
    );
  }

  /**
   * 断开全部适配器并执行全局拆卸。
   *
   * 与 {@link AiaoRx.disconnect} 同口径：先作废所有在飞的 `connect()`，它们会以中止错误
   * reject。不作废的话，它们会在 `#shutdown()` 之后醒来，把刚清空的已连接集合重新填上。
   *
   * 还在工厂里的适配器会等它结算，建出来的实例一并断开。
   *
   * @throws 在飞的适配器工厂、全局拆卸或某个适配器的 `disconnect()` 失败时抛出最先出现的那个错误；
   * 抛出时拆卸已经全部走完，不会因为其中一处失败而留下没断开的适配器
   *
   * @remarks
   * 拆卸期间对同名适配器的 `connect()` 等这次拆卸结束再重新引导（见 {@link AiaoRx.connect}）。
   *
   * 与进行中的单点 `disconnect()` 或另一次 `disconnectAll()` 重叠时，全局停机（含插件销毁）与同一个
   * 实例的 `adapter.disconnect()` 都只发生一次，后到的调用方等那一次结束，拿到同一个结果。
   */
  disconnectAll(): Promise<void> {
    const adapterNames = [...new Set([...this.#adapter_map.keys(), ...this.#connect_promise_map.keys()])];
    return this.#track_teardown(adapterNames, undefined, this.#disconnect_all());
  }

  /**
   * 终态销毁：断开全部适配器，再释放**跟随实例**而不是连接纪元的那部分资源。
   *
   * @remarks
   * 与 {@link AiaoRx.disconnectAll} 分成两个出口，因为两者的复位语义相反。`disconnectAll()`
   * 走 `#shutdown()`，把实例复位成「可重新 `init()`」；而 {@link AiaoRx.reachability} 与
   * {@link AiaoRx.syncState} 按设计**不跟随连接纪元**——网络不会因为某个适配器断开而重置，
   * 面板也要在断连期间继续显示「离线、待推 N 条」。于是它们只能在这里释放：
   * `reachability` 自己攥着退避定时器和两条长活的 subject；宿主上那对
   * `online` / `offline` 监听自 US-025 D2 起改成按需挂（`watch()` 引用计数，
   * 目前唯一的持有者是 `@aiao/rx-plugin-sync` 的作用域）。没有终态出口的话，
   * 一个退避中的实例会把定时器连同自己一起吊住，多实例 / HMR / 测试按实例数线性累积。
   *
   * 幂等；不必先调 `disconnectAll()`，它自己会断干净。销毁后 `init()` 抛错、
   * `connect()` reject（见 {@link AiaoRx.init}），实例不可复用。
   *
   * @example
   * ```typescript
   * // 组件卸载 / 进程退出时
   * await rx.destroy();
   * ```
   */
  async destroy(): Promise<void> {
    if (this.#destroyed) return;
    // 先于 await 置位：拆卸期间进来的 connect() 直接被 init() 的终态判据挡掉，
    // 否则它会在 disconnectAll() 之后醒来，把刚清空的已连接集合重新填上。
    this.#destroyed = true;
    const lifecycles = [...this.#plugin_map.values()].flatMap(plugin =>
      plugin.instanceLifecycle ? [plugin.instanceLifecycle] : []
    );
    let firstError: unknown;
    for (const lifecycle of lifecycles) {
      try {
        lifecycle.stop();
      } catch (error) {
        firstError ??= error;
      }
    }
    try {
      await this.disconnectAll();
    } catch (error) {
      firstError ??= error;
    }
    const results = await Promise.allSettled(lifecycles.map(async lifecycle => lifecycle.dispose()));
    for (const result of results) {
      if (result.status === 'rejected') firstError ??= result.reason;
    }
    this.syncState.destroy();
    this.reachability.destroy();
    if (firstError !== undefined) throw firstError;
  }

  /**
   * 上报「远端某个实体的数据已变」（US-023）。
   *
   * 供宿主在自己的推送通道（WebSocket / SSE / 轮询）收到变更通知时调用。
   * 使用 `SyncType.QueryCache` 的仓储会据此丢掉该实体的同步记忆，并重跑所有
   * 依赖它的活查询 —— 重跑会回远端重新取一次权威数据。
   *
   * @param entity - 实体名，即 `@Entity({ name })`；未注册的名字是无操作，不抛错
   * @param namespace - 命名空间，默认 `'public'`（与 `@Entity` 的默认值一致）
   *
   * @remarks
   * **签名里没有任何位置能承载行数据，这是有意的。** 推送通道给的行体不经
   * `fetchMetadata` 比对，直接写进本地缓存会让「本地有一份没人验证过的值」
   * 变成常态；本方法只负责让缓存失效，权威值一律由重跑时的拉取决定。
   *
   * 事件不跨标签页转发：每个标签页的宿主各自会收到推送，转发只会让同一次
   * 变更在 N 个标签页里被放大成 N 次远端拉取。
   *
   * @example
   * ```typescript
   * socket.on('changed', ({ entity }) => rx.invalidateRemoteEntity(entity));
   * ```
   */
  invalidateRemoteEntity(entity: string, namespace = 'public'): void {
    this.dispatchEvent(new RemoteEntityInvalidatedEvent(namespace, entity));
  }

  /**
   * 通知同源的其他连接：某个能力刚在本连接上被启用（FR-037）。
   *
   * @param capability - 能力名，与 `AiaoRxSystemContribution.capability` 同值
   *
   * @remarks
   * 能力位只在**连接期**读一次（见 {@link AiaoRxSystemContribution.bootstrapExisting}），
   * 于是「A 启用、B 早已连上」这一种排列下，B 此后的每一次写都绕开该能力，**一条错误都不会有**。
   * 本方法就是那条补齐用的通道：启用方发一次，同源的其他连接收到
   * {@link CAPABILITY_ENABLED_EVENT} 后自行接通。
   *
   * **只覆盖同源的 BroadcastChannel 可达范围。** 跨进程（Electron 主/渲染、Tauri、Node 多进程）
   * 与 `multiInstance: false` 的实例收不到 —— 那两种情形由能力插件自己的自愈路径收窄，
   * 见 `git show f9528e8f:specs/001-working-tree-commits/threat-model.md` §6。
   *
   * 发起方自己收不到这条事件（网关按 `clientId` 忽略自己发的消息），这是对的：
   * 它在 `enable()` 里已经同步接通过了，再收一次只会让接通发生两遍。
   *
   * 网关未启用（`multiInstance: false`）时是无操作，不抛。
   */
  broadcastCapabilityEnabled(capability: string): void {
    this.#gateway?.broadcastCapabilityEnabled(capability);
  }

  addEventListener<T extends keyof AiaoRxEventMap>(type: T, listener: EventListener<AiaoRxEventMap[T]>): void {
    this.#listener(type).add(listener);
  }

  removeEventListener<T extends keyof AiaoRxEventMap>(type: T, listener: EventListener<AiaoRxEventMap[T]>): void {
    this.#listener(type).delete(listener);
  }

  dispatchEvent(event: AiaoRxEvent): void {
    const transactionEvent = isTransactionEvent(event);
    // 在事务期间记录所有实体事务事件，只在事务成功后才 emit。
    // 并发事务下归属栈顶那一个：它是最近一次 BEGIN 的上下文。
    const open = this.#transaction_stack.at(-1);
    if (open !== undefined && transactionEvent === false) {
      open.events.push(event);
      return;
    }

    if (transactionEvent === false) {
      emitEvent(this.#event_map, this, event);
      return;
    }

    // 快照迭代：#listener() 返回内部活 Set，若直接遍历，监听器在回调中新增同类型监听器
    // 会被同一次遍历捕获到（Set.forEach 访问遍历期间新增的条目），新监听器错误地收到
    // 本次事件，持续新增还会让派发不终止。
    const listeners = Array.from(this.#listener(event.type as keyof AiaoRxEventMap));
    runIsolated(listeners, listener => listener.call(this, event));
  }

  /**
   * 增删 {@link AiaoRx.#connected_adapters} 与 {@link AiaoRx.#connected_adapter_instances} 并推送快照。
   *
   * @param adapterName - 适配器名称
   * @param adapter - 连上时传本纪元的适配器实例；断开时传 `undefined`
   * @returns 状态是否真的发生了变化（`false` 表示原本就是这个状态）
   *
   * @remarks
   * 聚合的 {@link AiaoRx.connected$} 在这里跟着算：`true` 只要有一个连上就发，`false` 只在
   * 最后一个也掉线时才发。此前失败路径直接 `next(false)`，会把仍然连着的适配器一起报成断开。
   *
   * 目标状态用「实例还是 `undefined`」表达而不是一个布尔参数：两张表必须同进同出，
   * 而带布尔参数的入口允许「标记为已连接却没登记实例」这种写法——
   * 那时 {@link AiaoRx.localAdapterSync} 会在插件毫不知情的情况下抛「未连接」。
   */
  #set_adapter_connected(adapterName: string, adapter: IAiaoRxAdapter | undefined): boolean {
    const connected = adapter !== undefined;
    const changed =
      connected ? !this.#connected_adapters.has(adapterName) : this.#connected_adapters.delete(adapterName);
    if (adapter !== undefined) {
      this.#connected_adapters.add(adapterName);
      this.#connected_adapter_instances.set(adapterName, adapter);
    } else {
      this.#connected_adapter_instances.delete(adapterName);
    }
    if (!changed) return false;
    this.#adapter_connected_sub.next(new Set(this.#connected_adapters));
    this.#connected_sub.next(this.#connected_adapters.size > 0);
    return true;
  }

  /** 自动生成一个客户端编号；原地改 `#context`，握着 `rx.context` 的地方读到的也是新值。 */
  #generate_client_id(): void {
    this.#generated_client_id = uuid();
    this.#context.clientId = this.#generated_client_id;
  }

  /**
   * 重新连接本地库时换一个客户端编号，与刷新页面后的新实例一致。
   *
   * @param adapterName - 正要连接的适配器
   *
   * @remarks
   * 服务端按「客户端编号 + 本机变更编号」给推送去重，拉取按客户端编号跳过自己的变更。断开期间库可能被删掉重建、
   * 或从备份恢复，本机变更编号会重新数，编号不换就和从前推过的撞上。不去判断库换没换：别的标签页也能删库重建，
   * 从本实例看不出来。库没换时与刷新页面一样：推过的变更靠本地记下的 `remoteId` 认出来，没记下回执的那一批会再推一次。
   *
   * 应用自己指定的编号不动。
   */
  #renew_client_id(adapterName: string): void {
    if (!this.#client_id_used || !isLocalAdapter(adapterName, this.#config)) return;
    this.#client_id_used = false;
    if (this.#context.clientId === this.#generated_client_id) this.#generate_client_id();
  }

  /**
   * 把适配器名字填回它所属的那条 subject（`localAdapter$` / `remoteAdapter$` 的源头）。
   *
   * @param adapterName - 适配器名称
   *
   * @remarks
   * 两条流都按 `distinctUntilChanged()` 去重**名字**，而调用方真正关心的是**实例**。
   * 重连会换实例但不换名字，因此必须靠 {@link AiaoRx.#retract_adapter_name} 先置回 `''`、
   * 这里再填回来，让去重看到一次真实的变化。名字没变时（首连，`init()` 已填过）
   * 这一次推送会被去重吞掉，是空操作。
   *
   * 既不是 local 也不是 remote 的适配器不属于任何一条流，直接跳过。
   */
  #publish_adapter_name(adapterName: string): void {
    if (this.#config.sync.local?.adapter === adapterName) this.#local_adapter_sub.next(adapterName);
    if (this.#config.sync.remote?.adapter === adapterName) this.#remote_adapter_sub.next(adapterName);
  }

  /**
   * 解绑适配器名：把它所属的那条 subject 置回 `''`。
   *
   * @param adapterName - 适配器名称
   *
   * @remarks
   * 与 {@link AiaoRx.#publish_adapter_name} 成对，语义见那一条。`''` 会被 `filter(Boolean)`
   * 拦下，订阅者在断连期间停在最后一个值上，不会收到一帧空适配器。
   */
  #retract_adapter_name(adapterName: string): void {
    if (this.#config.sync.local?.adapter === adapterName) this.#local_adapter_sub.next('');
    if (this.#config.sync.remote?.adapter === adapterName) this.#remote_adapter_sub.next('');
  }

  /**
   * 作废该适配器在飞的 `connect()`：它会在下一个 await 边界自行中止。
   *
   * @param adapterName - 适配器名称
   *
   * @remarks
   * **不等**那条链落地，这是刻意的。引导链可以卡在适配器自己的 `connect()` 里任意久
   * （对端不可达、文件锁），等它就是把「能不能停机」交给一条已经出问题的连接来决定。
   * 更硬的一条：`connect()` 的收尾 `#await_plugin_installs()` 有时**只能靠 `#shutdown()`
   * 解锁**（安装挂起的插件），等它等于让停机等自己。
   *
   * 于是拆卸与中止是并行的两件事，交接点只有一个：连接一律由 {@link AiaoRx.disconnect}
   * 按 `#adapter_map` 关闭，中止的链只抛错、不碰连接，两边撞不成两次 `disconnect()`。
   */
  #invalidate_connect(adapterName: string): void {
    this.#connect_epochs.set(adapterName, (this.#connect_epochs.get(adapterName) ?? 0) + 1);
  }

  /**
   * 纪元已被推进（引导期间发生过断连）时抛出中止错误。
   *
   * @param adapterName - 适配器名称
   * @param epoch - `connect()` 在同步段取的纪元快照
   * @throws 快照与当前纪元不符时抛出
   *
   * @remarks
   * 只抛错，不做清理：连接由 {@link AiaoRx.disconnect} 按 `#adapter_map` 统一关闭，
   * 这条链再关一遍就是两次 `disconnect()`。
   */
  #assert_connect_alive(adapterName: string, epoch: number): void {
    if ((this.#connect_epochs.get(adapterName) ?? 0) === epoch) return;
    throw new Error(`[AiaoRX] connect('${adapterName}') aborted: disconnect() ran during connection bootstrap`);
  }

  /** 清空已连接集合与实例表并推送一次空快照（拆卸路径专用）。 */
  #clear_adapter_connected(): void {
    this.#connected_adapter_instances.clear();
    if (this.#connected_adapters.size === 0) return;
    this.#connected_adapters.clear();
    this.#adapter_connected_sub.next(new Set<string>());
    this.#connected_sub.next(false);
  }

  /**
   * 拆掉一份缓存的适配器实例（{@link AiaoRx.disconnect} 的拆卸本体）。
   *
   * @param adapterName - 适配器名称
   * @param cached - 发起拆卸时缓存里的那一份
   *
   * @remarks
   * 每个 `await` 落地后核对缓存里还是不是自己这一份：等待期间 `disconnectAll()` 可能已经把它断开、
   * 清掉缓存，新的 `connect()` 甚至已经建起下一条连接。按名字删条目、撤名字、复位表集只能属于
   * 自己这一代，否则抹掉的是新连接，`destroy()` 也就再关不到它。
   */
  async #disconnect_adapter(adapterName: string, cached: Promise<IAiaoRxAdapter>): Promise<void> {
    const adapter = await cached;
    if (this.#adapter_map.get(adapterName) !== cached) return;
    // 断开最后一个**已连接**适配器前先执行全局拆卸（插件须在适配器断开前销毁）。
    // 判定依据是 #connected_adapters 而非 #adapter_map.size，理由见前者的 @remarks。
    const wasConnected = this.#set_adapter_connected(adapterName, undefined);
    if (wasConnected) {
      if (this.#connected_adapters.size === 0) await this.#shutdown();
      // 还有别的适配器连着：只把靠**这一个**适配器活着的插件释放掉，其余不受影响（AC#4）。
      // 释放必须早于下面的 adapter.disconnect()（INV-7）——插件的撤销条目多半还要用这条连接
      // （删触发器、drop 影子表），适配器先断开会让它们在一个已关闭的连接上执行。
      else {
        this.#scheduler.reconcile();
        await this.#scheduler.settle();
      }
    }
    // 释放等待期间被 disconnectAll() 接管：这一份已经由它断开并清理
    if (this.#adapter_map.get(adapterName) !== cached) return;
    try {
      await this.#close_adapter(adapter);
    } finally {
      // 无论 adapter.disconnect() 成功与否都要清掉缓存条目——否则失败时死实例会一直
      // 留在 #adapter_map 里，重试 getAdapter() 复用同一个已失败的实例而不是走工厂
      // 重建，disconnect 重试也会对同一个（可能已部分拆卸的）实例重复调用。
      if (this.#adapter_map.get(adapterName) === cached) this.#release_adapter_entry(adapterName);
    }
  }

  /** 清掉一个适配器名的缓存条目并撤回名字（{@link AiaoRx.disconnect} 的收尾）。 */
  #release_adapter_entry(adapterName: string): void {
    this.#adapter_map.delete(adapterName);
    this.#connect_promise_map.delete(adapterName);
    // 解绑名字。#shutdown() 里那两行只覆盖「最后一个适配器也断了」的情形；还有别的
    // 适配器连着时它根本不跑，名字原样留在 subject 里，去重环节于是看不到任何变化——
    // 重连建出的新实例永远推不到仍在订阅的调用方手上（它们还指着已断开的旧实例）。
    this.#retract_adapter_name(adapterName);
    if (isLocalAdapter(adapterName, this.#config)) this.#reset_worktree_table_set();
  }

  /**
   * 关一个适配器实例；它正在关时共用那一次，不对同一个实例调第二次 `disconnect()`。
   *
   * @param adapter - 要关的实例
   * @returns 这次关闭；同步抛错也转成 reject，`disconnectAll()` 的其余实例照关
   *
   * @remarks
   * 单点 `disconnect()` 卡在关连接上时进来的 `disconnectAll()`，拆的是同一个实例。
   * `IAiaoRxAdapter.disconnect()` 只承诺未连接时调用是空操作，没承诺能与进行中的那一次重入，
   * 两边各关一次，不支持重入的实现会把重复关闭的错误抛给后到的那一方。
   */
  #close_adapter(adapter: IAiaoRxAdapter): Promise<void> {
    let closing = this.#closing_adapters.get(adapter);
    if (closing) return closing;
    closing = (async () => adapter.disconnect())().finally(() => {
      this.#closing_adapters.delete(adapter);
    });
    this.#closing_adapters.set(adapter, closing);
    return closing;
  }

  /** {@link AiaoRx.disconnectAll} 的拆卸本体。 */
  async #disconnect_all(): Promise<void> {
    for (const adapterName of this.#connect_promise_map.keys()) this.#invalidate_connect(adapterName);
    // 在飞的工厂要等它结算，否则它建出的实例没人关；但只能 allSettled：一个工厂拒绝只说明那一个
    // 实例没建出来，其余已建好的照样要拆。Promise.all 会在首个拒绝处整体退出，下面的插件销毁、
    // 适配器断连与缓存清理一步都走不到——destroy() 此时已置终态，重试它也补不回来。
    // 工厂错误与后两段同口径：保留首个，全部拆完再统一抛出。
    let firstError: unknown;
    const adapters: IAiaoRxAdapter[] = [];
    for (const result of await Promise.allSettled(this.#adapter_map.values())) {
      if (result.status === 'fulfilled') adapters.push(result.value);
      else firstError ??= result.reason;
    }
    // 插件须在适配器断开前销毁。#shutdown() 抛错（例如仓储销毁失败）不能让下面的
    // 适配器断连被跳过——两段互相独立，保留首个错误，两段都跑完再统一抛出。
    try {
      await this.#shutdown();
    } catch (error) {
      firstError ??= error;
    }
    try {
      const results = await Promise.allSettled(adapters.map(adapter => this.#close_adapter(adapter)));
      for (const result of results) {
        if (result.status === 'rejected') firstError ??= result.reason;
      }
    } finally {
      // 同 disconnect：部分适配器 disconnect 失败也不能让全部缓存条目悬空。
      this.#adapter_map.clear();
      this.#connect_promise_map.clear();
      this.#clear_adapter_connected();
      this.#reset_worktree_table_set();
    }
    if (firstError !== undefined) throw firstError;
  }

  /**
   * 登记一次拆卸，拆完按身份摘除（见 {@link AiaoRx.#teardown_map}）。
   *
   * @param adapterNames - 这次拆卸覆盖的适配器名
   * @param adapter - 单点拆卸时拆的那一份缓存实例；全局拆卸按名字各取当时缓存的那一份
   * @param done - 拆卸本身
   * @returns `done` 原样返回
   */
  #track_teardown(
    adapterNames: readonly string[],
    adapter: Promise<IAiaoRxAdapter> | undefined,
    done: Promise<void>
  ): Promise<void> {
    for (const adapterName of adapterNames) {
      const cached = adapter ?? this.#adapter_map.get(adapterName) ?? this.#connect_promise_map.get(adapterName);
      if (cached !== undefined) this.#teardown_map.set(adapterName, { adapter: cached, done });
    }
    const forget = () => {
      for (const adapterName of adapterNames) {
        if (this.#teardown_map.get(adapterName)?.done === done) this.#teardown_map.delete(adapterName);
      }
    };
    done.then(forget, forget);
    return done;
  }

  /**
   * 规划期总闸：把候选实例并进现有注册表做一次依赖图校验。
   *
   * @param candidate - 本次 `use()` 新建的实例，尚未提交
   * @throws {@link AiaoRxPluginDependencyCycleError} / {@link AiaoRxPluginAmbiguousDependencyError}
   *
   * @remarks
   * 校验在**提交之前**，所以两类错误都不会留下半个注册。`use()` 是插件进入本实例的唯一入口，
   * 因此这一道闸走完，`reconcile()` 看到的图就恒为无环且每个被注入的名字都唯一 —— 调度器和
   * {@link AiaoRx.#resolve_dependency} 不必各自再防一遍。
   */
  #assert_plugin_graph(candidate: IAiaoRxPlugin): void {
    const index = new Map<string, readonly IAiaoRxPlugin[]>(this.#plugin_by_name);
    const existing: readonly IAiaoRxPlugin[] = index.get(candidate.name) ?? [];
    // 同一个实例经两个工厂登记（工厂自检命中后原样返回既有实例）算一个提供方，不是两个
    // 候选 —— 与 {@link AiaoRx.#index_plugin_name} 同一把尺子。少了这一条，它会在名字下
    // 跟自己撞成一次假歧义。节点表那半边的去重在 {@link topologicalPluginOrder} 里。
    if (!existing.includes(candidate)) index.set(candidate.name, [...existing, candidate]);
    assertPluginDependencyGraph([...this.#plugin_map.values(), candidate], index);
  }

  /**
   * 把实例按名字推进 {@link AiaoRx.#plugin_by_name}，重名时警告一次。
   *
   * @param instance - 已通过规划期校验的实例
   *
   * @remarks
   * 警告挂在注册这一刻而不是每趟 reconcile：重名是注册态的性质，一次注册喊一次就够，
   * 跟着扫描次数增长只会把日志淹掉（D4 / INV-5 的同一条口径）。
   */
  #index_plugin_name(instance: IAiaoRxPlugin): void {
    const candidates = this.#plugin_by_name.get(instance.name);
    if (candidates === undefined) {
      this.#plugin_by_name.set(instance.name, [instance]);
      return;
    }
    // 同一个实例经两个工厂引用登记（工厂自检命中后原样返回既有实例）算一个提供方，
    // 不是两个候选：按引用去重，否则它会把自己变成一次假歧义。
    if (candidates.includes(instance)) return;
    candidates.push(instance);
    console.warn(
      `[AiaoRX] Duplicate plugin name '${instance.name}': ${candidates.length} plugins are registered under it. ` +
        `Injecting 'plugin:${instance.name}' will fail until one of them is renamed.`
    );
  }

  /**
   * 依赖键 → 当前实例引用（{@link PluginSchedulerHost.resolveDependency}）。
   *
   * @param dependency - 依赖键
   * @returns 就绪时返回实例引用；未就绪返回 `undefined`
   *
   * @remarks
   * 「就绪」= 引导链（迁移、建表、索引 reconcile）已经跑完，因为 {@link AiaoRx.#connected_adapter_instances}
   * 的唯一写入点就在引导之后。返回的是实例本身而不是名字：纪元按引用判定（US-015 INV-3）。
   *
   * `plugin:x` 的就绪判据是**提供方已进入 `active`**（D3），不是「有人以这个名字注册过」：
   * 依赖方要用的是 `install()` 建起来的东西，注册只说明实例存在。名字解析不出候选时返回
   * `undefined` —— 声明它的插件停在等待态并被点名一次，而不是静默消失（AC#15 / INV-5）。
   */
  #resolve_dependency(dependency: AiaoRxPluginDependency): object | undefined {
    if (dependency === 'adapter:local') return this.#resolve_adapter_instance(this.#config.sync.local?.adapter);
    if (dependency === 'adapter:remote') return this.#resolve_adapter_instance(this.#config.sync.remote?.adapter);
    const provider = resolveUniqueProvider(this.#plugin_by_name, dependency);
    if (provider === undefined) return undefined;
    return this.#scheduler.activationState(provider) === 'active' ? provider : undefined;
  }

  /** 按配置里声明的适配器名查已连接实例；未配置或未连接都返回 `undefined`。 */
  #resolve_adapter_instance(adapterName: string | undefined): IAiaoRxAdapter | undefined {
    if (adapterName === undefined) return undefined;
    return this.#connected_adapter_instances.get(adapterName);
  }

  #reset_worktree_table_set(): void {
    this.#worktree_table_set = WorktreeTableSet.MAIN;
    this.entityManager.resetForWorktreeTableSet();
    this.#worktree_table_set$.next(WorktreeTableSet.MAIN);
  }

  /**
   * 全局拆卸：销毁插件与网关，并把实例复位到「可重新 init」的状态。
   * 仅在所有适配器都已断开时调用。
   *
   * @remarks
   * 复位是拆卸的一半：只销毁不复位，`init()` 会因 `#rx_initialized` 仍为 `true` 而静默早退，
   * 重连拿到的是一个插件已销毁、网关已 dispose 的空壳。三处状态必须一起复位 ——
   * 初始化标志、网关引用、事务游标（断连时可能正卡在一个永远等不到 COMMIT 的事务里，
   * 不复位则重连后每个实体事件都会被塞进 `#need_dispatch_events` 永不派发）。
   *
   * 正在停机时再进来的调用共用进行中的那一轮，成败一致（理由见 {@link AiaoRx.#shutdown_running}）。
   */
  #shutdown(): Promise<void> {
    this.#shutdown_running ??= this.#run_shutdown().finally(() => {
      this.#shutdown_running = undefined;
    });
    return this.#shutdown_running;
  }

  /** {@link AiaoRx.#shutdown} 的一轮拆卸本体。 */
  async #run_shutdown(): Promise<void> {
    // 与 disconnectAll 同口径，且必须在这里再做一次：#shutdown() 也可能从 disconnect()
    // 单点进来（断的是最后一个已连接适配器），那条路径只作废了自己那一个适配器，
    // 其余仍在引导中的 connect() 会在拆卸完成后醒来，把刚清空的已连接集合重新填上。
    // 作废是同步的、不等它们落地（理由见 #invalidate_connect）。
    for (const adapterName of this.#connect_promise_map.keys()) this.#invalidate_connect(adapterName);
    // 先于任何 await 置位：拆卸期间进来的 use() 只登记不安装（见 #shutting_down）。
    this.#shutting_down = true;
    await this.#destroy_plugin();
    // 总闸：#destroy_plugin 漏掉的（安装失败后残留的子作用域等）在这里一并释放，
    // 并把字段置空 —— 下一次 init() 拿到的是全新的连接纪元作用域。
    // 网关在这条线上：它随连接纪元登记，作用域逆序释放保证它按登记的反序拆掉。
    // 历史插件的 `versionManager` 走的是上一行的插件作用域，因此**先于**网关释放 ——
    // 插件的撤销动作还能经网关广播，反过来就不行了。
    await this.#release_connection_scope();
    // 清空 Repository 身份缓存：不清的话，断线重连后 getRepository() 仍会永久复用
    // 断连前那批缓存实例，携带的是断连时刻的陈旧实体状态。
    //
    // entityManager.destroy() 抛错（某个仓储销毁失败）不能让下面的状态复位段漏跑——
    // 否则 #shutting_down 永久卡 true、适配器名与已连接集合不复位，拆卸期的错误反而
    // 把实例锁死。错误留到收尾段之后再抛，调用方仍能看到原始异常。
    let entityManagerError: unknown;
    try {
      this.entityManager.destroy();
    } catch (error) {
      entityManagerError = error;
    }
    // 解绑适配器名：让 localAdapter$ / remoteAdapter$ 的去重环节看到一次变化，
    // 否则仍在订阅中的实时查询会一直复用已断开的适配器实例。`init()` 会重新填回名字。
    this.#local_adapter_sub.next('');
    this.#remote_adapter_sub.next('');
    this.#transaction_stack = [];
    // 复位放在同步收尾段的最后，而不是随 #release_connection_scope() 一起：上面每个 await
    // 都是一次让路，此刻仍有别的 connect() 卡在自己的引导链里、还没走到 #await_plugin_installs()。
    // 提前抹掉安装记录，那个 connect() 醒来时会发现无事可等——一次本该带着安装错误失败的
    // connect() 于是静默地成功返回。
    this.#reset_plugin_scheduling();
    this.#rx_initialized = false;
    this.#shutting_down = false;
    this.#clear_adapter_connected();
    this.#connected_sub.next(false);
    if (entityManagerError !== undefined) throw entityManagerError;
  }

  /**
   * 构造跨 tab 网关并登记进当前连接纪元的作用域。
   *
   * @remarks
   * 拆成**两次** `acquire()` 而不是一次包两步：网关在**构造期**就
   * `createBroadcastTopic()` + `new LeaderElection()`，通道早于 `init()` 打开。
   * 合成一次的话，`init()` 抛错时整条登记不进清单（本原语的既定语义），
   * 那条已经打开的 channel 和那套选举就没有任何人拆得到。
   *
   * 第二次 `acquire()` 返回 `undefined`：`init()` 装的三个转发监听器由
   * `gateway.destroy()` 一并摘除，也就是上一条登记的撤销动作，这里没有独立的逆操作。
   *
   * 别的标签页离开时重读全部活查询：它最后几笔写入可能提交了却没来得及通知（见 {@link PEER_LEFT_EVENT}）。
   * 走事件而不是网关的直接回调：本实例开着事务时，重读要等它收尾，事件会排在事务后面派。
   */
  #init_gateway() {
    const scope = this.#ensure_connection_scope();

    scope.acquire(() => {
      const instance = new AiaoRxTabsGateway({
        dbName: this.#config.dbName,
        clientId: this.#context.clientId!
      });
      this.#gateway = instance;
      return () => {
        instance.destroy(this.#adapters_closed());
        // 只在自己还挂在字段上时才清：重连已写进新实例时，清空会把新纪元的网关抹掉。
        if (this.#gateway !== instance) return;
        this.#gateway = undefined;
        this.#bootstrapped_at = undefined;
      };
    }, 'rx:gateway');

    scope.acquire(() => {
      this.#gateway?.init(
        event => {
          if (event.type === PEER_LEFT_EVENT && !this.#sees_peer_commits()) return;
          this.dispatchEvent(event);
        },
        (type, listener) => this.addEventListener(type as keyof AiaoRxEventMap, listener),
        (type, listener) => this.removeEventListener(type as keyof AiaoRxEventMap, listener)
      );
      return undefined;
    }, 'rx:gateway:init');

    scope.acquire(() => {
      const reread = () => this.entityManager.rereadAllQueries();
      this.addEventListener(PEER_LEFT_EVENT, reread);
      return () => this.removeEventListener(PEER_LEFT_EVENT, reread);
    }, 'rx:gateway:peer-left');
  }

  /**
   * 别的连接提交的内容，本实例重读一次读得到吗；读不到就不派 {@link PEER_LEFT_EVENT}。
   *
   * @remarks
   * 只配了远端的实例读的是同一个服务端，读得到。配了本地适配器的由它自己声明；还没连上时没有结果可补，连上之后读的就是新的。
   */
  #sees_peer_commits(): boolean {
    return !this.#config.sync.local || this.localAdapterIfConnected?.seesPeerCommits === true;
  }

  /** 停机途中连接真正关掉的那一刻：此时登记着的拆卸全部走完（连接纪元先拆、适配器后关）。 */
  #adapters_closed(): Promise<unknown> {
    return Promise.allSettled([...this.#teardown_map.values()].map(teardown => teardown.done));
  }

  /**
   * 连接期间登记「库开着」，并应答移除方的释放请求（US-042）。
   *
   * @remarks
   * 登记随连接纪元的作用域一起撤销：通道马上关，锁等适配器关掉之后才放。收到释放请求时先问应用
   * （{@link AiaoRxOptions.onStorageReleaseRequest}），同意就整个断开；移除方拿到独占锁才删。
   */
  #init_storage_presence() {
    const scope = this.#ensure_connection_scope();
    scope.acquire(
      () =>
        holdStoragePresence(
          this.#config.dbName,
          async () => {
            const released = (await this.#config.onStorageReleaseRequest?.()) ?? true;
            if (released) await this.disconnectAll();
            return released;
          },
          () => this.#adapters_closed()
        ),
      'rx:storage-presence'
    );
  }

  /**
   * 初始化事件系统
   * 设置事务相关的事件监听器
   *
   * @remarks
   * 每个实例只执行一次（见 {@link AiaoRx.#event_initialized}）。断连重连会再次走到这里，
   * 但事务监听器与连接无关，重复注册只会让监听器集合无限膨胀。
   */
  #init_event() {
    if (this.#event_initialized) return;
    this.#event_initialized = true;
    this.addEventListener(TRANSACTION_BEGIN, event => handleTransactionBegin(this.#transaction_stack, event));
    this.addEventListener(TRANSACTION_COMMIT, event =>
      handleTransactionCommit(this.#transaction_stack, this.#event_map, this, event)
    );
    this.addEventListener(TRANSACTION_ROLLBACK, event =>
      handleTransactionRollback(this.#transaction_stack, this.#event_map, this, event)
    );

    ['entityManager', 'schemaManager'].forEach(key =>
      Object.defineProperty(this, key, {
        enumerable: false,
        configurable: false
      })
    );
  }

  /** 登记全部插件后只对齐一趟。守卫与 {@link AiaoRx.#install_one_plugin} 故意重复。 */
  #install_plugin() {
    installPlugin(this.#pluginHost);
  }

  /** 把单个插件交给调度器并对齐一次。守卫与 {@link AiaoRx.#install_plugin} 故意重复。 */
  #install_one_plugin(plugin: IAiaoRxPlugin) {
    installOnePlugin(this.#pluginHost, plugin);
  }

  /** 执行 `plugin.install(scope)`。失败只记日志并重抛。 */
  async #track_plugin_install(plugin: IAiaoRxPlugin, scope: LifecycleScope): Promise<void> {
    return trackPluginInstall(this.#pluginHost, plugin, scope);
  }

  /** 从连接纪元作用域上派生一个插件激活作用域，并登记进 {@link AiaoRx.#plugin_scopes}。 */
  #create_plugin_scope(plugin: IAiaoRxPlugin): LifecycleScope {
    return createPluginScope(this.#pluginHost, plugin);
  }

  /** 释放一次插件激活作用域并注销登记。 */
  async #discard_plugin_scope(plugin: IAiaoRxPlugin, scope: LifecycleScope): Promise<void> {
    return discardPluginScope(this.#pluginHost, plugin, scope);
  }

  /** 连接纪元作用域的唯一创建点：`init()` 与 `init()` 之后的 `use()` 都经由这里。 */
  #ensure_connection_scope(): LifecycleScope {
    this.#connection.scope ??= new LifecycleScope(`rx:${this.#config.dbName}`);
    return this.#connection.scope;
  }

  /** 释放并置空连接纪元作用域。置空同步，dispose 异步。 */
  #release_connection_scope(): Promise<void> {
    return releaseConnectionScope(this.#pluginHost);
  }

  /** 纪元结束时复位调度记录。 */
  #reset_plugin_scheduling(): void {
    resetPluginScheduling(this.#pluginHost);
  }

  /** 撤销 {@link AiaoRx.repository} 的一次注册，按配置对象身份守卫。 */
  #unregister_repository(repositoryName: string, config: IRepositoryConfig): void {
    unregisterRepository(this.#pluginHost, repositoryName, config);
  }

  /** 撤销 {@link AiaoRx.queryCacheEngine} 的一次注册，按工厂对象身份守卫。 */
  #unregister_query_cache_engine(factory: QueryCacheEngineFactory): void {
    if (this.#query_cache_engine !== factory) return;
    this.#query_cache_engine = undefined;
  }

  /** 撤销 {@link AiaoRx.queryCacheOutbox} 的一次注册，按提供者对象身份守卫。 */
  #unregister_query_cache_outbox(provider: QueryCacheOutboxProvider): void {
    if (this.#query_cache_outbox !== provider) return;
    this.#query_cache_outbox = undefined;
  }

  /** 写入物化来源槽；已被另一个来源占着时抛错（一条连接至多一个）。 */
  #assign_branch_materialization_source(source: BranchMaterializationSource): void {
    const current = this.#branch_materialization_source;
    if (current !== undefined && current !== source) {
      throw new Error('[AiaoRX] 这条连接已经登记了一个分支物化来源；一条连接至多一个，先撤销前一个再登记。');
    }
    this.#branch_materialization_source = source;
  }

  /** 撤销 {@link AiaoRx.branchMaterializationSource} 的一次登记，按来源对象身份守卫。 */
  #unregister_branch_materialization_source(source: BranchMaterializationSource): void {
    if (this.#branch_materialization_source !== source) return;
    this.#branch_materialization_source = undefined;
  }

  /**
   * 引导收尾时点名检查：声明了 `SyncType.QueryCache` 的实体是否都有引擎可用。
   *
   * @throws {@link AiaoRxMissingPluginError} 有这样的实体而引擎槽是空的
   *
   * @remarks
   * 放在 `#await_plugin_installs()` **之后**：插件正是在那一趟里调用
   * {@link AiaoRx.queryCacheEngine} 的，早一步检查必然误报。
   *
   * 逐个实体扫而不是只判「有没有」，是为了让错误点名第一个受影响的实体 —— 「某处配置错了」
   * 这种错误信息，与不报没有区别。
   */
  #assert_query_cache_engine(): void {
    if (this.#query_cache_engine !== undefined) return;
    for (const EntityType of this.#config.entities) {
      if (this.entitySync.resolve(EntityType)?.type !== SyncType.QueryCache) continue;
      throw missingQueryCacheEngineError(getEntityMetadata(EntityType).name);
    }
  }

  /**
   * 引导收尾时点名检查：声明了 `SyncType.QueryCache` 的实体是否都有出站队列可用。
   *
   * @throws {@link AiaoRxMissingPluginError} 有这样的实体而队列槽是空的
   *
   * @remarks
   * 与 {@link AiaoRx.#assert_query_cache_engine} 同一时机、同一形状，分两个方法是因为
   * 两个槽由不同的包填，缺哪个就该点名哪个包。合并成一条只会让缺 sync 插件的人
   * 去装 querycache 插件。
   *
   * 不许「没装就当空集」：读引擎的对账拿待提交写把「远端没返回」和「本地离线写过」
   * 区分开，空集会让每一条离线写都被当成孤儿删掉 —— 静默降级在这里等于丢用户数据。
   */
  #assert_query_cache_outbox(): void {
    if (this.#query_cache_outbox !== undefined) return;
    for (const EntityType of this.#config.entities) {
      if (this.entitySync.resolve(EntityType)?.type !== SyncType.QueryCache) continue;
      throw missingQueryCacheOutboxError(getEntityMetadata(EntityType).name);
    }
  }

  /** 表就绪后等待已经开工的插件安装。 */
  async #await_plugin_installs(): Promise<void> {
    return awaitPluginInstalls(this.#pluginHost);
  }

  /**
   * 冻结配置：顶层 `Object.freeze`（键不可增删改），声明式子树深冻结，
   * {@link LIVE_BEHAVIOUR_CONFIG_KEYS} 列出的字段整棵跳过。
   */
  #freeze_config(): void {
    freezeConfig(this.#pluginHost);
  }

  /** 逆插入序串行拆卸所有插件。 */
  async #destroy_plugin(): Promise<void> {
    return destroyPlugin(this.#pluginHost);
  }

  #createPluginHost(): PluginLifecycleHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主 getter 需捕获 AiaoRx 私有字段
    const host = this;
    return {
      get rxInitialized() {
        return host.#rx_initialized;
      },
      get shuttingDown() {
        return host.#shutting_down;
      },
      get pluginMap() {
        return host.#plugin_map;
      },
      get pluginByName() {
        return host.#plugin_by_name;
      },
      get scheduler() {
        return host.#scheduler;
      },
      get bootstrappingConnects() {
        return host.#bootstrapping_connects;
      },
      get connectedAdapters() {
        return host.#connected_adapters;
      },
      get pluginScopes() {
        return host.#plugin_scopes;
      },
      get connection() {
        return host.#connection;
      },
      get config() {
        return host.#config;
      },
      get repositoryConfigMap() {
        return host.#repository_config_map;
      },
      ensureConnectionScope: () => host.#ensure_connection_scope()
    };
  }

  /**
   * @param type - 事件类型
   * @returns 事件监听器集合
   */
  #listener<T extends keyof AiaoRxEventMap>(type: T): Set<EventListener<AiaoRxEventMap[T]>> {
    let listeners = this.#event_map.get(type);
    if (!listeners) {
      listeners = new Set();
      this.#event_map.set(type, listeners);
    }
    // 每个 key 只会存储其自身事件类型的监听器，这是 TS 无法跟踪的不变式
    return listeners as Set<EventListener<AiaoRxEventMap[T]>>;
  }

  /**
   * 登记插件的系统贡献。
   *
   * @param plugin - 刚由工厂造出来的插件实例
   * @throws {@link Error} 插件在 `init()` 之后才注册，或能力名已被别的插件占了，或贡献形状非法
   *
   * @remarks
   * **`init()` 之后注册带 `system` 的插件必须抛错。** 那时 `schemaManager.init()` 已经跑完，
   * 贡献的实体再也进不了 `config.entities`——静默跳过留下的是一个「装了插件、表却没建」的库，
   * 而它与「没装插件」在类型上完全一样，第一次用到时才炸，且错误指向的是取数那一行。
   *
   * 判据用 `#rx_initialized` 而不是「连上没有」：`init()` 是 `connect()` 的第一步，
   * 挡在这里同时挡住了 `connect()` 之后，而且挡得更早、错误信息更接近成因。
   *
   * 能力名撞车同样抛错：两个插件都认领 `workingTree` 时，谁的表被建出来取决于 `use()` 的
   * 顺序，而水位行里只会留下一个包名——守卫此后会把用户指向错误的包。
   */
  #register_system_contribution(plugin: IAiaoRxPlugin): void {
    const contribution = plugin.system;
    if (!contribution) return;
    if (this.#rx_initialized) {
      throw new Error(
        `[AiaoRX] 插件 "${plugin.name}" 贡献了系统能力，必须在 connect() 之前 use()：` +
          '系统表随建表一次建出，此刻已经来不及了'
      );
    }
    assertValidSystemContribution(contribution, plugin.name);
    const registered = this.#system_contributions.get(contribution.capability);
    if (registered && registered !== contribution) {
      throw new Error(
        `[AiaoRX] 能力 "${contribution.capability}" 已由 ${registered.packageSpecifier} 认领，` +
          `${contribution.packageSpecifier} 不能重复认领`
      );
    }
    this.#system_contributions.set(contribution.capability, contribution);
    // 两份清单，两个问题：
    // 模块级登记簿回答「这个类是不是系统表」。它必须是模块级的——`isSystemEntity()` 是个纯
    // 函数，跨包调用点（如 http 适配器判定要不要把这张表推上远端）拿不到 AiaoRx 实例。
    registerSystemEntities(contribution.entities);
    // 实例级清单回答「**本库**该建哪些系统表」。建表只读这一份，于是没 use() 过本插件的库
    // 不会被建出这些表，也不吃它们的迁移。见 #contributed_system_entities。
    for (const EntityClass of contribution.entities) {
      if (!this.#contributed_system_entities.includes(EntityClass)) {
        this.#contributed_system_entities.push(EntityClass);
      }
    }
  }

  /**
   * 引导期只读状态：未认领能力守卫与引导指纹共用同一趟事务读 `rx_migration` 全表。
   *
   * @param adapter - 本地适配器
   * @returns 已认领的能力名与已存的引导指纹
   *
   * @remarks
   * 防的事故没有编译期形态：装过插件的库被**没装**该插件的客户端打开，那些表照样在，
   * 写原语却一层拦截都没有，于是用户编辑安静地绕过该能力的簿记。
   *
   * 自开一次引导期只读事务、不复用 `runMigrations()` 里那次读：省下的那次读换来的是
   * 「守卫一定跑在第一次写之前」这条由**调用位置**保证、而不是由函数内部行文保证的性质。
   */
  async #readBootstrapState(adapter: AiaoRxAdapterLocalBase): Promise<{
    readonly claimedNames: readonly string[];
    readonly bootstrapFingerprints: ReadonlySet<string>;
    /** 指纹写下的时刻；没有指纹、或者写下时设备时钟偏快，那个时刻还没到，就是 `undefined` */
    readonly bootstrappedAt: Date | undefined;
  }> {
    const records = await adapter.bootstrapTransaction(
      executor => executor.getRepository(AiaoRxMigration).find({ where: { combinator: 'and', rules: [] } }),
      false
    );
    const names = records.map(({ name }) => name);
    const writtenAt = records.find(({ name }) => name.startsWith(BOOTSTRAP_FINGERPRINT_PREFIX))?.executedAt;
    return {
      claimedNames: names,
      bootstrapFingerprints: readBootstrapFingerprints(names),
      bootstrappedAt: writtenAt && writtenAt.getTime() <= Date.now() ? writtenAt : undefined
    };
  }

  /**
   * 本次引导的指纹：实体结构、实例级存储声明与系统/接入方两条迁移链的名字。
   *
   * @param systemMigrations - 已按贡献方展开的系统迁移链
   * @returns 64 位十六进制 SHA-256
   */
  #bootstrapFingerprint(systemMigrations: MigrationType[]): string {
    return computeBootstrapFingerprint({
      entities: [...new Set([...this.systemEntities, ...this.#config.entities])],
      entityStorage: this.#config.entityStorage,
      systemMigrations: systemMigrations.map(migration => migration.name),
      userMigrations: (this.#config.migrations ?? []).map(migration => migration.name)
    });
  }

  /** 指纹行的迁移表记录；首装随建表同批写入，既有库完整引导后单独写。 */
  #bootstrapFingerprintRow(fingerprint: string): AiaoRxMigration {
    const record = this.entityManager.instantiate(AiaoRxMigration);
    record.name = bootstrapFingerprintName(fingerprint);
    record.executedAt = new Date();
    return record;
  }

  /**
   * 身份核对没通过时，除了让 `connect()` 失败，还要把这个适配器的名字从仓储的读路径上撤回。
   *
   * @param adapterName - 正在连接的适配器名
   * @param step - 核对或写下身份绑定的那一步
   *
   * @remarks
   * 仓储按名字经 `localAdapter$` 解析适配器，而名字在 `init()` 里就已经发布了，并不看「已连接」。
   * 只让 `connect()` 抛错，应用没停手的话后续查询照样读得到库里上一个身份的行。撤回之后读会像「还没连上」
   * 一样一直等待；与断连时是同一个动作，成功的 `connect()` 会把名字发布回来。
   *
   * 不只身份对不上（`AiaoRxIdentityMismatchError`）才撤回：认领残缺（竞争行在、绑定行不在，只有手工改库
   * 才写得出）、绑定写不进去，都是声明了身份却没能核实这个库属于谁，与对不上同样不能放行读。
   */
  async #refuseOnIdentityFailure<R>(adapterName: string, step: () => R | Promise<R>): Promise<R> {
    try {
      return await step();
    } catch (error) {
      this.#retract_adapter_name(adapterName);
      throw error;
    }
  }

  /** 身份绑定行的迁移表记录；新库随建表同批写入，既有库未绑定时单独写。 */
  #identityBindingRow(identityKey: string): AiaoRxMigration {
    const record = this.entityManager.instantiate(AiaoRxMigration);
    record.name = identityWatermarkName(identityKey);
    record.executedAt = new Date();
    return record;
  }

  /** 首次绑定的固定竞争行；不同身份必须在同一唯一键上竞争。 */
  #identityBindingClaimRow(): AiaoRxMigration {
    const record = this.entityManager.instantiate(AiaoRxMigration);
    record.name = identityClaimName();
    record.executedAt = new Date();
    return record;
  }

  /**
   * 把身份绑定写进既有库的 `rx_migration`。
   *
   * @param adapter - 本地适配器
   * @param identityKeys - 本客户端声明的身份的两种键
   *
   * @remarks
   * 读与写在同一个事务里：读到的状态就是写入时的状态。事务里再核对一次，是为了防另一个标签页
   * 在前面那次只读之后抢先把库绑给了别的身份——那种情况宁可拒绝，也不能写出两个身份的绑定行。
   * 同一身份并发写下同一行时唯一索引挡下后者，行里的值正是它要写的，当作已写入。
   */
  async #recordIdentityBinding(adapter: AiaoRxAdapterLocalBase, identityKeys: AiaoRxIdentityKeys): Promise<void> {
    for (;;) {
      try {
        await adapter.bootstrapTransaction(executor => this.#writeIdentityBinding(executor, identityKeys), false);
        return;
      } catch (error) {
        if (!isUniqueConstraintViolation(error)) throw error;
      }
    }
  }

  /**
   * {@link AiaoRx.#recordIdentityBinding} 的事务体：结束时库里恰好有本身份的一行现行键。
   *
   * @remarks
   * 已经是这样就不写；没绑定过就写下竞争行与绑定行；留着 0.0.29 的旧键就换成现行键，现行键也在时只删旧键那一行。
   *
   * 换键是「先建现行行、再删旧行」：迁移行的 `name` 只读，改不了；先建则让并发的另一方撞上唯一索引，重读后收敛。
   */
  async #writeIdentityBinding(executor: TransactionExecutor, identityKeys: AiaoRxIdentityKeys): Promise<void> {
    const repository = executor.getRepository(AiaoRxMigration);
    const records = await repository.find({ where: { combinator: 'and', rules: [] } });
    const names = records.map(record => record.name);
    if (assertIdentityBinding(names, identityKeys)) return;
    const legacy = records.find(record => record.name === identityWatermarkName(identityKeys.legacy));
    if (!names.includes(identityClaimName())) await repository.create(this.#identityBindingClaimRow());
    if (!names.includes(identityWatermarkName(identityKeys.current))) {
      await repository.create(this.#identityBindingRow(identityKeys.current));
    }
    if (legacy !== undefined) await repository.remove(legacy);
  }

  /**
   * 完整引导收尾：按实体现在的结构重建变更触发器，并把 `rx_migration` 里的引导指纹换成这一条。
   *
   * @param adapter - 本地适配器
   * @param fingerprint - {@link AiaoRx.#bootstrapFingerprint} 的结果
   *
   * @remarks
   * 每次完整引导都重建，不看这次有没有跑迁移：迁移提交之后进程就没了的库，下次打开也得补上。
   *
   * 两件事在同一个事务里，指纹说的才是库里现在这套触发器。分成两个事务的话，两个结构不同的标签页交错收尾，
   * 会留下一个的触发器和另一个的指纹，后者从此走快速路径，一直用着不认得新列的触发器。
   *
   * 先删指纹再重建：第一句就是写，延迟事务拿到写锁之后才去读表结构。
   * 并发实例写下同一指纹时唯一索引挡下后者、整笔回滚：对方已经按同一结构重建过，当作已写入。
   */
  async #finishFullBootstrap(adapter: AiaoRxAdapterLocalBase, fingerprint: string): Promise<void> {
    const row = this.#bootstrapFingerprintRow(fingerprint);
    try {
      await adapter.bootstrapTransaction(async executor => {
        await executor.query(clearBootstrapFingerprintsSql(executor.tableRef(AiaoRxMigration)));
        await adapter.rebuildChangeTriggers?.(this.#config.entities, executor);
        await executor.getRepository(AiaoRxMigration).create(row);
      }, false);
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
    }
    this.#bootstrapped_at = row.executedAt;
  }

  /**
   * 在既有库上补建缺失的**系统**表。
   *
   * @param adapter - 本地适配器
   *
   * @remarks
   * 与 {@link AiaoRx.#ensureEntityTables} 分开，不是为了少建几张表，而是为了时机：
   * 系统迁移要往这些表里写初始行，因此它们必须在系统迁移之前就位；而接入方实体表
   * 保持原有时机（接入方迁移之后），提前建会改变接入方迁移看到的库状态。
   *
   * 这里的 `isTableExisted` 是**承重的**，不是省 DDL 的优化：两个后端的 `CREATE TABLE` 都**没有**
   * `IF NOT EXISTS`（`sqlite-core/src/table/create_table_sql.ts`、`pglite/src/table/create_table_sql.ts`
   * 都是裸 `CREATE TABLE`；该子句只出现在建索引那一句上）。把一张已存在的表送进 `createTables()`
   * 会直接报错，于是整条 `connect()` 在既有库上炸掉。
   *
   * **探测是逐张顺序发的，两个循环加起来每次 `connect()` 约十几次往返。** 一次元数据查询
   * （`sqlite_master` / `information_schema.tables` 各一句）就能把这批答案一起取回来，但那要求
   * 适配器长出「批量取现存表名」这个公开能力，六个后端两种方言各实现一遍——是一次适配器公开面
   * 扩张，而且落在 `connect()` 这条全仓都走的路径上。顺延记录见 `requirements/roadmap.md`
   * 的「epic-006 评审顺延的架构项」。
   */
  async #ensureSystemTables(adapter: AiaoRxAdapterLocalBase): Promise<void> {
    const missingEntities: EntityType[] = [];

    for (const entityType of this.systemEntities) {
      const existed = await adapter.isTableExisted(entityType);
      if (!existed) {
        missingEntities.push(entityType);
      }
    }

    if (missingEntities.length > 0) {
      await adapter.createTables(missingEntities);
    }
  }

  /**
   * **接入方**的实体：注册清单摘掉本实例的系统表。建表侧都按它取，系统表另有 {@link AiaoRx.#ensureSystemTables} 与系统迁移。
   *
   * @remarks
   * `config.entities` 里混着 {@link SchemaManager.init} 注入的系统表，而它们已在
   * {@link AiaoRx.#ensureSystemTables} 建过了。挡住它们的其实是上一行那次 `isTableExisted`
   * ——刚建完的表查出来就是存在的——但那是一个**跨方法的巧合**：它依赖「系统表先建」这一执行
   * 顺序，而这里显式摘出去不依赖任何顺序。差别在 `CREATE TABLE` 没有 `IF NOT EXISTS`
   * （见 {@link AiaoRx.#ensureSystemTables}）：一旦顺序被调换，重复下发就不是多跑一趟，是直接报错。
   *
   * **摘系统表按 {@link AiaoRx.systemEntities}（本实例的清单），不用模块级的 `isSystemEntity()`。**
   * 这是建表侧，与 {@link SchemaManager.init} / {@link AiaoRx.#ensureSystemTables} 同一条口径
   * （`systemEntities` 的 `@remarks` 把这条写成了不变量）。模块级登记簿是只增不减的活视图，
   * 认得进程里**任何一个**库登记过的身份：同进程里只要有别的库 `use()` 过某插件，本库一个
   * 身份撞上贡献表的接入方实体（`@Entity({namespace:'rx', name:'Commit'})` 是合法声明，
   * `namespace` 无人校验）就会在这里被判成「系统表」而静默跳过建表——首次查询报 `no such table`，
   * 错误里没有一个字指向实体注册。按类引用比而不是按 `namespace:name` 比也是刻意的：
   * 这里要回答的正是「**是不是同一个类**」，撞名的两个类必须分开。
   */
  #businessEntities(): EntityType[] {
    const systemEntities = new Set<EntityType>(this.systemEntities);
    return this.#config.entities.filter(EntityType => !systemEntities.has(EntityType));
  }

  /**
   * 引导指纹命中时，在既有库上补建缺失的业务实体表。
   *
   * @param adapter - 本地适配器
   *
   * @remarks
   * 指纹只说明这个版本的引导走完过，不说明表此刻还在。结构变过的库不走这里，见
   * {@link AiaoRxAdapterLocalBase.upgradeEntityTables}。
   */
  async #ensureEntityTables(adapter: AiaoRxAdapterLocalBase): Promise<void> {
    const missingEntities: EntityType[] = [];

    for (const entityType of this.#businessEntities()) {
      const existed = await adapter.isTableExisted(entityType);
      if (!existed) {
        missingEntities.push(entityType);
      }
    }

    if (missingEntities.length > 0) {
      await adapter.createTables(missingEntities);
    }
  }

  /**
   * US-030 AC#6：实体声明了存储约束（CHECK / 条件唯一索引 / 区间排他）而适配器没有漂移检查
   * 能力时，`connect()` 即抛错。
   *
   * @remarks
   * 漂移检查是 `checkEntityConstraints`（{@link AiaoRxAdapterLocalBase} 上的可选成员，
   * 接口成员访问而非 duck-typed 字符串探测）。本地适配器缺该成员用仓库已有的类型化能力
   * 错误 {@link AiaoRxLocalAdapterCapabilityError}。
   *
   * 远端适配器（supabase / http）不掌控 DDL，永远不实现它；但只有**主存储落在这个远端上**的
   * 实体（remote-only）才算「声明落空」。「本地 + 远端同步」的实体由本地适配器承担约束，
   * 远端只是同步对端——按「声明了就拒」处理会让整个同步应用连不上远端。
   * 不静默降级为应用层校验：静默之后「不变量在存储层成立」就退回成一句只有门面守着的声明。
   *
   * 判定不建连接：调用方把它排在 `adapter.connect()` 之前，失败无需 disconnect，
   * 不会占住 SQLite 族的文件存储锁。
   */
  #assert_storage_constraint_support(adapterName: string, adapter: IAiaoRxAdapter): void {
    const declaring = this.#config.entities.filter(entity =>
      declaresStorageConstraints(getEntityStorageMetadata(this, entity))
    );
    if (declaring.length === 0) return;
    // 接口成员访问（AiaoRxAdapterLocalBase.checkEntityConstraints?）而非 duck-typed 字符串探测
    const driftCapability = adapter as Pick<AiaoRxAdapterLocalBase, 'checkEntityConstraints'>;
    if (typeof driftCapability.checkEntityConstraints === 'function') return;
    if (isLocalAdapter(adapterName, this.#config)) {
      throw new AiaoRxLocalAdapterCapabilityError(adapterName, ['checkEntityConstraints']);
    }
    const remotePrimary = declaring.filter(entity => {
      const primary = selectPrimaryAdapter(this.entitySync.resolve(entity));
      return primary?.kind === 'remote' && primary.adapter === adapterName;
    });
    if (remotePrimary.length === 0) return;
    throw new AiaoRxError(
      `适配器 '${adapterName}' 不支持声明式存储约束（checks / 条件唯一 where / exclusions）：` +
        `远端适配器（supabase / http）不掌控 DDL。主存储在该适配器上的实体：` +
        `${remotePrimary.map(entity => getEntityMetadata(entity).name).join('、')}。` +
        `请把这些实体的主存储放在本地适配器上（本地 + 远端同步的实体由本地适配器承担约束）。`
    );
  }
}
