/**
 * @fileoverview SyncManager 对协作模块的编排契约
 *
 * US-025 阶段 D 之前这些用例住在 `@aiao/rx-plugin-history` 的
 * `VersionManager.orchestration.spec.ts` 里。推拉同步搬进本包之后它们跟着走，
 * 唯一的实质改动是历史侧的替身：管理器整体换成了那张窄接口
 * （{@link SyncHistoryBridge}），于是「这次算不算完整同步」的判定不再在本包断言 ——
 * 它由桥自己用 `isCompletePull` 算，归历史包的 `pullable-count.spec.ts` 守。
 * 本包要守的是**传过去的是不是原件**：选项与结果原样交出，两边的口径才不会漂。
 */

import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  AiaoRxPartialSyncError,
  type PullResult,
  WorktreeTableSet
} from '@aiao/rx';
import { NEVER, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncManager } from '../SyncManager.js';

type SubscriptionStub = { unsubscribe: () => void };

type ListenerSetup = {
  subscriptions: SubscriptionStub[];
  removers: Array<() => void>;
};

const doubles = vi.hoisted(() => ({
  syncListeners: {
    setup: vi.fn<(manager: unknown) => ListenerSetup>()
  },
  delegates: {
    bulkSync: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    checkRepositoryUpdates: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    cleanupExpired: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    getAllRepositorySyncStatus: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    getRepositorySyncStatus: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    pullRepository: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    pull: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    pushRepository: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    push: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    syncBranches: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    syncRepository: vi.fn<(...args: unknown[]) => Promise<unknown>>()
  },
  remoteBackend: {
    bindScopedIdentity: vi.fn<(manager: unknown) => Promise<void>>(),
    bind: vi.fn<(manager: unknown) => Promise<string>>(),
    bound: vi.fn<(manager: unknown) => Promise<string | undefined>>(),
    rebind: vi.fn<(manager: unknown) => Promise<unknown>>()
  }
}));

vi.mock('../sync-listeners.js', () => ({ setupSyncListeners: doubles.syncListeners.setup }));
vi.mock('../bulk-sync.js', () => ({ bulkSync: doubles.delegates.bulkSync }));
vi.mock('../check-repository-updates.js', () => ({
  checkRepositoryUpdates: doubles.delegates.checkRepositoryUpdates
}));
vi.mock('../cleanup-expired.js', () => ({ cleanupExpired: doubles.delegates.cleanupExpired }));
vi.mock('../get-all-repository-sync-status.js', () => ({
  getAllRepositorySyncStatus: doubles.delegates.getAllRepositorySyncStatus
}));
vi.mock('../get-repository-sync-status.js', () => ({
  getRepositorySyncStatus: doubles.delegates.getRepositorySyncStatus
}));
vi.mock('../pull-repository.js', () => ({ pullRepository: doubles.delegates.pullRepository }));
vi.mock('../pull.js', () => ({ pull: doubles.delegates.pull }));
vi.mock('../push-repository.js', () => ({ pushRepository: doubles.delegates.pushRepository }));
vi.mock('../push.js', () => ({ push: doubles.delegates.push }));
vi.mock('../sync-branches.js', () => ({ syncBranches: doubles.delegates.syncBranches }));
vi.mock('../sync-repository.js', () => ({ syncRepository: doubles.delegates.syncRepository }));
vi.mock('../remote-backend.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../remote-backend.js')>()),
  bindScopedIdentity: doubles.remoteBackend.bindScopedIdentity,
  bindRemoteBackend: doubles.remoteBackend.bind,
  boundRemoteBackend: doubles.remoteBackend.bound,
  rebindRemoteBackend: doubles.remoteBackend.rebind
}));

type RepositoryStub = {
  find: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
};

type AdapterStub = {
  getRepository: ReturnType<typeof vi.fn>;
};

/**
 * 历史桥的替身。
 *
 * @remarks
 * 只有八个成员，逐个手搭而不是 `as unknown as`：接口一旦加成员，这里立刻编译失败，
 * 而那正是两个包之间唯一的耦合面，漏一个都该被拦下来。
 *
 * `syncing` 透传而不是吞掉：同步 guard 的语义是「包住它跑」，替身把回调丢掉的话，
 * 下面每一条 `expect(delegates.pull).toHaveBeenCalledWith(...)` 都会变成空断言。
 */
const createBridge = () => {
  const clearUndoHistory = vi.fn<() => void>();
  return {
    pushInFlight: { kind: 'push-in-flight' },
    syncing: vi.fn(<T>(operation: () => Promise<T>) => operation()),
    clearUndoHistory,
    captureUndoHistory: vi.fn<(branchId: string) => () => void>(() => clearUndoHistory),
    beginPullableSettlement: vi.fn<() => number>(() => 7),
    settlePull: vi.fn<(token: number, options: unknown, result: unknown) => void>(),
    settleAbortedPull: vi.fn<(token: number, pulled: number) => void>(),
    reconcilePullableCount: vi.fn<(token: number, count: number) => boolean>(() => true),
    incrementPullableCount: vi.fn<(count: number) => void>()
  };
};

type Bridge = ReturnType<typeof createBridge>;

type Harness = {
  manager: SyncManager;
  rx: AiaoRx;
  history: Bridge;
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

function createHarness(entities: unknown[] = []): Harness {
  const localBranchRepository = createRepository();
  localBranchRepository.find.mockResolvedValue([{ id: 'main', activated: true }]);
  const localChangeRepository = createRepository();
  const remoteBranchRepository = createRepository();
  const remoteChangeRepository = createRepository();
  const localAdapter = {
    getRepository: vi
      .fn<(entity: unknown) => unknown>()
      .mockImplementation(entity => (entity === AiaoRxBranch ? localBranchRepository : localChangeRepository))
  };
  const remoteAdapter = {
    getRepository: vi
      .fn<(entity: unknown) => unknown>()
      .mockImplementation(entity => (entity === AiaoRxBranch ? remoteBranchRepository : remoteChangeRepository))
  };
  const rx = {
    config: {
      entities,
      sync: {
        local: { adapter: 'local' },
        remote: { adapter: 'remote' }
      }
    },
    localAdapter$: of(localAdapter),
    // 没换挂过的实例挂的是主表集，当前分支按它读（US-314 B1.4）
    worktreeTableSet: WorktreeTableSet.MAIN,
    remoteAdapter$: of(remoteAdapter),
    connected$: of(false),
    // 授权快照（US-029）：入口进门按远端刷新一次
    grants: { refresh: vi.fn<() => Promise<void>>() },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  } as unknown as AiaoRx;
  const history = createBridge();
  const manager = new SyncManager(rx, history as unknown as SyncManager['history']);

  return {
    manager,
    rx,
    history,
    localAdapter,
    remoteAdapter,
    localBranchRepository,
    localChangeRepository,
    remoteBranchRepository,
    remoteChangeRepository
  };
}

function createPullResult(pulled: number) {
  return {
    pulled,
    pulledRecords: pulled,
    compacted: 0,
    applied: pulled,
    hasMore: false,
    conflictsResolved: 0,
    conflictsDeferred: 0,
    persistedProgress: pulled > 0,
    historyInvalidated: pulled > 0,
    failures: []
  };
}

function createPushResult(pushed: number) {
  return {
    pushed,
    failed: 0,
    compacted: 0,
    originalCount: pushed
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  doubles.syncListeners.setup.mockReturnValue({ subscriptions: [], removers: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SyncManager 对协作模块的编排契约', () => {
  it('initializes listeners and releases every lifecycle resource on destroy', () => {
    const harness = createHarness();
    const removeCreate = vi.fn();
    const removeUpdate = vi.fn();
    const unsubscribeResume = vi.fn();
    const unsubscribeStatus = vi.fn();
    doubles.syncListeners.setup.mockReturnValue({
      subscriptions: [{ unsubscribe: unsubscribeResume }, { unsubscribe: unsubscribeStatus }],
      removers: [removeCreate, removeUpdate]
    });

    harness.manager.init();

    expect(doubles.syncListeners.setup).toHaveBeenCalledWith(harness.manager);

    harness.manager.destroy();

    expect(removeCreate).toHaveBeenCalledOnce();
    expect(removeUpdate).toHaveBeenCalledOnce();
    expect(unsubscribeResume).toHaveBeenCalledOnce();
    expect(unsubscribeStatus).toHaveBeenCalledOnce();
  });

  // 断连或销毁实例时插件拆掉管理器。之后还在等适配器的在途操作（响应晚到的拉取）不能悬着：
  // 这个管理器不会再有属于它的连接
  it('destroy 之后，还在等适配器的在途操作与之后的调用都以 AiaoRxError 结束', async () => {
    const harness = createHarness();
    Object.assign(harness.rx, { localAdapter$: NEVER, remoteAdapter$: NEVER });

    const waitingLocal = harness.manager.getLocalRepositories();
    const waitingRemote = harness.manager.getRemoteRepositories();
    harness.manager.destroy();

    await expect(waitingLocal).rejects.toBeInstanceOf(AiaoRxError);
    await expect(waitingRemote).rejects.toBeInstanceOf(AiaoRxError);
    await expect(harness.manager.getRemoteRepositories()).rejects.toBeInstanceOf(AiaoRxError);
  });

  // US-035 AC#7：等远端响应时实例被销毁，响应回来后先碰到的是已断开的本机库，报的是适配器自己的错误
  it('在途的拉取与推送撞上已断开的适配器：以 AiaoRxError 结束，原因留在 cause', async () => {
    const disconnected = new Error('Adapter is disconnected');
    for (const entry of ['pullRepository', 'pushRepository'] as const) {
      const { manager } = createHarness();
      doubles.delegates[entry].mockImplementationOnce(async () => {
        manager.destroy();
        throw disconnected;
      });

      const error = await manager[entry]('public', 'Todo').catch((rejection: unknown) => rejection);

      expect(error).toBeInstanceOf(AiaoRxError);
      expect((error as AiaoRxError).cause).toBe(disconnected);
    }
  });

  it('没有销毁时，适配器的错误原样抛出；销毁后抛的 AiaoRxError 也不再包一层', async () => {
    const harness = createHarness();
    const failure = new Error('disk full');
    doubles.delegates.pullRepository.mockRejectedValueOnce(failure);
    await expect(harness.manager.pullRepository('public', 'Todo')).rejects.toBe(failure);

    const partial = new AiaoRxPartialSyncError({ pulled: 1 }, failure);
    doubles.delegates.pullRepository.mockImplementationOnce(async () => {
      harness.manager.destroy();
      throw partial;
    });
    await expect(harness.manager.pullRepository('public', 'Todo')).rejects.toBe(partial);
  });

  it('适配器在本纪元内就绪：照常交出系统表仓库', async () => {
    const harness = createHarness();

    await expect(harness.manager.getLocalRepositories()).resolves.toMatchObject({ adapter: harness.localAdapter });
    await expect(harness.manager.getRemoteRepositories()).resolves.toMatchObject({ adapter: harness.remoteAdapter });
  });

  // 在飞登记处的主人在历史侧（push 与 undo 唯一的会合点），本管理器只是把桥上那一个转出去。
  // 自己 new 一个的话，push 认领的区间 undo 永远读不到。
  it('exposes the history-owned push-in-flight registry', () => {
    const harness = createHarness();

    expect(harness.manager.pushInFlight).toBe(harness.history.pushInFlight);
  });

  it('refreshes pullable count from enabled repository watermarks', async () => {
    const harness = createHarness();
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([
      { enabled: true, pullableCount: 3 },
      { enabled: false, pullableCount: 40 },
      { enabled: true, pullableCount: 4 }
    ]);

    await expect(harness.manager.refreshPullableCount()).resolves.toBe(7);

    expect(harness.history.beginPullableSettlement).toHaveBeenCalledOnce();
    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledWith(harness.rx);
    expect(harness.history.reconcilePullableCount).toHaveBeenCalledWith(7, 7);
  });

  // US-233：重算期间有一次拉取结算过，按旧游标数出的结果作废，重算一次
  it('recounts when a pull settled while the refresh was counting', async () => {
    const harness = createHarness();
    harness.history.reconcilePullableCount.mockReturnValueOnce(false);
    doubles.delegates.getAllRepositorySyncStatus
      .mockResolvedValueOnce([{ enabled: true, pullableCount: 1 }])
      .mockResolvedValueOnce([{ enabled: true, pullableCount: 0 }]);

    await expect(harness.manager.refreshPullableCount()).resolves.toBe(0);

    expect(harness.history.beginPullableSettlement).toHaveBeenCalledTimes(2);
    expect(harness.history.reconcilePullableCount.mock.calls).toEqual([
      [7, 1],
      [7, 0]
    ]);
  });

  it('stops after three superseded refreshes: the pulls that kept settling have set the count', async () => {
    const harness = createHarness();
    harness.history.reconcilePullableCount.mockReturnValue(false);
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([{ enabled: true, pullableCount: 2 }]);

    await expect(harness.manager.refreshPullableCount()).resolves.toBe(2);

    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledTimes(3);
  });

  it('首次订阅遇到正在拉取的快照，结算后才按最新游标统计，不发布旧的待拉数', async () => {
    const { manager, history } = createHarness();
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    doubles.delegates.pull.mockImplementationOnce(async () => {
      entered.resolve();
      await gate.promise;
      return createPullResult(0);
    });
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([{ enabled: true, pullableCount: 0 }]);
    const pulling = manager.pull({ fetchAll: true });
    await entered.promise;
    const refresh = manager.refreshPullableCount();
    await Promise.resolve();
    const before = history.reconcilePullableCount.mock.calls.length;
    gate.resolve();
    await Promise.all([pulling, refresh]);
    expect(before).toBe(0);
    expect(history.reconcilePullableCount).toHaveBeenCalledOnce();
  });

  it('分区授权只在本次同步入口共享，下一轮重新读取', async () => {
    const { manager } = createHarness();
    const remote = { getCallerBuckets: vi.fn(async () => ['public']) };
    doubles.delegates.pull.mockImplementation(async () => {
      await Promise.all([manager.readableBuckets(remote), manager.readableBuckets(remote)]);
      return createPullResult(0);
    });
    await manager.pull();
    await manager.pull();
    expect(remote.getCallerBuckets).toHaveBeenCalledTimes(2);
  });

  it('wraps pull in the syncing guard and settles pull state', async () => {
    const { manager, history } = createHarness();
    const changed = createPullResult(2);
    doubles.delegates.pull.mockResolvedValueOnce(changed).mockResolvedValueOnce(createPullResult(0));

    await expect(manager.pull({ limit: 25, fetchAll: true })).resolves.toBe(changed);

    expect(history.syncing).toHaveBeenCalledOnce();
    expect(doubles.delegates.pull).toHaveBeenCalledWith(manager, { limit: 25, fetchAll: true });
    // RXD-034：令牌必须在 pull **之前**取，否则拉取期间到达的远端事件无从察觉
    expect(history.beginPullableSettlement.mock.invocationCallOrder[0]).toBeLessThan(
      doubles.delegates.pull.mock.invocationCallOrder[0]
    );
    expect(history.settlePull).toHaveBeenCalledWith(7, { limit: 25, fetchAll: true }, changed);
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();

    await manager.pull();

    expect(history.settlePull).toHaveBeenCalledTimes(2);
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  // RXD-034：分页 / 逐仓 / 有失败的 pull 只处理了一部分，全局归零等于谎报「已经拉干净了」。
  // 判据（`isCompletePull`）留在历史侧，由 `pullable-count.spec.ts` 守；本包只保证选项与结果
  // 原样送到 —— 在这儿先算一遍再传结论，两边的口径迟早会漂。
  it.each([
    ['paged', { limit: 10 }, { hasMore: true }],
    ['repository-filtered', { repositoryFilter: ['public:Todo'] }, {}],
    ['partially failed', undefined, { failures: [{ error: new Error('remote down') }] }]
  ])('hands the history bridge the untouched options and result of a %s pull', async (_label, options, overrides) => {
    const { manager, history } = createHarness();
    const result = { ...createPullResult(2), ...overrides };
    doubles.delegates.pull.mockResolvedValue(result);

    await manager.pull(options);

    expect(history.settlePull).toHaveBeenCalledWith(7, options, result);
    expect(history.settleAbortedPull).not.toHaveBeenCalled();
  });

  it('still settles the pullable count when pull throws', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pull.mockRejectedValue(new Error('pull exploded'));

    await expect(manager.pull()).rejects.toThrow('pull exploded');

    // 拉失败说明一条都没结算掉，但令牌得收回来，否则下一次 pull 会一直被判成「有并发事件」
    expect(history.settleAbortedPull).toHaveBeenCalledWith(7, 0);
    expect(history.settlePull).not.toHaveBeenCalled();
  });

  // 部分成功以异常形式抛出，但 `error.result` 里那部分是真的落库了 —— 得照实扣掉
  it('settles the already-applied portion of a partial pull failure', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pull.mockRejectedValue(
      new AiaoRxPartialSyncError(createPullResult(4), new Error('second repository failed'))
    );

    await expect(manager.pull({ repositoryFilter: ['public:Todo', 'public:Tag'] })).rejects.toBeInstanceOf(
      AiaoRxPartialSyncError
    );

    expect(history.settleAbortedPull).toHaveBeenCalledWith(7, 4);
    // 已落库的那部分改写了本地实体数据，undo 边界照样要作废
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  // RXD-031：`pulled > 0` 只说明「从远端取回了变更」，压缩全抵消时本地实体数据没有任何变化。
  // 拿它当历史边界失效的判据，会把用户当前 session 的 undo 栈白白清空。
  it('does not clear undo history when a pull changed no local entity data', async () => {
    const { manager, history } = createHarness();
    const result = {
      pulled: 5,
      compacted: 5,
      applied: 0,
      hasMore: false,
      conflictsResolved: 0,
      conflictsDeferred: 0,
      persistedProgress: true,
      historyInvalidated: false,
      failures: []
    };
    doubles.delegates.pull.mockResolvedValue(result);

    await manager.pull();

    expect(history.settlePull).toHaveBeenCalledWith(7, undefined, result);
    expect(history.clearUndoHistory).not.toHaveBeenCalled();
  });

  it('wraps push in the syncing guard and clears history only after changes', async () => {
    const { manager, history } = createHarness();
    const changed = createPushResult(3);
    doubles.delegates.push.mockResolvedValueOnce(changed).mockResolvedValueOnce(createPushResult(0));

    await expect(manager.push({ batchSize: 10 })).resolves.toBe(changed);

    expect(doubles.delegates.push).toHaveBeenCalledWith(manager, { batchSize: 10 });
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();

    await manager.push();

    expect(history.syncing).toHaveBeenCalledTimes(2);
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  it('runs sync as pull then push and preserves rejection semantics', async () => {
    const { manager, history } = createHarness();
    const pullResult = createPullResult(0);
    const pushResult = createPushResult(1);
    doubles.delegates.pull.mockResolvedValueOnce(pullResult);
    doubles.delegates.push.mockResolvedValueOnce(pushResult);

    await expect(manager.sync({ pull: { limit: 7 }, push: { batchSize: 4 } })).resolves.toEqual({
      pullResult,
      pushResult
    });

    expect(doubles.delegates.pull).toHaveBeenCalledWith(manager, { limit: 7 });
    expect(doubles.delegates.push).toHaveBeenCalledWith(manager, { batchSize: 4 });
    expect(doubles.delegates.pull.mock.invocationCallOrder[0]).toBeLessThan(
      doubles.delegates.push.mock.invocationCallOrder[0]
    );
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();

    const failure = new Error('pull failed');
    doubles.delegates.pull.mockRejectedValueOnce(failure);

    await expect(manager.sync()).rejects.toBe(failure);
    expect(doubles.delegates.push).toHaveBeenCalledOnce();
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  it('does not clear history after a zero-change full sync', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pull.mockResolvedValue(createPullResult(0));
    doubles.delegates.push.mockResolvedValue(createPushResult(0));

    await manager.sync();

    expect(history.clearUndoHistory).not.toHaveBeenCalled();
  });

  // RXD-034：`sync()` 内部就是一次 pull，却从来不结算 pullable 计数 ——
  // 「同步完了远端待拉还是 5」这个 bug 只在走 sync 的路径上出现，与 pull() 的口径互相矛盾。
  it('settles the pullable count on the sync path too', async () => {
    const { manager, history } = createHarness();
    const pullResult = createPullResult(3);
    doubles.delegates.pull.mockResolvedValue(pullResult);
    doubles.delegates.push.mockResolvedValue(createPushResult(0));

    await manager.sync({ pull: { repositoryFilter: ['public:Todo'] } });

    expect(history.settlePull).toHaveBeenCalledWith(7, { repositoryFilter: ['public:Todo'] }, pullResult);
  });

  it('settles the pullable count when the sync path pull throws', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pull.mockRejectedValue(new Error('sync pull exploded'));

    await expect(manager.sync()).rejects.toThrow('sync pull exploded');

    expect(history.settleAbortedPull).toHaveBeenCalledWith(7, 0);
  });

  it('wraps repository sync methods and applies their history rules', async () => {
    const { manager, history } = createHarness();
    const pullResult = {
      repository: { namespace: 'public', entity: 'Todo' },
      pulled: 2,
      persistedProgress: true,
      historyInvalidated: true
    };
    const pushResult = { repository: { namespace: 'public', entity: 'Todo' }, pushed: 1 };
    const syncResult = {
      pullResult: {
        repository: { namespace: 'public', entity: 'Todo' },
        pulled: 0,
        persistedProgress: false,
        historyInvalidated: false
      },
      pushResult: { repository: { namespace: 'public', entity: 'Todo' }, pushed: 1 }
    };
    doubles.delegates.pullRepository.mockResolvedValue(pullResult);
    doubles.delegates.pushRepository.mockResolvedValue(pushResult);
    doubles.delegates.syncRepository.mockResolvedValue(syncResult);

    await expect(manager.pullRepository('public', 'Todo', { limit: 20, includeRelated: false })).resolves.toBe(
      pullResult
    );
    await expect(manager.pushRepository('public', 'Todo', { batchSize: 5, includeRelated: false })).resolves.toBe(
      pushResult
    );
    await expect(
      manager.syncRepository('public', 'Todo', {
        direction: 'sync',
        pull: { limit: 10 },
        push: { batchSize: 2 }
      })
    ).resolves.toBe(syncResult);

    expect(doubles.delegates.pullRepository).toHaveBeenCalledWith(manager, 'public', 'Todo', {
      limit: 20,
      includeRelated: false
    });
    expect(doubles.delegates.pushRepository).toHaveBeenCalledWith(manager, 'public', 'Todo', {
      batchSize: 5,
      includeRelated: false
    });
    expect(doubles.delegates.syncRepository).toHaveBeenCalledWith(manager, 'public', 'Todo', {
      direction: 'sync',
      pull: { limit: 10 },
      push: { batchSize: 2 }
    });
    expect(history.syncing).toHaveBeenCalledTimes(3);
    expect(history.clearUndoHistory).toHaveBeenCalledTimes(3);
  });

  it('does not clear history for zero-change repository operations', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pullRepository.mockResolvedValue({ pulled: 0 });
    doubles.delegates.pushRepository.mockResolvedValue({ pushed: 0 });
    doubles.delegates.syncRepository.mockResolvedValue({
      pullResult: { pulled: 0 },
      pushResult: { pushed: 0 }
    });

    await manager.pullRepository('public', 'Todo');
    await manager.pushRepository('public', 'Todo');
    await manager.syncRepository('public', 'Todo');

    expect(history.clearUndoHistory).not.toHaveBeenCalled();
  });

  it('delegates branch sync, cleanup, status, and bulk operations with exact arguments', async () => {
    const harness = createHarness();
    const branchSyncResult = { created: 1, updated: 0 };
    const cleanupResult = { removed: 2, removedIds: ['1', '2'] };
    const updateResult = { hasUpdates: true, updateCount: 3, latestChangeId: 9, lastPulledChangeId: 6 };
    const status = { namespace: 'public', entity: 'Todo' };
    const statuses = [status];
    const bulkResult = { succeeded: 1, failed: 0, results: [], durationMs: 5 };
    doubles.delegates.syncBranches.mockResolvedValue(branchSyncResult);
    doubles.delegates.cleanupExpired.mockResolvedValue(cleanupResult);
    doubles.delegates.checkRepositoryUpdates.mockResolvedValue(updateResult);
    doubles.delegates.getRepositorySyncStatus.mockResolvedValue(status);
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue(statuses);
    doubles.delegates.bulkSync.mockResolvedValue(bulkResult);

    await expect(harness.manager.syncBranches()).resolves.toBe(branchSyncResult);
    await expect(harness.manager.cleanupExpired('public', 'Todo', { dryRun: true })).resolves.toBe(cleanupResult);
    await expect(harness.manager.checkRepositoryUpdates('public', 'Todo')).resolves.toBe(updateResult);
    await expect(harness.manager.getRepositorySyncStatus('public', 'Todo')).resolves.toBe(status);
    await expect(harness.manager.getAllRepositorySyncStatus({ enabled: true })).resolves.toBe(statuses);
    await expect(
      harness.manager.bulkSync({
        operation: 'pull',
        repositories: [{ namespace: 'public', entity: 'Todo' }],
        concurrent: true,
        concurrency: 2
      })
    ).resolves.toBe(bulkResult);

    expect(doubles.delegates.syncBranches).toHaveBeenCalledWith(harness.manager);
    expect(doubles.delegates.cleanupExpired).toHaveBeenCalledWith(harness.manager, 'public', 'Todo', { dryRun: true });
    expect(doubles.delegates.checkRepositoryUpdates).toHaveBeenCalledWith(harness.rx, 'public', 'Todo');
    expect(doubles.delegates.getRepositorySyncStatus).toHaveBeenCalledWith(harness.rx, 'public', 'Todo');
    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledWith(harness.rx, { enabled: true });
    expect(doubles.delegates.bulkSync).toHaveBeenCalledWith(harness.rx, {
      operation: 'pull',
      repositories: [{ namespace: 'public', entity: 'Todo' }],
      concurrent: true,
      concurrency: 2
    });
  });

  // 依赖图与拓扑排序是纯函数，替身只会把「真的排出这个顺序了吗」换成「真的调了这个函数吗」。
  // 这里跑真实现，断言排出来的图与顺序本身。
  it('从已注册实体算出真实依赖图与拉取顺序', () => {
    const { manager } = createHarness([AiaoRxBranch]);

    const graph = manager.getRepositoryDependencyGraph();
    expect(graph.has('rx:AiaoRxBranch')).toBe(true);

    expect(manager.getRepositorySyncOrder('pull')).toEqual([{ namespace: 'rx', entity: 'AiaoRxBranch' }]);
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

  describe('undo 边界与部分失败', () => {
    // US-025 阶段 D 之前这组用例住在历史包的 `VersionManager.spec.ts` 里，跟着方法一起搬过来。
    // 判据统一是 `historyInvalidated` 而非 `pulled`：拉回来的变更可能被压缩全部抵消，
    // 那种情况下本地实体数据一个字节都没变，清空用户的 undo 栈没有任何依据。

    it('部分失败但只推进了水位线时不动 undo 边界', async () => {
      const { manager, history } = createHarness();
      const untouched = { ...createPullResult(2), applied: 0, compacted: 2, historyInvalidated: false };
      doubles.delegates.pull.mockRejectedValue(new AiaoRxPartialSyncError(untouched, new Error('repo pull failed')));

      await expect(manager.pull()).rejects.toBeInstanceOf(AiaoRxPartialSyncError);

      expect(history.settleAbortedPull).toHaveBeenCalledWith(7, 2);
      expect(history.clearUndoHistory).not.toHaveBeenCalled();
    });

    it('普通错误既不结算已落库条数也不动 undo 边界', async () => {
      const { manager, history } = createHarness();
      const plainError = new Error('network down');
      doubles.delegates.pull.mockRejectedValue(plainError);

      await expect(manager.pull()).rejects.toBe(plainError);

      expect(history.settleAbortedPull).toHaveBeenCalledWith(7, 0);
      expect(history.clearUndoHistory).not.toHaveBeenCalled();
    });

    // RXD-031 D：fetchAll 多轮拉取中途失败时，前面几轮的事务已经真实提交
    it.each([
      ['改写了本地数据', true, 1],
      ['只推进了水位线', false, 0]
    ])('pullRepository 部分失败且%s时清空 %d 次 undo 历史', async (_label, historyInvalidated, expected) => {
      const { manager, history } = createHarness();
      const partial = {
        repository: { namespace: 'public', entity: 'Todo' },
        pulled: 4,
        compacted: 0,
        applied: historyInvalidated ? 2 : 0,
        hasMore: true,
        conflictsResolved: 0,
        conflictsDeferred: 0,
        persistedProgress: true,
        historyInvalidated,
        failures: []
      };
      const partialError = new AiaoRxPartialSyncError(partial, new Error('round 2 failed'));
      doubles.delegates.pullRepository.mockRejectedValue(partialError);

      await expect(manager.pullRepository('public', 'Todo')).rejects.toBe(partialError);

      expect(history.clearUndoHistory).toHaveBeenCalledTimes(expected);
    });

    // 评审 F3：按区拉取不抛，分区失败结构化进 `failures`，失败之前已提交的改写由结果里的 `historyInvalidated` 交回
    it.each([
      ['失败之前已提交了改写', true, 1],
      ['失败之前一条都没改', false, 0]
    ])('pullRepository 以结果交回分区失败且%s时清空 %d 次 undo 历史', async (_label, historyInvalidated, expected) => {
      const { manager, history } = createHarness();
      const withFailures = {
        repository: { namespace: 'public', entity: 'Todo' },
        pulled: 2,
        compacted: 0,
        applied: historyInvalidated ? 1 : 0,
        hasMore: true,
        conflictsResolved: 0,
        conflictsDeferred: 0,
        persistedProgress: true,
        historyInvalidated,
        failures: [{ repository: { namespace: 'public', entity: 'Todo' }, error: new Error('page 2 failed') }]
      };
      doubles.delegates.pullRepository.mockResolvedValue(withFailures);

      await expect(manager.pullRepository('public', 'Todo')).resolves.toBe(withFailures);

      expect(history.clearUndoHistory).toHaveBeenCalledTimes(expected);
    });

    // RXD-068：失败仓库在失败前可能已经提交了部分进度，它藏在 `item.error.result` 里。
    // 只看 `item.result` 会漏掉这部分 —— 远端数据已落库，用户却仍能 undo 回同步前状态，
    // 重新制造本地/远端分叉。
    it('bulkSync 里失败仓库携带的 partial 进度也要推进 undo 边界', async () => {
      const { manager, history } = createHarness();
      const partialError = new AiaoRxPartialSyncError(
        {
          pullResult: { pulled: 4, compacted: 0, applied: 4, hasMore: false },
          persistedProgress: true,
          historyInvalidated: true
        },
        new Error('second page failed')
      );
      doubles.delegates.bulkSync.mockResolvedValue({
        succeeded: 0,
        failed: 1,
        results: [{ repository: { namespace: 'public', entity: 'User' }, success: false, error: partialError }],
        durationMs: 3
      });

      await manager.bulkSync();

      expect(history.clearUndoHistory).toHaveBeenCalledOnce();
    });

    // `pull()` / `pullRepository()` 早就补了这道 catch，`sync()` / `syncRepository()` 一直没有：
    // 部分成功以异常形式抛出，方法直接返回错误、undo 边界原地不动，而远端数据已经落库。
    it.each([
      ['改写了本地数据', true, 1],
      ['只推进了水位线', false, 0]
    ])('sync 的 pull 阶段部分失败且%s时清空 %d 次 undo 历史', async (_label, historyInvalidated, expected) => {
      const { manager, history } = createHarness();
      const partial = { ...createPullResult(4), applied: historyInvalidated ? 4 : 0, historyInvalidated };
      const partialError = new AiaoRxPartialSyncError(partial, new Error('round 2 failed'));
      doubles.delegates.pull.mockRejectedValue(partialError);

      await expect(manager.sync()).rejects.toBe(partialError);

      expect(history.clearUndoHistory).toHaveBeenCalledTimes(expected);
    });

    // pull 已经把远端变更合进来了，push 才抛错：进度不在异常里，而在那个再也出不来的 pullResult 上。
    it('sync 的 pull 已合并、push 抛错时仍清空 undo 历史', async () => {
      const { manager, history } = createHarness();
      const pushFailure = new Error('push failed');
      doubles.delegates.pull.mockResolvedValue(createPullResult(4));
      doubles.delegates.push.mockRejectedValue(pushFailure);

      await expect(manager.sync()).rejects.toBe(pushFailure);

      expect(history.clearUndoHistory).toHaveBeenCalledOnce();
    });

    it('sync 的 pull 一条没改、push 抛错时不动 undo 边界', async () => {
      const { manager, history } = createHarness();
      const pushFailure = new Error('push failed');
      doubles.delegates.pull.mockResolvedValue(createPullResult(0));
      doubles.delegates.push.mockRejectedValue(pushFailure);

      await expect(manager.sync()).rejects.toBe(pushFailure);

      expect(history.clearUndoHistory).not.toHaveBeenCalled();
    });

    // 仓库粒度的判据比 pull 多一条：push 已经上行的部分同样不可 undo，
    // 此时 `historyInvalidated` 仍是 false，只有 `pushResult.pushed` 看得见。
    it.each([
      ['pull 改写了本地数据', true, 0, 1],
      ['push 已经上行', false, 3, 1],
      ['两段都只是空转', false, 0, 0]
    ])('syncRepository 部分失败且%s时清空 %d 次 undo 历史', async (_label, historyInvalidated, pushed, expected) => {
      const { manager, history } = createHarness();
      const partial = {
        pullResult: { ...createPullResult(4), applied: historyInvalidated ? 4 : 0, historyInvalidated },
        pushResult: createPushResult(pushed),
        persistedProgress: true,
        historyInvalidated
      };
      const partialError = new AiaoRxPartialSyncError(partial, new Error('push batch 2 failed'));
      doubles.delegates.syncRepository.mockRejectedValue(partialError);

      await expect(manager.syncRepository('public', 'Todo')).rejects.toBe(partialError);

      expect(history.clearUndoHistory).toHaveBeenCalledTimes(expected);
    });
  });
});

/**
 * owner 2026-10-21 定：多检出位下只有主检出位同步（US-314 B1.4）。
 *
 * 会和远端交换数据、或替同步收拾本地副本的入口，在实例挂在可写检出位上时一进门就拒绝：
 * 不进 syncing 守卫、不碰下游实现、不动 undo 边界。只读的状态查询不在此列。
 */
// 评审 #5：拉取在事务外读游标、事务里写回。两个入口交错时，先发出、后落库的那一批把行写回旧的样子，
// 游标却已被另一次推到前面，中间那几条变更再也不会重拉
describe('同步入口一次只跑一个（评审 #5）', () => {
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  };
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  it('后来的入口等前一个结束才开始：第一次拉取落库之前，第二次拉取与推送都不开始', async () => {
    const { manager } = createHarness();
    const first = deferred<ReturnType<typeof createPullResult>>();
    doubles.delegates.pull.mockReturnValueOnce(first.promise).mockResolvedValueOnce(createPullResult(0));
    doubles.delegates.push.mockResolvedValue(createPushResult(0));

    const pulling = manager.pull();
    const pullingAgain = manager.pull();
    const pushing = manager.push();
    await flush();

    expect(doubles.delegates.pull).toHaveBeenCalledTimes(1);
    expect(doubles.delegates.push).not.toHaveBeenCalled();

    first.resolve(createPullResult(2));
    await expect(pulling).resolves.toMatchObject({ pulled: 2 });
    await expect(pullingAgain).resolves.toMatchObject({ pulled: 0 });
    await expect(pushing).resolves.toMatchObject({ pushed: 0 });
    expect(doubles.delegates.pull).toHaveBeenCalledTimes(2);
    expect(doubles.delegates.push).toHaveBeenCalledTimes(1);
  });

  it('前一个失败也放行下一个：失败不堵住队列', async () => {
    const { manager } = createHarness();
    doubles.delegates.pull.mockRejectedValueOnce(new Error('remote down'));
    doubles.delegates.pullRepository.mockResolvedValue({
      ...createPullResult(1),
      repository: { namespace: 'public', entity: 'Todo' }
    });

    const failing = manager.pull();
    const next = manager.pullRepository('public', 'Todo');

    await expect(failing).rejects.toThrow('remote down');
    await expect(next).resolves.toMatchObject({ pulled: 1 });
  });

  it('排队的有改绑、清理与分支同步：改绑在拉取落库之后才清游标', async () => {
    const { manager } = createHarness();
    const pulling = deferred<ReturnType<typeof createPullResult>>();
    doubles.delegates.pull.mockReturnValue(pulling.promise);
    doubles.remoteBackend.rebind.mockResolvedValue({ backendId: 'backend-new', previousBackendIds: [], rebound: 0 });
    doubles.delegates.cleanupExpired.mockResolvedValue({ removed: 0, removedIds: [] });
    doubles.delegates.syncBranches.mockResolvedValue({ created: 0, updated: 0 });

    const pull = manager.pull();
    const rebind = manager.rebindRemoteBackend();
    const cleanup = manager.cleanupExpired('public', 'Todo');
    const branches = manager.syncBranches();
    await flush();

    expect(doubles.remoteBackend.rebind).not.toHaveBeenCalled();
    expect(doubles.delegates.cleanupExpired).not.toHaveBeenCalled();
    expect(doubles.delegates.syncBranches).not.toHaveBeenCalled();

    pulling.resolve(createPullResult(0));
    await Promise.all([pull, rebind, cleanup, branches]);
    expect(doubles.remoteBackend.rebind).toHaveBeenCalledOnce();
    expect(doubles.delegates.cleanupExpired).toHaveBeenCalledOnce();
    expect(doubles.delegates.syncBranches).toHaveBeenCalledOnce();
  });

  it('入口内部逐仓库走 bulkSyncInSession，不再排队：排队就是等自己', async () => {
    const { manager } = createHarness();
    doubles.delegates.bulkSync.mockResolvedValue({ succeeded: 0, failed: 0, results: [], durationMs: 0 });
    doubles.delegates.push.mockImplementation(async (inner: unknown) => {
      await (inner as SyncManager).bulkSyncInSession({ operation: 'push' });
      return createPushResult(0);
    });

    await expect(manager.push()).resolves.toMatchObject({ pushed: 0 });
    expect(doubles.delegates.bulkSync).toHaveBeenCalledOnce();
  });

  it('公开的 bulkSync 同样排队', async () => {
    const { manager } = createHarness();
    const pulling = deferred<ReturnType<typeof createPullResult>>();
    doubles.delegates.pull.mockReturnValue(pulling.promise);
    doubles.delegates.bulkSync.mockResolvedValue({ succeeded: 0, failed: 0, results: [], durationMs: 0 });

    const pull = manager.pull();
    const bulk = manager.bulkSync({ operation: 'pull' });
    await flush();
    expect(doubles.delegates.bulkSync).not.toHaveBeenCalled();

    pulling.resolve(createPullResult(0));
    await Promise.all([pull, bulk]);
    expect(doubles.delegates.bulkSync).toHaveBeenCalledOnce();
  });

  it('只读的状态查询不排队：拉取还在跑时照常返回', async () => {
    const { manager } = createHarness();
    const pulling = deferred<ReturnType<typeof createPullResult>>();
    doubles.delegates.pull.mockReturnValue(pulling.promise);
    doubles.delegates.getRepositorySyncStatus.mockResolvedValue({ namespace: 'public', entity: 'Todo' });
    doubles.delegates.checkRepositoryUpdates.mockResolvedValue({ hasUpdates: false });

    const pull = manager.pull();
    await expect(manager.getRepositorySyncStatus('public', 'Todo')).resolves.toMatchObject({ entity: 'Todo' });
    await expect(manager.checkRepositoryUpdates('public', 'Todo')).resolves.toMatchObject({ hasUpdates: false });

    pulling.resolve(createPullResult(0));
    await pull;
  });
});

// US-246：实时订阅这一批有了结局之后，断线或订阅之前攒下的变更要补数一遍（待拉统计，Supabase 上 4 次请求）。
// 订阅之后才发出的整库批读完整结束时，它读到的已覆盖那些变更，之后的由通知计数，不必再统计
// US-247：条件推送。远端没写成时先把那一段拉下来（用写入请求带回的暂存，不再请求）、在本机裁决，再推；
// 此刻做不了条件写入时照原来的先拉后推
describe('条件推送（US-247）', () => {
  const repoResult = (pushed: number, conflict?: 'remote' | 'ineligible') => ({
    repository: { namespace: 'public', entity: 'CartItem' },
    success: true,
    pushed,
    rejected: 0,
    failed: 0,
    compacted: 0,
    originalCount: pushed,
    failures: [],
    ...(conflict ? { conflict } : {})
  });
  const pulled = (historyInvalidated = false, failures: Array<{ error: Error }> = []) => ({
    ...createPullResult(historyInvalidated ? 1 : 0),
    historyInvalidated,
    failures,
    repository: { namespace: 'public', entity: 'CartItem' }
  });
  const order = () =>
    [
      ...doubles.delegates.pushRepository.mock.calls.map((call, index) => ({
        at: doubles.delegates.pushRepository.mock.invocationCallOrder[index],
        what: `push:${(call[3] as { conditional?: boolean }).conditional ? 'conditional' : 'plain'}`
      })),
      ...doubles.delegates.pullRepository.mock.calls.map((_, index) => ({
        at: doubles.delegates.pullRepository.mock.invocationCallOrder[index],
        what: 'pull'
      }))
    ]
      .sort((left, right) => left.at - right.at)
      .map(item => item.what);

  it('写成了：只推一次，不拉取', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pushRepository.mockResolvedValueOnce(repoResult(1));

    const result = await manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true });

    expect(result).toMatchObject({ pushed: 1 });
    expect(order()).toEqual(['push:conditional']);
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  it('远端在游标之后有别的客户端的改动：先拉这个仓库（用暂存的那一段），再带条件推一次', async () => {
    const { manager } = createHarness();
    doubles.delegates.pushRepository
      .mockResolvedValueOnce(repoResult(0, 'remote'))
      .mockResolvedValueOnce(repoResult(1));
    doubles.delegates.pullRepository.mockResolvedValueOnce(pulled());

    const result = await manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true });

    expect(result).toMatchObject({ pushed: 1 });
    expect(order()).toEqual(['push:conditional', 'pull', 'push:conditional']);
    expect(doubles.delegates.pullRepository).toHaveBeenCalledWith(manager, 'public', 'CartItem', {
      fetchAll: true,
      includeRelated: false
    });
  });

  it('做不了条件写入：拉一次，再照常推送（不带条件）', async () => {
    const { manager } = createHarness();
    doubles.delegates.pushRepository
      .mockResolvedValueOnce(repoResult(0, 'ineligible'))
      .mockResolvedValueOnce(repoResult(1));
    doubles.delegates.pullRepository.mockResolvedValueOnce(pulled());

    await manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true });

    expect(order()).toEqual(['push:conditional', 'pull', 'push:plain']);
  });

  it('连着两次撞上远端的新改动：拉过之后照常推送，不再带条件', async () => {
    const { manager } = createHarness();
    doubles.delegates.pushRepository
      .mockResolvedValueOnce(repoResult(0, 'remote'))
      .mockResolvedValueOnce(repoResult(0, 'remote'))
      .mockResolvedValueOnce(repoResult(1));
    doubles.delegates.pullRepository.mockResolvedValue(pulled());

    await manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true });

    expect(order()).toEqual(['push:conditional', 'pull', 'push:conditional', 'pull', 'push:plain']);
  });

  it('先拉下来的改动改写了本地数据：即使这次一行没推上去也清空 undo 历史', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pushRepository
      .mockResolvedValueOnce(repoResult(0, 'remote'))
      .mockResolvedValueOnce(repoResult(0));
    doubles.delegates.pullRepository.mockResolvedValueOnce(pulled(true));

    await manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true });

    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  it('拉取有仓库失败：停下，没经过裁决的改动不推', async () => {
    const { manager } = createHarness();
    doubles.delegates.pushRepository.mockResolvedValueOnce(repoResult(0, 'remote'));
    doubles.delegates.pullRepository.mockResolvedValueOnce(pulled(false, [{ error: new Error('offline') }]));

    await expect(
      manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true })
    ).rejects.toThrow('offline');
    expect(order()).toEqual(['push:conditional', 'pull']);
  });

  it('拉取落了一部分才失败：错误照抛，已经改写的本地数据照样清空 undo 历史', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pushRepository.mockResolvedValueOnce(repoResult(0, 'remote'));
    doubles.delegates.pullRepository.mockResolvedValueOnce(pulled(true, [{ error: new Error('offline') }]));

    await expect(
      manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true })
    ).rejects.toThrow('offline');
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  it('拉取改写了本地数据，随后的推送失败：同样清空 undo 历史', async () => {
    const { manager, history } = createHarness();
    doubles.delegates.pushRepository
      .mockResolvedValueOnce(repoResult(0, 'remote'))
      .mockRejectedValueOnce(new Error('push failed'));
    doubles.delegates.pullRepository.mockResolvedValueOnce(pulled(true));

    await expect(
      manager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true })
    ).rejects.toThrow('push failed');
    expect(history.clearUndoHistory).toHaveBeenCalledOnce();
  });

  it('不带条件的推送与从前相同：只推一次', async () => {
    const { manager } = createHarness();
    doubles.delegates.pushRepository.mockResolvedValueOnce(repoResult(1));

    await manager.pushRepository('public', 'CartItem', { includeRelated: false });

    expect(doubles.delegates.pushRepository).toHaveBeenCalledOnce();
    expect(doubles.delegates.pullRepository).not.toHaveBeenCalled();
  });
});

describe('推送请求里带回的读取（US-044）', () => {
  const requests = [{ namespace: 'public', entity: 'CartItem', bucket: 'user:u-1', cursor: 5 }];
  const result = { backendId: 'backend-a', mismatch: false as const, buckets: ['user:u-1'], pages: [] };

  it('同一段只交给紧接着的那一次拉取', () => {
    const { manager } = createHarness();
    manager.stashRead(requests, result);

    expect(manager.takeStashedRead(requests)).toBe(result);
    expect(manager.takeStashedRead(requests)).toBeUndefined();
  });

  it.each([
    { title: '游标变了', other: [{ ...requests[0], cursor: 6 }] },
    { title: '分区不同', other: [{ ...requests[0], bucket: 'user:u-2' }] },
    { title: '多了一个仓库', other: [...requests, { ...requests[0], entity: 'MyOrder' }] }
  ])('$title：不交，也清掉', ({ other }) => {
    const { manager } = createHarness();
    manager.stashRead(requests, result);

    expect(manager.takeStashedRead(other)).toBeUndefined();
    expect(manager.takeStashedRead(requests)).toBeUndefined();
  });

  it('放了 30 秒以上：不交', () => {
    vi.useFakeTimers();
    try {
      const { manager } = createHarness();
      manager.stashRead(requests, result);
      vi.advanceTimersByTime(30_001);

      expect(manager.takeStashedRead(requests)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('订阅有了结局之后的待拉校验（US-246）', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  /** 远端能批读：适配器带批读范围、批读与同步身份 */
  function exchanging(harness: Harness): Harness {
    Object.assign(harness.remoteAdapter, {
      bucketExchangeScope: 'user',
      readBucketPages: vi.fn(),
      syncIdentity: vi.fn()
    });
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([{ enabled: true, pullableCount: 0 }]);
    return harness;
  }

  /**
   * 一次停在门口的整库拉取
   *
   * @param readFirst - 批读在停下之前就发出（订阅校验请求之前）
   * @param result - 拉取交回的结果
   */
  function gatedPull(manager: SyncManager, readFirst: boolean, result: PullResult = createPullResult(0)) {
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    doubles.delegates.pull.mockImplementationOnce(async () => {
      if (readFirst) manager.markCoveringRead();
      entered.resolve();
      await gate.promise;
      if (!readFirst) manager.markCoveringRead();
      return result;
    });
    const pulling = manager.pull({ fetchAll: true });
    return { entered: entered.promise, release: () => gate.resolve(), pulling };
  }

  it('整库拉取的批读发在校验请求之后、完整结束：不再统计', async () => {
    const { manager } = exchanging(createHarness());
    const { entered, release, pulling } = gatedPull(manager, false);
    await entered;

    const check = manager.settleSubscriptionCheck();
    release();
    await Promise.all([pulling, check]);

    expect(doubles.delegates.getAllRepositorySyncStatus).not.toHaveBeenCalled();
  });

  it('批读发在校验请求之前：等这次拉取结束，再照常统计一次', async () => {
    const { manager, history } = exchanging(createHarness());
    const { entered, release, pulling } = gatedPull(manager, true);
    await entered;

    const check = manager.settleSubscriptionCheck();
    await flush();
    expect(doubles.delegates.getAllRepositorySyncStatus).not.toHaveBeenCalled();
    release();
    await Promise.all([pulling, check]);

    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledOnce();
    expect(history.reconcilePullableCount).toHaveBeenCalledOnce();
  });

  it.each([
    { title: '还有下一页', result: { ...createPullResult(1), hasMore: true } },
    {
      title: '有仓库失败',
      result: {
        ...createPullResult(0),
        failures: [{ repository: { namespace: 'public', entity: 'Todo' }, error: new Error('offline') }]
      }
    }
  ])('订阅之后的整库拉取没拉完（$title）：照常统计', async ({ result }) => {
    const { manager } = exchanging(createHarness());
    const { entered, release, pulling } = gatedPull(manager, false, result);
    await entered;

    const check = manager.settleSubscriptionCheck();
    release();
    await Promise.all([pulling, check]);

    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledOnce();
  });

  it('校验请求时还没有拉取：等两秒内开始的那次整库拉取，它的批读完整结束就不再统计', async () => {
    const { manager } = exchanging(createHarness());
    const check = manager.settleSubscriptionCheck();
    await flush();

    doubles.delegates.pull.mockImplementationOnce(async () => {
      manager.markCoveringRead();
      return createPullResult(0);
    });
    await manager.pull({ fetchAll: true });
    await check;

    expect(doubles.delegates.getAllRepositorySyncStatus).not.toHaveBeenCalled();
  });

  it('两秒内没有整库拉取：照常统计', async () => {
    const { manager } = exchanging(createHarness());
    vi.useFakeTimers();
    try {
      const check = manager.settleSubscriptionCheck();
      await vi.advanceTimersByTimeAsync(1_999);
      expect(doubles.delegates.getAllRepositorySyncStatus).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await check;
      expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('远端不能批读：立即统计，不等拉取', async () => {
    const { manager } = createHarness();
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([{ enabled: true, pullableCount: 2 }]);
    vi.useFakeTimers();
    try {
      const check = manager.settleSubscriptionCheck();
      await vi.advanceTimersByTimeAsync(0);
      await check;
      expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('只覆盖到上一次订阅：重新订阅之后的校验照常统计', async () => {
    const { manager } = exchanging(createHarness());
    const { entered, release, pulling } = gatedPull(manager, false);
    await entered;
    const first = manager.settleSubscriptionCheck();
    release();
    await Promise.all([pulling, first]);

    vi.useFakeTimers();
    try {
      const again = manager.settleSubscriptionCheck();
      await vi.advanceTimersByTimeAsync(2_000);
      await again;
    } finally {
      vi.useRealTimers();
    }

    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledOnce();
  });

  it('等拉取期间断开：不再统计', async () => {
    const { manager } = exchanging(createHarness());
    const check = manager.settleSubscriptionCheck();
    await flush();

    manager.destroy();
    await check;

    expect(doubles.delegates.getAllRepositorySyncStatus).not.toHaveBeenCalled();
  });
});

describe('远端身份', () => {
  type Delegate = keyof typeof doubles.delegates;
  const EXCHANGES: ReadonlyArray<{
    operation: string;
    delegate: Delegate;
    call: (manager: SyncManager) => Promise<unknown>;
  }> = [
    { operation: 'syncBranches', delegate: 'syncBranches', call: manager => manager.syncBranches() },
    { operation: 'pull', delegate: 'pull', call: manager => manager.pull() },
    { operation: 'push', delegate: 'push', call: manager => manager.push() },
    { operation: 'sync', delegate: 'pull', call: manager => manager.sync() },
    {
      operation: 'pullRepository',
      delegate: 'pullRepository',
      call: manager => manager.pullRepository('public', 'Todo')
    },
    {
      operation: 'pushRepository',
      delegate: 'pushRepository',
      call: manager => manager.pushRepository('public', 'Todo')
    },
    {
      operation: 'syncRepository',
      delegate: 'syncRepository',
      call: manager => manager.syncRepository('public', 'Todo')
    },
    { operation: 'bulkSync', delegate: 'bulkSync', call: manager => manager.bulkSync() }
  ];

  it.each(EXCHANGES)('$operation 先核对远端身份，再交给下游', async ({ delegate, call }) => {
    const harness = createHarness();
    doubles.remoteBackend.bind.mockResolvedValue('backend-a');
    doubles.delegates[delegate].mockRejectedValue(new Error('stop after delegate'));

    await call(harness.manager).catch(() => undefined);

    expect(doubles.remoteBackend.bind).toHaveBeenCalledWith(harness.manager);
    expect(doubles.delegates[delegate]).toHaveBeenCalled();
    expect(doubles.remoteBackend.bind.mock.invocationCallOrder[0]).toBeLessThan(
      doubles.delegates[delegate].mock.invocationCallOrder[0]
    );
    expect(harness.manager.remoteBackendId).toBe('backend-a');
  });

  it.each(EXCHANGES)('$operation 远端身份对不上时停在门口，下游一步都不跑', async ({ delegate, call }) => {
    const harness = createHarness();
    const mismatch = new AiaoRxError('remote backend changed');
    doubles.remoteBackend.bind.mockRejectedValue(mismatch);

    await expect(call(harness.manager)).rejects.toBe(mismatch);

    expect(doubles.delegates[delegate]).not.toHaveBeenCalled();
    expect(harness.history.syncing).not.toHaveBeenCalled();
    expect(harness.history.clearUndoHistory).not.toHaveBeenCalled();
    expect(harness.manager.remoteBackendId).toBeNull();
  });

  it.each(EXCHANGES)('$operation 进门按远端刷新一次授权快照，排在下游之前（US-029）', async ({ delegate, call }) => {
    const harness = createHarness();
    doubles.remoteBackend.bind.mockResolvedValue('backend-a');
    doubles.delegates[delegate].mockRejectedValue(new Error('stop after delegate'));

    await call(harness.manager).catch(() => undefined);

    const refresh = vi.mocked(harness.rx.grants.refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(doubles.delegates[delegate].mock.invocationCallOrder[0]);
  });

  it.each(EXCHANGES)('$operation 刷新授权失败时停在门口，下游一步都不跑', async ({ delegate, call }) => {
    const harness = createHarness();
    doubles.remoteBackend.bind.mockResolvedValue('backend-a');
    const failure = new AiaoRxError('rx_caller_grants() is missing');
    vi.mocked(harness.rx.grants.refresh).mockRejectedValue(failure);

    await expect(call(harness.manager)).rejects.toBe(failure);

    expect(doubles.delegates[delegate]).not.toHaveBeenCalled();
  });

  it('状态查询不刷新授权快照', async () => {
    const harness = createHarness();
    doubles.delegates.checkRepositoryUpdates.mockResolvedValue({});
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([]);

    await harness.manager.checkRepositoryUpdates('public', 'Todo');
    await harness.manager.getAllRepositorySyncStatus();

    expect(harness.rx.grants.refresh).not.toHaveBeenCalled();
  });

  it('没配远端时不核对', async () => {
    const harness = createHarness();
    Object.assign(harness.rx.config, { sync: { local: { adapter: 'local' } } });
    doubles.delegates.bulkSync.mockResolvedValue({ results: [] });

    await harness.manager.bulkSync();

    expect(doubles.remoteBackend.bind).not.toHaveBeenCalled();
  });

  it('状态查询与本地清理不在入口核对：只读的那几条在真正碰远端处比对', async () => {
    const harness = createHarness();
    doubles.delegates.checkRepositoryUpdates.mockResolvedValue({});
    doubles.delegates.getRepositorySyncStatus.mockResolvedValue({});
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([]);
    doubles.delegates.cleanupExpired.mockResolvedValue({});

    await harness.manager.checkRepositoryUpdates('public', 'Todo');
    await harness.manager.getRepositorySyncStatus('public', 'Todo');
    await harness.manager.getAllRepositorySyncStatus();
    await harness.manager.cleanupExpired('public', 'Todo');

    expect(doubles.remoteBackend.bind).not.toHaveBeenCalled();
  });

  it('rebindRemoteBackend 交给改绑实现，并记下新身份', async () => {
    const harness = createHarness();
    const result = { backendId: 'backend-b', previousBackendIds: ['backend-a'], rebound: 2 };
    doubles.remoteBackend.rebind.mockResolvedValue(result);

    await expect(harness.manager.rebindRemoteBackend()).resolves.toBe(result);

    expect(doubles.remoteBackend.rebind).toHaveBeenCalledWith(harness.manager);
    expect(harness.manager.remoteBackendId).toBe('backend-b');
  });

  describe('第一次远端往返在请求里核对时，入口不问远端（US-245）', () => {
    const EXCHANGE = { bucketExchangeScope: 'user', readBucketPages: vi.fn(), syncIdentity: vi.fn() };
    const CHECKED_WRITE = { supportsExpectedBackendId: true };
    const DEFERRED: ReadonlyArray<{
      operation: string;
      delegate: Delegate;
      capability: object;
      call: (manager: SyncManager) => Promise<unknown>;
    }> = [
      {
        operation: 'pullRepository',
        delegate: 'pullRepository',
        capability: EXCHANGE,
        call: manager => manager.pullRepository('public', 'Todo')
      },
      { operation: 'pull', delegate: 'pull', capability: EXCHANGE, call: manager => manager.pull() },
      {
        operation: 'pushRepository',
        delegate: 'pushRepository',
        capability: CHECKED_WRITE,
        call: manager => manager.pushRepository('public', 'Todo')
      }
    ];

    /** 下游开跑时看到的入口状态；看完就停 */
    const captureEntry = (harness: Harness, delegate: Delegate) => {
      const seen: { pending?: boolean; backendId?: string | null } = {};
      doubles.delegates[delegate].mockImplementation(async () => {
        seen.pending = harness.manager.remoteBackendPending;
        seen.backendId = harness.manager.remoteBackendId;
        throw new Error('stop after delegate');
      });
      return seen;
    };

    it.each(DEFERRED)(
      '$operation：本地同步记录都绑在同一个身份上时不问远端，以它为预期；本地身份照旧核对，入口结束就清掉',
      async ({ delegate, capability, call }) => {
        const harness = createHarness();
        Object.assign(harness.remoteAdapter, capability);
        doubles.remoteBackend.bound.mockResolvedValue('backend-a');
        const seen = captureEntry(harness, delegate);

        await call(harness.manager).catch(() => undefined);

        expect(doubles.remoteBackend.bind).not.toHaveBeenCalled();
        expect(doubles.remoteBackend.bindScopedIdentity).toHaveBeenCalledWith(harness.manager);
        expect(seen).toEqual({ pending: true, backendId: 'backend-a' });
        expect(harness.manager.remoteBackendPending).toBe(false);
        expect(harness.rx.grants.refresh).toHaveBeenCalledOnce();
      }
    );

    it.each(DEFERRED)('$operation：本地还没有一致绑定的身份时照旧进门就问', async ({ delegate, capability, call }) => {
      const harness = createHarness();
      Object.assign(harness.remoteAdapter, capability);
      doubles.remoteBackend.bound.mockResolvedValue(undefined);
      doubles.remoteBackend.bind.mockResolvedValue('backend-a');
      const seen = captureEntry(harness, delegate);

      await call(harness.manager).catch(() => undefined);

      expect(doubles.remoteBackend.bind).toHaveBeenCalledWith(harness.manager);
      expect(seen).toEqual({ pending: false, backendId: 'backend-a' });
    });

    it.each(DEFERRED)('$operation：适配器不能在请求里核对时照旧进门就问，不读本地绑定', async ({ delegate, call }) => {
      const harness = createHarness();
      doubles.remoteBackend.bind.mockResolvedValue('backend-a');
      captureEntry(harness, delegate);

      await call(harness.manager).catch(() => undefined);

      expect(doubles.remoteBackend.bound).not.toHaveBeenCalled();
      expect(doubles.remoteBackend.bind).toHaveBeenCalledWith(harness.manager);
    });

    it.each([
      {
        operation: 'pull 带仓库过滤',
        delegate: 'pull' as Delegate,
        call: (m: SyncManager) => m.pull({ repositoryFilter: ['Todo'] })
      },
      { operation: 'push', delegate: 'push' as Delegate, call: (m: SyncManager) => m.push() },
      { operation: 'sync', delegate: 'pull' as Delegate, call: (m: SyncManager) => m.sync() },
      {
        operation: 'syncRepository',
        delegate: 'syncRepository' as Delegate,
        call: (m: SyncManager) => m.syncRepository('public', 'Todo')
      }
    ])('$operation：第一次远端往返不在请求里核对，照旧进门就问', async ({ delegate, call }) => {
      const harness = createHarness();
      Object.assign(harness.remoteAdapter, EXCHANGE, CHECKED_WRITE);
      doubles.remoteBackend.bound.mockResolvedValue('backend-a');
      doubles.remoteBackend.bind.mockResolvedValue('backend-a');
      captureEntry(harness, delegate);

      await call(harness.manager).catch(() => undefined);

      expect(doubles.remoteBackend.bind).toHaveBeenCalledWith(harness.manager);
    });

    it('confirmRemoteBackend 只认预期的身份：认了就算这一次入口核对过', async () => {
      const harness = createHarness();
      Object.assign(harness.remoteAdapter, CHECKED_WRITE);
      doubles.remoteBackend.bound.mockResolvedValue('backend-a');
      const outcomes: unknown[] = [];
      const attempt = (backendId: string): unknown => {
        try {
          harness.manager.confirmRemoteBackend(backendId);
          return 'accepted';
        } catch (error) {
          return error;
        }
      };
      doubles.delegates.pushRepository.mockImplementation(async () => {
        outcomes.push(attempt('backend-b'));
        outcomes.push(harness.manager.remoteBackendPending);
        harness.manager.confirmRemoteBackend('backend-a');
        outcomes.push(harness.manager.remoteBackendPending);
        return createPushResult(0);
      });

      await harness.manager.pushRepository('public', 'Todo');

      expect(outcomes[0]).toBeInstanceOf(AiaoRxError);
      expect(outcomes.slice(1)).toEqual([true, false]);
    });
  });

  it('rebindRemoteBackend 在可写检出位上一进门就拒绝', async () => {
    const harness = createHarness();
    Object.assign(harness.rx, { worktreeTableSet: WorktreeTableSet.of('wt_a1', []) });

    await expect(harness.manager.rebindRemoteBackend()).rejects.toThrow(/^rebindRemoteBackend: .*可写检出位/);

    expect(doubles.remoteBackend.rebind).not.toHaveBeenCalled();
  });
});

describe('挂在可写检出位上的实例不同步（US-314 B1.4）', () => {
  const SHADOW = WorktreeTableSet.of('wt_a1', []);

  const mount = (harness: Harness, tableSet: WorktreeTableSet): void => {
    Object.assign(harness.rx, { worktreeTableSet: tableSet });
  };

  type Delegate = keyof typeof doubles.delegates;
  const GATED: ReadonlyArray<{
    operation: string;
    delegate: Delegate;
    call: (manager: SyncManager) => Promise<unknown>;
  }> = [
    { operation: 'syncBranches', delegate: 'syncBranches', call: manager => manager.syncBranches() },
    { operation: 'pull', delegate: 'pull', call: manager => manager.pull() },
    { operation: 'push', delegate: 'push', call: manager => manager.push() },
    { operation: 'sync', delegate: 'pull', call: manager => manager.sync() },
    {
      operation: 'pullRepository',
      delegate: 'pullRepository',
      call: manager => manager.pullRepository('public', 'Todo')
    },
    {
      operation: 'pushRepository',
      delegate: 'pushRepository',
      call: manager => manager.pushRepository('public', 'Todo')
    },
    {
      operation: 'syncRepository',
      delegate: 'syncRepository',
      call: manager => manager.syncRepository('public', 'Todo')
    },
    {
      operation: 'cleanupExpired',
      delegate: 'cleanupExpired',
      call: manager => manager.cleanupExpired('public', 'Todo')
    },
    { operation: 'bulkSync', delegate: 'bulkSync', call: manager => manager.bulkSync() }
  ];

  it.each(GATED)('$operation 一进门就拒绝，下游一步都不跑', async ({ operation, delegate, call }) => {
    const harness = createHarness();
    mount(harness, SHADOW);

    const error: unknown = await call(harness.manager).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxError);
    expect((error as Error).message).toMatch(new RegExp(`^${operation}: .*可写检出位.*wt_a1`));
    expect(doubles.delegates[delegate]).not.toHaveBeenCalled();
    expect(harness.history.syncing).not.toHaveBeenCalled();
    expect(harness.history.beginPullableSettlement).not.toHaveBeenCalled();
    expect(harness.history.clearUndoHistory).not.toHaveBeenCalled();
  });

  it('只读的状态查询照常', async () => {
    const harness = createHarness();
    mount(harness, SHADOW);
    doubles.delegates.checkRepositoryUpdates.mockResolvedValue({ hasUpdates: false, pendingCount: 0 });
    doubles.delegates.getRepositorySyncStatus.mockResolvedValue({ enabled: true, pullableCount: 0 });
    doubles.delegates.getAllRepositorySyncStatus.mockResolvedValue([]);

    await harness.manager.checkRepositoryUpdates('public', 'Todo');
    await harness.manager.getRepositorySyncStatus('public', 'Todo');
    await harness.manager.getAllRepositorySyncStatus();

    expect(doubles.delegates.checkRepositoryUpdates).toHaveBeenCalledTimes(1);
    expect(doubles.delegates.getRepositorySyncStatus).toHaveBeenCalledTimes(1);
    expect(doubles.delegates.getAllRepositorySyncStatus).toHaveBeenCalledTimes(1);
  });

  it('挂回主检出位之后照常同步', async () => {
    const harness = createHarness();
    mount(harness, SHADOW);
    await expect(harness.manager.pull()).rejects.toThrow(/可写检出位/);

    mount(harness, WorktreeTableSet.MAIN);
    doubles.delegates.pull.mockResolvedValue(createPullResult(0));
    await harness.manager.pull();

    expect(doubles.delegates.pull).toHaveBeenCalledTimes(1);
  });
});
