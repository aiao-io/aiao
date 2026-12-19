import {
  type AiaoRx,
  AiaoRxPartialSyncError,
  type PullResult,
  SyncBeginEvent,
  SyncCompleteEvent,
  SyncErrorEvent
} from '@aiao/rx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BulkSyncResult } from '../bulk-sync.js';
import { pullBatch } from '../pull-batch.js';
import type { PullRepositoryResult } from '../pull-repository.js';
import { pull } from '../pull.js';
import { pushBranch } from '../push-branch.js';
import type { PushRepositoryResult } from '../push-repository.js';
import { push } from '../push.js';
import type { SyncRepositoryResult } from '../sync-repository.js';
import type { SyncManager } from '../SyncManager.js';

vi.mock('../pull-batch.js', () => ({ pullBatch: vi.fn() }));
vi.mock('../push-branch.js', () => ({ pushBranch: vi.fn() }));

const repository = { namespace: 'public', entity: 'Todo' };

function createPullResult(overrides: Partial<PullRepositoryResult> = {}): PullRepositoryResult {
  return {
    repository,
    pulled: 0,
    pulledRecords: 0,
    compacted: 0,
    applied: 0,
    hasMore: false,
    conflictsResolved: 0,
    conflictsDeferred: 0,
    persistedProgress: false,
    historyInvalidated: false,
    failures: [],
    ...overrides
  };
}

function createPushResult(overrides: Partial<PushRepositoryResult> = {}): PushRepositoryResult {
  return {
    repository,
    pushed: 0,
    rejected: 0,
    failed: 0,
    compacted: 0,
    originalCount: 0,
    failures: [],
    ...overrides
  };
}

function createSyncResult(
  pullResult: PullRepositoryResult = createPullResult(),
  pushResult: PushRepositoryResult = createPushResult()
): SyncRepositoryResult {
  return {
    pullResult,
    pushResult,
    persistedProgress: pullResult.persistedProgress,
    historyInvalidated: pullResult.historyInvalidated
  };
}

/**
 * @param adapter - 远端适配器名，省略即"未配置远端"
 * @param entities - 注册的实体类。`entities` 在 `AiaoRxConfig` 里是必填项
 * （`rx.interface.ts`：dbName + entities 是初始化前置条件），`pull()` 会遍历它
 * 去找 `syncType === 'filter'` 的仓库补拉，所以桩里不能缺。
 */
function createHarness(adapter?: string, entities: unknown[] = []) {
  const dispatchEvent = vi.fn();
  const rx = {
    config: { entities, sync: { remote: { adapter } } },
    dispatchEvent
  } as unknown as AiaoRx;
  // pull / push 已经排在同步队列里，逐仓库走不排队的那一个（排队就是等自己）
  const bulkSync = vi.fn();
  const vm = { rx, bulkSyncInSession: bulkSync } as unknown as SyncManager;
  return { bulkSync, dispatchEvent, vm };
}

function createBulkResult(results: BulkSyncResult['results']): BulkSyncResult {
  return {
    succeeded: results.filter(result => result.success).length,
    failed: results.filter(result => !result.success).length,
    results,
    durationMs: 1
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(pushBranch).mockResolvedValue({ synced: 0, skipped: [], forkPointPending: false });
});

describe('pull / push 入口的聚合与事件派发', () => {
  it('rejects pull and push before dispatch when no remote adapter is configured', async () => {
    const { dispatchEvent, vm } = createHarness();

    await expect(pull(vm)).rejects.toThrow('Remote adapter not configured.');
    await expect(push(vm)).rejects.toThrow('Remote adapter not configured.');
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('uses pullBatch without a repository filter and dispatches begin and complete events', async () => {
    const { dispatchEvent, vm } = createHarness('remote');
    const result: PullResult = {
      pulled: 4,
      pulledRecords: 4,
      compacted: 1,
      applied: 3,
      hasMore: true,
      conflictsResolved: 2,
      conflictsDeferred: 1,
      persistedProgress: true,
      historyInvalidated: true,
      failures: []
    };
    vi.mocked(pullBatch).mockResolvedValue(result);

    await expect(pull(vm, { limit: 25, fetchAll: true })).resolves.toEqual(result);
    // 远端登记为分区的仓库每次 pull 只查一次，交给批量拉取跳过；这个宿主没有可同步的实体，
    // 也就没有拉取补不齐的外键环要排除（US-038）
    expect(pullBatch).toHaveBeenCalledWith(vm, {
      limit: 25,
      fetchAll: true,
      bucketedRepositories: new Set(),
      excludedRepositories: new Set()
    });
    expect(dispatchEvent.mock.calls[0]?.[0]).toBeInstanceOf(SyncBeginEvent);
    expect(dispatchEvent.mock.calls[1]?.[0]).toBeInstanceOf(SyncCompleteEvent);
  });

  // RXD-031 B：失败仓库此前被静默跳过，聚合结果仍当作成功返回；
  // 现在必须抛出携带已应用进度的 AiaoRxPartialSyncError（success 但缺 result 的稀疏项仍照常忽略）
  it('aggregates pull results but surfaces a failed repository as AiaoRxPartialSyncError carrying accumulated progress', async () => {
    const { bulkSync, vm } = createHarness('remote');
    const repoError = new Error('failed');
    bulkSync.mockResolvedValue(
      createBulkResult([
        {
          repository,
          success: true,
          result: createSyncResult(
            createPullResult({
              pulled: 8,
              pulledRecords: 3,
              compacted: 2,
              applied: 6,
              hasMore: true,
              conflictsResolved: 3,
              conflictsDeferred: 1,
              persistedProgress: true,
              historyInvalidated: true
            })
          )
        },
        { repository, success: true, result: createSyncResult() },
        { repository, success: false, error: repoError },
        { repository, success: true }
      ])
    );

    const thrown: unknown = await pull(vm, { repositoryFilter: ['Todo'] }).catch(error => error);

    expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
    expect((thrown as AiaoRxPartialSyncError).cause).toBe(repoError);
    expect((thrown as AiaoRxPartialSyncError<PullResult>).result).toEqual({
      pulled: 8,
      pulledRecords: 3,
      compacted: 2,
      applied: 6,
      hasMore: true,
      conflictsResolved: 3,
      conflictsDeferred: 1,
      persistedProgress: true,
      historyInvalidated: true,
      failures: [{ repository, error: repoError }]
    });
  });

  it('dispatches a pull error event and preserves the original rejection', async () => {
    const { dispatchEvent, vm } = createHarness('remote');
    const error = new Error('pull failed');
    vi.mocked(pullBatch).mockRejectedValue(error);

    await expect(pull(vm)).rejects.toBe(error);
    expect(dispatchEvent.mock.calls[1]?.[0]).toBeInstanceOf(SyncErrorEvent);
  });

  it('aggregates push results, applies batch size, and counts failed repositories', async () => {
    const { bulkSync, dispatchEvent, vm } = createHarness('remote');
    // 「本轮没推任何东西」的真实形状是 emptyPushResult（各计数为 0），
    // 不是一个缺字段的对象 —— PushRepositoryResult 的计数字段都是必填。
    const sparseResult: SyncRepositoryResult = createSyncResult();
    bulkSync.mockResolvedValue(
      createBulkResult([
        {
          repository,
          success: true,
          result: createSyncResult(
            undefined,
            createPushResult({ pushed: 7, failed: 2, compacted: 3, originalCount: 12 })
          )
        },
        { repository, success: true, result: sparseResult },
        { repository, success: false, error: new Error('failed') },
        { repository, success: true }
      ])
    );

    // failed 的单位是**变更条数**，不是仓库数：把失败仓库折算成 failed += 1 会让
    // `originalCount = pushed + failed + rejected + compacted` 这条恒等式失真。失败改为结构化保留。
    await expect(push(vm, { batchSize: 50 })).resolves.toEqual({
      pushed: 7,
      rejected: 0,
      failed: 2,
      compacted: 3,
      originalCount: 12,
      failures: [{ repository, error: expect.any(Error) }]
    });
    expect(pushBranch).toHaveBeenCalledWith(vm);
    expect(bulkSync).toHaveBeenCalledWith({ operation: 'push', repositories: undefined, push: { batchSize: 50 } });
    expect(dispatchEvent.mock.calls[0]?.[0]).toBeInstanceOf(SyncBeginEvent);
    expect(dispatchEvent.mock.calls[1]?.[0]).toBeInstanceOf(SyncCompleteEvent);
  });

  it('dispatches a push error event and preserves the original rejection', async () => {
    const { bulkSync, dispatchEvent, vm } = createHarness('remote');
    const error = new Error('push failed');
    vi.mocked(pushBranch).mockRejectedValue(error);

    await expect(push(vm)).rejects.toBe(error);
    expect(bulkSync).not.toHaveBeenCalled();
    expect(dispatchEvent.mock.calls[1]?.[0]).toBeInstanceOf(SyncErrorEvent);
  });
});
