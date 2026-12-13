import { inject } from '@angular/core';
import { Router, type CanActivateChildFn } from '@angular/router';
import { authSession, canLeaveSpace, loginUrl } from '@rxdb-admin-template/collaboration/auth';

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
 * 全站登录门禁（外壳路由的 `canActivateChild`）：先等全局会话恢复身份，没有登录就带着原地址去登录页。
 * 会话建不起来（例如读不到公开配置）也按未登录处理，登录页会重试并显示原因。
 *
 * @remarks 本机工作台库已下线（ADMIN-US-267）：首屏之前不再按本机记下的身份建库，门禁也不再拿库的身份与确认出的账号比对；工作台副本
 * 由同步工作台内核在身份确认之后按确认出的账号打开，本页之后的换号由根组件跟随（`followSessionAccount()`）。
 */
export const requireLogin: CanActivateChildFn = async (_route, state) => {
  const session = authSession();
  const router = inject(Router);
  await session.initialize().catch(() => undefined);
  return session.user ? true : router.parseUrl(loginUrl(state.url));
};

/**
 * 离开工作台的拦截（外壳路由的 `canActivateChild`，排在登录门禁之后，ADMIN-US-237 AC#8）：工作台里的编辑界面还有未保存的输入时，
 * 后退离开工作台与工作台里换页都不放行，留在原地。
 */
export const requireSpaceLeave: CanActivateChildFn = (_route, state) => canLeaveSpace(state.url);
