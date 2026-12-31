import { ORDER_PAGE, orderEnMessages, orderZhMessages } from '@aiao/rx-admin-template-orders/entry';
import type { Permission } from '@aiao/rx-collaboration';
import { deliveredSpaceRoutes, workbenchPath, type ShellLocation } from '@aiao/rx-collaboration/auth';
import { collaborationEnMessages, collaborationZhMessages } from '@aiao/rx-collaboration/messages';
import { assertSpaceMenuContract } from '@aiao/rx-collaboration/testing';
import { I18n } from '@aiao/rx-i18n';
import { I18nProvider } from '@aiao/rx-i18n-react';
import { act, renderHook } from '@testing-library/react';
import { Flag, FolderKanban, ShoppingBag } from 'lucide-react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import {
  domainEnMessages,
  domainModelEnMessages,
  domainModelZhMessages,
  domainZhMessages
} from '../i18n/domain-messages';
import { buildSpaceMenu, pushableBadgeOf, useSpaceMenu } from './workbench-menu';

/** 已知授权：查看权加给出的权限（ADMIN-US-242：菜单按授权快照查功能权限表）。 */
const grants = (...held: Permission[]) => ({ status: 'known' as const, permissions: ['read', ...held] });

describe('工作台的侧栏（ADMIN-US-237；本机工作台库已下线，没有本机数据的菜单，ADMIN-US-267）', () => {
  it('「资产管理」「项目管理」「商品管理」三组的实体中英文切换只改变显示名，保持菜单身份与路由；每个实体都带图标，planning 夹具与商品有自己的图标', async () => {
    const runtime = new I18n({
      locale: 'en',
      catalogs: [
        {
          locale: 'en',
          namespace: 'workbench',
          messages: { ...domainEnMessages, ...collaborationEnMessages, ...orderEnMessages }
        },
        {
          locale: 'zh-Hans',
          namespace: 'workbench',
          messages: { ...domainZhMessages, ...collaborationZhMessages, ...orderZhMessages }
        },
        { locale: 'en', namespace: 'rx-model', messages: domainModelEnMessages },
        { locale: 'zh-Hans', namespace: 'rx-model', messages: domainModelZhMessages }
      ],
      namespace: 'workbench'
    });
    const group = (id: string, translate?: I18n['t']) =>
      buildSpaceMenu(grants(), translate).find(node => node.id === id);
    const englishAssets = group('space-assets', runtime.t)!;
    const englishPlanning = group('space-planning', runtime.t)!;
    const englishCatalog = group('space-catalog', runtime.t)!;
    expect(englishAssets.children?.map(entry => entry.label)).toEqual([
      'Assets',
      'Asset categories',
      'Maintenance records'
    ]);
    expect(englishPlanning.children?.map(entry => entry.label)).toEqual(['Milestones', 'Projects']);
    expect(englishCatalog.children?.map(entry => entry.label)).toEqual(['Products', 'Orders']);
    await runtime.setLocale('zh-Hans');
    const chineseAssets = group('space-assets', runtime.t)!;
    const chinesePlanning = group('space-planning', runtime.t)!;
    const chineseCatalog = group('space-catalog', runtime.t)!;
    expect(chineseAssets.children?.map(entry => entry.label)).toEqual(['资产', '资产分类', '维护记录']);
    expect(chinesePlanning.children?.map(entry => entry.label)).toEqual(['里程碑', '项目']);
    expect(chineseCatalog.children?.map(entry => entry.label)).toEqual(['商品', '订单']);
    expect(chineseAssets.children?.map(({ id, route }) => ({ id, route }))).toEqual(
      englishAssets.children?.map(({ id, route }) => ({ id, route }))
    );
    expect(chinesePlanning.children?.map(({ id, route }) => ({ id, route }))).toEqual(
      englishPlanning.children?.map(({ id, route }) => ({ id, route }))
    );
    expect(chineseCatalog.children?.map(({ id, route }) => ({ id, route }))).toEqual(
      englishCatalog.children?.map(({ id, route }) => ({ id, route }))
    );
    const items = [
      ...(englishAssets.children ?? []),
      ...(englishPlanning.children ?? []),
      ...(englishCatalog.children ?? [])
    ];
    expect(items.every(item => item.route?.startsWith('/entities/') || item.route === '/orders')).toBe(true);
    expect(items.filter(item => item.icon === undefined).map(item => item.id)).toEqual([]);
    expect(items.find(item => item.id === 'space-entity:planning/Project')?.icon).toMatchObject({ type: FolderKanban });
    expect(items.find(item => item.id === 'space-entity:planning/Milestone')?.icon).toMatchObject({ type: Flag });
    expect(items.find(item => item.id === 'space-entity:catalog/CatalogItem')?.icon).toMatchObject({
      type: ShoppingBag
    });
    runtime.destroy();
  });

  it('工作台菜单：概览与「我的修改」排最前，其后是按命名空间分的实体组，再后按路由清单的已交付段生成、标识与顺序和清单相同，分「协作」「设置」两组；设置组只对持有 manage 的成员出现（ADMIN-US-237、ADMIN-US-238）', () => {
    const menu = buildSpaceMenu(grants('edit', 'manage'));
    expect(menu.map(group => group.id)).toEqual([
      'space-dashboard',
      'space-my-changes',
      'space-search',
      'space-assets',
      'space-planning',
      'space-catalog',
      'space-collaboration',
      'space-settings'
    ]);
    const [dashboard, myChanges, search, assets, planning, catalog, collaboration, settings] = menu;
    expect(dashboard).toMatchObject({ route: '/dashboard', testId: 'space-dashboard' });
    expect(search).toMatchObject({ route: '/search', testId: 'space-search' });
    expect(myChanges).toMatchObject({ route: workbenchPath('my-changes'), testId: 'space-my-changes' });
    for (const item of [dashboard, search, myChanges]) expect(item?.icon).toBeDefined();
    // 实体组（ADMIN-US-238）：工作台库里的实体按命名空间分成「资产管理」「项目管理」「商品管理」，各指向站点根下的实体页；就是注册清单
    // （ADMIN-US-246，planning 也在；商品 ADMIN-US-282）
    expect(assets?.label).toBe('资产管理');
    expect(planning?.label).toBe('项目管理');
    expect(catalog?.label).toBe('商品管理');
    expect(assets?.children?.map(item => item.route)).toEqual(
      ['assets/Asset', 'assets/AssetCategory', 'assets/AssetEvent'].map(path => workbenchPath(`entities/${path}`))
    );
    expect(planning?.children?.map(item => item.route)).toEqual(
      ['planning/Milestone', 'planning/Project'].map(path => workbenchPath(`entities/${path}`))
    );
    expect(catalog?.children?.map(item => item.route)).toEqual([
      workbenchPath('entities/catalog/CatalogItem'),
      '/orders'
    ]);
    expect(
      [...(assets?.children ?? []), ...(planning?.children ?? []), ...(catalog?.children ?? [])].every(
        item => item.testId === (item.id === 'space-orders' ? 'space-orders' : 'space-entity-nav-link')
      )
    ).toBe(true);
    const keys = (group: string) =>
      deliveredSpaceRoutes.flatMap(route => (route.menu?.group === group ? [route.menu.key] : []));
    // 模板自带的订单页（ADMIN-US-284）接在「商品管理」组末尾
    expect(collaboration?.children?.map(item => item.id)).toEqual(keys('collaboration'));
    expect(settings?.children?.map(item => item.id)).toEqual(keys('settings'));
    const all = [...(collaboration?.children ?? []), ...(settings?.children ?? [])];
    expect(all.map(item => item.testId)).toEqual(all.map(item => item.id));
    const routes = deliveredSpaceRoutes
      .filter(route => route.menu && route.menu.group !== 'top')
      .sort((a, b) => Number(a.menu!.group === 'settings') - Number(b.menu!.group === 'settings'))
      .map(route => workbenchPath(route.path));
    expect(all.map(item => item.route)).toEqual(routes);
    expect(all.every(item => item.icon !== undefined)).toBe(true);
    // 没有 manage 的成员：设置组整组不出现
    expect(buildSpaceMenu(grants()).map(group => group.id)).toEqual([
      'space-dashboard',
      'space-my-changes',
      'space-search',
      'space-assets',
      'space-planning',
      'space-catalog',
      'space-collaboration'
    ]);
    // 「协作」组：变更请求、分支（ADMIN-US-253）、审计（ADMIN-US-259）；历史并进「我的修改」页的历史页签（2026-12-08），侧栏不再有历史
    const ids = all.map(item => item.id);
    expect(ids.indexOf('space-branches')).toBe(ids.indexOf('space-changes') + 1);
    expect(ids.indexOf('space-audit')).toBe(ids.indexOf('space-branches') + 1);
    expect(ids).not.toContain('space-history');
    // 变更请求照 GitHub 的拉取请求（D-33）：列表 /pulls，详情 /pull/:id 经别名仍归这一项（侧栏高亮、面包屑与页签标题）
    expect(all.find(item => item.id === 'space-changes')).toMatchObject({ route: '/pulls', aliases: ['/pull'] });
    expect(all.filter(item => item.aliases).map(item => item.id)).toEqual(['space-changes']);
  });

  it('按功能权限表过滤：五个预设、一名自定义成员与授权未知下的菜单标识与协作包的参照逐项相同，多出或缺少一项即失败（ADMIN-US-242 AC#7、AC#8）', () => {
    assertSpaceMenuContract('react/shell/workbench-menu.tsx', access => buildSpaceMenu(access), {
      pages: [ORDER_PAGE],
      declarations: { [ORDER_PAGE.menu.key]: { requires: ['read'] } }
    });
  });

  it('授权未知时可以浏览：概览、我的修改、实体组与协作组照常，「设置」组不出现（ADMIN-US-242 AC#4）', () => {
    expect(buildSpaceMenu({ status: 'unknown', permissions: [] }).map(group => group.id)).toEqual([
      'space-dashboard',
      'space-my-changes',
      'space-search',
      'space-assets',
      'space-planning',
      'space-catalog',
      'space-collaboration'
    ]);
  });
});

describe('菜单项上的徽标（ADMIN-US-231、ADMIN-US-248）', () => {
  it('「我的修改」挂 ↑N，实体组里的实体挂该实体的未推送数，「用量与配额」挂接近上限的标记，其余不挂', () => {
    expect(pushableBadgeOf('space-my-changes')).toEqual({});
    expect(pushableBadgeOf('space-entity:assets/Asset')).toEqual({ entity: 'assets/Asset' });
    expect(pushableBadgeOf('space-usage')).toEqual({ usage: true });
    expect(pushableBadgeOf('space-members')).toBeUndefined();
  });
});

describe('外壳读的工作台菜单随界面语言重建', () => {
  it('切换语言后同一个位置的菜单换成新语言的显示名：翻译函数的引用不随语言变化，菜单不沿用旧语言', async () => {
    const runtime = new I18n({
      locale: 'zh-Hans',
      catalogs: [
        {
          locale: 'en',
          namespace: 'workbench',
          messages: { ...domainEnMessages, ...collaborationEnMessages, ...orderEnMessages }
        },
        {
          locale: 'zh-Hans',
          namespace: 'workbench',
          messages: { ...domainZhMessages, ...collaborationZhMessages, ...orderZhMessages }
        },
        { locale: 'en', namespace: 'rx-model', messages: domainModelEnMessages },
        { locale: 'zh-Hans', namespace: 'rx-model', messages: domainModelZhMessages }
      ],
      namespace: 'workbench'
    });
    const location: ShellLocation = {
      kind: 'space',
      teamId: 'team',
      appId: 'app',
      name: '商品',
      role: 'viewer',
      permissions: ['read'],
      loading: false,
      databaseConnected: true
    };
    const { result } = renderHook(() => useSpaceMenu(location), {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <I18nProvider value={runtime}>{children}</I18nProvider>
      )
    });
    const labels = () =>
      result.current
        .filter(group => ['space-assets', 'space-planning', 'space-catalog'].includes(group.id))
        .flatMap(group => group.children?.map(entry => entry.label) ?? []);
    expect(labels()).toEqual(['资产', '资产分类', '维护记录', '里程碑', '项目', '商品', '订单']);
    await act(() => runtime.setLocale('en'));
    expect(labels()).toEqual([
      'Assets',
      'Asset categories',
      'Maintenance records',
      'Milestones',
      'Projects',
      'Products',
      'Orders'
    ]);
    runtime.destroy();
  });
});
