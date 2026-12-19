/**
 * 按实体仓库装配的列表控制器（US-403 AC#14）：三端默认 `EntityList` 共用，组件只提供输入与错误报告。
 * 这里用替身仓库核对装配：活查询、合并写入、删除、重排与按行能力；真实库上的行为由三端默认列表的真实组件用例覆盖。
 */
import { Entity, EntityBase, PropertyType, type EntityType } from '@aiao/rx';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { createRepositoryListController, type EntityInstance, type EntityListCursorQuery } from '../../index.js';

@Entity({
  name: 'RepositoryListTask',
  namespace: 'repository-list-test',
  manualOrder: true,
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'locked', type: PropertyType.boolean }
  ]
})
class RepositoryListTask extends EntityBase {
  declare title: string;
  declare locked: boolean;
}

const task = (id: string, title = id, locked = false): EntityInstance =>
  Object.assign(Object.create(RepositoryListTask.prototype), {
    id,
    title,
    locked,
    remove: vi.fn(async () => undefined)
  }) as EntityInstance;

function database() {
  const results = new Subject<EntityInstance[]>();
  const repository = {
    findByCursor: vi.fn<(options: EntityListCursorQuery) => Subject<EntityInstance[]>>(() => results),
    reorder: vi.fn(async () => undefined)
  };
  const mutations = vi.fn(async () => []);
  const rx = { entityManager: { getRepository: vi.fn(() => repository), mutations } };
  return { rx, repository, results, mutations };
}

const setup = (db: ReturnType<typeof database>, overrides: Record<string, unknown> = {}) =>
  createRepositoryListController({
    rx: db.rx as never,
    entity: RepositoryListTask as unknown as EntityType,
    history: {
      undoCount$: new Subject(),
      redoCount$: new Subject(),
      undoBarrier$: new Subject(),
      redoBarrier$: new Subject(),
      undo: vi.fn(),
      redo: vi.fn()
    } as never,
    query: { combinator: 'and', rules: [] },
    sorts: [],
    groupBy: null,
    capabilityContext: {},
    capabilities: { canCreate: true, canEdit: true, canDelete: true },
    onUpdateError: vi.fn(),
    ...overrides
  });

describe('createRepositoryListController', () => {
  it('订阅后按游标活查询取前一百条，推送即列表记录', () => {
    const db = database();
    const list = setup(db);
    list.subscribe(() => undefined);

    expect(db.repository.findByCursor).toHaveBeenCalledWith(
      expect.objectContaining({ where: { combinator: 'and', rules: [] }, limit: 100 })
    );
    db.results.next([task('a')]);
    expect(list.snapshot.records.map(record => record.id)).toEqual(['a']);
    list.dispose();
  });

  it('合并写入经 mutations 一次落库；失败时字段还原并交给 onUpdateError，这一批照常结算', async () => {
    const db = database();
    const onUpdateError = vi.fn();
    const list = setup(db, { onUpdateError });
    list.subscribe(() => undefined);
    const a = task('a', 'old');
    db.results.next([a]);

    await list.queueUpdate('a', { title: 'new' });
    expect(db.mutations).toHaveBeenCalledWith({
      create: new Map(),
      update: new Map([[RepositoryListTask, new Set([a])]]),
      remove: new Map()
    });

    const failure = new Error('denied');
    db.mutations.mockRejectedValueOnce(failure);
    await list.queueUpdate('a', { title: 'again' });
    expect(a['title']).toBe('new');
    expect(onUpdateError).toHaveBeenCalledWith(failure);
    list.dispose();
  });

  it('删除调用实体自己的 remove；重排落到仓库的 reorder', async () => {
    const db = database();
    const list = setup(db);
    list.subscribe(() => undefined);
    const a = task('a');
    db.results.next([a, task('b')]);

    await list.remove(['a']);
    expect(a.remove).toHaveBeenCalledOnce();

    await list.reorder({ id: 'b', prevId: null, nextId: 'a' });
    expect(db.repository.reorder).toHaveBeenCalledWith('b', { prevId: null, nextId: 'a' });
    list.dispose();
  });

  it('换能力上下文后按行能力重读：有只读行时不能重排', () => {
    const db = database();
    const list = setup(db);
    list.subscribe(() => undefined);
    db.results.next([task('a'), task('b')]);
    expect(list.snapshot.reorder?.canReorder).toBe(true);

    list.setCapabilityContext({ hostReadOnly: true }, { canCreate: false, canEdit: false, canDelete: false });
    expect(list.snapshot.capabilities?.canEdit).toBe(false);
    expect(list.snapshot.reorder?.canReorder).toBe(false);

    list.setCapabilityContext({}, { canCreate: true, canEdit: true, canDelete: true });
    expect(list.snapshot.reorder?.canReorder).toBe(true);
    list.dispose();
  });

  it('换分组字段即按新分组排序重新订阅，期间保留已显示的记录；分组不变时不重订', () => {
    const db = database();
    const list = setup(db);
    list.subscribe(() => undefined);
    db.results.next([task('a')]);

    list.setGroupBy(null);
    expect(db.repository.findByCursor).toHaveBeenCalledOnce();
    list.setGroupBy('locked');
    expect(db.repository.findByCursor).toHaveBeenCalledTimes(2);
    expect(db.repository.findByCursor.mock.calls[1][0].orderBy[0]).toEqual({ field: 'locked', sort: 'asc' });
    expect(list.snapshot.records.map(record => record.id)).toEqual(['a']);
    list.dispose();
  });

  it('没有实体类时没有活查询与重排，记录为空', () => {
    const db = database();
    const list = setup(db, { entity: undefined });
    list.subscribe(() => undefined);
    expect(db.repository.findByCursor).not.toHaveBeenCalled();
    expect(list.snapshot.loading).toBe(false);
    expect(list.snapshot.records).toEqual([]);
    expect(list.snapshot.reorder).toBeUndefined();
    list.dispose();
  });

  it('默认列表的勾选跨筛选与排序保留（与改用控制器之前一致）', () => {
    const db = database();
    const list = setup(db);
    list.subscribe(() => undefined);
    db.results.next([task('a'), task('b')]);
    list.select(['a']);

    list.setQuery({ combinator: 'and', rules: [{ field: 'title', operator: 'contains', value: 'b' }] });
    db.results.next([task('b')]);
    list.setSorts([{ field: 'title', sort: 'desc' }]);
    expect(list.snapshot.selectedIds).toEqual(['a']);
    list.dispose();
  });
});
