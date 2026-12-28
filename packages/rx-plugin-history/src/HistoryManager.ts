import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  buildPushableRepositoryRules,
  declareTrustedWrite,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityType,
  getEntityMetadata,
  HistoryItem,
  HistoryScope,
  HistoryScopeAPI,
  isAdapterShutdownError,
  LOCAL_ONLY_REMOTE_ID,
  PEER_LEFT_EVENT,
  REPOSITORY_SYNC_COMPLETE_EVENT,
  REPOSITORY_SYNC_ERROR_EVENT,
  settleCommitted,
  SKIP_BRANCH_SWITCH_PREPARE,
  TrustedWriteIntent,
  type EntityLocalCreatedEvent,
  type EntityLocalRemovedEvent,
  type EntityLocalUpdatedEvent,
  type EntityMetadata,
  type RepositoryIdentifier
} from '@aiao/rx';
import {
  BehaviorSubject,
  catchError,
  combineLatest,
  EMPTY,
  filter,
  firstValueFrom,
  from,
  map,
  NEVER,
  Observable,
  ReplaySubject,
  shareReplay,
  startWith,
  Subject,
  Subscription,
  switchMap,
  takeUntil
} from 'rxjs';
import {
  buildLastPushedMap,
  inheritedFloorOf,
  partitionUndoableHistories,
  sameChildForks,
  splitRedoableHistories,
  type ChildFork,
  type RedoLimits,
  type UndoablePartition
} from './history-filters.js';
import { convertChangesToHistories } from './history-item-builder.js';
import {
  createHistoryScopeApi,
  type HistoryScopeApiHost,
  type RedoState,
  type UndoState
} from './history-scope-api.js';
import {
  INITIAL_UNDO_BOUNDARY,
  type ActiveUndoSession,
  type UndoBoundary,
  type UndoSession,
  type UndoSessionEvent
} from './history-undo-session.types.js';
import { settledPullableCount } from './pullable-count.js';
import { RedoStack } from './redo-stack.js';
import { AiaoRxCrossScopeTransactionError, repositoriesScopeOf, selectScopedHistories } from './scope-selection.js';
import { get_switch_version_actions } from './switch-branch-actions.js';
import {
  applyUndoRedoHistories,
  buildPendingPushWhere,
  fetchChildForks,
  fetchLatestHistories,
  fetchPassedByPush,
  getLocalAiaoRxSyncRepository,
  getPendingPushRepository,
  updatePushableCount,
  type UndoRedoApplyHost
} from './undo-redo-apply.js';
import { isPushableCountAffected } from './version-manager.utils.js';

/** 变更表有写入时，本地适配器派的三种元事件 */
const CHANGE_LOG_EVENT_TYPES = [
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT
] as const;

/** 变更表有写入之后，隔多少毫秒重算待推数；连续写入时两次重算之间至少隔这么久 */
const CHANGE_LOG_RECOUNT_DELAY = 100;

/** 实体元数据 → 仓库标识 */
const repositoryOf = ({ namespace, name }: Pick<EntityMetadata, 'namespace' | 'name'>): RepositoryIdentifier => ({
  namespace,
  entity: name
});
// 重新导出供测试和外部消费者使用（移动到独立文件后保持 API 兼容）
export { filterHistoriesByScope, filterUndoableHistories, getScopeKey } from './history-filters.js';
export { generateHistoryDescription } from './history-item-builder.js';

/**
 * 取一批变更号里的最小值。
 *
 * @param changeIds - 已筛过的合法变更号，非空
 * @returns 其中的最小值
 *
 * @remarks
 * 不写 `Math.min(...changeIds)`：展开传参的实参个数受引擎栈帧限制（V8 约 6.5 万），
 * 而这里的入参是一次批量写事件的**全部**变更号 —— 一次十万行的 bulk insert 就能把它
 * 压成 `RangeError`，落在一条与批量大小相关、小数据量下永远复现不了的路径上。
 */
const minChangeId = (changeIds: readonly number[]): number =>
  changeIds.reduce((min, changeId) => (changeId < min ? changeId : min), Number.POSITIVE_INFINITY);

/**
 * 是不是「存储还写不进去，这次写入没有执行」。
 *
 * @remarks
 * PGlite 用 IndexedDB 存储、配额用满时抛这个码。插件不依赖适配器包，与 `DURABILITY_LOST` 一样按错误码认。
 */
const isStorageNotWritableError = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'STORAGE_NOT_WRITABLE';

/**
 * 历史记录管理器：变更历史、内存 redo 栈、多作用域 undo/redo API。
 *
 * 数据流：`AiaoRxChange[] → #all_changes$ → histories$ → undoHistories$ / redoHistories$`
 */
export class HistoryManager {
  #subscriptions: Subscription[] = [];
  #destroyed = false;
  #scopeHost!: HistoryScopeApiHost;
  #applyHost!: UndoRedoApplyHost;

  /** 销毁信号（ReplaySubject：迟到订阅者直接 complete，避免重拉活查询） */
  #destroy$ = new ReplaySubject<void>(1);

  /** undo / redo / invalidateRedoStack 串行锁 */
  #operation_lock: Promise<unknown> = Promise.resolve();

  /** 远程待 pull 计数，pull 结束后按 {@link settlePullableCount} 结算 */
  #pullableCount$ = new BehaviorSubject<number>(0);

  /** 本结算窗口里已计入待拉数的远端事务：一个事务可能分在几条广播里，只算一条记录（US-226） */
  readonly #pullableTransactions = new Set<string>();

  /** pullable 计数代次：远端事件、会话重置与 pull 结算都换代；令牌据此判断签发之后有没有别的动静 */
  #pullableGeneration = 0;
  /** 最近一次 pull 结算或重置之后的代次：比它早签发的重算令牌，数的是拉取之前的游标 */
  #pullableSettledGeneration = 0;

  /** 待推数每重算一次就发一次：清单跟着同一个时机重查 */
  readonly #pushableRefresh$ = new Subject<void>();

  /** 可 push 计数（repository 级 lastPushedChangeId 过滤） */
  #pushableCount$ = new BehaviorSubject<number>(0);

  /** pushable 刷新代次：只让最新那次刷新改写计数 */
  #pushableGeneration = 0;

  /** 变更表有写入还没算进待推数 */
  #changeLogDirty = false;
  /** 为变更表的写入排的那次重算；从排上到算完都占着，期间的写入并进同一次或下一次 */
  #changeLogRecount: ReturnType<typeof setTimeout> | undefined;

  /** push/pull 完成后强制刷新 undoHistories$ */
  #pushableCountTrigger$ = new BehaviorSubject<number>(0);

  #revertStateWatermarks = new Map<number, { reverted: boolean; updatedAt: number }>();
  #revertStateWatermarkTrigger$ = new BehaviorSubject<number>(0);

  /** redo 失效判定水位：id ≤ 该值视为 undo 前迟到通知，不清栈 */
  #redoInvalidationFloor = 0;

  /**
   * 已经出栈、作废标记还没写进库的变更：变更号 → 作废时间。
   *
   * @remarks
   * 触发作废的那次保存已提交，写标记却因存储写满被拒，就留在这里等 {@link invalidateRedoStack} 补写。
   * 变更表整个库只有一张，切了分支、换了表集，按变更号补写的仍是原来那几行，所以那时不用丢。
   * 断开连接（库可能被删掉重建，变更号从头编）、换了数据库或销毁时整个换成新的一份：在途的那次写入手里还拿着旧的，
   * 它的结果不会混进来。
   */
  #unwrittenRedoInvalidations = new Map<number, Date>();

  /** 当前分支 session 内变更流 */
  #all_changes$!: Observable<AiaoRxChange[]>;

  /** 首次连接时间：createdAt 早于此的变更不可 undo */
  #firstConnectedAt: Date | null = null;

  /** `firstConnectedAt` 不可用时的会话起点（构造时刻，必须定格） */
  readonly #sessionStartedAt = new Date();

  /** 按分支隔离的 undo session */
  #undoSessions = new Map<string, UndoSession>();

  /** 尚未访问的分支继承的 session 模板（仅 {@link clearAllUndoHistory} 写入） */
  #undoSessionFloor: UndoSession | null = null;

  /** 全局单调 session 代次（跨分支不复用） */
  #undoSessionCounter = 0;

  /** 当前分支 id；`null` 表示活跃分支还没解析出来 */
  #currentUndoBranchId: string | null = null;

  /** 当前分支 session 视图（真源 {@link #undoSessions}） */
  #undoSession$ = new BehaviorSubject<UndoSession>({
    generation: 0,
    state: 'active',
    boundary: INITIAL_UNDO_BOUNDARY
  });

  /**
   * 当前分支的子分支分叉点，由活查询喂（US-315）。
   *
   * @remarks
   * 第一次查回来之前、以及刚换分支时是空的；别的标签页、别的路径建出的子分支要等下一次重查或一次撤销 / 重做才看得到。
   * 这些时候撤销 / 重做的**视图**可能把被继承的项算成可撤销的。
   * 执行不看它——`undo()` / `redo()` 现查分叉点，写事务里再按事务内读到的复核一次。
   */
  readonly #childForks$ = new BehaviorSubject<ChildFork[]>([]);
  /** 建、删、合并分支之后补的重查信号，见 {@link refreshChildForks} */
  readonly #childForksRefresh$ = new Subject<void>();
  #childForksQueryGeneration = 0;
  /** 与子分支分叉点分开计：`undo()` 只重查分叉点，不能让途中那次推送位置的查询跟着作废 */
  #passedByPushQueryGeneration = 0;
  /** 重做栈里已被推送越过、重做不了的变更 id，与分叉点一起重查；执行时同样现查，写事务里再复核 */
  readonly #passedByPush$ = new BehaviorSubject<ReadonlySet<number>>(new Set());
  /** 可撤销的与只因被子分支继承而撤销不了的两组历史，连同分叉点 */
  #undoState$!: Observable<UndoState>;
  /** 原始重做栈连同它要停在哪儿 */
  #redoState$!: Observable<RedoState>;
  /** 进行中的 pull/push，重入时沿用最早的开始时刻。 */
  #syncContext: { startedAt: number; depth: number } | null = null;

  private isUndoRedoInProgress = false;
  private isInvalidatingRedo = false;
  private readonly redoStack = new RedoStack();
  private history_cache = new Map<string, HistoryScopeAPI>();
  private history_ref_counts = new Map<string, number>();
  histories$: Observable<HistoryItem[]>;
  undoHistories$: Observable<HistoryItem[]>;
  redoHistories$: Observable<HistoryItem[]>;
  undoCount$: Observable<number>;
  redoCount$: Observable<number>;

  /** 内部错误流：派生流降级的同时把错误推给订阅者 */
  readonly errors$ = new Subject<Error>();
  pushableCount$: Observable<number>;
  pullableCount$: Observable<number>;

  /**
   * 待推送清单（US-317）：推送会推的本机修改，一个事务一项、不在事务里的变更各一项，最新在前
   *
   * @remarks
   * 与 {@link HistoryManager.pushableCount$} 共用一个查询条件（`buildPendingPushWhere`），在同样的时机重查：
   * 写入与撤销重做改了变更表、推送或拉取结束、换分支或换挂之后。每次稳定之后长度等于待推数。
   * 只在有人订阅时查询。
   */
  pushableHistories$: Observable<HistoryItem[]>;

  count$: Observable<number>;

  /**
   * 当前撤销 session generation。
   *
   * @internal 供 VersionManager 在事务开始时捕获事件所属 session
   */
  get undoSessionGeneration(): number {
    return this.#undoSession$.value.generation;
  }

  /**
   * 本实例的当前分支：跟着挂的那套表走（US-314 B1.4），换挂、切分支之后立刻跟上
   *
   * @returns 分支 id；活跃分支还没解析出来时为 `null`
   */
  get currentUndoBranchId(): string | null {
    return this.#currentUndoBranchId;
  }

  constructor(private rx: AiaoRx) {
    // Host 必须在任何订阅之前建好：pushableCount 订阅会同步触发 #updatePushableCount。
    this.#scopeHost = this.#createScopeHost();
    this.#applyHost = this.#createApplyHost();

    const branchRepository = rx.entityManager.getRepository(AiaoRxBranch);
    const changeRepository = rx.entityManager.getRepository(AiaoRxChange);
    // 连上之后才查：仓库活查询会经适配器的就绪门把实例连起来，构造期直接订阅等于 `init()` 之后插件
    // 自己把库连上了，「连接前先恢复」之类必须对着未连接实例做的操作就永远拿不到空目标。
    // 断开时交 NEVER：丢掉挂在已断适配器上的查询，undo session 停在最后一个分支上，重连再查。
    // 当前分支跟着本实例挂的那套表走（US-314 B1.4）：换挂之后是那套表持有的分支，查法随之换掉。
    const current_branch$ = this.rx.connected$.pipe(
      switchMap(connected =>
        connected ?
          this.rx.worktreeTableSet$.pipe(
            switchMap(tableSet => branchRepository.findOne({ where: tableSet.heldBranchWhere }))
          )
        : NEVER
      )
    );

    this.#subscriptions.push(
      current_branch$.pipe(takeUntil(this.#destroy$)).subscribe({
        next: branch => this.#switchUndoSessionBranch(branch?.id ?? null),
        error: error => this.#reportStreamError('undo session 分支跟随的活跃分支流已中断', error)
      })
    );

    this.#subscriptions.push(
      this.rx.connected$
        .pipe(filter(connected => !connected))
        .subscribe(() => (this.#unwrittenRedoInvalidations = new Map()))
    );

    // 当前分支的子分支分叉点：不晚于它的变更已被子分支继承，撤销 / 重做都停在这里（US-315）。
    // 每次都现查「库里当前激活的分支 + 它的子分支」；连上时查一次，此后只在 {@link refreshChildForks} 时重查，
    // `undo()` / `redo()` 执行时现查到的也写回来（见 {@link #publishChildForks}）。
    // 不订阅分支表的活查询：常驻一条会被别人同条件的查询共用，把旧缓存发给它们（工作树的一致性套件在 sqlite / sqliteai 上撞过）。
    this.#subscriptions.push(
      this.rx.connected$
        .pipe(
          switchMap(connected => (connected ? this.#childForksRefresh$.pipe(startWith(undefined)) : NEVER)),
          // 一次查询失败只报出去、保留上一次的分叉点，不让整条流就此停摆
          switchMap(() =>
            from(this.#fetch_redo_limits()).pipe(
              catchError((error: unknown) => {
                this.#reportStreamError('子分支分叉点的查询', error);
                return EMPTY;
              })
            )
          ),
          takeUntil(this.#destroy$)
        )
        .subscribe({
          error: error => this.#reportStreamError('子分支分叉点的查询已中断', error)
        })
    );

    this.#all_changes$ = combineLatest({
      connected: this.rx.connected$,
      branch: current_branch$
    }).pipe(
      filter(({ connected, branch }) => connected && !!branch),
      switchMap(({ branch }) => {
        const firstConnectedAt = this.#getFirstConnectedAt();
        return changeRepository.findAll({
          where: {
            combinator: 'and',
            rules: [
              {
                field: 'branchId',
                operator: '=',
                value: branch!.id
              },
              {
                field: 'createdAt',
                operator: '>=',
                value: firstConnectedAt
              }
            ]
          },
          orderBy: [{ field: 'id', sort: 'desc' }]
        });
      }),
      takeUntil(this.#destroy$)
    );

    const persistedHistories$ = this.#all_changes$.pipe(
      // 推送被拒之后退回远端的那一步不是用户的改动，不列出来
      map(changes => convertChangesToHistories(changes.filter(({ remoteId }) => remoteId !== LOCAL_ONLY_REMOTE_ID))),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.histories$ = combineLatest([persistedHistories$, this.#revertStateWatermarkTrigger$]).pipe(
      map(([histories]) => this.#applyLocalRevertState(histories)),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.count$ = this.histories$.pipe(
      map(histories => histories.length),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    const nothingUndoable = (forks: ChildFork[]): UndoState => ({ undoable: [], inherited: [], forks });
    this.#undoState$ = combineLatest({
      histories: this.histories$,
      undoSession: this.#undoSession$,
      forks: this.#childForks$,
      trigger: this.#pushableCountTrigger$ // 监听 push/pull 完成事件
    }).pipe(
      switchMap(async ({ histories, undoSession, forks }): Promise<UndoState> => {
        if (undoSession.state === 'cleared') {
          return nothingUndoable(forks);
        }

        try {
          const branch = await firstValueFrom(
            this.rx.entityManager.getRepository(AiaoRxBranch).findOne({
              where: this.rx.worktreeTableSet.heldBranchWhere
            })
          );

          if (!branch) return nothingUndoable(forks);

          const localAdapter = await firstValueFrom(this.rx.localAdapter$);
          const AiaoRxSyncRepo = getLocalAiaoRxSyncRepository(localAdapter);
          const repoSyncs = await AiaoRxSyncRepo.find({
            where: {
              combinator: 'and',
              rules: [{ field: 'branchId', operator: '=', value: branch.id }]
            }
          });

          // 与 `fetchLatestHistories` 同源：反应式的可撤销列表必须和真正执行撤销时
          // 的判定逐字一致，否则 UI 上还亮着的那一项点下去要么无效、要么撤掉一条在飞的变更
          const lastPushedMap = buildLastPushedMap(repoSyncs, this.rx.versionManager.pushInFlight.snapshot());

          const partition: UndoablePartition = partitionUndoableHistories(
            histories,
            lastPushedMap,
            undoSession.boundary.changeId,
            undoSession.boundary.createdAfter,
            inheritedFloorOf(forks)
          );
          return { ...partition, forks };
        } catch (error) {
          const normalized = error instanceof Error ? error : new Error(String(error));
          this.errors$.next(normalized);
          return nothingUndoable(forks);
        }
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.undoHistories$ = this.#undoState$.pipe(
      map(state => state.undoable),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.#redoState$ = combineLatest([this.redoStack.items$, this.#childForks$, this.#passedByPush$]).pipe(
      map(([stack, forks, passedByPush]) => ({ stack, limits: { forks, passedByPush } })),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.redoHistories$ = this.#redoState$.pipe(
      map(({ stack, limits }) => splitRedoableHistories(stack, { type: 'database' }, limits).redoable),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.undoCount$ = this.undoHistories$.pipe(
      map(histories => histories.length),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.redoCount$ = this.redoHistories$.pipe(
      map(histories => histories.length),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.pushableCount$ = this.#pushableCount$.asObservable();
    this.pullableCount$ = this.#pullableCount$.asObservable();
    this.pushableHistories$ = this.#pushableRefresh$.pipe(
      startWith(undefined),
      switchMap(() =>
        from(this.#fetchPushableHistories()).pipe(
          // 与计数同一策略：一次查询失败只报出去、保留上一份清单，不让整条流停摆
          catchError((error: unknown) => {
            this.#reportStreamError('pushableHistories 的待推送查询', error);
            return EMPTY;
          })
        )
      ),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    const hasPushableRepositories =
      buildPushableRepositoryRules(this.rx.config.entities, this.rx.entitySync, []).length > 0;
    const pushableCountSub = combineLatest({
      connected: this.rx.connected$,
      branch: current_branch$
    })
      .pipe(filter(({ connected, branch }) => connected && !!branch && hasPushableRepositories))
      .subscribe({
        next: () => {
          this.#updatePushableCount();
        },
        error: error => this.#reportStreamError('pushableCount 重算的活跃分支流已中断', error)
      });
    this.#subscriptions.push(pushableCountSub);

    if (hasPushableRepositories) {
      for (const type of CHANGE_LOG_EVENT_TYPES) this.rx.addEventListener(type, this.#onChangeLogWritten);
    }
    this.rx.addEventListener(PEER_LEFT_EVENT, this.#onPeerLeft);
    this.rx.addEventListener(REPOSITORY_SYNC_COMPLETE_EVENT, this.#onRepositorySyncComplete);
    this.rx.addEventListener(REPOSITORY_SYNC_ERROR_EVENT, this.#recheckRedoStack);
    this.#updatePushableCount();
  }

  destroy(): void {
    this.#destroyed = true;
    this.#destroy$.next();
    this.#destroy$.complete();
    for (const sub of this.#subscriptions) {
      sub.unsubscribe();
    }
    this.#subscriptions.length = 0;
    for (const type of CHANGE_LOG_EVENT_TYPES) this.rx.removeEventListener(type, this.#onChangeLogWritten);
    clearTimeout(this.#changeLogRecount);
    this.rx.removeEventListener(PEER_LEFT_EVENT, this.#onPeerLeft);
    this.rx.removeEventListener(REPOSITORY_SYNC_COMPLETE_EVENT, this.#onRepositorySyncComplete);
    this.rx.removeEventListener(REPOSITORY_SYNC_ERROR_EVENT, this.#recheckRedoStack);
    this.#revertStateWatermarks.clear();
    this.#unwrittenRedoInvalidations = new Map();
    this.#pushableRefresh$.complete();
    this.errors$.complete();
  }

  /** 增加远程待 pull 计数 */
  incrementPullableCount(count: number): void {
    this.#pullableGeneration++;
    const newValue = this.#pullableCount$.value + count;
    this.#pullableCount$.next(newValue);
  }

  /**
   * 远端事件到达时按记录累加待拉计数（US-226）
   *
   * @param changes - 事件里属于当前激活分支的变更
   *
   * @remarks
   * 同一事务在一个结算窗口里只计一次：大事务会分成几条广播；不在事务里的各计一条。
   * 拉取结算或会话重置开启新窗口。
   */
  incrementPullableRecords(changes: readonly { readonly transactionId?: string | null }[]): void {
    let count = 0;
    for (const { transactionId } of changes) {
      if (!transactionId) count++;
      else if (!this.#pullableTransactions.has(transactionId)) {
        this.#pullableTransactions.add(transactionId);
        count++;
      }
    }
    if (count > 0) this.incrementPullableCount(count);
  }

  /** session 重置时清零 pullable；pull 结束结算走 {@link settlePullableCount} */
  resetPullableCount(): void {
    this.#pullableTransactions.clear();
    this.#pullableGeneration++;
    this.#pullableSettledGeneration = this.#pullableGeneration;
    this.#pullableCount$.next(0);
  }

  /** pull 开始前签发结算令牌，必须在真正发起 pull 之前取 */
  beginPullableSettlement(): number {
    return this.#pullableGeneration;
  }

  /**
   * 用远端水位线校准待拉计数
   *
   * @returns 用上了为 `true`；令牌签发之后有 pull 结算过（或会话重置）时为 `false`，计数不动，调用方该重算
   *
   * @remarks
   * 重算逐个仓库数，拉取在中间结算时，先数的那几个仓库用的还是拉取之前的游标：把它们盖上去，
   * 刚结算成 0 的计数又冒出几条（US-233）。期间只到了实时事件则取两者较大值，不吞掉事件。
   */
  reconcilePullableCount(token: number, count: number): boolean {
    if (this.#pullableSettledGeneration > token) return false;
    const nextCount = token === this.#pullableGeneration ? count : Math.max(this.#pullableCount$.value, count);
    this.#pullableCount$.next(nextCount);
    return true;
  }

  /** 按一次 pull 的实际覆盖范围结算待拉计数 */
  settlePullableCount(token: number, settlement: { complete: boolean; pulled: number }): void {
    const nextCount = settledPullableCount(this.#pullableCount$.value, {
      complete: settlement.complete,
      concurrent: token !== this.#pullableGeneration,
      pulled: settlement.pulled
    });
    // 结算也换代：在它之前签发的重算令牌作废（见 reconcilePullableCount）
    this.#pullableTransactions.clear();
    this.#pullableGeneration++;
    this.#pullableSettledGeneration = this.#pullableGeneration;
    this.#pullableCount$.next(nextCount);
  }

  /**
   * 重查当前分支的子分支分叉点，刷新撤销 / 重做的视图（US-315）；重做栈里有东西时，连推送越过了哪几步一起查。
   *
   * @remarks
   * 分支表不写变更日志，适配器派不出它的事件，靠不上活查询；建分支、删分支、合并（可能删源分支）之后由 `VersionManager`
   * 调这里补一次，换分支时 {@link setUndoBranch} 也调。只影响视图：`undo()` / `redo()` 执行前本来就现查。
   *
   * @internal
   */
  refreshChildForks(): void {
    this.#childForksRefresh$.next();
  }

  /** 推送进度变了，撤销与重做的视图跟着重查，见 `SyncHistoryBridge.refreshPushProgress` */
  refreshPushProgress(): void {
    // 补发可能在断开之后才结束：这时重查会按名字再取一次适配器，新开的实例占住同一个库
    if (this.#destroyed) return;
    this.#pushableCountTrigger$.next(Date.now());
    this.#recheckRedoStack();
  }

  /** 推入 redo 栈（新项在前，超容量丢尾） */
  pushToRedoStack(items: HistoryItem[]): void {
    this.redoStack.push(items);
  }

  /** 按身份从 redo 栈移除已应用项（作用域 redo 未必在栈顶） */
  removeFromRedoStack(items: HistoryItem[]): HistoryItem[] {
    return this.redoStack.remove(items);
  }

  /** 清空 redo 栈 */
  clearRedoStack(): void {
    this.redoStack.clear();
  }

  /** switchBranch 提交后同步切 undo session，避免 await 中间引用比对失配 */
  setUndoBranch(branchId: string): void {
    this.#switchUndoSessionBranch(branchId);
  }

  /** 清空当前分支 undo/redo；连接级重置用 {@link clearAllUndoHistory} */
  clearUndoHistory(): void {
    this.#setUndoSession({
      generation: this.#nextUndoSessionGeneration(),
      state: 'cleared',
      boundary: this.#undoSession$.value.boundary,
      clearedAt: new Date()
    });
    this.clearRedoStack();
  }

  /**
   * 捕获同步来源分支的撤销会话，供成功或部分成功后失效。
   *
   * @param branchId - 本次同步读取的来源分支
   * @returns 只影响该分支、该代会话的失效回调；换代或销毁后失效
   * @internal
   */
  captureUndoHistory(branchId: string): () => void {
    const session =
      this.#undoSessions.get(branchId) ??
      (this.#currentUndoBranchId === null ? this.#undoSession$.value : this.#inheritUndoSession());
    this.#undoSessions.set(branchId, session);
    return () => {
      const latest = this.#undoSessions.get(branchId);
      if (this.#destroyed || latest?.generation !== session.generation) return;
      const cleared: UndoSession = {
        generation: this.#nextUndoSessionGeneration(),
        state: 'cleared',
        boundary: latest.boundary,
        clearedAt: new Date()
      };
      this.#undoSessions.set(branchId, cleared);
      if (branchId !== this.#currentUndoBranchId) return;
      this.#undoSession$.next(cleared);
      this.clearRedoStack();
    };
  }

  /** 清空所有分支 undo/redo，并推进 {@link #undoSessionFloor} */
  clearAllUndoHistory(): void {
    const clearedAt = new Date();
    const toCleared = (session: UndoSession): UndoSession => ({
      generation: this.#nextUndoSessionGeneration(),
      state: 'cleared',
      boundary: session.boundary,
      clearedAt
    });

    for (const [branchId, session] of this.#undoSessions) {
      this.#undoSessions.set(branchId, toCleared(session));
    }
    this.#undoSessionFloor = toCleared(
      this.#undoSessionFloor ?? { generation: 0, state: 'active', boundary: INITIAL_UNDO_BOUNDARY }
    );

    const current = this.#currentUndoBranchId === null ? undefined : this.#undoSessions.get(this.#currentUndoBranchId);
    this.#undoSession$.next(current ?? this.#undoSessionFloor);
    this.clearRedoStack();
    this.#unwrittenRedoInvalidations = new Map();
  }

  /** 用属于当前 clear session 的本地写入事件恢复 undo */
  resetSyncCleared(changeIds: readonly number[] = [], event?: UndoSessionEvent): void {
    const session = this.#undoSession$.value;
    if (session.state === 'active') return;

    const validChangeIds = changeIds.filter(id => Number.isSafeInteger(id) && id > 0);
    if (event === undefined) {
      if (validChangeIds.length === 0) return;
      const firstPostClearChangeId = minChangeId(validChangeIds);
      this.#setUndoSession({
        generation: session.generation,
        state: 'active',
        boundary: {
          changeId: Math.max(session.boundary.changeId, firstPostClearChangeId - 1),
          createdAfter: session.boundary.createdAfter
        }
      });
      return;
    }

    const belongsToCurrentSession =
      event.generation === null ? this.isUndoWriteAfterClear(event.recordAt) : event.generation === session.generation;
    if (!belongsToCurrentSession) return;

    const firstPostClearChangeId = validChangeIds.length > 0 ? minChangeId(validChangeIds) : null;
    const createdAfter =
      (
        firstPostClearChangeId === null &&
        (session.boundary.createdAfter === null ||
          session.boundary.createdAfter.getTime() < session.clearedAt.getTime())
      ) ?
        session.clearedAt
      : session.boundary.createdAfter;

    this.#setUndoSession({
      generation: session.generation,
      state: 'active',
      boundary: {
        changeId:
          firstPostClearChangeId === null ?
            session.boundary.changeId
          : Math.max(session.boundary.changeId, firstPostClearChangeId - 1),
        createdAfter
      }
    });
  }

  /** 正在执行 undo/redo 或同步 */
  isExecutingUndoRedo(): boolean {
    return this.isUndoRedoInProgress || this.isInvalidatingRedo || this.#syncContext !== null;
  }

  /**
   * 撤销清空之后还没恢复时，这条变更是不是清空之后写下的。
   *
   * @param recordAt - 变更的记录时间
   * @param generation - 派这条通知的事务开始时的会话代次，不在事务里为 null
   *
   * @remarks
   * 同一毫秒分不出先后：清空之后才开始的事务里记下的算之后，没有记录时间的也算；别的都算之前。
   */
  isUndoWriteAfterClear(recordAt: Date | null, generation: number | null = null): boolean {
    const session = this.#undoSession$.value;
    if (session.state !== 'cleared') return false;
    const inSession = generation === session.generation;
    if (!(recordAt instanceof Date)) return inSession;
    const elapsed = recordAt.getTime() - session.clearedAt.getTime();
    return inSession ? elapsed >= 0 : elapsed > 0;
  }

  /** 清空后、同步前写入的变更，通知迟到也能恢复撤销会话。 */
  canRestoreUndoDuringSync(recordAt: Date): boolean {
    const sync = this.#syncContext;
    return (
      sync !== null &&
      !this.isUndoRedoInProgress &&
      !this.isInvalidatingRedo &&
      this.isUndoWriteAfterClear(recordAt) &&
      recordAt.getTime() < sync.startedAt
    );
  }

  /** 在可重入同步上下文中执行：期间变更不影响 undo/redo 栈 */
  async syncing<T>(fn: () => Promise<T>): Promise<T> {
    const sync = (this.#syncContext ??= { startedAt: Date.now(), depth: 0 });
    sync.depth += 1;
    try {
      return await fn();
    } finally {
      sync.depth -= 1;
      if (sync.depth === 0) this.#syncContext = null;
    }
  }

  /**
   * 使 redo 栈失效。全部 trigger id ≤ {@link #redoInvalidationFloor} 视为迟到通知，跳过。
   *
   * @remarks
   * 这里**不查** `isUndoRedoInProgress` / `isInvalidatingRedo`：undo、redo 与本方法三个入口
   * 全部排进 {@link HistoryManager.#runSerialized}，两个标志又只在同一个序列化任务内部置起
   * 再复位，因此轮到本任务时它们必然已复位——查了也是一条走不到的分支。下面那句
   * `isInvalidatingRedo = true` 留着是给 {@link HistoryManager.isExecutingUndoRedo} 读的，
   * 真正生效的守卫在调用方 `VersionManager` 的 `if (!historyManager.isExecutingUndoRedo())`，
   * 它也检查是否正在同步，覆盖比这里严。
   *
   * 存储写满、标记写不进库时照样清栈，不抛错：触发作废的写入已经提交，旧的重做项不能再点。标记记在
   * {@link HistoryManager.#unwrittenRedoInvalidations}，之后每次调用先补写，迟到通知那一支也补。
   *
   * @internal
   */
  async invalidateRedoStack(triggerChangeIds?: readonly number[]): Promise<void> {
    return this.#runSerialized(async () => {
      const late = !!triggerChangeIds?.length && triggerChangeIds.every(id => id <= this.#redoInvalidationFloor);
      // 读原始栈而不是 `redoHistories$`：后者截掉了被子分支分叉点拦住的项，可它们一样要作废
      const staleHistories = (): readonly HistoryItem[] => (late ? [] : this.redoStack.value);
      if (staleHistories().length === 0 && this.#unwrittenRedoInvalidations.size === 0) return;

      // 只补写时不置起：期间到达的新写入照样要作废重做栈
      this.isInvalidatingRedo = staleHistories().length > 0;
      try {
        const { adapter } = await this.rx.versionManager.getLocalRepositories();

        // 拿到适配器之后才取：等它的时候换了数据库，旧库的变更号就不能再写
        const now = new Date();
        const stale = staleHistories().flatMap(h => h.changes.map(({ id }) => [id, now] as const));
        const clearStale = (): void => {
          if (stale.length > 0) this.clearRedoStack();
        };
        const unwritten = this.#unwrittenRedoInvalidations;
        const marks = new Map([...unwritten, ...stale]);
        if (marks.size === 0) return;

        const actions = get_switch_version_actions([], false);
        for (const [changeId, redoInvalidatedAt] of marks) {
          actions.updates.set(`rx:AiaoRxChange:${changeId}`, {
            patch: { redoInvalidatedAt },
            inversePatch: { redoInvalidatedAt: null }
          });
        }

        // 作废 redo 栈同样只重写投影（行 4）。这里与下面 undo-redo-apply 调的是同一个原语，
        // 两者的结论相反，区别只在这条声明里。
        declareTrustedWrite(adapter, {
          file: 'HistoryManager.ts',
          symbol: 'invalidateRedoStack',
          intent: TrustedWriteIntent.redo_invalidation
        });
        // 不传 branchId：这里只想把 actions 套用在**当前**分支上。自己先查再传会留下一个
        // 采样窗口——本方法是 detached 任务（变更通知还会被批处理 / 跨进程延迟），窗口内的一次
        // 真实 switchBranch 会让这条调用把 activated 与全部触发器倒回旧分支。
        // 同上：分支不换，没有前置条件可校验。
        const invalidating = adapter.switchBranch({ actions, prepare: SKIP_BRANCH_SWITCH_PREPARE });
        await settleCommitted(invalidating, () => {
          unwritten.clear();
          clearStale();
        }).catch((error: unknown) => {
          if (!isStorageNotWritableError(error)) throw error;
          for (const [changeId, invalidatedAt] of stale) unwritten.set(changeId, invalidatedAt);
          clearStale();
        });
      } catch (error) {
        console.error('[HistoryManager] Failed to invalidate redo stack:', error);
        throw error;
      } finally {
        this.isInvalidatingRedo = false;
      }
    });
  }

  /** 创建（或取出缓存的）作用域历史 API */
  history<T extends EntityType>(options?: T | InstanceType<T> | readonly EntityType[] | HistoryScope): HistoryScopeAPI {
    if (Array.isArray(options)) return createHistoryScopeApi(this.#scopeHost, this.#repositoriesScope(options));
    return createHistoryScopeApi(this.#scopeHost, options as T | InstanceType<T> | HistoryScope | undefined);
  }

  /** 几个实体合起来的作用域（US-316）：两端都列出的多对多中间表一并算进来 */
  #repositoriesScope(EntityTypes: readonly EntityType[]): HistoryScope {
    const schema = this.rx.schemaManager;
    const junctions = schema.generatedEntities.flatMap(Junction => {
      const endpoints = schema.junctionEndpointsOf(Junction);
      return endpoints ?
          [{ junction: repositoryOf(getEntityMetadata(Junction)), endpoints: endpoints.map(repositoryOf) }]
        : [];
    });
    return repositoriesScopeOf(
      EntityTypes.map(EntityType => repositoryOf(getEntityMetadata(EntityType))),
      junctions
    );
  }

  /** 选出完整事务；跨作用域则抛 {@link AiaoRxCrossScopeTransactionError} */
  #selectWholeTransactions(histories: HistoryItem[], scope: HistoryScope, step: number): HistoryItem[] {
    const { crossScope, selected } = selectScopedHistories(histories, scope, step);
    if (crossScope.length > 0) {
      throw new AiaoRxCrossScopeTransactionError(scope, crossScope);
    }
    return selected;
  }

  /** 分配一个全局唯一的 undo session 代次 */
  #nextUndoSessionGeneration(): number {
    return ++this.#undoSessionCounter;
  }

  /** 写当前分支的 session：真源落在 {@link #undoSessions}，视图同步跟上 */
  #setUndoSession(session: UndoSession): void {
    if (this.#currentUndoBranchId !== null) {
      this.#undoSessions.set(this.#currentUndoBranchId, session);
    }
    this.#undoSession$.next(session);
  }

  /**
   * 落日志并推 `errors$`，不升级成 RxJS 未捕获异常。
   *
   * @remarks
   * 销毁后与适配器停机错误一律静默：那两种情况下的报错是拆卸噪声，不是故障。
   *
   * 措辞由调用方给全（`source` 直接拼进日志），因为两类调用方的后果不同：
   * 订阅上的 `error` 回调意味着那条流**已经终结**，而 `catchError` 里的降级
   * 只是丢掉一次结果、流还活着。用一句写死的「已中断」会把后者说成前者。
   */
  #reportStreamError(source: string, error: unknown): void {
    if (this.#destroyed || isAdapterShutdownError(error)) return;
    console.error(`[HistoryManager] ${source}:`, error);
    this.errors$.next(error instanceof Error ? error : new Error(String(error)));
  }

  /** 切到新活跃分支的 session；未解析时的 clear 归属第一个分支 */
  #switchUndoSessionBranch(branchId: string | null): void {
    if (branchId === this.#currentUndoBranchId) return;

    if (this.#currentUndoBranchId !== null) this.clearRedoStack();
    this.#childForksQueryGeneration += 1;
    this.#passedByPushQueryGeneration += 1;
    if (this.#childForks$.value.length > 0) this.#childForks$.next([]);
    if (this.#currentUndoBranchId === null && branchId !== null && !this.#undoSessions.has(branchId)) {
      this.#undoSessions.set(branchId, this.#undoSession$.value);
    }
    this.#currentUndoBranchId = branchId;
    if (branchId === null) return;

    const existing = this.#undoSessions.get(branchId);
    const session = existing ?? this.#inheritUndoSession();
    this.#undoSessions.set(branchId, session);
    this.#undoSession$.next(session);
    this.refreshChildForks();
  }

  /** 首次访问某个分支时按 {@link #undoSessionFloor} 建它自己的 session */
  #inheritUndoSession(): UndoSession {
    const generation = this.#nextUndoSessionGeneration();
    const floor = this.#undoSessionFloor;
    return floor === null ? { generation, state: 'active', boundary: INITIAL_UNDO_BOUNDARY } : { ...floor, generation };
  }

  #applyLocalRevertState(histories: HistoryItem[]): HistoryItem[] {
    return histories.map(history => {
      let reverted = false;

      for (const change of history.changes) {
        const persistedState = {
          reverted: change.revertChangeId != null,
          updatedAt: change.updatedAt.getTime()
        };
        const watermark = this.#revertStateWatermarks.get(change.id);
        const currentState = watermark && watermark.updatedAt >= persistedState.updatedAt ? watermark : persistedState;

        if (watermark && persistedState.updatedAt > watermark.updatedAt) {
          this.#revertStateWatermarks.set(change.id, persistedState);
        }
        reverted ||= currentState.reverted;
      }

      return reverted === history.reverted ? history : { ...history, reverted };
    });
  }

  #getNextRevertStateUpdatedAt(changes: AiaoRxChange[]): Date {
    let updatedAt = Date.now();

    for (const change of changes) {
      const watermark = this.#revertStateWatermarks.get(change.id)?.updatedAt ?? 0;
      updatedAt = Math.max(updatedAt, change.updatedAt.getTime() + 1, watermark + 1);
    }

    return new Date(updatedAt);
  }

  #setRevertStateWatermarks(changes: AiaoRxChange[], reverted: boolean, updatedAt: Date): void {
    for (const change of changes) {
      this.#revertStateWatermarks.set(change.id, { reverted, updatedAt: updatedAt.getTime() });
    }
    this.#revertStateWatermarkTrigger$.next(this.#revertStateWatermarkTrigger$.value + 1);
  }

  /** 串行执行 invalidateRedoStack / undo / redo */
  #runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#operation_lock.then(task, task);
    this.#operation_lock = result.catch(() => undefined);
    return result;
  }

  #getFirstConnectedAt(): Date {
    if (!this.#firstConnectedAt) {
      this.#firstConnectedAt = this.rx.firstConnectedAt ?? this.#sessionStartedAt;
    }
    return this.#firstConnectedAt;
  }

  #isUndoSessionCurrent(session: ActiveUndoSession): boolean {
    return this.#undoSession$.value === session;
  }

  async #fetch_latest_histories(
    undoBoundary: UndoBoundary
  ): Promise<{ histories: HistoryItem[]; lastPushedMap: Map<string, number>; forks: ChildFork[] }> {
    const generation = ++this.#childForksQueryGeneration;
    const tableSet = this.rx.worktreeTableSet;
    const session = this.#undoSession$.value;
    const latest = await fetchLatestHistories(this.#applyHost, undoBoundary);
    if (
      generation === this.#childForksQueryGeneration &&
      tableSet === this.rx.worktreeTableSet &&
      session === this.#undoSession$.value
    ) {
      this.#publishChildForks(latest.forks);
    }
    return latest;
  }

  /** 直接查重做栈现在要停在哪儿，查到的顺手写回视图 */
  async #fetch_redo_limits(): Promise<RedoLimits> {
    const forksGeneration = ++this.#childForksQueryGeneration;
    const passedGeneration = ++this.#passedByPushQueryGeneration;
    const tableSet = this.rx.worktreeTableSet;
    // 适配器用这里交回的，不再取一次 localAdapter$：断开途中再取，会新开一个实例去占同一个库
    const { adapter, branchRepository, changeRepository } = await this.rx.versionManager.getLocalRepositories();
    const [branch] = await branchRepository.find({ where: tableSet.heldBranchWhere, limit: 1 });
    const forks = branch ? await fetchChildForks(branchRepository, branch.id) : [];
    const undone = this.redoStack.value.flatMap(({ changes }) => changes);
    const passedByPush: ReadonlySet<number> =
      branch && undone.length > 0 ?
        await fetchPassedByPush(
          this.#applyHost,
          { syncRepository: getLocalAiaoRxSyncRepository(adapter), changeRepository },
          branch.id,
          undone
        )
      : new Set();
    if (tableSet === this.rx.worktreeTableSet && (branch?.id ?? null) === this.#currentUndoBranchId) {
      if (forksGeneration === this.#childForksQueryGeneration) this.#publishChildForks(forks);
      if (passedGeneration === this.#passedByPushQueryGeneration) this.#passedByPush$.next(passedByPush);
    }
    return { forks, passedByPush };
  }

  /**
   * 把现查到的分叉点写回视图；没变就不推，每推一次撤销视图都要再查一遍同步水位。
   *
   * @remarks
   * `undo()` / `redo()` 执行前现查的结果也走这里：别的标签页、别的路径建出的子分支本标签页收不到信号，
   * 用户一点撤销，视图就跟着纠正过来，而不是停在一个点了没反应的按钮上。
   */
  #publishChildForks(forks: ChildFork[]): void {
    if (!sameChildForks(forks, this.#childForks$.value)) this.#childForks$.next(forks);
  }

  readonly #onRepositorySyncComplete = () => {
    this.#updatePushableCount();
    this.refreshPushProgress();
  };

  /** 推送结束，或推送的那个标签页离开，重查重做栈要停在哪儿：成功了可能越过其中几步，失败了放开途中拦住的 */
  readonly #recheckRedoStack = () => {
    if (this.redoStack.value.length > 0) this.refreshChildForks();
  };

  /**
   * 变更表有写入，隔 {@link CHANGE_LOG_RECOUNT_DELAY} 重算待推数。
   *
   * @remarks
   * 只看「有没有写入」，不看「计数变没变」：推送让计数减一、紧接着的写入又加一，数值没变，待推的却已经是另一条。
   * 不当场算：重算要扫变更表，与业务写入抢同一个连接，连续写入时每写一条就算一遍，写入会慢一倍以上。
   * 间隔里的写入并成一次；重算途中再来的，等这一次算完再排一次：它晚于全部写入，读得到它们。
   */
  readonly #onChangeLogWritten = (
    event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent
  ): void => {
    if (!event.entities.some(change => isPushableCountAffected(event.type, change))) return;
    this.#changeLogDirty = true;
    this.#scheduleChangeLogRecount();
  };

  /**
   * 别的标签页离开：它最后几笔写入可能已经在库里，通知却没来，按「变更表有写入」补上两件事——重算待推数、核对重做栈。
   *
   * @remarks
   * 历史列表是变更表的活查询，核心已经重跑，这里不管。
   *
   * 重做栈要核对两遍：新写入让它作废；推送也会让它停住——水位线越过了撤销掉的变更，或者推送被拒、退回了远端。
   * 后一种不是新写入，按「有没有新写入」查不出来。
   */
  readonly #onPeerLeft = (): void => {
    this.#changeLogDirty = true;
    this.#scheduleChangeLogRecount();
    this.#recheckRedoStack();
    this.#invalidateOutdatedRedoStack().catch((error: unknown) => {
      if (!isAdapterShutdownError(error)) this.#reportStreamError('别的标签页离开之后核对重做栈', error);
    });
  };

  /**
   * 撤销之后当前分支上有了没通知过来的新写入时，作废重做栈。
   *
   * @remarks
   * 新写入都排在 {@link HistoryManager.#redoInvalidationFloor} 之后；本实例自己的写入收得到通知，早就作废过了。
   * 带远端 id 的是拉取写进来的，平时也不作废重做栈。
   */
  async #invalidateOutdatedRedoStack(): Promise<void> {
    const branchId = this.#currentUndoBranchId;
    if (branchId === null || this.redoStack.value.length === 0) return;
    const { changeRepository } = await this.rx.versionManager.getLocalRepositories();
    const missed = await changeRepository.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'branchId', operator: '=', value: branchId },
          { field: 'id', operator: '>', value: this.#redoInvalidationFloor },
          { field: 'remoteId', operator: '=', value: null }
        ]
      },
      orderBy: [{ field: 'id', sort: 'desc' }],
      limit: 1
    });
    if (missed.length > 0) await this.invalidateRedoStack(missed.map(({ id }) => id));
  }

  #scheduleChangeLogRecount(): void {
    if (this.#changeLogRecount !== undefined || this.#destroyed) return;
    this.#changeLogRecount = setTimeout(() => void this.#recountChangeLog(), CHANGE_LOG_RECOUNT_DELAY);
  }

  async #recountChangeLog(): Promise<void> {
    this.#changeLogDirty = false;
    await this.#updatePushableCount();
    this.#changeLogRecount = undefined;
    if (this.#changeLogDirty) this.#scheduleChangeLogRecount();
  }

  async #apply_undo_redo_histories(
    operation: 'undo' | 'redo',
    histories: HistoryItem[],
    undoSession?: ActiveUndoSession
  ): Promise<void> {
    return applyUndoRedoHistories(this.#applyHost, operation, histories, undoSession);
  }

  async #updatePushableCount(): Promise<void> {
    this.#pushableRefresh$.next();
    return updatePushableCount(this.#applyHost);
  }

  /** 按待推条件查一次本地变更，按事务分组（US-317） */
  async #fetchPushableHistories(): Promise<HistoryItem[]> {
    const where = await buildPendingPushWhere(this.rx);
    if (!where) return [];
    // 与计数同一个仓库、同一个条件（见 `updatePushableCount`），只是取行而不是数。
    // 直接查本地库，不传 limit 就是全部行；按 100 行截断的是核心仓储的 find，不走那条
    const changeRepository = await getPendingPushRepository(this.rx);
    const changes = await changeRepository.find({ where, orderBy: [{ field: 'id', sort: 'desc' }] });
    // 计数按 transactionId 分组，这里只合并相邻的同事务行：两边一致的前提是同一事务的行 id 连号。
    // 本地写入一次一个事务、自增 id，一个事务的变更一次写完，倒序读出来同一事务的行必然挨在一起
    return convertChangesToHistories(changes);
  }

  /**
   * 撤销 / 重做做完之后，补写上次没写进库的作废标记。
   *
   * @remarks
   * 触发号给水位本身，按迟到通知处理：只补写，不动重做栈。补写失败已经打到控制台，不算撤销 / 重做失败。
   */
  async #writeRedoInvalidations(): Promise<void> {
    if (this.#unwrittenRedoInvalidations.size === 0) return;
    await this.invalidateRedoStack([this.#redoInvalidationFloor]).catch(() => undefined);
  }

  #createScopeHost(): HistoryScopeApiHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主 getter 需捕获 HistoryManager 私有字段
    const manager = this;
    return {
      get history_cache() {
        return manager.history_cache;
      },
      get history_ref_counts() {
        return manager.history_ref_counts;
      },
      get histories$() {
        return manager.histories$;
      },
      get undoState$() {
        return manager.#undoState$;
      },
      get redoState$() {
        return manager.#redoState$;
      },
      get undoSession$() {
        return manager.#undoSession$;
      },
      redoStackSnapshot: () => manager.redoStack.value,
      runSerialized: async task => {
        const result = await manager.#runSerialized(task);
        await manager.#writeRedoInvalidations();
        return result;
      },
      fetchLatestHistories: boundary => manager.#fetch_latest_histories(boundary),
      fetchRedoLimits: () => manager.#fetch_redo_limits(),
      isUndoSessionCurrent: session => manager.#isUndoSessionCurrent(session),
      selectWholeTransactions: (h, s, n) => manager.#selectWholeTransactions(h, s, n),
      applyUndoRedoHistories: (op, h, s) => manager.#apply_undo_redo_histories(op, h, s)
    };
  }

  #createApplyHost(): UndoRedoApplyHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主 getter 需捕获 HistoryManager 私有字段
    const manager = this;
    return {
      get rx() {
        return manager.rx;
      },
      get destroyed() {
        return manager.#destroyed;
      },
      get isUndoRedoInProgress() {
        return manager.isUndoRedoInProgress;
      },
      set isUndoRedoInProgress(v) {
        manager.isUndoRedoInProgress = v;
      },
      get redoInvalidationFloor() {
        return manager.#redoInvalidationFloor;
      },
      set redoInvalidationFloor(v) {
        manager.#redoInvalidationFloor = v;
      },
      get pushableGeneration() {
        return manager.#pushableGeneration;
      },
      set pushableGeneration(v) {
        manager.#pushableGeneration = v;
      },
      get pushableCount$() {
        return manager.#pushableCount$;
      },
      get pushableCountTrigger$() {
        return manager.#pushableCountTrigger$;
      },
      get errors$() {
        return manager.errors$;
      },
      getFirstConnectedAt: () => manager.#getFirstConnectedAt(),
      isUndoSessionCurrent: s => manager.#isUndoSessionCurrent(s),
      getNextRevertStateUpdatedAt: c => manager.#getNextRevertStateUpdatedAt(c),
      setRevertStateWatermarks: (c, r, d) => manager.#setRevertStateWatermarks(c, r, d),
      pushToRedoStack: i => manager.pushToRedoStack(i),
      removeFromRedoStack: i => manager.removeFromRedoStack(i)
    };
  }
}
