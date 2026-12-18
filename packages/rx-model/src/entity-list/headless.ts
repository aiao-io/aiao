/** 无表格渲染依赖的实体列表状态。 */
import type { HistoryScopeAPI, OrderBy } from '@aiao/rx';
import type { ObservedValueOf, Subscription } from 'rxjs';
import type { EntityCapabilities } from '../entity-capabilities.js';
import { cloneStructured, structuralEqual } from '../structural-equal.js';
import { subscribeWeakly } from '../weak-subscription.js';
import {
  canReorderEntityList,
  type ListFixedQuery,
  type ManualOrderListMetadata,
  type RowMoveEvent
} from './manual-order-list.js';
import type { EntityInstance } from './types.js';

/** 撤销 / 重做栈停下的原因，即 `HistoryScopeAPI.undoBarrier$` 的值；可交给 `describeHistoryBarrier` 生成说明。 */
export type EntityListHistoryBarrier = ObservedValueOf<HistoryScopeAPI['undoBarrier$']>;

/**
 * 列表撤销 / 重做读取的历史来源。
 * @remarks 装了 `@aiao/rx-plugin-history` 时，`rx.versionManager.history()` 返回的作用域即满足，与默认列表用的是同一个。
 */
export type EntityListHistorySource = Pick<
  HistoryScopeAPI,
  'undoCount$' | 'redoCount$' | 'undoBarrier$' | 'redoBarrier$' | 'undo' | 'redo'
>;

/** 撤销 / 重做状态。 */
export interface EntityListHistoryState {
  readonly undoCount: number;
  readonly redoCount: number;
  /** 有可撤销的变更，与默认列表的撤销按钮同一判据 */
  readonly canUndo: boolean;
  /** 有可重做的变更 */
  readonly canRedo: boolean;
  /** 撤销栈停在子分支分叉点时的原因；没有拦着时为 `null` */
  readonly undoBarrier: EntityListHistoryBarrier;
  /** 重做栈停下的原因，口径同 `undoBarrier` */
  readonly redoBarrier: EntityListHistoryBarrier;
}

/** 手动排序实体的重排配置。 */
export interface EntityListReorderOptions<T extends EntityInstance = EntityInstance> {
  /** 实体元数据：手动排序声明、分组字段与主键类型 */
  readonly metadata: ManualOrderListMetadata;
  /**
   * 钉住排序域的固定条件（如详情页关系视图按父实体过滤）；缺省时实体须为整表排序。
   * 列表的 `query` 只放用户条件，固定条件由 `load` 自行合并，与默认列表的 `fixedQuery` 同一口径。
   */
  readonly fixedQuery?: ListFixedQuery;
  /** 行能否编辑（如用 `deriveRowCapabilities` 按行判定）；缺省按 `capabilities.canEdit` */
  readonly canEditRow?: (record: T) => boolean;
  /** 落库重排，通常为 `repository.reorder(move.id, { prevId: move.prevId, nextId: move.nextId })` */
  readonly commit: (move: RowMoveEvent) => Promise<unknown> | unknown;
}

/** 手动排序状态。 */
export interface EntityListReorderState {
  /** 当前能否重排：判据与默认列表的拖拽开关相同（`canReorderEntityList`） */
  readonly canReorder: boolean;
  /** 一次重排正在落库 */
  readonly pending: boolean;
}

/** 当前查询、分页、选择、记录及能力约束的列表快照。 */
export interface EntityListSnapshot<T extends EntityInstance = EntityInstance> {
  readonly query: unknown;
  readonly sorts: readonly OrderBy[];
  readonly page: number;
  readonly pageSize: number;
  readonly records: readonly T[];
  /** 已知总数；数据源未提供时为空。 */
  readonly total: number | undefined;
  /** 是否还有下一页；数据源未提供总数时为空。 */
  readonly hasNext: boolean | undefined;
  readonly selectedIds: readonly string[];
  readonly loading: boolean;
  readonly error: unknown;
  readonly capabilities?: EntityCapabilities;
  /** 撤销 / 重做状态；未提供 `history` 时为空。 */
  readonly history?: EntityListHistoryState;
  /** 手动排序状态；未提供 `reorder` 时为空。 */
  readonly reorder?: EntityListReorderState;
}

/** 列表动作或数据源推进状态时发出的事件。 */
export type EntityListEvent<T extends EntityInstance = EntityInstance> =
  | { readonly type: 'queryChanged'; readonly query: unknown }
  | { readonly type: 'pageChanged'; readonly page: number; readonly pageSize: number }
  | { readonly type: 'recordsChanged'; readonly records: readonly T[] }
  | { readonly type: 'selectionChanged'; readonly selectedIds: readonly string[] }
  | { readonly type: 'loadStarted' }
  | { readonly type: 'loadFinished'; readonly records: readonly T[] }
  | { readonly type: 'created'; readonly record: T }
  | { readonly type: 'updated'; readonly record: T }
  | { readonly type: 'deleted'; readonly ids: readonly string[] }
  | { readonly type: 'reordered'; readonly move: RowMoveEvent }
  | { readonly type: 'historyChanged' }
  | { readonly type: 'statusChanged' };

/** 查询数据源收到的请求上下文。 */
export interface EntityListLoadContext {
  readonly query: unknown;
  readonly sorts: readonly OrderBy[];
  readonly page: number;
  readonly pageSize: number;
  readonly signal: AbortSignal;
}

/** 列表查询结果。 */
export interface EntityListLoadResult<T extends EntityInstance = EntityInstance> {
  readonly records: readonly T[];
  readonly total?: number;
}

/** 列表初始状态、查询数据源与持久化动作。 */
export interface EntityListControllerOptions<T extends EntityInstance = EntityInstance> {
  readonly query?: unknown;
  readonly sorts?: readonly OrderBy[];
  readonly page?: number;
  readonly pageSize?: number;
  readonly records?: readonly T[];
  readonly capabilities?: EntityCapabilities;
  /** 查询数据源；返回值过期时会自动丢弃。 */
  readonly load?: (context: EntityListLoadContext) => Promise<EntityListLoadResult<T>> | EntityListLoadResult<T>;
  readonly onCreate?: (data: Record<string, unknown>) => Promise<T> | T;
  readonly onUpdate?: (record: T, changes: Record<string, unknown>) => Promise<T | void> | T | void;
  readonly onDelete?: (record: T) => Promise<void> | void;
  /** 撤销 / 重做的历史来源，通常为 `rx.versionManager.history()`；只在构造时读取。 */
  readonly history?: EntityListHistorySource;
  /** 手动排序实体的重排配置；只在构造时读取。 */
  readonly reorder?: EntityListReorderOptions<T>;
}

/** 列表可随宿主更新的输入，经 `syncInput` 同步；`load` 与写入回调只在构造时读取。 */
export type EntityListInput<T extends EntityInstance = EntityInstance> = Pick<
  EntityListControllerOptions<T>,
  'query' | 'sorts' | 'page' | 'pageSize' | 'records' | 'capabilities'
>;

type ListListener<T extends EntityInstance> = (snapshot: EntityListSnapshot<T>, event: EntityListEvent<T>) => void;

/** 留存宿主输入的副本：宿主原地修改数组或对象时，下一次比较仍能看出变化。 */
const captureInput = (input: EntityListInput): EntityListInput => ({
  query: cloneStructured(input.query),
  sorts: cloneStructured(input.sorts),
  page: input.page,
  pageSize: input.pageSize,
  records: cloneStructured(input.records),
  capabilities: cloneStructured(input.capabilities)
});

/** 比较一项输入：没变就沿用旧副本（它仍忠实于宿主），变了才克隆新值留作下次比较。 */
const diffInput = <V>(next: V, previous: V): { readonly changed: boolean; readonly copy: V } => {
  const changed = !structuralEqual(next, previous);
  return { changed, copy: changed ? cloneStructured(next) : previous };
};

const copySorts = (sorts: readonly OrderBy[]): OrderBy[] => sorts.map(sort => ({ ...sort }));

const pageInputChanged = (next: EntityListInput, previous: EntityListInput): boolean =>
  (next.page !== undefined || next.pageSize !== undefined) &&
  (next.page !== previous.page || next.pageSize !== previous.pageSize);

/** 查询是否带用户条件：空值与规则为空的规则组都不算。 */
const hasQueryRules = (query: unknown): boolean => {
  if (query === undefined || query === null) return false;
  const rules = (query as { readonly rules?: unknown }).rules;
  return !Array.isArray(rules) || rules.length > 0;
};

/** 把一行移到邻居之间：有前邻居时排在它后面，否则排在后邻居前面。 */
const moveRecord = <T extends EntityInstance>(records: readonly T[], move: RowMoveEvent): T[] => {
  const moved = records.find(record => record.id === move.id);
  if (!moved) return [...records];
  const rest = records.filter(record => record.id !== move.id);
  const index =
    move.prevId === null ?
      rest.findIndex(record => record.id === move.nextId)
    : rest.findIndex(record => record.id === move.prevId) + 1;
  rest.splice(Math.max(0, index), 0, moved);
  return rest;
};

interface HistoryValues {
  readonly undoCount: number;
  readonly redoCount: number;
  readonly undoBarrier: EntityListHistoryBarrier;
  readonly redoBarrier: EntityListHistoryBarrier;
}

/** 列表筛选、分页、选择与数据状态的共享控制器。 */
export class EntityListController<T extends EntityInstance = EntityInstance> {
  readonly #listeners = new Set<ListListener<T>>();
  #query: unknown;
  #sorts: OrderBy[];
  #page: number;
  #pageSize: number;
  #records: T[];
  #total: number | undefined;
  #selectedIds: string[] = [];
  #loading = false;
  #error: unknown = null;
  #capabilities?: EntityCapabilities;
  readonly #load?: EntityListControllerOptions<T>['load'];
  readonly #onCreate?: EntityListControllerOptions<T>['onCreate'];
  readonly #onUpdate?: EntityListControllerOptions<T>['onUpdate'];
  readonly #onDelete?: EntityListControllerOptions<T>['onDelete'];
  readonly #historySource?: EntityListHistorySource;
  #history: HistoryValues = { undoCount: 0, redoCount: 0, undoBarrier: null, redoBarrier: null };
  #historySubscription: Subscription | undefined;
  readonly #reorder?: EntityListReorderOptions<T>;
  #reorderPending = false;
  #requestId = 0;
  #abortController: AbortController | undefined;
  #viewEpoch = 0;
  readonly #updateQueues = new Map<string, Promise<unknown>>();
  #input: EntityListInput;
  #snapshot: EntityListSnapshot<T>;
  #disposed = false;

  /** 读取当前列表状态；实体实例保留原有方法。 */
  get snapshot(): EntityListSnapshot<T> {
    return this.#snapshot;
  }

  constructor(options: EntityListControllerOptions<T> = {}) {
    // 查询、排序与能力存自己的副本：宿主原地修改输入对象既不会绕过 setter 改写状态，也不会让等值守卫看不出变化
    this.#query = cloneStructured(options.query);
    this.#sorts = copySorts(options.sorts ?? []);
    this.#page = Math.max(0, options.page ?? 0);
    this.#pageSize = Math.max(1, options.pageSize ?? 25);
    this.#records = [...(options.records ?? [])];
    this.#total = undefined;
    this.#capabilities = cloneStructured(options.capabilities);
    this.#load = options.load;
    this.#onCreate = options.onCreate;
    this.#onUpdate = options.onUpdate;
    this.#onDelete = options.onDelete;
    this.#historySource = options.history;
    this.#reorder = options.reorder;
    this.#input = captureInput(options);
    this.#snapshot = this.#buildSnapshot();
    if (options.history) this.#historySubscription = EntityListController.#watchHistory(this, options.history);
  }

  /** 订阅后续状态变化，返回取消订阅函数。 */
  subscribe(listener: ListListener<T>): () => void {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  /**
   * 同步宿主输入，只转发相对上一次输入（首次为构造选项）真正变化的项。
   * @remarks 按查询、排序、分页、记录、能力的次序应用，同一批输入里的新记录不会被随后的翻页清掉。
   * 查询、排序、分页与记录缺省时保持当前状态；能力按输入原样同步，缺省即不再约束。
   */
  syncInput(input: EntityListInput<T>): void {
    this.#assertActive();
    const previous = this.#input;
    const query = diffInput(input.query, previous.query);
    const sorts = diffInput(input.sorts, previous.sorts);
    const records = diffInput(input.records, previous.records);
    const capabilities = diffInput(input.capabilities, previous.capabilities);
    this.#input = {
      query: query.copy,
      sorts: sorts.copy,
      page: input.page,
      pageSize: input.pageSize,
      records: records.copy,
      capabilities: capabilities.copy
    };
    if (query.changed && input.query !== undefined) this.setQuery(input.query);
    if (sorts.changed && input.sorts !== undefined) this.setSorts(input.sorts);
    if (pageInputChanged(input, previous)) this.setPage(input.page ?? 0, input.pageSize);
    if (records.changed && input.records !== undefined) this.setRecords(input.records);
    if (capabilities.changed) this.setCapabilities(input.capabilities);
  }
  /** 切换查询并清除旧页与待完成请求，随后可调用 refresh 取数；与当前查询结构相同时不做任何事。 */
  setQuery(query: unknown): void {
    this.#assertActive();
    if (structuralEqual(this.#query, query)) return;
    this.#invalidatePending(true);
    this.#query = cloneStructured(query);
    this.#page = 0;
    this.#error = null;
    this.#publish({ type: 'queryChanged', query: this.#query });
  }
  /** 替换排序规则并回到第一页，丢弃旧查询结果。 */
  setSorts(sorts: readonly OrderBy[]): void {
    this.#assertActive();
    if (
      this.#sorts.length === sorts.length &&
      this.#sorts.every((sort, index) => sort.field === sorts[index]?.field && sort.sort === sorts[index]?.sort)
    )
      return;
    this.#invalidatePending(true);
    this.#sorts = copySorts(sorts);
    this.#page = 0;
    this.#error = null;
    this.#publish({ type: 'statusChanged' });
  }
  /** 设置从零开始的页码和每页条数，丢弃旧页；与当前页相同时不做任何事。 */
  setPage(page: number, pageSize = this.#pageSize): void {
    this.#assertActive();
    const nextPage = Math.max(0, page);
    const nextPageSize = Math.max(1, pageSize);
    if (nextPage === this.#page && nextPageSize === this.#pageSize) return;
    this.#invalidatePending(true);
    this.#page = nextPage;
    this.#pageSize = nextPageSize;
    this.#error = null;
    this.#publish({ type: 'pageChanged', page: this.#page, pageSize: this.#pageSize });
  }
  /** 用宿主记录替换当前页，可同时提供总数。 */
  setRecords(records: readonly T[], total?: number): void {
    this.#assertActive();
    this.#invalidatePending(false);
    this.#records = [...records];
    this.#total = total;
    this.#error = null;
    this.#pruneSelection();
    this.#publish({ type: 'recordsChanged', records: this.#records });
  }
  /** 更新由宿主管理的数据源加载状态。 */
  setLoading(loading: boolean): void {
    this.#assertActive();
    this.#loading = loading;
    this.#publish({ type: 'statusChanged' });
  }
  /** 暴露宿主数据源或写入动作的错误。 */
  setError(error: unknown): void {
    this.#assertActive();
    this.#error = error;
    this.#publish({ type: 'statusChanged' });
  }
  /** 替换现有能力约束，后续写入动作按新约束判定。 */
  setCapabilities(capabilities: EntityCapabilities | undefined): void {
    this.#assertActive();
    this.#capabilities = cloneStructured(capabilities);
    this.#publish({ type: 'statusChanged' });
  }

  /** 执行当前查询；刷新期间保留旧页，成功后替换，失败时保留旧页并暴露错误。 */
  async refresh(loader = this.#load): Promise<readonly T[]> {
    this.#assertActive();
    if (!loader) return this.#records;
    const requestId = ++this.#requestId;
    this.#abortController?.abort();
    const controller = new AbortController();
    this.#abortController = controller;
    this.#loading = true;
    this.#error = null;
    this.#publish({ type: 'loadStarted' });
    try {
      const result = await loader({
        query: this.#query,
        sorts: [...this.#sorts],
        page: this.#page,
        pageSize: this.#pageSize,
        signal: controller.signal
      });
      if (this.#disposed || requestId !== this.#requestId) return this.#records;
      this.#abortController = undefined;
      this.#loading = false;
      this.#records = [...result.records];
      this.#total = result.total;
      this.#pruneSelection();
      this.#publish({ type: 'recordsChanged', records: this.#records });
      this.#publish({ type: 'loadFinished', records: this.#records });
      return this.#records;
    } catch (error) {
      if (this.#disposed || requestId !== this.#requestId) return this.#records;
      this.#abortController = undefined;
      this.#loading = false;
      this.#error = error;
      this.#publish({ type: 'statusChanged' });
      throw error;
    }
  }

  /**
   * 创建实体；有查询数据源时保存成功后重新加载当前页。
   * @remarks 没有数据源时，未受约束的视图（无查询、无排序的首页）与默认列表的 `id desc`（UUID v7，最新在前）一致：
   * 新记录排在最前并保持每页条数，被挤出本页的最旧一条连同选择一起移出；受约束的视图判断不了新记录的位置，清空当前页等宿主补数据。
   */
  async create(data: Record<string, unknown>): Promise<T> {
    this.#assertActive();
    if (this.#capabilities && !this.#capabilities.canCreate) throw new Error('Entity creation is not allowed');
    if (!this.#onCreate) throw new Error('EntityListController has no create action');
    const epoch = this.#viewEpoch;
    this.#beginMutation();
    const created = await this.#onCreate(data);
    if (this.#disposed || epoch !== this.#viewEpoch) return created;
    this.#beginMutation();
    if (this.#isConstrainedView() && !this.#load) {
      this.#records = [];
      this.#total = undefined;
      this.#selectedIds = [];
      this.#publish({ type: 'created', record: created });
      return created;
    }
    this.#records = [created, ...this.#records].slice(0, this.#pageSize);
    this.#pruneSelection();
    if (this.#total !== undefined) this.#total++;
    this.#publish({ type: 'created', record: created });
    if (this.#load) await this.refresh();
    return created;
  }

  /** 更新实体；同一实体的并发更新按调用顺序执行并保留实例方法。 */
  async update(id: string, changes: Record<string, unknown>): Promise<T> {
    this.#assertActive();
    const fallback = this.#records.find(item => item.id === id);
    if (!fallback) throw new Error(`Unknown entity: ${id}`);
    const viewEpoch = this.#viewEpoch;
    const previous = this.#updateQueues.get(id);
    const run = async (): Promise<T> => {
      if (this.#disposed || viewEpoch !== this.#viewEpoch) return fallback;
      this.#assertActive();
      if (this.#capabilities && !this.#capabilities.canEdit) throw new Error('Entity update is not allowed');
      if (!this.#onUpdate) throw new Error('EntityListController has no update action');
      const record = this.#records.find(item => item.id === id);
      if (!record) throw new Error(`Unknown entity: ${id}`);
      const epoch = this.#viewEpoch;
      this.#beginMutation();
      const replacement = await this.#onUpdate(record, changes);
      if (this.#disposed || epoch !== this.#viewEpoch) return record;
      this.#beginMutation();
      if (this.#isConstrainedView() && !this.#load) {
        this.#records = [];
        this.#total = undefined;
        this.#selectedIds = [];
        this.#publish({ type: 'updated', record: replacement ?? record });
        return replacement ?? record;
      }
      const updated = replacement ?? record;
      this.#records = this.#records.map(item => (item.id === id ? updated : item));
      this.#publish({ type: 'updated', record: updated });
      if (this.#load) await this.refresh();
      return updated;
    };
    const operation = previous ? previous.catch(() => undefined).then(run) : run();
    const tracked = operation.finally(() => {
      if (this.#updateQueues.get(id) !== tracked) return;
      this.#updateQueues.delete(id);
      // 未完成的写入挡着重排：最后一笔写入落定（无论成败）后重新发布，可重排状态随之恢复
      if (this.#reorder && this.#updateQueues.size === 0) this.#publish({ type: 'statusChanged' });
    });
    const wasIdle = this.#updateQueues.size === 0;
    this.#updateQueues.set(id, tracked);
    if (this.#reorder && wasIdle) this.#publish({ type: 'statusChanged' });
    return tracked as Promise<T>;
  }

  /** 删除实体；部分成功时先收敛成功项，再以 AggregateError 报告失败项。 */
  async remove(ids: readonly string[]): Promise<void> {
    this.#assertActive();
    if (this.#capabilities && !this.#capabilities.canDelete) throw new Error('Entity deletion is not allowed');
    if (!this.#onDelete) throw new Error('EntityListController has no delete action');
    const epoch = this.#viewEpoch;
    this.#beginMutation();
    const targets = this.#records.filter(record => ids.includes(record.id));
    const settled = await Promise.allSettled(
      targets.map(record => Promise.resolve().then(() => this.#onDelete!(record)))
    );
    const failures = settled.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    const failure =
      failures.length > 0 ?
        new AggregateError(
          failures.map(result => result.reason),
          'Some entity deletions failed'
        )
      : undefined;
    if (this.#disposed || epoch !== this.#viewEpoch) {
      if (failure) throw failure;
      return;
    }
    this.#beginMutation();
    const deleted = new Set(
      targets.filter((_record, index) => settled[index]?.status === 'fulfilled').map(record => record.id)
    );
    if (deleted.size > 0) {
      if (this.#isConstrainedView() && !this.#load) {
        this.#records = [];
        this.#selectedIds = [];
        this.#total = undefined;
      } else {
        this.#records = this.#records.filter(record => !deleted.has(record.id));
        this.#selectedIds = this.#selectedIds.filter(id => !deleted.has(id));
        if (this.#total !== undefined) this.#total = Math.max(0, this.#total - deleted.size);
      }
      this.#publish({ type: 'deleted', ids: [...deleted] });
    }
    if (failure) throw failure;
    if (this.#load && deleted.size > 0) await this.refresh();
  }

  /** 选择当前页中存在的实体，自动去重和过滤未知 ID。 */
  select(ids: readonly string[]): void {
    this.#assertActive();
    const known = new Set(this.#records.map(record => record.id));
    this.#selectedIds = [...new Set(ids)].filter(id => known.has(id));
    this.#publish({ type: 'selectionChanged', selectedIds: this.#selectedIds });
  }
  /** 切换一个实体的选择状态。 */
  toggleSelection(id: string): void {
    this.select(
      this.#selectedIds.includes(id) ? this.#selectedIds.filter(item => item !== id) : [...this.#selectedIds, id]
    );
  }
  /** 清空当前选择。 */
  clearSelection(): void {
    this.select([]);
  }

  /** 撤销一步；没有可撤销的变更时不做任何事。有查询数据源时完成后重新加载当前页。 */
  async undo(): Promise<void> {
    await this.#travel('undo');
  }
  /** 重做一步；没有可重做的变更时不做任何事。有查询数据源时完成后重新加载当前页。 */
  async redo(): Promise<void> {
    await this.#travel('redo');
  }

  /**
   * 把一行移到两个邻居之间（手动排序），形状同 `Repository.reorder(id, { prevId, nextId })`。
   * @remarks 只在 `snapshot.reorder.canReorder` 为真时落库，否则拒绝且零写入。成功后有查询数据源时重新加载，
   * 以数据库的顺序为准；没有时按邻居就地移动。落库失败只以 rejected Promise 报告，记录保持原顺序。
   */
  async reorder(move: RowMoveEvent): Promise<void> {
    this.#assertActive();
    const options = this.#reorder;
    if (!options) throw new Error('EntityListController has no reorder action');
    if (!this.#canReorder(options)) throw new Error('Entity reorder is not allowed');
    const known = new Set(this.#records.map(record => record.id));
    const unknown = [move.id, move.prevId, move.nextId].find(id => id !== null && !known.has(id));
    if (unknown !== undefined) throw new Error(`Unknown entity: ${unknown}`);
    const epoch = this.#viewEpoch;
    this.#beginMutation();
    this.#reorderPending = true;
    this.#publish({ type: 'statusChanged' });
    try {
      await options.commit(move);
    } catch (error) {
      this.#reorderPending = false;
      this.#publish({ type: 'statusChanged' });
      throw error;
    }
    this.#reorderPending = false;
    if (this.#disposed) return;
    if (epoch !== this.#viewEpoch) {
      this.#publish({ type: 'statusChanged' });
      return;
    }
    if (!this.#load) this.#records = moveRecord(this.#records, move);
    this.#publish({ type: 'reordered', move });
    if (this.#load) await this.refresh();
  }

  /** 中止查询并移除订阅，销毁后的迟到结果不会回写。 */
  dispose(): void {
    this.#disposed = true;
    this.#requestId++;
    this.#viewEpoch++;
    this.#abortController?.abort();
    this.#abortController = undefined;
    this.#historySubscription?.unsubscribe();
    this.#historySubscription = undefined;
    this.#listeners.clear();
  }

  #buildSnapshot(): EntityListSnapshot<T> {
    return {
      query: this.#query,
      sorts: [...this.#sorts],
      page: this.#page,
      pageSize: this.#pageSize,
      records: [...this.#records],
      total: this.#total,
      hasNext: this.#total === undefined ? undefined : (this.#page + 1) * this.#pageSize < this.#total,
      selectedIds: [...this.#selectedIds],
      loading: this.#loading,
      error: this.#error,
      capabilities: this.#capabilities,
      history: this.#historySource ? this.#historyState() : undefined,
      reorder:
        this.#reorder ? { canReorder: this.#canReorder(this.#reorder), pending: this.#reorderPending } : undefined
    };
  }

  #historyState(): EntityListHistoryState {
    const { undoCount, redoCount, undoBarrier, redoBarrier } = this.#history;
    return { undoCount, redoCount, canUndo: undoCount > 0, canRedo: redoCount > 0, undoBarrier, redoBarrier };
  }

  #applyHistory(patch: Partial<HistoryValues>): void {
    const next = { ...this.#history, ...patch };
    if (structuralEqual(next, this.#history)) return;
    this.#history = next;
    this.#publish({ type: 'historyChanged' });
  }

  async #travel(operation: 'undo' | 'redo'): Promise<void> {
    this.#assertActive();
    const source = this.#historySource;
    if (!source) throw new Error('EntityListController has no history source');
    const available = operation === 'undo' ? this.#history.undoCount : this.#history.redoCount;
    if (available === 0) return;
    const epoch = this.#viewEpoch;
    this.#beginMutation();
    await (operation === 'undo' ? source.undo() : source.redo());
    if (this.#disposed || epoch !== this.#viewEpoch || !this.#load) return;
    await this.refresh();
  }

  /** 列表状态映射到默认列表的拖拽判据：看到的行必须恰好是一条完整排序域。 */
  #canReorder(options: EntityListReorderOptions<T>): boolean {
    const canEditRow = options.canEditRow ?? ((): boolean => this.#capabilities?.canEdit !== false);
    return canReorderEntityList({
      metadata: options.metadata,
      sortOrder: this.#sorts[0]?.sort ?? 'normal',
      hasUserFilter: hasQueryRules(this.#query),
      selectMode: false,
      fixedQuery: options.fixedQuery,
      fullyLoaded:
        this.#page === 0 && !this.#loading && this.#total !== undefined && this.#records.length === this.#total,
      hasReadonlyRows: this.#records.some(record => !canEditRow(record)),
      hasDrafts: false,
      hasPendingEdits: this.#updateQueues.size > 0,
      reorderPending: this.#reorderPending
    });
  }
  #publish(event: EntityListEvent<T>): void {
    if (this.#disposed) return;
    this.#snapshot = this.#buildSnapshot();
    for (const listener of this.#listeners) listener(this.#snapshot, event);
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('EntityListController has been disposed');
  }

  /** 写入开始与回写前使进行中的查询失效；中止了加载就立即发布，写入失败时公开 loading 也不会停在 true。 */
  #beginMutation(): void {
    this.#assertActive();
    const wasLoading = this.#loading;
    this.#abortController?.abort();
    this.#abortController = undefined;
    this.#requestId++;
    this.#loading = false;
    if (wasLoading) this.#publish({ type: 'statusChanged' });
  }

  #isConstrainedView(): boolean {
    return this.#query !== undefined || this.#sorts.length > 0 || this.#page > 0;
  }

  /** 选择只保留当前页仍在的记录。 */
  #pruneSelection(): void {
    const known = new Set(this.#records.map(record => record.id));
    this.#selectedIds = this.#selectedIds.filter(id => known.has(id));
  }

  #invalidatePending(clearRecords: boolean): void {
    this.#abortController?.abort();
    this.#abortController = undefined;
    this.#requestId++;
    this.#viewEpoch++;
    this.#loading = false;
    if (clearRecords) {
      this.#records = [];
      this.#total = undefined;
      this.#selectedIds = [];
    }
  }

  /**
   * 订阅历史来源的计数与停止原因。
   * @remarks 历史来源与应用同寿命，只能弱引用控制器（见 `subscribeWeakly`）：这里不创建任何闭包，
   * 回调由 {@link EntityListController.#historyPatcher} 在不含 `owner` 的作用域里生成，只经参数拿到仍存活的控制器。
   */
  static #watchHistory<R extends EntityInstance>(
    owner: EntityListController<R>,
    source: EntityListHistorySource
  ): Subscription {
    const subscription = subscribeWeakly(source.undoCount$, owner, EntityListController.#historyPatcher('undoCount'));
    subscription.add(subscribeWeakly(source.redoCount$, owner, EntityListController.#historyPatcher('redoCount')));
    subscription.add(subscribeWeakly(source.undoBarrier$, owner, EntityListController.#historyPatcher('undoBarrier')));
    subscription.add(subscribeWeakly(source.redoBarrier$, owner, EntityListController.#historyPatcher('redoBarrier')));
    return subscription;
  }

  static #historyPatcher<K extends keyof HistoryValues>(key: K) {
    return <R extends EntityInstance>(alive: EntityListController<R>, value: HistoryValues[K]): void =>
      alive.#applyHistory({ [key]: value });
  }
}

/** 创建不依赖展示层的实体列表控制器。 */
export function createEntityListController<T extends EntityInstance = EntityInstance>(
  options: EntityListControllerOptions<T> = {}
): EntityListController<T> {
  return new EntityListController(options);
}
/** 实体列表控制器工厂的 headless 别名。 */
export const createEntityListHeadless = createEntityListController;
