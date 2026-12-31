import {
  AiaoRxBranch,
  AiaoRxChange,
  type AiaoRxEvent,
  AiaoRxPartialSyncError,
  AiaoRxSync,
  ConflictDetectedEvent,
  createEntitySyncResolver,
  Entity,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  PropertyType,
  type PullBatchRequest,
  type PullResult,
  RelationKind,
  type RemoteChange,
  type RuleGroup,
  type SwitchVersionActions,
  type SyncOptions,
  SyncType,
  WorktreeTableSet
} from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { pullBatch } from '../pull-batch.js';
import { type CutPage, leavesOwnBehind } from '../pull-cut-page.js';
import { rowKey } from '../pull-cycle.js';
import { RemoteBackendMismatchError } from '../remote-backend.js';
import type { SyncManager } from '../SyncManager.js';
import { createRacingBranchLog } from './fixtures/racing-branch-log.js';
import { createTransactionExecutorStub } from './fixtures/transaction-executor-stub.js';

const FULL_SYNC: SyncOptions = {
  type: SyncType.Full,
  local: { adapter: 'sqlite' },
  remote: { adapter: 'remote' }
};

const LOCAL_SYNC: SyncOptions = {
  type: SyncType.None,
  local: { adapter: 'sqlite' }
};

@Entity({
  name: 'PullBatchParent',
  properties: [{ name: 'value', type: PropertyType.string }]
})
class PullBatchParent extends EntityBase {
  value!: string;
}

@Entity({
  name: 'PullBatchChild',
  properties: [{ name: 'value', type: PropertyType.string }],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PullBatchParent',
      mappedProperty: 'children'
    }
  ]
})
class PullBatchChild extends EntityBase {
  value!: string;
  parent!: PullBatchParent;
  parentId!: string;
}

@Entity({
  name: 'PullBatchIdle',
  properties: [{ name: 'value', type: PropertyType.string }]
})
class PullBatchIdle extends EntityBase {
  value!: string;
}

@Entity({
  name: 'PullBatchNone',
  sync: {
    type: SyncType.None,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'remote' }
  },
  properties: [{ name: 'value', type: PropertyType.string }]
})
class PullBatchNone extends EntityBase {
  value!: string;
}

@Entity({
  name: 'PullBatchLocal',
  sync: LOCAL_SYNC,
  properties: [{ name: 'value', type: PropertyType.string }]
})
class PullBatchLocal extends EntityBase {
  value!: string;
}

@Entity({
  name: 'PullBatchFilter',
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'sqlite' },
    remote: {
      adapter: 'remote',
      filter: (): RuleGroup => ({ combinator: 'and', rules: [] })
    }
  },
  properties: [{ name: 'value', type: PropertyType.string }]
})
class PullBatchFilter extends EntityBase {
  value!: string;
}

@Entity({
  namespace: 'tenant',
  name: 'PullBatchParent',
  properties: [{ name: 'value', type: PropertyType.string }]
})
class TenantPullBatchParent extends EntityBase {
  value!: string;
}

type QueryRule = {
  field: string;
  operator: '=' | '>' | 'in';
  value: unknown;
};

type QueryOptions = {
  where?: {
    combinator: 'and' | 'or';
    rules: QueryRule[];
  };
  limit?: number;
  orderBy?: Array<{
    field: string;
    sort: 'asc' | 'desc';
  }>;
};

type PullChanges = (
  sinceId: number,
  limit: number,
  repositoryFilter?: string[],
  filter?: RuleGroup,
  branchId?: string
) => Promise<RemoteChange[]>;

type PullChangesBatch = (requests: PullBatchRequest[], limit: number, branchIds?: string[]) => Promise<RemoteChange[]>;

type MergeChanges = (actions: SwitchVersionActions, localChanges?: unknown, disableTriggers?: boolean) => Promise<void>;

interface HarnessOptions {
  entities: EntityType[];
  sync?: SyncOptions;
  syncRecords?: AiaoRxSync[];
  localChanges?: AiaoRxChange[];
  branchId?: string;
  branches?: AiaoRxBranch[];
  clientId?: string;
  batchChanges?: RemoteChange[];
  fallbackChanges?: (...args: Parameters<PullChanges>) => RemoteChange[] | Promise<RemoteChange[]>;
  useBatch?: boolean;
  /** 应用事务落在哪一套业务表上，不给就是主表集 */
  tableSet?: WorktreeTableSet;
  /** 业务表的本地行：拉取补齐外键环内的引用时查本地已有哪些（US-038） */
  entityRows?: ReadonlyMap<EntityType, { id: string }[]>;
}

interface RemoteChangeInput {
  id: number;
  namespace?: string;
  entity: string;
  entityId: string;
  type?: RemoteChange['type'];
  patch?: RemoteChange['patch'];
  inversePatch?: RemoteChange['inversePatch'];
  clientId?: string;
  localId?: number | null;
  branchId?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

function compareValues(left: unknown, right: unknown): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'string' && typeof right === 'string') return left.localeCompare(right);
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
  return 0;
}

function matchesRule(item: object, rule: QueryRule): boolean {
  const value = Reflect.get(item, rule.field) as unknown;

  if (rule.operator === '=') return Object.is(value, rule.value);
  if (rule.operator === '>') {
    return typeof value === 'number' && typeof rule.value === 'number' && value > rule.value;
  }
  if (rule.operator === 'in') {
    return Array.isArray(rule.value) && rule.value.some(candidate => Object.is(candidate, value));
  }

  return false;
}

function matchesWhere(item: object, where: NonNullable<QueryOptions['where']>): boolean {
  const matches = where.rules.map(rule => matchesRule(item, rule));
  return where.combinator === 'and' ? matches.every(Boolean) : matches.some(Boolean);
}

function filterItems<T extends { id: unknown }>(items: T[], options?: QueryOptions): T[] {
  const result = options?.where ? items.filter(item => matchesWhere(item, options.where!)) : [...items];
  const order = options?.orderBy?.[0];

  if (order) {
    const direction = order.sort === 'asc' ? 1 : -1;
    result.sort(
      (left, right) => direction * compareValues(Reflect.get(left, order.field), Reflect.get(right, order.field))
    );
  }

  return options?.limit == null ? result : result.slice(0, options.limit);
}

function createRepository<T extends { id: unknown }>(items: T[]) {
  return {
    find: vi.fn(async (options?: QueryOptions): Promise<T[]> => filterItems(items, options)),
    create: vi.fn(async (item: T): Promise<T> => {
      items.push(item);
      return item;
    }),
    update: vi.fn(async (item: T, patch: Partial<T>): Promise<T> => {
      Object.assign(item, patch);
      return item;
    })
  };
}

function createSyncRecord(
  entity: string,
  branchId: string,
  lastPullRemoteChangeId: number | null,
  lastPushedChangeId: number | null = null,
  namespace = 'public'
): AiaoRxSync {
  const record = Object.create(AiaoRxSync.prototype) as AiaoRxSync;
  record.id = `${namespace}:${entity}:${branchId}`;
  record.namespace = namespace;
  record.entity = entity;
  record.branchId = branchId;
  record.syncType = 'full';
  record.lastPushedChangeId = lastPushedChangeId;
  record.lastPushedAt = null;
  // 子分支上有水位、没有拉取时间，说的是「分出来时接过来的、自己还没拉过」；这里要的是拉过的分支
  record.lastPulledAt = branchId === 'main' || lastPullRemoteChangeId === null ? null : new Date(0);
  record.lastPullRemoteChangeId = lastPullRemoteChangeId;
  record.enabled = true;
  record.createdAt = new Date('2026-01-01T00:00:00.000Z');
  record.updatedAt = new Date('2026-01-01T00:00:00.000Z');
  return record;
}

function createLocalChange(id: number, entity: string, entityId: string, createdAt: Date): AiaoRxChange {
  const change = Object.create(AiaoRxChange.prototype) as AiaoRxChange;
  change.id = id;
  change.namespace = 'public';
  change.entity = entity;
  change.entityId = entityId as AiaoRxChange['entityId'];
  change.branchId = 'main';
  change.type = 'UPDATE';
  change.patch = { value: 'local' };
  change.inversePatch = { value: 'base' };
  change.remoteId = null;
  change.rejectedAt = null;
  change.revertChangeId = null;
  change.createdAt = createdAt;
  change.updatedAt = createdAt;
  return change;
}

function createBranch(id: string, parentId: string | null): AiaoRxBranch {
  const branch = Object.create(AiaoRxBranch.prototype) as AiaoRxBranch;
  branch.id = id;
  branch.parentId = parentId;
  branch.activated = id === 'feature';
  branch.local = true;
  branch.remote = true;
  branch.fromChangeId = null;
  branch.createdAt = new Date('2026-01-01T00:00:00.000Z');
  branch.updatedAt = new Date('2026-01-01T00:00:00.000Z');
  return branch;
}

function createRemoteChange(input: RemoteChangeInput): RemoteChange {
  const createdAt = input.createdAt ?? new Date(`2026-01-01T00:00:${String(input.id).padStart(2, '0')}.000Z`);

  return {
    id: input.id,
    namespace: input.namespace ?? 'public',
    entity: input.entity,
    entityId: input.entityId,
    branchId: input.branchId ?? 'main',
    type: input.type ?? 'UPDATE',
    patch: 'patch' in input ? input.patch : { value: `remote-${input.id}` },
    inversePatch: 'inversePatch' in input ? input.inversePatch : { value: `base-${input.id}` },
    clientId: input.clientId,
    localId: input.localId,
    createdAt,
    updatedAt: input.updatedAt ?? createdAt
  };
}

function createHarness(options: HarnessOptions) {
  const syncRecords = [...(options.syncRecords ?? [])];
  const localChanges = [...(options.localChanges ?? [])];
  const branches = [...(options.branches ?? [])];
  const syncRepository = createRepository(syncRecords);
  const changeRepository = createRepository(localChanges);
  const branchRepository = createRepository(branches);
  const mergeChanges = vi.fn<MergeChanges>(async () => undefined);
  const getRepository = vi.fn((EntityClass: unknown) => {
    if (EntityClass === AiaoRxSync) return syncRepository;
    if (EntityClass === AiaoRxChange) return changeRepository;
    if (EntityClass === AiaoRxBranch) return branchRepository;
    const rows = options.entityRows?.get(EntityClass as EntityType);
    if (rows) return createRepository(rows);
    // 有删除时会看本地还有没有行挂在下面：没列出来的业务表当作空表
    if (options.entities.includes(EntityClass as EntityType)) return createRepository([]);
    throw new Error('Unexpected local repository request');
  });
  // 直通替身：只记录调用与嵌套深度，失败时把水位线放回去；真正的回滚语义由适配器套件的集成测试覆盖
  // C2：事务回调收到 executor；替身把 getRepository / mergeChanges 转发回本 mock 适配器
  const transaction = vi.fn(async (fun: (executor: never) => Promise<unknown>) => {
    const marks = syncRecords.map(({ lastPullRemoteChangeId }) => lastPullRemoteChangeId);
    try {
      return await fun(
        createTransactionExecutorStub({ getRepository, mergeChanges, tableSet: options.tableSet }) as never
      );
    } catch (error) {
      marks.forEach((mark, index) => (syncRecords[index].lastPullRemoteChangeId = mark));
      throw error;
    }
  });
  const localAdapter = {
    getRepository,
    mergeChanges,
    transaction
  };
  const pullChanges = vi.fn<PullChanges>(async (...args) => options.fallbackChanges?.(...args) ?? []);
  const pullChangesBatch = vi.fn<PullChangesBatch>(async () => options.batchChanges ?? []);
  const remoteAdapter = options.useBatch === false ? { pullChanges } : { pullChanges, pullChangesBatch };
  const dispatchEvent = vi.fn<(event: AiaoRxEvent) => void>();
  // 落库之前的远端身份核对；按记录比对的本体在 remote-backend.spec.ts
  const verifyRemoteBackend = vi.fn<() => Promise<void>>(async () => undefined);
  const branchId = options.branchId ?? 'main';
  const vm = {
    rx: {
      entitySync: createEntitySyncResolver(options.sync ?? FULL_SYNC),
      config: {
        entities: options.entities,
        sync: options.sync ?? FULL_SYNC
      },
      context: { clientId: options.clientId ?? 'local-client' },
      dispatchEvent
    },
    getRemoteRepositories: vi.fn(async () => ({ adapter: remoteAdapter })),
    getLocalRepositories: vi.fn(async () => ({ adapter: localAdapter })),
    getCurrentBranch: vi.fn(async () => ({ id: branchId })),
    verifyRemoteBackend
  } as unknown as SyncManager;

  return {
    vm,
    syncRecords,
    localChanges,
    syncRepository,
    changeRepository,
    branchRepository,
    localAdapter,
    transaction,
    pullChanges,
    pullChangesBatch,
    mergeChanges,
    dispatchEvent,
    verifyRemoteBackend
  };
}

describe('pullBatch 生产路径', () => {
  it('rejects before touching adapters when the remote adapter is not configured', async () => {
    const harness = createHarness({ entities: [PullBatchParent], sync: LOCAL_SYNC });

    await expect(pullBatch(harness.vm)).rejects.toThrow('Remote adapter not configured.');

    expect(harness.vm.getRemoteRepositories).not.toHaveBeenCalled();
    expect(harness.vm.getLocalRepositories).not.toHaveBeenCalled();
  });

  it('returns an empty result when none, local, and filter repositories are all skipped', async () => {
    const harness = createHarness({ entities: [PullBatchNone, PullBatchLocal, PullBatchFilter] });

    const result = await pullBatch(harness.vm, { limit: 5 });

    expect(result).toEqual({
      pulled: 0,
      pulledRecords: 0,
      compacted: 0,
      applied: 0,
      hasMore: false,
      conflictsResolved: 0,
      conflictsDeferred: 0,
      persistedProgress: false,
      historyInvalidated: false,
      failures: []
    });
    expect(harness.syncRepository.find).not.toHaveBeenCalled();
    expect(harness.syncRepository.create).not.toHaveBeenCalled();
    expect(harness.pullChangesBatch).not.toHaveBeenCalled();
    expect(harness.pullChanges).not.toHaveBeenCalled();
  });

  // US-236：系统表不带自己的 `sync`，跟随库级 Full 被判成能拉取，此前各建一条同步记录、各占批量请求里的一个条件；
  // 它们是 `log: false` 的本地簿记表，远端日志里永远没有它们的行
  it('系统表跟随库级 Full 也不进批量拉取：不建同步记录，不进请求', async () => {
    const harness = createHarness({ entities: [AiaoRxBranch, AiaoRxChange, AiaoRxSync] });

    const result = await pullBatch(harness.vm, { limit: 5 });

    expect(result).toMatchObject({ pulled: 0, hasMore: false, failures: [] });
    expect(harness.syncRepository.create).not.toHaveBeenCalled();
    expect(harness.pullChangesBatch).not.toHaveBeenCalled();
    expect(harness.pullChanges).not.toHaveBeenCalled();
  });

  it('uses per-repository watermarks, dependency order, compaction, conflict merge, and watermark updates', async () => {
    const parentSync = createSyncRecord('PullBatchParent', 'main', 10);
    const childSync = createSyncRecord('PullBatchChild', 'main', 20, 100);
    const idleSync = createSyncRecord('PullBatchIdle', 'main', null);
    const ownMapped = createLocalChange(
      101,
      'PullBatchParent',
      'parent-own-mapped',
      new Date('2026-01-01T00:00:01.000Z')
    );
    const childPending = createLocalChange(102, 'PullBatchChild', 'child-1', new Date('2026-01-01T00:00:10.000Z'));
    const batchChanges = [
      createRemoteChange({ id: 21, entity: 'PullBatchChild', entityId: 'child-1' }),
      createRemoteChange({ id: 9, entity: 'PullBatchParent', entityId: 'parent-stale' }),
      createRemoteChange({ id: 19, entity: 'PullBatchChild', entityId: 'child-stale' }),
      createRemoteChange({
        id: 22,
        entity: 'PullBatchChild',
        entityId: 'child-1',
        patch: { status: 'done' },
        inversePatch: { status: 'todo' },
        clientId: 'other-client'
      }),
      createRemoteChange({
        id: 11,
        entity: 'PullBatchParent',
        entityId: 'parent-own-no-local-id',
        clientId: 'local-client',
        localId: null
      }),
      createRemoteChange({
        id: 12,
        entity: 'PullBatchParent',
        entityId: 'parent-own-mapped',
        clientId: 'local-client',
        localId: 101
      }),
      createRemoteChange({
        id: 13,
        entity: 'PullBatchParent',
        entityId: 'parent-cancelled',
        type: 'INSERT',
        patch: { value: 'temporary' },
        inversePatch: null
      }),
      createRemoteChange({
        id: 14,
        entity: 'PullBatchParent',
        entityId: 'parent-cancelled',
        type: 'DELETE',
        patch: null,
        inversePatch: null,
        clientId: 'other-client'
      })
    ];
    const harness = createHarness({
      entities: [PullBatchChild, PullBatchIdle, PullBatchLocal, PullBatchParent],
      syncRecords: [parentSync, childSync, idleSync],
      localChanges: [ownMapped, childPending],
      batchChanges
    });

    const result = await pullBatch(harness.vm, { limit: 4, fetchAll: false });

    expect(harness.pullChangesBatch).toHaveBeenCalledWith(
      [
        { namespace: 'public', entity: 'PullBatchParent', sinceId: 10 },
        { namespace: 'public', entity: 'PullBatchChild', sinceId: 20 },
        { namespace: 'public', entity: 'PullBatchIdle', sinceId: 0 }
      ],
      12,
      ['main']
    );
    expect(result).toEqual({
      pulled: 6,
      pulledRecords: 6,
      compacted: 3,
      applied: 1,
      hasMore: true,
      conflictsResolved: 1,
      conflictsDeferred: 0,
      persistedProgress: true,
      historyInvalidated: true,
      failures: []
    });
    expect(ownMapped.remoteId).toBe(12);
    expect(childPending.remoteId).toBe(22);
    expect(parentSync.lastPullRemoteChangeId).toBe(14);
    expect(childSync.lastPullRemoteChangeId).toBe(22);
    expect(parentSync.lastPulledAt).toBeInstanceOf(Date);
    expect(childSync.lastPulledAt).toBeInstanceOf(Date);
    expect(harness.syncRepository.update.mock.calls.map(([record]) => record.entity)).toEqual([
      'PullBatchParent',
      'PullBatchChild'
    ]);
    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);

    const [actions, localChanges, disableTriggers] = harness.mergeChanges.mock.calls[0];
    expect([...actions.updates]).toEqual([
      [
        getAiaoRxChangeKey(batchChanges[0]!),
        {
          patch: { value: 'remote-21', status: 'done' },
          inversePatch: { value: 'base-21', status: 'todo' }
        }
      ]
    ]);
    expect(actions.inserts.size).toBe(0);
    expect(actions.deletes.size).toBe(0);
    expect(localChanges).toBeUndefined();
    expect(disableTriggers).toBe(true);
    expect(harness.dispatchEvent.mock.calls[0]?.[0]).toBeInstanceOf(ConflictDetectedEvent);

    expect(idleSync.lastPullRemoteChangeId).toBeNull();
    expect(harness.syncRepository.create).not.toHaveBeenCalled();
  });

  /**
   * 批量拉取此前写死 `new LWWConflictResolver()`，调用方给的解决器完全够不着 ——
   * 同一个自定义策略走 `pullRepository` 生效、走 `pull()` 默认的批量路径静默失效。
   * 上一个用例是不给裁决器的基线：逐个字段合并。这里换成 KEEP_LOCAL，裁决器必须被问到，结果跟着变：
   * 本机没推的都留着，别人改过、本机没动过的字段照样落库——水位越过去之后不会再交来第二次。
   */
  it('批量拉取使用调用方传入的冲突解决器，而不是写死的 LWW', async () => {
    const childSync = createSyncRecord('PullBatchChild', 'main', 20, 100);
    const childPending = createLocalChange(102, 'PullBatchChild', 'child-1', new Date('2026-01-01T00:00:10.000Z'));
    const conflicting = createRemoteChange({
      id: 22,
      entity: 'PullBatchChild',
      entityId: 'child-1',
      patch: { status: 'done' },
      inversePatch: { status: 'todo' },
      clientId: 'other-client'
    });
    const harness = createHarness({
      entities: [PullBatchChild],
      syncRecords: [childSync],
      localChanges: [childPending],
      batchChanges: [conflicting]
    });
    const resolve = vi.fn(async () => ({ type: 'KEEP_LOCAL' }) as const);

    const result = await pullBatch(harness.vm, { limit: 4, conflictResolver: { resolve } });

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ pulled: 1, applied: 1, conflictsResolved: 1 });
    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
    const [actions] = harness.mergeChanges.mock.calls[0];
    expect([...actions.updates.values()].map(({ patch }) => patch)).toEqual([{ status: 'done' }]);
    expect(childPending).toMatchObject({ remoteId: null, revertChangeId: null });
  });

  it('keeps same-named entities isolated by namespace', async () => {
    const publicSync = createSyncRecord('PullBatchParent', 'main', 0);
    const tenantSync = createSyncRecord('PullBatchParent', 'main', 0, null, 'tenant');
    const batchChanges = [
      createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'public-record' }),
      createRemoteChange({
        id: 2,
        namespace: 'tenant',
        entity: 'PullBatchParent',
        entityId: 'tenant-record'
      })
    ];
    const harness = createHarness({
      entities: [PullBatchParent, TenantPullBatchParent],
      syncRecords: [publicSync, tenantSync],
      batchChanges
    });

    await pullBatch(harness.vm);

    expect(harness.pullChangesBatch).toHaveBeenCalledWith(
      [
        { namespace: 'public', entity: 'PullBatchParent', sinceId: 0 },
        { namespace: 'tenant', entity: 'PullBatchParent', sinceId: 0 }
      ],
      2000,
      ['main']
    );
    expect(harness.syncRepository.update.mock.calls.map(([record]) => record.id)).toEqual([
      'public:PullBatchParent:main',
      'tenant:PullBatchParent:main'
    ]);
    expect(harness.mergeChanges.mock.calls.map(([actions]) => [...actions.updates.keys()])).toEqual([
      [getAiaoRxChangeKey(batchChanges[0]!), getAiaoRxChangeKey(batchChanges[1]!)]
    ]);
  });

  it('does not replay own changes without a local mapping and still advances the watermark', async () => {
    const parentSync = createSyncRecord('PullBatchParent', 'main', null);
    const harness = createHarness({
      entities: [PullBatchParent],
      syncRecords: [parentSync],
      batchChanges: [
        createRemoteChange({
          id: 1,
          entity: 'PullBatchParent',
          entityId: 'own-without-local-id',
          clientId: 'local-client',
          localId: null
        }),
        createRemoteChange({
          id: 2,
          entity: 'PullBatchParent',
          entityId: 'own-missing-local-record',
          clientId: 'local-client',
          localId: 404
        })
      ]
    });

    const result = await pullBatch(harness.vm);

    expect(result).toEqual({
      pulled: 2,
      pulledRecords: 2,
      compacted: 0,
      applied: 0,
      hasMore: false,
      conflictsResolved: 0,
      conflictsDeferred: 0,
      // 只回填了 remoteId、推进了水位线：applied=0 但写已经提交
      persistedProgress: true,
      historyInvalidated: false,
      failures: []
    });
    expect(harness.pullChangesBatch).toHaveBeenCalledWith(
      [{ namespace: 'public', entity: 'PullBatchParent', sinceId: 0 }],
      1000,
      ['main']
    );
    // 一次认自己推的，一次看有没有先放着没写的
    expect(harness.changeRepository.find).toHaveBeenCalledTimes(2);
    expect(harness.changeRepository.update).not.toHaveBeenCalled();
    expect(harness.mergeChanges).not.toHaveBeenCalled();
    expect(harness.syncRecords[0]?.lastPullRemoteChangeId).toBe(2);
  });

  /**
   * RXD-067：fallback 对「每个仓库 × 每个祖先分支」分别取 `limit` 条后直接 `flat()`，
   * 水位线却推到合并结果的最大 id。某个分支的高 id 会把水位推过另一个分支尚未消费的低 id，
   * 那些变更从此被 `c.id > lastPullRemoteChangeId` 永久跳过。
   *
   * 场景：limit=2，feature 分支有 100/101，main 分支有 1/2/3/4（本轮只返回 1/2）。
   * 修复前水位被推到 101，main 的 3/4 再也拉不到。
   */
  it('does not let a high-id ancestor branch push the watermark past another branch pending changes', async () => {
    const parentSync = createSyncRecord('PullBatchParent', 'feature', 0);
    const harness = createHarness({
      entities: [PullBatchParent],
      syncRecords: [parentSync],
      branchId: 'feature',
      branches: [createBranch('feature', 'main'), createBranch('main', null)],
      useBatch: false,
      fallbackChanges: (_sinceId, limitArg, _entities, _filter, ancestorBranchId) => {
        const ids = ancestorBranchId === 'feature' ? [100, 101] : [1, 2, 3, 4];
        return ids
          .slice(0, limitArg)
          .map(id =>
            createRemoteChange({ id, entity: 'PullBatchParent', entityId: `p-${id}`, branchId: ancestorBranchId })
          );
      }
    });

    await pullBatch(harness.vm, { limit: 2 });

    // 只能消费全局排序后的前 limit 条（main 的 1/2），水位不得跳到 feature 的 101
    expect(harness.syncRecords[0]?.lastPullRemoteChangeId).toBe(2);
  });

  // 降级路径上每条分支一次请求，各自一个快照：main 读完之后、feature 取快照之前别人先后提交了 101 与 102
  it('降级路径：两条分支的读取之间有人提交，水位线推过去的变更一条都不漏', async () => {
    const late = (id: number, branchId: string) =>
      createRemoteChange({ id, entity: 'PullBatchParent', entityId: `p-${id}`, branchId });
    const { read } = createRacingBranchLog({
      firstBranch: 'main',
      late: [late(101, 'main'), late(102, 'feature')]
    });
    const harness = createHarness({
      entities: [PullBatchParent],
      syncRecords: [createSyncRecord('PullBatchParent', 'feature', 100)],
      branchId: 'feature',
      branches: [createBranch('feature', 'main'), createBranch('main', null)],
      useBatch: false,
      fallbackChanges: (sinceId, limit, _entities, _filter, ancestorBranchId) => read(sinceId, limit, ancestorBranchId)
    });

    const first = await pullBatch(harness.vm, { limit: 10 });
    const second = await pullBatch(harness.vm, { limit: 10 });

    expect(first.pulled + second.pulled).toBe(2);
    expect(harness.syncRecords[0]?.lastPullRemoteChangeId).toBe(102);
  });

  it('falls back to every repository and ancestor branch when batch pull is unavailable', async () => {
    const parentSync = createSyncRecord('PullBatchParent', 'feature', 3);
    const childSync = createSyncRecord('PullBatchChild', 'feature', 7);
    const harness = createHarness({
      entities: [PullBatchChild, PullBatchParent],
      syncRecords: [parentSync, childSync],
      branchId: 'feature',
      branches: [createBranch('feature', 'main'), createBranch('main', null)],
      useBatch: false
    });

    const result = await pullBatch(harness.vm, { limit: 2 });

    expect(harness.pullChangesBatch).not.toHaveBeenCalled();
    expect(harness.pullChanges.mock.calls).toEqual([
      [3, 2, ['public:PullBatchParent'], undefined, 'feature'],
      [3, 2, ['public:PullBatchParent'], undefined, 'main'],
      [7, 2, ['public:PullBatchChild'], undefined, 'feature'],
      [7, 2, ['public:PullBatchChild'], undefined, 'main']
    ]);
    // 血缘逐级读两次，一次看有没有旧版本建的、没接过进度的分支，一次读分叉点
    expect(harness.branchRepository.find).toHaveBeenCalledTimes(4);
    expect(result).toEqual({
      pulled: 0,
      pulledRecords: 0,
      compacted: 0,
      applied: 0,
      hasMore: false,
      conflictsResolved: 0,
      conflictsDeferred: 0,
      persistedProgress: false,
      historyInvalidated: false,
      failures: []
    });
  });

  /**
   * `pull({ fetchAll: true })` 是文档化的公开 API（SyncManager.ts 的 @example），
   * pull.ts 也把它透传进了 pullBatch —— 但 pullBatch 从来没读过这个字段，
   * 调用方以为拉全了，实际只拉了一批。
   */
  describe('fetchAll', () => {
    /** 每轮只返回 limit 条、且随水位线推进的远端桩 */
    const createPagedHarness = (total: number) => {
      const harness = createHarness({
        entities: [PullBatchParent],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0)],
        branches: [createBranch('main', null)]
      });
      const all = Array.from({ length: total }, (_, i) =>
        createRemoteChange({ id: i + 1, entity: 'PullBatchParent', entityId: `parent-${i + 1}` })
      );
      harness.pullChangesBatch.mockImplementation(async (requests, limit) => {
        const sinceId = requests[0]?.sinceId ?? 0;
        return all.filter(change => change.id > sinceId).slice(0, limit);
      });
      return harness;
    };

    it('fetchAll 为真时循环拉取直到远端排空', async () => {
      const harness = createPagedHarness(3);

      const result = await pullBatch(harness.vm, { limit: 1, fetchAll: true });

      expect(result.pulled).toBe(3);
      expect(result.hasMore).toBe(false);
      // 3 轮取数 + 1 轮确认排空
      expect(harness.pullChangesBatch).toHaveBeenCalledTimes(4);
    });

    it('不传 fetchAll 时维持单批语义，并如实报告 hasMore', async () => {
      const harness = createPagedHarness(3);

      const result = await pullBatch(harness.vm, { limit: 1 });

      expect(result.pulled).toBe(1);
      expect(result.hasMore).toBe(true);
      expect(harness.pullChangesBatch).toHaveBeenCalledTimes(1);
    });

    /**
     * 逐轮拉取时中途失败：前几轮已经落库且水位线已推进。
     * 把原始错误裸抛出去，调用方不知道已经应用了多少 —— 重试从新水位线继续，
     * 中间那段既不重放也不告警。
     */
    it('中途失败时带回已完成部分的统计', async () => {
      const harness = createPagedHarness(3);
      let round = 0;
      const boom = new Error('remote exploded');
      harness.mergeChanges.mockImplementation(async () => {
        round++;
        if (round > 1) throw boom;
        return undefined;
      });

      const error = await pullBatch(harness.vm, { limit: 1, fetchAll: true }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AiaoRxPartialSyncError);
      const partial = error as AiaoRxPartialSyncError<PullResult>;
      expect(partial.cause).toBe(boom);
      // 第一轮已应用，必须如实回报
      expect(partial.result.applied).toBe(1);
    });

    it('一条都没应用就失败时，照常抛原始错误', async () => {
      const harness = createPagedHarness(3);
      const boom = new Error('remote exploded');
      harness.mergeChanges.mockRejectedValue(boom);

      await expect(pullBatch(harness.vm, { limit: 1, fetchAll: true })).rejects.toBe(boom);
      expect(harness.syncRecords[0]?.lastPullRemoteChangeId).toBe(0);
    });

    describe('一页截在了几条变更中间，写不下去', () => {
      /** 每次向远端要几条 */
      const limitsOf = (harness: ReturnType<typeof createHarness>): number[] =>
        harness.pullChangesBatch.mock.calls.map(([, limit]) => limit);

      it('连后面的一起拉、一起写，每次加倍', async () => {
        const harness = createPagedHarness(4);
        harness.mergeChanges.mockImplementation(async ({ updates }) => {
          if (updates.size < 3) throw new Error('FOREIGN KEY constraint failed');
        });

        const result = await pullBatch(harness.vm, { limit: 1 });

        expect(limitsOf(harness)).toEqual([1, 2, 4]);
        expect(result).toMatchObject({ pulled: 4, applied: 4, hasMore: true });
        expect(harness.syncRecords[0]?.lastPullRemoteChangeId).toBe(4);
      });

      it('后面没有了：不再拉，原样抛出', async () => {
        const harness = createPagedHarness(3);
        const boom = new Error('CHECK constraint failed');
        harness.mergeChanges.mockRejectedValue(boom);

        await expect(pullBatch(harness.vm, { limit: 5 })).rejects.toBe(boom);
        expect(limitsOf(harness)).toEqual([5]);
      });

      it('并到 16 页还写不下去：原样抛出', async () => {
        const harness = createPagedHarness(100);
        const boom = new Error('CHECK constraint failed');
        harness.mergeChanges.mockRejectedValue(boom);

        await expect(pullBatch(harness.vm, { limit: 1 })).rejects.toBe(boom);
        expect(limitsOf(harness)).toEqual([1, 2, 4, 8, 16]);
      });

      it('提交了、只是没写进持久存储：不重来', async () => {
        const harness = createPagedHarness(3);
        const lost = Object.assign(new Error('quota'), { code: 'DURABILITY_LOST' });
        const run = harness.transaction.getMockImplementation()!;
        harness.transaction.mockImplementation(async fun => {
          await run(fun);
          throw lost;
        });

        const error = await pullBatch(harness.vm, { limit: 1 }).catch((e: unknown) => e);

        expect((error as AiaoRxPartialSyncError<PullResult>).cause).toBe(lost);
        expect((error as AiaoRxPartialSyncError<PullResult>).result).toMatchObject({ pulled: 1, applied: 1 });
        expect(limitsOf(harness)).toEqual([1]);
      });
    });

    // 别人删了父行，本机重新建过它、往里放了东西，都推上去了：删除在这一页，重新建的在下一页。
    // 单独写这一页，自己放的东西在本地跟着没了；自己推的拉到了也不写，就再也回不来
    it('要删的父行里有本机推上去的东西、还排在后面：连后面的一起写', async () => {
      const mine = Object.assign(createLocalChange(7, 'PullBatchChild', 'mine', new Date()), {
        type: 'INSERT',
        patch: { parentId: 'parent' },
        remoteId: 4
      });
      const harness = createHarness({
        entities: [PullBatchParent, PullBatchChild],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0), createSyncRecord('PullBatchChild', 'main', 0)],
        branches: [createBranch('main', null)],
        localChanges: [mine]
      });
      const parent = { entity: 'PullBatchParent', entityId: 'parent' };
      const all = [
        createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'other' }),
        createRemoteChange({ id: 2, ...parent, type: 'DELETE', patch: null, inversePatch: { value: 'v' } }),
        createRemoteChange({ id: 3, ...parent, type: 'INSERT', patch: { value: 'v' }, inversePatch: null }),
        createRemoteChange({ id: 4, entity: 'PullBatchChild', entityId: 'mine', clientId: 'local-client', localId: 7 })
      ];
      harness.pullChangesBatch.mockImplementation(async ([{ sinceId }], limit) =>
        all.filter(change => change.id > sinceId).slice(0, limit)
      );

      await pullBatch(harness.vm, { limit: 1 });

      expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
      const [actions] = harness.mergeChanges.mock.calls[0];
      expect(actions.deletes.size).toBe(0);
      expect(harness.syncRecords.map(({ lastPullRemoteChangeId }) => lastPullRemoteChangeId)).toEqual([3, 4]);
    });

    it('父行是按值找到的、变更里看不出是哪一行：本机推上去的那一行自己要跟着没了，也连后面的一起写', async () => {
      const mine = createLocalChange(7, 'PullBatchChild', 'mine', new Date());
      const page: CutPage = {
        graph: new Map(),
        changes: [createRemoteChange({ id: 2, entity: 'PullBatchParent', entityId: 'old', type: 'DELETE' })],
        through: 2,
        branchIds: ['main'],
        clientId: 'local-client',
        changeRepo: { find: async () => [mine] },
        endangered: async () => [{ key: rowKey('public', 'PullBatchChild', 'mine') }]
      };
      expect(await leavesOwnBehind(page)).toBe(true);
      expect(await leavesOwnBehind({ ...page, endangered: async () => [] })).toBe(false);
    });

    // 入口只核对一次：远端在第一轮之后被重建，第二轮拉到的是新库的一段，水位线却按旧库的 id 推进。
    it('每一轮落库之前再核对远端身份：核对不过的那一轮不落库，水位线停在上一轮', async () => {
      const harness = createPagedHarness(3);
      const mismatch = new RemoteBackendMismatchError('backend-b', ['backend-a']);
      harness.verifyRemoteBackend.mockResolvedValueOnce(undefined).mockRejectedValueOnce(mismatch);

      const error = await pullBatch(harness.vm, { limit: 1, fetchAll: true }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AiaoRxPartialSyncError);
      expect((error as AiaoRxPartialSyncError<PullResult>).cause).toBe(mismatch);
      expect((error as AiaoRxPartialSyncError<PullResult>).result).toMatchObject({ applied: 1 });
      expect(harness.syncRecords[0]?.lastPullRemoteChangeId).toBe(1);
      expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
      const [, secondFetchAt] = harness.pullChangesBatch.mock.invocationCallOrder;
      const [, secondVerifyAt] = harness.verifyRemoteBackend.mock.invocationCallOrder;
      expect(secondFetchAt).toBeLessThan(secondVerifyAt);
    });

    // 确认排空的那一轮什么都没交回：没有要证明出处的数据，不为它多打一次远端。
    it('远端什么都没交回的那一轮不核对', async () => {
      const harness = createPagedHarness(2);

      await pullBatch(harness.vm, { limit: 1, fetchAll: true });

      expect(harness.pullChangesBatch).toHaveBeenCalledTimes(3);
      expect(harness.verifyRemoteBackend).toHaveBeenCalledTimes(2);
    });

    /**
     * RXD-031：`applied` 不是「已持久化」的全集。回填自己推送变更的 `remoteId`、
     * 推进 `lastPullRemoteChangeId` 都是已提交的写入，但它们一条 `applied` 都不产生。
     * 只看 `applied` 会把「水位线已前移」的轮次判成「什么都没发生」，裸抛原始错误 ——
     * 调用方重试从新水位线继续，中间那段既不重放也不告警。
     */
    it('只回填 remoteId、推进水位线的轮次也算已持久化进度', async () => {
      const localChange = createLocalChange(7, 'PullBatchParent', 'own-1', new Date('2026-01-01T00:00:00.000Z'));
      const harness = createHarness({
        entities: [PullBatchParent],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0)],
        branches: [createBranch('main', null)],
        localChanges: [localChange]
      });
      const boom = new Error('remote exploded');
      const all = [
        createRemoteChange({
          id: 1,
          entity: 'PullBatchParent',
          entityId: 'own-1',
          clientId: 'local-client',
          localId: 7
        }),
        createRemoteChange({ id: 2, entity: 'PullBatchParent', entityId: 'other-1' })
      ];
      harness.pullChangesBatch.mockImplementation(async (requests, limit) => {
        const sinceId = requests[0]?.sinceId ?? 0;
        return all.filter(change => change.id > sinceId).slice(0, limit);
      });
      harness.mergeChanges.mockRejectedValue(boom);

      const error = await pullBatch(harness.vm, { limit: 1, fetchAll: true }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AiaoRxPartialSyncError);
      const partial = error as AiaoRxPartialSyncError<PullResult>;
      expect(partial.cause).toBe(boom);
      // 第一轮只回填了 remoteId：没有实体数据变化，但水位线已经推进
      expect(partial.result.applied).toBe(0);
      expect(partial.result.persistedProgress).toBe(true);
      expect(partial.result.historyInvalidated).toBe(false);
      expect(localChange.remoteId).toBe(1);
    });

    /**
     * RXD-031：远端变更被压缩全抵消（INSERT → DELETE）时 `pulled > 0` 但 `applied === 0`，
     * 本地实体数据一个字节都没变。此时不能声称历史边界失效。
     */
    it('远端变更全被压缩抵消时不标记历史边界失效', async () => {
      const harness = createHarness({
        entities: [PullBatchParent],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0)],
        branches: [createBranch('main', null)],
        batchChanges: [
          createRemoteChange({
            id: 1,
            entity: 'PullBatchParent',
            entityId: 'ghost',
            type: 'INSERT',
            patch: { value: 'ghost' },
            inversePatch: null
          }),
          createRemoteChange({
            id: 2,
            entity: 'PullBatchParent',
            entityId: 'ghost',
            type: 'DELETE',
            patch: null,
            inversePatch: null
          })
        ]
      });

      const result = await pullBatch(harness.vm);

      expect(result.pulled).toBe(2);
      expect(result.applied).toBe(0);
      expect(result.persistedProgress).toBe(true);
      expect(result.historyInvalidated).toBe(false);
      expect(harness.mergeChanges).not.toHaveBeenCalled();
    });
  });

  /**
   * 逐仓库应用 + 逐仓库推进水位线：第 k 个仓库失败时前 k-1 个的数据与水位线都已落库，
   * 重试从新水位线继续，中间那段静默消失。整批必须在一个事务里。
   */
  describe('原子性', () => {
    it('整批仓库的应用与水位线推进在同一个事务内', async () => {
      const parentSync = createSyncRecord('PullBatchParent', 'main', 0);
      const childSync = createSyncRecord('PullBatchChild', 'main', 0);
      const harness = createHarness({
        entities: [PullBatchParent, PullBatchChild],
        syncRecords: [parentSync, childSync],
        branches: [createBranch('main', null)],
        batchChanges: [
          createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'parent-1' }),
          createRemoteChange({ id: 2, entity: 'PullBatchChild', entityId: 'child-1' })
        ]
      });

      let depth = 0;
      const depthAtEachMerge: number[] = [];
      harness.transaction.mockImplementation(async (fun: (executor: never) => Promise<unknown>) => {
        depth++;
        try {
          return await fun(
            createTransactionExecutorStub({
              getRepository: harness.localAdapter.getRepository,
              mergeChanges: harness.mergeChanges
            }) as never
          );
        } finally {
          depth--;
        }
      });
      harness.mergeChanges.mockImplementation(async () => {
        depthAtEachMerge.push(depth);
        return undefined;
      });

      await pullBatch(harness.vm, { limit: 10 });

      expect(harness.transaction).toHaveBeenCalledTimes(1);
      expect(depthAtEachMerge).toEqual([1]);
    });

    /** 父表与子表分两次写，删旧父行会把还没挪走的子行级联带走；交给适配器的必须是一整批 */
    it('旧父行的删除与子行的改挂一次交给适配器', async () => {
      const removed = createRemoteChange({
        id: 1,
        entity: 'PullBatchParent',
        entityId: 'parent-old',
        type: 'DELETE',
        patch: null
      });
      const moved = createRemoteChange({ id: 2, entity: 'PullBatchChild', entityId: 'child-1' });
      const harness = createHarness({
        entities: [PullBatchParent, PullBatchChild],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0), createSyncRecord('PullBatchChild', 'main', 0)],
        branches: [createBranch('main', null)],
        batchChanges: [removed, moved]
      });

      const result = await pullBatch(harness.vm, { limit: 10 });

      expect(result.applied).toBe(2);
      expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
      const [actions] = harness.mergeChanges.mock.calls[0];
      expect([...actions.deletes.keys()]).toEqual([getAiaoRxChangeKey(removed)]);
      expect([...actions.updates.keys()]).toEqual([getAiaoRxChangeKey(moved)]);
    });

    it('远端拉取发生在事务之外，不把网络往返圈进事务窗口', async () => {
      const harness = createHarness({
        entities: [PullBatchParent],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0)],
        branches: [createBranch('main', null)],
        batchChanges: [createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'parent-1' })]
      });

      let inTransaction = false;
      let pullDuringTransaction = false;
      harness.transaction.mockImplementation(async (fun: (executor: never) => Promise<unknown>) => {
        inTransaction = true;
        try {
          return await fun(
            createTransactionExecutorStub({
              getRepository: harness.localAdapter.getRepository,
              mergeChanges: harness.mergeChanges
            }) as never
          );
        } finally {
          inTransaction = false;
        }
      });
      harness.pullChangesBatch.mockImplementation(async () => {
        if (inTransaction) pullDuringTransaction = true;
        return [createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'parent-1' })];
      });

      await pullBatch(harness.vm, { limit: 10 });

      expect(harness.pullChangesBatch).toHaveBeenCalled();
      expect(pullDuringTransaction).toBe(false);
    });

    // 拉取跑到一半时实例换挂到了可写检出位（US-314 B1.4）：排在换挂之后的应用事务落在检出位那套表上，
    // 接着写就是把主检出位那条分支的远端变更写进检出位的表。事务里先核对表集，一行都不写、水位线不动。
    it('应用事务落在可写检出位那套表上时，写之前整批拒绝', async () => {
      const harness = createHarness({
        entities: [PullBatchParent],
        syncRecords: [createSyncRecord('PullBatchParent', 'main', 0)],
        branches: [createBranch('main', null)],
        batchChanges: [createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'parent-1' })],
        tableSet: WorktreeTableSet.of('wt_a1', [])
      });

      await expect(pullBatch(harness.vm, { limit: 10 })).rejects.toThrow(/^pull: .*可写检出位.*wt_a1/);

      expect(harness.mergeChanges).not.toHaveBeenCalled();
      expect(harness.syncRepository.update).not.toHaveBeenCalled();
      expect(harness.changeRepository.update).not.toHaveBeenCalled();
    });
  });
});

// RXD-029：批量拉取按 syncType 内联跳过（none/local/filter），从不看 `enabled`
describe('pullBatch 尊重 AiaoRxSync.enabled（RXD-029）', () => {
  it('skips repositories whose sync record is disabled', async () => {
    const disabled = createSyncRecord('PullBatchParent', 'main', 0);
    disabled.enabled = false;
    const harness = createHarness({
      entities: [PullBatchParent],
      syncRecords: [disabled],
      branches: [createBranch('main', null)],
      batchChanges: [createRemoteChange({ id: 1, entity: 'PullBatchParent', entityId: 'parent-1' })]
    });

    const result = await pullBatch(harness.vm, { limit: 5 });

    expect(result.pulled).toBe(0);
    expect(harness.pullChangesBatch).not.toHaveBeenCalled();
    expect(harness.pullChanges).not.toHaveBeenCalled();
  });
});

// 双向一对一：BatchCycleOwner.card 可空 ↔ BatchCycleCard.owner 非空（与 shop 的 User.idCard ↔ IdCard.owner 同形）
@Entity({
  name: 'BatchCycleOwner',
  properties: [{ name: 'value', type: PropertyType.string }],
  relations: [
    {
      name: 'card',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'BatchCycleCard',
      mappedProperty: 'owner',
      nullable: true
    }
  ]
})
class BatchCycleOwner extends EntityBase {}

@Entity({
  name: 'BatchCycleCard',
  properties: [{ name: 'value', type: PropertyType.string }],
  relations: [{ name: 'owner', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'BatchCycleOwner', mappedProperty: 'card' }]
})
class BatchCycleCard extends EntityBase {}

describe('pullBatch 补齐外键环内的引用（US-038 AC#13）', () => {
  const cycleSyncRecords = () => [
    createSyncRecord('BatchCycleOwner', 'main', null),
    createSyncRecord('BatchCycleCard', 'main', null)
  ];
  const ownerInsert = createRemoteChange({
    id: 5,
    entity: 'BatchCycleOwner',
    entityId: 'u1',
    type: 'INSERT',
    patch: { id: 'u1', value: 'owner', cardId: 'c1' },
    inversePatch: null
  });
  const cardInsert = createRemoteChange({
    id: 6,
    entity: 'BatchCycleCard',
    entityId: 'c1',
    type: 'INSERT',
    patch: { id: 'c1', value: 'card', ownerId: 'u1' },
    inversePatch: null
  });

  it('一页在环中间截断（持有人引用的证件不在本页、本地也没有）：事务之前从证件仓库续拉，两行在一个事务里落库', async () => {
    const harness = createHarness({
      entities: [BatchCycleCard, BatchCycleOwner],
      syncRecords: cycleSyncRecords(),
      entityRows: new Map([
        [BatchCycleCard, []],
        [BatchCycleOwner, []]
      ])
    });
    harness.pullChangesBatch.mockResolvedValueOnce([ownerInsert]).mockResolvedValueOnce([cardInsert]);

    const result = await pullBatch(harness.vm, { limit: 1 });

    expect(harness.pullChangesBatch).toHaveBeenCalledTimes(2);
    expect(harness.pullChangesBatch.mock.calls[1][0]).toEqual([
      { namespace: 'public', entity: 'BatchCycleCard', sinceId: 0 }
    ]);
    expect(harness.pullChangesBatch.mock.invocationCallOrder[1]).toBeLessThan(
      harness.transaction.mock.invocationCallOrder[0]
    );
    expect(harness.transaction).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ pulled: 2, failures: [] });
  });

  it('引用的证件本地已有：不续拉', async () => {
    const harness = createHarness({
      entities: [BatchCycleCard, BatchCycleOwner],
      syncRecords: cycleSyncRecords(),
      entityRows: new Map([
        [BatchCycleCard, [{ id: 'c1' }]],
        [BatchCycleOwner, []]
      ])
    });
    harness.pullChangesBatch.mockResolvedValueOnce([ownerInsert]);

    const result = await pullBatch(harness.vm, { limit: 1 });

    expect(harness.pullChangesBatch).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ pulled: 1, failures: [] });
  });
});
