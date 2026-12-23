import type { TeamChannel, TeamChannelState } from '@aiao/rx-plugin-team';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * {@link useTeamChannel} 在当前 render 返回的团队频道快照。
 *
 * @remarks
 * 字段与 `TeamChannelState` 一一对应：`status`、`presence`、`lastChange`、`lastRevocation`、`revoked`，取值就是普通只读值。
 * 状态没变时引用稳定（同一个对象跨 render 复用），可以放进 `useEffect` / `useMemo` 的依赖数组。US-343 起：`presence` 去掉了
 * 失去 read 的成员，频道登记了在线字段时每个会话带 `fields`；`lastChange.revision` 在上传之后的 `refs` 通知里为 null；
 * `lastRevocation.keepsRead` 写明其中仍持有 read 的成员；`revoked` 只在本会话的成员失去 read 时为真（只被降级不算）。
 *
 * 三端等价实现：Angular `useTeamChannel`（每个字段一个 `Signal`）、Vue `useTeamChannel`（每个字段一个 `ComputedRef`），
 * 字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export type TeamChannelResource = Readonly<TeamChannelState>;

/** 绑定只读频道的状态流与当前快照：传 `TeamChannel` 本身即可。 */
export type TeamChannelSource = Pick<TeamChannel, 'state$' | 'snapshot'>;

/**
 * 订阅团队私有频道的状态：加入状态、在线成员、最近一次变更通知与撤权事件。
 *
 * @param channel - 团队频道（`team.channel(teamId, session)`，加入与离开由应用控制）
 * @returns 见 {@link TeamChannelResource}
 *
 * @example
 * ```tsx
 * const state = useTeamChannel(channel);
 *
 * return state.presence.map(member => <Avatar key={member.sessionId} user={member.userId} record={member.recordId} />);
 * ```
 *
 * @remarks
 * 走 `useSyncExternalStore`：状态源在 React 之外（RxJS 流），`getSnapshot` 读频道自己缓存的那份对象，挂载当场就是真值，
 * 不会先渲染一帧初值。
 *
 * @public
 */
export const useTeamChannel = (channel: TeamChannelSource): TeamChannelResource => {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const subscription = channel.state$.subscribe(onStoreChange);
      return () => subscription.unsubscribe();
    },
    [channel]
  );
  const getSnapshot = useCallback(() => channel.snapshot, [channel]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
};
