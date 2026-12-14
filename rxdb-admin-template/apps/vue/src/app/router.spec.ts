import {
  deliveredSpaceRoutes,
  retiredSpaceRoutes,
  spaceRoutes,
  workbenchPath
} from '@rxdb-admin-template/collaboration/auth';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, type RouteRecordNormalized, type Router } from 'vue-router';
import { routes } from './router';
import { SPACE_PAGES } from './space-pages';

/** 路由表里的页面都是懒加载的，这里换成占位页：路由表的结构与重定向不依赖真实页面（它们各有各的用例）。 */
vi.mock('./pages/space-page.vue', () => ({ default: { render: () => null } }));
vi.mock('./pages/entity-shell.vue', () => ({ default: { render: () => null } }));
vi.mock('./pages/entity-list-page.vue', () => ({ default: { render: () => null } }));

/** 用应用的路由表建一个内存路由器（不含登录门禁与离开守卫，它们在 `router.ts` 里挂在应用的路由器上）。 */
function memoryRouter(): Router {
  return createRouter({ history: createMemoryHistory(), routes });
}

/** 导航之后落在哪里：完整地址与匹配到的路由记录的路径（由外到内）。 */
async function visit(
  address: string
): Promise<{ fullPath: string; matched: string[]; redirectedFrom: string | undefined }> {
  const router = memoryRouter();
  await router.push(address);
  const { fullPath, matched, redirectedFrom } = router.currentRoute.value;
  return {
    fullPath,
    matched: matched.map((record: RouteRecordNormalized) => record.path),
    redirectedFrom: redirectedFrom?.fullPath
  };
}

/** 清单里的段补上示例参数，得到一个具体地址。 */
const concretePath = (path: string): string =>
  workbenchPath(path.replace(':namespace', 'assets').replace(':name', 'Asset').replace(':id', 'p1'));

describe('工作台的路由（ADMIN-US-237，D-25：占用站点根下的业务路由）', () => {
  it('已交付的段都在工作台布局（站点根）下，最后匹配到清单里的那一段', () => {
    const router = memoryRouter();
    for (const route of deliveredSpaceRoutes) {
      const { matched } = router.resolve(concretePath(route.path));
      expect(matched[0]?.path, route.path).toBe('/');
      expect(matched.at(-1)?.path, route.path).toBe(workbenchPath(route.path));
    }
  });

  it('只收录已交付的段：清单里登记了、页面还没交付的段不在路由表里', () => {
    const layout = routes.find(route => route.path === '/' && route.children);
    const paths = (layout?.children ?? []).map(route => route.path);
    expect(paths).toEqual([
      '',
      'entities',
      ...deliveredSpaceRoutes.filter(route => route.section !== 'entities').map(route => route.path),
      // 下线的段（ADMIN-US-265）：重定向
      ...retiredSpaceRoutes.map(route => route.path),
      // 登记进工作台的自定义页面（模板自带订单页，ADMIN-US-284）
      ...SPACE_PAGES.map(page => page.segment)
    ]);
    const undelivered = spaceRoutes.filter(route => !route.page);
    // 分支页（ADMIN-US-253）交付之后，清单里登记的段都已交付
    expect(undelivered).toEqual([]);
    for (const route of undelivered) expect(paths).not.toContain(route.path);
  });

  it('清单里登记、页面还没交付的段与未知地址回到工作台的第一个页面，保留查询与片段', async () => {
    for (const route of spaceRoutes.filter(item => !item.page))
      expect((await visit(`/${route.path}?tab=1#frag`)).fullPath, route.path).toBe('/dashboard?tab=1#frag');
    expect((await visit('/unknown/page')).fullPath).toBe('/dashboard');
  });

  it('AC#10 站点根落到工作台的概览 /dashboard（ADMIN-US-247），保留查询与片段：邀请链接 /#join=… 要带到「还不是成员」页', async () => {
    const landed = await visit('/?tab=1#join=abc');
    expect(landed.fullPath).toBe('/dashboard?tab=1#join=abc');
    expect(landed.matched).toEqual(['/', '/dashboard']);
  });

  it('实体页：工作台的 /entities/:namespace/:name 在工作台布局下', async () => {
    expect(await visit('/entities/assets/Asset')).toMatchObject({
      fullPath: '/entities/assets/Asset',
      matched: ['/', '/entities', '/entities/:namespace/:name']
    });
  });
});

describe('本机工作台库下线（ADMIN-US-267 AC#3）：/local 子树删去，旧地址落到工作台的同名页面，保留查询与片段', () => {
  it('路由表里没有本机数据子树：/local 与 /local/… 只剩重定向，不经过工作台布局之外的任何页面', () => {
    const local = routes.filter(route => route.path === '/local' || route.path.startsWith('/local/'));
    expect(local).toHaveLength(2);
    expect(local.every(route => !route.children && !route.component)).toBe(true);
  });

  it.each([
    ['/local', '/dashboard'],
    ['/local/', '/dashboard'],
    ['/local/dashboard', '/dashboard'],
    ['/local/entities/assets/Asset', '/entities/assets/Asset'],
    ['/local/search?q=1', '/search?q=1']
  ])('%s 到 %s', async (legacy, expected) => {
    expect((await visit(legacy)).fullPath).toBe(expected);
  });
});

describe('过渡重定向已全部下线：概览与搜索（ADMIN-US-247）都是工作台的页面', () => {
  it.each(['dashboard', 'search'])('/%s 在工作台布局下', async name => {
    expect(await visit(`/${name}`)).toMatchObject({ fullPath: `/${name}`, matched: ['/', `/${name}`] });
  });
});

it.each(['/backup', '/local/backup', '/s/a~app/backup'])('已下线的备份页 %s 落到概览', async url => {
  expect((await visit(url)).fullPath).toBe('/dashboard');
});

describe('通知并进顶栏铃铛（ADMIN-US-265）：旧的通知地址转到变更请求列表', () => {
  it('/notifications 到 /pulls（D-33）', async () => {
    expect((await visit('/notifications')).fullPath).toBe('/pulls');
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
    const landed = await visit(legacy);
    expect(landed.fullPath).toBe(expected);
    expect(landed.redirectedFrom).toBe(legacy);
  });

  it('替换当前历史记录：重定向之后后退，回不到旧地址', async () => {
    const history = createMemoryHistory();
    const router = createRouter({ history, routes });
    await router.push('/history');
    await router.push('/s/a~app/pull/p1');
    expect(router.currentRoute.value.fullPath).toBe('/pull/p1');
    history.go(-1);
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/history'));
  });
});
