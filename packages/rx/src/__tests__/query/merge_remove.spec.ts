import { firstValueFrom, map, Observable, of, timer } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ENTITY_STATIC_TYPES } from '../../entity/entity.interface.js';
import query_merge_remove_cache_impl from '../../query/merge_remove.js';
import type { CountOptions } from '../../repository/query-options.interface.js';
import { QueryOptions } from '../../repository/QueryManager.interface.js';
import { QueryTask } from '../../repository/QueryTask.js';
import { AiaoRxEntityLocalRemovedEventData } from '../../rx-events.js';
import { METADATA } from '../../rx.private.js';
import {
  collectEmissions,
  createHarnessQueryTask,
  type EntityCache,
  type HarnessTaskOptions
} from '../../testing/query-task-harness.js';

describe('query_merge_remove_cache', () => {
  class TestEntity {
    [key: string]: unknown;
    static [ENTITY_STATIC_TYPES] = { idType: '' as string };
    id = '';
  }

  type TestEntityType = typeof TestEntity;
  type TestEntityData = InstanceType<TestEntityType>;
  type RemovedEvent = AiaoRxEntityLocalRemovedEventData<TestEntityType>;

  /**
   * 经真正的 `QueryManager` 造查询任务：`result$` 与 `serialize` 全部来自生产代码。
   *
   * @param queryOptions - 查询选项（类型、条件、排序等）
   * @param runner - 查询执行函数，返回查询结果的 Observable
   * @param cachedById - 预置的实体缓存，用于复现乱序删除（RXD-018）
   */
  const createMockQueryTask = <RT>(
    queryOptions: QueryOptions<TestEntityType>,
    runner: () => Observable<RT>,
    cachedById?: EntityCache
  ): QueryTask<TestEntityType, RT> =>
    createHarnessQueryTask(TestEntity, { ...queryOptions, runner, cachedById } as HarnessTaskOptions<
      TestEntityType,
      RT
    >);

  const query_merge_remove_cache = <RT>(task: QueryTask<TestEntityType, RT>, events: RemovedEvent[]): void => {
    query_merge_remove_cache_impl(task as unknown as QueryTask<TestEntityType>, events);
  };

  /**
   * 创建模拟的删除事件数据
   */
  const createMockRemoveEvent = (entity: TestEntityData): RemovedEvent => {
    return {
      type: 'DELETE',
      namespace: 'test',
      entity: 'TestEntity',
      id: entity.id,
      entityType: TestEntity,
      recordAt: new Date(0),
      patch: null,
      inversePatch: entity
    };
  };

  describe('get - 单实体查询', () => {
    it('应该在当前实体被删除时触发 SQL 刷新', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask(
          {
            type: 'get',
            options: 'run-1'
          },
          () => of({ id: 'run-1', status: 'queued' })
        );

        const refreshSpy = vi.spyOn(task, 'refresh');
        let emitted = false;

        task.result$.subscribe({
          next: () => {
            if (emitted) {
              return;
            }
            emitted = true;

            query_merge_remove_cache(task, [createMockRemoveEvent({ id: 'run-1', status: 'queued' })]);

            try {
              expect(refreshSpy).toHaveBeenCalledTimes(1);
              done();
            } catch (error) {
              reject(error);
            }
          },
          error: reject
        });
      });
    });

    it('删的是别的实体时既不刷新也不发射', () => {
      const task = createMockQueryTask({ type: 'get', options: 'run-1' }, () => of({ id: 'run-1', status: 'queued' }));
      const refreshSpy = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_remove_cache(task, [createMockRemoveEvent({ id: 'run-2', status: 'queued' })]);

      // `get` 是按 id 定点取一条：同一张表里别的行被删，与这条结果无关。
      // 少了这层判断，任意一条 DELETE 都会把全部活着的 `get` 查询推回 SQL——
      // 批量删除时这是一整轮无谓的往返。
      expect(refreshSpy).not.toHaveBeenCalled();
      expect(emissions).toEqual([{ id: 'run-1', status: 'queued' }]);
    });
  });

  describe('findAll - 全量查询', () => {
    it('应该使用 JS 计算从结果中移除被删除的实体', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask(
          {
            type: 'findAll',
            options: {
              where: {
                combinator: 'and',
                rules: [{ field: 'status', operator: '=', value: 'active' }]
              }
            }
          },
          () =>
            of([
              { id: '1', title: 'Task 1', status: 'active' },
              { id: '2', title: 'Task 2', status: 'active' },
              { id: '3', title: 'Task 3', status: 'active' }
            ])
        );

        const results = [
          // 初始结果
          [
            { id: '1', title: 'Task 1', status: 'active' },
            { id: '2', title: 'Task 2', status: 'active' },
            { id: '3', title: 'Task 3', status: 'active' }
          ],
          // 删除 Task 2 后
          [
            { id: '1', title: 'Task 1', status: 'active' },
            { id: '3', title: 'Task 3', status: 'active' }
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

        const removeEvent = createMockRemoveEvent({ id: '2', title: 'Task 2', status: 'active' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该在删除后重新排序', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask(
          {
            type: 'findAll',
            options: {
              where: { combinator: 'and', rules: [] },
              orderBy: [{ field: 'priority', sort: 'desc' }]
            }
          },
          () =>
            of([
              { id: '1', title: 'Task 1', priority: 10 },
              { id: '2', title: 'Task 2', priority: 5 },
              { id: '3', title: 'Task 3', priority: 3 }
            ])
        );

        const results = [
          [
            { id: '1', title: 'Task 1', priority: 10 },
            { id: '2', title: 'Task 2', priority: 5 },
            { id: '3', title: 'Task 3', priority: 3 }
          ],
          // 删除中间的实体后,剩余实体仍然按顺序
          [
            { id: '1', title: 'Task 1', priority: 10 },
            { id: '3', title: 'Task 3', priority: 3 }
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

        const removeEvent = createMockRemoveEvent({ id: '2', title: 'Task 2', priority: 5 });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('不应该移除不在结果集中的实体', () => {
      const task = createMockQueryTask(
        {
          type: 'findAll',
          options: { where: { combinator: 'and', rules: [] } }
        },
        () =>
          of([
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' }
          ])
      );

      const expectedResult = [
        { id: '1', title: 'Task 1' },
        { id: '2', title: 'Task 2' }
      ];

      const emissions = collectEmissions(task);

      // 删除不在结果集中的实体
      const removeEvent = createMockRemoveEvent({ id: '999', title: 'Task 999' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([expectedResult]);
    });

    it('应该批量删除多个实体', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask(
          {
            type: 'findAll',
            options: { where: { combinator: 'and', rules: [] } }
          },
          () =>
            of([
              { id: '1', title: 'Task 1' },
              { id: '2', title: 'Task 2' },
              { id: '3', title: 'Task 3' },
              { id: '4', title: 'Task 4' }
            ])
        );

        const results = [
          [
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' },
            { id: '3', title: 'Task 3' },
            { id: '4', title: 'Task 4' }
          ],
          // 批量删除 Task 2 和 Task 3
          [
            { id: '1', title: 'Task 1' },
            { id: '4', title: 'Task 4' }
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

        const removeEvents = [
          createMockRemoveEvent({ id: '2', title: 'Task 2' }),
          createMockRemoveEvent({ id: '3', title: 'Task 3' })
        ];
        query_merge_remove_cache(task, removeEvents);
      });
    });
  });

  describe('find - 分页查询', () => {
    it('应该在删除结果集中的实体时触发 SQL 刷新', () => {
      const task = createMockQueryTask(
        {
          type: 'find',
          options: {
            where: { combinator: 'and', rules: [] },
            limit: 3,
            orderBy: [{ field: 'id', sort: 'asc' }]
          }
        },
        () =>
          of([
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' },
            { id: '3', title: 'Task 3' }
          ])
      );

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // 删除结果集中的实体
      const removeEvent = createMockRemoveEvent({ id: '2', title: 'Task 2' });
      query_merge_remove_cache(task, [removeEvent]);

      // 应该触发刷新以补充数据
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('不应该在删除不在结果集中的实体时触发刷新', () => {
      const task = createMockQueryTask(
        {
          type: 'find',
          options: {
            where: { combinator: 'and', rules: [] },
            limit: 3
          }
        },
        () =>
          of([
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' },
            { id: '3', title: 'Task 3' }
          ])
      );

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // 删除不在结果集中的实体
      const removeEvent = createMockRemoveEvent({ id: '999', title: 'Task 999' });
      query_merge_remove_cache(task, [removeEvent]);

      // 不应该触发刷新
      expect(refreshSpy).not.toHaveBeenCalled();
    });
  });

  describe('findByCursor - 游标分页查询', () => {
    it('应该使用 JS 计算从游标范围内移除被删除的实体', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask(
          {
            type: 'findByCursor',
            options: {
              where: { combinator: 'and', rules: [] },
              orderBy: [{ field: 'id', sort: 'asc' }],
              limit: 3
            }
          },
          () =>
            of([
              { id: '1', title: 'Task 1' },
              { id: '2', title: 'Task 2' },
              { id: '3', title: 'Task 3' }
            ])
        );

        const results = [
          [
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' },
            { id: '3', title: 'Task 3' }
          ],
          // 删除 Task 2 后,不需要补充数据
          [
            { id: '1', title: 'Task 1' },
            { id: '3', title: 'Task 3' }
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

        const removeEvent = createMockRemoveEvent({ id: '2', title: 'Task 2' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('不应该移除不在结果集中的实体', () => {
      const task = createMockQueryTask(
        {
          type: 'findByCursor',
          options: {
            where: { combinator: 'and', rules: [] },
            orderBy: [{ field: 'id', sort: 'asc' }],
            limit: 3
          }
        },
        () =>
          of([
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' }
          ])
      );

      const expectedResult = [
        { id: '1', title: 'Task 1' },
        { id: '2', title: 'Task 2' }
      ];

      const emissions = collectEmissions(task);

      const removeEvent = createMockRemoveEvent({ id: '999', title: 'Task 999' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([expectedResult]);
    });
  });

  describe('findOne - 单条查询', () => {
    it('应该在当前结果被删除时触发 SQL 刷新', () => {
      const task = createMockQueryTask(
        {
          type: 'findOne',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'status', operator: '=', value: 'active' }]
            }
          }
        },
        () => of({ id: '1', title: 'Task 1', status: 'active' })
      );

      const refreshSpy = vi.spyOn(task, 'refresh');

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // 删除当前结果
      const removeEvent = createMockRemoveEvent({ id: '1', title: 'Task 1', status: 'active' });
      query_merge_remove_cache(task, [removeEvent]);

      // 应该触发刷新以获取新的结果
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    it('不应该在删除其他实体时触发刷新', () => {
      const task = createMockQueryTask(
        {
          type: 'findOne',
          options: {
            where: {
              combinator: 'and',
              rules: [{ field: 'status', operator: '=', value: 'active' }]
            }
          }
        },
        () => of({ id: '1', title: 'Task 1', status: 'active' })
      );

      const refreshSpy = vi.spyOn(task, 'refresh');

      const expectedResult = { id: '1', title: 'Task 1', status: 'active' };

      const emissions = collectEmissions(task);

      // 删除其他实体
      const removeEvent = createMockRemoveEvent({ id: '999', title: 'Task 999', status: 'active' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([expectedResult]);
      expect(refreshSpy).not.toHaveBeenCalled();
    });

    it('应该在当前无结果时不触发刷新', () => {
      const task = createMockQueryTask(
        {
          type: 'findOne',
          options: { where: { combinator: 'and', rules: [] } }
        },
        () => of(null)
      );

      const refreshSpy = vi.spyOn(task, 'refresh');

      const emissions = collectEmissions(task);

      const removeEvent = createMockRemoveEvent({ id: '1', title: 'Task 1' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([null]);
      expect(refreshSpy).not.toHaveBeenCalled();
    });
  });

  describe('count - 计数查询', () => {
    /** 按调用次序依次返回 SQL 计数，模拟「每次重数都去库里读一遍」。 */
    const createCountTask = (
      counts: number[],
      where: CountOptions<TestEntityType>['where'] = { combinator: 'and', rules: [] }
    ): QueryTask<TestEntityType, number> => {
      let call = 0;
      return createMockQueryTask<number>({ type: 'count', options: { where } }, () =>
        of(counts[Math.min(call++, counts.length - 1)])
      );
    };

    it('匹配 where 的 DELETE 应该回 SQL 重数', () => {
      const task = createCountTask([10, 9], {
        combinator: 'and',
        rules: [{ field: 'completed', operator: '=', value: false }]
      });
      const emissions = collectEmissions(task);

      const removeEvent = createMockRemoveEvent({ id: '1', title: 'Task 1', completed: false });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([10, 9]);
    });

    it('一批多条删除只触发一次重数', () => {
      const task = createCountTask([20, 17]);
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      const removeEvents = [
        createMockRemoveEvent({ id: '1', title: 'Task 1' }),
        createMockRemoveEvent({ id: '2', title: 'Task 2' }),
        createMockRemoveEvent({ id: '3', title: 'Task 3' })
      ];
      query_merge_remove_cache(task, removeEvents);

      expect(emissions).toEqual([20, 17]);
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('即使批量删除数超过原计数，也只信 SQL 重数结果', () => {
      // 不再是 `Math.max(0, 2 - 5)` 的本地钳制——这里就是 SQL 给回的权威值。
      const task = createCountTask([2, 0]);
      const emissions = collectEmissions(task);

      const removeEvents = [
        createMockRemoveEvent({ id: '1', title: 'Task 1' }),
        createMockRemoveEvent({ id: '2', title: 'Task 2' }),
        createMockRemoveEvent({ id: '3', title: 'Task 3' }),
        createMockRemoveEvent({ id: '4', title: 'Task 4' }),
        createMockRemoveEvent({ id: '5', title: 'Task 5' })
      ];
      query_merge_remove_cache(task, removeEvents);

      expect(emissions).toEqual([2, 0]);
    });

    it('不应该计数不匹配 where 条件的实体', () => {
      const task = createCountTask([8], {
        combinator: 'and',
        rules: [{ field: 'status', operator: '=', value: 'active' }]
      });
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // 删除不匹配条件的实体（inversePatch 中 status 是 'inactive'）
      const removeEvent = createMockRemoveEvent({ id: '1', title: 'Task 1', status: 'inactive' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([8]);
      expect(refresh).not.toHaveBeenCalled();
    });

    it('混合删除事件中命中 where 的那条应该触发 SQL 重数', () => {
      const task = createCountTask([10, 9], {
        combinator: 'and',
        rules: [{ field: 'status', operator: '=', value: 'active' }]
      });
      const emissions = collectEmissions(task);

      const removeEvents = [
        createMockRemoveEvent({ id: '1', status: 'active' }), // 匹配
        createMockRemoveEvent({ id: '2', status: 'inactive' }), // 不匹配
        createMockRemoveEvent({ id: '3', status: 'archived' }) // 不匹配
      ];
      query_merge_remove_cache(task, removeEvents);

      expect(emissions).toEqual([10, 9]);
    });

    it('计数为 0 时的删除事件同样走 SQL 重数，而不是本地判定', () => {
      const task = createCountTask([0, 0]);
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // 0 是合法的已落地结果（`task.result === 0`），不是"还没跑过"——上游守卫只拦
      // `undefined`，这里会真的触发一次重数，只是 SQL 给回的还是 0。
      query_merge_remove_cache(task, [createMockRemoveEvent({ id: '1', title: 'Task 1' })]);

      expect(refresh).toHaveBeenCalledTimes(1);
      // 第二次重数拿回同一个 0，指纹未变，不再发射
      expect(emissions).toEqual([0]);
    });

    // RXD-020 的 REMOVE 对偶：branch-merge 对同一条 DELETE 也可能有两次独立派发。
    it('同一 id 的两次独立 DELETE 派发不应该重复计数', () => {
      const task = createCountTask([5, 4, 4]);
      const emissions = collectEmissions(task);

      query_merge_remove_cache(task, [createMockRemoveEvent({ id: '10', title: 'Task 10' })]);
      query_merge_remove_cache(task, [createMockRemoveEvent({ id: '10', title: 'Task 10' })]);

      // 第二次重数拿回同一个 4，指纹未变，不再发射
      expect(emissions).toEqual([5, 4]);
      expect(task.result).toBe(4);
    });

    // 本条是 count 不做 JS 减法的根据：快照先于事件把这行的删除计进去了（SQL 已经不含
    // 这行，返回值已经是减过的），这行的批处理 DELETE 随后才到，`current_count -
    // matched.length` 会在已经减过的数上再减一次，且没有下一次整查前不会纠回来。
    // 重数拿到的仍是同一个权威值。
    it('快照已包含的删除迟到时不应该把计数压低', () => {
      const task = createCountTask([1, 1]);
      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      query_merge_remove_cache(task, [createMockRemoveEvent({ id: 'a', title: 'Task A' })]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([1]);
      expect(task.result).toBe(1);
    });

    it('where 不依赖关系字段时，关系实体的删除既不触发重数也不刷新', () => {
      class Post {
        static [ENTITY_STATIC_TYPES] = { idType: '' as string };
        id = '';
      }
      const postMetadata = {
        name: 'Post',
        namespace: 'test',
        target: Post,
        properties: [],
        primary: { name: 'id', type: 'string' },
        relations: [],
        relationMap: new Map(),
        propertyMap: new Map(),
        indexes: []
      };
      const tagMetadata = {
        name: 'Tag',
        namespace: 'test',
        properties: [],
        primary: { name: 'id', type: 'string' },
        // Tag 指向 Post，于是 Tag 的 DELETE 会被派发到这个 Post 计数任务上。
        relations: [{ name: 'post', propertyName: 'post', kind: 'n:1', mappedEntity: 'Post', mappedNamespace: 'test' }],
        relationMap: new Map(),
        propertyMap: new Map(),
        indexes: []
      };
      Object.assign(Post, { [METADATA]: postMetadata });

      const task = createHarnessQueryTask<typeof Post, number>(Post, {
        type: 'count',
        options: { where: { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'published' }] } },
        runner: () => of(4),
        schemaManager: {
          getEntityMetadata: (entity: string, namespace: string) => {
            if (namespace !== 'test') return undefined;
            return (
              entity === 'Post' ? postMetadata
              : entity === 'Tag' ? tagMetadata
              : undefined
            );
          }
        }
      } as unknown as HarnessTaskOptions<typeof Post, number>);

      const refreshSpy = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      // Tag 指向 Post，所以这条 DELETE 会被派发到这个 Post 计数任务上；`separateEntities`
      // 把它判进 relation_entities，当前实体集是空的。两条 refresh_rules 都不该命中：
      // `match_where` 在空集上为假，`match_relation_where` 也为假——这个 where 只用 Post
      // 自己的字段，删一个 Tag 影响不到"已发布文章数"，回 SQL 重取同样是白跑一趟。
      query_merge_remove_cache_impl(task as unknown as QueryTask<typeof Post>, [
        {
          type: 'DELETE',
          namespace: 'test',
          entity: 'Tag',
          id: 'tag-1',
          entityType: Post,
          recordAt: new Date(0),
          patch: null,
          inversePatch: { id: 'tag-1', postId: 'post-1' }
        } as unknown as AiaoRxEntityLocalRemovedEventData<typeof Post>
      ]);

      expect(emissions).toEqual([4]);
      expect(refreshSpy).not.toHaveBeenCalled();
    });
  });

  // 与 merge_create / merge_update 的同款守卫：首个权威结果落地前收到 DELETE 事件，
  // 各分支此时都还是空转（count 也一样，已经没有本地加减能伪造出首发结果），
  // 但 runner 的快照可能取自删除提交之前，静默丢弃会让这行死数据永远留在活查询里。
  describe('权威基线落地前的 DELETE 事件', () => {
    it('不得成为首个结果，而应交回 SQL 重算', async () => {
      let runs = 0;
      const task = createMockQueryTask({ type: 'count', options: { where: { combinator: 'and', rules: [] } } }, () => {
        runs++;
        // 权威读要等一个宏任务——事件正是在这段窗口里到达的
        return timer(0).pipe(map(() => 3));
      });

      const first = firstValueFrom(task.result$);
      query_merge_remove_cache(task, [createMockRemoveEvent({ id: 'gone-1', title: 'gone' })]);

      await expect(first).resolves.toBe(3);
      // 重跑而不是静默丢弃：事件也可能新于 runner 的快照，丢掉会让这次删除永远缺席
      expect(runs).toBe(2);
    });
  });

  describe('边界情况', () => {
    it('应该处理空的删除事件数组', () => {
      const task = createMockQueryTask(
        {
          type: 'findAll',
          options: { where: { combinator: 'and', rules: [] } }
        },
        () => of([{ id: '1', title: 'Task 1' }])
      );

      const emissions = collectEmissions(task);

      query_merge_remove_cache(task, []);

      expect(emissions).toHaveLength(1);
    });

    it('应该处理删除全部结果', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask(
          {
            type: 'findAll',
            options: { where: { combinator: 'and', rules: [] } }
          },
          () =>
            of([
              { id: '1', title: 'Task 1' },
              { id: '2', title: 'Task 2' }
            ])
        );

        const results = [
          [
            { id: '1', title: 'Task 1' },
            { id: '2', title: 'Task 2' }
          ],
          [] // 全部删除后为空数组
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

        const removeEvents = [
          createMockRemoveEvent({ id: '1', title: 'Task 1' }),
          createMockRemoveEvent({ id: '2', title: 'Task 2' })
        ];
        query_merge_remove_cache(task, removeEvents);
      });
    });

    it('应该处理 count 为 0 的情况', () => {
      // 快照 1 -> 命中 where 的 DELETE 触发重数 -> SQL 给回权威的 0。
      let call = 0;
      const counts = [1, 0];
      const task = createMockQueryTask(
        {
          type: 'count',
          options: { where: { combinator: 'and', rules: [] } }
        },
        () => of(counts[Math.min(call++, counts.length - 1)])
      );

      const refresh = vi.spyOn(task, 'refresh');
      const emissions = collectEmissions(task);

      const removeEvent = createMockRemoveEvent({ id: '1', title: 'Task 1' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([1, 0]);
    });
  });

  // RXD-018：DELETE 关系与乱序保护失效
  describe('EXISTS operator integration（RXD-018）', () => {
    it('should refresh when related entity is removed (EXISTS dependency)', () => {
      let refreshCount = 0;

      interface MenuRelation {
        active: boolean;
      }
      class Menu {
        static [ENTITY_STATIC_TYPES] = { idType: '' as string };
        children: MenuRelation[] = [];
      }
      class MenuChild extends Menu implements MenuRelation {
        id = '';
        parentId: string | null = null;
        active = false;
      }
      const childrenRelation = {
        name: 'children',
        propertyName: 'children',
        kind: 'ONE_TO_MANY',
        mappedEntity: 'Menu',
        mappedNamespace: 'test',
        mappedProperty: 'parent'
      };
      const menuMetadata = {
        name: 'Menu',
        namespace: 'test',
        target: Menu,
        properties: [],
        primary: { name: 'id', type: 'string' },
        relations: [childrenRelation],
        // whereUsesRelations（严格策略需要）靠 relationMap 判断 where 字段是否是关系字段；
        // 真实 metadata 里 relationMap 由装饰器反射生成，含全部（含继承）关系，这里手动
        // 对齐，不能像 CREATE 的测试 fixture 那样留空 —— CREATE 不检查 whereUsesRelations，
        // 空 Map 不会暴露问题，但 REMOVE/UPDATE 的严格策略会。
        relationMap: new Map([['children', childrenRelation]]),
        propertyMap: new Map(),
        indexes: []
      };
      Object.assign(Menu, { [METADATA]: menuMetadata });

      const task = createHarnessQueryTask<typeof Menu, Menu[]>(Menu, {
        type: 'findAll',
        options: {
          where: {
            combinator: 'and',
            rules: [
              {
                field: 'children',
                operator: 'exists',
                where: {
                  combinator: 'and',
                  rules: [{ field: 'active', operator: '=', value: true }]
                }
              }
            ]
          }
        },
        runner: () => of([]),
        schemaManager: {
          getEntityMetadata: (entity: string, namespace: string) =>
            entity === 'Menu' && namespace === 'test' ? menuMetadata : undefined
        }
      });

      const originalRefresh = task.refresh;
      task.refresh = () => {
        refreshCount++;
        originalRefresh.call(task);
      };

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      // 删除一个子菜单（关系实体）
      const childMenu = Object.assign(new MenuChild(), {
        id: 'menu-child-1',
        parentId: 'menu-parent-1',
        active: true
      });
      const childMenuRemoveEvent: AiaoRxEntityLocalRemovedEventData<typeof Menu> = {
        type: 'DELETE',
        namespace: 'test',
        entity: 'Menu',
        id: childMenu.id,
        entityType: Menu,
        recordAt: new Date(0),
        patch: null,
        inversePatch: childMenu
      };

      query_merge_remove_cache_impl(task as unknown as QueryTask<typeof Menu>, [childMenuRemoveEvent]);

      expect(refreshCount).toBeGreaterThan(0);
    });
  });

  describe('RXD-023: count 删除路径关系门控缺失', () => {
    it('where 依赖关系字段时，删除当前实体不能靠扁平快照做 notExists 判断，必须走 SQL 刷新', () => {
      let refreshCount = 0;

      class User {
        static [ENTITY_STATIC_TYPES] = { idType: '' as string };
        id = '';
      }
      const idCardRelation = {
        name: 'idCard',
        propertyName: 'idCard',
        kind: '1:1',
        mappedEntity: 'IdCard',
        mappedNamespace: 'test',
        mappedProperty: 'owner'
      };
      const userMetadata = {
        name: 'User',
        namespace: 'test',
        target: User,
        properties: [],
        primary: { name: 'id', type: 'string' },
        relations: [idCardRelation],
        // count 分支的门控走 QueryRulesBuilder 的严格策略，whereUsesRelations 靠 relationMap
        // 判断字段是否是关系字段——留空 Map 不会暴露这里要验证的门控缺失。
        relationMap: new Map([['idCard', idCardRelation]]),
        propertyMap: new Map(),
        indexes: []
      };
      Object.assign(User, { [METADATA]: userMetadata });

      const task = createHarnessQueryTask<typeof User, number>(User, {
        type: 'count',
        options: {
          where: {
            combinator: 'and',
            rules: [{ field: 'idCard', operator: 'notExists' }]
          }
        },
        runner: () => of(2),
        schemaManager: {
          getEntityMetadata: (entity: string, namespace: string) =>
            entity === 'User' && namespace === 'test' ? userMetadata : undefined
        }
      } as unknown as HarnessTaskOptions<typeof User, number>);

      const originalRefresh = task.refresh;
      task.refresh = () => {
        refreshCount++;
        originalRefresh.call(task);
      };

      // 订阅即建管道：`QueryTask.run()` 要等首个订阅者到达才装配 refresh$，
      // 没有订阅者就无从谈起「刷没刷新」。本例只断言 refresh，发射序列丢弃。
      collectEmissions(task);

      const removedUser = {
        type: 'DELETE',
        namespace: 'test',
        entity: 'User',
        id: 'user1',
        entityType: User,
        recordAt: new Date(0),
        patch: null,
        inversePatch: { id: 'user1', name: 'John', idCardId: 'card-1' }
      } as unknown as AiaoRxEntityLocalRemovedEventData<typeof User>;

      query_merge_remove_cache_impl(task as unknown as QueryTask<typeof User>, [removedUser]);

      // 被删除的 user1 通过 idCardId 关联着既存 IdCard，notExists 本该为 false，
      // 删除它不应该影响"无 idCard 用户数"这个计数；但 DELETE 事件的 inversePatch
      // 是扁平快照，不含已加载的 idCard 关系对象，isEntityMatchWhere 对 notExists 的
      // 兜底语义会把"关系字段未加载"误判为"关系不存在"，导致 count 分支错误地把这次
      // 删除当成命中 where 而直接减计数。一旦当前实体的 where 依赖关系字段，就不能
      // 信任这份快照做 JS 增量计算，只能交给 SQL 刷新拿到基于关系表联接的真实结果。
      expect(refreshCount).toBeGreaterThan(0);
    });
  });

  describe('乱序删除保护（RXD-018）', () => {
    it('缓存中的实体比 DELETE 事件新时，不应该用旧删除清掉较新的缓存', () => {
      const NEWER = { id: '1', title: 'Task 1', updatedAt: new Date('2026-07-30T00:00:02.000Z') };
      // 缓存里已有比即将到来的 DELETE 更新的实体
      const task = createMockQueryTask(
        {
          type: 'findAll',
          options: { where: { combinator: 'and', rules: [] } }
        },
        () => of([NEWER]),
        { '1': NEWER }
      );

      const emissions = collectEmissions(task);

      const staleRemoveEvent = createMockRemoveEvent({
        id: '1',
        title: 'Task 1',
        updatedAt: new Date('2026-07-30T00:00:01.000Z')
      });
      query_merge_remove_cache(task, [staleRemoveEvent]);

      // 陈旧删除必须被过滤掉：不应该有第二次 emit（实体没有被从结果集里移除）
      expect(emissions).toEqual([[NEWER]]);
    });
  });
});
