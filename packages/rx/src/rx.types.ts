import { EntityType } from './entity/entity.interface.js';
import { EntityMetadata } from './entity/metadata.interface.js';
import { SyncType } from './entity/sync-options.interface.js';
import { RepositoryConstructor, RepositoryInstance } from './rx-adapter.js';
import { AiaoRxEvent } from './rx-events.js';
import { AiaoRxOptions } from './rx.interface.js';

export type EventListener<T> = (event: T) => void;

export type AiaoRxConfig = AiaoRxOptions;

/**
 * 不参与深冻结的 {@link AiaoRxOptions} 字段 —— 它们装的是**活的行为**而非声明式数据。
 *
 * - `entities`：实体构造器数组。它既是 `SchemaManager.init()` 的注册表（还要往里 push
 *   内建实体与多对多中间表），其元素的 prototype 又要被 `EntityManager.init()` 挂上
 *   `ENTITY_MANAGER`。冻住会让 push 抛 `object is not extensible`、让 `new Entity()`
 *   抛 `need init rx`。
 * - `migrations`：`up` / `down` 是调用方的回调。深冻结连函数自身的属性一起冻住
 *   （闭包状态、测试替身的调用记录），首次调用即抛 `object is not extensible`。
 * - `syncOverrides`：条目里装的是调用方的实体**类**与 Filter 的 `filter` 函数，理由同上两条。
 *   构造函数已经把它换成本实例自有的快照（数组与条目、`sync` 两层纯数据各自浅冻结），
 *   只是不顺着实体类与函数往下冻。
 *
 * - `entityStorage`：构造函数已深快照并冻结声明数据，实体类仍需正常绑定，不能顺着 `entity` 冻结。
 *
 * 其余字段（`sync` / `context` 等）是声明式数据，仍然深冻结；新增声明式字段自动受保护。
 * 契约由 `__tests__/AiaoRx.config-freeze.spec.ts` 锁定。
 */
export const LIVE_BEHAVIOUR_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'entities',
  'migrations',
  'syncOverrides',
  'entityStorage'
]);

/**
 * 一个打开中的事务上下文
 *
 * @remarks
 * `id` 为 `undefined` 表示派发方没有提供事务身份——这些匿名事务共用同一个上下文，
 * 与引入身份之前的语义一致。
 */
export interface TransactionContext {
  id: string | undefined;
  depth: number;
  events: AiaoRxEvent[];
}

/**
 * IRepositoryConfig 统一注册配置
 *
 * @remarks
 * 增量 merge 实现**不在这里**：它按 task 类型注册在
 * {@link QueryManager.registerMergeCreateFn} 一族上，由各 Repository 自己在构造期登记
 * （见 `TreeRepository` / `GraphRepository`）。这里只声明「用哪个类、要不要动态造实体、
 * 哪些同步策略撑不住」。
 */
export interface IRepositoryConfig<RT extends RepositoryInstance = RepositoryInstance> {
  /**
   * 根据 {@link EntityMetadata} 动态生成 Entity 类（中间表等场景）
   */
  entityGenerator?: (metadata: EntityMetadata) => EntityType | EntityType[];

  class: RepositoryConstructor<RT>;

  /**
   * 本仓储撑不住的同步策略，键是策略、值是**不支持的理由**。
   *
   * @remarks
   * 注册期校验会把这里的声明翻成 `unsupportedRepositorySyncType` 违规，理由原样拼进消息 ——
   * 所以理由要写清「为什么坏」和「改用什么」，它是开发者唯一能看到的说明。
   *
   * 「哪种仓储在哪种策略下会坏」是仓储实现的知识，核心没有判据，因此由注册方声明而不是
   * 核心硬编码；插件注册的仓储与核心内置仓储在这条规则上走同一条路。
   *
   * @example
   * ```typescript
   * rx.repository('TreeRepository', {
   *   class: TreeRepository, // 来自 @aiao/rx-plugin-tree
   *   unsupportedSyncTypes: {
   *     [SyncType.QueryCache]: '树查询依赖本地完整的祖先链，而缓存只覆盖查过的 where 命中的行。'
   *   }
   * });
   * ```
   */
  unsupportedSyncTypes?: Partial<Record<SyncType, string>>;

  /**
   * 本仓储撑不住规则形式的写权限（US-029）时，**不支持的理由**。
   *
   * @remarks
   * 注册期校验会把实体上的每条规则翻成 `invalidPermissions` 违规，理由原样拼进消息。
   * 规则判定落在门面的公开写入口上；仓储另有绕开门面的写入口时（如图插件的 `addEdge()` 直写边表），
   * 声明了规则也拦不住，所以由注册方声明而不是核心硬编码。
   *
   * @example
   * ```typescript
   * rx.repository('GraphRepository', {
   *   class: GraphRepository, // 来自 @aiao/rx-plugin-graph
   *   unsupportedPermissionRules: 'addEdge() 直写边表、不经门面写入口，规则判定管不到这些写。'
   * });
   * ```
   */
  unsupportedPermissionRules?: string;
}
