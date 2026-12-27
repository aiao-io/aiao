import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  type AiaoRxChangeOrderByField,
  type AiaoRxChangeRuleGroup,
  type AiaoRxEntityLocalCreatedEventData,
  AiaoRxSync,
  calculateOrderBy,
  EntityLocalCreatedEvent,
  type EntityType,
  type FindOptions,
  type HistoryScopeAPI,
  isEntityMatchWhere,
  type LocalAiaoRxAdapter,
  type RuleGroup,
  type SwitchBranchOptions,
  SyncType,
  TransactionBeginEvent,
  TransactionCommitEvent,
  type UUID
} from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HistoryManager } from '../HistoryManager.js';
import { aiaoRxPluginHistory } from '../plugin.js';
const ADAPTER_NAME = 'history-clear-race';
const CHANGE_KEY_PREFIX = 'rx:AiaoRxChange:';

type HistoryManagerBridge = Pick<HistoryManager, 'resetSyncCleared'>;
type ChangeFindOptions = FindOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>;

type TestHarness = {
  rx: AiaoRx;
  changes: AiaoRxChange[];
  switchBranch: ReturnType<typeof vi.fn<(options: SwitchBranchOptions) => Promise<void>>>;
  addChange(id: number, createdAt: Date, transactionId?: UUID): AiaoRxChange;
  dispatchChange(change: AiaoRxChange, id: unknown, patchId?: unknown): void;
};

const databases: AiaoRx[] = [];

afterEach(async () => {
  const pending = databases.splice(0);
  await Promise.all(pending.map(database => database.disconnectAll()));
});

function createEntityEventData(
  change: AiaoRxChange,
  id: unknown,
  patchId?: unknown
): AiaoRxEntityLocalCreatedEventData {
  const patch = { id: patchId === undefined ? change.id : patchId, remoteId: change.remoteId };
  return {
    type: 'INSERT',
    namespace: 'rx',
    entity: 'AiaoRxChange',
    id,
    patch,
    inversePatch: null,
    recordAt: change.createdAt
  } as unknown as AiaoRxEntityLocalCreatedEventData;
}

function getHistoryManager(rx: AiaoRx): HistoryManagerBridge {
  return (rx.versionManager as unknown as { historyManager: HistoryManagerBridge }).historyManager;
}

function getUndoChangeIds(histories: Awaited<ReturnType<typeof readUndoHistories>>): number[] {
  return histories.flatMap(history => history.changes.map(change => change.id));
}

async function readUndoHistories(history: HistoryScopeAPI) {
  return firstValueFrom(history.undoHistories$);
}

function getLastUndoneChangeIds(harness: TestHarness): number[] {
  const lastCall = harness.switchBranch.mock.calls.at(-1);
  if (!lastCall) return [];
  return [...lastCall[0].actions.updates.keys()]
    .filter(key => key.startsWith(CHANGE_KEY_PREFIX))
    .map(key => Number(key.slice(CHANGE_KEY_PREFIX.length)));
}

async function createHarness(): Promise<TestHarness> {
  const rx = new AiaoRx({
    dbName: `history-clear-race-${crypto.randomUUID()}`,
    // 手写系统表清单在 epic-006 之后已经不可能写全（10 张不对外导出），
    // 交给 `SchemaManager.init()` 注入；本文件只关心 AiaoRxChange 的读写口径。
    entities: [],
    sync: {
      type: SyncType.None,
      local: { adapter: ADAPTER_NAME }
    }
  });
  databases.push(rx);

  const changes: AiaoRxChange[] = [];
  let branch: AiaoRxBranch | null = null;
  const connect = vi.fn<() => Promise<LocalAiaoRxAdapter>>();

  const branchRepository = {
    find: vi.fn(async () => (branch ? [branch] : [])),
    count: vi.fn(async () => (branch ? 1 : 0))
  };
  const changeRepository = {
    find: vi.fn(async (options: ChangeFindOptions) => {
      const where = options.where as unknown as RuleGroup<AiaoRxChange>;
      const matched = changes.filter(change => isEntityMatchWhere(change, where));
      return options.orderBy ? calculateOrderBy(matched, options.orderBy) : matched;
    }),
    count: vi.fn(async () => changes.length)
  };
  const syncRepository = {
    find: vi.fn(async () => []),
    count: vi.fn(async () => 0)
  };
  const emptyRepository = {
    find: vi.fn(async () => []),
    count: vi.fn(async () => 0)
  };

  const switchBranch = vi.fn<(options: SwitchBranchOptions) => Promise<void>>(async ({ actions }) => {
    for (const [key, update] of actions.updates) {
      if (!key.startsWith(CHANGE_KEY_PREFIX)) continue;
      const change = changes.find(item => item.id === Number(key.slice(CHANGE_KEY_PREFIX.length)));
      const patch = update.patch as { revertChangeId?: number | null } | null;
      if (change && patch && 'revertChangeId' in patch) {
        change.revertChangeId = patch.revertChangeId;
      }
    }
  });

  const adapterShape = {
    name: ADAPTER_NAME,
    connect,
    disconnect: vi.fn(async () => undefined),
    version: vi.fn(async () => 'test'),
    isTableExisted: vi.fn(async () => false),
    createTables: vi.fn(async () => true),
    // 本替身注册成 local 适配器，就得能跑完 connect() 的本地引导。
    // 口径同 `AiaoRxAdapterLocalBase` 的默认实现（两者都是 no-op）。
    migrateSystemSchema: vi.fn(async () => undefined),
    completeBootstrap: vi.fn(() => undefined),
    transaction: vi.fn(async (run: () => Promise<unknown>) => run()),
    // 引导期事务。本替身走的是首装路径（`isTableExisted` 恒 false），实际不会被调用，
    // 但它在 `assertLocalAdapterCapabilities` 的必需成员里 —— 缺了连 connect() 都进不去。
    // 委托 `transaction` 即基类默认实现的口径：没有就绪门就不需要单独一条引导通道。
    bootstrapTransaction: vi.fn(async (run: () => Promise<unknown>) => run()),
    getRepository: vi.fn((EntityClass: EntityType) => {
      if (EntityClass === AiaoRxBranch) return branchRepository;
      if (EntityClass === AiaoRxChange) return changeRepository;
      if (EntityClass === AiaoRxSync) return syncRepository;
      return emptyRepository;
    }),
    getAiaoRxChangeSequence: vi.fn(async () => Math.max(0, ...changes.map(change => change.id))),
    switchBranch,
    mergeChanges: vi.fn(async () => undefined),
    saveMany: vi.fn(async <T extends EntityType>(entities: InstanceType<T>[]) => entities),
    removeMany: vi.fn(async <T extends EntityType>(entities: InstanceType<T>[]) => entities),
    mutations: vi.fn(async () => [])
  };
  const adapter = adapterShape as unknown as LocalAiaoRxAdapter;
  connect.mockResolvedValue(adapter);

  rx.adapter(ADAPTER_NAME, () => adapter);
  // 历史子系统自 US-025 阶段 C 起由插件装配：不注册插件就没有 `rx.versionManager`，
  // 本用例观察的正是 `HistoryManager` 的会话状态，所以插件必须在 `init()` 之前挂上。
  rx.use(aiaoRxPluginHistory);
  rx.init();
  const branchData = Object.assign(new AiaoRxBranch(), {
    id: 'main',
    activated: true,
    local: true,
    remote: false,
    parentId: null,
    fromChangeId: null,
    createdAt: new Date(),
    updatedAt: new Date()
  });
  branch = rx.entityManager.createEntityRef(AiaoRxBranch, branchData, {
    local: true,
    remote: false,
    modified: false
  });
  await rx.connect(ADAPTER_NAME);

  return {
    rx,
    changes,
    switchBranch,
    addChange(id, createdAt, transactionId) {
      const data = Object.assign(new AiaoRxChange(), {
        id,
        namespace: 'public',
        entity: 'User',
        entityId: `user-${id}` as UUID,
        branchId: 'main',
        type: 'INSERT' as const,
        patch: { name: `user-${id}` },
        inversePatch: null,
        transactionId: transactionId ?? null,
        remoteId: null,
        localId: null,
        revertChangeId: null,
        revertChangedAt: null,
        redoInvalidatedAt: null,
        createdAt,
        updatedAt: createdAt
      });
      const change = rx.entityManager.createEntityRef(AiaoRxChange, data, {
        local: true,
        remote: false,
        modified: false
      });
      changes.push(change);
      return change;
    },
    dispatchChange(change, id, patchId) {
      rx.dispatchEvent(new EntityLocalCreatedEvent([createEntityEventData(change, id, patchId)]));
    }
  };
}

describe('HistoryManager clear session race', () => {
  it('忽略 clear 前排队、clear 后才由真实事务队列送达的旧 AiaoRxChange 事件', async () => {
    const harness = await createHarness();
    const oldChange = harness.addChange(50, new Date());

    harness.rx.dispatchEvent(new TransactionBeginEvent());
    harness.dispatchChange(oldChange, oldChange.id);
    harness.rx.versionManager.resetSessionState();
    harness.rx.dispatchEvent(new TransactionCommitEvent());

    const history = harness.rx.versionManager.history();
    let visibleChangeIds: number[] = [-1];
    const subscription = history.undoHistories$.subscribe(histories => {
      visibleChangeIds = getUndoChangeIds(histories);
    });
    await vi.waitFor(() => expect(visibleChangeIds).toEqual([]));

    await history.undo();
    expect(harness.switchBranch).not.toHaveBeenCalled();

    const newChange = harness.addChange(51, new Date(Date.now() + 1_000));
    harness.dispatchChange(newChange, newChange.id);
    // resetSyncCleared 的恢复路径需要依次等待 branch/localAdapter/AiaoRxSync 三次异步查询，
    // 在 CI 负载较高时可能超过 vi.waitFor 的默认 1s 超时，故放宽到 3s。
    await vi.waitFor(() => expect(visibleChangeIds).toEqual([newChange.id]), { timeout: 3000 });

    expect(visibleChangeIds).not.toContain(oldChange.id);

    // undo 后 live undoHistories$ 会滤掉已撤销项，断言必须冻结 undo 前的可见边界
    const undoneIds = [...visibleChangeIds];
    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual(undoneIds);
    subscription.unsubscribe();
  });

  it('clear 后真正的新事件在 UI 与直接 undo 中使用同一边界', async () => {
    const harness = await createHarness();
    harness.rx.versionManager.resetSessionState();

    const change = harness.addChange(51, new Date(Date.now() + 1_000));
    harness.dispatchChange(change, change.id);

    const history = harness.rx.versionManager.history();
    const visibleChangeIds = getUndoChangeIds(await readUndoHistories(history));
    expect(visibleChangeIds).toEqual([change.id]);

    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual(visibleChangeIds);
  });

  it('合并通知跨过清空时，只恢复清空后写入的变更', async () => {
    const harness = await createHarness();
    const before = harness.addChange(50, new Date());
    harness.rx.versionManager.resetSessionState();
    const after = harness.addChange(51, new Date(Date.now() + 1_000));
    harness.rx.dispatchEvent(
      new EntityLocalCreatedEvent([createEntityEventData(before, before.id), createEntityEventData(after, after.id)])
    );

    const history = harness.rx.versionManager.history();
    expect(getUndoChangeIds(await readUndoHistories(history))).toEqual([after.id]);
    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual([after.id]);
  });

  it('清空之前写下的，通知到下一个事务里才来：和那个事务自己的写入合成一批，也只恢复自己的', async () => {
    const harness = await createHarness();
    // 连接之后、清空之前写下的：更早的本来就不算本次连接的历史
    const late = harness.addChange(50, new Date());
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(late.createdAt.getTime()));
    harness.rx.versionManager.syncBridge.clearUndoHistory();

    harness.rx.dispatchEvent(new TransactionBeginEvent());
    const own = harness.addChange(51, new Date(Date.now() + 1_000));
    harness.rx.dispatchEvent(
      new EntityLocalCreatedEvent([createEntityEventData(late, late.id), createEntityEventData(own, own.id)])
    );
    harness.rx.dispatchEvent(new TransactionCommitEvent());

    const history = harness.rx.versionManager.history();
    expect(getUndoChangeIds(await readUndoHistories(history))).toEqual([own.id]);
    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual([own.id]);
  });

  it('同步期间收到清空后、同步前的写入通知，仍可撤销这次写入', async () => {
    const harness = await createHarness();
    harness.rx.versionManager.resetSessionState();
    const recordAt = new Date(Date.now() + 1_000);
    const pulled = harness.addChange(50, recordAt);
    pulled.remoteId = 50;
    const change = harness.addChange(51, recordAt);
    const history = harness.rx.versionManager.history();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(recordAt.getTime() + 1);

    try {
      await harness.rx.versionManager.syncBridge.syncing(async () => {
        harness.dispatchChange(pulled, pulled.id);
        expect(getUndoChangeIds(await readUndoHistories(history))).toEqual([]);
        harness.dispatchChange(change, change.id);
      });
    } finally {
      clock.mockRestore();
    }

    expect(getUndoChangeIds(await readUndoHistories(history))).toEqual([change.id]);
    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual([change.id]);
  });

  it('顶层 change id 非数字时使用 AiaoRxChange patch 的数字 id', async () => {
    const harness = await createHarness();
    harness.rx.versionManager.resetSessionState();

    const change = harness.addChange(61, new Date(Date.now() + 1_000));
    harness.dispatchChange(change, 'not-a-number');

    const history = harness.rx.versionManager.history();
    const visibleChangeIds = getUndoChangeIds(await readUndoHistories(history));
    expect(visibleChangeIds).toEqual([change.id]);

    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual(visibleChangeIds);
  });

  it('事件完全缺失数字 change id 时按当前 clear session 恢复且不暴露旧历史', async () => {
    const harness = await createHarness();
    const oldChange = harness.addChange(70, new Date());
    harness.rx.versionManager.resetSessionState();

    const newChange = harness.addChange(71, new Date(Date.now() + 1_000));
    harness.dispatchChange(newChange, 'missing', 'also-missing');

    const history = harness.rx.versionManager.history();
    const visibleChangeIds = getUndoChangeIds(await readUndoHistories(history));
    expect(visibleChangeIds).toEqual([newChange.id]);
    expect(visibleChangeIds).not.toContain(oldChange.id);

    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual(visibleChangeIds);
  });

  it('无数字 change id 的跨 clear 事务不会被直接 undo 裁成半个事务', async () => {
    const harness = await createHarness();
    const history = harness.rx.versionManager.history();
    let visibleChangeIds: number[] = [-1];
    const subscription = history.undoHistories$.subscribe(histories => {
      visibleChangeIds = getUndoChangeIds(histories);
    });
    await vi.waitFor(() => expect(visibleChangeIds).toEqual([]));

    const transactionId = crypto.randomUUID() as UUID;
    const oldBeforeClear = harness.addChange(70, new Date(), transactionId);

    harness.rx.dispatchEvent(new TransactionBeginEvent());
    harness.dispatchChange(oldBeforeClear, 'missing', 'also-missing');
    harness.rx.versionManager.resetSessionState();

    const oldAfterClear = harness.addChange(71, new Date(Date.now() + 1_000), transactionId);
    harness.dispatchChange(oldAfterClear, 'missing', 'also-missing');
    harness.rx.dispatchEvent(new TransactionCommitEvent());

    const newChange = harness.addChange(72, new Date(Date.now() + 2_000));
    harness.dispatchChange(newChange, 'missing', 'also-missing');
    // 同上：跨 clear 恢复路径涉及多次异步查询，CI 负载高时默认 1s 超时可能不够。
    await vi.waitFor(() => expect(visibleChangeIds).toEqual([newChange.id]), { timeout: 3000 });

    // 同上：live 订阅跨过 undo 后会被空数组覆盖，不能拿事后 UI 对撤销 id
    const undoneIds = [...visibleChangeIds];
    await history.undo();
    expect(getLastUndoneChangeIds(harness)).toEqual(undoneIds);

    await history.undo();
    expect(harness.switchBranch).toHaveBeenCalledOnce();
    expect(oldBeforeClear.revertChangeId).toBeNull();
    expect(oldAfterClear.revertChangeId).toBeNull();
    subscription.unsubscribe();
  });

  it('resetSyncCleared([]) 保持安全 no-op，不解除当前 clear session', async () => {
    const harness = await createHarness();
    harness.rx.versionManager.resetSessionState();
    harness.addChange(81, new Date(Date.now() + 1_000));

    getHistoryManager(harness.rx).resetSyncCleared([]);

    const history = harness.rx.versionManager.history();
    expect(getUndoChangeIds(await readUndoHistories(history))).toEqual([]);

    await history.undo();
    expect(harness.switchBranch).not.toHaveBeenCalled();
  });
});
