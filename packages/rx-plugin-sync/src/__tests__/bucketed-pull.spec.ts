import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  Entity,
  EntityBase,
  getAiaoRxChangeKey,
  getAiaoRxEntityIdentityKey,
  parseAiaoRxChangeKey,
  PropertyType,
  RelationKind,
  WorktreeTableSet,
  type BucketReadPage,
  type Conflict,
  type ConflictResolver,
  type EntityType,
  type RemoteChange,
  type RuleGroup,
  type SwitchVersionActions
} from '@aiao/rx';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { AiaoRxBucketCleanupBlockedError } from '../bucket-cleanup-blocked-error.js';
import { prefetchBuckets } from '../bucket-exchange.js';
import { pullBucketedRepositoryIfSupported } from '../bucketed-pull.js';
import { RemoteBackendMismatchError } from '../remote-backend.js';
import { AiaoRxSyncBucketProgress, AiaoRxSyncBucketRow } from '../scoped-sync.entity.js';
import { filterFingerprint } from '../scoped-sync.js';
import type { SyncManager } from '../SyncManager.js';
import { createRacingBranchLog } from './fixtures/racing-branch-log.js';

@Entity({
  name: 'BucketPullItem',
  properties: [
    { name: 'value', type: PropertyType.string },
    { name: 'active', type: PropertyType.boolean }
  ]
})
class BucketPullItem extends EntityBase {
  value!: string;
  active!: boolean;
}

/** 引用分区实体的本地行：非空多对一，默认 `ON DELETE RESTRICT`，被引用的行删不掉 */
@Entity({
  name: 'BucketPullChild',
  properties: [{ name: 'note', type: PropertyType.string }],
  relations: [
    { name: 'item', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'BucketPullItem', mappedProperty: 'children' }
  ]
})
class BucketPullChild extends EntityBase {
  note!: string;
  itemId!: string;
}

interface QueryRule {
  field: string;
  operator: string;
  value?: unknown;
}

interface QueryOptions {
  where?: { rules?: QueryRule[] };
  orderBy?: { field: string; sort: 'asc' | 'desc' }[];
}

interface HarnessOptions {
  buckets: string[];
  snapshotRows: Record<string, Record<string, unknown>[]>;
  changes: Record<string, RemoteChange[]>;
  snapshotPoint?: number;
  localChanges?: AiaoRxChange[];
  entities?: Record<string, unknown>[];
}

interface BucketHarness {
  sm: SyncManager;
  adapter: {
    getCallerBuckets: ReturnType<typeof vi.fn>;
    getEntitySyncInfo: ReturnType<typeof vi.fn>;
    getBucketSnapshotPoint: ReturnType<typeof vi.fn>;
    getBucketChangeCount: ReturnType<typeof vi.fn>;
    pullBucketSnapshot: ReturnType<typeof vi.fn>;
    pullBucketChanges: ReturnType<typeof vi.fn>;
  };
  repoSync: AiaoRxSync;
  progress: AiaoRxSyncBucketProgress[];
  mappings: AiaoRxSyncBucketRow[];
  entities: Record<string, unknown>[];
  /** 引用分区行的本地行（{@link BucketPullChild}） */
  children: Record<string, unknown>[];
  changes: AiaoRxChange[];
  localAdapter: {
    executor: { tableSet: WorktreeTableSet };
    transaction: Mock<(callback: (executor: unknown) => Promise<unknown>) => Promise<unknown>>;
  };
}

const identityKey = (value: unknown): string => String(value);

const createSyncRecord = (): AiaoRxSync =>
  Object.assign(Object.create(AiaoRxSync.prototype) as AiaoRxSync, {
    id: 'public:BucketPullItem:main',
    namespace: 'public',
    entity: 'BucketPullItem',
    branchId: 'main',
    syncType: 'filter',
    lastPushedChangeId: null,
    lastPushedAt: null,
    lastPulledAt: null,
    lastPullRemoteChangeId: null,
    remoteBackendId: 'backend-test',
    enabled: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
  });

const createChange = (
  id: number,
  entityId: string,
  type: RemoteChange['type'],
  patch: Record<string, unknown> | null,
  beforeData?: Record<string, unknown> | null,
  afterData?: Record<string, unknown> | null,
  bucket = 'public'
): RemoteChange =>
  ({
    id,
    namespace: 'public',
    entity: 'BucketPullItem',
    entityId,
    branchId: 'main',
    type,
    patch,
    inversePatch: type === 'INSERT' ? null : { value: 'old' },
    beforeData,
    afterData,
    bucket,
    createdAt: new Date(`2026-01-01T00:00:${String(id).padStart(2, '0')}.000Z`),
    updatedAt: new Date(`2026-01-01T00:00:${String(id).padStart(2, '0')}.000Z`)
  }) as RemoteChange;

/** 与参考 SQL 的 rx_pull_bucket_snapshot 同语义：按 id 升序，从上一页最后一个 id 之后接着取 */
const snapshotPage = (
  rows: Record<string, unknown>[],
  afterId: string | null,
  limit: number
): Record<string, unknown>[] =>
  [...rows]
    .sort((left, right) => String(left['id']).localeCompare(String(right['id'])))
    .filter(item => afterId === null || String(item['id']) > afterId)
    .slice(0, limit);

const createHarness = (options: HarnessOptions): BucketHarness => {
  const repoSync = createSyncRecord();
  const progress: AiaoRxSyncBucketProgress[] = [];
  const mappings: AiaoRxSyncBucketRow[] = [];
  const changes = [...(options.localChanges ?? [])];
  const entities = [...(options.entities ?? [])];
  const children: Record<string, unknown>[] = [];
  const branches = [
    { id: 'feature', parentId: 'main', fromChangeId: 100 },
    { id: 'main', parentId: null }
  ];
  const allRows = (EntityType: unknown): unknown[] => {
    if (EntityType === AiaoRxSyncBucketProgress) return progress;
    if (EntityType === AiaoRxSyncBucketRow) return mappings;
    if (EntityType === AiaoRxChange) return changes;
    if (EntityType === AiaoRxSync) return [repoSync];
    if (EntityType === AiaoRxBranch) return branches;
    if (EntityType === BucketPullItem) return entities;
    if (EntityType === BucketPullChild) return children;
    throw new Error('Unexpected repository request');
  };

  const matches = (row: unknown, rule: QueryRule): boolean => {
    const actual = Reflect.get(row as object, rule.field);
    if (rule.operator === '=') return actual === rule.value;
    if (rule.operator === '>') return typeof actual === 'number' && actual > Number(rule.value);
    if (rule.operator === 'in') {
      const values = Array.isArray(rule.value) ? rule.value : [];
      return values.some(value => value === actual || String(value) === String(actual));
    }
    throw new Error(`Unsupported test operator ${rule.operator}`);
  };

  const repositoryFor = (EntityType: unknown) => {
    const rows = allRows(EntityType);
    return {
      find: vi.fn(async (options: unknown) => {
        const query = (options ?? {}) as QueryOptions;
        const rules = query.where?.rules ?? [];
        const result = rows.filter(row => rules.every(rule => matches(row, rule)));
        for (const order of query.orderBy ?? []) {
          result.sort((left, right) => {
            const leftValue = Reflect.get(left as object, order.field);
            const rightValue = Reflect.get(right as object, order.field);
            const compared = String(leftValue).localeCompare(String(rightValue));
            return order.sort === 'asc' ? compared : -compared;
          });
        }
        return result;
      }),
      create: vi.fn(async (row: unknown) => {
        rows.push(row);
        return row;
      }),
      update: vi.fn(async (row: unknown, patch: Record<string, unknown>) => {
        Object.assign(row as object, patch);
        return row;
      }),
      remove: vi.fn(async (row: unknown) => {
        const index = rows.indexOf(row);
        if (index >= 0) rows.splice(index, 1);
        return row;
      })
    };
  };

  const repositories = new Map<unknown, ReturnType<typeof repositoryFor>>();
  const getRepository = (EntityType: unknown) => {
    const existing = repositories.get(EntityType);
    if (existing) return existing;
    const repository = repositoryFor(EntityType);
    repositories.set(EntityType, repository);
    return repository;
  };

  const mergeChanges = vi.fn(async (actions: SwitchVersionActions) => {
    const apply = (key: string, patch: Record<string, unknown> | null, operation: 'upsert' | 'delete') => {
      const [, , entityId] = parseAiaoRxChangeKey(key);
      const index = entities.findIndex(entity => identityKey(entity['id']) === identityKey(entityId));
      if (operation === 'delete') {
        // 与真实本地库一致：被 RESTRICT 外键引用的行删不掉，整个事务失败
        if (children.some(child => identityKey(child['itemId']) === identityKey(entityId))) {
          throw new Error('FOREIGN KEY constraint failed');
        }
        if (index >= 0) entities.splice(index, 1);
        return;
      }
      if (!patch) return;
      if (index >= 0) Object.assign(entities[index], patch);
      else entities.push({ ...patch });
    };
    for (const [key, action] of actions.inserts) apply(key, action.patch, 'upsert');
    for (const [key, action] of actions.updates) apply(key, action.patch, 'upsert');
    for (const [key] of actions.deletes) apply(key, null, 'delete');
  });

  const executor = { tableSet: WorktreeTableSet.MAIN, getRepository, mergeChanges };
  const localAdapter = {
    getRepository,
    executor,
    transaction: vi.fn(async (callback: (executor: unknown) => Promise<unknown>) => callback(executor))
  };

  const adapter = {
    getCallerBuckets: vi.fn(async () => options.buckets),
    getEntitySyncInfo: vi.fn(async () => ({
      namespace: 'public',
      entity: 'BucketPullItem',
      tableName: 'bucket_pull_item',
      bucketed: true
    })),
    getBucketSnapshotPoint: vi.fn(async () => options.snapshotPoint ?? 1),
    getBucketChangeCount: vi.fn(async () => 0),
    pullBucketSnapshot: vi.fn(
      async (
        _namespace: string,
        _entity: string,
        bucket: string,
        filter: RuleGroup | undefined,
        afterId: string | null,
        limit: number
      ) => {
        const rows = options.snapshotRows[bucket] ?? [];
        const filtered = filter ? rows.filter(row => matchesFilter(row, filter)) : rows;
        return snapshotPage(filtered, afterId, limit);
      }
    ),
    pullBucketChanges: vi.fn(
      async (sinceId: number, limit: number, _namespace: string, _entity: string, bucket: string) =>
        (options.changes[bucket] ?? []).filter(change => change.id > sinceId).slice(0, limit)
    )
  };

  const sm = {
    rx: {
      config: { entities: [BucketPullItem, BucketPullChild] },
      context: { clientId: 'client-test' },
      entityManager: {
        instantiate: (EntityType: EntityType) => Object.create(EntityType.prototype) as InstanceType<EntityType>
      },
      dispatchEvent: vi.fn()
    },
    remoteBackendId: 'backend-test',
    readableBuckets: () => adapter.getCallerBuckets(),
    getLocalRepositories: vi.fn(async () => ({ adapter: localAdapter })),
    verifyRemoteBackend: vi.fn(async () => undefined),
    // 推送请求里带回的读取（US-044）：默认没有暂存，批读照常请求
    takeStashedRead: vi.fn(() => undefined)
  } as unknown as SyncManager;

  return { sm, adapter, repoSync, progress, mappings, entities, children, changes, localAdapter };
};

const matchesFilter = (row: Record<string, unknown>, filter: RuleGroup): boolean => {
  if (filter.rules.length === 0) return filter.combinator === 'and';
  const results = filter.rules.map(rule => {
    if ('rules' in rule) return matchesFilter(row, rule);
    if (!('value' in rule)) return false;
    const actual = row[rule.field];
    if (rule.operator === '=') return actual === rule.value;
    if (rule.operator === '!=') return actual !== rule.value;
    return false;
  });
  return filter.combinator === 'and' ? results.every(Boolean) : results.some(Boolean);
};

const pull = (
  harness: BucketHarness,
  filter?: RuleGroup,
  limit = 2,
  fetchAll = true,
  syncInfo?: { bucketed: boolean; bucketScope?: 'public' | 'user' },
  branchId = 'main',
  conflictResolver?: ConflictResolver
) =>
  pullBucketedRepositoryIfSupported(
    harness.sm,
    harness.adapter as never,
    harness.localAdapter as never,
    BucketPullItem,
    harness.repoSync,
    'public',
    'BucketPullItem',
    branchId,
    { limit, fetchAll, includeRelated: false, conflictResolver },
    filter,
    syncInfo
  );

const activeFilter: RuleGroup = {
  combinator: 'and',
  rules: [{ field: 'active', operator: '=', value: true }]
};

const row = (id: string, active = true): Record<string, unknown> => ({ id, value: `value-${id}`, active });

describe('bucketed pull', () => {
  function exchangeHarness() {
    const harness = createHarness({ buckets: ['public'], snapshotRows: {}, changes: {} });
    const read = vi.fn();
    Object.assign(harness.adapter, {
      bucketExchangeScope: 'public',
      syncIdentity: async () => ({ subject: 'anon' }),
      readBucketPages: read
    });
    Object.assign(harness.sm, {
      getCurrentBranch: async () => ({ id: 'main' }),
      getRemoteRepositories: async () => ({ adapter: {} }),
      confirmRemoteBackend: vi.fn()
    });
    const respond = (page: BucketReadPage) =>
      read.mockResolvedValueOnce({ mismatch: false, backendId: 'backend-test', buckets: ['public'], pages: [page] });
    return { harness, respond, read };
  }

  it('同一次响应内的快照点和完整首页不用再补一次空拉，增量从该点开始', async () => {
    const { harness, respond, read } = exchangeHarness();
    respond({ kind: 'snapshot', rows: [row('one')], point: 4, hasMore: false });
    expect(await pull(harness)).toMatchObject({ pulled: 1, hasMore: false });
    respond({ kind: 'changes', rows: [createChange(7, 'one', 'UPDATE', { value: 'after' })], hasMore: false });
    expect(await pull(harness)).toMatchObject({ pulled: 1, hasMore: false });
    expect(read.mock.calls[1][1]).toEqual([
      { namespace: 'public', entity: 'BucketPullItem', bucket: 'public', cursor: 4 }
    ]);
    expect(harness.progress[0].cursor).toBe(7);
    expect(harness.adapter.pullBucketChanges).not.toHaveBeenCalled();
    expect(harness.adapter.getCallerBuckets).not.toHaveBeenCalled();
    expect(harness.sm.verifyRemoteBackend).not.toHaveBeenCalled();
    respond({ kind: 'revoked' });
    await pull(harness);
    expect(harness.entities).toEqual([]);
    expect(harness.progress).toEqual([]);
  });

  it('服务端拒绝一仓时保留本机数据，远端重建时报告身份不匹配', async () => {
    const { harness, respond, read } = exchangeHarness();
    Object.assign(harness.sm.rx, { syncState: { reportError: vi.fn() } });
    respond({ kind: 'error', code: '42501' });
    await expect(pull(harness)).rejects.toThrow('42501');
    read.mockResolvedValueOnce({ mismatch: true, backendId: 'rebuilt' });
    await expect(pull(harness)).rejects.toBeInstanceOf(RemoteBackendMismatchError);
    expect(harness.sm.rx.syncState.reportError).toHaveBeenCalledOnce();
    expect(harness.progress).toEqual([]);
  });

  it('实体限定范围与可读分区取交集，缩小范围时新快照未完成不删除旧行', async () => {
    const harness = createHarness({
      buckets: ['public', 'user:me', 'team:a', 'team:b'],
      changes: {},
      snapshotRows: { public: [row('old')], 'user:me': [row('mine')] }
    });
    await pull(harness);
    harness.adapter.pullBucketChanges.mockClear();
    harness.adapter.pullBucketSnapshot.mockClear();
    const hint = { bucketed: true, bucketScope: 'user' } as const;
    await pull(harness, undefined, 1, false, hint);
    expect(harness.adapter.pullBucketSnapshot).toHaveBeenCalledTimes(1);
    expect(harness.entities.map(item => item['id'])).toContain('old');
    await pull(harness, undefined, 1, true, hint);
    expect(harness.progress.map(item => item.bucket)).toEqual(['user:me']);
    expect(harness.entities.map(item => item['id'])).toEqual(['mine']);
    expect(harness.adapter.pullBucketChanges).toHaveBeenCalledTimes(1);
    harness.adapter.getCallerBuckets.mockResolvedValue(['team:a']);
    await pull(harness, undefined, 1, true, hint);
    expect(harness.entities).toHaveLength(0);
    expect(harness.adapter.pullBucketChanges).toHaveBeenCalledTimes(1);
  });

  it('先分页快照，再从快照点继续拉增量', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('one'), row('two')] },
      changes: {
        public: [createChange(3, 'one', 'UPDATE', { value: 'updated' }, row('one'), row('one'))]
      },
      snapshotPoint: 2
    });

    const result = await pull(harness, undefined, 1);

    expect(result).toMatchObject({ pulled: 3, applied: 3, hasMore: false });
    expect(harness.adapter.pullBucketSnapshot.mock.calls.map(call => call[4])).toEqual([null, 'one', 'two']);
    expect(harness.adapter.pullBucketChanges.mock.calls.map(call => call[0])).toEqual([2, 3]);
    expect(harness.entities.map(item => item['id']).sort()).toEqual(['one', 'two']);
    expect(harness.entities.find(item => item['id'] === 'one')?.['value']).toBe('updated');
    expect(harness.progress[0]).toMatchObject({ snapshotComplete: true, snapshotAfterId: 'two', cursor: 3 });
  });

  // US-236：pull() 一轮问一次全部仓库的登记信息，再逐仓拉；逐仓拉取不再各自重问一遍
  it('这一轮已经问过登记信息：不再重问，按区照常拉', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('one')] },
      changes: { public: [] },
      snapshotPoint: 1
    });

    const result = await pull(harness, undefined, 2, true, { bucketed: true });

    expect(result).toMatchObject({ pulled: 1, applied: 1, hasMore: false });
    expect(harness.adapter.getEntitySyncInfo).not.toHaveBeenCalled();
  });

  it('这一轮已经知道它不分区：不问、不拉，交回通用日志拉取', async () => {
    const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [row('one')] }, changes: {} });

    await expect(pull(harness, undefined, 2, true, { bucketed: false })).resolves.toBeNull();

    expect(harness.adapter.getEntitySyncInfo).not.toHaveBeenCalled();
    expect(harness.adapter.pullBucketSnapshot).not.toHaveBeenCalled();
  });

  // RV-01a21194e6b6742e98c9d90c0a3e6270：快照与增量同口径受 fetchAll 约束，默认只拉一页并以 hasMore 告知
  it('没要 fetchAll 时快照一页一停：进度落库、报 hasMore，下一次从上一页最后一个 id 接着拉，快照拉完才拉增量', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('a'), row('b'), row('c')] },
      changes: {
        public: [createChange(2, 'a', 'UPDATE', { value: 'updated' }, row('a'), row('a'))]
      },
      snapshotPoint: 1
    });

    const first = await pull(harness, undefined, 2, false);

    expect(first).toMatchObject({ pulled: 2, applied: 2, hasMore: true });
    expect(harness.adapter.pullBucketSnapshot.mock.calls.map(call => call[4])).toEqual([null]);
    expect(harness.adapter.pullBucketChanges).not.toHaveBeenCalled();
    expect(harness.entities.map(item => item['id']).sort()).toEqual(['a', 'b']);
    expect(harness.progress[0]).toMatchObject({ snapshotComplete: false, snapshotAfterId: 'b', cursor: 0 });

    const second = await pull(harness, undefined, 2, false);

    expect(second).toMatchObject({ pulled: 2, applied: 2, hasMore: false });
    expect(harness.adapter.pullBucketSnapshot.mock.calls.map(call => call[4])).toEqual([null, 'b']);
    expect(harness.adapter.pullBucketChanges.mock.calls.map(call => call[0])).toEqual([1]);
    expect(harness.entities.map(item => item['id']).sort()).toEqual(['a', 'b', 'c']);
    expect(harness.entities.find(item => item['id'] === 'a')?.['value']).toBe('updated');
    expect(harness.progress[0]).toMatchObject({ snapshotComplete: true, snapshotAfterId: 'c', cursor: 2 });
  });

  it('加入新分区并清理退出分区的本地行', async () => {
    const harness = createHarness({
      buckets: ['public', 'tenant:1'],
      snapshotRows: { public: [row('public')], 'tenant:1': [row('tenant-1')] },
      changes: {},
      snapshotPoint: 1
    });
    await pull(harness);

    harness.adapter.getCallerBuckets.mockResolvedValue(['public', 'tenant:2']);
    const snapshots = harness.adapter.pullBucketSnapshot;
    snapshots.mockImplementation(
      async (
        _namespace: string,
        _entity: string,
        bucket: string,
        _filter: RuleGroup | undefined,
        afterId: string | null,
        limit: number
      ) => {
        const rows: Record<string, Record<string, unknown>[]> = {
          public: [row('public')],
          'tenant:2': [row('tenant-2')]
        };
        return snapshotPage(rows[bucket] ?? [], afterId, limit);
      }
    );
    await pull(harness);

    expect(harness.entities.map(item => item['id']).sort()).toEqual(['public', 'tenant-2']);
    expect(harness.progress.map(item => item.bucket).sort()).toEqual(['public', 'tenant:2']);
  });

  it('条件放宽补齐历史范围，收窄后删除旧范围行', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('active', true), row('inactive', false)] },
      changes: {},
      snapshotPoint: 1
    });
    await pull(harness, activeFilter);
    expect(harness.entities.map(item => item['id'])).toEqual(['active']);

    await pull(harness);
    expect(harness.entities.map(item => item['id']).sort()).toEqual(['active', 'inactive']);

    await pull(harness, activeFilter);
    expect(harness.entities.map(item => item['id'])).toEqual(['active']);
  });

  it('行换区通过旧区移除和新区写入完成迁移', async () => {
    const harness = createHarness({
      buckets: ['public', 'tenant:1'],
      snapshotRows: { public: [row('moved')], 'tenant:1': [] },
      changes: {},
      snapshotPoint: 1
    });
    await pull(harness);

    harness.adapter.pullBucketChanges.mockImplementation(
      async (sinceId: number, limit: number, _namespace: string, _entity: string, bucket: string) => {
        const movedDelete = createChange(2, 'moved', 'DELETE', null, null, null, 'public');
        const movedInsert = createChange(
          3,
          'moved',
          'INSERT',
          row('moved', true),
          null,
          row('moved', true),
          'tenant:1'
        );
        return (bucket === 'public' ? [movedDelete] : [movedInsert])
          .filter(change => change.id > sinceId)
          .slice(0, limit);
      }
    );

    await pull(harness);

    expect(harness.entities).toEqual([row('moved', true)]);
    expect(harness.mappings.map(item => item.bucket)).toEqual(['tenant:1']);
  });

  it('实体规则变化导致的离开条件会自动删除', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('item', true)] },
      changes: {
        public: [createChange(2, 'item', 'UPDATE', { active: false }, row('item', true), row('item', false))]
      },
      snapshotPoint: 1
    });
    await pull(harness, activeFilter);
    await pull(harness, activeFilter);

    expect(harness.entities).toEqual([]);
  });

  it('存在未推送本地变更时跳过远端删除', async () => {
    const localChange = Object.assign(Object.create(AiaoRxChange.prototype) as AiaoRxChange, {
      id: 1,
      namespace: 'public',
      entity: 'BucketPullItem',
      entityId: 'item',
      branchId: 'main',
      type: 'UPDATE',
      patch: { value: 'local' },
      inversePatch: { value: 'value-item' },
      remoteId: null,
      rejectedAt: null,
      revertChangeId: null,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('item')] },
      changes: { public: [createChange(2, 'item', 'DELETE', null, null, null)] },
      snapshotPoint: 1,
      localChanges: [localChange],
      entities: [{ ...row('item'), value: 'local' }]
    });
    await pull(harness);
    await pull(harness);

    expect(harness.entities).toEqual([{ ...row('item'), value: 'local' }]);
    expect(getAiaoRxChangeKey(localChange)).toContain('BucketPullItem');
  });

  it('一个分区失败时其他分区继续推进，失败分区下次可续拉', async () => {
    const harness = createHarness({
      buckets: ['broken', 'healthy'],
      snapshotRows: { broken: [row('broken')], healthy: [row('healthy')] },
      changes: {},
      snapshotPoint: 1
    });
    const healthyRows = [row('healthy')];
    harness.adapter.pullBucketSnapshot.mockImplementation(
      async (_namespace, _entity, bucket, _filter, afterId, limit) => {
        if (bucket === 'broken') throw new Error('broken bucket');
        return snapshotPage(healthyRows, afterId, limit);
      }
    );

    const failed = await pull(harness);
    expect(failed?.failures).toHaveLength(1);
    expect(harness.entities).toEqual([row('healthy')]);

    harness.adapter.pullBucketSnapshot.mockImplementation(
      async (_namespace, _entity, bucket, _filter, afterId, limit) =>
        snapshotPage(bucket === 'broken' ? [row('broken')] : [row('healthy')], afterId, limit)
    );
    const recovered = await pull(harness);
    expect(recovered?.failures).toHaveLength(0);
    expect(harness.entities.map(item => item['id']).sort()).toEqual(['broken', 'healthy']);
  });
  it('快照翻页之间远端删掉已读的行：下一页从上一页最后一个 id 接着读，幸存行一行不少', async () => {
    const remoteRows = [row('a'), row('b'), row('c')];
    const harness = createHarness({ buckets: ['public'], snapshotRows: {}, changes: {}, snapshotPoint: 1 });
    harness.adapter.pullBucketSnapshot.mockImplementation(
      async (_namespace, _entity, _bucket, _filter, afterId: string | null, limit: number) => {
        const page = snapshotPage(remoteRows, afterId, limit);
        // 第一页读完之后，另一台设备删掉了已经读过的 a
        if (afterId === null) remoteRows.splice(0, 1);
        return page;
      }
    );

    await pull(harness, undefined, 1);

    expect(harness.adapter.pullBucketSnapshot.mock.calls.map(call => call[4])).toEqual([null, 'a', 'b', 'c']);
    expect(harness.entities.map(item => item['id']).sort()).toEqual(['a', 'b', 'c']);
  });

  it('快照点与拉取同口径：只算当前分支及其祖先', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('one')] },
      changes: {},
      snapshotPoint: 1
    });

    await pull(harness);

    expect(harness.adapter.getBucketSnapshotPoint).toHaveBeenCalledWith('public', 'BucketPullItem', 'public', ['main']);
  });

  // 增量按分支各发一次请求，各自一个快照：main 读完之后、feature 取快照之前别人先后提交了 11 与 12
  it('两条分支的增量读取之间有人提交：分区游标推过去的变更一条都不漏', async () => {
    const late = (id: number, branchId: string): RemoteChange => {
      const data = row(`item-${id}`);
      return { ...createChange(id, `item-${id}`, 'INSERT', data, null, data), branchId };
    };
    const { read } = createRacingBranchLog({ firstBranch: 'main', late: [late(11, 'main'), late(12, 'feature')] });
    const harness = createHarness({ buckets: ['public'], snapshotRows: {}, changes: {}, snapshotPoint: 10 });
    harness.adapter.pullBucketChanges.mockImplementation(
      (sinceId: number, limit: number, _namespace, _entity, _bucket, _filter, branchId?: string) =>
        read(sinceId, limit, branchId)
    );

    await pull(harness, undefined, 10, true, undefined, 'feature');
    await pull(harness, undefined, 10, true, undefined, 'feature');

    expect(harness.entities.map(item => item['id']).sort()).toEqual(['item-11', 'item-12']);
    expect(harness.progress.map(item => item.cursor)).toEqual([12]);
  });

  it.each([
    ['一页一条，只拉一页', 1, false],
    ['一页一条，拉完', 1, true],
    ['落在同一页', 10, true]
  ])('先推后拉，%s：别人更早的值不盖掉本机后推的', async (_name, limit, fetchAll) => {
    const before = row('item-1');
    const theirs = { ...before, value: '别人的' };
    const mine = { ...before, value: '我的' };
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [before] },
      snapshotPoint: 1,
      changes: {}
    });
    await pull(harness, undefined, 10);
    harness.entities[0]['value'] = '我的';
    harness.changes.push({
      ...createChange(50, 'item-1', 'UPDATE', { value: '我的' }),
      remoteId: 3
    } as never);
    harness.repoSync.lastPushedChangeId = 50;
    const log = [
      createChange(2, 'item-1', 'UPDATE', { value: '别人的' }, before, theirs),
      { ...createChange(3, 'item-1', 'UPDATE', { value: '我的' }, theirs, mine), localId: 50, clientId: 'client-test' }
    ];
    harness.adapter.pullBucketChanges.mockImplementation(async (sinceId: number, size: number) =>
      log.filter(change => change.id > sinceId).slice(0, size)
    );

    await pull(harness, undefined, limit, fetchAll);

    expect(harness.entities).toEqual([mine]);
    expect(harness.progress.map(item => item.cursor)).toEqual([fetchAll ? 3 : 2]);
  });

  describe('本机后来的改动不被别人更早的盖掉', () => {
    const before = { ...row('item-1'), note: '旧备注' };
    const theirs = (id: number, patch: Record<string, unknown>): RemoteChange =>
      createChange(id, 'item-1', 'UPDATE', patch, before, { ...before, ...patch });
    const mine = (id: number, localId: number, patch: Record<string, unknown>): RemoteChange => ({
      ...theirs(id, patch),
      localId,
      clientId: 'client-test'
    });
    const local = (id: number, patch: Record<string, unknown>, remoteId: number | null): AiaoRxChange =>
      ({
        ...createChange(id, 'item-1', 'UPDATE', patch),
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
        remoteId,
        rejectedAt: null,
        revertChangeId: null
      }) as never;

    /** 快照拉完，本机改成 `value`；`outsideFilter` 是带条件读取时交不出来的 */
    const pulledOnce = async (
      log: RemoteChange[],
      localChanges: AiaoRxChange[],
      value: string,
      { branchId = 'main', filter = undefined as RuleGroup | undefined, outsideFilter = 0 } = {}
    ) => {
      const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [before] }, changes: {} });
      await pull(harness, filter, 10, true, undefined, branchId);
      harness.entities[0]['value'] = value;
      harness.changes.push(...localChanges);
      harness.adapter.pullBucketChanges.mockImplementation(
        async (sinceId: number, limit: number, _namespace, _entity, _bucket, condition?: unknown, branch?: string) =>
          log
            .filter(change => change.id > sinceId && change.branchId === branch)
            .filter(change => !condition || change.id !== outsideFilter)
            .slice(0, limit)
      );
      harness.adapter.pullBucketChanges.mockClear();
      return harness;
    };

    it.each([
      ['同一页', 10],
      ['跨页', 1]
    ])('子分支，%s：祖先分支上还没推的留下，别人改的别的字段落下来', async (_name, limit) => {
      const log = [theirs(2, { note: '别人的' }), mine(3, 50, { value: '推过的' })];
      const harness = await pulledOnce(
        log,
        [local(50, { value: '推过的' }, 3), local(51, { value: '还没推的' }, null)],
        '还没推的',
        { branchId: 'feature' }
      );
      await pull(harness, undefined, limit, true, undefined, 'feature');
      expect(harness.entities).toEqual([{ ...before, value: '还没推的', note: '别人的' }]);
    });

    it('子分支第一次拉快照：祖先分支上还没推的留下', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [before] },
        changes: {},
        entities: [{ ...before, value: '还没推的' }],
        localChanges: [local(51, { value: '还没推的' }, null)]
      });
      await pull(harness, undefined, 10, true, undefined, 'feature');
      expect(harness.entities).toEqual([{ ...before, value: '还没推的' }]);
    });

    it('自定义裁决看到的是别人那条；只有自己推过的行不算冲突', async () => {
      const conflicts: Conflict[] = [];
      const conflictResolver: ConflictResolver = {
        resolve: async conflict => {
          conflicts.push(conflict);
          return { type: 'value' in (conflict.remote.patch ?? {}) ? 'KEEP_REMOTE' : 'KEEP_LOCAL' };
        }
      };
      const pending = [local(50, { value: '推过的' }, 3), local(51, { value: '还没推的' }, null)];
      const foreignToo = await pulledOnce(
        [theirs(2, { note: '别人的' }), mine(3, 50, { value: '推过的' })],
        pending,
        '还没推的'
      );
      await pull(foreignToo, undefined, 10, true, undefined, 'main', conflictResolver);
      expect(conflicts.map(({ remote }) => remote.patch)).toEqual([{ note: '别人的' }]);
      expect(foreignToo.entities[0]['value']).toBe('还没推的');

      const onlyMine = await pulledOnce([mine(3, 50, { value: '推过的' })], pending, '还没推的');
      await pull(onlyMine, undefined, 10, true, undefined, 'main', conflictResolver);
      expect(conflicts).toHaveLength(1);
      expect(onlyMine.entities[0]['value']).toBe('还没推的');
    });

    it('按条件交不出本机推的那条：不带条件再读', async () => {
      const harness = await pulledOnce(
        [theirs(2, { value: '别人的' }), mine(3, 50, { value: '我的' })],
        [local(50, { value: '我的' }, 3)],
        '我的',
        { filter: activeFilter, outsideFilter: 3 }
      );
      await pull(harness, activeFilter, 10);
      expect(harness.entities[0]['value']).toBe('我的');
    });

    it('很多页时，核对过的不再重读', async () => {
      const log = [2, 3, 4, 5].map(id => theirs(id, { value: `别人第 ${id} 条` }));
      log.push(mine(6, 50, { value: '我的' }));
      const harness = await pulledOnce(log, [local(50, { value: '我的' }, 6)], '我的');
      await pull(harness, undefined, 1);
      expect(harness.entities[0]['value']).toBe('我的');
      // 核对一次，轮到它那一页时再读一次
      expect(harness.adapter.pullBucketChanges.mock.calls.filter(([sinceId]) => sinceId === 5)).toHaveLength(2);
    });
  });

  it('退出分区时保留还没推送的离线编辑', async () => {
    const harness = createHarness({
      buckets: ['public', 'tenant:1'],
      snapshotRows: { public: [row('public')], 'tenant:1': [row('tenant-1')] },
      changes: {},
      snapshotPoint: 1
    });
    await pull(harness);
    harness.changes.push(
      Object.assign(Object.create(AiaoRxChange.prototype) as AiaoRxChange, {
        id: 1,
        namespace: 'public',
        entity: 'BucketPullItem',
        entityId: 'tenant-1',
        branchId: 'main',
        type: 'UPDATE',
        patch: { value: 'offline' },
        inversePatch: { value: 'value-tenant-1' },
        remoteId: null,
        rejectedAt: null,
        revertChangeId: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
    );

    harness.adapter.getCallerBuckets.mockResolvedValue(['public']);
    await pull(harness);

    expect(harness.entities.map(item => item['id']).sort()).toEqual(['public', 'tenant-1']);
    expect(harness.progress.map(item => item.bucket)).toEqual(['public']);
  });

  it('行换进先处理的已授权分区：后处理的旧分区的 DELETE 不删本地行', async () => {
    const harness = createHarness({
      buckets: ['public', 'tenant:1'],
      snapshotRows: { public: [], 'tenant:1': [row('moved')] },
      changes: {},
      snapshotPoint: 1
    });
    await pull(harness);

    harness.adapter.pullBucketChanges.mockImplementation(
      async (sinceId: number, limit: number, _namespace: string, _entity: string, bucket: string) => {
        const movedDelete = createChange(2, 'moved', 'DELETE', null, null, null, 'tenant:1');
        const movedInsert = createChange(3, 'moved', 'INSERT', row('moved'), null, row('moved'), 'public');
        return (bucket === 'tenant:1' ? [movedDelete] : [movedInsert])
          .filter(change => change.id > sinceId)
          .slice(0, limit);
      }
    );
    await pull(harness);

    expect(harness.entities).toEqual([row('moved')]);
    expect(harness.mappings.map(item => item.bucket)).toEqual(['public']);
  });

  it('拉取途中换挂到可写检出位：落库事务一行都不写，分区记为失败', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('one')] },
      changes: {},
      snapshotPoint: 1
    });
    harness.localAdapter.executor.tableSet = WorktreeTableSet.of('wt_a1', []);

    const result = await pull(harness);

    expect(result?.failures.map(failure => failure.error.message)).toEqual([
      expect.stringContaining('同步只在主检出位上跑')
    ]);
    expect(harness.entities).toEqual([]);
    expect(harness.mappings).toEqual([]);
  });
  it('快照翻到第二页时远端换了身份：这一页不落库，已落库的页连同进度一起清掉，分区记为失败', async () => {
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: { public: [row('a'), row('b'), row('c')] },
      changes: {},
      snapshotPoint: 1
    });
    const mismatch = new RemoteBackendMismatchError('backend-rebuilt', ['backend-test']);
    // 入口、快照点之后、第一页之后各核对一次，第二页之后对不上
    vi.mocked(harness.sm.verifyRemoteBackend)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(mismatch);

    const result = await pull(harness, undefined, 1);

    expect(result?.failures.map(failure => failure.error)).toEqual([mismatch]);
    expect(harness.adapter.pullBucketSnapshot).toHaveBeenCalledTimes(2);
    expect(harness.entities).toEqual([]);
    expect(harness.mappings).toEqual([]);
    expect(harness.progress).toEqual([]);
  });

  // 评审 M1：多对一非空外键默认 ON DELETE RESTRICT，删被引用的行会让整个清理事务失败
  describe('清理时还被本地别的行引用的行（M1）', () => {
    it('撤销的分区：没被引用的照删，被引用的连同映射与进度行留着、记一条失败；引用没了下一次拉取删掉', async () => {
      const harness = createHarness({
        buckets: ['public', 'tenant:1'],
        snapshotRows: { public: [row('p')], 'tenant:1': [row('t1'), row('t2')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);
      harness.children.push({ id: 'c1', note: 'order line', itemId: 't1' });

      harness.adapter.getCallerBuckets.mockResolvedValue(['public']);
      const revoked = await pull(harness);

      expect(revoked?.failures.map(failure => failure.error)).toEqual([expect.any(AiaoRxBucketCleanupBlockedError)]);
      expect(revoked?.failures[0].error).toMatchObject({
        bucket: 'tenant:1',
        entityIds: ['t1'],
        referencedBy: [{ namespace: 'public', entity: 'BucketPullChild' }]
      });
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['p', 't1']);
      expect(harness.mappings.filter(item => item.bucket === 'tenant:1').map(item => item.entityId)).toEqual([
        getAiaoRxEntityIdentityKey('t1')
      ]);
      expect(harness.progress.map(item => item.bucket).sort()).toEqual(['public', 'tenant:1']);

      harness.children.length = 0;
      const retried = await pull(harness);

      expect(retried?.failures).toEqual([]);
      expect(harness.entities.map(item => item['id'])).toEqual(['p']);
      expect(harness.mappings.map(item => item.bucket)).toEqual(['public']);
      expect(harness.progress.map(item => item.bucket)).toEqual(['public']);
    });

    it('拉取途中离开分区的行还被引用：留在本机、映射留着，同一批的其余变更照常落库，游标照常推进', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('a'), row('b')] },
        changes: {
          public: [
            createChange(2, 'a', 'DELETE', null, null, null),
            createChange(3, 'b', 'UPDATE', { value: 'updated' }, row('b'), row('b'))
          ]
        },
        snapshotPoint: 1
      });
      harness.children.push({ id: 'c1', note: 'order line', itemId: 'a' });

      const result = await pull(harness, undefined, 10);

      expect(result?.failures.map(failure => failure.error)).toEqual([expect.any(AiaoRxBucketCleanupBlockedError)]);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['a', 'b']);
      expect(harness.entities.find(item => item['id'] === 'b')?.['value']).toBe('updated');
      expect(harness.mappings.map(item => item.entityId).sort()).toEqual(
        ['a', 'b'].map(getAiaoRxEntityIdentityKey).sort()
      );
      expect(harness.progress[0]).toMatchObject({ cursor: 3, snapshotComplete: true });
    });

    it('撤销分区的清理出错只记这一条失败，不挡同一实体仍有授权的分区', async () => {
      const harness = createHarness({
        buckets: ['public', 'tenant:1'],
        snapshotRows: { public: [row('p')], 'tenant:1': [row('t1')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);
      const executor = harness.localAdapter.executor as unknown as {
        getRepository(EntityType: unknown): { find: ReturnType<typeof vi.fn> };
      };
      executor.getRepository(BucketPullChild).find.mockRejectedValueOnce(new Error('disk I/O error'));
      harness.adapter.pullBucketChanges.mockImplementation(async (sinceId: number) =>
        [createChange(2, 'p', 'UPDATE', { value: 'updated' }, row('p'), row('p'))].filter(change => change.id > sinceId)
      );

      harness.adapter.getCallerBuckets.mockResolvedValue(['public']);
      const result = await pull(harness);

      expect(result?.failures.map(failure => failure.error.message)).toEqual(['disk I/O error']);
      expect(harness.entities.find(item => item['id'] === 'p')?.['value']).toBe('updated');
      expect(harness.progress.map(item => item.bucket).sort()).toEqual(['public', 'tenant:1']);
    });
  });

  /** 快照替身：按条件筛、按 id 翻页，与参考 SQL 同语义 */
  const snapshotOf =
    (rows: Record<string, unknown>[]) =>
    async (
      _namespace: string,
      _entity: string,
      _bucket: string,
      filter: RuleGroup | undefined,
      afterId: string | null,
      limit: number
    ) =>
      snapshotPage(filter ? rows.filter(item => matchesFilter(item, filter)) : rows, afterId, limit);

  /** 两行都满足的另一条规则：换了规则指纹，范围不变 */
  const anyValue: RuleGroup = { combinator: 'and', rules: [{ field: 'value', operator: '!=', value: 'none' }] };

  // 评审 F3：撤销边界只认已提交的改写，分区路径中途失败、清理退出的分区时都要如实交回
  describe('已提交的改写如实交回（撤销边界）', () => {
    it('快照第二页失败：第一页已经落库，照样计入 applied、作废撤销边界，失败原样记下', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('one'), row('two')] },
        changes: {},
        snapshotPoint: 1
      });
      const failure = new Error('network down');
      harness.adapter.pullBucketSnapshot
        .mockImplementationOnce(snapshotOf([row('one'), row('two')]))
        .mockRejectedValueOnce(failure);

      const result = await pull(harness, undefined, 1);

      expect(result).toMatchObject({ pulled: 1, applied: 1, historyInvalidated: true, hasMore: true });
      expect(result?.failures.map(item => item.error)).toEqual([failure]);
      expect(harness.entities.map(item => item['id'])).toEqual(['one']);
    });

    it('增量第二页失败：快照与第一页增量已经落库，照样计入', async () => {
      const second = createChange(2, 'one', 'UPDATE', { value: 'v2' }, row('one'), row('one'));
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('one')] },
        changes: {},
        snapshotPoint: 1
      });
      const failure = new Error('network down');
      harness.adapter.pullBucketChanges.mockResolvedValueOnce([second]).mockRejectedValueOnce(failure);

      const result = await pull(harness, undefined, 1);

      expect(result).toMatchObject({ applied: 2, historyInvalidated: true, hasMore: true });
      expect(result?.failures.map(item => item.error)).toEqual([failure]);
      expect(harness.entities).toEqual([{ ...row('one'), value: 'v2' }]);
      expect(harness.progress[0]).toMatchObject({ cursor: 2, snapshotComplete: true });
    });

    it('撤销一个已同步的分区：删掉的本地行算作改写，作废撤销边界', async () => {
      const harness = createHarness({
        buckets: ['public', 'tenant:1'],
        snapshotRows: { public: [row('p')], 'tenant:1': [row('t1')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);

      harness.adapter.getCallerBuckets.mockResolvedValue(['public']);
      const revoked = await pull(harness);

      expect(revoked).toMatchObject({ applied: 1, historyInvalidated: true, failures: [] });
      expect(harness.entities.map(item => item['id'])).toEqual(['p']);
    });

    it('撤销的分区只清掉一部分：删掉的照样算，被引用留下的记一条失败', async () => {
      const harness = createHarness({
        buckets: ['public', 'tenant:1'],
        snapshotRows: { public: [row('p')], 'tenant:1': [row('t1'), row('t2')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);
      harness.children.push({ id: 'c1', note: 'order line', itemId: 't1' });

      harness.adapter.getCallerBuckets.mockResolvedValue(['public']);
      const revoked = await pull(harness);

      expect(revoked).toMatchObject({ applied: 1, historyInvalidated: true });
      expect(revoked?.failures.map(item => item.error)).toEqual([expect.any(AiaoRxBucketCleanupBlockedError)]);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['p', 't1']);
    });
  });

  describe('一批提交了，却没写进持久存储', () => {
    const quotaError = (code: string): Error => Object.assign(new Error(code), { code });

    /** 第 `nth` 笔（从 1 数）事务提交之后报没落盘；之后的事务全部被拒，直到 `recover()` */
    const failToPersist = (harness: BucketHarness, nth: number): { recover(): void } => {
      const { transaction } = harness.localAdapter;
      const run = transaction.getMockImplementation()!;
      let count = 0;
      transaction.mockImplementation(async callback => {
        count += 1;
        if (count > nth) throw quotaError('STORAGE_NOT_WRITABLE');
        const result = await run(callback);
        if (count === nth) throw quotaError('DURABILITY_LOST');
        return result;
      });
      return { recover: () => void transaction.mockImplementation(run) };
    };

    const codesOf = (result: Awaited<ReturnType<typeof pull>>): unknown[] =>
      (result?.failures ?? []).map(({ error }) => (error as { code?: string }).code);

    it('快照这一页照样计入、作废撤销边界；重试从下一页接着拉', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('one'), row('two')] },
        changes: {},
        snapshotPoint: 1
      });
      // 第 1 笔建进度行，第 2 笔落第一页
      const storage = failToPersist(harness, 2);

      const lost = await pull(harness, undefined, 1);

      expect(lost).toMatchObject({ pulled: 1, applied: 1, historyInvalidated: true, hasMore: true });
      expect(codesOf(lost)).toEqual(['DURABILITY_LOST', 'STORAGE_NOT_WRITABLE']);
      storage.recover();
      expect(await pull(harness, undefined, 1)).toMatchObject({ applied: 1, hasMore: false, failures: [] });
      expect(harness.entities.map(item => item['id'])).toEqual(['one', 'two']);
    });

    it('增量这一页照样计入，压缩掉的条数也算', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('one')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);
      harness.adapter.pullBucketChanges.mockResolvedValueOnce([
        createChange(2, 'one', 'UPDATE', { value: 'v2' }, row('one'), row('one')),
        createChange(3, 'one', 'UPDATE', { value: 'v3' }, row('one'), row('one'))
      ]);
      failToPersist(harness, 1);

      const lost = await pull(harness, undefined, 10);

      expect(lost).toMatchObject({ pulled: 2, applied: 1, compacted: 1, historyInvalidated: true });
      expect(harness.progress[0]).toMatchObject({ cursor: 3 });
    });

    it('撤销的分区清掉的行照样算作改写', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('p')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);
      harness.adapter.getCallerBuckets.mockResolvedValue([]);
      failToPersist(harness, 1);

      const lost = await pull(harness);

      expect(lost).toMatchObject({ applied: 1, historyInvalidated: true });
      expect(harness.entities).toEqual([]);
    });

    it('最后记拉取时间的那一笔没落盘：前面的照样交回', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('p')] },
        changes: {},
        snapshotPoint: 1
      });
      failToPersist(harness, 3);

      const lost = await pull(harness);

      expect(lost).toMatchObject({ applied: 1, historyInvalidated: true });
      expect(codesOf(lost)).toEqual(['DURABILITY_LOST']);
    });

    it('最后那一笔被拒绝，前面没有哪一批报没落盘：已提交的照样交回', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('p')] },
        changes: {},
        snapshotPoint: 1
      });
      const { transaction } = harness.localAdapter;
      const run = transaction.getMockImplementation()!;
      transaction
        .mockImplementationOnce(run)
        .mockImplementationOnce(run)
        .mockRejectedValueOnce(quotaError('STORAGE_NOT_WRITABLE'));

      const refused = await pull(harness);

      expect(refused).toMatchObject({ applied: 1, historyInvalidated: true });
      expect(codesOf(refused)).toEqual(['STORAGE_NOT_WRITABLE']);
    });

    it('一批都没提交就被拒绝：抛出错误码', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('p')] },
        changes: {},
        snapshotPoint: 1
      });
      failToPersist(harness, 0);

      await expect(pull(harness)).rejects.toMatchObject({ code: 'STORAGE_NOT_WRITABLE' });
    });

    it('撤销的分区有行删不掉，这一笔又没落盘：删不掉的原因照样报', async () => {
      const harness = createHarness({
        buckets: ['tenant:1'],
        snapshotRows: { 'tenant:1': [row('t1'), row('t2')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness);
      harness.children.push({ id: 'c1', note: 'order line', itemId: 't1' });
      harness.adapter.getCallerBuckets.mockResolvedValue([]);
      failToPersist(harness, 1);

      const lost = await pull(harness);

      expect(lost).toMatchObject({ applied: 1, historyInvalidated: true });
      expect(lost?.failures[0].error).toBeInstanceOf(AiaoRxBucketCleanupBlockedError);
      expect(codesOf(lost).slice(1)).toEqual(['DURABILITY_LOST', 'STORAGE_NOT_WRITABLE']);
    });

    it('别的错误让最后那一笔失败：照旧抛出', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('p')] },
        changes: {},
        snapshotPoint: 1
      });
      const { transaction } = harness.localAdapter;
      const run = transaction.getMockImplementation()!;
      transaction
        .mockImplementationOnce(run)
        .mockImplementationOnce(run)
        .mockRejectedValueOnce(new Error('disk I/O error'));

      await expect(pull(harness)).rejects.toThrow('disk I/O error');
    });
  });

  // 评审 F4：「这一页拉完了」不等于「新规则的范围已经覆盖旧规则」，旧指纹按每个分区持久化的快照完成状态退役
  describe('换了同步规则：新规则的快照拉完才退役旧规则的作用域', () => {
    it('分页补新快照：只拉了一页时旧范围里仍匹配的行一行不少，拉完才退役旧规则', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('one'), row('two')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness, activeFilter, 10);

      const first = await pull(harness, anyValue, 1, false);

      expect(first).toMatchObject({ hasMore: true });
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['one', 'two']);
      expect(harness.progress.map(item => item.filterFingerprint)).toContain(filterFingerprint(activeFilter));

      await pull(harness, anyValue, 1, false);
      const last = await pull(harness, anyValue, 1, false);

      expect(last).toMatchObject({ hasMore: false });
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['one', 'two']);
      expect(harness.progress.map(item => item.filterFingerprint)).toEqual([filterFingerprint(anyValue)]);
    });

    it('多个分区完成进度不同：拉完新快照的分区先退役旧规则，没拉完的旧规则留着', async () => {
      const harness = createHarness({
        buckets: ['public', 'tenant:1'],
        snapshotRows: { public: [row('p')], 'tenant:1': [row('t1'), row('t2')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness, activeFilter, 10);
      const oldFingerprint = filterFingerprint(activeFilter);
      const oldScopes = () =>
        harness.progress.filter(item => item.filterFingerprint === oldFingerprint).map(item => item.bucket);

      await pull(harness, anyValue, 1, false);
      expect(oldScopes().sort()).toEqual(['public', 'tenant:1']);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['p', 't1', 't2']);

      await pull(harness, anyValue, 1, false);
      expect(oldScopes()).toEqual(['tenant:1']);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['p', 't1', 't2']);

      await pull(harness, anyValue, 1, false);
      expect(oldScopes()).toEqual([]);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['p', 't1', 't2']);
    });

    it('新规则确实排除了旧行：新快照拉完之后才删掉它', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('active', true), row('inactive', false)] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness, undefined, 10);

      await pull(harness, activeFilter, 1, false);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['active', 'inactive']);

      await pull(harness, activeFilter, 1, false);
      expect(harness.entities.map(item => item['id'])).toEqual(['active']);
    });

    it('补新快照中途失败：那一轮不退役旧规则，下一次接着拉完再退役', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('one'), row('two')] },
        changes: {},
        snapshotPoint: 1
      });
      await pull(harness, activeFilter, 10);
      harness.adapter.pullBucketSnapshot
        .mockImplementationOnce(snapshotOf([row('one'), row('two')]))
        .mockRejectedValueOnce(new Error('offline'));

      const interrupted = await pull(harness, anyValue, 1);

      expect(interrupted?.failures).toHaveLength(1);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['one', 'two']);
      expect(harness.progress.map(item => item.filterFingerprint)).toContain(filterFingerprint(activeFilter));

      const resumed = await pull(harness, anyValue, 1);

      expect(resumed?.failures).toEqual([]);
      expect(harness.entities.map(item => item['id']).sort()).toEqual(['one', 'two']);
      expect(harness.progress.map(item => item.filterFingerprint)).toEqual([filterFingerprint(anyValue)]);
    });
  });
});

describe('入口推迟的远端身份核对（US-245）', () => {
  /** 入口推迟了核对：补问之后清掉标记，与 `SyncManager.verifyRemoteBackend` 同口径 */
  function deferEntryCheck(harness: BucketHarness) {
    const sm = harness.sm as unknown as {
      remoteBackendPending: boolean;
      verifyRemoteBackend: ReturnType<typeof vi.fn>;
    };
    sm.remoteBackendPending = true;
    sm.verifyRemoteBackend.mockImplementation(async () => {
      sm.remoteBackendPending = false;
    });
    return sm.verifyRemoteBackend;
  }

  function exchanging() {
    const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [row('one')] }, changes: {} });
    const read = vi.fn();
    const confirmRemoteBackend = vi.fn();
    Object.assign(harness.adapter, {
      bucketExchangeScope: 'public',
      syncIdentity: async () => ({ subject: 'anon' }),
      readBucketPages: read
    });
    Object.assign(harness.sm, {
      getCurrentBranch: async () => ({ id: 'main' }),
      getRemoteRepositories: async () => ({ adapter: {} }),
      confirmRemoteBackend
    });
    return { harness, read, confirmRemoteBackend };
  }

  it('批读首页在请求里核对过：确认这一次入口核对完成，落库之前不再单独问', async () => {
    const { harness, read, confirmRemoteBackend } = exchanging();
    const verify = deferEntryCheck(harness);
    read.mockResolvedValueOnce({
      mismatch: false,
      backendId: 'backend-test',
      buckets: ['public'],
      pages: [{ kind: 'snapshot', rows: [row('one')], point: 4, hasMore: false }]
    });

    await expect(pull(harness)).resolves.toMatchObject({ pulled: 1, hasMore: false });

    expect(read.mock.calls[0][0]).toBe('backend-test');
    expect(confirmRemoteBackend).toHaveBeenCalledWith('backend-test');
    expect(verify).not.toHaveBeenCalled();
  });

  it('批读条件不满足（一页超过 1000 行）：不批读，问登记信息之前先补问远端身份', async () => {
    const { harness, read } = exchanging();
    const verify = deferEntryCheck(harness);

    await pull(harness, undefined, 1001);

    expect(read).not.toHaveBeenCalled();
    expect(verify.mock.invocationCallOrder[0]).toBeLessThan(
      harness.adapter.getEntitySyncInfo.mock.invocationCallOrder[0]
    );
  });

  it('带过滤条件不走批读：问登记信息之前先补问远端身份', async () => {
    const { harness, read } = exchanging();
    const verify = deferEntryCheck(harness);

    await pull(harness, activeFilter);

    expect(read).not.toHaveBeenCalled();
    expect(verify.mock.invocationCallOrder[0]).toBeLessThan(
      harness.adapter.getEntitySyncInfo.mock.invocationCallOrder[0]
    );
  });

  it('适配器不分区：交回通用日志拉取之前先补问远端身份', async () => {
    const harness = createHarness({ buckets: ['public'], snapshotRows: {}, changes: {} });
    const verify = deferEntryCheck(harness);

    const result = await pullBucketedRepositoryIfSupported(
      harness.sm,
      { pullChanges: vi.fn() } as never,
      harness.localAdapter as never,
      BucketPullItem,
      harness.repoSync,
      'public',
      'BucketPullItem',
      'main',
      { limit: 2, fetchAll: true, includeRelated: false },
      undefined
    );

    expect(result).toBeNull();
    expect(verify).toHaveBeenCalledOnce();
  });
});

// US-246：批读在实时订阅这一批有了结局之后才发出，读到的就覆盖了订阅之前的变更；
// 整库拉取再把发出的时刻交给 SyncManager，订阅之后的待拉校验据此判断要不要再统计
describe('批读等订阅有了结局再发（US-246）', () => {
  function settling(log: string[]) {
    const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [row('one')] }, changes: {} });
    const settled = Promise.withResolvers<void>();
    const read = vi.fn(async () => {
      log.push('read');
      return {
        mismatch: false,
        backendId: 'backend-test',
        buckets: ['public'],
        pages: [{ kind: 'snapshot', rows: [row('one')], point: 4, hasMore: false }]
      };
    });
    Object.assign(harness.adapter, {
      bucketExchangeScope: 'public',
      syncIdentity: async () => ({ subject: 'anon' }),
      readBucketPages: read,
      realtimeSettled: async () => {
        await settled.promise;
        log.push('settled');
      }
    });
    Object.assign(harness.sm, {
      getCurrentBranch: async () => ({ id: 'main' }),
      getRemoteRepositories: async () => ({ adapter: {} }),
      confirmRemoteBackend: vi.fn()
    });
    return { harness, read, settle: () => settled.resolve() };
  }

  it('订阅还没有结局时批读不发，有了结局才发', async () => {
    const log: string[] = [];
    const { harness, read, settle } = settling(log);

    const pulling = pull(harness);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(read).not.toHaveBeenCalled();

    settle();
    await expect(pulling).resolves.toMatchObject({ pulled: 1, hasMore: false });
    expect(log).toEqual(['settled', 'read']);
  });

  it('读取时刻在订阅有了结局之后、批读发出之前交出', async () => {
    const log: string[] = [];
    const { harness, settle } = settling(log);
    settle();

    await prefetchBuckets(
      harness.sm,
      harness.adapter as never,
      [{ namespace: 'public', entity: 'BucketPullItem' }],
      2,
      () => log.push('mark')
    );

    expect(log).toEqual(['settled', 'mark', 'read']);
  });

  // US-044：条件推送的写入请求带回了从同一游标起读的那一段，暂存在 SyncManager 上
  it('推送请求里刚带回同一段：直接用它落库，不再请求，也不记整库读取的时刻', async () => {
    const log: string[] = [];
    const { harness, read, settle } = settling(log);
    settle();
    const stashed = {
      mismatch: false,
      backendId: 'backend-test',
      buckets: ['public'],
      pages: [{ kind: 'snapshot', rows: [row('one')], point: 4, hasMore: false }]
    };
    const take = vi.mocked((harness.sm as unknown as { takeStashedRead: () => unknown }).takeStashedRead);
    take.mockReturnValueOnce(stashed);

    const pages = await prefetchBuckets(
      harness.sm,
      harness.adapter as never,
      [{ namespace: 'public', entity: 'BucketPullItem' }],
      2,
      () => log.push('mark')
    );

    expect(read).not.toHaveBeenCalled();
    expect(take).toHaveBeenCalledWith([
      { namespace: 'public', entity: 'BucketPullItem', bucket: 'public', cursor: null }
    ]);
    expect(pages?.get('public:BucketPullItem')?.first?.page).toEqual(stashed.pages[0]);
    expect(log).toEqual(['settled']);
  });

  it('适配器没有订阅可等（没实现 realtimeSettled）：照常批读', async () => {
    const log: string[] = [];
    const { harness } = settling(log);
    Reflect.deleteProperty(harness.adapter, 'realtimeSettled');

    await expect(pull(harness)).resolves.toMatchObject({ pulled: 1 });
    expect(log).toEqual(['read']);
  });
});
