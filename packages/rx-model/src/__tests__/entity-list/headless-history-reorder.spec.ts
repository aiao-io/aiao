/**
 * headless 列表的撤销 / 重做与手动排序（US-403 AC#11）。
 *
 * 判定与默认 `EntityList` 共用 `canReorderEntityList` / `HistoryScopeAPI`：这里只验控制器把自己的状态
 * 正确映射进这两份契约，以及动作的执行、拒绝、失败与生命周期。真实历史插件与 `Repository.reorder()`
 * 的端到端结果在三个绑定包的真实栈用例里对照。
 */
import { PropertyType, type EntityPropertyMetadata } from '@aiao/rx';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEntityListController,
  createQueryTableController,
  type EntityInstance,
  type EntityListControllerOptions,
  type EntityListHistorySource,
  type ManualOrderListMetadata
} from '../../headless.js';

class Row implements EntityInstance {
  [key: string]: unknown;
  constructor(
    readonly id: string,
    readonly locked = false
  ) {}
  async save(): Promise<void> {
    return;
  }
  async remove(): Promise<void> {
    return;
  }
}

const rows = (...ids: string[]): Row[] => ids.map(id => new Row(id));
const ids = (records: readonly EntityInstance[]): string[] => records.map(record => record.id);

const manualOrder = (
  manual: ManualOrderListMetadata['manualOrder'] = true,
  keyType: PropertyType = PropertyType.uuid
): ManualOrderListMetadata => ({
  manualOrder: manual,
  propertyMap: new Map([['id', { name: 'id', type: keyType } as EntityPropertyMetadata]])
});

const inherited = { reason: 'inherited_by_branch', branchIds: ['b1'] } as const;

/** 与 `HistoryScopeAPI` 同形状的历史来源：计数与停止原因都是可推送的流。 */
function historySource(undoCount = 0, redoCount = 0) {
  const undoCount$ = new BehaviorSubject(undoCount);
  const redoCount$ = new BehaviorSubject(redoCount);
  const undoBarrier$ = new BehaviorSubject<typeof inherited | null>(null);
  const redoBarrier$ = new BehaviorSubject<typeof inherited | null>(null);
  const source = {
    undoCount$,
    redoCount$,
    undoBarrier$,
    redoBarrier$,
    undo: vi.fn(async (): Promise<void> => undefined),
    redo: vi.fn(async (): Promise<void> => undefined)
  } satisfies EntityListHistorySource;
  const observed = () => [undoCount$, redoCount$, undoBarrier$, redoBarrier$].some(subject => subject.observed);
  return { source, undoCount$, redoCount$, undoBarrier$, redoBarrier$, observed };
}

/** 一切满足的手动排序基线：整表手动排序、首页即全部、无查询无排序。 */
const reorderable = (
  overrides: Partial<EntityListControllerOptions<Row>> = {},
  commit: (move: unknown) => Promise<unknown> = vi.fn(async () => undefined)
) => {
  const records = rows('a', 'b', 'c');
  const list = createEntityListController<Row>({
    load: () => ({ records, total: records.length }),
    reorder: { metadata: manualOrder(), commit },
    ...overrides
  });
  return { list, records, commit };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('headless 列表撤销 / 重做', () => {
  it('没有历史来源时快照不带历史状态，撤销与重做直接拒绝', async () => {
    const list = createEntityListController({ records: rows('a') });
    expect(list.snapshot.history).toBeUndefined();
    await expect(list.undo()).rejects.toThrow('EntityListController has no history source');
    await expect(list.redo()).rejects.toThrow('EntityListController has no history source');
    list.dispose();
  });

  it('快照跟随历史来源的计数与停止原因，变化时发出 historyChanged', () => {
    const history = historySource(2, 0);
    const list = createEntityListController({ history: history.source });
    expect(list.snapshot.history).toEqual({
      undoCount: 2,
      redoCount: 0,
      canUndo: true,
      canRedo: false,
      undoBarrier: null,
      redoBarrier: null
    });

    const events: string[] = [];
    list.subscribe((_snapshot, event) => events.push(event.type));
    history.undoCount$.next(0);
    history.undoBarrier$.next(inherited);
    history.redoCount$.next(1);

    expect(events).toEqual(['historyChanged', 'historyChanged', 'historyChanged']);
    expect(list.snapshot.history).toEqual({
      undoCount: 0,
      redoCount: 1,
      canUndo: false,
      canRedo: true,
      undoBarrier: inherited,
      redoBarrier: null
    });
    list.dispose();
  });

  it('有可撤销 / 可重做的变更才调用历史来源，否则什么也不做', async () => {
    const history = historySource(0, 0);
    const list = createEntityListController({ history: history.source });
    await list.undo();
    await list.redo();
    expect(history.source.undo).not.toHaveBeenCalled();
    expect(history.source.redo).not.toHaveBeenCalled();

    history.undoCount$.next(1);
    history.redoCount$.next(1);
    await list.undo();
    await list.redo();
    expect(history.source.undo).toHaveBeenCalledOnce();
    expect(history.source.redo).toHaveBeenCalledOnce();
    list.dispose();
  });

  it('有查询数据源时撤销先中止进行中的查询，完成后重新加载当前页', async () => {
    const history = historySource(1, 0);
    const signals: AbortSignal[] = [];
    let version = 0;
    const load = vi.fn(({ signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return { records: rows(`v${version}`) };
    });
    const list = createEntityListController({ history: history.source, load });
    const pending = list.refresh(context => {
      signals.push(context.signal);
      return new Promise(() => undefined);
    });
    void pending;
    let abortedBeforeUndo: boolean | undefined;
    history.source.undo.mockImplementationOnce(async () => {
      abortedBeforeUndo = signals[0]?.aborted;
      version = 1;
    });

    await list.undo();

    // 撤销开始之前就中止：撤销期间旧查询的结果不会落进列表
    expect(abortedBeforeUndo).toBe(true);
    expect(load).toHaveBeenCalledOnce();
    expect(ids(list.snapshot.records)).toEqual(['v1']);
    expect(list.snapshot.loading).toBe(false);
    list.dispose();
  });

  it('撤销期间视图已切换时不再重新加载旧视图', async () => {
    const history = historySource(1, 0);
    const gate = Promise.withResolvers<void>();
    history.source.undo.mockImplementationOnce(() => gate.promise);
    const load = vi.fn(() => ({ records: rows('a') }));
    const list = createEntityListController({ history: history.source, load });

    const undo = list.undo();
    list.setQuery({ combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'x' }] });
    gate.resolve();
    await undo;

    expect(load).not.toHaveBeenCalled();
    list.dispose();
  });

  it('销毁后退订历史来源，之后的推送不再通知', () => {
    const history = historySource(1, 0);
    const list = createEntityListController({ history: history.source });
    const listener = vi.fn();
    list.subscribe(listener);
    expect(history.observed()).toBe(true);

    list.dispose();

    expect(history.observed()).toBe(false);
    history.undoCount$.next(3);
    expect(listener).not.toHaveBeenCalled();
  });

  it('历史来源只弱引用控制器：控制器被回收（宿主不调用 dispose）后下一次推送时自行退订', () => {
    const history = historySource(1, 0);
    let collected = false;
    vi.stubGlobal(
      'WeakRef',
      class {
        constructor(readonly target: object) {}
        deref(): object | undefined {
          return collected ? undefined : this.target;
        }
      }
    );
    const list = createEntityListController({ history: history.source });
    collected = true;
    vi.unstubAllGlobals();
    const listener = vi.fn();
    list.subscribe(listener);

    history.undoCount$.next(2);
    history.redoCount$.next(2);
    history.undoBarrier$.next(inherited);
    history.redoBarrier$.next(inherited);

    expect(listener).not.toHaveBeenCalled();
    expect(history.observed()).toBe(false);
  });

  it('查询表格继承同一套撤销 / 重做', async () => {
    const history = historySource(1, 0);
    const table = createQueryTableController({ history: history.source });
    expect(table.snapshot.history?.canUndo).toBe(true);
    await table.undo();
    expect(history.source.undo).toHaveBeenCalledOnce();
    table.dispose();
  });
});

describe('headless 列表的能力约束', () => {
  it('能力禁止的新增、编辑、删除与重排都被拒绝，写入回调一次也不调用', async () => {
    const records = rows('a', 'b');
    const onCreate = vi.fn(async () => new Row('c'));
    const onUpdate = vi.fn(async (record: Row) => record);
    const onDelete = vi.fn(async () => undefined);
    const commit = vi.fn(async () => undefined);
    const list = createEntityListController<Row>({
      capabilities: { canCreate: false, canEdit: false, canDelete: false },
      onCreate,
      onUpdate,
      onDelete,
      reorder: { metadata: manualOrder(), commit }
    });
    list.setRecords(records, records.length);

    await expect(list.create({ title: 'c' })).rejects.toThrow('Entity creation is not allowed');
    await expect(list.update('a', { title: 'x' })).rejects.toThrow('Entity update is not allowed');
    await expect(list.remove(['a'])).rejects.toThrow('Entity deletion is not allowed');
    await expect(list.reorder({ id: 'a', prevId: 'b', nextId: null })).rejects.toThrow('Entity reorder is not allowed');
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    for (const callback of [onCreate, onUpdate, onDelete, commit]) expect(callback).not.toHaveBeenCalled();
    expect(ids(list.snapshot.records)).toEqual(['a', 'b']);

    list.setCapabilities({ canCreate: true, canEdit: true, canDelete: true });
    expect(list.snapshot.reorder?.canReorder).toBe(true);
    await list.update('a', { title: 'x' });
    expect(onUpdate).toHaveBeenCalledOnce();
    list.dispose();
  });
});

describe('headless 列表手动排序', () => {
  it('没有配置手动排序时快照不带排序状态，重排直接拒绝', async () => {
    const list = createEntityListController({ records: rows('a', 'b') });
    expect(list.snapshot.reorder).toBeUndefined();
    await expect(list.reorder({ id: 'a', prevId: 'b', nextId: null })).rejects.toThrow(
      'EntityListController has no reorder action'
    );
    list.dispose();
  });

  it('整表手动排序、首页即全部、无查询无排序时可以重排', async () => {
    const { list } = reorderable();
    expect(list.snapshot.reorder).toEqual({ canReorder: false, pending: false });
    await list.refresh();
    expect(list.snapshot.reorder).toEqual({ canReorder: true, pending: false });
    list.dispose();
  });

  it.each([
    ['实体没有声明手动排序', { reorder: { metadata: manualOrder(false), commit: async () => undefined } }],
    [
      '主键不是字符串',
      { reorder: { metadata: manualOrder(true, PropertyType.integer), commit: async () => undefined } }
    ],
    ['按列排序', { sorts: [{ field: 'title', sort: 'asc' as const }] }],
    ['带用户条件', { query: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'a' }] } }],
    ['不在首页', { page: 1 }],
    ['整表能力禁止编辑', { capabilities: { canCreate: true, canEdit: false, canDelete: true } }],
    [
      '分组排序没有钉住分组',
      { reorder: { metadata: manualOrder({ groupBy: ['parentId'] }), commit: async () => undefined } }
    ]
  ] satisfies [string, Partial<EntityListControllerOptions<Row>>][])('%s时不能重排', async (_name, overrides) => {
    const { list } = reorderable(overrides);
    await list.refresh();
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    await expect(list.reorder({ id: 'a', prevId: 'c', nextId: null })).rejects.toThrow('Entity reorder is not allowed');
    list.dispose();
  });

  it('规则为空的查询不算用户条件；分组排序由固定条件钉住分组后可以重排', async () => {
    const pinned = reorderable({
      query: { combinator: 'and', rules: [] },
      reorder: {
        metadata: manualOrder({ groupBy: ['parentId'] }),
        fixedQuery: { combinator: 'and', rules: [{ field: 'parentId', operator: '=', value: 'p1' }] },
        commit: async () => undefined
      }
    });
    await pinned.list.refresh();
    expect(pinned.list.snapshot.reorder?.canReorder).toBe(true);
    pinned.list.dispose();
  });

  it('总数未知、本页之外还有记录或正在加载时不能重排', async () => {
    const unknownTotal = createEntityListController<Row>({
      load: () => ({ records: rows('a', 'b') }),
      reorder: { metadata: manualOrder(), commit: async () => undefined }
    });
    await unknownTotal.refresh();
    expect(unknownTotal.snapshot.reorder?.canReorder).toBe(false);
    unknownTotal.dispose();

    const partial = createEntityListController<Row>({
      load: () => ({ records: rows('a', 'b'), total: 3 }),
      reorder: { metadata: manualOrder(), commit: async () => undefined }
    });
    await partial.refresh();
    expect(partial.snapshot.reorder?.canReorder).toBe(false);
    partial.dispose();

    const { list } = reorderable();
    await list.refresh();
    const loading = list.refresh(() => new Promise(() => undefined));
    void loading;
    expect(list.snapshot.loading).toBe(true);
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    list.dispose();
  });

  it('按行判定只读：存在只读行时不能重排', async () => {
    const records = [new Row('a'), new Row('b', true)];
    const list = createEntityListController<Row>({
      load: () => ({ records, total: records.length }),
      reorder: { metadata: manualOrder(), commit: async () => undefined, canEditRow: record => !record.locked }
    });
    await list.refresh();
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    list.dispose();
  });

  it('同一行的更新写入未完成时不能重排，写入结束（无论成败）后恢复', async () => {
    const gate = Promise.withResolvers<void>();
    const failing = Promise.withResolvers<void>();
    const records = rows('a', 'b');
    const list = createEntityListController<Row>({
      records,
      reorder: { metadata: manualOrder(), commit: async () => undefined },
      onUpdate: (record, changes) => (changes['fail'] ? failing.promise : gate.promise.then(() => record))
    });
    list.setRecords(records, records.length);
    expect(list.snapshot.reorder?.canReorder).toBe(true);

    const update = list.update('a', { title: 'x' });
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    gate.resolve();
    await update;
    expect(list.snapshot.reorder?.canReorder).toBe(true);

    const rejected = list.update('b', { fail: true });
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    failing.reject(new Error('写入被拒'));
    await expect(rejected).rejects.toThrow('写入被拒');
    expect(list.snapshot.reorder?.canReorder).toBe(true);
    list.dispose();
  });

  it('重排进行中不能再次重排；成功后没有数据源时按邻居就地移动并发出 reordered', async () => {
    const gate = Promise.withResolvers<void>();
    const commit = vi.fn(() => gate.promise);
    const records = rows('a', 'b', 'c');
    const list = createEntityListController<Row>({ reorder: { metadata: manualOrder(), commit } });
    list.setRecords(records, records.length);
    const events: string[] = [];
    list.subscribe((_snapshot, event) => events.push(event.type));

    const move = { id: 'a', prevId: 'c', nextId: null };
    const reorder = list.reorder(move);
    expect(list.snapshot.reorder).toEqual({ canReorder: false, pending: true });
    await expect(list.reorder({ id: 'b', prevId: null, nextId: 'a' })).rejects.toThrow('Entity reorder is not allowed');
    gate.resolve();
    await reorder;

    expect(commit).toHaveBeenCalledExactlyOnceWith(move);
    expect(ids(list.snapshot.records)).toEqual(['b', 'c', 'a']);
    expect(list.snapshot.reorder).toEqual({ canReorder: true, pending: false });
    expect(events).toEqual(['statusChanged', 'reordered']);

    await list.reorder({ id: 'a', prevId: null, nextId: 'b' });
    expect(ids(list.snapshot.records)).toEqual(['a', 'b', 'c']);
    await list.reorder({ id: 'a', prevId: 'b', nextId: 'c' });
    expect(ids(list.snapshot.records)).toEqual(['b', 'a', 'c']);
    list.dispose();
  });

  it('有数据源时成功后重新加载，以数据库的顺序为准', async () => {
    let order = ['a', 'b', 'c'];
    const load = vi.fn(() => ({ records: rows(...order), total: order.length }));
    const commit = vi.fn(async () => {
      order = ['b', 'a', 'c'];
    });
    const list = createEntityListController<Row>({ load, reorder: { metadata: manualOrder(), commit } });
    await list.refresh();

    await list.reorder({ id: 'a', prevId: 'b', nextId: 'c' });

    expect(load).toHaveBeenCalledTimes(2);
    expect(ids(list.snapshot.records)).toEqual(['b', 'a', 'c']);
    list.dispose();
  });

  it('落库失败时拒绝并保留原顺序，之后可以再次重排', async () => {
    const commit = vi.fn<(move: unknown) => Promise<unknown>>().mockRejectedValueOnce(new Error('写入被拒'));
    const { list } = reorderable({}, commit);
    await list.refresh();

    await expect(list.reorder({ id: 'a', prevId: 'c', nextId: null })).rejects.toThrow('写入被拒');
    expect(ids(list.snapshot.records)).toEqual(['a', 'b', 'c']);
    expect(list.snapshot.reorder).toEqual({ canReorder: true, pending: false });
    expect(list.snapshot.error).toBeNull();

    await list.reorder({ id: 'a', prevId: 'c', nextId: null });
    expect(commit).toHaveBeenCalledTimes(2);
    list.dispose();
  });

  it('被移动的行或邻居不在当前列表时拒绝且零写入', async () => {
    const { list, commit } = reorderable();
    await list.refresh();
    await expect(list.reorder({ id: 'x', prevId: 'a', nextId: 'b' })).rejects.toThrow('Unknown entity: x');
    await expect(list.reorder({ id: 'a', prevId: 'x', nextId: null })).rejects.toThrow('Unknown entity: x');
    await expect(list.reorder({ id: 'a', prevId: null, nextId: 'x' })).rejects.toThrow('Unknown entity: x');
    expect(commit).not.toHaveBeenCalled();
    list.dispose();
  });

  it('落库期间视图已切换时不把结果套到新视图上', async () => {
    const gate = Promise.withResolvers<void>();
    const records = rows('a', 'b', 'c');
    const list = createEntityListController<Row>({
      reorder: { metadata: manualOrder(), commit: () => gate.promise }
    });
    list.setRecords(records, records.length);

    const reorder = list.reorder({ id: 'a', prevId: 'c', nextId: null });
    list.setRecords(rows('x', 'y'), 2);
    gate.resolve();
    await reorder;

    expect(ids(list.snapshot.records)).toEqual(['x', 'y']);
    expect(list.snapshot.reorder).toEqual({ canReorder: true, pending: false });
    list.dispose();
  });

  it('查询表格继承同一套手动排序', async () => {
    const records = rows('a', 'b');
    const table = createQueryTableController<Row>({
      reorder: { metadata: manualOrder(), commit: async () => undefined }
    });
    table.setRecords(records, records.length);
    await table.reorder({ id: 'b', prevId: null, nextId: 'a' });
    expect(ids(table.snapshot.records)).toEqual(['b', 'a']);
    table.dispose();
  });
});
