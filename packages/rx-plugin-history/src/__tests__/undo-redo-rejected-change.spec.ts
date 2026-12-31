/**
 * 被拒变更 × undo / redo 的交互
 *
 * 被拒的变更已经有了结局：本地退回了远端的样子，它不再待推。所以撤销、待推计数与待推清单都直接看 `rejectedAt`，
 * 和看 `remoteId` 一样，不等水位线越过它。推到一半停下时（`rx-plugin-sync` 的 `persistPushReceipts`），
 * 收下的回执先落库、水位线留在原处，只靠水位线会把被拒的变更重新算成可撤销、待推。
 *
 * 逐条说明（与下方用例一一对应）：
 * 1. `applyUndoRedoHistories` 自己不分被拒没被拒：交给它什么就撤销、重做什么，`rejectedAt` / `rejection`
 *    从头到尾不被触碰、也不进任何 update patch —— 被拒标记**永远不会被撤销清掉**。所以关口要设在它前面与写事务里。
 * 2. 公开入口 `history().undo()` 到不了被拒变更：选候选时 `partitionUndoableHistories` 按 `rejectedAt` 排除，
 *    写事务里按库里的回执再核对一次（`undo-push-claim-recheck.spec.ts`「选取之后拿到了回执、水位线还没越过它」）。
 * 3. `pushableCount$` 与 `pushableHistories$` 共用 `buildPendingPushWhere`（US-317），条件里有 `rejectedAt = null`，
 *    与推送规划的待推查询一致；注销设备数据前的计数（`@aiao/rx` 的 `remove-identity-data.ts`）同一口径。
 * 4. 放行一条被拒变更的后果：撤销把本地改成反向补丁的值，重做又写回远端拒绝过的值，这条变更却永远不会再推，
 *    本地与远端就此不一致。被拒的变更进不了重做栈，但栈里更晚的那条，反向补丁带着被拒的值，重做它再撤销，被拒的值就写回本机。
 *    所以有被拒的落了库就清空重做栈；别的标签页推的清不到这边，由写事务里的复核拦住：撤销之后退回过远端的不再重做
 *    （`undo-push-claim-recheck.spec.ts`）。
 */
import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  createEntitySyncResolver,
  SKIP_BRANCH_SWITCH_PREPARE,
  SyncType,
  WorktreeTableSet,
  type AiaoRx,
  type RemoteChangeRejection,
  type UUID
} from '@aiao/rx';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filterUndoableHistories } from '../history-filters.js';
import { createHistoryItem } from '../history-item-builder.js';
import type { ActiveUndoSession } from '../history-undo-session.types.js';
import { HistoryManager } from '../HistoryManager.js';
import { applyUndoRedoHistories, updatePushableCount, type UndoRedoApplyHost } from '../undo-redo-apply.js';
import { emptyPushInFlight } from './fixtures/push-inflight.js';
import { User } from './fixtures/test-entities.js';

const firstConnectedAt = new Date('2026-07-10T08:00:00.000Z');
const rejectedAt = new Date('2026-10-08T09:00:00.000Z');
const stateUpdatedAt = new Date('2026-10-09T12:00:00.000Z');
const rejection: RemoteChangeRejection = {
  code: '42501',
  reason: 'denied',
  message: 'row-level security denied',
  entity: { namespace: 'public', entity: 'User', entityId: 'user-1' }
};

/** 一条带完整被拒标记（rejectedAt + rejection）的本地 INSERT 变更。 */
const createRejectedChange = (id: number, overrides: Partial<AiaoRxChange> = {}): AiaoRxChange =>
  ({
    id,
    branchId: 'main',
    remoteId: null,
    rejectedAt,
    rejection,
    transactionId: null,
    namespace: 'public',
    entity: 'User',
    entityId: `user-${id}` as UUID,
    type: 'INSERT',
    patch: { name: `user-${id}` },
    inversePatch: null,
    createdAt: new Date(firstConnectedAt.getTime() + id * 1000),
    updatedAt: new Date(firstConnectedAt.getTime() + id * 1000),
    revertChangeId: null,
    redoInvalidatedAt: null,
    ...overrides
  }) as AiaoRxChange;

type ApplyHarness = {
  host: UndoRedoApplyHost;
  adapter: { getAiaoRxChangeSequence: ReturnType<typeof vi.fn>; switchBranch: ReturnType<typeof vi.fn> };
};

/** applyUndoRedoHistories 的最小 host：switchBranch 与序列号走 spy，其余栈操作走 mock。 */
const createApplyHarness = (sequence = 41, rxOverrides: Partial<AiaoRx> = {}): ApplyHarness => {
  const getAiaoRxChangeSequence = vi.fn().mockResolvedValue(sequence);
  const switchBranch = vi.fn().mockResolvedValue(undefined);
  const adapter = { getAiaoRxChangeSequence, switchBranch };
  const rx = {
    versionManager: {
      getLocalRepositories: vi.fn().mockResolvedValue({
        adapter,
        branchRepository: {},
        changeRepository: {}
      })
    },
    ...rxOverrides
  } as unknown as AiaoRx;
  const host: UndoRedoApplyHost = {
    rx,
    destroyed: false,
    isUndoRedoInProgress: false,
    redoInvalidationFloor: 0,
    pushableGeneration: 0,
    pushableCount$: new BehaviorSubject(0),
    pushableCountTrigger$: new BehaviorSubject(0),
    errors$: new Subject<Error>(),
    getFirstConnectedAt: () => firstConnectedAt,
    isUndoSessionCurrent: () => true,
    getNextRevertStateUpdatedAt: () => stateUpdatedAt,
    setRevertStateWatermarks: vi.fn(),
    pushToRedoStack: vi.fn(),
    removeFromRedoStack: vi.fn()
  };
  return { host, adapter };
};

describe('applyUndoRedoHistories 对被拒变更', () => {
  it('undo 被拒变更：落 inversePatch 并打 revertChangeId，rejectedAt / rejection 原样保留', async () => {
    const { host, adapter } = createApplyHarness(41);
    const change = createRejectedChange(5);
    const history = createHistoryItem([change]);
    const session: ActiveUndoSession = {
      generation: 1,
      state: 'active',
      boundary: { changeId: 0, createdAfter: null }
    };

    await applyUndoRedoHistories(host, 'undo', [history], session);

    const [options] = adapter.switchBranch.mock.calls[0];
    // 回放只作用于当前分支：不传 branchId；前置钩子只复核这批变更没被子分支继承（US-315），与未被拒变更同一套入口规则
    expect(options).not.toHaveProperty('branchId');
    expect(options.prepare).not.toBe(SKIP_BRANCH_SWITCH_PREPARE);

    // INSERT 的逆操作是删实体行：被拒变更的实体状态照常被还原
    const deletes = [...options.actions.deletes.values()];
    expect(deletes).toHaveLength(1);
    expect(deletes[0].inversePatch).toEqual({ name: 'user-5' });

    // 变更行 update：revertChangeId = seq + index + 1；被拒标记不在 patch 里，也不会被清
    const changeUpdate = options.actions.updates.get('rx:AiaoRxChange:5');
    expect(changeUpdate?.patch).toMatchObject({ revertChangeId: 42 });
    expect(changeUpdate?.patch.revertChangedAt).toBeInstanceOf(Date);
    expect(changeUpdate?.patch.updatedAt).toBe(stateUpdatedAt);
    expect(changeUpdate?.patch).not.toHaveProperty('rejectedAt');
    expect(changeUpdate?.patch).not.toHaveProperty('rejection');

    expect(host.redoInvalidationFloor).toBe(42);
    expect(host.setRevertStateWatermarks).toHaveBeenCalledWith([change], true, stateUpdatedAt);
    expect(host.pushToRedoStack).toHaveBeenCalledWith([history]);
    expect(host.isUndoRedoInProgress).toBe(false);
  });

  it('redo 被拒变更：重放 patch 并清 revertChangeId，被拒标记依旧原样 —— 被拒编辑在本地复现但永不重推', async () => {
    const { host, adapter } = createApplyHarness(41);
    const change = createRejectedChange(5);
    const history = createHistoryItem([change]);

    await applyUndoRedoHistories(host, 'redo', [history]);

    const [options] = adapter.switchBranch.mock.calls[0];
    const inserts = [...options.actions.inserts.values()];
    expect(inserts).toHaveLength(1);
    expect(inserts[0].patch).toEqual({ name: 'user-5' });

    const changeUpdate = options.actions.updates.get('rx:AiaoRxChange:5');
    expect(changeUpdate?.patch).toMatchObject({ revertChangeId: null });
    expect(changeUpdate?.patch.updatedAt).toBe(stateUpdatedAt);
    // redo 把变更恢复到「已应用且未回滚」，但 rejectedAt / rejection 一步都没动：
    // 推送规划的待推查询按 rejectedAt = null 过滤，
    // 这条恢复出来的本地编辑从此没有任何推送机会。
    expect(changeUpdate?.patch).not.toHaveProperty('rejectedAt');
    expect(changeUpdate?.patch).not.toHaveProperty('rejection');

    expect(host.removeFromRedoStack).toHaveBeenCalledWith([history]);
    expect(host.setRevertStateWatermarks).toHaveBeenCalledWith([change], false, stateUpdatedAt);
    expect(host.isUndoRedoInProgress).toBe(false);
  });
});

describe('filterUndoableHistories 对被拒变更的判定', () => {
  it('水位线越过了被拒变更：不可撤销', () => {
    const history = createHistoryItem([createRejectedChange(5)]);
    expect(filterUndoableHistories([history], new Map([['public:User', 7]]))).toEqual([]);
  });

  it('推到一半停下、水位线还没越过被拒变更：同样不可撤销，没拿到回执的照常可撤销', () => {
    const rejected = createHistoryItem([createRejectedChange(5)]);
    const pending = createHistoryItem([createRejectedChange(6, { rejectedAt: null, rejection: null })]);
    expect(filterUndoableHistories([pending, rejected], new Map())).toEqual([pending]);
  });

  it('一笔事务里有一条被拒：整笔都不可撤销', () => {
    const history = createHistoryItem([
      createRejectedChange(5),
      createRejectedChange(6, { rejectedAt: null, rejection: null })
    ]);
    expect(filterUndoableHistories([history], new Map())).toEqual([]);
  });
});

/**
 * updatePushableCount 的计数查询 harness：count 走 spy，其余与 HistoryManager 的真实 host 同口径。
 */
const createCountHarness = (lastPushedChangeId: number | null) => {
  const count = vi.fn(async () => 0);
  const syncFind = vi
    .fn()
    .mockResolvedValue([{ namespace: 'public', entity: 'User', branchId: 'main', lastPushedChangeId }]);
  const rx = {
    config: {
      entities: [User],
      sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } }
    },
    entitySync: createEntitySyncResolver({
      type: SyncType.Full,
      local: { adapter: 'local' },
      remote: { adapter: 'remote' }
    }),
    connected$: of(true),
    // 没换挂过的实例挂的是主表集（US-314 B1.4）
    worktreeTableSet: WorktreeTableSet.MAIN,
    worktreeTableSet$: of(WorktreeTableSet.MAIN),
    localAdapter$: of({
      getRepository: vi.fn((entity: unknown) => {
        if (entity === AiaoRxSync) return { find: syncFind };
        if (entity === AiaoRxChange) return { count };
        return null;
      })
    }),
    entityManager: {
      getRepository: vi.fn((entity: unknown) => {
        if (entity === AiaoRxBranch) {
          return { findOne: vi.fn(() => of({ id: 'main', activated: true })), findAll: vi.fn(() => of([])) };
        }
        return null;
      })
    }
  } as unknown as AiaoRx;
  const host = createApplyHarness(41, rx).host;
  return { count, host };
};

/** 待推数的计数查询外层是「那批待推变更 AND transactionId 条件」，取出那批待推变更的条件 */
const pendingWhereOf = (count: ReturnType<typeof vi.fn>): { rules: unknown[] } =>
  (count.mock.calls[0][0] as { where: { rules: { rules: unknown[] }[] } }).where.rules[0];

describe('updatePushableCount 的计数查询与被拒变更', () => {
  it('有水位线时：待推条件带 rejectedAt = null，与水位线各管各的', async () => {
    const { count, host } = createCountHarness(7);

    await updatePushableCount(host);

    // 按记录数分两次数（不在事务里的变更、事务），两次数的是同一批待推变更
    expect(count).toHaveBeenCalledTimes(2);
    const where = pendingWhereOf(count);
    expect(where.rules).toContainEqual({ field: 'branchId', operator: '=', value: 'main' });
    expect(where.rules).toContainEqual({ field: 'revertChangeId', operator: '=', value: null });
    expect(where.rules).toContainEqual({ field: 'remoteId', operator: '=', value: null });
    expect(where.rules).toContainEqual({ field: 'rejectedAt', operator: '=', value: null });

    const orGroup = where.rules.find(
      rule => typeof rule === 'object' && rule !== null && (rule as { combinator?: string }).combinator === 'or'
    );
    expect(orGroup).toBeDefined();
    const repoRules = (orGroup as { rules: { rules: unknown[] }[] }).rules[0]!.rules;
    expect(repoRules).toContainEqual({ field: 'id', operator: '>', value: 7 });
  });

  it('还没有水位线（第一次推送就停在半路）：条件里没有编号下限，被拒的仍靠 rejectedAt 排除', async () => {
    const { count, host } = createCountHarness(null);

    await updatePushableCount(host);

    const where = pendingWhereOf(count);
    const orGroup = where.rules.find(
      rule => typeof rule === 'object' && rule !== null && (rule as { combinator?: string }).combinator === 'or'
    );
    const repoRules = (orGroup as { rules: { rules: unknown[] }[] }).rules[0]!.rules;
    expect(repoRules).toEqual([
      { field: 'namespace', operator: '=', value: 'public' },
      { field: 'entity', operator: '=', value: 'User' }
    ]);
    expect(where.rules).toContainEqual({ field: 'rejectedAt', operator: '=', value: null });
  });
});

const managers = new Set<HistoryManager>();

afterEach(() => {
  for (const manager of managers) manager.destroy();
  managers.clear();
  vi.restoreAllMocks();
});

describe('HistoryManager.history().undo() 对被拒变更（公开入口）', () => {
  it('回执推进水位线后被拒变更不进可撤销列表，undo() 不触发 switchBranch', async () => {
    const change = createRejectedChange(5);
    const changes$ = new BehaviorSubject<AiaoRxChange[]>([change]);
    const branchRepository = {
      find: vi.fn().mockResolvedValue([{ id: 'main', activated: true }]),
      findOne: vi.fn(() => of({ id: 'main', activated: true })),
      findAll: vi.fn(() => of([]))
    };
    const changeRepository = {
      count: vi.fn(() => of(0)),
      find: vi.fn().mockResolvedValue([change]),
      findAll: vi.fn(() => changes$.asObservable())
    };
    const switchBranch = vi.fn().mockResolvedValue(undefined);
    const syncFind = vi
      .fn()
      .mockResolvedValue([{ namespace: 'public', entity: 'User', branchId: 'main', lastPushedChangeId: 7 }]);
    const connected$ = new BehaviorSubject(false);
    const rx = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      config: {
        entities: [User],
        sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } }
      },
      entitySync: createEntitySyncResolver({
        type: SyncType.Full,
        local: { adapter: 'local' },
        remote: { adapter: 'remote' }
      }),
      connected$,
      // 没换挂过的实例挂的是主表集（US-314 B1.4）
      worktreeTableSet: WorktreeTableSet.MAIN,
      worktreeTableSet$: of(WorktreeTableSet.MAIN),
      firstConnectedAt,
      localAdapter$: of({
        getRepository: vi.fn((entity: unknown) => {
          if (entity === AiaoRxSync) return { find: syncFind };
          if (entity === AiaoRxChange) return { count: vi.fn(async () => 0), find: vi.fn(async () => []) };
          return null;
        })
      }),
      entityManager: {
        getRepository: vi.fn((entity: unknown) => {
          if (entity === AiaoRxBranch) return branchRepository;
          if (entity === AiaoRxChange) return changeRepository;
          return null;
        })
      },
      versionManager: {
        getLocalRepositories: vi.fn().mockResolvedValue({
          adapter: { getAiaoRxChangeSequence: vi.fn().mockResolvedValue(100), switchBranch },
          branchRepository,
          changeRepository
        }),
        getCurrentBranch: vi.fn().mockResolvedValue({ id: 'main' }),
        pushInFlight: emptyPushInFlight()
      }
    } as unknown as AiaoRx;

    const manager = new HistoryManager(rx);
    managers.add(manager);
    connected$.next(true);

    const undoCounts: number[] = [];
    const subscription = manager.history().undoCount$.subscribe(count => undoCounts.push(count));
    await vi.waitFor(() => expect(undoCounts.at(-1)).toBe(0));

    await manager.history().undo();

    // 被拒变更（id 5）已在水位线 7 之后：不可撤销，整条公开入口静默空跑，无任何写入。
    expect(switchBranch).not.toHaveBeenCalled();

    subscription.unsubscribe();
  });
});

describe('HistoryItem 描述', () => {
  it('被拒变更照常出现在历史列表里（不带被拒标记的展示差异）', () => {
    // 观察：fetchLatestHistories 的查询没有 rejectedAt 过滤，被拒变更与普通变更同样进
    // histories$ / undoHistories$ 的输入，只是随后被挡在可撤销列表外。
    const history = createHistoryItem([createRejectedChange(5)]);
    expect(history.type).toBe('INSERT');
    expect(history.description).toBe('创建 User');
    expect(history.reverted).toBe(false);
  });
});
