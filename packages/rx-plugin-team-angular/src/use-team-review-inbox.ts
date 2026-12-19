import type { TeamCommitError, TeamPullListItem, TeamReviewInbox, TeamReviewInboxStatus } from '@aiao/rx-plugin-team';
import { computed, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';

/**
 * {@link useTeamReviewInbox} 的返回值。
 *
 * @remarks
 * 字段与 `TeamReviewInboxState` 一一对应，只是每一项各自装进 `Signal`：模板只读了 `items` 时，`error` 的变化不会让它重新求值。
 *
 * 三端等价实现：React `useTeamReviewInbox`（渲染快照）、Vue `useTeamReviewInbox`（`ComputedRef`），字段名与语义完全一致，
 * 只是容器形态不同。
 *
 * @public
 */
export interface TeamReviewInboxResource {
  /** 进行中的操作：`idle` 或 `loading`。 */
  readonly status: Signal<TeamReviewInboxStatus>;
  /** 能批准、尚未批准的打开着的 PR，每条带服务端判定的入口；还没读到为 `null`。 */
  readonly items: Signal<readonly TeamPullListItem[] | null>;
  /** 上一次读取的错误（错误码与命令入口一致）；下一次开始时清空。 */
  readonly error: Signal<TeamCommitError | null>;
}

/** 绑定只读收件箱的状态流与当前快照：传 `TeamReviewInbox` 本身即可。 */
export type TeamReviewInboxSource = Pick<TeamReviewInbox, 'state$' | 'snapshot'>;

/**
 * 订阅一个分区里当前用户的审核收件箱（US-342）：能批准、尚未批准的打开着的 PR 与读取的错误。什么时候重读由应用决定
 * （调收件箱的 `refresh()`，比如团队频道的 `changed` 带 `pulls` 时）。
 *
 * @param inbox - 审核收件箱（`team.inbox({ teamId, appId })`）
 * @returns 见 {@link TeamReviewInboxResource}
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     @for (item of inbox.items() ?? []; track item.pull.pullId) { <li>{{ item.pull.title }}</li> }
 *   `
 * })
 * export class ReviewInbox {
 *   readonly source = inject(TEAM_REVIEW_INBOX);
 *   readonly inbox = useTeamReviewInbox(this.source);
 * }
 * ```
 *
 * @remarks
 * 必须在 Angular 注入上下文中调用：订阅挂在当前注入上下文的销毁钩子上，组件销毁时自动退订。状态流由 BehaviorSubject 支撑，
 * 订阅当场同步交出当前快照。
 *
 * @public
 */
export function useTeamReviewInbox(inbox: TeamReviewInboxSource): TeamReviewInboxResource {
  const state = toSignal(inbox.state$, { requireSync: true });
  return {
    status: computed(() => state().status),
    items: computed(() => state().items),
    error: computed(() => state().error)
  };
}
