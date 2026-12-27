/**
 * @fileoverview 同步插件向历史插件借的那一小块面
 *
 * US-025 阶段 D 把推拉同步从 `@aiao/rx-plugin-history` 切到
 * `@aiao/rx-plugin-sync` 之后，两边仍有一条**单向**耦合：一次 pull / push 结束时，
 * undo 边界要作废、待拉计数要结算 —— 这些状态的主人是 {@link HistoryManager}，
 * 而触发时机只有同步侧知道。
 *
 * 因此不把 {@link HistoryManager} 整个交出去，只交这一张接口：
 *
 * - 方向是单向的。同步插件 `inject: ['plugin:history']`，历史插件对同步插件一无所知，
 *   `@aiao/rx-plugin-history` 的 `dependencies` 里也不会出现同步包 —— 否则两包互指。
 * - 面是窄的。全部围绕「一次同步往返结束后历史该怎么变」，不透出 undo 栈、
 *   redo 栈、作用域 API 这些同步侧根本不该碰的东西。
 * - 结算口径留在历史侧。{@link SyncHistoryBridge.settlePull} 收 `PullOptions` /
 *   `PullResult` 原件，「这次算不算完整同步」由 `pullable-count.ts` 判定；
 *   同步侧不复制一份判据，两边也就不会漂。
 */

import type { PullOptions, PullResult } from '@aiao/rx';
import type { HistoryManager } from './HistoryManager.js';
import { isCompletePull } from './pullable-count.js';
import type { PushInFlightRegistry } from './push-inflight.js';

/**
 * 同步插件可见的历史侧能力。
 *
 * @remarks
 * 由 `VersionManager.syncBridge` 提供，`SyncManager` 在构造时接过去。
 *
 * @internal
 */
export interface SyncHistoryBridge {
  /**
   * 「哪些变更此刻正在飞往远端」的登记处。
   *
   * @remarks
   * push 与 undo 唯一的会合点，主人是 {@link VersionManager} —— undo 侧经
   * `rx.versionManager.pushInFlight` 读它，push 侧经本桥认领区间；QueryCache 的离线补发同样认领。
   * 两边读的必须是同一个实例，见 {@link PushInFlightRegistry}。
   */
  readonly pushInFlight: PushInFlightRegistry;

  /**
   * 在可重入同步上下文中执行：期间产生的本地写入不进 undo/redo 栈。
   *
   * @param fn - 同步动作
   */
  syncing<T>(fn: () => Promise<T>): Promise<T>;

  /** 与远端合并之后清空当前分支的 undo/redo —— 合并前的内容已经 undo 不回去了 */
  clearUndoHistory(): void;

  /**
   * 清空当前分支的重做栈，撤销不动。推送被拒、退回远端的那一步进了变更日志之后调。
   *
   * @remarks
   * 重做沿用变更原来的编号，会排在退回的那一条前面：重做之后切换分支，照日志重放得出的就是另一种结果。
   */
  clearRedoHistory(): void;

  /**
   * 推送进度变了：撤销与重做的视图照现在的水位线和在飞认领重查一次。QueryCache 的离线补发放开认领之后调，成功失败都调。
   *
   * @remarks
   * 推送和拉取派仓库同步事件，历史侧自己听得到；补发不派，不重查的话按钮要白点一次才变。
   */
  refreshPushProgress(): void;

  /**
   * 捕获来源分支当前撤销会话；回调在换挂后仍只使该代会话失效。
   *
   * @param branchId - 同步读取的来源分支
   * @returns 来源分支的失效回调
   */
  captureUndoHistory(branchId: string): () => void;

  /**
   * pull 开始前签发结算令牌。
   *
   * @returns 令牌，交回 {@link settlePull} / {@link settleAbortedPull} /
   * {@link reconcilePullableCount}
   *
   * @remarks
   * 必须在真正发起 pull **之前**取：拉取期间到达的远端事件描述的是快照之后的新变更，
   * 结算时要能看出来，否则「完整同步」的归零会把它们一起吞掉。
   */
  beginPullableSettlement(): number;

  /**
   * 按一次成功 pull 的实际覆盖范围结算待拉计数。
   *
   * @param token - {@link beginPullableSettlement} 签发的令牌
   * @param options - 发起 pull 时的选项
   * @param result - pull 的结果
   */
  settlePull(token: number, options: PullOptions | undefined, result: PullResult): void;

  /**
   * 按一次抛错 pull 已落库的部分结算待拉计数。
   *
   * @param token - {@link beginPullableSettlement} 签发的令牌
   * @param pulled - 抛错前已经真实落库的记录数（`pulledRecords`），一条都没落时传 0
   *
   * @remarks
   * 令牌必须收回，否则代次永远停在旧值，后续结算全被判成「并发」。
   */
  settleAbortedPull(token: number, pulled: number): void;

  /**
   * 用远端水位线校准待拉计数。
   *
   * @param token - {@link beginPullableSettlement} 签发的令牌
   * @param count - 按各仓库持久化水位线算出的待拉总数
   * @returns 用上了为 `true`；令牌签发之后有 pull 结算过（或会话重置）时为 `false`：
   * 这次数的是拉取之前的游标，计数不动，调用方该重算（US-233）
   */
  reconcilePullableCount(token: number, count: number): boolean;

  /**
   * 远端事件到达时按记录累加待拉计数：同一结算窗口里同一事务只计一次（US-226）。
   *
   * @param changes - 本次事件里属于当前激活分支的变更
   */
  incrementPullableRecords(changes: readonly { readonly transactionId?: string | null }[]): void;
}

/**
 * 造一座桥。
 *
 * @param historyManager - 取当前 {@link HistoryManager} 的闭包
 * @param pushInFlight - 飞行登记处
 *
 * @remarks
 * 第一个参数是闭包而不是实例：`VersionManager` 在 `init()` 里会重建
 * {@link HistoryManager}（上一纪元 destroy 过），桥若捏着旧实例，重连后所有结算
 * 都会打进一个已经拆掉事件总线的管理器。
 *
 * @internal
 */
export const createSyncHistoryBridge = (
  historyManager: () => HistoryManager,
  pushInFlight: PushInFlightRegistry
): SyncHistoryBridge => ({
  pushInFlight,
  syncing: fn => historyManager().syncing(fn),
  clearUndoHistory: () => historyManager().clearUndoHistory(),
  clearRedoHistory: () => historyManager().clearRedoStack(),
  refreshPushProgress: () => historyManager().refreshPushProgress(),
  captureUndoHistory: branchId => historyManager().captureUndoHistory(branchId),
  beginPullableSettlement: () => historyManager().beginPullableSettlement(),
  settlePull: (token, options, result) =>
    historyManager().settlePullableCount(token, {
      complete: isCompletePull(options, result),
      pulled: result.pulledRecords
    }),
  settleAbortedPull: (token, pulled) => historyManager().settlePullableCount(token, { complete: false, pulled }),
  reconcilePullableCount: (token, count) => historyManager().reconcilePullableCount(token, count),
  incrementPullableRecords: changes => historyManager().incrementPullableRecords(changes)
});
