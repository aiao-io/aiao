import {
  deliveredSpaceRoutes,
  retiredSpaceRoutes,
  spaceRoutes,
  workbenchHome,
  workbenchPath
} from '@rxdb-admin-template/collaboration/auth';
import { act, cleanup, render } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routes } from './router';
import { SPACE_PAGES } from './space-pages';

/**
 * 路由表的结构与重定向（ADMIN-US-237，D-25：一个部署一个工作台，占用站点根下的业务路由）。页面都换成占位：路由表的结构与
 * 重定向不依赖真实页面（它们各有各的用例）；登录门禁放行，不碰库。与 Vue 的 `router.spec.ts`、Angular 的路由单测同名同断言。
 */
vi.mock('./app', () => ({ default: () => <Outlet /> }));
vi.mock('./pages/login-page', () => ({ default: () => null }));
vi.mock('./shell/auth-gate', () => ({ requireLogin: async () => null }));
vi.mock('./pages/space-page', () => ({ default: () => <Outlet /> }));
vi.mock('./pages/entity-shell', () => ({ default: () => <Outlet /> }));
vi.mock('./pages/entity-list-page', () => ({ default: () => null }));

afterEach(() => cleanup());

/** 路由器当前的完整地址（路径 + 查询 + 片段）。 */
const here = (router: ReturnType<typeof createMemoryRouter>) => {
  const { pathname, search, hash } = router.state.location;
  return `${pathname}${search}${hash}`;
};

/**
 * 导航之后落在哪里：等懒加载的页面挂上、重定向组件的导航落定（地址连续两次相同且没有进行中的导航）。
 */
async function visit(address: string): Promise<string> {
  const router = createMemoryRouter(routes, { initialEntries: [address] });
  await act(async () => {
    render(<RouterProvider router={router} />);
  });
  let previous = '';
  for (let round = 0; round < 20; round++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    const current = here(router);
    // 首次访问时懒加载的路由模块还没取到（`initialized` 为 false），导航状态同样是 idle：要等初始化完成，否则会在重定向之前就结束
    if (router.state.initialized && current === previous && router.state.navigation.state === 'idle') break;
    previous = current;
  }
  return here(router);
}

/** 路由表里站点根布局（登录门禁）下的子路由。 */
const shell = routes.find(route => route.path === '/')!.children!;
/** 工作台布局（无路径的父路由）下的子路由。 */
const workbench = shell.find(route => route.path === undefined && !route.index)!.children!;

/** 清单里的段补上示例参数，得到一个具体地址。 */
const concretePath = (path: string): string =>
  workbenchPath(path.replace(':namespace', 'assets').replace(':name', 'Asset').replace(':id', 'p1'));

describe('工作台的路由（ADMIN-US-237，D-25：占用站点根下的业务路由）', () => {
  it('工作台布局只收录已交付的段和明确重定向，未知地址由外壳处理', () => {
    const paths = workbench.flatMap(route => (route.index ? [''] : [route.path!]));
    expect(paths).toEqual([
      '',
      'entities',
      ...deliveredSpaceRoutes.filter(route => route.section !== 'entities').map(route => route.path),
      // 下线的段（ADMIN-US-265）：重定向
      ...retiredSpaceRoutes.map(route => route.path),
      // 登记进工作台的自定义页面（模板自带订单页，ADMIN-US-284）
      ...SPACE_PAGES.map(page => page.segment)
    ]);
    expect(shell.at(-1)?.path).toBe('*');
    const undelivered = spaceRoutes.filter(route => !route.page);
    // 分支页（ADMIN-US-253）交付之后，清单里登记的段都已交付
    expect(undelivered).toEqual([]);
    for (const route of undelivered) expect(paths).not.toContain(route.path);
  });

  it('已交付的段都打得开、不被重定向', async () => {
    for (const route of deliveredSpaceRoutes) {
      const address = concretePath(route.path);
      expect(await visit(address), route.path).toBe(address);
      cleanup();
    }
  });

  it('清单里登记、页面还没交付的段与未知地址回到工作台的第一个页面，保留查询与片段', async () => {
    for (const route of spaceRoutes.filter(item => !item.page)) {
      expect(await visit(`/${route.path}?tab=1#frag`), route.path).toBe(`${workbenchHome}?tab=1#frag`);
      cleanup();
    }
    expect(await visit('/unknown/page?tab=1#frag')).toBe(`${workbenchHome}?tab=1#frag`);
  });

  it('AC#10 站点根落到工作台的概览 /dashboard（ADMIN-US-247），保留查询与片段：邀请链接 /#join=… 要带到「还不是成员」页', async () => {
    expect(workbenchHome).toBe('/dashboard');
    expect(await visit('/?tab=1#join=abc')).toBe('/dashboard?tab=1#join=abc');
  });

  it('AC#10 /dashboard、/search 是工作台的页面（挂在工作台布局下），不再重定向到 /local/…', async () => {
    for (const address of ['/dashboard', '/search']) {
      expect(await visit(address)).toBe(address);
      cleanup();
    }
    expect(shell.some(route => route.path === 'dashboard' || route.path === 'search')).toBe(false);
  });
});

describe('本机工作台库下线（ADMIN-US-267 AC#3）：/local 子树删去，旧地址落到工作台的同名页面，保留查询与片段', () => {
  it('路由表里没有本机数据子树：/local 与 /local/… 只剩重定向，不经过工作台布局之外的任何页面', () => {
    const local = shell.filter(route => route.path === 'local' || route.path === 'local/*');
    expect(local).toHaveLength(2);
    expect(local.every(route => !route.children)).toBe(true);
  });

  it.each([
    ['/local', '/dashboard'],
    ['/local/', '/dashboard'],
    ['/local/dashboard', '/dashboard'],
    ['/local/entities/assets/Asset', '/entities/assets/Asset'],
    ['/local/search?q=1', '/search?q=1']
  ])('%s 到 %s', async (legacy, expected) => {
    expect(await visit(legacy)).toBe(expected);
  });
});

it.each(['/backup', '/local/backup', '/s/a~app/backup'])('已下线的备份页 %s 落到概览', async url => {
  expect(await visit(url)).toBe('/dashboard');
});

describe('通知并进顶栏铃铛（ADMIN-US-265）：旧的通知地址转到变更请求列表', () => {
  it('/notifications 到 /pulls（D-33）', async () => {
    expect(await visit('/notifications')).toBe('/pulls');
  });
});

describe('旧地址（ADMIN-US-237 AC#6）：到站点根下的同名页面，保留查询参数与邀请片段', () => {
  it.each([
    ['/s', '/dashboard'],
    ['/s/', '/dashboard'],
    ['/s/a~app', '/dashboard'],
    ['/collaboration', '/dashboard'],
    ['/collaboration/', '/dashboard'],
    ['/s#join=token', '/dashboard#join=token'],
    ['/collaboration#join=token', '/dashboard#join=token'],
    ['/s/a~app/pulls', '/pulls'],
    ['/s/a~app/pull/p1', '/pull/p1'],
    ['/s/a~app/pull/p1?tab=files#diff', '/pull/p1?tab=files#diff'],
    ['/s/a~app/history', '/history'],
    ['/s/a~app/entities/assets/Asset?filter=x', '/entities/assets/Asset?filter=x']
  ])('%s 到 %s', async (legacy, expected) => {
    expect(await visit(legacy)).toBe(expected);
  });

  it('替换当前历史记录：重定向之后后退，回不到旧地址', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/history', '/s/a~app/pull/p1'], initialIndex: 1 });
    await act(async () => {
      render(<RouterProvider router={router} />);
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/pull/p1'));
    await act(async () => router.navigate(-1));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/history'));
  });
});
