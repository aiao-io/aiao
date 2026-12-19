import {
  teamCommitLandingOf,
  type TeamCommitLanding,
  type TeamCommitSync,
  type TeamCommitSyncState
} from '@aiao/rx-plugin-team';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

/**
 * {@link useTeamCommitSync} 在当前 render 返回的提交交换快照。
 *
 * @remarks
 * 字段与 `TeamCommitSyncState` 一一对应：`status`、`lastPush`、`lastPull`、`error`，取值就是普通只读值；另有 `landing`
 * （US-336）：由 `lastPull` 按 `teamCommitLandingOf` 推出的落地结果。
 * 状态没变时引用稳定（同一个对象跨 render 复用），可以放进 `useEffect` / `useMemo` 的依赖数组。
 *
 * 三端等价实现：Angular `useTeamCommitSync`（每个字段一个 `Signal`）、Vue `useTeamCommitSync`（每个字段一个 `ComputedRef`），
 * 字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export type TeamCommitSyncResource = Readonly<
  TeamCommitSyncState & {
    /** 上一次拉取的落地结果（US-336）：回到主干、哪条本机分支已合并、有没有未推送修改；不带 `landing` 的拉取为 `null`。 */
    landing: TeamCommitLanding | null;
  }
>;

/** 绑定只读交换的状态流与当前快照：传 `TeamCommitSync` 本身即可。 */
export type TeamCommitSyncSource = Pick<TeamCommitSync, 'state$' | 'snapshot'>;

/**
 * 订阅提交交换的状态：进行中的推送或拉取、上一次的结果与错误。
 *
 * @param sync - 提交交换（`team.commitSync({ teamId, appId })`，推送与拉取由应用调用）
 * @returns 见 {@link TeamCommitSyncResource}
 *
 * @example
 * ```tsx
 * const state = useTeamCommitSync(sync);
 *
 * return (
 *   <button disabled={state.status !== 'idle'} onClick={() => sync.push({ ref, expectedHead })}>
 *     上传
 *   </button>
 * );
 * ```
 *
 * @remarks
 * 走 `useSyncExternalStore`：状态源在 React 之外（RxJS 流），`getSnapshot` 读交换自己缓存的那份对象，挂载当场就是真值，
 * 不会先渲染一帧初值。
 *
 * @public
 */
export const useTeamCommitSync = (sync: TeamCommitSyncSource): TeamCommitSyncResource => {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const subscription = sync.state$.subscribe(onStoreChange);
      return () => subscription.unsubscribe();
    },
    [sync]
  );
  const getSnapshot = useCallback(() => sync.snapshot, [sync]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useMemo(() => ({ ...state, landing: teamCommitLandingOf(state.lastPull) }), [state]);
};
