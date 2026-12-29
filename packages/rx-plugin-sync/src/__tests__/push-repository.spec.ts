import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxDependencyFailedError,
  type AiaoRxEvent,
  AiaoRxPartialSyncError,
  AiaoRxSync,
  createEntitySyncResolver,
  Entity,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  getEntityMetadata,
  type IAiaoRxChange,
  type IRepository,
  OnDeleteAction,
  parseAiaoRxChangeKey,
  PropertyType,
  RelationKind,
  type RemoteChangeRejection,
  type RemoteChangeResult,
  type RemoteMergeOptions,
  type RemoteMergeResult,
  RepositorySyncBeginEvent,
  RepositorySyncCompleteEvent,
  RepositorySyncErrorEvent,
  type SwitchVersionActions,
  type SyncOptions,
  type SyncRejection,
  SyncType,
  type TransactionExecutor,
  type TransactionExecutorFun,
  type UUID,
  WorktreeTableSet
} from '@aiao/rx';
import { PushInFlightRegistry } from '@aiao/rx-plugin-history';
import { type Observable, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bulkSync, type BulkSyncOptions, type BulkSyncResult } from '../bulk-sync.js';
import { AiaoRxForeignKeyCycleError } from '../foreign-key-cycle-error.js';
import { pushRepositories, pushRepository, type PushRepositoryResult } from '../push-repository.js';
import { push } from '../push.js';
import { RemoteBackendMismatchError } from '../remote-backend.js';
import { AiaoRxSyncBucketProgress } from '../scoped-sync.entity.js';
import { syncRepository, type SyncRepositoryResult } from '../sync-repository.js';
import type { SyncManager } from '../SyncManager.js';
import { STATUS } from './fixtures/private-symbols.js';
import { Post, User } from './fixtures/test-entities.js';

type ChangeFindOptions = Parameters<IRepository<typeof AiaoRxChange>['find']>[0];
type SyncFindOptions = Parameters<IRepository<typeof AiaoRxSync>['find']>[0];
type BranchFindOptions = Parameters<IRepository<typeof AiaoRxBranch>['find']>[0];
type MergeChanges = (
  actions: SwitchVersionActions,
  branchId?: string,
  changes?: IAiaoRxChange[],
  options?: RemoteMergeOptions
) => Promise<RemoteMergeResult>;

/** 默认远端替身：把本批源变更原样标记为 applied，`remoteId = localId + 100`。 */
function defaultMergeResult(sourceChanges: IAiaoRxChange[] | undefined): RemoteMergeResult {
  const results: RemoteChangeResult[] = (sourceChanges ?? []).map(change => ({
    localId: change.id,
    status: 'applied',
    remoteId: change.id + 100
  }));
  return { results };
}
type SaveChanges = (changes: AiaoRxChange[]) => Promise<AiaoRxChange[]>;
type DispatchEvent = (event: AiaoRxEvent) => void;
type RemoteRow = Record<string, unknown>;
type FindByIds = (entityName: string, ids: string[]) => Observable<RemoteRow[]>;
type LocalMergeChanges = (
  actions: SwitchVersionActions,
  changes?: IAiaoRxChange[],
  disableTriggers?: boolean
) => Promise<void>;
type ReportRejections = (rejections: readonly SyncRejection[]) => void;

/** 一条被拒回执；实体引用取自源变更，`reason` / `code` 等可覆盖 */
function rejectedResult(change: IAiaoRxChange, overrides: Partial<RemoteChangeRejection> = {}): RemoteChangeResult {
  return {
    localId: change.id,
    status: 'rejected',
    rejection: {
      code: '42501',
      reason: 'denied',
      message: 'new row violates row-level security policy',
      entity: { namespace: change.namespace, entity: change.entity, entityId: String(change.entityId) },
      ...overrides
    }
  };
}

/** 远端替身：`rejectedIds` 里的源变更回执被拒，其余 applied（`remoteId = localId + 100`） */
function mergeWithRejections(
  rejectedIds: readonly number[],
  overrides: Partial<RemoteChangeRejection> = {}
): MergeChanges {
  return async (_actions, _branchId, sourceChanges) => ({
    results: (sourceChanges ?? []).map(change =>
      rejectedIds.includes(change.id) ?
        rejectedResult(change, overrides)
      : { localId: change.id, status: 'applied' as const, remoteId: change.id + 100 }
    )
  });
}

type ChangeInput = {
  id: number;
  entity?: string;
  entityId?: UUID;
  branchId?: string;
  type?: AiaoRxChange['type'];
  patch?: AiaoRxChange['patch'];
  inversePatch?: AiaoRxChange['inversePatch'];
};

type HarnessOptions = {
  changes?: AiaoRxChange[];
  currentBranchId?: string;
  branchParents?: Readonly<Record<string, string | null>>;
  currentWatermark?: number | null;
  ancestorWatermarks?: Readonly<Record<string, number | null>>;
  mergeChanges?: MergeChanges;
  saveChanges?: SaveChanges;
  findByIds?: FindByIds;
  sync?: SyncOptions;
  entities?: EntityType[];
  /** 回执事务落在哪一套业务表上，不给就是主表集 */
  tableSet?: WorktreeTableSet;
  /** 本地业务表里没有的行；不给就是都在 */
  missingRows?: readonly string[];
  /** 远端能否先写空、再补写外键（US-038），默认不能 */
  supportsDeferredForeignKeys?: boolean;
  /** 远端在写入事务里核对身份（US-245）：本地同步记录绑定的远端身份；不给就是不支持 */
  boundBackendId?: string;
};

const fullSync = (): SyncOptions => ({
  type: SyncType.Full,
  local: { adapter: 'local' },
  remote: { adapter: 'remote' }
});

// RXD-030：`SyncType.None` + 只配 remote → `getSyncType` 判 `'remote'`（只读）。
// 单仓路径会直接拒绝推送，级联路径此前根本不看。
@Entity({
  name: 'PushRemoteOnlyChild',
  sync: { type: SyncType.None, remote: { adapter: 'remote' } },
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'author',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'User',
      mappedProperty: 'remoteOnlyChildren'
    }
  ]
})
class PushRemoteOnlyChild extends EntityBase {
  title!: string;
}

// 级联链的第三级：User(父) ← Post(子) ← PushComment(孙)。
// 需要三级才能观察到「被阻断的节点」既不是目标仓、也不是失败仓 ——
// 两级图里目标仓一失败就直接 reject，`relatedResults` 无从读起。
@Entity({
  name: 'PushComment',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'body', type: PropertyType.string }],
  relations: [
    {
      name: 'post',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Post',
      mappedProperty: 'comments'
    }
  ]
})
class PushComment extends EntityBase {
  body!: string;
}

// User 的另一个子仓：User ← Post、User ← PushUserNote。单仓推 Post 时，User 的待推删除
// 要等 PushUserNote 先删，所以级联必须取整个连通分量，只补父仓不够（US-037）。
@Entity({
  name: 'PushUserNote',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'text', type: PropertyType.string }],
  relations: [{ name: 'user', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'User', mappedProperty: 'notes' }]
})
class PushUserNote extends EntityBase {
  text!: string;
}

// 关系声明在父类上：注册的只有子类，子类自己的 `relations` 是空的（US-037 AC#8）
@Entity({
  name: 'PushAuthoredBase',
  relations: [{ name: 'author', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'User', mappedProperty: 'authored' }]
})
class PushAuthoredBase extends EntityBase {}

@Entity({
  name: 'PushAuthoredDoc',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class PushAuthoredDoc extends PushAuthoredBase {
  title!: string;
}

// 只用实体级 `foreignKeys` 引用 User（US-037 AC#9）
@Entity({
  name: 'PushKeyedDoc',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'userKey', type: PropertyType.uuid }],
  foreignKeys: [
    { name: 'push_keyed_doc_user', properties: ['userKey'], mappedEntity: 'User', mappedProperties: ['id'] }
  ]
})
class PushKeyedDoc extends EntityBase {
  userKey!: string;
}

// 一层套一层：外键指着自己这张表
@Entity({
  name: 'PushTree',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PushTree',
      mappedProperty: 'children',
      nullable: true
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PushTree', mappedProperty: 'parent' }
  ]
})
class PushTree extends EntityBase {
  title!: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function ruleValue(group: unknown, field: string): unknown {
  if (!isRecord(group) || !Array.isArray(group['rules'])) return undefined;

  for (const rule of group['rules']) {
    if (!isRecord(rule)) continue;
    if (rule['field'] === field && 'value' in rule) return rule['value'];

    const nestedValue = ruleValue(rule, field);
    if (nestedValue !== undefined) return nestedValue;
  }

  return undefined;
}

/** `id` 上的上下界：`>` 是水位线，`<=` 是认领之后复查时的认领上限 */
function idBoundsOf(group: unknown): { after?: number; atMost?: number } {
  if (!isRecord(group) || !Array.isArray(group['rules'])) return {};
  const bounds: { after?: number; atMost?: number } = {};
  for (const rule of group['rules']) {
    if (!isRecord(rule) || rule['field'] !== 'id' || typeof rule['value'] !== 'number') continue;
    if (rule['operator'] === '>') bounds.after = rule['value'];
    if (rule['operator'] === '<=') bounds.atMost = rule['value'];
  }
  return bounds;
}

/** 变更查询的过滤条件；几个仓库合成一条时只按并集过滤，归哪个仓库由被测代码自己挑 */
function groupMatcher(where: unknown): (change: AiaoRxChange) => boolean {
  const entities = ruleValue(where, 'entity');
  const entityIds = ruleValue(where, 'entityId');
  const branchIds = ruleValue(where, 'branchId');
  const idBounds = idBoundsOf(where);
  // 待推口径的三个空值条件只在查询带上时才过滤，与真实适配器一致
  const pendingOnly = (field: 'remoteId' | 'rejectedAt' | 'revertChangeId', change: AiaoRxChange): boolean =>
    ruleValue(where, field) !== null || change[field] == null;
  return change =>
    (Array.isArray(entities) ? entities.includes(change.entity)
    : typeof entities === 'string' ? entities === change.entity
    : true) &&
    (!Array.isArray(entityIds) || entityIds.includes(String(change.entityId))) &&
    (!Array.isArray(branchIds) || branchIds.includes(change.branchId)) &&
    (typeof branchIds !== 'string' || branchIds === change.branchId) &&
    (idBounds.after === undefined || change.id > idBounds.after) &&
    (idBounds.atMost === undefined || change.id <= idBounds.atMost) &&
    pendingOnly('remoteId', change) &&
    pendingOnly('rejectedAt', change) &&
    pendingOnly('revertChangeId', change);
}

function createChange(input: ChangeInput): AiaoRxChange {
  const type = input.type ?? 'INSERT';
  const entityId = input.entityId ?? (`00000000-0000-0000-0000-${String(input.id).padStart(12, '0')}` as UUID);
  const change = Object.create(AiaoRxChange.prototype) as AiaoRxChange;
  change.id = input.id;
  change.namespace = 'public';
  change.entity = input.entity ?? 'User';
  change.entityId = entityId;
  change.branchId = input.branchId ?? 'main';
  change.type = type;
  change.patch =
    input.patch === undefined ?
      type === 'DELETE' ?
        null
      : { id: entityId }
    : input.patch;
  change.inversePatch = input.inversePatch ?? null;
  change.remoteId = null;
  change.revertChangeId = null;
  change.rejectedAt = null;
  change.rejection = null;
  change.createdAt = new Date(`2026-01-01T00:00:${String(input.id).padStart(2, '0')}.000Z`);
  change.updatedAt = new Date(`2026-01-01T00:00:${String(input.id).padStart(2, '0')}.000Z`);
  return change;
}

function createSyncRecord(entity: string, branchId: string, watermark: number | null): AiaoRxSync {
  const record = Object.create(AiaoRxSync.prototype) as AiaoRxSync;
  record.id = `public:${entity}:${branchId}`;
  record.namespace = 'public';
  record.entity = entity;
  record.branchId = branchId;
  record.syncType = 'full';
  record.lastPushedChangeId = watermark;
  record.lastPushedAt = null;
  record.lastPulledAt = null;
  record.lastPullRemoteChangeId = null;
  record.enabled = true;
  record.createdAt = new Date('2026-01-01T00:00:00.000Z');
  record.updatedAt = new Date('2026-01-01T00:00:00.000Z');
  return record;
}

function createBranch(id: string, parentId: string | null): AiaoRxBranch {
  const branch = Object.create(AiaoRxBranch.prototype) as AiaoRxBranch;
  branch.id = id;
  branch.parentId = parentId;
  branch.activated = true;
  branch.local = true;
  branch.remote = false;
  return branch;
}

function createHarness(options: HarnessOptions = {}) {
  const changes = options.changes ?? [];
  const currentBranchId = options.currentBranchId ?? 'main';
  const branchParents = options.branchParents ?? { [currentBranchId]: null };
  const syncRecords = new Map<string, AiaoRxSync>();
  const currentSync = createSyncRecord('User', currentBranchId, options.currentWatermark ?? null);
  syncRecords.set(currentSync.id, currentSync);

  for (const [branchId, watermark] of Object.entries(options.ancestorWatermarks ?? {})) {
    const record = createSyncRecord('User', branchId, watermark);
    syncRecords.set(record.id, record);
  }

  const syncFind = vi.fn(async (findOptions: SyncFindOptions): Promise<AiaoRxSync[]> => {
    const id = ruleValue(findOptions.where, 'id');
    // 写回执时按分支查每个仓库推到了哪里
    if (id === undefined) {
      const branchIds = ruleValue(findOptions.where, 'branchId') as readonly string[];
      return [...syncRecords.values()].filter(record => branchIds.includes(record.branchId));
    }
    const record = typeof id === 'string' ? syncRecords.get(id) : undefined;
    return record ? [record] : [];
  });
  const syncCreate = vi.fn(async (record: AiaoRxSync): Promise<AiaoRxSync> => {
    syncRecords.set(record.id, record);
    return record;
  });
  const syncUpdate = vi.fn(async (record: AiaoRxSync, patch: Partial<AiaoRxSync>): Promise<AiaoRxSync> => {
    Object.assign(record, patch);
    return record;
  });
  const syncRepo = { find: syncFind, create: syncCreate, update: syncUpdate } as unknown as IRepository<
    typeof AiaoRxSync
  >;

  const changeFind = vi.fn(async (findOptions: ChangeFindOptions): Promise<AiaoRxChange[]> => {
    const found = changes.filter(groupMatcher(findOptions.where));
    // 查最后一条变更时按 id 倒序取一条，其余查询按 id 升序
    if (findOptions.orderBy?.[0]?.sort === 'desc') found.sort((left, right) => right.id - left.id);
    return found.slice(0, findOptions.limit);
  });
  const changeRepo = { find: changeFind } as unknown as IRepository<typeof AiaoRxChange>;

  // 四种查询打在同一个 `find` 上：
  // - `activated = true` 是 `getCurrentBranch()` 的热路径（US-025 阶段 C 后，推送资格判定
  //   经核心的 `resolvePushIneligibility(rx, …)` 走到这儿，不再由替身直接返回分支）；
  // - `id = X` 是 `getAncestorBranchIds()` 沿 parentId 逐级上溯；
  // - `id in […]` 是 `ownChangeReach()` 读分叉点，这里都分在父分支的 1 号变更上；
  // - 不带条件是结清被拒时读全部分支。
  // 热路径必须答得出来，否则 `getCurrentBranch` 会掉进冷路径去开事务建 main。
  const branchFind = vi.fn(async (findOptions: BranchFindOptions): Promise<AiaoRxBranch[]> => {
    if (ruleValue(findOptions.where, 'activated') === true) {
      return [createBranch(currentBranchId, branchParents[currentBranchId] ?? null)];
    }

    const id = ruleValue(findOptions.where, 'id');
    const ids = id === undefined ? Object.keys(branchParents) : [id].flat();
    return (ids as string[])
      .filter(each => each in branchParents)
      .map(each => Object.assign(createBranch(each, branchParents[each] ?? null), { fromChangeId: 1 }));
  });
  const branchRepo = { find: branchFind } as unknown as IRepository<typeof AiaoRxBranch>;

  /** 只数祖先链上溯的那些查询，把「当前分支解析了几次」排除在外 */
  const ancestorLookups = () =>
    branchFind.mock.calls.filter(([findOptions]) => typeof ruleValue(findOptions.where, 'id') === 'string');

  const saveMany = vi.fn<SaveChanges>(options.saveChanges ?? (async records => records));
  const getRepository = vi.fn((EntityClass: EntityType): unknown => {
    if (EntityClass === AiaoRxSync) return syncRepo;
    if (EntityClass === AiaoRxChange) return changeRepo;
    if (EntityClass === AiaoRxBranch) return branchRepo;
    if (EntityClass === User || options.entities?.includes(EntityClass)) return rowRepo;
    throw new Error(`Unexpected repository: ${EntityClass.name}`);
  });
  const rowFind = vi.fn(async (findOptions: { where: unknown }): Promise<{ id: string }[]> => {
    // 按别的字段找的是引用它的、占着唯一值的行，这里都没有
    const ids = (ruleValue(findOptions.where, 'id') as string[] | undefined) ?? [];
    // 库里的样子要从实体状态上读：实例上可能有界面上没保存的改动
    return ids.filter(id => !options.missingRows?.includes(id)).map(id => ({ id, [STATUS]: { origin: { id } } }));
  });
  const rowRepo = { find: rowFind };
  const localAdapter = { getRepository, saveMany };
  // 被拒实体的本地对齐只能走事务内的 `executor.mergeChanges`（关触发器）
  const localMergeChanges = vi.fn<LocalMergeChanges>(async () => undefined);
  const transaction = vi.fn(async <T>(fun: TransactionExecutorFun<T>): Promise<T> => {
    const executor = {
      getRepository,
      saveMany,
      mergeChanges: localMergeChanges,
      tableRef: () => '"rx_change"',
      // 日志里没有别的行挂在退掉的行下面
      query: async () => ({ columns: ['id'], rows: [] }),
      tableSet: options.tableSet ?? WorktreeTableSet.MAIN
    } as unknown as TransactionExecutor;
    return await fun(executor);
  });
  Object.assign(localAdapter, { transaction });

  // 支持写入核对时，默认远端把收到的预期身份原样带回（就是它自己）
  const mergeChanges = vi.fn<MergeChanges>(
    options.mergeChanges ??
      (async (_actions, _branchId, sourceChanges, mergeOptions) => ({
        ...defaultMergeResult(sourceChanges),
        ...(mergeOptions?.expectedBackendId === undefined ? {} : { backendId: mergeOptions.expectedBackendId })
      }))
  );
  const findByIds = vi.fn<FindByIds>(options.findByIds ?? (() => of([])));
  const remoteAdapter = {
    mergeChanges,
    findByIds,
    supportsDeferredForeignKeys: options.supportsDeferredForeignKeys ?? false,
    supportsExpectedBackendId: options.boundBackendId !== undefined
  };
  const dispatchEvent = vi.fn<DispatchEvent>();
  const reportRejections = vi.fn<ReportRejections>();
  const currentBranch = createBranch(currentBranchId, branchParents[currentBranchId] ?? null);

  // 真的登记处，不是替身：`pushRepository` 会在这上面认领/释放在飞区间，
  // 用替身就等于把要验的东西验掉了
  const pushInFlight = new PushInFlightRegistry();
  // 回执落库之前的远端身份核对；按记录比对的本体在 remote-backend.spec.ts
  const verifyRemoteBackend = vi.fn<() => Promise<void>>(async () => undefined);
  // 写入在请求里核对过远端身份（US-245）
  const confirmRemoteBackend = vi.fn<(backendId: string) => void>();
  const reportError = vi.fn<(error: Error) => void>();
  const clearRedoHistory = vi.fn<() => void>();

  const vm = {
    remoteBackendId: options.boundBackendId ?? null,
    confirmRemoteBackend,
    rx: {
      entitySync: createEntitySyncResolver(options.sync ?? fullSync()),
      config: {
        entities: options.entities ?? [User],
        sync: options.sync ?? fullSync()
      },
      context: { clientId: 'test-client' },
      dispatchEvent,
      syncState: { reportRejections, reportError },
      // 核心的系统表解析（`getLocalSystemRepositories` / `getCurrentBranch`）认的是这两条流，
      // 不是 `SyncManager.getLocalRepositories()` —— 同一个替身适配器，换个入口暴露。
      localAdapter$: of(localAdapter),
      // 没换挂过的实例挂的是主表集，当前分支按它读（US-314 B1.4）
      worktreeTableSet: WorktreeTableSet.MAIN,
      remoteAdapter$: of(remoteAdapter)
    },
    getLocalRepositories: vi.fn(async () => ({ adapter: localAdapter })),
    getRemoteRepositories: vi.fn(async () => ({ adapter: remoteAdapter })),
    history: { captureUndoHistory: () => () => undefined, clearRedoHistory },
    getCurrentBranch: vi.fn(async () => currentBranch),
    pushInFlight,
    verifyRemoteBackend
  } as unknown as SyncManager;

  return {
    vm,
    verifyRemoteBackend,
    confirmRemoteBackend,
    reportError,
    pushInFlight,
    ancestorLookups,
    branchFind,
    changeFind,
    currentSync,
    dispatchEvent,
    findByIds,
    clearRedoHistory,
    localMergeChanges,
    mergeChanges,
    reportRejections,
    saveMany,
    transaction,
    syncFind,
    syncRecords,
    syncUpdate
  };
}

const actionCount = (actions: SwitchVersionActions): number =>
  actions.inserts.size + actions.updates.size + actions.deletes.size;

const actionKeys = (actions: SwitchVersionActions): string[] => [
  ...actions.deletes.keys(),
  ...actions.updates.keys(),
  ...actions.inserts.keys()
];

afterEach(() => {
  vi.restoreAllMocks();
});

/** 每条分支从自己的水位线之后挑起 */
const beyond = (pushedUpTo: Readonly<Record<string, number>>): object => ({
  combinator: 'or',
  rules: Object.entries(pushedUpTo).map(([branchId, id]) => ({
    combinator: 'and',
    rules: [
      { field: 'branchId', operator: '=', value: branchId },
      { field: 'id', operator: '>', value: id }
    ]
  }))
});

describe('pushRepository', () => {
  it('构造单分支未推送查询，并在空结果时不提交或推进水位线', async () => {
    const harness = createHarness({ currentWatermark: 41 });

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(result).toEqual({
      repository: { namespace: 'public', entity: 'User' },
      pushed: 0,
      rejected: 0,
      failed: 0,
      compacted: 0,
      originalCount: 0,
      // RXD-030：`failures` 是必填字段，没有失败时是空数组而不是缺字段
      failures: []
    });
    expect(harness.changeFind).toHaveBeenCalledWith({
      where: {
        combinator: 'and',
        rules: [
          { field: 'revertChangeId', operator: '=', value: null },
          { field: 'remoteId', operator: '=', value: null },
          { field: 'rejectedAt', operator: '=', value: null },
          { field: 'namespace', operator: '=', value: 'public' },
          { field: 'branchId', operator: '=', value: 'main' },
          { field: 'entity', operator: 'in', value: ['User'] },
          { field: 'id', operator: '>', value: 41 }
        ]
      },
      orderBy: [{ field: 'id', sort: 'asc' }]
    });
    expect(harness.mergeChanges).not.toHaveBeenCalled();
    expect(harness.syncUpdate).not.toHaveBeenCalled();
  });

  /**
   * 未推送变更只按实体名过滤，跨 namespace 的同名实体会互相串味：
   * `public:User` 的 push 会把 `admin:User` 的变更一起捞出来推上去（错推），
   * 而 `admin:User` 自己的水位线又被推进，导致后续漏推。
   */
  it('未推送查询必须带 namespace 过滤，避免跨 namespace 同名实体串味', async () => {
    const harness = createHarness({ currentWatermark: 41 });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(ruleValue(harness.changeFind.mock.calls[0]?.[0]?.where, 'namespace')).toBe('public');
  });

  it('未推送查询必须排除已被拒绝的变更（rejectedAt 非空）', async () => {
    // 红：`queryUnpushedChanges` 目前只按 `remoteId = null` 过滤，被拒变更的 remoteId
    // 也一直是 null、永远不会再被推送——查询条件里还没有 `rejectedAt = null` 这条规则，
    // 所以此刻断言会在数组里找不到它而失败。
    const harness = createHarness({ currentWatermark: 41 });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const rules = harness.changeFind.mock.calls[0]?.[0]?.where?.rules;
    expect(rules).toContainEqual({ field: 'rejectedAt', operator: '=', value: null });
  });

  it('多分支查询：每条分支从自己的水位线挑起，先按最小的缩小范围', async () => {
    const harness = createHarness({
      currentBranchId: 'feature',
      branchParents: { feature: 'release', release: 'main', main: null },
      currentWatermark: 50,
      ancestorWatermarks: { release: 20, main: 30 }
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.ancestorLookups()).toHaveLength(3);
    expect(harness.changeFind).toHaveBeenCalledWith({
      where: {
        combinator: 'and',
        rules: [
          { field: 'revertChangeId', operator: '=', value: null },
          { field: 'remoteId', operator: '=', value: null },
          { field: 'rejectedAt', operator: '=', value: null },
          { field: 'namespace', operator: '=', value: 'public' },
          { field: 'branchId', operator: 'in', value: ['feature', 'release', 'main'] },
          { field: 'entity', operator: 'in', value: ['User'] },
          { field: 'id', operator: '>', value: 20 },
          beyond({ feature: 50, release: 20, main: 30 })
        ]
      },
      orderBy: [{ field: 'id', sort: 'asc' }]
    });
  });

  it('有祖先从未推送：它的从头挑，别的分支照旧从自己的水位线挑起', async () => {
    const harness = createHarness({
      currentBranchId: 'feature',
      branchParents: { feature: 'release', release: 'main', main: null },
      currentWatermark: 50,
      ancestorWatermarks: { release: null, main: 30 }
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const findOptions = harness.changeFind.mock.calls[0][0];
    expect(findOptions.where.rules).toEqual([
      { field: 'revertChangeId', operator: '=', value: null },
      { field: 'remoteId', operator: '=', value: null },
      { field: 'rejectedAt', operator: '=', value: null },
      { field: 'namespace', operator: '=', value: 'public' },
      { field: 'branchId', operator: 'in', value: ['feature', 'release', 'main'] },
      { field: 'entity', operator: 'in', value: ['User'] },
      beyond({ feature: 50, release: 0, main: 30 })
    ]);
    // 4 次读：①资格判定（RXD-029 新增，推之前先确认 AiaoRxSync.enabled 没被关掉）
    // ②本仓水位线 ③④两个祖先的水位线。前两次都读同一条记录，但资格判定必须发生在碰远端之前，
    // 而水位线读取夹在拉取变更之后 —— 合并成一次就等于把「能不能推」推迟到已经动手之后
    expect(harness.syncFind).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['互相抵消，什么都不发', true],
    ['发出去、收到回执', false]
  ])('只选中祖先更早的变更时，当前分支的水位线不往回退：%s', async (_, cancelled) => {
    const entityId = '11111111-1111-1111-1111-111111111111' as UUID;
    const insert = createChange({ id: 41, entityId, branchId: 'main', patch: { name: 'parent' } });
    const remove = createChange({ id: 42, entityId, branchId: 'main', type: 'DELETE', patch: null });
    const harness = createHarness({
      currentBranchId: 'feature',
      branchParents: { feature: 'main', main: null },
      currentWatermark: 50,
      ancestorWatermarks: { main: 30 },
      changes: cancelled ? [insert, remove] : [insert]
    });

    const { pushed } = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(pushed).toBe(cancelled ? 0 : 1);
    expect(harness.currentSync.lastPushedChangeId).toBe(50);
  });

  it('INSERT 后 DELETE 压缩为空提交，不调用远端但必须推进水位线', async () => {
    const entityId = '11111111-1111-1111-1111-111111111111' as UUID;
    const insert = createChange({ id: 1, entityId, patch: { name: 'temporary' } });
    const remove = createChange({ id: 2, entityId, type: 'DELETE', patch: null, inversePatch: null });
    const harness = createHarness({ changes: [insert, remove] });

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(result).toEqual({
      repository: { namespace: 'public', entity: 'User' },
      pushed: 0,
      rejected: 0,
      failed: 0,
      compacted: 2,
      originalCount: 2,
      // RXD-030：`failures` 是必填字段，没有失败时是空数组而不是缺字段
      failures: []
    });
    expect(harness.mergeChanges).not.toHaveBeenCalled();
    expect(harness.saveMany).not.toHaveBeenCalled();

    // 这批变更已被本地压缩抵消，`remoteId` / `revertChangeId` 永远保持 null，
    // 后续任何一次 push 都不可能再把它们发出去。水位线不推进的话，每次 push 都会
    // 重新查出、重新压缩这一批，历史越长开销越大；`calculatePushableCount` 用的是
    // 同一条水位线，还会把它们永远算作"待推送"。
    expect(harness.currentSync.lastPushedChangeId).toBe(2);
    // 没有真的推送到远端，`lastPushedAt`（纯展示字段）不应被伪造
    expect(harness.currentSync.lastPushedAt).toBeNull();
  });

  it('压缩为空后再次 push 不再读取这批已抵消的旧变更', async () => {
    const entityId = '11111111-1111-1111-1111-111111111111' as UUID;
    const insert = createChange({ id: 1, entityId, patch: { name: 'temporary' } });
    const remove = createChange({ id: 2, entityId, type: 'DELETE', patch: null, inversePatch: null });
    const harness = createHarness({ changes: [insert, remove] });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });
    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    // 首次选取没有水位线过滤，认领之后的复查只多一条认领上限；第二次 push 必须带上 `id > 2`，否则旧变更被无限重扫
    expect(harness.changeFind.mock.calls[0][0].where.rules).not.toContainEqual(
      expect.objectContaining({ field: 'id' })
    );
    expect(harness.changeFind.mock.calls[1][0].where.rules).toContainEqual({
      field: 'id',
      operator: '<=',
      value: 2
    });
    expect(harness.changeFind.mock.calls.at(-1)?.[0].where.rules).toContainEqual({
      field: 'id',
      operator: '>',
      value: 2
    });
  });

  it('legacy 映射按完整源变更回填，并以最大本地 change id 更新同步状态', async () => {
    const firstEntityId = '11111111-1111-1111-1111-111111111111' as UUID;
    const secondEntityId = '22222222-2222-2222-2222-222222222222' as UUID;
    const insert = createChange({ id: 3, entityId: firstEntityId, patch: { name: 'before' } });
    const otherInsert = createChange({ id: 5, entityId: secondEntityId, patch: { name: 'other' } });
    const update = createChange({
      id: 8,
      entityId: firstEntityId,
      type: 'UPDATE',
      patch: { name: 'after' },
      inversePatch: { name: 'before' }
    });
    const harness = createHarness({
      changes: [insert, otherInsert, update],
      mergeChanges: async () => ({
        results: [
          { localId: 3, status: 'applied', remoteId: 108 },
          { localId: 5, status: 'applied', remoteId: 105 },
          { localId: 8, status: 'applied', remoteId: 108 }
        ]
      })
    });

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(result).toMatchObject({ success: true, pushed: 2, failed: 0, compacted: 1, originalCount: 3 });
    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
    const [, branchId, sourceChanges] = harness.mergeChanges.mock.calls[0];
    expect(branchId).toBe('main');
    expect(sourceChanges).toEqual([insert, otherInsert, update]);
    expect(insert.remoteId).toBe(108);
    expect(update.remoteId).toBe(108);
    expect(otherInsert.remoteId).toBe(105);
    expect(harness.saveMany).toHaveBeenCalledWith([insert, otherInsert, update]);
    expect(harness.currentSync.lastPushedChangeId).toBe(8);
    expect(harness.currentSync.lastPushedAt).toBeInstanceOf(Date);
    expect(harness.syncUpdate).toHaveBeenCalledWith(
      harness.currentSync,
      expect.objectContaining({ lastPushedChangeId: 8, lastPushedAt: expect.any(Date), updatedAt: expect.any(Date) })
    );
  });

  it('拒绝远端返回未知本地 change id，且不推进同步水位线', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const change = createChange({ id: 3 });
    const harness = createHarness({
      changes: [change],
      mergeChanges: async () => ({
        results: [
          { localId: 3, status: 'applied', remoteId: 103 },
          { localId: 999, status: 'applied', remoteId: 199 }
        ]
      })
    });

    // 一条都没发到远端，抛裸错误（见 push-repository.ts 的 throwPushFailure）
    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toEqual(
      expect.objectContaining({ message: 'Remote merge result references unknown local change: 999' })
    );
    expect(change.remoteId).toBeNull();
    expect(harness.saveMany).not.toHaveBeenCalled();
    expect(harness.syncUpdate).not.toHaveBeenCalled();
  });

  it('回执缺项时整轮失败、水位线不动', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const change = createChange({ id: 7 });
    const harness = createHarness({ changes: [change], mergeChanges: async () => ({ results: [] }) });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toEqual(
      expect.objectContaining({ message: 'Remote merge result missing local changes: 7' })
    );

    expect(harness.saveMany).not.toHaveBeenCalled();
    expect(change.remoteId).toBeNull();
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
    expect(harness.syncUpdate).not.toHaveBeenCalled();
  });

  it('远端结果对本批源变更缺项时抛错、水位线不动、本地无任何 remoteId 写入（覆盖检查，FR-017、AC#14）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const first = createChange({ id: 20, entityId: '00000000-0000-0000-0000-000000000020' as UUID });
    const second = createChange({ id: 21, entityId: '00000000-0000-0000-0000-000000000021' as UUID });
    const harness = createHarness({
      changes: [first, second],
      mergeChanges: async () => ({ results: [{ localId: 20, status: 'applied', remoteId: 120 }] })
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toEqual(
      expect.objectContaining({ message: 'Remote merge result missing local changes: 21' })
    );

    expect(harness.saveMany).not.toHaveBeenCalled();
    expect(first.remoteId).toBeNull();
    expect(second.remoteId).toBeNull();
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
  });

  it('远端结果对本批源变更重复 localId 时抛错、水位线不动、本地无任何 remoteId 写入（覆盖检查，FR-017、AC#14）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const first = createChange({ id: 30, entityId: '00000000-0000-0000-0000-000000000030' as UUID });
    const second = createChange({ id: 31, entityId: '00000000-0000-0000-0000-000000000031' as UUID });
    const harness = createHarness({
      changes: [first, second],
      mergeChanges: async () => ({
        results: [
          { localId: 30, status: 'applied', remoteId: 130 },
          { localId: 30, status: 'applied', remoteId: 130 },
          { localId: 31, status: 'applied', remoteId: 131 }
        ]
      })
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toEqual(
      expect.objectContaining({ message: 'Remote merge result duplicates local change: 30' })
    );

    expect(harness.saveMany).not.toHaveBeenCalled();
    expect(first.remoteId).toBeNull();
    expect(second.remoteId).toBeNull();
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
  });

  it('全部抵消的批次（effectiveCount === 0）不调用 mergeChanges，水位线照常推进；混入一条正常 UPDATE 时覆盖检查只看未抵消的那条', async () => {
    const entityId = '00000000-0000-0000-0000-000000000040' as UUID;
    const insert = createChange({ id: 40, entityId, patch: { name: 'temporary' } });
    const cancelingDelete = createChange({ id: 41, entityId, type: 'DELETE', patch: null, inversePatch: null });
    const update = createChange({
      id: 42,
      entityId: '00000000-0000-0000-0000-000000000042' as UUID,
      type: 'UPDATE',
      patch: { name: 'after' },
      inversePatch: { name: 'before' }
    });
    const harness = createHarness({
      changes: [insert, cancelingDelete, update],
      // 抵消的 INSERT→DELETE 对不在 sourceChanges 里：远端只需覆盖那条 UPDATE
      mergeChanges: async () => ({ results: [{ localId: 42, status: 'applied', remoteId: 142 }] })
    });

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(result).toMatchObject({ success: true, pushed: 1, failed: 0 });
    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
    const [, , sourceChanges] = harness.mergeChanges.mock.calls[0];
    expect(sourceChanges).toEqual([update]);
    expect(update.remoteId).toBe(142);
    // 水位线按本批最大本地 change id 推进（含被抵消的那两条，它们本就不需要发远端）
    expect(harness.currentSync.lastPushedChangeId).toBe(42);
  });

  it('远端提交失败时抛出，且不推进同步水位线', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const change = createChange({ id: 9 });
    const harness = createHarness({
      changes: [change],
      currentWatermark: 4,
      mergeChanges: async () => {
        throw 'remote offline';
      }
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toEqual(
      new Error('remote offline')
    );

    expect(harness.currentSync.lastPushedChangeId).toBe(4);
    expect(harness.syncUpdate).not.toHaveBeenCalled();
    // 失败发 Error 事件而不是 Complete。此前推送失败也发 Complete（载荷里 failed: 1），
    // 只订阅 Complete 的监听方会把一次彻底失败的推送当成功收下。
    expect(harness.dispatchEvent.mock.calls.map(([event]) => event.constructor)).toEqual([
      RepositorySyncBeginEvent,
      RepositorySyncErrorEvent
    ]);
    expect(harness.dispatchEvent.mock.calls[1][0]).toEqual(
      expect.objectContaining({ error: new Error('remote offline') })
    );
  });

  describe('回执落库之前再核对远端身份', () => {
    // 复合同步先 pull 再 push，入口那次核对之后可能隔着整趟拉取：远端在这期间被重建，
    // 这一批就写进了新库。水位一推进，这些变更就再也不会推给用户最终认定的那个远端。
    it('推送途中远端被重建：回执与水位都不落，错误带着远端已应用的条数', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const change = createChange({ id: 9 });
      const harness = createHarness({ changes: [change], currentWatermark: 4 });
      const mismatch = new RemoteBackendMismatchError('backend-b', ['backend-a']);
      harness.verifyRemoteBackend.mockRejectedValue(mismatch);

      const thrown = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false }).catch(
        (error: unknown) => error
      );

      expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
      const partial = thrown as AiaoRxPartialSyncError<PushRepositoryResult>;
      expect(partial.cause).toBe(mismatch);
      expect(partial.result).toMatchObject({ success: false, pushed: 1 });
      expect(change.remoteId).toBeNull();
      expect(harness.currentSync.lastPushedChangeId).toBe(4);
      expect(harness.transaction).not.toHaveBeenCalled();
    });

    it('核对排在远端写入之后、本地落库之前', async () => {
      const harness = createHarness({ changes: [createChange({ id: 9 })] });

      await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

      const [mergedAt] = harness.mergeChanges.mock.invocationCallOrder;
      const [verifiedAt] = harness.verifyRemoteBackend.mock.invocationCallOrder;
      const [committedAt] = harness.transaction.mock.invocationCallOrder;
      expect(mergedAt).toBeLessThan(verifiedAt);
      expect(verifiedAt).toBeLessThan(committedAt);
    });

    // 没有东西发到远端，就没有回执要证明出处，不为它多打一次远端。
    it('没有待推送变更时不核对', async () => {
      const harness = createHarness({ currentWatermark: 41 });

      await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

      expect(harness.verifyRemoteBackend).not.toHaveBeenCalled();
    });
  });

  describe('写入在请求里核对远端身份（US-245）', () => {
    it('每一批都带上本地绑定的远端身份；回执里的身份对上了，落库之前不再单独问', async () => {
      const change = createChange({ id: 9 });
      const harness = createHarness({ changes: [change], boundBackendId: 'backend-a' });

      const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

      expect(result).toMatchObject({ success: true, pushed: 1 });
      expect(harness.mergeChanges.mock.calls[0][3]).toEqual({ expectedBackendId: 'backend-a' });
      expect(harness.confirmRemoteBackend).toHaveBeenCalledWith('backend-a');
      expect(harness.verifyRemoteBackend).not.toHaveBeenCalled();
      expect(change.remoteId).toBe(109);
    });

    it('远端在写入之前换了身份：抛 RemoteBackendMismatchError 并写进 lastError，回执与水位不落', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const change = createChange({ id: 9 });
      const harness = createHarness({
        changes: [change],
        currentWatermark: 4,
        boundBackendId: 'backend-a',
        mergeChanges: async () => ({ results: [], backendId: 'backend-b' })
      });

      const thrown = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false }).catch(
        (error: unknown) => error
      );

      expect(thrown).toBeInstanceOf(RemoteBackendMismatchError);
      expect(thrown).toMatchObject({ backendId: 'backend-b', boundBackendIds: ['backend-a'] });
      expect(harness.reportError).toHaveBeenCalledWith(thrown);
      expect(harness.confirmRemoteBackend).not.toHaveBeenCalled();
      expect(change.remoteId).toBeNull();
      expect(harness.currentSync.lastPushedChangeId).toBe(4);
      expect(harness.transaction).not.toHaveBeenCalled();
    });

    it('带了预期身份、回执里却没有身份：当作远端违约，回执与水位不落', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const change = createChange({ id: 9 });
      const harness = createHarness({
        changes: [change],
        currentWatermark: 4,
        boundBackendId: 'backend-a',
        mergeChanges: async (_actions, _branchId, sourceChanges) => defaultMergeResult(sourceChanges)
      });

      await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow(
        'backend id'
      );
      expect(change.remoteId).toBeNull();
      expect(harness.currentSync.lastPushedChangeId).toBe(4);
    });

    it('有被拒的行：对齐要读远端当前行，那次读取不在请求里核对，落库之前照旧问一次', async () => {
      const change = createChange({ id: 9 });
      const reject = mergeWithRejections([9]);
      const harness = createHarness({
        changes: [change],
        boundBackendId: 'backend-a',
        mergeChanges: async (actions, branchId, sourceChanges, mergeOptions) => ({
          ...(await reject(actions, branchId, sourceChanges, mergeOptions)),
          backendId: mergeOptions?.expectedBackendId
        })
      });

      const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

      expect(result).toMatchObject({ success: true, rejected: 1 });
      const [fetchedAt] = harness.findByIds.mock.invocationCallOrder;
      const [verifiedAt] = harness.verifyRemoteBackend.mock.invocationCallOrder;
      expect(harness.verifyRemoteBackend).toHaveBeenCalledOnce();
      expect(fetchedAt).toBeLessThan(verifiedAt);
    });

    it('入口推迟了核对、这一批却不能在请求里核对（适配器之后不再支持）：写入之前先补问远端身份', async () => {
      const harness = createHarness({ changes: [createChange({ id: 9 })] });
      Object.assign(harness.vm, { remoteBackendPending: true });
      harness.verifyRemoteBackend.mockImplementation(async () => {
        Object.assign(harness.vm, { remoteBackendPending: false });
      });

      await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

      const [verifiedAt] = harness.verifyRemoteBackend.mock.invocationCallOrder;
      const [mergedAt] = harness.mergeChanges.mock.invocationCallOrder;
      expect(verifiedAt).toBeLessThan(mergedAt);
    });

    it('适配器不支持写入核对：不带预期身份，落库之前照旧单独问', async () => {
      const harness = createHarness({ changes: [createChange({ id: 9 })] });

      await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

      expect(harness.mergeChanges.mock.calls[0]).toHaveLength(3);
      expect(harness.verifyRemoteBackend).toHaveBeenCalledOnce();
      expect(harness.confirmRemoteBackend).not.toHaveBeenCalled();
    });
  });

  // US-247：条件推送带着本机的拉取游标写，远端在游标之后有别的客户端的改动就一行不写；写成或没写成，同一个请求都带回
  // 从游标起读的那一段，暂存给紧接着的拉取（US-044）
  describe('条件推送（US-247）', () => {
    const read = { namespace: 'public', entity: 'User', bucket: 'user:u-1', cursor: 5 };
    const page = { kind: 'changes' as const, rows: [], hasMore: false };
    const reconcile = { backendId: 'backend-a', mismatch: false as const, buckets: ['user:u-1'], pages: [page] };

    /** 能条件写入的远端：批读、写入核对、带回读取都协商出了，本机这个仓库的快照已拉完 */
    async function conditionalHarness(
      changes: AiaoRxChange[],
      progress: { cursor: number; snapshotComplete: boolean } | null = { cursor: 5, snapshotComplete: true },
      mergeChanges?: MergeChanges
    ) {
      const harness = createHarness({ changes, currentWatermark: 4, boundBackendId: 'backend-a', mergeChanges });
      const { adapter: remote } = await harness.vm.getRemoteRepositories();
      Object.assign(remote, {
        supportsMergeReconcile: true,
        bucketExchangeScope: 'user',
        readBucketPages: vi.fn(),
        syncIdentity: async () => ({ subject: 'u-1' })
      });
      const { adapter: local } = await harness.vm.getLocalRepositories();
      const getRepository = vi.mocked(local.getRepository);
      const fallback = getRepository.getMockImplementation();
      const progressRows = progress ? [{ ...progress, remoteBackendId: 'backend-a' }] : [];
      getRepository.mockImplementation(((EntityClass: EntityType) =>
        EntityClass === AiaoRxSyncBucketProgress ?
          { find: async () => progressRows }
        : fallback?.(EntityClass)) as never);
      const stashRead = vi.fn();
      Object.assign(harness.vm, { stashRead });
      return { ...harness, stashRead };
    }

    it('写入带着本机游标与条件；回执照常落库，带回的那一段暂存给紧接着的拉取', async () => {
      const change = createChange({ id: 9 });
      const harness = await conditionalHarness(
        [change],
        undefined,
        async (_actions, _branchId, sourceChanges, options) => ({
          ...defaultMergeResult(sourceChanges),
          backendId: options?.expectedBackendId,
          reconcile
        })
      );

      const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false, conditional: true });

      expect(result).toMatchObject({ success: true, pushed: 1 });
      expect(result).not.toHaveProperty('conflict');
      expect(harness.mergeChanges.mock.calls[0][3]).toEqual({
        expectedBackendId: 'backend-a',
        reconcile: { requests: [read], limit: 100, conditional: true }
      });
      expect(harness.stashRead).toHaveBeenCalledWith([read], reconcile);
      expect(change.remoteId).toBe(109);
      expect(harness.currentSync.lastPushedChangeId).toBe(9);
    });

    it('远端在游标之后有别的客户端的改动：一行没写、回执与水位不动，交回 remote，读回的那一段暂存', async () => {
      const change = createChange({ id: 9 });
      const harness = await conditionalHarness([change], undefined, async () => ({
        results: [],
        backendId: 'backend-a',
        conflict: true,
        reconcile
      }));

      const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false, conditional: true });

      expect(result).toMatchObject({ pushed: 0, failures: [], conflict: 'remote' });
      expect(harness.stashRead).toHaveBeenCalledWith([read], reconcile);
      expect(change.remoteId).toBeNull();
      expect(harness.currentSync.lastPushedChangeId).toBe(4);
      expect(harness.transaction).not.toHaveBeenCalled();
    });

    it.each([
      { title: '快照没拉完', progress: { cursor: 5, snapshotComplete: false }, remote: {} },
      { title: '本机还没有进度', progress: null, remote: {} },
      { title: '远端不能带回读取', progress: undefined, remote: { supportsMergeReconcile: false } },
      { title: '不能批读', progress: undefined, remote: { bucketExchangeScope: undefined } }
    ])('做不了条件写入（$title）：一行不写，交回 ineligible', async ({ progress, remote }) => {
      const harness = await conditionalHarness([createChange({ id: 9 })], progress);
      Object.assign((await harness.vm.getRemoteRepositories()).adapter, remote);

      const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false, conditional: true });

      expect(result).toMatchObject({ pushed: 0, conflict: 'ineligible' });
      expect(harness.mergeChanges).not.toHaveBeenCalled();
    });

    it('要级联推送：条件推送只推这一个仓库，交回 ineligible', async () => {
      const harness = await conditionalHarness([createChange({ id: 9 })]);

      const result = await pushRepository(harness.vm, 'public', 'User', { conditional: true });

      expect(result).toMatchObject({ pushed: 0, conflict: 'ineligible' });
      expect(harness.mergeChanges).not.toHaveBeenCalled();
    });

    it('判定能做条件写入之后、写入之前本地绑定的远端身份没了：报内部错误，不改成普通推送', async () => {
      const change = createChange({ id: 9 });
      const harness = await conditionalHarness([change]);
      // 读取范围按绑定的身份算出来（读过本机进度）之后，另一处（例如改绑）把绑定清掉了
      let bound: string | null = 'backend-a';
      Object.defineProperty(harness.vm, 'remoteBackendId', { configurable: true, get: () => bound });
      const { adapter: local } = await harness.vm.getLocalRepositories();
      const getRepository = vi.mocked(local.getRepository);
      const progressOf = getRepository.getMockImplementation();
      getRepository.mockImplementation(((EntityClass: EntityType) => {
        const repository = progressOf?.(EntityClass) as { find?: () => Promise<unknown[]> } | undefined;
        if (EntityClass !== AiaoRxSyncBucketProgress || !repository?.find) return repository;
        const find = repository.find;
        return {
          find: async () => {
            const rows = await find();
            bound = null;
            return rows;
          }
        };
      }) as never);

      await expect(
        pushRepository(harness.vm, 'public', 'User', { includeRelated: false, conditional: true })
      ).rejects.toThrow(/conditional push lost its expected remote backend/);
      expect(harness.mergeChanges).not.toHaveBeenCalled();
    });

    it('分成多批：只有第一批带条件，每一批都带回读取', async () => {
      const harness = await conditionalHarness(
        [createChange({ id: 9 }), createChange({ id: 10 })],
        undefined,
        async (_actions, _branchId, sourceChanges, options) => ({
          ...defaultMergeResult(sourceChanges),
          backendId: options?.expectedBackendId,
          reconcile
        })
      );

      await pushRepository(harness.vm, 'public', 'User', { includeRelated: false, conditional: true, batchSize: 1 });

      expect(harness.mergeChanges.mock.calls.map(call => call[3]?.reconcile?.conditional)).toEqual([true, false]);
      expect(harness.stashRead).toHaveBeenCalledTimes(2);
    });

    it('重新建的行服务端不肯收、要分开再送：条件在第一次请求里判过了，之后的不再带', async () => {
      const changes = [Object.assign(createChange({ id: 9 }), { createdAt: new Date(0) }), createChange({ id: 10 })];
      const harness = await conditionalHarness(
        changes,
        undefined,
        async (actions, _branchId, sourceChanges, options) => {
          if (actions.inserts.has(getAiaoRxChangeKey(changes[0])))
            throw Object.assign(new Error('refused'), { code: '23502' });
          return { ...defaultMergeResult(sourceChanges), backendId: options?.expectedBackendId, reconcile };
        }
      );

      const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false, conditional: true });

      expect(result).toMatchObject({ pushed: 1, rejected: 1 });
      const conditions = harness.mergeChanges.mock.calls.map(call => call[3]?.reconcile?.conditional);
      expect(conditions).toEqual([true, false, false]);
      expect(changes).toMatchObject([{ rejection: { code: '23502' } }, { remoteId: 110 }]);
    });
  });

  it('远端成功后本地提交失败可幂等重试，且失败状态不泄漏映射', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const change = createChange({ id: 10 });
    const remoteChanges = new Map<number, number>();
    let remoteSideEffects = 0;
    let saveAttempts = 0;
    const localError = new Error('local transaction failed');
    const harness = createHarness({
      changes: [change],
      mergeChanges: async (_actions, _branchId, sourceChanges) => ({
        results: (sourceChanges ?? []).map(sourceChange => {
          let remoteId = remoteChanges.get(sourceChange.id);
          if (remoteId === undefined) {
            remoteId = 100 + sourceChange.id;
            remoteChanges.set(sourceChange.id, remoteId);
            remoteSideEffects++;
          }
          return { localId: sourceChange.id, status: 'applied' as const, remoteId };
        })
      }),
      saveChanges: async records => {
        saveAttempts++;
        if (saveAttempts === 1) throw localError;
        return records;
      }
    });

    // 本地事务失败 = 远端已收但本地没记：本地整体回滚，远端已应用的条数随 AiaoRxPartialSyncError 交出去
    const thrown = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false }).catch(
      (error: unknown) => error
    );
    expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
    expect((thrown as AiaoRxPartialSyncError<PushRepositoryResult>).cause).toBe(localError);
    expect((thrown as AiaoRxPartialSyncError<PushRepositoryResult>).result).toMatchObject({
      success: false,
      pushed: 1
    });
    expect(change.remoteId).toBeNull();
    expect(harness.currentSync.lastPushedChangeId).toBeNull();

    const retry = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(retry).toMatchObject({ success: true, pushed: 1, failed: 0 });
    expect(harness.mergeChanges).toHaveBeenCalledTimes(2);
    expect(harness.transaction).toHaveBeenCalledTimes(2);
    expect(remoteChanges).toEqual(new Map([[10, 110]]));
    expect(remoteSideEffects).toBe(1);
    expect(change.remoteId).toBe(110);
    expect(harness.currentSync.lastPushedChangeId).toBe(10);
  });

  it('级联目标仓库的远端错误必须向调用方传播', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const userChange = createChange({ id: 1 });
    const pushError = new Error('user push failed');
    const harness = createHarness({
      changes: [userChange],
      entities: [User, Post],
      mergeChanges: async (actions, _branchId, sourceChanges) => {
        if ([...actions.inserts.keys()].some(key => key.startsWith('public:User:'))) {
          throw pushError;
        }
        return {
          results: (sourceChanges ?? []).map(change => ({
            localId: change.id,
            status: 'applied' as const,
            remoteId: change.id + 100
          }))
        };
      }
    });
    const postSync = createSyncRecord('Post', 'main', null);
    harness.syncRecords.set(postSync.id, postSync);

    await expect(pushRepository(harness.vm, 'public', 'User')).rejects.toBe(pushError);
    expect(harness.dispatchEvent.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ error: pushError }));
    expect(harness.dispatchEvent.mock.calls.at(-1)?.[0]).toBeInstanceOf(RepositorySyncErrorEvent);
  });

  it('batchSize 等于变更数时只提交一个批次', async () => {
    const harness = createHarness({ changes: [createChange({ id: 1 }), createChange({ id: 2 })] });

    await pushRepository(harness.vm, 'public', 'User', { batchSize: 2, includeRelated: false });

    expect(harness.mergeChanges.mock.calls.map(([actions]) => actionCount(actions))).toEqual([2]);
  });

  it('batchSize 边界溢出时拆分尾批次', async () => {
    const harness = createHarness({
      changes: [createChange({ id: 1 }), createChange({ id: 2 }), createChange({ id: 3 })]
    });

    const result = await pushRepository(harness.vm, 'public', 'User', { batchSize: 2, includeRelated: false });

    expect(harness.mergeChanges.mock.calls.map(([actions]) => actionCount(actions))).toEqual([2, 1]);
    expect(result).toMatchObject({ success: true, pushed: 3, failed: 0 });
    expect(harness.currentSync.lastPushedChangeId).toBe(3);
  });

  it('batchSize 按压缩 action 分片，同时为 legacy 协议保留每批完整源历史', async () => {
    const firstEntityId = '11111111-1111-1111-1111-111111111111' as UUID;
    const secondEntityId = '22222222-2222-2222-2222-222222222222' as UUID;
    const insert = createChange({ id: 1, entityId: firstEntityId, patch: { name: 'before' } });
    const otherInsert = createChange({ id: 2, entityId: secondEntityId, patch: { name: 'other' } });
    const update = createChange({
      id: 3,
      entityId: firstEntityId,
      type: 'UPDATE',
      patch: { name: 'after' },
      inversePatch: { name: 'before' }
    });
    const harness = createHarness({
      changes: [insert, otherInsert, update],
      mergeChanges: async (_actions, _branchId, sourceChanges) => ({
        results: (sourceChanges ?? []).map(change => ({
          localId: change.id,
          status: 'applied' as const,
          remoteId: change.id + 100
        }))
      })
    });

    const result = await pushRepository(harness.vm, 'public', 'User', {
      batchSize: 1,
      includeRelated: false
    });

    expect(result).toMatchObject({ success: true, pushed: 2, failed: 0, compacted: 1, originalCount: 3 });
    expect(harness.mergeChanges.mock.calls.map(([actions]) => actionCount(actions))).toEqual([1, 1]);
    expect(harness.mergeChanges.mock.calls.map(([, branchId]) => branchId)).toEqual(['main', 'main']);
    expect(harness.mergeChanges.mock.calls.map(([actions]) => actionKeys(actions))).toEqual([
      [getAiaoRxChangeKey(insert)],
      [getAiaoRxChangeKey(otherInsert)]
    ]);
    expect(
      harness.mergeChanges.mock.calls.map(([, , sourceChanges]) => sourceChanges?.map(change => change.id))
    ).toEqual([[1, 3], [2]]);
    expect(insert.remoteId).toBe(101);
    expect(update.remoteId).toBe(103);
    expect(otherInsert.remoteId).toBe(102);
    expect(harness.saveMany.mock.calls.flatMap(([changes]) => changes)).toEqual([insert, update, otherInsert]);
    expect(harness.currentSync.lastPushedChangeId).toBe(3);
  });

  it('首个失败停止后续批次：已经推上去的记下回执，水位线不动，下一轮只推剩下的', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const changes = [5, 6, 7, 8, 9].map(id => createChange({ id }));
    const batchError = new Error('second batch failed');
    let batchIndex = 0;
    const harness = createHarness({
      changes,
      currentWatermark: 4,
      mergeChanges: async (_actions, _branchId, sourceChanges) => {
        batchIndex++;
        if (batchIndex === 2) throw batchError;
        return {
          results: (sourceChanges ?? []).map(change => ({
            localId: change.id,
            status: 'applied' as const,
            remoteId: change.id + 100
          }))
        };
      }
    });

    const thrown = await pushRepository(harness.vm, 'public', 'User', {
      batchSize: 2,
      includeRelated: false
    }).catch((error: unknown) => error);

    // 首批 2 条已经落到远端且不会回滚，进度随 AiaoRxPartialSyncError 一起交出去
    expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
    const partial = thrown as AiaoRxPartialSyncError<PushRepositoryResult>;
    expect(partial.cause).toBe(batchError);
    expect(partial.result).toMatchObject({
      success: false,
      error: batchError,
      pushed: 2,
      failed: 3,
      compacted: 0,
      originalCount: 5
    });
    expect(harness.mergeChanges.mock.calls.map(([actions]) => actionCount(actions))).toEqual([2, 2]);
    expect(changes.map(change => change.remoteId)).toEqual([105, 106, null, null, null]);
    expect(harness.transaction).toHaveBeenCalledTimes(1);
    expect(harness.currentSync.lastPushedChangeId).toBe(4);
    expect(harness.syncUpdate).not.toHaveBeenCalled();

    const retried = await pushRepository(harness.vm, 'public', 'User', { batchSize: 2, includeRelated: false });
    expect(retried).toMatchObject({ success: true, pushed: 3, failed: 0, originalCount: 3 });
    expect(changes.map(change => change.remoteId)).toEqual([105, 106, 107, 108, 109]);
    expect(harness.currentSync.lastPushedChangeId).toBe(9);
  });

  // 变更编号只配规划时的客户端编号。本地库重新连过，两者都换了：剩下的批次再发，就占了新库还没写出来的变更编号
  it('推送途中客户端编号换了：剩下的批次不再发，回执与水位不落', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createHarness({
      changes: [5, 6].map(id => createChange({ id })),
      currentWatermark: 4,
      mergeChanges: async (_actions, _branchId, sourceChanges) => {
        harness.vm.rx.context.clientId = 'renewed-client';
        return defaultMergeResult(sourceChanges);
      }
    });

    const thrown = await pushRepository(harness.vm, 'public', 'User', { batchSize: 1, includeRelated: false }).catch(
      (error: unknown) => error
    );

    expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
    expect((thrown as AiaoRxPartialSyncError<PushRepositoryResult>).result).toMatchObject({ pushed: 1, failed: 1 });
    expect((thrown as AiaoRxPartialSyncError<PushRepositoryResult>).message).toMatch(/client id changed/);
    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
    expect(harness.transaction).not.toHaveBeenCalled();
    expect(harness.currentSync.lastPushedChangeId).toBe(4);
  });

  it('读待推变更期间客户端编号换了：一批都不发', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createHarness({ changes: [createChange({ id: 5 })], currentWatermark: 4 });
    const localRepositories = await harness.vm.getLocalRepositories();
    vi.mocked(harness.vm.getLocalRepositories).mockImplementation(async () => {
      harness.vm.rx.context.clientId = 'renewed-client';
      return localRepositories;
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow(
      /client id changed/
    );

    expect(harness.mergeChanges).not.toHaveBeenCalled();
    expect(harness.currentSync.lastPushedChangeId).toBe(4);
  });
});

// RXD-030 残留：push 侧的级联调度契约。
//
// 1. 级联节点直接调 `pushSingleRepository`，从不校验该仓自己的 `syncType` ——
//    `remote`（只读）/ `local`（只在本地）/ `none` 的关联仓照样被推去远端。
//    `local` 那一支正是 `needsPush` 文档里写明的「私有本地数据对外泄露」。
// 2. 关联仓失败时只留在 `relatedResults` 里，目标仓成功就整体 resolve，
//    调用方没有任何结构化入口能拿到「这次级联里谁失败了、为什么」。
describe('pushRepository 级联调度契约（RXD-030）', () => {
  it('级联关联仓 syncType=remote 时按策略跳过，不去查它的待推变更', async () => {
    const harness = createHarness({ entities: [User, PushRemoteOnlyChild] });
    const childSync = createSyncRecord('PushRemoteOnlyChild', 'main', null);
    harness.syncRecords.set(childSync.id, childSync);

    const result = await pushRepository(harness.vm, 'public', 'User');

    // 第一次查的是本地最后一条变更的编号，不分仓库
    const [latest, ...pending] = harness.changeFind.mock.calls.map(call => ruleValue(call[0].where, 'entity'));
    expect(latest).toBeUndefined();
    expect(pending).toEqual([['User']]);
    expect(result.relatedResults?.[0]).toMatchObject({
      repository: { namespace: 'public', entity: 'PushRemoteOnlyChild' },
      success: true,
      skipped: "syncType is 'remote' (read-only)"
    });
    expect(result.failures).toEqual([]);
  });

  it('级联关联仓失败时，目标结果必须结构化聚合失败清单', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const postChange = createChange({ id: 1, entity: 'Post' });
    const pushError = new Error('post push failed');
    const harness = createHarness({
      changes: [postChange],
      entities: [User, Post],
      mergeChanges: async (actions, _branchId, sourceChanges) => {
        if ([...actions.inserts.keys()].some(key => key.startsWith('public:Post:'))) throw pushError;
        return {
          results: (sourceChanges ?? []).map(change => ({
            localId: change.id,
            status: 'applied' as const,
            remoteId: change.id + 100
          }))
        };
      }
    });
    const postSync = createSyncRecord('Post', 'main', null);
    harness.syncRecords.set(postSync.id, postSync);

    const result = await pushRepository(harness.vm, 'public', 'User');

    // 目标仓自己推成功了，所以仍然 resolve；但失败不能只藏在 relatedResults 里
    expect(result.success).toBe(true);
    expect(result.failures).toEqual([{ repository: { namespace: 'public', entity: 'Post' }, error: pushError }]);
  });

  it('单仓成功时 failures 是空数组而不是缺字段', async () => {
    const harness = createHarness();

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(result.failures).toEqual([]);
  });
});

/**
 * RXD-060：级联推送的提交顺序必须按 action 类型分流。
 *
 * 同一个仓库图，INSERT 和 DELETE 需要的顺序正好相反：
 *
 * - INSERT 必须**父先**：`Post.authorId → User.id`，先提交 Post 会引用一个还不存在的 User 行，FK 失败。
 * - DELETE 必须**子先**：先删 User 会留下仍在引用它的 Post 行，同样 FK 失败。
 *
 * 原实现固定走 `topologicalSortForPush`（子→父）—— 对 DELETE 恰好对，对 INSERT 恰好错。
 * 一遍扫完所有仓库不可能同时满足两个方向，所以必须分两个相位。
 *
 * `Post` 的 `author` 是 MANY_TO_ONE → `User`，因此 User 是父、Post 是子。
 */
/** 把每次 mergeChanges 的动作摊平成 `实体:动作` 序列，跨调用保持先后。 */
const mergeTrace = (mergeChanges: ReturnType<typeof createHarness>['mergeChanges']): string[] =>
  mergeChanges.mock.calls.flatMap(([actions]) => {
    const kindOf = (kind: string, keys: Iterable<string>): string[] =>
      [...keys].map(key => `${key.split(':')[1]}:${kind}`);
    return [
      ...kindOf('DELETE', actions.deletes.keys()),
      ...kindOf('UPDATE', actions.updates.keys()),
      ...kindOf('INSERT', actions.inserts.keys())
    ];
  });

/**
 * `User`（父）+ `Post`（子）两仓级联夹具。
 *
 * 两个仓都要有 sync 记录，否则关联仓那次 `getOrCreateSyncRecord` 无处落脚。
 */
const createCascadeHarness = (changes: AiaoRxChange[], overrides?: Partial<Parameters<typeof createHarness>[0]>) => {
  const harness = createHarness({ changes, entities: [User, Post], ...overrides });
  const postSync = createSyncRecord('Post', 'main', null);
  harness.syncRecords.set(postSync.id, postSync);
  return harness;
};

describe('pushRepository 级联提交顺序按 action 类型分流（RXD-060）', () => {
  it('INSERT 必须父先子后（父行先落库，子行的外键才有得指）', async () => {
    const harness = createCascadeHarness([
      createChange({ id: 1, entity: 'User', type: 'INSERT' }),
      createChange({ id: 2, entity: 'Post', type: 'INSERT' })
    ]);

    await pushRepository(harness.vm, 'public', 'User');

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'Post:INSERT']);
  });

  it('DELETE 必须子先父后（子行先删掉，父行才没人引用）', async () => {
    const harness = createCascadeHarness([
      createChange({ id: 1, entity: 'User', type: 'DELETE' }),
      createChange({ id: 2, entity: 'Post', type: 'DELETE' })
    ]);

    await pushRepository(harness.vm, 'public', 'User');

    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:DELETE', 'User:DELETE']);
  });

  /**
   * 混合负载才是真正的判据：单看任一类都可能被「碰巧对的那个方向」蒙混过去。
   * 整批 DELETE 先走完（子→父），再整批 INSERT/UPDATE（父→子）。
   */
  it('INSERT 与 DELETE 混在一批时，两个相位各自按自己的方向走', async () => {
    const harness = createCascadeHarness([
      createChange({ id: 1, entity: 'User', type: 'INSERT' }),
      createChange({ id: 2, entity: 'Post', type: 'INSERT' }),
      createChange({ id: 3, entity: 'User', type: 'DELETE' }),
      createChange({ id: 4, entity: 'Post', type: 'DELETE' })
    ]);

    await pushRepository(harness.vm, 'public', 'User');

    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:DELETE', 'User:DELETE', 'User:INSERT', 'Post:INSERT']);
  });

  /** UPDATE 跟 INSERT 同相位：改后的行同样可能新引用一个刚建的父行。 */
  it('UPDATE 与 INSERT 同相位，一起走父先子后', async () => {
    const harness = createCascadeHarness([
      createChange({ id: 1, entity: 'Post', type: 'UPDATE' }),
      createChange({ id: 2, entity: 'User', type: 'INSERT' })
    ]);

    await pushRepository(harness.vm, 'public', 'User');

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'Post:UPDATE']);
  });

  /** SQLite 的表达式树深度有上限：每个仓库一组「或」，仓库一多这条查询就发不出去 */
  it('几个仓库一条查询读出：条件不按仓库嵌套，各仓库只挑自己水位线之后的', async () => {
    const harness = createCascadeHarness(
      [
        createChange({ id: 1, entity: 'User' }),
        createChange({ id: 3, entity: 'User' }),
        createChange({ id: 4, entity: 'Post' }),
        createChange({ id: 6, entity: 'Post' })
      ],
      { currentWatermark: 1 }
    );
    harness.syncRecords.get('public:Post:main')!.lastPushedChangeId = 5;

    await pushRepository(harness.vm, 'public', 'User');

    const combined = harness.changeFind.mock.calls
      .map(([findOptions]) => findOptions.where!)
      .find(where => where.rules.some(rule => 'operator' in rule && rule.operator === '<='));
    expect(combined?.rules.filter(rule => 'rules' in rule)).toEqual([]);
    expect(
      harness.mergeChanges.mock.calls.flatMap(([, , sourceChanges]) => sourceChanges!.map(({ id }) => id))
    ).toEqual([3, 6]);
  });

  it('读完一个仓库的分支之后切走：各仓库只推自己查的那条分支', async () => {
    const harness = createCascadeHarness(
      ['work', 'side'].flatMap((branchId, index) => [
        createChange({ id: index * 2 + 1, entity: 'User', branchId }),
        createChange({ id: index * 2 + 2, entity: 'Post', branchId })
      ]),
      { currentBranchId: 'work', branchParents: { work: null, side: null } }
    );
    for (const [entity, branchId] of [
      ['User', 'side'],
      ['Post', 'work'],
      ['Post', 'side']
    ]) {
      const record = createSyncRecord(entity, branchId, null);
      harness.syncRecords.set(record.id, record);
    }
    // 先读下级 Post，再读上级 User
    vi.mocked(harness.vm.getCurrentBranch)
      .mockResolvedValueOnce(createBranch('work', null))
      .mockResolvedValue(createBranch('side', null));

    await pushRepository(harness.vm, 'public', 'User');

    expect(
      harness.mergeChanges.mock.calls.flatMap(([, , sourceChanges]) =>
        sourceChanges!.map(({ entity, branchId }) => `${entity} ${branchId}`)
      )
    ).toEqual(['User side', 'Post work']);
  });

  /** 计数是跨相位聚合的，不能因为分两趟推就把同一批变更算两遍。 */
  it('分相位不改变每个仓库的推送计数', async () => {
    const harness = createCascadeHarness([
      createChange({ id: 1, entity: 'User', type: 'INSERT' }),
      createChange({ id: 3, entity: 'User', type: 'DELETE' }),
      createChange({ id: 2, entity: 'Post', type: 'INSERT' }),
      createChange({ id: 4, entity: 'Post', type: 'DELETE' })
    ]);

    const result = await pushRepository(harness.vm, 'public', 'User');

    expect(result).toMatchObject({
      repository: { namespace: 'public', entity: 'User' },
      originalCount: 2,
      pushed: 2,
      failed: 0,
      compacted: 0
    });
    expect(result.relatedResults?.[0]).toMatchObject({
      repository: { namespace: 'public', entity: 'Post' },
      originalCount: 2,
      pushed: 2,
      failed: 0,
      compacted: 0
    });
  });
});

/**
 * 级联的**依赖闸门**必须跟着相位翻转，不能两个相位都问 `dependsOn`。
 *
 * 顺序对了不代表闸门对。DELETE 相位是子→父，「谁排在我前面」就是 `requiredBy`；
 * INSERT/UPDATE 相位是父→子，才轮到 `dependsOn`。原实现两个相位都问 `dependsOn`，
 * 于是子仓删除失败时父仓照删不误 —— 远端要么当场违反外键约束，要么留下一批
 * 指向已删父行的孤儿，而结果里父仓还报 `success: true`。
 *
 * `Post.author` 是 MANY_TO_ONE → `User`：User 是父（`requiredBy: [Post]`），
 * Post 是子（`dependsOn: [User]`）。
 */
describe('pushRepository 级联依赖闸门按相位翻转', () => {
  /** DELETE 相位里子仓推失败，父仓的删除必须一条都不发。 */
  it('DELETE 相位子仓失败时挡下父仓的删除', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deleteError = new Error('post delete failed');
    const harness = createCascadeHarness(
      [
        createChange({ id: 1, entity: 'User', type: 'DELETE' }),
        createChange({ id: 2, entity: 'Post', type: 'DELETE' })
      ],
      {
        mergeChanges: async (actions, _branchId, sourceChanges) => {
          if ([...actions.deletes.keys()].some(key => key.startsWith('public:Post:'))) throw deleteError;
          return {
            results: (sourceChanges ?? []).map(change => ({
              localId: change.id,
              status: 'applied' as const,
              remoteId: change.id + 100
            }))
          };
        }
      }
    );

    const thrown = await pushRepository(harness.vm, 'public', 'User').then(
      () => {
        throw new Error('expected pushRepository to reject');
      },
      (error: unknown) => error as AiaoRxDependencyFailedError
    );

    expect(thrown).toBeInstanceOf(AiaoRxDependencyFailedError);
    expect(thrown.dependency).toEqual({ namespace: 'public', entity: 'Post' });
    expect(thrown.cause).toBe(deleteError);
    // 关键断言：User 的 DELETE 一条都没发出去
    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:DELETE']);
  });

  /** 被连带挡下的仓库照样报出它有几条没推；没有待推变更的不算失败，也不往后传。 */
  it('子仓删除失败时，被挡下的父仓计入自己的条数，没有变更的仓库不受影响', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mergeChanges: MergeChanges = async () => {
      throw new Error('post delete failed');
    };
    const blocked = createCascadeHarness(
      [
        createChange({ id: 1, entity: 'User', type: 'DELETE' }),
        createChange({ id: 2, entity: 'Post', type: 'DELETE' })
      ],
      { mergeChanges }
    );
    const idle = createCascadeHarness([createChange({ id: 1, entity: 'Post', type: 'DELETE' })], { mergeChanges });

    const outline = async ({ vm }: typeof blocked) => {
      const results = await pushRepositories(vm, [{ namespace: 'public', entity: 'User' }], undefined, []);
      return results.map(result => [result.repository.entity, result.success, result.failed, result.originalCount]);
    };

    expect(await outline(blocked)).toEqual([
      ['User', false, 1, 1],
      ['Post', false, 1, 1]
    ]);
    expect(await outline(idle)).toEqual([
      ['User', true, 0, 0],
      ['Post', false, 1, 1]
    ]);
  });

  /** 闸门只在该挡的时候挡：子仓删除成功时，父仓照常删。 */
  it('DELETE 相位子仓成功时父仓照常删（守卫：闸门不能一刀切）', async () => {
    const harness = createCascadeHarness([
      createChange({ id: 1, entity: 'User', type: 'DELETE' }),
      createChange({ id: 2, entity: 'Post', type: 'DELETE' })
    ]);

    const result = await pushRepository(harness.vm, 'public', 'User');

    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:DELETE', 'User:DELETE']);
    expect(result.success).toBe(true);
  });

  /**
   * 被阻断的节点如果在**前一个相位**已经推了东西，这段进度必须如实交出去。
   *
   * 三级链 User ← Post ← PushComment：DELETE 相位（孙→父）三个仓全部推成功，
   * INSERT 相位（父→孙）走到 Post 时失败，PushComment 随即被 `dependsOn` 挡下。
   * 此时 PushComment 的 DELETE 早已发到远端。
   *
   * 此前这里无条件铺零进度，于是「远端确实收到了一条，结果里记作 0」，
   * 而水位线又因为本轮失败不会推进，调用方从计数上完全看不出发生过部分推送。
   */
  it('跨相位被阻断的节点保留已推送进度，不被抹成 0', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const insertError = new Error('post insert failed');
    const harness = createHarness({
      entities: [User, Post, PushComment],
      changes: [
        createChange({ id: 1, entity: 'User', type: 'INSERT' }),
        createChange({ id: 2, entity: 'Post', type: 'INSERT' }),
        createChange({ id: 3, entity: 'PushComment', type: 'INSERT' }),
        createChange({ id: 4, entity: 'PushComment', type: 'DELETE' })
      ],
      mergeChanges: async (actions, _branchId, sourceChanges) => {
        if ([...actions.inserts.keys()].some(key => key.startsWith('public:Post:'))) throw insertError;
        return {
          results: (sourceChanges ?? []).map(change => ({
            localId: change.id,
            status: 'applied' as const,
            remoteId: change.id + 100
          }))
        };
      }
    });
    for (const entity of ['Post', 'PushComment']) {
      const record = createSyncRecord(entity, 'main', null);
      harness.syncRecords.set(record.id, record);
    }

    // 目标仓 User 自己推成功，所以整体 resolve；被阻断的孙仓在 relatedResults 里
    const result = await pushRepository(harness.vm, 'public', 'User');

    expect(result.success).toBe(true);

    const blocked = result.relatedResults?.find(item => item.repository.entity === 'PushComment');
    expect(blocked).toMatchObject({
      success: false,
      skipped: 'dependency public:Post failed',
      // DELETE 相位那一条已经发到远端，剩下的 INSERT 因阻断没发出去
      pushed: 1,
      failed: 1,
      originalCount: 2,
      compacted: 0
    });
    expect(blocked?.error).toBeInstanceOf(AiaoRxDependencyFailedError);
  });
});

// 自己套自己、名字唯一：旧书架要等子书架离开才删，名字也要等它删掉才让得出来
@Entity({
  name: 'PushShelf',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'title', type: PropertyType.string, unique: true }],
  relations: [
    {
      ...{ name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'PushShelf', mappedProperty: 'children' },
      ...{ nullable: true, onDelete: OnDeleteAction.CASCADE }
    }
  ]
})
class PushShelf extends EntityBase {}

/** 排次序本身见 `push-write-order.spec.ts`，真库上的结果见 `rx-adapter-pglite` 的同名用例；这里看推送怎么照着它走 */
describe('照着排好的次序推送', () => {
  const ref = (entity: string, entityId: string) => ({ namespace: 'public', entity, entityId });
  const denied = { code: '42501', reason: 'denied' };
  const kept = (entity: string, entityId: string, dependsOn: object) => ({
    ...{ namespace: 'public', entity, entityId, code: '23503', reason: 'dependency', dependsOn }
  });

  const openHarness = (entities: EntityType[], changes: AiaoRxChange[], overrides: HarnessOptions = {}) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createHarness({ entities, changes, ...overrides });
    for (const EntityClass of entities) {
      const record = createSyncRecord(getEntityMetadata(EntityClass).name, 'main', null);
      harness.syncRecords.set(record.id, record);
    }
    return harness;
  };

  /** 文章换了作者，旧作者删掉 */
  const reassigned = (): AiaoRxChange[] => [
    createChange({
      ...{ id: 1, entity: 'Post', entityId: ENTITY_C, type: 'UPDATE' },
      ...{ patch: { authorId: ENTITY_B }, inversePatch: { authorId: ENTITY_A } }
    }),
    createChange({ id: 2, entity: 'User', entityId: ENTITY_A, type: 'DELETE', inversePatch: { id: ENTITY_A } })
  ];

  it('文章换了作者再删旧作者：旧作者最后删', async () => {
    const harness = openHarness([User, Post], reassigned());
    const result = await pushRepository(harness.vm, 'public', 'User');
    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:UPDATE', 'User:DELETE']);
    expect(result).toMatchObject({ success: true, pushed: 1, rejected: 0, failed: 0 });
  });

  it('换作者被拒：旧作者不发删除，两条都算被拒，一起上报', async () => {
    const harness = openHarness([User, Post], reassigned(), { mergeChanges: mergeWithRejections([1]) });
    const result = await pushRepository(harness.vm, 'public', 'User');
    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:UPDATE']);
    expect(result).toMatchObject({ success: true, pushed: 0, rejected: 1, failed: 0 });
    expect(harness.reportRejections.mock.calls[0][0]).toMatchObject([
      kept('User', ENTITY_A, ref('Post', ENTITY_C)),
      { ...ref('Post', ENTITY_C), ...denied }
    ]);
  });

  it('换作者被拒是因为文章在远端已经没有了：旧作者照删', async () => {
    const harness = openHarness([User, Post], reassigned(), {
      mergeChanges: mergeWithRejections([1], { code: 'RX001', reason: 'gone' })
    });
    await pushRepository(harness.vm, 'public', 'User');
    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:UPDATE', 'User:DELETE']);
  });

  it('只推一张自己套自己的表：里层没挪走，它离开的几个上级一起留下', async () => {
    const [outer, middle, inner] = [ENTITY_A, ENTITY_B, ENTITY_C];
    const changes = [
      createChange({
        ...{ id: 1, entity: 'PushShelf', entityId: inner, type: 'UPDATE' },
        ...{ patch: { parentId: null }, inversePatch: { parentId: middle } }
      }),
      createChange({
        ...{ id: 2, entity: 'PushShelf', entityId: middle, type: 'DELETE' },
        inversePatch: { id: middle, parentId: outer }
      }),
      createChange({ id: 3, entity: 'PushShelf', entityId: outer, type: 'DELETE', inversePatch: { id: outer } })
    ];
    const harness = openHarness([PushShelf], changes, { mergeChanges: mergeWithRejections([1]) });
    const result = await pushRepository(harness.vm, 'public', 'PushShelf', { includeRelated: false });
    expect(mergeTrace(harness.mergeChanges)).toEqual(['PushShelf:UPDATE']);
    expect(result).toMatchObject({ success: true, pushed: 0, rejected: 3, failed: 0 });
    expect(harness.reportRejections.mock.calls[0][0]).toMatchObject([
      { ...ref('PushShelf', inner), ...denied },
      kept('PushShelf', middle, ref('PushShelf', inner)),
      kept('PushShelf', outer, ref('PushShelf', middle))
    ]);
  });

  it('挪动那一步推失败：等着它的删除不发，已经推完、没有删除的上级照常落库', async () => {
    const failure = new Error('comment push failed');
    const changes = [
      createChange({ id: 1, entity: 'User', entityId: ENTITY_A }),
      createChange({
        ...{ id: 2, entity: 'PushComment', entityId: ENTITY_C, type: 'UPDATE' },
        ...{ patch: { postId: ENTITY_A }, inversePatch: { postId: ENTITY_B } }
      }),
      createChange({ id: 3, entity: 'Post', entityId: ENTITY_B, type: 'DELETE', inversePatch: { id: ENTITY_B } })
    ];
    const harness = openHarness([User, Post, PushComment], changes, {
      mergeChanges: async (actions, _branchId, sourceChanges) => {
        if (actionKeys(actions).some(key => key.startsWith('public:PushComment:'))) throw failure;
        return defaultMergeResult(sourceChanges);
      }
    });
    const result = await pushRepository(harness.vm, 'public', 'User');
    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'PushComment:UPDATE']);
    expect(result).toMatchObject({ success: true, pushed: 1 });
    expect(harness.syncRecords.get('public:User:main')?.lastPushedChangeId).toBe(1);
    expect(harness.syncRecords.get('public:Post:main')?.lastPushedChangeId).toBeNull();
    const post = result.relatedResults?.find(({ repository }) => repository.entity === 'Post');
    expect(post).toMatchObject({ success: false, skipped: 'dependency public:PushComment failed', failed: 1 });
  });

  it('准备阶段查不出一张表的变更：它以零进度失败，等它先删的上级也不推', async () => {
    const harness = openHarness([User, Post], reassigned());
    const read = harness.syncFind.getMockImplementation()!;
    harness.syncFind.mockImplementation(async findOptions => {
      // 适配器抛的不一定是 Error
      if (ruleValue(findOptions.where, 'id') === 'public:Post:main') throw 'storage is gone';
      return read(findOptions);
    });
    const thrown = await pushRepository(harness.vm, 'public', 'User').catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(AiaoRxDependencyFailedError);
    expect((thrown as AiaoRxDependencyFailedError).cause).toEqual(new Error('storage is gone'));
    expect(harness.mergeChanges).not.toHaveBeenCalled();
  });

  describe('远端报唯一冲突', () => {
    const [old, child, fresh] = [ENTITY_A, ENTITY_B, ENTITY_C];
    /** 子书架挪走，旧书架删掉，又建一个同名的 */
    const replaced = (title: string): AiaoRxChange[] => [
      createChange({
        ...{ id: 1, entity: 'PushShelf', entityId: child, type: 'UPDATE' },
        ...{ patch: { parentId: null }, inversePatch: { parentId: old } }
      }),
      createChange({
        ...{ id: 2, entity: 'PushShelf', entityId: old, type: 'DELETE' },
        inversePatch: { id: old, title: '历史' }
      }),
      createChange({ id: 3, entity: 'PushShelf', entityId: fresh, patch: { id: fresh, title } })
    ];
    /** 挪动被拒；新建撞上唯一约束，或别的错误 */
    const conflicting =
      (code: string): MergeChanges =>
      async (actions, branchId, sourceChanges) => {
        if (actions.inserts.size > 0) throw Object.assign(new Error('remote says no'), { code });
        return mergeWithRejections([1])(actions, branchId, sourceChanges);
      };
    const failureOf = async (title: string, code: string): Promise<Error> => {
      const harness = openHarness([PushShelf], replaced(title), { mergeChanges: conflicting(code) });
      const options = { includeRelated: false };
      const thrown = await pushRepository(harness.vm, 'public', 'PushShelf', options).catch((error: unknown) => error);
      return thrown as Error;
    };

    it('要的名字被没删成的旧书架占着：写明是哪两行、哪个字段、怎么走出来', async () => {
      const error = await failureOf('历史', '23505');
      for (const part of [old, fresh, 'title', 'Nothing was lost locally', 'push again', 'remote says no']) {
        expect(error.message).toContain(part);
      }
      expect(error).toMatchObject({ code: '23505', cause: { code: '23505' } });
    });

    it.each([
      ['名字对不上', '别的名字', '23505'],
      ['不是唯一冲突', '历史', '40001']
    ])('说不准是不是被它占着就不点名，原样抛出：%s', async (_reason, title, code) => {
      expect(await failureOf(title, code)).toMatchObject({ message: 'remote says no', code });
    });
  });
});

// RXD-029：同 pull 一侧，`enabled` 此前对推送同样毫无约束力
describe('pushRepository 尊重 AiaoRxSync.enabled（RXD-029）', () => {
  it('enabled = false 时拒绝推送，且不碰远端', async () => {
    const harness = createHarness({ changes: [createChange({ id: 1 })] });
    harness.currentSync.enabled = false;

    await expect(pushRepository(harness.vm, 'public', 'User')).rejects.toThrow(/sync is disabled/);

    expect(harness.mergeChanges).not.toHaveBeenCalled();
  });

  it('enabled = true 时照常推送（守卫：开关不能一刀切把所有仓库挡掉）', async () => {
    const harness = createHarness({ changes: [createChange({ id: 1 })] });

    const result = await pushRepository(harness.vm, 'public', 'User');

    expect(result.pushed).toBe(1);
    expect(harness.mergeChanges).toHaveBeenCalled();
  });
});

/**
 * `pushRepository` 的失败契约只有一条：抛。
 *
 * 此前级联路径抛错、单仓路径 resolve 出 `success: false`，两种形状并存。
 * `bulkSync.syncSingleRepository` 只看「有没有抛」来判定成败，于是单仓路径的失败
 * 被记成 `success: true`，`BulkSyncResult.failed` 恒为 0 —— 推送失败在聚合层完全消失。
 */
describe('pushRepository 失败一律抛出', () => {
  it('远端整批失败时抛出原始错误，而不是 resolve 出 success:false', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const remoteError = new Error('remote offline');
    const harness = createHarness({
      changes: [createChange({ id: 9 })],
      currentWatermark: 4,
      mergeChanges: async () => {
        throw remoteError;
      }
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toBe(remoteError);
    // 一条都没发到远端，包一层 AiaoRxPartialSyncError 只会让调用方多剥一层
    expect(harness.currentSync.lastPushedChangeId).toBe(4);
  });

  it('部分批次已发到远端时，抛出的错误带上已推送进度', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const remoteError = new Error('remote offline');
    let batches = 0;
    const harness = createHarness({
      changes: [createChange({ id: 1, entityId: 'e1' as UUID }), createChange({ id: 2, entityId: 'e2' as UUID })],
      mergeChanges: async () => {
        batches++;
        if (batches === 2) throw remoteError;
        return { results: [{ localId: 1, status: 'applied' as const, remoteId: 101 }] };
      }
    });

    const thrown = await pushRepository(harness.vm, 'public', 'User', {
      includeRelated: false,
      batchSize: 1
    }).catch((error: unknown) => error);

    // 第一批已经落到远端且不会回滚，这正是 AiaoRxPartialSyncError 的语义
    expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
    const partial = thrown as AiaoRxPartialSyncError<PushRepositoryResult>;
    expect(partial.cause).toBe(remoteError);
    expect(partial.result).toMatchObject({ pushed: 1, failed: 1, originalCount: 2, success: false });
    // 水位线不动：没推上去的那条下轮还要重发
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
  });

  it('推送成功时照常 resolve（守卫：不能改成一律抛）', async () => {
    const harness = createHarness({ changes: [createChange({ id: 7 })] });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).resolves.toMatchObject({
      success: true,
      pushed: 1,
      failed: 0
    });
  });
});

/**
 * 在飞区间认领：`pushRepository` 在往远端发之前就把本轮的最大变更 id 登记下来，
 * 结束（无论成败）时撤销登记。
 *
 * 缺了它，一次落在远端往返窗口里的 undo 会撤掉一条远端已经收下的变更，而撤销本身
 * 只是给原行盖 `revertChangeId`、不产生新行，出站队列又把盖过章的行排除掉 ——
 * 于是那次回滚永远发不出去，本地与远端永久分叉。详见 {@link PushInFlightRegistry}。
 */
describe('pushRepository 的在飞认领', () => {
  it('远端往返期间认领可见，往返结束后释放', async () => {
    let releaseRemote: (() => void) | undefined;
    const remoteArrived = new Promise<void>(resolve => {
      releaseRemote = resolve;
    });
    let arrived: (() => void) | undefined;
    const enteredRemote = new Promise<void>(resolve => {
      arrived = resolve;
    });

    const harness = createHarness({
      changes: [createChange({ id: 11 }), createChange({ id: 12 })],
      mergeChanges: async (_actions, _branchId, sourceChanges) => {
        arrived?.();
        await remoteArrived;
        return {
          results: (sourceChanges ?? []).map(change => ({
            localId: change.id,
            status: 'applied' as const,
            remoteId: change.id + 100
          }))
        };
      }
    });

    const pushed = pushRepository(harness.vm, 'public', 'User', { includeRelated: false });
    await enteredRemote;

    // 挂在远端调用里：这一刻正是 undo 会读到的状态
    expect([...harness.pushInFlight.snapshot()]).toEqual([['public:User', 12]]);

    releaseRemote?.();
    await pushed;

    expect([...harness.pushInFlight.snapshot()]).toEqual([]);
  });

  /**
   * 反方向的窗口：undo 的写事务先过了认领复核（那时还没认领），提交发生在本轮选出待推之后、认领之前。
   * 认领之后按同一口径复查一遍，复查排在那笔事务之后，读得到撤销标记，被撤销的就不再发往远端。
   */
  it('选出之后才被撤销的变更：认领之后的复查剔除它，不推', async () => {
    const reverted = createChange({ id: 11 });
    const kept = createChange({ id: 12 });
    const harness = createHarness({ changes: [reverted, kept] });
    const select = harness.changeFind.getMockImplementation()!;
    harness.changeFind.mockImplementationOnce(async findOptions => {
      const selected = await select(findOptions);
      reverted.revertChangeId = 99;
      return selected;
    });

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const sent = harness.mergeChanges.mock.calls.flatMap(([, , sourceChanges]) => (sourceChanges ?? []).map(c => c.id));
    expect(sent).toEqual([12]);
    expect(result).toMatchObject({ success: true, pushed: 1, originalCount: 1 });
  });

  it('选出的全部被撤销：不发远端，也不推进水位线', async () => {
    const reverted = createChange({ id: 11 });
    const harness = createHarness({ changes: [reverted] });
    const select = harness.changeFind.getMockImplementation()!;
    harness.changeFind.mockImplementationOnce(async findOptions => {
      const selected = await select(findOptions);
      reverted.revertChangeId = 99;
      return selected;
    });

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.mergeChanges).not.toHaveBeenCalled();
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
    expect(result).toMatchObject({ pushed: 0, originalCount: 0 });
  });

  it('复查发生在认领之后：复查那一刻认领已经可见', async () => {
    const harness = createHarness({ changes: [createChange({ id: 11 })] });
    const claimsAtEachQuery: Array<Array<[string, number]>> = [];
    const select = harness.changeFind.getMockImplementation()!;
    harness.changeFind.mockImplementation(async findOptions => {
      claimsAtEachQuery.push([...harness.pushInFlight.snapshot()]);
      return await select(findOptions);
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(claimsAtEachQuery.slice(0, 2)).toEqual([[], [['public:User', 11]]]);
  });

  describe('几张表一起推', () => {
    /** 每次按表查待推变更时，已经认领到哪儿 */
    const claimsAtReads = (harness: ReturnType<typeof createHarness>): Array<Record<string, number>> => {
      const seen: Array<Record<string, number>> = [];
      const select = harness.changeFind.getMockImplementation()!;
      harness.changeFind.mockImplementation(async findOptions => {
        if (ruleValue(findOptions.where, 'entity') !== undefined) {
          seen.push(Object.fromEntries(harness.pushInFlight.snapshot()));
        }
        return await select(findOptions);
      });
      return seen;
    };

    it('读第一张表之前全部认领到同一个变更号；读完只留各自要发的那一批', async () => {
      const atRemote: Array<Record<string, number>> = [];
      const harness = createCascadeHarness(
        [
          createChange({ id: 1, entity: 'User' }),
          createChange({ id: 2, entity: 'Post' }),
          // 撤销掉的不发，它的编号仍在认领之内：读的途中重做它，会在后读的表里冒出来
          Object.assign(createChange({ id: 5, entity: 'User' }), { revertChangeId: 6 })
        ],
        {
          mergeChanges: async (_actions, _branchId, sourceChanges) => {
            atRemote.push(Object.fromEntries(harness.pushInFlight.snapshot()));
            return defaultMergeResult(sourceChanges);
          }
        }
      );
      const atReads = claimsAtReads(harness);

      await pushRepository(harness.vm, 'public', 'User');

      expect(atReads[0]).toEqual({ 'public:User': 5, 'public:Post': 5 });
      expect(atRemote[0]).toEqual({ 'public:User': 1, 'public:Post': 2 });
      expect([...harness.pushInFlight.snapshot()]).toEqual([]);
    });

    it('没有推送资格的关联仓不认领：推送不拦它的撤销', async () => {
      const harness = createCascadeHarness([createChange({ id: 1, entity: 'User' })]);
      harness.syncRecords.get('public:Post:main')!.enabled = false;
      const atReads = claimsAtReads(harness);

      await pushRepository(harness.vm, 'public', 'User');

      expect(atReads[0]).toEqual({ 'public:User': 1 });
    });

    it('读到一半出错，认领照样放开', async () => {
      const harness = createCascadeHarness([createChange({ id: 1, entity: 'User' })]);
      harness.changeFind.mockImplementation(async findOptions => {
        if (ruleValue(findOptions.where, 'entity') === undefined) return [createChange({ id: 1 })];
        throw new Error('read failed');
      });

      await expect(pushRepository(harness.vm, 'public', 'User')).rejects.toThrow('read failed');

      expect([...harness.pushInFlight.snapshot()]).toEqual([]);
    });
  });

  it('远端抛错时同样释放认领', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createHarness({
      changes: [createChange({ id: 9 })],
      mergeChanges: async () => {
        throw new Error('remote offline');
      }
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow(
      'remote offline'
    );

    // 认领泄漏比不认领更糟：这个仓储的 undo 会被永久冻住
    expect([...harness.pushInFlight.snapshot()]).toEqual([]);
  });

  it('没有待推送变更时不认领', async () => {
    const harness = createHarness({ currentWatermark: 41 });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect([...harness.pushInFlight.snapshot()]).toEqual([]);
    expect(harness.mergeChanges).not.toHaveBeenCalled();
  });

  it('整批被本地压缩抵消时不认领：没有任何东西真的在飞', async () => {
    const entityId = '00000000-0000-0000-0000-000000000001' as UUID;
    const harness = createHarness({
      changes: [
        createChange({ id: 1, entityId, patch: { name: 'temporary' } }),
        createChange({ id: 2, entityId, type: 'DELETE', patch: null, inversePatch: null })
      ]
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.mergeChanges).not.toHaveBeenCalled();
    expect([...harness.pushInFlight.snapshot()]).toEqual([]);
  });
});

const ENTITY_A = '00000000-0000-0000-0000-00000000000a' as UUID;
const ENTITY_B = '00000000-0000-0000-0000-00000000000b' as UUID;
const ENTITY_C = '00000000-0000-0000-0000-00000000000c' as UUID;

/**
 * 部分被拒（US-218 AC#8～10，data-model §7）：applied 与被拒在同一本地事务里落库，
 * 水位线越过两者；被拒是终态，下一轮不再重发。
 */
describe('pushRepository 的被拒标记', () => {
  /** A 新建 applied；B 两次修改都被拒 */
  function partialRejection(options: Partial<HarnessOptions> = {}) {
    const changes = [
      createChange({ id: 1, entityId: ENTITY_A }),
      createChange({ id: 2, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'b1' } }),
      createChange({ id: 3, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'b2' } })
    ];
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([2, 3]),
      findByIds: () => of([{ id: ENTITY_B, name: 'remote-b' }]),
      ...options
    });
    return { harness, changes };
  }

  it('applied 写 remoteId，被拒实体的全部源变更写 rejectedAt / rejection，水位线越过两者', async () => {
    const { harness, changes } = partialRejection();

    const result = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const [applied, firstRejected, secondRejected] = changes;
    expect(applied.remoteId).toBe(101);
    expect(applied.rejectedAt).toBeNull();
    for (const change of [firstRejected, secondRejected]) {
      expect(change.remoteId).toBeNull();
      expect(change.rejectedAt).toBeInstanceOf(Date);
      expect(change.rejection).toEqual({
        code: '42501',
        reason: 'denied',
        message: 'new row violates row-level security policy',
        entity: { namespace: 'public', entity: 'User', entityId: ENTITY_B }
      });
    }
    // 三条一并落库，且与水位线同一个事务；另一个只读，看远端的唯一值本机被谁占着
    const calls: readonly (readonly unknown[])[] = harness.transaction.mock.calls;
    expect(calls.map(([, isLogged]) => isLogged)).toEqual([false, undefined]);
    expect(harness.saveMany.mock.calls.flatMap(([saved]) => saved.map(change => change.id)).sort()).toEqual([1, 2, 3]);
    expect(harness.currentSync.lastPushedChangeId).toBe(3);
    // pushed / rejected 与压缩后条目同口径：originalCount = pushed + failed + rejected + compacted
    expect(result).toMatchObject({ success: true, pushed: 1, rejected: 1, failed: 0, compacted: 1, originalCount: 3 });
  });

  it('被拒变更是终态：下一轮推送只发新变更', async () => {
    const { harness, changes } = partialRejection();
    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    changes.push(createChange({ id: 4, entityId: ENTITY_C }));
    harness.mergeChanges.mockImplementation(async (_actions, _branchId, sourceChanges) =>
      defaultMergeResult(sourceChanges)
    );
    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.mergeChanges).toHaveBeenCalledTimes(2);
    expect(harness.mergeChanges.mock.calls[1]?.[2]?.map(change => change.id)).toEqual([4]);
  });

  /**
   * 远端已经 applied、本地回执提交失败：回执与水位线照常整体回滚（下一轮原样重推，远端按 localId 幂等），
   * 但远端已生效的条数是事实，与「某批失败」那条路径一样随 AiaoRxPartialSyncError 交出去，不能记 0 抛裸错误。
   */
  describe('本地回执提交失败时的远端进度', () => {
    const commitError = new Error('disk full');
    const failingCommit = async (): Promise<AiaoRxChange[]> => {
      throw commitError;
    };

    it('单仓：抛 AiaoRxPartialSyncError，pushed 是远端已应用的条数，本地照常回滚', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const change = createChange({ id: 3 });
      const harness = createHarness({ changes: [change], saveChanges: failingCommit });

      const thrown = await pushRepository(harness.vm, 'public', 'User', { includeRelated: false }).catch(
        (error: unknown) => error
      );

      expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
      const partial = thrown as AiaoRxPartialSyncError<PushRepositoryResult>;
      expect(partial.cause).toBe(commitError);
      expect(partial.result).toMatchObject({ success: false, error: commitError, pushed: 1, rejected: 0 });
      expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
      expect(change.remoteId).toBeNull();
      expect(harness.currentSync.lastPushedChangeId).toBeNull();
    });

    it('级联：目标仓同样带着远端进度抛出', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const harness = createHarness({ changes: [createChange({ id: 3 })], saveChanges: failingCommit });

      const thrown = await pushRepository(harness.vm, 'public', 'User', { includeRelated: true }).catch(
        (error: unknown) => error
      );

      expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
      expect((thrown as AiaoRxPartialSyncError<PushRepositoryResult>).result).toMatchObject({
        success: false,
        pushed: 1
      });
    });

    it('仅推送的仓库同步：进度不丢，persistedProgress 为 true', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const harness = createHarness({ changes: [createChange({ id: 3 })], saveChanges: failingCommit });

      const thrown = await syncRepository(harness.vm, 'public', 'User', {
        direction: 'push',
        push: { includeRelated: false }
      }).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(AiaoRxPartialSyncError);
      const partial = thrown as AiaoRxPartialSyncError<SyncRepositoryResult>;
      expect(partial.cause).toBe(commitError);
      expect(partial.result).toMatchObject({ persistedProgress: true, pushResult: { pushed: 1, success: false } });
    });
  });

  it('本地提交事务失败：remoteId 与被拒标记都不留，水位线不动', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { harness, changes } = partialRejection({
      currentWatermark: null,
      saveChanges: async () => {
        throw new Error('disk full');
      }
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow();

    for (const change of changes) {
      expect(change.remoteId).toBeNull();
      expect(change.rejectedAt).toBeNull();
      expect(change.rejection).toBeNull();
    }
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
  });

  it('同一实体的源变更回执有的 applied 有的被拒 → 契约违反，整轮失败', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { harness, changes } = partialRejection({ mergeChanges: mergeWithRejections([2]) });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow();

    expect(harness.saveMany).not.toHaveBeenCalled();
    expect(changes.every(change => change.remoteId === null && change.rejectedAt === null)).toBe(true);
  });
});

/**
 * 被拒实体的本地对齐（US-218 AC#11，data-model §7）：事务外向远端取被拒实体的当前行，
 * 事务内关触发器写回——远端有行就覆盖成远端值，远端无行就移除；不产生 `AiaoRxChange`。
 */
describe('pushRepository 对齐被拒实体', () => {
  it('远端有行：被拒的修改按远端值覆盖、被拒的删除按远端值恢复，关触发器写入', async () => {
    const changes = [
      createChange({ id: 1, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'mine' } }),
      createChange({ id: 2, entityId: ENTITY_C, type: 'DELETE', patch: null })
    ];
    const remoteB = { id: ENTITY_B, name: 'theirs', email: 'b@example.com' };
    const remoteC = { id: ENTITY_C, name: 'kept', email: 'c@example.com' };
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([1, 2]),
      findByIds: () => of([remoteB, remoteC]),
      missingRows: [ENTITY_C]
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.findByIds).toHaveBeenCalledTimes(1);
    const [entityName, ids] = harness.findByIds.mock.calls[0] ?? [];
    expect(entityName).toBe('public:User');
    expect([...(ids ?? [])].sort()).toEqual([ENTITY_B, ENTITY_C]);

    expect(harness.localMergeChanges).toHaveBeenCalledTimes(1);
    const [actions, localChanges, disableTriggers] = harness.localMergeChanges.mock.calls[0] ?? [];
    expect(disableTriggers).toBe(true);
    // 退回的那一步也进日志，远端号是 0：不再推，切换分支时照它重放
    expect(localChanges).toEqual([
      expect.objectContaining({ entityId: ENTITY_C, type: 'INSERT', branchId: 'main', remoteId: 0 }),
      expect.objectContaining({
        entityId: ENTITY_B,
        type: 'UPDATE',
        branchId: 'main',
        remoteId: 0,
        patch: { name: 'theirs' }
      })
    ]);
    expect(actions?.updates.get(getAiaoRxChangeKey(changes[0]))).toEqual({ patch: remoteB, inversePatch: null });
    expect(actions?.inserts.get(getAiaoRxChangeKey(changes[1]))).toEqual({ patch: remoteC, inversePatch: null });
    expect(actions?.deletes.size).toBe(0);
  });

  it('被拒的删除在本地又用同一个 id 建回来了：覆盖成远端值，不再新建一行', async () => {
    const change = createChange({ id: 1, entityId: ENTITY_C, type: 'DELETE', patch: null });
    const remoteC = { id: ENTITY_C, name: 'kept' };
    const harness = createHarness({
      changes: [change],
      mergeChanges: mergeWithRejections([1]),
      findByIds: () => of([remoteC])
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const actions = harness.localMergeChanges.mock.calls[0]?.[0];
    expect(actions?.updates.get(getAiaoRxChangeKey(change))).toEqual({ patch: remoteC, inversePatch: null });
    expect(actions?.inserts.size).toBe(0);
  });

  it('远端无行：被拒的新建 / 修改在本地移除', async () => {
    const changes = [
      createChange({ id: 1, entityId: ENTITY_B }),
      createChange({ id: 2, entityId: ENTITY_C, type: 'UPDATE', patch: { name: 'gone' } })
    ];
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([1, 2]),
      findByIds: () => of([])
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const actions = harness.localMergeChanges.mock.calls[0]?.[0];
    expect([...(actions?.deletes.keys() ?? [])].sort()).toEqual(changes.map(getAiaoRxChangeKey).sort());
    expect(actions?.inserts.size).toBe(0);
    expect(actions?.updates.size).toBe(0);
  });

  // 拉取已经把远端的删除落到本地：再删一次，PGlite 会报错，回执存不下，之后每次推送都失败
  it('远端无行，本地也已经没有这一行：不再移除，回执照存', async () => {
    const changes = [
      createChange({ id: 1, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'gone' } }),
      createChange({ id: 2, entityId: ENTITY_C, type: 'UPDATE', patch: { name: 'here' } })
    ];
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([1, 2]),
      findByIds: () => of([]),
      missingRows: [ENTITY_B]
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.localMergeChanges).toHaveBeenCalledTimes(1);
    const actions = harness.localMergeChanges.mock.calls[0]?.[0];
    expect([...(actions?.deletes.keys() ?? [])]).toEqual([getAiaoRxChangeKey(changes[1])]);
    expect(changes.every(change => change.rejectedAt instanceof Date)).toBe(true);
    expect(harness.currentSync.lastPushedChangeId).toBe(2);
  });

  describe('同一批里子分支也写了这一行', () => {
    const changesOf = (first: AiaoRxChange['type']) => [
      createChange({ id: 1, entityId: ENTITY_B, type: first, patch: { id: ENTITY_B, name: 'main', age: 1 } }),
      createChange({ id: 2, entityId: ENTITY_B, branchId: 'feature', type: 'UPDATE', patch: { name: 'feature' } })
    ];
    const pushRejecting = async (
      localIds: readonly number[],
      { type = 'UPDATE', remote = [] }: { type?: AiaoRxChange['type']; remote?: Record<string, unknown>[] } = {}
    ) => {
      const changes = changesOf(type);
      const harness = createHarness({
        changes,
        currentBranchId: 'feature',
        branchParents: { feature: 'main', main: null },
        mergeChanges: mergeWithRejections(localIds),
        findByIds: () => of(remote)
      });
      await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });
      expect(changes.map(({ rejectedAt }) => rejectedAt instanceof Date)).toEqual(
        changes.map(({ id }) => localIds.includes(id))
      );
      return harness.localMergeChanges.mock.calls.map(([{ deletes, updates }, records]) => ({
        deleted: [...deletes.keys()],
        patches: [...updates.values()].map(({ patch }) => patch),
        recorded: records!.map(({ branchId, type }) => `${branchId} ${type}`)
      }));
    };

    it('`main` 那条被拒：子分支写过的字段不动，其余退成远端的值', async () => {
      const remote = [{ id: ENTITY_B, name: 'theirs', age: 9 }];
      expect(await pushRejecting([1], { remote })).toEqual([
        { deleted: [], patches: [{ id: ENTITY_B, age: 9 }], recorded: ['feature UPDATE', 'main UPDATE'] }
      ]);
    });

    it('`main` 的新建被拒、子分支接着改过：停着的子分支上留着，只记下 `main` 上删掉了它', async () => {
      expect(await pushRejecting([1], { type: 'INSERT' })).toEqual([
        { deleted: [], patches: [], recorded: ['main DELETE'] }
      ]);
    });

    it('两条都被拒，远端没有这一行：删掉', async () => {
      const [key] = changesOf('INSERT').map(getAiaoRxChangeKey);
      expect(await pushRejecting([1, 2], { type: 'INSERT' })).toEqual([
        { deleted: [key], patches: [], recorded: ['feature DELETE', 'main DELETE'] }
      ]);
    });
  });

  describe('远端往返期间又改了被拒的那一行', () => {
    /** 第一次推送的请求发出之后，又在 `branchId` 上写进一条变更 */
    const pushWhileEditing = async (branchId: string) => {
      const changes = [createChange({ id: 1, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'mine' } })];
      const newer = createChange({ id: 2, branchId, entityId: ENTITY_B, type: 'UPDATE', patch: { age: 3 } });
      const sent: number[][] = [];
      const harness = createHarness({
        changes,
        mergeChanges: async (actions, target, sourceChanges) => {
          sent.push(sourceChanges!.map(({ id }) => id));
          if (sent.length === 1) changes.push(newer);
          return mergeWithRejections(sent.length === 1 ? [1] : [])(actions, target, sourceChanges);
        },
        findByIds: () => of([{ id: ENTITY_B, name: 'theirs' }])
      });
      const push = () => pushRepository(harness.vm, 'public', 'User', { includeRelated: false });
      expect(await push()).toMatchObject({ success: true, pushed: 0, rejected: 1, failed: 0 });
      return { changes, harness, push, sent };
    };

    it('不标记、不对齐、水位线不动；下一次连同后来的改动一起再推', async () => {
      const { changes, harness, push, sent } = await pushWhileEditing('main');
      expect(harness.localMergeChanges).not.toHaveBeenCalled();
      expect(changes[0].rejectedAt).toBeNull();
      expect(harness.currentSync.lastPushedChangeId).toBeNull();
      await push();
      expect(sent[1]).toEqual([1, 2]);
      expect(harness.currentSync.lastPushedChangeId).toBe(2);
    });

    it('是在别的分支上改的：与当前分支的数据无关，照样标记、推进水位线、退回远端的值', async () => {
      const { changes, harness } = await pushWhileEditing('elsewhere');
      expect(changes[0].rejectedAt).toBeInstanceOf(Date);
      const [[{ updates }]] = harness.localMergeChanges.mock.calls;
      expect([...updates.values()].map(({ patch }) => patch)).toEqual([{ id: ENTITY_B, name: 'theirs' }]);
      expect(harness.currentSync.lastPushedChangeId).toBe(1);
    });
  });

  it('远端 findByIds 失败 → 被拒的不落：无被拒标记、水位线不动；被接受的照样记下', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const changes = [
      createChange({ id: 1, entityId: ENTITY_A }),
      createChange({ id: 2, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'mine' } })
    ];
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([2]),
      findByIds: () => {
        throw new Error('network down');
      }
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow();

    expect(harness.transaction).toHaveBeenCalledTimes(1);
    expect(changes.map(({ remoteId, rejectedAt }) => ({ remoteId, rejectedAt }))).toEqual([
      { remoteId: 101, rejectedAt: null },
      { remoteId: null, rejectedAt: null }
    ]);
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
  });

  // 远端往返期间实例换挂到了可写检出位（US-314 B1.4）：被拒对齐改写的是主检出位那条分支的投影，
  // 回执事务却落在检出位那套表上——照写就把远端值写进检出位的表。整轮提交在写之前失败。
  it('回执事务落在可写检出位那套表上时，被拒对齐与回执都不写', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const changes = [createChange({ id: 1, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'mine' } })];
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([1]),
      findByIds: () => of([]),
      tableSet: WorktreeTableSet.of('wt_a1', [])
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow(
      /^push: .*可写检出位.*wt_a1/
    );

    expect(harness.localMergeChanges).not.toHaveBeenCalled();
    expect(harness.saveMany).not.toHaveBeenCalled();
    expect(changes.every(change => change.remoteId === null && change.rejectedAt === null)).toBe(true);
    expect(harness.currentSync.lastPushedChangeId).toBeNull();
  });

  it('本轮无被拒 → 不查远端、不对齐', async () => {
    const harness = createHarness({ changes: [createChange({ id: 1 })] });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.findByIds).not.toHaveBeenCalled();
    expect(harness.localMergeChanges).not.toHaveBeenCalled();
  });
});

/** 退回远端的那一步进了变更日志，重做会排在它前面：有被拒的落了库，重做栈就清空，只此一种结果 */
describe('pushRepository 有被拒时清空重做栈', () => {
  const rejecting = (saveChanges?: SaveChanges) =>
    createHarness({
      changes: [createChange({ id: 1 })],
      mergeChanges: mergeWithRejections([1]),
      findByIds: () => of([]),
      saveChanges
    });

  it('落库之后清一次', async () => {
    const harness = rejecting();

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.clearRedoHistory).toHaveBeenCalledOnce();
    expect(harness.clearRedoHistory.mock.invocationCallOrder[0]).toBeGreaterThan(
      harness.localMergeChanges.mock.invocationCallOrder[0]
    );
  });

  it('没落成库、或者本轮没有被拒的：不清', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = rejecting(async () => {
      throw new Error('disk full');
    });
    const accepted = createHarness({ changes: [createChange({ id: 1 })] });

    await expect(pushRepository(failing.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow();
    await pushRepository(accepted.vm, 'public', 'User', { includeRelated: false });

    expect(failing.clearRedoHistory).not.toHaveBeenCalled();
    expect(accepted.clearRedoHistory).not.toHaveBeenCalled();
  });
});

/** 被拒上报（US-218 AC#16，sync-rejections-api §2）：只在本地提交成功之后、本轮有被拒时上报一次。 */
describe('服务端不肯收重新建的行', () => {
  const pushUser = (harness: ReturnType<typeof createHarness>) =>
    pushRepository(harness.vm, 'public', 'User', { includeRelated: false });
  /** 别人删掉、本机留着的一行重新建：补记的，没有人刚建它 */
  const recreated = (id: number, entityId: UUID) =>
    Object.assign(createChange({ id, entityId, patch: { name: '旧' } }), { createdAt: new Date(0) });
  const edited = (id: number, entityId: UUID) => createChange({ id, entityId, type: 'UPDATE', patch: { name: '改' } });
  const idsIn = (actions: SwitchVersionActions): string[] =>
    actionKeys(actions)
      .map(key => String(parseAiaoRxChangeKey(key)[2]))
      .sort();
  /** 每次送上去的是哪几行 */
  const sent = (harness: ReturnType<typeof createHarness>): string[][] =>
    harness.mergeChanges.mock.calls.map(([actions]) => idsIn(actions));
  /** 远端替身：照 `judge` 看这一批，给出错误码的整批失败 */
  const judgedBy =
    (judge: (actions: SwitchVersionActions) => string | undefined): MergeChanges =>
    async (actions, _branchId, sourceChanges) => {
      const code = judge(actions);
      if (code) throw Object.assign(new Error(`写不进去 ${code}`), { code });
      return defaultMergeResult(sourceChanges);
    };
  const judged = (judge: (entityIds: string[]) => string | undefined): MergeChanges =>
    judgedBy(actions => judge(idsIn(actions)));

  it.each([
    ['23502', '有本机不知道的非空列'],
    ['P0001', '触发器拒绝'],
    ['23514', '违反只有服务端有的检查规则'],
    ['PT402', '触发器用了自己的错误码'],
    ['45000', '触发器用了没有人登记过的错误码']
  ])('%s，%s：当作已经没有了，本地跟着删，其余照推', async code => {
    const changes = [recreated(1, ENTITY_A), edited(2, ENTITY_A), edited(3, ENTITY_B)];
    const harness = createHarness({
      changes,
      mergeChanges: judged(ids => (ids.includes(ENTITY_A) ? code : undefined))
    });

    expect(await pushUser(harness)).toMatchObject({ success: true, pushed: 1, rejected: 1, failed: 0 });

    expect(sent(harness)).toEqual([[ENTITY_A, ENTITY_B], [ENTITY_A], [ENTITY_B]]);
    const entity = { namespace: 'public', entity: 'User', entityId: ENTITY_A };
    const rejection = { code, reason: 'gone', message: `写不进去 ${code}`, entity };
    expect(changes).toMatchObject([
      { remoteId: null, rejectedAt: expect.any(Date), rejection },
      { remoteId: null, rejectedAt: expect.any(Date), rejection },
      { remoteId: 103, rejectedAt: null }
    ]);
    expect([...harness.localMergeChanges.mock.calls[0][0].deletes.keys()]).toEqual([getAiaoRxChangeKey(changes[0])]);
  });

  it.each([
    ['UPDATE', '跟着重新建的父行放回去的子行', 'updates', []],
    ['DELETE', '别人重新建回来、本机放不下，再删一次的', 'inserts', [ENTITY_A]]
  ] as const)('补记的 %s 也一样，%s：不算数，本地照远端的来', async (type, _title, restored, missingRows) => {
    const restated = Object.assign(createChange({ id: 1, entityId: ENTITY_A, type }), { createdAt: new Date(0) });
    const changes = [restated, edited(2, ENTITY_B)];
    const remoteRow = { id: ENTITY_A, name: '远端的' };
    const harness = createHarness({
      changes,
      missingRows,
      mergeChanges: judged(ids => (ids.includes(ENTITY_A) ? 'P0001' : undefined)),
      findByIds: () => of([remoteRow])
    });

    expect(await pushUser(harness)).toMatchObject({ success: true, pushed: 1, rejected: 1, failed: 0 });

    expect(changes).toMatchObject([{ rejection: { code: 'P0001', reason: 'denied' } }, { remoteId: 102 }]);
    const [actions] = harness.localMergeChanges.mock.calls[0];
    expect([...actions[restored].values()]).toEqual([{ patch: remoteRow, inversePatch: null }]);
  });

  describe('放回父行下面的子行，用户自己也改过', () => {
    const patchesIn = ({ updates }: SwitchVersionActions): unknown[] => [...updates.values()].map(({ patch }) => patch);
    /** 服务端不让任何一行挪到别的父行下面 */
    const refusingMoves = judgedBy(actions =>
      patchesIn(actions).some(patch => 'teamId' in (patch as object)) ? 'P0001' : undefined
    );
    const setup = (own: Record<string, unknown>) => {
      const changeOf = (id: number, patch: Record<string, unknown>) =>
        createChange({ id, entityId: ENTITY_A, type: 'UPDATE', patch });
      const putBack = Object.assign(changeOf(1, { teamId: ENTITY_C }), { createdAt: new Date(0) });
      const changes = [putBack, changeOf(2, own), edited(3, ENTITY_B)];
      const remoteRow = { id: ENTITY_A, name: '我改的', teamId: null };
      return {
        changes,
        remoteRow,
        harness: createHarness({ changes, mergeChanges: refusingMoves, findByIds: () => of([remoteRow]) })
      };
    };

    it('放不回去：他改的照推，拒掉的只有补记的', async () => {
      const { changes, remoteRow, harness } = setup({ name: '我改的' });

      expect(await pushUser(harness)).toMatchObject({
        pushed: 2,
        rejected: 1,
        failed: 0,
        compacted: 0,
        originalCount: 3
      });

      expect(harness.mergeChanges.mock.calls.map(([actions]) => patchesIn(actions))).toEqual([
        [{ teamId: ENTITY_C, name: '我改的' }, { name: '改' }],
        [{ name: '我改的' }, { name: '改' }],
        [{ teamId: ENTITY_C }]
      ]);
      expect(changes).toMatchObject([
        { remoteId: null, rejection: { code: 'P0001', reason: 'denied' } },
        { remoteId: 102, rejectedAt: null },
        { remoteId: 103, rejectedAt: null }
      ]);
      const [{ updates }] = harness.localMergeChanges.mock.calls[0];
      expect([...updates.values()]).toEqual([{ patch: remoteRow, inversePatch: null }]);
    });

    it('他自己又挪过：是他写的，照旧失败，不替他扔掉', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { changes, harness } = setup({ teamId: ENTITY_B });

      await expect(pushUser(harness)).rejects.toThrow('写不进去 P0001');

      expect(changes.map(({ rejectedAt }) => rejectedAt)).toEqual([null, null, null]);
    });
  });

  it('用户自己新建的不这样：照旧失败，留着下次再推', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const changes = [createChange({ id: 1, entityId: ENTITY_A }), edited(2, ENTITY_B)];
    const harness = createHarness({ changes, mergeChanges: judged(() => '23502') });

    await expect(pushUser(harness)).rejects.toThrow('写不进去 23502');

    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
    expect(changes.map(({ rejectedAt }) => rejectedAt)).toEqual([null, null]);
  });

  it.each(['57014', '40001', '42501', '53300', 'PT503', 'PGRST301', 'XX000'])(
    '%s 说的不是这一行：重新建的也照旧失败，留着下次再推',
    async code => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const changes = [recreated(1, ENTITY_A), edited(2, ENTITY_B)];
      const harness = createHarness({ changes, mergeChanges: judged(() => code) });

      await expect(pushUser(harness)).rejects.toThrow(`写不进去 ${code}`);

      expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
      expect(changes.map(({ rejectedAt }) => rejectedAt)).toEqual([null, null]);
    }
  );

  it('唯一值是同一批里别的行让出来的：和它们一起再送一次，不当作不肯收', async () => {
    const changes = [recreated(1, ENTITY_A), recreated(2, ENTITY_B), edited(3, ENTITY_C)];
    const judge = (ids: string[]): string | undefined => {
      if (ids.includes(ENTITY_B)) return '23502';
      return ids.includes(ENTITY_A) && !ids.includes(ENTITY_C) ? '23505' : undefined;
    };
    const harness = createHarness({ changes, mergeChanges: judged(judge) });

    expect(await pushUser(harness)).toMatchObject({ pushed: 2, rejected: 1, failed: 0 });

    expect(sent(harness)).toEqual([[ENTITY_A, ENTITY_B, ENTITY_C], [ENTITY_A], [ENTITY_B], [ENTITY_A, ENTITY_C]]);
    expect(changes).toMatchObject([{ remoteId: 101 }, { rejection: { code: '23502' } }, { remoteId: 103 }]);
  });

  it('唯一值别处占着：和别的行一起也写不下去，别的行写好之后还是不行，拒掉', async () => {
    const changes = [recreated(1, ENTITY_A), edited(2, ENTITY_B)];
    const harness = createHarness({
      changes,
      mergeChanges: judged(ids => (ids.includes(ENTITY_A) ? '23505' : undefined))
    });

    expect(await pushUser(harness)).toMatchObject({ pushed: 1, rejected: 1, failed: 0 });

    expect(sent(harness)).toEqual([[ENTITY_A, ENTITY_B], [ENTITY_A], [ENTITY_A, ENTITY_B], [ENTITY_B], [ENTITY_A]]);
    expect(changes).toMatchObject([{ rejection: { code: '23505', reason: 'gone' } }, { remoteId: 102 }]);
  });

  it('一行的唯一值别处占着，另一行的由别的行让出来：只拒前一行', async () => {
    const changes = [recreated(1, ENTITY_A), recreated(2, ENTITY_B), edited(3, ENTITY_C)];
    let isFreed = false;
    const judge = (ids: string[]): string | undefined => {
      if (ids.includes(ENTITY_A) || (ids.includes(ENTITY_B) && !isFreed)) return '23505';
      isFreed = true;
      return undefined;
    };
    const harness = createHarness({ changes, mergeChanges: judged(judge) });

    expect(await pushUser(harness)).toMatchObject({ pushed: 2, rejected: 1, failed: 0 });

    expect(changes).toMatchObject([{ rejection: { code: '23505' } }, { remoteId: 102 }, { remoteId: 103 }]);
  });

  it('外键指着同一批里新建的行：单独送时说缺依赖，不算数，和它们一起再送一次', async () => {
    const changes = [createChange({ id: 1, entityId: ENTITY_C }), recreated(2, ENTITY_A), recreated(3, ENTITY_B)];
    const judge = judged(ids => (ids.includes(ENTITY_B) ? '23502' : undefined));
    const harness = createHarness({
      changes,
      mergeChanges: async (actions, branchId, sourceChanges) => {
        const isAlone = actionCount(actions) === 1 && sourceChanges![0].entityId === ENTITY_A;
        if (!isAlone) return judge(actions, branchId, sourceChanges);
        return { results: sourceChanges!.map(each => rejectedResult(each, { code: '23503', reason: 'dependency' })) };
      }
    });

    expect(await pushUser(harness)).toMatchObject({ pushed: 2, rejected: 1, failed: 0 });

    expect(sent(harness)).toEqual([[ENTITY_A, ENTITY_B, ENTITY_C], [ENTITY_A], [ENTITY_B], [ENTITY_A, ENTITY_C]]);
    expect(changes).toMatchObject([
      { remoteId: 101 },
      { remoteId: 102, rejectedAt: null },
      { rejection: { code: '23502' } }
    ]);
  });

  it('其余的推不上去：什么都不落，重新建的那一行也还等着推', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const changes = [recreated(1, ENTITY_A), createChange({ id: 2, entityId: ENTITY_B })];
    const harness = createHarness({ changes, mergeChanges: judged(() => '23502') });

    await expect(pushUser(harness)).rejects.toThrow('写不进去 23502');

    expect(sent(harness)).toEqual([[ENTITY_A, ENTITY_B], [ENTITY_A], [ENTITY_B]]);
    expect(changes.map(({ rejectedAt }) => rejectedAt)).toEqual([null, null]);
    expect(harness.localMergeChanges).not.toHaveBeenCalled();
  });
});

describe('pushRepository 上报被拒', () => {
  it('提交成功且有被拒 → 调一次 reportRejections，op 取合并后的操作', async () => {
    const changes = [
      createChange({ id: 1, entityId: ENTITY_A }),
      createChange({ id: 2, entityId: ENTITY_B, type: 'INSERT', patch: { name: 'b' } }),
      createChange({ id: 3, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'b2' } })
    ];
    const dependsOn = { namespace: 'public', entity: 'Org', entityId: 'org-1' };
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([2, 3], {
        code: '23503',
        reason: 'dependency',
        message: 'violates foreign key constraint',
        dependsOn
      }),
      findByIds: () => of([])
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.reportRejections).toHaveBeenCalledTimes(1);
    const [reported] = harness.reportRejections.mock.calls[0] ?? [];
    expect(reported).toEqual([
      {
        namespace: 'public',
        entity: 'User',
        entityId: ENTITY_B,
        // 源变更是 INSERT + UPDATE，压缩后发给远端的是一次 INSERT
        op: 'INSERT',
        code: '23503',
        reason: 'dependency',
        message: 'violates foreign key constraint',
        dependsOn,
        at: expect.any(Date),
        changeIds: [2, 3]
      }
    ]);
  });

  it('上报的 dependsOn 缺省时不出现该字段', async () => {
    const changes = [createChange({ id: 1, entityId: ENTITY_B, type: 'DELETE', patch: null })];
    const harness = createHarness({
      changes,
      mergeChanges: mergeWithRejections([1], { code: 'RX001', reason: 'gone' })
    });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    const reported = harness.reportRejections.mock.calls[0]?.[0]?.[0];
    expect(reported).toMatchObject({ op: 'DELETE', code: 'RX001', reason: 'gone', changeIds: [1] });
    expect(reported && 'dependsOn' in reported).toBe(false);
  });

  it('本轮无被拒 → 不上报', async () => {
    const harness = createHarness({ changes: [createChange({ id: 1 })] });

    await pushRepository(harness.vm, 'public', 'User', { includeRelated: false });

    expect(harness.reportRejections).not.toHaveBeenCalled();
  });

  it('本地提交失败 → 不上报', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createHarness({
      changes: [createChange({ id: 1, entityId: ENTITY_B, type: 'UPDATE', patch: { name: 'x' } })],
      mergeChanges: mergeWithRejections([1]),
      saveChanges: async () => {
        throw new Error('disk full');
      }
    });

    await expect(pushRepository(harness.vm, 'public', 'User', { includeRelated: false })).rejects.toThrow();

    expect(harness.reportRejections).not.toHaveBeenCalled();
  });
});

/**
 * US-037：推送的跨仓顺序只由依赖图决定，与 `config.entities` 的声明顺序无关。
 *
 * 整库推送经 `sm.bulkSync` → `bulkSync(rx)` → `rx.syncManager`：两处都指回同一个替身，
 * `push()` 就能在替身上端到端跑。替身远端不模拟外键，顺序靠 {@link mergeTrace} 断言。
 */
describe('推送按外键依赖排序（US-037）', () => {
  const wirePush = (harness: ReturnType<typeof createHarness>): ReturnType<typeof createHarness> => {
    const vm = harness.vm as unknown as {
      bulkSyncInSession: (options?: BulkSyncOptions) => Promise<BulkSyncResult>;
      rx: { syncManager: SyncManager };
    };
    vm.bulkSyncInSession = options => bulkSync(harness.vm.rx, options);
    vm.rx.syncManager = harness.vm;
    return harness;
  };

  /** 两仓都有同步记录；`entities` 的顺序就是声明顺序 */
  const createOrderedHarness = (
    changes: AiaoRxChange[],
    entities: EntityType[],
    overrides?: Partial<Parameters<typeof createHarness>[0]>
  ) => {
    const harness = createHarness({ changes, entities, ...overrides });
    // 替身只认 public 下的同步记录；系统表从来不该被规划到，不给它们记录
    const businessEntities = entities
      .map(EntityClass => getEntityMetadata(EntityClass))
      .filter(meta => meta.namespace === 'public');
    for (const { name } of businessEntities) {
      const record = createSyncRecord(name, 'main', null);
      if (!harness.syncRecords.has(record.id)) harness.syncRecords.set(record.id, record);
    }
    return wirePush(harness);
  };

  const userPostInserts = (): AiaoRxChange[] => [
    createChange({ id: 1, entity: 'User', type: 'INSERT' }),
    createChange({ id: 2, entity: 'Post', type: 'INSERT' })
  ];

  /** Post 的推送一律失败，其余照常 applied */
  const failPostInserts =
    (error: Error): MergeChanges =>
    async (actions, _branchId, sourceChanges) => {
      if ([...actions.inserts.keys()].some(key => key.startsWith('public:Post:'))) throw error;
      return defaultMergeResult(sourceChanges);
    };

  it('AC#1：子实体声明在前，父行仍先到远端', async () => {
    const harness = createOrderedHarness(userPostInserts(), [Post, User]);

    const result = await push(harness.vm);

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'Post:INSERT']);
    expect(result).toEqual({ pushed: 2, rejected: 0, failed: 0, compacted: 0, originalCount: 2, failures: [] });
  });

  it('AC#2：三层模型按 [孙, 子, 父] 声明，三层同批新建按父先子后推', async () => {
    const harness = createOrderedHarness(
      [
        createChange({ id: 1, entity: 'PushComment', type: 'INSERT' }),
        createChange({ id: 2, entity: 'User', type: 'INSERT' }),
        createChange({ id: 3, entity: 'Post', type: 'INSERT' })
      ],
      [PushComment, Post, User]
    );

    await push(harness.vm);

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'Post:INSERT', 'PushComment:INSERT']);
  });

  it('AC#3：删旧建新混在一批时，删除子先父后、新建父先子后，与声明顺序无关', async () => {
    const harness = createOrderedHarness(
      [
        createChange({ id: 1, entity: 'Post', type: 'DELETE' }),
        createChange({ id: 2, entity: 'User', type: 'DELETE' }),
        createChange({ id: 3, entity: 'User', type: 'INSERT' }),
        createChange({ id: 4, entity: 'Post', type: 'INSERT' })
      ],
      [Post, User]
    );

    const result = await push(harness.vm);

    expect(mergeTrace(harness.mergeChanges)).toEqual(['Post:DELETE', 'User:DELETE', 'User:INSERT', 'Post:INSERT']);
    expect(result.pushed).toBe(4);
  });

  it('AC#4：repositoryFilter 依次点名子、父，点名的仓库之间同样父先子后', async () => {
    const harness = createOrderedHarness(userPostInserts(), [User, Post]);

    const result = await push(harness.vm, { repositoryFilter: ['Post', 'User'] });

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'Post:INSERT']);
    expect(result).toMatchObject({ pushed: 2, rejected: 0, failures: [] });
  });

  it('AC#5：单推子仓带上父仓，父行先推', async () => {
    const harness = createOrderedHarness(userPostInserts(), [Post, User]);

    const result = await pushRepository(harness.vm, 'public', 'Post');

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', 'Post:INSERT']);
    expect(result).toMatchObject({ repository: { namespace: 'public', entity: 'Post' }, pushed: 1, failures: [] });
    expect(result.relatedResults?.map(related => [related.repository.entity, related.pushed])).toEqual([['User', 1]]);
  });

  it('单推子仓取整个连通分量：父仓的其他子仓先删，父仓的删除才发得出去', async () => {
    const harness = createOrderedHarness(
      [
        createChange({ id: 1, entity: 'User', type: 'DELETE' }),
        createChange({ id: 2, entity: 'PushUserNote', type: 'DELETE' }),
        createChange({ id: 3, entity: 'Post', type: 'DELETE' })
      ],
      [Post, User, PushUserNote]
    );

    await pushRepository(harness.vm, 'public', 'Post');

    const trace = mergeTrace(harness.mergeChanges);
    expect(trace).toHaveLength(3);
    expect(trace.at(-1)).toBe('User:DELETE');
  });

  it.each([
    ['AC#8：关系声明在父类上', PushAuthoredDoc],
    ['AC#9：只用实体级 foreignKeys 引用', PushKeyedDoc]
  ])('%s、引用方声明在前时，被引用的行先到远端', async (_label, Referencing) => {
    const entity = getEntityMetadata(Referencing).name;
    const harness = createOrderedHarness(
      [createChange({ id: 1, entity, type: 'INSERT' }), createChange({ id: 2, entity: 'User', type: 'INSERT' })],
      [Referencing, User]
    );

    await push(harness.vm);

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT', `${entity}:INSERT`]);
  });

  it('AC#6：父在前声明时计数不再少算，级联顺带推上去的仓库也计入', async () => {
    const harness = createOrderedHarness(userPostInserts(), [User, Post]);

    const result = await push(harness.vm);

    expect(result).toMatchObject({ pushed: 2, rejected: 0, failed: 0, originalCount: 2 });
  });

  it('一次推送里每个仓库只规划一次：同一份待推变更只查、只认领一遍', async () => {
    const harness = createOrderedHarness(userPostInserts(), [User, Post]);

    await push(harness.vm);

    const postQueries = harness.changeFind.mock.calls.filter(([options]) => {
      const entity = ruleValue(options.where, 'entity');
      return Array.isArray(entity) && entity.includes('Post');
    });
    // 认领前选一次、认领后复查一次
    expect(postQueries).toHaveLength(2);
  });

  /** 重新建的一行：补记的，没有人刚建它 */
  const recreated = (id: number, entityId: string, parentId: string | null) =>
    Object.assign(
      createChange({ id, entity: 'PushTree', entityId: entityId as UUID, patch: { title: entityId, parentId } }),
      { createdAt: new Date(0) }
    );

  it('重新建的行排在远端日志最前面，外面的先、里面的后：拉的人一页截在中间，也不会先见到没有父行的', async () => {
    const edited = { entity: 'PushTree', type: 'UPDATE', patch: { title: '改' } } as const;
    const harness = createOrderedHarness(
      [
        createChange({ id: 1, ...edited, entityId: 'other' as UUID }),
        recreated(2, 'c', 'b'),
        createChange({ id: 3, ...edited, entityId: 'c' as UUID }),
        recreated(4, 'b', 'a'),
        recreated(5, 'a', null)
      ],
      [PushTree]
    );

    await push(harness.vm);

    const [[actions, , sourceChanges]] = harness.mergeChanges.mock.calls;
    expect(sourceChanges?.map(({ id }) => id)).toEqual([5, 4, 2, 1, 3]);
    expect([...actions.inserts.keys()].map(key => parseAiaoRxChangeKey(key)[2])).toEqual(['a', 'b', 'c']);
  });

  describe('重新建的行推上去的时间', () => {
    const timesSent = (harness: ReturnType<typeof createHarness>): Record<number, number> =>
      Object.fromEntries(
        harness.mergeChanges.mock.calls.flatMap(([, , sourceChanges]) =>
          (sourceChanges ?? []).map(({ id, createdAt }) => [id, createdAt.getTime()])
        )
      );
    const edited = (id: number, entity: string, entityId: string) =>
      createChange({ id, entity, entityId: entityId as UUID, type: 'UPDATE', patch: { title: '改' } });

    it('有外键指着的：这一行的每一条都往后挪同样远，没升级的客户端怎么比都是远端更晚', async () => {
      const changes = [recreated(2, 'a', null), edited(3, 'PushTree', 'a'), edited(4, 'PushTree', 'other')];
      const harness = createOrderedHarness(changes, [PushTree]);

      expect(await push(harness.vm)).toMatchObject({ pushed: 2, failures: [] });

      const { 2: created, 3: copied, 4: other } = timesSent(harness);
      expect(new Date(created).getUTCFullYear()).toBeGreaterThan(5000);
      expect(copied - created).toBe(changes[1].createdAt.getTime());
      expect(other).toBe(changes[2].createdAt.getTime());
      // 只有送上去的挪：本机的日志原样，回执照样记在上面
      expect(changes[0]).toMatchObject({ createdAt: new Date(0), remoteId: 102 });
      expect(changes[1]).toMatchObject({ remoteId: 103 });
    });

    it('没有外键指着的不挪：没有东西会因为它不在就写不下去，谁后改听谁的', async () => {
      const note = { entity: 'PushUserNote', entityId: 'n' as UUID };
      const created = Object.assign(createChange({ id: 2, ...note, patch: { text: '旧' } }), {
        createdAt: new Date(0)
      });
      const copied = createChange({ id: 3, ...note, type: 'UPDATE', patch: { text: '改' } });
      const harness = createOrderedHarness([created, copied], [User, PushUserNote]);

      await push(harness.vm);

      expect(timesSent(harness)).toEqual({ 2: 0, 3: copied.createdAt.getTime() });
    });
  });

  it('AC#10：只点名目标仓时，同一次级联里关联仓的失败进 failures，计数满足 originalCount 等式', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pushError = new Error('post push failed');
    const harness = createOrderedHarness(userPostInserts(), [User, Post], { mergeChanges: failPostInserts(pushError) });

    const result = await push(harness.vm, { repositoryFilter: ['User'] });

    expect(result.failures).toEqual([{ repository: { namespace: 'public', entity: 'Post' }, error: pushError }]);
    expect(result).toMatchObject({ pushed: 1, failed: 1, rejected: 0, compacted: 0, originalCount: 2 });
    expect(result.pushed + result.failed + result.rejected + result.compacted).toBe(result.originalCount);
  });

  it('整库推送：每个仓库各发一次 begin 与 complete，失败的仓库发 error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createOrderedHarness(userPostInserts(), [Post, User], {
      mergeChanges: failPostInserts(new Error('post push failed'))
    });

    await push(harness.vm);

    const label = (event: AiaoRxEvent): string[] => {
      if (event instanceof RepositorySyncBeginEvent) return [`begin:${event.direction}:${event.entity}`];
      if (event instanceof RepositorySyncCompleteEvent) return [`complete:${event.direction}:${event.entity}`];
      if (event instanceof RepositorySyncErrorEvent) return [`error:${event.direction}:${event.entity}`];
      return [];
    };
    expect(harness.dispatchEvent.mock.calls.flatMap(([event]) => label(event))).toEqual([
      'begin:push:Post',
      'begin:push:User',
      'error:push:Post',
      'complete:push:User'
    ]);
  });

  it('bulkSync 点名子仓：带进来的父仓单列一项，结果按点名在前、关联在后', async () => {
    const harness = createOrderedHarness(userPostInserts(), [User, Post]);

    const result = await bulkSync(harness.vm.rx, {
      operation: 'push',
      repositories: [{ namespace: 'public', entity: 'Post' }]
    });

    expect(result.results.map(item => [item.repository.entity, item.success, item.result?.pushResult.pushed])).toEqual([
      ['Post', true, 1],
      ['User', true, 1]
    ]);
    expect(result).toMatchObject({ succeeded: 2, failed: 0 });
  });

  describe('bulkSync 推送前的资格判定，与逐仓 syncRepository → pushRepository 同口径', () => {
    const bulkPush = (harness: ReturnType<typeof createHarness>, entities: string[], push?: BulkSyncOptions['push']) =>
      bulkSync(harness.vm.rx, {
        operation: 'push',
        repositories: entities.map(entity => ({ namespace: 'public', entity })),
        ...(push ? { push } : {})
      });
    const summary = (result: BulkSyncResult) =>
      result.results.map(item => [item.repository.entity, item.success, item.error?.message ?? null]);

    it('不存在的仓库、开关关着的仓库各记一条失败；被别的仓库带进级联时也不推，结论不被覆盖', async () => {
      const harness = createOrderedHarness(userPostInserts(), [User, Post]);
      const postSync = harness.syncRecords.get('public:Post:main');
      if (!postSync) throw new Error('fixture: Post sync record missing');
      postSync.enabled = false;

      const result = await bulkPush(harness, ['Missing', 'Post', 'User']);

      expect(summary(result)).toEqual([
        ['Missing', false, 'Entity not found: public:Missing'],
        ['Post', false, 'Cannot push repository public:Post: sync is disabled (AiaoRxSync.enabled = false).'],
        ['User', true, null]
      ]);
      expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT']);
      expect(result).toMatchObject({ succeeded: 1, failed: 2 });
    });

    it('syncType 为 none 的仓库记失败', async () => {
      const harness = createOrderedHarness(userPostInserts(), [User], { sync: { type: SyncType.None } });

      const result = await bulkPush(harness, ['User']);

      expect(summary(result)).toEqual([
        [
          'User',
          false,
          "Cannot sync repository public:User: syncType is 'none'. This entity is not configured for remote synchronization."
        ]
      ]);
      expect(harness.mergeChanges).not.toHaveBeenCalled();
    });

    it('没有推送能力的只读仓库记推了 0 条的成功，照发 begin 与 complete', async () => {
      const harness = createOrderedHarness([], [User, PushRemoteOnlyChild]);

      const result = await bulkPush(harness, ['PushRemoteOnlyChild']);

      expect(result.results).toEqual([
        expect.objectContaining({
          repository: { namespace: 'public', entity: 'PushRemoteOnlyChild' },
          success: true,
          result: expect.objectContaining({ pushResult: expect.objectContaining({ pushed: 0, originalCount: 0 }) })
        })
      ]);
      expect(harness.dispatchEvent.mock.calls.map(([event]) => event.constructor)).toEqual([
        RepositorySyncBeginEvent,
        RepositorySyncCompleteEvent
      ]);
    });

    it('级联整体没能开始（batchSize 非法）时，每个可推的仓库都记这条错，只读仓库不受影响', async () => {
      const harness = createOrderedHarness(userPostInserts(), [User, Post, PushRemoteOnlyChild]);

      const result = await bulkPush(harness, ['User', 'PushRemoteOnlyChild'], { batchSize: 0 });

      expect(summary(result)).toEqual([
        ['User', false, 'batchSize must be a positive safe integer'],
        ['PushRemoteOnlyChild', true, null]
      ]);
      expect(harness.mergeChanges).not.toHaveBeenCalled();
    });

    it('推上去一部分后失败：错误包成 AiaoRxPartialSyncError，进度挂在 result 上', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const insertError = new Error('user insert failed');
      const harness = createOrderedHarness(
        [
          createChange({ id: 1, entity: 'User', type: 'DELETE' }),
          createChange({ id: 2, entity: 'User', type: 'INSERT' })
        ],
        [User],
        {
          mergeChanges: async (actions, _branchId, sourceChanges) => {
            if (actions.inserts.size > 0) throw insertError;
            return defaultMergeResult(sourceChanges);
          }
        }
      );

      const [item] = (await bulkPush(harness, ['User'])).results;

      expect(item.success).toBe(false);
      expect(item.error).toBeInstanceOf(AiaoRxPartialSyncError);
      expect((item.error as AiaoRxPartialSyncError).cause).toBe(insertError);
      expect(item.result?.pushResult).toMatchObject({ pushed: 1, failed: 1, originalCount: 2 });
      expect((item.error as AiaoRxPartialSyncError<SyncRepositoryResult>).result).toBe(item.result);
    });

    it('同一个仓库点名两次只推一次、只列一条，计数不被汇总两遍', async () => {
      const harness = createOrderedHarness(userPostInserts(), [User, Post]);

      const result = await bulkPush(harness, ['User', 'User'], { includeRelated: false });

      expect(result.results.map(item => [item.repository.entity, item.result?.pushResult.pushed])).toEqual([
        ['User', 1]
      ]);
      expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT']);
    });
  });

  it('AC#11：库级 Full 时系统表不进推送目标，结果、失败与仓库事件里都没有它们', async () => {
    const harness = createOrderedHarness(userPostInserts(), [User, Post, AiaoRxBranch, AiaoRxChange, AiaoRxSync]);

    const bulk = await bulkSync(harness.vm.rx, { operation: 'push' });
    const result = await push(harness.vm);

    expect(bulk.results.map(item => item.repository.entity)).toEqual(['User', 'Post']);
    expect(result.failures).toEqual([]);
    const touched = harness.dispatchEvent.mock.calls
      .map(([event]) => event)
      .filter(event => event instanceof RepositorySyncBeginEvent)
      .map(event => (event as RepositorySyncBeginEvent).namespace);
    expect(touched).not.toContain('rx');
  });
});

// 双向一对一：CycleUser.card 可空 ↔ CycleCard.owner 非空（与 shop 的 User.idCard ↔ IdCard.owner 同形，US-038）
@Entity({
  name: 'CycleUser',
  properties: [{ name: 'name', type: PropertyType.string }],
  relations: [
    { name: 'card', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'CycleCard', mappedProperty: 'owner', nullable: true }
  ]
})
class CycleUser extends EntityBase {}

@Entity({
  name: 'CycleCard',
  properties: [{ name: 'code', type: PropertyType.string }],
  relations: [{ name: 'owner', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'CycleUser', mappedProperty: 'card' }]
})
class CycleCard extends EntityBase {}

// 互相持有非空外键：排不出写入顺序；LockChild 是它的下游
@Entity({
  name: 'LockA',
  relations: [
    { name: 'b', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'LockB', mappedProperty: 'as' },
    { name: 'bs', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LockB', mappedProperty: 'a' }
  ]
})
class LockA extends EntityBase {}

@Entity({
  name: 'LockB',
  relations: [
    { name: 'a', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'LockA', mappedProperty: 'bs' },
    { name: 'as', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LockA', mappedProperty: 'b' }
  ]
})
class LockB extends EntityBase {}

@Entity({
  name: 'LockChild',
  relations: [{ name: 'a', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'LockA', mappedProperty: 'children' }]
})
class LockChild extends EntityBase {}

describe('外键成环的推送（US-038）', () => {
  const wire = (harness: ReturnType<typeof createHarness>): ReturnType<typeof createHarness> => {
    const vm = harness.vm as unknown as {
      bulkSyncInSession: (options?: BulkSyncOptions) => Promise<BulkSyncResult>;
      rx: { syncManager: SyncManager };
    };
    vm.bulkSyncInSession = options => bulkSync(harness.vm.rx, options);
    vm.rx.syncManager = harness.vm;
    return harness;
  };
  const createCycleHarness = (
    changes: AiaoRxChange[],
    entities: EntityType[],
    overrides?: Partial<Parameters<typeof createHarness>[0]>
  ) => {
    const harness = createHarness({ changes, entities, ...overrides });
    for (const EntityClass of entities) {
      const record = createSyncRecord(getEntityMetadata(EntityClass).name, 'main', null);
      if (!harness.syncRecords.has(record.id)) harness.syncRecords.set(record.id, record);
    }
    return wire(harness);
  };
  const id = (prefix: string, n: number) => `${prefix}000000-0000-4000-8000-${String(n).padStart(12, '0')}` as UUID;
  const userId = (n: number) => id('aaaaaaaa'.slice(0, 2), n);
  const cardId = (n: number) => id('bb', n);
  /** 一对互相引用的 User / Card：User 的 card 指向 Card，Card 的 owner 指向 User */
  const pair = (n: number, changeId: number): AiaoRxChange[] => [
    createChange({
      id: changeId,
      entity: 'CycleUser',
      entityId: userId(n),
      patch: { id: userId(n), name: `u${n}`, cardId: cardId(n) }
    }),
    createChange({
      id: changeId + 1,
      entity: 'CycleCard',
      entityId: cardId(n),
      patch: { id: cardId(n), code: `c${n}`, ownerId: userId(n) }
    })
  ];
  const failureOf = (failures: readonly { repository?: { entity: string }; error: Error }[], entity: string) =>
    failures.find(failure => failure.repository?.entity === entity)?.error;

  it('AC#1：注册了成环的实体，push() 不抛 Circular dependency；没有变更的仓库正常返回', async () => {
    const harness = createCycleHarness([createChange({ id: 1, entity: 'User' })], [CycleCard, CycleUser, User]);

    const result = await push(harness.vm);

    expect(result).toMatchObject({ pushed: 1, rejected: 0, failed: 0, failures: [] });
    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT']);
  });

  it('AC#2：断不开的环有待推变更：环内以 unbreakable 失败并指出环路，下游被阻断，环外照常推送', async () => {
    const harness = createCycleHarness(
      [
        createChange({ id: 1, entity: 'LockA' }),
        createChange({ id: 2, entity: 'LockChild' }),
        createChange({ id: 3, entity: 'User' })
      ],
      [LockChild, LockA, LockB, User]
    );

    const result = await push(harness.vm);

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT']);
    const cycleError = failureOf(result.failures, 'LockA');
    expect(cycleError).toBeInstanceOf(AiaoRxForeignKeyCycleError);
    expect(cycleError).toMatchObject({ reason: 'unbreakable' });
    expect(cycleError?.message).toContain('public:LockA -> public:LockB -> public:LockA');
    expect(cycleError?.message).toContain('nullable');
    expect(failureOf(result.failures, 'LockB')).toBeInstanceOf(AiaoRxForeignKeyCycleError);
    expect(failureOf(result.failures, 'LockChild')).toBeInstanceOf(AiaoRxDependencyFailedError);
    expect(failureOf(result.failures, 'User')).toBeUndefined();
  });

  it('AC#3：远端不支持延迟外键，同批新建互相引用的两行：这一环以 remote-unsupported 失败，不发请求、不动本地', async () => {
    const harness = createCycleHarness(
      [...pair(1, 1), createChange({ id: 3, entity: 'User' })],
      [CycleCard, CycleUser, User]
    );

    const result = await push(harness.vm);

    expect(mergeTrace(harness.mergeChanges)).toEqual(['User:INSERT']);
    for (const entity of ['CycleUser', 'CycleCard']) {
      expect(failureOf(result.failures, entity)).toMatchObject({ reason: 'remote-unsupported' });
    }
    expect(harness.localMergeChanges).not.toHaveBeenCalled();
    expect(result.pushed).toBe(1);
  });

  it('AC#4：远端支持延迟外键，两对互相引用、batchSize = 1：每对各一次 mergeChanges，同一对不拆开，带上延迟列', async () => {
    const harness = createCycleHarness([...pair(1, 1), ...pair(2, 3)], [CycleCard, CycleUser], {
      supportsDeferredForeignKeys: true
    });

    const result = await push(harness.vm, { batchSize: 1 });

    expect(result).toMatchObject({ pushed: 4, rejected: 0, failed: 0, failures: [] });
    // 每次一对：pair(1) 是源变更 1、2，pair(2) 是 3、4；同一次里 User 在 Card 前面
    expect(harness.mergeChanges.mock.calls.map(call => call[2]?.map(change => change.id))).toEqual([
      [1, 2],
      [3, 4]
    ]);
    expect(mergeTrace(harness.mergeChanges)).toEqual([
      'CycleUser:INSERT',
      'CycleCard:INSERT',
      'CycleUser:INSERT',
      'CycleCard:INSERT'
    ]);
    const deferred = { deferredForeignKeys: [{ namespace: 'public', entity: 'CycleUser', property: 'cardId' }] };
    expect(harness.mergeChanges.mock.calls.map(call => call[3])).toEqual([deferred, deferred]);
  });

  it('环上的仓库推送途中客户端编号换了：整个环停下，剩下的批次不再发', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const harness = createCycleHarness([...pair(1, 1), ...pair(2, 3)], [CycleCard, CycleUser], {
      supportsDeferredForeignKeys: true,
      mergeChanges: async (_actions, _branchId, sourceChanges) => {
        harness.vm.rx.context.clientId = 'renewed-client';
        return defaultMergeResult(sourceChanges);
      }
    });

    const result = await push(harness.vm, { batchSize: 1 });

    expect(harness.mergeChanges).toHaveBeenCalledTimes(1);
    for (const entity of ['CycleUser', 'CycleCard']) {
      expect(failureOf(result.failures, entity)?.message).toMatch(/client id changed/);
    }
    expect(harness.transaction).not.toHaveBeenCalled();
  });

  it('环里也有服务端不肯收的重新建的行：拒掉它，其余照推；单独送它时没有要延迟的列', async () => {
    const patch = { id: cardId(2), code: '旧', ownerId: userId(9) };
    const refused = Object.assign(createChange({ id: 3, entity: 'CycleCard', entityId: cardId(2), patch }), {
      createdAt: new Date(0)
    });
    const harness = createCycleHarness([...pair(1, 1), refused], [CycleCard, CycleUser], {
      supportsDeferredForeignKeys: true,
      mergeChanges: async (actions, _branchId, sourceChanges) => {
        if (actions.inserts.has(getAiaoRxChangeKey(refused)))
          throw Object.assign(new Error('refused'), { code: 'P0001' });
        return defaultMergeResult(sourceChanges);
      }
    });

    expect(await push(harness.vm)).toMatchObject({ pushed: 2, rejected: 1, failed: 0, failures: [] });

    expect(harness.mergeChanges.mock.calls.map(call => call[2]?.map(change => change.id))).toEqual([
      [3, 1, 2],
      [3],
      [1, 2]
    ]);
    const deferred = { deferredForeignKeys: [{ namespace: 'public', entity: 'CycleUser', property: 'cardId' }] };
    expect(harness.mergeChanges.mock.calls.map(call => call[3])).toEqual([deferred, {}, deferred]);
    expect(refused).toMatchObject({ remoteId: null, rejection: { code: 'P0001', reason: 'gone' } });
  });

  it('环内的行没有互相引用时不带延迟列：远端不支持也照常推', async () => {
    const harness = createCycleHarness(
      [
        createChange({
          id: 1,
          entity: 'CycleUser',
          entityId: userId(1),
          patch: { id: userId(1), name: 'u1', cardId: null }
        })
      ],
      [CycleCard, CycleUser]
    );

    const result = await push(harness.vm);

    expect(result).toMatchObject({ pushed: 1, failures: [] });
    expect(harness.mergeChanges.mock.calls.map(call => call[3])).toEqual([{}]);
  });
});
