import {
  type AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  AiaoRxSync,
  createEntitySyncResolver,
  Entity,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  getEntityMetadata,
  type HistoryItem,
  type HistoryScope,
  LOCAL_ONLY_REMOTE_ID,
  PEER_LEFT_EVENT,
  PropertyType,
  REPOSITORY_SYNC_COMPLETE_EVENT,
  REPOSITORY_SYNC_ERROR_EVENT,
  type SwitchVersionActions,
  SyncType,
  type UUID,
  WorktreeTableSet
} from '@aiao/rx';
import { BehaviorSubject, combineLatest, defer, firstValueFrom, Observable, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { convertChangesToHistories } from '../history-item-builder.js';
import { filterUndoableHistories, HistoryManager } from '../HistoryManager.js';
import { AiaoRxCrossScopeTransactionError } from '../scope-selection.js';
import { durabilityLost } from './fixtures/durability-lost.js';
import { emptyPushInFlight } from './fixtures/push-inflight.js';
import { asksForPutBack } from './fixtures/put-back-query.js';
import { Post, Tag, User } from './fixtures/test-entities.js';

type QueryRule = {
  combinator?: 'and' | 'or';
  field?: string;
  operator?: string;
  rules?: QueryRule[];
  value?: unknown;
};

type QueryOptions = {
  orderBy?: Array<{ field: string; sort: string }>;
  where: {
    combinator: 'and' | 'or';
    rules: QueryRule[];
  };
};

type SwitchBranchInput = {
  actions: SwitchVersionActions;
  branchId?: string;
};

type Deferred<T> = {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T | PromiseLike<T>) => void;
};

type Harness = {
  activeBranch$: BehaviorSubject<AiaoRxBranch | null>;
  addEventListener: ReturnType<typeof vi.fn>;
  branchFind: ReturnType<typeof vi.fn>;
  branchFindOne: ReturnType<typeof vi.fn>;
  changeFind: ReturnType<typeof vi.fn>;
  /** 派变更表的写入事件，负载缺省就是变更元事件 */
  changeLogWritten: (type: string, ...entities: Record<string, unknown>[]) => void;
  connected$: BehaviorSubject<boolean>;
  getCurrentBranch: ReturnType<typeof vi.fn>;
  getLocalRepositories: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  getRepository: ReturnType<typeof vi.fn>;
  getAiaoRxChangeSequence: ReturnType<typeof vi.fn>;
  historyManager: HistoryManager;
  localAdapterGetRepository: ReturnType<typeof vi.fn>;
  /** 按名字重新解析本地适配器了几次 */
  localAdapterResolutions: () => number;
  /** 当前分支上最近一条退回远端的变更，缺省没有 */
  putBackFind: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  repositorySyncComplete: () => void;
  repositorySyncFailed: () => void;
  rx: AiaoRx;
  switchBranch: ReturnType<typeof vi.fn>;
  syncFind: ReturnType<typeof vi.fn>;
};

const activeBranch = { id: 'main', activated: true } as AiaoRxBranch;
const firstConnectedAt = new Date('2026-07-10T08:00:00.000Z');
const managers = new Set<HistoryManager>();
let findAllMock: Mock<(query: unknown) => Observable<AiaoRxChange[]>>;
let countMock: Mock<(query: { groupBy?: string[] }) => Observable<number>>;

const deferred = <T>(): Deferred<T> => {
  let resolve!: Deferred<T>['resolve'];
  let reject!: Deferred<T>['reject'];
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
};

const createChange = (id: number, overrides: Partial<AiaoRxChange> = {}): AiaoRxChange =>
  ({
    id,
    namespace: 'public',
    entity: 'User',
    entityId: `entity-${id}` as UUID,
    branchId: 'main',
    transactionId: null,
    type: 'INSERT',
    patch: { value: id },
    inversePatch: null,
    remoteId: null,
    revertChangeId: null,
    redoInvalidatedAt: null,
    createdAt: new Date(firstConnectedAt.getTime() + id * 1000),
    updatedAt: new Date(firstConnectedAt.getTime() + id * 1000),
    ...overrides
  }) as AiaoRxChange;

const createHistory = (...changes: AiaoRxChange[]): HistoryItem => convertChangesToHistories(changes)[0];

const asQuery = (value: unknown): QueryOptions => value as QueryOptions;

/** 待推数分两次数（`countAiaoRxChangeRecords`），两次查询外层都是「那批待推变更 AND transactionId 条件」 */
const pendingOf = (value: unknown): QueryRule => asQuery(value).where.rules[0];

/** 分组计数给事务数，普通计数给不在事务里的变更数 */
const recordCounts =
  (standalone: number, transactions: number) =>
  (options: { groupBy?: string[] }): Observable<number> =>
    of(options.groupBy ? transactions : standalone);

const getRule = (query: QueryOptions, field: string): QueryRule | undefined =>
  query.where.rules.find(rule => rule.field === field);

/**
 * 只挂本地适配器的实体：`getSyncType` 判成 `'local'`，没有推送资格。
 * 用来验「可推送仓库集合」确实是筛过的，而不是「本地所有变更」（RXD-034）。
 */
@Entity({
  name: 'LocalOnlyNote',
  sync: { type: SyncType.None, local: { adapter: 'local' } },
  properties: [{ name: 'text', type: PropertyType.string }]
})
class LocalOnlyNote extends EntityBase {
  text!: string;
}

/** 生成的多对多中间表的替身：两端是 User 与 Post（US-316） */
@Entity({ name: 'PostUserJunction', properties: [] })
class PostUserJunction extends EntityBase {}

const junctionSchemaManager = {
  generatedEntities: [PostUserJunction],
  isJunctionEntity: (EntityType: unknown) => EntityType === PostUserJunction,
  junctionEndpointsOf: (EntityType: unknown) =>
    EntityType === PostUserJunction ? [getEntityMetadata(Post), getEntityMetadata(User)] : undefined
};

/** 三个实体都跟随全局 full sync，因此都可推送 */
const PUSHABLE_ENTITIES: EntityType[] = [User, Post, Tag];

const createHarness = (
  options: {
    branch?: AiaoRxBranch | null;
    connected?: boolean;
    entities?: EntityType[];
    firstConnectedAt?: Date;
    /** 换掉默认的「没有多对多」：多仓库作用域按它找中间表（US-316） */
    schemaManager?: unknown;
  } = {}
): Harness => {
  const connected$ = new BehaviorSubject(options.connected ?? false);
  const activeBranch$ = new BehaviorSubject<AiaoRxBranch | null>(
    options.branch === undefined ? activeBranch : options.branch
  );
  const branchFindOne = vi.fn(() => activeBranch$.asObservable());
  const branchFind = vi.fn().mockResolvedValue(options.branch === null ? [] : [activeBranch]);
  const changeFind = vi.fn().mockResolvedValue([]);
  const putBackFind = vi.fn().mockResolvedValue([]);
  const syncFind = vi.fn().mockResolvedValue([]);
  const switchBranch = vi.fn().mockResolvedValue(undefined);
  const getAiaoRxChangeSequence = vi.fn().mockResolvedValue(100);
  const getCurrentBranch = vi.fn().mockResolvedValue(activeBranch);
  const listeners = new Map<string, (event?: unknown) => void>();
  const addEventListener = vi.fn((type: string, listener: (event?: unknown) => void) => {
    listeners.set(type, listener);
  });
  const removeEventListener = vi.fn((type: string, listener: (event?: unknown) => void) => {
    if (listeners.get(type) === listener) listeners.delete(type);
  });
  // findAll 是子分支分叉点的活查询（US-315）：默认没有子分支
  const branchRepository = { find: branchFind, findOne: branchFindOne, findAll: vi.fn(() => of([])) };
  const changeRepository = {
    find: async (query: unknown) => (asksForPutBack(query) ? putBackFind(query) : changeFind(query)),
    findAll: findAllMock
  };
  const syncRepository = { find: syncFind };
  // 待推数与待推清单直接查本地库的变更表，不经活查询
  const localChangeRepository = {
    count: (query: { groupBy?: string[] }) => firstValueFrom(countMock(query)),
    find: (query: unknown) => firstValueFrom(findAllMock(query))
  };
  const localAdapterGetRepository = vi.fn((entity: unknown) => {
    if (entity === AiaoRxSync) return syncRepository;
    if (entity === AiaoRxChange) return localChangeRepository;
    return null;
  });
  const localAdapter = { getRepository: localAdapterGetRepository };
  let resolutions = 0;
  const adapter = { ...localAdapter, getAiaoRxChangeSequence, switchBranch };
  const getLocalRepositories = vi
    .fn<() => Promise<unknown>>()
    .mockResolvedValue({ adapter, branchRepository, changeRepository });
  const getRepository = vi.fn((entity: unknown) => {
    if (entity === AiaoRxBranch) return branchRepository;
    if (entity === AiaoRxChange) return changeRepository;
    return null;
  });
  const PUSHABLE_SYNC = { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } } as const;
  const rx = {
    addEventListener,
    entitySync: createEntitySyncResolver(PUSHABLE_SYNC),
    config: {
      // RXD-034：可推送仓库集合来自 config.entities × syncType，而不是「已有 AiaoRxSync 记录的仓库」
      entities: options.entities ?? PUSHABLE_ENTITIES,
      sync: PUSHABLE_SYNC
    },
    connected$,
    // 没换挂过的实例挂的是主表集（US-314 B1.4）
    worktreeTableSet: WorktreeTableSet.MAIN,
    worktreeTableSet$: of(WorktreeTableSet.MAIN),
    entityManager: { getRepository },
    // 多仓库作用域（US-316）按两端找中间表：这组实体之间没有多对多
    schemaManager: options.schemaManager ?? {
      generatedEntities: [],
      isJunctionEntity: () => false,
      junctionEndpointsOf: () => undefined
    },
    firstConnectedAt: options.firstConnectedAt,
    localAdapter$: defer(() => {
      resolutions += 1;
      return of(localAdapter);
    }),
    removeEventListener,
    versionManager: { getCurrentBranch, getLocalRepositories, pushInFlight: emptyPushInFlight() }
  } as unknown as AiaoRx;
  const historyManager = new HistoryManager(rx);
  managers.add(historyManager);
  const settleRepositorySync = (type: string) => () => {
    const listener = listeners.get(type);
    if (!listener) throw new Error('repository sync listener missing');
    listener();
  };
  const changeLogWritten: Harness['changeLogWritten'] = (type, ...entities) => {
    const listener = listeners.get(type);
    if (!listener) throw new Error(`${type} listener missing`);
    listener({ type, entities: entities.map(entity => ({ namespace: 'rx', entity: 'AiaoRxChange', ...entity })) });
  };
  return {
    activeBranch$,
    addEventListener,
    branchFind,
    branchFindOne,
    changeFind,
    changeLogWritten,
    connected$,
    getCurrentBranch,
    getLocalRepositories,
    getRepository,
    getAiaoRxChangeSequence,
    historyManager,
    localAdapterGetRepository,
    localAdapterResolutions: () => resolutions,
    putBackFind,
    removeEventListener,
    repositorySyncComplete: settleRepositorySync(REPOSITORY_SYNC_COMPLETE_EVENT),
    repositorySyncFailed: settleRepositorySync(REPOSITORY_SYNC_ERROR_EVENT),
    rx,
    switchBranch,
    syncFind
  };
};

beforeEach(() => {
  findAllMock = vi.fn(() => of([]));
  countMock = vi.fn(() => of(0));
});

afterEach(() => {
  for (const manager of managers) manager.destroy();
  managers.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('历史流、作用域与撤销重做执行', () => {
  // 评审 #12：清单与计数同一口径（`buildPendingPushWhere`），端到端由 pglite 包的真库用例守，这里守本包自己的那一半
  describe('pushableHistories$（US-317）', () => {
    const collect = (harness: Harness) => {
      const emitted: HistoryItem[][] = [];
      const subscription = harness.historyManager.pushableHistories$.subscribe(items => emitted.push(items));
      return { emitted, subscription };
    };
    /** 清单与操作历史的活查询共用变更表的 findAll：清单的查询带 remoteId 条件，操作历史的没有 */
    const isPendingPushQuery = (query: unknown) => getRule(asQuery(query), 'remoteId') !== undefined;
    const pendingPushQueries = () => findAllMock.mock.calls.filter(([query]) => isPendingPushQuery(query));
    const listChanges = (changes: AiaoRxChange[]) =>
      findAllMock.mockImplementation((query: unknown) => of(isPendingPushQuery(query) ? changes : []));

    it('按待推条件查当前分支上没撤销、没推上去的变更，一个事务一项、最新在前；查全部行，不受默认 100 行截断', async () => {
      const harness = createHarness({ connected: true });
      const transactionId = 'tx-pushable' as UUID;
      listChanges([
        createChange(4, { transactionId }),
        createChange(3, { transactionId, entity: 'Post' }),
        createChange(2)
      ]);

      const { emitted, subscription } = collect(harness);
      await vi.waitFor(() => expect(emitted.at(-1)).toHaveLength(2));

      expect(emitted.at(-1)!.map(item => item.changes.map(change => change.id))).toEqual([[4, 3], [2]]);
      const query = asQuery(pendingPushQueries()[0][0]);
      expect(getRule(query, 'branchId')?.value).toBe('main');
      expect(getRule(query, 'revertChangeId')).toMatchObject({ operator: '=', value: null });
      expect(getRule(query, 'remoteId')).toMatchObject({ operator: '=', value: null });
      expect(query.orderBy).toEqual([{ field: 'id', sort: 'desc' }]);
      subscription.unsubscribe();
    });

    it('同步结算之后重查一遍清单：推上去的那几项随之消失', async () => {
      const harness = createHarness({ connected: true });
      listChanges([createChange(2), createChange(1)]);
      const { emitted, subscription } = collect(harness);
      await vi.waitFor(() => expect(emitted.at(-1)).toHaveLength(2));

      listChanges([createChange(2)]);
      harness.repositorySyncComplete();

      await vi.waitFor(() => expect(emitted.at(-1)).toHaveLength(1));
      expect(emitted.at(-1)!.map(item => item.changeId)).toEqual([2]);
      subscription.unsubscribe();
    });

    it('没连上时清单为空，不查变更表', async () => {
      const harness = createHarness({ connected: false });
      const { emitted, subscription } = collect(harness);

      await vi.waitFor(() => expect(emitted).toEqual([[]]));
      expect(pendingPushQueries()).toEqual([]);
      subscription.unsubscribe();
    });
  });

  describe('history streams', () => {
    it('emits histories, counts and repository-aware undo histories', async () => {
      const changes = [
        createChange(5),
        createChange(4, { entity: 'Post' }),
        createChange(3, { remoteId: 30 }),
        createChange(2, { revertChangeId: 20 }),
        createChange(1)
      ];
      findAllMock.mockReturnValue(of(changes));
      const harness = createHarness({ firstConnectedAt });
      harness.syncFind.mockResolvedValue([
        { branchId: 'main', entity: 'User', lastPushedChangeId: 1, namespace: 'public' },
        { branchId: 'main', entity: 'Post', lastPushedChangeId: null, namespace: 'public' }
      ]);

      const historiesPromise = firstValueFrom(harness.historyManager.histories$);
      const countPromise = firstValueFrom(harness.historyManager.count$);
      const undoPromise = firstValueFrom(harness.historyManager.undoHistories$);
      const undoCountPromise = firstValueFrom(harness.historyManager.undoCount$);
      harness.connected$.next(true);

      const [histories, count, undoHistories, undoCount] = await Promise.all([
        historiesPromise,
        countPromise,
        undoPromise,
        undoCountPromise
      ]);

      expect(histories.map(history => history.changeId)).toEqual([5, 4, 3, 2, 1]);
      expect(count).toBe(5);
      expect(undoHistories.map(history => history.changeId)).toEqual([5, 4]);
      expect(undoCount).toBe(2);
      expect(harness.syncFind).toHaveBeenCalled();
    });

    it('returns no undo histories when there is no active branch', async () => {
      findAllMock.mockReturnValue(of([createChange(1)]));
      const harness = createHarness({ firstConnectedAt });
      // 活跃分支流连上之后才查：undo session 跟随、待推数、历史流三条常驻订阅先各查一次（都得拿到分支，
      // 历史流才会发出），此后 `undoHistories$` 自己那次查询才看到「没有活跃分支」。
      // 子分支分叉点不走这条流：它每次现查库里的激活分支（US-315）。
      const LONG_LIVED_BRANCH_STREAMS = 3;
      harness.branchFindOne.mockImplementation(() =>
        of(harness.branchFindOne.mock.calls.length > LONG_LIVED_BRANCH_STREAMS ? null : activeBranch)
      );
      const undoPromise = firstValueFrom(harness.historyManager.undoHistories$);

      harness.connected$.next(true);

      await expect(undoPromise).resolves.toEqual([]);
      expect(harness.syncFind).not.toHaveBeenCalled();
    });

    it.each([
      ['Error', new Error('sync lookup failed')],
      ['non-Error', 'sync lookup failed']
    ])('normalizes %s failures through errors$', async (_label, failure) => {
      findAllMock.mockReturnValue(of([createChange(1)]));
      // 没有可推送的仓库：待推数不查同步记录，报出来的只有可撤销列表这一次失败
      const harness = createHarness({ firstConnectedAt, entities: [LocalOnlyNote] });
      harness.syncFind.mockRejectedValue(failure);
      const errors: Error[] = [];
      harness.historyManager.errors$.subscribe(error => errors.push(error));
      const undoPromise = firstValueFrom(harness.historyManager.undoHistories$);

      harness.connected$.next(true);

      await expect(undoPromise).resolves.toEqual([]);
      await vi.waitFor(() => expect(errors).toHaveLength(1));
      expect(errors[0]).toBeInstanceOf(Error);
      expect(errors[0].message).toBe('sync lookup failed');
    });

    it('uses a stable generated session cutoff when firstConnectedAt is absent', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-07-10T10:00:00.000Z'));
      findAllMock.mockReturnValue(of([]));
      const harness = createHarness();
      const subscription = harness.historyManager.histories$.subscribe();

      harness.connected$.next(true);
      await vi.waitFor(() => expect(findAllMock).toHaveBeenCalledTimes(1));
      vi.setSystemTime(new Date('2026-07-10T11:00:00.000Z'));
      harness.activeBranch$.next({ id: 'other', activated: true } as AiaoRxBranch);
      await vi.waitFor(() => expect(findAllMock).toHaveBeenCalledTimes(2));

      const firstQuery = asQuery(findAllMock.mock.calls[0][0]);
      const secondQuery = asQuery(findAllMock.mock.calls[1][0]);
      expect(getRule(firstQuery, 'createdAt')?.value).toEqual(new Date('2026-07-10T10:00:00.000Z'));
      expect(getRule(secondQuery, 'createdAt')?.value).toBe(getRule(firstQuery, 'createdAt')?.value);
      expect(getRule(secondQuery, 'branchId')?.value).toBe('other');
      subscription.unsubscribe();
    });
  });

  describe('history scopes and cache lifetime', () => {
    it('creates database, repository and entity scopes from every supported input form', () => {
      const harness = createHarness();
      const database = harness.historyManager.history();
      const explicitDatabase = harness.historyManager.history({ type: 'database' });
      const repository = harness.historyManager.history(AiaoRxChange);
      const instance = Object.create(AiaoRxChange.prototype) as AiaoRxChange;
      Object.defineProperty(instance, 'id', { value: 42 });
      const entity = harness.historyManager.history(instance);
      const zeroIdInstance = Object.create(AiaoRxChange.prototype) as AiaoRxChange;
      Object.defineProperty(zeroIdInstance, 'id', { value: 0 });
      const zeroId = harness.historyManager.history(zeroIdInstance);
      const metadata = getEntityMetadata(AiaoRxChange);

      expect(database.type).toBe('database');
      expect(repository.type).toBe('repository');
      expect(entity.type).toBe('entity');
      expect(zeroId.type).toBe('entity');
      expect(explicitDatabase.type).toBe('database');

      // 「不同入参形式指向同一作用域」要在**订阅之下**比较：缓存条目的生死跟着引用计数走，
      // 没有订阅者的 api 不进缓存（否则 history(record).undo() 会按记录 id 永久堆积，
      // 见 history-scope-api.spec.ts）。所以先订阅让作用域成为该 cacheKey 的规范实例。
      const databaseSub = harness.historyManager.history().histories$.subscribe();
      const repositorySub = harness.historyManager.history(AiaoRxChange).histories$.subscribe();

      const canonicalDatabase = harness.historyManager.history();
      expect(harness.historyManager.history({ type: 'database' })).toBe(canonicalDatabase);

      const canonicalRepository = harness.historyManager.history(AiaoRxChange);
      expect(
        harness.historyManager.history({
          entity: metadata.name,
          namespace: metadata.namespace,
          type: 'repository'
        })
      ).toBe(canonicalRepository);

      databaseSub.unsubscribe();
      repositorySub.unsubscribe();
    });

    it('creates a repositories scope from an entity array, cached regardless of order（US-316）', () => {
      const harness = createHarness();
      const scope = harness.historyManager.history([User, Post]);
      const subscription = scope.histories$.subscribe();

      expect(scope.type).toBe('repositories');
      expect(harness.historyManager.history([Post, User])).toBe(scope);
      expect(() => harness.historyManager.history([])).toThrow(AiaoRxError);

      subscription.unsubscribe();
    });

    // 评审 #12：作用域走真实的 `#repositoriesScope` 路径——中间表由 schemaManager 的生成实体与两端给出
    it('多仓库作用域按 schemaManager 找出两端都列出的中间表，一并算进作用域；只列一端时不算', async () => {
      findAllMock.mockReturnValue(
        of([
          createChange(4, { entity: 'PostUserJunction' }),
          createChange(3, { entity: 'Post' }),
          createChange(2, { entity: 'Tag' }),
          createChange(1)
        ])
      );
      const harness = createHarness({ firstConnectedAt, schemaManager: junctionSchemaManager });

      const both = firstValueFrom(harness.historyManager.history([User, Post]).histories$);
      const userOnly = firstValueFrom(harness.historyManager.history([User]).histories$);
      harness.connected$.next(true);

      expect((await both).map(history => history.changeId)).toEqual([4, 3, 1]);
      expect((await userOnly).map(history => history.changeId)).toEqual([1]);
    });

    it('keeps a cached scope until its final subscription is released', () => {
      const harness = createHarness();
      const scope = { entity: 'User', namespace: 'public', type: 'repository' } as const;
      const first = harness.historyManager.history(scope);
      const firstSubscription = first.redoHistories$.subscribe();
      const secondSubscription = first.redoHistories$.subscribe();

      firstSubscription.unsubscribe();
      expect(harness.historyManager.history(scope)).toBe(first);
      secondSubscription.unsubscribe();

      expect(harness.historyManager.history(scope)).not.toBe(first);
    });

    it('filters all scoped streams and their counts through the same scope', async () => {
      const transactionId = 'transaction-1' as UUID;
      const userChanges = [
        createChange(4, { transactionId, type: 'INSERT' }),
        createChange(3, { entity: 'Post', transactionId, type: 'UPDATE' }),
        createChange(2, { transactionId, type: 'DELETE' })
      ];
      const changes = [...userChanges, createChange(1, { entity: 'Post' })];
      findAllMock.mockReturnValue(of(changes));
      const harness = createHarness({ firstConnectedAt });
      harness.historyManager.pushToRedoStack(convertChangesToHistories(changes));
      const scope = harness.historyManager.history({ entity: 'User', namespace: 'public', type: 'repository' });

      const historiesPromise = firstValueFrom(scope.histories$);
      const undoHistoriesPromise = firstValueFrom(scope.undoHistories$);
      const redoHistoriesPromise = firstValueFrom(scope.redoHistories$);
      const countPromise = firstValueFrom(scope.count$);
      const undoCountPromise = firstValueFrom(scope.undoCount$);
      const redoCountPromise = firstValueFrom(scope.redoCount$);
      harness.connected$.next(true);

      const [histories, undoHistories, redoHistories, count, undoCount, redoCount] = await Promise.all([
        historiesPromise,
        undoHistoriesPromise,
        redoHistoriesPromise,
        countPromise,
        undoCountPromise,
        redoCountPromise
      ]);

      expect(histories).toHaveLength(1);
      expect(histories[0].changes.map(change => change.id)).toEqual([4, 2]);
      expect(histories[0].count).toBe(2);
      expect(histories[0].description).toBe('事务: 创建1条, 删除1条');
      expect(undoHistories).toEqual(histories);
      expect(redoHistories).toEqual(histories);
      expect([count, undoCount, redoCount]).toEqual([1, 1, 1]);
    });

    it('honors explicit entity scopes', async () => {
      findAllMock.mockReturnValue(of([createChange(2), createChange(1)]));
      const harness = createHarness({ firstConnectedAt });
      const scope = harness.historyManager.history({
        entity: 'User',
        entityId: 'entity-1',
        namespace: 'public',
        type: 'entity'
      });
      const historiesPromise = firstValueFrom(scope.histories$);

      harness.connected$.next(true);

      await expect(historiesPromise).resolves.toEqual([expect.objectContaining({ changeId: 1 })]);
    });
  });

  describe('sync boundaries', () => {
    it('hides old undo history until a valid post-clear id establishes a permanent boundary', async () => {
      const changes = [createChange(10), createChange(9), createChange(8)];
      findAllMock.mockReturnValue(of(changes));
      const harness = createHarness({ firstConnectedAt });
      let undoHistories: HistoryItem[] = [];
      let redoHistories: HistoryItem[] = [];
      const undoSubscription = harness.historyManager.undoHistories$.subscribe(value => {
        undoHistories = value;
      });
      const redoSubscription = harness.historyManager.redoHistories$.subscribe(value => {
        redoHistories = value;
      });
      harness.connected$.next(true);
      await vi.waitFor(() => expect(undoHistories).toHaveLength(3));
      harness.historyManager.pushToRedoStack([createHistory(createChange(20))]);
      await vi.waitFor(() => expect(redoHistories).toHaveLength(1));

      harness.historyManager.clearUndoHistory();
      await vi.waitFor(() => expect(undoHistories).toEqual([]));
      expect(redoHistories).toEqual([]);
      harness.historyManager.resetSyncCleared();
      harness.historyManager.resetSyncCleared([0, -1, 1.5, Number.NaN]);
      expect(undoHistories).toEqual([]);

      harness.historyManager.resetSyncCleared([10, 9]);
      await vi.waitFor(() => expect(undoHistories.map(history => history.changeId)).toEqual([10, 9]));
      harness.historyManager.resetSyncCleared([11]);
      expect(undoHistories.map(history => history.changeId)).toEqual([10, 9]);

      harness.historyManager.clearUndoHistory();
      harness.historyManager.resetSyncCleared([5]);
      await vi.waitFor(() => expect(undoHistories.map(history => history.changeId)).toEqual([10, 9]));
      undoSubscription.unsubscribe();
      redoSubscription.unsubscribe();
    });

    it('filters the permanent boundary in the pure undoability predicate', () => {
      const histories = [
        createHistory(createChange(3)),
        createHistory(createChange(2)),
        createHistory(createChange(1)),
        { ...createHistory(createChange(4)), changes: [] }
      ];

      expect(filterUndoableHistories(histories, new Map(), 2).map(history => history.changeId)).toEqual([3, 4]);
    });
  });

  describe('undo and redo execution', () => {
    it('applies real undo and redo actions, metadata and stack transitions', async () => {
      const changes = [
        createChange(3, { entityId: 'inserted' as UUID, type: 'INSERT' }),
        createChange(2, {
          entity: 'AiaoRxChange',
          entityId: '2' as UUID,
          inversePatch: { value: 1 },
          namespace: 'rx',
          patch: { value: 2 },
          type: 'UPDATE'
        }),
        createChange(1, {
          entityId: 'deleted' as UUID,
          inversePatch: { value: 1 },
          patch: null,
          type: 'DELETE'
        })
      ];
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue(changes);
      const api = harness.historyManager.history();

      await api.undo(3);

      expect(harness.switchBranch).toHaveBeenCalledTimes(1);
      const undoCall = harness.switchBranch.mock.calls[0][0] as SwitchBranchInput;
      // 回放只作用于当前分支，不自带 branchId —— 事务外采样会在并发切换时把 activated
      // 与全部触发器倒回旧分支（见 SwitchBranchOptions.branchId）。
      expect(undoCall.branchId).toBeUndefined();
      expect(undoCall.actions.updateAiaoRxChangeSequence).toBe(103);
      expect(undoCall.actions.updates.get('rx:AiaoRxChange:3')?.patch).toEqual(
        expect.objectContaining({ revertChangeId: 101, revertChangedAt: expect.any(Date) })
      );
      expect(undoCall.actions.updates.get('rx:AiaoRxChange:2')?.patch).toEqual(
        expect.objectContaining({ revertChangeId: 102 })
      );
      expect(undoCall.actions.updates.get(getAiaoRxChangeKey(changes[1]))?.patch).toEqual({ value: 1 });
      expect(undoCall.actions.updates.get('rx:AiaoRxChange:1')?.patch).toEqual(
        expect.objectContaining({ revertChangeId: 103 })
      );
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(3);

      await api.redo(3);

      expect(harness.switchBranch).toHaveBeenCalledTimes(2);
      const redoCall = harness.switchBranch.mock.calls[1][0] as SwitchBranchInput;
      expect(redoCall.actions.updates.get('rx:AiaoRxChange:1')?.patch).toEqual(
        expect.objectContaining({ revertChangeId: null })
      );
      expect(redoCall.actions.updates.get('rx:AiaoRxChange:2')?.patch).toEqual(
        expect.objectContaining({ revertChangeId: null })
      );
      expect(redoCall.actions.updates.get(getAiaoRxChangeKey(changes[1]))?.patch).toEqual({ value: 2 });
      expect(redoCall.actions.updates.get('rx:AiaoRxChange:3')?.patch).toEqual(
        expect.objectContaining({ revertChangeId: null })
      );
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
    });

    it('撤销 / 重做已提交、只是没落盘：照常入栈出栈，错误原样交给调用方', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(1)]);
      const api = harness.historyManager.history();
      const lost = durabilityLost();

      harness.switchBranch.mockRejectedValueOnce(lost);
      await expect(api.undo()).rejects.toBe(lost);
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(1);

      harness.switchBranch.mockRejectedValueOnce(lost);
      await expect(api.redo()).rejects.toBe(lost);
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
    });

    // 断开途中适配器已经拆掉、名字还没解绑，这时再按名字解析会新开一个实例去占同一个库，下一次连接就抢不到迁移锁
    it.each([
      ['重做栈是空的', false],
      ['重做栈里有东西', true]
    ])('重查子分支分叉点，%s：用查到的那个适配器，不按名字再解析一次', async (_kind, undone) => {
      const harness = createHarness({ connected: true, entities: [], firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(1)]);
      if (undone) await harness.historyManager.history().undo();
      const subscription = harness.historyManager.undoHistories$.subscribe();
      await vi.waitFor(() => expect(harness.branchFind).toHaveBeenCalled());
      const resolved = harness.localAdapterResolutions();
      const synced = harness.syncFind.mock.calls.length;
      const queried = harness.branchFind.mock.calls.length;
      harness.historyManager.refreshChildForks();
      await vi.waitFor(() => expect(harness.branchFind.mock.calls.length).toBeGreaterThan(queried));
      if (undone) await vi.waitFor(() => expect(harness.syncFind.mock.calls.length).toBeGreaterThan(synced));
      expect(harness.localAdapterResolutions()).toBe(resolved);
      subscription.unsubscribe();
    });

    it('推送结束重查重做栈：越过了的停在那里并给出原因，推送没成功的放开', async () => {
      const harness = createHarness({ connected: true, firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(1)]);
      const api = harness.historyManager.history();
      await api.undo();
      const seen: unknown[] = [];
      const subscription = combineLatest([api.redoCount$, api.redoBarrier$]).subscribe(state => seen.push(state));
      expect(seen.at(-1)).toEqual([1, null]);

      const claims = harness.rx.versionManager.pushInFlight.session();
      claims.claim('public:User', 1);
      await api.redo();
      expect(harness.switchBranch).toHaveBeenCalledTimes(1);
      expect(seen.at(-1)).toEqual([0, { reason: 'passed_by_push' }]);

      claims.release();
      harness.repositorySyncFailed();
      await vi.waitFor(() => expect(seen.at(-1)).toEqual([1, null]));

      harness.syncFind.mockResolvedValue([{ namespace: 'public', entity: 'User', lastPushedChangeId: 1 }]);
      harness.repositorySyncComplete();
      await vi.waitFor(() => expect(seen.at(-1)).toEqual([0, { reason: 'passed_by_push' }]));
      subscription.unsubscribe();
    });

    // 撤销也现查子分支分叉点，会让途中那次重查的分叉点过期；推送位置只有重查才查，不能跟着一起作废
    it('重查重做栈途中点了撤销：推送位置照样更新，不停在推送失败之前的样子', async () => {
      const harness = createHarness({ connected: true, firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(2), createChange(1)]);
      const api = harness.historyManager.history();
      await api.undo();
      const seen: unknown[] = [];
      const subscription = combineLatest([api.redoCount$, api.redoBarrier$]).subscribe(state => seen.push(state));
      const claims = harness.rx.versionManager.pushInFlight.session();
      claims.claim('public:User', 2);
      await api.redo();
      expect(seen.at(-1)).toEqual([0, { reason: 'passed_by_push' }]);

      claims.release();
      harness.repositorySyncFailed();
      await api.undo();

      await vi.waitFor(() => expect(seen.at(-1)).toEqual([2, null]));
      subscription.unsubscribe();
    });

    it('离线补发结束后重查推送进度：撤销和重做的视图都跟着变', async () => {
      const changes = [createChange(2), createChange(1)];
      findAllMock.mockReturnValue(of(changes));
      const harness = createHarness({ connected: true, firstConnectedAt });
      harness.changeFind.mockResolvedValue(changes);
      const api = harness.historyManager.history();
      await api.undo();
      const seen: unknown[] = [];
      const subscription = combineLatest([api.undoCount$, api.redoCount$, api.redoBarrier$]).subscribe(state =>
        seen.push(state)
      );
      await vi.waitFor(() => expect(seen.at(-1)).toEqual([1, 1, null]));

      harness.syncFind.mockResolvedValue([{ namespace: 'public', entity: 'User', lastPushedChangeId: 2 }]);
      harness.historyManager.refreshPushProgress();

      await vi.waitFor(() => expect(seen.at(-1)).toEqual([0, 0, { reason: 'passed_by_push' }]));
      subscription.unsubscribe();
    });

    it('管理器已经销毁：补发晚到的重查什么也不查', async () => {
      const changes = [createChange(2), createChange(1)];
      findAllMock.mockReturnValue(of(changes));
      const harness = createHarness({ connected: true, firstConnectedAt });
      harness.changeFind.mockResolvedValue(changes);
      const api = harness.historyManager.history();
      await api.undo();
      let undoable = 0;
      const subscription = api.undoCount$.subscribe(count => (undoable = count));
      await vi.waitFor(() => expect(undoable).toBe(1));
      harness.historyManager.destroy();
      const resolved = harness.localAdapterResolutions();

      harness.historyManager.refreshPushProgress();
      await new Promise<void>(resolve => setTimeout(resolve, 20));

      expect(harness.localAdapterResolutions()).toBe(resolved);
      subscription.unsubscribe();
    });

    it('uses the default single step and skips zero-step or empty operations', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(2), createChange(1)]);
      const api = harness.historyManager.history();

      await api.undo(0);
      expect(harness.switchBranch).not.toHaveBeenCalled();
      await api.undo();
      expect(harness.switchBranch).toHaveBeenCalledTimes(1);
      await api.redo();
      expect(harness.switchBranch).toHaveBeenCalledTimes(2);
      await api.redo();
      expect(harness.switchBranch).toHaveBeenCalledTimes(2);
    });

    it('skips undo when no active branch can be fetched', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.branchFind.mockResolvedValue([]);

      await harness.historyManager.history().undo();

      expect(harness.changeFind).not.toHaveBeenCalled();
      expect(harness.switchBranch).not.toHaveBeenCalled();
    });

    it('adds the permanent boundary to direct undo queries', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(11)]);
      harness.historyManager.clearUndoHistory();
      harness.historyManager.resetSyncCleared([11]);

      await harness.historyManager.history().undo();

      const query = asQuery(harness.changeFind.mock.calls[0][0]);
      expect(getRule(query, 'id')).toEqual({ field: 'id', operator: '>', value: 10 });
    });

    it('cancels an undo that crosses the second generation check', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(1)]);
      // 悬停点取 getAiaoRxChangeSequence：它落在两次代次检查之间（回放本身不再查当前分支，
      // 分支由适配器在切换事务内解析）。
      const sequence = deferred<number>();
      harness.getAiaoRxChangeSequence.mockReturnValue(sequence.promise);

      const undo = harness.historyManager.history().undo();
      await vi.waitFor(() => expect(harness.getAiaoRxChangeSequence).toHaveBeenCalled());
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(true);
      harness.historyManager.clearUndoHistory();
      sequence.resolve(100);
      await undo;

      expect(harness.switchBranch).not.toHaveBeenCalled();
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);
    });

    it('resets execution state and keeps the operation queue usable after failure', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(1)]);
      harness.getAiaoRxChangeSequence.mockRejectedValueOnce(new Error('sequence failed'));
      const api = harness.historyManager.history();

      await expect(api.undo()).rejects.toThrow('sequence failed');
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);
      harness.getAiaoRxChangeSequence.mockResolvedValue(100);
      await api.undo();

      expect(harness.switchBranch).toHaveBeenCalledTimes(1);
    });
  });

  describe('cross-scope transaction boundaries (RXD-026)', () => {
    const USER_SCOPE: HistoryScope = { entity: 'User', namespace: 'public', type: 'repository' };
    /** 同一个事务同时改了 public:User 和 public:Post */
    const crossScopeTransaction = (): AiaoRxChange[] => [
      createChange(2, { transactionId: 'tx-1' as UUID }),
      createChange(1, { entity: 'Post', entityId: 'post-1' as UUID, transactionId: 'tx-1' as UUID })
    ];

    it('refuses a scoped undo that would revert only part of a transaction', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue(crossScopeTransaction());

      await expect(harness.historyManager.history(USER_SCOPE).undo()).rejects.toBeInstanceOf(
        AiaoRxCrossScopeTransactionError
      );
      expect(harness.switchBranch).not.toHaveBeenCalled();
    });

    it('reverts the whole transaction from the database scope', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue(crossScopeTransaction());

      await harness.historyManager.history().undo();

      const call = harness.switchBranch.mock.calls[0][0] as SwitchBranchInput;
      expect(call.actions.updates.has('rx:AiaoRxChange:2')).toBe(true);
      expect(call.actions.updates.has('rx:AiaoRxChange:1')).toBe(true);
    });

    it('reverts the whole transaction from a scope listing both repositories（US-316）', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue(crossScopeTransaction());

      await harness.historyManager.history([User, Post]).undo();

      const call = harness.switchBranch.mock.calls[0][0] as SwitchBranchInput;
      expect(call.actions.updates.has('rx:AiaoRxChange:2')).toBe(true);
      expect(call.actions.updates.has('rx:AiaoRxChange:1')).toBe(true);
    });

    it('applies a transaction that stays inside the scope', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([
        createChange(2, { transactionId: 'tx-1' as UUID }),
        createChange(1, { entityId: 'user-2' as UUID, transactionId: 'tx-1' as UUID })
      ]);

      await harness.historyManager.history(USER_SCOPE).undo();

      const call = harness.switchBranch.mock.calls[0][0] as SwitchBranchInput;
      expect(call.actions.updates.has('rx:AiaoRxChange:2')).toBe(true);
      expect(call.actions.updates.has('rx:AiaoRxChange:1')).toBe(true);
    });

    it('rejects before applying anything when a later step crosses the scope', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.changeFind.mockResolvedValue([createChange(3), ...crossScopeTransaction()]);

      await expect(harness.historyManager.history(USER_SCOPE).undo(2)).rejects.toBeInstanceOf(
        AiaoRxCrossScopeTransactionError
      );
      expect(harness.switchBranch).not.toHaveBeenCalled();
    });

    it('refuses a scoped redo that would replay only part of a transaction', async () => {
      const harness = createHarness({ firstConnectedAt });
      harness.historyManager.pushToRedoStack([createHistory(...crossScopeTransaction())]);

      await expect(harness.historyManager.history(USER_SCOPE).redo()).rejects.toBeInstanceOf(
        AiaoRxCrossScopeTransactionError
      );
      expect(harness.switchBranch).not.toHaveBeenCalled();
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(1);
    });
  });

  describe('branch-scoped undo sessions (RXD-026)', () => {
    const featureBranch = { activated: true, id: 'feature' } as AiaoRxBranch;

    it('同步来源回调在换挂后只清 main，保留另一分支的 undo 与 redo', async () => {
      findAllMock.mockReturnValue(of([createChange(3), createChange(2)]));
      const harness = createHarness({ connected: true, firstConnectedAt });
      const invalidate = harness.historyManager.captureUndoHistory('main');
      harness.activeBranch$.next(featureBranch);
      harness.historyManager.pushToRedoStack([createHistory(createChange(4, { branchId: 'feature' }))]);
      const featureGeneration = harness.historyManager.undoSessionGeneration;

      invalidate();

      expect(harness.historyManager.undoSessionGeneration).toBe(featureGeneration);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(2);
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(1);
      harness.activeBranch$.next(activeBranch);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toEqual([]);
      harness.activeBranch$.next(featureBranch);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(2);
    });

    it('旧同步回调不清后来换代且已被新本地写恢复的 main 会话', async () => {
      findAllMock.mockReturnValue(of([createChange(3), createChange(2)]));
      const harness = createHarness({ connected: true, firstConnectedAt });
      const invalidate = harness.historyManager.captureUndoHistory('main');
      harness.historyManager.clearUndoHistory();
      harness.historyManager.resetSyncCleared([3]);
      const generation = harness.historyManager.undoSessionGeneration;

      invalidate();

      expect(harness.historyManager.undoSessionGeneration).toBe(generation);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(1);
    });

    it('clears undo history only on the branch that synced', async () => {
      findAllMock.mockReturnValue(of([createChange(3), createChange(2)]));
      const harness = createHarness({ connected: true, firstConnectedAt });

      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(2);

      harness.historyManager.clearUndoHistory();
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toEqual([]);

      harness.activeBranch$.next(featureBranch);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(2);

      harness.activeBranch$.next(activeBranch);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toEqual([]);
    });

    it('clears every branch when the whole session is reset', async () => {
      findAllMock.mockReturnValue(of([createChange(3), createChange(2)]));
      const harness = createHarness({ connected: true, firstConnectedAt });
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(2);

      harness.historyManager.clearAllUndoHistory();

      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toEqual([]);
      harness.activeBranch$.next(featureBranch);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toEqual([]);
    });

    it('keeps a per-branch boundary when the other branch recovers its session', async () => {
      findAllMock.mockReturnValue(of([createChange(3), createChange(2)]));
      const harness = createHarness({ connected: true, firstConnectedAt });
      harness.historyManager.clearUndoHistory();
      // 只恢复 main 的 session；feature 从未被清空，本来就该是完整的
      harness.historyManager.resetSyncCleared([3]);

      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(1);
      harness.activeBranch$.next(featureBranch);
      await expect(firstValueFrom(harness.historyManager.undoHistories$)).resolves.toHaveLength(2);
    });

    it('never reuses an undo session generation across branches', () => {
      const harness = createHarness({ connected: true, firstConnectedAt });
      const seen = new Set<number>([harness.historyManager.undoSessionGeneration]);

      harness.historyManager.clearUndoHistory();
      seen.add(harness.historyManager.undoSessionGeneration);
      harness.activeBranch$.next(featureBranch);
      seen.add(harness.historyManager.undoSessionGeneration);
      harness.historyManager.clearUndoHistory();
      seen.add(harness.historyManager.undoSessionGeneration);

      expect(seen.size).toBe(4);
    });
  });

  describe('serialized state changes', () => {
    it('reports syncing state for fulfilled and rejected work', async () => {
      const harness = createHarness();
      const success = deferred<string>();
      const successResult = harness.historyManager.syncing(() => success.promise);
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(true);
      success.resolve('done');
      await expect(successResult).resolves.toBe('done');
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);

      const failure = deferred<string>();
      const failureResult = harness.historyManager.syncing(() => failure.promise);
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(true);
      failure.reject(new Error('sync failed'));
      await expect(failureResult).rejects.toThrow('sync failed');
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);
    });

    it('keeps syncing state true while a second overlapping sync is still in flight (RXD-027)', async () => {
      const harness = createHarness();
      const first = deferred<string>();
      const second = deferred<string>();

      const firstResult = harness.historyManager.syncing(() => first.promise);
      const secondResult = harness.historyManager.syncing(() => second.promise);
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(true);

      first.resolve('first-done');
      await firstResult;
      // 第二个同步仍未完成，标志不能被先结束的第一个提前清掉
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(true);

      second.resolve('second-done');
      await secondResult;
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);
    });

    describe('别的标签页离开之后核对重做栈', () => {
      const leaveWith = async (missed: AiaoRxChange[]) => {
        const harness = createHarness({ connected: true });
        await vi.waitFor(() => expect(harness.historyManager.currentUndoBranchId).toBe(activeBranch.id));
        harness.historyManager.pushToRedoStack([createHistory(createChange(2))]);
        harness.changeFind.mockResolvedValue(missed);
        harness.changeLogWritten(PEER_LEFT_EVENT);
        await vi.waitFor(() => expect(harness.changeFind).toHaveBeenCalledTimes(1));
        return harness;
      };

      it('当前分支上有它没通知过来的新写入：作废重做栈', async () => {
        const harness = await leaveWith([createChange(9)]);

        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
        });
        expect(harness.switchBranch).toHaveBeenCalledTimes(1);
        // 只看当前分支上、撤销之后、不是拉取写进来的
        expect(harness.changeFind.mock.calls[0][0].where.rules).toEqual([
          { field: 'branchId', operator: '=', value: activeBranch.id },
          { field: 'id', operator: '>', value: 0 },
          { field: 'remoteId', operator: '=', value: null }
        ]);
      });

      it('没有新写入：重做栈留着', async () => {
        const harness = await leaveWith([]);
        await new Promise(resolve => setTimeout(resolve, 20));

        await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(1);
        expect(harness.switchBranch).not.toHaveBeenCalled();
      });

      it('它推送被拒、写了退回的那一步就关掉：撤销过的不能再重做', async () => {
        const harness = createHarness({ connected: true });
        await vi.waitFor(() => expect(harness.historyManager.currentUndoBranchId).toBe(activeBranch.id));
        const undone = createChange(2, { revertChangeId: 5 });
        harness.historyManager.pushToRedoStack([createHistory(undone)]);
        // 连上时的那次重查先跑完，不让它替这一次查到退回的那一步
        await new Promise(resolve => setTimeout(resolve, 20));
        // 退回的那一步 `remoteId` 是 0，不算新写入；它排在撤销之后
        harness.putBackFind.mockResolvedValue([createChange(9, { remoteId: LOCAL_ONLY_REMOTE_ID })]);
        harness.changeFind.mockImplementation(async (query: unknown) =>
          getRule(asQuery(query), 'revertChangeId') ? [undone] : []
        );
        await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(1);

        harness.changeLogWritten(PEER_LEFT_EVENT);

        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
        });
        await expect(firstValueFrom(harness.historyManager.history().redoBarrier$)).resolves.toEqual({
          reason: 'passed_by_push'
        });
      });
    });

    it('invalidates every redo change and clears the stack after switch succeeds', async () => {
      const harness = createHarness();
      const switchResult = deferred<void>();
      harness.switchBranch.mockReturnValue(switchResult.promise);
      const transactionId = 'transaction-2' as UUID;
      harness.historyManager.pushToRedoStack([
        createHistory(createChange(2, { transactionId }), createChange(1, { transactionId }))
      ]);

      const invalidation = harness.historyManager.invalidateRedoStack();
      await vi.waitFor(() => expect(harness.switchBranch).toHaveBeenCalledTimes(1));
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(true);
      const input = harness.switchBranch.mock.calls[0][0] as SwitchBranchInput;
      const firstPatch = input.actions.updates.get('rx:AiaoRxChange:2');
      const secondPatch = input.actions.updates.get('rx:AiaoRxChange:1');
      const redoInvalidatedAt = firstPatch?.patch?.redoInvalidatedAt;
      expect(redoInvalidatedAt).toBeInstanceOf(Date);
      expect(secondPatch?.patch?.redoInvalidatedAt).toBe(redoInvalidatedAt);
      expect(firstPatch?.inversePatch).toEqual({ redoInvalidatedAt: null });
      switchResult.resolve(undefined);
      await invalidation;

      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
    });

    it('serializes concurrent invalidations and lets a later task run after rejection', async () => {
      const harness = createHarness();
      harness.historyManager.pushToRedoStack([createHistory(createChange(1))]);
      const firstSwitch = deferred<void>();
      harness.switchBranch.mockReturnValueOnce(firstSwitch.promise);

      const first = harness.historyManager.invalidateRedoStack();
      const queued = harness.historyManager.invalidateRedoStack();
      await vi.waitFor(() => expect(harness.switchBranch).toHaveBeenCalledTimes(1));
      firstSwitch.resolve(undefined);
      await Promise.all([first, queued]);
      expect(harness.switchBranch).toHaveBeenCalledTimes(1);

      harness.historyManager.pushToRedoStack([createHistory(createChange(2))]);
      harness.switchBranch.mockRejectedValueOnce(new Error('switch failed'));
      await expect(harness.historyManager.invalidateRedoStack()).rejects.toThrow('switch failed');
      harness.switchBranch.mockResolvedValue(undefined);
      await harness.historyManager.invalidateRedoStack();
      expect(harness.switchBranch).toHaveBeenCalledTimes(3);
    });
  });

  // PGlite 用 IndexedDB 存储、配额用满：触发作废的那次保存已经提交，写作废标记却被拒绝
  describe('作废标记写不进库（STORAGE_NOT_WRITABLE）', () => {
    const refused = (): Error => Object.assign(new Error('storage full'), { code: 'STORAGE_NOT_WRITABLE' });
    /** 第 n 次写带的作废时间，按变更 id 列出 */
    const marksOf = (harness: Harness, call: number): Record<string, unknown> => {
      const { actions } = harness.switchBranch.mock.calls[call][0] as SwitchBranchInput;
      return Object.fromEntries([...actions.updates].map(([key, { patch }]) => [key, patch?.redoInvalidatedAt]));
    };
    /** 栈里有一项（变更 1、2 同一个事务），作废它时写入被拒 */
    const refuseOnce = async () => {
      const harness = createHarness();
      const transactionId = 'transaction-refused' as UUID;
      harness.historyManager.pushToRedoStack([
        createHistory(createChange(2, { transactionId }), createChange(1, { transactionId }))
      ]);
      harness.switchBranch.mockRejectedValueOnce(refused());
      await harness.historyManager.invalidateRedoStack([3]);
      return harness;
    };

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date('2026-07-10T09:00:00.000Z'), toFake: ['Date'] });
    });

    it('重做栈照样清空，不再列出做不得的重做', async () => {
      const harness = await refuseOnce();

      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
      expect(harness.historyManager.isExecutingUndoRedo()).toBe(false);
    });

    it('下一次写入时补写，用当时的时间；补上之后不再写', async () => {
      const harness = await refuseOnce();
      const invalidatedAt = new Date();
      vi.setSystemTime(new Date('2026-07-10T10:00:00.000Z'));

      await harness.historyManager.invalidateRedoStack([4]);
      await harness.historyManager.invalidateRedoStack([5]);

      expect(harness.switchBranch).toHaveBeenCalledTimes(2);
      expect(marksOf(harness, 1)).toEqual({
        'rx:AiaoRxChange:1': invalidatedAt,
        'rx:AiaoRxChange:2': invalidatedAt
      });
    });

    it('补写与新的作废一起写，各用各的时间', async () => {
      const harness = await refuseOnce();
      const invalidatedAt = new Date();
      vi.setSystemTime(new Date('2026-07-10T10:00:00.000Z'));
      harness.historyManager.pushToRedoStack([createHistory(createChange(7))]);

      await harness.historyManager.invalidateRedoStack([8]);

      expect(marksOf(harness, 1)).toEqual({
        'rx:AiaoRxChange:1': invalidatedAt,
        'rx:AiaoRxChange:2': invalidatedAt,
        'rx:AiaoRxChange:7': new Date()
      });
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(0);
    });

    it('补写又被拒：继续留着，下一次再补', async () => {
      const harness = await refuseOnce();
      harness.switchBranch.mockRejectedValueOnce(refused());

      await harness.historyManager.invalidateRedoStack([4]);
      await harness.historyManager.invalidateRedoStack([5]);

      expect(harness.switchBranch).toHaveBeenCalledTimes(3);
      expect(marksOf(harness, 2)).toEqual(marksOf(harness, 1));
    });

    it('补写已提交、只是没写进持久存储：算补上了，错误照抛', async () => {
      const harness = await refuseOnce();
      const lost = durabilityLost();
      harness.switchBranch.mockRejectedValueOnce(lost);

      await expect(harness.historyManager.invalidateRedoStack([4])).rejects.toBe(lost);
      await harness.historyManager.invalidateRedoStack([5]);

      expect(harness.switchBranch).toHaveBeenCalledTimes(2);
    });

    it.each(['undo', 'redo'] as const)('%s 之后补写，不清重做栈；补写失败也不算它失败', async operation => {
      const harness = await refuseOnce();
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      harness.historyManager.pushToRedoStack([createHistory(createChange(7))]);
      harness.changeFind.mockResolvedValue([]);
      const scope = harness.historyManager.history();
      harness.switchBranch.mockRejectedValue(new Error('switch failed'));

      // 这个作用域里没有可做的，只剩补写会调 switchBranch
      await harness.historyManager.history({ type: 'repository', namespace: 'public', entity: 'Post' })[operation]();
      expect(marksOf(harness, 1)).toEqual(marksOf(harness, 0));
      expect(error).toHaveBeenCalledTimes(1);

      harness.switchBranch.mockResolvedValue(undefined);
      await scope.undo();
      expect(marksOf(harness, 2)).toEqual(marksOf(harness, 0));
      await expect(firstValueFrom(harness.historyManager.redoCount$)).resolves.toBe(1);
    });

    it('撤销自己被拒：抛的是撤销的错误，不去补写', async () => {
      const harness = await refuseOnce();
      const failure = refused();
      harness.changeFind.mockResolvedValue([createChange(9)]);
      harness.switchBranch.mockRejectedValueOnce(failure);

      await expect(harness.historyManager.history().undo()).rejects.toBe(failure);

      expect(harness.switchBranch).toHaveBeenCalledTimes(2);
    });

    it('中途切了分支、清空了当前分支的撤销历史：照样补写原来那几行', async () => {
      const harness = await refuseOnce();
      harness.historyManager.setUndoBranch('feature');
      harness.historyManager.clearUndoHistory();

      await harness.historyManager.invalidateRedoStack([4]);

      expect(marksOf(harness, 1)).toEqual(marksOf(harness, 0));
      expect(harness.switchBranch.mock.calls[1][0]).not.toHaveProperty('branchId');
    });

    it.each([
      ['换了数据库', (manager: HistoryManager) => manager.clearAllUndoHistory()],
      ['销毁', (manager: HistoryManager) => manager.destroy()],
      // 断开之后库可能被删掉重建，变更号从头编
      ['断开连接', (_manager: HistoryManager, { connected$ }: Harness) => connected$.next(false)]
    ])('%s：丢掉没补上的，不写到别的库里', async (_name, reset) => {
      const harness = await refuseOnce();

      reset(harness.historyManager, harness);
      await harness.historyManager.invalidateRedoStack([4]);

      expect(harness.switchBranch).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['没补上的', refuseOnce],
      [
        '重做栈里的',
        async () => {
          const harness = createHarness();
          harness.historyManager.pushToRedoStack([createHistory(createChange(1))]);
          return harness;
        }
      ]
    ])('等适配器期间换了数据库：%s变更号属于旧库，不写', async (_name, prepare) => {
      const harness = await prepare();
      const written = harness.switchBranch.mock.calls.length;
      const repositories = await harness.getLocalRepositories();
      harness.getLocalRepositories.mockClear();
      const resolving = deferred<unknown>();
      harness.getLocalRepositories.mockReturnValueOnce(resolving.promise);

      const invalidating = harness.historyManager.invalidateRedoStack([4]);
      await vi.waitFor(() => expect(harness.getLocalRepositories).toHaveBeenCalledTimes(1));
      harness.historyManager.clearAllUndoHistory();
      resolving.resolve(repositories);
      await invalidating;

      expect(harness.switchBranch).toHaveBeenCalledTimes(written);
    });

    it('写入期间换了数据库才被拒：旧库的变更号不留到新库', async () => {
      const harness = createHarness();
      harness.historyManager.pushToRedoStack([createHistory(createChange(1))]);
      const writing = deferred<void>();
      harness.switchBranch.mockReturnValueOnce(writing.promise);

      const invalidating = harness.historyManager.invalidateRedoStack([3]);
      await vi.waitFor(() => expect(harness.switchBranch).toHaveBeenCalledTimes(1));
      harness.historyManager.clearAllUndoHistory();
      writing.reject(refused());
      await invalidating;
      await harness.historyManager.invalidateRedoStack([4]);

      expect(harness.switchBranch).toHaveBeenCalledTimes(1);
    });
  });

  describe('pushable and pullable counts', () => {
    it('updates and resets pullable counts', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(2);
      harness.historyManager.incrementPullableCount(3);
      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(5);
      harness.historyManager.resetPullableCount();
      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(0);
    });

    it('zeroes the pullable count only for a complete, uncontended pull', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(5);

      const token = harness.historyManager.beginPullableSettlement();
      harness.historyManager.settlePullableCount(token, { complete: true, pulled: 5 });

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(0);
    });

    it('replaces pullable count with the persistent watermark result', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(2);
      const token = harness.historyManager.beginPullableSettlement();

      expect(harness.historyManager.reconcilePullableCount(token, 5)).toBe(true);

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(5);
    });

    // US-233：登录后立刻拉取，启动时的重算还在逐个仓库数，拉取先结算成 0；重算按拉取之前的游标数出的数不能再盖上去
    it('a pull that settles while the watermark refresh is still counting supersedes it', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(5);
      const refresh = harness.historyManager.beginPullableSettlement();
      const pull = harness.historyManager.beginPullableSettlement();
      harness.historyManager.settlePullableCount(pull, { complete: true, pulled: 5 });

      expect(harness.historyManager.reconcilePullableCount(refresh, 1)).toBe(false);
      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(0);
    });

    it('a session reset supersedes a watermark refresh that started before it', async () => {
      const harness = createHarness();
      const refresh = harness.historyManager.beginPullableSettlement();
      harness.historyManager.resetPullableCount();

      expect(harness.historyManager.reconcilePullableCount(refresh, 3)).toBe(false);
      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(0);
    });

    it('a refresh that starts after the pull settled is applied as usual', async () => {
      const harness = createHarness();
      const pull = harness.historyManager.beginPullableSettlement();
      harness.historyManager.settlePullableCount(pull, { complete: true, pulled: 0 });
      const refresh = harness.historyManager.beginPullableSettlement();

      expect(harness.historyManager.reconcilePullableCount(refresh, 2)).toBe(true);
      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(2);
    });

    it('two overlapping complete pulls still settle to zero', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(4);
      const first = harness.historyManager.beginPullableSettlement();
      const second = harness.historyManager.beginPullableSettlement();
      harness.historyManager.settlePullableCount(first, { complete: true, pulled: 4 });
      harness.historyManager.settlePullableCount(second, { complete: true, pulled: 4 });

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(0);
    });

    it('does not overwrite realtime events that arrive during watermark refresh', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(2);
      const token = harness.historyManager.beginPullableSettlement();
      harness.historyManager.incrementPullableCount(4);

      expect(harness.historyManager.reconcilePullableCount(token, 5)).toBe(true);

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(6);
    });

    it('subtracts instead of zeroing when the pull was partial', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(5);

      const token = harness.historyManager.beginPullableSettlement();
      harness.historyManager.settlePullableCount(token, { complete: false, pulled: 2 });

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(3);
    });

    // 结算令牌就是给这种情况准备的：pull 期间又收到远端事件，说明快照之后还有新变更，
    // 哪怕这次 pull 本身是完整的，也不能把它们一起抹掉。
    it('keeps events that arrived during a complete pull', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(5);
      const token = harness.historyManager.beginPullableSettlement();

      harness.historyManager.incrementPullableCount(4);
      harness.historyManager.settlePullableCount(token, { complete: true, pulled: 5 });

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(4);
    });

    it('never drives the pullable count below zero', async () => {
      const harness = createHarness();
      harness.historyManager.incrementPullableCount(1);

      const token = harness.historyManager.beginPullableSettlement();
      harness.historyManager.settlePullableCount(token, { complete: false, pulled: 9 });

      await expect(firstValueFrom(harness.historyManager.pullableCount$)).resolves.toBe(0);
    });

    it('leaves pushable count at zero while disconnected', async () => {
      const harness = createHarness();
      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(0);
      await Promise.resolve();
      expect(harness.localAdapterGetRepository).not.toHaveBeenCalled();
    });

    it('returns zero when a refresh cannot find an active branch', async () => {
      const harness = createHarness({ branch: null });
      harness.connected$.next(true);
      harness.repositorySyncComplete();
      await vi.waitFor(() => expect(harness.branchFindOne).toHaveBeenCalled());
      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(0);
    });

    // RXD-034：旧实现在「没有同步记录」时退化成统计**全部**本地变更，把 local-only 实体也算了进去；
    // 有记录时又只按记录构造 OR 组，没记录的仓库整个被漏掉。两条分支的口径互相矛盾。
    // 正确的集合恒等于「当前配置里有推送资格的实体」，记录只提供水位线。
    it('counts every pushable repository even when no sync record exists yet', async () => {
      countMock.mockImplementation(recordCounts(0, 7));
      const harness = createHarness({ entities: [User, LocalOnlyNote] });

      harness.connected$.next(true);

      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(7);
      });
      const pending = pendingOf(countMock.mock.calls.at(-1)?.[0]);
      expect(pending.rules?.slice(0, 3)).toEqual([
        { field: 'branchId', operator: '=', value: 'main' },
        { field: 'revertChangeId', operator: '=', value: null },
        { field: 'remoteId', operator: '=', value: null }
      ]);
      // 没有水位线 ⇒ 无上界，只按 namespace + entity 圈定；LocalOnlyNote 不可推送，不进 OR 组
      expect(pending.rules?.at(-1)).toEqual({
        combinator: 'or',
        rules: [
          {
            combinator: 'and',
            rules: [
              { field: 'namespace', operator: '=', value: 'public' },
              { field: 'entity', operator: '=', value: 'User' }
            ]
          }
        ]
      });
    });

    it('keeps repositories without a sync record alongside those that have one', async () => {
      countMock.mockImplementation(recordCounts(0, 4));
      const harness = createHarness();
      // 只有 User 同步过；Post / Tag 一次都没推过，因此没有记录 —— 旧实现会把它们整体漏算
      harness.syncFind.mockResolvedValue([
        { branchId: 'main', entity: 'User', lastPushedChangeId: 12, namespace: 'public' }
      ]);

      harness.connected$.next(true);

      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(4);
      });
      const repositories = pendingOf(countMock.mock.calls.at(-1)?.[0]).rules?.at(-1);
      expect(repositories?.combinator).toBe('or');
      expect(repositories?.rules).toHaveLength(3);
      expect(repositories?.rules?.[0].rules).toContainEqual({ field: 'id', operator: '>', value: 12 });
      expect(repositories?.rules?.[1].rules).toHaveLength(2);
      expect(repositories?.rules?.[2].rules).toHaveLength(2);
    });

    it('treats null and undefined watermarks as unbounded', async () => {
      countMock.mockImplementation(recordCounts(0, 4));
      const harness = createHarness();
      harness.syncFind.mockResolvedValue([
        { branchId: 'main', entity: 'User', lastPushedChangeId: 12, namespace: 'public' },
        { branchId: 'main', entity: 'Post', lastPushedChangeId: null, namespace: 'public' },
        { branchId: 'main', entity: 'Tag', lastPushedChangeId: undefined, namespace: 'public' }
      ]);

      harness.connected$.next(true);

      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(4);
      });
      const repositories = pendingOf(countMock.mock.calls.at(-1)?.[0]).rules?.at(-1);
      expect(repositories?.rules?.[0].rules).toContainEqual({ field: 'id', operator: '>', value: 12 });
      expect(repositories?.rules?.[1].rules).toHaveLength(2);
      expect(repositories?.rules?.[2].rules).toHaveLength(2);
    });

    // RXD-029 把 `enabled` 定成一票否决；计数得跟着走，否则界面报「有 N 条待推」而 push 一条都不会发。
    it('drops repositories whose sync record is disabled', async () => {
      countMock.mockImplementation(recordCounts(0, 5));
      const harness = createHarness({ entities: [User, Post] });
      harness.syncFind.mockResolvedValue([
        { branchId: 'main', enabled: false, entity: 'User', lastPushedChangeId: 12, namespace: 'public' }
      ]);

      harness.connected$.next(true);

      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(5);
      });
      const repositories = pendingOf(countMock.mock.calls.at(-1)?.[0]).rules?.at(-1);
      expect(repositories?.rules).toHaveLength(1);
      expect(repositories?.rules?.[0].rules).toContainEqual({ field: 'entity', operator: '=', value: 'Post' });
    });

    it('publishes zero without querying when nothing is pushable', async () => {
      countMock.mockReturnValue(of(99));
      const harness = createHarness({ entities: [LocalOnlyNote] });

      harness.connected$.next(true);
      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(0);
      expect(harness.syncFind).not.toHaveBeenCalled();
      expect(countMock).not.toHaveBeenCalled();
    });

    // RXD-034：`#updatePushableCount` 是异步的，多次触发会并行在飞。
    // 旧实现每次都直接 `next()`，先发起的那次晚到就会把新值盖回去。
    it('ignores a stale refresh that settles after a newer one', async () => {
      const slow = deferred<AiaoRxSync[]>();
      const fast = deferred<AiaoRxSync[]>();
      // 每次刷新数两次（不在事务里的变更、事务），两次相加才是那次刷新的结果
      countMock
        .mockReturnValueOnce(of(42)) // 后发起的那次刷新：不在事务里的变更
        .mockReturnValueOnce(of(0)) // 后发起的那次刷新：事务
        .mockReturnValue(of(7)); // 先发起、后落地的那次
      const harness = createHarness({ entities: [User] });
      harness.syncFind.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);

      harness.connected$.next(true);
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(1));
      harness.repositorySyncComplete();
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(2));

      fast.resolve([]);
      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(42);
      });

      slow.resolve([]);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(42);
    });

    it('does not let a stale refresh failure zero a newer count', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const slow = deferred<AiaoRxSync[]>();
      const fast = deferred<AiaoRxSync[]>();
      countMock.mockImplementation(recordCounts(0, 11));
      const harness = createHarness({ entities: [User] });
      harness.syncFind.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);

      harness.connected$.next(true);
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(1));
      harness.repositorySyncComplete();
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(2));

      fast.resolve([]);
      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(11);
      });

      // 旧的那次失败，降级路径同样得受 generation 约束，否则一样会把 11 抹成 0
      slow.reject(new Error('stale refresh failed'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(11);
    });

    it('把变更计数查询的失败推到 errors$，而不是无声吞掉，计数归零', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failure = new Error('count query exploded');
      countMock.mockReturnValue(throwError(() => failure));
      const harness = createHarness();

      const seen: Error[] = [];
      harness.historyManager.errors$.subscribe(error => seen.push(error));

      harness.connected$.next(true);

      await vi.waitFor(() => expect(seen).toEqual([failure]));
      expect(consoleError).toHaveBeenCalled();
      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(0);
    });

    // 一次瞬时查询失败不该让计数永久停摆
    it('计数查询失败之后，下一次写入照常重算', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      countMock.mockReturnValue(throwError(() => new Error('transient count failure')));
      const harness = createHarness();
      const failed = vi.fn();
      harness.historyManager.errors$.subscribe(failed);
      harness.connected$.next(true);
      await vi.waitFor(() => expect(failed).toHaveBeenCalled());

      countMock.mockImplementation(recordCounts(0, 7));
      harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, { patch: { remoteId: null }, inversePatch: null });

      await vi.waitFor(async () => {
        await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(7);
      });
    });

    describe('变更表有写入就重算', () => {
      /** 比重算的间隔长：等这么久还没重算，就是不会算了 */
      const RECOUNT_WINDOW = 300;
      const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
      const written = { patch: { remoteId: null }, inversePatch: null };

      const connectWith = async (count: number) => {
        countMock.mockImplementation(recordCounts(0, count));
        const harness = createHarness({ entities: [User] });
        harness.connected$.next(true);
        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(count);
        });
        harness.syncFind.mockClear();
        return harness;
      };

      it.each([
        ['新建', ENTITY_LOCAL_CREATE_EVENT, { patch: { remoteId: null }, inversePatch: null }],
        ['新建，负载只有 id', ENTITY_LOCAL_CREATE_EVENT, { patch: { id: 5 }, inversePatch: null }],
        ['推送回执', ENTITY_LOCAL_UPDATE_EVENT, { patch: { remoteId: 9 }, inversePatch: { remoteId: null } }],
        ['推送回执，没带旧值', ENTITY_LOCAL_UPDATE_EVENT, { patch: { remoteId: 9 }, inversePatch: null }],
        ['清理', ENTITY_LOCAL_REMOVE_EVENT, { patch: null, inversePatch: { remoteId: null } }]
      ])('%s：重算一次', async (_label, type, entity) => {
        const harness = await connectWith(1);

        countMock.mockImplementation(recordCounts(0, 3));
        harness.changeLogWritten(type, entity);

        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(3);
        });
        expect(harness.syncFind).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['拉取写进来的变更，自带远端 id', { patch: { remoteId: 9 }, inversePatch: null }],
        ['业务实体自己的事件', { namespace: 'public', entity: 'User', patch: { id: 'u1' }, inversePatch: null }]
      ])('%s：不重算', async (_label, entity) => {
        const harness = await connectWith(1);

        harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, entity);
        await wait(RECOUNT_WINDOW);

        expect(harness.syncFind).not.toHaveBeenCalled();
      });

      it('重算途中来了多次写入：结束后只补一遍，读到的是最后的数', async () => {
        const harness = await connectWith(1);
        const first = deferred<AiaoRxSync[]>();
        harness.syncFind.mockReturnValueOnce(first.promise);

        harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, written);
        await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(1));
        for (let index = 0; index < 5; index++) harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, written);
        countMock.mockImplementation(recordCounts(0, 6));
        first.resolve([]);

        await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(2));
        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(6);
        });
        await wait(RECOUNT_WINDOW);
        expect(harness.syncFind).toHaveBeenCalledTimes(2);
      });

      it('连着写：不跟着每条重算，不和写入抢连接；停下来之后读到的是最后的数', async () => {
        const harness = await connectWith(1);
        const startedAt = performance.now();
        for (let index = 0; index < 40; index++) {
          harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, written);
          await wait(5);
        }
        // 至多每 100 毫秒一次；机器慢时写得久，次数跟着放宽
        const recountsWhileWriting = harness.syncFind.mock.calls.length;
        expect(recountsWhileWriting).toBeLessThanOrEqual(Math.floor((performance.now() - startedAt) / 100));

        countMock.mockImplementation(recordCounts(0, 41));
        harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, written);
        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(41);
        });
      });

      it('一直在写：待推数不等写完才动', async () => {
        const harness = await connectWith(1);
        countMock.mockImplementation(recordCounts(0, 9));
        const writing = setInterval(() => harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, written), 10);
        try {
          await vi.waitFor(async () => {
            await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(9);
          });
        } finally {
          clearInterval(writing);
        }
      });

      it('别的标签页离开：它最后几笔写入可能没通知过来，也重算一次', async () => {
        const harness = await connectWith(1);

        countMock.mockImplementation(recordCounts(0, 3));
        harness.changeLogWritten(PEER_LEFT_EVENT);

        await vi.waitFor(async () => {
          await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(3);
        });
        expect(harness.syncFind).toHaveBeenCalledTimes(1);
      });

      it('写完马上销毁：排着的重算不再执行', async () => {
        const harness = await connectWith(1);
        harness.changeLogWritten(ENTITY_LOCAL_CREATE_EVENT, written);
        harness.historyManager.destroy();
        await wait(RECOUNT_WINDOW);

        expect(harness.syncFind).not.toHaveBeenCalled();
      });
    });

    it('reports ordinary refresh failures and resets the count', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const harness = createHarness();
      harness.syncFind.mockRejectedValue(new Error('count refresh failed'));

      harness.connected$.next(true);

      await vi.waitFor(() =>
        expect(consoleError).toHaveBeenCalledWith(
          '[#updatePushableCount] error',
          expect.objectContaining({ message: 'count refresh failed' })
        )
      );
      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(0);
    });

    it('normalizes ordinary refresh failures through errors$', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const harness = createHarness();
      const reported: Error[] = [];
      harness.historyManager.errors$.subscribe(error => reported.push(error));
      harness.syncFind.mockRejectedValue('count refresh failed');

      harness.connected$.next(true);

      await vi.waitFor(() => expect(reported).toHaveLength(1));
      expect(reported[0]).toBeInstanceOf(Error);
      expect(reported[0].message).toBe('count refresh failed');
    });

    it('suppresses adapter shutdown failures while still resetting the count', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const harness = createHarness();
      const reported: Error[] = [];
      harness.historyManager.errors$.subscribe(error => reported.push(error));
      harness.syncFind.mockRejectedValue(new Error('database is closed'));

      harness.connected$.next(true);
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalled());
      await Promise.resolve();

      expect(consoleError).not.toHaveBeenCalled();
      expect(reported).toHaveLength(0);
      await expect(firstValueFrom(harness.historyManager.pushableCount$)).resolves.toBe(0);
    });

    it('suppresses an in-flight ordinary failure after destroy', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const harness = createHarness();
      const syncResult = deferred<AiaoRxSync[]>();
      harness.syncFind.mockReturnValue(syncResult.promise);

      harness.connected$.next(true);
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalled());
      harness.historyManager.destroy();
      syncResult.reject(new Error('late failure'));
      await Promise.resolve();
      await Promise.resolve();

      expect(consoleError).not.toHaveBeenCalled();
    });

    it('refreshes from the repository sync event', async () => {
      countMock.mockReturnValue(of(0));
      const harness = createHarness();
      harness.connected$.next(true);
      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(1));

      harness.repositorySyncComplete();

      await vi.waitFor(() => expect(harness.syncFind).toHaveBeenCalledTimes(2));
      expect(harness.addEventListener).toHaveBeenCalledWith(REPOSITORY_SYNC_COMPLETE_EVENT, expect.any(Function));
    });
  });

  describe('destroy', () => {
    it('removes every event listener it added and completes errors$', () => {
      const harness = createHarness();
      const completed = vi.fn();
      harness.historyManager.errors$.subscribe({ complete: completed });
      const added = harness.addEventListener.mock.calls;
      expect(added.map(([type]) => type)).toEqual(
        expect.arrayContaining([
          ENTITY_LOCAL_CREATE_EVENT,
          ENTITY_LOCAL_UPDATE_EVENT,
          ENTITY_LOCAL_REMOVE_EVENT,
          REPOSITORY_SYNC_COMPLETE_EVENT
        ])
      );

      harness.historyManager.destroy();

      for (const [type, listener] of added) expect(harness.removeEventListener).toHaveBeenCalledWith(type, listener);
      expect(completed).toHaveBeenCalled();
    });
  });
});
