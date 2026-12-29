/**
 * @fileoverview 切分支的增量在切换事务里是否仍然成立。
 *
 * @remarks
 * {@link VersionManager.switchBranch} 在事务外按变更日志算好「从来源分支到目标分支要落的增删改」，再交给
 * `adapter.switchBranch()` 在一笔事务里套用。两步之间库并不独占：这时落进来的一次普通写入记在来源分支上（变更日志与
 * 工作树条目都对），算好的增量却没有它——来源分支上没改过的行，写入的值留在目标分支的投影上；改过的行，增量按旧的
 * 前像把它撤回，切回来源分支时这次写入不见了。平台对调用方报的都是成功。
 *
 * 所以切换事务的前置钩子里用执行器上的仓库再算一次增量（{@link compute_switch_branch_actions} 本就为执行器写成），
 * 与要套用的那份比指纹：一致才往下走；不一致就整笔回滚（此刻一行都还没动），带着事务里算出的新增量交给调用方重来。
 * 增量是变更日志、分支行与同步记录的纯函数，事务里读到的就是这笔事务会改的现场，因此「指纹一致」就是「套用的增量对得上现场」。
 *
 * Admin 的阶段 0 技术验证（V4）在浏览器里踩中这段窗口：整段落在 `switchBranch()` 进行中的保存，106 次里 36 次既不在
 * 主干也不在分支上。
 */
import type { AiaoRx, SwitchVersionActions, TransactionExecutor, WorktreeTableSet } from '@aiao/rx';
import { AiaoRxBranch, AiaoRxChange, AiaoRxError, AiaoRxSync } from '@aiao/rx';
import { compute_switch_branch_actions } from './switch-branch-actions.js';
import { keep_table_set_actions } from './table-set-scope.js';

/**
 * 一次切换最多按事务里算出的新增量重来几次。
 *
 * @remarks
 * 每次重来只留下两笔事务之间那一小段窗口（新增量是在上一笔事务里算的），连续五次都有写入落进来，说明库正被高频写入，
 * 这时拒绝这次切换（零写入）比继续抢更好：调用方看到的是一个可以重试的错误，而不是丢掉的修改。
 */
export const MAX_SWITCH_ACTION_ATTEMPTS = 5;

/**
 * 切换事务开始之前有写入落进来，事务外算好的增量已经对不上现场；这笔事务一行没动就回滚了。
 *
 * @remarks
 * `switchBranch()` 自己接住它，按 {@link BranchSwitchInterruptedError.fresh} 重来；连续
 * {@link MAX_SWITCH_ACTION_ATTEMPTS} 次都这样才原样抛给调用方。调用方收到时分支没有切换、没有任何写入丢失，可以直接重试。
 */
export class BranchSwitchInterruptedError extends AiaoRxError {
  /**
   * @param targetBranchId - 没切成的目标分支
   * @param attempts - 已经试了几次
   * @param fresh - 这笔事务里按现场算出的增量，下一次照它套用
   */
  constructor(
    readonly targetBranchId: string,
    readonly attempts: number,
    readonly fresh: SwitchVersionActions
  ) {
    super(
      `切到分支 ${targetBranchId} 时库里一直有写入落进来（已试 ${attempts} 次），这次切换没有发生、没有修改丢失，请稍后重试`
    );
    this.name = 'BranchSwitchInterruptedError';
    Object.setPrototypeOf(this, BranchSwitchInterruptedError.prototype);
  }
}

/**
 * 增量的规范化指纹：三张表按键排序，序列号与级联改动记齐了没有原样，`bigint` 写成带 `n` 的字符串。
 *
 * @param actions - 切分支增量
 * @returns 内容相同则相同的字符串
 *
 * @internal
 */
export const switch_actions_fingerprint = (actions: SwitchVersionActions): string =>
  JSON.stringify(
    {
      inserts: [...actions.inserts].sort(([a], [b]) => a.localeCompare(b)),
      updates: [...actions.updates].sort(([a], [b]) => a.localeCompare(b)),
      deletes: [...actions.deletes].sort(([a], [b]) => a.localeCompare(b)),
      sequence: actions.updateAiaoRxChangeSequence ?? null,
      includesCascades: actions.includesCascades === true
    },
    (_key, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value)
  );

/** {@link assert_switch_actions_fresh} 要的切换参数 */
export interface SwitchActionsFreshnessPlan {
  /** 目标分支 */
  readonly branchId: string;
  /** 起点分支：主检出位上省略（取激活的那一条），可写检出位上是那套表持有的分支 */
  readonly fromBranchId: string | undefined;
  /** 本实例挂的那套表 */
  readonly tableSet: WorktreeTableSet;
}

/**
 * 在切换事务里核对要套用的增量仍然对得上现场，对不上就抛 {@link BranchSwitchInterruptedError}（带新增量）。
 *
 * @param rx - 实例
 * @param executor - 切换事务的执行器
 * @param planned - 要套用的增量（已按表集筛过）
 * @param plan - 目标、起点与表集
 * @param attempt - 这是第几次
 * @throws {@link BranchSwitchInterruptedError} 现场已变
 *
 * @internal
 */
export const assert_switch_actions_fresh = async (
  rx: AiaoRx,
  executor: TransactionExecutor,
  planned: SwitchVersionActions,
  plan: SwitchActionsFreshnessPlan,
  attempt: number
): Promise<void> => {
  const readers = {
    branchRepository: executor.getRepository(AiaoRxBranch),
    changeRepository: executor.getRepository(AiaoRxChange),
    syncRepository: executor.getRepository(AiaoRxSync),
    findMetadata: (entity: string, namespace: string) => rx.schemaManager.getEntityMetadata(entity, namespace)
  };
  const fresh = keep_table_set_actions(
    rx,
    await compute_switch_branch_actions(readers, plan.branchId, plan.fromBranchId),
    plan.tableSet
  );
  if (switch_actions_fingerprint(fresh) !== switch_actions_fingerprint(planned)) {
    throw new BranchSwitchInterruptedError(plan.branchId, attempt, fresh);
  }
};
