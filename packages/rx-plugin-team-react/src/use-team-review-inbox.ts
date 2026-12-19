import type { TeamReviewInbox, TeamReviewInboxState } from '@aiao/rx-plugin-team';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * {@link useTeamReviewInbox} 在当前 render 返回的审核收件箱快照。
 *
 * @remarks
 * 字段与 `TeamReviewInboxState` 一一对应：`status`、`items`（调用者能批准、尚未批准的打开着的 PR，每条带服务端判定的入口；
 * 还没读到为 `null`）与 `error`，取值就是普通只读值。状态没变时引用稳定（同一个对象跨 render 复用）。
 *
 * 三端等价实现：Angular `useTeamReviewInbox`（每个字段一个 `Signal`）、Vue `useTeamReviewInbox`（每个字段一个 `ComputedRef`），
 * 字段名与语义完全一致，只是容器形态不同。
 *
 * @public
 */
export type TeamReviewInboxResource = Readonly<TeamReviewInboxState>;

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
 * ```tsx
 * const inbox = useTeamReviewInbox(reviewInbox);
 *
 * return (
 *   <ul>
 *     {inbox.items?.map(item => <li key={item.pull.pullId}>{item.pull.title}</li>)}
 *   </ul>
 * );
 * ```
 *
 * @remarks
 * 走 `useSyncExternalStore`：状态源在 React 之外（RxJS 流），`getSnapshot` 读收件箱自己缓存的那份对象，挂载当场就是真值。
 *
 * @public
 */
export const useTeamReviewInbox = (inbox: TeamReviewInboxSource): TeamReviewInboxResource => {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const subscription = inbox.state$.subscribe(onStoreChange);
      return () => subscription.unsubscribe();
    },
    [inbox]
  );
  const getSnapshot = useCallback(() => inbox.snapshot, [inbox]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
};
