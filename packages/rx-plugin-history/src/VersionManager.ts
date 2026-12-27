import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxError,
  declareTrustedWrite,
  ENTITY_LOCAL_CREATE_EVENT,
  EntityLocalCreatedEvent,
  EntityType,
  getCurrentBranch,
  getLocalSystemRepositories,
  getRemoteSystemRepositories,
  HistoryScopeAPI,
  isDurabilityLostError,
  MergeBranchBeginEvent,
  MergeBranchCommitEvent,
  MergeBranchFailedEvent,
  MergeBranchOptions,
  MergeBranchResult,
  RestoreEntityOptions,
  settleCommitted,
  SwitchBranchBeginEvent,
  SwitchBranchCommitEvent,
  SwitchBranchRollbackEvent,
  takeDeclaredWrite,
  TRANSACTION_BEGIN,
  TRANSACTION_COMMIT,
  TRANSACTION_ROLLBACK,
  TrustedWriteIntent,
  type AiaoRxAdapterLocalBase,
  type AiaoRxBranchSwitchPreconditions,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import {
  compare_branches,
  preview_merge,
  type BranchComparison,
  type MergePreview,
  type MergePreviewOptions
} from './branch-compare.js';
import { create_branch } from './create-branch.js';
import { isIgnorableDetachedVersionEventError } from './detached-event-error.js';
import { HistoryManager } from './HistoryManager.js';
import { merge_branch } from './merge-branch.js';
import { PushInFlightRegistry } from './push-inflight.js';
import { remove_branch } from './remove-branch.js';
import { restore_entity } from './restore-entity.js';
import {
  assert_switch_actions_fresh,
  BranchSwitchInterruptedError,
  MAX_SWITCH_ACTION_ATTEMPTS,
  type SwitchActionsFreshnessPlan
} from './switch-actions-freshness.js';
import { switch_branch_actions } from './switch-branch-actions.js';
import { createSyncHistoryBridge, type SyncHistoryBridge } from './sync-history-bridge.js';
import { keep_table_set_actions, table_set_scope } from './table-set-scope.js';
import {
  getAiaoRxChangeEventBranchId,
  getAiaoRxChangeEventId,
  getEarliestRecordAt,
  hasRemoteId
} from './version-manager.utils.js';
/**
 * 一次切分支的参数，交给每一次切换事务（{@link VersionManager} 的重来循环）。
 */
interface SwitchAttemptPlan extends SwitchActionsFreshnessPlan {
  /** 切换前激活（或本检出位持有）的分支 */
  readonly currentBranchId: string | null;
  /** 调用方提出的前置条件 */
  readonly preconditions: AiaoRxBranchSwitchPreconditions | undefined;
  /** 适配器是否调过前置钩子 */
  readonly probe: { prepared: boolean };
}

/**
 * 版本管理器
 *
 * 负责管理数据库的分支、撤销/重做与版本历史：
 * - 分支管理（创建、删除、切换、合并），以及不切换就对比两条分支、预览一次合并
 * - 撤销/重做操作（数据库级别）
 * - Redo 栈的自动失效（当有新操作时）
 *
 * @remarks
 * 推拉同步**不在**这里。US-025 阶段 D 之后它住在 `@aiao/rx-plugin-sync` 的
 * `SyncManager` 上，两边只经 {@link VersionManager.syncBridge} 这一张窄接口相遇。
 */

export class VersionManager {
  #event_removers: Array<() => void> = [];
  #transactionDepth = 0;
  #transactionGeneration: number | null = null;
  #transactionCleanupInitialized = false;
  #historyManagerDestroyed = false;

  /**
   * 撤销/重做辅助类
   * 管理历史记录和内存 redo 栈
   */
  private historyManager: HistoryManager;

  /**
   * 「哪些变更此刻正在飞往远端」的登记处。
   *
   * @remarks
   * push 与 undo 唯一的会合点。push 在远端往返之前认领区间，undo 把认领区间当成已推 ——
   * 没有它，往返窗口内的一次撤销会造成本地与远端永久分叉，见 {@link PushInFlightRegistry}。
   *
   * 挂在 `VersionManager` 上是因为两边都只经它相遇：`pushRepository(vm, …)` 直接拿到它，
   * `HistoryManager` 经 `rx.versionManager` 拿到它。生命周期跟随实例，不跨实例共享。
   *
   * @internal
   */
  readonly pushInFlight = new PushInFlightRegistry();

  /**
   * 交给同步插件的那一小块历史能力。
   *
   * @remarks
   * 传闭包而不是 `this.historyManager`：`init()` 会在断连重连后重建管理器，
   * 桥必须每次现取，见 {@link createSyncHistoryBridge}。
   *
   * @internal
   */
  readonly syncBridge: SyncHistoryBridge = createSyncHistoryBridge(() => this.historyManager, this.pushInFlight);

  /**
   * 可 push 的记录数量流
   *
   * 实时追踪本地未推送的有效变更，按记录数计：同一事务的变更算一条（一次 `saveMany()` 批量添加 10 条是 1），
   * 不在事务里的变更各算一条，与操作历史的条数一致：
   * - 排除已撤销的变更（revertChangeId != null）
   * - 排除从远程 pull 来的变更（remoteId != null）
   *
   * 写入之后隔约 100 毫秒重算，间隔里的写入并成一次；推送、拉取完成时立刻重算。
   */
  get pushableCount$() {
    return this.historyManager.pushableCount$;
  }

  /**
   * 待推送清单流（US-317）
   *
   * 推送会推的本机修改，按 {@link VersionManager.pushableCount$} 同一口径成项：一个事务一项、不在事务里的变更各一项，
   * 最新在前；每项的 `changes` 带着各自的 `patch` / `inversePatch`，可以直接画出改之前与改之后。
   * 每次写入、撤销、重做、推送或拉取稳定之后，清单长度等于待推数。
   *
   * @remarks
   * 与会话内的 `history().histories$` 不同：上次打开时没推的修改也在这里，只存本地（没有推送资格）的实体不在这里。
   * 只在有人订阅时查询。
   *
   * 每次重查都是全量、不分页：清单长度要等于待推数，截断就对不上。代价随待推积压增长——离线攒了大量修改时，
   * 每次写入之后都要把全部待推变更连同 `patch` / `inversePatch` 读一遍。只在真要展示清单时订阅，只要数字用
   * {@link VersionManager.pushableCount$}。
   *
   * @example
   * ```ts
   * rx.versionManager.pushableHistories$.subscribe(items => {
   *   outgoing.textContent = `推送会带上 ${items.length} 项修改`;
   * });
   * ```
   */
  get pushableHistories$() {
    return this.historyManager.pushableHistories$;
  }

  /**
   * 远程待 pull 的记录数流：一个事务一条，不在事务里的变更各一条（US-226）
   *
   * 通过监听远程事件（INSERT/UPDATE/DELETE）累计：
   * - 收到远程变更事件时按记录加：同一结算窗口里同一事务只计一次；远端不报告事务（旧服务端）时每条变更各计一条
   * - pull 完整结束后计数重置为 0，没拉完时按拉到的记录数扣减
   *
   * 用于 UI 显示"有 N 条远程更新可拉取"
   */
  get pullableCount$() {
    return this.historyManager.pullableCount$;
  }

  /**
   * @param rx - 宿主实例
   *
   * @remarks
   * 构造即建 {@link HistoryManager}，而它在自己的构造器里就订阅了活跃分支流 ——
   * 所以「造出来」本身已经是一次资源获取，调用方必须把 {@link VersionManager.destroy}
   * 登记在作用域上，哪怕后面的 {@link VersionManager.init} 还没跑。
   */
  constructor(public readonly rx: AiaoRx) {
    this.historyManager = new HistoryManager(this.rx);
  }

  /**
   * 挂上事务与本地写入的事件监听，开始记历史。
   *
   * @remarks
   * 与 {@link VersionManager.destroy} 成对，可重入：上一轮 `destroy()` 过的
   * `HistoryManager` 已经拆掉了订阅，这里重建一个而不是复用 —— 复用等于把新纪元的
   * 变更喂给一条已 complete 的流。
   *
   * 不发任何适配器读写，也不会把实例连起来（分支流等 `connected$` 为真才查），因此可以
   * （也必须）早于引导链跑：`HistoryManager` 的分支流要赶在第一条 `rx_change` 事件之前
   * 订阅上，装晚了那一批变更就不进历史。
   */
  init() {
    if (this.#historyManagerDestroyed) {
      this.historyManager = new HistoryManager(this.rx);
      this.#historyManagerDestroyed = false;
    }

    const onTransactionBegin = () => {
      if (!this.#transactionCleanupInitialized) {
        this.#transactionCleanupInitialized = true;
        const onTransactionCommit = () => {
          if (this.#transactionDepth > 1) {
            this.#transactionDepth -= 1;
            return;
          }
          this.#transactionDepth = 0;
          this.#transactionGeneration = null;
        };
        const onTransactionRollback = () => {
          this.#transactionDepth = 0;
          this.#transactionGeneration = null;
        };
        this.rx.addEventListener(TRANSACTION_COMMIT, onTransactionCommit);
        this.rx.addEventListener(TRANSACTION_ROLLBACK, onTransactionRollback);
        this.#event_removers.push(
          () => this.rx.removeEventListener(TRANSACTION_COMMIT, onTransactionCommit),
          () => this.rx.removeEventListener(TRANSACTION_ROLLBACK, onTransactionRollback)
        );
      }
      if (this.#transactionDepth === 0) {
        this.#transactionGeneration = this.historyManager.undoSessionGeneration;
      }
      this.#transactionDepth += 1;
    };
    this.rx.addEventListener(TRANSACTION_BEGIN, onTransactionBegin);
    this.#event_removers.push(() => this.rx.removeEventListener(TRANSACTION_BEGIN, onTransactionBegin));

    // 监听 ENTITY_LOCAL_CREATE_EVENT 事件，自动失效 redo 栈（标准 undo/redo 语义）
    // 当用户在 undo 后执行新操作时，所有可重做的历史项将被标记为失效
    //
    // 契约：本处**有意不过滤** `data.origin === 'cross-tab'`。
    // 网关会给跨 tab 转发的实体打 `origin: 'cross-tab'`（见 `gateway/AiaoRxTabsGateway.ts`），
    // `rx-plugin-workspace` 在 NEW 事件上读它来防广播成环；但 version 子系统**不读**。
    // 理由：多 tab 共享同一份本地存储（同 dbName / OPFS），他 tab 的新写入对本 tab 而言
    // 同样让 redo 栈失效、同样可能恢复 undo 边界——按本地写入处理才是正确语义。
    //
    // 只认记在本实例当前分支上的变更（US-314 B1.4）：一笔写只作废它所在分支的 redo 栈、只恢复那条分支的
    // undo 会话。实例刚从可写检出位挂回主检出位时，检出位上那几笔写的通知可能迟到。当前分支还没解析出来、
    // 或元事件不带分支时无从比对，照旧处理。
    const onLocalCreate = (event: EntityLocalCreatedEvent) => {
      const currentBranchId = this.historyManager.currentUndoBranchId;
      const isExecuting = this.historyManager.isExecutingUndoRedo();
      const rxChanges =
        event.entities?.filter(e => {
          if (e.namespace !== 'rx' || e.entity !== 'AiaoRxChange') return false;
          const branchId = getAiaoRxChangeEventBranchId(e);
          if (currentBranchId !== null && branchId !== null && branchId !== currentBranchId) return false;
          return !isExecuting || (!hasRemoteId(e.patch) && this.historyManager.canRestoreUndoDuringSync(e.recordAt));
        }) ?? [];
      if (rxChanges.length === 0) return;

      const toChangeId = (change: (typeof rxChanges)[number]): number[] => {
        const changeId = getAiaoRxChangeEventId(change);
        return changeId === null ? [] : [changeId];
      };
      if (!isExecuting) {
        // 跨进程通知可能迟到，按变更号判定是否发生在撤销之后。
        this.#runDetachedEventTask(
          this.historyManager.invalidateRedoStack(rxChanges.flatMap(toChangeId)),
          'invalidateRedoStack'
        );
      }
      const generation = this.#transactionGeneration;
      const localChanges = rxChanges.filter(change => !hasRemoteId(change.patch));
      const firstRecordAt = getEarliestRecordAt(localChanges);
      // 同一批通知可能跨过清空边界，逐行判定，撤销边界取本批合格写入中最小的变更号。没有事务代次时要明确晚于清空；
      // 有的也不收清空之前写下的：合并自己的通知可能到下一个事务里才来，那时的代次已经是清空之后的。
      const undoChanges =
        firstRecordAt === null ? localChanges : (
          localChanges.filter(({ recordAt }) =>
            generation === null ?
              this.historyManager.isUndoWriteAfterClear(recordAt)
            : !this.historyManager.isUndoWriteBeforeClear(recordAt)
          )
        );
      if (undoChanges.length === 0) return;

      const changeIds = undoChanges.flatMap(toChangeId);
      if (generation !== null || firstRecordAt !== null) {
        this.historyManager.resetSyncCleared(changeIds, { generation, recordAt: getEarliestRecordAt(undoChanges) });
      } else {
        this.historyManager.resetSyncCleared(changeIds);
      }
    };
    this.rx.addEventListener(ENTITY_LOCAL_CREATE_EVENT, onLocalCreate);
    this.#event_removers.push(() => this.rx.removeEventListener(ENTITY_LOCAL_CREATE_EVENT, onLocalCreate));
  }

  /**
   * 摘掉全部事件监听与订阅，并销毁 {@link HistoryManager}。
   *
   * @remarks
   * 幂等。事务深度与代次一并清零：拆卸可能发生在事务中途，留着计数会让下一个纪元
   * 以为自己开局就在一笔未结的事务里。
   */
  destroy() {
    if (this.#historyManagerDestroyed) return;
    this.#historyManagerDestroyed = true;
    this.historyManager.destroy();
    for (const remove of this.#event_removers) {
      remove();
    }
    this.#event_removers.length = 0;
    this.#transactionDepth = 0;
    this.#transactionGeneration = null;
    this.#transactionCleanupInitialized = false;
  }

  /**
   * 作废本连接积累的历史上下文：清空全部分支的 undo 会话与待拉计数。
   *
   * @remarks
   * 供切库 / 重连这类「本地数据整体换了一份」的场景调用。清的是**全部**分支而不只是
   * 当前分支 —— 换掉的是整个数据源，其它分支上那些 undo 条目指向的行同样已经不在了。
   */
  resetSessionState() {
    // 整个连接的历史上下文都作废了，不只是当前分支
    this.historyManager.clearAllUndoHistory();
    this.historyManager.resetPullableCount();
  }

  /**
   * 创建新分支
   * @param branchId 分支 id
   * @param fromChangeId 从哪个 changeId 创建新分支
   */
  async createBranch(branchId: string, fromChangeId?: number): Promise<InstanceType<typeof AiaoRxBranch>> {
    return settleCommitted(create_branch(this, branchId, fromChangeId), () => this.refreshChildForks());
  }

  /**
   * 分支拓扑变了，重查撤销 / 重做视图用的子分支分叉点（US-315）。
   *
   * @remarks
   * 本类自己的建、删、合并、切分支已经调过；给经别的路径写分支行的插件用（工作树插件的从提交建分支）。
   * 分支表不写变更日志，活查询看不见这些写，只能显式通知。只影响视图：`undo()` / `redo()` 执行前本来就现查。
   *
   * @internal
   */
  refreshChildForks(): void {
    this.historyManager.refreshChildForks();
  }

  /**
   * 列出本地全部分支，按创建时间升序（US-106）。
   *
   * @returns 分支表的全部行
   *
   * @remarks
   * 每次现读，不缓存：分支表不写变更日志，缓存没有可靠的失效信号。三端绑定的分支列表在经同一个入口建、删、切分支与导入之后重读它。
   */
  async listBranches(): Promise<InstanceType<typeof AiaoRxBranch>[]> {
    const { branchRepository } = await this.getLocalRepositories();
    return branchRepository.find({
      where: { combinator: 'and', rules: [] },
      orderBy: [{ field: 'createdAt', sort: 'asc' }],
      limit: Number.MAX_SAFE_INTEGER
    });
  }

  /**
   * 删除分支
   * @param branchId 分支 id
   */
  async removeBranch(branchId: string): Promise<void> {
    // 被它继承的变更重新可撤销；分叉点不订阅分支表的活查询（见 HistoryManager），得显式重查
    await settleCommitted(remove_branch(this, branchId), () => this.refreshChildForks());
  }

  /**
   * 切换到指定分支
   *
   * @param branchId - 目标分支 ID
   * @param preconditions - 【可选】切换前要成立的条件；不传时行为与以往逐字节一致
   *
   * @remarks
   * 切换分支后会自动清空 redo 栈，因为 redo 历史在新分支中不再有效。
   * 如果目标分支与当前分支相同，则直接返回，避免不必要的操作。
   *
   * 第二形参是**纯扩展**：既有调用点一个都不用改，不传即不表态。做成默认开启的话，
   * `switchBranch(id)` 会在任何有未提交改动的库上开始抛错——而历史子系统自己就在调它
   * （undo/redo 回放、redo 失效），那些路径上工作树恒非空，默认开启等于让 undo 在有改动时不可用。
   *
   * 条件由**能力插件**校验，本方法一个字段都不读：判据是
   * `@aiao/rx-plugin-working-tree` 贡献的那几张表，这里既不认识也不该认识它们。
   * 反方向（本包 import 那个插件）是条依赖环，nx 的图插件会把 `run-many` 当场拒掉。
   */
  async switchBranch(branchId: string, preconditions?: AiaoRxBranchSwitchPreconditions): Promise<void> {
    const tableSet = this.rx.worktreeTableSet;
    const currentBranch = await this.getCurrentBranch();
    // 若切换到相同分支则直接返回，避免不必要操作
    if (currentBranch?.id === branchId) {
      return;
    }
    let switchCommitted = false;
    const settleSwitched = (): void => {
      switchCommitted = true;
      this.#settle_switched(branchId);
    };
    // 声明挂在**适配器实例**上、取用即清除；下面的 catch 要靠它原路清掉。
    let declaredAdapter: AiaoRxAdapterLocalBase | undefined;
    try {
      this.rx.dispatchEvent(new SwitchBranchBeginEvent(branchId));
      // 问一句这次切换要不要整个交给某个能力贡献方（见 AiaoRxSystemContribution.takeOverBranchSwitch）。
      // 排在 `getLocalRepositories()` **之前**：接管方自己解析适配器、自己开事务，这里先取一个
      // 出来只是让它在接管路径上白白闲置一个纪元引用。
      if (await this.#take_over_branch_switch(currentBranch?.id ?? null, branchId, preconditions, settleSwitched)) {
        return;
      }
      const { adapter } = await this.getLocalRepositories();
      // 挂在可写检出位上时，增量从那套表持有的分支算起（主检出位上缺省就是激活的那一条，照旧不传），
      // 并只留这套表的成员：记日志却不进影子表的实体落回主表，照套会改主检出位的表（US-314 B2.2）
      const fromBranchId = tableSet.isMain ? undefined : currentBranch?.id;
      const planned = keep_table_set_actions(
        this.rx,
        await switch_branch_actions(this, branchId, fromBranchId),
        tableSet
      );
      declaredAdapter = adapter;
      // 适配器是否真的调了 prepare。见下方「没调用就抛」那一段。
      const probe = { prepared: false };
      // 增量是在事务外算的，切换事务里会再核对一次、对不上就按事务里算出的新增量重来（见 switch-actions-freshness.ts）
      const switching = this.#switch_with_fresh_actions(adapter, planned, {
        branchId,
        fromBranchId,
        tableSet,
        currentBranchId: currentBranch?.id ?? null,
        preconditions,
        probe
      });
      // 适配器的 switchBranch 内部包了事务（见各适配器 version/switch_branch.ts），
      // 收尾跑起来说明已提交。此后任何失败都不该再发 Rollback —— 分支确实切过去了。
      await settleCommitted(switching, settleSwitched);
      // 适配器吞掉 `prepare` 不会以任何别的方式显形：分支照切、actions 照套、事件照发，
      // 只是这一次切换没验过目标分支的提交图、没判过调用方提的条件、也没推进激活代际。
      // 上面那几步记账照做完 —— 分支确实切过去了，把内存视图留在旧分支只是再坏一件事；
      // 抛出只为一件事：不让这条契约违背被当成一次正常切换吞掉。
      if (!probe.prepared) {
        throw new AiaoRxError(
          `适配器 ${adapter.constructor.name} 的 switchBranch 没有调用 options.prepare：` +
            `分支已经切到 ${branchId}，但这次切换一条前置条件都没校验过。` +
            '适配器必须在解析出目标分支之后、动第一行之前 await 它（见 rx-adapter.ts › SwitchBranchOptions.prepare）。'
        );
      }
    } catch (error) {
      // 前置校验现在在事务内判，被拒是一条**日常**路径（工作树不干净就该拒），而那条路径上
      // 一个写原语都没跑过——声明还原封不动挂在适配器上。留着的话，这个适配器的下一次
      // mergeChanges 会把它取走，那次合并于是按 projection_rewrite 判定：一个工作树单元都不产生，
      // 拉回来的远端改动凭空消失。
      if (declaredAdapter) takeDeclaredWrite(declaredAdapter);
      if (!switchCommitted) {
        this.rx.dispatchEvent(new SwitchBranchRollbackEvent(branchId));
        // 诊断落盘排在**回滚之后**、重新抛出之前：判定失败发生在那次注定回滚的事务里，
        // 写在里面的标记会跟着一起消失（见 AiaoRxSystemContribution.settleBranchSwitchFailure）。
        // 只在没提交的那条路径上跑——切换已经成立之后的失败不是「没切成」。
        await this.#settle_branch_switch_failure(currentBranch?.id ?? null, branchId, error);
      }
      throw error;
    }
  }

  /**
   * 合并分支
   *
   * 将源分支的变更合并到当前激活分支（目标分支）。
   *
   * @param sourceBranchId - 源分支 ID
   * @param options - 合并选项
   * @returns 合并结果
   *
   * @remarks
   * 支持两种策略：
   * - `squash`（默认）：将源分支所有变更压缩为最小操作集后一次性应用，目标分支只产生一组变更记录
   * - `normal`：逐条应用源分支变更，每条变更在目标分支产生独立的变更记录（保留历史细节）
   *
   * 合并后会清空 undo/redo 历史，因为合并操作不可逆。
   * 可选通过 `deleteSource: true` 在合并后删除源分支。
   *
   * 合并写入没写进持久存储时（见 {@link isDurabilityLostError}）变更已经合进去，不要再合一次；
   * 这时不会接着删源分支，要删就在腾出空间之后调 {@link VersionManager.removeBranch}。
   *
   * @example
   * ```typescript
   * // 压缩合并（默认）
   * const result = await rx.versionManager.mergeBranch('feature-x');
   * console.log(`Merged ${result.merged} changes`);
   *
   * // 普通合并
   * const result = await rx.versionManager.mergeBranch('feature-x', {
   *   strategy: 'normal'
   * });
   *
   * // 合并后删除源分支
   * const result = await rx.versionManager.mergeBranch('feature-x', {
   *   deleteSource: true
   * });
   * ```
   */
  async mergeBranch(sourceBranchId: string, options?: MergeBranchOptions): Promise<MergeBranchResult> {
    const currentBranch = await this.getCurrentBranch();
    if (!currentBranch) {
      throw new AiaoRxError('No active branch found');
    }
    const targetBranchId = currentBranch.id;
    let applied = false;
    let settled = false;
    const settle = (changed: boolean): void => {
      settled = true;
      this.#settle_merged(sourceBranchId, targetBranchId, changed);
    };
    try {
      this.rx.dispatchEvent(new MergeBranchBeginEvent(sourceBranchId, targetBranchId));

      // 挂在可写检出位上只合这套表的成员（US-314 B2.1），预览传同一份判定
      const result = await merge_branch(
        this,
        sourceBranchId,
        targetBranchId,
        options,
        table_set_scope(this.rx, this.rx.worktreeTableSet),
        () => {
          applied = true;
        }
      );
      settle(result.merged > 0);
      return result;
    } catch (error) {
      // 已经合进去、只是没落盘：照成功记账，错误照抛
      if (applied && !settled) return settleCommitted(Promise.reject(error), () => settle(true));
      // 记过账之后的失败是监听器抛的，合并没有失败
      if (!settled) this.rx.dispatchEvent(new MergeBranchFailedEvent(sourceBranchId, targetBranchId));
      throw error;
    }
  }

  /**
   * 对比两条分支当前状态的实体差异，不切换 active 分支、不写库。
   *
   * @param fromBranchId - 起点分支
   * @param toBranchId - 终点分支
   * @returns 有差异的实体；两侧一样（含同一条分支）时 `entries` 为空数组
   * @throws {@link AiaoRxError} 任一分支不存在时
   *
   * @remarks
   * 条目的 `patch` 是终点上的值、`inversePatch` 是起点上的值，与工作树 `diff()` 同一个语义。
   * 取值原样来自变更日志，不解码；`remoteId` 与审计时间这类簿记字段（`ENTITY_BOOKKEEPING_FIELDS`）不算差异。
   *
   * 挂在可写检出位上只对比这套表的成员，与 {@link previewMerge} 同一口径：不进影子表集的实体（QueryCache 同步的实体）
   * 在检出位里切分支时不动，列出它们就与切过去读到的对不上。
   *
   * @example
   * ```ts
   * // feature 相对当前分支 main 改了什么
   * const { entries } = await rx.versionManager.compareBranches('main', 'feature');
   * for (const entry of entries) console.log(entry.operation, entry.entity, entry.entityId, entry.patch);
   * ```
   */
  async compareBranches(fromBranchId: string, toBranchId: string): Promise<BranchComparison> {
    return compare_branches(
      await this.getLocalRepositories(),
      fromBranchId,
      toBranchId,
      table_set_scope(this.rx, this.rx.worktreeTableSet)
    );
  }

  /**
   * 预览把一条分支合并进当前 active 分支会落什么，不写库。
   *
   * @param sourceBranchId - 源分支
   * @param options - 见 {@link MergePreviewOptions}；按合并策略计算条目与 `merged`
   * @returns 合并会落的实体、与随后 {@link mergeBranch} 一致的 `merged` 计数，以及覆盖标注
   * @throws {@link AiaoRxError} 没有 active 分支、合并进自己或源分支不存在时，与 {@link mergeBranch} 同一句报错
   *
   * @remarks
   * 合并是单向覆盖：目标分支分叉以来改过的业务字段会被源分支的值盖掉，源删了的实体连同目标的修改一起没了，
   * 目标删了的实体上的源分支更新会落空。每个条目的 `conflict` 标出这几种情形，见 {@link MergePreviewConflict}。
   *
   * @example
   * ```ts
   * const preview = await rx.versionManager.previewMerge('feature');
   * const overwritten = preview.entries.filter(entry => entry.conflict !== null);
   * if (overwritten.length === 0) await rx.versionManager.mergeBranch('feature');
   * ```
   */
  async previewMerge(sourceBranchId: string, options?: MergePreviewOptions): Promise<MergePreview> {
    const currentBranch = await this.getCurrentBranch();
    if (!currentBranch) {
      throw new AiaoRxError('No active branch found');
    }
    return preview_merge(
      await this.getLocalRepositories(),
      sourceBranchId,
      currentBranch.id,
      options,
      table_set_scope(this.rx, this.rx.worktreeTableSet)
    );
  }

  /**
   * 获取特定作用域的历史记录 API
   *
   * @param options - 作用域选项：
   *   - 不传参数 → database 作用域（整个数据库）
   *   - EntityType 类 → repository 作用域（该实体的所有记录）
   *   - EntityType 类数组 → repositories 作用域（这几个实体合起来，两端都在其中的多对多中间表一并列入，US-316）
   *   - 实体实例 → entity 作用域（该实例的历史）
   * @returns 统一的历史记录 API 接口
   * @throws {@link AiaoRxError} 传入空数组时：空数组不是整库作用域，要整库请不带参数
   *
   * @example
   * ```ts
   * // 数据库级别
   * const dbHistory = versionManager.history();
   *
   * // 仓库级别（所有 User 记录）
   * const userHistory = versionManager.history(User);
   *
   * // 几个仓库合起来：跨客户与证件的事务能整条撤销，别的实体不受影响
   * const ordersHistory = versionManager.history([Customer, IdCard, Order]);
   *
   * // 实体级别（单个用户）
   * const entityHistory = versionManager.history(userInstance);
   * ```
   */
  history<T extends EntityType>(options?: T | InstanceType<T> | readonly EntityType[]): HistoryScopeAPI {
    return this.historyManager.history(options);
  }

  /**
   * 恢复被删除的实体
   *
   * 根据 AiaoRxChange 记录中的 inversePatch 重新插入实体，
   * 恢复操作本身会生成新的 AiaoRxChange 记录（可被 push 到远程）。
   *
   * @param entity - 被删除的实体实例（需要包含 metadata 信息）
   * @param options - 恢复选项，包含 changeId（DELETE 类型的 AiaoRxChange 记录 ID）
   * @returns 恢复后的实体实例
   */
  async restoreEntity<T extends EntityType>(
    entity: InstanceType<T>,
    options: RestoreEntityOptions
  ): Promise<InstanceType<T>> {
    return restore_entity(this, entity, options);
  }

  /**
   * 取本地适配器上的系统表仓库。
   *
   * @returns `branchRepository` / `changeRepository` 与它们所属的本地适配器
   *
   * @remarks
   * 每次都经 `localAdapter$` 重新解析，不缓存：适配器随连接纪元换，缓下来的那一份
   * 会在重连之后指向已拆的旧实例。
   */
  async getLocalRepositories() {
    return getLocalSystemRepositories(this.rx);
  }

  /**
   * 取远端适配器上的系统表仓库。
   *
   * @returns `branchRepository` / `changeRepository` 与它们所属的远端适配器
   *
   * @remarks
   * 未配置远端时 `remoteAdapter$` 不发值，调用会一直挂着 —— 这是有意的：同步路径
   * 本来就只在配了远端时才走，返回一个空壳只会把「没配远端」推迟到更深的地方才报。
   */
  async getRemoteRepositories() {
    return getRemoteSystemRepositories(this.rx);
  }

  /**
   * 取当前分支；没有激活分支时激活（或新建）`main`。
   *
   * @remarks
   * 分两段是有意的：
   *
   * - **热路径**（已有激活分支）不开事务。同步插件的远端事件链路里每条事件都要调它
   *   （`sync-listeners` 的 `filterByBranch`），把整段包进事务能修好并发，
   *   但会让每次读都去抢并发度 1 的写队列槽位。
   * - **冷路径**（查不到激活分支）才开事务，并在事务内**重做一遍检查**（双重检查）。
   * 否则两个并发调用会双双走到 `create`，第二个撞主键报错。
   */
  async getCurrentBranch() {
    return getCurrentBranch(this.rx);
  }

  /**
   * 逐个问贡献方：这次切换能不能发生；能的话，把该在同一个事务里做掉的事做掉。
   *
   * @param executor - **切换事务本身**的执行器，由适配器经 `SwitchBranchOptions.prepare` 交过来
   * @param currentBranchId - 当前分支 id；一条 active 分支都没有时为 `null`
   * @param targetBranchId - 适配器解析之后的目标分支 id
   * @param preconditions - 调用方提出的条件；没提出时是 `undefined`
   *
   * @remarks
   * **跑在切换事务内部。** 它以前自己开一个只读事务、在 `adapter.switchBranch()` **之前**跑完：
   * 那个事务提交到切换事务开始之间是一段没有任何东西守着的窗口，窗口里的一次写能让刚判过的
   * 「工作树干净」重新变脏，而切换照样完成。搬进来之后，「校验通过」与「切换完成」不再是
   * 两件可以分开发生的事——同一个事务，要么一起成立，要么一起没发生。
   *
   * 代价是顺序反了过来：`switch_branch_actions()` 现在排在校验**之前**（它算出来的重放指令
   * 得先交给适配器才谈得上开事务），目标分支的链已知损坏时会白算一遍。那一遍只读不写，
   * 被拒时一行都还没动——拿一次白算换掉上面那段窗口。
   *
   * **每一次真正发生的切换上都跑，与调用方提没提条件无关。** 目标分支的提交图可达损坏
   * 与有没有 `preconditions` 无关（SC-013：三条入口各自返回 `commit_graph_corrupted`）；
   * 只在带选项时跑的话，日常那条不带选项的切换会一路切进一份重放不出来的历史。
   *
   * 「真正发生」是字面意思：A→A 的调用在 {@link VersionManager.switchBranch} 里就早返回了
   * （同文件上方的 `currentBranch?.id === branchId`），根本走不到这里。那条路径上没有要防的
   * 东西——分支没换，目标分支的历史也没有被重放，工作树连一行都不会动。把早返回去掉好让
   * 守卫「真的无条件」是反向的：切到当前分支会因为它自己的历史损坏而失败，而这次切换
   * 本来什么都不做。
   *
   * 串行而非 `Promise.all`：`executor` 是并发度为 1 的队列，并行发起只会让读取顺序取决于
   * 各贡献方内部 await 的排布。一个贡献方都没有时这里是一次空循环——没装能力插件的库上，
   * 这条扩展不多开事务、也不多发一条查询。
   */
  /**
   * 套用切分支增量；切换事务里发现增量已对不上现场时，按事务里算出的新增量重来，最多
   * {@link MAX_SWITCH_ACTION_ATTEMPTS} 次。
   *
   * @param adapter - 本地适配器
   * @param planned - 事务外算好的增量
   * @param plan - 这次切换的参数
   * @throws {@link BranchSwitchInterruptedError} 连续 {@link MAX_SWITCH_ACTION_ATTEMPTS} 次都有写入落进来（分支未切、零写入）
   */
  async #switch_with_fresh_actions(
    adapter: AiaoRxAdapterLocalBase,
    planned: SwitchVersionActions,
    plan: SwitchAttemptPlan
  ): Promise<void> {
    let actions = planned;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#switch_once(adapter, actions, plan, attempt);
      } catch (error) {
        if (!(error instanceof BranchSwitchInterruptedError) || attempt >= MAX_SWITCH_ACTION_ATTEMPTS) throw error;
        // 被拒的那笔事务一行没动；声明若没被取走就清掉，下一次重新声明
        takeDeclaredWrite(adapter);
        actions = error.fresh;
      }
    }
  }

  /**
   * 一次切换事务：前置钩子里先核对表集与当前分支没变、增量仍对得上现场，再跑各贡献方的前置校验。
   *
   * @param adapter - 本地适配器
   * @param actions - 这一次要套用的增量
   * @param plan - 这次切换的参数
   * @param attempt - 第几次
   */
  async #switch_once(
    adapter: AiaoRxAdapterLocalBase,
    actions: SwitchVersionActions,
    plan: SwitchAttemptPlan,
    attempt: number
  ): Promise<void> {
    // 切分支重写的是实体表的投影，不是用户的编辑：矩阵行 4 要求它不产生工作树单元。
    // 不声明的话挂载点只看见「有人在调 switchBranch」，与 undo/redo（行 6，必须产生单元）
    // 完全同形，切一次分支就会把整批物化写记成一批未提交变更。每次重来都要重新声明（取用即清除）。
    declareTrustedWrite(adapter, {
      file: 'VersionManager.ts',
      symbol: '#switch_once',
      intent: TrustedWriteIntent.branch_materialization
    });
    return adapter.switchBranch({
      branchId: plan.branchId,
      actions,
      // 前置校验跑在切换事务**内部**（见 #prepare_branch_switch）。`targetBranchId` 用
      // 适配器解析出来的那一个而不是这里的 `branchId`：省略分支的调用点上只有它是对的。
      prepare: async ({ executor, targetBranchId }) => {
        plan.probe.prepared = true;
        if (executor.tableSet.suffix !== plan.tableSet.suffix) {
          throw new AiaoRxError('计算切分支增量期间表集已改变，请重新发起切换');
        }
        const [held] = await executor
          .getRepository(AiaoRxBranch)
          .find({ where: plan.tableSet.heldBranchWhere, limit: 1 });
        if ((held?.id ?? null) !== plan.currentBranchId) {
          throw new AiaoRxError('计算切分支增量期间当前分支已改变，请重新发起切换');
        }
        await assert_switch_actions_fresh(this.rx, executor, actions, plan, attempt);
        await this.#prepare_branch_switch(executor, plan.currentBranchId, targetBranchId, plan.preconditions);
      }
    });
  }

  /**
   * 切换成立之后那几步与库无关的记账。
   *
   * @param branchId - 已经切过去的分支 id
   *
   * @remarks
   * 抽出来只为一件事：**接管路径与普通路径必须记同一笔账**。两处各抄一遍的那天，
   * 接管路径上漏掉的 `setUndoBranch()` 不会以任何形式报错——它只是让切换后紧接着的
   * 一次 `undo()` 撤到上一条分支的 session 上去。
   *
   * 三步的顺序是：redo 栈先清（它在新分支上不再有效），undo 视图再切（按分支存，
   * 等 `current_branch$` 补发会让紧接着的 `undo()` 撞上中途换 session 的竞态），
   * 事件最后发（订阅者醒来时这两样都该已经是新分支的）。
   */
  #settle_switched(branchId: string): void {
    this.historyManager.clearRedoStack();
    this.historyManager.setUndoBranch(branchId);
    this.rx.dispatchEvent(new SwitchBranchCommitEvent(branchId));
  }

  /**
   * 合并落库之后的记账。
   *
   * @param sourceBranchId - 源分支
   * @param targetBranchId - 目标分支
   * @param changed - 有没有合进变更；没有就保留 undo/redo 历史
   */
  #settle_merged(sourceBranchId: string, targetBranchId: string, changed: boolean): void {
    if (changed) this.historyManager.clearUndoHistory();
    // 合并可能顺手删了源分支（`deleteSource`），它是当前分支的子分支时分叉点跟着变
    this.refreshChildForks();
    this.rx.dispatchEvent(new MergeBranchCommitEvent(sourceBranchId, targetBranchId));
  }

  /**
   * 问各贡献方要不要接管这次切换，第一个答应的就停。
   *
   * @param currentBranchId - 当前分支 id
   * @param targetBranchId - 目标分支 id
   * @param preconditions - 调用方提出的前置条件
   * @param settleSwitched - 接管方已经切过去时跑的记账；切过去了但没落盘也算
   * @returns 有人接管了就是 `true`，此时 active 已经切过去、账也记完了
   *
   * @remarks
   * 问到第一个 `'switched'` 为止：两个贡献方都接管等于 active 被切两次，而第二次看到的
   * 现场已经是第一次的结果。串行的理由与 {@link VersionManager.#prepare_branch_switch} 同源。
   */
  async #take_over_branch_switch(
    currentBranchId: string | null,
    targetBranchId: string,
    preconditions: AiaoRxBranchSwitchPreconditions | undefined,
    settleSwitched: () => void
  ): Promise<boolean> {
    for (const contribution of this.rx.systemContributions) {
      const takingOver = contribution.takeOverBranchSwitch({ currentBranchId, targetBranchId, preconditions });
      const verdict = await takingOver.catch((error: unknown) => {
        if (!isDurabilityLostError(error)) throw error;
        // 契约规定这个错误码只表示已经切过去了，见 AiaoRxSystemContribution.takeOverBranchSwitch
        return 'switched' as const;
      });
      if (verdict !== 'switched') continue;
      await settleCommitted(takingOver, settleSwitched);
      return true;
    }
    return false;
  }

  /**
   * 切换事务回滚之后，让各贡献方落下自己的失败诊断。
   *
   * @param currentBranchId - 仍然 active 的那条分支
   * @param targetBranchId - 没切成的目标分支
   * @param error - 让这次切换失败的那个错误
   *
   * @remarks
   * 调用点在 `catch` 里，紧接着就要把 `error` 重新抛出去——所以贡献方那一侧带着一条
   * 「不得抛出」的硬契约（见 {@link AiaoRxSystemContribution.settleBranchSwitchFailure}）。
   * 这里**不**加 try/catch 替它兜：兜住就等于宣布这个契约可以不遵守，而真正被兜掉的那个
   * 异常从此没有任何一处会显形。
   */
  async #settle_branch_switch_failure(
    currentBranchId: string | null,
    targetBranchId: string,
    error: unknown
  ): Promise<void> {
    for (const contribution of this.rx.systemContributions) {
      await contribution.settleBranchSwitchFailure({ currentBranchId, targetBranchId, error });
    }
  }

  async #prepare_branch_switch(
    executor: TransactionExecutor,
    currentBranchId: string | null,
    targetBranchId: string,
    preconditions: AiaoRxBranchSwitchPreconditions | undefined
  ): Promise<void> {
    for (const contribution of this.rx.systemContributions) {
      await contribution.prepareBranchSwitch({ executor, currentBranchId, targetBranchId, preconditions });
    }
  }

  #runDetachedEventTask(task: Promise<void>, label: string) {
    void task.catch(error => {
      if (isIgnorableDetachedVersionEventError(error)) {
        return;
      }
      console.error(`[VersionManager] ${label} failed:`, error);
    });
  }
}
