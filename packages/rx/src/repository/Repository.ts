import { combineLatest, firstValueFrom, map, Observable, shareReplay, switchMap, tap } from 'rxjs';
import { AiaoRx } from '../AiaoRx.js';
import { AiaoRxError, AiaoRxReadOnlyError } from '../AiaoRxError.js';
import type {
  WorkingTreeWritePreconditionCheck,
  WorkingTreeWritePreconditions
} from '../capture/write-preconditions.js';
import { assertEntityOperationAllowed } from '../entity/entity-permissions.js';
import { EntityStaticType, EntityType } from '../entity/entity.interface.js';
import { SyncOptions, SyncType } from '../entity/metadata-options.interface.js';
import {
  assertCreateRule,
  assertDeleteRule,
  assertReorderRule,
  assertUpdateRule,
  hasPermissionRule
} from '../entity/permission-rules.js';
import { selectPrimaryAdapterKind } from '../entity/primary-adapter.js';
import { assertMountedTableSet } from '../entity/worktree-table-set-guard.js';
import {
  assertWritePreconditionsIn,
  planWritePreconditions,
  preconditionedWriteOf
} from '../entity/write-preconditions-guard.js';
import type { AiaoRxMutationsMap, RawQueryResult } from '../rx-adapter.js';
import { REMOTE_ENTITY_INVALIDATED_EVENT, RemoteEntityInvalidatedEvent } from '../rx-events.js';
import { getEntityMetadata, getEntityStatus, tryGetEntityStatus } from '../rx-utils.js';
import { SortOrderError } from '../sortable/sortable-error.js';
import { SORT_ORDER_FIELD, type ReorderTarget } from '../sortable/sortable.interface.js';
import {
  appendToGroupTails,
  assertExplicitSortOrders,
  assertReorderTarget,
  assertSortOrderKey,
  hasMissingSortOrder,
  isManualOrderEntity,
  isRegroupWithoutKey,
  normalizeManualOrderBy,
  regroupRow,
  reorderRow,
  snapshotSortOrders,
  updateKeepingEdits
} from '../sortable/sortable.utils.js';
import { createIdentityGuardedQueryCacheRemote, type CallerIdentityReporter } from '../system/identity-binding.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import { getFingerprintByEntities, getFingerprintByEntity, getFingerprintPrimitive } from './fingerprint.utils.js';
import { assertOptionalNonNegativeSafeInteger } from './number-validation.utils.js';
import {
  missingQueryCacheEngineError,
  type QueryCachePrimary,
  type QueryCacheSession
} from './query-cache-engine.interface.js';
import { missingQueryCacheOutboxError } from './query-cache-outbox.interface.js';
import type { QueryCacheRemoteAdapter } from './query-cache.interface.js';
import {
  CountOptions,
  FindAllOptions,
  FindByCursorOptions,
  FindOneOptions,
  FindOneOrFailOptions,
  FindOptions,
  OrderBy
} from './query-options.interface.js';
import { Rule, RuleGroup } from './query.interface.js';
import { QueryManager } from './QueryManager.js';
import { QueriedRowMissingError } from './QueryTask.js';
import { IRepository } from './repository.interface.js';
import { RepositoryBase } from './RepositoryBase.js';

/**
 * `SyncOptions` 联合里 QueryCache 的那一支。
 *
 * @remarks
 * 从联合里 `Extract` 而不是 import：那个成员接口在 `sync-options.interface.ts` 里没有导出，
 * 而它本就是配置面的内部形状。`Extract` 让它跟着联合一起变，不需要第二处维护。
 */
type QueryCacheSyncOptions = Extract<SyncOptions, { type: SyncType.QueryCache }>;

/**
 * 校验分页参数为非负安全整数。
 *
 * @remarks
 * RAN-003：`limit: 0` 是**合法**的「返回空集」（见 {@link Repository.find} 的归一化注释），
 * 但除此之外一直没有契约。负数在 SQLite 里就是 `LIMIT -1` —— 语义是**不限**，
 * 于是「只读一页」被静默翻译成全表读取，自动触底的无限滚动会一次拉完整张表；
 * 小数 / `NaN` / `Infinity` 在各适配器间行为不一致。
 *
 * 三个框架绑定层（`rx-angular` / `rx-react` / `rx-vue`）都只做 `?? 100`，
 * 各自补校验必然漂移，因此收在核心公开入口一次做完：非法值 fail-fast，
 * 而不是让它继续往适配器走。
 */
const assertPageBound = (field: 'limit' | 'offset', value: number | undefined): void => {
  assertOptionalNonNegativeSafeInteger(value, `${field} must be a non-negative safe integer, received: ${value}`);
};

/**
 * 实体仓库
 * 根据配置决策实体的具体操作
 */
export class Repository<T extends EntityType, RT extends IRepository<T> = IRepository<T>> extends RepositoryBase<T> {
  /**
   * QueryCache 引擎会话；非 QueryCache 仓储为 `undefined`。
   *
   * @remarks
   * 「刚同步过」的记忆归它持有。存成字段而不是构造期的内联临时值，是因为远端失效上报要
   * **同步**清掉那份记忆（US-023 D2）。
   *
   * 引擎实现在 `@aiao/rx-plugin-querycache` 里（US-025 B1），这里只认
   * {@link QueryCacheSession} 这个接口 —— 核心不再进读路径那 1,541 行的依赖图。
   *
   * **首次订阅 `primary$` 时才建**，构造期不建：`VersionManager` 在 `new AiaoRx()` 里就会把
   * 系统树实体 `AiaoRxBranch` 的仓储构造出来，而插件要到 `connect()` 才安装。构造期取引擎
   * 等于让「库级 sync 声明 QueryCache」的配置在 `new AiaoRx()` 当场炸掉 —— 连装了插件的用法
   * 也一起炸，而且盖住了本该由 `init()` 报出的「树实体不支持 QueryCache」。
   */
  #queryCacheSession: QueryCacheSession<T> | undefined;

  /**
   * 本仓储是否走 QueryCache 策略。
   *
   * @remarks
   * 与 `#queryCacheSession !== undefined` 不是同一件事：会话是懒建的，订阅之前一直是
   * `undefined`。事件监听的注册/注销必须按**策略**判定，否则「构造后未订阅即 destroy()」
   * 会漏掉一次 `removeEventListener`，把死仓储钉在事件总线上。
   */
  readonly #isQueryCache: boolean;

  /**
   * 最近一次求值出的 QueryCache 主仓储。
   *
   * @remarks
   * `primary$` 是异步的，`firstValueFrom` 拿不到「此刻的那一个」。失效上报要在返回前
   * 就把在飞查询作废（US-023 D13），因此在 `#createQueryCachePrimary` 的 `map` 里
   * 顺手把当前实例记下来 —— 那是唯一同步够得着它的位置。
   */
  #queryCachePrimary: QueryCachePrimary<T> | undefined;

  /** {@link Repository.#guardQueryCacheRemote} 的替身缓存 */
  #guardedRemote: { source: object; guarded: QueryCacheRemoteAdapter } | undefined;

  /** 本轮合流窗口内累积的失效实体类型（US-023 D14） */
  readonly #pendingInvalidations = new Set<EntityType>();

  /** 合流窗口是否已排队 */
  #invalidationFlushScheduled = false;

  /** `destroy()` 之后不再重跑：窗口里可能还压着一次已排队的刷新 */
  #destroyed = false;

  protected static override _STATIC_METHODS = [
    ...super._STATIC_METHODS,
    'get',
    'findOneOrFail',
    'find',
    'findOne',
    'findByCursor',
    'findAll',
    'count'
  ];

  /**
   * 本地仓库
   */
  protected readonly local$!: Observable<RT>;

  /**
   * 远程仓库
   */
  protected readonly remote$!: Observable<IRepository<T>>;

  /**
   * 主仓库（根据 SyncOptions 选择 local 或 remote）
   * - SyncType.None + 只有 remote：使用 remote$
   * - 其他情况：使用 local$
   */
  protected readonly primary$!: Observable<RT>;

  /**
   * 查询缓存管理器
   */
  protected readonly queryManager!: QueryManager<T>;

  /**
   * 本实例对该实体的生效同步配置（经 `rx.entitySync.resolve` 解析）
   *
   * @remarks
   * 只读：被 `syncOverrides` 覆盖的实体拿到的是实例冻结的快照，运行时改它的字段会抛 `TypeError`。
   * 未覆盖实体这里恰好是装饰器或库级配置原对象，同样不要改 —— 其他实例也在读它。
   */
  readonly sync!: SyncOptions;

  constructor(rx: AiaoRx, EntityType: T) {
    super(rx, EntityType);
    // 初始化 local$ 和 remote$（必须在 super() 之后，因为需要 this.rx）
    // 带引用计数的缓存：订阅归零即释放，否则这层缓存会把 `rx.localAdapter$` 的引用计数
    // 永久钉在 1 以上，使上游的适配器缓存永远不会释放 —— 断连重连后仓储仍打向已断开的旧适配器。
    // 适配器侧的 `getRepository()` 按 EntityType 缓存，重新求值不会新建仓储实例。
    this.local$ = this.rx.localAdapter$.pipe(
      map(adapter => adapter.getRepository<T, RT>(this.EntityType)),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.remote$ = this.rx.remoteAdapter$.pipe(
      map(adapter => adapter.getRepository(this.EntityType)),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    const metadata = getEntityMetadata(EntityType);
    // 生效配置只从实例解析器取：同一实体类在另一个实例里可能被覆盖成别的策略
    const sync = rx.entitySync.resolve(EntityType);
    if (!sync) throw new AiaoRxError(`Entity '${metadata.name}' has no effective sync config`);
    this.sync = sync;
    // QueryCache 不是「选 local 还是 remote 一侧」的问题：它的读是 metadata-diff + 增量 pull，
    // 写是 remote-then-local，两者都跨两侧。因此在 `selectPrimaryAdapterKind` 之前分流，
    // 而不是给那个枚举加第三种 kind —— 适配器模型仍然只有两侧。
    // 判据只有一份，批量入口（EntityManager.mutations）走的是同一个函数
    if (this.sync?.type === SyncType.QueryCache) {
      this.#isQueryCache = true;
      this.primary$ = this.#createQueryCachePrimary(metadata.namespace, metadata.name, this.sync) as Observable<RT>;
    } else {
      this.#isQueryCache = false;
      this.primary$ =
        selectPrimaryAdapterKind(this.sync) === 'remote' ?
          (this.remote$ as Observable<RT>)
        : (this.local$ as Observable<RT>);
    }
    this.queryManager = new QueryManager<T>(rx, EntityType);
    // 只有 QueryCache 仓储挂这个监听器（US-023 D15）：版本化路径靠 changelog 拉取，
    // 没有「远端权威、本地只是投影」这层假设，重跑对它既无意义也无入口。
    // 把「不做事」做成结构性的 —— 不注册就不可能被触发，胜过在处理器里再判一次同步类型。
    if (this.#isQueryCache) {
      this.rx.addEventListener(REMOTE_ENTITY_INVALIDATED_EVENT, this.#onRemoteEntityInvalidated);
    }
  }

  /**
   * 销毁本仓储：摘掉事件监听、清空同步记忆、关掉查询管理器。
   *
   * @remarks
   * `#queryCacheSession.clear()` 不是顺手做的清理，而是**释放资源**：记忆表的每一条都挂着一个
   * `setTimeout`，窗口由 `syncStaleTime` 决定（可配成分钟级）。不清的话，断连时销毁的
   * 仓储连同它的记忆闭包会被这些计时器钉在事件循环上直到窗口自己走完 —— Node / Electron
   * 里这还会拖住进程退出。`clear()` 同时递增代次，销毁瞬间还在飞的同步回来时不会把
   * 记忆写回一个已经死掉的仓储。
   */
  /**
   * 重跑本仓储的全部活查询（US-314 B1.4）：本实例换挂了表集，订阅原样保留，发出的是新那套表里的结果。
   *
   * @internal
   */
  refreshAllQueries(): void {
    this.queryManager.refreshAllTasks();
  }

  /**
   * 重读本仓储的全部活查询：别的标签页离开，它最后几笔写入可能没来得及通知（US-009）。
   *
   * @remarks
   * 重读失败时保留当前结果与订阅，等下一次正常的更新再补；QueryCache 的查询只读本机那一份，不去远端
   * （见 {@link Repository.#queried$}）。
   *
   * @internal
   */
  rereadAllQueries(): void {
    this.queryManager.rereadAllTasks();
  }

  destroy() {
    this.#destroyed = true;
    if (this.#isQueryCache) {
      this.rx.removeEventListener(REMOTE_ENTITY_INVALIDATED_EVENT, this.#onRemoteEntityInvalidated);
      this.#queryCachePrimary?.invalidateInflight();
      // 从未订阅过 `primary$` 的仓储没有会话，也就没有计时器要撤
      this.#queryCacheSession?.clear();
    }
    this.queryManager.destroy();
  }

  /**
   * 根据 id 获取实体
   * @param id 实体的唯一标识符
   */
  get(id: EntityStaticType<T, 'idType'>): Observable<InstanceType<T>> {
    const options: FindOptions<T> = {
      where: {
        combinator: 'and',
        rules: [
          {
            field: 'id',
            operator: '=',
            value: id
          }
        ]
      },
      limit: 1
    };
    const runner = (localOnly?: boolean) =>
      this.#queried$(localOnly).pipe(
        switchMap(repo => repo.find({ ...options, limit: 1 })),
        map(d => {
          if (d.length === 0) throw new QueriedRowMissingError(`Entity with id ${id} not found`);
          return d[0];
        }),
        tap(entity => this._setLocal(entity))
      );
    return this.queryManager.createTask({
      options: { type: 'get', options: id },
      runner,
      getFingerprint: getFingerprintByEntity
    }).result$;
  }

  /**
   * 查找一个实体
   * @param options 查询选项，包含 where 条件
   */
  findOne(options: FindOneOptions<T>): Observable<InstanceType<T> | null> {
    const normalized = normalizeManualOrderBy(getEntityMetadata(this.EntityType), options);
    const runner = (localOnly?: boolean) =>
      this.#queried$(localOnly).pipe(
        switchMap(repo => repo.find({ ...normalized, limit: 1 })),
        map(d => d[0] || null),
        tap(entity => entity && this._setLocal(entity))
      );
    return this.queryManager.createTask({
      options: { type: 'findOne', options: normalized },
      runner,
      getFingerprint: getFingerprintByEntity
    }).result$;
  }

  /**
   * 查找一个实体，查不到就抛出错误
   * @param options 查询选项，包含 where 条件
   */
  findOneOrFail(options: FindOneOrFailOptions<T>): Observable<InstanceType<T>> {
    const normalized = normalizeManualOrderBy(getEntityMetadata(this.EntityType), options);
    const runner = (localOnly?: boolean) =>
      this.#queried$(localOnly).pipe(
        switchMap(repo => repo.find({ ...normalized, limit: 1 })),
        map(d => {
          if (d.length === 0) {
            throw new QueriedRowMissingError(`Entity not found for query: ${JSON.stringify(options.where)}`);
          }
          return d[0];
        }),
        tap(entity => this._setLocal(entity))
      );
    return this.queryManager.createTask({
      options: { type: 'findOneOrFail', options: normalized },
      runner,
      getFingerprint: getFingerprintByEntity
    }).result$;
  }

  /**
   * 查询多个实体
   * @param options 查询选项，包含 where 条件、limit、offset 等
   */
  find(options: FindOptions<T>): Observable<InstanceType<T>[]> {
    assertPageBound('limit', options.limit);
    assertPageBound('offset', options.offset);
    // 缓存键与增量合并都用归一化后的 options：缺省与显式传默认值下发适配器的参数逐字相同，
    // 就必须命中同一个任务（`QueryManager.createTask` 的 key 正是这个对象的确定性序列化）。
    // 归一化只作用于本地副本，不写回调用方的 options（ ，与 `findByCursor` 一致）。
    //
    // `?? 100` 而非 `|| 100`：`limit: 0` 的语义是「返回空集」，是合法值不是「没传」。
    // 适配器层已支持（sqlite-core 生成 `LIMIT 0`），框架绑定层也保留 0
    // （`rx-react` 的 useInfiniteScroll），核心层不能在中间把它改写成 100
    // 手动排序实体未给 orderBy 时补默认排序（US-028），同样只作用于本地副本
    const normalized: FindOptions<T> = normalizeManualOrderBy(getEntityMetadata(this.EntityType), {
      ...options,
      limit: options.limit ?? 100,
      offset: options.offset ?? 0
    });
    const runner = (localOnly?: boolean) =>
      this.#queried$(localOnly).pipe(
        switchMap(repo => repo.find(normalized)),
        tap(this._setLocals)
      );
    // `onSyncStats` 不进缓存键：`deterministicStringify` 明确拒绝函数值（同源闭包捕获不同值也会
    // 得到同一个 key，等于把碰撞藏起来）。观测回调本来也不构成查询身份 —— 置 `undefined` 而不是
    // 删键，序列化会跳过 `undefined` 值，于是「传了回调」与「没传」得到逐字相同的 key。
    // 代价是同一 `where` 的并发查询共用任务时，只有先到的那次回调会被触发（已写进 TSDoc）。
    const keyOptions: FindOptions<T> = { ...normalized, onSyncStats: undefined };
    return this.queryManager.createTask({
      options: { type: 'find', options: keyOptions },
      runner,
      getFingerprint: getFingerprintByEntities
    }).result$;
  }

  /**
   * 查询所有实体
   * @param options 查询选项，包含 where 条件和排序（不限制数量）

   */
  findAll(options: FindAllOptions<T>): Observable<InstanceType<T>[]> {
    // 归一化后的 orderBy 必须进 task options：活查询增量合并只在它非空时重排（US-028）
    const normalized = normalizeManualOrderBy(getEntityMetadata(this.EntityType), options);
    const runner = (localOnly?: boolean) =>
      this.#queried$(localOnly).pipe(
        switchMap(repo => repo.find(normalized)),
        tap(this._setLocals)
      );
    return this.queryManager.createTask({
      options: { type: 'findAll', options: normalized },
      runner,
      getFingerprint: getFingerprintByEntities
    }).result$;
  }

  /**
   * 通过游标进行分页查询
   * @param options 游标分页选项，包含 orderBy、before/after 游标
   *
   * @remarks
   * `before`（反向翻页）需要**反转排序后再查**：`limit` 在 SQL 里永远从结果集开头截取，
   * 保持调用方的正向排序就只会拿到整个集合最靠前的那一页，而不是紧挨游标之前的一页。
   * 因此下发适配器时反转 `orderBy`，返回调用方之前再把数组还原成调用方要求的顺序 ——
   * 增量合并（`merge_create.ts` 的 findByCursor 分支）也按 `options.orderBy` 排序后切片，
   * 两侧必须同序。
   *
   * 游标锚定的是 `after` / `before` 这一**行**，不是调用那一刻它的取值：每次执行都按这一行此刻
   * 已持久化的排序键切窗口，锚点行的排序键被编辑后，相邻页随它移动而不必重开。
   */
  findByCursor(options: FindByCursorOptions<T>): Observable<InstanceType<T>[]> {
    // 验证必需的参数
    if (!options.orderBy?.length) {
      throw new AiaoRxError('orderBy is required for cursor-based pagination');
    }
    const lastOrderBy = options.orderBy[options.orderBy.length - 1];
    if (lastOrderBy.field !== 'id') {
      throw new AiaoRxError('orderBy must end with id field for cursor-based pagination');
    }
    if (options.before && options.after) {
      throw new AiaoRxError('before and after cannot be used together in cursor-based pagination');
    }
    assertPageBound('limit', options.limit);
    // limit 归一化只作用于本地副本，且必须在游标判定**之前**：原实现写在
    // `_generate_cursor_rule_group` 里、位于 `if (!cursor) return null` 之后 ——
    // 首页因此不带 limit 落到适配器（整表读），而调用方的 options 被就地写上了 100。
    // `?? 100`：同 find，`limit: 0` 是合法的「返回空集」而非「没传」
    const normalized: FindByCursorOptions<T> = { ...options, limit: options.limit ?? 100 };
    // 反向翻页：反转下发的排序（不改调用方数组），结果按原序还原
    const isBefore = !!options.before;
    const orderBy = isBefore ? _invert_order_by(normalized.orderBy) : normalized.orderBy;
    // 游标条件在每次执行时现拼（含活查询回 SQL 重查），不在订阅时烘焙一次，见 _cursor_where
    const runner = (localOnly?: boolean) =>
      this.#queried$(localOnly).pipe(
        switchMap(repo => repo.find({ ...normalized, where: _cursor_where(normalized), orderBy })),
        map(entities => (isBefore ? [...entities].reverse() : entities)),
        tap(this._setLocals)
      );
    // 缓存键与增量合并都用归一化后的 options：limit 缺省与显式传 100 应命中同一个任务，
    // 且 orderBy 保持调用方的方向（合并逻辑据此排序）
    return this.queryManager.createTask({
      options: { type: 'findByCursor', options: normalized },
      runner,
      getFingerprint: getFingerprintByEntities
    }).result$;
  }

  /**
   * 查询实体数量
   * @param options 查询选项，包含 where 条件
   */
  count(options: CountOptions<T>): Observable<number> {
    // QueryCache 的条数只有远端答得出：本机那一份只有查询过的行，数出来会偏少。所以重读时也照样去问
    const runner = () => this.primary$.pipe(switchMap(repo => repo.count(options)));
    return this.queryManager.createTask({
      options: { type: 'count', options },
      runner,
      getFingerprint: getFingerprintPrimitive
    }).result$;
  }

  /**
   * 创建实体
   * @param entity 要创建的实体实例
   * @throws {@link AiaoRxReadOnlyError} 只读实例（以 rejected Promise 给出）
   * @throws {@link PermissionDeniedError} 实体声明 `create: 'system'`；或 create 是规则形式、新行的作用域上没有所需权限
   *   （授权快照未取到时一律拒绝，US-029）（以 rejected Promise 给出）
   * @throws {@link WorktreeTableSetMismatchError} 实体不是在本实例此刻挂的那套表上建出的（以 rejected Promise 给出）
   * @throws 带了前置条件时：预期分支对不上，由能力插件抛出（`StaleActiveBranchError`）；一条都不写（US-333）
   *
   * @param preconditions - 写入前置条件（US-333）；不给时与今天逐字节一致。给了就只走本地主端、在一个事务里先核对再写
   */
  async create(entity: InstanceType<T>, preconditions?: WorkingTreeWritePreconditions): Promise<InstanceType<T>> {
    // 判定在 `primary$` 之前：与主端选哪边无关，被拒时连适配器都不碰（US-027）
    this.#assertWritable('create');
    assertMountedTableSet(this.rx, [entity]);
    assertEntityOperationAllowed(this.EntityType, 'create');
    // 新行的作用域就在实例上，不用读库：与简写同一处、同样在碰适配器之前（US-029）
    assertCreateRule(this.EntityType, entity, this.rx.grants);
    const check = this.#planPreconditions(preconditions, given => [
      preconditionedWriteOf('create', entity, { ...entity }, given)
    ]);
    const metadata = getEntityMetadata(this.EntityType);
    if (isManualOrderEntity(metadata)) {
      assertExplicitSortOrders(metadata.name, [entity]);
      if (hasMissingSortOrder([entity])) return this.#createAppended(entity, check);
    }
    if (check) return this.#createPreconditioned(entity, check);
    const observer = this.primary$.pipe(
      switchMap(repo => repo.create(entity)),
      tap(this._setLocal)
    );
    return firstValueFrom(observer);
  }

  /**
   * 更新实体
   * @param entity 要更新的实体实例
   * @param patch 部分更新数据
   * @throws {@link AiaoRxReadOnlyError} 只读实例（以 rejected Promise 给出）
   * @throws {@link PermissionDeniedError} 实体声明 `update: 'system'`；或 update 是规则形式、持久化前像或写后的作用域上
   *   没有所需权限（授权快照未取到时一律拒绝，US-029）（以 rejected Promise 给出）
   * @throws {@link SortOrderError} 手动排序键不合法；改分组字段落在 remote-only / QueryCache 主端
   * @throws {@link WorktreeTableSetMismatchError} 实体不是在本实例此刻挂的那套表上读出的（以 rejected Promise 给出）
   * @throws 带了前置条件时：预期分支对不上（`StaleActiveBranchError`），或要写的字段在基线之后被改成了别的值
   *   （`WorkingTreeRecordBaselineChangedError`），由能力插件抛出；一条都不写（US-333）
   *
   * @param preconditions - 写入前置条件（US-333）；不给时与今天逐字节一致
   *
   * @remarks
   * 分组手动排序实体改了分组字段而没给 `sortOrder` 时，在主适配器事务内追加到新组末尾（US-028 AC#16）。
   * update 是规则形式时，读前像、判定与写入同在本地主适配器的一个事务里（US-029）。
   * 带前置条件时同样如此：核对排在规则判定与写入之前，三者同一个事务。
   *
   * 门面在进主端之前先 `prepareUpdate(patch)` 占住编辑起点、结束时释放，自己不回填：回填由主端决定，
   * `patch` 引用与回填语义的契约见 {@link IRepository.update}。
   */
  async update(
    entity: InstanceType<T>,
    patch: Partial<InstanceType<T>>,
    preconditions?: WorkingTreeWritePreconditions
  ): Promise<InstanceType<T>> {
    this.#assertWritable('update');
    assertMountedTableSet(this.rx, [entity]);
    assertEntityOperationAllowed(this.EntityType, 'update');
    const check = this.#planPreconditions(preconditions, given => [
      preconditionedWriteOf('update', entity, { ...patch }, given)
    ]);
    const metadata = getEntityMetadata(this.EntityType);
    if (isManualOrderEntity(metadata) && SORT_ORDER_FIELD in patch) {
      assertSortOrderKey(metadata.name, (patch as Record<string, unknown>)[SORT_ORDER_FIELD]);
    }
    if (isRegroupWithoutKey(metadata, entity, patch)) return this.#updateRegrouped(entity, patch, check);
    const pending = getEntityStatus(entity).prepareUpdate(patch);
    const observer = this.primary$.pipe(
      switchMap(repo => repo.update(entity, patch)),
      tap(this._setLocal)
    );
    const update =
      check || hasPermissionRule(this.EntityType, 'update') ?
        this.#updateGuarded(entity, patch, check)
      : firstValueFrom(observer);
    return update.finally(pending.release);
  }

  /**
   * 删除实体
   * @param entity 要删除的实体实例
   * @throws {@link AiaoRxReadOnlyError} 只读实例（以 rejected Promise 给出）
   * @throws {@link PermissionDeniedError} 实体声明 `delete: 'system'`；或 delete 是规则形式、持久化前像的作用域上没有
   *   所需权限（授权快照未取到时一律拒绝，US-029）（以 rejected Promise 给出）
   * @throws {@link WorktreeTableSetMismatchError} 实体不是在本实例此刻挂的那套表上读出的（以 rejected Promise 给出）
   * @throws 带了前置条件时：预期分支对不上，或基线之后这条记录被改过、已不存在，由能力插件抛出；一条都不写（US-333）
   *
   * @param preconditions - 写入前置条件（US-333）；不给时与今天逐字节一致
   */
  async remove(entity: InstanceType<T>, preconditions?: WorkingTreeWritePreconditions): Promise<InstanceType<T>> {
    this.#assertWritable('delete');
    assertMountedTableSet(this.rx, [entity]);
    assertEntityOperationAllowed(this.EntityType, 'delete');
    const check = this.#planPreconditions(preconditions, given => [preconditionedWriteOf('delete', entity, {}, given)]);
    if (check || hasPermissionRule(this.EntityType, 'delete')) return this.#removeGuarded(entity, check);
    const observer = this.primary$.pipe(switchMap(repo => repo.remove(entity)));
    return firstValueFrom(observer);
  }

  /**
   * 批量写入钩子（可选）：本地主适配器执行批量写入（`saveMany` / `mutations` / 多实体 `save()`）时，
   * 在批次所在的同一个写事务里包住 `executor.mutations`。
   *
   * @param executor - 本批写事务的执行器
   * @param mutations - 整批的创建 / 更新 / 删除（含其他实体类型）
   * @param next - 执行本批写入及其余门面的钩子；实现必须调用且只调用一次，并返回它的结果
   * @returns 本批写入的实体
   *
   * @remarks
   * 门面仓储覆写单条 `create` / `update` 做保存期校验时，批量写入不经过它们——实现本钩子才能让批量写入
   * 同口径。`next` 之前可原地规范化本批实体；`next` 之后读到的是本批写入后的库状态（同批内互相依赖的行
   * 可见），抛错即整批回滚。内存里已由 `next` 推进的实体状态不随回滚恢复，与批内存储层约束拒绝同一语义。
   * remote-only 与 QueryCache 主端的批次不调用本钩子（后者逐条经门面，已走单条路径）；持有 executor 的
   * 事务内写入属适配器轴，同样不经过门面。
   */
  writeMutations?<M extends EntityType>(
    executor: TransactionExecutor,
    mutations: AiaoRxMutationsMap<M>,
    next: () => Promise<InstanceType<M>[]>
  ): Promise<InstanceType<M>[]>;

  /**
   * 把一行移到目标位置（仅限启用了 `manualOrder` 的实体）
   *
   * @param id - 被移动行的 id
   * @param target - 目标位置：前后邻居 `{ prevId, nextId }`，或追加到某组末尾 `{ group }`
   *   （键恰好是分组字段，整表排序为 `{}`）；邻居目标可带 `expectedGroup`，在事务内拒绝已换组的邻居。
   *   两种目标的字段不能混写（`{ group, expectedGroup }` 以 `invalidTarget` 拒绝）
   * @returns 移动后的实体；已在目标位置时原样返回、零写
   * @throws {@link AiaoRxReadOnlyError} 只读实例，在开事务前抛出
   * @throws {@link PermissionDeniedError} 实体声明 `update: 'system'`，在开事务前抛出；或 update 是规则形式、要移动的行
   *   移动前后的作用域上没有所需权限（US-029），在事务里算出落点之后、写入之前抛出
   * @throws {@link SortOrderError} 见 {@link SortOrderErrorReason}（邻居已不在 `expectedGroup` 为 `'staleTarget'`）；
   *   抛出时一条写都没有提交
   *
   * @remarks
   * 输入是移动意图而不是最终排列：读邻居、复核相邻、算键、写入都在主适配器的同一个事务内，
   * 组内移动只写 `sortOrder`，跨组移动只写分组字段与 `sortOrder`，不连带保存实例上其他未提交的改动。
   * 主端是 remote-only 或 QueryCache 时拒绝——本地只有序列的子集，拿它算键会与远端不一致。
   *
   * @example
   * ```typescript
   * const repository = rx.entityManager.getRepository(Category);
   * await repository.reorder(movedId, { prevId: aboveId, nextId: belowId });
   * await repository.reorder(movedId, { group: {} }); // 整表排序：移到末尾
   * await todos.reorder(todoId, { group: { completed: true } }); // 分组排序：移到「已完成」组末尾
   * ```
   */
  async reorder(id: EntityStaticType<T, 'idType'>, target: ReorderTarget<EntityStaticType<T, 'idType'>>) {
    this.#assertWritable('reorder');
    const metadata = getEntityMetadata(this.EntityType);
    if (!isManualOrderEntity(metadata)) {
      throw new SortOrderError(metadata.name, 'notManualOrder', '实体没有声明 manualOrder，不能重排');
    }
    // 读邻居与写入都经执行器，属 US-027 不判定的那一层，必须在开事务前自己判
    assertEntityOperationAllowed(this.EntityType, 'update');
    assertReorderTarget(metadata, id, target);
    const adapter = await this.#manualOrderAdapter('重排');
    const entity = await adapter.transaction(executor =>
      reorderRow(executor.getRepository(this.EntityType), metadata, id, target, (moving, placement) =>
        assertReorderRule(this.EntityType, moving, placement, this.rx.grants)
      )
    );
    this._setLocal(entity);
    return entity;
  }

  /**
   * 执行原始 SQL 查询
   * 用于条件 UPDATE 等需要绕过 ORM 的场景
   * @param sql SQL 语句
   * @param params 绑定参数
   */
  protected async rawQuery(sql: string, params?: unknown[]): Promise<RawQueryResult> {
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    if (!adapter.rawQuery) {
      throw new AiaoRxError('rawQuery is not supported by the current adapter');
    }
    return adapter.rawQuery(sql, params);
  }

  /**
   * 设置状态 local
   */
  protected _setLocal = (entity: InstanceType<T>) => {
    const status = getEntityStatus(entity);
    status.local = true;
    // 只有「无真实未保存改动」时才把 modified 归零：命中缓存且用户还在编辑的脏实体，
    // 经 createEntityRef→applyExternal→mergeExternal 已保留编辑、modified 按 patch 重算为 true，
    // 这里无条件归零会把未保存改动标成「已保存」，下一次 save() 静默 no-op、编辑永久丢失。
    // 用 patch 而非 modified 作判据：远端适配器用 `new EntityType()` 水合出 modified=true
    // 但 patch 为空的干净实体，仍要归零。
    if (Object.keys(status.patch).length === 0) {
      status.modified = false;
    }
  };
  protected _setLocals = (entities: InstanceType<T>[]) => entities.forEach(this._setLocal);

  /**
   * 远端失效上报的处理器（US-023 D2）。
   *
   * @remarks
   * 三步顺序是固定的，颠倒任何一步都会让失效原地失灵：
   *
   * 1. 本仓储不依赖被上报实体 → 立即返回，一次请求都不发；
   * 2. **同步**清掉记忆与在飞查询 —— 必须早于重跑，否则重跑会命中它们，
   *    读回失效前的那份本地投影；
   * 3. 把受影响的实体登记进合流窗口，**推迟**重跑到微任务末尾。
   *
   * 挂成箭头函数字段而不是方法：`removeEventListener` 按引用相等注销，
   * `this.#handler.bind(this)` 每次求值都是新引用，注销会静默失败。
   */
  readonly #onRemoteEntityInvalidated = (event: RemoteEntityInvalidatedEvent): void => {
    // 未注册的实体名是无操作，不抛（US-023 D9）：上报方是宿主的推送通道，
    // 它认识的实体名集合本来就可能宽于本地注册的那一份。
    const entityType = this.rx.schemaManager.getEntityType(event.entity, event.namespace);
    if (entityType === undefined || !this.queryManager.hasDependency(entityType)) {
      return;
    }
    this.#queryCacheSession?.clear();
    this.#queryCachePrimary?.invalidateInflight();
    this.#pendingInvalidations.add(entityType);
    this.#scheduleInvalidationFlush();
  };

  /**
   * 列表与单行查询读的那一个仓储。
   *
   * @param localOnly - `true` 是别的标签页离开引起的重读：QueryCache 跳过远端，只读本机那一份——
   *   漏掉的行是对方写进本机的，每关一个标签页都为每条查询去一趟远端没有意义
   */
  #queried$(localOnly = false): Observable<RT> {
    return localOnly && this.#isQueryCache ? this.local$ : this.primary$;
  }

  /** 只读实例上的公开写入口一律拒绝（US-313）；判定在写权限之前，与实体声明的权限无关。 */
  #assertWritable(operation: string): void {
    if (this.rx.readOnly) throw new AiaoRxReadOnlyError(operation, getEntityMetadata(this.EntityType).name);
  }

  /**
   * 把这一轮的失效重跑推迟到微任务末尾（US-023 D14）。
   *
   * @remarks
   * 一次远端事务改动 N 张表，宿主的推送通道就会连着上报 N 次。逐次重跑等于让同一批
   * 活查询在同一个 tick 内跑 N 遍，每遍都发一轮 `fetchMetadata` —— 前 N-1 遍的结果
   * 立刻被下一遍覆盖。合流窗口取微任务而不是可配的延时：同步代码块内的连续上报是
   * 需要合并的那一类，跨 tick 的上报是两件不同的事，不该等在一起。
   */
  #scheduleInvalidationFlush(): void {
    if (this.#invalidationFlushScheduled) {
      return;
    }
    this.#invalidationFlushScheduled = true;
    queueMicrotask(() => {
      this.#invalidationFlushScheduled = false;
      const entityTypes = new Set(this.#pendingInvalidations);
      this.#pendingInvalidations.clear();
      if (this.#destroyed) {
        return;
      }
      this.queryManager.refreshDependentTasks(entityTypes);
    });
  }

  /**
   * 向已注册的引擎要一个会话。
   *
   * @param namespace - 实体命名空间，出站队列按它取行
   * @param entityName - 元数据里的实体名（打包压缩后 `EntityType.name` 不可靠）
   * @param sync - 已收窄到 QueryCache 的同步配置
   * @throws {@link AiaoRxMissingPluginError} 引擎槽或出站队列槽是空的
   *
   * @remarks
   * 这是 `connect()` 启动护栏之外的第二道：仓储是惰性建的，而插件可以在连上之后随
   * 作用域释放被卸掉，那时启动护栏早就过去了。两处共用一份消息构造。
   *
   * 只在**首次订阅**时调用，构造期不调：`new AiaoRx()` 会为系统树实体 `AiaoRxBranch` 建仓储，
   * 而插件到 `connect()` 才安装 —— 构造期取引擎必然误报。会话建好即缓存到字段，
   * 适配器流后续每次发射都复用同一份记忆（记忆活不过一次 `find` 就没有意义）。
   *
   * `pendingWriteIds` 由**本层**转交（US-025 B5）：读引擎不认识出站队列，出站队列也不
   * 认识读引擎，两边只在这一行相遇。队列实现自 US-025 阶段 D 起随 `@aiao/rx-plugin-sync`
   * 走，因此这里取的是注册槽而不是值导入 —— 一个只读不写的应用不该因为声明了
   * QueryCache 就把整条推送链拖进依赖图。每轮同步现问一次、不缓存 —— 缓存一份快照就
   * 等于给「问完之后排进来的写」开了个删除口子。
   */
  #resolveQueryCacheSession(namespace: string, entityName: string, sync: QueryCacheSyncOptions): QueryCacheSession<T> {
    const existing = this.#queryCacheSession;
    if (existing !== undefined) return existing;

    const factory = this.rx.getQueryCacheEngine();
    if (factory === undefined) throw missingQueryCacheEngineError(entityName);
    const outbox = this.rx.getQueryCacheOutbox();
    if (outbox === undefined) throw missingQueryCacheOutboxError(entityName);

    const session = factory.createSession<T>({
      EntityType: this.EntityType,
      entityName,
      localCacheFirst: sync.local.localCacheFirst === true,
      syncStaleTime: sync.local.syncStaleTime,
      reachability: this.rx.reachability,
      syncState: this.rx.syncState,
      pendingWriteIds: () => outbox.pendingWriteIds(namespace, entityName)
    });
    this.#queryCacheSession = session;
    return session;
  }

  /**
   * 声明了身份时，给读写远端的五个入口加每次先核对调用者的替身（US-035）
   *
   * @param remoteAdapter - 远端适配器
   * @returns 没声明身份时原样返回同一个适配器；声明了就返回替身
   *
   * @remarks
   * 替身按适配器实例缓存：读引擎的同步记忆按适配器实例判断「有没有换」，每次发射都换一个新对象会让记忆被清空。
   */
  #guardQueryCacheRemote(remoteAdapter: object): object {
    const identity = this.rx.config.identity;
    if (identity === undefined) return remoteAdapter;
    if (this.#guardedRemote?.source === remoteAdapter) return this.#guardedRemote.guarded;
    const guarded = createIdentityGuardedQueryCacheRemote(
      identity,
      remoteAdapter as QueryCacheRemoteAdapter & CallerIdentityReporter
    );
    this.#guardedRemote = { source: remoteAdapter, guarded };
    return guarded;
  }

  /**
   * 构造 QueryCache 主仓储流。
   *
   * @param namespace - 实体命名空间
   * @param entityName - 元数据里的实体名
   * @param sync - 已收窄到 QueryCache 的同步配置
   *
   * @remarks
   * 两侧适配器都从流里取、每次发射重建仓储，理由与 `local$` / `remote$` 相同：
   * 在构造期 `firstValueFrom` 固化实例，会把上游适配器缓存的引用计数永久钉住，
   * 断连重连后仍打向已断开的旧适配器。适配器能力校验由实现放在这次调用里，
   * 于是「缺 duck」在**首次真正用到它的调用**上抛出，而不是在配置期误伤。
   *
   * 正因为「每次发射重建」，同步记忆不能放在主仓储里 —— 订阅归零再订阅也会重建，
   * 那样记忆活不过一次 `find`。记忆因此归会话持有：适配器实例换了（断连重连，AC#22）
   * 即清空、没换则继续沿用，那次对表在 `createPrimary()` 实现里完成。
   *
   * 这层外壳留在核心，是因为它描述的是**适配器生命周期**而不是缓存语义：谁在什么时候
   * 重建、引用计数怎么算，是核心对两条适配器流的既有约定。
   */
  #createQueryCachePrimary(
    namespace: string,
    entityName: string,
    sync: QueryCacheSyncOptions
  ): Observable<IRepository<T>> {
    return combineLatest([this.rx.localAdapter$, this.rx.remoteAdapter$]).pipe(
      map(([localAdapter, remoteAdapter]) => {
        const session = this.#resolveQueryCacheSession(namespace, entityName, sync);
        const primary = session.createPrimary(localAdapter, this.#guardQueryCacheRemote(remoteAdapter));
        // 记下「此刻的那一个」：失效上报要同步作废它的在飞查询（US-023 D13）
        this.#queryCachePrimary = primary;
        return primary;
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
  }

  /**
   * 缺键创建：在主适配器事务内读尾键、追加、写入（US-028 写边界）
   *
   * @remarks
   * 门面平时走适配器仓库，SQL 在事务外生成；读尾键与写入不在同一个事务里，
   * 两次并发追加就会读到同一个尾键。所以只有这条路径改走事务，显式给键的创建照旧。
   * 事务失败时撤回赋上的键：留着它，重试会被当成显式键而跳过追加。
   */
  async #createAppended(
    entity: InstanceType<T>,
    check: WorkingTreeWritePreconditionCheck | undefined
  ): Promise<InstanceType<T>> {
    const adapter = await this.#manualOrderAdapter('缺键创建');
    const metadata = getEntityMetadata(this.EntityType);
    const restore = snapshotSortOrders([entity]);
    try {
      const created = await adapter.transaction(async executor => {
        assertMountedTableSet(this.rx, [entity]);
        await assertWritePreconditionsIn(this.rx, executor, check);
        const repository = executor.getRepository(this.EntityType);
        await appendToGroupTails(repository, metadata, [{ row: entity, persisted: false }], []);
        return repository.create(entity);
      });
      this._setLocal(created);
      return created;
    } catch (error) {
      restore();
      throw error;
    }
  }

  /**
   * 改分组字段又没给键的更新：在主适配器事务内读新组尾键、追加、写入（US-028 AC#16）
   *
   * @remarks
   * 新键并进 patch 一起写，不改调用方传进来的 patch；读尾键时排除这行自己。
   * 实例上与 patch 无关的未保存编辑不随这次写入落库，也不丢。
   */
  async #updateRegrouped(
    entity: InstanceType<T>,
    patch: Partial<InstanceType<T>>,
    check: WorkingTreeWritePreconditionCheck | undefined
  ): Promise<InstanceType<T>> {
    const adapter = await this.#manualOrderAdapter('改分组字段');
    const metadata = getEntityMetadata(this.EntityType);
    const updated = await adapter.transaction(async executor => {
      assertMountedTableSet(this.rx, [entity]);
      await assertWritePreconditionsIn(this.rx, executor, check);
      const repository = executor.getRepository(this.EntityType);
      await assertUpdateRule(repository, this.EntityType, entity, patch, this.rx.grants);
      const moving = regroupRow(metadata, entity, patch);
      await appendToGroupTails(repository, metadata, [moving], []);
      return updateKeepingEdits(repository, entity, { ...patch, [SORT_ORDER_FIELD]: moving.row.sortOrder });
    });
    this._setLocal(updated);
    return updated;
  }

  /**
   * update 是规则形式（US-029）或带了前置条件（US-333）：核对、读前像、判定与写入同在本地主适配器的一个事务里
   *
   * @remarks
   * 只走本地主端：注册期校验已拒绝 remote-only 与 QueryCache 上的规则形式，前置条件在 {@link #planPreconditions} 里拒绝。
   * 前像按 id 在事务里读，判定看的是它的落库值；没有规则时判定不读库。被拒时事务回滚，一条都没写。
   */
  async #updateGuarded(
    entity: InstanceType<T>,
    patch: Partial<InstanceType<T>>,
    check: WorkingTreeWritePreconditionCheck | undefined
  ): Promise<InstanceType<T>> {
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    const updated = await adapter.transaction(async executor => {
      assertMountedTableSet(this.rx, [entity]);
      await assertWritePreconditionsIn(this.rx, executor, check);
      const repository = executor.getRepository(this.EntityType);
      await assertUpdateRule(repository, this.EntityType, entity, patch, this.rx.grants);
      return repository.update(entity, patch);
    });
    this._setLocal(updated);
    return updated;
  }

  /** delete 是规则形式（US-029）或带了前置条件（US-333）：核对、读前像、判定与删除同在本地主适配器的一个事务里 */
  async #removeGuarded(
    entity: InstanceType<T>,
    check: WorkingTreeWritePreconditionCheck | undefined
  ): Promise<InstanceType<T>> {
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    return adapter.transaction(async executor => {
      assertMountedTableSet(this.rx, [entity]);
      await assertWritePreconditionsIn(this.rx, executor, check);
      const repository = executor.getRepository(this.EntityType);
      await assertDeleteRule(repository, this.EntityType, entity, this.rx.grants);
      return repository.remove(entity);
    });
  }

  /** 带前置条件的创建（US-333）：核对与写入同在本地主适配器的一个事务里 */
  async #createPreconditioned(
    entity: InstanceType<T>,
    check: WorkingTreeWritePreconditionCheck
  ): Promise<InstanceType<T>> {
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    const created = await adapter.transaction(async executor => {
      assertMountedTableSet(this.rx, [entity]);
      await assertWritePreconditionsIn(this.rx, executor, check);
      return executor.getRepository(this.EntityType).create(entity);
    });
    this._setLocal(created);
    return created;
  }

  /**
   * 在碰适配器之前把前置条件定格（US-333）
   *
   * @throws {@link AiaoRxError} 带了前置条件而主端是 remote-only 或 QueryCache：落库边界不在本地事务里，无从核对
   */
  #planPreconditions(
    preconditions: WorkingTreeWritePreconditions | undefined,
    writesOf: Parameters<typeof planWritePreconditions>[1]
  ): WorkingTreeWritePreconditionCheck | undefined {
    const check = planWritePreconditions(preconditions, writesOf);
    if (check && (this.#isQueryCache || selectPrimaryAdapterKind(this.sync) === 'remote')) {
      throw new AiaoRxError(
        `${getEntityMetadata(this.EntityType).name} 的主端不是本地版本化存储：写入前置条件只能在本地写事务里核对`
      );
    }
    return check;
  }

  /**
   * 手动排序写入要用的主适配器：只认本地版本化主端
   *
   * @throws {@link SortOrderError} 主端是 remote-only 或 QueryCache（`'unsupportedPrimary'`）
   */
  async #manualOrderAdapter(operation: string) {
    if (this.#isQueryCache || selectPrimaryAdapterKind(this.sync) === 'remote') {
      throw new SortOrderError(
        getEntityMetadata(this.EntityType).name,
        'unsupportedPrimary',
        `${operation}只支持本地主适配器；remote-only / QueryCache 主端读不到完整序列`
      );
    }
    return firstValueFrom(this.rx.localAdapter$);
  }
}

/**
 * 反转排序方向
 *
 * @param orderBy - 调用方声明的排序
 * @returns 逐项反转 `sort` 的新数组，入参不被修改
 *
 * @remarks
 * 只服务反向翻页（`before`）：`limit` 只会从结果集开头截取，要拿到「紧挨游标之前的一页」
 * 就得让那一页排在开头。入参数组同时是缓存键与增量合并的排序依据，因此必须返回新数组
 * 而不是就地 `reverse()`。
 */
const _invert_order_by = <W extends string>(orderBy: OrderBy<W>[]): OrderBy<W>[] =>
  orderBy.map(order => ({ ...order, sort: order.sort === 'asc' ? 'desc' : 'asc' }) as OrderBy<W>);

/**
 * 拼出这一次执行下发的 where：调用方条件并上游标条件
 *
 * @param options - 归一化后的游标查询选项
 * @returns 新的规则组，不改调用方的 `where`
 *
 * @remarks
 * 由 runner 每次执行时调用，不在订阅时算一次：页是活查询，UPDATE 命中时整页回 SQL 重查
 * （`merge_update.ts` 的 findByCursor 分支），而锚点通常是上一页结果里的实体 —— 排序键被编辑后，
 * 它在身份缓存里就地更新（本实例保存时由适配器回填，库外写入由增量合并的 `serialize` 回填，
 * 两者都早于重查）。订阅时烘焙的取值会让改名后仍是上一页尾行的锚点落进本页：
 * 边界行跨页重复、本页末行被挤出两页的并集，而三端无限滚动只在尾行换成另一行时才重开下一页。
 */
const _cursor_where = <T extends EntityType>(options: FindByCursorOptions<T>): RuleGroup<InstanceType<T>> => {
  const where = structuredClone(options.where);
  const cursorRuleGroup = _generate_cursor_rule_group(options);
  return cursorRuleGroup ? _merge_cursor_rule_group(where, cursorRuleGroup) : where;
};

/**
 * 游标行在库里的排序键取值
 *
 * @param cursor - 调用方传入的 `after` / `before`
 * @returns 实体取已持久化的基线（`origin`）；不带实体状态的普通对象就是调用方给定的取值
 *
 * @remarks
 * 不读实体上的当前值：未保存的编辑没有挪动这一行在库里的位置，按编辑中的值切窗口，
 * 用户在锚点行上打字时，相邻页每逢重查就会跟着跳。
 */
const _cursor_anchor = <T extends EntityType>(cursor: InstanceType<T>): InstanceType<T> => {
  const status = tryGetEntityStatus<T>(cursor);
  return status ? status.origin : cursor;
};

/**
 * 生成 findByCursor 查询的游标规则组
 * @param options 游标查询选项（只读，比较符按**调用方声明的**排序方向推导）
 * @returns 游标规则组或 null
 *
 * 对于多字段排序，生成正确的 OR 条件：
 * (field1 > val1) OR (field1 = val1 AND field2 > val2) OR (field1 = val1 AND field2 = val2 AND field3 > val3)
 *
 * @remarks
 * 排序约定 NULL 是最小值（asc 靠前、desc 靠后），与 `compareOrderValues` 和 SQLite 一致，PGlite / Supabase
 * 对可空列显式写 NULLS 方向。SQL 里 NULL 参与 `=` / `>` / `<` 的结果都是 UNKNOWN，所以按游标值展开：
 * - 前缀相等：游标值为 NULL 时是 `IS NULL`；
 * - 取更大一侧：游标值为 NULL 时是 `IS NOT NULL`，否则 `> v`（NULL 本就更小，自然排除）；
 * - 取更小一侧：游标值为 NULL 时不存在更小的值，整个分支丢弃；否则 `< v OR IS NULL`（主键 id 只有 `< v`）。
 * 末字段是 id（非空），所以至少保留最后一个分支。
 */
const _generate_cursor_rule_group = <T extends EntityType>(
  options: FindByCursorOptions<T>
): RuleGroup<InstanceType<T>> | null => {
  const cursor = options.after || options.before;
  if (!cursor) return null;

  const anchor = _cursor_anchor(cursor);
  const isAfter = !!options.after;
  const orRules: RuleGroup<InstanceType<T>>[] = [];

  for (let i = 0; i < options.orderBy.length; i++) {
    const { field, sort } = options.orderBy[i];
    const useGreater = (sort === 'asc') === isAfter;
    const boundary = _cursor_boundary_rule<T>(field, anchor[field], useGreater);
    if (!boundary) continue;

    // 前面的字段都与游标相等
    const equalRules = options.orderBy.slice(0, i).map(prev => _cursor_equal_rule<T>(prev.field, anchor[prev.field]));
    orRules.push({ combinator: 'and', rules: [...equalRules, boundary] });
  }

  // 单字段（只能是 id）时不包一层 OR
  if (options.orderBy.length === 1) return orRules[0];
  return { combinator: 'or', rules: orRules };
};

const _cursor_equal_rule = <T extends EntityType>(field: string, value: unknown): Rule<InstanceType<T>> =>
  (value == null ? { field, operator: 'null' } : { field, operator: '=', value }) as Rule<InstanceType<T>>;

/**
 * 当前字段越过游标值的条件；不存在越过的行时返回 null
 */
const _cursor_boundary_rule = <T extends EntityType>(
  field: string,
  value: unknown,
  useGreater: boolean
): Rule<InstanceType<T>> | RuleGroup<InstanceType<T>> | null => {
  if (useGreater) {
    return (value == null ? { field, operator: 'notNull' } : { field, operator: '>', value }) as Rule<InstanceType<T>>;
  }
  if (value == null) return null;
  // 主键不可能为 NULL，不必再并上 IS NULL 分支
  if (field === 'id') return { field, operator: '<', value } as Rule<InstanceType<T>>;
  return {
    combinator: 'or',
    rules: [
      { field, operator: '<', value },
      { field, operator: 'null' }
    ]
  } as RuleGroup<InstanceType<T>>;
};

/**
 * 合并游标规则组到主查询条件
 */
const _merge_cursor_rule_group = <T>(where: RuleGroup<T>, cursorRuleGroup: RuleGroup<T>): RuleGroup<T> => {
  if (where.combinator === 'and') {
    return { ...where, rules: [...where.rules, cursorRuleGroup] };
  }
  return { combinator: 'and', rules: [where, cursorRuleGroup] };
};
