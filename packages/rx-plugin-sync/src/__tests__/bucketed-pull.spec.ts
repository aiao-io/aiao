import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  createEntitySyncResolver,
  decodeAiaoRxChangeEntityId,
  Entity,
  EntityBase,
  getAiaoRxEntityIdentityKey,
  getEntityMetadata,
  OnDeleteAction,
  parseAiaoRxChangeKey,
  PropertyType,
  RelationKind,
  SyncType,
  WorktreeTableSet,
  type BucketReadPage,
  type Conflict,
  type ConflictResolver,
  type EntityType,
  type RemoteChange,
  type RuleGroup,
  type SwitchVersionActions
} from '@aiao/rx';
import { of } from 'rxjs';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { AiaoRxBucketCleanupBlockedError } from '../bucket-cleanup-blocked-error.js';
import { prefetchBuckets } from '../bucket-exchange.js';
import { pullBucketedRepositoryIfSupported } from '../bucketed-pull.js';
import { postponed } from '../log-time.js';
import { RemoteBackendMismatchError } from '../remote-backend.js';
import { AiaoRxSyncBucketProgress, AiaoRxSyncBucketRow } from '../scoped-sync.entity.js';
import { filterFingerprint } from '../scoped-sync.js';
import type { SyncManager } from '../SyncManager.js';
import { STATUS } from './fixtures/private-symbols.js';
import { createRacingBranchLog } from './fixtures/racing-branch-log.js';

@Entity({
  name: 'BucketPullItem',
  properties: [
    { name: 'value', type: PropertyType.string },
    { name: 'active', type: PropertyType.boolean },
    { name: 'code', type: PropertyType.string, nullable: true, unique: true }
  ]
})
class BucketPullItem extends EntityBase {
  value!: string;
  active!: boolean;
  code!: string | null;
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

/** 分区实体的行删掉时外键置空，自己留下 */
@Entity({
  name: 'BucketPullTag',
  properties: [{ name: 'itemId', type: PropertyType.string, nullable: true }],
  foreignKeys: [
    {
      name: 'item',
      properties: ['itemId'],
      mappedEntity: 'BucketPullItem',
      mappedProperties: ['id'],
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class BucketPullTag extends EntityBase {
  itemId!: string | null;
}

interface QueryRule {
  field: string;
  operator: string;
  value?: unknown;
}

interface QueryGroup {
  combinator: 'and' | 'or';
  rules: (QueryRule | QueryGroup)[];
}

interface QueryOptions {
  where?: { rules?: (QueryRule | QueryGroup)[] };
  orderBy?: { field: string; sort: 'asc' | 'desc' }[];
}

interface HarnessOptions {
  buckets: string[];
  snapshotRows: Record<string, Record<string, unknown>[]>;
  changes: Record<string, RemoteChange[]>;
  snapshotPoint?: number;
  localChanges?: AiaoRxChange[];
  entities?: Record<string, unknown>[];
  /** 远端业务表里还有的行：离开了一个分区，可能只是挪去了别的分区 */
  remoteIds?: string[];
  /** {@link BucketPullChild} 只留在本机，从来不同步 */
  isChildPrivate?: boolean;
}

const local = { adapter: 'local' };
const FULL = { type: SyncType.Full, local, remote: { adapter: 'remote' } } as const;
const ONLY_HERE = { type: SyncType.None, local } as const;

interface BucketHarness {
  sm: SyncManager;
  adapter: {
    getCallerBuckets: ReturnType<typeof vi.fn>;
    getEntitySyncInfo: ReturnType<typeof vi.fn>;
    getBucketSnapshotPoint: ReturnType<typeof vi.fn>;
    getBucketChangeCount: ReturnType<typeof vi.fn>;
    pullBucketSnapshot: ReturnType<typeof vi.fn>;
    pullBucketChanges: ReturnType<typeof vi.fn>;
    findByIds: ReturnType<typeof vi.fn>;
  };
  repoSync: AiaoRxSync;
  progress: AiaoRxSyncBucketProgress[];
  mappings: AiaoRxSyncBucketRow[];
  entities: Record<string, unknown>[];
  /** 引用分区行的本地行（{@link BucketPullChild}） */
  children: Record<string, unknown>[];
  /** {@link BucketPullTag} 的本地行 */
  tags: Record<string, unknown>[];
  changes: AiaoRxChange[];
  localAdapter: {
    executor: {
      tableSet: WorktreeTableSet;
      mergeChanges: Mock<(actions: SwitchVersionActions) => Promise<void>>;
    };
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
  const tags: Record<string, unknown>[] = [];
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
    if (EntityType === BucketPullTag) return tags;
    throw new Error('Unexpected repository request');
  };

  const matches = (row: unknown, rule: QueryRule | QueryGroup): boolean => {
    if ('rules' in rule) {
      const isMatched = (each: QueryRule | QueryGroup): boolean => matches(row, each);
      return rule.combinator === 'or' ? rule.rules.some(isMatched) : rule.rules.every(isMatched);
    }
    // 没写过的列读出来是空的
    const actual = Reflect.get(row as object, rule.field) ?? null;
    if (rule.operator === '=') return actual === rule.value;
    if (rule.operator === '>') return typeof actual === 'number' && actual > Number(rule.value);
    if (rule.operator === '<=') return typeof actual === 'number' && actual <= Number(rule.value);
    if (rule.operator === 'in') {
      const values = Array.isArray(rule.value) ? rule.value : [];
      return values.some(value => value === actual || String(value) === String(actual));
    }
    throw new Error(`Unsupported test operator ${rule.operator}`);
  };

  /** 业务行像真的实体一样带着状态；挂在行上看不见的地方，比对时不算 */
  const attached = (row: unknown): unknown =>
    Object.defineProperty(row as object, STATUS, { value: { origin: row }, enumerable: false, configurable: true });

  const repositoryFor = (EntityType: unknown) => {
    const rows = allRows(EntityType);
    const isEntity = [BucketPullItem, BucketPullChild, BucketPullTag].includes(EntityType as typeof BucketPullItem);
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
        return isEntity ? result.map(attached) : result;
      }),
      create: vi.fn(async (row: unknown) => {
        // 变更表里的行编号存成信封，读出来的是解开的
        if (row instanceof AiaoRxChange) row.entityId = decodeAiaoRxChangeEntityId(row.entityId);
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
      const [, entity, entityId] = parseAiaoRxChangeKey(key);
      const table = { BucketPullChild: children, BucketPullTag: tags }[entity] ?? entities;
      const index = table.findIndex(({ id }) => identityKey(id) === identityKey(entityId));
      if (operation === 'delete') {
        // 与真实本地库一致：被 RESTRICT 外键引用的行删不掉，整个事务失败
        if (table === entities && children.some(({ itemId }) => identityKey(itemId) === identityKey(entityId))) {
          throw new Error('FOREIGN KEY constraint failed');
        }
        if (index >= 0) table.splice(index, 1);
        return;
      }
      if (!patch) return;
      if (index >= 0) Object.assign(table[index], patch);
      else table.push({ ...patch });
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
    ),
    findByIds: vi.fn((_name: string, ids: string[]) =>
      of(ids.filter(id => options.remoteIds?.includes(id)).map(id => ({ id })))
    )
  };

  const sm = {
    rx: {
      config: { entities: [BucketPullItem, BucketPullChild, BucketPullTag] },
      entitySync: createEntitySyncResolver(
        FULL,
        new Map(options.isChildPrivate ? [[getEntityMetadata(BucketPullChild), ONLY_HERE]] : [])
      ),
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

  return { sm, adapter, repoSync, progress, mappings, entities, children, tags, changes, localAdapter };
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

  describe('离开分区的行，本机还有没推的改动', () => {
    /** 本机的改动，还没推；第几秒改的与 {@link createChange} 同一个时钟 */
    const own = (
      second: number,
      type: AiaoRxChange['type'],
      patch: Record<string, unknown> | null,
      inversePatch: Record<string, unknown> | null
    ): AiaoRxChange =>
      Object.assign(Object.create(AiaoRxChange.prototype) as AiaoRxChange, {
        id: 1,
        namespace: 'public',
        entity: 'BucketPullItem',
        entityId: 'item',
        branchId: 'main',
        type,
        patch,
        inversePatch,
        remoteId: null,
        rejectedAt: null,
        revertChangeId: null,
        createdAt: new Date(`2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`),
        updatedAt: new Date()
      });
    const values = { value: 'value-item', active: true };
    const edited = (second: number) => own(second, 'UPDATE', { value: 'local' }, { value: values.value });
    const removed = (second: number) => own(second, 'DELETE', null, values);
    const left = createChange(2, 'item', 'DELETE', null, null, null);
    const setup = (change: AiaoRxChange, remoteIds: string[] = [], changes = { public: [left] }) =>
      createHarness({
        buckets: Object.keys(changes),
        snapshotRows: {},
        changes,
        localChanges: [change],
        entities: change.type === 'DELETE' ? [] : [{ ...row('item'), ...change.patch }],
        remoteIds
      });

    it('真删了，本机后来改过：照原来的样子重新建到远端，改动照抄在后面', async () => {
      const change = edited(9);
      const harness = setup(change);
      const result = await pull(harness);

      expect(result).toMatchObject({ failures: [], conflictsResolved: 1 });
      expect(harness.entities).toEqual([{ ...row('item'), value: 'local' }]);
      expect(change).toMatchObject({ remoteId: 2, revertChangeId: 1 });
      const { patch, createdAt } = change;
      expect(harness.changes.slice(1)).toMatchObject([
        { type: 'INSERT', patch: values, createdAt: new Date(0) },
        { type: 'UPDATE', patch, createdAt }
      ]);
      expect(harness.adapter.findByIds).toHaveBeenCalledExactlyOnceWith('public:BucketPullItem', ['item']);
    });

    it('真删了，比本机改的晚：本机的作废，行跟着删', async () => {
      const change = edited(1);
      const harness = setup(change);
      expect(await pull(harness)).toMatchObject({ failures: [], applied: 1 });

      expect(harness.entities).toEqual([]);
      expect(change).toMatchObject({ remoteId: 2, revertChangeId: 1 });
    });

    it.each([
      ['早', 1],
      ['晚：远端已经没有这一行，认不出是哪个分区的，推上去整批都不收', 9]
    ])('两边都删了，本机的不用再推，删得更%s', async (_when, second) => {
      const change = removed(second);
      const harness = setup(change);
      expect(await pull(harness)).toMatchObject({ failures: [], conflictsResolved: 0 });

      expect(harness.entities).toEqual([]);
      expect(change).toMatchObject({ remoteId: 2, revertChangeId: 1 });
    });

    it('挪去了别的分区，本机后来删了：删除照推', async () => {
      const change = removed(9);
      const moved = createChange(3, 'item', 'INSERT', row('item'), null, row('item'), 'tenant:1');
      const harness = setup(change, ['item'], { public: [left], 'tenant:1': [moved] } as never);
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.entities).toEqual([]);
      expect(change).toMatchObject({ type: 'DELETE', remoteId: null, revertChangeId: null });
    });

    it('挪去了别的分区，本机改了别的字段：两样都留着，旧分区的映射不留', async () => {
      const change = edited(9);
      const now = { ...row('item'), active: false };
      const moved = createChange(3, 'item', 'INSERT', now, null, now, 'tenant:1');
      const harness = setup(change, ['item'], { public: [left], 'tenant:1': [moved] } as never);
      harness.mappings.push(
        Object.assign(Object.create(AiaoRxSyncBucketRow.prototype) as AiaoRxSyncBucketRow, {
          id: 'old',
          namespace: 'public',
          entity: 'BucketPullItem',
          branchId: 'main',
          bucket: 'public',
          filterFingerprint: filterFingerprint(undefined),
          entityId: getAiaoRxEntityIdentityKey('item'),
          snapshotRunId: null
        })
      );
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.entities).toEqual([{ ...now, value: 'local' }]);
      expect(change).toMatchObject({ type: 'UPDATE', patch: { value: 'local' }, remoteId: null });
      expect(harness.mappings.map(({ bucket }) => bucket)).toEqual(['tenant:1']);
    });

    it('父行真删了，本机刚往里面放了东西：父行留着，重新建到远端', async () => {
      const added = Object.assign(own(1, 'INSERT', { note: '新的', itemId: 'item' }, null), {
        entity: 'BucketPullChild',
        entityId: 'child'
      });
      const harness = setup(added);
      harness.entities.push(row('item'));
      harness.children.push({ id: 'child', note: '新的', itemId: 'item' });
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.entities).toContainEqual(row('item'));
      expect(harness.changes).toHaveLength(2);
      expect(harness.changes[1]).toMatchObject({ entity: 'BucketPullItem', type: 'INSERT', patch: values });
    });

    it('父行真删了，里面有的只留在本机：不替它把父行建回远端，照旧只在本地留下、记一条失败', async () => {
      const child = { note: '自己看的', itemId: 'item' };
      const added = Object.assign(own(1, 'INSERT', child, null), { entity: 'BucketPullChild', entityId: 'child' });
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: {},
        changes: { public: [left] },
        localChanges: [added],
        entities: [row('item')],
        isChildPrivate: true
      });
      harness.children.push({ id: 'child', ...child });
      const result = await pull(harness);

      expect(result?.failures.map(({ error }) => error)).toEqual([expect.any(AiaoRxBucketCleanupBlockedError)]);
      expect(harness.entities).toEqual([row('item')]);
      expect(harness.children).toEqual([{ id: 'child', ...child }]);
      expect(harness.changes).toEqual([added]);
    });

    it('父行真删了，它的唯一值给了新的行：本机刚放在里面的跟着不要，父行不因为它留着', async () => {
      const added = Object.assign(own(1, 'INSERT', { note: '新的', itemId: 'item' }, null), {
        entity: 'BucketPullChild',
        entityId: 'child'
      });
      const heir = { ...row('new'), code: '红' };
      const harness = setup(added, [], { public: [left, createChange(3, 'new', 'INSERT', heir, null, heir)] });
      harness.entities.splice(0, 1, { ...row('item'), code: '红' });
      harness.children.push({ id: 'child', note: '新的', itemId: 'item' });
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.entities).toEqual([heir]);
      expect(harness.children).toEqual([]);
      expect(added).toMatchObject({ revertChangeId: 1 });
    });

    it('别人把删掉的行重新建回来，它的唯一值在这里已经给了新的：照旧删着，再推一次删除', async () => {
      const added = Object.assign(own(1, 'INSERT', { ...values, code: '红' }, null), { entityId: 'new' });
      const now = { ...row('item'), code: '红' };
      const recreated = { ...createChange(2, 'item', 'INSERT', now, null, now), createdAt: new Date(0) };
      const harness = setup(added, [], { public: [recreated, createChange(3, 'item', 'UPDATE', now, null, now)] });
      harness.entities.splice(0, 1, { ...row('new'), code: '红' });
      expect(await pull(harness)).toMatchObject({ failures: [], conflictsResolved: 1 });

      expect(harness.entities).toEqual([{ ...row('new'), code: '红' }]);
      expect(harness.changes).toMatchObject([
        { entityId: 'new', type: 'INSERT', remoteId: null },
        { entityId: 'item', type: 'DELETE', createdAt: new Date(0) }
      ]);
    });

    it('别人重新建回来的，日志里的时间挪后了：挪回去再比，本机后来改的留着', async () => {
      const change = edited(9);
      const now = { ...row('item'), value: '别人的', active: false };
      const recreated = { ...createChange(2, 'item', 'INSERT', now, null, now), createdAt: new Date(0) };
      const copied = createChange(3, 'item', 'UPDATE', now, null, now);
      const inLog = [recreated, copied].map(each => ({ ...each, createdAt: postponed(each.createdAt) }));
      const harness = setup(change, [], { public: inLog });
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.entities).toEqual([{ ...now, value: 'local' }]);
      expect(change).toMatchObject({ patch: { value: 'local' }, remoteId: null, revertChangeId: null });
    });

    it('没有相关的改动：不去问远端', async () => {
      const harness = setup(Object.assign(edited(9), { entityId: 'another' }));
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.adapter.findByIds).not.toHaveBeenCalled();
      expect(harness.entities).toEqual([]);
    });
  });

  describe('别处删了、又重新建回来的行，一次拉到', () => {
    const now = row('item');
    const back = { ...createChange(3, 'item', 'INSERT', now, null, now), createdAt: postponed(new Date(0)) };
    /** 拉过一次之后再拉到这两条 */
    const setup = async (returned: RemoteChange) => {
      const changes = { public: [] as RemoteChange[] };
      const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [now] }, changes });
      await pull(harness);
      harness.tags.push({ id: 'tag', itemId: 'item' });
      changes.public.push(createChange(2, 'item', 'DELETE', null, null, null), returned);
      return harness;
    };
    const progressOf = (position: Pick<AiaoRxSyncBucketProgress, 'cursor' | 'snapshotPoint'>) =>
      Object.assign(Object.create(AiaoRxSyncBucketProgress.prototype) as AiaoRxSyncBucketProgress, {
        ...{ id: 'tags', namespace: 'public', entity: 'BucketPullTag', branchId: 'main', bucket: 'public' },
        ...position
      });

    it('远端删它时把里面的移出来了，日志里没有这一笔：本机跟着移，不再推', async () => {
      const harness = await setup(back);
      harness.progress.push(progressOf({ cursor: 1, snapshotPoint: 1 }));
      expect(await pull(harness)).toMatchObject({ failures: [] });

      expect(harness.entities).toEqual([now]);
      expect(harness.tags).toEqual([{ id: 'tag', itemId: null }]);
      expect(harness.changes).toEqual([]);
    });

    it.each([
      ['增量早就拉到了后面', { cursor: 3, snapshotPoint: 1 }],
      ['快照是后来读的，还没读完', { cursor: 0, snapshotPoint: 3 }]
    ])('里面那张表的%s：谁又放回去过已经写在本地，不动', async (_what, position) => {
      const harness = await setup(back);
      harness.progress.push(progressOf(position));
      await pull(harness);

      expect(harness.tags).toEqual([{ id: 'tag', itemId: 'item' }]);
    });

    it('只是换了分区又换回来的：远端没有删过它，里面的不动', async () => {
      const harness = await setup(createChange(3, 'item', 'INSERT', now, null, now));
      await pull(harness);

      expect(harness.tags).toEqual([{ id: 'tag', itemId: 'item' }]);
    });
  });

  it('改了一行、本地却没有它：分区日志交回的是整行，照着建回来', async () => {
    const now = { ...row('item'), value: 'v2' };
    const harness = createHarness({
      buckets: ['public'],
      snapshotRows: {},
      changes: { public: [createChange(2, 'item', 'UPDATE', now, null, now)] }
    });
    expect(await pull(harness)).toMatchObject({ failures: [], applied: 1 });

    const [actions] = harness.localAdapter.executor.mergeChanges.mock.calls[0];
    expect([actions.updates.size, actions.inserts.size]).toEqual([0, 1]);
    expect(harness.entities).toEqual([now]);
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

  describe('分区日志不存正文：每条都交回这一行现在的整行', () => {
    const before = { ...row('item-1'), note: '旧备注', listId: 'list-1' };
    const local = (id: number, patch: Record<string, unknown>, remoteId: number | null): AiaoRxChange =>
      ({
        ...createChange(id, 'item-1', 'UPDATE', patch),
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
        remoteId,
        rejectedAt: null,
        revertChangeId: null
      }) as never;
    const others = (id: number): Partial<RemoteChange> => ({ id });
    const mine = (id: number, localId: number): Partial<RemoteChange> => ({ id, localId, clientId: 'client-test' });

    /** 快照拉完，本机改成 `values`；之后远端这一行变成 `current`，日志与 `rx_pull_bucket_changes` 同形 */
    const pulledOnce = async (scene: {
      log: Partial<RemoteChange>[];
      current: Record<string, unknown>;
      values: Record<string, unknown>;
      localChanges: AiaoRxChange[];
      branchId?: string;
    }) => {
      const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [before] }, changes: {} });
      await pull(harness, undefined, 10, true, undefined, scene.branchId);
      Object.assign(harness.entities[0], scene.values);
      harness.changes.push(...scene.localChanges);
      harness.adapter.pullBucketChanges.mockImplementation(
        async (sinceId: number, limit: number, _namespace, _entity, _bucket, _filter?: unknown, branch?: string) =>
          scene.log
            .filter(({ id }) => id! > sinceId && branch === 'main')
            .slice(0, limit)
            .map(entry => ({
              ...createChange(entry.id!, 'item-1', 'UPDATE', { ...scene.current }, null, { ...scene.current }),
              inversePatch: null,
              ...entry
            }))
      );
      harness.adapter.pullBucketChanges.mockClear();
      return harness;
    };

    it('先推后拉，一页一条：不用再去核对，也不会退回别人的旧值', async () => {
      const current = { ...before, value: '我的', note: '别人的' };
      const harness = await pulledOnce({
        log: [others(2), mine(3, 50)],
        current,
        values: { value: '我的' },
        localChanges: [local(50, { value: '我的' }, 3)]
      });
      await pull(harness, undefined, 1);
      expect(harness.entities).toEqual([current]);
      expect(harness.adapter.pullBucketChanges.mock.calls.map(([sinceId]) => sinceId)).toEqual([1, 2, 3]);
    });

    it.each([
      ['同一页', 10],
      ['跨页', 1]
    ])('子分支，%s：祖先分支上还没推的留下，别人改的别的字段落下来', async (_name, limit) => {
      const harness = await pulledOnce({
        log: [others(2), mine(3, 50)],
        current: { ...before, value: '推过的', note: '别人的' },
        values: { value: '还没推的' },
        localChanges: [local(50, { value: '推过的' }, 3), local(51, { value: '还没推的' }, null)],
        branchId: 'feature'
      });
      await pull(harness, undefined, limit, true, undefined, 'feature');
      expect(harness.entities).toEqual([{ ...before, value: '还没推的', note: '别人的' }]);
    });

    it('子分支：祖先分支上没推的外键，父行已经删掉、本地置空了的，不写回去', async () => {
      const harness = await pulledOnce({
        log: [others(2)],
        current: { ...before, note: '别人的' },
        values: { listId: null },
        localChanges: [local(51, { listId: 'list-2' }, null)],
        branchId: 'feature'
      });
      await pull(harness, undefined, 10, true, undefined, 'feature');
      expect(harness.entities).toEqual([{ ...before, listId: null, note: '别人的' }]);
    });

    it('子分支第一次拉快照：祖先分支上还没推的留下，本地已有的行记成修改', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [{ ...before, note: '别人改的' }, row('item-2')] },
        changes: {},
        entities: [{ ...before, value: '还没推的' }],
        localChanges: [local(51, { value: '还没推的' }, null)]
      });
      await pull(harness, undefined, 10, true, undefined, 'feature');
      expect(harness.entities).toEqual([{ ...before, note: '别人改的', value: '还没推的' }, row('item-2')]);
      const [actions] = harness.localAdapter.executor.mergeChanges.mock.calls[0];
      const idsOf = (written: ReadonlyMap<string, unknown>) =>
        [...written.keys()].map(key => parseAiaoRxChangeKey(key)[2]);
      expect([idsOf(actions.inserts), idsOf(actions.updates)]).toEqual([['item-2'], ['item-1']]);
    });

    it('整数主键：离开分区时，还有没推的改动就留下', async () => {
      const seven = { ...row('item-1'), id: 7 };
      const harness = createHarness({ buckets: ['public'], snapshotRows: { public: [seven] }, changes: {} });
      await pull(harness, undefined, 10);
      harness.entities[0]['value'] = '还没推的';
      harness.changes.push({ ...local(51, { value: '还没推的' }, null), entityId: 7 } as never);
      harness.adapter.pullBucketChanges.mockImplementation(async (sinceId: number) =>
        sinceId < 2 ? [createChange(2, '7', 'DELETE', null)] : []
      );
      await pull(harness, undefined, 10);
      expect(harness.entities).toEqual([{ ...seven, value: '还没推的' }]);
    });

    it('只有自己推过的行不算冲突；别人也改过的才裁决', async () => {
      const conflicts: Conflict[] = [];
      const conflictResolver: ConflictResolver = {
        resolve: async conflict => (conflicts.push(conflict), { type: 'KEEP_LOCAL' })
      };
      const pushedThenEdited = {
        current: { ...before, value: '推过的' },
        values: { value: '还没推的' },
        localChanges: [local(50, { value: '推过的' }, 3), local(51, { value: '还没推的' }, null)]
      };
      const onlyMine = await pulledOnce({ ...pushedThenEdited, log: [mine(3, 50)] });
      await pull(onlyMine, undefined, 10, true, undefined, 'main', conflictResolver);
      expect(conflicts).toHaveLength(0);
      const foreignToo = await pulledOnce({ ...pushedThenEdited, log: [others(2), mine(3, 50)] });
      await pull(foreignToo, undefined, 10, true, undefined, 'main', conflictResolver);
      expect(conflicts).toHaveLength(1);
      for (const harness of [onlyMine, foreignToo]) expect(harness.entities[0]['value']).toBe('还没推的');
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

  describe('一页截在了几条变更中间，写不下去', () => {
    /** 提交时本地行不到两行就撞外键、整笔回滚；内存里的进度不跟着回去，再读一次才是库里的 */
    const failAlone = ({ localAdapter, progress, mappings, entities }: BucketHarness): void => {
      const run = localAdapter.transaction.getMockImplementation()!;
      localAdapter.transaction.mockImplementation(async callback => {
        const stored = progress.map(item => Object.assign(Object.create(AiaoRxSyncBucketProgress.prototype), item));
        const [mapped, rows] = [[...mappings], [...entities]];
        const result = await run(callback);
        if (entities.length !== 1) return result;
        progress.splice(0, Infinity, ...stored);
        mappings.splice(0, Infinity, ...mapped);
        entities.splice(0, Infinity, ...rows);
        throw new Error('FOREIGN KEY constraint failed');
      });
    };

    it('快照：从同一处重拉，连后面的一起写', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('a'), row('b'), row('c')] },
        changes: {},
        snapshotPoint: 1
      });
      failAlone(harness);

      const result = await pull(harness, undefined, 1);

      expect(result).toMatchObject({ pulled: 3, applied: 3, hasMore: false, failures: [] });
      expect(harness.adapter.pullBucketSnapshot.mock.calls.map(call => call.slice(4))).toEqual([
        [null, 1],
        [null, 2],
        ['b', 1],
        ['c', 1]
      ]);
      expect(harness.entities.map(item => item['id'])).toEqual(['a', 'b', 'c']);
    });

    it('增量：从同一处重拉，连后面的一起写', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [] },
        changes: {
          public: [
            createChange(2, 'a', 'INSERT', row('a'), null, row('a')),
            createChange(3, 'b', 'INSERT', row('b'), null, row('b'))
          ]
        },
        snapshotPoint: 1
      });
      failAlone(harness);

      const result = await pull(harness, undefined, 1);

      expect(result).toMatchObject({ pulled: 2, applied: 2, hasMore: false, failures: [] });
      expect(harness.adapter.pullBucketChanges.mock.calls.map(call => call.slice(0, 2))).toEqual([
        [1, 1],
        [1, 2],
        [3, 1]
      ]);
      expect(harness.entities.map(item => item['id'])).toEqual(['a', 'b']);
    });

    it('后面没有了还写不下去：原样记成失败，进度不动', async () => {
      const harness = createHarness({
        buckets: ['public'],
        snapshotRows: { public: [row('a')] },
        changes: {},
        snapshotPoint: 1
      });
      failAlone(harness);

      const result = await pull(harness, undefined, 2);

      expect(result).toMatchObject({ pulled: 0, applied: 0, hasMore: true });
      expect(result?.failures.map(({ error }) => error.message)).toEqual(['FOREIGN KEY constraint failed']);
      expect(harness.progress[0]).toMatchObject({ snapshotAfterId: null, snapshotComplete: false });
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
