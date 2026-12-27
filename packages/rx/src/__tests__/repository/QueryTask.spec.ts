/**
 * @fileoverview QueryTask 单元测试
 *
 * 覆盖：
 * - 实体依赖计数的生命周期：run() 时按 relationEntityTypes 累加计数，clean() 时递减
 *   计数，归零后删除 key（QueryManager 的事件过滤只用 has() 判断）
 * - 过滤早于本地增量结果的运行器旧结果（stale runner emission guard）
 * - 运行器抛错只终结这一轮，不终结整个任务
 */

import { of, Subject, throwError, type Observable, type Observer } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { AiaoRx } from '../../AiaoRx.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { SyncType } from '../../entity/metadata-options.interface.js';
import { QueryTask, QueryTaskOptions } from '../../repository/QueryTask.js';
import { METADATA } from '../../rx.private.js';

class TestEntity {
  static entityName = 'TestEntity';
  id!: string;
  name!: string;
  rules!: string[];
}

class EdgeEntity {
  static entityName = 'EdgeEntity';
  id!: string;
}

(TestEntity as unknown as Record<symbol, unknown>)[METADATA] = {
  name: 'TestEntity',
  namespace: 'public',
  relationMap: new Map(),
  sync: {
    type: SyncType.None,
    local: { adapter: 'local' }
  }
};

const TestEntityType = TestEntity as unknown as EntityType;
const EdgeEntityType = EdgeEntity as unknown as EntityType;

interface CreateTaskOverrides {
  where?: unknown;
  relationEntityTypes?: Iterable<EntityType>;
}

const createTask = (
  depEntityTypeMap: Map<EntityType, number>,
  cacheKey = 'key',
  onClean: QueryTaskOptions<EntityType, unknown>['onClean'] = vi.fn(),
  overrides: CreateTaskOverrides = {}
) =>
  new QueryTask<EntityType>({
    options: {
      type: 'find',
      options: {
        where: overrides.where ?? {
          combinator: 'and',
          rules: [{ field: 'name', operator: '=', value: 'x' }]
        }
      }
    },
    runner: () => of([]),
    cacheKey,
    entityType: TestEntityType,
    relationEntityTypes: overrides.relationEntityTypes,
    rx: {} as AiaoRx,
    depEntityTypeMap,
    serialize: (v: unknown) => v,
    onClean,
    getFingerprint: () => []
  } as unknown as QueryTaskOptions<EntityType, unknown>);

describe('QueryTask - 实体依赖计数', () => {
  it('run() 应该为依赖实体累加计数', () => {
    const depEntityTypeMap = new Map<EntityType, number>();
    const task = createTask(depEntityTypeMap);

    task.run();

    expect(depEntityTypeMap.get(TestEntityType)).toBe(1);
  });

  it('Graph 普通对象 where 不应进入 RuleGroup 依赖分析', () => {
    const depEntityTypeMap = new Map<EntityType, number>();
    const task = createTask(depEntityTypeMap, 'graph-query', vi.fn(), {
      where: { rules: ['important'] },
      relationEntityTypes: [EdgeEntityType]
    });

    expect(() => task.run()).not.toThrow();
    expect(depEntityTypeMap.get(TestEntityType)).toBe(1);
    expect(depEntityTypeMap.get(EdgeEntityType)).toBe(1);
  });

  it('clean() 计数归零时应该删除 key，而不是保留 0', () => {
    const depEntityTypeMap = new Map<EntityType, number>();
    const task = createTask(depEntityTypeMap);

    task.run();
    task.clean();

    expect(depEntityTypeMap.has(TestEntityType)).toBe(false);
  });

  it('clean() 仍有其他任务依赖时应该保留递减后的计数', () => {
    const depEntityTypeMap = new Map<EntityType, number>();
    const task1 = createTask(depEntityTypeMap, 'key1');
    const task2 = createTask(depEntityTypeMap, 'key2');

    task1.run();
    task2.run();
    expect(depEntityTypeMap.get(TestEntityType)).toBe(2);

    task1.clean();
    expect(depEntityTypeMap.get(TestEntityType)).toBe(1);

    task2.clean();
    expect(depEntityTypeMap.has(TestEntityType)).toBe(false);
  });

  it('重复 clean() 不应继续递减其他任务的依赖计数', () => {
    const depEntityTypeMap = new Map<EntityType, number>();
    const task1 = createTask(depEntityTypeMap, 'key1');
    const task2 = createTask(depEntityTypeMap, 'key2');

    task1.run();
    task2.run();
    task1.clean();
    task1.clean();

    expect(depEntityTypeMap.get(TestEntityType)).toBe(1);
  });

  it('重复 clean() 只应清理一次缓存条目', () => {
    const onClean = vi.fn<(cacheKey: string, task: unknown) => void>();
    const task = createTask(new Map(), 'same-key', onClean);

    task.run();
    task.clean();
    task.clean();

    expect(onClean).toHaveBeenCalledOnce();
    // 第二参是任务本身：宿主按身份摘除，同键下接替它的新任务不受影响
    expect(onClean).toHaveBeenCalledWith('same-key', task);
  });

  it('clean() 未 run() 时不应该改动计数', () => {
    const depEntityTypeMap = new Map<EntityType, number>([[TestEntityType, 1]]);
    const task = createTask(depEntityTypeMap);

    task.clean();

    expect(depEntityTypeMap.get(TestEntityType)).toBe(1);
  });
});

const getFingerprint = (result: TestEntity[]) => result.map(entity => entity.id);

describe('QueryTask', () => {
  it('增量合并期间丢弃旧快照后，应重查取得只能由 SQL 补回的实体', () => {
    const initial = { id: 'existing', name: 'Existing Entity' } as TestEntity;
    const discovered = { id: 'discovered', name: 'SQL Entity' } as TestEntity;
    const added = { id: 'added', name: 'Incremental Entity' } as TestEntity;
    const stale$ = new Subject<TestEntity[]>();
    const fresh$ = new Subject<TestEntity[]>();
    const runner = vi.fn<() => Observable<TestEntity[]>>(() => fresh$);
    runner.mockReturnValueOnce(of([initial])).mockReturnValueOnce(stale$);
    const results: TestEntity[][] = [];
    const observer: Observer<TestEntity[]> = {
      next: value => results.push(value),
      error: vi.fn(),
      complete: vi.fn()
    };
    const task = new QueryTask<typeof TestEntity, TestEntity[]>({
      cacheKey: 'find-all',
      options: {
        type: 'findAll',
        options: {
          where: {
            combinator: 'and',
            rules: []
          }
        }
      },
      runner,
      getFingerprint,
      entityType: TestEntity,
      rx: {
        schemaManager: {
          getEntityType: () => TestEntity
        }
      } as unknown as AiaoRx,
      depEntityTypeMap: new Map(),
      serialize: data => (data as { patch: TestEntity }).patch,
      onClean: vi.fn()
    });

    task.observers.add(observer);
    task.observerCount = 1;
    task.run();

    task.refresh();
    task.next([initial, added]);
    stale$.next([initial, discovered]);
    expect(results).toEqual([[initial], [initial, added]]);

    fresh$.next([initial, discovered, added]);
    expect(results).toEqual([[initial], [initial, added], [initial, discovered, added]]);
    expect(runner).toHaveBeenCalledTimes(3);
    task.clean();
  });
});

describe('QueryTask - 运行器失败', () => {
  /** 造一个「第一轮抛错、之后正常」的任务，并把观察者收到的东西记下来 */
  const createFailingTask = () => {
    let runnerCalls = 0;
    const values: unknown[] = [];
    const errors: unknown[] = [];
    const onClean = vi.fn();

    const task = new QueryTask<EntityType>({
      options: { type: 'find', options: { where: { combinator: 'and', rules: [] } } },
      runner: () => {
        runnerCalls++;
        return runnerCalls === 1 ? throwError(() => new Error('运行器炸了')) : of([{ id: 'a' }]);
      },
      cacheKey: 'failing',
      entityType: TestEntityType,
      rx: {} as AiaoRx,
      depEntityTypeMap: new Map(),
      serialize: (v: unknown) => v,
      onClean,
      getFingerprint: () => []
    } as unknown as QueryTaskOptions<EntityType, unknown>);

    task.observers.add({
      next: (v: unknown) => values.push(v),
      error: (e: unknown) => errors.push(e),
      complete: () => undefined
    } as Observer<unknown>);

    return { task, values, errors, onClean, runnerCalls: () => runnerCalls };
  };

  it('运行器抛错照常送达观察者', () => {
    const { task, errors } = createFailingTask();

    task.run();

    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('运行器炸了');
  });

  it('运行器抛错后 refresh() 仍能重新执行查询', () => {
    const { task, runnerCalls } = createFailingTask();

    task.run();
    expect(runnerCalls()).toBe(1);

    task.refresh();

    // 关键断言：错误顺着 switchMap 冒到外层会终结整条 refresh$ 管道，
    // 此后 refresh() 静默空转 —— 运行器调用数会停在 1，查询永久冻结。
    expect(runnerCalls()).toBe(2);
  });

  it('失败一轮后的下一轮结果照常写进 result', () => {
    const { task } = createFailingTask();

    task.run();
    task.refresh();

    expect(task.result).toEqual([{ id: 'a' }]);
  });
});

describe('QueryTask.reread() —— 别的标签页离开之后的重读', () => {
  type Rows = readonly string[];

  /** 每一轮查询交出一个 Subject，由用例决定它何时出结果、何时失败 */
  const setup = () => {
    const rounds: { readonly localOnly: boolean; readonly rows$: Subject<Rows> }[] = [];
    const task = new QueryTask<EntityType, Rows>({
      options: { type: 'findAll', options: { where: { combinator: 'and', rules: [] } } },
      runner: (localOnly = false) => {
        const rows$ = new Subject<Rows>();
        rounds.push({ localOnly, rows$ });
        return rows$;
      },
      cacheKey: 'reread',
      entityType: TestEntityType,
      rx: {} as AiaoRx,
      depEntityTypeMap: new Map(),
      serialize: (v: unknown) => v,
      onClean: vi.fn(),
      autoCache: false,
      getFingerprint: rows => [...rows]
    } as QueryTaskOptions<EntityType, Rows>);
    const values: Rows[] = [];
    const errors: unknown[] = [];
    task.observers.add({ next: rows => values.push(rows), error: e => errors.push(e), complete: () => undefined });
    return { task, rounds, values, errors };
  };

  /** 第一份结果已经交出的任务 */
  const settled = () => {
    const context = setup();
    context.task.run();
    context.rounds[0].rows$.next(['a']);
    return context;
  };

  it('读到新的就发，没变就不发', () => {
    const { task, rounds, values } = settled();

    task.reread();
    expect(rounds.map(({ localOnly }) => localOnly)).toEqual([false, true]);
    rounds[1].rows$.next(['a']);
    expect(values).toEqual([['a']]);

    task.reread();
    rounds[2].rows$.next(['a', 'b']);
    expect(values).toEqual([['a'], ['a', 'b']]);
  });

  it('失败不送给观察者，下一次并进事件时补上', () => {
    const { task, rounds, values, errors } = settled();

    task.reread();
    rounds[1].rows$.error(new Error('读不出来'));
    expect({ values, errors, rounds: rounds.length }).toEqual({ values: [['a']], errors: [], rounds: 2 });

    task.next(['a', 'c']);
    rounds[2].rows$.next(['a', 'b', 'c']);
    expect(values).toEqual([['a'], ['a', 'c'], ['a', 'b', 'c']]);
    expect(errors).toEqual([]);

    // 已经补上，之后的事件不再重读
    task.next(['a', 'b', 'c', 'd']);
    expect(rounds).toHaveLength(3);
  });

  it('失败之后，正常的一轮照旧报错', () => {
    const { task, rounds, errors } = settled();
    task.reread();
    rounds[1].rows$.error(new Error('重读'));

    task.refresh();
    rounds[2].rows$.error(new Error('正常'));

    expect(errors).toEqual([new Error('正常')]);
  });

  it('正常的一轮还没出结果：等它出了再读，先开始的旧结果盖不掉重读的', () => {
    const { task, rounds, values } = setup();
    task.run();

    task.reread();
    expect(rounds).toHaveLength(1);

    rounds[0].rows$.next(['a']);
    expect(rounds).toHaveLength(2);
    rounds[1].rows$.next(['a', 'b']);
    expect(values).toEqual([['a'], ['a', 'b']]);
  });

  it('重读途中并进了事件：那次读到的作废，再读一次', () => {
    const { task, rounds, values } = settled();

    task.reread();
    task.next(['a', 'c']);
    rounds[1].rows$.next(['a', 'b']);
    expect(values).toEqual([['a'], ['a', 'c']]);

    rounds[2].rows$.next(['a', 'b', 'c']);
    expect(values.at(-1)).toEqual(['a', 'b', 'c']);
  });

  it('重读途中正常的一轮开始：重读作废，由那一轮补上', () => {
    const { task, rounds, values } = settled();

    task.reread();
    task.refresh();
    expect(rounds[1].rows$.observed).toBe(false);

    rounds[2].rows$.next(['a', 'b']);
    expect(values).toEqual([['a'], ['a', 'b']]);
    expect(rounds).toHaveLength(3);
  });

  it('不打断正常的一轮：它之后再出结果照收，适配器重连后靠的就是这个', () => {
    const { task, rounds, values } = settled();

    task.reread();
    rounds[1].rows$.next(['a', 'b']);
    rounds[0].rows$.next(['a', 'b', 'c']);

    expect(values.at(-1)).toEqual(['a', 'b', 'c']);
  });

  it('还没有人订阅、已经清理掉的任务都不读；清理时撤掉在跑的重读', () => {
    const idle = setup();
    idle.task.reread();
    expect(idle.rounds).toEqual([]);

    const { task, rounds } = settled();
    task.reread();
    task.clean();
    expect(rounds[1].rows$.observed).toBe(false);
    task.reread();
    expect(rounds).toHaveLength(2);
  });
});
