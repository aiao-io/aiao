/**
 * 三端根组件的换号跟随（ADMIN-US-222 AC#4，ADMIN-US-267 改写）：本机工作台库下线之后，换号判定不再拿本机库的身份与会话比对，改为与
 * 本页正在持有的账号比对——本页的同步工作台内核按这个账号打开它的工作台副本（`databaseIdentityFor(userId)`），所以它就是内核持有的身份。
 * 轻量入口导出，不导入同步工作台内核，不把协作代码带进首屏。
 */

/** 跟随用到的全局会话成员（`AuthSession` 的子集）。 */
export interface FollowedSession extends EventTarget {
  readonly user: { readonly id: string } | null;
}

/** 身份变化时根组件要做的事。 */
export interface AccountFollowHandlers {
  /** 退出账号或会话失效：带着当前地址回到登录页 */
  readonly signedOut: () => void;
  /** 换成了另一个账号（别的页面登录了别人）：本页还持有原账号的工作台副本，整页重新载入，换到新账号自己的副本 */
  readonly switched: () => void;
  /** 退出或换号：关掉工作台地址的页签（页签栏按设备共用，ADMIN-US-237 AC#9） */
  readonly closeTabs: () => void;
}

/**
 * 跟随全局会话的身份：本页持有的账号从第一次确认出的身份起算（首屏还没确认时为空，确认出账号不算换号）。
 *
 * @param session - 全局会话（派发 `identity` 事件）
 * @param handlers - 退出、换号与关页签
 * @returns 停止跟随
 */
export function followSessionAccount(session: FollowedSession, handlers: AccountFollowHandlers): () => void {
  let held = session.user?.id ?? null;
  const follow = () => {
    const next = session.user?.id ?? null;
    const changed = held !== null && next !== held;
    if (changed) handlers.closeTabs();
    if (next === null) handlers.signedOut();
    else if (changed) handlers.switched();
    held = next ?? held;
  };
  session.addEventListener('identity', follow);
  return () => session.removeEventListener('identity', follow);
}
