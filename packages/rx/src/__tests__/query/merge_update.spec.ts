import { emptyFunction } from '@aiao/utils';
import { firstValueFrom, map, of, timer } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AiaoRxError } from '../../AiaoRxError.js';
import { ENTITY_STATIC_TYPES } from '../../entity/entity.interface.js';
import query_merge_update_cache_impl from '../../query/merge_update.js';
import type { CountOptions, FindAllOptions } from '../../repository/query-options.interface.js';
import type { QueryOptions } from '../../repository/QueryManager.interface.js';
import { QueryTask } from '../../repository/QueryTask.js';
import type { AiaoRxEntityLocalUpdatedEventData } from '../../rx-events.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { STATUS } from '../../rx.private.js';
import {
  collectEmissions,
  createHarnessQueryTask,
  type EntityCache,
  type HarnessTaskOptions
} from '../../testing/query-task-harness.js';
import { Post, Tag } from '../fixtures/test-entities.js';

describe('query_merge_update_cache', () => {
  class TestEntity {
    [key: string]: unknown;
    static [ENTITY_STATIC_TYPES] = { idType: '' as string };
    id = '';
  }

  type TestEntityType = typeof TestEntity;
  type TestEntityData = InstanceType<TestEntityType>;
  type UpdateEvent = AiaoRxEntityLocalUpdatedEventData<TestEntityType>;

  /** 经真正的 `QueryManager` 造查询任务，`result$` 与 `serialize` 全部来自生产代码。 */
  const createMockQueryTask = <RT>(
    taskOptions: HarnessTaskOptions<TestEntityType, RT>
  ): QueryTask<TestEntityType, RT> => createHarnessQueryTask(TestEntity, taskOptions);

  const query_merge_update_cache = <RT>(task: QueryTask<TestEntityType, RT>, events: UpdateEvent[]): void => {
    query_merge_update_cache_impl(task as unknown as QueryTask<TestEntityType>, events);
  };

  /**
   * 创建模拟的更新事件数据
   */
  const createMockUpdateEvent = (entity: TestEntityData, previousEntity?: Partial<TestEntityData>): UpdateEvent => {
    return {
      type: 'UPDATE',
      namespace: 'test',
      entity: 'TestEntity',
      id: entity.id,
      entityType: TestEntity,
      recordAt: new Date(0),
      patch: entity,
      inversePatch: previousEntity ?? entity
    };
  };

  describe('get - 单实体查询', () => {
    it('应该合并匹配 id 的增量 patch', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'get',
          options: 'run-1',
          runner: () => of({ id: 'run-1', title: 'Delay task', status: 'queued' })
        });

        const results = [
          { id: 'run-1', title: 'Delay task', status: 'queued' },
          { id: 'run-1', title: 'Delay task', status: 'completed' }
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        query_merge_update_cache(task, [
          createMockUpdateEvent(
            { id: 'run-1', status: 'completed' },
            { id: 'run-1', title: 'Delay task', status: 'queued' }
          )
        ]);
      });
    });

    it('查询没命中（结果为 null）时把事件负载序列化成结果', () => {
      const task = createMockQueryTask<TestEntityData | null>({
        type: 'get',
        options: 'run-1',
        runner: () => of(null)
      });

      const emissions = collectEmissions(task);

      // `null` 是"查过、没有"，不是"还没查"——上游守卫只拦 `undefined`，所以这条 UPDATE
      // 会真的落到结果上。此刻手里没有实例可以就地打 patch，只能把事件负载整个序列化出去。
      // 只有 runner 查空时返回 `null` 才有这一幕：`Repository.get` 查空直接报错，流随之终结。
      query_merge_update_cache(task as unknown as QueryTask<TestEntityType>, [
        createMockUpdateEvent({ id: 'run-1', title: 'Delay task', status: 'completed' })
      ]);

      expect(emissions).toEqual([null, { id: 'run-1', title: 'Delay task', status: 'completed' }]);
    });

    it('事件批次里没有目标 id 时不动结果', () => {
      const task = createMockQueryTask({
        type: 'get',
        options: 'run-1',
        runner: () => of({ id: 'run-1', title: 'Delay task', status: 'queued' })
      });

      const refreshSpy = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // 变更事件是按批次投递的，一批里混着别的行是常态。`get` 定点取一条，
      // 批次里没有它就既不该发射也不该回 SQL。
      query_merge_update_cache(task, [
        createMockUpdateEvent({ id: 'run-2', status: 'completed' }),
        createMockUpdateEvent({ id: 'run-3', status: 'completed' })
      ]);

      expect(refreshSpy).not.toHaveBeenCalled();
      expect(emissions).toEqual([{ id: 'run-1', title: 'Delay task', status: 'queued' }]);
    });

    it('同批同 id 的多条 UPDATE 全部落到结果上', () => {
      const task = createMockQueryTask({
        type: 'get',
        options: 'run-1',
        runner: () => of({ id: 'run-1', status: 'queued', progress: 0 })
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [
        createMockUpdateEvent({ id: 'run-1', status: 'running' }, { id: 'run-1', status: 'queued' }),
        createMockUpdateEvent({ id: 'run-1', progress: 50 }, { id: 'run-1', progress: 0 })
      ]);

      expect(emissions.at(-1)).toEqual({ id: 'run-1', status: 'running', progress: 50 });
    });
  });

  describe('findAll - 全量查询', () => {
    it('应该移除不再匹配 where 条件的实体', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findAll',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'status', operator: '=', value: 'active' }]
            }
          },
          runner: () =>
            of([
              { id: '1', title: 'Task 1', status: 'active' },
              { id: '2', title: 'Task 2', status: 'active' }
            ])
        });

        const results = [
          [
            { id: '1', title: 'Task 1', status: 'active' },
            { id: '2', title: 'Task 2', status: 'active' }
          ],
          // Task 2 状态变为 completed,应该被移除
          [{ id: '1', title: 'Task 1', status: 'active' }]
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        // Task 2 从 active 变为 completed
        const updateEvent = createMockUpdateEvent(
          { id: '2', title: 'Task 2', status: 'completed' },
          { id: '2', title: 'Task 2', status: 'active' }
        );
        query_merge_update_cache(task, [updateEvent]);
      });
    });

    it('应该添加新匹配 where 条件的实体', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findAll',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'status', operator: '=', value: 'active' }]
            }
          },
          runner: () => of([{ id: '1', title: 'Task 1', status: 'active' }])
        });

        const results = [
          [{ id: '1', title: 'Task 1', status: 'active' }],
          // Task 2 状态从 inactive 变为 active,应该被添加
          [
            { id: '1', title: 'Task 1', status: 'active' },
            { id: '2', title: 'Task 2', status: 'active' }
          ]
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        // Task 2 从 inactive 变为 active
        const updateEvent = createMockUpdateEvent(
          { id: '2', title: 'Task 2', status: 'active' },
          { id: '2', title: 'Task 2', status: 'inactive' }
        );
        query_merge_update_cache(task, [updateEvent]);
      });
    });

    it('应该更新仍然匹配的实体的字段值', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findAll',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'status', operator: '=', value: 'active' }]
            }
          },
          runner: () =>
            of([
              { id: '1', title: 'Task 1', status: 'active', priority: 5 },
              { id: '2', title: 'Task 2', status: 'active', priority: 3 }
            ])
        });

        const results = [
          [
            { id: '1', title: 'Task 1', status: 'active', priority: 5 },
            { id: '2', title: 'Task 2', status: 'active', priority: 3 }
          ],
          // Task 1 优先级从 5 变为 10,仍然匹配,字段值更新
          [
            { id: '1', title: 'Task 1', status: 'active', priority: 10 },
            { id: '2', title: 'Task 2', status: 'active', priority: 3 }
          ]
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        const updateEvent = createMockUpdateEvent(
          { id: '1', title: 'Task 1', status: 'active', priority: 10 },
          { id: '1', title: 'Task 1', status: 'active', priority: 5 }
        );
        query_merge_update_cache(task, [updateEvent]);
      });
    });

    it('应该在更新后按 orderBy 重新排序', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findAll',
          options: {
            where: { combinator: 'and', rules: [] },
            orderBy: [{ field: 'priority', sort: 'desc' }]
          },
          runner: () =>
            of([
              { id: '1', title: 'Task 1', priority: 10 },
              { id: '2', title: 'Task 2', priority: 5 },
              { id: '3', title: 'Task 3', priority: 3 }
            ])
        });

        const results = [
          [
            { id: '1', title: 'Task 1', priority: 10 },
            { id: '2', title: 'Task 2', priority: 5 },
            { id: '3', title: 'Task 3', priority: 3 }
          ],
          // Task 3 优先级从 3 变为 15,应该排到最前面
          [
            { id: '3', title: 'Task 3', priority: 15 },
            { id: '1', title: 'Task 1', priority: 10 },
            { id: '2', title: 'Task 2', priority: 5 }
          ]
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        const updateEvent = createMockUpdateEvent(
          { id: '3', title: 'Task 3', priority: 15 },
          { id: '3', title: 'Task 3', priority: 3 }
        );
        query_merge_update_cache(task, [updateEvent]);
      });
    });

    it('应该同时处理新匹配和不再匹配的实体', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findAll',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'completed', operator: '=', value: false }]
            }
          },
          runner: () =>
            of([
              { id: '1', title: 'Task 1', completed: false },
              { id: '2', title: 'Task 2', completed: false }
            ])
        });

        const results = [
          [
            { id: '1', title: 'Task 1', completed: false },
            { id: '2', title: 'Task 2', completed: false }
          ],
          // Task 1 变为 completed(移除), Task 3 变为 false(添加)
          [
            { id: '2', title: 'Task 2', completed: false },
            { id: '3', title: 'Task 3', completed: false }
          ]
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        const updateEvents = [
          createMockUpdateEvent(
            { id: '1', title: 'Task 1', completed: true },
            { id: '1', title: 'Task 1', completed: false }
          ),
          createMockUpdateEvent(
            { id: '3', title: 'Task 3', completed: false },
            { id: '3', title: 'Task 3', completed: true }
          )
        ];
        query_merge_update_cache(task, updateEvents);
      });
    });
  });

  describe('find - 分页查询', () => {
    it('应该在结果集受影响时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'find',
        options: {
          where: { combinator: 'and', rules: [] },
          limit: 3,
          orderBy: [{ field: 'priority', sort: 'desc' }]
        },
        runner: () =>
          of([
            { id: '1', title: 'Task 1', priority: 10 },
            { id: '2', title: 'Task 2', priority: 5 },
            { id: '3', title: 'Task 3', priority: 3 }
          ])
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 2 优先级变化,影响当前结果集
      const updateEvent = createMockUpdateEvent(
        { id: '2', title: 'Task 2', priority: 15 },
        { id: '2', title: 'Task 2', priority: 5 }
      );
      query_merge_update_cache(task, [updateEvent]);

      // 应该触发刷新
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('应该在有新匹配实体时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'find',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'status', operator: '=', value: 'active' }]
          },
          limit: 3
        },
        runner: () =>
          of([
            { id: '1', title: 'Task 1', status: 'active' },
            { id: '2', title: 'Task 2', status: 'active' }
          ])
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 3 从 inactive 变为 active
      const updateEvent = createMockUpdateEvent(
        { id: '3', title: 'Task 3', status: 'active' },
        { id: '3', title: 'Task 3', status: 'inactive' }
      );
      query_merge_update_cache(task, [updateEvent]);

      // 应该触发刷新
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('不应该在不影响结果集时触发刷新', () => {
      const task = createMockQueryTask({
        type: 'find',
        options: {
          where: { combinator: 'and', rules: [] },
          limit: 3
        },
        runner: () =>
          of([
            { id: '1', title: 'Task 1', priority: 10 },
            { id: '2', title: 'Task 2', priority: 5 },
            { id: '3', title: 'Task 3', priority: 3 }
          ])
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 4 不在结果集中,更新不影响
      const updateEvent = createMockUpdateEvent(
        { id: '4', title: 'Task 4', priority: 8 },
        { id: '4', title: 'Task 4', priority: 1 }
      );
      query_merge_update_cache(task, [updateEvent]);

      // 不应该触发刷新
      expect(refreshSpy).not.toHaveBeenCalled();
    });
  });

  describe('findByCursor - 游标分页查询', () => {
    it('应该在结果集受影响时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'findByCursor',
        options: {
          where: { combinator: 'and', rules: [] },
          orderBy: [{ field: 'id', sort: 'asc' }],
          limit: 3
        },
        runner: () =>
          of([
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' },
            { id: '3', title: 'Task 3' }
          ])
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 2 被更新,可能影响排序
      const updateEvent = createMockUpdateEvent({ id: '2', title: 'Task 2 Updated' }, { id: '2', title: 'Task 2' });
      query_merge_update_cache(task, [updateEvent]);

      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('应该在有新匹配实体时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'findByCursor',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'visible', operator: '=', value: true }]
          },
          orderBy: [{ field: 'id', sort: 'asc' }],
          limit: 3
        },
        runner: () =>
          of([
            { id: '1', title: 'Task 1', visible: true },
            { id: '2', title: 'Task 2', visible: true }
          ])
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 3 从 false 变为 true
      const updateEvent = createMockUpdateEvent(
        { id: '3', title: 'Task 3', visible: true },
        { id: '3', title: 'Task 3', visible: false }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('findOne - 单条查询', () => {
    it('应该在当前结果不再匹配时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'findOne',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'status', operator: '=', value: 'active' }]
          }
        },
        runner: () => of({ id: '1', title: 'Task 1', status: 'active' })
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 1 状态变为 completed,不再匹配
      const updateEvent = createMockUpdateEvent(
        { id: '1', title: 'Task 1', status: 'completed' },
        { id: '1', title: 'Task 1', status: 'active' }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('应该在无排序时 JS 更新当前结果字段值', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findOne',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'status', operator: '=', value: 'active' }]
            }
            // 没有 orderBy
          },
          runner: () => of({ id: '1', title: 'Task 1', status: 'active', priority: 5 })
        });

        const results = [
          { id: '1', title: 'Task 1', status: 'active', priority: 5 },
          { id: '1', title: 'Task 1', status: 'active', priority: 10 } // 字段值更新
        ];
        let resultIndex = 0;

        task.result$.subscribe({
          next: d => {
            try {
              expect(d).toEqual(results[resultIndex]);
              resultIndex++;
              if (resultIndex === 2) {
                done();
              }
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });

        // Task 1 优先级从 5 变为 10
        const updateEvent = createMockUpdateEvent(
          { id: '1', title: 'Task 1', status: 'active', priority: 10 },
          { id: '1', title: 'Task 1', status: 'active', priority: 5 }
        );
        query_merge_update_cache(task, [updateEvent]);
      });
    });

    it('应该在有排序时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'findOne',
        options: {
          where: { combinator: 'and', rules: [] },
          orderBy: [{ field: 'priority', sort: 'desc' }]
        },
        runner: () => of({ id: '1', title: 'Task 1', priority: 10 })
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 1 优先级变化,可能不再是第一个
      const updateEvent = createMockUpdateEvent(
        { id: '1', title: 'Task 1', priority: 5 },
        { id: '1', title: 'Task 1', priority: 10 }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('应该在当前无结果且有新匹配时触发 SQL 刷新', () => {
      const task = createMockQueryTask({
        type: 'findOne',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'status', operator: '=', value: 'active' }]
          }
        },
        runner: () => of(null)
      });

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // Task 1 从 inactive 变为 active
      const updateEvent = createMockUpdateEvent(
        { id: '1', title: 'Task 1', status: 'active' },
        { id: '1', title: 'Task 1', status: 'inactive' }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('count - 计数查询', () => {
    /** 按调用次序依次返回 SQL 计数，模拟「每次重数都去库里读一遍」。 */
    const createCountTask = (
      counts: number[],
      where: CountOptions<TestEntityType>['where'] = { combinator: 'and', rules: [] },
      cachedById?: EntityCache
    ): QueryTask<TestEntityType, number> => {
      let call = 0;
      return createMockQueryTask<number>({
        type: 'count',
        options: { where },
        runner: () => of(counts[Math.min(call++, counts.length - 1)]),
        cachedById
      });
    };

    it('新匹配的实体应该触发 SQL 重数', () => {
      const task = createCountTask([5, 6], {
        combinator: 'and',
        rules: [{ field: 'completed', operator: '=', value: false }]
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // Task 1 从 completed: true 变为 false —— 新匹配
      const updateEvent = createMockUpdateEvent(
        { id: '1', title: 'Task 1', completed: false },
        { id: '1', title: 'Task 1', completed: true }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([5, 6]);
    });

    it('复合 where 下真实的增量 patch(只含被改字段)应该识别新匹配实体并触发 SQL 重数(RXD-017)', () => {
      // 模拟生产环境的实体缓存:更新前,id='1' 的完整实体已缓存为
      // { status: 'inactive', priority: 5 }。生产 QueryManager#serialize 会把增量
      // patch 经 entityManager 合并进这个缓存实体,补全成完整实体后再交给合并算法。
      const task = createCountTask(
        [5, 6],
        {
          combinator: 'and',
          rules: [
            { field: 'status', operator: '=', value: 'active' },
            { field: 'priority', operator: '=', value: 5 }
          ]
        },
        { '1': { id: '1', status: 'inactive', priority: 5 } }
      );
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // Task 1 的 priority 此前一直是 5(未变),本次更新只有 status 从
      // inactive 变为 active。真实的增量 patch 只含被改字段,不含未变的
      // priority —— 这是本用例要复现的关键条件,不同于 createMockUpdateEvent
      // 把整个实体当 patch 的简化写法。
      const updateEvent: UpdateEvent = {
        type: 'UPDATE',
        namespace: 'test',
        entity: 'TestEntity',
        id: '1',
        entityType: TestEntity,
        recordAt: new Date(0),
        patch: { status: 'active' },
        inversePatch: { status: 'inactive' }
      };
      query_merge_update_cache(task, [updateEvent]);

      // 停在 [5] 就是回归:gating 层拿裸 patch 判定复合 where 时,缺失字段恒判 false,
      // count_boundary_crossed 永远算不出「跨过边界」,SQL 重数不会触发。
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([5, 6]);
    });

    it('不再匹配的实体应该触发 SQL 重数', () => {
      const task = createCountTask([5, 4], {
        combinator: 'and',
        rules: [{ field: 'completed', operator: '=', value: false }]
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // Task 1 从 completed: false 变为 true —— 新不匹配
      const updateEvent = createMockUpdateEvent(
        { id: '1', title: 'Task 1', completed: true },
        { id: '1', title: 'Task 1', completed: false }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([5, 4]);
    });

    it('混合批次(同时有新匹配和新不匹配)应该只触发一次 SQL 重数', () => {
      // count_boundary_crossed 要正确处理的关键场景:批次里 Task 1/2 新匹配、Task 3
      // 新不匹配,match_where 与 match_where_before 在批次级别是各自独立的存在性判断,
      // 两者会**同时为真**,和"批次里只是几个本来就匹配的稳定实体"完全没法区分——
      // 只有逐实体配对比较自己的 patch/inversePatch,才能看出每一个实体各自是否跨过了
      // where 边界,不受同批次其它实体方向的干扰(见 need_refresh_update.ts 的注释)。
      const task = createCountTask([10, 11], {
        combinator: 'and',
        rules: [{ field: 'status', operator: '=', value: 'active' }]
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      const updateEvents = [
        // Task 1 变为 active(新匹配)
        createMockUpdateEvent(
          { id: '1', title: 'Task 1', status: 'active' },
          { id: '1', title: 'Task 1', status: 'inactive' }
        ),
        // Task 2 变为 active(新匹配)
        createMockUpdateEvent(
          { id: '2', title: 'Task 2', status: 'active' },
          { id: '2', title: 'Task 2', status: 'inactive' }
        ),
        // Task 3 变为 inactive(新不匹配)
        createMockUpdateEvent(
          { id: '3', title: 'Task 3', status: 'inactive' },
          { id: '3', title: 'Task 3', status: 'active' }
        )
      ];
      query_merge_update_cache(task, updateEvents);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([10, 11]);
    });

    it('inversePatch 为空(更新前态未知)时必须 SQL 刷新,不能当作"没变化"', () => {
      // sqlite 的 UPDATE 钩子拿不到旧值,适配器对系统表(AiaoRxChange/AiaoRxSync/...)
      // 只能发出「patch = 整行新值 + inversePatch = {}」的事件。
      // 此时 getSerializedBefore 还原出来的"更新前态"与更新后完全相同,
      // 于是 match_where 与 match_where_before 恒同为 false ——
      // 一条从"匹配"变成"不匹配"的行(remoteId: null → 30348)在增量合并里彻底隐形。
      let runCount = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'remoteId', operator: '=', value: null }]
          }
        },
        runner: () => {
          runCount++;
          return of(runCount === 1 ? 1 : 0);
        }
      });

      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [
        {
          type: 'UPDATE',
          namespace: 'test',
          entity: 'TestEntity',
          id: '1',
          entityType: TestEntity,
          recordAt: new Date(0),
          patch: { id: '1', remoteId: 30348, branchId: 'main' },
          inversePatch: {}
        }
      ]);

      // 停在 [1] 就是回归:更新前态未知时既没 refresh 也没 recalculate,
      // 活查询会永久停留在过期结果上。
      expect(emissions).toEqual([1, 0]);
    });

    describe('groupBy 分组计数', () => {
      /** 数 status = active 的行按 transactionId 分成几组 */
      const createGroupedCountTask = (counts: number[]): QueryTask<TestEntityType, number> => {
        let call = 0;
        return createMockQueryTask<number>({
          type: 'count',
          options: {
            where: { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] },
            groupBy: ['transactionId']
          },
          runner: () => of(counts[Math.min(call++, counts.length - 1)])
        });
      };

      it('一直匹配的实体换了分组字段的值应该触发 SQL 重数', () => {
        // 分组计数数的是组数：行一直在 where 里，换到另一组同样可能让组数变化
        const task = createGroupedCountTask([2, 3]);
        const refresh = vi.spyOn(task, 'refresh');
        const emissions = collectEmissions(task);

        query_merge_update_cache(task, [
          createMockUpdateEvent(
            { id: '1', status: 'active', transactionId: 'tx-2' },
            { id: '1', status: 'active', transactionId: 'tx-1' }
          )
        ]);

        expect(refresh).toHaveBeenCalledTimes(1);
        expect(emissions).toEqual([2, 3]);
      });

      it('一直匹配、分组字段与 where 都没变的实体不应触发 SQL 重数', () => {
        const task = createGroupedCountTask([2, 3]);
        const refresh = vi.spyOn(task, 'refresh');
        const emissions = collectEmissions(task);

        query_merge_update_cache(task, [
          createMockUpdateEvent(
            { id: '1', title: 'B', status: 'active', transactionId: 'tx-1' },
            { id: '1', title: 'A', status: 'active', transactionId: 'tx-1' }
          )
        ]);

        expect(refresh).not.toHaveBeenCalled();
        expect(emissions).toEqual([2]);
      });

      it('前后都不匹配 where 的实体换分组不应触发 SQL 重数', () => {
        const task = createGroupedCountTask([2, 3]);
        const refresh = vi.spyOn(task, 'refresh');
        const emissions = collectEmissions(task);

        query_merge_update_cache(task, [
          createMockUpdateEvent(
            { id: '1', status: 'inactive', transactionId: 'tx-2' },
            { id: '1', status: 'inactive', transactionId: 'tx-1' }
          )
        ]);

        expect(refresh).not.toHaveBeenCalled();
        expect(emissions).toEqual([2]);
      });
    });

    it('一直匹配、只改了无关字段的实体不应触发 SQL 重数', () => {
      // 重数要给回与首个结果不同的值：同值会被去重，停在 [8] 分不出「没刷新」与「刷新了但数没变」，
      // 把 count 门控退回批次级的 match_where（merge_update.ts count 分支要避免的那种）也照样绿。
      const task = createCountTask([8, 9], {
        combinator: 'and',
        rules: [{ field: 'status', operator: '=', value: 'active' }]
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // Task 1 更新前后都是 active，只改了 title
      const updateEvent = createMockUpdateEvent(
        { id: '1', title: 'Task 1 Updated', status: 'active' },
        { id: '1', title: 'Task 1', status: 'active' }
      );
      query_merge_update_cache(task, [updateEvent]);

      expect(refresh).not.toHaveBeenCalled();
      expect(emissions).toEqual([8]);
    });

    it('即使一批里多个实体同时新不匹配，也只信 SQL 重数结果而不做本地扣减', () => {
      // 不再是 `Math.max(0, 1 - 2)` 的本地钳制——这里就是 SQL 给回的权威值。
      const task = createCountTask([1, 0], {
        combinator: 'and',
        rules: [{ field: 'status', operator: '=', value: 'active' }]
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      const updateEvents = [
        createMockUpdateEvent(
          { id: '1', title: 'Task 1', status: 'inactive' },
          { id: '1', title: 'Task 1', status: 'active' }
        ),
        createMockUpdateEvent(
          { id: '2', title: 'Task 2', status: 'inactive' },
          { id: '2', title: 'Task 2', status: 'active' }
        )
      ];
      query_merge_update_cache(task, updateEvents);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([1, 0]);
    });
  });

  describe('跨 Tab 增量 UPDATE 的字段完整性', () => {
    const where: CountOptions<TestEntityType>['where'] = {
      combinator: 'and',
      rules: [
        { field: 'status', operator: '=', value: 'active' },
        { field: 'priority', operator: '=', value: 5 }
      ]
    };

    const createPartialUpdate = (
      patch: Partial<TestEntityData>,
      inversePatch: Partial<TestEntityData>
    ): UpdateEvent => ({
      type: 'UPDATE',
      namespace: 'test',
      entity: 'TestEntity',
      id: '1',
      entityType: TestEntity,
      origin: 'cross-tab',
      recordAt: new Date(0),
      patch,
      inversePatch
    });

    it.each([
      { direction: '新匹配', before: 'inactive', after: 'active', counts: [0, 1] },
      { direction: '不再匹配', before: 'active', after: 'inactive', counts: [1, 0] }
    ])('没有实体缓存时 count 通过 SQL 识别$direction', ({ before, after, counts }) => {
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: { where },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: after }, { status: before })]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual(counts);
    });

    it('同一残缺缓存连续收到增量事件时每次都按 SQL 结果更新 count', () => {
      const counts = [0, 1, 0];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: { where },
        cachedById: { '1': { id: '1', status: 'inactive' } },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'active' }, { status: 'inactive' })]);
      query_merge_update_cache(task, [createPartialUpdate({ status: 'inactive' }, { status: 'active' })]);

      expect(refresh).toHaveBeenCalledTimes(2);
      expect(emissions).toEqual(counts);
    });

    it.each(['and', 'or'] as const)('嵌套 %s 条件缺少字段时 count 不能把未知匹配当成不匹配', combinator => {
      const counts = [0, 1];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: {
          where: {
            combinator,
            rules: [
              {
                combinator: 'and',
                rules: [
                  { field: 'status', operator: '=', value: 'active' },
                  { field: 'priority', operator: '=', value: 5 }
                ]
              },
              { field: 'archived', operator: '=', value: false }
            ]
          }
        },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'active' }, { status: 'inactive' })]);

      expect(emissions).toEqual(counts);
    });

    it.each(['find', 'findAll', 'findByCursor'] as const)('%s 没有缓存时通过 SQL 取得新匹配行的完整字段', type => {
      const row = { id: '1', title: 'Task 1', status: 'active', priority: 5 };
      let call = 0;
      const options = { where, orderBy: [{ field: 'id', sort: 'asc' as const }], limit: 3 };
      const query: QueryOptions<TestEntityType> =
        type === 'findAll' ? { type, options: { where } }
        : type === 'find' ? { type, options }
        : { type, options };
      const task = createMockQueryTask({
        ...query,
        runner: () => of(call++ === 0 ? [] : [row])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'active' }, { status: 'inactive' })]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([[], [row]]);
    });

    it('findOne 没有缓存时通过 SQL 取得新匹配行的完整字段', () => {
      const row = { id: '1', title: 'Task 1', status: 'active', priority: 5 };
      let call = 0;
      const task = createMockQueryTask({
        type: 'findOne',
        options: { where },
        runner: () => of(call++ === 0 ? null : row)
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'active' }, { status: 'inactive' })]);

      expect(emissions).toEqual([null, row]);
    });

    // 补丁改的是条件读的 status（前后都不命中 'active'），条件里另一列取自缓存：
    // 明确的 null 是已知值，由 JS 判定不跨界；undefined 与缺失说明这一列没加载过，回 SQL。
    it.each([
      { name: '显式 null', cached: { id: '1', optional: null }, refreshes: 0 },
      { name: 'undefined', cached: { id: '1', optional: undefined }, refreshes: 1 },
      { name: '缺少字段', cached: { id: '1' }, refreshes: 1 }
    ])('count 对$name采用正确的刷新策略', ({ cached, refreshes }) => {
      const runner = vi.fn(() => of(1));
      const task = createMockQueryTask({
        type: 'count',
        options: {
          where: {
            combinator: 'and',
            rules: [
              { field: 'optional', operator: '=', value: null },
              { field: 'status', operator: '=', value: 'active' }
            ]
          }
        },
        cachedById: { '1': cached },
        runner
      });
      const refresh = vi.spyOn(task, 'refresh');
      collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'archived' }, { status: 'inactive' })]);

      expect(refresh).toHaveBeenCalledTimes(refreshes);
      expect(runner).toHaveBeenCalledTimes(refreshes + 1);
    });

    // JSON 路径只看承载它的顶层列：列已知时内部缺键是数据本身的状态，列没加载过才回 SQL。
    it.each([
      { name: '完整空对象', cached: { id: '1', settings: {} }, refreshes: 0 },
      { name: '显式 null', cached: { id: '1', settings: null }, refreshes: 0 },
      { name: '缺少顶层字段', cached: { id: '1' }, refreshes: 1 }
    ])('JSON 路径在$name中缺键时 count 保持正确刷新策略', ({ cached, refreshes }) => {
      const runner = vi.fn(() => of(0));
      const task = createMockQueryTask({
        type: 'count',
        options: {
          where: {
            combinator: 'and',
            rules: [
              { field: 'settings.theme', operator: '=', value: 'dark' },
              { field: 'status', operator: '=', value: 'active' }
            ]
          }
        },
        cachedById: { '1': cached },
        runner
      });
      const refresh = vi.spyOn(task, 'refresh');
      collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'archived' }, { status: 'inactive' })]);

      expect(refresh).toHaveBeenCalledTimes(refreshes);
      expect(runner).toHaveBeenCalledTimes(refreshes + 1);
    });

    it('JSON 路径的 = null 把缺键当作 NULL，与 SQL 的 IS NULL 一致', () => {
      // json_extract(settings, '$.theme') IS NULL 对缺失的键为真：主题被清掉的这一行进了计数
      const counts = [0, 1];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: {
          where: { combinator: 'and', rules: [{ field: 'settings.theme', operator: '=', value: null }] }
        },
        cachedById: { '1': { id: '1', settings: { theme: 'dark' } } },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ settings: {} }, { settings: { theme: 'dark' } })]);

      expect(emissions).toEqual(counts);
    });

    const createUncachedTask = (
      type: 'count' | 'find' | 'findAll' | 'findByCursor' | 'findOne'
    ): QueryTask<TestEntityType> => {
      const orderBy = [{ field: 'id', sort: 'asc' as const }];
      const erase = <RT>(task: QueryTask<TestEntityType, RT>) => task as unknown as QueryTask<TestEntityType>;
      switch (type) {
        case 'count':
          return erase(createMockQueryTask({ type, options: { where }, runner: () => of(0) }));
        case 'findOne':
          return erase(createMockQueryTask({ type, options: { where }, runner: () => of(null) }));
        case 'findAll':
          return erase(createMockQueryTask({ type, options: { where }, runner: () => of<TestEntityData[]>([]) }));
        case 'find':
        case 'findByCursor':
          return erase(
            createMockQueryTask({ type, options: { where, orderBy, limit: 3 }, runner: () => of<TestEntityData[]>([]) })
          );
      }
    };

    it.each(['count', 'find', 'findAll', 'findByCursor', 'findOne'] as const)(
      '%s 收到只改条件与排序都不读的列的残缺补丁时不回 SQL',
      type => {
        // 补丁没碰 status / priority / id：这一行的匹配状态与排序位置都没动，缓存缺哪一列都不影响结论
        const task = createUncachedTask(type);
        const refresh = vi.spyOn(task, 'refresh');
        collectEmissions(task);

        query_merge_update_cache(task, [createPartialUpdate({ title: 'Updated' }, { title: 'Original' })]);

        expect(refresh).not.toHaveBeenCalled();
      }
    );

    // 大写 'AND' 能过 sqlite-core / PGlite 的 SQL 翻译，JS 判定只认类型声明的小写
    const upperCaseGroupWhere = {
      combinator: 'and',
      rules: [
        { field: 'status', operator: '=', value: 'active' },
        { combinator: 'AND', rules: [{ field: 'priority', operator: '=', value: 5 }] }
      ]
    } as unknown as CountOptions<TestEntityType>['where'];

    it('where 里有 JS 判定不认的组合子时，收集字段不抛错，求值仍按短路语义', () => {
      // 首条规则已判 false，走不到它
      const task = createMockQueryTask({
        type: 'count',
        options: { where: upperCaseGroupWhere },
        cachedById: { '1': { id: '1', status: 'inactive', priority: 5 } },
        runner: () => of(0)
      });
      const refresh = vi.spyOn(task, 'refresh');
      collectEmissions(task);

      expect(() =>
        query_merge_update_cache(task, [createPartialUpdate({ title: 'Updated' }, { title: 'Original' })])
      ).not.toThrow();
      expect(refresh).not.toHaveBeenCalled();
    });

    it('首条规则为真、求值走到 JS 判定不认的组合子时抛带原文的 AiaoRxError', () => {
      // QueryManager 按任务兜住这个错并退回整查；这里直接调合并，钉住报的是指得到条件的错，不是取值的 TypeError
      const task = createMockQueryTask({
        type: 'count',
        options: { where: upperCaseGroupWhere },
        cachedById: { '1': { id: '1', status: 'active', priority: 5 } },
        runner: () => of(0)
      });
      collectEmissions(task);
      const merge = () =>
        query_merge_update_cache(task, [createPartialUpdate({ title: 'Updated' }, { title: 'Original' })]);

      expect(merge).toThrow(AiaoRxError);
      expect(merge).toThrow('"combinator":"AND"');
    });

    it('同一批里同一实体的两条 UPDATE 合起来判定，两条补丁都落到缓存实例上', () => {
      // 16ms 批处理窗口里先改 status、再改 title：只被第一条改过的条件列同样算数
      const cached = { id: '1', status: 'inactive', priority: 5, title: 'draft' };
      const counts = [0, 1];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: { where },
        cachedById: { '1': cached },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [
        createPartialUpdate({ status: 'active' }, { status: 'inactive' }),
        createPartialUpdate({ title: 'ready' }, { title: 'draft' })
      ]);

      expect(emissions).toEqual(counts);
      expect(cached).toMatchObject({ status: 'active', title: 'ready' });
    });

    it('冷缓存下同一实体的两条 UPDATE 也按合并后的前后态判定', () => {
      const counts = [0, 1];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: { where: { combinator: 'and', rules: [{ field: 'body', operator: '=', value: 'x' }] } },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [
        createPartialUpdate({ title: 'ready' }, { title: 'draft' }),
        createPartialUpdate({ body: 'x' }, { body: 'shared' })
      ]);

      expect(emissions).toEqual(counts);
    });

    it('findAll 合并同一实体同批的多条 UPDATE 时每条补丁都落到结果实体上', () => {
      const row = { id: '1', title: 'draft', status: 'active', priority: 5 };
      const task = createMockQueryTask({
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] } },
        runner: () => of<TestEntityData[]>([row])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [
        createPartialUpdate({ title: 'ready' }, { title: 'draft' }),
        createPartialUpdate({ priority: 3 }, { priority: 5 })
      ]);

      expect(refresh).not.toHaveBeenCalled();
      expect(emissions).toEqual([
        [{ id: '1', title: 'draft', status: 'active', priority: 5 }],
        [{ id: '1', title: 'ready', status: 'active', priority: 3 }]
      ]);
    });

    it('脏实体按已持久化的值判定：未保存的编辑不参与 SQL 活查询的跨界判断', () => {
      // 库里是 { inactive, 5 }，用户在表单里把 priority 改成 3 还没保存；另一个 Tab 把 status 改成 active
      const cached = { id: '1', status: 'inactive', priority: 3 };
      Object.defineProperty(cached, STATUS, {
        value: {
          markContentChanged: emptyFunction,
          hasSilentChange: () => false,
          modified: true,
          inversePatch: { priority: 5 }
        },
        enumerable: false
      });
      const counts = [0, 1];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: { where },
        cachedById: { '1': cached },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ status: 'active' }, { status: 'inactive' })]);

      expect(emissions).toEqual(counts);
    });

    it('缓存比迟到的事件新时拼不出前态，改了条件列就回 SQL', () => {
      // N 原是 { active, 5 }、计入 count。另一个 Tab 先改 status（t1）、再改 priority → 1（t2）；
      // 本 Tab 处理第一条之前，别的查询已把 N 水合成 t2 的样子
      const counts = [1, 0];
      let call = 0;
      const task = createMockQueryTask({
        type: 'count',
        options: { where },
        cachedById: { '1': { id: '1', status: 'inactive', priority: 1, updatedAt: new Date(2) } },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [
        createPartialUpdate(
          { status: 'inactive', updatedAt: new Date(1) },
          { status: 'active', updatedAt: new Date(0) }
        )
      ]);

      expect(emissions).toEqual(counts);
    });

    it.each(['find', 'findByCursor'] as const)('%s 缺少次级排序列时通过 SQL 决定新窗口', type => {
      const original = { id: '2', title: 'Task 2', status: 'active', priority: 10, score: 5 };
      const updated = { id: '1', title: 'Task 1', status: 'active', priority: 10, score: 10 };
      let call = 0;
      const task = createMockQueryTask({
        type,
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'status', operator: '=', value: 'active' }]
          },
          orderBy: [
            { field: 'priority', sort: 'asc' },
            { field: 'score', sort: 'desc' },
            { field: 'id', sort: 'asc' }
          ],
          limit: 1
        },
        cachedById: { '1': { id: '1', status: 'active', priority: 20 } },
        runner: () => of(call++ === 0 ? [original] : [updated])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_update_cache(task, [createPartialUpdate({ priority: 10 }, { priority: 20 })]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([[original], [updated]]);
    });
  });

  describe('带实体元数据的 UPDATE 门控', () => {
    type PostType = typeof Post;
    type PostUpdate = AiaoRxEntityLocalUpdatedEventData<PostType>;

    const postMetadata = getEntityMetadata(Post);
    const published: FindAllOptions<PostType>['where'] = {
      combinator: 'and',
      rules: [{ field: 'published', operator: '=', value: true }]
    };

    /** 一整行持久列：元数据的全部属性加外键。id 用短串，不必是 UUID */
    const postRow = (overrides: Record<string, unknown> = {}): Post =>
      ({
        id: 'p1',
        createdAt: new Date(0),
        updatedAt: new Date(10),
        createdBy: null,
        updatedBy: null,
        title: 'A',
        content: 'body',
        published: true,
        authorId: 'u1',
        ...overrides
      }) as unknown as Post;

    const postUpdate = (id: string, patch: Partial<Post>, inversePatch: Partial<Post>): PostUpdate => ({
      type: 'UPDATE',
      namespace: postMetadata.namespace,
      entity: postMetadata.name,
      id: id as Post['id'],
      entityType: Post,
      origin: 'cross-tab',
      recordAt: new Date(0),
      patch,
      inversePatch
    });

    const tagUpdate = (id: string, patch: Partial<Tag>, inversePatch: Partial<Tag>): PostUpdate =>
      ({
        type: 'UPDATE',
        namespace: getEntityMetadata(Tag).namespace,
        entity: getEntityMetadata(Tag).name,
        id,
        entityType: Tag,
        recordAt: new Date(0),
        patch,
        inversePatch
      }) as unknown as PostUpdate;

    const mergePostUpdate = <RT>(task: QueryTask<PostType, RT>, events: PostUpdate[]): void => {
      query_merge_update_cache_impl(task as unknown as QueryTask<PostType>, events);
    };

    it('按关系路径排序时，只改了标题的结果行仍走 JS 增量合并', () => {
      // 关系 author 不是实例上的自有属性；排序读的是本表外键 authorId，补丁没碰它
      const post = postRow();
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: published, orderBy: [{ field: 'author.name', sort: 'asc' }] },
        runner: () => of([post])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      mergePostUpdate(task, [postUpdate('p1', { title: 'B' }, { title: 'A' })]);

      expect(refresh).not.toHaveBeenCalled();
      expect(emissions.map(rows => rows.map(row => row.title))).toEqual([['A'], ['B']]);
    });

    it('关系路径排序读的是本表外键：残缺补丁改了外键时回 SQL', () => {
      let call = 0;
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: published, orderBy: [{ field: 'author.name', sort: 'asc' }] },
        runner: () => of(call++ === 0 ? [] : [postRow({ authorId: 'u2' })])
      });
      const refresh = vi.spyOn(task, 'refresh');
      collectEmissions(task);

      mergePostUpdate(task, [postUpdate('p1', { authorId: 'u2' }, { authorId: 'u1' })]);

      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('findAll 要追加的新匹配行缺少未改的持久列时回 SQL 取整行', () => {
      const row = postRow({ title: 'ready' });
      let call = 0;
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'ready' }] } },
        runner: () => of(call++ === 0 ? [] : [row])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      mergePostUpdate(task, [postUpdate('p1', { title: 'ready' }, { title: 'draft' })]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([[], [row]]);
    });

    it('findAll 的新匹配行带齐全部持久列时直接追加，不回 SQL', () => {
      const row = postRow({ title: 'ready' });
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'ready' }] } },
        runner: () => of([])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      mergePostUpdate(task, [postUpdate('p1', row, { title: 'draft' })]);

      expect(refresh).not.toHaveBeenCalled();
      expect(emissions).toEqual([[], [row]]);
    });

    it('findAll 结果外的行只改条件不读的列时不回 SQL，不拿残缺补丁判新匹配', () => {
      // p1 有正文，本就不在「正文为空」的结果里。冷缓存的补丁只有 title，拿它判 where 的话
      // 缺失的 content 在判空条件下按空算，p1 会被当成缺整行的新匹配去整查
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [{ field: 'content', operator: 'null' }] } },
        runner: () => of([])
      });
      const refresh = vi.spyOn(task, 'refresh');
      collectEmissions(task);

      mergePostUpdate(task, [postUpdate('p1', { title: 'B' }, { title: 'A' })]);

      expect(refresh).not.toHaveBeenCalled();
    });

    it('批次里的外类型事件不进 JS 增量：外类型实例不会被追加进结果', () => {
      // 共享依赖表放行的 Tag 事件也越过了 updatedAt 下限，但它不是 Post
      const post = postRow();
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [{ field: 'updatedAt', operator: '>=', value: new Date(5) }] } },
        runner: () => of([post])
      });
      const emissions = collectEmissions(task);

      mergePostUpdate(task, [
        postUpdate('p1', { title: 'B' }, { title: 'A' }),
        tagUpdate('t1', { name: 'x', updatedAt: new Date(8) }, { name: 'y', updatedAt: new Date(1) })
      ]);

      expect(emissions.map(rows => rows.map(row => row.id))).toEqual([['p1'], ['p1']]);
    });

    it('同 id 的外类型事件顶替不了本类型的补丁', () => {
      // 整数主键下 Post#5 与 Tag#5 撞 id：门控与 JS 增量都只认 Post 自己的事件
      const post = postRow({ id: '5' });
      const task = createHarnessQueryTask<PostType, Post[]>(Post, {
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [] } },
        runner: () => of([post])
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      mergePostUpdate(task, [
        postUpdate('5', { title: 'B' }, { title: 'A' }),
        tagUpdate('5', { name: 'x' }, { name: 'y' })
      ]);

      expect(refresh).not.toHaveBeenCalled();
      expect(emissions.at(-1)).toEqual([postRow({ id: '5', title: 'B' })]);
    });

    it('get 不吃同 id 的外类型事件', () => {
      const task = createHarnessQueryTask<PostType, Post | null>(Post, {
        type: 'get',
        options: '5' as Post['id'],
        runner: () => of(postRow({ id: '5' }))
      });
      const emissions = collectEmissions(task);

      mergePostUpdate(task, [tagUpdate('5', { name: 'x' }, { name: 'y' })]);

      expect(emissions).toEqual([postRow({ id: '5' })]);
    });
  });

  // 与 merge_create 的同款守卫：变更事件按批次投递、还可能跨进程（Tauri 的 stdio 宿主），
  // 一条 UPDATE 事件完全可能在活查询拿到首个权威结果之前送达。此刻 resultEntitySet 还是
  // 空的，findAll 的增量合并会把事件负载当成完整结果发射——订阅者第一眼看到的是
  // 只含「被更新那几行」的残缺答案（批量更新 A、B 后 findAll 只回了 B）。
  describe('权威基线落地前的 UPDATE 事件', () => {
    it('不得成为首个结果，而应交回 SQL 重算', async () => {
      let runs = 0;
      const authoritative = [
        { id: 'a', title: 'PosA' },
        { id: 'b', title: 'PosB' }
      ];
      const task = createMockQueryTask({
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [] } },
        runner: () => {
          runs++;
          // 权威读要等一个宏任务——事件正是在这段窗口里到达的
          return timer(0).pipe(map(() => authoritative as TestEntityData[]));
        }
      });

      const first = firstValueFrom(task.result$);
      query_merge_update_cache(task, [createMockUpdateEvent({ id: 'b', title: 'PosB' })]);

      await expect(first).resolves.toEqual(authoritative);
      // 重跑而不是静默丢弃：事件也可能新于 runner 的快照，丢掉会让这次更新永远缺席
      expect(runs).toBe(2);
    });
  });

  describe('边界情况', () => {
    it('应该处理空的更新事件数组', () => {
      const task = createMockQueryTask({
        type: 'findAll',
        options: { where: { combinator: 'and', rules: [] } },
        runner: () => of([{ id: '1', title: 'Task 1' }])
      });

      const emissions = collectEmissions(task);

      query_merge_update_cache(task, []);

      expect(emissions).toHaveLength(1);
    });

    it('应该处理批量更新多个实体', () => {
      let call = 0;
      const counts = [5, 8];
      const task = createMockQueryTask<number>({
        type: 'count',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'completed', operator: '=', value: false }]
          }
        },
        runner: () => of(counts[Math.min(call++, counts.length - 1)])
      });

      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      const updateEvents = [
        createMockUpdateEvent(
          { id: '1', title: 'Task 1', completed: false },
          { id: '1', title: 'Task 1', completed: true }
        ),
        createMockUpdateEvent(
          { id: '2', title: 'Task 2', completed: false },
          { id: '2', title: 'Task 2', completed: true }
        ),
        createMockUpdateEvent(
          { id: '3', title: 'Task 3', completed: false },
          { id: '3', title: 'Task 3', completed: true }
        )
      ];
      query_merge_update_cache(task, updateEvents);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([5, 8]);
    });
  });
});
