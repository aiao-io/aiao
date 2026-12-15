import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  createEntitySyncResolver,
  type IAiaoRxChange,
  type IRepository,
  type RemoteMergeResult,
  type SwitchVersionActions,
  SyncType,
  type TransactionExecutor,
  type TransactionExecutorFun,
  WorktreeTableSet
} from '@aiao/rx';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { pushRepository } from '../push-repository.js';
import type { SyncManager } from '../SyncManager.js';
import { createBranchRepositoryStub } from './fixtures/branch-repository-stub.js';
import { emptyPushInFlight } from './fixtures/push-inflight.js';
import { User } from './fixtures/test-entities.js';

type QueryRule = { field: string; operator: string; value: unknown };
type QueryOptions = {
  where?: { rules: QueryRule[] };
  orderBy?: Array<{ field: string; sort: 'asc' | 'desc' }>;
};
type LegacyMergeChanges = (
  actions: SwitchVersionActions,
  branchId?: string,
  changes?: IAiaoRxChange[]
) => Promise<RemoteMergeResult>;
interface RemoteAdapterStub {
  mergeChanges: LegacyMergeChanges;
}

function createChange(
  id: number,
  type: AiaoRxChange['type'],
  patch: AiaoRxChange['patch'],
  inversePatch: AiaoRxChange['inversePatch'],
  entityId: string = '11111111-1111-1111-1111-111111111111'
): AiaoRxChange {
  const change = Object.create(AiaoRxChange.prototype) as AiaoRxChange;
  change.id = id;
  change.namespace = 'public';
  change.entity = 'User';
  change.entityId = entityId as AiaoRxChange['entityId'];
  change.branchId = 'main';
  change.type = type;
  change.patch = patch;
  change.inversePatch = inversePatch;
  change.remoteId = null;
  change.rejectedAt = null;
  change.revertChangeId = null;
  change.createdAt = new Date(`2026-01-01T00:00:0${id}.000Z`);
  change.updatedAt = new Date(`2026-01-01T00:00:0${id}.000Z`);
  return change;
}

function createSyncRecord(): AiaoRxSync {
  const record = Object.create(AiaoRxSync.prototype) as AiaoRxSync;
  record.id = 'public:User:main';
  record.namespace = 'public';
  record.entity = 'User';
  record.branchId = 'main';
  record.syncType = 'full';
  record.lastPushedChangeId = null;
  record.lastPushedAt = null;
  record.lastPulledAt = null;
  record.lastPullRemoteChangeId = null;
  record.enabled = true;
  record.createdAt = new Date('2026-01-01T00:00:00.000Z');
  record.updatedAt = new Date('2026-01-01T00:00:00.000Z');
  return record;
}

function matchesRules(change: AiaoRxChange, rules: QueryRule[]): boolean {
  return rules.every(rule => {
    const value = change[rule.field as keyof AiaoRxChange];
    if (rule.operator === '=') return value === rule.value;
    if (rule.operator === '>') return typeof value === 'number' && typeof rule.value === 'number' && value > rule.value;
    if (rule.operator === '<=')
      return typeof value === 'number' && typeof rule.value === 'number' && value <= rule.value;
    if (rule.operator === 'in') return Array.isArray(rule.value) && rule.value.includes(value);
    throw new Error(`Unsupported operator: ${rule.operator}`);
  });
}

function createSyncManager(localChanges: AiaoRxChange[], remoteAdapter: RemoteAdapterStub) {
  const syncRecord = createSyncRecord();
  const syncRepo = {
    find: vi.fn(async () => [syncRecord]),
    create: vi.fn(async (record: AiaoRxSync) => record),
    update: vi.fn(async (record: AiaoRxSync, patch: Partial<AiaoRxSync>) => {
      Object.assign(record, patch);
      return record;
    })
  } as unknown as IRepository<typeof AiaoRxSync>;

  const changeRepo = {
    find: vi.fn(async (options?: QueryOptions) => {
      const rules = options?.where?.rules ?? [];
      const result = localChanges.filter(change => matchesRules(change, rules));
      return options?.orderBy?.[0]?.sort === 'desc' ? [...result].reverse() : result;
    })
  } as unknown as IRepository<typeof AiaoRxChange>;

  const branchRepo = createBranchRepositoryStub();
  const saveMany = vi.fn(async (changes: AiaoRxChange[]) => changes);
  const localAdapter = {
    getRepository: vi.fn((entityType: unknown) => {
      if (entityType === AiaoRxSync) return syncRepo;
      if (entityType === AiaoRxChange) return changeRepo;
      if (entityType === AiaoRxBranch) return branchRepo;
      throw new Error('Unexpected repository request');
    }),
    saveMany
  };
  const transaction = vi.fn(async <T>(fun: TransactionExecutorFun<T>): Promise<T> => {
    const executor = {
      getRepository: localAdapter.getRepository,
      saveMany,
      tableSet: WorktreeTableSet.MAIN
    } as unknown as TransactionExecutor;
    return await fun(executor);
  });
  Object.assign(localAdapter, { transaction });

  const vm = {
    rx: {
      entitySync: createEntitySyncResolver({
        type: SyncType.Full,
        local: { adapter: 'local' },
        remote: { adapter: 'remote' }
      }),
      config: {
        entities: [User],
        sync: {
          type: SyncType.Full,
          local: { adapter: 'local' },
          remote: { adapter: 'remote' }
        }
      },
      context: { clientId: 'local-client' },
      dispatchEvent: vi.fn(),
      // 核心的系统表解析（`getLocalSystemRepositories` / `getCurrentBranch`）认的是这两条流，
      // 不是 `SyncManager.getLocalRepositories()` —— 同一个替身适配器，换个入口暴露。
      localAdapter$: of(localAdapter),
      // 没换挂过的实例挂的是主表集，当前分支按它读（US-314 B1.4）
      worktreeTableSet: WorktreeTableSet.MAIN,
      remoteAdapter$: of(remoteAdapter)
    },
    getRemoteRepositories: vi.fn(async () => ({ adapter: remoteAdapter })),
    getLocalRepositories: vi.fn(async () => ({ adapter: localAdapter })),
    history: { captureUndoHistory: () => () => undefined },
    getCurrentBranch: vi.fn(async () => ({ id: 'main', activated: true })),
    pushInFlight: emptyPushInFlight(),
    // 回执落库之前的远端身份核对；本文件只测推送协议，按记录比对的本体在 remote-backend.spec.ts
    verifyRemoteBackend: vi.fn(async () => undefined)
  } as unknown as SyncManager;

  return { vm, saveMany, syncRecord };
}

describe('pushRepository sync protocol', () => {
  it('uses mergeChanges with complete source history as the only push protocol', async () => {
    const insert = createChange(1, 'INSERT', { id: 'entity-1', name: 'before' }, null);
    const update = createChange(2, 'UPDATE', { name: 'after' }, { name: 'before' });
    const mergeChanges = vi.fn<LegacyMergeChanges>(async () => ({
      maxChangeId: 102,
      results: [
        { localId: 1, status: 'applied', remoteId: 101 },
        { localId: 2, status: 'applied', remoteId: 102 }
      ]
    }));
    const { vm, saveMany, syncRecord } = createSyncManager([insert, update], { mergeChanges });

    const result = await pushRepository(vm, 'public', 'User', { includeRelated: false });

    expect(result).toMatchObject({ pushed: 1, compacted: 1, originalCount: 2, failed: 0 });
    expect(mergeChanges).toHaveBeenCalledTimes(1);
    const [actions, branchId, sourceChanges] = mergeChanges.mock.calls[0];
    expect(branchId).toBe('main');
    expect(actions.inserts).toHaveLength(1);
    expect(actions.updates).toHaveLength(0);
    expect(sourceChanges).toEqual([insert, update]);
    expect(insert.remoteId).toBe(101);
    expect(update.remoteId).toBe(102);
    expect(saveMany).toHaveBeenCalledWith([insert, update]);
    expect(syncRecord.lastPushedChangeId).toBe(2);
  });

  it('batches compacted actions while preserving each batch source history', async () => {
    const firstEntityId = '11111111-1111-1111-1111-111111111111';
    const secondEntityId = '22222222-2222-2222-2222-222222222222';
    const thirdEntityId = '33333333-3333-3333-3333-333333333333';
    const changes = [
      createChange(1, 'INSERT', { id: firstEntityId, name: 'before' }, null, firstEntityId),
      createChange(2, 'UPDATE', { name: 'after' }, { name: 'before' }, firstEntityId),
      createChange(3, 'INSERT', { id: secondEntityId, name: 'second' }, null, secondEntityId),
      createChange(4, 'INSERT', { id: thirdEntityId, name: 'third' }, null, thirdEntityId)
    ];
    const mergeChanges = vi.fn<LegacyMergeChanges>(async (_actions, _branchId, sourceChanges) => {
      if (sourceChanges === undefined) throw new Error('Expected source changes');
      return {
        results: sourceChanges.map(change => ({
          localId: change.id,
          status: 'applied' as const,
          remoteId: 100 + change.id
        }))
      };
    });
    const { vm, syncRecord } = createSyncManager(changes, { mergeChanges });

    const result = await pushRepository(vm, 'public', 'User', { batchSize: 2, includeRelated: false });

    expect(result).toMatchObject({ pushed: 3, compacted: 1, originalCount: 4, failed: 0 });
    expect(mergeChanges).toHaveBeenCalledTimes(2);
    expect(mergeChanges.mock.calls.map(([actions]) => actions.inserts.size)).toEqual([2, 1]);
    expect(mergeChanges.mock.calls.map(([, , sourceChanges]) => sourceChanges?.map(change => change.id))).toEqual([
      [1, 2, 3],
      [4]
    ]);
    expect(changes.map(change => change.remoteId)).toEqual([101, 102, 103, 104]);
    expect(syncRecord.lastPushedChangeId).toBe(4);
  });
});
