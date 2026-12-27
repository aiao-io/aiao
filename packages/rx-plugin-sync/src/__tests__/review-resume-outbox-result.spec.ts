import {
  type AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  createEntitySyncResolver,
  Entity,
  ENTITY_STATIC_TYPES,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  type SyncOptions,
  SyncStateHub,
  SyncType,
  WorktreeTableSet
} from '@aiao/rx';
import { PushInFlightRegistry } from '@aiao/rx-plugin-history';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { flushQueryCacheOutbox } from '../query-cache-outbox.js';
import { setupSyncListeners } from '../sync-listeners.js';
import type { SyncManager } from '../SyncManager.js';
import { noIdentityDeclared } from './fixtures/no-identity-declared.js';
import { detachedReachability } from './fixtures/reachability.js';

@Entity({
  name: 'ReviewOutboxArticle',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: { type: SyncType.QueryCache, local: { adapter: 'local' }, remote: { adapter: 'remote' } }
})
class ReviewOutboxArticle extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: string };
  title!: string;
}

const settleDetachedTasks = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** 出站重放和监听器均用原实现；系统仓储、远端 REST 和宿主事件源是接缝。 */
const createHarness = (failure?: Error) => {
  const namespace = getEntityMetadata(ReviewOutboxArticle).namespace;
  const syncRow = {
    id: `${namespace}:ReviewOutboxArticle:main`,
    namespace,
    entity: 'ReviewOutboxArticle',
    branchId: 'main',
    syncType: 'querycache',
    enabled: true,
    lastPushedChangeId: null
  } as AiaoRxSync;
  const change = {
    id: 1,
    namespace,
    entity: 'ReviewOutboxArticle',
    entityId: 'a',
    branchId: 'main',
    type: 'INSERT',
    remoteId: null,
    revertChangeId: null,
    patch: { title: 'queued' },
    inversePatch: null,
    createdAt: new Date('2026-10-04T00:00:00.000Z'),
    updatedAt: new Date('2026-10-04T00:00:00.000Z')
  } satisfies Partial<AiaoRxChange>;
  const pending = () => (syncRow.lastPushedChangeId === null || syncRow.lastPushedChangeId < 1 ? [change] : []);
  const branchRepo = { find: vi.fn(async () => [{ id: 'main', activated: true }]) };
  const changeRepo = { find: vi.fn(async () => pending()) };
  const syncRepo = {
    find: vi.fn(async () => [syncRow]),
    update: vi.fn(async (row: AiaoRxSync, patch: Partial<AiaoRxSync>) => Object.assign(row, patch))
  };
  const local = {
    getRepository: (type: unknown) => {
      if (type === AiaoRxBranch) return branchRepo;
      if (type === AiaoRxChange) return changeRepo;
      if (type === AiaoRxSync) return syncRepo;
      throw new Error('未授权的测试仓储');
    },
    upsertMany: vi.fn(() => of(undefined)),
    deleteByIds: vi.fn(() => of(undefined)),
    // 推进水位线在事务里先复查队列
    transaction: (run: (executor: unknown) => Promise<unknown>) =>
      run({ getRepository: (type: unknown) => local.getRepository(type) })
  };
  const remote = {
    fetchMetadata: vi.fn(() => of<{ id: string; updatedAt: string }[]>([])),
    findByIds: vi.fn(() => of<{ id: string; title: string }[]>([])),
    create: vi.fn((_entity: string, data: unknown) => (failure ? throwError(() => failure) : of(data)))
  };
  const connected$ = new BehaviorSubject(false);
  const reachability = detachedReachability();
  const syncState = new SyncStateHub({ online$: reachability.online$ });
  const reportSuccess = vi.spyOn(syncState, 'reportSuccess');
  const configSync: SyncOptions = {
    type: SyncType.QueryCache,
    local: { adapter: 'local' },
    remote: { adapter: 'remote' }
  };
  const rx = {
    config: { entities: [ReviewOutboxArticle], sync: configSync },
    entitySync: createEntitySyncResolver(configSync),
    connected$,
    reachability,
    syncState,
    localAdapter$: of(local),
    // 没换挂过的实例挂的是主表集，当前分支按它读；自动回推只在主检出位上跑（US-314 B1.4）
    worktreeTableSet: WorktreeTableSet.MAIN,
    worktreeTableSet$: of(WorktreeTableSet.MAIN),
    remoteAdapter$: of(remote),
    entityManager: { getRepository: () => ({ count: () => of(pending().length) }) },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    versionManager: {
      syncBridge: { pushInFlight: new PushInFlightRegistry(), refreshPushProgress: () => undefined }
    },
    ...noIdentityDeclared
  } as unknown as AiaoRx;
  const manager = { rx } as SyncManager;
  const listeners = setupSyncListeners(manager);
  const cleanup = () => {
    listeners.subscriptions.forEach(sub => sub.unsubscribe());
    listeners.removers.forEach(remove => remove());
    syncState.destroy();
    reachability.destroy();
    reportSuccess.mockRestore();
  };
  return { rx, namespace, connected$, syncRow, syncRepo, syncState, reportSuccess, local, remote, cleanup };
};

describe('评审复验：自动恢复必须消费 outbox 结构化失败', () => {
  it('REST 403 被真实 flush 转成 failures 后，不应宣布成功并清除错误', async () => {
    const failure = Object.assign(new Error('Forbidden'), { status: 403 });
    const ctx = createHarness(failure);
    try {
      const manual = await flushQueryCacheOutbox(ctx.rx, ctx.namespace, 'ReviewOutboxArticle');
      expect(manual.failures).toEqual([{ entityId: 'a', error: failure }]);
      expect(manual.watermark).toBeNull();
      ctx.syncState.reportError(new Error('上一轮错误'));
      ctx.connected$.next(true);
      await settleDetachedTasks();
      expect(ctx.remote.create).toHaveBeenCalledTimes(2);
      expect(ctx.syncRow.lastPushedChangeId).toBeNull();
      expect(ctx.syncState.snapshot.pendingCount).toBe(1);
      expect(ctx.syncState.snapshot.syncing).toBe(false);
      expect.soft(ctx.syncState.snapshot.lastError).toBe(failure);
      expect.soft(ctx.reportSuccess).not.toHaveBeenCalled();
    } finally {
      ctx.cleanup();
    }
  });

  it('网络失败被真实 flush 转成 failures 后，不应宣布成功', async () => {
    const failure = new TypeError('Failed to fetch');
    const ctx = createHarness(failure);
    try {
      ctx.connected$.next(true);
      await settleDetachedTasks();
      expect(ctx.remote.create).toHaveBeenCalledTimes(1);
      expect(ctx.syncRow.lastPushedChangeId).toBeNull();
      expect(ctx.syncState.snapshot.pendingCount).toBe(1);
      expect(ctx.syncState.snapshot.online).toBe(false);
      expect.soft(ctx.syncState.snapshot.lastError).toBe(failure);
      expect.soft(ctx.reportSuccess).not.toHaveBeenCalled();
    } finally {
      ctx.cleanup();
    }
  });

  // 抛出去的话只进 `reportError`；水位线已经过去，下一轮也判不出来，这个冲突就再没有机会告诉用户
  it('修缓存没有提交、水位线也退不回去时，冲突与错误都要上报，不应宣布成功', async () => {
    const ctx = createHarness();
    const reportConflict = vi.spyOn(ctx.syncState, 'reportConflict');
    const reportError = vi.spyOn(ctx.syncState, 'reportError');
    const [failed, stuck] = [new Error('disk I/O error'), new Error('watermark refused')];
    ctx.remote.fetchMetadata.mockReturnValue(of([{ id: 'a', updatedAt: '2026-10-05T00:00:00.000Z' }]));
    ctx.remote.findByIds.mockReturnValue(of([{ id: 'a', title: 'remote-winner' }]));
    ctx.local.upsertMany.mockReturnValue(throwError(() => failed));
    ctx.syncRepo.update
      .mockImplementationOnce(async (row, patch) => Object.assign(row, patch))
      .mockRejectedValueOnce(stuck);
    try {
      ctx.connected$.next(true);
      await settleDetachedTasks();
      expect(ctx.syncRow.lastPushedChangeId).toBe(1);
      expect(reportConflict).toHaveBeenCalledExactlyOnceWith({
        namespace: ctx.namespace,
        entity: 'ReviewOutboxArticle',
        entityId: 'a',
        winner: 'remote'
      });
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(AggregateError));
      expect(ctx.syncState.snapshot.lastError).toMatchObject({ errors: [failed, stuck], cause: failed });
      expect(ctx.reportSuccess).not.toHaveBeenCalled();
    } finally {
      ctx.cleanup();
    }
  });

  it('对照：REST 写成功推进水位后，才允许宣布成功并清除旧错误', async () => {
    const ctx = createHarness();
    try {
      ctx.syncState.reportError(new Error('上一轮错误'));
      ctx.connected$.next(true);
      await settleDetachedTasks();
      expect(ctx.remote.create).toHaveBeenCalledTimes(1);
      expect(ctx.syncRow.lastPushedChangeId).toBe(1);
      expect(ctx.syncState.snapshot.pendingCount).toBe(0);
      expect(ctx.syncState.snapshot.lastError).toBeNull();
      expect(ctx.reportSuccess).toHaveBeenCalledTimes(1);
    } finally {
      ctx.cleanup();
    }
  });
});
