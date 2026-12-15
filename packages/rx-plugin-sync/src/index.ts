/**
 * @packageDocumentation
 * `@aiao/rx-plugin-sync` —— 推拉同步、冲突处理与仓库依赖序。
 *
 * @remarks
 * 核心 `@aiao/rx` 只保留**原语**：`AiaoRxSync` 水位表、变更编解码、冲突模型
 * （`ConflictResolution` / `AiaoRxConflictError`）与同步资格判定。搬进本包的是**消费者**：
 * 整库与单仓库两个粒度的 push / pull / sync、冲突落地、依赖拓扑序、过期清理与出站队列。
 *
 * US-025 阶段 D 之前这些入口挂在 `@aiao/rx-plugin-history` 的 `VersionManager` 上。
 * 两件事的生命周期本就不同：撤销重做要在第一条 `rx_change` 之前就位，推拉同步则只在
 * 配了远端时才有意义，所以它们各自成包。
 *
 * 本包 `inject: ['plugin:history']`，反向没有依赖——历史包不认识本包。这条单向耦合只走
 * 一张窄接口：一次往返结束时 undo 边界要作废、待拉计数要结算，而那些状态的主人在历史侧。
 *
 * @example
 * ```ts
 * import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
 * import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
 *
 * rx.use(aiaoRxPluginHistory);
 * rx.use(aiaoRxPluginSync);
 * await rx.connect();
 *
 * await rx.syncManager.sync();
 * ```
 */
export * from './plugin.js';
// `SyncManager.bulkSync()` 的形参与返回值。
export type { BulkSyncOptions, BulkSyncResult } from './bulk-sync.js';
// `SyncManager.checkRepositoryUpdates()` 的返回值。函数本身是内部实现。
export type { CheckRepositoryUpdatesResult } from './check-repository-updates.js';
// `SyncManager.cleanupExpired()` 的形参与返回值。同名的自由函数是该方法的实现，
// 全仓只有 `SyncManager.ts:427` 与本包测试相对 import 它——转出去等于多一个能绕开
// `SyncManager` 自身前置校验的入口。
export type { CleanupExpiredOptions, CleanupExpiredResult } from './cleanup-expired.js';
// `SyncManager.getRepositoryDependencyGraph()` 的返回值，连同图上的外键与环（US-038）。图的构建函数是内部实现。
export type { DependencyCycle, DependencyForeignKey, DependencyGraph } from './dependency-graph.js';
// 分区清理时还被本地别的行经外键引用、暂时留在本机的行，进拉取结果的 `failures`（US-033）。
export { AiaoRxBucketCleanupBlockedError } from './bucket-cleanup-blocked-error.js';
// 外键成环的仓库推拉不了时进 `failures` 的错误（US-038）。
export { AiaoRxForeignKeyCycleError, type AiaoRxForeignKeyCycleReason } from './foreign-key-cycle-error.js';
// `SyncManager.getAllRepositorySyncStatus()` 的可选过滤器。
export type { GetAllRepositorySyncStatusFilter } from './get-all-repository-sync-status.js';
// `getRepositorySyncStatus()` 的返回值。
export type { RepositorySyncStatus } from './get-repository-sync-status.js';
// QueryCache 出站队列的三个入口（US-025 阶段 D 从核心搬来）。前两个供应用与 DevTools
// 手动驱动一轮重放 / 读队列长度；`pendingQueryCacheWriteIds` 还兼作核心
// `QueryCacheOutboxProvider` 的实现，由本包的插件在 `install()` 里登记进宿主。
export {
  countQueryCacheOutbox,
  flushQueryCacheOutbox,
  pendingQueryCacheWriteIds,
  type QueryCacheOutboxFailure,
  type QueryCacheOutboxResult
} from './query-cache-outbox.js';
// 远端身份不匹配时同步入口抛出的错误，以及 `SyncManager.rebindRemoteBackend()` 的返回值。
// 核对与绑定的函数是内部实现：转出去等于多一个能绕开入口前置校验的写入口。
export { RemoteBackendMismatchError, type RebindRemoteBackendResult } from './remote-backend.js';
// QueryCache 远端 / 本地缓存的实体标识。读引擎包（`@aiao/rx-plugin-querycache`）的在线读写与本包的
// 离线重放共用这一个函数 —— 读引擎包本就依赖本包，标识只能从这一侧出。
export { queryCacheEntityIdentifier } from './query-cache-entity-identifier.js';
// 同 `cleanup-expired`：只转 `SyncManager.syncBranches()` 的返回值（连同 `skipReasons` 的
// 元素类型），自由函数收回。
export type { SyncBranchSkipReason, SyncBranchesResult } from './sync-branches.js';
// 实例由插件装配，用户不自己 new，因此只转类型不转类。
export { AiaoRxSyncBucketProgress, AiaoRxSyncBucketRow, AiaoRxSyncIdentityBinding } from './scoped-sync.entity.js';
export {
  IdentityMismatchError,
  canonicalize,
  filterFingerprint,
  identityFingerprint,
  scopedDatabaseName,
  scopedIdentityKind,
  type PendingChangeCountAdapter,
  type PendingChangeProbe,
  type ScopedEntitySyncInfo,
  type ScopedIdentityKind,
  type ScopedSyncAdapter,
  type ScopedSyncIdentity,
  type ScopedSyncIdentitySource
} from './scoped-sync.js';
export type { SyncManager } from './SyncManager.js';
