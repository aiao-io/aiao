import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { AiaoRx } from '../../AiaoRx.js';
import { handleFindAllUpdate, handleFindOneUpdate } from '../../query/merge-update-basic.js';
import { UpdateDataCache, type UpdateClassification } from '../../query/merge-update.utils.js';
import type { RuleGroup } from '../../repository/query.interface.js';
import type { QueryOptions } from '../../repository/QueryManager.interface.js';
import { QueryTask } from '../../repository/QueryTask.js';
import type { AiaoRxEntityLocalUpdatedEventData } from '../../rx-events.js';

class Item {
  id!: string;
  status!: 'active' | 'inactive';
  score!: number;
}

const activeWhere = {
  combinator: 'and',
  rules: [{ field: 'status', operator: '=', value: 'active' }]
} satisfies RuleGroup<Item>;

const createItem = (id: string | undefined, status: Item['status'], score: number): Item => {
  const item = new Item();
  if (id !== undefined) item.id = id;
  item.status = status;
  item.score = score;
  return item;
};

const createTask = (options: QueryOptions<typeof Item>): QueryTask<typeof Item> =>
  new QueryTask<typeof Item>({
    cacheKey: options.type,
    options,
    runner: () => of<unknown>(undefined),
    entityType: Item,
    rx: {} as AiaoRx,
    depEntityTypeMap: new Map(),
    serialize: data => data as unknown as Item,
    onClean: () => undefined,
    getFingerprint: result => [JSON.stringify(result)]
  });

const createClassification = (overrides: Partial<UpdateClassification> = {}): UpdateClassification => ({
  updatedIds: new Set(),
  matchNowIds: new Set(),
  matchBeforeIds: new Set(),
  newlyMatchedIds: new Set(),
  newlyUnmatchedIds: new Set(),
  stillMatchedIds: new Set(),
  ...overrides
});

const createUpdate = (
  id: string,
  patch: Readonly<Partial<Item>>,
  inversePatch: Readonly<Partial<Item>> = {}
): AiaoRxEntityLocalUpdatedEventData<typeof Item> => ({
  type: 'UPDATE',
  namespace: 'public',
  entity: 'Item',
  id,
  recordAt: new Date('2026-01-01T00:00:00.000Z'),
  patch,
  inversePatch
});

const serializeUpdate = (event: AiaoRxEntityLocalUpdatedEventData<typeof Item>): Item =>
  createItem(event.id, event.patch.status ?? 'inactive', event.patch.score ?? 0);

describe('merge-update-basic', () => {
  it('merges existing patches, removes unmatched rows, adds new matches, and reorders findAll results', () => {
    const task = createTask({
      type: 'findAll',
      options: {
        where: activeWhere,
        orderBy: [{ field: 'score', sort: 'asc' }]
      }
    });
    const withoutId = createItem(undefined, 'active', 99);
    const updated = createItem('a', 'active', 3);
    const removed = createItem('b', 'active', 2);
    const untouched = createItem('c', 'active', 4);
    task.next([withoutId, updated, removed, untouched]);

    const cache = new UpdateDataCache(
      [
        createUpdate('a', { status: 'active', score: 1 }),
        createUpdate('b', { status: 'inactive' }),
        createUpdate('d', { status: 'active', score: 0 })
      ],
      serializeUpdate
    );

    handleFindAllUpdate(task, createClassification({ newlyMatchedIds: new Set(['c', 'd', 'missing']) }), cache);

    expect(task.result).toEqual([expect.objectContaining({ id: 'd', score: 0 }), updated, untouched, withoutId]);
    expect(updated).toMatchObject({ status: 'active', score: 1 });
    expect(removed.status).toBe('inactive');
  });

  it('refreshes an empty findOne only when a new entity matches', () => {
    const affected = createTask({ type: 'findOne', options: { where: activeWhere } });
    const unaffected = createTask({ type: 'findOne', options: { where: activeWhere } });
    affected.next(null);
    unaffected.next(undefined);
    const affectedRefresh = vi.spyOn(affected, 'refresh');
    const unaffectedRefresh = vi.spyOn(unaffected, 'refresh');

    handleFindOneUpdate(
      affected,
      createClassification({ newlyMatchedIds: new Set(['a']) }),
      new UpdateDataCache([], serializeUpdate)
    );
    handleFindOneUpdate(unaffected, createClassification(), new UpdateDataCache([], serializeUpdate));

    expect(affectedRefresh).toHaveBeenCalledOnce();
    expect(unaffectedRefresh).not.toHaveBeenCalled();
  });

  it('ignores a findOne result without an id', () => {
    const task = createTask({ type: 'findOne', options: { where: activeWhere } });
    task.next(createItem(undefined, 'active', 1));
    const refresh = vi.spyOn(task, 'refresh');

    handleFindOneUpdate(
      task,
      createClassification({ newlyMatchedIds: new Set(['a']) }),
      new UpdateDataCache([], serializeUpdate)
    );

    expect(refresh).not.toHaveBeenCalled();
  });

  it('merges a still-matching findOne patch without a database refresh', () => {
    const task = createTask({ type: 'findOne', options: { where: activeWhere } });
    const current = createItem('a', 'active', 1);
    task.next(current);
    const refresh = vi.spyOn(task, 'refresh');

    handleFindOneUpdate(
      task,
      createClassification(),
      new UpdateDataCache([createUpdate('a', { score: 5 })], serializeUpdate)
    );

    expect(refresh).not.toHaveBeenCalled();
    expect(task.result).toBe(current);
    expect(current.score).toBe(5);
  });

  it('refreshes findOne when a patch stops matching or can change ordered precedence', () => {
    const unmatchedTask = createTask({ type: 'findOne', options: { where: activeWhere } });
    const orderedTask = createTask({
      type: 'findOne',
      options: { where: activeWhere, orderBy: [{ field: 'score', sort: 'asc' }] }
    });
    unmatchedTask.next(createItem('a', 'active', 1));
    orderedTask.next(createItem('b', 'active', 2));
    const unmatchedRefresh = vi.spyOn(unmatchedTask, 'refresh');
    const orderedRefresh = vi.spyOn(orderedTask, 'refresh');

    handleFindOneUpdate(
      unmatchedTask,
      createClassification(),
      new UpdateDataCache([createUpdate('a', { status: 'inactive' })], serializeUpdate)
    );
    handleFindOneUpdate(
      orderedTask,
      createClassification(),
      new UpdateDataCache([createUpdate('b', { score: 0 })], serializeUpdate)
    );

    expect(unmatchedRefresh).toHaveBeenCalledOnce();
    expect(orderedRefresh).toHaveBeenCalledOnce();
  });

  it('refreshes an unchanged findOne when another entity starts matching', () => {
    const task = createTask({ type: 'findOne', options: { where: activeWhere } });
    task.next(createItem('a', 'active', 1));
    const refresh = vi.spyOn(task, 'refresh');

    handleFindOneUpdate(
      task,
      createClassification({ newlyMatchedIds: new Set(['b']) }),
      new UpdateDataCache([], serializeUpdate)
    );

    expect(refresh).toHaveBeenCalledOnce();
  });
});
