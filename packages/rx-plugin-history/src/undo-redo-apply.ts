import {
  type AiaoRx,
  type AiaoRxAdapterLocalBase,
  AiaoRxBranch,
  AiaoRxChange,
  type AiaoRxChangeOrderByField,
  type AiaoRxChangeRuleGroup,
  AiaoRxError,
  AiaoRxSync,
  type AiaoRxSyncOrderByField,
  type AiaoRxSyncRuleGroup,
  buildPushableRepositoryRules,
  changePositionOf,
  countAiaoRxChangeRecords,
  type CountOptions,
  declareTrustedWrite,
  type FindOptions,
  type HistoryItem,
  type IRepository,
  isAdapterShutdownError,
  LOCAL_ONLY_REMOTE_ID,
  type LocalAiaoRxBranchRepository,
  type LocalAiaoRxChangeRepository,
  type RuleGroup,
  settleCommitted,
  type SwitchBranchPrepareContext,
  type TransactionExecutor,
  TrustedWriteIntent
} from '@aiao/rx';
import { BehaviorSubject, firstValueFrom, Subject } from 'rxjs';
import {
  buildLastPushedMap,
  type ChildFork,
  childForksOf,
  inheritedFloorOf,
  isChangePushed
} from './history-filters.js';
import { convertChangesToHistories } from './history-item-builder.js';
import type { ActiveUndoSession, UndoBoundary } from './history-undo-session.types.js';
import { logs_every_cascade } from './logged-cascades.js';
import { get_switch_version_actions } from './switch-branch-actions.js';
type LocalAiaoRxSyncRepository = IRepository<typeof AiaoRxSync> & {
  find(options: FindOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>): Promise<AiaoRxSync[]>;
};

export const getLocalAiaoRxSyncRepository = (adapter: AiaoRxAdapterLocalBase): LocalAiaoRxSyncRepository =>
  adapter.getRepository<typeof AiaoRxSync, LocalAiaoRxSyncRepository>(AiaoRxSync);

/** 待推条件由核心按仓库拼出来，类型是 `RuleGroup<AiaoRxChange>` */
type PendingPushRepository = IRepository<typeof AiaoRxChange> & {
  count(options: CountOptions<typeof AiaoRxChange, RuleGroup<AiaoRxChange>>): Promise<number>;
  find(
    options: FindOptions<typeof AiaoRxChange, RuleGroup<AiaoRxChange>, AiaoRxChangeOrderByField>
  ): Promise<AiaoRxChange[]>;
};

/**
 * 本地库的变更表仓库，待推数与待推清单都从这里读。
 *
 * @remarks
 * 不经 `entityManager` 的活查询：同条件的活查询共用一次在途的 SQL，新写入之后的重算会搭上写入之前发出的
 * 那条，又读到旧值。这里每次都单独查一遍，晚于写入发起的就读得到写入。
 */
export const getPendingPushRepository = async (rx: AiaoRx): Promise<PendingPushRepository> => {
  const adapter = await firstValueFrom(rx.localAdapter$);
  return adapter.getRepository<typeof AiaoRxChange, PendingPushRepository>(AiaoRxChange);
};

/**
 * undo / redo / pushableCount 所需的可变状态。
 *
 * `#` 字段必须通过 getter/setter 关闭 captured 实例；Map / Subject 用类持有的同一份引用。
 */
export interface UndoRedoApplyHost {
  readonly rx: AiaoRx;
  readonly destroyed: boolean;
  isUndoRedoInProgress: boolean;
  redoInvalidationFloor: number;
  pushableGeneration: number;
  readonly pushableCount$: BehaviorSubject<number>;
  readonly pushableCountTrigger$: BehaviorSubject<number>;
  readonly errors$: Subject<Error>;
  getFirstConnectedAt(): Date;
  isUndoSessionCurrent(session: ActiveUndoSession): boolean;
  getNextRevertStateUpdatedAt(changes: AiaoRxChange[]): Date;
  setRevertStateWatermarks(changes: AiaoRxChange[], reverted: boolean, updatedAt: Date): void;
  pushToRedoStack(items: HistoryItem[]): void;
  removeFromRedoStack(items: HistoryItem[]): HistoryItem[];
}

/**
 * 查一条分支的子分支分叉点。
 *
 * @param branchRepository - 查分支的仓库；在写事务里复核时传事务内的那一份
 * @param branchId - 分支 id
 * @returns 见 {@link childForksOf}
 */
export async function fetchChildForks(
  branchRepository: LocalAiaoRxBranchRepository,
  branchId: string
): Promise<ChildFork[]> {
  const children = await branchRepository.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'parentId', operator: '=', value: branchId }]
    },
    // 默认只取 100 行；少一条子分支就少一个分叉点，被它继承的变更就成了可撤销的
    limit: Number.MAX_SAFE_INTEGER
  });
  return childForksOf(children, branchId);
}

/** 一条分支上每个仓库的「视同已推」水位线；在写事务里复核时传事务内的那一份同步记录 */
const fetchLastPushedMap = async (
  { rx }: Pick<UndoRedoApplyHost, 'rx'>,
  syncRepository: LocalAiaoRxSyncRepository,
  branchId: string
): Promise<Map<string, number>> => {
  const repoSyncs = await syncRepository.find({
    where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branchId }] }
  });
  // 带上在飞认领，查完水位线再取：远端往返途中的变更视同已推，否则这段窗口里的撤销与重做会造成永久分叉
  return buildLastPushedMap(repoSyncs, rx.versionManager.pushInFlight.snapshot());
};

/** 查「推送有没有越过这些变更」要读的两张表；在写事务里复核时传事务内的那一份 */
export interface PushProgressRepositories {
  readonly syncRepository: LocalAiaoRxSyncRepository;
  readonly changeRepository: LocalAiaoRxChangeRepository;
}

/**
 * 撤销掉的变更里，推送已经越过、重做回来就推不上去的那些。
 *
 * @param host - 宿主，取在飞认领
 * @param repositories - 见 {@link PushProgressRepositories}
 * @param branchId - 当前分支
 * @param changes - 撤销掉的变更，非空
 * @returns 其中不能再重做的变更 id
 *
 * @remarks
 * 重做沿用变更原来的编号，不产生新的变更，所以有两种情况过不去：
 *
 * - 水位线或在飞认领越过了它。推送只挑水位线之后的，重做回来的改动只留在本机，也不算待推。
 * - 撤销之后推送被拒，又退回过远端。退回的那一步按当时的表算，表里没有它；重做之后它却排在退回的前面，切换分支照日志重放，
 *   得出的是另一种结果。撤销标记取的是撤销那一刻的序号，与退回那条的编号一比就知道谁先谁后。退回之后才撤销的不受影响。
 *
 * 本标签页推送被拒时重做栈当场清空（`SyncHistoryBridge.clearRedoHistory`），第二种防的是别的标签页推的。
 * 第二种不分是哪张表哪一行，与清空重做栈同一个范围；只比同一行不够：重做删掉的父行，会把刚退回它下面的子行一起删掉，
 * 而这一步不进日志，切到别的分支那个子行就没了。
 */
export async function fetchPassedByPush(
  host: Pick<UndoRedoApplyHost, 'rx'>,
  { syncRepository, changeRepository }: PushProgressRepositories,
  branchId: string,
  changes: readonly AiaoRxChange[]
): Promise<ReadonlySet<number>> {
  const lastPushedMap = await fetchLastPushedMap(host, syncRepository, branchId);
  const putBackSince = await fetchPutBackSince(changeRepository, branchId, changes);
  const passed = changes.filter(change => isChangePushed(change, lastPushedMap) || putBackSince.has(change.id));
  return new Set(passed.map(({ id }) => id));
}

/** 撤销之后，本分支又有被拒的退回过远端：这样的变更 id。给出的可能多于问的那几条 */
const fetchPutBackSince = async (
  changeRepository: LocalAiaoRxChangeRepository,
  branchId: string,
  changes: readonly AiaoRxChange[]
): Promise<ReadonlySet<number>> => {
  const onBranch = { field: 'branchId', operator: '=', value: branchId } as const;
  const [lastPutBack] = await changeRepository.find({
    where: { combinator: 'and', rules: [onBranch, { field: 'remoteId', operator: '=', value: LOCAL_ONLY_REMOTE_ID }] },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  if (lastPutBack === undefined) return new Set();
  const undone = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        onBranch,
        { field: 'id', operator: 'between', value: idRangeOf(changes) },
        { field: 'revertChangeId', operator: '<', value: lastPutBack.id }
      ]
    }
  });
  return new Set(undone.map(({ id }) => id));
};

/** 绕过 Observable 缓存，直接查最新变更再转成历史项；子分支分叉点一并查出。 */
export async function fetchLatestHistories(
  host: UndoRedoApplyHost,
  undoBoundary: UndoBoundary
): Promise<{ histories: HistoryItem[]; lastPushedMap: Map<string, number>; forks: ChildFork[] }> {
  const { changeRepository: adapter, branchRepository } = await host.rx.versionManager.getLocalRepositories();

  // 本实例的当前分支：挂的那套表持有的分支（US-314 B1.4）
  const branches = await branchRepository.find({ where: host.rx.worktreeTableSet.heldBranchWhere });

  if (branches.length === 0) {
    return { histories: [], lastPushedMap: new Map(), forks: [] };
  }

  const branch = branches[0];
  const forks = await fetchChildForks(branchRepository, branch.id);

  const localAdapter = await firstValueFrom(host.rx.localAdapter$);
  const lastPushedMap = await fetchLastPushedMap(host, getLocalAiaoRxSyncRepository(localAdapter), branch.id);

  const rules: AiaoRxChangeRuleGroup['rules'] = [
    {
      field: 'branchId',
      operator: '=',
      value: branch.id
    },
    {
      field: 'createdAt',
      operator: '>=',
      value: host.getFirstConnectedAt()
    }
  ];
  if (undoBoundary.changeId > 0) {
    rules.push({ field: 'id', operator: '>', value: undoBoundary.changeId });
  }
  const allChanges = await adapter.find({
    where: {
      combinator: 'and',
      rules
    },
    orderBy: [{ field: 'id', sort: 'desc' }]
  });

  return { histories: convertChangesToHistories(allChanges), lastPushedMap, forks };
}

/** 这批变更（非空）的编号从哪到哪；用区间查，不把每个编号都列进条件 */
const idRangeOf = (changes: readonly AiaoRxChange[]): [number, number] =>
  changes.reduce<[number, number]>(
    ([least, most], { id }) => [Math.min(least, id), Math.max(most, id)],
    [changes[0].id, changes[0].id]
  );

/** 写事务内的同步记录与变更表 */
const progressRepositoriesIn = (executor: TransactionExecutor): PushProgressRepositories => ({
  syncRepository: executor.getRepository(AiaoRxSync) as unknown as LocalAiaoRxSyncRepository,
  changeRepository: executor.getRepository(AiaoRxChange) as unknown as LocalAiaoRxChangeRepository
});

/**
 * 写事务里复核：选取之后被 push 认领、或回执已落库的变更不能再撤销。
 *
 * @remarks
 * 撤销只给原变更打 `revertChangeId`、不产生可推出的补偿；放行一条已在飞或已推的变更，远端有、本地无，
 * 之后的 push 也不会再把这个差异送出去（见 `push-inflight.ts`）。选候选时读的认领快照到这里可能已经过期：
 * 中间隔着 change sequence 读取、适配器解析与写队列等待。
 *
 * 反方向由推送一侧守：push 先认领、再按同一口径复查待推变更（`rx-plugin-sync` 的 `planRepositoryPush`），
 * 那次复查排在本事务之后，读得到这里写下的撤销标记。认领早于本复核则这里中止，晚于则 push 那边剔除。
 */
const pushedSinceSelected = async (
  host: UndoRedoApplyHost,
  executor: TransactionExecutor,
  branchId: string,
  changes: readonly AiaoRxChange[]
): Promise<boolean> => {
  const { syncRepository, changeRepository } = progressRepositoriesIn(executor);
  const lastPushedMap = await fetchLastPushedMap(host, syncRepository, branchId);
  if (changes.some(change => isChangePushed(change, lastPushedMap))) return true;
  // 推到一半停下的：收下了回执，水位线还在它们前面
  const answered = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'id', operator: 'between', value: idRangeOf(changes) },
        { field: 'branchId', operator: '=', value: branchId },
        {
          combinator: 'or',
          rules: [
            { field: 'remoteId', operator: '!=', value: null },
            { field: 'rejectedAt', operator: '!=', value: null }
          ]
        }
      ]
    }
  });
  const selected = new Set(changes.map(({ id }) => id));
  return answered.some(({ id }) => selected.has(id));
};

/**
 * 在切换事务里复核选取时的前提。
 *
 * @returns 中止原因；前提全部仍成立时为 `null`
 */
const staleReasonOf = async (
  host: UndoRedoApplyHost,
  operation: 'undo' | 'redo',
  changes: readonly AiaoRxChange[],
  undoSession: ActiveUndoSession | undefined,
  { executor, targetBranchId }: SwitchBranchPrepareContext
): Promise<string | null> => {
  if (changes.some(change => change.branchId !== targetBranchId)) {
    return 'the current branch changed since the histories were selected';
  }
  const branchRepository = executor.getRepository(AiaoRxBranch) as unknown as LocalAiaoRxBranchRepository;
  const floor = inheritedFloorOf(await fetchChildForks(branchRepository, targetBranchId));
  if (undoSession !== undefined && !host.isUndoSessionCurrent(undoSession)) {
    return 'the undo session changed since the histories were selected';
  }
  if (changes.some(change => changePositionOf(change) <= floor)) {
    return 'the changes were inherited by a child branch since they were selected';
  }
  if (operation === 'undo' && (await pushedSinceSelected(host, executor, targetBranchId, changes))) {
    return 'the changes were claimed or pushed since they were selected';
  }
  if (operation === 'redo') {
    const passed = await fetchPassedByPush(host, progressRepositoriesIn(executor), targetBranchId, changes);
    if (passed.size > 0) return 'a push has passed the changes since they were selected';
  }
  return null;
};

/**
 * 撤销 / 重做这一批，级联改动记齐了没有。
 *
 * @remarks
 * 只有这几条后面的改动都撤销掉了，库才停在它们前后的那一刻，见 {@link logs_every_cascade}。
 *
 * 只认同一个事务里的：逐条保存的，SQLite 上被带动的下级自成一条，选几步撤销、重做时会漏掉它。
 */
const logsEveryCascade = async (executor: TransactionExecutor, changes: readonly AiaoRxChange[]): Promise<boolean> => {
  const [{ branchId, transactionId }] = changes;
  if (!transactionId || changes.some(change => change.transactionId !== transactionId)) return false;
  const [fromId] = idRangeOf(changes);
  return logs_every_cascade(
    { changeRepository: executor.getRepository(AiaoRxChange), syncRepository: executor.getRepository(AiaoRxSync) },
    { changes, ranges: [{ branchId: branchId!, fromId, stray: 'active' }] }
  );
};

/**
 * 应用 undo/redo：提取排序 → switchBranch actions → 元数据 → 身份检查 → 切分支 → 栈。
 *
 * undo 在 `adapter.switchBranch` 前必须做 session 对象身份检查。
 *
 * @remarks
 * 调用方按选候选时读到的子分支分叉点排除了被继承的变更（US-315），但从选候选到写入之间，
 * 另一个标签页可能刚从本分支建出子分支，这批变更就成了被继承的。写事务的前置钩子按事务内读到的
 * 子分支再判一次，撞上就回滚：什么也不写、栈不动，与撤销 / 重做停在分叉点同一个结果，原因由
 * `undoBarrier$` / `redoBarrier$` 给出。建分支与这次写入同在写队列里，二者只能一先一后。
 * 推送有没有越过这批变更同样再判一次（撤销见 {@link pushedSinceSelected}，重做见 {@link fetchPassedByPush}）。
 */
export async function applyUndoRedoHistories(
  host: UndoRedoApplyHost,
  operation: 'undo' | 'redo',
  histories: HistoryItem[],
  undoSession?: ActiveUndoSession
): Promise<void> {
  host.isUndoRedoInProgress = true;

  try {
    const tableSet = host.rx.worktreeTableSet;
    const changes = histories
      .flatMap(h => h.changes)
      .sort((a, b) => (operation === 'undo' ? b.id - a.id : a.id - b.id));

    const { adapter } = await host.rx.versionManager.getLocalRepositories();
    const actions = get_switch_version_actions(changes, operation === 'redo');
    const stateUpdatedAt = host.getNextRevertStateUpdatedAt(changes);
    let redoInvalidationFloor: number | null = null;

    if (operation === 'undo') {
      const seq = await adapter.getAiaoRxChangeSequence();
      const revertChangedAt = new Date();

      changes.forEach((change, index) => {
        const changeKey = `rx:AiaoRxChange:${change.id}`;
        const existingUpdate = actions.updates.get(changeKey) || { patch: {}, inversePatch: null };
        actions.updates.set(changeKey, {
          patch: {
            ...existingUpdate.patch,
            revertChangeId: seq + index + 1,
            revertChangedAt,
            updatedAt: stateUpdatedAt
          },
          inversePatch: existingUpdate.inversePatch
        });
      });
      actions.updateAiaoRxChangeSequence = seq + changes.length;
      // 写成功之后才抬水位：回滚了的话序列号没被占用，下一条本地变更正好落在水位之下，它的 redo 失效会被当成迟到通知跳过
      redoInvalidationFloor = seq + changes.length;
    } else {
      changes.forEach(change => {
        const changeKey = `rx:AiaoRxChange:${change.id}`;
        const existingUpdate = actions.updates.get(changeKey) || { patch: {}, inversePatch: null };
        actions.updates.set(changeKey, {
          patch: {
            ...existingUpdate.patch,
            revertChangeId: null,
            updatedAt: stateUpdatedAt
          },
          inversePatch: existingUpdate.inversePatch
        });
      });
    }

    if (undoSession !== undefined && !host.isUndoSessionCurrent(undoSession)) return;
    if (operation === 'undo' && undoSession === undefined) return;
    // undo/redo 是用户可感知的编辑，矩阵行 6 要求它**产生**单元（origin='undo_redo'）。
    declareTrustedWrite(adapter, {
      file: 'undo-redo-apply.ts',
      symbol: 'applyUndoRedoHistories',
      intent: TrustedWriteIntent.undo_redo
    });
    // 不传 branchId：回放只作用于当前分支。在事务外采样分支 id 会让这次写入在并发切换时
    // 把 activated 与全部触发器倒回旧分支（见 SwitchBranchOptions.branchId）。
    // 分支一动不动，前置条件：这批变更仍属于当前分支、此刻还没被子分支继承，也没被推送认领或越过。
    // `targetBranchId` 就是当前分支（见 staleReasonOf）。
    // 回滚靠抛错，判没判中靠标志：适配器的事务包装层可能改写异常身份，不拿错误对象做比较。
    let stale = false;
    const applying = adapter.switchBranch({
      actions,
      prepare: async context => {
        const reason = await staleReasonOf(host, operation, changes, undoSession, context);
        stale = reason !== null;
        if (stale) throw new AiaoRxError(`${operation} aborted: ${reason}`);
        // 在写事务里判断：选好候选到写入之间，另一个标签页可能刚拉取过
        actions.includesCascades = await logsEveryCascade(context.executor, changes);
      }
    });
    const settle = (): void => {
      if (redoInvalidationFloor !== null) host.redoInvalidationFloor = redoInvalidationFloor;
      host.pushableCountTrigger$.next(Date.now());
      host.setRevertStateWatermarks(changes, operation === 'undo', stateUpdatedAt);

      if (operation === 'redo') {
        host.removeFromRedoStack(histories);
        return;
      }
      if (
        tableSet === host.rx.worktreeTableSet &&
        undoSession !== undefined &&
        host.isUndoSessionCurrent(undoSession)
      ) {
        host.pushToRedoStack(histories);
      }
    };
    try {
      await settleCommitted(applying, settle);
    } catch (error) {
      if (!stale) throw error;
    }
  } finally {
    host.isUndoRedoInProgress = false;
  }
}

/**
 * 待推送变更的查询条件：当前分支上没撤销、没推上去，且落在有推送资格、水位线之后的仓库里
 *
 * @param rx - 数据库实例
 * @returns 条件；没连上、挂在可写检出位上、读不到当前分支或没有可推送的仓库时为 `null`（待推为空）
 *
 * @remarks
 * `pushableCount$` 的计数与 `pushableHistories$` 的清单都用它（US-317）：口径只有这一处，
 * 各拼一份的那一刻就是两个数对不上的那一刻。拿到回执的（`remoteId`、`rejectedAt`）要单独排除：推到一半停下时，
 * 水位线还没越过它们。
 */
export async function buildPendingPushWhere(rx: AiaoRx): Promise<RuleGroup<AiaoRxChange> | null> {
  const connected = await firstValueFrom(rx.connected$);
  // 挂在可写检出位上不同步（只有主检出位同步，US-314 B1.4b），推送一进门就抛：照分支累计只会显示一个推不出去的数（B2.1）。
  // 挂载一换，当前分支流跟着换、计数跟着重算，挂回主检出位就是主检出位的数
  if (!connected || !rx.worktreeTableSet.isMain) return null;

  const localAdapter = await firstValueFrom(rx.localAdapter$);
  const branch = await firstValueFrom(
    rx.entityManager.getRepository(AiaoRxBranch).findOne({ where: rx.worktreeTableSet.heldBranchWhere })
  );
  if (!branch) return null;

  const repoSyncs = await getLocalAiaoRxSyncRepository(localAdapter).find({
    where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branch.id }] }
  });
  const repoRules = buildPushableRepositoryRules(rx.config.entities, rx.entitySync, repoSyncs);
  if (repoRules.length === 0) return null;

  return {
    combinator: 'and',
    rules: [
      { field: 'branchId', operator: '=', value: branch.id },
      { field: 'revertChangeId', operator: '=', value: null },
      { field: 'remoteId', operator: '=', value: null },
      { field: 'rejectedAt', operator: '=', value: null },
      { combinator: 'or', rules: repoRules }
    ]
  };
}

/**
 * 按 repository 水位线异步刷新 pushableCount。
 *
 * 只有仍是最新那次刷新才有资格改写计数。失败字符串 `'[#updatePushableCount] error'` 不得改。
 *
 * @remarks
 * 数的是记录，不是变更行（{@link countAiaoRxChangeRecords}）：一次 `saveMany()` 是一个事务、一条记录，
 * 与操作历史的条数一致。条件见 {@link buildPendingPushWhere}。
 */
export async function updatePushableCount(host: UndoRedoApplyHost): Promise<void> {
  const generation = ++host.pushableGeneration;
  const publish = (count: number): void => {
    if (generation === host.pushableGeneration) {
      host.pushableCount$.next(count);
    }
  };

  try {
    const pending = await buildPendingPushWhere(host.rx);
    if (!pending) {
      publish(0);
      return;
    }
    const changeRepository = await getPendingPushRepository(host.rx);
    const count = await countAiaoRxChangeRecords(options => changeRepository.count(options), pending);

    publish(count);
  } catch (error) {
    if (!host.destroyed && !isAdapterShutdownError(error)) {
      console.error('[#updatePushableCount] error', error);
      host.errors$.next(error instanceof Error ? error : new Error(String(error)));
    }
    publish(0);
  }
}
