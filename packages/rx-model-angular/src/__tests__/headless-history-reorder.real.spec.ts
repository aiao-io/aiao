/**
 * Angular headless 列表的撤销 / 重做与手动排序（US-403 AC#11），真实栈：内存适配器 + `@aiao/rx-plugin-history`
 * + `Repository.reorder()`。场景与 React / Vue 同名用例一致，判定与结果都应与默认 `EntityList` 相同。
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
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectEntityList } from '../headless/bindings';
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

/** 宿主组件在字段初始化时注入列表；选项由用例在创建组件之前写好。 */
let hostOptions: EntityListControllerOptions<TaskRecord> = {};

@Component({ standalone: true, template: '' })
class ListHostComponent {
  readonly list = injectEntityList<TaskRecord>(hostOptions);
}

describe('Angular headless 列表：撤销 / 重做与手动排序（真实栈）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;

  beforeAll(async () => {
    // happy-dom 没有 BroadcastChannel：单 tab 测试不需要跨标签投递，桩与默认列表的真实用例相同
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        addEventListener(): void {
          // 单 tab：没有别的标签会投递
        }
        removeEventListener(): void {
          // 同上
        }
        postMessage(): void {
          // 单 tab 测试：不回环投递
        }
        close(): void {
          // 无资源可释放
        }
      }
    );
    rx = createInMemoryAiaoRx([Task, HeadlessLockedTask] as unknown as EntityType[]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
    adapter = (await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter;
  });

  beforeEach(() => {
    adapter.resetData();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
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

  /** 创建宿主组件并先取一次数。 */
  async function mountList(options: EntityListControllerOptions<TaskRecord>) {
    hostOptions = options;
    const fixture = TestBed.createComponent(ListHostComponent);
    fixture.detectChanges();
    const { list } = fixture.componentInstance;
    await list.controller.refresh();
    return { fixture, list };
  }

  it('钉住单组的分组排序实体可以重排：落库顺序与列表一致，与默认列表的拖放结果相同', async () => {
    await seedTasks('甲', '乙', '丙');
    const { list } = await mountList(source(Task as unknown as EntityType, ACTIVE_ONLY));
    expect(titles(list.snapshot().records)).toEqual(['甲', '乙', '丙']);
    expect(list.snapshot().reorder).toEqual({ canReorder: true, pending: false });

    const [first, , third] = list.snapshot().records;
    await list.controller.reorder({ id: third!.id, prevId: null, nextId: first!.id });

    expect(titles(list.snapshot().records)).toEqual(['丙', '甲', '乙']);
    expect(await storedActiveTitles()).toEqual(['丙', '甲', '乙']);
  });

  it('分组排序实体没有钉住单组时不能重排，强行重排零写入', async () => {
    await seedTasks('甲', '乙');
    const reorder = vi.spyOn(repositoryOf(Task as unknown as EntityType), 'reorder');
    const { list } = await mountList(source(Task as unknown as EntityType));
    expect(list.snapshot().reorder?.canReorder).toBe(false);

    const [first, second] = list.snapshot().records;
    await expect(list.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id })).rejects.toThrow(
      'Entity reorder is not allowed'
    );
    expect(reorder).not.toHaveBeenCalled();
  });

  it('update: system 的可排序实体不能编辑也不能重排（与默认列表整表只读一致），零写入', async () => {
    for (const title of ['甲', '乙']) await new HeadlessLockedTask({ title }).save();
    const locked = HeadlessLockedTask as unknown as EntityType;
    const reorder = vi.spyOn(repositoryOf(locked), 'reorder');
    const update = vi.spyOn(repositoryOf(locked), 'update');
    const { list } = await mountList(source(locked));
    expect(list.snapshot().capabilities?.canEdit).toBe(false);
    expect(list.snapshot().reorder?.canReorder).toBe(false);

    const [first, second] = list.snapshot().records;
    await expect(list.controller.reorder({ id: second!.id, prevId: null, nextId: first!.id })).rejects.toThrow(
      'Entity reorder is not allowed'
    );
    expect(reorder).not.toHaveBeenCalled();
    await expect(list.controller.update(first!.id, { title: '改' })).rejects.toThrow('Entity update is not allowed');
    expect(update).not.toHaveBeenCalled();
  });

  it('撤销 / 重做沿用历史插件：撤回行内修改并重新加载，重做再次应用', async () => {
    await seedTasks('甲');
    const { list } = await mountList(source(Task as unknown as EntityType, ACTIVE_ONLY));
    const [task] = list.snapshot().records;
    await vi.waitFor(() => expect(list.snapshot().history?.canUndo).toBe(true));
    const baseline = list.snapshot().history!.undoCount;

    await list.controller.update(task!.id, { title: '甲改' });
    expect(titles(list.snapshot().records)).toEqual(['甲改']);
    await vi.waitFor(() => expect(list.snapshot().history?.undoCount).toBe(baseline + 1));

    await list.controller.undo();
    expect(titles(list.snapshot().records)).toEqual(['甲']);
    expect(await storedActiveTitles()).toEqual(['甲']);
    await vi.waitFor(() => expect(list.snapshot().history?.canRedo).toBe(true));

    await list.controller.redo();
    expect(titles(list.snapshot().records)).toEqual(['甲改']);
  });

  it('宿主销毁时销毁控制器并退订历史来源', async () => {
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
    const { fixture } = await mountList({ records: [], history: scope });
    const observed = () => [...counts, ...barriers].some(subject => subject.observed);
    expect(observed()).toBe(true);

    fixture.destroy();

    expect(observed()).toBe(false);
  });
});
