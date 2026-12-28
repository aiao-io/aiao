import {
  AiaoRx,
  AiaoRxError,
  AiaoRxPartialSyncError,
  getCurrentBranch,
  getEntityMetadata,
  getLocalSystemRepositories,
  getRemoteSystemRepositories,
  PullOptions,
  PullResult,
  PushOptions,
  PushResult,
  SWITCH_BRANCH_BEGIN,
  SWITCH_BRANCH_COMMIT,
  SyncResult,
  type AiaoRxAdapterRemoteBase,
  type BucketReadRequest,
  type BucketReadResult
} from '@aiao/rx';
import type { PushInFlightRegistry, SyncHistoryBridge } from '@aiao/rx-plugin-history';
import { ReplaySubject, Subscription } from 'rxjs';
import { exchangesBuckets } from './bucket-exchange.js';
import { bulkSync, type BulkSyncOptions, type BulkSyncResult } from './bulk-sync.js';
import { checkRepositoryUpdates, type CheckRepositoryUpdatesResult } from './check-repository-updates.js';
import { cleanupExpired, type CleanupExpiredOptions, type CleanupExpiredResult } from './cleanup-expired.js';
import { buildDependencyGraph, type DependencyGraph, type RepositoryIdentifier } from './dependency-graph.js';
import { getAllRepositorySyncStatus, type GetAllRepositorySyncStatusFilter } from './get-all-repository-sync-status.js';
import { getRepositorySyncStatus, type RepositorySyncStatus } from './get-repository-sync-status.js';
import { pullRepository, type PullRepositoryOptions, type PullRepositoryResult } from './pull-repository.js';
import { pull } from './pull.js';
import { pushRepository, type PushRepositoryOptions, type PushRepositoryResult } from './push-repository.js';
import { push } from './push.js';
import {
  bindRemoteBackend,
  bindScopedIdentity,
  boundRemoteBackend,
  rebindRemoteBackend,
  type RebindRemoteBackendResult
} from './remote-backend.js';
import { syncBranches, type SyncBranchesResult } from './sync-branches.js';
import { setupSyncListeners } from './sync-listeners.js';
import {
  assertSyncOnMainCheckout,
  hasSyncedData,
  partialResultOf,
  partialSyncInvalidatesHistory
} from './sync-manager.utils.js';
import { syncRepository, type SyncRepositoryOptions, type SyncRepositoryResult } from './sync-repository.js';
import { topologicalSort, type SortDirection } from './topological-sort.js';

/** 待拉数重算被拉取抢先时最多数几遍（见 {@link SyncManager.refreshPullableCount}） */
const PULLABLE_REFRESH_ATTEMPTS = 3;

/**
 * 订阅之后的待拉校验最多等多久（毫秒），等那次会覆盖它的整库拉取开始（见 {@link SyncManager.settleSubscriptionCheck}）
 *
 * @remarks
 * 应用连上远端之后通常紧接着拉一轮，订阅往往在这一轮发出批读之前就有了结局。等不到就照常统计，只是晚一点。
 */
const SUBSCRIPTION_CHECK_GRACE_MS = 2_000;

/**
 * 推送请求里带回的读取留给紧接着的拉取用多久（毫秒，US-044）
 *
 * @remarks
 * 那一段是写入当时的远端：拿它落库的拉取等于在那一刻拉过，之后的变更由下一次拉取补上，不会漏。放太久只是让那次拉取晚一些，
 * 不影响对错；超过就不用，照常请求。
 */
const STASHED_READ_TTL_MS = 30_000;

/** 条件推送最多因为远端的新改动重来几次；再撞上就照原来的先拉后推推送（US-247） */
const CONDITIONAL_PUSH_ATTEMPTS = 2;

/** 两组批读请求是不是同一段：同样的仓库、分区与起始游标，顺序也相同 */
const sameReads = (left: readonly BucketReadRequest[], right: readonly BucketReadRequest[]): boolean =>
  left.length === right.length &&
  left.every(
    (request, index) =>
      request.namespace === right[index].namespace &&
      request.entity === right[index].entity &&
      request.bucket === right[index].bucket &&
      request.cursor === right[index].cursor
  );

/**
 * 同步管理器
 *
 * 负责整库与单仓库两个粒度的推拉同步：
 * - `pull` / `push` / `sync`：整库
 * - `pullRepository` / `pushRepository` / `syncRepository` / `bulkSync`：按仓库
 * - `getRepositorySyncStatus` / `checkRepositoryUpdates` / `cleanupExpired`：状态与清理
 * - `getRepositoryDependencyGraph` / `getRepositorySyncOrder`：依赖图与同步顺序
 *
 * @remarks
 * US-025 阶段 D 之前这些入口挂在 `@aiao/rx-plugin-history` 的 `VersionManager` 上。
 * 切开的理由是两件事的生命周期本就不同：撤销重做要在第一条 `rx_change` 之前就位，
 * 推拉同步则只在配了远端时才有意义。
 *
 * 切开之后仍有一条**单向**耦合：一次同步往返结束时 undo 边界要作废、待拉计数要结算，
 * 而那些状态的主人是历史侧。它经 {@link SyncHistoryBridge} 这一张窄接口相遇 ——
 * 本插件 `inject: ['plugin:history']`，历史插件则对本包一无所知。
 *
 * 多检出位下只有主检出位同步（US-314，owner 2026-10-21 定）：实例挂在可写检出位上时，会和远端交换数据、
 * 或替同步收拾本地副本的入口一进门就抛错，只读的状态查询照常；写业务表的同步事务里还会再核对一次
 * 本事务落在的那套表，挡住同步跑到一半时换挂，见 {@link assertSyncOnMainCheckout}。
 */
export class SyncManager {
  #event_removers: Array<() => void> = [];
  #subscriptions: Subscription[] = [];
  #branch_switch_generation = 0;
  #remote_backend_id: string | null = null;
  /** 本次入口推迟了远端身份核对，还没有哪次远端往返核对过（US-245） */
  #remote_backend_pending = false;
  /** 本纪元结束的信号，见 {@link SyncManager.destroy}；重放，结束之后才开始等的调用同样立刻收到 */
  readonly #ended$ = new ReplaySubject<void>(1);

  /** 同步入口的队尾：后来的排在它后面，见 {@link SyncManager.#exclusive} */
  #exclusiveTail: Promise<unknown> = Promise.resolve();
  #buckets?: Promise<string[]>;
  #pullFinished?: Promise<unknown>;
  /** 本纪元的先后刻度：订阅之后的待拉校验请求与整库批读各取一刻，比先后（US-246） */
  #moment = 0;
  /** 这一轮整库拉取发出批读的那一刻；没走整库批读时为 `undefined` */
  #coverReadAt?: number;
  /** 最近一次完整结束的整库批读拉取发出批读的那一刻；还没有时为 0 */
  #coveredAt = 0;
  /** 等下一次拉取开始的订阅校验，见 {@link SyncManager.settleSubscriptionCheck} */
  readonly #pullWaiters = new Set<(finished?: Promise<unknown>) => void>();
  #destroyed = false;
  /** 推送请求里带回、还没被拉取用掉的读取（US-044），见 {@link SyncManager.takeStashedRead} */
  #stashedRead?: {
    readonly requests: readonly BucketReadRequest[];
    readonly result: BucketReadResult;
    readonly at: number;
  };

  /**
   * 「哪些变更此刻正在飞往远端」的登记处。
   *
   * @remarks
   * push 与 undo 唯一的会合点，实例的主人在历史侧（`rx.versionManager.pushInFlight`）。
   * 两边读的必须是同一个，见 `PushInFlightRegistry`：push 在远端往返之前认领区间，
   * undo 把认领区间当成已推 —— 各持一份，往返窗口内的一次撤销就会造成永久分叉。
   *
   * @internal
   */
  get pushInFlight(): PushInFlightRegistry {
    return this.history.pushInFlight;
  }

  /**
   * 本地分支激活代际：每次分支切换开始与提交各加一。
   *
   * @remarks
   * 推送在规划时记下它，回执提交事务里再比一次。只比分支 id 不够：远端往返期间
   * main→feature→main 之后 id 又对上了，但 main 的业务投影已经被切走又切回重建过。
   * 开始与提交都加一，是为了让「规划时恰好撞上一次进行中的切换」也被识别出来。
   *
   * 只覆盖本实例内的切换；跨标签页的切换由提交事务里读到的持久化 active 分支兜住
   * （A→B→A 在跨标签页时不可见，属已知限制）。
   *
   * @internal
   */
  get branchSwitchGeneration(): number {
    return this.#branch_switch_generation;
  }

  /**
   * 本实例最近一次核实的远端身份；还没核实过时为 `null`
   *
   * @remarks
   * 新建的同步记录盖上它，游标从诞生起就带着所属的远端，见 `instantiateSyncRecord`。
   * 入口推迟核对时（{@link SyncManager.remoteBackendPending}）它是本地同步记录一致绑定的身份，本次入口的请求带它去核对。
   *
   * @internal
   */
  get remoteBackendId(): string | null {
    return this.#remote_backend_id;
  }

  /**
   * 本次入口把远端身份核对推迟到了第一次远端往返，还没有哪次往返核对过（US-245）
   *
   * @remarks
   * 推迟时 {@link SyncManager.remoteBackendId} 取自本地同步记录一致绑定的身份。第一次远端往返要么在请求里带上它核对
   * （批读、带预期身份的写入，成功后调 {@link SyncManager.confirmRemoteBackend}），要么在往返之前经 `settleRemoteBackend`
   * 补上 {@link SyncManager.verifyRemoteBackend}。入口结束时清掉。
   *
   * @internal
   */
  get remoteBackendPending(): boolean {
    return this.#remote_backend_pending;
  }

  /**
   * @param rx - 宿主实例
   * @param history - 历史侧借来的那一小块面，由 `rx.versionManager.syncBridge` 提供
   */
  constructor(
    public readonly rx: AiaoRx,
    readonly history: SyncHistoryBridge
  ) {}

  /** 装上 connected$ 自动回推与远端事件计数两条链路 */
  init() {
    const { subscriptions, removers } = setupSyncListeners(this);
    this.#subscriptions.push(...subscriptions);
    this.#event_removers.push(...removers);

    const bumpBranchSwitchGeneration = (): void => {
      this.#branch_switch_generation += 1;
    };
    for (const type of [SWITCH_BRANCH_BEGIN, SWITCH_BRANCH_COMMIT] as const) {
      this.rx.addEventListener(type, bumpBranchSwitchGeneration);
      this.#event_removers.push(() => this.rx.removeEventListener(type, bumpBranchSwitchGeneration));
    }
  }

  /**
   * 拆掉 {@link init} 装上的全部监听与订阅，并结束本纪元
   *
   * @remarks
   * 断连或销毁实例时由插件调用。之后还在等适配器的在途操作（例如响应晚到的拉取）以 AiaoRxError 结束：
   * 本实例不会再有属于它的连接，一直等只会让调用方的 Promise 永远悬着。
   */
  destroy() {
    for (const remove of this.#event_removers) {
      remove();
    }
    this.#event_removers.length = 0;
    for (const sub of this.#subscriptions) {
      sub.unsubscribe();
    }
    this.#subscriptions.length = 0;
    this.#destroyed = true;
    this.#stashedRead = undefined;
    for (const done of [...this.#pullWaiters]) done();
    this.#ended$.next();
    this.#ended$.complete();
  }

  /** 取本地适配器上的系统表仓库；本纪元结束之后抛 AiaoRxError */
  async getLocalRepositories() {
    return getLocalSystemRepositories(this.rx, this.#ended$);
  }

  /** 取远端适配器上的系统表仓库；本纪元结束之后抛 AiaoRxError */
  async getRemoteRepositories() {
    return getRemoteSystemRepositories(this.rx, this.#ended$);
  }

  /**
   * 取当前分支；没有激活分支时激活（或新建）`main`。
   *
   * @remarks
   * 同步链路里每条远端事件都要调它（`sync-listeners` 的 `filterByBranch`），
   * 热路径不开事务，见 `getCurrentBranch`。
   */
  async getCurrentBranch() {
    return getCurrentBranch(this.rx);
  }

  /**
   * 从远程同步所有分支信息到本地
   *
   * 远程新分支 → 在本地创建（local: false, remote: true）
   * 本地已有的远程分支 → 更新 remote 标记为 true
   * 纯本地分支 → 不受影响
   *
   * @returns 同步结果
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * const result = await rx.syncManager.syncBranches();
   * console.log(`新增 ${result.created}，更新 ${result.updated}`);
   * ```
   */
  async syncBranches(): Promise<SyncBranchesResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'syncBranches');
      await this.#enter();
      return syncBranches(this);
    });
  }

  /**
   * 从远程拉取变更并应用到本地数据库
   *
   * 当 autoSync=false 时，会先应用 Realtime 缓存的变更，再拉取远程变更。
   *
   * @param options - 可选配置
   * @returns 拉取结果
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 基本用法
   * const result = await rx.syncManager.pull();
   * console.log(`Pulled ${result.pulled} changes`);
   *
   * // 拉取所有数据
   * const result = await rx.syncManager.pull({ fetchAll: true });
   * ```
   */
  async pull(options?: PullOptions): Promise<PullResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'pull');
      // 不带仓库过滤时第一次远端往返是批读（远端协商出批读时），远端身份在请求里核对（US-245）
      await this.#enter(remote => !options?.repositoryFilter?.length && exchangesBuckets(remote));
      const clearSyncedHistory = await this.#captureSyncedHistory('pull');
      let result: PullResult;
      try {
        result = await this.history.syncing(() => this.#pullAndSettle(options));
      } catch (error) {
        // repositoryFilter 逐仓拉取时，前面的仓库可能已经真实落库
        // 随后某个仓库失败会抛 AiaoRxPartialSyncError。此前这里直接 rethrow，
        // undo 边界从未按已提交的部分推进，用户仍能 undo 到「合并前」的内容，
        // 与已落库的远端数据产生分叉。
        if (partialSyncInvalidatesHistory(error)) {
          clearSyncedHistory();
        }
        throw error;
      }

      // 远端变更改写了本地实体数据时才清空 undo/redo 历史：已与远程合并，无法 undo 合并前的内容。
      // 判据是 historyInvalidated 而非 pulled —— 拉回来的变更可能被压缩全部抵消，
      // 一条实体数据都没动，此时历史边界仍然有效。
      if (result.historyInvalidated) {
        clearSyncedHistory();
      }

      return result;
    }, true);
  }

  /**
   * 将本地未同步的变更推送到远程数据库
   *
   * 推送时会自动：
   * 1. 查询 lastPushedChangeId 之后的新变更
   * 2. 过滤已撤销的变更（revertChangeId != null）
   * 3. 压缩变更（INSERT→DELETE 丢弃，INSERT→UPDATE* 合并为 INSERT）
   * 4. 批量推送到远程
   * 5. 更新 lastPushedChangeId 和 lastPushedAt
   *
   * @param options - 可选配置
   * @returns 推送结果
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 基本用法
   * const result = await rx.syncManager.push();
   * console.log(`Pushed ${result.pushed} changes`);
   *
   * // 自定义批量大小
   * const result = await rx.syncManager.push({ batchSize: 500 });
   * ```
   */
  async push(options?: PushOptions): Promise<PushResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'push');
      await this.#enter();
      const clearSyncedHistory = await this.#captureSyncedHistory('push');
      let result: PushResult;
      try {
        result = await this.history.syncing(() => push(this, options));
      } catch (error) {
        if (partialSyncInvalidatesHistory(error)) clearSyncedHistory();
        throw error;
      }

      // 当 push 有数据变更时，清空 undo/redo 历史
      // 因为已与远程合并，无法 undo 合并前的内容
      if (result.pushed > 0) {
        clearSyncedHistory();
      }

      return result;
    });
  }

  /**
   * 执行完整的同步操作（先 pull 再 push）
   *
   * 推荐在重连后使用此方法，确保：
   * 1. 先获取远程最新变更（避免覆盖他人数据）
   * 2. 再推送本地变更
   *
   * @param options - 可选配置
   * @returns 同步结果（包含 pull 和 push 结果）
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 基本用法
   * const result = await rx.syncManager.sync();
   * console.log(`Pulled ${result.pullResult.pulled}, Pushed ${result.pushResult.pushed}`);
   * ```
   */
  async sync(options?: { pull?: PullOptions; push?: PushOptions }): Promise<SyncResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'sync');
      await this.#enter();
      const clearSyncedHistory = await this.#captureSyncedHistory('sync');
      // pull 成功、push 才抛错时，这段进度不随返回值出来 —— 提到闭包外，catch 里才看得见
      // 「已经合并进来的那部分」。否则远端变更已落库，undo 边界却原地不动。
      let settledPull: PullResult | undefined;

      let result: SyncResult;
      try {
        result = await this.history.syncing(async () => {
          // 先 pull 再 push
          settledPull = await this.#pullAndSettle(options?.pull);
          const pushResult = await push(this, options?.push);

          return { pullResult: settledPull, pushResult };
        });
      } catch (error) {
        // 部分成功同样要推进 undo 边界，进度落在两处之一：pull 中途失败时挂在
        // AiaoRxPartialSyncError.result 上，pull 已结算而 push 失败时只存在于 settledPull。
        if (settledPull?.historyInvalidated === true || partialSyncInvalidatesHistory(error)) {
          clearSyncedHistory();
        }
        throw error;
      }

      // 当 pull 改写了实体数据、或 push 有上行时，清空 undo/redo 历史
      // 因为已与远程合并，无法 undo 合并前的内容
      if (result.pullResult.historyInvalidated || result.pushResult.pushed > 0) {
        clearSyncedHistory();
      }

      return result;
    }, true);
  }

  /**
   * 拉取指定 Repository 的远程变更
   *
   * 提供实体类型级别的精细同步控制，支持级联同步以自动拉取关联实体。
   *
   * @param namespace - 实体命名空间（如 "public"）
   * @param entity - 实体名称（如 "Todo"）
   * @param options - 拉取选项
   * @returns 拉取结果
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 拉取 Todo 并级联拉取依赖
   * const result = await rx.syncManager.pullRepository('public', 'Todo', {
   *   includeRelated: true // 默认：若 Todo 有外键则自动拉取 User
   * });
   *
   * // 不级联拉取
   * const result = await rx.syncManager.pullRepository('public', 'Todo', {
   *   includeRelated: false // 仅拉取 Todo，可能引发外键错误
   * });
   * ```
   */
  async pullRepository(
    namespace: string,
    entity: string,
    options?: PullRepositoryOptions
  ): Promise<PullRepositoryResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'pullRepository');
      await this.#enter(exchangesBuckets);
      const clearSyncedHistory = await this.#captureSyncedHistory('pullRepository');
      let result: PullRepositoryResult;
      try {
        result = await this.history.syncing(() => pullRepository(this, namespace, entity, options));
      } catch (error) {
        // fetchAll 多轮拉取中途失败时，前面几轮的事务已经真实提交
        // 会抛 AiaoRxPartialSyncError 而非裸错误。此前这里直接 rethrow，undo 边界
        // 从未按已提交的部分推进，用户仍能 undo 到「合并前」的内容。
        if (partialSyncInvalidatesHistory(error)) {
          clearSyncedHistory();
        }
        throw error;
      }

      // 有实体数据被改写时清空 undo/redo 历史（级联依赖仓的改写也算在内）
      if (result.historyInvalidated) {
        clearSyncedHistory();
      }

      return result;
    });
  }

  /**
   * 推送指定 Repository 的本地变更
   *
   * 提供实体类型级别的精细同步控制。默认连同目标所在的连通分量一起推，跨仓顺序只由外键决定：
   * 删除子先父后，新建与修改父先子后。
   *
   * @param namespace - 实体命名空间（如 "public"）
   * @param entity - 实体名称（如 "User"）
   * @param options - 推送选项
   * @returns 推送结果
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 推送 Post 及其所在的连通分量：先推它引用的 User，再推 Post
   * const result = await rx.syncManager.pushRepository('public', 'Post', {
   *   includeRelated: true // 默认
   * });
   *
   * // 不级联推送
   * const result = await rx.syncManager.pushRepository('public', 'User', {
   *   includeRelated: false // 仅推送 User，依赖数据可能不完整
   * });
   * ```
   */
  async pushRepository(
    namespace: string,
    entity: string,
    options?: PushRepositoryOptions
  ): Promise<PushRepositoryResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'pushRepository');
      // 第一次远端往返是写入，适配器支持时远端身份在写入事务里核对（US-245）
      await this.#enter(remote => remote.supportsExpectedBackendId);
      const clearSyncedHistory = await this.#captureSyncedHistory('pushRepository');
      let result: PushRepositoryResult;
      let pulledInvalidated = false;
      try {
        result = await this.history.syncing(async () => {
          if (!options?.conditional) return pushRepository(this, namespace, entity, options);
          return this.#conditionalPush(namespace, entity, options, () => (pulledInvalidated = true));
        });
      } catch (error) {
        if (pulledInvalidated || partialSyncInvalidatesHistory(error)) clearSyncedHistory();
        throw error;
      }

      // 有数据变更时清空 undo/redo 历史（条件推送途中先拉下来的远端改动也算）
      if (result.pushed > 0 || pulledInvalidated) {
        clearSyncedHistory();
      }

      return result;
    });
  }

  /**
   * 同步指定 Repository（先 pull 再 push）
   *
   * 将单个 Repository 的 pull 和 push 合并为一次操作，保证正确的执行顺序。
   * 推荐在需要确保特定实体类型数据一致性时使用。
   *
   * @param namespace - 实体命名空间（如 "public"）
   * @param entity - 实体名称（如 "Todo"）
   * @param options - 同步选项（分别配置 pull 和 push）
   * @returns 同步结果（包含 pull 和 push 结果）
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 基本用法
   * const result = await rx.syncManager.syncRepository('public', 'Todo');
   * console.log(`Pulled ${result.pullResult.pulled}, Pushed ${result.pushResult.pushed}`);
   *
   * // 自定义 pull 和 push 选项
   * const result = await rx.syncManager.syncRepository('public', 'Todo', {
   *   pull: { limit: 500, fetchAll: true },
   *   push: { batchSize: 100 }
   * });
   * ```
   */
  async syncRepository(
    namespace: string,
    entity: string,
    options?: SyncRepositoryOptions
  ): Promise<SyncRepositoryResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'syncRepository');
      await this.#enter();
      const clearSyncedHistory = await this.#captureSyncedHistory('syncRepository');
      let result: SyncRepositoryResult;
      try {
        result = await this.history.syncing(() => syncRepository(this, namespace, entity, options));
      } catch (error) {
        // 与 pullRepository 同口径：pull 落库或 push 上行之后失败，都会包成
        // AiaoRxPartialSyncError 抛出，那部分数据已经与远端合并、undo 不回去了。
        if (partialSyncInvalidatesHistory(error)) {
          clearSyncedHistory();
        }
        throw error;
      }

      // 有数据变更时清空 undo/redo 历史
      if (result.pullResult.historyInvalidated || result.pushResult.pushed > 0) {
        clearSyncedHistory();
      }

      return result;
    });
  }

  /**
   * 清理不再满足过滤条件的本地过期数据
   *
   * 用于 SyncType.Filter 场景，删除不满足 filter 条件的本地数据
   * 例如：清理超过 30 天的订单数据
   *
   * @param namespace - 实体命名空间
   * @param entity - 实体名称
   * @param options - 清理选项
   * @returns 清理结果
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```ts
   * const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
   * const { removed } = await rx.syncManager.cleanupExpired('public', 'Order', {
   *   filter: {
   *     combinator: 'and',
   *     rules: [{ field: 'updatedAt', operator: '>=', value: thirtyDaysAgo }]
   *   }
   * });
   * console.log(`Removed ${removed} expired records`);
   * ```
   */
  async cleanupExpired(
    namespace: string,
    entity: string,
    options?: CleanupExpiredOptions
  ): Promise<CleanupExpiredResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'cleanupExpired');
      return cleanupExpired(this, namespace, entity, options);
    });
  }

  /**
   * 检查远程是否有更新，不下载数据
   *
   * 仅查询远程有多少新变更，不实际拉取数据。
   * 适用于显示「有 N 条远程更新」提示，节省带宽和时间。
   *
   * @param namespace - 实体命名空间（如 "public"）
   * @param entity - 实体名称（如 "Todo"）
   * @returns 更新检查结果
   *
   * @example
   * ```typescript
   * // 检查 Todo 是否有远程更新
   * const result = await rx.syncManager.checkRepositoryUpdates('public', 'Todo');
   * if (result.hasUpdates) {
   *   console.log(`有 ${result.pendingCount} 条更新可拉取`);
   *   // 用户点击「更新」按钮后再调用 pullRepository()
   * }
   * ```
   */
  async checkRepositoryUpdates(namespace: string, entity: string): Promise<CheckRepositoryUpdatesResult> {
    return checkRepositoryUpdates(this.rx, namespace, entity);
  }

  /**
   * 获取单个 Repository 的同步状态
   *
   * 返回完整的同步状态信息，包括：
   * - syncType（full/remote/local/disabled）
   * - pushableCount（待推送的本地变更数）
   * - pullableCount（可拉取的远程变更数）
   * - 最近同步时间戳
   *
   * @param namespace - 实体命名空间（如 "public"）
   * @param entity - 实体名称（如 "Todo"）
   * @returns Repository 同步状态
   *
   * @example
   * ```typescript
   * const status = await rx.syncManager.getRepositorySyncStatus('public', 'Todo');
   * console.log(`同步类型: ${status.syncType}`);
   * console.log(`待推送: ${status.pushableCount}，可拉取: ${status.pullableCount}`);
   * ```
   */
  async getRepositorySyncStatus(namespace: string, entity: string): Promise<RepositorySyncStatus> {
    return getRepositorySyncStatus(this.rx, namespace, entity);
  }

  /**
   * 获取所有 Repository 的同步状态
   *
   * 返回所有已注册实体的状态，支持可选过滤。
   *
   * @param filter - 可选过滤条件
   * @returns Repository 同步状态数组
   *
   * @example
   * ```typescript
   * // 获取全部状态
   * const statuses = await rx.syncManager.getAllRepositorySyncStatus();
   *
   * // 仅获取有待处理变更的 Repository
   * const pending = await rx.syncManager.getAllRepositorySyncStatus({
   *   hasPendingChanges: true
   * });
   *
   * // 仅获取已启用的全量同步 Repository
   * const fullSync = await rx.syncManager.getAllRepositorySyncStatus({
   *   syncType: ['full'],
   *   enabled: true
   * });
   * ```
   */
  async getAllRepositorySyncStatus(filter?: GetAllRepositorySyncStatusFilter): Promise<RepositorySyncStatus[]> {
    return getAllRepositorySyncStatus(this.rx, filter);
  }

  /**
   * 按各仓库持久化的远端水位线重新计算待拉变更数
   *
   * @returns 最后一次数出的远端待拉变更总数
   *
   * @remarks
   * 远程适配器在实时订阅恢复后调用。若刷新期间又收到实时事件，保留两者中的较大值，
   * 避免把查询快照之后到达的通知覆盖掉。
   *
   * 刷新期间有一次拉取结算过（比如登录后立刻点了拉取），先数的那几个仓库用的还是拉取之前的游标，
   * 这次结果作废、再数一遍（US-233）。连着 {@link PULLABLE_REFRESH_ATTEMPTS} 次都被拉取抢先就不再数：
   * 那几次拉取已经把计数结算到位。
   */
  async refreshPullableCount(): Promise<number> {
    let count = 0;
    for (let attempt = 0; attempt < PULLABLE_REFRESH_ATTEMPTS; attempt++) {
      // 首次订阅往往与首次快照重叠。等拉取结算后再读进度，避免把本轮正在补的快照当成下一轮的通知。
      if (this.#pullFinished) await this.#pullFinished;
      const token = this.history.beginPullableSettlement();
      const statuses = await getAllRepositorySyncStatus(this.rx);
      count = statuses.reduce((total, status) => total + (status.enabled ? status.pullableCount : 0), 0);
      // 统计途中才开始的拉取也先结算，下面由令牌决定是否重数。实时变更仍由监听器立即累计。
      if (this.#pullFinished) await this.#pullFinished;
      if (this.history.reconcilePullableCount(token, count)) return count;
    }
    return count;
  }

  /**
   * 整库拉取的批读即将发出：记下这一刻（US-246）
   *
   * @remarks
   * 只由 `pull()` 一次问齐全部能拉取仓库的那次批读调用。这一轮完整结束（没有失败、没有下一页）时，这一刻就是
   * 「读到了哪一刻为止」，{@link SyncManager.settleSubscriptionCheck} 据此判断订阅之后还要不要统计。
   *
   * @internal
   */
  markCoveringRead(): void {
    this.#coverReadAt = ++this.#moment;
  }

  /**
   * 收下推送请求里带回的读取（US-044）：同一段由紧接着的拉取取走，不再请求
   *
   * @param requests - 那次读取的范围与起始游标
   * @param result - 读到的页
   *
   * @internal
   */
  stashRead(requests: readonly BucketReadRequest[], result: BucketReadResult): void {
    this.#stashedRead = { requests, result, at: Date.now() };
  }

  /**
   * 取走推送请求里带回的那一段（US-044）
   *
   * @param requests - 拉取这一次要读的范围与起始游标
   * @returns 范围与起始游标都相同、还没过期时交回并清掉；否则 `undefined`（也清掉：游标已经变了，那一段用不上了）
   *
   * @internal
   */
  takeStashedRead(requests: readonly BucketReadRequest[]): BucketReadResult | undefined {
    const stashed = this.#stashedRead;
    this.#stashedRead = undefined;
    if (!stashed || Date.now() - stashed.at > STASHED_READ_TTL_MS) return undefined;
    return sameReads(stashed.requests, requests) ? stashed.result : undefined;
  }

  /**
   * 实时订阅这一批有了结局之后的待拉校验（US-246）
   *
   * @remarks
   * 远端适配器在订阅有了结局之后经 `syncState.requestPullableRefresh()` 请求，插件接住调这里。订阅之前与断线期间攒下的变更
   * 通知听不见，要按各仓库的游标补数一遍（{@link SyncManager.refreshPullableCount}）。
   *
   * 远端能批读时先等正在跑的、或 2 秒内开始的那次拉取：整库批读发在这次请求之后、这一轮又完整结束，读到的就覆盖了
   * 那些变更，之后的由通知计数，不再统计。批读发在请求之前、拉取没拉完、2 秒内没有拉取，或远端不能批读时，照常统计；
   * 等的期间断开就不再统计。适配器让批读等订阅有了结局再发（Supabase 的 `realtimeSettled()`），所以连上之后紧接着的那一轮
   * 总能覆盖。
   *
   * @internal
   */
  async settleSubscriptionCheck(): Promise<void> {
    const requested = ++this.#moment;
    if (await this.#coveredAfter(requested)) return;
    if (this.#destroyed) return;
    await this.refreshPullableCount();
  }

  /**
   * 批量同步多个 Repository
   *
   * 在单次操作中同步多个 Repository，支持顺序或并发执行。
   *
   * @param options - 批量同步选项
   * @returns 批量同步结果（包含成功/失败计数）
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @example
   * ```typescript
   * // 顺序同步所有已启用的 Repository
   * const result = await rx.syncManager.bulkSync();
   * console.log(`成功: ${result.succeeded}，失败: ${result.failed}`);
   *
   * // 同步指定 Repository
   * const result = await rx.syncManager.bulkSync({
   *   repositories: [
   *     { namespace: 'public', entity: 'Todo' },
   *     { namespace: 'public', entity: 'User' }
   *   ]
   * });
   *
   * // 并发模式仅 pull：方向由 operation 选，push 只是推送选项对象
   * const result = await rx.syncManager.bulkSync({
   *   concurrent: true,
   *   concurrency: 3,
   *   operation: 'pull'
   * });
   *
   * // 检查每项结果
   * for (const item of result.results) {
   *   if (item.success) {
   *     console.log(`${item.repository.entity}: 已拉取 ${item.result?.pullResult.pulled ?? 0} 条`);
   *   } else {
   *     console.error(`${item.repository.entity}: ${item.error.message}`);
   *   }
   * }
   * ```
   */
  async bulkSync(options?: BulkSyncOptions): Promise<BulkSyncResult> {
    return this.#exclusive(async () => {
      // 远端身份在本体进门核对；授权快照只在公开入口刷新：入口内部逐仓库走本体，再刷新就是同一轮问两次
      await this.rx.grants.refresh();
      return this.bulkSyncInSession(options);
    });
  }

  /**
   * {@link SyncManager.bulkSync} 的本体，不排队
   *
   * @param options - 同 {@link SyncManager.bulkSync}
   * @returns 同 {@link SyncManager.bulkSync}
   *
   * @remarks
   * 只给已经排上队的同步入口内部用：`push()` 与带 `repositoryFilter` 的 `pull()` 逐仓库时走它。
   * 那时队列由外层入口占着，再经公开的 {@link SyncManager.bulkSync} 排一次就是等自己。
   *
   * @internal
   */
  async bulkSyncInSession(options?: BulkSyncOptions): Promise<BulkSyncResult> {
    assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'bulkSync');
    await this.verifyRemoteBackend();
    const clearSyncedHistory = await this.#captureSyncedHistory('bulkSync');
    const result = await this.history.syncing(() => bulkSync(this.rx, options));

    // 与 pull/push/sync 保持一致：任一仓库产生数据变更时清空 undo/redo 历史，
    // 因为已与远程合并，无法 undo 合并前的内容。
    //
    // 失败项同样要算：仓库在失败前可能已经提交了部分进度，它藏在
    // `item.error` 的 `AiaoRxPartialSyncError.result` 里。只看 `item.result` 会漏掉这部分——
    // 远端数据已落库，用户却仍能 undo 回同步前状态，重新制造本地/远端分叉
    const hasChanges = result.results.some(
      item => hasSyncedData(item.result) || hasSyncedData(partialResultOf(item.error))
    );
    if (hasChanges) {
      clearSyncedHistory();
    }

    return result;
  }

  /**
   * 核对远端身份，并把还没绑定的同步记录绑到它上面
   *
   * @throws `RemoteBackendMismatchError` 有同步记录绑在别的远端身份上：远端被重建、
   *   变更日志被清空或远端地址换了库。错误同时写进 `rx.syncState` 的 `lastError`，一行都不写
   *
   * @remarks
   * 每个与远端交换数据的入口一进门就调，物化来源也在碰远端之前调。没配远端时没有可核对的，直接返回。
   *
   * 进门核对一次不够：一次同步可能跑很久，远端在途中被重建，后面的往返就打在新库上。
   * 所以拉回的每一轮（有变更时）、推送的回执在落库之前再调一次——进门那次与这一次夹住的往返
   * 才算这个远端上的进度，对不上就停，游标与水位都不推进。
   *
   * @internal
   */
  async verifyRemoteBackend(): Promise<void> {
    if (!this.rx.config.sync?.remote?.adapter) return;
    await bindScopedIdentity(this);
    this.#remote_backend_id = await bindRemoteBackend(this);
    this.#remote_backend_pending = false;
  }

  /**
   * 一次远端往返在请求里核对过远端身份（US-245）：推迟的入口核对就此完成
   *
   * @param backendId - 远端在请求里报出的身份，必须就是 {@link SyncManager.remoteBackendId}
   * @throws AiaoRxError 不是预期的身份：调用方该先按身份不匹配停下，走到这里是内部错误
   *
   * @internal
   */
  confirmRemoteBackend(backendId: string): void {
    if (backendId !== this.#remote_backend_id) {
      throw new AiaoRxError(
        `Internal error: confirmed remote backend ${backendId} is not the expected ${String(this.#remote_backend_id)}`
      );
    }
    this.#remote_backend_pending = false;
  }

  /**
   * 远端被重建之后，把本地同步记录改绑到远端当前的身份
   *
   * 同步入口抛出 `RemoteBackendMismatchError` 之后，确认新远端就是要同步的那一个，再调它。
   * 所有不属于新远端的拉取游标被清空，下一次拉取从头全量拉；推送水位不动，
   * 已经推到旧远端的本地变更不会重推。
   *
   * @returns 改绑到的身份、被换掉的旧身份与改绑的记录数
   * @throws AiaoRxError 实例挂在可写检出位上时（US-314：只有主检出位同步）
   *
   * @remarks
   * 不会自动发生：远端地址配错到另一个项目时，自动改绑会把别人的数据拉进来、把本地待推变更推过去。
   * 改绑成功后，`syncState` 里那条远端身份错误随之清掉。
   *
   * @example
   * ```typescript
   * try {
   *   await rx.syncManager.sync();
   * } catch (error) {
   *   if (!(error instanceof RemoteBackendMismatchError)) throw error;
   *   if (await confirm('远端已重建，改为从新远端重新拉取？')) {
   *     await rx.syncManager.rebindRemoteBackend();
   *     await rx.syncManager.pull({ fetchAll: true });
   *   }
   * }
   * ```
   */
  async rebindRemoteBackend(): Promise<RebindRemoteBackendResult> {
    return this.#exclusive(async () => {
      assertSyncOnMainCheckout(this.rx.worktreeTableSet, 'rebindRemoteBackend');
      const result = await rebindRemoteBackend(this);
      this.#remote_backend_id = result.backendId;
      return result;
    });
  }

  /**
   * 获取所有 Repository 的依赖图
   *
   * 分析实体关系（MANY_TO_ONE、ONE_TO_ONE）以构建依赖图，
   * 展示各 Repository 之间的依赖关系。
   *
   * @returns 包含依赖关系的依赖图
   *
   * @example
   * ```typescript
   * const graph = rx.syncManager.getRepositoryDependencyGraph();
   *
   * // 遍历依赖关系
   * for (const [key, dep] of graph) {
   *   console.log(`${key} 依赖:`, dep.dependsOn);
   *   console.log(`${key} 被依赖:`, dep.requiredBy);
   * }
   * ```
   */
  getRepositoryDependencyGraph(): DependencyGraph {
    const entities = this.rx.config.entities.map(EntityClass => getEntityMetadata(EntityClass));
    return buildDependencyGraph(entities);
  }

  /**
   * 根据依赖关系获取 Repository 的同步顺序
   *
   * 通过拓扑排序确定基于依赖关系的正确同步顺序。
   *
   * @param direction - 排序方向：'pull'（父节点优先）或 'push'（子节点优先）
   * @returns 有序的 Repository 列表
   *
   * @example
   * ```typescript
   * // 获取 pull 顺序（父节点优先）
   * const pullOrder = rx.syncManager.getRepositorySyncOrder('pull');
   * // [User, Todo, Comment]
   *
   * // 获取 push 顺序（子节点优先）
   * const pushOrder = rx.syncManager.getRepositorySyncOrder('push');
   * // [Comment, Todo, User]
   * ```
   */
  getRepositorySyncOrder(direction: SortDirection): RepositoryIdentifier[] {
    const graph = this.getRepositoryDependencyGraph();
    return topologicalSort(graph, direction);
  }

  /**
   * 同一个排他同步入口只读取一次授权分区，待拉统计和撤权重查直接询问远端。
   * @internal
   */
  readableBuckets(remote: { getCallerBuckets(): Promise<string[]> }): Promise<string[]> {
    return (this.#buckets ??= remote.getCallerBuckets());
  }

  /**
   * 与远端交换数据的公开入口进门：核对远端身份，再按远端刷新授权快照（US-029）
   *
   * @param deferrable - 这个入口的第一次远端往返能否在请求里核对远端身份（US-245）；不给就是不能
   *
   * @remarks
   * 授权快照每一轮同步刷新一次：管理员刚调整的成员权限，在下一轮同步之后的本机写上就生效。只在入口刷新，
   * 不随 {@link SyncManager.verifyRemoteBackend} 在一轮中途反复问。没有实体声明作用域、或远端不报告授权时，
   * `rx.grants.refresh()` 什么都不做。
   *
   * 能在请求里核对、且本地同步记录都绑在同一个身份上时，进门不问远端，见 {@link SyncManager.remoteBackendPending}。
   */
  async #enter(deferrable?: (remote: AiaoRxAdapterRemoteBase) => boolean): Promise<void> {
    if (!deferrable || !(await this.#deferRemoteBackend(deferrable))) await this.verifyRemoteBackend();
    await this.rx.grants.refresh();
  }

  /**
   * 把入口的远端身份核对推迟到第一次远端往返（US-245）
   *
   * @param deferrable - 远端适配器上这个入口的第一次往返能否在请求里核对远端身份
   * @returns 推迟了为 `true`；没配远端、适配器不能在请求里核对、或本地同步记录没有一致绑定的身份时为 `false`
   *
   * @remarks
   * 本地库的调用者身份照旧在这里核对（{@link bindScopedIdentity} 只读本地会话，不问远端）。推迟之后以记录绑定的身份为预期：
   * 远端身份不复用，请求里报出同一个身份，就说明从绑定那一刻起一直是这个库。
   */
  async #deferRemoteBackend(deferrable: (remote: AiaoRxAdapterRemoteBase) => boolean): Promise<boolean> {
    if (!this.rx.config.sync?.remote?.adapter) return false;
    const { adapter } = await this.getRemoteRepositories();
    if (!deferrable(adapter)) return false;
    const bound = await boundRemoteBackend(this);
    if (bound === undefined) return false;
    await bindScopedIdentity(this);
    this.#remote_backend_id = bound;
    this.#remote_backend_pending = true;
    return true;
  }

  /**
   * 同步入口一次只跑一个：前一个结束（成功或失败）才开始下一个
   *
   * @param operation - 入口的本体
   * @returns 本体的结果
   *
   * @remarks
   * 拉取在事务外读游标与分区进度、在事务里写回，推送同样先读水位再写。两个入口交错时，先发出、后落库的
   * 那一批会把行写回旧的样子，游标却已被另一次推到前面，中间那几条变更再也不会重拉。所以凡是读写同步记录、
   * 游标、分区进度或替同步收拾本地副本的入口都排进这一条队。
   *
   * 只读的状态查询、检查更新与待拉数重算不排队；QueryCache 出站队列的重放走自己的 `exhaustMap`，也不排。
   * 锁内的嵌套调用不能再排：`push()` 与带 `repositoryFilter` 的 `pull()` 经 {@link SyncManager.bulkSyncInSession}
   * 逐仓库，不经公开的 {@link SyncManager.bulkSync}。
   *
   * 本纪元结束之后，在途的入口一律以 AiaoRxError 结束（US-035 AC#7）：响应晚到时先碰到的可能是已断开的适配器，
   * 它报的是自己的错误，这里换成 AiaoRxError，原来的留在 `cause`。
   */
  #exclusive<T>(operation: () => Promise<T>, settlesPull = false): Promise<T> {
    const result = this.#exclusiveTail
      .then(operation)
      .catch((error: unknown) => {
        if (!this.#destroyed || error instanceof AiaoRxError) throw error;
        throw new AiaoRxError('The connection ended while a sync was in flight; the operation was abandoned.', {
          cause: error
        });
      })
      .finally(() => {
        this.#buckets = undefined;
        this.#remote_backend_pending = false;
      });
    const finished = result.then(
      () => undefined,
      () => undefined
    );
    this.#exclusiveTail = finished;
    if (settlesPull) {
      this.#pullFinished = finished;
      void finished.then(() => {
        if (this.#pullFinished === finished) this.#pullFinished = undefined;
      });
      for (const done of [...this.#pullWaiters]) done(finished);
    }
    return result;
  }

  /**
   * 条件推送（US-247）：远端在本机游标之后有别的客户端的改动时先拉下来、在本机裁决，再推
   *
   * @remarks
   * 远端没写（`remote`）时交回的那一段已经暂存，这里的拉取直接用它，不再请求；此刻做不了条件写入（`ineligible`）时
   * 照原来的先拉后推：拉一次再照常推送。连着 {@link CONDITIONAL_PUSH_ATTEMPTS} 次没写成也照常推送，那时已经拉过。
   * 拉取有失败就停下：没经过裁决的改动不推。
   *
   * @param onHistoryInvalidated - 途中的拉取改写了本地数据时调用；之后再失败，已经改写的那些也撤销不回去了
   */
  async #conditionalPush(
    namespace: string,
    entity: string,
    options: PushRepositoryOptions,
    onHistoryInvalidated: () => void
  ): Promise<PushRepositoryResult> {
    for (let attempt = 0; attempt < CONDITIONAL_PUSH_ATTEMPTS; attempt++) {
      const outcome = await pushRepository(this, namespace, entity, options);
      if (!outcome.conflict) return outcome;
      const pulled = await pullRepository(this, namespace, entity, { fetchAll: true, includeRelated: false });
      if (pulled.historyInvalidated) onHistoryInvalidated();
      const [failure] = pulled.failures;
      if (failure) throw failure.error;
      if (outcome.conflict === 'ineligible') break;
    }
    return pushRepository(this, namespace, entity, { ...options, conditional: false });
  }

  /** 等正在跑或随后开始的那次拉取结束，看整库批读有没有覆盖到 `requested` 之后 */
  async #coveredAfter(requested: number): Promise<boolean> {
    if (!this.rx.config.sync?.remote?.adapter) return false;
    const { adapter } = await this.getRemoteRepositories();
    if (!exchangesBuckets(adapter)) return false;
    const finished = this.#pullFinished ?? (await this.#nextPull(SUBSCRIPTION_CHECK_GRACE_MS));
    await finished;
    return this.#coveredAt > requested;
  }

  /**
   * 等下一次拉取开始，最多等 `ms` 毫秒
   *
   * @returns 那次拉取结束的信号；等满、或期间断开时为 `undefined`
   */
  #nextPull(ms: number): Promise<Promise<unknown> | undefined> {
    if (this.#destroyed) return Promise.resolve(undefined);
    return new Promise(resolve => {
      const done = (finished?: Promise<unknown>): void => {
        clearTimeout(timer);
        this.#pullWaiters.delete(done);
        resolve(finished);
      };
      const timer = setTimeout(done, ms);
      this.#pullWaiters.add(done);
    });
  }

  async #captureSyncedHistory(operation: string): Promise<() => void> {
    const branch = await this.getCurrentBranch();
    assertSyncOnMainCheckout(this.rx.worktreeTableSet, operation, branch);
    return this.history.captureUndoHistory(branch.id);
  }

  /**
   * 执行一次 pull，并按它的实际覆盖范围结算「远端待拉」计数
   *
   * @param options - 拉取选项
   * @returns 拉取结果
   *
   * @remarks
   * {@link SyncManager.pull} 和 {@link SyncManager.sync} 都要走这里。此前 `pull()` 无条件 `resetPullableCount()`
   * ——分页、逐仓过滤、有仓库失败时同样归零，界面显示「已经拉干净了」而远端还有一堆；
   * `sync` 则压根不结算，同步完计数原地不动。两条路径的口径互相矛盾。
   *
   * 令牌在发起 pull 之前签发：拉取期间到达的远端事件描述的是快照之后的新变更，
   * 结算时必须能看出来，否则「完整同步」的归零会把它们一起吞掉。
   */
  async #pullAndSettle(options?: PullOptions): Promise<PullResult> {
    const token = this.history.beginPullableSettlement();
    this.#coverReadAt = undefined;
    let result: PullResult;

    try {
      result = await pull(this, options);
    } catch (error) {
      // 部分成功也以异常形式抛出（AiaoRxPartialSyncError），已落库的那部分照实扣掉；
      // 其余异常一条都没拉到，扣 0 —— 但令牌仍要收回，否则代次永远停在旧值。
      const partial = error instanceof AiaoRxPartialSyncError ? (error.result as PullResult) : undefined;
      this.history.settleAbortedPull(token, partial ? partial.pulledRecords : 0);
      throw error;
    }

    this.history.settlePull(token, options, result);
    // 整库批读完整结束：订阅之后的待拉校验以它发出的那一刻为准（US-246）
    if (this.#coverReadAt !== undefined && !result.hasMore && result.failures.length === 0) {
      this.#coveredAt = Math.max(this.#coveredAt, this.#coverReadAt);
    }

    return result;
  }
}
