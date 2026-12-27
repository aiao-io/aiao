import { AiaoRxChange, AiaoRxError, getAiaoRxEntityIdentityKey } from '@aiao/rx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compute_switch_branch_actions,
  get_switch_version_actions,
  switch_branch_actions
} from '../switch-branch-actions.js';
import { VersionManager } from '../VersionManager.js';

type FindRepositoryMock = { find: ReturnType<typeof vi.fn> };

/**
 * 辅助函数：创建空的 SwitchVersionActions
 */
const emptyActions = () => ({
  deletes: new Map(),
  updates: new Map(),
  inserts: new Map(),
  includesCascades: true
});

/** 按查询条件里的分支过滤：夹具不分分支地交出同一批变更，等于让两条分支都改过 */
const ofBranch = <T extends { branchId: string }>(
  options: { where: { rules: { field: string; value: unknown }[] } },
  changes: T[]
): T[] => {
  const branchId = options.where.rules.find(rule => rule.field === 'branchId')?.value;
  return changes.filter(change => change.branchId === branchId);
};

const USER_KEY = `public:User:${getAiaoRxEntityIdentityKey('user-1')}`;

describe('switch_branch_actions', () => {
  let mockVersion: VersionManager;
  let mockBranchRepository: FindRepositoryMock;
  let mockChangeRepository: FindRepositoryMock;

  beforeEach(() => {
    mockBranchRepository = {
      find: vi.fn()
    };

    mockChangeRepository = {
      find: vi.fn()
    };

    mockVersion = {
      getLocalRepositories: vi.fn().mockResolvedValue({
        branchRepository: mockBranchRepository,
        changeRepository: mockChangeRepository
      })
    } as unknown as VersionManager;
  });

  it('should throw error if current branch not found', async () => {
    mockBranchRepository.find.mockResolvedValue([]);

    await expect(switch_branch_actions(mockVersion, 'branch1')).rejects.toThrow(AiaoRxError);
    await expect(switch_branch_actions(mockVersion, 'branch1')).rejects.toThrow('Current branch not found');
  });

  it('should throw error if target branch not found', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'main', activated: true }]);

    await expect(switch_branch_actions(mockVersion, 'non-existent')).rejects.toThrow(AiaoRxError);
    await expect(switch_branch_actions(mockVersion, 'non-existent')).rejects.toThrow('Branch (non-existent) not found');
  });

  it('should throw error when switching to the same branch', async () => {
    mockBranchRepository.find.mockResolvedValue([{ id: 'main', activated: true }]);

    await expect(switch_branch_actions(mockVersion, 'main')).rejects.toThrow(AiaoRxError);
    await expect(switch_branch_actions(mockVersion, 'main')).rejects.toThrow('Cannot switch to the same branch');
  });

  it('uses the active-query match when cached activated fields are stale', async () => {
    const main = { id: 'main', activated: true, fromChangeId: null, parentId: null };
    const feature = { id: 'feature', activated: false, fromChangeId: null, parentId: 'main' };
    mockBranchRepository.find.mockResolvedValueOnce([feature]).mockResolvedValueOnce([main, feature]);
    mockChangeRepository.find.mockResolvedValue([]);

    await expect(switch_branch_actions(mockVersion, 'main')).resolves.toEqual(emptyActions());
  });

  it('should return empty actions when switching between empty branches', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: null, parentId: null }
    ]);

    mockChangeRepository.find.mockResolvedValue([]);

    const actions = await switch_branch_actions(mockVersion, 'feature');

    expect(actions).toEqual(emptyActions());
  });

  it('should handle INSERT changes when switching branches forward', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: null, parentId: 'main' }
    ]);

    // 第一次调用：获取当前分支的最大变更。
    // 第二次调用：获取目标分支的最大变更。
    // 第三次调用：获取切换所需的变更。
    mockChangeRepository.find
      .mockResolvedValueOnce([]) // 当前分支没有变更
      .mockResolvedValueOnce([{ id: 10, branchId: 'feature' }]) // feature 分支的最大变更
      .mockResolvedValueOnce([
        {
          id: 5,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { id: 'user-1', name: 'John' },
          revertChangeId: null
        }
      ]);

    const actions = await switch_branch_actions(mockVersion, 'feature');

    expect(actions.inserts.size).toBe(1);
    expect(actions.inserts.get(USER_KEY)).toEqual({
      patch: { id: 'user-1', name: 'John' },
      inversePatch: null
    });
    expect(actions.deletes.size).toBe(0);
    expect(actions.updates.size).toBe(0);
  });

  it('should handle UPDATE changes when switching branches', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: null, parentId: 'main' }
    ]);

    // 设置模拟对象处理所有 find 调用。
    let callCount = 0;
    mockChangeRepository.find.mockImplementation(options => {
      callCount++;
      if (callCount === 1) return Promise.resolve([{ id: 5, branchId: 'main' }]); // 当前分支的 get_branch_max_change
      if (callCount === 2) return Promise.resolve([{ id: 10, branchId: 'feature' }]); // 目标分支的 get_branch_max_change
      // 获取切换所需的变更。
      return Promise.resolve(
        ofBranch(options, [
          {
            id: 8,
            branchId: 'feature',
            type: 'UPDATE',
            namespace: 'public',
            entity: 'User',
            entityId: 'user-1',
            patch: { name: 'Jane' },
            inversePatch: { name: 'John' },
            revertChangeId: null
          }
        ])
      );
    });

    const actions = await switch_branch_actions(mockVersion, 'feature');

    expect(actions.updates.size).toBe(1);
    const updateChange = actions.updates.get(USER_KEY);
    expect(updateChange?.patch).toEqual({ name: 'Jane' });
    expect(actions.inserts.size).toBe(0);
    expect(actions.deletes.size).toBe(0);
  });

  it('should handle DELETE changes when switching branches', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: null, parentId: 'main' }
    ]);

    let callCount = 0;
    mockChangeRepository.find.mockImplementation(options => {
      callCount++;
      if (callCount === 1) return Promise.resolve([{ id: 5, branchId: 'main' }]);
      if (callCount === 2) return Promise.resolve([{ id: 10, branchId: 'feature' }]);
      return Promise.resolve(
        ofBranch(options, [
          {
            id: 8,
            branchId: 'feature',
            type: 'DELETE',
            namespace: 'public',
            entity: 'User',
            entityId: 'user-1',
            patch: null,
            revertChangeId: null
          }
        ])
      );
    });

    const actions = await switch_branch_actions(mockVersion, 'feature');

    expect(actions.deletes.size).toBe(1);
    const deleteChange = actions.deletes.get(USER_KEY);
    expect(deleteChange).toBeDefined();
    expect(deleteChange?.patch).toBeNull();
    expect(actions.inserts.size).toBe(0);
    expect(actions.updates.size).toBe(0);
  });

  it('should handle inverse patch when switching backwards', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'feature', activated: true, fromChangeId: null, parentId: null },
      { id: 'main', activated: false, fromChangeId: null, parentId: null }
    ]);

    let callCount = 0;
    mockChangeRepository.find.mockImplementation(options => {
      callCount++;
      if (callCount === 1) return Promise.resolve([{ id: 10, branchId: 'feature' }]);
      if (callCount === 2) return Promise.resolve([{ id: 5, branchId: 'main' }]);
      return Promise.resolve(
        ofBranch(options, [
          {
            id: 8,
            branchId: 'feature',
            type: 'INSERT',
            namespace: 'public',
            entity: 'User',
            entityId: 'user-1',
            patch: { id: 'user-1', name: 'John' },
            inversePatch: null,
            revertChangeId: null
          }
        ])
      );
    });

    const actions = await switch_branch_actions(mockVersion, 'main');

    expect(actions.deletes.size).toBe(1);
    const deleteChange = actions.deletes.get(USER_KEY);
    expect(deleteChange).toBeDefined();
    expect(deleteChange?.inversePatch).toEqual({ id: 'user-1', name: 'John' });
  });

  it('should handle multiple changes in correct order', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: null, parentId: 'main' }
    ]);

    mockChangeRepository.find
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 15, branchId: 'feature' }])
      .mockResolvedValueOnce([
        {
          id: 5,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { id: 'user-1', name: 'John' },
          revertChangeId: null
        },
        {
          id: 10,
          branchId: 'feature',
          type: 'UPDATE',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { name: 'Jane' },
          inversePatch: { name: 'John' },
          revertChangeId: null
        },
        {
          id: 15,
          branchId: 'feature',
          type: 'DELETE',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: null,
          revertChangeId: null
        }
      ]);

    const actions = await switch_branch_actions(mockVersion, 'feature');

    // 分支上新建又删掉：起点和终点都没有这一行，一条也不写。
    expect(actions).toEqual(emptyActions());
  });

  it('should merge multiple UPDATE changes', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: null, parentId: 'main' }
    ]);

    mockChangeRepository.find
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 15, branchId: 'feature' }])
      .mockResolvedValueOnce([
        {
          id: 5,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { id: 'user-1', name: 'John', age: 20 },
          revertChangeId: null
        },
        {
          id: 10,
          branchId: 'feature',
          type: 'UPDATE',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { name: 'Jane' },
          inversePatch: { name: 'John' },
          revertChangeId: null
        },
        {
          id: 15,
          branchId: 'feature',
          type: 'UPDATE',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { age: 25 },
          inversePatch: { age: 20 },
          revertChangeId: null
        }
      ]);

    const actions = await switch_branch_actions(mockVersion, 'feature');

    // 多次更新应合并到 insert 中。
    expect(actions.inserts.size).toBe(1);
    const insertChange = actions.inserts.get(USER_KEY);
    expect(insertChange?.patch).toEqual({
      id: 'user-1',
      name: 'Jane',
      age: 25
    });
    // inversePatch 应该包含被更新字段的原始值（来自 INSERT 和 UPDATE 的 inversePatch）
    expect(insertChange?.inversePatch).toEqual({
      name: 'John',
      age: 20
    });
  });

  it('should handle inverse UPDATE with inversePatch', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'feature', activated: true, fromChangeId: null, parentId: null },
      { id: 'main', activated: false, fromChangeId: null, parentId: null }
    ]);

    mockChangeRepository.find
      .mockResolvedValueOnce([{ id: 10, branchId: 'feature' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 8,
          branchId: 'feature',
          type: 'UPDATE',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { name: 'Jane' },
          inversePatch: { name: 'John' },
          revertChangeId: null
        }
      ]);

    const actions = await switch_branch_actions(mockVersion, 'main');

    expect(actions.updates.size).toBe(1);
    const updateChange = actions.updates.get(USER_KEY);
    expect(updateChange?.patch).toEqual({ name: 'John' });
  });

  it('should handle inverse DELETE with inversePatch', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'feature', activated: true, fromChangeId: null, parentId: null },
      { id: 'main', activated: false, fromChangeId: null, parentId: null }
    ]);

    mockChangeRepository.find
      .mockResolvedValueOnce([{ id: 10, branchId: 'feature' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 8,
          branchId: 'feature',
          type: 'DELETE',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: null,
          inversePatch: { id: 'user-1', name: 'John' },
          revertChangeId: null
        }
      ]);

    const actions = await switch_branch_actions(mockVersion, 'main');

    expect(actions.inserts.size).toBe(1);
    const insertChange = actions.inserts.get(USER_KEY);
    expect(insertChange?.patch).toEqual({ id: 'user-1', name: 'John' });
    expect(insertChange?.inversePatch).toBeNull();
  });

  it('should handle branch with fromChangeId', async () => {
    mockBranchRepository.find.mockResolvedValue([
      { id: 'main', activated: true, fromChangeId: null, parentId: null },
      { id: 'feature', activated: false, fromChangeId: 5, parentId: 'main' }
    ]);

    let callCount = 0;
    mockChangeRepository.find.mockImplementation(() => {
      callCount++;
      if (callCount === 1) return Promise.resolve([{ id: 10, branchId: 'main' }]);
      if (callCount === 2) return Promise.resolve([{ id: 15, branchId: 'feature' }]);
      return Promise.resolve([
        {
          id: 12,
          branchId: 'feature',
          type: 'INSERT',
          namespace: 'public',
          entity: 'User',
          entityId: 'user-1',
          patch: { id: 'user-1', name: 'John' },
          revertChangeId: null
        }
      ]);
    });

    const actions = await switch_branch_actions(mockVersion, 'feature');

    expect(actions.inserts.size).toBe(1);
    const insertChange = actions.inserts.get(USER_KEY);
    expect(insertChange?.patch).toEqual({ id: 'user-1', name: 'John' });
    expect(insertChange?.inversePatch).toBeNull();
  });
});

/**
 * 逆向分支（undo / 回退切分支）的两条不变量。
 *
 * 正向分支已经守住这两条（浅拷贝 + 同时查 inserts/updates），逆向分支曾经漏掉：
 * changes 里的 patch / inversePatch 可能是 EntityManager 的缓存实例，
 * actions 一旦持有引用，后续 Object.assign 合并就会原地改写源数据。
 */
// 挂在可写检出位上的调用方（只读检出位的分支视图，US-314 B1.4）起点是那套表持有的分支，不是主检出位激活的那一条
describe('compute_switch_branch_actions 指定起点', () => {
  const main = { id: 'main', activated: true, fromChangeId: null, parentId: null };
  const held = { id: 'held', activated: false, fromChangeId: null, parentId: 'main' };
  const readersOf = (branches: object[]) => ({
    branchRepository: { find: vi.fn().mockResolvedValue(branches) },
    changeRepository: { find: vi.fn().mockResolvedValue([]) }
  });

  it('给了起点就从它出发，不按 activated 查', async () => {
    const readers = readersOf([main, held]);

    await expect(compute_switch_branch_actions(readers as never, 'main', 'held')).resolves.toEqual(emptyActions());
    expect(readers.branchRepository.find).toHaveBeenCalledTimes(1);
    expect(readers.branchRepository.find).toHaveBeenCalledWith({
      where: { combinator: 'and', rules: [] },
      limit: Number.MAX_SAFE_INTEGER
    });
  });

  it('起点与终点相同照样拒绝', async () => {
    await expect(compute_switch_branch_actions(readersOf([main, held]) as never, 'held', 'held')).rejects.toThrow(
      'Cannot switch to the same branch'
    );
  });

  it('起点不存在：抛错', async () => {
    await expect(compute_switch_branch_actions(readersOf([main]) as never, 'main', 'held')).rejects.toThrow(
      'Branch (held) not found'
    );
  });
});

describe('get_switch_version_actions（逆向分支）', () => {
  const change = (input: Partial<AiaoRxChange> & Pick<AiaoRxChange, 'id' | 'type'>): AiaoRxChange =>
    ({
      namespace: 'public',
      entity: 'User',
      entityId: 'user-1',
      branchId: 'feature',
      revertChangeId: null,
      patch: null,
      inversePatch: null,
      ...input
    }) as AiaoRxChange;

  it('不得持有源 change 的 patch / inversePatch 引用', () => {
    const insert = change({ id: 5, type: 'INSERT', patch: { id: 'user-1', name: 'John' } });
    const update = change({ id: 8, type: 'UPDATE', patch: { name: 'Jane' }, inversePatch: { name: 'John' } });
    const remove = change({ id: 10, type: 'DELETE', inversePatch: { id: 'user-1', name: 'Jane' } });

    const actions = get_switch_version_actions([insert, update, remove], false);

    // INSERT 的逆向落在 deletes，DELETE 的逆向落在 inserts
    expect(actions.deletes.get(USER_KEY)?.inversePatch).not.toBe(insert.patch);
    expect(actions.inserts.get(USER_KEY)?.patch).not.toBe(remove.inversePatch);
  });

  it('变更日志里的行都算记齐了级联：有远端编号的是本机记下后推送过的', () => {
    const local = change({ id: 8, type: 'UPDATE', patch: { name: 'Jane' }, inversePatch: { name: 'John' } });
    const pushed = change({ id: 9, type: 'UPDATE', remoteId: 3, patch: { age: 25 }, inversePatch: { age: 20 } });

    const mixed = get_switch_version_actions([local, pushed], true);
    expect(mixed.includesCascades).toBe(true);
    expect(get_switch_version_actions([pushed], false, mixed).includesCascades).toBe(true);
  });

  it('合并逆向 UPDATE 时不得原地改写源 change', () => {
    const older = change({ id: 8, type: 'UPDATE', patch: { name: 'Jane' }, inversePatch: { name: 'John' } });
    const newer = change({ id: 10, type: 'UPDATE', patch: { age: 25 }, inversePatch: { age: 20 } });

    get_switch_version_actions([older, newer], false);

    // 源 change 必须逐字保持原样，否则 AiaoRxChange 缓存实例被污染
    expect(newer.patch).toEqual({ age: 25 });
    expect(newer.inversePatch).toEqual({ age: 20 });
    expect(older.patch).toEqual({ name: 'Jane' });
    expect(older.inversePatch).toEqual({ name: 'John' });
  });

  it('逆向 UPDATE 命中已有 inserts 条目时应合并进去，而非同时落进 updates', () => {
    // 逆向按 id 降序处理：先 DELETE(10) → 撤销删除 = 重新插入；再 UPDATE(8) → 撤销更新
    // 同一实体只能有一个终态，落进两张表会让适配器先 INSERT 再 UPDATE，或直接冲突
    const update = change({ id: 8, type: 'UPDATE', patch: { name: 'Jane' }, inversePatch: { name: 'John' } });
    const remove = change({ id: 10, type: 'DELETE', inversePatch: { id: 'user-1', name: 'Jane' } });

    const actions = get_switch_version_actions([update, remove], false);

    expect(actions.updates.size).toBe(0);
    expect(actions.inserts.size).toBe(1);
    // 重新插入的行要带上被撤销的那次更新的原值
    expect(actions.inserts.get(USER_KEY)?.patch).toEqual({ id: 'user-1', name: 'John' });
  });

  it('逆向撤销「插入之后改过」的行：删除的 inversePatch 是起点（删除前）的整行，含最后一次修改的 updatedAt', () => {
    // 切走时这条 DELETE 事件的 inversePatch 就是「删除前的完整快照」（核心事件契约）；带着插入时的旧 updatedAt，
    // 活查询的陈旧事件守卫会把它当成迟到的删除丢掉，列表里留下已经不在库里的行
    const insert = change({
      id: 5,
      type: 'INSERT',
      patch: { id: 'user-1', name: 'John', age: 20, updatedAt: '2026-01-01T00:00:00.000Z' }
    });
    const rename = change({
      id: 8,
      type: 'UPDATE',
      patch: { name: 'Jane', updatedAt: '2026-01-01T00:00:01.000Z' },
      inversePatch: { name: 'John', updatedAt: '2026-01-01T00:00:00.000Z' }
    });
    const age = change({
      id: 10,
      type: 'UPDATE',
      patch: { age: 25, updatedAt: '2026-01-01T00:00:02.000Z' },
      inversePatch: { age: 20, updatedAt: '2026-01-01T00:00:01.000Z' }
    });

    const actions = get_switch_version_actions([insert, rename, age], false);

    expect(actions.updates.size).toBe(0);
    expect(actions.deletes.get(USER_KEY)?.inversePatch).toEqual({
      id: 'user-1',
      name: 'Jane',
      age: 25,
      updatedAt: '2026-01-01T00:00:02.000Z'
    });
  });

  it('逆向合并多次 UPDATE：patch 是终点（最早一次修改之前）的值，inversePatch 是起点（最后一次修改之后）的值', () => {
    const first = change({
      id: 8,
      type: 'UPDATE',
      patch: { name: 'Jane', updatedAt: '2026-01-01T00:00:01.000Z' },
      inversePatch: { name: 'John', updatedAt: '2026-01-01T00:00:00.000Z' }
    });
    const second = change({
      id: 10,
      type: 'UPDATE',
      patch: { name: 'Jim', updatedAt: '2026-01-01T00:00:02.000Z' },
      inversePatch: { name: 'Jane', updatedAt: '2026-01-01T00:00:01.000Z' }
    });

    const actions = get_switch_version_actions([first, second], false);

    expect(actions.updates.get(USER_KEY)).toEqual({
      patch: { name: 'John', updatedAt: '2026-01-01T00:00:00.000Z' },
      inversePatch: { name: 'Jim', updatedAt: '2026-01-01T00:00:02.000Z' }
    });
  });
});
