/**
 * React headless 列表的撤销 / 重做与手动排序（US-403 AC#11），真实栈：内存适配器 + `@aiao/rx-plugin-history`
 * + `Repository.reorder()`。场景与默认 `EntityList` 的真实用例（`entity-list.real.spec.tsx`）对齐：
 * 同一个按 `completed` 分组的 `Task`、同一个钉住进行中任务的固定条件、同一个 `update: 'system'` 的锁定实体，
 * 判定与结果都应与默认列表一致。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  type EntityType,
  type HistoryScopeAPI,
  type RuleGroup
} from '@aiao/rx';
import {
  defaultListOrderBy,
  deriveEntityCapabilities,
  type EntityInstance,
  type EntityListControllerOptions,
  type ListFixedQuery
} from '@aiao/rx-model/headless';
import { Task } from '@aiao/rx-test/entities';
import { act, renderHook, waitFor } from '@testing-library/react';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEntityList } from '../headless';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, type InMemoryAiaoRxAdapter } from './testing/in-memory-rx';

/** 整表手动排序、但 `update: 'system'` 的实体：默认列表整表只读、不开拖拽手柄 */
@Entity({
  name: 'HeadlessLockedTask',
  namespace: 'test',
  manualOrder: true,
  permissions: { update: 'system' },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'sortOrder', type: PropertyType.string }
  ]
})
class HeadlessLockedTask extends EntityBase {
  declare title: string;
}

type TaskRecord = EntityInstance & { title: string };

const ACTIVE_ONLY: ListFixedQuery = {
  combinator: 'and',
  rules: [{ field: 'completed', operator: '=', value: false }]
};

const titles = (records: readonly TaskRecord[]): string[] => records.map(record => record.title);

describe('React headless 列表：撤销 / 重做与手动排序（真实栈）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;

  beforeAll(async () => {
    rx = createInMemoryAiaoRx([Task, HeadlessLockedTask] as unknown as EntityType[]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
    adapter = (await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter;
  });

  beforeEach(() => {
    adapter.resetData();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const history = (): HistoryScopeAPI =>
    (rx as unknown as { versionManager: { history(): HistoryScopeAPI } }).versionManager.history();
  const repositoryOf = (entity: EntityType) => rx.entityManager.getRepository(entity);

  /** 与演示页同一写法的数据源：固定条件与用户条件合并，未按列排序时用手动顺序。 */
  function source(entity: EntityType, fixedQuery?: ListFixedQuery): EntityListControllerOptions<TaskRecord> {
    const repository = repositoryOf(entity);
    const metadata = getEntityMetadata(entity);
    return {
      capabilities: deriveEntityCapabilities(metadata),
      history: history(),
      async load({ query, sorts, page, pageSize }) {
        const user = (query as RuleGroup | undefined)?.rules ?? [];
        const where = { combinator: 'and', rules: [...(fixedQuery?.rules ?? []), ...user] } as RuleGroup;
        const orderBy = sorts.length > 0 ? [...sorts] : defaultListOrderBy(metadata);
        const [records, total] = await Promise.all([
          firstValueFrom(repository.find({ where, orderBy, limit: pageSize, offset: page * pageSize } as never)),
          firstValueFrom(repository.count({ where } as never))
        ]);
        return { records: records as unknown as TaskRecord[], total };
      },
      async onUpdate(record, changes) {
        return (await repository.update(record as never, changes as never)) as unknown as TaskRecord;
      },
      reorder: {
        metadata,
        fixedQuery,
        commit: move => repository.reorder(move.id as never, { prevId: move.prevId, nextId: move.nextId } as never)
      }
    };
  }

  /** 数据库里的进行中任务，按手动顺序。 */
  const storedActiveTitles = async (): Promise<string[]> => {
    const rows = await firstValueFrom(
      repositoryOf(Task as unknown as EntityType).find({ where: ACTIVE_ONLY } as never)
    );
    return titles(rows as unknown as TaskRecord[]);
  };

  async function seedTasks(...names: string[]): Promise<void> {
    for (const title of names) await new Task({ title, completed: false }).save();
  }

  async function renderTasks(fixedQuery?: ListFixedQuery) {
    const hook = renderHook(() => useEntityList(source(Task as unknown as EntityType, fixedQuery)));
    await act(() => hook.result.current.controller.refresh());
    return hook;
  }

  it('钉住单组的分组排序实体可以重排：落库顺序与列表一致，与默认列表的拖放结果相同', async () => {
    await seedTasks('甲', '乙', '丙');
    const { result } = await renderTasks(ACTIVE_ONLY);
    expect(titles(result.current.snapshot.records)).toEqual(['甲', '乙', '丙']);
    expect(result.current.snapshot.reorder).toEqual({ canReorder: true, pending: false });

    const [first, , third] = result.current.snapshot.records;
    await act(() => result.current.controller.reorder({ id: third!.id, prevId: null, nextId: first!.id }));

    expect(titles(result.current.snapshot.records)).toEqual(['丙', '甲', '乙']);
    expect(await storedActiveTitles()).toEqual(['丙', '甲', '乙']);
    expect(result.current.snapshot.reorder).toEqual({ canReorder: true, pending: false });
  });

  it('分组排序实体没有钉住单组时不能重排，强行重排零写入', async () => {
    await seedTasks('甲', '乙');
    const reorder = vi.spyOn(repositoryOf(Task as unknown as EntityType), 'reorder');
    const { result } = await renderTasks();
    expect(result.current.snapshot.reorder?.canReorder).toBe(false);

    const [first, second] = result.current.snapshot.records;
    await expect(
      act(() => result.current.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id }))
    ).rejects.toThrow('Entity reorder is not allowed');
    expect(reorder).not.toHaveBeenCalled();
    expect(await storedActiveTitles()).toEqual(['甲', '乙']);
  });

  it('按列排序或带用户条件时不能重排，撤掉后恢复', async () => {
    await seedTasks('甲', '乙');
    const { result } = await renderTasks(ACTIVE_ONLY);
    act(() => result.current.controller.setSorts([{ field: 'title', sort: 'desc' }]));
    await act(() => result.current.controller.refresh());
    expect(result.current.snapshot.reorder?.canReorder).toBe(false);

    act(() => result.current.controller.setSorts([]));
    act(() =>
      result.current.controller.setQuery({ combinator: 'and', rules: [{ field: 'title', operator: '=', value: '甲' }] })
    );
    await act(() => result.current.controller.refresh());
    expect(result.current.snapshot.reorder?.canReorder).toBe(false);

    act(() => result.current.controller.setQuery(undefined));
    await act(() => result.current.controller.refresh());
    expect(result.current.snapshot.reorder?.canReorder).toBe(true);
  });

  it('update: system 的可排序实体不能编辑也不能重排（与默认列表整表只读一致），零写入', async () => {
    for (const title of ['甲', '乙']) await new HeadlessLockedTask({ title }).save();
    const locked = HeadlessLockedTask as unknown as EntityType;
    const reorder = vi.spyOn(repositoryOf(locked), 'reorder');
    const update = vi.spyOn(repositoryOf(locked), 'update');
    const { result } = renderHook(() => useEntityList(source(locked)));
    await act(() => result.current.controller.refresh());
    expect(result.current.snapshot.capabilities?.canEdit).toBe(false);
    expect(result.current.snapshot.reorder?.canReorder).toBe(false);

    const [first, second] = result.current.snapshot.records;
    await expect(
      act(() => result.current.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id }))
    ).rejects.toThrow('Entity reorder is not allowed');
    expect(reorder).not.toHaveBeenCalled();
    await expect(act(() => result.current.controller.update(first!.id, { title: '改' }))).rejects.toThrow(
      'Entity update is not allowed'
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('撤销 / 重做沿用历史插件：撤回行内修改并重新加载，重做再次应用', async () => {
    await seedTasks('甲');
    const { result } = await renderTasks(ACTIVE_ONLY);
    const [task] = result.current.snapshot.records;
    await waitFor(() => expect(result.current.snapshot.history?.canUndo).toBe(true));
    const baseline = result.current.snapshot.history!.undoCount;

    await act(() => result.current.controller.update(task!.id, { title: '甲改' }));
    expect(titles(result.current.snapshot.records)).toEqual(['甲改']);
    await waitFor(() => expect(result.current.snapshot.history?.undoCount).toBe(baseline + 1));

    await act(() => result.current.controller.undo());
    expect(titles(result.current.snapshot.records)).toEqual(['甲']);
    expect(await storedActiveTitles()).toEqual(['甲']);
    await waitFor(() => expect(result.current.snapshot.history?.canRedo).toBe(true));

    await act(() => result.current.controller.redo());
    expect(titles(result.current.snapshot.records)).toEqual(['甲改']);
    expect(await storedActiveTitles()).toEqual(['甲改']);
  });
});
