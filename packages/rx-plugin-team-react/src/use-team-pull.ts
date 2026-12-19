import type { TeamPullSession, TeamPullSessionState } from '@aiao/rx-plugin-team';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * {@link useTeamPull} 在当前 render 返回的数据 PR 快照。
 *
 * @remarks
 * 字段与 `TeamPullSessionState` 一一对应：`status`、`view`、`can`（调用者的入口，服务端按同一份规则判定）、`blockers`（合并的
 * 阻塞原因）、`lastMerge` 与 `error`，取值就是普通只读值。状态没变时引用稳定（同一个对象跨 render 复用）。
 *
 * 三端等价实现：Angular `useTeamPull`（每个字段一个 `Signal`）、Vue `useTeamPull`（每个字段一个 `ComputedRef`），
 * 字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export type TeamPullResource = Readonly<TeamPullSessionState>;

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
 * ```tsx
 * const pull = useTeamPull(session);
 *
 * return (
 *   <>
 *     {pull.can.approve && <button onClick={() => session.approve()}>批准</button>}
 *     {pull.can.merge && <button onClick={() => session.merge()}>合并</button>}
 *     {pull.error && <p>{pull.error.code}</p>}
 *   </>
 * );
 * ```
 *
 * @remarks
 * 走 `useSyncExternalStore`：状态源在 React 之外（RxJS 流），`getSnapshot` 读会话自己缓存的那份对象，挂载当场就是真值。
 *
 * @public
 */
export const useTeamPull = (session: TeamPullSource): TeamPullResource => {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const subscription = session.state$.subscribe(onStoreChange);
      return () => subscription.unsubscribe();
    },
    [session]
  );
  const getSnapshot = useCallback(() => session.snapshot, [session]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
};
