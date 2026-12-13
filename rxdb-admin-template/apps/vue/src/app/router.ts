import {
  canLeaveSpace,
  deliveredSpaceRoutes,
  legacyWorkbenchPath,
  retiredSpaceRoutes,
  workbenchHome
} from '@rxdb-admin-template/collaboration/auth';
import { ref } from 'vue';
import {
  createRouter,
  createWebHistory,
  type RouteLocation,
  type RouteRecordRaw,
  type RouteRecordRedirectOption
} from 'vue-router';
import LoginPage from './pages/login-page.vue';
import { requireLogin } from './shell/auth-gate';
import { orUnreachable } from './shell/workbench-unreachable';
import { SPACE_PAGES } from './space-pages';
export const navigating = ref(false);

/**
 * 重定向到站内另一个地址，保留查询参数与片段，替换当前历史记录：邀请链接的 `#join=…` 要一路带到「还不是成员」页
 * （ADMIN-US-237 AC#6）。
 * @param target - 由当前地址算出新地址的路径
 */
const redirectKeeping =
  (target: (to: RouteLocation) => string): RouteRecordRedirectOption =>
  to => ({ path: target(to), query: to.query, hash: to.hash });

/**
 * 实体壳与实体列表页（库由工作台布局提供，ADMIN-US-238）：取不到分包时换成说明页（`orUnreachable()`）。
 */
const entityRoutes = (): RouteRecordRaw => ({
  path: 'entities',
  component: orUnreachable(() => import('./pages/entity-shell.vue')),
  children: [{ path: ':namespace/:name', component: orUnreachable(() => import('./pages/entity-list-page.vue')) }]
});

export const routes: RouteRecordRaw[] = [
  // 登录页在后台外壳之外（App.vue 单独渲染）；其余页面都要先登录（beforeEach 是全站登录门禁）。
  // 登录页随入口一起加载、不拆分包：登录成功后整页载入目标地址（ADMIN-US-222），那次页面加载不会再取登录页；
  // 协作的离线外壳只缓存本次页面加载取过的资源，离线时缓存授权过期要打得开登录页（C01）
  { path: '/login', component: LoginPage },
  // 工作台（ADMIN-US-237，D-25：一个部署一个工作台，占用站点根下的业务路由）：工作台布局挂协作界面、换成工作台库；
  // 段由协作包的路由清单生成，三端同一份，只收录页面已交付的段。工作台的分包取不到时（离线且此设备从没打开过工作台）
  // 换成说明页（AC#5）
  {
    path: '/',
    component: orUnreachable(() => import('./pages/space-page.vue')),
    children: [
      // 站点根落到概览（ADMIN-US-247 AC#10）；保留查询与片段（邀请链接 `/#join=…` 要带到「还不是成员」页）
      { path: '', redirect: redirectKeeping(() => workbenchHome) },
      // 实体页（ADMIN-US-238）：库由工作台布局的出口组件提供（工作台库）
      entityRoutes(),
      ...deliveredSpaceRoutes
        .filter(route => route.section !== 'entities')
        .map(route => ({ path: route.path, component: { render: () => null } })),
      // 下线的段（ADMIN-US-265：通知并进顶栏铃铛）：旧地址转到清单给出的页面
      ...retiredSpaceRoutes.map(route => ({ path: route.path, redirect: route.redirect })),
      // 登记进工作台的自定义页面（ADMIN-US-242 AC#6）：站点根下的 /<段名>，渲染在工作台库的出口里
      ...SPACE_PAGES.map(page => ({ path: page.segment, component: orUnreachable(page.load) }))
    ]
  },
  // 旧地址：/s、/s/:空间/<段> 与 /collaboration 到工作台的同名页面（ADMIN-US-237 AC#6）；本机工作台库已下线，/local 到站点根、
  // /local/<段> 到工作台的同名页面（ADMIN-US-267 AC#3）。保留查询参数与邀请片段
  ...['/s', '/s/:rest(.*)*', '/collaboration', '/local', '/local/:rest(.*)*'].map(path => ({
    path,
    redirect: redirectKeeping(to => legacyWorkbenchPath(to.path) ?? '/')
  })),
  // 路由清单里登记、页面尚未交付的段与其他未知地址：回到工作台的首页（概览，ADMIN-US-247）
  { path: '/:rest(.*)*', redirect: redirectKeeping(() => workbenchHome) }
];
export const router = createRouter({ history: createWebHistory(import.meta.env.BASE_URL), routes });
router.beforeEach(to => {
  // 离开工作台之前（后退）与工作台里换页：编辑界面还有未保存的输入就拦下，留在原地（ADMIN-US-237 AC#8）
  if (!canLeaveSpace(to.fullPath)) return false;
  navigating.value = true;
  return requireLogin(to);
});
router.afterEach(() => {
  navigating.value = false;
});
router.onError(() => {
  navigating.value = false;
});
