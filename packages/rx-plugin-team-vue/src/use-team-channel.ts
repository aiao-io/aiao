import type {
  TeamChangeEvent,
  TeamChannel,
  TeamChannelStatus,
  TeamPresence,
  TeamRevokeEvent
} from '@aiao/rx-plugin-team';
import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

/**
 * {@link useTeamChannel} 的返回值。
 *
 * @remarks
 * 字段与 `TeamChannelState` 一一对应，只是每一项各自装进 `ComputedRef`：成员可以安全解构，模板只读了 `presence` 时
 * `status` 的变化不会让它重新求值。
 *
 * 三端等价实现：Angular `useTeamChannel`（`Signal`）、React `useTeamChannel`（渲染快照），字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export interface TeamChannelResource {
  /** 加入状态。 */
  readonly status: ComputedRef<TeamChannelStatus>;
  /** 在线会话的全集：失去 read 的成员已去掉；频道登记了在线字段时每个会话带 `fields`（US-343）。 */
  readonly presence: ComputedRef<readonly TeamPresence[]>;
  /** 最近一次变更通知（上传之后的 `refs` 不带修订号，`revision` 为 null）。 */
  readonly lastChange: ComputedRef<TeamChangeEvent | null>;
  /** 最近一次撤权事件（`keepsRead` 写明其中仍持有 read 的成员）。 */
  readonly lastRevocation: ComputedRef<TeamRevokeEvent | null>;
  /** 收到过点名本会话成员、且他失去了 read 的撤权事件（只被降级不算，US-343）。 */
  readonly revoked: ComputedRef<boolean>;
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
 * ```vue
 * <script lang="ts" setup>
 * const { presence } = useTeamChannel(channel);
 * </script>
 *
 * <template>
 *   <Avatar v-for="member in presence" :key="member.sessionId" :user="member.userId" :record="member.recordId" />
 * </template>
 * ```
 *
 * @remarks
 * 必须在 setup（或别的 effect 作用域）里调用：订阅随当前作用域销毁自动退订。状态流由 BehaviorSubject 支撑，订阅当场就覆盖初值。
 *
 * @public
 */
export function useTeamChannel(channel: TeamChannelSource): TeamChannelResource {
  const state = shallowRef(channel.snapshot);
  const subscription = channel.state$.subscribe(next => {
    state.value = next;
  });
  onScopeDispose(() => subscription.unsubscribe());
  return {
    status: computed(() => state.value.status),
    presence: computed(() => state.value.presence),
    lastChange: computed(() => state.value.lastChange),
    lastRevocation: computed(() => state.value.lastRevocation),
    revoked: computed(() => state.value.revoked)
  };
}
