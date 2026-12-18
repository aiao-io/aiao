/**
 * headless 列表的活查询取数（US-403 AC#14）。
 *
 * 默认列表改用列表控制器后数据仍实时更新：控制器按查询、排序与窗口订阅数据源，推送即替换记录，
 * 写入后不重新取数，由数据源推送新结果。`load` + 显式刷新保留给自定义场景，两种取数模型二选一。
 */
import { PropertyType, type EntityPropertyMetadata } from '@aiao/rx';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  createEntityListController,
  type EntityInstance,
  type EntityListLoadResult,
  type EntityListWatchContext,
  type ManualOrderListMetadata
} from '../../headless.js';

class Row implements EntityInstance {
  [key: string]: unknown;
  constructor(readonly id: string) {}
  async save(): Promise<void> {
    return;
  }
  async remove(): Promise<void> {
    return;
  }
}

const rows = (...ids: string[]): Row[] => ids.map(id => new Row(id));
const ids = (records: readonly EntityInstance[]): string[] => records.map(record => record.id);

const manualOrder: ManualOrderListMetadata = {
  manualOrder: true,
  propertyMap: new Map([['id', { name: 'id', type: PropertyType.uuid } as EntityPropertyMetadata]])
};

/** 活查询替身：每次订阅开一个新流，记下订阅上下文与是否已退订。 */
function liveSource() {
  const streams: { context: EntityListWatchContext; subject: Subject<EntityListLoadResult<Row>> }[] = [];
  const watch = vi.fn((context: EntityListWatchContext) => {
    const subject = new Subject<EntityListLoadResult<Row>>();
    streams.push({ context, subject });
    return subject;
  });
  const last = () => streams.at(-1)!;
  const push = (...values: string[]) => last().subject.next({ records: rows(...values) });
  return { watch, streams, last, push };
}

describe('headless 列表活查询', () => {
  it('有订阅者才订阅数据源，首个推送前处于加载中，之后每次推送都替换记录', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch, pageSize: 2 });
    expect(source.watch).not.toHaveBeenCalled();
    expect(list.snapshot.loading).toBe(true);

    const events: string[] = [];
    const unsubscribe = list.subscribe((_snapshot, event) => events.push(event.type));
    expect(source.watch).toHaveBeenCalledOnce();
    expect(source.last().context).toEqual({ query: undefined, sorts: [], page: 0, pageSize: 2, limit: 2 });

    source.push('a');
    expect(ids(list.snapshot.records)).toEqual(['a']);
    expect(list.snapshot.loading).toBe(false);
    expect(events).toEqual(['recordsChanged', 'loadFinished']);

    source.push('b', 'a');
    expect(ids(list.snapshot.records)).toEqual(['b', 'a']);
    expect(events.at(-1)).toBe('recordsChanged');

    unsubscribe();
    expect(source.last().subject.observed).toBe(false);
    list.dispose();
  });

  it('最后一个订阅者离开即退订，再订阅时保留旧记录并重新订阅；销毁后不再订阅', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch });
    const first = list.subscribe(() => undefined);
    const second = list.subscribe(() => undefined);
    source.push('a');
    first();
    expect(source.last().subject.observed).toBe(true);
    second();
    expect(source.last().subject.observed).toBe(false);

    const again = list.subscribe(() => undefined);
    expect(source.watch).toHaveBeenCalledTimes(2);
    expect(ids(list.snapshot.records)).toEqual(['a']);
    expect(list.snapshot.loading).toBe(true);
    source.push('a', 'b');
    expect(ids(list.snapshot.records)).toEqual(['a', 'b']);

    list.dispose();
    expect(source.last().subject.observed).toBe(false);
    again();
    expect(list.subscribe(() => undefined)).toBeTypeOf('function');
    expect(source.watch).toHaveBeenCalledTimes(2);
  });

  it('换查询、排序或页码时退订旧流、清掉旧页并按新上下文重新订阅，旧流迟到的推送不落进列表', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch, pageSize: 2 });
    list.subscribe(() => undefined);
    source.push('a', 'b');
    const stale = source.last().subject;

    const query = { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'x' }] };
    list.setQuery(query);
    expect(stale.observed).toBe(false);
    expect(list.snapshot.records).toEqual([]);
    expect(list.snapshot.loading).toBe(true);
    expect(source.last().context).toEqual({ query, sorts: [], page: 0, pageSize: 2, limit: 2 });
    stale.next({ records: rows('stale') });
    expect(list.snapshot.records).toEqual([]);

    list.setSorts([{ field: 'title', sort: 'asc' }]);
    expect(source.last().context.sorts).toEqual([{ field: 'title', sort: 'asc' }]);
    list.setPage(1);
    expect(source.last().context).toMatchObject({ page: 1, limit: 2 });
    expect(source.watch).toHaveBeenCalledTimes(4);
    list.dispose();
  });

  it('loadMore 按页扩大窗口重新订阅，期间保留已显示的记录；加载中或没有下一页时不做任何事', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch, pageSize: 2 });
    list.subscribe(() => undefined);

    list.loadMore();
    expect(source.watch).toHaveBeenCalledOnce();

    source.push('a', 'b');
    expect(list.snapshot.hasNext).toBe(true);
    list.loadMore();
    expect(source.last().context.limit).toBe(4);
    expect(ids(list.snapshot.records)).toEqual(['a', 'b']);
    expect(list.snapshot.loading).toBe(true);

    source.push('a', 'b', 'c');
    expect(list.snapshot.hasNext).toBe(false);
    list.loadMore();
    expect(source.watch).toHaveBeenCalledTimes(2);

    list.setQuery({ combinator: 'and', rules: [] });
    expect(source.last().context.limit).toBe(2);
    list.dispose();
  });

  it('数据源给出总数时按总数判断下一页', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch, pageSize: 2 });
    list.subscribe(() => undefined);
    source.last().subject.next({ records: rows('a', 'b'), total: 2 });
    expect(list.snapshot.hasNext).toBe(false);
    expect(list.snapshot.total).toBe(2);
    list.dispose();
  });

  it('数据源报错时停止加载并暴露错误，已显示的记录保留；refresh 重新订阅并等下一次推送', async () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch });
    list.subscribe(() => undefined);
    source.push('a');
    const failure = new Error('boom');
    source.last().subject.error(failure);
    expect(list.snapshot.error).toBe(failure);
    expect(list.snapshot.loading).toBe(false);
    expect(ids(list.snapshot.records)).toEqual(['a']);

    const refreshed = list.refresh();
    expect(source.watch).toHaveBeenCalledTimes(2);
    expect(list.snapshot.loading).toBe(true);
    expect(list.snapshot.error).toBeNull();
    source.push('a', 'b');
    await expect(refreshed).resolves.toHaveLength(2);

    const failed = list.refresh();
    source.last().subject.error(failure);
    await expect(failed).rejects.toBe(failure);
    list.dispose();
  });

  it('没有订阅者时 refresh 不订阅，直接给出当前记录', async () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch });
    await expect(list.refresh()).resolves.toEqual([]);
    expect(source.watch).not.toHaveBeenCalled();
    list.dispose();
  });

  it('写入后不改本地记录、不重新订阅，由数据源推送新结果；事件照常发出', async () => {
    const source = liveSource();
    const onCreate = vi.fn(async () => new Row('c'));
    const onUpdate = vi.fn(async () => undefined);
    const onDelete = vi.fn(async () => undefined);
    const commit = vi.fn(async () => undefined);
    const list = createEntityListController<Row>({
      watch: source.watch,
      onCreate,
      onUpdate,
      onDelete,
      reorder: { metadata: manualOrder, commit }
    });
    const events: string[] = [];
    list.subscribe((_snapshot, event) => events.push(event.type));
    source.push('a', 'b');
    events.length = 0;

    await list.create({ title: 'c' });
    await list.update('a', { title: 'x' });
    await list.remove(['b']);
    await list.reorder({ id: 'b', prevId: null, nextId: 'a' });

    expect(ids(list.snapshot.records)).toEqual(['a', 'b']);
    expect(events).toEqual([
      'created',
      'statusChanged',
      'updated',
      'statusChanged',
      'deleted',
      'statusChanged',
      'reordered'
    ]);
    expect(source.watch).toHaveBeenCalledOnce();
    expect(commit).toHaveBeenCalledOnce();
    list.dispose();
  });

  it('全部加载、不在加载中时才能重排；扩大窗口期间重排随之关闭', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({
      watch: source.watch,
      pageSize: 2,
      reorder: { metadata: manualOrder, commit: vi.fn() }
    });
    list.subscribe(() => undefined);
    expect(list.snapshot.reorder?.canReorder).toBe(false);

    source.push('a', 'b');
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    list.loadMore();
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    source.push('a', 'b', 'c');
    expect(list.snapshot.reorder?.canReorder).toBe(true);
    list.dispose();
  });

  it('无关事件重建快照时沿用原来的记录、排序与选择数组，记录变了才换新数组', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch, sorts: [{ field: 'id', sort: 'asc' }] });
    list.subscribe(() => undefined);
    source.push('a', 'b');
    list.select(['a']);
    const before = list.snapshot;

    list.setLoading(false);
    list.setCapabilities({ canCreate: true, canEdit: true, canDelete: true });
    expect(list.snapshot).not.toBe(before);
    expect(list.snapshot.records).toBe(before.records);
    expect(list.snapshot.sorts).toBe(before.sorts);
    expect(list.snapshot.selectedIds).toBe(before.selectedIds);

    source.push('a', 'b');
    expect(list.snapshot.records).not.toBe(before.records);

    // 数据源推来同一批实例（属性已原地更新）同样是一次新结果：记录数组照样换新，按引用比较的表格才会重绘
    const same = list.snapshot.records;
    source.last().subject.next({ records: [...same] });
    expect(list.snapshot.records).not.toBe(same);
    expect(list.snapshot.records).toEqual(same);
    list.dispose();
  });

  it('load 与 watch 只能二选一', () => {
    expect(() => createEntityListController<Row>({ load: () => ({ records: [] }), watch: liveSource().watch })).toThrow(
      'EntityListController accepts either load or watch'
    );
  });

  it('没有活查询时 loadMore 直接拒绝', () => {
    const list = createEntityListController<Row>({ records: rows('a') });
    expect(() => list.loadMore()).toThrow('EntityListController has no live source');
    list.dispose();
  });
});

describe('headless 列表合并写入', () => {
  it('同一微任务里排入的改动按行合并，交给 onUpdateMany 一次落库', async () => {
    const onUpdateMany = vi.fn(async () => undefined);
    const records = rows('a', 'b');
    const list = createEntityListController<Row>({ records, onUpdateMany });

    const first = list.queueUpdate('a', { title: 'x' });
    const second = list.queueUpdate('b', { done: true });
    const third = list.queueUpdate('a', { done: true });
    expect(first).toBe(second);
    expect(second).toBe(third);
    await first;

    expect(onUpdateMany).toHaveBeenCalledOnce();
    expect(onUpdateMany).toHaveBeenCalledWith([
      { record: records[0], changes: { title: 'x', done: true } },
      { record: records[1], changes: { done: true } }
    ]);

    await list.queueUpdate('b', { title: 'y' });
    expect(onUpdateMany).toHaveBeenCalledTimes(2);
    list.dispose();
  });

  it('排入即挡住重排，这一批落定（无论成败）后恢复', async () => {
    const gate = Promise.withResolvers<void>();
    const onUpdateMany = vi.fn(() => gate.promise);
    const records = rows('a', 'b');
    const list = createEntityListController<Row>({
      load: () => ({ records, total: 2 }),
      onUpdateMany,
      reorder: { metadata: manualOrder, commit: vi.fn() }
    });
    await list.refresh();
    expect(list.snapshot.reorder?.canReorder).toBe(true);

    const batch = list.queueUpdate('a', { title: 'x' });
    expect(list.snapshot.reorder?.canReorder).toBe(false);
    await expect(list.reorder({ id: 'b', prevId: null, nextId: 'a' })).rejects.toThrow('Entity reorder is not allowed');

    gate.reject(new Error('denied'));
    await expect(batch).rejects.toThrow('denied');
    expect(list.snapshot.reorder?.canReorder).toBe(true);
    list.dispose();
  });

  it('活查询下落库后只发出 updated，不改本地记录；有查询数据源时重新加载当前页', async () => {
    const source = liveSource();
    const live = createEntityListController<Row>({ watch: source.watch, onUpdateMany: vi.fn() });
    const events: string[] = [];
    live.subscribe((_snapshot, event) => events.push(event.type));
    source.push('a');
    events.length = 0;
    await live.queueUpdate('a', { title: 'x' });
    expect(events).toEqual(['statusChanged', 'updated', 'statusChanged']);
    expect(source.watch).toHaveBeenCalledOnce();
    live.dispose();

    const load = vi.fn(() => ({ records: rows('a') }));
    const loaded = createEntityListController<Row>({ load, onUpdateMany: vi.fn() });
    await loaded.refresh();
    await loaded.queueUpdate('a', { title: 'x' });
    expect(load).toHaveBeenCalledTimes(2);
    loaded.dispose();
  });

  it('未知记录、能力约束禁止编辑或没有批量写入动作时拒绝，且不落库', async () => {
    const onUpdateMany = vi.fn();
    const list = createEntityListController<Row>({ records: rows('a'), onUpdateMany });
    await expect(list.queueUpdate('zz', { title: 'x' })).rejects.toThrow('Unknown entity: zz');

    list.setCapabilities({ canCreate: true, canEdit: false, canDelete: true });
    await expect(list.queueUpdate('a', { title: 'x' })).rejects.toThrow('Entity update is not allowed');
    expect(onUpdateMany).not.toHaveBeenCalled();
    list.dispose();

    const bare = createEntityListController<Row>({ records: rows('a') });
    await expect(bare.queueUpdate('a', { title: 'x' })).rejects.toThrow(
      'EntityListController has no batch update action'
    );
    bare.dispose();
  });

  it('落定前视图已切换或已销毁：只结算，不再发出 updated', async () => {
    const gate = Promise.withResolvers<void>();
    const list = createEntityListController<Row>({ records: rows('a'), onUpdateMany: () => gate.promise });
    const events: string[] = [];
    list.subscribe((_snapshot, event) => events.push(event.type));
    const batch = list.queueUpdate('a', { title: 'x' });
    await Promise.resolve();
    list.setQuery({ combinator: 'and', rules: [] });
    events.length = 0;
    gate.resolve();
    await batch;
    expect(events).toEqual(['statusChanged']);
    list.dispose();
  });
});

describe('headless 列表保留选择（retainSelection）', () => {
  const query = (value: string) => ({ combinator: 'and', rules: [{ field: 'title', operator: 'contains', value }] });

  it('换查询、排序与记录推送都不清掉选择；只能新选当前页里的记录，已选的不在当前页也保留', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch, retainSelection: true });
    list.subscribe(() => undefined);
    source.push('a', 'b');
    list.select(['a']);

    list.setQuery(query('b'));
    source.push('b');
    expect(list.snapshot.selectedIds).toEqual(['a']);

    list.select([...list.snapshot.selectedIds, 'b', 'zz']);
    expect(list.snapshot.selectedIds).toEqual(['a', 'b']);

    list.setSorts([{ field: 'title', sort: 'asc' }]);
    source.push('a', 'b');
    expect(list.snapshot.selectedIds).toEqual(['a', 'b']);

    list.select(['b']);
    expect(list.snapshot.selectedIds).toEqual(['b']);
    list.dispose();
  });

  it('缺省时换查询即清空选择，记录推送后只保留当前页仍在的记录', () => {
    const source = liveSource();
    const list = createEntityListController<Row>({ watch: source.watch });
    list.subscribe(() => undefined);
    source.push('a', 'b');
    list.select(['a', 'b']);
    source.push('b');
    expect(list.snapshot.selectedIds).toEqual(['b']);

    list.setQuery(query('b'));
    expect(list.snapshot.selectedIds).toEqual([]);
    list.dispose();
  });
});
