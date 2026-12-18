/**
 * Vue headless 列表的撤销 / 重做与手动排序（US-403 AC#11），真实栈：内存适配器 + `@aiao/rx-plugin-history`
 * + `Repository.reorder()`。场景与 React / Angular 同名用例一致，判定与结果都应与默认 `EntityList` 相同。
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
import { mount } from '@vue/test-utils';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, reactive } from 'vue';
import { useEntityList, type UseEntityListResult } from '../headless';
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

describe('Vue headless 列表：撤销 / 重做与手动排序（真实栈）', () => {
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

  /** 在组件 setup 里调用 composable，先取一次数。 */
  async function mountList(options: EntityListControllerOptions<TaskRecord>) {
    const host = defineComponent({
      setup() {
        return { binding: useEntityList(options) };
      },
      render() {
        return h('div');
      }
    });
    const wrapper = mount(host);
    const binding = (wrapper.vm as unknown as { binding: UseEntityListResult<TaskRecord> }).binding;
    await binding.controller.refresh();
    return { wrapper, binding };
  }

  it('钉住单组的分组排序实体可以重排：落库顺序与列表一致，与默认列表的拖放结果相同', async () => {
    await seedTasks('甲', '乙', '丙');
    const { binding, wrapper } = await mountList(source(Task as unknown as EntityType, ACTIVE_ONLY));
    expect(titles(binding.snapshot.value.records)).toEqual(['甲', '乙', '丙']);
    expect(binding.snapshot.value.reorder).toEqual({ canReorder: true, pending: false });

    const [first, , third] = binding.snapshot.value.records;
    await binding.controller.reorder({ id: third!.id, prevId: null, nextId: first!.id });

    expect(titles(binding.snapshot.value.records)).toEqual(['丙', '甲', '乙']);
    expect(await storedActiveTitles()).toEqual(['丙', '甲', '乙']);
    wrapper.unmount();
  });

  it('分组排序实体没有钉住单组时不能重排，强行重排零写入', async () => {
    await seedTasks('甲', '乙');
    const reorder = vi.spyOn(repositoryOf(Task as unknown as EntityType), 'reorder');
    const { binding, wrapper } = await mountList(source(Task as unknown as EntityType));
    expect(binding.snapshot.value.reorder?.canReorder).toBe(false);

    const [first, second] = binding.snapshot.value.records;
    await expect(binding.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id })).rejects.toThrow(
      'Entity reorder is not allowed'
    );
    expect(reorder).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('update: system 的可排序实体不能编辑也不能重排（与默认列表整表只读一致），零写入', async () => {
    for (const title of ['甲', '乙']) await new HeadlessLockedTask({ title }).save();
    const locked = HeadlessLockedTask as unknown as EntityType;
    const reorder = vi.spyOn(repositoryOf(locked), 'reorder');
    const update = vi.spyOn(repositoryOf(locked), 'update');
    const { binding, wrapper } = await mountList(source(locked));
    expect(binding.snapshot.value.capabilities?.canEdit).toBe(false);
    expect(binding.snapshot.value.reorder?.canReorder).toBe(false);

    const [first, second] = binding.snapshot.value.records;
    await expect(binding.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id })).rejects.toThrow(
      'Entity reorder is not allowed'
    );
    expect(reorder).not.toHaveBeenCalled();
    await expect(binding.controller.update(first!.id, { title: '改' })).rejects.toThrow('Entity update is not allowed');
    expect(update).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('撤销 / 重做沿用历史插件：撤回行内修改并重新加载，重做再次应用', async () => {
    await seedTasks('甲');
    const { binding, wrapper } = await mountList(source(Task as unknown as EntityType, ACTIVE_ONLY));
    const [task] = binding.snapshot.value.records;
    await vi.waitFor(() => expect(binding.snapshot.value.history?.canUndo).toBe(true));
    const baseline = binding.snapshot.value.history!.undoCount;

    await binding.controller.update(task!.id, { title: '甲改' });
    expect(titles(binding.snapshot.value.records)).toEqual(['甲改']);
    await vi.waitFor(() => expect(binding.snapshot.value.history?.undoCount).toBe(baseline + 1));

    await binding.controller.undo();
    expect(titles(binding.snapshot.value.records)).toEqual(['甲']);
    expect(await storedActiveTitles()).toEqual(['甲']);
    await vi.waitFor(() => expect(binding.snapshot.value.history?.canRedo).toBe(true));

    await binding.controller.redo();
    expect(titles(binding.snapshot.value.records)).toEqual(['甲改']);
    wrapper.unmount();
  });

  it('选项放进 reactive() 也照常工作：历史来源与重排配置按原对象使用', async () => {
    await seedTasks('甲', '乙');
    const { binding, wrapper } = await mountList(reactive(source(Task as unknown as EntityType, ACTIVE_ONLY)));
    await vi.waitFor(() => expect(binding.snapshot.value.history?.canUndo).toBe(true));
    expect(binding.snapshot.value.reorder?.canReorder).toBe(true);

    const [first, second] = binding.snapshot.value.records;
    await binding.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id });
    expect(await storedActiveTitles()).toEqual(['乙', '甲']);

    await binding.controller.undo();
    expect(await storedActiveTitles()).toEqual(['甲', '乙']);
    wrapper.unmount();
  });

  it('卸载时销毁控制器并退订历史来源', async () => {
    const counts = [new BehaviorSubject(1), new BehaviorSubject(0)] as const;
    const barriers = [new BehaviorSubject(null), new BehaviorSubject(null)] as const;
    const scope = {
      undoCount$: counts[0],
      redoCount$: counts[1],
      undoBarrier$: barriers[0],
      redoBarrier$: barriers[1],
      undo: async () => undefined,
      redo: async () => undefined
    };
    const { wrapper } = await mountList({ records: [], history: scope });
    const observed = () => [...counts, ...barriers].some(subject => subject.observed);
    expect(observed()).toBe(true);

    wrapper.unmount();

    expect(observed()).toBe(false);
  });
});
