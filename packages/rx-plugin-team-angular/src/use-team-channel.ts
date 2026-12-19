import type {
  TeamChangeEvent,
  TeamChannel,
  TeamChannelStatus,
  TeamPresence,
  TeamRevokeEvent
} from '@aiao/rx-plugin-team';
import { computed, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';

/**
 * {@link useTeamChannel} 的返回值。
 *
 * @remarks
 * 字段与 `TeamChannelState` 一一对应，只是每一项各自装进 `Signal`：模板只读了 `presence` 时，`status` 的变化不会让它重新求值。
 *
 * 三端等价实现：React `useTeamChannel`（渲染快照）、Vue `useTeamChannel`（`ComputedRef`），字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export interface TeamChannelResource {
  /** 加入状态。 */
  readonly status: Signal<TeamChannelStatus>;
  /** 在线会话的全集：失去 read 的成员已去掉；频道登记了在线字段时每个会话带 `fields`（US-343）。 */
  readonly presence: Signal<readonly TeamPresence[]>;
  /** 最近一次变更通知（上传之后的 `refs` 不带修订号，`revision` 为 null）。 */
  readonly lastChange: Signal<TeamChangeEvent | null>;
  /** 最近一次撤权事件（`keepsRead` 写明其中仍持有 read 的成员）。 */
  readonly lastRevocation: Signal<TeamRevokeEvent | null>;
  /** 收到过点名本会话成员、且他失去了 read 的撤权事件（只被降级不算，US-343）。 */
  readonly revoked: Signal<boolean>;
}

/** 绑定只读频道的状态流与当前快照：传 `TeamChannel` 本身即可。 */
export type TeamChannelSource = Pick<TeamChannel, 'state$' | 'snapshot'>;

/**
 * 订阅团队私有频道的状态：加入状态、在线成员、最近一次变更通知与撤权事件。
 *
 * @param channel - 团队频道（`team.channel(teamId, session)`，加入与离开由应用控制）
 * @returns 见 {@link TeamChannelResource}
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     @for (member of team.presence(); track member.sessionId) {
 *       <app-avatar [user]="member.userId" [record]="member.recordId" />
 *     }
 *   `
 * })
 * export class TeamPresenceBar {
 *   readonly team = useTeamChannel(inject(TEAM_CHANNEL));
 * }
 * ```
 *
 * @remarks
 * 必须在 Angular 注入上下文中调用：订阅挂在当前注入上下文的销毁钩子上，组件销毁时自动退订。状态流由 BehaviorSubject 支撑，
 * 订阅当场同步交出当前快照；频道已结束（`dispose()`）时状态流不再交出值，初值取频道的当前快照，停在最后的快照，与 React / Vue 一致。
 *
 * @public
 */
export function useTeamChannel(channel: TeamChannelSource): TeamChannelResource {
  const state = toSignal(channel.state$, { initialValue: channel.snapshot });
  return {
    status: computed(() => state().status),
    presence: computed(() => state().presence),
    lastChange: computed(() => state().lastChange),
    lastRevocation: computed(() => state().lastRevocation),
    revoked: computed(() => state().revoked)
  };
}
