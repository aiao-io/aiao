import { authSession, loginUrl } from '@rxdb-admin-template/collaboration/auth';
import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router';

/** 登录页地址：三端门禁与账号菜单共用协作包的同一条拼法（ADMIN-US-245，邀请片段不进查询参数）。 */
export { loginUrl };

/**
 * 登录成功之后整页载入的地址：目标路径接上登录页自己地址里的片段（邀请片段），回到「还不是成员」页上的落地卡片。
 * 目标本身带片段（旧形态的登录页地址）时保持原样。
 */
export function returnTo(target: string, fragment: string): string {
  return target.includes('#') ? target : `${target}${fragment}`;
}

/**
 * 全站登录门禁（`router.beforeEach`）：登录页之外的页面先等全局会话恢复身份，没有登录就带着原地址去登录页。
 * 会话建不起来（例如读不到公开配置）也按未登录处理，登录页会重试并显示原因。
 *
 * @remarks 本机工作台库已下线（ADMIN-US-267）：首屏之前不再按本机记下的身份建库，门禁也不再拿库的身份与确认出的账号比对；工作台副本
 * 由同步工作台内核在身份确认之后按确认出的账号打开，本页之后的换号由根组件跟随（`followSessionAccount()`）。
 */
export async function requireLogin(to: RouteLocationNormalized): Promise<true | RouteLocationRaw> {
  if (to.path === '/login') return true;
  const session = authSession();
  await session.initialize().catch(() => undefined);
  return session.user ? true : loginUrl(to.fullPath);
}
