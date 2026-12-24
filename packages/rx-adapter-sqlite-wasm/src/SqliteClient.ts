import type {
  SqliteBlankDatabase,
  SqliteChangeEvent,
  SQLiteCompatibleType,
  SqliteResult
} from '@aiao/rx-adapter-sqlite-core';
import {
  AiaoRxAdapterSqliteError,
  BATCH_TIMEOUT,
  type ChangeRecordEvent,
  DEFAULT_BATCH_TIMEOUT,
  DEFAULT_CACHE_SIZE_KB,
  describeSqliteDatabase,
  FTS_BIGRAM_SQL_FUNCTION_NAMES,
  get_cached_regexp,
  indexTextForFts,
  isOpfsAccessHandleBusy,
  MAX_BATCH_WAIT_MS,
  releaseComlinkProxy,
  releaseOpfsCoopSyncHandles,
  retryWhileSqliteBusy,
  SQLiteChangeType,
  validateSqliteNumericOption,
  WATCH_TABLES
} from '@aiao/rx-adapter-sqlite-core';
import { AsyncQueueExecutor, EventDispatcher, type EventListener, get } from '@aiao/utils';
import { executeHelper } from './execute_helper.js';
import type { SQLiteAPI } from './sqlite-api.type.js';
import { sqliteLoad } from './sqlite-load.utils.js';
import type { LoadModuleOptions } from './sqlite.interface.js';

// SQLite 常量内联（@subframe7536/sqlite-wasm/constant 运行时由 wa-sqlite 提供，但类型未导出）
const SQLITE_UTF8 = 1;
const SQLITE_DETERMINISTIC = 0x800;
const OPFS_EXECUTE_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1600] as const;

const isOpfsAccessHandleError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('createSyncAccessHandle') || message.includes('Access Handles cannot be created');
};

const executeOpfsWithRetry = async <T>(execute: () => Promise<T>, fileName: string): Promise<T> => {
  let lastError: unknown;
  for (const delay of OPFS_EXECUTE_RETRY_DELAYS_MS) {
    try {
      return await execute();
    } catch (error) {
      if (!isOpfsAccessHandleError(error)) throw error;
      lastError = error;
      await new Promise<void>(resolve => setTimeout(resolve, delay));
      if (!(await isOpfsAccessHandleBusy(fileName))) return await execute();
    }
  }
  throw lastError;
};

export { BATCH_TIMEOUT };

export interface SqliteClientEvents {
  [SQLiteChangeType.SQLITE_DELETE]: SqliteChangeEvent;
  [SQLiteChangeType.SQLITE_INSERT]: SqliteChangeEvent;
  [SQLiteChangeType.SQLITE_UPDATE]: SqliteChangeEvent;
}

/** `idb` 在 `shared+hint` 锁策略下的写事务开始语句（见 {@link SqliteClient.beginTransactionSql}）。 */
const WRITE_HINT_BEGIN_SQL = 'PRAGMA write_hint;\nBEGIN IMMEDIATE;';
/** `idb` 在 `shared+hint` 锁策略下的系统迁移事务开始语句。 */
const WRITE_HINT_SYSTEM_MIGRATION_BEGIN_SQL = 'PRAGMA write_hint;\nBEGIN EXCLUSIVE;';

/**
 * 已打开的连接句柄
 *
 * 只在 `#init_sqlite` 完整成功后发布，未发布即代表「未初始化」——
 * 让 disconnect / execute 的守卫可以判定状态，而不是裸访问未赋值字段。
 */
interface SqliteConnection {
  readonly sqlite: SQLiteAPI;
  readonly db: number;
  /**
   * 在 SQLite 连接关闭后释放 VFS。IndexedDB 在此关闭连接，OPFS 在此交还同步访问句柄与临时目录的锁。
   */
  readonly closeVfs: () => void | Promise<void>;
}

/** 持有者带键登记的监听；三类变更的事件数据同形 */
type OwnedListener = EventListener<SqliteChangeEvent>;

/**
 * 一次 `init` 打开的是哪个库、用什么资源与锁配置打开
 *
 * @remarks
 * SharedWorker 上每个标签页的适配器都对同一个客户端调一次 `init`：只有身份等价的调用能共享
 * 这条连接。身份不同还「成功」时，第二个逻辑库读写的是第一个库，适配器按各自库名算的跨标签页
 * 锁也互不相干（RV-01a1bb467e017517894b50101207f734）。
 */
interface ClientIdentity {
  readonly dbName: string;
  readonly vfs: LoadModuleOptions['vfs'];
  readonly wasmUrl: string | undefined;
  readonly readonly: boolean;
  readonly idbLockPolicy: LoadModuleOptions['idbLockPolicy'];
  readonly idbLockTimeout: number | undefined;
  readonly worker: boolean;
  readonly sharedWorker: boolean;
  readonly cacheSizeKb: number;
  readonly batchTimeout: number;
  /** `fs-handle` 的根目录：句柄经 postMessage 传来时每次都是新对象，按 `isSameEntry` 比 */
  readonly fsRoot: FileSystemDirectoryHandle | undefined;
}

/** 已打开的是 `idb`、锁策略是 `shared+hint`（两者都是默认值）：写事务要先发写提示（见 {@link SqliteClient.beginTransactionSql}）。 */
const writeHint = (identity: ClientIdentity | undefined): boolean =>
  !!identity && (identity.vfs ?? 'idb') === 'idb' && (identity.idbLockPolicy ?? 'shared+hint') === 'shared+hint';

const IDENTITY_FIELDS = [
  'dbName',
  'vfs',
  'wasmUrl',
  'readonly',
  'idbLockPolicy',
  'idbLockTimeout',
  'worker',
  'sharedWorker',
  'cacheSizeKb',
  'batchTimeout'
] as const satisfies readonly (keyof ClientIdentity)[];

const identityOf = (dbName: string, options: LoadModuleOptions): ClientIdentity => ({
  dbName,
  vfs: options.vfs,
  wasmUrl: options.wasmUrl,
  readonly: options.readonly === true,
  idbLockPolicy: options.idbLockPolicy,
  idbLockTimeout: options.idbLockTimeout,
  worker: options.worker === true,
  sharedWorker: options.sharedWorker === true,
  cacheSizeKb: validateSqliteNumericOption('cacheSizeKb', options.cacheSizeKb, DEFAULT_CACHE_SIZE_KB),
  batchTimeout: validateSqliteNumericOption('batchTimeout', options.batchTimeout, DEFAULT_BATCH_TIMEOUT, {
    allowZero: true
  }),
  fsRoot: options.fsRoot
});

const sameFsRoot = async (
  current: FileSystemDirectoryHandle | undefined,
  requested: FileSystemDirectoryHandle | undefined
): Promise<boolean> => {
  if (current === requested) return true;
  if (current === undefined || requested === undefined) return false;
  return current.isSameEntry(requested);
};

/**
 * 只放行与已打开（或正在打开）的连接身份等价的 `init`。
 *
 * @throws {@link AiaoRxAdapterSqliteError} 任一字段不同，消息列出全部冲突字段
 */
const assertSameIdentity = async (current: ClientIdentity, requested: ClientIdentity): Promise<void> => {
  const conflicts: string[] = IDENTITY_FIELDS.filter(field => current[field] !== requested[field]);
  if (!(await sameFsRoot(current.fsRoot, requested.fsRoot))) conflicts.push('fsRoot');
  if (conflicts.length === 0) return;
  throw new AiaoRxAdapterSqliteError(`rx-adapter-sqlite-wasm conflicting initialization: ${conflicts.join(', ')}`);
};

/**
 * 关掉一条连接：数据库与打开它的 VFS 分别尝试，一个失败不跳过另一个。
 *
 * @remarks
 * IndexedDB 系 VFS 的连接只在 `vfs.close()` 里关；关库一失败就跳过它，句柄留着，之后的
 * `deleteDatabase` 一直 `blocked`，而客户端已经交出了连接、再也没有补关的入口。
 *
 * @throws 只有一步失败时原样抛出；两步都失败时抛 `AggregateError`（先库后 VFS）
 */
const closeConnection = async (sqlite: SQLiteAPI, db: number, closeVfs: () => void | Promise<void>): Promise<void> => {
  const errors: unknown[] = [];
  try {
    await sqlite.close(db);
  } catch (error) {
    errors.push(error);
  }
  try {
    await closeVfs();
  } catch (error) {
    errors.push(error);
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'sqlite-wasm failed to close the database and its VFS');
};

export class SqliteClient extends EventDispatcher<SqliteClientEvents> {
  // SQLite 后端
  #connection?: SqliteConnection;
  #is_init = false;
  #is_disconnecting = false;
  #is_disconnected = false;
  #disconnect_error?: unknown;
  /** 唯一的 disconnect 结果；并发调用共享它（SWM-001）。 */
  #disconnect_promise: Promise<void> | undefined;
  #init_promise?: Promise<void>;
  /** 已打开或正在打开的连接的身份；断开、初始化失败时清掉 */
  #identity?: ClientIdentity;
  readonly #queue = new AsyncQueueExecutor(1);
  #pending_events: ChangeRecordEvent[] = [];
  #change_events_muted = false;
  #batch_timer?: ReturnType<typeof setTimeout>;
  #max_wait_timer?: ReturnType<typeof setTimeout>;
  #batch_timeout: number = DEFAULT_BATCH_TIMEOUT;
  /** 带持有者键 `init` 过、还没交还的持有者 */
  readonly #owners = new Set<string>();
  /** 每个持有者带键登记的监听，交还时按它摘 */
  readonly #owner_listeners = new Map<string, Array<readonly [keyof SqliteClientEvents, OwnedListener]>>();

  /**
   * 初始化数据库
   *
   * @param dbName - 数据库名称（不含 .sqlite 扩展名）
   * @param options - 加载选项
   * @param owner - 持有者键：SharedWorker 上每个标签页的适配器各给一个，交还时凭它（{@link SqliteClient.release}）
   * @throws disconnect 进行中的客户端不可初始化
   * @throws {@link AiaoRxAdapterSqliteError} 客户端已打开（或正在打开）另一个身份的库：库名、VFS、只读、资源与锁配置
   *   任一不同都拒绝，不登记持有者；断开之后才能换库
   */
  async init(dbName: string, options: LoadModuleOptions, owner?: string): Promise<void> {
    if (this.#is_disconnecting) {
      throw new Error('SqliteClient is disconnecting');
    }
    if (this.#disconnect_error) {
      throw new Error('SqliteClient previous disconnect failed; create a new client', {
        cause: this.#disconnect_error
      });
    }
    const identity = identityOf(dbName, options);
    const opened = this.#is_init ? Promise.resolve() : this.#init_promise;
    if (opened && this.#identity) {
      await assertSameIdentity(this.#identity, identity);
      await opened;
      this.#hold(owner);
      return;
    }

    // 失败时 #is_init 保持 false、身份清掉，允许换配置重试；并发的等价调用复用同一 promise
    this.#identity = identity;
    this.#init_promise = (async () => {
      this.#batch_timeout = identity.batchTimeout;
      await this.#init_sqlite(dbName, options, identity.cacheSizeKb);
      this.#is_init = true;
      this.#is_disconnected = false;
    })();

    try {
      await this.#init_promise;
    } catch (error) {
      this.#identity = undefined;
      throw error;
    } finally {
      this.#init_promise = undefined;
    }
    this.#hold(owner);
  }

  /**
   * 登记变更监听。
   *
   * @param type - 变更类型
   * @param listener - 监听器
   * @param owner - 登记它的持有者；给了的话交还时一并摘掉（{@link SqliteClient.release}）
   */
  override addEventListener<T extends keyof SqliteClientEvents>(
    type: T,
    listener: EventListener<SqliteClientEvents[T]>,
    owner?: string
  ): void {
    super.addEventListener(type, listener);
    if (owner === undefined) return;
    const listeners = this.#owner_listeners.get(owner) ?? [];
    listeners.push([type, listener as OwnedListener]);
    this.#owner_listeners.set(owner, listeners);
  }

  /**
   * 一个持有者退出：摘掉它带键登记的监听，交还它那一份持有；最后一份交还时断开，之后还能再 `init`（US-314 B2.3b）。
   *
   * @param owner - `init` 时给的持有者键；没持有过的、已经交还过的只摘监听
   *
   * @remarks
   * SharedWorker 里只有这一个客户端，每个标签页都连着它：一个标签页断开只交还自己那一份，不关别人还在用的连接。
   * 监听经 Comlink 传进来时是 worker 里新造的代理，摘下之后一并释放，标签页那头暴露监听的端口随之关掉。
   */
  async release(owner: string): Promise<void> {
    for (const [type, listener] of this.#owner_listeners.get(owner) ?? []) {
      this.removeEventListener(type, listener);
      releaseComlinkProxy(listener);
    }
    this.#owner_listeners.delete(owner);
    if (!this.#owners.delete(owner) || this.#owners.size > 0) return;
    await this.disconnect();
  }

  /**
   * 连接上有没结束的事务就回滚它（US-314 B2.3b）。
   *
   * @returns 回滚了为 `true`；连接本来就在自动提交状态为 `false`
   * @throws 客户端未初始化或已断开
   *
   * @remarks
   * 排在已经送到这个客户端的语句后面判：死掉的标签页送来的语句先跑完，再看它留下的事务还开着没有。
   * 调用方要拿着跨标签页的锁，否则回滚的可能是别的标签页正在跑的事务。
   */
  async rollbackOrphanTransaction(): Promise<boolean> {
    const { sqlite, db } = this.#ready_connection();
    return this.#queue.addTask(async () => {
      if (sqlite.get_autocommit(db) !== 0) return false;
      await executeHelper(sqlite, db, 'ROLLBACK');
      return true;
    });
  }

  /**
   * 获取 SQLite 版本号
   */
  async version(): Promise<string> {
    const version = await this.execute('SELECT sqlite_version()');
    return get(version, 'results[0].rows[0][0]');
  }

  /**
   * 暂停 / 恢复变更事件采集。
   *
   * @param muted - `true` 时 update hook 直接忽略写入，不入批也不派发
   *
   * @remarks
   * 静音是整个客户端的，不分持有者；SharedWorker 传输不支持恢复，共用的客户端不会被静音。
   */
  setChangeEventsMuted(muted: boolean): void {
    this.#change_events_muted = muted;
  }

  /**
   * 在同一个模块上开一条临时 `:memory:` 连接，描述引擎新建空库本来的样子。
   *
   * @returns 空库的对象列表与描述
   * @throws Error 客户端未初始化
   */
  async describeBlankDatabase(): Promise<SqliteBlankDatabase> {
    const connection = this.#connection;
    if (!connection) throw new Error('SqliteClient is not initialized');
    const { sqlite } = connection;
    const blank = await sqlite.open_v2(':memory:');
    try {
      return await describeSqliteDatabase({ execute: (sql, bindings) => executeHelper(sqlite, blank, sql, bindings) });
    } finally {
      await sqlite.close(blank);
    }
  }

  /**
   * 事务开始语句。`idb` 在 `shared+hint` 锁策略（默认）下先发 `PRAGMA write_hint`：VFS 由共享锁升到保留锁是「拿不到就立即失败」
   * （免得两个持共享锁的连接互等），同一个库文件的另一条连接（另一个标签页）正在写时，延迟取锁的 `BEGIN` 会在事务中途的第一条写语句上
   * 撞锁；有了写提示，VFS 在取共享锁之前先排队拿写提示锁，写者在起点排队，`IMMEDIATE` 再把保留锁挪到起点。与 wa-sqlite 适配器相同。
   */
  beginTransactionSql(): string {
    return writeHint(this.#identity) ? WRITE_HINT_BEGIN_SQL : 'BEGIN;';
  }

  /** 系统迁移事务的开始语句（最高强度的锁；写提示同 {@link SqliteClient.beginTransactionSql}）。 */
  beginSystemMigrationTransactionSql(): string {
    return writeHint(this.#identity) ? WRITE_HINT_SYSTEM_MIGRATION_BEGIN_SQL : 'BEGIN EXCLUSIVE;';
  }

  /**
   * 断开数据库连接
   *
   * 幂等：重复调用只关闭一次连接；未初始化时是安全空操作。
   * init 进行中调用会先等待其结束，避免漏关刚打开的连接。
   *
   * 排空执行队列后同步派发最后一批已提交变更。
   * 监听器异常会被记录，但不会阻断连接关闭。
   */
  disconnect(): Promise<void> {
    // SWM-001：并发调用必须共享**同一个**完成/失败结果。
    // 早先是「先置 `#is_disconnected = true`，后来者直接 return」——
    // 第二个调用在首个 close 还挂着时就 resolve，等于向调用方宣告「连接已关闭」，
    // 而底层连接仍开着、且首个 close 之后还可能失败。
    if (this.#disconnect_promise) return this.#disconnect_promise;

    const promise = this.#performDisconnect();
    this.#disconnect_promise = promise;
    void promise.then(
      () => {
        if (this.#disconnect_promise === promise) this.#disconnect_promise = undefined;
      },
      () => undefined
    );
    return promise;
  }

  /**
   * 执行 SQL 语句
   *
   * 所有查询自动排队，保证串行执行避免并发冲突
   *
   * @throws 客户端未初始化或已断开
   */
  async execute(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    const connection = this.#ready_connection();
    const execute = () => executeHelper(connection.sqlite, connection.db, sql, bindings);
    const identity = this.#identity;
    return this.#queue.addTask(
      identity?.vfs === 'opfs' ? () => executeOpfsWithRetry(execute, `${identity.dbName}.sqlite`) : execute
    );
  }

  #hold(owner: string | undefined): void {
    if (owner !== undefined) this.#owners.add(owner);
  }

  /** 已打开的连接；断开了、还没初始化都抛 */
  #ready_connection(): SqliteConnection {
    if (this.#is_disconnecting || this.#is_disconnected) {
      throw new Error('SqliteClient has been disconnected');
    }
    const connection = this.#connection;
    if (!connection) {
      throw new Error('SqliteClient is not initialized');
    }
    return connection;
  }

  async #performDisconnect(): Promise<void> {
    this.#is_disconnecting = true;
    this.#is_disconnected = true;

    try {
      this.#clear_batch_timers();

      if (this.#init_promise) {
        // init 失败的错误归调用 init 的一方，这里只关心连接是否需要关闭
        await this.#init_promise.catch(() => undefined);
      }

      const connection = this.#connection;
      if (connection) {
        this.#connection = undefined;
        await this.#queue.waitForAll();
        connection.sqlite.update_hook(connection.db, () => undefined);
        this.#clear_batch_timers();
        this.#flush_pending_events();
        await closeConnection(connection.sqlite, connection.db, connection.closeVfs);
      }
      this.#is_init = false;
    } catch (error) {
      this.#is_init = false;
      this.#disconnect_error = error;
      throw error;
    } finally {
      this.#identity = undefined;
      this.removeAllEventListeners();
      this.#owners.clear();
      this.#owner_listeners.clear();
      this.#is_disconnecting = false;
    }
  }

  async #init_sqlite(dbName: string, options: LoadModuleOptions, cacheSize: number): Promise<void> {
    const core = await sqliteLoad(dbName, options);
    const { sqlite, pointer: db, vfs } = core;
    const closeVfs = options.vfs === 'opfs' ? () => releaseOpfsCoopSyncHandles(vfs) : () => vfs.close();

    try {
      this.#register_custom_functions(sqlite, db);

      // 初始化 PRAGMA 直接走 executeHelper：此刻连接尚未发布，execute() 会被守卫拒绝。
      // 设 cache_size 要先读表结构、拿共享锁，会撞上别的连接占着的锁；整批都是连接级设置，重来安全（US-249）
      await retryWhileSqliteBusy(() =>
        executeHelper(
          sqlite,
          db,
          `
        PRAGMA temp_store = memory;
        PRAGMA foreign_keys = ON;
        PRAGMA cache_size = -${cacheSize};
      `
        )
      );

      sqlite.update_hook(db, (type, dbName, tableName, rowId) => {
        if (this.#change_events_muted || !dbName || !tableName || !WATCH_TABLES.has(tableName)) return;

        this.#pending_events.push({ type, dbName, tableName, rowId });
        this.#schedule_batch_send();
      });

      this.#connection = { sqlite, db, closeVfs };
    } catch (initializationError) {
      try {
        await closeConnection(sqlite, db, closeVfs);
      } catch (cleanupError) {
        throw new AggregateError(
          [initializationError, cleanupError],
          'sqlite-wasm initialization failed and connection cleanup failed',
          { cause: cleanupError }
        );
      }
      throw initializationError;
    }
  }

  /**
   * 调度批量发送。
   *
   * 防抖 + 硬上限：`#batch_timer` 每次新事件都会重置（合并连续变更）；
   * `#max_wait_timer` 只在批次首个事件时启动一次、不随后续事件重置，
   * 保证持续写入下最多 {@link MAX_BATCH_WAIT_MS} 后必定强制 flush 一次，
   * 否则纯 debounce 在写入间隔小于 batchTimeout 时会永不触发。
   */
  #schedule_batch_send(): void {
    if (this.#is_disconnecting) return;
    if (this.#batch_timer) {
      clearTimeout(this.#batch_timer);
    }
    this.#batch_timer = setTimeout(() => this.#flush_now(), this.#batch_timeout);

    if (!this.#max_wait_timer) {
      this.#max_wait_timer = setTimeout(() => this.#flush_now(), MAX_BATCH_WAIT_MS);
    }
  }

  #flush_now(): void {
    this.#clear_batch_timers();
    this.#flush_pending_events();
  }

  #clear_batch_timers(): void {
    if (this.#batch_timer) {
      clearTimeout(this.#batch_timer);
      this.#batch_timer = undefined;
    }
    if (this.#max_wait_timer) {
      clearTimeout(this.#max_wait_timer);
      this.#max_wait_timer = undefined;
    }
  }

  /**
   * 刷新待发送事件
   * 将同类型、同表的事件合并后分发
   */
  #flush_pending_events(): void {
    const pending = this.#pending_events;
    if (pending.length === 0) return;

    // 先摘走整批：监听器抛错时这批事件已经出队，不会在下次 flush 里被重放
    this.#pending_events = [];

    const grouped = Object.groupBy(pending, event => `${event.type}_${event.dbName}_${event.tableName}`);

    for (const events of Object.values(grouped)) {
      if (!events || events.length === 0) continue;
      this.#dispatch_group(events);
    }
  }

  /**
   * 分发单个分组
   *
   * 监听器抛出的错误属于监听器自身的缺陷：就地记录并继续，
   * 否则它会中断后续分组的分发，并从 setTimeout 回调逃逸成 unhandled error。
   */
  #dispatch_group(events: readonly ChangeRecordEvent[]): void {
    const first = events[0];
    try {
      this.dispatchEvent(first.type, {
        type: first.type,
        dbName: first.dbName,
        tableName: first.tableName,
        rowIds: events.map(e => e.rowId),
        recordAt: new Date()
      });
    } catch (error) {
      console.error(`SqliteClient: change listener for "${first.tableName}" threw`, error);
    }
  }

  /**
   * 注册自定义 SQL 函数
   *
   * 扩展 SQLite 功能，添加 JavaScript 正则表达式支持：
   * - `regexp(pattern, text)` - 正则匹配
   * - `regexp_replace(pattern, text, replacement[, flags])` - 正则替换
   *
   * @remarks
   * 契约（有意降级，与 `Oo1ClientBase#register_custom_functions` 逐条对齐，测试锁定）：
   * - `regexp` 编译/匹配失败 → warn + `0`（不匹配）
   * - `regexp_replace` 失败 → warn + 原文；参数不足 → `''`
   *
   * 回调由 `sqlite3_step` 执行途中调用，底层 `create_function` 既没有 try/catch，
   * 也不会把异常转成 `sqlite3_result_error`。让 JS 异常穿过 wasm 栈帧会使运行时处于
   * 不一致状态；同时不降级还会造成同一条 SQL 在两类 adapter 上行为分叉。
   * 调用方若需严格失败，应在应用层校验 pattern，而非依赖 SQL 抛错。
   */
  #register_custom_functions(sqlite3: SQLiteAPI, db: number): void {
    fun_regexp(sqlite3, db);
    fun_regexp_replace(sqlite3, db);
    fun_fts_bigram(sqlite3, db);
  }
}

function fun_regexp(sqlite3: SQLiteAPI, db: number): void {
  sqlite3.create_function(db, 'regexp', 2, SQLITE_UTF8 | SQLITE_DETERMINISTIC, 0, (context, values) => {
    const pattern = sqlite3.value_text(values[0]);
    try {
      // `value_text` 对 SQL NULL 返回 null；与 Oo1ClientBase 的 String() 强转对齐（null → "null"）。
      const re = get_cached_regexp(String(pattern));
      sqlite3.result(context, re.test(String(sqlite3.value_text(values[1]))) ? 1 : 0);
    } catch (error) {
      console.warn(`[SqliteClient] regexp(${pattern}) failed:`, error);
      sqlite3.result(context, 0);
    }
  });
}

/**
 * 注册 `rx_fts_bigram(text)`：FTS5 写入侧的 CJK bigram 变换。
 *
 * @remarks
 * 由 `@aiao/rx-plugin-search` 生成的 FTS trigger 与 backfill SQL 调用。
 * 与查询侧 `compileCjkToken` 共用 `@aiao/rx-adapter-sqlite-core` 里的同一份实现——
 * 两侧切分方式只要不一致，索引就整体失配。
 * `NULL` 原样返回（FTS5 视作空内容），非 CJK 文本零改动。
 *
 * 改名之前的旧函数名用同一份实现一并注册（`FTS_BIGRAM_SQL_FUNCTION_NAMES`）：升级过来的库里已落盘的 FTS trigger
 * 按旧名调用，只注册现名的话之后每次业务写入都报 `no such function`。
 */
function fun_fts_bigram(sqlite3: SQLiteAPI, db: number): void {
  for (const name of FTS_BIGRAM_SQL_FUNCTION_NAMES) {
    sqlite3.create_function(db, name, 1, SQLITE_UTF8 | SQLITE_DETERMINISTIC, 0, (context, values) => {
      const value = sqlite3.value_text(values[0]);
      sqlite3.result(context, value === null ? null : indexTextForFts(value));
    });
  }
}

/**
 * 注册 regexp_replace(pattern, text, replacement[, flags]) 函数
 */
function fun_regexp_replace(sqlite3: SQLiteAPI, db: number): void {
  sqlite3.create_function(db, 'regexp_replace', -1, SQLITE_UTF8 | SQLITE_DETERMINISTIC, 0, (context, values) => {
    if (values.length < 3) {
      sqlite3.result(context, '');
      return;
    }

    const pattern = sqlite3.value_text(values[0]);
    const text = sqlite3.value_text(values[1]);
    try {
      const replacement = sqlite3.value_text(values[2]);
      const flags = values.length > 3 ? sqlite3.value_text(values[3]) : '';
      sqlite3.result(
        context,
        String(text).replace(get_cached_regexp(String(pattern), String(flags)), String(replacement))
      );
    } catch (error) {
      console.warn(`[SqliteClient] regexp_replace(${pattern}) failed:`, error);
      sqlite3.result(context, String(text));
    }
  });
}
