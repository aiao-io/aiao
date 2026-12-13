import { describe, expect, it, vi } from 'vitest';
import type { Permission } from '../model.js';
import { roleOf, rolePresets } from '../roles.js';
import { noSpaceAccess, spaceFeature, type SpaceGrants } from '../space-features.js';
import {
  closeRemovedBackupTabs,
  closeSpaceTabs,
  decodeSpaceId,
  deliveredSpaceRoutes,
  encodeSpaceId,
  filterSpaceMenu,
  isWorkbenchPath,
  legacyWorkbenchPath,
  movedHistoryPath,
  pickWorkbench,
  retiredSpaceRoutes,
  spaceEntityMenuPrefix,
  spaceMenuVisible,
  spaceRouteGate,
  spaceRouteOf,
  spaceRoutes,
  spaceTabKey,
  trimTrailingSlashes,
  validateWorkbenchPages,
  workbenchPath
} from './space-directory.js';

const alpha = { teamId: '018f2b9e-0000-7000-8000-000000000001', appId: 'assets' };

describe('工作区标识（只为旧地址与存储键保留）', () => {
  it('团队标识与应用标识可逆地编码成一个路径段，不含空间名', () => {
    const segment = encodeSpaceId(alpha);
    expect(segment).toBe('018f2b9e-0000-7000-8000-000000000001~assets');
    expect(segment).not.toContain('/');
    expect(decodeSpaceId(segment)).toEqual(alpha);
  });

  it('含分隔符、斜杠与非 ASCII 字符的标识照样往返', () => {
    for (const space of [
      { teamId: 'a~b', appId: 'c/d' },
      { teamId: '团队 1', appId: 'app?x=1#y' },
      { teamId: '%7E_005f', appId: '~' },
      { teamId: 'emoji-😀', appId: 'a_b' }
    ]) {
      const segment = encodeSpaceId(space);
      expect(segment.split('~')).toHaveLength(2);
      expect(segment).not.toContain('/');
      expect(decodeSpaceId(segment)).toEqual(space);
      // 只含 URI 非保留字符：路由器解码前后都一样
      expect(decodeURIComponent(segment)).toBe(segment);
      expect(encodeURIComponent(segment)).toBe(segment);
    }
  });

  it('形状不对的路径段解析为 null', () => {
    for (const segment of ['', 'only-one', 'a~b~c', '~b', 'a~', 'a~%41', 'a~_zz00', 'a~b c'])
      expect(decodeSpaceId(segment)).toBeNull();
  });
});

describe('工作台路由清单（ADMIN-US-237，D-25 改写）', () => {
  it('一次登记信息架构里的全部段；带参数的段没有菜单项；只有已交付的段进路由表与侧栏', () => {
    expect(spaceRoutes.map(route => route.path)).toEqual([
      'entities',
      'entities/:namespace/:name',
      'dashboard',
      'my-changes',
      'search',
      'pulls',
      'pull/:id',
      'branches',
      'my-changes/history',
      'history',
      'audit',
      'members',
      'invite',
      'invitations',
      'protection',
      'usage'
    ]);
    expect(deliveredSpaceRoutes.map(route => route.path)).toEqual([
      'entities',
      'entities/:namespace/:name',
      'dashboard',
      'my-changes',
      'search',
      'pulls',
      'pull/:id',
      // 分支页（ADMIN-US-253）与备份页（ADMIN-US-268）已交付：清单里的段都已交付
      'branches',
      'my-changes/history',
      'history',
      'audit',
      'members',
      'invite',
      'invitations',
      'protection',
      'usage'
    ]);
    expect(spaceRoutes.filter(route => route.path.includes(':')).every(route => route.menu === null)).toBe(true);
    // 通知分区并进顶栏铃铛（ADMIN-US-265）：侧栏少一项，旧地址由三端路由按下线清单转到变更请求列表（D-33 起是 /pulls）
    expect(retiredSpaceRoutes).toEqual([{ path: 'notifications', redirect: '/pulls' }]);
    expect(spaceRouteOf('/notifications')).toEqual({
      location: { section: 'pulls', changeId: null },
      redirect: '/pulls'
    });
    // 变更请求照 GitHub 的拉取请求（D-33）：列表 /pulls 的菜单项也认详情 /pull/:id，侧栏、面包屑与外壳页签在详情页上仍是「变更请求」
    expect(spaceRoutes.find(route => route.path === 'pulls')?.menu).toEqual({
      key: 'space-changes',
      label: '变更请求',
      icon: 'git-pull-request',
      group: 'collaboration',
      aliases: ['pull']
    });
    // 信息架构的「协作：变更请求、分支、审计」：历史并进「我的修改」页的历史页签（2026-12-08，照 GitHub Desktop；2026-12-11 起页签用路径
    // /my-changes/history，分区 history，与修改页签共用外壳页签栏里的一个页签），这两段都没有菜单项，旧地址 /history 换到历史页签；
    // 审计是单独一页（ADMIN-US-259）
    expect(spaceRoutes.find(route => route.path === 'history')?.menu).toBeNull();
    expect(spaceRoutes.find(route => route.path === 'my-changes/history')).toMatchObject({
      section: 'history',
      menu: null,
      tab: 'my-changes'
    });
    expect(spaceRouteOf('/my-changes/history')).toEqual({
      location: { section: 'history', changeId: null },
      redirect: null
    });
    expect(spaceRouteOf('/my-changes')).toEqual({
      location: { section: 'my-changes', changeId: null },
      redirect: null
    });
    expect(spaceRouteOf('/history', [], '?version=v1')).toEqual({
      location: { section: 'history', changeId: null },
      redirect: '/my-changes/history?version=v1'
    });
    // 带 view=changes 的旧地址（Angular 宿主独有的分支改动页，2026-12-10 下线）同样换到历史页签
    expect(spaceRouteOf('/history', [], '?branch=b1&view=changes&version=v1')).toEqual({
      location: { section: 'history', changeId: null },
      redirect: '/my-changes/history?version=v1'
    });
    expect(movedHistoryPath('?branch=b1')).toBe('/my-changes/history');
    expect(spaceRoutes.find(route => route.path === 'audit')?.menu).toEqual({
      key: 'space-audit',
      label: '审计',
      icon: 'scroll-text',
      group: 'collaboration'
    });
    expect(
      Object.fromEntries(spaceRoutes.filter(route => route.menu).map(route => [route.menu!.key, route.menu!.group]))
    ).toEqual({
      'space-dashboard': 'top',
      'space-search': 'top',
      'space-my-changes': 'top',
      'space-changes': 'collaboration',
      'space-branches': 'collaboration',
      'space-audit': 'collaboration',
      'space-members': 'settings',
      'space-invite': 'settings',
      'space-invitations': 'settings',
      'space-protection': 'settings',
      'space-usage': 'settings'
    });
    // 每一项都带功能键（ADMIN-US-242）：设置组的四项各对应功能权限表里的一行（都要 manage），其余是浏览
    expect(Object.fromEntries(spaceRoutes.map(route => [route.path, route.feature]))).toEqual({
      entities: 'browse',
      'entities/:namespace/:name': 'browse',
      dashboard: 'browse',
      search: 'browse',
      'my-changes': 'browse',
      pulls: 'browse-changes',
      'pull/:id': 'browse-changes',
      branches: 'browse',
      'my-changes/history': 'browse',
      history: 'browse',
      audit: 'browse',
      members: 'members',
      invite: 'invite',
      invitations: 'invitations',
      protection: 'protection',
      usage: 'usage'
    });
    for (const route of spaceRoutes.filter(item => item.menu?.group === 'settings'))
      expect(spaceFeature(route.feature).requires, route.path).toEqual([['read', 'manage']]);
  });

  it('工作台地址在站点根下', () => {
    expect(workbenchPath()).toBe('/entities');
    expect(workbenchPath('pull/pr-1')).toBe('/pull/pr-1');
  });

  it('工作台地址：站点根与清单里的段（含未交付的段）；本机数据、登录页与旧地址不是', () => {
    for (const path of [
      '/',
      '/entities/assets/Asset',
      '/pulls',
      '/pull/pr-1',
      '/history',
      '/members',
      '/my-changes',
      '/audit'
    ])
      expect(isWorkbenchPath(path)).toBe(true);
    for (const path of ['/local', '/local/entities/assets/Asset', '/local/dashboard', '/login', '/s', '/collaboration'])
      expect(isWorkbenchPath(path)).toBe(false);
    // 概览与搜索（ADMIN-US-247）是工作台的页面，不再重定向到本机数据子树
    for (const path of ['/dashboard', '/search']) expect(isWorkbenchPath(path)).toBe(true);
  });
});

describe('旧地址的重定向（ADMIN-US-237 AC#6）', () => {
  it('/collaboration、/s 与 /s/:空间 到站点根；/s/:空间/<段> 到同名段，空间标识不再解析', () => {
    expect(legacyWorkbenchPath('/collaboration')).toBe('/');
    expect(legacyWorkbenchPath('/collaboration/')).toBe('/');
    expect(legacyWorkbenchPath('/s')).toBe('/');
    expect(legacyWorkbenchPath('/s/')).toBe('/');
    expect(legacyWorkbenchPath(`/s/${encodeSpaceId(alpha)}`)).toBe('/');
    expect(legacyWorkbenchPath(`/s/${encodeSpaceId(alpha)}/pulls`)).toBe('/pulls');
    expect(legacyWorkbenchPath(`/s/${encodeSpaceId(alpha)}/pull/pr-1`)).toBe('/pull/pr-1');
    expect(legacyWorkbenchPath(`/s/${encodeSpaceId(alpha)}/entities/assets/Asset/`)).toBe('/entities/assets/Asset');
    expect(legacyWorkbenchPath('/s/not-a-space/history')).toBe('/history');
  });

  it('已下线的本机数据子树（ADMIN-US-267 AC#3）：/local 到站点根，/local/<段> 到工作台的同名页面', () => {
    expect(legacyWorkbenchPath('/local')).toBe('/');
    expect(legacyWorkbenchPath('/local/')).toBe('/');
    expect(legacyWorkbenchPath('/local/dashboard')).toBe('/dashboard');
    expect(legacyWorkbenchPath('/local/entities/assets/Asset')).toBe('/entities/assets/Asset');
    expect(legacyWorkbenchPath('/local/search')).toBe('/search');
  });

  it('不是旧地址时为 null', () => {
    for (const path of ['/', '/pulls', '/locale', '/localhost', '/search', '/session', '/collaboration-api/config'])
      expect(legacyWorkbenchPath(path)).toBeNull();
  });
});

describe('三端共用的地址解析', () => {
  it('段对应分区与变更请求；站点根按第一段；不在清单里或页面未交付的段改去第一段', () => {
    expect(spaceRouteOf('/pull/pr-1')).toEqual({
      location: { section: 'pulls', changeId: 'pr-1' },
      redirect: null
    });
    // 列表与详情的查询（状态、分组、页签与讨论）不是位置：只交给读查询的页面
    expect(spaceRouteOf('/pulls', [], '?state=closed&group=mine')).toEqual({
      location: { section: 'pulls', changeId: null },
      redirect: null
    });
    expect(spaceRouteOf('/pull/pr-1', [], '?tab=files')).toEqual({
      location: { section: 'pulls', changeId: 'pr-1' },
      redirect: null
    });
    expect(spaceRouteOf('/members').location.section).toBe('members');
    // 「我的修改」（ADMIN-US-231）已交付：查询参数 `tab` 不影响分区
    expect(spaceRouteOf('/my-changes')).toEqual({
      location: { section: 'my-changes', changeId: null },
      redirect: null
    });
    expect(spaceRouteOf('/entities/assets/Asset')).toEqual({
      location: { section: 'entities', changeId: null },
      redirect: null
    });
    expect(spaceRouteOf('/')).toEqual({ location: { section: 'entities', changeId: null }, redirect: null });
    expect(spaceRouteOf('/retired').redirect).toBe('/entities');
    expect(spaceRouteOf('/pull/a/b').redirect).toBe('/entities');
    // 改名之前的 /changes 不在清单里（产品没上线，不留旧地址）：同不认识的段，改去第一段
    expect(spaceRouteOf('/changes').redirect).toBe('/entities');
    expect(spaceRouteOf('/changes/pr-1').redirect).toBe('/entities');
    // 分支页已交付（ADMIN-US-253）：不再改去第一段
    expect(spaceRouteOf('/branches')).toEqual({ location: { section: 'branches', changeId: null }, redirect: null });
    // 审计页已交付（ADMIN-US-259）：不再改去第一段
    expect(spaceRouteOf('/audit')).toEqual({ location: { section: 'audit', changeId: null }, redirect: null });
  });
});

describe('部署里唯一的工作区', () => {
  it('取可见的那一个；一个都没有时为 null（不是成员）；读到多个时按标识顺序稳定地取第一个', () => {
    expect(pickWorkbench([])).toBeNull();
    expect(pickWorkbench([{ ...alpha, name: '工作台' }])).toEqual({ ...alpha, name: '工作台' });
    const beta = { teamId: '018f2b9e-0000-7000-8000-000000000002', appId: 'assets' };
    expect(pickWorkbench([beta, alpha])).toEqual(alpha);
    expect(pickWorkbench([alpha, beta])).toEqual(alpha);
  });
});

describe('换账号时关掉工作台页签（ADMIN-US-237 AC#9）', () => {
  it('关掉站点根、清单里的段与旧地址的页签（固定的先取消固定；已下线的本机数据子树也是旧地址，ADMIN-US-267），登录页的页签不动', () => {
    const state = {
      tabs: [
        { key: 'a', url: '/pull/p1?tab=files', pinned: false },
        { key: 'b', url: '/local/entities/assets/Asset', pinned: false },
        { key: 'c', url: '/entities/assets/Asset?filter=x', pinned: true },
        { key: 'd', url: '/', pinned: false },
        { key: 'e', url: `/s/${encodeSpaceId(alpha)}/history`, pinned: false },
        { key: 'f', url: '/local', pinned: false },
        { key: 'g', url: '/login', pinned: false }
      ]
    };
    const closed: string[] = [];
    const unpinned: string[] = [];
    closeSpaceTabs({ value: state, close: key => closed.push(key), togglePin: key => unpinned.push(key) });
    expect(closed).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(unpinned).toEqual(['c']);
  });
});

it('启动时清理已保存的备份页签，包括固定页签与旧地址', () => {
  const close = vi.fn();
  const togglePin = vi.fn();
  closeRemovedBackupTabs({
    value: {
      tabs: [
        { key: 'backup', url: '/backup?from=old', pinned: true },
        { key: 'local', url: '/local/backup/#guide', pinned: false },
        { key: 'space', url: '/s/a~app/backup', pinned: false },
        { key: 'search', url: '/search', pinned: true }
      ]
    },
    close,
    togglePin
  });
  expect(togglePin.mock.calls).toEqual([['backup']]);
  expect(close.mock.calls).toEqual([['backup'], ['local'], ['space']]);
});

describe('侧栏按功能权限表过滤（ADMIN-US-242 AC#1、AC#2、AC#9）', () => {
  const known = (...held: Permission[]): SpaceGrants => ({ status: 'known', permissions: ['read', ...held] });
  const unknown: SpaceGrants = { status: 'unknown', permissions: [] };
  /** 与三端工作台菜单同构的树：数据组、我的修改、协作组与设置组。 */
  const menu = [
    {
      id: 'space-data',
      children: [{ id: `${spaceEntityMenuPrefix}assets/Thing` }, { id: `${spaceEntityMenuPrefix}assets/Other` }]
    },
    { id: 'space-my-changes' },
    { id: 'space-collaboration', children: [{ id: 'space-changes' }, { id: 'space-audit' }] },
    {
      id: 'space-settings',
      children: [
        { id: 'space-members' },
        { id: 'space-invite' },
        { id: 'space-invitations' },
        { id: 'space-protection' }
      ]
    }
  ];
  const ids = (nodes: readonly { id: string; children?: readonly { id: string }[] }[]): string[] =>
    nodes.flatMap(node => [node.id, ...ids(node.children ?? [])]);

  it('没有 manage 的成员「设置」组整组不出现，空分组一并去掉；管理员全部保留', () => {
    expect(ids(filterSpaceMenu(menu, known('manage'), noSpaceAccess))).toEqual(ids(menu));
    for (const held of [known(), known('edit', 'comment'), known('edit', 'comment', 'review', 'merge')])
      expect(ids(filterSpaceMenu(menu, held, noSpaceAccess))).toEqual(ids(menu.slice(0, 3)));
  });

  it('授权未知时可以浏览：数据组、我的修改与协作组保留，「设置」组不出现（AC#4）', () => {
    expect(ids(filterSpaceMenu(menu, unknown, noSpaceAccess))).toEqual(ids(menu.slice(0, 3)));
  });

  it('实体菜单声明了所需权限时（AC#6）：有该权限的成员看到，其余成员与授权未知时看不到', () => {
    const declared = { 'assets/Thing': { requires: ['merge'] as Permission[] } };
    const entity = `${spaceEntityMenuPrefix}assets/Thing`;
    expect(spaceMenuVisible(entity, known('merge'), declared)).toBe(true);
    expect(spaceMenuVisible(entity, known('edit'), declared)).toBe(false);
    expect(spaceMenuVisible(entity, unknown, declared)).toBe(false);
    expect(spaceMenuVisible(`${spaceEntityMenuPrefix}assets/Other`, known(), declared)).toBe(true);
    // 声明只作用于工作台的菜单：整组只剩没声明的实体
    expect(ids(filterSpaceMenu(menu, known('edit'), declared))).toEqual([
      'space-data',
      `${spaceEntityMenuPrefix}assets/Other`,
      'space-my-changes',
      'space-collaboration',
      'space-changes',
      'space-audit'
    ]);
  });
});

describe('路由的门（ADMIN-US-242 AC#3、AC#4）', () => {
  const access = (held: readonly Permission[] | null) =>
    held ?
      { status: 'known' as const, permissions: held, role: roleOf(held), ready: true }
    : { status: 'unknown' as const, permissions: [], role: null, ready: true };

  it('编辑者直达成员与权限：不放行，写明需要管理员、当前是编辑者；管理员放行', () => {
    expect(spaceRouteGate('/members', access(rolePresets.editor), noSpaceAccess)).toEqual({
      open: false,
      feature: 'members',
      reason: 'missing-permission',
      requiredRoles: ['admin'],
      currentRole: 'editor'
    });
    expect(spaceRouteGate('/members', access(rolePresets.admin), noSpaceAccess)).toEqual({
      open: true,
      feature: 'members',
      notice: false
    });
    for (const path of ['/invite', '/invitations', '/protection'])
      expect(spaceRouteGate(path, access(rolePresets.merger), noSpaceAccess)).toMatchObject({
        open: false,
        reason: 'missing-permission',
        requiredRoles: ['admin'],
        currentRole: 'merger'
      });
  });

  it('授权未知：直达成员与权限写明还没取到授权；其余工作台页面放行并带常驻说明，实体页不带', () => {
    expect(spaceRouteGate('/members', access(null), noSpaceAccess)).toMatchObject({
      open: false,
      reason: 'grants-unknown',
      requiredRoles: []
    });
    for (const path of ['/my-changes', '/pulls', '/pull/pr-1', '/history'])
      expect(spaceRouteGate(path, access(null), noSpaceAccess), path).toMatchObject({ open: true, notice: true });
    for (const path of ['/', '/entities', '/entities/assets/Thing'])
      expect(spaceRouteGate(path, access(null), noSpaceAccess), path).toMatchObject({ open: true, notice: false });
  });

  it('实体页声明了所需权限（AC#6）：没有该权限的角色直达时不放行并写明需要的角色', () => {
    const declared = { 'assets/Thing': { requires: ['merge'] as Permission[] } };
    expect(spaceRouteGate('/entities/assets/Thing', access(rolePresets.editor), declared)).toMatchObject({
      open: false,
      feature: 'browse',
      reason: 'missing-permission',
      requiredRoles: ['merger'],
      currentRole: 'editor'
    });
    expect(spaceRouteGate('/entities/assets/Thing', access(rolePresets.merger), declared).open).toBe(true);
    expect(spaceRouteGate('/entities/assets/Other', access(rolePresets.viewer), declared).open).toBe(true);
  });
});

describe('登记进工作台的自定义页面（ADMIN-US-242 AC#6）', () => {
  const pages = [{ segment: 'report', menu: { key: 'space-report', label: '报表', group: 'collaboration' as const } }];
  const access = (held: readonly Permission[]) => ({
    status: 'known' as const,
    permissions: held,
    role: roleOf(held),
    ready: true
  });

  it('站点根下的 /<段名> 是自定义页面，不改去第一段；没有登记的段照旧改去第一段', () => {
    expect(spaceRouteOf('/report', pages)).toEqual({ location: { section: 'page', changeId: null }, redirect: null });
    expect(spaceRouteOf('/report').redirect).toBe('/entities');
  });

  it('门按页面的菜单标识找所需权限的声明：没有该权限的角色不放行并写明需要的角色；没有声明时放行', () => {
    const declared = { 'space-report': { requires: ['merge'] as Permission[] } };
    expect(spaceRouteGate('/report', access(rolePresets.editor), declared, pages)).toMatchObject({
      open: false,
      reason: 'missing-permission',
      requiredRoles: ['merger'],
      currentRole: 'editor'
    });
    expect(spaceRouteGate('/report', access(rolePresets.merger), declared, pages).open).toBe(true);
    expect(spaceRouteGate('/report', access(rolePresets.viewer), noSpaceAccess, pages).open).toBe(true);
  });

  it('自定义页面的段与菜单标识：不能与路由清单、本机数据与旧地址重名，菜单标识不能重复，违反时启动即报错并指出是哪一项', () => {
    expect(() => validateWorkbenchPages(pages)).not.toThrow();
    expect(() =>
      validateWorkbenchPages([{ segment: 'members', menu: { key: 'space-x', label: 'x', group: 'settings' } }])
    ).toThrow('workbench page "members": segment is already used by the workbench');
    expect(() =>
      validateWorkbenchPages([{ segment: 'local', menu: { key: 'space-x', label: 'x', group: 'settings' } }])
    ).toThrow('workbench page "local": segment is already used by the workbench');
    expect(() =>
      validateWorkbenchPages([{ segment: 'a/b', menu: { key: 'space-x', label: 'x', group: 'settings' } }])
    ).toThrow('workbench page "a/b": segment must be a single path segment');
    expect(() => validateWorkbenchPages([...pages, { ...pages[0], segment: 'other' }])).toThrow(
      'workbench page "other": menu key "space-report" is already used'
    );
    expect(() =>
      validateWorkbenchPages([{ segment: 'x', menu: { key: 'space-members', label: 'x', group: 'settings' } }])
    ).toThrow('workbench page "x": menu key "space-members" is already used');
  });
});

describe('外壳页签栏里的页签键（2026-12-11：「我的修改」页的历史页签与修改页签共用一个页签）', () => {
  it('每个路径一个页签：去掉查询、片段与末尾斜杠，变更请求的每条详情各一个页签', () => {
    expect(spaceTabKey('/my-changes')).toBe('/my-changes');
    expect(spaceTabKey('/my-changes?x=1#top')).toBe('/my-changes');
    expect(spaceTabKey('/pulls/')).toBe('/pulls');
    expect(spaceTabKey('/pull/p1?tab=files')).toBe('/pull/p1');
    expect(spaceTabKey('/entities/assets/Asset')).toBe('/entities/assets/Asset');
    expect(spaceTabKey('/')).toBe('/');
    expect(spaceTabKey('')).toBe('/');
  });

  it('清单里写了 tab 的段并进它指的那一段：/my-changes/history 与 /my-changes 是同一个页签，要定位的版本写在查询里不分页签', () => {
    expect(spaceTabKey('/my-changes/history')).toBe('/my-changes');
    expect(spaceTabKey('/my-changes/history/')).toBe('/my-changes');
    expect(spaceTabKey('/my-changes/history?version=v1')).toBe('/my-changes');
    // 别的以它开头的地址不受影响
    expect(spaceTabKey('/my-changes/other')).toBe('/my-changes/other');
    expect(spaceRoutes.filter(route => route.tab !== undefined).map(route => [route.path, route.tab])).toEqual([
      ['my-changes/history', 'my-changes']
    ]);
  });
});

describe('去末尾斜杠不回溯（CodeQL js/polynomial-redos：地址来自浏览器，长串斜杠不能拖慢页面）', () => {
  // 回溯式正则（`/\/+$/`）在三万个斜杠后跟一个别的字符上要一秒多；循环是线性的，几毫秒
  const slashes = '/'.repeat(30_000);

  it('trimTrailingSlashes 去掉全部末尾斜杠，中间与开头的不动', () => {
    expect(trimTrailingSlashes('/pulls///')).toBe('/pulls');
    expect(trimTrailingSlashes('/a//b/')).toBe('/a//b');
    expect(trimTrailingSlashes('/')).toBe('');
    expect(trimTrailingSlashes('')).toBe('');
    expect(trimTrailingSlashes(`${slashes}x`)).toBe(`${slashes}x`);
    expect(trimTrailingSlashes(`x${slashes}`)).toBe('x');
  });

  it('页签键与清理备份页签的路径处理在长串斜杠上线性返回', () => {
    const close = vi.fn();
    const started = performance.now();
    expect(spaceTabKey(`${slashes}x`)).toBe(`${slashes}x`);
    closeRemovedBackupTabs({
      value: { tabs: [{ key: 'long', url: `${slashes}x`, pinned: false }] },
      close,
      togglePin: vi.fn()
    });
    expect(performance.now() - started).toBeLessThan(300);
    expect(close).not.toHaveBeenCalled();
  });
});
