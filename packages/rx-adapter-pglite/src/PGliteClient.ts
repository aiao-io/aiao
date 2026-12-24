import {
  AiaoRxBackupError,
  hasAiaoRxBackupWebLocks,
  tryAcquireAiaoRxBackupLock,
  type AiaoRxBackupHeldLock
} from '@aiao/rx';
import { EventDispatcher, nextMicroTask } from '@aiao/utils';
import { DescribeQueryResult, PGlite, protocol, QueryOptions, Results, Transaction } from '@electric-sql/pglite';
import type { LiveQuery } from '@electric-sql/pglite/live';
import { live, LiveNamespace } from '@electric-sql/pglite/live';
import { pgliteBackupExtensions } from './backup/pglite-backup-compat.js';
import { walkEmscriptenDataDir, type PGliteDataDirItem } from './backup/pglite-data-dir.js';
import { requirePGliteExclusiveInternals } from './backup/pglite-exclusive.js';
import { idbConnectionOf } from './backup/pglite-restore-fs.js';
import {
  countPGliteStorageHolders,
  enterPGliteStorageGeneration,
  hasRestoreMarker,
  pgliteStorageLockName,
  readPGliteStorageGeneration
} from './backup/pglite-restore-lock.js';
import { PGliteNotificationBatcher } from './notify/notification-batcher.js';
import {
  NO_PGLITE_SERVER_EXTENSIONS,
  PGLITE_WORKER_BTREE_GIST_OPTION,
  pgliteServerExtensions,
  type PGliteServerExtensionRequirements
} from './pglite-server-extensions.js';
import { openPGliteWorker } from './pglite-worker-runtime.js';
import { PGliteChangeEvent, PGliteChangeType, PGliteClientOptions } from './pglite.interface.js';
import { AiaoRxAdapterPGliteError } from './pglite.utils.js';
import { durabilityLost, storageNotWritable } from './transaction/durability.js';

interface PGliteRuntime {
  waitReady: Promise<void>;
  close(): Promise<void>;
  syncToFs(): Promise<void>;
  listen(channel: string, callback: (payload: string) => void): Promise<() => Promise<void>>;
  sql<T>(sqlStrings: TemplateStringsArray, ...params: unknown[]): Promise<Results<T>>;
  exec(query: string, options?: QueryOptions): Promise<Array<Results>>;
  query<T>(query: string, params?: unknown[], options?: QueryOptions): Promise<Results<T>>;
  describeQuery(query: string, options?: QueryOptions): Promise<DescribeQueryResult>;
  transaction<T>(callback: (tx: Transaction) => Promise<T>): Promise<T>;
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  live: LiveNamespace;
}

/** 在本线程里跑的运行时：Worker 代理没有协议级入口。 */
type InThreadPGliteRuntime = PGliteRuntime & Pick<PGlite, 'execProtocol' | 'isInTransaction'>;

/** 只给客户端用的选项，不是 PGlite 的构造参数；其中的函数与类也发不进 Worker */
type ClientOnlyOption = 'store' | 'restoredDatabase' | 'repositories' | 'worker';

type ResolvedPGliteClientOptions = Omit<PGliteClientOptions, ClientOnlyOption> & {
  dataDir?: string;
  relaxedDurability: boolean;
  extensions: NonNullable<PGliteClientOptions['extensions']>;
};

type PGliteClientState = 'idle' | 'initializing' | 'ready' | 'closing' | 'closed';

/**
 * 已经交给文件系统的 WAL 位置。提交过持久写入的事务会推进它，只读事务不会。
 *
 * 只动临时表或 UNLOGGED 表的事务、`synchronous_commit = off` 的事务也不推进它；适配器自己不发这几种。
 *
 * @param runtime - 调用方已经独占查询锁的运行时；走协议级入口，这条语句自己不触发落盘
 * @returns `pg_lsn` 的文本
 */
const readWalPosition = async (runtime: InThreadPGliteRuntime): Promise<string | null | undefined> => {
  const { messages } = await runtime.execProtocol(
    protocol.serialize.query('SELECT pg_catalog.pg_current_wal_flush_lsn()'),
    { syncToFs: false }
  );
  return messages.find(message => message instanceof protocol.messages.DataRowMessage)?.fields[0];
};

/** SQLSTATE：在只读事务里执行了写入 */
const READ_ONLY_SQL_TRANSACTION = '25006';

/**
 * 只读事务里的写入换成约定的错误码。
 *
 * @param tx - 已经设成只读的事务
 * @param flushError - 让它只读的那次落盘失败
 */
const refuseWrites = (tx: Transaction, flushError: unknown): Transaction => {
  const refused = (error: unknown): never => {
    throw (error as { code?: unknown }).code === READ_ONLY_SQL_TRANSACTION ? storageNotWritable(flushError) : error;
  };
  return {
    query: (query, params, options) => tx.query<never>(query, params, options).catch(refused),
    sql: (strings, ...params) => tx.sql<never>(strings, ...params).catch(refused),
    exec: (query, options) => tx.exec(query, options).catch(refused),
    rollback: () => tx.rollback(),
    listen: (channel, callback) => tx.listen(channel, callback),
    get closed() {
      return tx.closed;
    }
  };
};

/**
 * 把一笔刚打开的事务设成只读，再跑 `run`。
 *
 * @param tx - 刚打开、还没执行过语句的事务
 * @param flushError - 让它只读的那次落盘失败
 * @param run - 事务体；里面的写入报 `STORAGE_NOT_WRITABLE`
 */
const runReadOnly = async <T>(
  tx: Transaction,
  flushError: unknown,
  run: (tx: Transaction) => Promise<T>
): Promise<T> => {
  await tx.query('SET TRANSACTION READ ONLY');
  return run(refuseWrites(tx, flushError));
};

/** 能执行语句的对象：运行时本身，或一笔事务 */
type StatementTarget = Pick<Transaction, 'exec' | 'query' | 'sql'>;

/** `DURABILITY_LOST` 的错误描述 */
const NOT_FLUSHED =
  'PGlite committed the transaction but could not write it to IndexedDB; it will be lost on reload unless a later flush succeeds';

const storageClients = new Map<string, Set<PGliteClient>>();
const runtimeWorkers = new WeakMap<PGliteRuntime, Worker>();

/**
 * 把 {@link PGliteClientOptions} 规范化为 PGlite 构造函数能直接消费的形状。
 *
 * - `store: 'memory'` 时不设 `dataDir`，并默认开启 `relaxedDurability`
 * - 其他情况 `dataDir` 默认为 `idb://<dbName>`
 * - 强制注入 `live` extension（liveQuery 依赖）
 * - 按实体元数据注入适配器负责的服务端扩展（目前只有区间排他要的 `btree_gist`）
 *
 * 公开导出供单测与高级用户预计算配置，正常使用无需直接调用。
 *
 * @param dbName - 数据库名（用作 IndexedDB key）
 * @param options - 原始用户选项
 * @param serverExtensions - 适配器按实体元数据装载的服务端扩展，见 `pglite-server-extensions.ts`
 * @returns 规范化后的 PGlite 选项
 * @public
 */
export function resolvePGliteInitOptions(
  dbName: string,
  options: PGliteClientOptions,
  serverExtensions: PGliteServerExtensionRequirements = NO_PGLITE_SERVER_EXTENSIONS
): ResolvedPGliteClientOptions {
  const { store, dataDir, relaxedDurability, extensions, ...restOptions } = options;
  delete restOptions.restoredDatabase;
  delete restOptions.repositories;
  delete restOptions.worker;

  return {
    ...restOptions,
    relaxedDurability: relaxedDurability ?? store === 'memory',
    dataDir: dataDir ?? (store === 'memory' ? undefined : `idb://${dbName}`),
    extensions: {
      ...(extensions ?? {}),
      ...pgliteServerExtensions(serverExtensions),
      live
    }
  };
}

/**
 * 判断是否需要为 PGlite 启用 Web Worker。
 *
 * 当且仅当 `dataDir` 以 `opfs-ahp://` 开头时返回 `true`：OPFS-AHP 后端必须运行在 Worker
 * 中（Synchronous Access Handles 要求脱离主线程），其他后端（memory、idb）在主线程即可。
 *
 * @param options - 至少含 `dataDir` 的选项
 * @returns 是否需要 Worker
 * @public
 */
export function shouldUsePGliteWorker(options: Pick<ResolvedPGliteClientOptions, 'dataDir'>): boolean {
  return options.dataDir?.startsWith('opfs-ahp://') ?? false;
}

async function createPGliteRuntime(
  dbName: string,
  options: PGliteClientOptions,
  serverExtensions: PGliteServerExtensionRequirements
): Promise<PGliteRuntime> {
  const initOptions = resolvePGliteInitOptions(dbName, options, serverExtensions);

  if (options.restoredDatabase) {
    if (initOptions.dataDir !== undefined && initOptions.dataDir !== 'memory://') {
      throw new AiaoRxBackupError('unsupported_combination', 'restoredDatabase can only be adopted by a memory store', {
        details: { field: 'dataDir', expected: 'memory://', actual: initOptions.dataDir }
      });
    }
    return options.restoredDatabase.take(dbName, pgliteBackupExtensions(options)) as unknown as PGliteRuntime;
  }

  if (shouldUsePGliteWorker(initOptions)) {
    if (typeof Worker === 'undefined') {
      throw new Error('OPFS-backed PGlite requires Web Worker support');
    }

    // `new Worker(new URL(...))` 要原样写成一句，打包工具才认得出 Worker 入口；构建时只换掉扩展名，见 vite.config.mts
    const worker =
      options.worker ?
        options.worker()
      : new Worker(new URL('./pglite.browser.worker.ts', import.meta.url), {
          type: 'module',
          name: `pglite-${dbName}`
        });
    // 服务端扩展在 worker 客户端侧装不上（PGliteWorker 只在主线程执行 extensions），
    // 改以标记字段带给 worker 入口自己装，见 pglite.browser.worker.ts
    const workerOptions = {
      ...resolvePGliteInitOptions(dbName, options),
      [PGLITE_WORKER_BTREE_GIST_OPTION]: serverExtensions.btreeGist
    };
    const runtime = (await openPGliteWorker(worker, workerOptions)) as unknown as PGliteRuntime;
    runtimeWorkers.set(runtime, worker);
    return runtime;
  }

  const runtime = new PGlite(initOptions) as unknown as PGliteRuntime;
  try {
    await runtime.waitReady;
    return runtime;
  } catch (error) {
    await runtime.close().catch(() => undefined);
    throw error;
  }
}

/**
 * 正常连接 IndexedDB 存储前的准入检查：与恢复互斥，并拒绝打开半截恢复的库。
 *
 * @remarks
 * 共享锁让同一个库可以被多个标签页同时打开，却能挡住独占的恢复；锁随持有者消失而释放。
 * 标记检查必须在拿到锁之后：此时不可能有恢复正在进行，标记存在只能是上次恢复没做完。
 *
 * @param dataDir - 规范化后的 `dataDir`
 * @returns 持有的共享锁；非 IndexedDB 存储或环境没有 Web Locks 时为 `undefined`
 */
/**
 * 登记一次对 IndexedDB 存储的打开，并记下此刻是否只有本连接。
 *
 * @remarks
 * 必须在运行时从 IndexedDB 读入文件系统之前调用，且先登记世代再数持有者：并发打开的两个连接里，
 * 后登记的一方必然让先登记的一方世代失配，先登记的一方数持有者时也必然看得到后者已拿到的锁。
 * 环境没有 `navigator.locks.query()` 时这里只看同 realm 的登记表，备份时再报不支持。
 */
async function openStorageView(
  dataDir: string | undefined
): Promise<{ readonly generation: number; readonly alone: boolean } | undefined> {
  if (!dataDir?.startsWith('idb://')) return undefined;
  const generation = await enterPGliteStorageGeneration(dataDir);
  const canQuery = typeof navigator !== 'undefined' && typeof navigator.locks?.query === 'function';
  const alone = !storageClients.has(dataDir) && (!canQuery || (await countPGliteStorageHolders(dataDir)) <= 1);
  return { generation, alone };
}

async function acquireStorageLock(dataDir: string | undefined): Promise<AiaoRxBackupHeldLock | undefined> {
  if (!dataDir?.startsWith('idb://')) return undefined;
  const lock =
    hasAiaoRxBackupWebLocks() ? await tryAcquireAiaoRxBackupLock(pgliteStorageLockName(dataDir), 'shared') : undefined;
  if (lock === null) {
    throw new AiaoRxBackupError('restore_in_progress', `PGlite storage "${dataDir}" is being restored`, {
      details: { field: 'dataDir', actual: dataDir }
    });
  }
  try {
    if (await hasRestoreMarker(dataDir)) {
      throw new AiaoRxBackupError(
        'restore_incomplete',
        `A previous restore into "${dataDir}" did not finish; call cleanupIncompletePGliteRestore()`,
        { details: { field: 'dataDir', actual: dataDir } }
      );
    }
    return lock;
  } catch (error) {
    await lock?.release();
    throw error;
  }
}

/**
 * PGlite 客户端事件映射：
 * 每个 {@link PGliteChangeType} 对应一个 {@link PGliteChangeEvent}，
 * 用于 {@link PGliteClient}（基于 {@link EventDispatcher}）的 `addEventListener` 强类型推断。
 *
 * @public
 */
export interface PGliteClientEvents {
  [PGliteChangeType.INSERT]: PGliteChangeEvent;
  [PGliteChangeType.UPDATE]: PGliteChangeEvent;
  [PGliteChangeType.DELETE]: PGliteChangeEvent;
}

/**
 * PGlite 客户端的最小公开契约。
 *
 * 抽象出 {@link PGliteClient} 的核心方法，便于在测试中替换 mock 或在跨适配器代码中
 * 以接口形式注入。所有方法签名都直接转发到底层 `@electric-sql/pglite` 同名 API。
 *
 * @public
 */
export interface IPGliteClient {
  init(dbName: string, options: PGliteClientOptions): Promise<void>;

  /**
   * 执行单个 SQL 语句
   * 使用 PostgreSQL 的"扩展查询"协议消息
   * @param query 要执行的查询语句
   * @param params 查询的可选参数
   * @returns 查询的结果
   */
  query<T>(query: string, params?: unknown[], options?: QueryOptions): Promise<Results<T>>;

  /**
   * 执行单个 SQL 语句，类似于 query，但使用模板语句，其中模板值将被视为参数
   *
   * 使用 PostgreSQL 的"扩展查询"协议消息
   *
   * @param query 要执行的查询，参数作为模板值
   * @returns 查询的结果
   *
   * @example
   * ```ts
   * const results = await db.sql`SELECT * FROM ${identifier`foo`} WHERE id = ${id}`
   * ```
   */
  sql<T>(sqlStrings: TemplateStringsArray, ...params: unknown[]): Promise<Results<T>>;

  /**
   * 执行 SQL 查询，可以包含多个语句
   * 使用 PostgreSQL 的"简单查询"协议消息
   * @param query 要执行的查询
   * @returns 查询的结果
   */
  exec(query: string, options?: QueryOptions): Promise<Array<Results>>;

  /**
   * 描述查询
   * @param query 要描述的查询
   * @returns 查询结果类型的描述
   *
   * @remarks
   * 可选：`DescribeQueryResult` 里挂着解析器函数，跨不了结构化克隆，因此 US-208 的桌面
   * 代理客户端提供不了它。适配器自身一处都没调用，声明成必需只会把「本地实现不了」
   * 变成「必须编一个假的」。
   */
  describeQuery?(query: string, options?: QueryOptions): Promise<DescribeQueryResult>;

  /**
   * 执行事务
   * @param callback 接收事务对象的回调函数
   * @returns 事务的结果
   */
  transaction<T>(callback: (tx: Transaction) => Promise<T>): Promise<T>;

  /**
   * 独占运行函数，在函数运行期间不允许其他事务或查询
   * 这在使用 execProtocol 方法时特别有用，因为它们不会被阻塞，
   * 也不会阻塞事务和查询使用的锁
   * @param fn 要运行的函数
   * @returns 函数的结果
   *
   * @remarks
   * 可选，理由与 {@link IPGliteClient.describeQuery} 同类但更硬：`fn` 是调用方的闭包，
   * 跨进程传不过去；真要代理，只能让 renderer 在整个 `fn` 期间扣住主进程那条唯一连接，
   * 而 renderer 崩溃时这把锁就永远松不开了。
   */
  runExclusive?<T>(fn: () => Promise<T>): Promise<T>;

  /**
   * 等已经提交的写入落盘；返回之后刷新页面不丢它们。
   *
   * @remarks
   * 可选：只有提交与落盘分成两步的客户端才需要，见 {@link PGliteClient.flushCommits}。
   * 适配器在每个事务提交之后调用。
   */
  flushCommits?(): Promise<void>;
  /** 可选，同 {@link IPGliteClient.flushCommits}：见 {@link PGliteClient.assertStorageWritable}。 */
  assertStorageWritable?(): Promise<void>;

  /** 当前 realm 中是否有其他客户端持有同一份持久化存储。 */
  hasStoragePeer?(): boolean;

  /**
   * 在一致快照上读取数据目录。
   *
   * @remarks
   * 可选：主线程 PGlite 直接遍历 Emscripten 文件系统，桌面代理客户端由 host 在事务快照上逐块流回；
   * Worker 客户端不提供，{@link AiaoRxAdapterPGlite.backup} 据此报 `unsupported_combination`。
   * `fn` 返回之前快照一直有效，期间数据库被独占。
   */
  snapshotDataDir?<T>(fn: (items: AsyncIterable<PGliteDataDirItem>) => Promise<T>): Promise<T>;

  /** 尚未分发的 NOTIFY 行事件数量。 */
  readonly pendingNotificationCount?: number;

  /**
   * 创建 PGlite live query，数据变化时自动回调
   * @param query SQL
   * @param params 参数
   * @param callback 结果回调
   *
   * @remarks
   * 可选：`LiveQuery` 句柄带着订阅与 `unsubscribe`，代理实现需要自建一整套跨进程订阅
   * 生命周期。{@link AiaoRxAdapterPGlite.liveQuery} 已按能力判定并快速失败。
   */
  liveQuery?<T>(
    query: string,
    params?: unknown[] | null,
    callback?: (results: Results<T>) => void
  ): Promise<LiveQuery<T>>;

  /** 不执行持久化同步，直接释放客户端资源。 */
  forceClose(): Promise<void>;
  disconnect(): Promise<void>;
  version(): Promise<string>;
}

/**
 * 变更事件源：能挂/摘 {@link PGliteChangeType} 监听的客户端。
 *
 * @remarks
 * 与 {@link IPGliteClient} 分开声明，是因为**能不能推变更**和**能不能执行 SQL** 是两件事：
 * 只读或纯查询用途的客户端可以只满足后者。适配器按这个契约结构化判定，而不是按具体类，
 * 否则代理实现（US-208 的桌面客户端）会被 `instanceof` 判为不支持——症状是变更事件全丢，
 * 而且 `disconnect()` 也不会去解绑它。
 *
 * @public
 */
export interface PGliteChangeEventSource {
  addEventListener<T extends keyof PGliteClientEvents>(type: T, listener: (event: PGliteClientEvents[T]) => void): void;
  removeEventListener<T extends keyof PGliteClientEvents>(
    type: T,
    listener: (event: PGliteClientEvents[T]) => void
  ): void;
}

/**
 * 把客户端窄化为变更事件源；不具备该能力时返回 `undefined`。
 *
 * @param client - 任意 PGlite 客户端
 * @returns 变更事件源，或 `undefined`
 * @public
 */
export function asPGliteChangeEventSource(client: IPGliteClient): PGliteChangeEventSource | undefined {
  const candidate = client as Partial<PGliteChangeEventSource>;
  if (typeof candidate.addEventListener !== 'function') return undefined;
  if (typeof candidate.removeEventListener !== 'function') return undefined;
  return candidate as PGliteChangeEventSource;
}

/**
 * PGlite 客户端：封装 `@electric-sql/pglite` 实例，提供：
 * - 统一的 query/exec/transaction API（对齐 {@link IPGliteClient}）
 * - 系统表（rx_change/rx_branch/rx_migration）NOTIFY 监听 + 批量分发
 *   （16ms trailing 防抖，另有 max-wait 与容量上限兜底，见 {@link PGliteNotificationBatcher}）
 * - IndexedDB 存储上等提交落盘（{@link PGliteClient.flushCommits}）
 * - 安全的 disconnect（先 `syncToFs` 再 `close`，避免 IDBFS 关闭后回调抛错）
 * - LiveQuery 支持（依赖 init 阶段注入的 `live` extension）
 *
 * 通过 `addEventListener(PGliteChangeType.INSERT, fn)` 订阅变更事件，
 * 类型由 {@link PGliteClientEvents} 推导。
 *
 * @public
 */
export class PGliteClient extends EventDispatcher<PGliteClientEvents> implements IPGliteClient {
  #pglite?: PGliteRuntime;
  #dbName!: string;
  readonly #serverExtensions: PGliteServerExtensionRequirements;
  /**
   * NOTIFY 的去重与批量窗口。
   *
   * @remarks
   * 抽成独立对象是为了让 US-208 的桌面客户端复用同一套语义——那条路径上 NOTIFY 由主进程
   * host 转发过来，批量仍然发生在渲染进程。见 {@link PGliteNotificationBatcher}。
   */
  readonly #batcher = new PGliteNotificationBatcher({
    resolveDbName: () => this.#dbName,
    emit: event => this.dispatchEvent(event.type, event),
    onParseError: error => console.error('Failed to parse NOTIFY payload:', error)
  });
  #notificationUnsubscribes: Array<() => Promise<void>> = [];
  #isDisconnecting = false;
  #storageKey?: string;
  #storageLock?: AiaoRxBackupHeldLock;
  /** IndexedDB 存储打开时的视图：本次打开的世代号，以及当时是否只有本连接。 */
  #storageView?: { readonly generation: number; readonly alone: boolean };
  /** 提交之后要不要等落盘：只有 IndexedDB 存储要，且没有显式打开 `relaxedDurability`。 */
  #flushesCommits = false;
  /** 已经确认写进 IndexedDB 的 WAL 位置。 */
  #durableWalPosition?: string | null;
  /** PGlite 自己的落盘；{@link PGliteClient.#takeOverFlush} 接管之后只经 {@link PGliteClient.#flush} 调它。 */
  #syncToFs!: () => Promise<void>;
  /** 最近一次落盘的失败；之后有一次写成功就清掉。 */
  #flushFailure?: { readonly error: unknown };
  /** 最近一笔事务是按只读跑的：它没有提交任何东西，不用等落盘。 */
  #ranReadOnly = false;
  #state: PGliteClientState = 'idle';
  #lifecycleQueue = Promise.resolve();
  #lifecycleVersion = 0;
  #initPromise?: Promise<void>;
  #initVersion = 0;
  #closeVersion = 0;

  /** 尚未分发的 NOTIFY 行事件数量。 */
  get pendingNotificationCount(): number {
    return this.#batcher.pendingCount;
  }

  /**
   * @param serverExtensions - 适配器按实体元数据装载的服务端扩展（区间排他要的 `btree_gist`）；
   *   默认不装载任何扩展
   */
  constructor(serverExtensions: PGliteServerExtensionRequirements = NO_PGLITE_SERVER_EXTENSIONS) {
    super();
    this.#serverExtensions = serverExtensions;
  }

  /**
   * 初始化 PGlite 运行时并订阅系统表 NOTIFY 频道。
   *
   * 必须在任何 query/exec 之前调用。重复调用会先完整关闭旧运行时，
   * 并发调用共享同一个初始化任务。
   *
   * @param dbName - 数据库名（用于 IndexedDB 持久化与 Worker 命名）
   * @param options - PGlite 选项；`store: 'memory'` 用于测试，其他值持久化
   */
  init(dbName: string, options: PGliteClientOptions): Promise<void> {
    if (this.#initPromise && this.#initVersion > this.#closeVersion) return this.#initPromise;

    this.#initVersion = ++this.#lifecycleVersion;
    const operation = this.#enqueueLifecycle(() => this.#initialize(dbName, options));
    this.#initPromise = operation;
    void operation
      .finally(() => {
        if (this.#initPromise === operation) this.#initPromise = undefined;
      })
      .catch(() => undefined);
    return operation;
  }

  async sql<T>(sqlStrings: TemplateStringsArray, ...params: unknown[]): Promise<Results<T>> {
    return this.#runStatement(target => target.sql<T>(sqlStrings, ...params));
  }

  async exec(query: string, options?: QueryOptions): Promise<Array<Results>> {
    return this.#runStatement(target => target.exec(query, options));
  }

  async query<T>(query: string, params?: unknown[], options?: QueryOptions): Promise<Results<T>> {
    return this.#runStatement(target => target.query<T>(query, params, options));
  }

  async describeQuery(query: string, options?: QueryOptions): Promise<DescribeQueryResult> {
    return this.#getRuntime().describeQuery(query, options);
  }

  /**
   * 开一笔事务。
   *
   * @remarks
   * PGlite 在 `BEGIN` 之后先落盘一次，之前没写进 IndexedDB 的提交在这里补写。还写不进去时这笔事务按只读跑：
   * 读照常，看得见没落盘的提交；写一律拒绝，免得又攒一笔刷新就丢的提交。
   *
   * 读不能一起拒绝：变更事件靠提交之后回查变更行派发，活查询也要重查，读不了它们就停在旧状态。
   *
   * @throws {@link AiaoRxAdapterPGliteError} `STORAGE_NOT_WRITABLE`：写不进 IndexedDB，`callback` 里的写入没有执行，整笔回滚
   */
  async transaction<T>(callback: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.#getRuntime().transaction(async tx => {
      const failure = this.#flushFailure;
      this.#ranReadOnly = failure !== undefined;
      return failure ? runReadOnly(tx, failure.error, callback) : callback(tx);
    });
  }

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.#getRuntime().runExclusive(fn);
  }

  /**
   * 等已经提交的写入写进 IndexedDB。
   *
   * @remarks
   * PGlite 0.5.12 的 `transaction()` 执行 `COMMIT` 时跳过落盘，要等下一条普通语句才写，页面在那之前刷新会丢掉这次提交。
   * 它的 `syncToFs()` 又不能直接等：已有一次落盘在排队时它提前返回。PGlite 自己发起的落盘全部在查询锁里等完，
   * 所以这里也先拿到查询锁——此时没有落盘在排队，`syncToFs()` 从头写一遍，写的内容包含拿锁之前的全部提交；
   * 写的过程中也没有别的语句能改动数据目录。
   *
   * WAL 位置没有推进就没有新的提交，直接返回：只读事务不多等。轮到自己时别的事务可能还开着，
   * 已经中止的事务里什么语句都执行不了，读不了位置，那就照写。
   *
   * 内存库、OPFS 与 `relaxedDurability: true` 不等；刚跑完的事务是按只读跑的也不等。
   *
   * @throws {@link AiaoRxAdapterPGliteError} `DURABILITY_LOST`：没写进去（例如配额用满）。提交仍在本连接的内存里，
   *   下一次 {@link transaction} 或 `disconnect()` 会先补写
   */
  async flushCommits(): Promise<void> {
    if (!this.#flushesCommits || this.#ranReadOnly) return;
    const runtime = this.#getRuntime() as InThreadPGliteRuntime;
    try {
      await runtime.runExclusive(() => this.#flushWal(runtime));
    } catch (error) {
      throw durabilityLost(NOT_FLUSHED, error);
    }
  }

  /**
   * 上一次没写进 IndexedDB 时补写一遍，确认现在写得进去；没有失败过就不碰存储。
   *
   * @throws {@link AiaoRxAdapterPGliteError} `STORAGE_NOT_WRITABLE`：还写不进去
   */
  async assertStorageWritable(): Promise<void> {
    if (!this.#flushFailure) return;
    try {
      await this.#getRuntime().runExclusive(() => this.#flush());
    } catch (error) {
      throw storageNotWritable(error);
    }
  }

  /** 判断当前是否有其他存活客户端持有同一份持久化存储。 */
  hasStoragePeer(): boolean {
    if (!this.#storageKey) return false;
    const clients = storageClients.get(this.#storageKey);
    if (!clients) return false;
    for (const client of clients) {
      if (client !== this) return true;
    }
    return false;
  }

  /**
   * 独占运行时、做一次 `CHECKPOINT`，然后把 Emscripten 数据目录的遍历交给 `fn`。
   *
   * @remarks
   * 同时拿住 PGlite 的查询锁与事务锁：`fn` 运行期间没有任何语句能改动数据目录，
   * 于是它看到的就是 checkpoint 之后的一致快照。`fn` 越慢，数据库被挡住越久。
   *
   * 这两把锁只管得住本运行时。IndexedDB 存储上每个连接各有一份内存文件系统，别的连接（同页面的
   * 另一个实例、其他标签页或 Worker）提交后同步进 IndexedDB，却不会出现在本运行时的视图里，
   * 所以存储还有别的持有者、或本连接打开时 / 打开之后有过别的持有者（哪怕它们已经关闭）时，
   * 快照都不代表库的已提交状态，只能拒绝，重新连接后再备份。SQLite 各后端没有这个问题：
   * 所有连接共享同一个数据库文件。
   *
   * @param fn - 读取数据目录的回调
   * @returns `fn` 的结果
   * @throws AiaoRxBackupError `unsupported_combination` 运行时不在当前线程（OPFS-AHP Worker），或当前 PGlite 版本缺少快照依赖的内部件；
   * `target_busy` 同一份 IndexedDB 存储还有其他连接，或本连接打开以来有过其他连接；
   * `unsupported_combination` IndexedDB 存储所在环境没有 `navigator.locks.query()`
   */
  async snapshotDataDir<T>(fn: (items: AsyncIterable<PGliteDataDirItem>) => Promise<T>): Promise<T> {
    const runtime: unknown = this.#getRuntime();
    if (!(runtime instanceof PGlite)) {
      throw new AiaoRxBackupError('unsupported_combination', 'PGlite backup requires an in-thread runtime', {
        details: { field: 'dataDir', actual: this.#storageKey }
      });
    }
    const pg = requirePGliteExclusiveInternals(runtime);
    return pg._runExclusiveTransaction(() =>
      pg._runExclusiveQuery(async () => {
        // 在独占区里判定：之后才连上的实例从 IndexedDB 读到的状态不晚于本快照，它的提交都在备份点之后。
        await this.#assertSoleStorageHolder();
        await pg.execProtocol(protocol.serialize.query('CHECKPOINT'), { syncToFs: false });
        return fn(walkEmscriptenDataDir(pg.Module.FS));
      })
    );
  }

  /**
   * 创建 live query，借助 @electric-sql/pglite/live 插件。
   * 依赖 init() 时已加载的 `live` extension。
   */
  async liveQuery<T>(
    query: string,
    params?: unknown[] | null,
    callback?: (results: Results<T>) => void
  ): Promise<LiveQuery<T>> {
    return this.#getRuntime().live.query<T>(query, params ?? null, callback);
  }

  /**
   * 立即冲刷未发送的 NOTIFY 事件，绕过 16ms 防抖。
   *
   * 用于测试断言"事件已分发"的场景，或在关键路径（事务提交后）需要立即感知变更。
   *
   * @returns 调用时是否存在待处理事件
   */
  async flushPendingNotifications(): Promise<boolean> {
    await new Promise<void>(resolve => setTimeout(resolve, this.#batcher.batchTimeout));
    const hasPendingNotifications = this.#batcher.pendingCount > 0 || this.#batcher.hasScheduledFlush;

    if (this.#isDisconnecting) this.#batcher.clear();
    else this.#batcher.flush();

    await nextMicroTask();
    return hasPendingNotifications;
  }

  /**
   * 安全断开 PGlite 连接：取消订阅、清空待处理事件、`syncToFs` 后 close。
   *
   * 在 `relaxedDurability` + IDBFS 后端下，必须先 `syncToFs` 把 cursor 写回，
   * 否则关闭后 Emscripten 残余回调会抛 `InvalidStateError`。
   * durability flush 失败时仍会释放全部资源，随后抛出 `DURABILITY_LOST`。
   */
  disconnect(): Promise<void> {
    return this.#enqueueClose(true);
  }

  /**
   * 跳过 durability flush，直接取消订阅并关闭 runtime。
   * 调用方必须显式接受尚未落盘的数据可能丢失。
   */
  forceClose(): Promise<void> {
    return this.#enqueueClose(false);
  }

  /**
   * 返回底层 PostgreSQL 版本字符串（执行 `SELECT version()`）。
   *
   * 主要用于诊断与日志，不要在热路径调用。
   */
  async version() {
    const version = await this.query<{ version: string }>('SELECT version()');
    return version.rows[0].version;
  }

  async #initialize(dbName: string, options: PGliteClientOptions): Promise<void> {
    if (this.#pglite) await this.#releaseRuntime(true, false);

    this.#state = 'initializing';
    this.#dbName = dbName;
    this.#isDisconnecting = false;
    try {
      const { dataDir, relaxedDurability } = resolvePGliteInitOptions(dbName, options);
      this.#flushesCommits = (dataDir?.startsWith('idb://') ?? false) && !relaxedDurability;
      this.#durableWalPosition = undefined;
      this.#flushFailure = undefined;
      this.#ranReadOnly = false;
      this.#storageLock = await acquireStorageLock(dataDir);
      this.#storageView = await openStorageView(dataDir);
      const runtime = await createPGliteRuntime(dbName, options, this.#serverExtensions);
      this.#pglite = runtime;
      if (this.#flushesCommits) this.#takeOverFlush(runtime as InThreadPGliteRuntime);

      // 仅订阅系统表的通知，避免误处理 liveQuery 等内部频道。
      const watchTables = ['rx_change', 'rx_branch', 'rx_migration'];
      for (const table of watchTables) {
        const channel = `${table}_notify`;
        const unsubscribe = await runtime.listen(channel, payload => {
          if (this.#isDisconnecting) return;
          this.#batcher.accept(channel, payload);
        });
        this.#notificationUnsubscribes.push(unsubscribe);
      }

      this.#storageKey = resolvePGliteInitOptions(dbName, options).dataDir;
      if (this.#storageKey) {
        const clients = storageClients.get(this.#storageKey) ?? new Set<PGliteClient>();
        clients.add(this);
        storageClients.set(this.#storageKey, clients);
      }
      this.#state = 'ready';
    } catch (error) {
      await this.#releaseRuntime(false, false).catch(() => undefined);
      throw error;
    }
  }

  /**
   * 接管 PGlite 自己发起的落盘，每次都记下成没成。
   *
   * @remarks
   * PGlite 在 `BEGIN` 之后、以及事务外的每条语句之后落盘。失败若照抛，出去的是浏览器的原始错误：事务留在打开的状态，
   * 读到的结果也丢了。所以只记下来、不抛，由 {@link PGliteClient.transaction} 与 {@link PGliteClient.#runStatement}
   * 决定怎么报；`live` 扩展直接用运行时，它的刷新于是照常。
   */
  #takeOverFlush(runtime: InThreadPGliteRuntime): void {
    this.#syncToFs = runtime.syncToFs.bind(runtime);
    runtime.syncToFs = () => this.#flush().catch(() => undefined);
  }

  /**
   * 跑一条事务外的语句。
   *
   * @remarks
   * 已知写不进 IndexedDB 时按只读跑，与 {@link PGliteClient.transaction} 同一个口径。跑完才发现写不进去时，语句已经
   * 自动提交，这里却不知道它是读是写：按只读再跑一遍，跑得通就是读，结果照常返回；被拒就是写，报 `DURABILITY_LOST`。
   */
  async #runStatement<T>(run: (target: StatementTarget) => Promise<T>): Promise<T> {
    const runtime = this.#getRuntime();
    const refusal = await this.assertStorageWritable().then(
      () => undefined,
      (error: Error) => error
    );
    if (refusal) return runtime.transaction(tx => runReadOnly(tx, refusal.cause, run));

    const result = await run(runtime);
    const failure = this.#flushFailure;
    if (!failure) return result;
    await runtime
      .transaction(tx => runReadOnly(tx, failure.error, run))
      .catch(() => {
        throw durabilityLost(NOT_FLUSHED, failure.error);
      });
    return result;
  }

  /** 写一遍 IndexedDB，并记下成没成。 */
  async #flush(): Promise<void> {
    try {
      await this.#syncToFs();
      this.#flushFailure = undefined;
    } catch (error) {
      this.#flushFailure = { error };
      throw error;
    }
  }

  /** 在查询锁里调用：WAL 有新的提交就落盘一次。 */
  async #flushWal(runtime: InThreadPGliteRuntime): Promise<void> {
    const position = runtime.isInTransaction() ? undefined : await readWalPosition(runtime);
    if (position !== undefined && position === this.#durableWalPosition) return;
    await this.#flush();
    this.#durableWalPosition = position;
  }

  #enqueueLifecycle(operation: () => Promise<void>): Promise<void> {
    const task = this.#lifecycleQueue.then(operation);
    this.#lifecycleQueue = task.catch(() => undefined);
    return task;
  }

  #enqueueClose(flushDurability: boolean): Promise<void> {
    this.#closeVersion = ++this.#lifecycleVersion;
    return this.#enqueueLifecycle(() => this.#releaseRuntime(flushDurability, true));
  }

  async #releaseRuntime(flushDurability: boolean, removeEventListeners: boolean): Promise<void> {
    const runtime = this.#pglite;
    this.#state = 'closing';
    this.#isDisconnecting = true;
    this.#clearPendingNotifications();

    const unsubscriptions = this.#notificationUnsubscribes.splice(0);
    await Promise.allSettled(unsubscriptions.map(unsubscribe => Promise.resolve().then(unsubscribe)));
    if (removeEventListeners) this.removeAllEventListeners();

    let durabilityFailed = false;
    let durabilityError: unknown;
    let closeFailed = false;
    let closeError: unknown;
    if (runtime && flushDurability) {
      try {
        await (this.#flushesCommits ? this.#flush() : runtime.syncToFs());
      } catch (error) {
        durabilityFailed = true;
        durabilityError = error;
      }
    }

    // PGlite 的 IdbFs.closeFs 关不上它自己那条 IndexedDB 连接（键对不上，见 idbConnectionOf）：
    // close() 会拆掉 Module，所以先拿住、关完之后亲手关，库之后才删得掉
    const idbConnection =
      this.#storageKey?.startsWith('idb://') ?
        idbConnectionOf(runtime as PGlite | undefined, this.#storageKey.slice('idb://'.length))
      : undefined;
    try {
      await runtime?.close();
    } catch (error) {
      closeFailed = true;
      closeError = error;
    } finally {
      idbConnection?.close();
      const worker = runtime ? runtimeWorkers.get(runtime) : undefined;
      try {
        worker?.terminate();
      } catch (error) {
        if (!closeFailed) {
          closeFailed = true;
          closeError = error;
        }
      } finally {
        if (runtime) runtimeWorkers.delete(runtime);
      }
      if (this.#pglite === runtime) this.#pglite = undefined;
      this.#removeStorageClient();
      await this.#storageLock?.release();
      this.#storageLock = undefined;
      this.#state = 'closed';
    }

    if (durabilityFailed) {
      throw durabilityLost('PGlite durability flush failed before close', durabilityError);
    }
    if (closeFailed) throw closeError;
  }

  #clearPendingNotifications(): void {
    this.#batcher.clear();
  }

  #removeStorageClient(): void {
    this.#storageView = undefined;
    if (!this.#storageKey) return;
    const clients = storageClients.get(this.#storageKey);
    clients?.delete(this);
    if (clients?.size === 0) storageClients.delete(this.#storageKey);
    this.#storageKey = undefined;
  }

  async #assertSoleStorageHolder(): Promise<void> {
    const storageKey = this.#storageKey;
    if (!storageKey?.startsWith('idb://')) return;
    // 同 realm 的对端直接看登记表；其他标签页 / Worker 只能从共享锁的持有数看出来（本连接自己占一把）。
    if (this.hasStoragePeer() || (await countPGliteStorageHolders(storageKey)) > 1) {
      throw new AiaoRxBackupError(
        'target_busy',
        `PGlite storage "${storageKey}" is open in another connection whose commits this backup cannot see`,
        { details: { field: 'dataDir', actual: storageKey } }
      );
    }
    // 此刻没有对端还不够：打开时就有对端、或打开之后有人来过又走了，它们的提交都不在本连接的视图里。
    const view = this.#storageView;
    if (view?.alone && (await readPGliteStorageGeneration(storageKey)) === view.generation) return;
    throw new AiaoRxBackupError(
      'target_busy',
      `PGlite storage "${storageKey}" was shared with another connection since this one opened; reconnect before backing up`,
      { details: { field: 'dataDir', actual: storageKey } }
    );
  }

  #getRuntime(): PGliteRuntime {
    if (this.#pglite) return this.#pglite;
    throw new AiaoRxAdapterPGliteError(`PGlite client is not ready (state: ${this.#state})`, 'CLIENT_NOT_READY');
  }
}
