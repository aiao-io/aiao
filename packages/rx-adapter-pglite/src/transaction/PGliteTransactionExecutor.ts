import type {
  AiaoRxChange,
  AiaoRxEvent,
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
import type { Results, Transaction } from '@electric-sql/pglite';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';
import rx_adapter_mutations from '../rx_adapter_mutations.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import { readColumnDefaults } from '../table/read-column-defaults.js';

/**
 * 把适配器包装成「所有 `query()` 都落在指定事务里」的门面。
 *
 * @remarks
 * 与 sqlite-core 的 `createExecutorAdapterFacade` 必须保持同一口径 —— 两包是仅有的两处
 * `transaction()` 实现，语义分叉会让共享契约套件在其中一边悄悄失效。
 *
 * 绑定规则同 sqlite 侧：除 `query` / `getRepository` 外一律绑定到**真实适配器**
 * （适配器方法访问 `#private` 字段，而 `#` 字段不走 Proxy 的 `get` 陷阱，绑到门面上会
 * 直接 `TypeError`）；`getRepository` 返回新建且不入缓存的仓库。
 */
const createExecutorAdapterFacade = (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor
): AiaoRxAdapterPGlite =>
  new Proxy(adapter, {
    get(target, property) {
      if (property === 'query') {
        return <T = Record<string, unknown>>(sql: string, bindings?: unknown[]): Promise<Results<T>> =>
          executor.queryRaw<T>(sql, bindings);
      }
      if (property === 'writeQuery') {
        return <T = Record<string, unknown>>(sql: string, bindings?: unknown[]): Promise<Results<T>> =>
          executor.queryRaw<T>(sql, bindings);
      }
      if (property === 'internalQuery') {
        return <T = Record<string, unknown>>(sql: string, bindings?: unknown[]): Promise<Results<T>> =>
          executor.queryRaw<T>(sql, bindings);
      }
      if (property === 'getRepository') {
        return (EntityType: EntityType): unknown => executor.getRepository(EntityType);
      }
      if (property === 'runInTransaction' || property === 'runInReadTransaction') {
        // 已经在本事务里：复用，绝不新开也绝不入队（同 sqlite 侧）
        return (fun: (executor: TransactionExecutor) => Promise<unknown>): Promise<unknown> => executor.run(fun);
      }
      if (property === 'dispatchAfterCommit') {
        // 事务里派的事件挂到本事务上：提交后才派、回滚丢弃（INC-002）
        return (event: AiaoRxEvent): void => executor.dispatchAfterCommit(event);
      }
      if (property === 'runBeforeCommit') {
        return (step: () => Promise<void>): void => executor.runBeforeCommit(step);
      }
      if (property === 'columnDefaults') {
        return (metadata: EntityMetadata): Promise<ColumnDefaults> => executor.columnDefaults(metadata);
      }
      if (property === 'mergeChanges') {
        // `this` 必须绑到门面，否则内部 helper 的 query 走队列 —— 翻转后即自锁
        const mergeChanges = Reflect.get(target, property, target) as (...args: unknown[]) => unknown;
        return (...args: unknown[]): unknown => mergeChanges.apply(executor.adapter, args);
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    }
  });

/**
 * PGlite 侧的 {@link TransactionExecutor} 实现。
 *
 * @remarks
 * 状态由 executor **自持**，绝不从驱动的 `tx.closed` 派生 —— 该标志在**失败路径上不翻转**
 * （驱动 catch 分支是 `throw e||await ROLLBACK, d(this,p,!1), i` 这样的逗号表达式，没有赋值），
 * 因此回滚后逃逸出去的 tx 仍然 `closed === false`，其 `query()` 会以 autocommit 执行：
 * 调用方以为写在已回滚的事务里，实际被永久提交。
 */
export class PGliteTransactionExecutor implements TransactionExecutor {
  #state: TransactionExecutorState = 'active';
  readonly #adapter: AiaoRxAdapterPGlite;
  readonly #tx: Transaction;
  readonly #facade: AiaoRxAdapterPGlite;
  readonly #repositories = new Map<EntityType, unknown>();
  /** 本事务里读过的列默认值；改过表结构就清掉 */
  readonly #columnDefaults = new Map<string, ColumnDefaults>();
  readonly #committedEvents: AiaoRxEvent[] = [];
  readonly #commitSteps: Array<() => Promise<void>> = [];

  readonly id: string;

  get state(): TransactionExecutorState {
    return this.#state;
  }

  /** 本事务落在哪一套业务表上：适配器所属实例挂的那一套 */
  get tableSet(): WorktreeTableSet {
    return this.#adapter.tableSet;
  }

  /**
   * 事务作用域内的适配器门面。
   *
   * @internal
   */
  get adapter(): AiaoRxAdapterPGlite {
    return this.#facade;
  }

  constructor(adapter: AiaoRxAdapterPGlite, tx: Transaction, id: string) {
    this.id = id;
    this.#adapter = adapter;
    this.#tx = tx;
    this.#facade = createExecutorAdapterFacade(adapter, this);
  }

  /**
   * 直接在本事务上执行查询，返回 PGlite 原生结果。
   *
   * @remarks
   * PGlite 侧特有的透传入口；跨适配器可移植的入口是 {@link query}。
   */
  async queryRaw<T = Record<string, unknown>>(sql: string, bindings?: unknown[]): Promise<Results<T>> {
    // 必须是 async：声明返回 Promise 的方法同步抛错会绕过调用方的 .catch()
    this.#assertActive('query');
    if (this.#columnDefaults.size > 0 && changesTableStructure(sql)) this.#columnDefaults.clear();
    return this.#tx.query<T>(sql, bindings);
  }

  async query(sql: string, params?: readonly unknown[]): Promise<RawQueryResult> {
    const result = await this.queryRaw(sql, params as unknown[] | undefined);
    const columns = (result.fields ?? []).map(field => field.name);
    const rows: unknown[][] =
      columns.length > 0 && result.rows.length > 0 ?
        (result.rows as Record<string, unknown>[]).map(row => columns.map(column => row?.[column] ?? null))
      : [];
    return { rowsAffected: result.affectedRows ?? 0, rows, columns };
  }

  /**
   * PGlite 的物理表引用：`namespace` 是 schema，拼成 `"rx"."rx_change"`。
   *
   * @remarks
   * 与建表路径（`table/create_table_sql.ts`）取同一个 {@link getTableNameByMetadata}，
   * 不另写一份拼法 —— 两份拼法一旦分叉，CAS 会打在一张不存在的表上。
   */
  tableRef(EntityType: EntityType): string {
    return getTableNameByMetadata(getEntityMetadata(EntityType), this.#adapter.tableSet);
  }

  async mutations<T extends EntityType>(options: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]> {
    this.#assertActive('mutations');
    return rx_adapter_mutations(this.#facade, options);
  }

  getRepository<T extends EntityType>(EntityType: T): IRepository<T> {
    this.#assertActive('getRepository');
    const cached = this.#repositories.get(EntityType);
    if (cached) return cached as IRepository<T>;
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
    // 与 sqlite 侧同口径：委派到适配器自身的 mergeChanges，`this` 绑到门面。
    // 重实现那两步会让 `vi.spyOn(adapter, 'mergeChanges')` 注入的失败点失效。
    await this.#adapter.mergeChanges.call(this.#facade, actions, localChanges, disableTriggers);
  }

  /** 主表各列给旧行的值（契约见 {@link TransactionExecutor.columnDefaults}）。 */
  async columnDefaults(metadata: EntityMetadata): Promise<ColumnDefaults> {
    this.#assertActive('columnDefaults');
    const key = columnDefaultsKey(metadata);
    const known = this.#columnDefaults.get(key);
    if (known) return known;
    const defaults = await readColumnDefaults(this.#facade, metadata);
    this.#columnDefaults.set(key, defaults);
    return defaults;
  }

  async run<T>(fun: (executor: TransactionExecutor) => Promise<T>): Promise<T> {
    this.#assertActive('run');
    return fun(this);
  }

  /**
   * 把一条事件挂到本事务上，提交之后由适配器的事务执行体派发，回滚丢弃（INC-002）。
   *
   * @param event - 事件
   *
   * @internal
   */
  dispatchAfterCommit(event: AiaoRxEvent): void {
    this.#assertActive('dispatchAfterCommit');
    this.#committedEvents.push(event);
  }

  /**
   * 取走挂在本事务上的事件。只允许适配器的事务执行体在提交之后调用。
   *
   * @returns 按挂上的先后排列
   *
   * @internal
   */
  takeCommittedEvents(): AiaoRxEvent[] {
    return this.#committedEvents.splice(0);
  }

  /**
   * 在本事务上登记一步，事务函数返回之后、提交之前执行；抛错即整个事务回滚。
   *
   * @param step - 要执行的一步；经本事务的门面读写
   *
   * @internal
   */
  runBeforeCommit(step: () => Promise<void>): void {
    this.#assertActive('runBeforeCommit');
    this.#commitSteps.push(step);
  }

  /**
   * 按登记的先后执行 {@link runBeforeCommit} 的各步。只允许适配器的事务执行体在提交之前调用。
   *
   * @internal
   */
  async settleBeforeCommit(): Promise<void> {
    for (const step of this.#commitSteps.splice(0)) await step();
  }

  /**
   * 把 executor 推入终态。只允许适配器的事务执行体调用。
   *
   * @internal
   */
  settle(state: Exclude<TransactionExecutorState, 'active'>): void {
    this.#state = state;
    this.#repositories.clear();
    if (state === 'rolled-back') this.#committedEvents.length = 0;
  }

  #assertActive(operation: string): void {
    if (this.#state === 'active') return;
    throw new AiaoRxAdapterPGliteError(
      `TransactionExecutor(${this.id}).${operation}() called after the transaction was ${this.#state}. ` +
        `事务结束后 executor 不得再使用——需要新的写入请重新发起 transaction()。`
    );
  }
}
