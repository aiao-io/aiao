import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  RouterOutlet,
  UrlSegment,
  UrlSegmentGroup,
  type Route,
  type Routes
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  carriesInvitation,
  deliveredSpaceRoutes,
  retiredSpaceRoutes,
  spaceRoutes,
  workbenchPath
} from '@rxdb-admin-template/collaboration/auth';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { legacyLocalMatcher, legacySpaceMatcher, routes, workbenchIndex } from './app.routes';
import { requireLogin, requireSpaceLeave } from './shell/auth-gate';
import { SPACE_PAGES } from './space-pages';

/** 路由占位页：重定向的目标只需要能匹配到路由。 */
@Component({ selector: 'app-route-stub', template: '' })
class RouteStub {}

/** 带出口的占位页：真实路由表里的页面换成它，嵌套的子路由照样能激活。 */
@Component({ selector: 'app-outlet-stub', imports: [RouterOutlet], template: '<router-outlet />' })
class OutletStub {}

/** 外壳路由（登录页之外的全部页面）。 */
function shellRoute(): Route {
  const shell = routes.find(route => route.path === '' && route.children);
  if (!shell) throw new Error('路由表缺少外壳路由');
  return shell;
}

/** 在外壳路由的子路由里按路径找一项。 */
function childOf(path: string, parent: Route = shellRoute()): Route {
  const child = parent.children?.find(route => route.path === path);
  if (!child) throw new Error(`路由表缺少 ${path}`);
  return child;
}

/** 工作台布局路由：站点根下的无路径父路由，挂工作台的重定向与业务段。 */
function workbenchRoute(): Route {
  const workbench = shellRoute().children?.find(route => route.children?.some(child => child.redirectTo !== undefined));
  if (!workbench) throw new Error('路由表缺少工作台布局路由');
  return workbench;
}

const paths = (list: Route[] | undefined) => list?.map(route => route.path);

/** 懒加载路由的组件类名（只用来加载轻量页面，不加载协作界面与实体页那些重的模块）。 */
async function componentName(route: Route | undefined): Promise<string | undefined> {
  const loaded = (await route?.loadComponent?.()) as { default?: { name: string } } | undefined;
  return loaded?.default?.name;
}

describe('应用路由表（ADMIN-US-237：站点根是工作台；本机工作台库已下线，ADMIN-US-267）', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('登录门禁与离开拦截挂在外壳路由上，工作台经过它', () => {
    expect(shellRoute().canActivateChild).toEqual([requireLogin, requireSpaceLeave]);
    expect(shellRoute().children ?? []).toContain(workbenchRoute());
  });

  it('工作台布局挂在站点根（无路径的父路由）：站点根重定向，实体页，其余段来自路由清单里页面已交付的段', () => {
    const workbench = workbenchRoute();
    expect(workbench.path).toBe('');
    expect(workbench.loadComponent).toBeTypeOf('function');
    expect(paths(workbench.children)).toEqual([
      '',
      'entities',
      ...deliveredSpaceRoutes.filter(route => route.section !== 'entities').map(route => route.path),
      // 下线的段（ADMIN-US-265）：重定向
      ...retiredSpaceRoutes.map(route => route.path),
      // 登记进工作台的自定义页面（模板自带订单页，ADMIN-US-284）
      ...SPACE_PAGES.map(page => page.segment)
    ]);
    expect(workbench.children?.[0]).toMatchObject({ pathMatch: 'full', redirectTo: workbenchIndex });
    expect(paths(childOf('entities', workbench).children)).toEqual([':namespace/:name']);
    // 审计页（ADMIN-US-259）与分支页（ADMIN-US-253）已交付，都进路由表
    expect(paths(workbench.children)).toContain('audit');
    expect(paths(workbench.children)).toContain('branches');
  });

  it('路由表里没有本机数据子树（ADMIN-US-267 AC#3）：/local 与 /local/… 只剩旧地址重定向页，没有子路由', async () => {
    const children = shellRoute().children ?? [];
    expect(children.some(route => route.path === 'local')).toBe(false);
    const local = children.filter(route => route.matcher === legacyLocalMatcher);
    expect(local).toHaveLength(1);
    expect(local[0]?.children).toBeUndefined();
    expect(await componentName(local[0])).toBe('LegacyRedirect');
  });

  it('过渡重定向已全部下线（概览与搜索是工作台的页面，ADMIN-US-247）；/s、/s/…、/collaboration 到旧地址重定向页；原来的空间子树与空间列表页没有了', async () => {
    const children = shellRoute().children ?? [];
    expect(children.some(route => ['dashboard', 'search'].includes(route.path ?? ''))).toBe(false);
    expect(await componentName(childOf('collaboration'))).toBe('LegacyRedirect');
    expect(await componentName(children.find(route => route.matcher === legacySpaceMatcher))).toBe('LegacyRedirect');
    expect(children.some(route => route.path === 's' || route.path?.startsWith('s/'))).toBe(false);
  });

  it('兜底 ** 在外壳路由的最后，回到工作台的第一个页面；排在旧地址之后，不吞掉它们', () => {
    const children = shellRoute().children ?? [];
    expect(children.at(-1)).toMatchObject({ path: '**', redirectTo: workbenchIndex });
    expect(children.filter(route => route.path === '**')).toHaveLength(1);
    // 工作台的布局路由里没有兜底：它在路由表里排在前面，放在里面会吞掉后面的兄弟路由
    expect(workbenchRoute().children?.some(route => route.path === '**')).toBe(false);
  });
});

describe('站点根的重定向（ADMIN-US-247 AC#10：落到工作台的概览）', () => {
  afterEach(() => TestBed.resetTestingModule());

  /** 站点根的重定向与实体页的占位，返回路由器。 */
  function indexRouter(): Router {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: '', pathMatch: 'full', redirectTo: workbenchIndex },
          { path: 'dashboard', component: RouteStub }
        ])
      ]
    });
    return TestBed.inject(Router);
  }

  it('站点根到 /dashboard', async () => {
    const router = indexRouter();
    await router.navigateByUrl('/');
    expect(router.url).toBe('/dashboard');
  });

  it('保留查询参数与片段：邀请链接 /#join=… 要一路带到「还不是成员」页（AC#6）', async () => {
    const router = indexRouter();
    await router.navigateByUrl('/?view=x&tag=a&tag=b#join=abc');
    expect(router.url).toBe('/dashboard?view=x&tag=a&tag=b#join=abc');
  });
});

describe('旧地址的匹配（ADMIN-US-237 AC#6）', () => {
  const segments = (...parts: string[]) => parts.map(part => new UrlSegment(part, {}));
  const match = (...parts: string[]) => legacySpaceMatcher(segments(...parts), new UrlSegmentGroup([], {}), {});

  it('第一段是 s 就整条消费：/s、/s/:空间、/s/:空间/<段>（任意深度）', () => {
    expect(match('s')?.consumed).toHaveLength(1);
    expect(match('s', 'a~app')?.consumed).toHaveLength(2);
    expect(match('s', 'a~app', 'changes', 'p1')?.consumed).toHaveLength(4);
  });

  it('其他地址不匹配：第一段只是以 s 开头的段、站点根与工作台的业务段', () => {
    expect(match()).toBeNull();
    expect(match('settings')).toBeNull();
    expect(match('changes', 's')).toBeNull();
  });

  it('已下线的本机数据子树（ADMIN-US-267 AC#3）：第一段是 local 就整条消费，其他地址不匹配', () => {
    const local = (...parts: string[]) => legacyLocalMatcher(segments(...parts), new UrlSegmentGroup([], {}), {});
    expect(local('local')?.consumed).toHaveLength(1);
    expect(local('local', 'entities', 'assets', 'Asset')?.consumed).toHaveLength(4);
    expect(local()).toBeNull();
    expect(local('locale')).toBeNull();
    expect(local('entities', 'local')).toBeNull();
  });
});

/** 外壳路由下的重定向页（过渡重定向与旧地址）：匹配时保持真实，别的页面换成占位。 */
const isRedirectPage = (route: Route): boolean =>
  route.matcher !== undefined || (!route.children && ['collaboration'].includes(route.path ?? ''));

/** 路由表里的页面换成带出口的占位（懒加载的重页面不进单测），子路由、重定向与匹配器保持原样。 */
function stubPage(route: Route): Route {
  return {
    ...route,
    ...(route.loadComponent ? { loadComponent: () => OutletStub } : {}),
    ...(route.children ? { children: route.children.map(stubPage) } : {})
  };
}

/** 真实路由表：登录页与外壳路由的子树；去掉登录门禁，页面换成占位，重定向页与兜底保持真实。 */
function matchingRoutes(): Routes {
  const children = (shellRoute().children ?? []).map(route => (isRedirectPage(route) ? route : stubPage(route)));
  return [
    { path: 'login', component: RouteStub },
    { path: '', children }
  ];
}

describe('真实路由表的匹配（页面换成占位，重定向页保持真实）', () => {
  let harness: RouterTestingHarness;
  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter(matchingRoutes())]
    });
    harness = await RouterTestingHarness.create();
  });
  afterEach(() => TestBed.resetTestingModule());

  /** 打开地址，等重定向结束，返回最终的地址与命中的路由链（从外壳路由起各级路由的路径）。 */
  async function open(url: string) {
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    const router = TestBed.inject(Router);
    const chain: (string | undefined)[] = [];
    for (let snapshot = router.routerState.snapshot.root.firstChild; snapshot; snapshot = snapshot.firstChild)
      chain.push(snapshot.routeConfig?.path);
    return { url: router.url, chain };
  }

  it.each<[string, string, (string | undefined)[]]>([
    // 工作台：站点根下的业务路由，一个无路径的父路由下
    ['/entities/assets/Asset?x=1', '/entities/assets/Asset?x=1', ['', '', 'entities', ':namespace/:name']],
    ['/pulls', '/pulls', ['', '', 'pulls']],
    ['/pull/p1', '/pull/p1', ['', '', 'pull/:id']],
    ['/history', '/history', ['', '', 'history']],
    // 通知并进顶栏铃铛（ADMIN-US-265）：旧地址转到变更请求列表（D-33 起是 /pulls）
    ['/notifications', '/pulls', ['', '', 'pulls']],
    ['/members', '/members', ['', '', 'members']],
    // 站点根落到工作台的概览（ADMIN-US-247 AC#10），保留查询与片段；概览与搜索是工作台的页面
    ['/', '/dashboard', ['', '', 'dashboard']],
    ['/?view=x#join=abc', '/dashboard?view=x#join=abc', ['', '', 'dashboard']],
    ['/dashboard?q=1#x', '/dashboard?q=1#x', ['', '', 'dashboard']],
    ['/search', '/search', ['', '', 'search']],
    // 已下线的本机数据子树（ADMIN-US-267 AC#3）：/local 到站点根，/local/<段> 到工作台的同名页面，保留查询与片段
    ['/local', '/dashboard', ['', '', 'dashboard']],
    ['/local/', '/dashboard', ['', '', 'dashboard']],
    ['/local/dashboard', '/dashboard', ['', '', 'dashboard']],
    ['/local/entities/assets/Asset', '/entities/assets/Asset', ['', '', 'entities', ':namespace/:name']],
    ['/local/search?q=1', '/search?q=1', ['', '', 'search']],
    // 已下线的备份页落到概览
    ['/backup', '/dashboard', ['', '', 'dashboard']],
    ['/local/backup#top', '/dashboard#top', ['', '', 'dashboard']],
    ['/s/a~app/backup', '/dashboard', ['', '', 'dashboard']],
    // 旧地址：到站点根或工作台的同名页面，保留查询与邀请片段
    ['/s', '/dashboard', ['', '', 'dashboard']],
    ['/s/', '/dashboard', ['', '', 'dashboard']],
    ['/s/a~app', '/dashboard', ['', '', 'dashboard']],
    ['/s#join=token', '/dashboard#join=token', ['', '', 'dashboard']],
    ['/collaboration', '/dashboard', ['', '', 'dashboard']],
    ['/collaboration/', '/dashboard', ['', '', 'dashboard']],
    ['/s/a~app/pull/p1?view=x#frag', '/pull/p1?view=x#frag', ['', '', 'pull/:id']],
    ['/collaboration#join=abc', '/dashboard#join=abc', ['', '', 'dashboard']],
    // 登录页在外壳之外，兜底不吞掉它
    ['/login', '/login', ['login']]
  ])('%s → %s', async (from, to, chain) => {
    expect(await open(from)).toEqual({ url: to, chain });
  });

  it('已交付的段都打得开、不被重定向（无重定向循环）', async () => {
    for (const route of deliveredSpaceRoutes) {
      const address = workbenchPath(
        route.path.replace(':namespace', 'assets').replace(':name', 'Asset').replace(':id', 'p1')
      );
      const { url } = await open(address);
      expect(url, route.path).toBe(address);
    }
  });

  it('路由清单里登记的段都已交付（分支页随 ADMIN-US-253 交付）：没有要回到第一个页面的未交付段', () => {
    expect(spaceRoutes.filter(route => !route.page).map(route => workbenchPath(route.path))).toEqual([]);
  });

  it('旧邀请链接 /collaboration#join=… 一路重定向后，片段里仍是同一份邀请（地址序列化会规范化编码，内容不变）', async () => {
    const ticket = { teamId: 'team~1', appId: 'assets', id: crypto.randomUUID(), token: crypto.randomUUID() };
    const fragment = new URLSearchParams({ join: JSON.stringify(ticket) }).toString();
    const { url } = await open(`/collaboration#${fragment}`);
    expect(url).toMatch(/^\/dashboard#join=/);
    const link = new URL(url, 'https://app.invalid');
    expect(carriesInvitation(link.href)).toBe(true);
    expect(JSON.parse(new URLSearchParams(link.hash.slice(1)).get('join') ?? '{}')).toEqual(ticket);
  });

  it.each(['/retired', '/a/b/c'])('未知地址 %s 回到工作台的首页（概览），保留查询与片段', async address => {
    expect(await open(`${address}?view=x#frag`)).toEqual({
      url: '/dashboard?view=x#frag',
      chain: ['', '', 'dashboard']
    });
  });
});

// ADMIN-US-237 AC#6（旧地址重定向替换历史、后退回不到旧地址）不在单测层覆盖：本环境（Angular 22 + vitest/jsdom）
// 的 provideRouter 固定注入 FakeNavigationPlatformLocation，FakeNavigation 的 pushState 只在 navigate() 流转内生效、
// MockLocationStrategy.pushState 是 no-op，历史条目从不落地，Location.back() 无法真实触发一次 popstate 导航
// （React 的 createMemoryRouter 与 Vue 的 createMemoryHistory 可模拟，Angular 单测环境不可）。该行为由三端共享的
// 全栈 e2e（packages/collaboration/e2e/shell/space-routes.spec.ts 的浏览器后退断言）在真实浏览器上验收。
