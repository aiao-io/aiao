import type {
  TeamCommitError,
  TeamMergeBlocker,
  TeamMergeReceipt,
  TeamPullEntries,
  TeamPullSession,
  TeamPullSessionStatus,
  TeamPullView
} from '@aiao/rx-plugin-team';
import { computed, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';

/**
 * {@link useTeamPull} 的返回值。
 *
 * @remarks
 * 字段与 `TeamPullSessionState` 一一对应，只是每一项各自装进 `Signal`：模板只读了 `can` 时，`view` 里别的变化不会让它重新求值。
 *
 * 三端等价实现：React `useTeamPull`（渲染快照）、Vue `useTeamPull`（`ComputedRef`），字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export interface TeamPullResource {
  /** 进行中的操作：`idle`、`loading` 或 `working`。 */
  readonly status: Signal<TeamPullSessionStatus>;
  /** 读到的 PR：当前候选、审核历史、阶段进度、阻塞原因与调用者的入口；还没读到为 `null`。 */
  readonly view: Signal<TeamPullView | null>;
  /** 调用者的入口：服务端按同一份规则判定；还没读到时全部为 `false`。 */
  readonly can: Signal<TeamPullEntries>;
  /** 合并的阻塞原因。 */
  readonly blockers: Signal<readonly TeamMergeBlocker[]>;
  /** 上一次合并的回执。 */
  readonly lastMerge: Signal<TeamMergeReceipt | null>;
  /** 上一次操作的错误（错误码与命令入口一致）；下一次开始时清空。 */
  readonly error: Signal<TeamCommitError | null>;
}

/** 绑定只读会话的状态流与当前快照：传 `TeamPullSession` 本身即可。 */
export type TeamPullSource = Pick<TeamPullSession, 'state$' | 'snapshot'>;

/**
 * 订阅一个数据 PR 的会话（US-322）：读到的 PR、调用者的入口、阻塞原因、上一次合并的回执与错误。命令（生成候选、批准、
 * 要求修改、撤销、合并、关闭、重开，US-338 的一步送审、一键合并、批准并合并与开关自动合并，以及 US-339 的刷新过期的候选、
 * 改标题与描述、转草稿或待审核与改指来源）由应用直接调会话的方法；对应的入口在 `can` 里（`refreshCandidate`、`edit`、
 * `convertToDraft`、`markReady`、`retarget`）。
 *
 * @param session - 数据 PR 的会话（`team.pull({ teamId, appId }, pullId)`）
 * @returns 见 {@link TeamPullResource}
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     @if (pull.can().approve) { <button (click)="session.approve()">批准</button> }
 *     @if (pull.can().merge) { <button (click)="session.merge()">合并</button> }
 *   `
 * })
 * export class PullPanel {
 *   readonly session = inject(TEAM_PULL);
 *   readonly pull = useTeamPull(this.session);
 * }
 * ```
 *
 * @remarks
 * 必须在 Angular 注入上下文中调用：订阅挂在当前注入上下文的销毁钩子上，组件销毁时自动退订。状态流由 BehaviorSubject 支撑，
 * 订阅当场同步交出当前快照。
 *
 * @public
 */
export function useTeamPull(session: TeamPullSource): TeamPullResource {
  const state = toSignal(session.state$, { requireSync: true });
  return {
    status: computed(() => state().status),
    view: computed(() => state().view),
    can: computed(() => state().can),
    blockers: computed(() => state().blockers),
    lastMerge: computed(() => state().lastMerge),
    error: computed(() => state().error)
  };
}
