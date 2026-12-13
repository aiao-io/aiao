import { deliveredSpaceRoutes, retiredSpaceRoutes, workbenchHome } from '@rxdb-admin-template/collaboration/auth';
import { Navigate, useLocation, type LazyRouteFunction, type RouteObject } from 'react-router-dom';
import AppLayout from './app';
import LoginPage from './pages/login-page';
import { requireLogin } from './shell/auth-gate';
import { orUnreachable } from './shell/workbench-unreachable';
import { SPACE_PAGES } from './space-pages';

interface RouteModule {
  default: React.ComponentType;
}

/** 站点根与未知地址：落到工作台的概览（ADMIN-US-247 AC#10），保留查询与片段。 */
function WorkbenchIndex() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: workbenchHome, search, hash }} replace />;
}

/**
 * 首次进入时，登录门禁（布局路由的 loader）与懒加载页面就绪之前不渲染任何内容：未登录的人不会先看到后台外壳，
 * 与 Angular（阻塞式首次导航）、Vue（首次导航结束后才挂载）一致。
 */
function InitialLoad() {
  return null;
}

const lazyRoute =
  (importFn: () => Promise<RouteModule>): LazyRouteFunction<RouteObject> =>
  async () => {
    const { default: Component } = await importFn();
    return { Component };
  };

/**
 * 实体壳与实体列表页（库由工作台布局提供，ADMIN-US-238）：取不到分包时换成说明页（{@link orUnreachable}）。
 */
const entityRoutes = (): RouteObject => ({
  path: 'entities',
  lazy: lazyRoute(orUnreachable(() => import('./pages/entity-shell'))),
  children: [{ path: ':namespace/:name', lazy: lazyRoute(orUnreachable(() => import('./pages/entity-list-page'))) }]
});

export const routes: RouteObject[] = [
  // 登录页在后台外壳之外；其余页面都要先登录（布局路由的 loader 是全站登录门禁）。
  // 登录页随入口一起加载、不拆分包：登录成功后整页载入目标地址（ADMIN-US-222），那次页面加载不会再取登录页；
  // 协作的离线外壳只缓存本次页面加载取过的资源，离线时缓存授权过期要打得开登录页（C01）
  { path: '/login', Component: LoginPage },
  {
    path: '/',
    element: <AppLayout />,
    HydrateFallback: InitialLoad,
    loader: requireLogin,
    children: [
      // 工作台（ADMIN-US-237，D-25：一个部署一个工作台，占用站点根下的业务路由）：工作台布局挂协作界面、换成工作台库；
      // 段由协作包的路由清单生成，三端同一份，只收录页面已交付的段。工作台的分包取不到时（离线且此设备从没打开过工作台）
      // 换成说明页（AC#5）
      {
        lazy: lazyRoute(orUnreachable(() => import('./pages/space-page'))),
        children: [
          // 站点根落到概览（ADMIN-US-247 AC#10）；保留查询与片段（邀请链接 `/#join=…` 要带到「还不是成员」页）
          { index: true, Component: WorkbenchIndex },
          // 实体页（ADMIN-US-238）：库来自工作台布局的 RxDBProvider（工作台库）
          entityRoutes(),
          ...deliveredSpaceRoutes
            .filter(route => route.section !== 'entities')
            .map(route => ({ path: route.path, element: null })),
          // 下线的段（ADMIN-US-265：通知并进顶栏铃铛）：旧地址转到清单给出的页面
          ...retiredSpaceRoutes.map(route => ({ path: route.path, element: <Navigate to={route.redirect} replace /> })),
          // 登记进工作台的自定义页面（ADMIN-US-242 AC#6）：站点根下的 /<段名>，渲染在工作台库的出口里
          ...SPACE_PAGES.map(page => ({ path: page.segment, lazy: lazyRoute(orUnreachable(page.load)) }))
        ]
      },
      // 旧地址：/s、/s/:空间/<段> 与 /collaboration 到工作台的同名页面（ADMIN-US-237 AC#6）；本机工作台库已下线，/local 到站点根、
      // /local/<段> 到工作台的同名页面（ADMIN-US-267 AC#3）。保留查询参数与邀请片段
      ...['s', 's/*', 'collaboration', 'local', 'local/*'].map(path => ({
        path,
        lazy: lazyRoute(() => import('./pages/legacy-redirect'))
      })),
      // 先处理未知地址，再挂载会同步路由的工作台布局
      { path: '*', Component: WorkbenchIndex }
    ]
  }
];
