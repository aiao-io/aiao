import {
  AiaoRx,
  AiaoRxMigration,
  AiaoRxPluginBase,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  getEntityMetadata,
  PEER_LEFT_EVENT,
  WorktreeTableSet,
  type EntityLocalCreatedEvent,
  type EntityLocalRemovedEvent,
  type EntityLocalUpdatedEvent,
  type EntityMetadata,
  type IAiaoRxPlugin,
  type IRepository,
  type Plugin,
  type TransactionExecutor,
  type WorktreeTableSetHooks
} from '@aiao/rx';
import type { LifecycleScope } from '@aiao/utils';
import { isObservable, skip, type Observable } from 'rxjs';

import type { FtsField } from '@aiao/rx-adapter-sqlite-core';
import { resolveSearchBackend } from './backend/backend-registry.js';
import type { SearchBackend } from './backend/search-backend.js';
import { aggregateResults, type CollectionPartial } from './core/aggregator.js';
import { extractFtsPlanFromMetadata, type FtsInstallPlan } from './core/fts5-installer.js';
import type { MigrationRecordStore, RuntimeSqlExecutor } from './core/fts5-runtime.js';
import { assertSearchNumericOptions } from './core/options-guard.js';
import type { RawFtsRow } from './core/result-mapper.js';
import { assertSearchableSchemaValid } from './core/schema-validator.js';
import { resolveSearchScope } from './core/scope-resolver.js';
import type { SearchEngine } from './core/search-engine.js';
import { createSearchHandle, type PerformSearch, type SearchPage } from './core/search-handle.js';
import {
  SearchError,
  type SearchHandle,
  type SearchOptions,
  type SearchPluginOptions,
  type SearchResult
} from './types.js';

type EntityChangeEvent = EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent;

/** 触发已注册 handle 静默重查的三路本地实体事件。 */
const ENTITY_EVENT_TYPES = [ENTITY_LOCAL_CREATE_EVENT, ENTITY_LOCAL_UPDATE_EVENT, ENTITY_LOCAL_REMOVE_EVENT] as const;

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_SNIPPET_LENGTH = 120;
/**
 * 首次 `loadMore()` 时一次性抓取的结果池大小（页数）。
 *
 * @remarks
 * page 0 仍只抓 `pageSize + 1`，**不翻页的用户零额外成本**；一旦真的翻页，
 * 就一次性把初始池抓满并缓存，池内后续页直接切片；触达边界时才扩容重取，
 * 避免原来每页重取全量的累计 O(N²·pageSize) 传输，同时保证深翻页不会被静默截断。
 */
const LOAD_MORE_POOL_PAGES = 10;

/** 把 `rawQuery` 返回的 columns/rows 形式转换为列名 → 值 的对象数组。 */
const mapRowsToFtsRows = (raw: { columns: readonly string[]; rows: readonly unknown[][] }): RawFtsRow[] => {
  const cols = raw.columns;
  const colCount = cols.length;
  const rowCount = raw.rows.length;
  const out = new Array<RawFtsRow>(rowCount);
  for (let i = 0; i < rowCount; i++) {
    const row = raw.rows[i];
    const obj: Record<string, unknown> = {};
    for (let j = 0; j < colCount; j++) obj[cols[j]] = row[j];
    out[i] = obj as unknown as RawFtsRow;
  }
  return out;
};

/** 单个 searchable entity 绑到一套表上之后的运行时索引项。 */
interface SearchableEntry {
  readonly entity: string;
  readonly table: string;
  /** SQLite 物理表名（`<namespace>$<table>`，可写检出位的影子表再带 `$<后缀>`） */
  readonly sqlTable: string;
  /** PostgreSQL schema 名（主表集 = `namespace`，影子表 `<namespace>$<后缀>`）；两套后端各取所需，见 `PgTableRef` */
  readonly schema: string | undefined;
  readonly primaryKey: string;
  /** FTS 列名，按 entity metadata 顺序 */
  readonly fields: readonly string[];
  readonly fieldSpecs: readonly FtsField[];
}

/** 单个 searchable entity 的安装计划，连同它的元数据（改绑到别的表集要用）。 */
interface SearchablePlan {
  readonly metadata: EntityMetadata;
  readonly plan: FtsInstallPlan;
}

/** 绑好的计划 → 查询用的索引项 */
const searchableEntryOf = ({ metadata, plan }: SearchablePlan): SearchableEntry => ({
  entity: metadata.name,
  table: plan.tableName,
  sqlTable: plan.sqlTableName ?? plan.tableName,
  schema: plan.schema,
  primaryKey: plan.primaryKey,
  fields: plan.fields.map(f => f.name),
  fieldSpecs: plan.fields
});

/** 注册到插件的活动 handle，使 entity 事件可精确派发。 */
interface HandleRegistration {
  readonly scope: ReadonlySet<string>;
  readonly onChange: () => void;
}

/**
 * {@link AiaoRxPluginSearch.ready} 背后的一格 deferred，一个连接纪元一格。
 *
 * @remarks
 * `resolve` / `reject` 幂等：迟到的旧纪元结算不会覆盖已经落定的结果。
 */
interface ReadyDeferred {
  readonly promise: Promise<void>;
  /** 已经 resolve 或 reject 过。`install()` 靠它判断该续用还是换新一格。 */
  readonly settled: boolean;
  reject(error: unknown): void;
  resolve(): void;
}

/**
 * 建一格 `ready`。
 *
 * @remarks
 * 建出来就先挂一次空 `.catch()`：`ready` 是**可选**的等待点（安装失败另有 `connect()`
 * 这条出口），没人 await 它时 reject 会变成 `unhandledrejection` 打到全局。
 * 这个 catch 只负责标记「已处理」，返回的仍是原 promise，消费方 await 照样拿到 reject。
 */
const createReadyDeferred = (): ReadyDeferred => {
  let settled = false;
  let resolveFn!: () => void;
  let rejectFn!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  void promise.catch(() => undefined);
  return {
    promise,
    get settled() {
      return settled;
    },
    reject: (error: unknown) => {
      if (settled) return;
      settled = true;
      rejectFn(error);
    },
    resolve: () => {
      if (settled) return;
      settled = true;
      resolveFn();
    }
  };
};

/** 纪元被释放时给未结算的 `ready` 的终局错误。 */
const destroyedError = (): SearchError =>
  new SearchError(
    '[rx-plugin-search] plugin is destroyed — the connection epoch that installed it was released; await db.connect() again'
  );

/**
 * `@aiao/rx-plugin-search` 主类。
 *
 * 职责：
 *  - `createRxDatabase` 阶段校验 adapter（fail-fast）
 *  - `install()` 阶段安装 FTS5 + backfill + 缓存 searchable 索引（时机由宿主按
 *    {@link AiaoRxPluginSearch.inject} 决定，插件自己不等依赖）
 *  - 在 {@link AiaoRx} 上挂载 `search` / `searchCollection` 入口
 *  - 订阅 `ENTITY_LOCAL_CREATE/UPDATE/REMOVE_EVENT` 向注册的 handle 派发静默重查
 *  - 可写检出位的影子表各有一份全文索引（US-314 B2.5）：建表集时在同一笔事务里建，挂上一套还没有的表时补建；
 *    查询按本实例挂着的那套表解析表名，换挂之后已注册的 handle 重查
 *
 * @public
 */
export class AiaoRxPluginSearch extends AiaoRxPluginBase implements IAiaoRxPlugin {
  #installFailure?: { readonly error: unknown };
  #readyDeferred: ReadyDeferred = createReadyDeferred();
  /**
   * 本纪元的安装作用域；`undefined` 表示当前没有装着的纪元。
   *
   * @remarks
   * 它同时是纪元身份与纪元状态：`scope.state` 三态由宿主维护，插件不再自己记一个
   * 单调递增的号。迟到的旧纪元靠 `this.#scope !== scope` 认出自己已经过期。
   */
  #scope?: LifecycleScope;
  /** 表名 → 安装计划（主表集的物理名，绑到别的表集见 `#bindPlans`）。`install()` 填充。 */
  readonly #searchPlans = new Map<string, SearchablePlan>();
  /**
   * 表集后缀（主表集 `null`）→ 那套表上的可搜索条目。
   *
   * @remarks
   * 主表集那份由 `#runInstall` 放进来；可写检出位的那份在头一次查询时绑定，缺全文索引先补建（见 `#entriesOf`）。
   */
  readonly #tableSetEntries = new Map<string | null, Promise<ReadonlyMap<string, SearchableEntry>>>();
  /** 实体名 → 表名，用于 entity 事件 → scope 过滤 */
  readonly #entityNameToTable = new Map<string, string>();
  /** 活动 handle 列表，entity 事件派发时遍历。 */
  readonly #handleRegistrations = new Set<HandleRegistration>();

  /** 活动 handle 的静默重读入口：别的标签页离开时逐个叫 */
  readonly #handleRereads = new Set<() => void>();
  #engine?: SearchEngine;
  /**
   * 当前 adapter 解析出的搜索后端。
   *
   * 在构造期就定下来，而不是等到 `install()`：`isSearchableQuery` 与结果池缓存键都要
   * 调 `backend.compile`，二者在 `install()` 完成之前就可能被调用。
   * 后端只依赖 adapter 名，重连不会换后端，因此一次解析可以跨纪元复用。
   */
  readonly #backend: SearchBackend;

  /**
   * 本地适配器就绪之后才安装。
   *
   * @remarks
   * 声明之前这段等待写在插件自己身上：`#runInstall()` 先 `rx.connect(localAdapterName)`
   * 再 `firstValueFrom(adapterConnected$)`，而 `AiaoRx.connect()` 又在等插件安装完成——
   * 两边互等，只靠「`adapterConnected$` 必须早于插件安装置位」这条时序约定绕开死锁。
   * 交给宿主之后，`install()` 被调用即代表引导链（迁移、建表、索引）已经跑完，
   * 直接 {@link AiaoRx.localAdapterSync} 取实例即可。
   */
  readonly inject = ['adapter:local'] as const;
  /**
   * 拆卸完全交给作用域。
   *
   * @remarks
   * 原来的 `SearchPluginPhase` 状态机已经没有了：`installing` / `failed` 由宿主调度器
   * 记账，`destroyed` 由 `scope.state` 表达。缓存复位从 `destroy()` 挪进作用域的一条
   * 撤销条目（`search:state`），于是「先释放作用域、再补一次 `destroy()`」的两步拆卸
   * 收敛成一步。
   */
  readonly lifecycle = 'scoped' as const;
  readonly name: Uncapitalize<string> = 'search';
  /** 插件级默认项（页大小、防抖、snippet、排除 collection） */
  readonly options: SearchPluginOptions;
  /**
   * 对可写检出位那套表的贡献（US-314 B2.5 / B2.6）。
   *
   * @remarks
   * `created`：表刚建好，在建它的那笔事务里给成员表建全文索引并回填。抛错整笔回滚，检出位连同索引要么都建好、要么一处不留。
   * 没装上（作用域不在、或安装失败）时不建：那时本来就搜不了，之后挂上这套表、头一次搜的时候补建。
   *
   * `fingerprint`：后端与成员上每个安装计划的签名（字段与分词版本），并进检出位的指纹——变了，检出位挂上时整套重建、
   * 索引跟着重建。按 `install()` 时读出的计划算，与安装成没成无关：装失败时缺的索引由头一次搜补建。
   */
  readonly worktreeTableSet: WorktreeTableSetHooks = {
    created: async (executor, tableSet) => {
      if (this.#scope?.state !== 'active' || this.#installFailure) return;
      await this.#installMembers(executor, tableSet, await this.#bindPlans(tableSet));
    },
    fingerprint: tableSet =>
      JSON.stringify([
        this.#backend.id,
        [...this.#searchPlans.values()]
          .filter(({ metadata }) => tableSet.has(metadata))
          .map(({ metadata, plan }) => `${metadata.namespace}.${metadata.name}:${plan.signature}`)
          .sort()
      ])
  };

  /**
   * 当 FTS5 安装完成时 resolve；若失败则 reject，便于宿主应用在关键路径等待并处理
   * {@link SearchSchemaMismatchError} 等致命错误。插件不擅自记录日志；宿主通过显式
   * `await` 此 promise 决定错误展示与遥测策略。
   *
   * @remarks
   * 一个连接纪元一格 deferred，各态如下：
   *
   * | 时机                          | `ready`                       |
   * | ----------------------------- | ----------------------------- |
   * | `connect()` 之前 / 依赖未就绪 | **pending**                   |
   * | 安装中                        | pending                       |
   * | 安装成功                      | resolve                       |
   * | 安装失败                      | reject（原始安装错误）        |
   * | 作用域被释放（断连 / 回滚）   | reject（`destroyed`）         |
   *
   * 「未安装先 reject」的老口径被 pending 取代是有意的：依赖调度落地之后，
   * 「还没轮到装」与「装不起来」不再是同一件事，前者只是还没到时候。老口径下
   * `await connect()` 与 `await ready` 之间存在一个竞态窗口——`connect()` 在飞时
   * `ready` 已经 reject，调用方拿到的错误与真实原因无关。
   *
   * 返回的 promise 逐纪元更换。跨断连持有同一个引用读到的是**那一纪元**的结果，
   * 重连之后要重新读一次 `ready`。
   */
  public get ready(): Promise<void> {
    return this.#readyDeferred.promise;
  }

  constructor(rx: AiaoRx, options?: SearchPluginOptions) {
    // 插件级默认值在这里挡一次：非法值往下传会直接进 SQL 的 LIMIT / snippet 长度（SRCH-006）
    assertSearchNumericOptions('aiaoRxPluginSearch options', options);
    super(rx);
    this.options = options ?? {};
    // Fail-fast：在 createRxDatabase 阶段即把 adapter 解析成后端；
    // 解析不出来直接 throw，不挂载 `.search`，不返回降级 handle
    this.#backend = resolveSearchBackend(rx?.config?.sync?.local?.adapter);
  }

  install(scope: LifecycleScope): Promise<void> {
    this.#installFailure = undefined;
    // 上一纪元结算过就换新一格；还 pending（首次安装，或依赖迟迟不就绪）则续用同一格，
    // 这样 `connect()` 之前就拿到 `ready` 引用的调用方不必重新读一次
    if (this.#readyDeferred.settled) this.#readyDeferred = createReadyDeferred();
    const deferred = this.#readyDeferred;
    // 先于任何 `acquire()`：非法的 `searchable` 声明在这里同步抛出，作用域一条登记都不留。
    // 同步抛出绕开了下面那条 `.then` 的失败分支，`ready` 于是没人结算——而作用域里一条
    // 登记都没有，宿主释放它时也补不上（`#teardown` 从来没挂上去）。不显式结算的话
    // `await ready` 会永久挂起，调用方看不出与「还没轮到装」的区别。
    //
    // 不走 `#failInstall`：那条路按 `#scope` 身份守卫，而此刻 `#scope` 还没换成本次的
    // 作用域，状态改写会被守卫整段跳过。这里要落地的恰好只有两件事——归因与结算。
    // `#primeSearchEntries` 开头就清空了三张表且抛点在填充之前，没有半成品需要回收。
    try {
      this.#primeSearchEntries();
    } catch (error) {
      this.#installFailure = { error };
      deferred.reject(error);
      throw error;
    }
    this.#scope = scope;
    // 复位条目最先登记 ⇒ 逆序释放时最后执行：排在它前面的撤销条目（entity 监听）
    // 跑的时候读到的仍是本纪元完整的缓存
    scope.acquire(() => () => this.#teardown(scope), 'search:state');
    // entity 事件通道在同步阶段就挂载：保证用户在 `await ready` 之前调用 `db.search()`
    // 也能立即接到数据变更（避免 install 失败 / 慢 install 期间 silent miss）。
    // 解绑不再由本插件记账——安装失败时宿主会释放 scope，正常拆卸时同样如此。
    this.#bindEntityEvents(scope);
    this.#bindWorktreeTableSetMounts(scope);
    return this.#runInstall(scope).then(
      () => deferred.resolve(),
      (error: unknown) => {
        this.#failInstall(scope, deferred, error);
        throw error;
      }
    );
  }

  /**
   * 跨 collection 聚合搜索入口。
   *
   * `query` 可以是字符串（一次性查询）或 `Observable<string>`（对接输入流，自带防抖）。
   * `SearchOptions.collections` 用于进一步收窄范围（接受实体名或表名）；
   * 包含未知名称或与插件级 `excludedCollections` 求交后为空时抛错（fail-fast）。
   *
   * @throws 插件未安装（`db.connect()` 之前）或作用域已释放时抛错——与
   * {@link searchCollection} 对称。**不会**降级成空结果句柄，见 `#assertInstalled`。
   * @throws `install()` 失败时抛出原始安装错误。
   * @public
   */
  search(query: string | Observable<string>, options?: SearchOptions): SearchHandle {
    this.#throwInstallFailure();
    this.#assertInstalled();
    const candidates = [...this.#searchPlans.keys()];
    // 与 searchCollection 对称：实体名先归一化为表名，再参与 scope 解析
    const requested = options?.collections?.map(c => this.#entityNameToTable.get(c) ?? c);
    const scope = resolveSearchScope({
      candidates,
      excludedCollections: this.options.excludedCollections,
      requested
    });
    return this.#createAggregateHandle(scope, query, options);
  }

  /**
   * 限定单个 collection（按实体名或表名）的搜索入口。
   *
   * 若给定 collection 未被索引（无 `searchable` 字段）或被 `excludedCollections` 排除，抛错；
   * 宿主应在调用前通过 {@link AiaoRxPluginSearch.ready} 确认安装完成。
   *
   * @throws 插件未安装（`db.connect()` 之前）或作用域已释放时抛错——与 {@link search} 对称。
   * 该守卫先于「不可搜索」判断，避免把「插件没装」误报成「这个 collection 不可搜索」。
   * @throws `install()` 失败时抛出原始安装错误。
   * @public
   */
  searchCollection(collection: string, query: string | Observable<string>, options?: SearchOptions): SearchHandle {
    this.#throwInstallFailure();
    this.#assertInstalled();
    const table = this.#entityNameToTable.get(collection) ?? collection;
    const excl = this.options.excludedCollections;
    if (excl?.length && (excl.includes(table) || excl.includes(collection))) {
      throw new Error(`[rx-plugin-search] collection "${collection}" is excluded via excludedCollections option`);
    }
    if (!this.#searchPlans.has(table)) {
      throw new Error(
        `[rx-plugin-search] collection "${collection}" is not searchable — no entity registered with this name, or none of its properties declare \`searchable: true\``
      );
    }
    return this.#createAggregateHandle([table], query, options);
  }

  /**
   * 直接以注入 `performSearch` 的方式创建 {@link SearchHandle}。
   *
   * 供框架绑定层与集成测试使用（便于 mock 执行器）；生产路径请使用 {@link search} /
   * {@link searchCollection}。
   *
   * @param performSearch - 真实查询执行函数；入参是归一化后的查询词与页号
   * @param options - 单次调用级覆盖（debounce / initialQuery）
   * @public
   */
  createHandle(performSearch: PerformSearch, options?: SearchOptions): SearchHandle {
    assertSearchNumericOptions('SearchOptions', options);
    return createSearchHandle({
      performSearch,
      debounceMs: options?.debounce ?? this.options.debounce ?? 300,
      initialQuery: options?.initialQuery
    });
  }

  #createAggregateHandle(
    scope: readonly string[],
    query: string | Observable<string>,
    options?: SearchOptions
  ): SearchHandle {
    assertSearchNumericOptions('SearchOptions', options);
    const pageSize = options?.pageSize ?? this.options.pageSize ?? DEFAULT_PAGE_SIZE;
    const snippetLength = options?.snippetLength ?? this.options.snippetLength ?? DEFAULT_SNIPPET_LENGTH;
    const debounceMs = options?.debounce ?? this.options.debounce;
    const initialQuery = typeof query === 'string' ? (options?.initialQuery ?? query) : options?.initialQuery;

    const performSearch = this.#buildPerformSearch(scope, pageSize, snippetLength);
    const scopeSet = new Set(scope);
    const inner = createSearchHandle({
      performSearch,
      isSearchableQuery: candidate => this.#backend.compile(candidate) !== null,
      debounceMs,
      initialQuery,
      querySource: isObservable(query) ? query : undefined,
      subscribeDataChanges: onChange => {
        const reg: HandleRegistration = { scope: scopeSet, onChange };
        this.#handleRegistrations.add(reg);
        return () => {
          this.#handleRegistrations.delete(reg);
        };
      },
      subscribeRereads: onReread => {
        this.#handleRereads.add(onReread);
        return () => {
          this.#handleRereads.delete(onReread);
        };
      }
    });

    return inner;
  }

  /** 组装 {@link PerformSearch}：query → compile → 挂着那套表上的 entries → per-collection engine → aggregate → slice */
  #buildPerformSearch(scope: readonly string[], pageSize: number, snippetLength: number): PerformSearch {
    // 惰性结果池：首次 loadMore 抓满一次后缓存，后续页切片，不再每页重取全量。
    // 池按表集记：换挂之后同一个查询词查的是另一套表，旧池里的行一行都不能用
    let pool: {
      tableSet: string | null;
      match: string;
      results: readonly SearchResult[];
      hasMore: boolean;
    } | null = null;
    return async (query: string, page: number, signal?: AbortSignal): Promise<SearchPage> => {
      signal?.throwIfAborted();
      const compiled = this.#backend.compile(query);
      if (!compiled || scope.length === 0) {
        return { results: [], hasMore: false };
      }
      const engine = this.#engine;
      if (!engine) {
        throw new Error(
          '[rx-plugin-search] search engine is not ready. await `(db.plugins.get("search") as AiaoRxPluginSearch).ready` before issuing queries.'
        );
      }
      // 每次查询都按本实例此刻挂着的那套表解析表名（US-314 B2.5）：换挂之后，同一个 handle 查的就是新那套表
      const tableSet = this.rx.worktreeTableSet;
      const entries = await this.#entriesOf(tableSet);
      signal?.throwIfAborted();
      const scopedEntries = scope.map(table => entries.get(table)).filter((e): e is SearchableEntry => !!e);
      const offset = page * pageSize;
      // page 0 永远重取：数据变更走的正是 page 0 重查这条路，缓存必须让位于新鲜度
      const cached = page > 0 && pool?.match === compiled.match && pool.tableSet === tableSet.suffix ? pool : null;
      if (cached) {
        if (!cached.hasMore || offset + pageSize < cached.results.length) {
          return {
            results: cached.results.slice(offset, offset + pageSize),
            hasMore: cached.hasMore || cached.results.length > offset + pageSize
          };
        }
      }

      // page 0 只抓一页多一条；首次翻页抓十页，后续触达池边界时指数扩容。
      const poolCap =
        page === 0 ? pageSize
        : cached ? Math.max(cached.results.length * 2, offset + pageSize)
        : pageSize * LOAD_MORE_POOL_PAGES;

      // 每个 collection 都多抓 1 条：单 collection 场景下 hasMore 完全依赖这一条溢出，
      // 不能只靠跨 collection 合并凑数（否则单表分页 hasMore 恒为 false）。
      const parts: CollectionPartial[] = await Promise.all(
        scopedEntries.map(async entry => ({
          collection: entry.table,
          results: await engine.search({
            table: entry.table,
            sqlTable: entry.sqlTable,
            schema: entry.schema,
            entity: entry.entity,
            primaryKey: entry.primaryKey,
            fields: entry.fields,
            fieldSpecs: entry.fieldSpecs,
            compiled,
            pageSize: poolCap + 1,
            offset: 0,
            snippetLength
          })
        }))
      );
      signal?.throwIfAborted();
      const fetched = aggregateResults(parts, { pageSize: poolCap + 1 });
      const poolHasMore = page > 0 && fetched.length === poolCap + 1;
      // page 0 的池只有一页，缓存它没有意义；只有翻页抓来的整池才值得留
      pool =
        page === 0 ? null : (
          { tableSet: tableSet.suffix, match: compiled.match, results: fetched, hasMore: poolHasMore }
        );
      return {
        results: fetched.slice(offset, offset + pageSize),
        hasMore: poolHasMore || fetched.length > offset + pageSize
      };
    };
  }

  /**
   * 真实安装流程。
   *
   * @param scope - 本轮安装的作用域，同时充当纪元身份
   *
   * @remarks
   * 这里**不再**等任何东西。`inject: ['adapter:local']` 之后，被调用即代表本地适配器
   * 的引导链已经跑完；原来的 `connect()` 自触发 + `adapterConnected$` + `localAdapter$`
   * 三段等待整体交给了宿主调度器。
   *
   * `localAdapterSync` 而不是 `localAdapter$`：后者按名字重新解析，可能给回**另一个**
   * 实例（重连之后工厂会新建一个），而调度器的纪元绑的是当下这一个。
   */
  async #runInstall(scope: LifecycleScope): Promise<void> {
    const adapter = this.rx.localAdapterSync;
    if (!adapter.rawQuery) {
      throw new Error(
        '[rx-plugin-search] active adapter does not implement rawQuery; search requires a SQLite-compatible adapter'
      );
    }
    const rawQuery = adapter.rawQuery.bind(adapter);
    // 防御性复制 params：部分 adapter 实现可能在内部修改入参数组，避免与上游共享引用
    const callRaw = (sql: string, params?: readonly unknown[]) => rawQuery(sql, params ? [...params] : undefined);

    // FTS DDL / 迁移仓必须走 bootstrapTransaction：此时适配器已就绪，
    // 但 AiaoRx.connect() 还卡在 #await_plugin_installs。adapter.rawQuery / repo.find
    // 都会 ready() → 再等 connect()，等于等自己。
    //
    // 第二个参数 false 关掉事务日志：这里全是 DDL 和迁移水位线，不是用户变更。
    // 开着的话每个事务都会白白读一次分支号、重建一遍所有受日志实体的触发器。
    //
    // 每个实体**各自**一个事务，不合并成一个大事务：合并后任意一个实体撞上
    // AiaoRxMigrationClaimConflictError（另一个 tab 正在装同一张表），会把已经装好的
    // 其它实体一起回滚。逐个提交时冲突只影响它自己。
    const adapterName = this.rx.config?.sync?.local?.adapter ?? 'unknown';
    // 判定的第二层只跑一次，且**搭在第一个实体的事务里**，不另开一个：构造期按 adapter
    // 名字解析出的后端只回答了「属于哪个引擎家族」，回答不了「这个 SQLite 构建到底编没编进
    // FTS5」「这个 PGlite 构建裁没裁掉文本搜索配置」。探测必须早于第一条 DDL——否则缺能力
    // 时报出来的是一句无从追溯的 SQL 错，而不是带原因的 SearchBackendCapabilityError。
    let capabilitiesAsserted = false;
    // 主表集的计划也经后端绑一次：物理位置只从适配器的表名解析器出（pg-tsvector 的 schema 尤其如此，US-314 B2.5）
    const mainPlans = await this.#bindPlans(WorktreeTableSet.MAIN);
    for (const { plan } of mainPlans) {
      // 每一轮之前都验纪元。**不能**只在循环之后验一次：那种写法的理由是「DDL 全打在捕获的
      // 那个适配器上，纪元换了它自己会失败」，而这个理由只在旧纪元握着的是一条**死**连接时
      // 才成立。宿主的重连是「先释放旧作用域、再以新实例重装」，两轮之间连接一直活着，
      // 于是同一批 FTS DDL 会在活库上原样重跑一遍。
      //
      // 中途收手不留半成品：`installFtsForEntity` 幂等，剩下的 plan 由新纪元那一轮从头装完。
      if (scope.state !== 'active') return;
      await adapter.bootstrapTransaction(async tx => {
        const executor: RuntimeSqlExecutor = {
          rawQuery: (sql, params?) => tx.query(sql, params ? [...params] : undefined)
        };
        if (!capabilitiesAsserted) {
          await this.#backend.assertCapabilities(executor, adapterName);
          capabilitiesAsserted = true;
        }
        await this.#backend.install(plan, executor, this.#createMigrationStore(tx.getRepository(AiaoRxMigration)));
      }, false);
    }

    // 末轮 DDL 之后仍要再验一次：`callRaw` 闭包绑死了本轮的适配器，
    // 而 `#refreshRegisteredHandles()` 唤醒的却是新纪元的 handle。
    if (scope.state !== 'active') return;

    this.#tableSetEntries.set(
      WorktreeTableSet.MAIN.suffix,
      Promise.resolve(new Map(mainPlans.map(bound => [bound.plan.tableName, searchableEntryOf(bound)])))
    );
    this.#engine = this.#backend.createEngine(async (sql, params) => mapRowsToFtsRows(await callRaw(sql, params)));

    // entity 事件通道已在 install() 同步阶段绑定；FTS 落库后唤醒已注册 handle 重新查询
    this.#refreshRegisteredHandles();
  }

  /**
   * 按当前 `config.entities` 重扫可搜索字段，整体覆盖三张表。
   *
   * @remarks
   * 每次 `install()` 都重扫，而不是「已有 plan 就跳过」：`entities` 是
   * `LIVE_BEHAVIOUR_CONFIG_KEYS` 里的字段，宿主有意不深冻结它。正常重连路径上作用域
   * 释放已经清空过 plan，重扫本来就会发生；跳过只在「`init()` 抛错回滚后同步重试」
   * 这一条抢在旧作用域释放之前重装的路上生效——那正是最不该复用上一轮快照的地方。
   * 扫描是纯内存的元数据遍历，一个纪元一次，代价可忽略。
   */
  #primeSearchEntries(): void {
    this.#searchPlans.clear();
    this.#tableSetEntries.clear();
    this.#entityNameToTable.clear();

    const excludedSrc = this.options.excludedCollections;
    const excluded = excludedSrc?.length ? new Set(excludedSrc) : null;
    const allMetadata = this.rx.config.entities.map(EntityType => getEntityMetadata(EntityType));
    // Fail-fast：扫描所有标注 `searchable: true` 的字段，类型不在白名单（string/enum/stringArray）则抛错。
    // 否则非法字段会被 extractFtsPlanFromMetadata 静默过滤，开发者难以察觉。
    assertSearchableSchemaValid(allMetadata);

    for (const metadata of allMetadata) {
      if (excluded && (excluded.has(metadata.tableName) || excluded.has(metadata.name))) continue;

      const plan = extractFtsPlanFromMetadata(metadata);
      if (!plan) continue;

      this.#searchPlans.set(plan.tableName, { metadata, plan });
      this.#entityNameToTable.set(metadata.name, plan.tableName);
    }
  }

  /**
   * 全部计划绑到一套表上（{@link SearchBackend.bindPlan}），顺序与 `config.entities` 相同。
   *
   * @param tableSet - 要绑的那套表；不是它成员的实体照旧落在主表集
   */
  async #bindPlans(tableSet: WorktreeTableSet): Promise<readonly SearchablePlan[]> {
    const bound: SearchablePlan[] = [];
    for (const { metadata, plan } of this.#searchPlans.values()) {
      bound.push({ metadata, plan: await this.#backend.bindPlan(plan, metadata, tableSet) });
    }
    return bound;
  }

  /**
   * 在调用方的事务里给一套影子表上的成员装全文索引；已经齐全的跳过（US-314 B2.5）。
   *
   * @param executor - 建表集或补建那笔事务的执行器
   * @param tableSet - 那套表
   * @param bound - 已经绑到这套表上的计划
   */
  async #installMembers(
    executor: TransactionExecutor,
    tableSet: WorktreeTableSet,
    bound: readonly SearchablePlan[]
  ): Promise<void> {
    const runtime: RuntimeSqlExecutor = {
      rawQuery: (sql, params?) => executor.query(sql, params ? [...params] : undefined)
    };
    for (const { metadata, plan } of bound) {
      if (tableSet.has(metadata)) await this.#backend.installForTableSet(plan, runtime);
    }
  }

  /**
   * 一套表上的可搜索条目（US-314 B2.5）。
   *
   * @param tableSet - 本实例挂着的那套表
   * @returns 表名 → 绑到这套表上的条目
   *
   * @remarks
   * 按表集缓存，一个纪元里每套表只绑一次、只查一次目录；主表集那份由 `#runInstall` 放进来。
   * 补建失败不留缓存：错误交给发起的那次查询，下一次查询再试。
   */
  #entriesOf(tableSet: WorktreeTableSet): Promise<ReadonlyMap<string, SearchableEntry>> {
    const cached = this.#tableSetEntries.get(tableSet.suffix);
    if (cached) return cached;
    const located = this.#locate(tableSet);
    this.#tableSetEntries.set(tableSet.suffix, located);
    void located.catch(() => {
      if (this.#tableSetEntries.get(tableSet.suffix) === located) this.#tableSetEntries.delete(tableSet.suffix);
    });
    return located;
  }

  /**
   * 把计划绑到一套表上；是可写检出位的影子表时，先在一笔事务里补齐成员表的全文索引。
   *
   * @remarks
   * 建表集钩子已经建过的这里只查一次目录就跳过。要补的是插件后装、或建这套表的一方没调钩子的情形：
   * 补建按当下的表内容回填，之后的写入走触发器，索引与表一致。
   */
  async #locate(tableSet: WorktreeTableSet): Promise<ReadonlyMap<string, SearchableEntry>> {
    const bound = await this.#bindPlans(tableSet);
    if (!tableSet.isMain) {
      await this.rx.localAdapterSync.transaction(executor => this.#installMembers(executor, tableSet, bound), false);
    }
    return new Map(bound.map(entry => [entry.plan.tableName, searchableEntryOf(entry)]));
  }

  #refreshRegisteredHandles(): void {
    if (this.#handleRegistrations.size === 0) return;
    for (const reg of this.#handleRegistrations) {
      reg.onChange();
    }
  }

  /**
   * 记录安装失败并结算本纪元的 `ready`。
   *
   * @param scope - 失败的那一轮安装的作用域
   * @param deferred - 那一轮的 `ready`
   * @param error - 原始安装错误
   *
   * @remarks
   * 身份守卫只挡**状态写入**，错误照样透传给 `install()` 的调用方——宿主要靠它把失败
   * 传播到 `connect()`，而旧纪元的失败不该把新纪元刚建好的 engine 和 handle 清掉。
   */
  #failInstall(scope: LifecycleScope, deferred: ReadyDeferred, error: unknown): void {
    deferred.reject(error);
    if (this.#scope !== scope) return;
    this.#installFailure = { error };
    this.#handleRegistrations.clear();
    this.#handleRereads.clear();
    this.#engine = undefined;
  }

  /**
   * 纪元结束：结算 `ready` 并复位各级缓存。
   *
   * @param scope - 正在释放的作用域
   *
   * @remarks
   * 这里是原来的 `destroy()`。挂到作用域上之后，宿主释放完就收手（`lifecycle: 'scoped'`），
   * 不再有「先释放作用域、再补一次 `destroy()`」的两步拆卸。
   *
   * 旧纪元迟到的释放直接返回，`ready` 一格都不碰：`#readyDeferred` 只在结算之后才换新一格
   * （见 `install()`），所以「还 pending 的那一格」必定就是当前这一格，动它等于替新纪元
   * 认输；而旧纪元自己那一格既然已经结算，也没有什么可结算的了。
   *
   * `#installFailure` **不**复位：作用域释放之后 `search()` 抛「安装为什么失败」比抛
   * 「插件没装」更有归因价值，而下一次 `install()` 起手就会把它清掉，脏值不会跨纪元。
   */
  #teardown(scope: LifecycleScope): void {
    if (this.#scope !== scope) return;
    // 已经结算过的那一格改不动了，换一格 rejected 的顶上：纪元结束之后 `search()` 一定抛，
    // `ready` 就不能还留着上一纪元的 resolve 骗调用方「可以搜了」。
    // 失败纪元同理换掉——原始安装错误由 `#installFailure` 留在 `search()` 那条路上归因
    if (this.#readyDeferred.settled) this.#readyDeferred = createReadyDeferred();
    this.#readyDeferred.reject(destroyedError());
    this.#scope = undefined;
    this.#handleRegistrations.clear();
    this.#handleRereads.clear();
    this.#searchPlans.clear();
    this.#tableSetEntries.clear();
    this.#entityNameToTable.clear();
    this.#engine = undefined;
  }

  #throwInstallFailure(): void {
    const failure = this.#installFailure;
    if (failure) throw failure.error;
  }

  /**
   * 未安装（含 `install()` 之前与作用域释放之后）时硬失败。
   *
   * 必须在 {@link search} / {@link searchCollection} **两个**入口上对称调用：
   * 未安装时 `#searchPlans` 为空，`search()` 会解析出空 scope 并让
   * `#buildPerformSearch` 直接返回 `{ results: [], hasMore: false }` —— 而 scope 在创建
   * handle 时就被闭包冻结，后续 `install()` 完成也**不会自愈**。即「搜不到」与「插件没装」
   * 无法区分，且永久静默。这违反「无 fallback 兜底」，故在入口处硬失败。
   *
   * 触发窗口真实存在：`AiaoRx#use()` 在注册时就把 `.search` 挂到实例上，而 `install()`
   * 要等到本地适配器就绪才跑。
   *
   * 判据是作用域的 `active` 而不是「安装完了没有」：安装中允许 `search()`（entity 事件
   * 与 `#searchPlans` 在同步阶段就位，`#buildPerformSearch` 会因 `#engine` 未就绪
   * 明确抛错），而作用域一旦释放就必须硬失败。
   */
  #assertInstalled(): void {
    if (this.#scope?.state === 'active') return;
    throw new Error(
      '[rx-plugin-search] plugin is not installed — await `db.connect()` before `db.search()` / `db.searchCollection()`, and do not search after the connection epoch is released'
    );
  }

  /**
   * 把三路 entity 事件监听挂到作用域上。
   *
   * @param scope - 本次安装的作用域
   *
   * @remarks
   * 一条监听一条 `acquire()`，不合成一条：合成时第二条 `addEventListener()` 抛错会让整个
   * setup 失败，作用域于是一条撤销条目都没登记，而第一条监听已经挂在宿主上了——没有任何
   * 路径能再把它摘下来。
   */
  #bindEntityEvents(scope: LifecycleScope): void {
    const dispatch = (event: EntityChangeEvent) => {
      if (this.#handleRegistrations.size === 0) return;
      // 只认本实例挂着那套表读得到的写（US-314 B2.3）：别的可写检出位写的行不在这套表里，重查也查不到
      const tableSet = this.rx.worktreeTableSet;
      const changedTables = new Set<string>();
      for (const e of event.entities) {
        if (!tableSet.accepts(this.rx.schemaManager.getEntityMetadata(e.entity, e.namespace), e.tableSetSuffix)) {
          continue;
        }
        const table = this.#entityNameToTable.get(e.entity);
        if (table) changedTables.add(table);
      }
      if (changedTables.size === 0) return;
      // 让小集合驱动外层循环，最大化命中即跳出的概率
      for (const reg of this.#handleRegistrations) {
        const [outer, inner] =
          reg.scope.size <= changedTables.size ? [reg.scope, changedTables] : [changedTables, reg.scope];
        for (const t of outer) {
          if (inner.has(t)) {
            reg.onChange();
            break;
          }
        }
      }
    };
    for (const type of ENTITY_EVENT_TYPES) {
      scope.acquire(() => {
        this.rx.addEventListener(type, dispatch as never);
        return () => this.rx.removeEventListener(type as never, dispatch as never);
      }, `search:entityEvents:${type}`);
    }
    // 别的标签页离开：它最后几笔写入可能没来得及转发，不知道有没有、是哪几张表，活动的 handle 全部静默重读
    scope.acquire(() => {
      const reread = () => this.#handleRereads.forEach(onReread => onReread());
      this.rx.addEventListener(PEER_LEFT_EVENT, reread);
      return () => this.rx.removeEventListener(PEER_LEFT_EVENT, reread);
    }, 'search:peerLeft');
  }

  /**
   * 换挂之后让已注册的 handle 重查（US-314 B2.5）：它们查的是挂着的那套表，换挂之前的结果属于旧那一套。
   *
   * @param scope - 本次安装的作用域
   *
   * @remarks
   * 跳过订阅时交出的当前那一套。重查头一次碰到一套还没有全文索引的影子表，会先补建（见 `#entriesOf`）。
   */
  #bindWorktreeTableSetMounts(scope: LifecycleScope): void {
    scope.acquire(() => {
      const subscription = this.rx.worktreeTableSet$.pipe(skip(1)).subscribe(() => this.#refreshRegisteredHandles());
      return () => subscription.unsubscribe();
    }, 'search:worktreeTableSet');
  }

  #createMigrationStore(repo: Pick<IRepository<typeof AiaoRxMigration>, 'find' | 'create'>): MigrationRecordStore {
    // 先取出来：下面两个方法是 `async` 简写，`this` 指向对象字面量本身，读不到私有字段。
    const backend = this.#backend;
    return {
      async listInstallMigrationsForTable(tableName: string) {
        // 迁移名前缀由后端定：FTS5 是 `fts5__<t>__v1__install__`，PG 是 `pgfts__…`。
        // 两者互不相认，于是同一张表换过后端时旧记录不会被当成本后端的历史签名。
        const prefix = backend.installMigrationPrefix(tableName);
        // 前缀过滤下推到查询：迁移表只增不减，安装期每张表全表扫一遍不可接受。
        const records = await repo.find({
          where: { combinator: 'and', rules: [{ field: 'name', operator: 'startsWith', value: prefix }] }
        });
        // 仍需 JS 侧精确复核：`startsWith` 被编译成不带 ESCAPE 的 `LIKE 'prefix%'`，
        // 而前缀里的 `_` 在 LIKE 语义下是「任意单字符」通配符，SQL 侧只是宽松预筛。
        // 放行别表记录的后果不是多返回几条——后端的 `install()` 会把它当成本表的
        // 历史签名并抛 SearchSchemaMismatchError，安装直接被误杀。
        return records.filter(r => r.name.startsWith(prefix)).map(r => ({ name: r.name }));
      },
      async recordMigration(name: string) {
        const record = Object.create(AiaoRxMigration.prototype) as AiaoRxMigration;
        record.name = name;
        record.executedAt = new Date();
        await repo.create(record);
      }
    };
  }
}

/**
 * 通过模块增广把 `search` / `searchCollection` 挂到 {@link AiaoRx} 实例。
 *
 * 与 `aiaoRxPluginTrigger` 的做法一致：通过 factory 在插件实例化时绑定方法，
 * 并用 `declare module` 在类型层告知消费方。
 */
declare module '@aiao/rx' {
  interface AiaoRx {
    /** 已安装的搜索插件实例；用其 `ready` 等待 FTS 初始化。 */
    readonly searchPlugin: AiaoRxPluginSearch;
    /** 跨 collection 聚合搜索（由 `@aiao/rx-plugin-search` 挂载） */
    search(query: string | Observable<string>, options?: SearchOptions): SearchHandle;
    /** 单 collection 搜索（按实体名或表名） */
    searchCollection(collection: string, query: string | Observable<string>, options?: SearchOptions): SearchHandle;
  }
}

/**
 * 插件工厂；与 `aiaoRxPluginTrigger` 等同形态。
 *
 * @example
 * ```ts
 * db.use(aiaoRxPluginSearch, { debounce: 200 });
 * await db.connect('sqlite-wasm');
 * await db.searchPlugin.ready;
 * const handle = db.search('foo bar');
 * ```
 *
 * @public
 */
export const aiaoRxPluginSearch: Plugin<SearchPluginOptions> = (db, options) => {
  // 自检问宿主的插件索引，不问 `db` 上的 `searchPlugin` 自有属性：那个属性是给使用者的门面，
  // 拿它当探测口意味着门面一改名自检就探空，于是同一个库上会装出第二个插件实例。
  const [installed] = db.getPlugins('search');
  if (installed !== undefined) {
    if (installed instanceof AiaoRxPluginSearch) return installed;
    throw new Error('search plugin is already installed with an incompatible instance');
  }
  const plugin = new AiaoRxPluginSearch(db, options);
  type PatchedAiaoRx = AiaoRx & {
    readonly searchPlugin: AiaoRxPluginSearch;
    search: AiaoRxPluginSearch['search'];
    searchCollection: AiaoRxPluginSearch['searchCollection'];
  };
  const patched = db as PatchedAiaoRx;
  Object.defineProperty(patched, 'searchPlugin', {
    value: plugin,
    enumerable: false,
    configurable: false,
    writable: false
  });
  patched.search = plugin.search.bind(plugin);
  patched.searchCollection = plugin.searchCollection.bind(plugin);
  return plugin;
};
