import { ENTITY_STATIC_TYPES, QueryTask, type AiaoRxEntityLocalRemovedEventData } from '@aiao/rx';
import { collectEmissions, createHarnessQueryTask, type HarnessTaskOptions } from '@aiao/rx/testing';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { merge_remove as query_merge_remove_cache_impl } from '../../query/merge_remove.js';
import { createTreeSqlScenario, type TreeSqlScenario } from './tree-sql-reference.js';

describe('query_merge_tree_remove_cache - REMOVE 事件的树形查询', () => {
  class TestEntity {
    [key: string]: unknown;
    static [ENTITY_STATIC_TYPES] = { idType: '' as string };
    id = '';
  }

  type TestEntityType = typeof TestEntity;
  type TestEntityData = InstanceType<TestEntityType>;
  type RemovedEvent = AiaoRxEntityLocalRemovedEventData<TestEntityType>;

  /** 经真正的 `QueryManager` 造查询任务，`result$` 与 `serialize` 全部来自生产代码。 */
  const createMockQueryTask = <RT>(
    taskOptions: HarnessTaskOptions<TestEntityType, RT>
  ): QueryTask<TestEntityType, RT> => createHarnessQueryTask(TestEntity, taskOptions);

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
      entity: 'Category',
      id: entity.id,
      entityType: TestEntity,
      recordAt: new Date(0),
      patch: null,
      inversePatch: entity
    };
  };

  describe('findDescendants - 删除后代查询', () => {
    it('应该删除根节点（entityId 为 null）', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root1 (id: 1, parentId: null)
        // root2 (id: 10, parentId: null)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: null, // 查找所有根节点
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root1', parentId: null },
              { id: '10', name: 'root2', parentId: null }
            ])
        });

        const results = [
          // 初始结果：两个根节点
          [
            { id: '1', name: 'root1', parentId: null },
            { id: '10', name: 'root2', parentId: null }
          ],
          // 删除 root1 后
          [{ id: '10', name: 'root2', parentId: null }]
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

        // 删除 root1
        const removeEvent = createMockRemoveEvent({ id: '1', name: 'root1', parentId: null });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该删除所有根节点（不传 entityId）', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root1 (id: 1, parentId: null)
        // root2 (id: 10, parentId: null)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            // 不传 entityId，应该查找所有根节点
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root1', parentId: null },
              { id: '10', name: 'root2', parentId: null }
            ])
        });

        const results = [
          // 初始结果：两个根节点
          [
            { id: '1', name: 'root1', parentId: null },
            { id: '10', name: 'root2', parentId: null }
          ],
          // 删除 root1 后
          [{ id: '10', name: 'root2', parentId: null }]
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

        // 删除 root1
        const removeEvent = createMockRemoveEvent({ id: '1', name: 'root1', parentId: null });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('不传 entityId 时，不应该删除非根节点', () => {
      const task = createMockQueryTask({
        type: 'findDescendants',
        options: {
          // 不传 entityId，应该只查找根节点
          where: { combinator: 'and', rules: [] }
        },
        runner: () =>
          of([
            { id: '1', name: 'root1', parentId: null },
            { id: '10', name: 'root2', parentId: null }
          ])
      });

      const expectedResult = [
        { id: '1', name: 'root1', parentId: null },
        { id: '10', name: 'root2', parentId: null }
      ];

      const emissions = collectEmissions(task);

      // 尝试删除一个子节点 (不是根节点，不应该影响结果)
      const childNode = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
      query_merge_remove_cache(task, [childNode]);

      expect(emissions).toEqual([expectedResult]);
    });

    it('应该使用 JS 增量删除单个后代实体', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root (id: 1)
        //   ├─ child1 (id: 2, parentId: 1)
        //   └─ child2 (id: 3, parentId: 1)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root', parentId: null }, // 包含根节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'child2', parentId: '1' }
            ])
        });

        const results = [
          // 初始结果：包含根节点和所有后代
          [
            { id: '1', name: 'root', parentId: null },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '3', name: 'child2', parentId: '1' }
          ],
          // 删除 child1 后
          [
            { id: '1', name: 'root', parentId: null },
            { id: '3', name: 'child2', parentId: '1' }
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

        // 删除 child1
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该删除中间节点及其所有失去连接的后代', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root (id: 1)
        //   └─ child1 (id: 2, parentId: 1)
        //        ├─ grandchild1 (id: 3, parentId: 2)
        //        └─ grandchild2 (id: 4, parentId: 2)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root', parentId: null }, // 包含根节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'grandchild1', parentId: '2' },
              { id: '4', name: 'grandchild2', parentId: '2' }
            ])
        });

        const results = [
          [
            { id: '1', name: 'root', parentId: null },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '3', name: 'grandchild1', parentId: '2' },
            { id: '4', name: 'grandchild2', parentId: '2' }
          ],
          // 删除 child1 后,它的所有后代也失去到 root 的连接
          [{ id: '1', name: 'root', parentId: null }]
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

        // 删除 child1 (中间节点)
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该删除中间节点但保留其他分支', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root (id: 1)
        //   ├─ child1 (id: 2, parentId: 1)
        //   │    └─ grandchild1 (id: 3, parentId: 2)
        //   └─ child2 (id: 4, parentId: 1)
        //        └─ grandchild2 (id: 5, parentId: 4)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root', parentId: null }, // 包含根节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'grandchild1', parentId: '2' },
              { id: '4', name: 'child2', parentId: '1' },
              { id: '5', name: 'grandchild2', parentId: '4' }
            ])
        });

        const results = [
          [
            { id: '1', name: 'root', parentId: null },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '3', name: 'grandchild1', parentId: '2' },
            { id: '4', name: 'child2', parentId: '1' },
            { id: '5', name: 'grandchild2', parentId: '4' }
          ],
          // 删除 child1 及其子树,但保留 child2 的分支
          [
            { id: '1', name: 'root', parentId: null },
            { id: '4', name: 'child2', parentId: '1' },
            { id: '5', name: 'grandchild2', parentId: '4' }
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

        // 删除 child1 (会连带删除 grandchild1)
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该删除叶子节点而不影响其他节点', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root (id: 1)
        //   └─ child1 (id: 2, parentId: 1)
        //        ├─ grandchild1 (id: 3, parentId: 2)
        //        └─ grandchild2 (id: 4, parentId: 2)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root', parentId: null }, // 包含根节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'grandchild1', parentId: '2' },
              { id: '4', name: 'grandchild2', parentId: '2' }
            ])
        });

        const results = [
          [
            { id: '1', name: 'root', parentId: null },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '3', name: 'grandchild1', parentId: '2' },
            { id: '4', name: 'grandchild2', parentId: '2' }
          ],
          // 删除叶子节点 grandchild1
          [
            { id: '1', name: 'root', parentId: null },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '4', name: 'grandchild2', parentId: '2' }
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

        // 删除叶子节点 grandchild1
        const removeEvent = createMockRemoveEvent({ id: '3', name: 'grandchild1', parentId: '2' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('不应该触发更新如果删除的不是后代', () => {
      const task = createMockQueryTask({
        type: 'findDescendants',
        options: {
          entityId: '1',
          where: { combinator: 'and', rules: [] }
        },
        runner: () =>
          of([
            { id: '1', name: 'root', parentId: null }, // 包含根节点本身
            { id: '2', name: 'child1', parentId: '1' }
          ])
      });

      const expectedResult = [
        { id: '1', name: 'root', parentId: null },
        { id: '2', name: 'child1', parentId: '1' }
      ];

      const emissions = collectEmissions(task);

      // 删除一个不相关的节点
      const removeEvent = createMockRemoveEvent({ id: '99', name: 'other', parentId: '50' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([expectedResult]);
    });

    it('应该支持批量删除多个后代', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '1', name: 'root', parentId: null }, // 包含根节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'child2', parentId: '1' },
              { id: '4', name: 'child3', parentId: '1' }
            ])
        });

        const results = [
          [
            { id: '1', name: 'root', parentId: null },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '3', name: 'child2', parentId: '1' },
            { id: '4', name: 'child3', parentId: '1' }
          ],
          // 批量删除 child1 和 child3
          [
            { id: '1', name: 'root', parentId: null },
            { id: '3', name: 'child2', parentId: '1' }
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

        // 批量删除多个节点
        const removeEvents = [
          createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' }),
          createMockRemoveEvent({ id: '4', name: 'child3', parentId: '1' })
        ];
        query_merge_remove_cache(task, removeEvents);
      });
    });

    it('应该支持 level 参数：level=1 时删除直接子节点', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root (id: 1)
        //   ├─ child1 (id: 2, parentId: 1, level=1)
        //   │    └─ grandchild1 (id: 3, parentId: 2, level=2)
        //   └─ child2 (id: 4, parentId: 1, level=1)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            level: 1, // 只查询直接子节点
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '2', name: 'child1', parentId: '1' },
              { id: '4', name: 'child2', parentId: '1' }
              // level=1 不包含 grandchild1
            ])
        });

        const results = [
          [
            { id: '2', name: 'child1', parentId: '1' },
            { id: '4', name: 'child2', parentId: '1' }
          ],
          // 删除 child1 后，只剩 child2
          [{ id: '4', name: 'child2', parentId: '1' }]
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

        // 删除 child1
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该支持 level 参数：level=2 时删除孙节点', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构:
        // root (id: 1)
        //   └─ child1 (id: 2, parentId: 1, level=1)
        //        ├─ grandchild1 (id: 3, parentId: 2, level=2)
        //        └─ grandchild2 (id: 4, parentId: 2, level=2)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            level: 2, // 查询到孙节点层级
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'grandchild1', parentId: '2' },
              { id: '4', name: 'grandchild2', parentId: '2' }
            ])
        });

        const results = [
          [
            { id: '2', name: 'child1', parentId: '1' },
            { id: '3', name: 'grandchild1', parentId: '2' },
            { id: '4', name: 'grandchild2', parentId: '2' }
          ],
          // 删除 grandchild1 后
          [
            { id: '2', name: 'child1', parentId: '1' },
            { id: '4', name: 'grandchild2', parentId: '2' }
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

        // 删除 grandchild1
        const removeEvent = createMockRemoveEvent({ id: '3', name: 'grandchild1', parentId: '2' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该支持 where 条件：删除后正确过滤结果', () => {
      return new Promise<void>((done, reject) => {
        // 初始树结构（只包含 isActive=true 的节点）:
        // root (id: 1)
        //   ├─ child1 (id: 2, parentId: 1, isActive: true)
        //   ├─ child2 (id: 3, parentId: 1, isActive: true)
        //   └─ child3 (id: 4, parentId: 1, isActive: true)

        const task = createMockQueryTask({
          type: 'findDescendants',
          options: {
            entityId: '1',
            where: {
              combinator: 'and',
              rules: [{ field: 'isActive', operator: '=', value: true }]
            }
          },
          runner: () =>
            of([
              { id: '2', name: 'child1', parentId: '1', isActive: true },
              { id: '3', name: 'child2', parentId: '1', isActive: true },
              { id: '4', name: 'child3', parentId: '1', isActive: true }
            ])
        });

        const results = [
          [
            { id: '2', name: 'child1', parentId: '1', isActive: true },
            { id: '3', name: 'child2', parentId: '1', isActive: true },
            { id: '4', name: 'child3', parentId: '1', isActive: true }
          ],
          // 删除 child2 后
          [
            { id: '2', name: 'child1', parentId: '1', isActive: true },
            { id: '4', name: 'child3', parentId: '1', isActive: true }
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

        // 删除 child2
        const removeEvent = createMockRemoveEvent({ id: '3', name: 'child2', parentId: '1', isActive: true });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    describe('高优先级场景 - 删除目标实体本身', () => {
      it('应该删除目标实体本身，所有后代都应被移除', () => {
        return new Promise<void>((done, reject) => {
          // 初始树结构:
          // root (id: 1) ← 目标实体
          //   ├─ child1 (id: 2, parentId: 1)
          //   │    └─ grandchild1 (id: 3, parentId: 2)
          //   └─ child2 (id: 4, parentId: 1)
          //
          // 删除目标实体 root 后，所有后代都失去连接

          const task = createMockQueryTask({
            type: 'findDescendants',
            options: {
              entityId: '1',
              where: { combinator: 'and', rules: [] }
            },
            runner: () =>
              of([
                { id: '1', name: 'root', parentId: null }, // 包含根节点本身
                { id: '2', name: 'child1', parentId: '1' },
                { id: '3', name: 'grandchild1', parentId: '2' },
                { id: '4', name: 'child2', parentId: '1' }
              ])
          });

          const results = [
            [
              { id: '1', name: 'root', parentId: null },
              { id: '2', name: 'child1', parentId: '1' },
              { id: '3', name: 'grandchild1', parentId: '2' },
              { id: '4', name: 'child2', parentId: '1' }
            ],
            // 删除目标实体后，结果应该为空
            []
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

          // 删除目标实体本身
          const removeEvent = createMockRemoveEvent({ id: '1', name: 'root', parentId: null });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });

      it('应该删除目标实体但不包括它的子树（如果子树不在结果中）', () => {
        return new Promise<void>((done, reject) => {
          // 场景：使用 level=0 只查询目标实体本身

          const task = createMockQueryTask({
            type: 'findDescendants',
            options: {
              entityId: '1',
              level: 0, // 只查询目标实体本身，不包括后代
              where: { combinator: 'and', rules: [] }
            },
            runner: () =>
              of([
                { id: '1', name: 'root', parentId: null } // 只有目标实体
                // 不包含子节点
              ])
          });

          const results = [
            [{ id: '1', name: 'root', parentId: null }],
            // 删除目标实体后，结果为空
            []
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

          const removeEvent = createMockRemoveEvent({ id: '1', name: 'root', parentId: null });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });

      it('应该删除目标实体及其深层后代', () => {
        return new Promise<void>((done, reject) => {
          // 5 层树结构
          const task = createMockQueryTask({
            type: 'findDescendants',
            options: {
              entityId: '1',
              where: { combinator: 'and', rules: [] }
            },
            runner: () =>
              of([
                { id: '1', name: 'root', parentId: null },
                { id: '2', name: 'level1', parentId: '1' },
                { id: '3', name: 'level2', parentId: '2' },
                { id: '4', name: 'level3', parentId: '3' },
                { id: '5', name: 'level4', parentId: '4' }
              ])
          });

          const results = [
            [
              { id: '1', name: 'root', parentId: null },
              { id: '2', name: 'level1', parentId: '1' },
              { id: '3', name: 'level2', parentId: '2' },
              { id: '4', name: 'level3', parentId: '3' },
              { id: '5', name: 'level4', parentId: '4' }
            ],
            []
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

          const removeEvent = createMockRemoveEvent({ id: '1', name: 'root', parentId: null });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });

      it('应该删除目标实体时考虑 where 条件', () => {
        return new Promise<void>((done, reject) => {
          const task = createMockQueryTask({
            type: 'findDescendants',
            options: {
              entityId: '1',
              where: {
                combinator: 'and',
                rules: [{ field: 'isActive', operator: '=', value: true }]
              }
            },
            runner: () =>
              of([
                { id: '1', name: 'root', parentId: null, isActive: true },
                { id: '2', name: 'child1', parentId: '1', isActive: true }
              ])
          });

          const results = [
            [
              { id: '1', name: 'root', parentId: null, isActive: true },
              { id: '2', name: 'child1', parentId: '1', isActive: true }
            ],
            []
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

          const removeEvent = createMockRemoveEvent({ id: '1', name: 'root', parentId: null, isActive: true });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });
    });
  });

  describe('findAncestors - 删除祖先查询', () => {
    it('应该使用 JS 增量删除单个祖先实体', () => {
      return new Promise<void>((done, reject) => {
        // 树结构:
        // root (id: 1)
        //   └─ child1 (id: 2, parentId: 1)
        //        └─ target (id: 3, parentId: 2)
        //
        // 查询 target 的祖先: [target, child1, root]

        const task = createMockQueryTask({
          type: 'findAncestors',
          options: {
            entityId: '3',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '3', name: 'target', parentId: '2' }, // 包含目标节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '1', name: 'root', parentId: null }
            ])
        });

        const results = [
          [
            { id: '3', name: 'target', parentId: '2' },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '1', name: 'root', parentId: null }
          ],
          // 删除 child1（直接父级）后只剩 target 自己。
          // 适配器的递归成员是 `children.id = c.parentId`：从 target 往上走，
          // 第一跳要找 id='2' 的行，已被删除 → 链路断在这里，root 接不上，
          // SQL 重跑只会返回基准成员 target 一行。
          [{ id: '3', name: 'target', parentId: '2' }]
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

        // 删除 child1
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该删除根节点祖先', () => {
      return new Promise<void>((done, reject) => {
        const task = createMockQueryTask({
          type: 'findAncestors',
          options: {
            entityId: '3',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '3', name: 'target', parentId: '2' }, // 包含目标节点本身
              { id: '2', name: 'child1', parentId: '1' },
              { id: '1', name: 'root', parentId: null }
            ])
        });

        const results = [
          [
            { id: '3', name: 'target', parentId: '2' },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '1', name: 'root', parentId: null }
          ],
          // 删除 root
          [
            { id: '3', name: 'target', parentId: '2' },
            { id: '2', name: 'child1', parentId: '1' }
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

        // 删除 root
        const removeEvent = createMockRemoveEvent({ id: '1', name: 'root', parentId: null });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('不应该触发更新如果删除的不是祖先', () => {
      const task = createMockQueryTask({
        type: 'findAncestors',
        options: {
          entityId: '3',
          where: { combinator: 'and', rules: [] }
        },
        runner: () =>
          of([
            { id: '3', name: 'target', parentId: '2' }, // 包含目标节点本身
            { id: '2', name: 'child1', parentId: '1' },
            { id: '1', name: 'root', parentId: null }
          ])
      });

      const expectedResult = [
        { id: '3', name: 'target', parentId: '2' },
        { id: '2', name: 'child1', parentId: '1' },
        { id: '1', name: 'root', parentId: null }
      ];

      const emissions = collectEmissions(task);

      // 删除一个不相关的节点
      const removeEvent = createMockRemoveEvent({ id: '99', name: 'other', parentId: '50' });
      query_merge_remove_cache(task, [removeEvent]);

      expect(emissions).toEqual([expectedResult]);
    });

    it('应该支持批量删除多个祖先', () => {
      return new Promise<void>((done, reject) => {
        // 链路 target(4) → child2(3) → child1(2) → root(1)。
        // 目标实体必须在结果集里：它就是递归 CTE 的基准成员（`WHERE id = ?`），
        // 既不过 where 也不过 level，SQL 恒返回。
        const task = createMockQueryTask({
          type: 'findAncestors',
          options: {
            entityId: '4',
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '4', name: 'target', parentId: '3' },
              { id: '3', name: 'child2', parentId: '2' },
              { id: '2', name: 'child1', parentId: '1' },
              { id: '1', name: 'root', parentId: null }
            ])
        });

        const results = [
          [
            { id: '4', name: 'target', parentId: '3' },
            { id: '3', name: 'child2', parentId: '2' },
            { id: '2', name: 'child1', parentId: '1' },
            { id: '1', name: 'root', parentId: null }
          ],
          // 批量删除 root 和 child2：链路断在 child2，它上面的 child1 / root
          // 一起失去连接，只剩 target 自己
          [{ id: '4', name: 'target', parentId: '3' }]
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

        // 批量删除多个祖先
        const removeEvents = [
          createMockRemoveEvent({ id: '1', name: 'root', parentId: null }),
          createMockRemoveEvent({ id: '3', name: 'child2', parentId: '2' })
        ];
        query_merge_remove_cache(task, removeEvents);
      });
    });

    it('应该支持 level 参数：level=1 时删除直接父级', () => {
      return new Promise<void>((done, reject) => {
        // 树结构:
        // root (id: 1)
        //   └─ child1 (id: 2, parentId: 1, level=1 相对于 target)
        //        └─ target (id: 3, parentId: 2)
        //
        // 查询 target 的祖先(level=1): [child1]

        const task = createMockQueryTask({
          type: 'findAncestors',
          options: {
            entityId: '3',
            level: 1, // 只查询直接父级
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '2', name: 'child1', parentId: '1' }
              // level=1 不包含 root
            ])
        });

        const results = [
          [{ id: '2', name: 'child1', parentId: '1' }],
          // 删除 child1 后，没有祖先了
          []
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

        // 删除 child1
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1' });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    it('应该支持 where 条件：删除后正确过滤祖先', () => {
      return new Promise<void>((done, reject) => {
        // 树结构（where 只过滤祖先，不过滤目标本身）:
        // root (id: 1, isActive: true)
        //   └─ child1 (id: 2, parentId: 1, isActive: true)
        //        └─ target (id: 3, parentId: 2, isActive: false)
        //
        // target 是基准成员，`isActive: false` 也照样返回 —— where 规则只挂在递归成员上。

        const task = createMockQueryTask({
          type: 'findAncestors',
          options: {
            entityId: '3',
            where: {
              combinator: 'and',
              rules: [{ field: 'isActive', operator: '=', value: true }]
            }
          },
          runner: () =>
            of([
              { id: '3', name: 'target', parentId: '2', isActive: false },
              { id: '2', name: 'child1', parentId: '1', isActive: true },
              { id: '1', name: 'root', parentId: null, isActive: true }
            ])
        });

        const results = [
          [
            { id: '3', name: 'target', parentId: '2', isActive: false },
            { id: '2', name: 'child1', parentId: '1', isActive: true },
            { id: '1', name: 'root', parentId: null, isActive: true }
          ],
          // 删除 child1 后链路截断，root 失去连接
          [{ id: '3', name: 'target', parentId: '2', isActive: false }]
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

        // 删除 child1
        const removeEvent = createMockRemoveEvent({ id: '2', name: 'child1', parentId: '1', isActive: true });
        query_merge_remove_cache(task, [removeEvent]);
      });
    });

    describe('高优先级场景 - 删除目标实体本身', () => {
      it('应该删除目标实体本身，结果应该清空', () => {
        return new Promise<void>((done, reject) => {
          // 树结构:
          // root (id: 1)
          //   └─ child1 (id: 2, parentId: 1)
          //        └─ target (id: 3, parentId: 2) ← 目标实体
          //
          // 删除目标实体后，祖先查询结果应该为空

          const task = createMockQueryTask({
            type: 'findAncestors',
            options: {
              entityId: '3',
              where: { combinator: 'and', rules: [] }
            },
            runner: () =>
              of([
                { id: '3', name: 'target', parentId: '2' }, // 包含目标节点本身
                { id: '2', name: 'child1', parentId: '1' },
                { id: '1', name: 'root', parentId: null }
              ])
          });

          const results = [
            [
              { id: '3', name: 'target', parentId: '2' },
              { id: '2', name: 'child1', parentId: '1' },
              { id: '1', name: 'root', parentId: null }
            ],
            // 删除目标实体后，结果应该为空（祖先查询依赖目标实体存在）：
            // 基准成员 `WHERE id = '3'` 匹配不到行，递归成员无从起步，SQL 返回 0 行
            []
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

          // 删除目标实体本身
          const removeEvent = createMockRemoveEvent({ id: '3', name: 'target', parentId: '2' });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });

      it('应该删除目标实体（根节点）', () => {
        return new Promise<void>((done, reject) => {
          // 场景：查询根节点的祖先（只有它自己）

          const task = createMockQueryTask({
            type: 'findAncestors',
            options: {
              entityId: '1',
              where: { combinator: 'and', rules: [] }
            },
            runner: () =>
              of([
                { id: '1', name: 'root', parentId: null } // 根节点没有祖先，只有自己
              ])
          });

          const results = [
            [{ id: '1', name: 'root', parentId: null }],
            // 删除根节点后，结果为空
            []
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

          const removeEvent = createMockRemoveEvent({ id: '1', name: 'root', parentId: null });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });

      it('应该删除目标实体时考虑 where 条件', () => {
        return new Promise<void>((done, reject) => {
          const task = createMockQueryTask({
            type: 'findAncestors',
            options: {
              entityId: '3',
              where: {
                combinator: 'and',
                rules: [{ field: 'isActive', operator: '=', value: true }]
              }
            },
            runner: () =>
              of([
                { id: '3', name: 'target', parentId: '2', isActive: true },
                { id: '2', name: 'child1', parentId: '1', isActive: true },
                { id: '1', name: 'root', parentId: null, isActive: true }
              ])
          });

          const results = [
            [
              { id: '3', name: 'target', parentId: '2', isActive: true },
              { id: '2', name: 'child1', parentId: '1', isActive: true },
              { id: '1', name: 'root', parentId: null, isActive: true }
            ],
            // 目标实体没了，整条祖先链都接不上
            []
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

          const removeEvent = createMockRemoveEvent({ id: '3', name: 'target', parentId: '2', isActive: true });
          query_merge_remove_cache(task, [removeEvent]);
        });
      });

      it('应该删除目标实体时支持 level 参数', () => {
        // 场景：只查询 level=1 的直接父级
        // 目标实体不在结果中，删除目标实体不应该触发更新

        const task = createMockQueryTask({
          type: 'findAncestors',
          options: {
            entityId: '3',
            level: 1,
            where: { combinator: 'and', rules: [] }
          },
          runner: () =>
            of([
              { id: '2', name: 'child1', parentId: '1' } // 只有直接父级
              // 不包含 root 和 target
            ])
        });

        const emissions = collectEmissions(task);

        // 删除目标实体（不在结果中）
        const removeEvent = createMockRemoveEvent({ id: '3', name: 'target', parentId: '2' });
        query_merge_remove_cache(task, [removeEvent]);

        expect(emissions).toEqual([[{ id: '2', name: 'child1', parentId: '1' }]]);
      });
    });
  });

  describe('假值主键', () => {
    // `AiaoRxEntityId` 允许 `string | number | bigint`，`0` / `0n` / `''` 都是合法主键。
    // 级联删除若用 `ancestor.id && removed_ids.has(ancestor.id)` 这种真值判断，
    // 会把这些主键当成「没有 id」直接跳过，被删节点名下的子树整棵留在结果里。
    class NumericEntity {
      [key: string]: unknown;
      static [ENTITY_STATIC_TYPES] = { idType: 0 as number };
      id = 0;
    }

    type NumericEntityType = typeof NumericEntity;
    type NumericRemovedEvent = AiaoRxEntityLocalRemovedEventData<NumericEntityType>;

    const createNumericRemoveEvent = (entity: InstanceType<NumericEntityType>): NumericRemovedEvent => ({
      type: 'DELETE',
      namespace: 'test',
      entity: 'Category',
      id: entity.id,
      entityType: NumericEntity,
      recordAt: new Date(0),
      patch: null,
      inversePatch: entity
    });

    it('删除 id 为 0 的中间节点时，其子树应一并移除', () => {
      // 树结构: root(5) → mid(0) → leaf(2)
      const task = createHarnessQueryTask<NumericEntityType, Array<Record<string, unknown>>>(NumericEntity, {
        type: 'findDescendants',
        options: {
          entityId: 5,
          level: 10,
          where: { combinator: 'and', rules: [] }
        },
        runner: () =>
          of([
            { id: 5, name: 'root', parentId: null },
            { id: 0, name: 'mid', parentId: 5 },
            { id: 2, name: 'leaf', parentId: 0 }
          ])
      });

      const emissions = collectEmissions(task);

      query_merge_remove_cache_impl(task as unknown as QueryTask<NumericEntityType>, [
        createNumericRemoveEvent({ id: 0, name: 'mid', parentId: 5 })
      ]);

      expect(emissions).toEqual([
        [
          { id: 5, name: 'root', parentId: null },
          { id: 0, name: 'mid', parentId: 5 },
          { id: 2, name: 'leaf', parentId: 0 }
        ],
        // leaf 的父级被删，失去连接，跟着一起摘掉
        [{ id: 5, name: 'root', parentId: null }]
      ]);
    });
  });

  /**
   * count 不维护结果集，刷新规则只按被删行的快照判 where。基准成员（查全树时的根、指定 `entityId` 时的目标）
   * 在 SQL 里不过 where：删掉不匹配 where 的根，全树计数要少一；删掉目标，CTE 落空、计数归零。
   * 列表查询的基准成员一定在结果集里，`result_contains` 接得住，这里只补一条列表对照。
   * runner 在内存表上按 `generate_tree_sql` 的口径重跑，见 `tree-sql-reference.ts`。
   */
  describe('删除基准成员：即时结果与重跑 SQL 一致', () => {
    const activeOnly = {
      combinator: 'and' as const,
      rules: [{ field: 'active', operator: '=' as const, value: true }]
    };

    /** 先从表里删掉、再发 DELETE 事件，与「先提交、后发事件」同序；事件快照取删除前的整行 */
    const remove = (scenario: TreeSqlScenario<TestEntityType>, ...ids: string[]): void => {
      const removed = scenario.rows.filter(row => ids.includes(row.id));
      const kept = scenario.rows.filter(row => !ids.includes(row.id));
      scenario.rows.splice(0, scenario.rows.length, ...kept);
      query_merge_remove_cache(scenario.task, removed.map(createMockRemoveEvent));
    };

    it.each([undefined, 0])('countDescendants 全树（level=%s）：删除不匹配 where 的根，计数即时回落', level => {
      const scenario = createTreeSqlScenario(
        TestEntity,
        { type: 'countDescendants', options: { entityId: null, level, where: activeOnly } },
        [{ id: 'r', parentId: null, active: false }]
      );
      expect(scenario.live()).toBe(1);

      remove(scenario, 'r');

      expect(scenario.sql()).toBe(0);
      expect(scenario.live()).toBe(0);
    });

    it('countAncestors 显式目标：删除不匹配 where 的目标，祖先计数即时归零', () => {
      const scenario = createTreeSqlScenario(
        TestEntity,
        { type: 'countAncestors', options: { entityId: 't', where: activeOnly } },
        [
          { id: 'p', parentId: null, active: true },
          { id: 't', parentId: 'p', active: false }
        ]
      );
      expect(scenario.live()).toBe(1);

      // 祖先不受级联影响：p 还在，只是起点没了，整条 CTE 落空
      remove(scenario, 't');

      expect(scenario.sql()).toBe(0);
      expect(scenario.live()).toBe(0);
    });

    it('findDescendants 全树：删除不匹配 where 的根即时摘除', () => {
      const scenario = createTreeSqlScenario(
        TestEntity,
        { type: 'findDescendants', options: { entityId: null, where: activeOnly } },
        [
          { id: 'a', parentId: null, active: true },
          { id: 'r', parentId: null, active: false }
        ]
      );

      remove(scenario, 'r');

      expect(scenario.sql()).toEqual([{ id: 'a', parentId: null, active: true }]);
      expect(scenario.live()).toEqual(scenario.sql());
    });

    it('countDescendants：删除匹配 where 的普通行照旧回 SQL', () => {
      const scenario = createTreeSqlScenario(
        TestEntity,
        { type: 'countDescendants', options: { entityId: null, where: activeOnly } },
        [
          { id: 'r', parentId: null, active: false },
          { id: 'c', parentId: 'r', active: true }
        ]
      );
      expect(scenario.live()).toBe(2);

      remove(scenario, 'c');

      expect(scenario.sqlRuns()).toBe(2);
      expect(scenario.live()).toBe(1);
      expect(scenario.live()).toEqual(scenario.sql());
    });

    it('countDescendants：删除不匹配 where 的非基准行不回 SQL', () => {
      const scenario = createTreeSqlScenario(
        TestEntity,
        { type: 'countDescendants', options: { entityId: null, where: activeOnly } },
        [
          { id: 'r', parentId: null, active: true },
          { id: 'x', parentId: 'r', active: false }
        ]
      );

      remove(scenario, 'x');

      expect(scenario.sqlRuns()).toBe(1);
      expect(scenario.live()).toBe(1);
      expect(scenario.live()).toEqual(scenario.sql());
    });
  });
});
