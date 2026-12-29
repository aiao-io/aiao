import type {
  AiaoRxChange,
  AiaoRxMutationsMap,
  ColumnDefaults,
  EntityMetadata,
  EntityType,
  IRepository,
  RawQueryResult,
  SwitchVersionActions,
  TransactionExecutor,
  TransactionExecutorState,
  WorktreeTableSet
} from '@aiao/rx';
import { changesTableStructure, columnDefaultsKey, getEntityMetadata, getEntityMutations } from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase, SqliteClientLike } from '../AiaoRxAdapterSqliteBase.js';
import { rx_adapter_mutations } from '../rx_adapter_mutations.js';
import type { SQLiteCompatibleType, SqliteResult } from '../sqlite-core.interface.js';
import { AiaoRxAdapterSqliteError, quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import { read_column_defaults } from '../table/read-column-defaults.js';

/**
 * 把一个适配器包装成「所有 `query()` 都落在指定事务里」的门面。
 *
 * @remarks
 * 这是 C2 的关键简化：仓库与内部 helper（`rx_adapter_mutations` / `execute_switch_actions` …）
 * 一律通过 `adapter.query()` 访问数据库。给它们一个 `query` 被改写过的门面，就等于把整段调用链
 * 拉进事务，**不需要给每个 helper 逐个加 executor 形参**。
 *
 * 绑定规则（两条都必须遵守，否则运行时会炸）：
 * - 除 `query` / `getRepository` 外的所有成员一律取自并绑定到**真实适配器**。
 *   适配器方法内部大量访问 `#private` 字段，而 `#` 字段访问不走 Proxy 的 `get` 陷阱 ——
 *   绑到门面上会直接 `TypeError: Cannot read private member`。
 * - `getRepository` 必须返回**新建**且绑定到门面的仓库，且**绝不写入** `repository_cache`：
 *   写进去的话事务结束后缓存里会留着一个指向已提交/已回滚连接的仓库，
 *   之后的**外部**写会打到那个死连接上。
 */
const createExecutorAdapterFacade = (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor
): AiaoRxAdapterSqliteBase =>
  new Proxy(adapter, {
    get(target, property) {
      if (property === 'query') {
        return (sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> =>
          executor.execute(sql, bindings);
      }
      if (property === 'writeQuery' || property === 'readQuery') {
        return (sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> =>
          executor.execute(sql, bindings);
      }
      if (property === 'getRepository') {
        return (EntityType: EntityType): unknown => executor.getRepository(EntityType);
      }
      if (property === 'runInTransaction' || property === 'runInReadTransaction') {
        // 已经在本事务里了：复用，绝不新开也绝不入队，否则内部 helper 会在自己持槽时再入队而永久挂起。
        return (fun: (executor: TransactionExecutor) => Promise<unknown>): Promise<unknown> => executor.run(fun);
      }
      if (property === 'columnDefaults') {
        return (metadata: EntityMetadata): Promise<ColumnDefaults> => executor.columnDefaults(metadata);
      }
      if (property === 'mergeChanges') {
        // `this` 必须绑到门面：mergeChanges 把收到的 adapter 一路传给内部 helper，
        // 绑到真实适配器会让它们的 query 走队列（翻转后即自锁）。
        const mergeChanges = Reflect.get(target, property, target) as (...args: unknown[]) => unknown;
        return (...args: unknown[]): unknown => mergeChanges.apply(executor.adapter, args);
      }
      // receiver 一律**丢弃**，取值与绑定都用真实适配器：getter 里访问 `#private` 字段不走
      // Proxy，传门面进去就是 `TypeError: Cannot read private member`（见上面的绑定规则）。
      // 此前写成 `receiver === undefined ? target : target` —— 两支相同，却把这行读成
      // 「按 receiver 分派」。真正被特判的只有上面列出的成员名，其余一概直达真实适配器；
      // 尤其 `runInTransaction` / `runInReadTransaction` 有特判而 `transaction` 没有（后者必须重新入队），
      // 误以为这里还有一层分派的人会算错哪些调用会撞上并发度为 1 的队列。
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    }
  });

/**
 * SQLite 侧的 {@link TransactionExecutor} 实现。
 *
 * @remarks
 * 持有它 = 有权在该事务内执行；未持有的调用一律重新排队。事务身份由**对象标识**表示，
 * 不再由适配器实例上的 `#transaction_lock` 布尔环境态推断
 * （设计见 `code-reviews/transaction-executor-design.md` §4）。
 */
export class SqliteTransactionExecutor implements TransactionExecutor {
  #state: TransactionExecutorState = 'active';
  readonly #adapter: AiaoRxAdapterSqliteBase;
  readonly #client: SqliteClientLike;
  readonly #facade: AiaoRxAdapterSqliteBase;
  readonly #repositories = new Map<EntityType, unknown>();
  /** 本事务里读过的列默认值；改过表结构就清掉 */
  readonly #columnDefaults = new Map<string, ColumnDefaults>();

  readonly id: string;

  get state(): TransactionExecutorState {
    return this.#state;
  }

  /** 本事务落在哪一套业务表上：适配器所属实例挂的那一套 */
  get tableSet(): WorktreeTableSet {
    return this.#adapter.tableSet;
  }

  /**
   * 事务作用域内的适配器门面：把它交给内部 helper，helper 的每次 `query()` 都落在本事务里。
   *
   * @internal
   */
  get adapter(): AiaoRxAdapterSqliteBase {
    return this.#facade;
  }

  constructor(adapter: AiaoRxAdapterSqliteBase, client: SqliteClientLike, id: string) {
    this.id = id;
    this.#adapter = adapter;
    this.#client = client;
    this.#facade = createExecutorAdapterFacade(adapter, this);
  }

  /**
   * 直接在本事务的连接上执行语句。
   *
   * @remarks
   * SQLite 侧特有的透传入口，与既有的 `transaction(async tx => tx.execute(sql))` 写法保持兼容。
   * 跨适配器可移植的入口是 {@link query}。
   */
  async execute(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    // 必须是 async：声明返回 Promise 的方法同步抛错，会绕过调用方的 .catch()/rejects
    this.#assertActive('execute');
    if (this.#columnDefaults.size > 0 && changesTableStructure(sql)) this.#columnDefaults.clear();
    return this.#client.execute(sql, bindings);
  }

  async query(sql: string, params?: readonly unknown[]): Promise<RawQueryResult> {
    const result = await this.execute(sql, params as SQLiteCompatibleType[] | undefined);
    return {
      rowsAffected: result.rowsAffected,
      rows: result.results[0]?.rows ?? [],
      columns: result.results[0]?.columns ?? []
    };
  }

  /**
   * SQLite 家族的物理表引用：`namespace` 是表名前缀，拼成 `"rx$rx_change"`。
   *
   * @remarks
   * 与建表路径（`table/create_table_sql.ts`）取同一对 {@link get_table_name_by_metadata}
   * 与 {@link quote_sql_identifier}，不另写一份拼法 —— 两份拼法一旦分叉，CAS 会打在一张
   * 不存在的表上。`$` 在未加引号的标识符里不是合法字符，引号不能省。
   */
  tableRef(EntityType: EntityType): string {
    return quote_sql_identifier(get_table_name_by_metadata(getEntityMetadata(EntityType), this.#adapter.tableSet));
  }

  async mutations<T extends EntityType>(options: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]> {
    this.#assertActive('mutations');
    return rx_adapter_mutations(this.#facade, options);
  }

  getRepository<T extends EntityType>(EntityType: T): IRepository<T> {
    this.#assertActive('getRepository');
    const cached = this.#repositories.get(EntityType);
    if (cached) return cached as IRepository<T>;
    // 绑定到门面而非真实适配器：该仓库的每次读写都属于本事务
    const repository = this.#adapter.createUncachedRepository<T>(EntityType, this.#facade);
    this.#repositories.set(EntityType, repository);
    return repository;
  }

  async saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    this.#assertActive('saveMany');
    return this.mutations(getEntityMutations({ needSaveEntities: entities, needRemoveEntities: [] }));
  }

  async removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    this.#assertActive('removeMany');
    return this.mutations(getEntityMutations({ needSaveEntities: [], needRemoveEntities: entities }));
  }

  async mergeChanges(
    actions: SwitchVersionActions,
    localChanges?: Omit<AiaoRxChange, 'id'>[],
    disableTriggers = false
  ): Promise<void> {
    this.#assertActive('mergeChanges');
    // 委派到适配器自身的 mergeChanges，但把 `this` 绑到门面：
    //  - 门面作为 adapter 传给内部 helper → 它们发出的每条 query 都落在本事务里；
    //  - **保留**子类与测试对 `adapter.mergeChanges` 的覆写 —— 在这里重实现那两步会让
    //    `vi.spyOn(adapter, 'mergeChanges')` 注入的失败点失效（实测抓到过：
    //    「normal 合并中途失败」用例本该 reject 却变成 resolve）。
    await this.#adapter.mergeChanges.call(this.#facade, actions, localChanges, disableTriggers);
  }

  /** 主表各列给旧行的值（契约见 {@link TransactionExecutor.columnDefaults}）。 */
  async columnDefaults(metadata: EntityMetadata): Promise<ColumnDefaults> {
    this.#assertActive('columnDefaults');
    const key = columnDefaultsKey(metadata);
    const known = this.#columnDefaults.get(key);
    if (known) return known;
    const defaults = await read_column_defaults(this.#facade, metadata);
    this.#columnDefaults.set(key, defaults);
    return defaults;
  }

  async run<T>(fun: (executor: TransactionExecutor) => Promise<T>): Promise<T> {
    this.#assertActive('run');
    return fun(this);
  }

  /**
   * 把 executor 推入终态。只允许适配器的事务执行体调用。
   *
   * @internal
   */
  settle(state: Exclude<TransactionExecutorState, 'active'>): void {
    this.#state = state;
    this.#repositories.clear();
  }

  #assertActive(operation: string): void {
    if (this.#state === 'active') return;
    throw new AiaoRxAdapterSqliteError(
      `TransactionExecutor(${this.id}).${operation}() called after the transaction was ${this.#state}. ` +
        `事务结束后 executor 不得再使用——需要新的写入请重新发起 transaction()。`
    );
  }
}
