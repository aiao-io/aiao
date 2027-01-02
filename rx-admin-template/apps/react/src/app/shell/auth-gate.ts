import { authSession, loginUrl } from '@aiao/rx-collaboration/auth';
import { redirect, replace } from 'react-router-dom';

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
 * 全站登录门禁（布局路由的 loader）：先等全局会话恢复身份，没有登录就带着原地址去登录页。
 * 会话建不起来（例如读不到公开配置）也按未登录处理，登录页会重试并显示原因。
 * 首次打开时片段（邀请链接的 `#join=…`）不在请求地址里，从浏览器地址补上；这时登录页换掉这一条历史，带令牌的原地址不留在后退里
 * （React Router 首次打开时的重定向默认新增一条，Angular 与 Vue 本来就是替换）。在应用里去别的页面时照常新增，原来的页面还在历史里。
 *
 * @remarks 本机工作台库已下线（ADMIN-US-267）：首屏之前不再按本机记下的身份建库，门禁也不再拿库的身份与确认出的账号比对；工作台副本
 * 由同步工作台内核在身份确认之后按确认出的账号打开，本页之后的换号由根组件跟随（`followSessionAccount()`）。
 */
export async function requireLogin({ request }: { request: Request }): Promise<null> {
  const session = authSession();
  await session.initialize().catch(() => undefined);
  if (session.user) return null;
  const url = new URL(request.url);
  const { pathname, search, hash } = window.location;
  const samePage = url.pathname === pathname;
  const toLogin = samePage && url.search === search ? replace : redirect;
  throw toLogin(loginUrl(`${url.pathname}${url.search}${samePage ? hash : ''}`));
}
