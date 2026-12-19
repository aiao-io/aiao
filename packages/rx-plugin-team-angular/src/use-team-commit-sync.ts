import {
  teamCommitLandingOf,
  type TeamCommitLanding,
  type TeamCommitPullResult,
  type TeamCommitPushResult,
  type TeamCommitSync,
  type TeamCommitSyncStatus
} from '@aiao/rx-plugin-team';
import { computed, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';

/**
 * {@link useTeamCommitSync} 的返回值。
 *
 * @remarks
 * 字段与 `TeamCommitSyncState` 一一对应，只是每一项各自装进 `Signal`：模板只读了 `status` 时，`lastPull` 的变化不会让它重新求值。
 * 另有 `landing`（US-336）：由 `lastPull` 按 `teamCommitLandingOf` 推出的落地结果。
 *
 * 三端等价实现：React `useTeamCommitSync`（渲染快照）、Vue `useTeamCommitSync`（`ComputedRef`），字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export interface TeamCommitSyncResource {
  /** 进行中的操作：`idle`、`pushing` 或 `pulling`。 */
  readonly status: Signal<TeamCommitSyncStatus>;
  /** 上一次推送的结果。 */
  readonly lastPush: Signal<TeamCommitPushResult | null>;
  /** 上一次拉取的结果。 */
  readonly lastPull: Signal<TeamCommitPullResult | null>;
  /** 上一次操作抛出的错误；下一次开始时清空。 */
  readonly error: Signal<Error | null>;
  /** 上一次拉取的落地结果（US-336）：回到主干、哪条本机分支已合并、有没有未推送修改；不带 `landing` 的拉取为 `null`。 */
  readonly landing: Signal<TeamCommitLanding | null>;
}

/** 绑定只读交换的状态流与当前快照：传 `TeamCommitSync` 本身即可。 */
export type TeamCommitSyncSource = Pick<TeamCommitSync, 'state$' | 'snapshot'>;

/**
 * 订阅提交交换的状态：进行中的推送或拉取、上一次的结果与错误。
 *
 * @param sync - 提交交换（`team.commitSync({ teamId, appId })`，推送与拉取由应用调用）
 * @returns 见 {@link TeamCommitSyncResource}
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     <button [disabled]="sync.status() !== 'idle'" (click)="push()">上传</button>
 *     @if (sync.lastPush()?.ok === false) { <p>别人先推进了这条分支，请另存为新分支</p> }
 *   `
 * })
 * export class PushButton {
 *   readonly exchange = inject(TEAM_COMMIT_SYNC);
 *   readonly sync = useTeamCommitSync(this.exchange);
 * }
 * ```
 *
 * @remarks
 * 必须在 Angular 注入上下文中调用：订阅挂在当前注入上下文的销毁钩子上，组件销毁时自动退订。状态流由 BehaviorSubject 支撑，
 * 订阅当场同步交出当前快照。
 *
 * @public
 */
export function useTeamCommitSync(sync: TeamCommitSyncSource): TeamCommitSyncResource {
  const state = toSignal(sync.state$, { requireSync: true });
  return {
    status: computed(() => state().status),
    lastPush: computed(() => state().lastPush),
    lastPull: computed(() => state().lastPull),
    error: computed(() => state().error),
    landing: computed(() => teamCommitLandingOf(state().lastPull))
  };
}
