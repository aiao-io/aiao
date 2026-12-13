import { inject } from '@angular/core';
import { Router, type RedirectFunction, type Route, type Routes, type UrlMatcher } from '@angular/router';
import { deliveredSpaceRoutes, retiredSpaceRoutes, workbenchHome } from '@rxdb-admin-template/collaboration/auth';
import LoginPage from './pages/login-page';
import { requireLogin, requireSpaceLeave } from './shell/auth-gate';
import { orUnreachable } from './shell/workbench-unreachable';
import { SPACE_PAGES } from './space-pages';

/**
 * 回到工作台的首页：站点根与兜底共用，落到工作台的概览（ADMIN-US-247 AC#10），保留查询与片段
 * （邀请链接 `/#join=…` 要带到「还不是成员」页）。`redirectTo` 的字符串写法不带原地址的查询与片段，所以用函数返回完整的地址树。
 */
export const workbenchIndex: RedirectFunction = ({ queryParams, fragment }) =>
  inject(Router).createUrlTree([workbenchHome], { queryParams, fragment: fragment ?? undefined });

/** 旧地址 `/s` 与 `/s/:空间/<段>`（任意深度）：第一段是 `s` 就整条消费，交给旧地址重定向页。 */
export const legacySpaceMatcher: UrlMatcher = segments => (segments[0]?.path === 's' ? { consumed: segments } : null);

/**
 * 已下线的本机数据子树 `/local` 与 `/local/<段>`（任意深度，ADMIN-US-267 AC#3）：第一段是 `local` 就整条消费，交给旧地址重定向页。
 */
export const legacyLocalMatcher: UrlMatcher = segments =>
  segments[0]?.path === 'local' ? { consumed: segments } : null;

/**
 * 实体壳与实体列表页（库由工作台布局的出口组件提供，ADMIN-US-238）：取不到分包时换成说明页（{@link orUnreachable}）。
 */
const entityRoutes = (): Route => ({
  path: 'entities',
  loadComponent: orUnreachable(() => import('./pages/entity-shell')),
  children: [{ path: ':namespace/:name', loadComponent: orUnreachable(() => import('./pages/entity-list-page')) }]
});

export const routes: Routes = [
  // 登录页在后台外壳之外；其余页面都要先登录（外壳路由的 canActivateChild 是全站登录门禁）。
  // 登录页随入口一起加载、不拆分包：登录成功后整页载入目标地址（ADMIN-US-222），那次页面加载不会再取登录页；
  // 协作的离线外壳只缓存本次页面加载取过的资源，离线时缓存授权过期要打得开登录页（C01）
  { path: 'login', component: LoginPage },
  {
    path: '',
    canActivateChild: [requireLogin, requireSpaceLeave],
    children: [
      // 工作台（ADMIN-US-237，D-25：一个部署一个工作台，占用站点根下的业务路由）：工作台布局挂协作界面、重新提供工作台库；
      // 段由协作包的路由清单生成，三端同一份，只收录页面已交付的段。工作台的分包取不到时（离线且此设备从没打开过工作台）
      // 换成说明页（AC#5）
      {
        path: '',
        loadComponent: orUnreachable(() => import('./pages/space-page')),
        children: [
          // 站点根落到概览（ADMIN-US-247 AC#10）；保留查询与片段（邀请链接 `/#join=…` 要带到「还不是成员」页）
          { path: '', pathMatch: 'full', redirectTo: workbenchIndex },
          // 实体页（ADMIN-US-238）：库由工作台布局的出口组件重新提供（工作台库）
          entityRoutes(),
          ...deliveredSpaceRoutes
            .filter(route => route.section !== 'entities')
            .map(route => ({ path: route.path, children: [] })),
          // 下线的段（ADMIN-US-265：通知并进顶栏铃铛）：旧地址转到清单给出的页面
          ...retiredSpaceRoutes.map(route => ({ path: route.path, redirectTo: route.redirect })),
          // 登记进工作台的自定义页面（ADMIN-US-242 AC#6）：站点根下的 /<段名>，渲染在工作台库的出口里
          ...SPACE_PAGES.map(page => ({ path: page.segment, loadComponent: orUnreachable(page.load) }))
        ]
      },
      // 旧地址：/s、/s/:空间/<段> 与 /collaboration 到工作台的同名页面（ADMIN-US-237 AC#6）；本机工作台库已下线，/local 到站点根、
      // /local/<段> 到工作台的同名页面（ADMIN-US-267 AC#3）。保留查询参数与邀请片段
      { matcher: legacySpaceMatcher, loadComponent: () => import('./pages/legacy-redirect') },
      { path: 'collaboration', loadComponent: () => import('./pages/legacy-redirect') },
      { matcher: legacyLocalMatcher, loadComponent: () => import('./pages/legacy-redirect') },
      // 工作台的兜底，必须排在最后（不吞掉上面的旧地址）：路由清单里登记、页面尚未交付的段
      // （/protection、/my-changes 等）与其他未知地址回到工作台的第一个页面，保留查询与片段
      { path: '**', redirectTo: workbenchIndex }
    ]
  }
];
