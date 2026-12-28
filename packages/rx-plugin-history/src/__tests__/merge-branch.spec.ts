import {
  AiaoRxBranch,
  type AiaoRxChange,
  AiaoRxError,
  type EntityType,
  getAiaoRxEntityIdentityKey,
  WorktreeTableSet
} from '@aiao/rx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { merge_branch, squash_source_changes } from '../merge-branch.js';
import { VersionManager } from '../VersionManager.js';
import { durabilityLost } from './fixtures/durability-lost.js';
import { createTransactionExecutorStub } from './fixtures/transaction-executor-stub.js';

type FindRepositoryMock = { find: ReturnType<typeof vi.fn<(options: unknown) => Promise<object[]>>> };
type MergeAdapterMock = {
  tableSet: WorktreeTableSet;
  mergeChanges: ReturnType<typeof vi.fn>;
  removeMany: ReturnType<typeof vi.fn>;
  transaction: ReturnType<typeof vi.fn>;
};

const changeKey = (entity: string, entityId: string) => `public:${entity}:${getAiaoRxEntityIdentityKey(entityId)}`;

describe('merge_branch', () => {
  let mockVersion: VersionManager;
  let mockBranchRepository: FindRepositoryMock;
  let mockChangeRepository: FindRepositoryMock;
  let mockAdapter: MergeAdapterMock;

  beforeEach(() => {
    mockBranchRepository = {
      find: vi.fn()
    };

    mockChangeRepository = {
      find: vi.fn()
    };

    mockAdapter = {
      tableSet: WorktreeTableSet.MAIN,
      mergeChanges: vi.fn().mockResolvedValue(undefined),
      removeMany: vi.fn().mockResolvedValue(undefined),
      // 默认直通：不额外制造事务语义，只记录调用。
      // C2 起回调收到 executor，替身把 mergeChanges 转发回本 mock 适配器。
      transaction: vi.fn(async (fun: (executor: never) => Promise<unknown>) =>
        fun(
          createTransactionExecutorStub({
            // `remove_branch`（deleteSource 走的那条）现在也在事务里读写，
            // 所以这里不能再返回 undefined —— 转发回本用例的仓库与 removeMany。
            getRepository: (EntityType: EntityType) =>
              (EntityType as unknown) === AiaoRxBranch ?
                {
                  ...mockBranchRepository,
                  find: (options: { where: { rules: readonly { field: string }[] } }) =>
                    options.where.rules.some(rule => rule.field === 'activated') ?
                      Promise.resolve([{ id: 'main' }])
                    : mockBranchRepository.find(options)
                }
              : mockChangeRepository,
            mergeChanges: mockAdapter.mergeChanges as never,
            removeMany: mockAdapter.removeMany as never
          }) as never
        )
      )
    };

    mockVersion = {
      getLocalRepositories: vi.fn().mockResolvedValue({
        branchRepository: mockBranchRepository,
        changeRepository: mockChangeRepository,
        adapter: mockAdapter
      }),
      getCurrentBranch: vi.fn(),
      // merge 的收尾会调 `remove_branch` 删掉源分支，而那里要遍历系统贡献方清分支级行。
      // 本文件只验合并语义，一个贡献方都不挂；空数组与「没有这个属性」不是一回事——
      // 后者会在 `for…of` 上炸成 TypeError，把断言的红变成加载的红。
      rx: { systemContributions: [] }
    } as unknown as VersionManager;
  });

  // ============================================
  // 错误场景
  // ============================================

  it('should throw error when merging branch into itself', async () => {
    await expect(merge_branch(mockVersion, 'main', 'main')).rejects.toThrow(AiaoRxError);
    await expect(merge_branch(mockVersion, 'main', 'main')).rejects.toThrow("Cannot merge branch 'main' into itself");
  });

  it('should throw error when source branch does not exist', async () => {
    mockBranchRepository.find.mockResolvedValue([]);

    await expect(merge_branch(mockVersion, 'non-existent', 'main')).rejects.toThrow(AiaoRxError);
    await expect(merge_branch(mockVersion, 'non-existent', 'main')).rejects.toThrow("Branch 'non-existent' not found");
  });

  // ============================================
  // change 边界（RXD-050 复核）
  // ============================================
  //
  // 评审 RXD-050 主张「fromChangeId 是父分支的 change id，却拿去过滤子分支自己的 id，
  // 两套 id 序列没有可比性」。核对后该前提不成立：`AiaoRxChange.id` 是 `rx_change` 表上
  // 单一的 integer primary 全局自增（`getAiaoRxChangeSequence` 读 `sqlite_sequence` 亦印证），
  // 全库只有**一条** id 序列。因此分叉点的全局 id 与子分支自己的 id 完全可比：
  // 子分支的变更都在分叉之后创建，其 id 必然大于 fromChangeId。
  //
  // 这里按评审自己建议的「父/子 id 序列交错」场景固化该边界，防止日后误改成按分支独立计数。
  describe('分叉边界：单一全局 id 序列下按 id > fromChangeId 过滤', () => {
    it('查询条件同时限定 branchId 与 id > fromChangeId', async () => {
      mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
      mockChangeRepository.find.mockResolvedValue([]);

      await merge_branch(mockVersion, 'feature', 'main');

      const query = mockChangeRepository.find.mock.calls[0]?.[0] as {
        where: { rules: { field: string; operator: string; value: unknown }[] };
      };
      expect(query.where.rules).toEqual(
        expect.arrayContaining([
          { field: 'branchId', operator: '=', value: 'feature' },
          { field: 'id', operator: '>', value: 5 }
        ])
      );
    });

    it('父子 id 交错时只合并分叉后的子分支变更', async () => {
      // 全局序列：#5 父（分叉点）→ #6 子 → #7 父 → #8 子
      // 仓库层按 branchId + id > 5 过滤，落到 merge 的只应是 #6 / #8
      mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
      mockChangeRepository.find.mockResolvedValue([
        { id: 6, branchId: 'feature', namespace: 'public', entity: 'Item', entityId: 'a', type: 'INSERT', patch: {} },
        { id: 8, branchId: 'feature', namespace: 'public', entity: 'Item', entityId: 'b', type: 'INSERT', patch: {} }
      ]);

      const result = await merge_branch(mockVersion, 'feature', 'main');

      expect(result.merged).toBe(2);
      const query = mockChangeRepository.find.mock.calls[0]?.[0] as {
        where: { rules: { field: string; operator: string; value: unknown }[] };
      };
      // 不得退化成「只按 branchId 查」——那会把分叉前的历史一起重放
      expect(query.where.rules).toEqual(expect.arrayContaining([{ field: 'id', operator: '>', value: 5 }]));
    });

    // 挂在可写检出位上合并：源分支里不进那套表的实体（QueryCache 同步的实体）照写会改主检出位的表（US-314 B2.1）
    it('只合落在目标那套表里的变更，两种策略的 merged 都只数真正落下的', async () => {
      mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
      mockChangeRepository.find.mockResolvedValue([
        { id: 6, branchId: 'feature', namespace: 'public', entity: 'Item', entityId: 'a', type: 'INSERT', patch: {} },
        { id: 7, branchId: 'feature', namespace: 'public', entity: 'Cached', entityId: 'c', type: 'INSERT', patch: {} }
      ]);
      const onlyItems = (_namespace: string, entity: string) => entity === 'Item';

      const squash = await merge_branch(mockVersion, 'feature', 'main', undefined, onlyItems);
      const normal = await merge_branch(mockVersion, 'feature', 'main', { strategy: 'normal' }, onlyItems);

      expect(squash.merged).toBe(1);
      expect(normal.merged).toBe(1);
      const merged = mockAdapter.mergeChanges.mock.calls.map(([actions]) => [...actions.inserts.keys()]);
      expect(merged).toEqual([[changeKey('Item', 'a')], [changeKey('Item', 'a')]]);
    });

    it('fromChangeId 为 null（根分支）时不加 id 边界', async () => {
      mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: null, parentId: null }]);
      mockChangeRepository.find.mockResolvedValue([]);

      await merge_branch(mockVersion, 'feature', 'main');

      const query = mockChangeRepository.find.mock.calls[0]?.[0] as {
        where: { rules: { field: string; operator: string }[] };
      };
      expect(query.where.rules.some(rule => rule.field === 'id')).toBe(false);
    });
  });

  // ============================================
  // 空分支
  // ============================================

  it('should return merged=0 for empty branch', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result).toEqual({ merged: 0, strategy: 'squash', sourceDeleted: false });
    expect(mockAdapter.mergeChanges).not.toHaveBeenCalled();
  });

  it('should delete source branch even when empty if deleteSource=true', async () => {
    mockBranchRepository.find
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main' }])
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main', activated: false }])
      .mockResolvedValueOnce([]);
    mockChangeRepository.find
      .mockResolvedValueOnce([]) // sourceChanges: empty
      .mockResolvedValueOnce([]); // remove_branch: branchChanges

    const result = await merge_branch(mockVersion, 'feature', 'main', { deleteSource: true });

    expect(result.merged).toBe(0);
    expect(result.sourceDeleted).toBe(true);
    expect(mockAdapter.removeMany).toHaveBeenCalled();
  });

  // ============================================
  // Squash merge（默认）
  // ============================================

  it('should squash merge single INSERT change', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Test' },
        inversePatch: null,
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result.merged).toBe(1);
    expect(result.strategy).toBe('squash');
    expect(result.sourceDeleted).toBe(false);
    expect(mockAdapter.mergeChanges).toHaveBeenCalledTimes(1);

    const [actions] = mockAdapter.mergeChanges.mock.calls[0];
    expect(actions.inserts.size).toBe(1);
    expect(actions.inserts.get(changeKey('Todo', 'todo-1'))).toEqual({
      patch: { title: 'Test' },
      inversePatch: null
    });
  });

  it('should squash merge INSERT + UPDATE into single INSERT', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Draft' },
        inversePatch: null,
        revertChangeId: null
      },
      {
        id: 7,
        branchId: 'feature',
        type: 'UPDATE',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Final' },
        inversePatch: { title: 'Draft' },
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result.merged).toBe(1);
    const [actions] = mockAdapter.mergeChanges.mock.calls[0];
    expect(actions.inserts.size).toBe(1);
    expect(actions.updates.size).toBe(0);
    expect(actions.inserts.get(changeKey('Todo', 'todo-1'))!.patch).toEqual({ title: 'Final' });
  });

  it('should squash merge INSERT + DELETE into a DELETE action', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Test' },
        inversePatch: null,
        revertChangeId: null
      },
      {
        id: 7,
        branchId: 'feature',
        type: 'DELETE',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: null,
        inversePatch: { title: 'Test' },
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    // squash 过滤幽灵删除：源分支内 INSERT+DELETE 对目标分支无净贡献
    expect(result.merged).toBe(0);
    expect(mockAdapter.mergeChanges).not.toHaveBeenCalled();
  });

  it('should squash merge phantom delete with deleteSource still deletes source', async () => {
    mockBranchRepository.find
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main' }])
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main', activated: false }])
      .mockResolvedValueOnce([]);
    mockChangeRepository.find
      .mockResolvedValueOnce([
        {
          id: 6,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'Todo',
          entityId: 'todo-1',
          patch: { title: 'Test' },
          inversePatch: null,
          revertChangeId: null
        },
        {
          id: 7,
          branchId: 'feature',
          type: 'DELETE',
          namespace: 'public',
          entity: 'Todo',
          entityId: 'todo-1',
          patch: null,
          inversePatch: { title: 'Test' },
          revertChangeId: null
        }
      ])
      // 目标上没有被拒之后退掉的新行
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await merge_branch(mockVersion, 'feature', 'main', { deleteSource: true });

    expect(result.merged).toBe(0);
    expect(result.sourceDeleted).toBe(true);
    expect(mockAdapter.removeMany).toHaveBeenCalled();
  });

  it('should squash merge multiple entities', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 0, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 1,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Todo 1' },
        inversePatch: null,
        revertChangeId: null
      },
      {
        id: 2,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'User',
        entityId: 'user-1',
        patch: { name: 'Alice' },
        inversePatch: null,
        revertChangeId: null
      },
      {
        id: 3,
        branchId: 'feature',
        type: 'UPDATE',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Updated Todo 1' },
        inversePatch: { title: 'Todo 1' },
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result.merged).toBe(2);
    const [actions] = mockAdapter.mergeChanges.mock.calls[0];
    expect(actions.inserts.size).toBe(2);
    expect(actions.inserts.get(changeKey('Todo', 'todo-1'))!.patch).toEqual({ title: 'Updated Todo 1' });
    expect(actions.inserts.get(changeKey('User', 'user-1'))!.patch).toEqual({ name: 'Alice' });
  });

  // ============================================
  // 普通合并。
  // ============================================

  it('should normal merge with same compressed result', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Test' },
        inversePatch: null,
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main', { strategy: 'normal' });

    expect(result.merged).toBe(1);
    expect(result.strategy).toBe('normal');
    expect(mockAdapter.mergeChanges).toHaveBeenCalledTimes(1);
  });

  it('should normal merge call mergeChanges once per source change', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Draft' },
        inversePatch: null,
        revertChangeId: null
      },
      {
        id: 7,
        branchId: 'feature',
        type: 'UPDATE',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Final' },
        inversePatch: { title: 'Draft' },
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main', { strategy: 'normal' });

    // normal: 每条变更单独调用 mergeChanges，不压缩
    expect(result.merged).toBe(2);
    expect(mockAdapter.mergeChanges).toHaveBeenCalledTimes(2);
    // 第一次调用：INSERT
    const [actions1] = mockAdapter.mergeChanges.mock.calls[0];
    expect(actions1.inserts.size).toBe(1);
    expect(actions1.updates.size).toBe(0);
    // 第二次调用：UPDATE
    const [actions2] = mockAdapter.mergeChanges.mock.calls[1];
    expect(actions2.updates.size).toBe(1);
    expect(actions2.inserts.size).toBe(0);
  });

  // ============================================
  // 原子性
  // ============================================

  /**
   * normal 策略逐条调用 mergeChanges，每次调用各自是一个事务，但整个循环没有边界：
   * 第 k 条失败时前 k-1 条已落库，且触发器已在目标分支生成对应 AiaoRxChange。
   * 必须把整个循环包进一个事务，让失败真正回到合并前。
   */
  it('normal 策略的每次 mergeChanges 都必须在同一个事务内', async () => {
    const changes = [6, 7, 8].map(id => ({
      id,
      branchId: 'feature',
      type: 'INSERT' as const,
      namespace: 'public',
      entity: 'Todo',
      entityId: `todo-${id}`,
      patch: { title: `T${id}` },
      inversePatch: null,
      revertChangeId: null
    }));
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue(changes);

    let depth = 0;
    const depthAtEachMerge: number[] = [];
    mockAdapter.transaction.mockImplementation(async (fun: (executor: never) => Promise<unknown>) => {
      depth++;
      try {
        return await fun(
          createTransactionExecutorStub({
            getRepository: () => ({ find: async () => [{ id: 'main' }] }),
            mergeChanges: mockAdapter.mergeChanges as never
          }) as never
        );
      } finally {
        depth--;
      }
    });
    mockAdapter.mergeChanges.mockImplementation(async () => {
      depthAtEachMerge.push(depth);
    });

    await merge_branch(mockVersion, 'feature', 'main', { strategy: 'normal' });

    expect(depthAtEachMerge).toEqual([1, 1, 1]);
    expect(mockAdapter.transaction).toHaveBeenCalledTimes(1);
  });

  it('normal 策略中途失败时，事务体向外抛错以触发回滚', async () => {
    const changes = [6, 7].map(id => ({
      id,
      branchId: 'feature',
      type: 'INSERT' as const,
      namespace: 'public',
      entity: 'Todo',
      entityId: `todo-${id}`,
      patch: { title: `T${id}` },
      inversePatch: null,
      revertChangeId: null
    }));
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue(changes);

    const boom = new Error('merge exploded');
    mockAdapter.transaction.mockImplementation(async (fun: (executor: never) => Promise<unknown>) =>
      fun(
        createTransactionExecutorStub({
          getRepository: () => ({ find: async () => [{ id: 'main' }] }),
          mergeChanges: mockAdapter.mergeChanges as never
        }) as never
      )
    );
    let call = 0;
    mockAdapter.mergeChanges.mockImplementation(async () => {
      call++;
      if (call === 2) throw boom;
    });

    await expect(merge_branch(mockVersion, 'feature', 'main', { strategy: 'normal' })).rejects.toBe(boom);
    // 失败必须穿透事务体，否则适配器不会 ROLLBACK
    expect(mockAdapter.transaction).toHaveBeenCalledTimes(1);
  });

  it('squash 策略只有一次 mergeChanges，且它必须在事务里发出', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Draft' },
        inversePatch: null,
        revertChangeId: null
      }
    ]);

    await merge_branch(mockVersion, 'feature', 'main', { strategy: 'squash' });

    // 压缩只写一次，`mergeChanges` 在适配器内部本就是一个事务——这一层事务不是为了原子性，
    // 是为了拿到一个**只属于这次写**的作用域对象来挂受信声明。绑适配器实例的旧写法会被并发的
    // 另一次适配器级写覆盖（`trusted-write-concurrency.spec.ts`），所以「不额外包事务」这条
    // 旧约束被这条取代，而不是两条并存。
    expect(mockAdapter.mergeChanges).toHaveBeenCalledTimes(1);
    expect(mockAdapter.transaction).toHaveBeenCalledTimes(1);
  });

  it('squash 策略的外层事务显式传 transactionLog=false，不改变历史分组语义', async () => {
    // 这层 adapter.transaction 只是「拿一个执行器当声明作用域」的容器（见上一条用例的注释），
    // 不该顺带把 transactionLog 的默认值 true 带进来——那会让 switch_transaction_id() 跑一遍，
    // 给这次写的 change 行盖上共享的 transactionId，`history-item-builder.ts` 的
    // `type = transactionId ? 'TRANSACTION' : first_change.type` 就会把这次合并折叠成一条
    // `'TRANSACTION'` HistoryItem，undo 粒度从「按实体」变成「整次合并一起撤销」——这是容器化
    // 引入的意外副作用，不是 squash 本身该有的语义（main 分支上的 squash 从不经过这层
    // adapter.transaction，天然不会盖 transactionId）。这条用例锁的是调用契约本身：
    // 真实 transactionId 是否落空由 rx-adapter-pglite 的集成用例验证
    // （该包才有真实适配器；本包没有 `@aiao/rx-adapter-*` 依赖，见 package.json）。
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Draft' },
        inversePatch: null,
        revertChangeId: null
      }
    ]);

    await merge_branch(mockVersion, 'feature', 'main', { strategy: 'squash' });

    expect(mockAdapter.transaction).toHaveBeenCalledWith(expect.any(Function), false);
  });

  // ============================================
  // deleteSource 选项
  // ============================================

  it('should delete source branch when deleteSource=true', async () => {
    // 第一次调用：merge_branch 内部查源分支
    // 第二次调用：remove_branch 内部查源分支
    // 第三次调用：remove_branch 查子分支
    mockBranchRepository.find
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main', activated: false }])
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main', activated: false }])
      .mockResolvedValueOnce([]);
    mockChangeRepository.find
      .mockResolvedValueOnce([
        {
          id: 6,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'Todo',
          entityId: 'todo-1',
          patch: { title: 'Test' },
          inversePatch: null,
          revertChangeId: null
        }
      ])
      // 目标上没有被拒之后退掉的新行
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await merge_branch(mockVersion, 'feature', 'main', { deleteSource: true });

    expect(result.sourceDeleted).toBe(true);
    expect(mockAdapter.removeMany).toHaveBeenCalled();
  });

  /**
   * 删源分支是合并成功之后的收尾动作，失败不该把已落库的合并一起判死：
   * 调用方收到异常会以为没合并而重试 —— normal 策略下就是二次合并。
   */
  it('删除源分支失败不得吞掉已成功的合并', async () => {
    mockBranchRepository.find
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main', activated: false }])
      .mockResolvedValueOnce([{ id: 'feature', fromChangeId: 5, parentId: 'main', activated: false }])
      // remove_branch 查子分支：有子分支 → 拒绝删除
      .mockResolvedValueOnce([{ id: 'child', fromChangeId: 6, parentId: 'feature' }]);
    mockChangeRepository.find
      .mockResolvedValueOnce([
        {
          id: 6,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'Todo',
          entityId: 'todo-1',
          patch: { title: 'Test' },
          inversePatch: null,
          revertChangeId: null
        }
      ])
      // remove_branch 查该分支的变更：非空才会触发子分支检查
      .mockResolvedValueOnce([{ id: 6, branchId: 'feature' }]);

    const result = await merge_branch(mockVersion, 'feature', 'main', { deleteSource: true });

    // 合并成果必须如实返回
    expect(result.merged).toBe(1);
    expect(mockAdapter.mergeChanges).toHaveBeenCalled();
    // 删除失败如实标记，并把原因交给调用方
    expect(result.sourceDeleted).toBe(false);
    expect(result.sourceDeleteError).toBeInstanceOf(Error);
  });

  describe('已提交、只是没落盘', () => {
    const sourceChange = {
      id: 6,
      branchId: 'feature',
      type: 'INSERT',
      namespace: 'public',
      entity: 'Todo',
      entityId: 'todo-1',
      patch: { title: 'Test' },
      inversePatch: null,
      revertChangeId: null
    };
    const source = { id: 'feature', fromChangeId: 5, parentId: 'main', activated: false };

    /** 事务照常跑完，再报没落盘 */
    const loseNextCommit = (lost: Error) => {
      const commit = mockAdapter.transaction.getMockImplementation() as (fun: unknown) => Promise<unknown>;
      mockAdapter.transaction.mockImplementationOnce(async (fun: unknown) => {
        await commit(fun);
        throw lost;
      });
    };

    it.each(['squash', 'normal'] as const)('%s 合并：先告诉调用方已经合进去了，再抛错', async strategy => {
      mockBranchRepository.find.mockResolvedValue([source]);
      mockChangeRepository.find.mockResolvedValue([sourceChange]);
      const lost = durabilityLost();
      loseNextCommit(lost);
      const onApplied = vi.fn();

      await expect(merge_branch(mockVersion, 'feature', 'main', { strategy }, undefined, onApplied)).rejects.toBe(lost);

      expect(onApplied).toHaveBeenCalledOnce();
    });

    it('合并失败回滚时不说已经合进去了', async () => {
      mockBranchRepository.find.mockResolvedValue([source]);
      mockChangeRepository.find.mockResolvedValue([sourceChange]);
      mockAdapter.transaction.mockRejectedValueOnce(new Error('rolled back'));
      const onApplied = vi.fn();

      await expect(merge_branch(mockVersion, 'feature', 'main', {}, undefined, onApplied)).rejects.toThrow(
        'rolled back'
      );

      expect(onApplied).not.toHaveBeenCalled();
    });

    it('删源分支：如实报告已删，并带上没落盘的错误', async () => {
      // 空分支：没有合并要写，唯一的写入就是删除
      mockBranchRepository.find
        .mockResolvedValueOnce([source])
        .mockResolvedValueOnce([source])
        .mockResolvedValueOnce([]);
      mockChangeRepository.find.mockResolvedValue([]);
      const lost = durabilityLost();
      loseNextCommit(lost);

      const result = await merge_branch(mockVersion, 'feature', 'main', { deleteSource: true });

      expect(mockAdapter.removeMany).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ merged: 0, sourceDeleted: true });
      expect(result.sourceDeleteError).toBe(lost);
    });
  });

  it('should not delete source branch by default', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result.sourceDeleted).toBe(false);
    expect(mockAdapter.removeMany).not.toHaveBeenCalled();
  });

  // ============================================
  // fromChangeId 为 null 的分支
  // ============================================

  it('should handle source branch without fromChangeId', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: null, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 1,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Test' },
        inversePatch: null,
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result.merged).toBe(1);

    // 验证查询不包含 id > 的条件（因为 fromChangeId 为 null）
    expect(mockChangeRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          combinator: 'and',
          rules: [
            { field: 'branchId', operator: '=', value: 'feature' },
            { field: 'revertChangeId', operator: '=', value: null }
          ]
        }
      })
    );
  });

  // ============================================
  // disableTriggers 参数
  // ============================================

  it('should call mergeChanges with disableTriggers=false', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'INSERT',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: { title: 'Test' },
        inversePatch: null,
        revertChangeId: null
      }
    ]);

    await merge_branch(mockVersion, 'feature', 'main');

    expect(mockAdapter.mergeChanges).toHaveBeenCalledWith(expect.any(Object), undefined, false);
  });

  // ============================================
  // DELETE 变更
  // ============================================

  it('should merge DELETE changes correctly', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'feature', fromChangeId: 5, parentId: 'main' }]);
    mockChangeRepository.find.mockResolvedValue([
      {
        id: 6,
        branchId: 'feature',
        type: 'DELETE',
        namespace: 'public',
        entity: 'Todo',
        entityId: 'todo-1',
        patch: null,
        inversePatch: { title: 'Old todo' },
        revertChangeId: null
      }
    ]);

    const result = await merge_branch(mockVersion, 'feature', 'main');

    expect(result.merged).toBe(1);
    const [actions] = mockAdapter.mergeChanges.mock.calls[0];
    expect(actions.deletes.size).toBe(1);
    expect(actions.deletes.get(changeKey('Todo', 'todo-1'))).toEqual({
      patch: null,
      inversePatch: { title: 'Old todo' }
    });
  });
});

/**
 * 幽灵删除只能是「本批从不存在开始」的实体：本批第一条有效操作是 INSERT。
 * 批次开始前就存在的实体（第一条是 DELETE / UPDATE），批内删掉重建再删，终态仍是对它的删除。
 */
describe('squash_source_changes 的幽灵删除判定', () => {
  const sourceChange = (
    id: number,
    type: 'INSERT' | 'UPDATE' | 'DELETE',
    patch: Record<string, unknown> | null,
    inversePatch: Record<string, unknown> | null
  ): AiaoRxChange =>
    ({
      id,
      branchId: 'feature',
      type,
      namespace: 'public',
      entity: 'Todo',
      entityId: 'todo-x',
      patch,
      inversePatch,
      revertChangeId: null
    }) as AiaoRxChange;
  const key = changeKey('Todo', 'todo-x');

  it('批前已存在：删旧行、同 id 重建、再删，压缩结果保留对它的删除', () => {
    const actions = squash_source_changes([
      sourceChange(6, 'DELETE', null, { title: 'A' }),
      sourceChange(7, 'INSERT', { title: 'B' }, null),
      sourceChange(8, 'DELETE', null, { title: 'B' })
    ]);

    expect([...actions.deletes.keys()]).toEqual([key]);
    expect(actions.inserts.size).toBe(0);
    expect(actions.updates.size).toBe(0);
  });

  it('批前已存在：先改再删也保留删除', () => {
    const actions = squash_source_changes([
      sourceChange(6, 'UPDATE', { title: 'A2' }, { title: 'A' }),
      sourceChange(7, 'DELETE', null, { title: 'A2' })
    ]);

    expect([...actions.deletes.keys()]).toEqual([key]);
  });

  it('删旧行后同 id 重建（替换）：终态是重建的行，不留删除', () => {
    const actions = squash_source_changes([
      sourceChange(6, 'DELETE', null, { title: 'A' }),
      sourceChange(7, 'INSERT', { title: 'B' }, null)
    ]);

    expect(actions.deletes.size).toBe(0);
    expect(actions.inserts.get(key)?.patch).toEqual({ title: 'B' });
  });

  it('本批新建后删除仍是幽灵：不落任何操作；乱序传入同样按 change id 判先后', () => {
    const actions = squash_source_changes([
      sourceChange(8, 'DELETE', null, { title: 'B' }),
      sourceChange(7, 'UPDATE', { title: 'B' }, { title: 'A' }),
      sourceChange(6, 'INSERT', { title: 'A' }, null)
    ]);

    expect(actions.deletes.size).toBe(0);
    expect(actions.inserts.size).toBe(0);
    expect(actions.updates.size).toBe(0);
  });
});
