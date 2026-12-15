/**
 * @fileoverview QueryCacheEngine - QueryCache 同步策略仓库
 *
 * 实现 QueryCache 同步策略，特点：
 * - 读操作：元数据优先，按需拉取（省流量）
 * - 写操作：远程优先，成功后同步本地（保证一致性）
 * - 离线时：返回本地缓存数据
 *
 * 同步流程：
 * 1. 从远程获取元数据（id + updatedAt）
 * 2. 与本地元数据对比，得出 missing/stale/fresh 分类
 * 3. 只拉取 missing + stale 的完整数据
 * 4. 写入本地缓存
 * 5. 返回合并后的结果
 *
 * @example
 * ```typescript
 * // Entity 配置 syncType: 'querycache'
 * @Entity({ syncType: SyncType.QueryCache })
 * class Product { ... }
 *
 * // 使用方式与普通 Repository 一致
 * const products = await firstValueFrom(rx.getRepository(Product).find({ where: ... }));
 * ```
 */

import {
  deterministicStringify,
  diffMetadata,
  isNetworkError,
  isRemoteNewer,
  NetworkOfflineError,
  type DiffResult,
  type EntityBaseType,
  type EntityStaticType,
  type QueryCacheEntity,
  type QueryCacheEntityMetadata,
  type QueryCacheFindOptions,
  type QueryCacheLocalAdapter,
  type QueryCacheLocalReader,
  type QueryCachePendingWriteIds,
  type QueryCacheRemoteAdapter,
  type RuleGroup,
  type SyncStats
} from '@aiao/rx';
import { concat, defer, EMPTY, finalize, forkJoin, Observable, of, throwError } from 'rxjs';
import { catchError, filter, map, shareReplay, switchMap } from 'rxjs/operators';
import { queryCacheFingerprint } from './query-cache-sync-memo.js';
import { QueryCacheWriteOrder } from './query-cache-write-order.js';

/**
 * 取一行的主键。
 *
 * @remarks
 * `EntityBaseType` 不在类型上保证 `id` / `updatedAt`，但 QueryCache 策略要求实体满足
 * {@link QueryCacheEntity}（配置该策略即为承诺）。这里把断言集中到两个函数里，
 * 而不是散在 diff 逻辑中间。
 */
const rowId = (entity: unknown): string => (entity as QueryCacheEntity).id;

/**
 * 取一行的 `updatedAt` 并归一成 ISO 8601 串，用于与远端元数据比对新鲜度。
 *
 * @remarks
 * 必须归一，因为本地出口换成 `IRepository` 之后（US-020 D8）读回来的是**实体实例**，
 * 而 `updatedAt` 在实体上是 `Date`（`PropertyType.date` 存 TEXT、读成 `Date`）。
 * {@link diffMetadata} 收的是时间**字符串**。直接把 `Date` 传进去，比较会先按 number 提示
 * 取原始值 —— 字符串那侧转成 `NaN`，结果恒为 false，于是所有行都判新鲜、远端更新永远拉不下来。
 * 这是静默的：查询照常返回，只是内容停在第一次同步的那一刻。故此处统一归一成 ISO 字符串。
 */
const rowUpdatedAt = (entity: unknown): string => {
  const updatedAt = (entity as { updatedAt: unknown }).updatedAt;
  return updatedAt instanceof Date ? updatedAt.toISOString() : (updatedAt as QueryCacheEntity['updatedAt']);
};

/**
 * 把已判定为网络故障的错误收敛成 {@link NetworkOfflineError}，幂等。
 *
 * @param error - `isNetworkError` 已判 `true` 的错误
 * @returns 原对象（若它本就是 `NetworkOfflineError`），否则包一层
 *
 * @remarks
 * 适配器可以自行分类后直接抛 `NetworkOfflineError`（`isNetworkError` 的第 1 条判据），
 * 这时再包一层只会污染 message 并让 `originalError` 指向中间层。
 */
const toOfflineError = (error: unknown): NetworkOfflineError =>
  error instanceof NetworkOfflineError ? error : new NetworkOfflineError(error as Error);

/** 一轮 reconcile 摘掉出站队列占用之后，真正要执行的动作 */
interface ReconcilePlan<R> {
  /** 本轮真的要删的孤儿 */
  orphanIds: string[];
  /** 本轮真的要拉的 missing + stale */
  pullIds: string[];
  /** 结果里保留的本地行：新鲜行 + 被队列占着而没动的行 */
  keptRows: R[];
  /** 因为队列占着而被跳过的动作数 */
  heldCount: number;
}

/**
 * 把 diff 结果按「出站队列占着的行一步都不许动」摘一遍。
 *
 * @param diff - {@link diffMetadata} 的分类结果
 * @param localRows - 本次 `where` 的本地投影
 * @param pending - 出站队列占着的实体 id
 * @returns 摘完之后的执行计划
 *
 * @remarks
 * 三条支路一起摘，因为三种离线写各落一条：新建落 `orphanIds`（远端还没这一行），
 * 删除落 `missingIds`（远端还留着，拉回来就是复活），修改落 `staleIds`
 * （远端那一版更新，盖回来等于绕过 `conflictResolver` 直接判本地输）。
 *
 * 被占的行照旧留在返回结果里：它是本地真相，只是远端还没见过。删除那一支本来就不在
 * 本地投影里，`filter` 自然取不到，不必单独判。
 */
function planReconcile<R>(diff: DiffResult, localRows: R[], pending: ReadonlySet<string>): ReconcilePlan<R> {
  const held = new Set([...diff.orphanIds, ...diff.missingIds, ...diff.staleIds].filter(id => pending.has(id)));
  const keepIds = new Set([...diff.freshIds, ...held]);

  return {
    orphanIds: diff.orphanIds.filter(id => !held.has(id)),
    pullIds: [...diff.missingIds, ...diff.staleIds].filter(id => !held.has(id)),
    keptRows: localRows.filter(row => keepIds.has(rowId(row))),
    heldCount: held.size
  };
}

/**
 * QueryCache 同步策略仓库
 *
 * @typeParam T - 实体类型
 *
 * @example
 * ```typescript
 * const repo = new QueryCacheEngine('Product', remoteAdapter, localAdapter, localReader, pendingWriteIds);
 *
 * // 查询 - 自动增量同步
 * const products = await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));
 *
 * // 单个查询
 * const product = await firstValueFrom(repo.findById('product-123'));
 * ```
 *
 * @remarks
 * 生产路径不直接 `new` 本类：`SyncType.QueryCache` 的实体由 {@link Repository} 经
 * `createQueryCachePrimary` 接入（US-020 阶段 A），本类只负责 metadata-diff 与增量 pull。
 *
 * 远端对 `where` 的答复是权威的：本次 `where` 的本地投影里、远端没有返回的行一律是孤儿，
 * 同步时删除（US-020 AC#11）。删除范围严格限定在该投影内 —— 不匹配 `where` 的本地行
 * 不在本次问题域里，不能因为「远端没提」就被清掉。
 *
 * @experimental 直接 `new` 本类不在 1.0 兼容承诺内；稳定面是 `SyncType.QueryCache` 经
 * {@link Repository} 的间接路径。层级口径见 `requirements/versioning-policy.md`「实验性层级」。
 */
export class QueryCacheEngine<T extends EntityBaseType = EntityBaseType> {
  /** 并发查询去重缓存 - 使用查询指纹作为 key */
  #inflightQueries = new Map<string, Observable<InstanceType<T>[]>>();

  /**
   * 同一在飞指纹上，各消费者各自的 `onRemoteError` 回调（RV-054）。
   *
   * @remarks
   * `#inflightQueries` 按指纹去重到**同一个**共享 Observable：命中去重的后来者不会重新
   * 构建查询管线，只拿到第一个调用方那条流的引用。远端失败在管线内部只发生一次，
   * 若只回调「构建管线那一个」调用方记下的 `onRemoteError`，后来者的 `#runSync`
   * （见 `query-cache-primary.ts`）永远看不到这次失败，就会把一次被吞掉的远端错误
   * 误记成「校验成功」写进 sync memo。因此按指纹收集**全部**消费者的回调，
   * 失败时广播给所有人，而不是只喂给构建管线的那一个（US-020 AC#13 的去重不该连带
   * 丢失后来者的失败感知）。
   */
  #inflightRemoteErrorHandlers = new Map<string, Set<(error: Error) => void>>();

  /**
   * 作废代次，每次 {@link QueryCacheEngine.invalidateInflight} 递增（US-023 D13 / RV-053）。
   *
   * @remarks
   * 与 `QueryCacheSyncMemo.generation` 是**两个**计数器，不能合用：那一个还被本地写
   * （`create` / `update` / `remove` 的 `clear()`）推进，用途是「翻页复用记忆」的窗口；
   * 这一个的用途是「迟到的旧查询落地前必须验明自己还属于当前代次」。
   *
   * 本地写**必须**推进它（见 `query-cache-primary.ts` 的 `create` / `update` / `remove`）：
   * 早先的实现假定「本仓储已经写过远端，在飞查询问到的就是写后的状态」，复验推翻了
   * 这项时序假设 —— 在飞的 `findByIds` 完全可能在写之前就已经把请求发出去，响应里
   * 装的是写之前的旧快照，只是交付的时间点晚于写确认。不推进代次，`#pull` /
   * `#evictOrphans` 就无法分辨这份迟到的响应已经过期，会把刚确认的新写盖回旧值，
   * 或把刚确认的删除复活。
   */
  #invalidationGeneration = 0;

  /**
   * 同一 id 上在线写回执的落缓存次序（见 {@link QueryCacheWriteOrder}）。
   *
   * @remarks
   * 与 {@link QueryCacheEngine.#invalidationGeneration} 是两条通道：那一个拦的是读侧迟到的 pull / 清孤儿，
   * 这一个拦的是写侧迟到的回执。后者不能借前者 —— 写成功后推进作废代次只会让此前的读作废，
   * 挡不住更早发出、此刻才到的写回执落缓存。
   *
   * 次序记在引擎实例上：同一时刻在飞的几次写共用同一个主仓储（`Repository` 的 `primary$` 在仍有订阅时
   * 不重建），也就共用这本账。
   */
  readonly #writeOrder = new QueryCacheWriteOrder();

  /** 实体名称 */
  readonly entityName: string;

  /**
   * @param entityName - 实体名
   * @param remoteAdapter - 远端适配器
   * @param localAdapter - 本地适配器，负责写侧（upsert / delete）与单实体元数据
   * @param localReader - 本地行读取出口，通常是该实体的本地 `IRepository`（US-020 D8）
   * @param pendingWriteIds - 出站队列此刻占着哪些 id；每轮同步在写之前问一次
   */
  constructor(
    entityName: string,
    private readonly remoteAdapter: QueryCacheRemoteAdapter,
    private readonly localAdapter: QueryCacheLocalAdapter,
    private readonly localReader: QueryCacheLocalReader<InstanceType<T>>,
    private readonly pendingWriteIds: QueryCachePendingWriteIds
  ) {
    this.entityName = entityName;
  }

  /**
   * 查询实体列表
   *
   * 执行 QueryCache 同步流程：
   * 1. fetchMetadata → 获取远程元数据
   * 2. getMetadataByIds → 获取本地元数据
   * 3. diffMetadata → 对比得出需要拉取的 ID
   * 4. findByIds → 只拉取 missing + stale
   * 5. upsertMany → 写入本地缓存
   * 6. 返回合并结果
   *
   * 当 `localCacheFirst: true` 时 (SWR 模式)：
   * 1. 立即返回本地缓存（如果有）
   * 2. 后台执行上述同步流程
   * 3. 如果数据有变化，发射更新后的结果
   *
   * @param options - 查询选项
   * @returns Observable<InstanceType<T>[]>
   *
   * @example
   * ```typescript
   * repo.find({ where: { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] } })
   *   .subscribe();
   *
   * // SWR 模式
   * repo.find({ where: { ... }, localCacheFirst: true })
   *   .subscribe(products => {
   *     // 第一次发射：本地缓存（立即）
   *     // 第二次发射：远程更新后数据（如果有变化）
   *   });
   * ```
   */
  find(options: QueryCacheFindOptions<T>): Observable<InstanceType<T>[]> {
    const fingerprint = this.#getQueryFingerprint(options);

    // 不论是否命中去重，本次调用方的 onRemoteError 都要登记：命中去重时它不会参与
    // 构建管线，只有登记进共享的回调集合才有机会在远端失败时被广播到（RV-054）。
    const errorHandlers = this.#registerRemoteErrorHandler(fingerprint, options.onRemoteError);

    // 检查是否有正在进行的相同查询
    const inflight = this.#inflightQueries.get(fingerprint);
    if (inflight) {
      return inflight;
    }

    // 构建管线时不能原样传 options.onRemoteError：那样失败只会回调「第一个调用方」，
    // 后来命中去重的消费者永远收不到通知。改用广播函数，失败时一次喂给全部已登记的回调。
    const broadcastOptions: QueryCacheFindOptions<T> = {
      ...options,
      onRemoteError: error => errorHandlers.forEach(handler => handler(error))
    };

    // 创建新的查询 Observable
    let query$: Observable<InstanceType<T>[]>;

    if (broadcastOptions.localCacheFirst) {
      // SWR 模式：先返回缓存，再验证更新
      query$ = this.#executeSWRQuery(broadcastOptions);
    } else {
      // 标准模式：直接执行远程同步
      query$ = this.#executeFindQuery(broadcastOptions);
    }

    // 如果启用离线降级，包装查询以处理网络错误
    if (broadcastOptions.offlineFallback) {
      query$ = this.#wrapWithOfflineFallback(query$, broadcastOptions.where);
    }

    // finalize 必须在 shareReplay 之前：
    // - 之前在 shareReplay 之后 = 每个 subscriber 退订都触发 delete，并发去重窗口被缩短到一次订阅
    // - shareReplay({ refCount: true }) 当所有 subscriber 退订时取消上游订阅，避免源 Observable 常驻泄漏
    const cached$ = query$.pipe(
      finalize(() => {
        // 按身份删，不按指纹删：`invalidateInflight()` 清表后，同指纹的新流会重新入表，
        // 而本流的收口发生在那之后 —— 照指纹删就把继任者删了，并发去重被静默打穿。
        // `finalize` 只在退订/完结时跑，那时 `cached$` 早已赋值，不存在 TDZ
        if (this.#inflightQueries.get(fingerprint) === cached$) {
          this.#inflightQueries.delete(fingerprint);
        }
        if (this.#inflightRemoteErrorHandlers.get(fingerprint) === errorHandlers) {
          this.#inflightRemoteErrorHandlers.delete(fingerprint);
        }
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    // 缓存正在进行的查询
    this.#inflightQueries.set(fingerprint, cached$);

    return cached$;
  }

  /**
   * 作废全部在飞查询（US-023 D13）。
   *
   * @remarks
   * 只清并发去重表，**不取消**已有订阅：正在等待的调用方照常收到它们那次的结果，
   * 只是这些流不再被后来者复用。远端数据已变的那一刻，在飞的拉取问的是变更前的
   * 远端状态；让失效后的重跑复用它，重跑就等于没跑。
   *
   * 「不取消」只管到**结果**这一层：陈旧流照常把它那次的答案发给自己的订阅者，
   * 但从此不再写本地缓存（{@link QueryCacheEngine.#isCurrent}）。缓存是共享的，
   * 而那份答案按定义已经过期 —— 让它落地就会把重跑刚写进来的新行盖回旧值，
   * 且错误会一直留到 `syncStaleTime` 到期：重跑那次的 `remember` 是成功的，
   * 窗口内不会再有人去校验一遍。
   *
   * 本地写路径**也要**调用它（RV-053）：早先的实现假定「远端已由本仓储自己写过，
   * 在飞查询问到的就是写后的状态」而跳过了本地写，复验推翻了这项时序假设 ——
   * 在飞的 `findByIds` 可能在写之前就已经发出，响应交付却晚于写确认，装的是旧快照。
   */
  invalidateInflight(): void {
    this.#inflightQueries.clear();
    this.#inflightRemoteErrorHandlers.clear();
    this.#invalidationGeneration++;
  }

  /**
   * 按 ID 查询单个实体
   *
   * @param id - 实体 ID
   * @returns Observable<InstanceType<T> | null>
   *
   * @example
   * ```typescript
   * repo.findById('product-123')
   *   .subscribe();
   * ```
   */
  findById(id: EntityStaticType<T, 'idType'>): Observable<InstanceType<T> | null> {
    // 代次在发第一个请求之前取，与 #executeFindQuery 同一口径：之后到达的作废说明这次拉到的是写之前的快照
    const generation = this.#invalidationGeneration;
    // 构造单 ID 查询
    const idFilter: RuleGroup<InstanceType<T>> = {
      combinator: 'and',
      rules: [{ field: 'id', operator: '=', value: id }]
    };

    // Step 1: 同时获取远程元数据、本地元数据、出站队列占用
    return forkJoin({
      remoteMetadata: this.remoteAdapter.fetchMetadata(this.entityName, idFilter),
      localMetadata: this.localAdapter.getMetadataByIds(this.entityName, [id]),
      pending: defer(() => this.pendingWriteIds())
    }).pipe(
      switchMap(({ remoteMetadata, localMetadata, pending }) => {
        // 队列占着这一行时，本地那一版是权威：远端的答复还没见过它。
        // 读不到本地行（离线删除那一支）就是 null —— 那正是用户看到的状态。
        if (pending.has(String(id))) {
          return this.#readLocalByIds([String(id)]).pipe(map(data => data[0] ?? null));
        }

        // 远程没有该实体
        if (remoteMetadata.length === 0) {
          return of(null);
        }

        const remoteUpdatedAt = remoteMetadata[0].updatedAt;
        const localUpdatedAt = localMetadata.get(id);

        // 本地有且是新鲜的
        // 比时间点不比字符串：两侧格式来自不同后端，字典序会把同一时刻判成过期（见 isRemoteNewer）
        if (localUpdatedAt && !isRemoteNewer(remoteUpdatedAt, localUpdatedAt, `QueryCache: 实体 '${id}' 的`)) {
          return this.#readLocalByIds([id]).pipe(map(data => data[0] ?? null));
        }

        // 需要从远程获取：走 #pull，被作废时拉到的行照常返回、不落本地，免得回退已确认的写
        return this.#pull([id], generation).pipe(map(rows => rows[0] ?? null));
      })
    );
  }

  /**
   * 创建实体
   *
   * 执行远程优先写入策略：
   * 1. 写入远程数据库
   * 2. 远程成功后，将返回数据缓存到本地
   * 3. 返回服务器生成的完整实体（可能包含服务器生成的 id/updatedAt）
   *
   * 同一 id 上更晚发出的写已经落过缓存时，这次的回执照常返回给调用方，但不再落缓存（见 {@link QueryCacheWriteOrder}）。
   *
   * @param data - 要创建的实体数据
   * @returns Observable<InstanceType<T>> - 创建成功的实体
   * @throws 远程写入失败时抛出错误，本地不写入
   *
   * @example
   * ```typescript
   * repo.create({ name: 'New Product', price: 99 })
   *   .subscribe();
   * ```
   */
  create(data: Partial<InstanceType<T>>): Observable<InstanceType<T>> {
    if (!this.remoteAdapter.create) {
      throw new Error(`Remote adapter does not support create operation for ${this.entityName}`);
    }

    // 不带 id 的新建由服务端分配 id：此前不可能有同 id 的写在飞，不参与排序
    const id = (data as Partial<QueryCacheEntity>).id;
    // 远程优先：先写入远程
    const request$ = this.remoteAdapter.create<InstanceType<T>>(this.entityName, data as InstanceType<T>);
    return this.#writeInOrder(id === undefined ? [] : [String(id)], request$, (createdData, claimed, ids) =>
      // 远程成功后，缓存到本地
      claimed.length === ids.length ? this.#upsertReceipt(createdData) : of(createdData)
    );
  }

  /**
   * 更新实体
   *
   * 执行远程优先写入策略：
   * 1. 更新远程数据库
   * 2. 远程成功后，将返回数据缓存到本地（使用服务器返回的最新 updatedAt）
   * 3. 返回更新后的完整实体
   *
   * 同一 id 上更晚发出的写已经落过缓存时，这次的回执照常返回给调用方，但不再落缓存（见 {@link QueryCacheWriteOrder}）。
   *
   * @param id - 实体 ID
   * @param data - 要更新的字段
   * @returns Observable<InstanceType<T>> - 更新成功的实体
   * @throws 远程更新失败时抛出错误，本地不更新
   *
   * @example
   * ```typescript
   * repo.update('product-123', { price: 199 })
   *   .subscribe();
   * ```
   */
  update(id: string, data: Partial<InstanceType<T>>): Observable<InstanceType<T>> {
    if (!this.remoteAdapter.update) {
      throw new Error(`Remote adapter does not support update operation for ${this.entityName}`);
    }

    // 远程优先：先更新远程
    const request$ = this.remoteAdapter.update<InstanceType<T>>(this.entityName, id, data);
    return this.#writeInOrder([id], request$, (updatedData, claimed) =>
      // 远程成功后，缓存到本地
      claimed.length > 0 ? this.#upsertReceipt(updatedData) : of(updatedData)
    );
  }

  /**
   * 删除实体
   *
   * 执行远程优先写入策略：
   * 1. 从远程数据库删除
   * 2. 远程成功后，从本地缓存删除
   *
   * 只清掉仍由这次删除领先的 id：同一 id 上更晚发出的写已经落过缓存的，那一行归那次写管（见 {@link QueryCacheWriteOrder}）。
   *
   * @param ids - 要删除的实体 ID 或 ID 数组
   * @returns Observable<void>
   * @throws 远程删除失败时抛出错误，本地不删除
   *
   * @example
   * ```typescript
   * repo.delete('product-123').subscribe();
   * repo.delete(['p1', 'p2', 'p3']).subscribe();
   * ```
   */
  delete(ids: string | string[]): Observable<void> {
    if (!this.remoteAdapter.delete) {
      throw new Error(`Remote adapter does not support delete operation for ${this.entityName}`);
    }

    const idArray = Array.isArray(ids) ? ids : [ids];

    // 远程优先：先删除远程
    const request$ = this.remoteAdapter.delete(this.entityName, ids);
    return this.#writeInOrder(idArray, request$, (_receipt, claimed) =>
      // 远程成功后，删除本地缓存
      claimed.length > 0 ? this.localAdapter.deleteByIds(this.entityName, claimed) : of(undefined)
    );
  }

  /**
   * 声明这些 id 刚在本地落定了一次不经远端的写（离线写）。
   *
   * @param ids - 本地刚写过的实体 ID
   *
   * @remarks
   * 这次本地写排在此前发出的全部在线写之后：那些写迟到的回执照常交给各自的调用方，但不再落缓存，
   * 否则会盖掉这次本地写 —— 断网改走离线删除之后，先前在飞的更新回执把行写回本地。
   * 之后才发出的在线写不受影响。
   *
   * 生产路径上由 QueryCache 主仓储在每次离线写之前调用；直接使用本类、自行落本地写的调用方同样要调。
   */
  supersedeInflightWrites(ids: readonly string[]): void {
    this.#writeOrder.supersede(ids);
  }

  /**
   * 发一次远端写，回执按发出顺序判定后再交给 `commit` 落缓存。
   *
   * @param ids - 这次写涉及的实体 id
   * @param request$ - 远端写；订阅即视为请求发出
   * @param commit - 回执落缓存；`claimed` 是仍由这次写领先、可以落缓存的 id（`ids` 的子集）
   *
   * @remarks
   * 在**订阅时**登记、而不是调用时：调用方拿到 Observable 不订阅，请求就没有发出，不该占一个序号。
   * `finalize` 覆盖成功、失败与退订三种结局 —— 失败的写从此不再占账，挡不住先发出且成功的那次。
   */
  #writeInOrder<R, C>(
    ids: readonly string[],
    request$: Observable<R>,
    commit: (receipt: R, claimed: string[], ids: readonly string[]) => Observable<C>
  ): Observable<C> {
    return defer(() => {
      const ticket = this.#writeOrder.issue(ids);
      return request$.pipe(
        switchMap(receipt => commit(receipt, this.#writeOrder.claim(ticket), ids)),
        finalize(() => this.#writeOrder.settle(ticket))
      );
    });
  }

  /** 把一次写回执落进本地缓存，并原样交回回执 */
  #upsertReceipt(receipt: InstanceType<T>): Observable<InstanceType<T>> {
    return this.localAdapter.upsertMany(this.entityName, [receipt]).pipe(map(() => receipt));
  }

  /**
   * 登记一次调用方的 `onRemoteError`，返回该指纹当前的完整回调集合。
   *
   * @param fingerprint - {@link QueryCacheEngine.#getQueryFingerprint} 的产物
   * @param handler - 调用方的回调；未提供时只返回/创建集合，不添加任何东西
   *
   * @remarks
   * 集合的生命周期和 `#inflightQueries` 的对应条目一致：{@link QueryCacheEngine.find}
   * 构建管线时创建，`finalize` 里按身份清掉，{@link QueryCacheEngine.invalidateInflight}
   * 作废时整表清空。两张表分开是因为键相同、值的生命周期管理方式不同，合并会让
   * `finalize` 的身份判断失去意义。
   */
  #registerRemoteErrorHandler(
    fingerprint: string,
    handler: ((error: Error) => void) | undefined
  ): Set<(error: Error) => void> {
    let handlers = this.#inflightRemoteErrorHandlers.get(fingerprint);
    if (!handlers) {
      handlers = new Set();
      this.#inflightRemoteErrorHandlers.set(fingerprint, handlers);
    }
    if (handler) {
      handlers.add(handler);
    }
    return handlers;
  }

  /**
   * 执行 SWR (Stale-While-Revalidate) 查询
   *
   * 流程：
   * 1. 获取本地缓存
   * 2. 如果有缓存，立即发射
   * 3. 并行执行远程验证
   * 4. 如果远程数据有变化，再次发射
   */
  #executeSWRQuery(options: QueryCacheFindOptions<T>): Observable<InstanceType<T>[]> {
    // 缓存首发：按查询条件下推读取，读到什么就是本次 `where` 的本地投影。
    //
    // 读失败**不**降级为空缓存：远程校验分支同样要读这一份投影（算孤儿、挑新鲜行），
    // 本地读挂了两条路都走不通，吞掉只会把「缓存坏了」显示成「远端没数据」（US-020 AC#15）。
    const localCache$ = this.#readLocal(options.where);

    // 跟踪是否已发射缓存
    let cacheEmitted = false;
    let cachedFingerprint = '';

    // 远程验证（标准同步流程）
    const remoteSync$ = this.#executeFindQuery(options).pipe(
      filter(data => {
        // 如果没有缓存发射，总是发射远程数据
        if (!cacheEmitted) return true;
        // 如果缓存已发射，只在数据变化时发射
        const newFingerprint = this.#computeDataFingerprint(data);
        return newFingerprint !== cachedFingerprint;
      }),
      catchError((error: unknown) => {
        if (!cacheEmitted) return throwError(() => error);
        // 吞掉是对消费者流的决定；但必须上报，否则调用方无从区分
        // 「远端校验成功」和「远端失败被吞了」（见 onRemoteError）
        options.onRemoteError?.(error instanceof Error ? error : new Error(String(error)));
        return EMPTY;
      })
    );

    // 使用 concat：先发射缓存，再发射远程结果
    return concat(
      localCache$.pipe(
        filter(data => data.length > 0), // 只有有缓存时才发射
        map(data => {
          cacheEmitted = true;
          cachedFingerprint = this.#computeDataFingerprint(data);
          return data;
        })
      ),
      remoteSync$
    );
  }

  /**
   * 读取 `where` 的本地投影。
   *
   * @param where - 查询条件，原样交给本地行仓储下推成 SQL
   * @returns 匹配的实体实例；读失败时上抛
   *
   * @remarks
   * `defer` 而不是直接 `from(promise)`：后者在 Observable 构造时就把查询发出去了，
   * 于是 `offlineFallback` 包出来的那条备用流会在主流程还没失败时抢跑一次本地读。
   */
  #readLocal(where: RuleGroup<InstanceType<T>>): Observable<InstanceType<T>[]> {
    return defer(() => this.localReader.find({ where }));
  }

  /**
   * 按 ID 集合读取本地行。
   *
   * @param ids - 目标 ID；空数组直接返回空结果，不发查询
   *
   * @remarks
   * 走 `id in (...)` 而不是 `findByIds` duck：同一个出口才拿得到实体实例，
   * 也才有 US-021 的 identity cache（同一 id 两次查询是同一个实例）。
   */
  #readLocalByIds(ids: string[]): Observable<InstanceType<T>[]> {
    if (ids.length === 0) {
      return of([]);
    }
    const idFilter = {
      combinator: 'and',
      rules: [{ field: 'id', operator: 'in', value: ids }]
    } as RuleGroup<InstanceType<T>>;
    return this.#readLocal(idFilter);
  }

  /**
   * 计算数据指纹用于变更检测
   *
   * 每条实体先做确定性序列化，再排序生成集合指纹。这样既不依赖返回顺序，
   * 也不会漏掉 id/updatedAt 相同但业务字段或删除标记不同的变化。
   */
  #computeDataFingerprint(data: InstanceType<T>[]): string {
    return JSON.stringify(data.map(entity => deterministicStringify(entity)).sort());
  }

  /**
   * 包装查询以支持离线降级。
   *
   * @param query$ - 主查询流
   * @param where - 查询条件，降级读缓存时沿用
   *
   * @remarks
   * 只有 {@link isNetworkError} 认定的网络故障才降级（US-020 AC#16）：
   * - 网络故障 + 有缓存 → 发缓存
   * - 网络故障 + 无缓存 → {@link NetworkOfflineError}
   * - 其余错误（401、唯一键冲突、字段校验失败……）**原样上抛**
   *
   * 分类写成谓词而不是在这里就地判断，是为了和 US-212 的重试策略共用同一套口径。
   * 拿不准的错误一律算「不是网络错误」：把 401 静默换成陈旧缓存，比让离线查询失败更糟。
   *
   * 适配器已经把错误分类成 {@link NetworkOfflineError} 时不再重复包裹（RV-001）：
   * 二次包裹只会得到 `NetworkOfflineError: NetworkOfflineError: …` 的消息，
   * 且把 `originalError` 指向一个中间层，丢掉真正的起因。
   */
  #wrapWithOfflineFallback(
    query$: Observable<InstanceType<T>[]>,
    where: RuleGroup<InstanceType<T>>
  ): Observable<InstanceType<T>[]> {
    return query$.pipe(
      catchError((error: unknown) => {
        if (!isNetworkError(error)) {
          return throwError(() => error);
        }
        return this.#readLocal(where).pipe(
          switchMap(cachedData => (cachedData.length > 0 ? of(cachedData) : throwError(() => toOfflineError(error))))
        );
      })
    );
  }

  /**
   * 执行一次完整同步并返回该 `where` 的结果集。
   *
   * @remarks
   * 远端元数据与本地投影**并行**取（两者互不依赖），再一次性 diff：
   * 1. `fetchMetadata(where)` —— 远端权威的 id + updatedAt
   * 2. `localReader.find({ where })` —— 本次 `where` 的本地投影（行，非元数据）
   * 3. `diffMetadata` —— 分出 missing / stale / fresh / orphan
   * 4. 删孤儿 → 拉 missing + stale → 落本地 → 与 fresh 行合并
   *
   * 本地这一侧读行而不是读元数据，是因为孤儿只能从「本地投影」里看出来：
   * 只按远端 id 问本地（旧实现的 `getMetadataByIds(remoteIds)`）永远问不出
   * 「本地有、远端没有」的那批，`orphanIds` 结构性恒为空。顺带也省掉一次读 ——
   * fresh 行已经在手上，不必再回本地取一次。
   */
  #executeFindQuery(options: QueryCacheFindOptions<T>): Observable<InstanceType<T>[]> {
    const startTime = Date.now();
    // 代次在发第一个请求之前取：这次同步问到的是**此刻**的远端状态，
    // 之后到达的失效上报意味着这份答案按定义已经过期，不该再落共享缓存
    const generation = this.#invalidationGeneration;

    return forkJoin({
      remoteMetadata: this.remoteAdapter.fetchMetadata(this.entityName, options.where),
      localRows: this.#readLocal(options.where)
    }).pipe(
      switchMap(({ remoteMetadata, localRows }) =>
        this.#reconcile(options, remoteMetadata, localRows, startTime, generation)
      )
    );
  }

  /**
   * 本次同步是否仍属于当前代次。
   *
   * @param generation - 同步开始前取到的 {@link QueryCacheEngine.#invalidationGeneration}
   *
   * @remarks
   * 判在**每次写之前**而不是同步开头：`findByIds` 还在飞的那段时间正是失效最可能落进来的
   * 窗口，早判等于没判。判读不判写同样是有意的 —— 读一次陈旧数据只影响发起方自己，
   * 写一次陈旧数据影响之后每一个读缓存的人。
   */
  #isCurrent(generation: number): boolean {
    return this.#invalidationGeneration === generation;
  }

  /**
   * 按 diff 结果执行同步动作并汇总结果。
   *
   * @param options - 原始查询选项，取 `onSyncStats`
   * @param remoteMetadata - 远端元数据
   * @param localRows - 本次 `where` 的本地投影
   * @param startTime - 同步起始时刻，用于 `durationMs`
   * @param generation - 同步开始前的作废代次，两个写动作各自据此判是否还该落地
   *
   * @remarks
   * 「远端权威」这条判据只对**远端投影**成立。还压在出站队列里的行远端根本没见过，
   * 它的沉默不是权威答复，只是没收到 —— 所以先问一次队列，把它占着的行整个摘出去
   * （{@link planReconcile}）。摘不出来就上抛，一个字节都不写：读不到队列时任何一次
   * 删或盖都是赌，赌输了是用户数据。
   *
   * 队列在写之前问、不在 `fetchMetadata` 之前问：远端往返这段时间正是离线写最可能落进来
   * 的窗口，早问等于没问。判据与 {@link QueryCacheEngine.#isCurrent} 同理。
   *
   * 残余竞态：问完队列到 `deleteByIds` 落地之间仍有一段异步窗口，那期间新排进队列的写
   * 会被本轮当成孤儿。收窄它需要把「读队列 + 写缓存」放进同一个本地事务，那是本地适配器
   * 层的能力，不在本类的问题域内。
   */
  #reconcile(
    options: QueryCacheFindOptions<T>,
    remoteMetadata: QueryCacheEntityMetadata[],
    localRows: InstanceType<T>[],
    startTime: number,
    generation: number
  ): Observable<InstanceType<T>[]> {
    const localMetadata = new Map(localRows.map(entity => [rowId(entity), rowUpdatedAt(entity)]));
    const diff = diffMetadata(remoteMetadata, localMetadata);

    return defer(() => this.pendingWriteIds()).pipe(
      switchMap(pending => {
        const plan = planReconcile(diff, localRows, pending);
        return this.#applyPlan(options, plan, diff, remoteMetadata.length, startTime, generation);
      })
    );
  }

  /**
   * 执行一份 reconcile 计划：删孤儿 → 拉缺失/陈旧 → 合并结果并报统计。
   *
   * @param options - 原始查询选项，取 `onSyncStats`
   * @param plan - {@link planReconcile} 摘完出站队列占用之后的动作
   * @param diff - 原始 diff，只用来取 `freshCount`
   * @param remoteCount - 远端元数据条数
   * @param startTime - 同步起始时刻，用于 `durationMs`
   * @param generation - 同步开始前的作废代次
   *
   * @remarks
   * `missingCount` / `staleCount` / `orphanCount` 报的是**真的执行了**的动作数，
   * 不是 diff 的原始分类：报原始分类会让 `pulledCount` 对不上，用户读成「拉丢了几行」。
   * 被跳过的那些单独进 `heldCount`。
   */
  #applyPlan(
    options: QueryCacheFindOptions<T>,
    plan: ReconcilePlan<InstanceType<T>>,
    diff: DiffResult,
    remoteCount: number,
    startTime: number,
    generation: number
  ): Observable<InstanceType<T>[]> {
    const missing = new Set(diff.missingIds);
    const missingCount = plan.pullIds.filter(id => missing.has(id)).length;

    return this.#evictOrphans(plan.orphanIds, generation).pipe(
      switchMap(() => this.#pull(plan.pullIds, generation)),
      map(pulledRows => {
        this.#reportSyncStats(options.onSyncStats, {
          remoteCount,
          missingCount,
          staleCount: plan.pullIds.length - missingCount,
          freshCount: diff.freshIds.length,
          orphanCount: plan.orphanIds.length,
          heldCount: plan.heldCount,
          pulledCount: pulledRows.length,
          durationMs: Date.now() - startTime
        });
        return [...plan.keptRows, ...pulledRows];
      })
    );
  }

  /**
   * 删除本次 `where` 投影里远端已不再返回的行（US-020 AC#11 / AC#12）。
   *
   * @param ids - 孤儿 ID；为空时不发删除
   * @param generation - 同步开始前的作废代次；已被作废时一行都不删
   *
   * @remarks
   * 删的是缓存行，不产生 changelog —— QueryCache 的本地库是远端的投影，
   * 不是待推送的本地变更（US-020 AC#20）。
   *
   * 孤儿集算自本次 `where` 的**旧**快照。远端把某行删掉又重新建出来时，重跑会把新行写回本地，
   * 而这份旧快照仍把它当孤儿 —— 陈旧的删除紧跟其后，刚写回的行又没了。
   */
  #evictOrphans(ids: string[], generation: number): Observable<void> {
    if (ids.length === 0) {
      return of(undefined);
    }
    return defer(() =>
      this.#isCurrent(generation) ? this.localAdapter.deleteByIds(this.entityName, ids) : of(undefined)
    );
  }

  /**
   * 从远端拉取缺失/过期的行并落本地缓存。
   *
   * @param ids - 待拉取 ID；为空时不发请求
   * @param generation - 同步开始前的作废代次；已被作废时拉到的行照常返回，但不落本地
   * @returns 实际拉到的行
   *
   * @remarks
   * 这里是失效竞态唯一真正会写坏数据的地方：`findByIds` 已经发出去、远端随后变更，
   * 这一次的响应体反映的是变更前的状态。判据放在响应回来之后 —— 请求发出时还没被作废，
   * 不代表落地时还没有。
   */
  #pull(ids: string[], generation: number): Observable<InstanceType<T>[]> {
    if (ids.length === 0) {
      return of([]);
    }
    return this.remoteAdapter
      .findByIds<InstanceType<T>>(this.entityName, ids)
      .pipe(
        switchMap(pulledRows =>
          pulledRows.length === 0 || !this.#isCurrent(generation) ?
            of(pulledRows)
          : this.localAdapter.upsertMany(this.entityName, pulledRows).pipe(map(() => pulledRows))
        )
      );
  }

  /**
   * 报告同步统计信息
   */
  #reportSyncStats(callback: ((stats: SyncStats) => void) | undefined, stats: SyncStats): void {
    if (callback) {
      callback(stats);
    }
  }

  /**
   * 生成查询指纹（用于并发去重）
   *
   * @param options - 查询选项
   * @returns 查询指纹字符串
   *
   * @remarks
   * 指纹覆盖 `where` **加上两个模式开关**：三者决定的是不同的结果流形状
   * （SWR 会先发一次缓存，offlineFallback 会把网络错误换成缓存），只按 `where` 去重
   * 会让要 SWR 的调用拿到标准模式那条流，模式参数形同虚设（US-020 AC#13）。
   *
   * `onSyncStats` 不进指纹：函数没有可靠的值身份，`deterministicStringify` 明确拒绝函数值。
   * 归一化成布尔而不是原样带上，是为了让 `undefined` 与显式 `false` 命中同一个 key。
   */
  #getQueryFingerprint(options: QueryCacheFindOptions<T>): string {
    // 与 QueryCacheSyncMemo 共用同一把尺（US-020 D13）：并发去重与「刚同步过」的记忆
    // 一旦各算各的，同一个 `where` 会在两处得到不同的 key，行为无从对齐。
    return queryCacheFingerprint(options);
  }
}
