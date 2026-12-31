/**
 * metadata-only 远端分支的首次物化 —— 走官方同步插件的生产装配路径。
 *
 * 命题：只装官方插件（history + sync + working-tree），**一次都不手工登记物化来源**：
 *
 * 1. `syncBranches()` 落下的 metadata-only 分支，第一次 `switchBranch()` 就被完整物化并切过去；
 * 2. 网络失败、sync scope 漂移、分页中断都以稳定的 `BranchNotMaterializedError` 收场，
 *    来源分支保持 active、业务表一行不动；
 * 3. 中断之后重试（同进程，或重启之后换一个 AiaoRx 实例）从 durable staging 续传：
 *    冻结的水位不重算，已经落盘的页不重拉。
 *
 * 末尾一组走同一套装配，验证拉取下来的工作树条目经过「刷新 → 切走 → 切回」原样不变（US-308 US1-AC12）。
 *
 * 替身只在**远端**这一侧：本地 sqlite-wasm、工作树屏障、同步插件提供的来源全是真的。
 * 本文件不 import 任何「物化来源」相关的接口——在这里登记一个来源，等于在断言替身自己。
 */
import type {
  EntityType,
  IAiaoRxAdapter,
  IRepository,
  QueryCacheEntityMetadata,
  RemoteBranchInfo,
  RemoteChange,
  RuleGroup
} from '@aiao/rx';
import {
  AiaoRx,
  AiaoRxAdapterRemoteBase,
  AiaoRxSync,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  SyncType,
  uuid
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync, RemoteBackendMismatchError } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree, BranchNotMaterializedError } from '@aiao/rx-plugin-working-tree';
import sqliteWasmAsyncUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { firstValueFrom, Observable, of } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';

const LOCAL_ADAPTER = 'sqlite-wasm';
const REMOTE_ADAPTER = 'memory-remote';
const MAIN_BRANCH_ID = 'main';
const FEATURE_BRANCH_ID = 'feature';
const CASE_TIMEOUT = 30_000;

/**
 * `FilteredMemo` 的远端过滤条件
 *
 * @remarks
 * 故意是可变的模块级变量：scope 漂移用例要在「冻结意图之后、屏障之前」把它换掉，
 * 而实体元数据里的 `filter` 是个每次现取的函数——这正是真实应用里过滤条件随登录用户、
 * 权限等运行时状态变化的样子。每条用例开头都会复位。
 */
const VISIBLE_MEMOS: RuleGroup<Record<string, unknown>> = {
  combinator: 'and',
  rules: [{ field: 'body', operator: '=', value: 'visible' }]
};
let memoFilter: RuleGroup<Record<string, unknown>> = VISIBLE_MEMOS;

@Entity({
  name: 'MaterializedNote',
  tableName: 'materialized_notes',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class MaterializedNote extends EntityBase {
  title!: string;
}

@Entity({
  name: 'MaterializedTag',
  tableName: 'materialized_tags',
  properties: [{ name: 'label', type: PropertyType.string }]
})
class MaterializedTag extends EntityBase {
  label!: string;
}

@Entity({
  name: 'FilteredMemo',
  tableName: 'filtered_memos',
  properties: [{ name: 'body', type: PropertyType.string }],
  sync: {
    type: SyncType.Filter,
    local: { adapter: LOCAL_ADAPTER },
    remote: { adapter: REMOTE_ADAPTER, filter: () => memoFilter }
  }
})
class FilteredMemo extends EntityBase {
  body!: string;
}

const ENTITIES: EntityType[] = [MaterializedNote, MaterializedTag, FilteredMemo];

/** 一张表在同步插件里的仓库键：`namespace:entity`，与 `pullChanges` 的 `repositoryFilter` 同形 */
const repositoryKeyOf = (EntityClass: EntityType): string => {
  const { namespace, name } = getEntityMetadata(EntityClass);
  return `${namespace}:${name}`;
};

/** 远端一次 `pullChanges` 调用的记录 */
interface PullCall {
  readonly repository: string;
  readonly sinceId: number;
  readonly branchId: string | undefined;
  readonly filter: RuleGroup | undefined;
}

/**
 * 远端替身的全部状态
 *
 * @remarks
 * 抽成独立对象而不是挂在适配器实例上：重启用例要换一个 AiaoRx 实例（于是换一个适配器实例），
 * 远端却必须还是同一个——计数器要跨两次启动累计，才能断言「重启之后没有重新冻结水位」。
 */
interface RemoteState {
  readonly changes: RemoteChange[];
  readonly branches: RemoteBranchInfo[];
  readonly pullCalls: PullCall[];
  getChangeCountCalls: number;
  /** 远端身份；远端重建用例在中途把它换掉 */
  backendId: string;
  /** 每次 `pullChanges` 进来时先调它；抛出即模拟这一次请求失败 */
  beforePull?: (call: PullCall) => void;
}

const matchesRepository = (change: RemoteChange, repositoryFilter: readonly string[] | undefined): boolean =>
  repositoryFilter === undefined || repositoryFilter.includes(`${change.namespace}:${change.entity}`);

/**
 * 远端替身：只有版本化同步（changelog + 分支）用得到的成员有真实内容。
 *
 * @remarks
 * `pullChanges` / `getChangeCount` 照真实远端的口径实现：分支**精确匹配**、id 升序、
 * `latestChangeId` 在没有变更时回落成 `sinceId`（Supabase 的行为）。
 * 过滤条件只记录不求值——本文件断言的是「来源把冻结的条件原样交给了远端」，
 * 远端怎么解释这个条件不在命题之内。
 *
 * 写入口一律 reject：物化只读远端，真被调到就是接线错了，不能让它静默通过。
 */
class MemoryChangelogRemote extends AiaoRxAdapterRemoteBase implements IAiaoRxAdapter {
  readonly #state: RemoteState;
  readonly name = REMOTE_ADAPTER;

  constructor(rx: AiaoRx, state: RemoteState) {
    super(rx);
    this.#state = state;
  }

  connect(): Promise<IAiaoRxAdapter> {
    return Promise.resolve(this);
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  version(): Promise<string> {
    return Promise.resolve(REMOTE_ADAPTER);
  }

  /**
   * 同步插件的 `getRemoteRepositories()` 会顺手取系统表仓库句柄，但物化与分支同步都只用
   * 适配器本身；这里交一个空对象，谁真去调它上面的方法谁就当场报错。
   */
  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(): RT {
    return {} as RT;
  }

  saveMany(): Promise<never> {
    return Promise.reject(new Error('memory-remote: 物化不写远端'));
  }

  removeMany(): Promise<never> {
    return Promise.reject(new Error('memory-remote: 物化不写远端'));
  }

  mutations(): Promise<never> {
    return Promise.reject(new Error('memory-remote: 物化不写远端'));
  }

  isTableExisted(): Promise<boolean> {
    return Promise.resolve(true);
  }

  backendId(): Promise<string> {
    return Promise.resolve(this.#state.backendId);
  }

  async pullChanges(
    sinceId: number,
    limit?: number,
    repositoryFilter?: string[],
    filter?: RuleGroup,
    branchId?: string
  ): Promise<RemoteChange[]> {
    const call: PullCall = { repository: (repositoryFilter ?? []).join(','), sinceId, branchId, filter };
    this.#state.pullCalls.push(call);
    this.#state.beforePull?.(call);
    const matched = this.#state.changes
      .filter(
        change => change.branchId === branchId && change.id > sinceId && matchesRepository(change, repositoryFilter)
      )
      .sort((a, b) => a.id - b.id);
    return structuredClone(limit === undefined ? matched : matched.slice(0, limit));
  }

  async getChangeCount(
    sinceId: number,
    repositoryFilter?: string[],
    branchId?: string
  ): Promise<{ count: number; latestChangeId: number }> {
    this.#state.getChangeCountCalls += 1;
    const matched = this.#state.changes.filter(
      change => change.branchId === branchId && change.id > sinceId && matchesRepository(change, repositoryFilter)
    );
    const latestChangeId = matched.reduce((max, change) => Math.max(max, change.id), sinceId);
    return { count: matched.length, latestChangeId };
  }

  mergeChanges(): Promise<never> {
    return Promise.reject(new Error('memory-remote: 物化不推送'));
  }

  override async pullBranches(): Promise<RemoteBranchInfo[]> {
    return structuredClone(this.#state.branches);
  }

  fetchMetadata(): Observable<QueryCacheEntityMetadata[]> {
    return of([]);
  }

  findByIds<T>(): Observable<T[]> {
    return of([]);
  }
}

const REMOTE_CREATED_AT = '2026-09-01T00:00:00.000Z';

/**
 * 一条远端 INSERT 变更
 *
 * @remarks
 * patch 是整行：真实远端交回来的 INSERT 就是整行（含 `EntityBase` 的五列），日期是 ISO 串。
 * 物化把它原样投影成本地行，缺列的话本地行会带着 `undefined` 落库，断言测到的就不是生产形状。
 */
const remoteInsert = (
  id: number,
  branchId: string,
  EntityClass: EntityType,
  fields: Record<string, unknown>
): RemoteChange => {
  const { namespace, name } = getEntityMetadata(EntityClass);
  const entityId = uuid();
  const createdAt = new Date(REMOTE_CREATED_AT);
  return {
    id,
    namespace,
    entity: name,
    entityId,
    branchId,
    type: 'INSERT',
    patch: {
      ...fields,
      id: entityId,
      createdAt: REMOTE_CREATED_AT,
      updatedAt: REMOTE_CREATED_AT,
      createdBy: null,
      updatedBy: null
    },
    inversePatch: null,
    clientId: 'remote-client',
    createdAt,
    updatedAt: createdAt
  };
};

/**
 * 远端现场：`main` 上一条笔记；`feature` 从 `main` 分出，带一条笔记、一条标签、一条备忘
 *
 * @remarks
 * `feature` 的 `fromChangeId` 必须是 `null`：非空时 `syncBranches()` 要把它翻译成本地的
 * `remoteId`，而本地一条远端变更都没拉过，翻译不出来的分支会被跳过（`unresolved-from-change-id`）。
 */
const createRemoteState = (): RemoteState => ({
  changes: [
    remoteInsert(1, MAIN_BRANCH_ID, MaterializedNote, { title: 'remote-main' }),
    remoteInsert(2, FEATURE_BRANCH_ID, MaterializedNote, { title: 'remote-feature' }),
    remoteInsert(3, FEATURE_BRANCH_ID, MaterializedTag, { label: 'remote-tag' }),
    remoteInsert(4, FEATURE_BRANCH_ID, FilteredMemo, { body: 'visible' })
  ],
  branches: [
    { id: MAIN_BRANCH_ID, parentId: null, fromChangeId: null },
    { id: FEATURE_BRANCH_ID, parentId: MAIN_BRANCH_ID, fromChangeId: null }
  ],
  pullCalls: [],
  getChangeCountCalls: 0,
  backendId: 'backend-a'
});

/**
 * 把远端换成一个重建过的库：身份换新，变更日志换成新库自己的、id 从头计数
 *
 * @remarks
 * 新库的 id 与旧库重叠，内容不同：拿旧库冻结的截止 id 或续拉游标去新库上拉，
 * 物化出来的就是两个库拼起来的数据，断言能直接看出来。
 */
const rebuildRemote = (state: RemoteState): void => {
  state.backendId = 'backend-b';
  state.changes.splice(
    0,
    state.changes.length,
    remoteInsert(1, MAIN_BRANCH_ID, MaterializedNote, { title: 'rebuilt-main' }),
    remoteInsert(2, FEATURE_BRANCH_ID, MaterializedNote, { title: 'rebuilt-feature' }),
    remoteInsert(3, FEATURE_BRANCH_ID, MaterializedTag, { label: 'rebuilt-tag' }),
    remoteInsert(4, FEATURE_BRANCH_ID, FilteredMemo, { body: 'visible' })
  );
};

const openDatabases = new Set<AiaoRx>();

interface OpenDatabaseOptions {
  readonly dbName: string;
  readonly state: RemoteState;
  /** `true` 走 idb 持久化，给重启用例用；默认内存库 */
  readonly persistent?: boolean;
  /** 首次启动要 `enable()`；重启之后能力位已在库里，由插件连接期自举，不再调 */
  readonly enable?: boolean;
}

/**
 * 按生产装配顺序打开一个库：装插件 → 登记适配器 → 连接 → 取当前分支 → 启用提交能力
 *
 * @remarks
 * `getCurrentBranch()` 必须排在 `syncBranches()` 之前：本地 `main` 行只由它建，
 * 而远端 `feature` 以 `main` 为父，父不在本地时整批分支都落不了库。
 */
const openDatabase = async ({
  dbName,
  state,
  persistent = false,
  enable = true
}: OpenDatabaseOptions): Promise<AiaoRx> => {
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities: ENTITIES,
    sync: { type: SyncType.Full, local: { adapter: LOCAL_ADAPTER }, remote: { adapter: REMOTE_ADAPTER } }
  });
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginWorkingTree);
  rx.adapter(
    LOCAL_ADAPTER,
    db =>
      new AiaoRxAdapterSqlite(db, {
        vfs: persistent ? 'idb' : 'memory',
        batchTimeout: 1,
        wasmUrl: persistent ? sqliteWasmAsyncUrl : sqliteWasmUrl
      })
  );
  rx.adapter(REMOTE_ADAPTER, db => new MemoryChangelogRemote(db, state));
  openDatabases.add(rx);

  await rx.connect(LOCAL_ADAPTER);
  await rx.connect(REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  if (enable) await rx.workingTree.enable();
  return rx;
};

const closeDatabase = async (rx: AiaoRx): Promise<void> => {
  openDatabases.delete(rx);
  await rx.disconnectAll();
};

/**
 * 库名要短：idb VFS 把它拼成 `/<库名>.sqlite.db`，再挂 `-journal` 之类的后缀，
 * 整条路径受 wa-sqlite `mxPathname = 64` 约束，超了 `sqlite3_open_v2` 直接失败。
 */
const uniqueDbName = (): string => `bm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const ALL_ROWS = { combinator: 'and' as const, rules: [] };

const readBranches = async (rx: AiaoRx) => {
  const { branchRepository } = await rx.versionManager.getLocalRepositories();
  return branchRepository.find({ where: ALL_ROWS });
};

const activeBranchIdOf = async (rx: AiaoRx): Promise<string | undefined> =>
  (await readBranches(rx)).find(branch => branch.activated)?.id;

const noteTitlesOf = async (rx: AiaoRx): Promise<string[]> => {
  const rows = await firstValueFrom(rx.entityManager.getRepository(MaterializedNote).find({ where: ALL_ROWS }));
  return rows.map(row => row.title).sort();
};

const tagLabelsOf = async (rx: AiaoRx): Promise<string[]> => {
  const rows = await firstValueFrom(rx.entityManager.getRepository(MaterializedTag).find({ where: ALL_ROWS }));
  return rows.map(row => row.label).sort();
};

const memoBodiesOf = async (rx: AiaoRx): Promise<string[]> => {
  const rows = await firstValueFrom(rx.entityManager.getRepository(FilteredMemo).find({ where: ALL_ROWS }));
  return rows.map(row => row.body).sort();
};

const saveNote = async (title: string): Promise<MaterializedNote> => {
  const note = new MaterializedNote();
  note.title = title;
  await note.save();
  return note;
};

/** 某一行在本地变更日志里记在哪些分支上 */
const changeBranchIdsOf = async (rx: AiaoRx, entityId: string): Promise<(string | undefined)[]> => {
  const { changeRepository } = await rx.versionManager.getLocalRepositories();
  const changes = await changeRepository.find({ where: ALL_ROWS });
  return changes.filter(change => change.entityId === entityId).map(change => change.branchId);
};

/** 断言一次切换以 `BranchNotMaterializedError` 失败，并交出它供进一步断言 */
const expectNotMaterialized = async (pending: Promise<unknown>): Promise<BranchNotMaterializedError> => {
  const error: unknown = await pending.then(
    () => undefined,
    (reason: unknown) => reason
  );
  expect(error).toBeInstanceOf(BranchNotMaterializedError);
  return error as BranchNotMaterializedError;
};

/**
 * 让第二张出现在拉取序列里的表的第一次拉取失败一次
 *
 * @returns 注入的错误；断言用它核对 `cause`
 *
 * @remarks
 * 不写死是哪张表：scope 的顺序由同步插件按依赖拓扑排出来，那是它的实现细节。
 * 「第二张表的第一次拉取」保证第一张表的页已经落盘，中断发生在分页中途。
 */
const failFirstPullOfSecondRepository = (state: RemoteState): Error => {
  const seen = new Set<string>();
  const failure = new TypeError('Failed to fetch');
  let failed = false;
  state.beforePull = call => {
    seen.add(call.repository);
    if (failed || seen.size < 2) return;
    failed = true;
    throw failure;
  };
  return failure;
};

/** 中断之前已经完整拉过的那张表；续传不得再从头拉它 */
const firstPulledRepositoryOf = (state: RemoteState): string => {
  const [first] = state.pullCalls;
  if (!first) throw new Error('远端一次 pullChanges 都没有收到');
  return first.repository;
};

/** 先 `syncBranches()`，并确认 `feature` 确实是以 metadata-only 形态落的库 */
const syncMetadataOnlyFeature = async (rx: AiaoRx): Promise<void> => {
  const result = await rx.syncManager.syncBranches();
  expect(result.created, 'syncBranches 没有落下远端分支').toBe(1);
  const feature = (await readBranches(rx)).find(branch => branch.id === FEATURE_BRANCH_ID);
  expect(feature, 'feature 分支没有落库').toMatchObject({ local: false, remote: true, activated: false });
};

/** 断言物化以「远端身份变了」拒绝：`source_failed`，`cause` 是同步插件的远端身份错误 */
const expectRemoteBackendChanged = (rx: AiaoRx, error: BranchNotMaterializedError): void => {
  expect(error.reason).toBe('source_failed');
  expect(error.cause).toBeInstanceOf(RemoteBackendMismatchError);
  expect(error.cause).toMatchObject({ backendId: 'backend-b', boundBackendIds: ['backend-a'] });
  expect(rx.syncState.snapshot.lastError).toBe(error.cause);
};

/** 目标分支上的同步记录各自绑在哪个远端身份上 */
const featureSyncBackendIdsOf = async (rx: AiaoRx): Promise<(string | null)[]> => {
  const { adapter } = await rx.syncManager.getLocalRepositories();
  const records = await adapter.getRepository(AiaoRxSync).find({ where: ALL_ROWS });
  return records.filter(record => record.branchId === FEATURE_BRANCH_ID).map(record => record.remoteBackendId);
};

describe('metadata-only 远端分支的首次物化（官方 sync + working-tree 装配）', () => {
  afterEach(async () => {
    memoFilter = VISIBLE_MEMOS;
    for (const rx of [...openDatabases]) await closeDatabase(rx);
  });

  it(
    'syncBranches 之后第一次 switchBranch 完整物化并切过去，切完的分支照常可写、可切回',
    async () => {
      const state = createRemoteState();
      const rx = await openDatabase({ dbName: uniqueDbName(), state });
      await saveNote('local-main');
      await syncMetadataOnlyFeature(rx);

      await rx.versionManager.switchBranch(FEATURE_BRANCH_ID);

      expect(await activeBranchIdOf(rx)).toBe(FEATURE_BRANCH_ID);
      // `remote-main` 在场是因为 feature 的祖先链整条都在 scope 里——与 `pull()` 的口径一致；
      // `local-main` 不在场是因为它是 main 上未推送的本地改动，切走时被回退。
      expect(await noteTitlesOf(rx)).toEqual(['remote-feature', 'remote-main']);
      expect(await tagLabelsOf(rx)).toEqual(['remote-tag']);
      expect(await memoBodiesOf(rx)).toEqual(['visible']);
      const memoPulls = state.pullCalls.filter(call => call.repository === repositoryKeyOf(FilteredMemo));
      expect(memoPulls.length, 'FilteredMemo 不在物化的 sync scope 里').toBeGreaterThan(0);
      expect(
        memoPulls.every(call => JSON.stringify(call.filter) === JSON.stringify(VISIBLE_MEMOS)),
        '拉取 FilteredMemo 时没有带上实体声明的过滤条件'
      ).toBe(true);

      // 物化出来的分支必须是一条正常分支：触发器按新 active 重建，新写入记在 feature 上。
      const featureNote = await saveNote('feature-local');
      expect(await changeBranchIdsOf(rx, featureNote.id)).toEqual([FEATURE_BRANCH_ID]);

      await rx.versionManager.switchBranch(MAIN_BRANCH_ID);

      expect(await activeBranchIdOf(rx)).toBe(MAIN_BRANCH_ID);
      const mainTitles = await noteTitlesOf(rx);
      expect(mainTitles).toContain('local-main');
      expect(mainTitles).not.toContain('feature-local');
      // 不断言 remote-* 行在 main 上的去留：拉取落下的行不进本地变更日志，
      // 切分支不会回退它们——这是 `pull()` 既有的口径，不是本条命题。
    },
    CASE_TIMEOUT
  );

  it(
    '拉取时网络失败：稳定地以 source_failed 拒绝，来源分支保持 active',
    async () => {
      const state = createRemoteState();
      const rx = await openDatabase({ dbName: uniqueDbName(), state });
      await saveNote('local-main');
      await syncMetadataOnlyFeature(rx);
      const failure = new TypeError('Failed to fetch');
      state.beforePull = () => {
        throw failure;
      };

      const error = await expectNotMaterialized(rx.versionManager.switchBranch(FEATURE_BRANCH_ID));

      expect(error.reason).toBe('source_failed');
      expect(error.branchId).toBe(FEATURE_BRANCH_ID);
      expect(error.cause).toBe(failure);
      expect(await activeBranchIdOf(rx)).toBe(MAIN_BRANCH_ID);
      expect(await noteTitlesOf(rx)).toEqual(['local-main']);
    },
    CASE_TIMEOUT
  );

  it(
    'sync scope 在冻结之后漂移：屏障以 intent_drift 拒绝；漂移稳定之后重试会重新冻结并成功',
    async () => {
      const state = createRemoteState();
      const rx = await openDatabase({ dbName: uniqueDbName(), state });
      await syncMetadataOnlyFeature(rx);
      const DRIFTED: RuleGroup<Record<string, unknown>> = {
        combinator: 'and',
        rules: [{ field: 'body', operator: '=', value: 'drifted' }]
      };
      // 第一次拉取时意图早已冻结：此刻换掉过滤条件，冻结的 scope 与屏障里现算的 scope 必然对不上。
      state.beforePull = () => {
        memoFilter = DRIFTED;
      };

      const error = await expectNotMaterialized(rx.versionManager.switchBranch(FEATURE_BRANCH_ID));

      expect(error.reason).toBe('intent_drift');
      expect(await activeBranchIdOf(rx)).toBe(MAIN_BRANCH_ID);
      expect(await noteTitlesOf(rx)).toEqual([]);

      state.beforePull = undefined;
      const freezesBeforeRetry = state.getChangeCountCalls;
      await rx.versionManager.switchBranch(FEATURE_BRANCH_ID);

      expect(await activeBranchIdOf(rx)).toBe(FEATURE_BRANCH_ID);
      expect(state.getChangeCountCalls, '漂移过的 staging 被原样续用了，没有重新冻结').toBeGreaterThan(
        freezesBeforeRetry
      );
      const retriedMemoPulls = state.pullCalls.filter(call => call.repository === repositoryKeyOf(FilteredMemo));
      expect(JSON.stringify(retriedMemoPulls.at(-1)?.filter)).toBe(JSON.stringify(DRIFTED));
    },
    CASE_TIMEOUT
  );

  it(
    '分页中断：以 source_failed 拒绝；重试从 staging 续传，不重算水位、不重拉已落盘的页',
    async () => {
      const state = createRemoteState();
      const rx = await openDatabase({ dbName: uniqueDbName(), state });
      await syncMetadataOnlyFeature(rx);
      const failure = failFirstPullOfSecondRepository(state);

      const error = await expectNotMaterialized(rx.versionManager.switchBranch(FEATURE_BRANCH_ID));

      expect(error.reason).toBe('source_failed');
      expect(error.cause).toBe(failure);
      expect(await activeBranchIdOf(rx)).toBe(MAIN_BRANCH_ID);
      const completedRepository = firstPulledRepositoryOf(state);
      const freezesBeforeRetry = state.getChangeCountCalls;
      const pullsBeforeRetry = state.pullCalls.length;

      await rx.versionManager.switchBranch(FEATURE_BRANCH_ID);

      expect(await activeBranchIdOf(rx)).toBe(FEATURE_BRANCH_ID);
      expect(await noteTitlesOf(rx)).toEqual(['remote-feature', 'remote-main']);
      expect(await tagLabelsOf(rx)).toEqual(['remote-tag']);
      expect(await memoBodiesOf(rx)).toEqual(['visible']);
      expect(state.getChangeCountCalls, '续传时重新冻结了水位').toBe(freezesBeforeRetry);
      const retriedRepositories = state.pullCalls.slice(pullsBeforeRetry).map(call => call.repository);
      expect(retriedRepositories, '续传把已落盘的那张表又拉了一遍').not.toContain(completedRepository);
    },
    CASE_TIMEOUT
  );

  it(
    '进程重启：换一个 AiaoRX 实例打开同一个持久化库，从 durable staging 续传',
    async () => {
      const state = createRemoteState();
      const dbName = uniqueDbName();
      const first = await openDatabase({ dbName, state, persistent: true });
      await syncMetadataOnlyFeature(first);
      failFirstPullOfSecondRepository(state);
      const error = await expectNotMaterialized(first.versionManager.switchBranch(FEATURE_BRANCH_ID));
      expect(error.reason).toBe('source_failed');
      const completedRepository = firstPulledRepositoryOf(state);
      await closeDatabase(first);
      state.beforePull = undefined;
      const freezesBeforeRestart = state.getChangeCountCalls;
      const pullsBeforeRestart = state.pullCalls.length;

      const second = await openDatabase({ dbName, state, persistent: true, enable: false });
      expect(await activeBranchIdOf(second)).toBe(MAIN_BRANCH_ID);
      await second.versionManager.switchBranch(FEATURE_BRANCH_ID);

      expect(await activeBranchIdOf(second)).toBe(FEATURE_BRANCH_ID);
      expect(await noteTitlesOf(second)).toEqual(['remote-feature', 'remote-main']);
      expect(await tagLabelsOf(second)).toEqual(['remote-tag']);
      expect(await memoBodiesOf(second)).toEqual(['visible']);
      expect(state.getChangeCountCalls, '重启之后重新冻结了水位').toBe(freezesBeforeRestart);
      const resumedRepositories = state.pullCalls.slice(pullsBeforeRestart).map(call => call.repository);
      expect(resumedRepositories, '重启之后把已落盘的那张表又拉了一遍').not.toContain(completedRepository);
    },
    CASE_TIMEOUT
  );

  // 首次物化时本地一条同步记录都没有，只能靠冻结在意图里的远端身份认出远端换了库：
  // 认不出来的话，后几页是新库按旧库截止 id 截出来的一段，与前几页拼成一份两个库都没有过的快照。
  describe('远端在物化途中被重建', () => {
    it(
      '分页途中：重建之后拉到的页不落盘，切换以 source_failed 拒绝；改绑之后重试按新远端重新冻结',
      async () => {
        const state = createRemoteState();
        const rx = await openDatabase({ dbName: uniqueDbName(), state });
        await syncMetadataOnlyFeature(rx);
        const seen = new Set<string>();
        state.beforePull = call => {
          seen.add(call.repository);
          if (seen.size === 2 && state.backendId === 'backend-a') rebuildRemote(state);
        };

        const error = await expectNotMaterialized(rx.versionManager.switchBranch(FEATURE_BRANCH_ID));

        expectRemoteBackendChanged(rx, error);
        expect(await activeBranchIdOf(rx)).toBe(MAIN_BRANCH_ID);
        expect(await noteTitlesOf(rx)).toEqual([]);

        state.beforePull = undefined;
        const freezesBeforeRetry = state.getChangeCountCalls;
        await rx.syncManager.rebindRemoteBackend();
        await rx.versionManager.switchBranch(FEATURE_BRANCH_ID);

        expect(await activeBranchIdOf(rx)).toBe(FEATURE_BRANCH_ID);
        expect(state.getChangeCountCalls, '改绑之后续用了旧远端冻结的意图').toBeGreaterThan(freezesBeforeRetry);
        expect(await noteTitlesOf(rx)).toEqual(['rebuilt-feature', 'rebuilt-main']);
        expect(await tagLabelsOf(rx)).toEqual(['rebuilt-tag']);
        expect(await memoBodiesOf(rx)).toEqual(['visible']);
        expect(new Set(await featureSyncBackendIdsOf(rx))).toEqual(new Set(['backend-b']));
      },
      CASE_TIMEOUT
    );

    it(
      '冻结之后、续拉之前：一页都不向新库要，切换以 source_failed 拒绝；改绑之后重试按新远端重新冻结',
      async () => {
        const state = createRemoteState();
        const rx = await openDatabase({ dbName: uniqueDbName(), state });
        await syncMetadataOnlyFeature(rx);
        failFirstPullOfSecondRepository(state);
        const interrupted = await expectNotMaterialized(rx.versionManager.switchBranch(FEATURE_BRANCH_ID));
        expect(interrupted.reason).toBe('source_failed');
        state.beforePull = undefined;
        rebuildRemote(state);
        const pullsBeforeResume = state.pullCalls.length;

        const error = await expectNotMaterialized(rx.versionManager.switchBranch(FEATURE_BRANCH_ID));

        expectRemoteBackendChanged(rx, error);
        expect(state.pullCalls.length, '拿旧远端的续拉游标去新库上拉了').toBe(pullsBeforeResume);
        expect(await activeBranchIdOf(rx)).toBe(MAIN_BRANCH_ID);

        await rx.syncManager.rebindRemoteBackend();
        await rx.versionManager.switchBranch(FEATURE_BRANCH_ID);

        expect(await activeBranchIdOf(rx)).toBe(FEATURE_BRANCH_ID);
        expect(await noteTitlesOf(rx)).toEqual(['rebuilt-feature', 'rebuilt-main']);
        expect(await tagLabelsOf(rx)).toEqual(['rebuilt-tag']);
        expect(await memoBodiesOf(rx)).toEqual(['visible']);
        expect(new Set(await featureSyncBackendIdsOf(rx))).toEqual(new Set(['backend-b']));
      },
      CASE_TIMEOUT
    );
  });
});

/** 远端在 `main` 上改一行或删一行 */
const remoteChangeOf = (
  id: number,
  type: 'UPDATE' | 'DELETE',
  target: RemoteChange,
  patch: Record<string, unknown> | null
): RemoteChange => ({ ...target, id, type, patch, inversePatch: null });

/** 切走再切回会推进激活修订号，其余都不该变 */
const workingTreeOf = async (rx: AiaoRx) => {
  const status = { ...(await rx.workingTree.status()), activationRevision: undefined };
  const { entries } = await rx.workingTree.diff();
  return {
    status,
    entries: [...entries].sort((left, right) => left.entityId.localeCompare(right.entityId)),
    notes: await noteTitlesOf(rx),
    memos: await memoBodiesOf(rx)
  };
};

const commitAll = async (rx: AiaoRx): Promise<void> => {
  const { branchId, activationRevision, headRevision, workingTreeRevision } = await rx.workingTree.status();
  const result = await rx.workingTree.commit('拉取之前', {
    expectedBranch: { branchId, activationRevision },
    expectedHeadRevision: headRevision,
    expectedWorkingTreeRevision: workingTreeRevision,
    authorId: 'userId',
    operationId: uuid()
  });
  expect(result.ok).toBe(true);
};

describe('拉取 → 刷新 → 切走 → 切回：拉取记下的工作树条目原样不变（US-308 US1-AC12）', () => {
  const OTHER_BRANCH_ID = 'other';

  afterEach(async () => {
    for (const rx of [...openDatabases]) await closeDatabase(rx);
  });

  /** `main` 提交过两条笔记、分出 `other`，再拉到改、删、加各一条笔记与一条备忘；交回刷新之后的库 */
  const pulledThenReopened = async () => {
    const updated = remoteInsert(1, MAIN_BRANCH_ID, MaterializedNote, { title: '改之前' });
    const removed = remoteInsert(2, MAIN_BRANCH_ID, MaterializedNote, { title: '要删' });
    const state: RemoteState = { ...createRemoteState(), changes: [updated, removed] };
    const dbName = uniqueDbName();
    const first = await openDatabase({ dbName, state, persistent: true });
    await first.syncManager.pull();
    await commitAll(first);
    await first.versionManager.createBranch(OTHER_BRANCH_ID);
    state.changes.push(
      remoteChangeOf(3, 'UPDATE', updated, { title: '改之后' }),
      remoteChangeOf(4, 'DELETE', removed, null),
      remoteInsert(5, MAIN_BRANCH_ID, MaterializedNote, { title: '新加' }),
      remoteInsert(6, MAIN_BRANCH_ID, FilteredMemo, { body: 'visible' })
    );
    await first.syncManager.pull();
    const pulled = await workingTreeOf(first);
    await closeDatabase(first);
    return { rx: await openDatabase({ dbName, state, persistent: true, enable: false }), pulled };
  };

  it(
    '切回来：条目、来源、修订号与业务行都和拉取后一致，再拉一次也不重复记账',
    async () => {
      const { rx, pulled } = await pulledThenReopened();
      expect(pulled.status).toMatchObject({ entryCount: 4, byOrigin: { local: 0, remote_sync: 4 } });
      expect(pulled.entries.map(({ operation }) => operation).sort()).toEqual(['delete', 'insert', 'insert', 'update']);
      expect(pulled).toMatchObject({ notes: ['改之后', '新加'].sort(), memos: ['visible'] });
      expect(await workingTreeOf(rx)).toEqual(pulled);

      await rx.versionManager.switchBranch(OTHER_BRANCH_ID);
      expect((await workingTreeOf(rx)).status).toMatchObject({ branchId: OTHER_BRANCH_ID, entryCount: 0, clean: true });
      await rx.versionManager.switchBranch(MAIN_BRANCH_ID);
      expect(await workingTreeOf(rx)).toEqual(pulled);

      await rx.syncManager.pull();
      expect(await workingTreeOf(rx)).toEqual(pulled);
    },
    CASE_TIMEOUT
  );

  // 已写明的限制，改不改待用户决定：切换只按变更日志算增量，拉取落下的行不进日志，于是原样带到另一条分支上，
  // 那边的工作树却是干净的。见 website/docs/plugins/rx-plugin-working-tree/README.md 的 `createBranchFromCommit()` 一节：
  // 「不进变更日志的写会被带上」，与 epic-006「拉来的内容切分支后带过去」。改了之后这条会报「预期失败却通过」，把 `.fails` 摘掉。
  it.fails(
    '切走之后：另一条分支的业务行还是它自己提交里的样子',
    async () => {
      const { rx } = await pulledThenReopened();
      await rx.versionManager.switchBranch(OTHER_BRANCH_ID);
      expect(await workingTreeOf(rx)).toMatchObject({ entries: [], notes: ['改之前', '要删'].sort(), memos: [] });
    },
    CASE_TIMEOUT
  );
});

describe('从 main 分出来、第一次在新分支上拉取：接着分出来时的进度拉，不从头重拉', () => {
  const FORK_BRANCH_ID = 'forked';

  afterEach(async () => {
    for (const rx of [...openDatabases]) await closeDatabase(rx);
  });

  /** `main` 拉了两条笔记（启用了工作树就提交）、分出 `forked`；远端随后改、删、加各一条，还没拉 */
  const forkedThenChanged = async (enable: boolean) => {
    const updated = remoteInsert(1, MAIN_BRANCH_ID, MaterializedNote, { title: '改之前' });
    const removed = remoteInsert(2, MAIN_BRANCH_ID, MaterializedNote, { title: '要删' });
    const state: RemoteState = { ...createRemoteState(), changes: [updated, removed] };
    const rx = await openDatabase({ dbName: uniqueDbName(), state, enable });
    await rx.syncManager.pull();
    if (enable) await commitAll(rx);
    await rx.versionManager.createBranch(FORK_BRANCH_ID);
    const later = [
      remoteChangeOf(3, 'UPDATE', updated, { title: '改之后' }),
      remoteChangeOf(4, 'DELETE', removed, null),
      remoteInsert(5, MAIN_BRANCH_ID, MaterializedNote, { title: '新加' })
    ];
    return { rx, state, later };
  };

  const operationsOf = async (rx: AiaoRx) => (await workingTreeOf(rx)).entries.map(({ operation }) => operation).sort();

  it(
    '远端没有新变更：一条不拉，工作树还是干净的',
    async () => {
      const { rx } = await forkedThenChanged(true);
      await rx.versionManager.switchBranch(FORK_BRANCH_ID);
      expect(await rx.syncManager.pull()).toMatchObject({ pulled: 0 });
      expect(await workingTreeOf(rx)).toMatchObject({ entries: [], notes: ['改之前', '要删'].sort() });
    },
    CASE_TIMEOUT
  );

  it.each([
    ['父分支没拉过', false],
    ['父分支先拉过', true]
  ])(
    '远端改、删、加各一条，%s：工作树记成修改、删除与新增',
    async (_name, parentFirst) => {
      const { rx, state, later } = await forkedThenChanged(true);
      state.changes.push(...later);
      if (parentFirst) await rx.syncManager.pull();
      await rx.versionManager.switchBranch(FORK_BRANCH_ID);
      expect(await rx.syncManager.pull()).toMatchObject({ pulled: 3 });
      expect(await operationsOf(rx)).toEqual(['delete', 'insert', 'update']);
      expect(await noteTitlesOf(rx)).toEqual(['改之后', '新加'].sort());
    },
    CASE_TIMEOUT
  );

  it(
    '没启用工作树：远端已删的行不留在本地',
    async () => {
      const { rx, state, later } = await forkedThenChanged(false);
      state.changes.push(...later);
      await rx.versionManager.switchBranch(FORK_BRANCH_ID);
      expect(await rx.syncManager.pull()).toMatchObject({ pulled: 3 });
      expect(await noteTitlesOf(rx)).toEqual(['改之后', '新加'].sort());
    },
    CASE_TIMEOUT
  );

  it(
    '分支的分支也接得上',
    async () => {
      const { rx, state, later } = await forkedThenChanged(true);
      await rx.versionManager.switchBranch(FORK_BRANCH_ID);
      await rx.versionManager.createBranch('forked-again');
      await rx.versionManager.switchBranch('forked-again');
      state.changes.push(...later);
      expect(await rx.syncManager.pull()).toMatchObject({ pulled: 3 });
      expect(await operationsOf(rx)).toEqual(['delete', 'insert', 'update']);
    },
    CASE_TIMEOUT
  );
});
