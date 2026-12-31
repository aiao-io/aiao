/**
 * @fileoverview 选取之后才出现的推送认领：undo 与 redo 在写事务里按当时的认领与水位线复核
 *
 * 选候选（`fetchLatestHistories`）只读一次在飞认领的快照。从选取到写事务之间还隔着
 * change sequence 读取、适配器解析与写队列等待，push 可以在这些窗口里认领并发出同一条变更。
 * 撤销只给原变更打 `revertChangeId`、不产生可推出的补偿，于是远端有、本地无，永久分叉。
 * 复核放进 `switchBranch` 的前置钩子：与写入同一个事务，认领与已推水位线越过任一条就整笔中止。
 *
 * redo 沿用原来的编号，被越过之后重做回来的改动再也推不上去，也不算待推。所以同样中止；撤销之后推送被拒、退回过远端的也是。
 */
import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  type AiaoRx,
  type SwitchBranchOptions,
  type TransactionExecutor,
  type UUID
} from '@aiao/rx';
import { BehaviorSubject, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { createHistoryItem } from '../history-item-builder.js';
import type { ActiveUndoSession } from '../history-undo-session.types.js';
import { PushInFlightRegistry } from '../push-inflight.js';
import { applyUndoRedoHistories, type UndoRedoApplyHost } from '../undo-redo-apply.js';

const createdAt = new Date('2026-11-01T08:00:00.000Z');
const stateUpdatedAt = new Date('2026-11-01T09:00:00.000Z');

const session: ActiveUndoSession = {
  generation: 1,
  state: 'active',
  boundary: { changeId: 0, createdAfter: null }
};

/** 一条本地未推、未回滚的 INSERT */
const localInsert = (id: number, overrides: Partial<AiaoRxChange> = {}): AiaoRxChange =>
  ({
    id,
    branchId: 'main',
    remoteId: null,
    rejectedAt: null,
    rejection: null,
    transactionId: null,
    namespace: 'public',
    entity: 'User',
    entityId: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}` as UUID,
    type: 'INSERT',
    patch: { name: `user-${id}` },
    inversePatch: null,
    createdAt,
    updatedAt: createdAt,
    revertChangeId: null,
    redoInvalidatedAt: null,
    ...overrides
  }) as AiaoRxChange;

interface HarnessOptions {
  /** 写事务里读到的 `AiaoRxSync.lastPushedChangeId` */
  readonly lastPushedChangeId?: number | null;
  /** 选取之后、写事务之前插进来的动作（读 change sequence 的那一拍） */
  readonly beforeWrite?: (registry: PushInFlightRegistry) => void;
  /** 写事务里已经带着回执的变更 */
  readonly answered?: readonly number[];
  /** 本分支最后一次被拒退回的那条，与在它之前就撤销掉的变更 */
  readonly putBack?: { readonly id: number; readonly undoneBefore: readonly number[] };
}

type Rule = { readonly field: string; readonly value: unknown };

/** 变更表的替身：按条件里带的字段认出是哪一种查询 */
const findChanges =
  ({ answered = [], putBack }: HarnessOptions) =>
  async ({ where: { rules } }: { where: { rules: readonly Rule[] } }): Promise<{ id: number }[]> => {
    if (rules.some(({ field }) => field === 'remoteId')) return putBack ? [{ id: putBack.id }] : [];
    const undoneBefore = rules.find(({ field }) => field === 'revertChangeId');
    if (undoneBefore === undefined) return answered.map(id => ({ id }));
    expect(undoneBefore.value).toBe(putBack?.id);
    return (putBack?.undoneBefore ?? []).map(id => ({ id }));
  };

/**
 * 真的在飞登记处 + 会跑前置钩子的 `switchBranch`：钩子抛错即回滚，什么也不写。
 */
const createHarness = (options: HarnessOptions = {}) => {
  const pushInFlight = new PushInFlightRegistry();
  const syncRows = [
    { namespace: 'public', entity: 'User', branchId: 'main', lastPushedChangeId: options.lastPushedChangeId ?? null }
  ];
  const executor = {
    getRepository: (EntityType: unknown) => {
      if (EntityType === AiaoRxBranch) return { find: async () => [] };
      if (EntityType === AiaoRxSync) return { find: async () => syncRows };
      if (EntityType === AiaoRxChange) return { find: findChanges(options) };
      throw new Error(`unexpected repository ${String(EntityType)}`);
    }
  } as unknown as TransactionExecutor;
  const written = vi.fn<(actions: SwitchBranchOptions['actions']) => void>();
  const switchBranch = vi.fn(async (switchOptions: SwitchBranchOptions) => {
    await switchOptions.prepare({ executor, targetBranchId: 'main' });
    written(switchOptions.actions);
  });
  const getAiaoRxChangeSequence = vi.fn(async () => {
    options.beforeWrite?.(pushInFlight);
    return 41;
  });
  const rx = {
    versionManager: {
      pushInFlight,
      getLocalRepositories: vi.fn(async () => ({
        adapter: { getAiaoRxChangeSequence, switchBranch },
        branchRepository: {},
        changeRepository: {}
      }))
    }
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
    getFirstConnectedAt: () => createdAt,
    isUndoSessionCurrent: () => true,
    getNextRevertStateUpdatedAt: () => stateUpdatedAt,
    setRevertStateWatermarks: vi.fn(),
    pushToRedoStack: vi.fn(),
    removeFromRedoStack: vi.fn()
  };
  return { host, written, switchBranch };
};

describe('选取之后才出现的推送认领', () => {
  it('写事务之前 push 认领了这条变更：undo 中止，不写、不进 redo 栈', async () => {
    const history = createHistoryItem([localInsert(5)]);
    const { host, written, switchBranch } = createHarness({
      beforeWrite: registry => registry.session().claim('public:User', 5)
    });

    await applyUndoRedoHistories(host, 'undo', [history], session);

    expect(switchBranch).toHaveBeenCalledTimes(1);
    expect(written).not.toHaveBeenCalled();
    expect(host.pushToRedoStack).not.toHaveBeenCalled();
    expect(host.setRevertStateWatermarks).not.toHaveBeenCalled();
    expect(host.redoInvalidationFloor).toBe(0);
    expect(host.isUndoRedoInProgress).toBe(false);
  });

  it('选取之后回执已落库、水位线越过这条变更：undo 同样中止', async () => {
    const history = createHistoryItem([localInsert(5)]);
    const { host, written } = createHarness({ lastPushedChangeId: 5 });

    await applyUndoRedoHistories(host, 'undo', [history], session);

    expect(written).not.toHaveBeenCalled();
    expect(host.pushToRedoStack).not.toHaveBeenCalled();
  });

  it('选取之后拿到了回执、水位线还没越过它（推到一半停下）：undo 同样中止', async () => {
    const { host, written } = createHarness({ answered: [5] });
    await applyUndoRedoHistories(host, 'undo', [createHistoryItem([localInsert(5)])], session);
    expect(written).not.toHaveBeenCalled();
    expect(host.pushToRedoStack).not.toHaveBeenCalled();
  });

  it('拿到回执的是夹在中间的别的变更：照常撤销', async () => {
    const { host, written } = createHarness({ answered: [6] });
    await applyUndoRedoHistories(host, 'undo', [createHistoryItem([localInsert(5), localInsert(7)])], session);
    expect(written).toHaveBeenCalledTimes(1);
  });

  it('一笔事务里只要有一条被认领，整笔都不撤', async () => {
    const history = createHistoryItem([localInsert(5), localInsert(6)]);
    const { host, written } = createHarness({
      beforeWrite: registry => registry.session().claim('public:User', 5)
    });

    await applyUndoRedoHistories(host, 'undo', [history], session);

    expect(written).not.toHaveBeenCalled();
  });

  it('认领的是别的仓库，或认领区间在这条变更之前：照常撤销', async () => {
    const history = createHistoryItem([localInsert(5)]);
    const { host, written } = createHarness({
      lastPushedChangeId: 4,
      beforeWrite: registry => {
        const claims = registry.session();
        claims.claim('public:Post', 9);
        claims.claim('public:User', 4);
      }
    });

    await applyUndoRedoHistories(host, 'undo', [history], session);

    expect(written).toHaveBeenCalledTimes(1);
    expect(host.pushToRedoStack).toHaveBeenCalledWith([history]);
  });

  describe('redo', () => {
    const undone = () => createHistoryItem([localInsert(5, { revertChangeId: 42 })]);

    const redo = async (options: HarnessOptions, claimed?: number) => {
      const { host, written } = createHarness(options);
      if (claimed !== undefined) host.rx.versionManager.pushInFlight.session().claim('public:User', claimed);
      const history = undone();
      await applyUndoRedoHistories(host, 'redo', [history]);
      return { host, written, history };
    };

    it.each<[string, HarnessOptions, number?]>([
      ['水位线越过了它', { lastPushedChangeId: 5 }],
      ['在飞的认领越过了它', {}, 9],
      ['撤销之后推送被拒、退回过远端', { putBack: { id: 50, undoneBefore: [5] } }]
    ])('%s：中止，不写、不出栈', async (_, options, claimed) => {
      const { host, written } = await redo(options, claimed);
      expect(written).not.toHaveBeenCalled();
      expect(host.removeFromRedoStack).not.toHaveBeenCalled();
      expect(host.setRevertStateWatermarks).not.toHaveBeenCalled();
    });

    it.each<[string, HarnessOptions, number?]>([
      ['水位线在它之前', { lastPushedChangeId: 4 }],
      ['在飞的认领在它之前', {}, 4],
      ['退回之后才撤销', { putBack: { id: 30, undoneBefore: [] } }],
      ['退回之前撤销的是别的变更', { putBack: { id: 50, undoneBefore: [4] } }]
    ])('%s：照常重做', async (_, options, claimed) => {
      const { host, written, history } = await redo(options, claimed);
      expect(written).toHaveBeenCalledTimes(1);
      expect(host.removeFromRedoStack).toHaveBeenCalledWith([history]);
    });
  });
});
