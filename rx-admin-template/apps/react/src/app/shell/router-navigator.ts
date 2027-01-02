import { isCurrentAddress, workbenchHome } from '@aiao/rx-collaboration/auth';
import type { createBrowserRouter } from 'react-router-dom';

/**
 * 外壳的跳转函数：交给 React Router，要去的就是现在这一页时替换当前这一条历史，不新增。
 *
 * @remarks
 * React Router 去同一个地址照样新增一条历史，点了当前的菜单项、页签或品牌之后要多后退一次；Angular 与 Vue 的路由器自己会跳过。
 * 站点根由路由表替换成概览，已经在概览上时去站点根也只替换。
 *
 * @param router - 应用的路由
 * @returns 交给 `bindWorkbenchNavigator` 的跳转函数
 */
export function navigatorFor(router: Pick<ReturnType<typeof createBrowserRouter>, 'navigate'>): (url: string) => void {
  return url => void router.navigate(url, { replace: isCurrentAddress(url === '/' ? workbenchHome : url) });
}
