/**
 * @fileoverview VersionManager 对协作模块的编排契约
 *
 * US-025 阶段 D 之前这份文件还管着推拉同步的编排。同步搬进 `@aiao/rx-plugin-sync`
 * 之后那半边跟着走（见该包的 `SyncManager.orchestration.spec.ts`），这里只剩本包自己
 * 的三件事：生命周期、本地事件过滤、分支编排。
 */

import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  ENTITY_LOCAL_CREATE_EVENT,
  getEntityMetadata,
  WorktreeTableSet,
  type EntityType
} from '@aiao/rx';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ChangeInTableSet } from '../table-set-scope.js';
import { VersionManager } from '../VersionManager.js';
import { durabilityLost } from './fixtures/durability-lost.js';
import { Post, User } from './fixtures/test-entities.js';
import { createSwitchBranchStub, createTransactionExecutorStub } from './fixtures/transaction-executor-stub.js';

type DetachedOperation = () => Promise<unknown>;
type EventListener = (event: unknown) => void;

const doubles = vi.hoisted(() => ({
  history: {
    instances: [] as unknown[],
    constructed: vi.fn<(rx: unknown) => void>(),
    destroy: vi.fn<() => void>(),
    invalidateRedoStack: vi.fn<() => Promise<void>>(),
    isExecutingUndoRedo: vi.fn<() => boolean>(),
    resetSyncCleared: vi.fn<(changeIds: number[]) => void>(),
    clearUndoHistory: vi.fn<() => void>(),
    clearAllUndoHistory: vi.fn<() => void>(),
    resetPullableCount: vi.fn<() => void>(),
    clearRedoStack: vi.fn<() => void>(),
    refreshChildForks: vi.fn<() => void>(),
    setUndoBranch: vi.fn<(branchId: string) => void>(),
    syncing: vi.fn<(operation: DetachedOperation) => void>(),
    history: vi.fn<(options?: unknown) => unknown>(),
    pushableCount$: { kind: 'pushable' },
    pullableCount$: { kind: 'pullable' },
    /** 本实例的当前分支；`null` 表示还没解析出来 */
    currentUndoBranchId: null as string | null
  },
  detachedError: {
    isIgnorable: vi.fn<(error: unknown) => boolean>()
  },
  delegates: {
    compareBranches: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    createBranch: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    mergeBranch: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    previewMerge: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    removeBranch: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    getSwitchVersionActions: vi.fn<(...args: unknown[]) => unknown>(),
    switchBranchActions: vi.fn<(...args: unknown[]) => Promise<unknown>>()
  }
}));

vi.mock('../HistoryManager.js', () => ({
  HistoryManager: class HistoryManagerMock {
    readonly pushableCount$ = doubles.history.pushableCount$;
    readonly pullableCount$ = doubles.history.pullableCount$;

    get currentUndoBranchId(): string | null {
      return doubles.history.currentUndoBranchId;
    }

    constructor(rx: unknown) {
      doubles.history.instances.push(this);
      doubles.history.constructed(rx);
    }

    destroy(): void {
      doubles.history.destroy();
    }

    invalidateRedoStack(): Promise<void> {
      return doubles.history.invalidateRedoStack();
    }

    isExecutingUndoRedo(): boolean {
      return doubles.history.isExecutingUndoRedo();
    }

    canRestoreUndoDuringSync(): boolean {
      return false;
    }

    resetSyncCleared(changeIds: number[]): void {
      doubles.history.resetSyncCleared(changeIds);
    }

    clearUndoHistory(): void {
      doubles.history.clearUndoHistory();
    }

    clearAllUndoHistory(): void {
      doubles.history.clearAllUndoHistory();
    }

    resetPullableCount(): void {
      doubles.history.resetPullableCount();
    }

    clearRedoStack(): void {
      doubles.history.clearRedoStack();
    }

    refreshChildForks(): void {
      doubles.history.refreshChildForks();
    }

    setUndoBranch(branchId: string): void {
      doubles.history.setUndoBranch(branchId);
    }

    async syncing<T>(operation: () => Promise<T>): Promise<T> {
      doubles.history.syncing(operation);
      return operation();
    }

    history(options?: unknown): unknown {
      return doubles.history.history(options);
    }
  }
}));

vi.mock('../detached-event-error.js', () => ({
  isIgnorableDetachedVersionEventError: doubles.detachedError.isIgnorable
}));

vi.mock('../branch-compare.js', () => ({
  compare_branches: doubles.delegates.compareBranches,
  preview_merge: doubles.delegates.previewMerge
}));
vi.mock('../create-branch.js', () => ({ create_branch: doubles.delegates.createBranch }));
vi.mock('../merge-branch.js', () => ({ merge_branch: doubles.delegates.mergeBranch }));
vi.mock('../remove-branch.js', () => ({ remove_branch: doubles.delegates.removeBranch }));
vi.mock('../switch-branch-actions.js', () => ({
  get_switch_version_actions: doubles.delegates.getSwitchVersionActions,
  switch_branch_actions: doubles.delegates.switchBranchActions,
  // 切换事务里核对增量（switch-actions-freshness.ts）用的同一份计算；本文件各用例的增量都是空集，按空集作答
  compute_switch_branch_actions: async () => ({ inserts: new Map(), updates: new Map(), deletes: new Map() })
}));

type RepositoryStub = {
  find: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
};

type AdapterStub = {
  // 可调用签名是必须的：这一格要当仓库宿主交给 `createSwitchBranchStub`。
  getRepository: Mock<(EntityType: EntityType) => unknown>;
  switchBranch: ReturnType<typeof vi.fn>;
};

type Harness = {
  manager: VersionManager;
  rx: AiaoRx;
  addEventListener: ReturnType<typeof vi.fn<(type: string, listener: EventListener) => void>>;
  removeEventListener: ReturnType<typeof vi.fn<(type: string, listener: EventListener) => void>>;
  dispatchEvent: ReturnType<typeof vi.fn<(event: { type: string }) => boolean>>;
  localAdapter: AdapterStub;
  remoteAdapter: AdapterStub;
  localBranchRepository: RepositoryStub;
  localChangeRepository: RepositoryStub;
  remoteBranchRepository: RepositoryStub;
  remoteChangeRepository: RepositoryStub;
};

function createRepository(): RepositoryStub {
  return {
    find: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockImplementation(async (entity: unknown) => entity),
    update: vi.fn().mockImplementation(async (entity: unknown, patch: object) => Object.assign(entity as object, patch))
  };
}

function createHarness(): Harness {
  const addEventListener = vi.fn<(type: string, listener: EventListener) => void>();
  const removeEventListener = vi.fn<(type: string, listener: EventListener) => void>();
  const dispatchEvent = vi.fn<(event: { type: string }) => boolean>().mockReturnValue(true);
  const localBranchRepository = createRepository();
  const localChangeRepository = createRepository();
  const remoteBranchRepository = createRepository();
  const remoteChangeRepository = createRepository();
  const localGetRepository = vi
    .fn<(entity: unknown) => unknown>()
    .mockImplementation(entity => (entity === AiaoRxBranch ? localBranchRepository : localChangeRepository));
  const remoteGetRepository = vi
    .fn<(entity: unknown) => unknown>()
    .mockImplementation(entity => (entity === AiaoRxBranch ? remoteBranchRepository : remoteChangeRepository));
  // 假适配器也得守契约：真适配器在动第一行之前必须 await `options.prepare`
  // （见 rx-adapter.ts › SwitchBranchOptions.prepare），不调的话 switchBranch 会当场拒绝这次切换。
  const localAdapter = {
    getRepository: localGetRepository,
    switchBranch: vi.fn(createSwitchBranchStub({ getRepository: localGetRepository }))
  };
  const remoteAdapter = {
    getRepository: remoteGetRepository,
    switchBranch: vi.fn(createSwitchBranchStub({ getRepository: remoteGetRepository }))
  };
  const rx = {
    config: {
      entities: [],
      sync: {
        local: { adapter: 'local' },
        remote: { adapter: 'remote' }
      }
    },
    localAdapter$: of(localAdapter),
    remoteAdapter$: of(remoteAdapter),
    connected$: of(false),
    // 没换挂过的实例挂的是主表集（US-314 B1.4）
    worktreeTableSet: WorktreeTableSet.MAIN,
    worktreeTableSet$: of(WorktreeTableSet.MAIN),
    // 没有能力插件贡献：切换前的前置判定短路，编排顺序与今天一致。
    systemContributions: [],
    addEventListener,
    removeEventListener,
    dispatchEvent
  } as unknown as AiaoRx;
  const manager = new VersionManager(rx);

  return {
    manager,
    rx,
    addEventListener,
    removeEventListener,
    dispatchEvent,
    localAdapter,
    remoteAdapter,
    localBranchRepository,
    localChangeRepository,
    remoteBranchRepository,
    remoteChangeRepository
  };
}

function getLocalCreateListener(addEventListener: Harness['addEventListener']): EventListener {
  const registration = addEventListener.mock.calls.find(([type]) => type === ENTITY_LOCAL_CREATE_EVENT);
  if (!registration) {
    throw new Error('VersionManager did not register the local create listener');
  }
  return registration[1];
}

async function flushDetachedTask(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.resetAllMocks();
  doubles.history.instances.length = 0;
  doubles.history.currentUndoBranchId = null;
  doubles.history.invalidateRedoStack.mockResolvedValue(undefined);
  doubles.history.isExecutingUndoRedo.mockReturnValue(false);
  doubles.history.history.mockReturnValue({ type: 'database' });
  doubles.detachedError.isIgnorable.mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VersionManager 对协作模块的编排契约', () => {
  // 阶段 D 之后 `init()` 只登记本包自己的事件监听：远端事件那几条随同步插件走了。
  // 断言逐条列出注册与注销的配对，是因为「装了没拆」在真实环境里表现为换库之后
  // 旧实例还在收事件，而它不会让任何一条现有用例变红。
  it('initializes listeners and releases every lifecycle resource on destroy', () => {
    const harness = createHarness();

    harness.manager.init();

    expect(doubles.history.constructed).toHaveBeenCalledWith(harness.rx);
    expect(harness.addEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_CREATE_EVENT, expect.any(Function));

    const localListener = getLocalCreateListener(harness.addEventListener);
    const registeredTypes = harness.addEventListener.mock.calls.map(([type]) => type);
    harness.manager.destroy();

    expect(doubles.history.destroy).toHaveBeenCalledOnce();
    expect(harness.removeEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_CREATE_EVENT, localListener);
    expect(harness.removeEventListener.mock.calls.map(([type]) => type)).toEqual(registeredTypes);
  });

  // 同步桥是两包之间唯一的耦合面，而 `pushInFlight` 必须与 undo 侧读的是同一个实例
  // —— 桥上换成另一个登记处，push 认领的区间 undo 就永远读不到。
  it('exposes a sync bridge that shares the push-in-flight registry', () => {
    const { manager } = createHarness();

    expect(manager.syncBridge.pushInFlight).toBe(manager.pushInFlight);
  });

  it('resets session state and exposes HistoryManager count streams', () => {
    const { manager } = createHarness();

    expect(manager.pushableCount$).toBe(doubles.history.pushableCount$);
    expect(manager.pullableCount$).toBe(doubles.history.pullableCount$);
    expect(manager.history()).toEqual({ type: 'database' });
    expect(doubles.history.history).toHaveBeenCalledWith(undefined);

    manager.resetSessionState();

    // RXD-026：session 重置作废的是整个连接的历史，不只是当前分支
    expect(doubles.history.clearAllUndoHistory).toHaveBeenCalledOnce();
    expect(doubles.history.clearUndoHistory).not.toHaveBeenCalled();
    expect(doubles.history.resetPullableCount).toHaveBeenCalledOnce();
  });

  it('filters local events and forwards only numeric AiaoRxChange ids', async () => {
    const { manager, addEventListener } = createHarness();
    manager.init();
    const listener = getLocalCreateListener(addEventListener);

    listener({
      entities: [
        { namespace: 'rx', entity: 'AiaoRxChange', id: 41 },
        { namespace: 'rx', entity: 'AiaoRxChange', id: 'not-numeric' },
        { namespace: 'public', entity: 'Todo', id: 42 }
      ]
    });
    listener({});
    listener({ entities: [{ namespace: 'public', entity: 'Todo', id: 43 }] });
    await flushDetachedTask();

    expect(doubles.history.invalidateRedoStack).toHaveBeenCalledOnce();
    expect(doubles.history.resetSyncCleared).toHaveBeenCalledWith([41]);

    doubles.history.isExecutingUndoRedo.mockReturnValue(true);
    listener({ entities: [{ namespace: 'rx', entity: 'AiaoRxChange', id: 44 }] });

    expect(doubles.history.invalidateRedoStack).toHaveBeenCalledOnce();
    expect(doubles.history.resetSyncCleared).toHaveBeenCalledOnce();
  });

  it('推送被拒、退回远端的那一步不算用户的改动：不让清掉的撤销重新可用，重做栈照样作废', async () => {
    const { manager, addEventListener } = createHarness();
    manager.init();
    const listener = getLocalCreateListener(addEventListener);
    const putBack = { namespace: 'rx', entity: 'AiaoRxChange', id: 51, patch: { branchId: 'main', remoteId: 0 } };
    const edited = { namespace: 'rx', entity: 'AiaoRxChange', id: 52, patch: { branchId: 'main', remoteId: null } };

    listener({ entities: [putBack] });
    await flushDetachedTask();

    expect(doubles.history.invalidateRedoStack).toHaveBeenCalledOnce();
    expect(doubles.history.resetSyncCleared).not.toHaveBeenCalled();

    listener({ entities: [putBack, edited] });

    expect(doubles.history.invalidateRedoStack).toHaveBeenCalledTimes(2);
    expect(doubles.history.resetSyncCleared).toHaveBeenCalledExactlyOnceWith([52]);
  });

  // 变更元事件的 patch 是整行变更（两个后端都这么派），`branchId` 就在里面。一笔写只作废它所在分支的 redo 栈、
  // 只恢复那条分支的 undo 会话（US-314 B1.4）：实例刚从可写检出位挂回主检出位时，检出位上那几笔写的通知可能迟到。
  it('只认记在本实例当前分支上的变更', async () => {
    const { manager, addEventListener } = createHarness();
    doubles.history.currentUndoBranchId = 'main';
    manager.init();
    const listener = getLocalCreateListener(addEventListener);

    listener({
      entities: [{ namespace: 'rx', entity: 'AiaoRxChange', id: 51, patch: { id: 51, branchId: 'feature' } }]
    });
    await flushDetachedTask();

    expect(doubles.history.invalidateRedoStack).not.toHaveBeenCalled();
    expect(doubles.history.resetSyncCleared).not.toHaveBeenCalled();

    listener({
      entities: [
        { namespace: 'rx', entity: 'AiaoRxChange', id: 52, patch: { id: 52, branchId: 'feature' } },
        { namespace: 'rx', entity: 'AiaoRxChange', id: 53, patch: { id: 53, branchId: 'main' } }
      ]
    });
    await flushDetachedTask();

    expect(doubles.history.invalidateRedoStack).toHaveBeenCalledOnce();
    expect(doubles.history.resetSyncCleared).toHaveBeenCalledWith([53]);
  });

  // 当前分支还没解析出来时无从比对，照旧按本分支的写处理 —— 与按分支过滤之前逐字相同
  it('当前分支还没解析出来时照旧处理', async () => {
    const { manager, addEventListener } = createHarness();
    manager.init();
    const listener = getLocalCreateListener(addEventListener);

    listener({
      entities: [{ namespace: 'rx', entity: 'AiaoRxChange', id: 61, patch: { id: 61, branchId: 'feature' } }]
    });
    await flushDetachedTask();

    expect(doubles.history.invalidateRedoStack).toHaveBeenCalledOnce();
    expect(doubles.history.resetSyncCleared).toHaveBeenCalledWith([61]);
  });

  it('logs detached failures but ignores shutdown failures', async () => {
    const { manager, addEventListener } = createHarness();
    const shutdownError = new Error('adapter closed');
    const realError = new Error('storage failed');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    doubles.history.invalidateRedoStack.mockRejectedValueOnce(shutdownError).mockRejectedValueOnce(realError);
    doubles.detachedError.isIgnorable.mockImplementation(error => error === shutdownError);
    manager.init();
    const listener = getLocalCreateListener(addEventListener);

    listener({ entities: [{ namespace: 'rx', entity: 'AiaoRxChange', id: 1 }] });
    listener({ entities: [{ namespace: 'rx', entity: 'AiaoRxChange', id: 2 }] });
    await flushDetachedTask();

    expect(doubles.detachedError.isIgnorable).toHaveBeenCalledWith(shutdownError);
    expect(doubles.detachedError.isIgnorable).toHaveBeenCalledWith(realError);
    expect(errorSpy).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalledWith('[VersionManager] invalidateRedoStack failed:', realError);
  });

  it('delegates branch operations with exact arguments', async () => {
    const harness = createHarness();
    const branch = { id: 'feature' };
    doubles.delegates.createBranch.mockResolvedValue(branch);
    doubles.delegates.removeBranch.mockResolvedValue(undefined);

    await expect(harness.manager.createBranch('feature', 17)).resolves.toBe(branch);
    await expect(harness.manager.removeBranch('obsolete')).resolves.toBeUndefined();

    expect(doubles.delegates.createBranch).toHaveBeenCalledWith(harness.manager, 'feature', 17);
    expect(doubles.delegates.removeBranch).toHaveBeenCalledWith(harness.manager, 'obsolete');
    // 建、删分支之后各补一次分叉点重查：删分支派不出删除事件，撤销 / 重做的视图靠它跟上（US-315）
    expect(doubles.history.refreshChildForks).toHaveBeenCalledTimes(2);
  });

  it('建、删分支已提交、只是没落盘：照样重查分叉点', async () => {
    const harness = createHarness();
    const lost = durabilityLost();
    doubles.delegates.createBranch.mockRejectedValueOnce(lost);
    doubles.delegates.removeBranch.mockRejectedValueOnce(lost);

    await expect(harness.manager.createBranch('feature')).rejects.toBe(lost);
    await expect(harness.manager.removeBranch('obsolete')).rejects.toBe(lost);

    expect(doubles.history.refreshChildForks).toHaveBeenCalledTimes(2);
  });

  it('does not refresh child forks when the branch operation fails', async () => {
    const harness = createHarness();
    doubles.delegates.removeBranch.mockRejectedValueOnce(new Error('has child branches'));

    await expect(harness.manager.removeBranch('parent')).rejects.toThrow('has child branches');

    expect(doubles.history.refreshChildForks).not.toHaveBeenCalled();
  });

  it('returns local and remote system repositories from their adapter streams', async () => {
    const harness = createHarness();

    await expect(harness.manager.getLocalRepositories()).resolves.toEqual({
      branchRepository: harness.localBranchRepository,
      changeRepository: harness.localChangeRepository,
      adapter: harness.localAdapter
    });
    await expect(harness.manager.getRemoteRepositories()).resolves.toEqual({
      branchRepository: harness.remoteBranchRepository,
      changeRepository: harness.remoteChangeRepository,
      adapter: harness.remoteAdapter
    });

    expect(harness.localAdapter.getRepository).toHaveBeenNthCalledWith(1, AiaoRxBranch);
    expect(harness.localAdapter.getRepository).toHaveBeenNthCalledWith(2, AiaoRxChange);
    expect(harness.remoteAdapter.getRepository).toHaveBeenNthCalledWith(1, AiaoRxBranch);
    expect(harness.remoteAdapter.getRepository).toHaveBeenNthCalledWith(2, AiaoRxChange);
  });

  it('switches branches through production orchestration and rolls back failures', async () => {
    const harness = createHarness();
    const currentBranch = Object.assign(Object.create(AiaoRxBranch.prototype) as InstanceType<typeof AiaoRxBranch>, {
      id: 'main',
      activated: true
    });
    const actions = { inserts: new Map(), updates: new Map(), deletes: new Map() };
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue(currentBranch);
    harness.localBranchRepository.find.mockResolvedValue([currentBranch]);
    doubles.delegates.switchBranchActions.mockResolvedValue(actions);

    await harness.manager.switchBranch('feature');

    // 主检出位上不传起点（缺省就是激活的那一条，US-314 B2.2）；主表集上只留成员是原样返回，`actions` 还是同一个对象
    expect(doubles.delegates.switchBranchActions).toHaveBeenCalledWith(harness.manager, 'feature', undefined);
    expect(harness.localAdapter.switchBranch).toHaveBeenCalledWith({
      branchId: 'feature',
      actions,
      // 前置校验以回调形式搭在这次切换的事务上；本用例只验它确实被交了出去，
      // 回调里跑什么由 VersionManager.spec.ts 的「前置校验跑在切换事务内部」那组验。
      prepare: expect.any(Function)
    });
    expect(doubles.history.clearRedoStack).toHaveBeenCalledOnce();
    // RXD-026：undo session 按分支存放，切分支必须在这里同步把视图带过去
    expect(doubles.history.setUndoBranch).toHaveBeenCalledWith('feature');
    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'SWITCH_BRANCH_BEGIN',
      'SWITCH_BRANCH_COMMIT'
    ]);

    const failure = new Error('switch failed');
    harness.localAdapter.switchBranch.mockRejectedValueOnce(failure);

    await expect(harness.manager.switchBranch('broken')).rejects.toBe(failure);
    expect(harness.dispatchEvent.mock.calls.at(-1)?.[0].type).toBe('SWITCH_BRANCH_ROLLBACK');

    // 适配器 switchBranch 已成功（内部事务已提交）之后的收尾动作失败时，
    // 不得再发 Rollback —— 分支确实切过去了，发回滚是假信号
    harness.dispatchEvent.mockClear();
    harness.localAdapter.switchBranch.mockImplementationOnce(
      createSwitchBranchStub({ getRepository: harness.localAdapter.getRepository })
    );
    doubles.history.clearRedoStack.mockImplementationOnce(() => {
      throw new Error('clearRedoStack failed');
    });

    await expect(harness.manager.switchBranch('committed-then-boom')).rejects.toThrow('clearRedoStack failed');
    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.type)).not.toContain('SWITCH_BRANCH_ROLLBACK');
  });

  it('切换已提交、只是没落盘：照常记账并派 COMMIT，错误原样交给调用方', async () => {
    const harness = createHarness();
    const currentBranch = { id: 'main' } as AiaoRxBranch;
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue(currentBranch);
    harness.localBranchRepository.find.mockResolvedValue([currentBranch]);
    doubles.delegates.switchBranchActions.mockResolvedValue({
      inserts: new Map(),
      updates: new Map(),
      deletes: new Map()
    });
    const lost = durabilityLost();
    harness.localAdapter.switchBranch.mockRejectedValueOnce(lost);

    await expect(harness.manager.switchBranch('feature')).rejects.toBe(lost);

    expect(doubles.history.clearRedoStack).toHaveBeenCalledOnce();
    expect(doubles.history.setUndoBranch).toHaveBeenCalledWith('feature');
    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'SWITCH_BRANCH_BEGIN',
      'SWITCH_BRANCH_COMMIT'
    ]);
  });

  it('切换开始之前的读报没落盘：分支没切，仍派 ROLLBACK', async () => {
    const harness = createHarness();
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue({ id: 'main' } as AiaoRxBranch);
    const lost = durabilityLost();
    doubles.delegates.switchBranchActions.mockRejectedValueOnce(lost);

    await expect(harness.manager.switchBranch('feature')).rejects.toBe(lost);

    expect(doubles.history.setUndoBranch).not.toHaveBeenCalled();
    expect(harness.dispatchEvent.mock.calls.at(-1)?.[0].type).toBe('SWITCH_BRANCH_ROLLBACK');
  });

  it.each(['tableSet', 'branch'] as const)('计算增量期间 %s 改变时，拒绝旧计划', async changed => {
    const harness = createHarness();
    const currentBranch = { id: 'main' } as AiaoRxBranch;
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue(currentBranch);
    harness.localBranchRepository.find.mockResolvedValue([currentBranch]);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    doubles.delegates.switchBranchActions.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { inserts: new Map(), updates: new Map(), deletes: new Map() };
    });
    const switching = harness.manager.switchBranch('target');
    await entered.promise;
    const tableSet = changed === 'tableSet' ? WorktreeTableSet.of('wt_planned', []) : WorktreeTableSet.MAIN;
    Object.assign(harness.rx, { worktreeTableSet: tableSet });
    if (changed === 'branch') harness.localBranchRepository.find.mockResolvedValue([{ id: 'other' }]);
    let applied = false;
    harness.localAdapter.switchBranch.mockImplementationOnce(async ({ prepare }) => {
      const executor = createTransactionExecutorStub({ getRepository: harness.localAdapter.getRepository });
      Object.assign(executor, { tableSet });
      await prepare({ executor, targetBranchId: 'target' });
      applied = true;
    });
    release.resolve();

    await expect(switching).rejects.toThrow(changed === 'tableSet' ? '表集已改变' : '当前分支已改变');
    expect(applied).toBe(false);
    expect(doubles.history.setUndoBranch).not.toHaveBeenCalled();
    expect(harness.dispatchEvent.mock.calls.at(-1)?.[0].type).toBe('SWITCH_BRANCH_ROLLBACK');
  });

  it('skips switching when the requested branch is already active', async () => {
    const harness = createHarness();
    const currentBranch = Object.assign(Object.create(AiaoRxBranch.prototype) as InstanceType<typeof AiaoRxBranch>, {
      id: 'main',
      activated: true
    });
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue(currentBranch);

    await harness.manager.switchBranch('main');

    expect(doubles.delegates.switchBranchActions).not.toHaveBeenCalled();
    expect(harness.localAdapter.switchBranch).not.toHaveBeenCalled();
    expect(harness.dispatchEvent).not.toHaveBeenCalled();
  });

  it('commits merge results, preserves history for no-op merges, and rolls back errors', async () => {
    const harness = createHarness();
    const currentBranch = Object.assign(Object.create(AiaoRxBranch.prototype) as InstanceType<typeof AiaoRxBranch>, {
      id: 'main',
      activated: true
    });
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue(currentBranch);
    const merged = { merged: 2 };
    doubles.delegates.mergeBranch.mockResolvedValueOnce(merged).mockResolvedValueOnce({ merged: 0 });

    await expect(harness.manager.mergeBranch('feature', { strategy: 'squash' })).resolves.toBe(merged);
    await harness.manager.mergeBranch('empty');

    // 第五个参数是挂着那套表的成员判定（US-314 B2.1）：主表集什么都管
    expect(doubles.delegates.mergeBranch).toHaveBeenNthCalledWith(
      1,
      harness.manager,
      'feature',
      'main',
      { strategy: 'squash' },
      expect.any(Function),
      expect.any(Function)
    );
    const inTableSet = doubles.delegates.mergeBranch.mock.calls[0][4] as (namespace: string, entity: string) => boolean;
    expect(inTableSet('public', 'AnyEntity')).toBe(true);
    expect(doubles.history.clearUndoHistory).toHaveBeenCalledOnce();
    // 合并可能删了源分支：两次合并各补一次分叉点重查
    expect(doubles.history.refreshChildForks).toHaveBeenCalledTimes(2);
    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'MERGE_BRANCH_BEGIN',
      'MERGE_BRANCH_COMMIT',
      'MERGE_BRANCH_BEGIN',
      'MERGE_BRANCH_COMMIT'
    ]);

    const failure = new Error('merge failed');
    doubles.delegates.mergeBranch.mockRejectedValueOnce(failure);

    await expect(harness.manager.mergeBranch('broken')).rejects.toBe(failure);

    const failureTypes = harness.dispatchEvent.mock.calls.slice(-1).map(([event]) => event.type);
    expect(failureTypes).toContain('MERGE_BRANCH_FAILED');
  });

  it('合并已提交、只是没落盘：照常清空历史并派 COMMIT，错误原样交给调用方', async () => {
    const harness = createHarness();
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue({ id: 'main' } as AiaoRxBranch);
    const lost = durabilityLost();
    doubles.delegates.mergeBranch.mockImplementationOnce(async (...args) => {
      (args[5] as () => void)();
      throw lost;
    });

    await expect(harness.manager.mergeBranch('feature')).rejects.toBe(lost);

    expect(doubles.history.clearUndoHistory).toHaveBeenCalledOnce();
    expect(doubles.history.refreshChildForks).toHaveBeenCalledOnce();
    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'MERGE_BRANCH_BEGIN',
      'MERGE_BRANCH_COMMIT'
    ]);
  });

  it.each([
    ['合并成功', false],
    ['合并没落盘', true]
  ] as const)('%s，COMMIT 的监听器抛错：不再补派 FAILED', async (_title, isLost) => {
    const harness = createHarness();
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue({ id: 'main' } as AiaoRxBranch);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lost = durabilityLost();
    const listenerError = new Error('listener failed');
    doubles.delegates.mergeBranch.mockImplementationOnce(async (...args) => {
      (args[5] as () => void)();
      if (isLost) throw lost;
      return { merged: 1 };
    });
    harness.dispatchEvent.mockImplementation(event => {
      if (event.type === 'MERGE_BRANCH_COMMIT') throw listenerError;
      return true;
    });

    await expect(harness.manager.mergeBranch('feature')).rejects.toBe(isLost ? lost : listenerError);

    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'MERGE_BRANCH_BEGIN',
      'MERGE_BRANCH_COMMIT'
    ]);
  });

  it('合并写入之前的读报没落盘：什么也没合，仍派 FAILED', async () => {
    const harness = createHarness();
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue({ id: 'main' } as AiaoRxBranch);
    const lost = durabilityLost();
    doubles.delegates.mergeBranch.mockRejectedValueOnce(lost);

    await expect(harness.manager.mergeBranch('feature')).rejects.toBe(lost);

    expect(doubles.history.clearUndoHistory).not.toHaveBeenCalled();
    expect(harness.dispatchEvent.mock.calls.at(-1)?.[0].type).toBe('MERGE_BRANCH_FAILED');
  });

  it('rejects merge when the active branch lookup yields no branch', async () => {
    const { manager } = createHarness();
    vi.spyOn(manager, 'getCurrentBranch').mockImplementation(
      async () => undefined as unknown as InstanceType<typeof AiaoRxBranch>
    );

    await expect(manager.mergeBranch('feature')).rejects.toThrow('No active branch found');
    expect(doubles.delegates.mergeBranch).not.toHaveBeenCalled();
  });

  it('compares and previews over the local repositories, with no events and no history reset', async () => {
    const harness = createHarness();
    const currentBranch = Object.assign(Object.create(AiaoRxBranch.prototype) as InstanceType<typeof AiaoRxBranch>, {
      id: 'main',
      activated: true
    });
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue(currentBranch);
    const comparison = { fromBranchId: 'main', toBranchId: 'feature', entries: [] };
    const preview = { sourceBranchId: 'feature', targetBranchId: 'main', strategy: 'normal', merged: 0, entries: [] };
    doubles.delegates.compareBranches.mockResolvedValueOnce(comparison);
    doubles.delegates.previewMerge.mockResolvedValueOnce(preview);

    await expect(harness.manager.compareBranches('main', 'feature')).resolves.toBe(comparison);
    await expect(harness.manager.previewMerge('feature', { strategy: 'normal' })).resolves.toBe(preview);

    // 预览的目标取当前 active 分支，与 mergeBranch 同一个口径。
    const readers = expect.objectContaining({
      branchRepository: harness.localBranchRepository,
      changeRepository: harness.localChangeRepository
    });
    expect(doubles.delegates.compareBranches).toHaveBeenCalledWith(readers, 'main', 'feature', expect.any(Function));
    expect(doubles.delegates.previewMerge).toHaveBeenCalledWith(
      readers,
      'feature',
      'main',
      { strategy: 'normal' },
      expect.any(Function)
    );
    // 对比的最后一个参数是挂着那套表的成员判定（US-314 B2.1），与预览、合并同一份：主表集什么都管
    const inTableSet = doubles.delegates.compareBranches.mock.calls[0][3] as ChangeInTableSet;
    expect(inTableSet('public', 'AnyEntity')).toBe(true);
    expect(harness.dispatchEvent).not.toHaveBeenCalled();
    expect(doubles.history.clearUndoHistory).not.toHaveBeenCalled();
  });

  // 挂在可写检出位上切分支只动这套表的成员（US-314 B2.1）：对比照列表集外的实体，就与切过去读到的对不上
  it('挂在可写检出位上：对比与预览交出去的判定都只对这套表的成员为真', async () => {
    const harness = createHarness();
    const member = getEntityMetadata(User);
    // Post 记日志、不是这套影子表的成员，与 QueryCache 同步的实体同一种处境
    const outside = getEntityMetadata(Post);
    Object.assign(harness.rx, {
      worktreeTableSet: WorktreeTableSet.of('wt_compare', [User]),
      schemaManager: {
        getEntityMetadata: (entity: string, namespace: string) =>
          [member, outside].find(metadata => metadata.name === entity && metadata.namespace === namespace)
      }
    });
    vi.spyOn(harness.manager, 'getCurrentBranch').mockResolvedValue({ id: 'held' } as AiaoRxBranch);

    await harness.manager.compareBranches('main', 'feature');
    await harness.manager.previewMerge('feature');

    expect(doubles.delegates.compareBranches).toHaveBeenCalledWith(
      expect.anything(),
      'main',
      'feature',
      expect.any(Function)
    );
    const scopes = [
      doubles.delegates.compareBranches.mock.calls[0][3],
      doubles.delegates.previewMerge.mock.calls[0][4]
    ] as ChangeInTableSet[];
    for (const inTableSet of scopes) {
      expect(inTableSet(member.namespace, member.name)).toBe(true);
      expect(inTableSet(outside.namespace, outside.name)).toBe(false);
    }
  });

  it('rejects preview when the active branch lookup yields no branch', async () => {
    const { manager } = createHarness();
    vi.spyOn(manager, 'getCurrentBranch').mockImplementation(
      async () => undefined as unknown as InstanceType<typeof AiaoRxBranch>
    );

    await expect(manager.previewMerge('feature')).rejects.toThrow('No active branch found');
    expect(doubles.delegates.previewMerge).not.toHaveBeenCalled();
  });
});
