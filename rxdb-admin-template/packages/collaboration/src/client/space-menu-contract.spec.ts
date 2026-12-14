import { describe, expect, it } from 'vitest';
import type { SpaceGrants } from '../space-features.js';
import { ORDER_PAGE } from './order-page-entry.js';
import {
  deliveredSpaceRoutes,
  filterSpaceMenu,
  spaceEntityMenuPrefix,
  type SpaceMenuGroup
} from './space-directory.js';
import {
  assertSpaceMenuContract,
  expectedSpaceMenuIds,
  spaceMenuFixtures,
  templateSpaceAccess,
  type SpaceMenuLike
} from './space-menu-contract.testing.js';

/** 一端「合规」的菜单：与三端同构，经同一个过滤函数。 */
function goodMenu(grants: SpaceGrants): SpaceMenuLike[] {
  const items = (group: SpaceMenuGroup) => [
    ...deliveredSpaceRoutes.flatMap(route => (route.menu?.group === group ? [{ id: route.menu.key }] : [])),
    ...(group === 'collaboration' ? [{ id: ORDER_PAGE.menu.key }] : [])
  ];
  return filterSpaceMenu<SpaceMenuLike>(
    [
      { id: 'space-assets', children: [{ id: `${spaceEntityMenuPrefix}contract/Asset` }] },
      { id: 'space-planning', children: [{ id: `${spaceEntityMenuPrefix}contract/Plan` }] },
      { id: 'space-catalog', children: [{ id: `${spaceEntityMenuPrefix}contract/Item` }] },
      ...items('top'),
      ...(['collaboration', 'settings'] as const).map(group => ({ id: `space-${group}`, children: items(group) }))
    ],
    grants,
    templateSpaceAccess
  );
}

describe('三端工作台菜单的契约断言（ADMIN-US-242 AC#7、AC#8）', () => {
  it('夹具是五个预设、一名自定义成员与授权未知；参照里管理员有「设置」组，其余没有', () => {
    expect(spaceMenuFixtures.map(fixture => fixture.name)).toEqual([
      'admin',
      'merger',
      'editor',
      'reviewer',
      'viewer',
      'custom',
      'unknown'
    ]);
    const settings = ['space-settings', 'space-members', 'space-invite', 'space-invitations', 'space-protection'];
    for (const fixture of spaceMenuFixtures) {
      const ids = expectedSpaceMenuIds(fixture.grants);
      for (const id of settings) expect(ids.includes(id), `${fixture.name} › ${id}`).toBe(fixture.name === 'admin');
      expect(ids).toContain('space-changes');
    }
  });

  it('合规的菜单通过', () => {
    expect(() => assertSpaceMenuContract('fixture', goodMenu)).not.toThrow();
  });

  it('负例：某一端多出一项（编辑者也看得到成员与权限）时失败，并指出哪一端、哪个夹具与哪一项', () => {
    const extra = (grants: SpaceGrants) => [...goodMenu(grants), { id: 'space-members' }];
    expect(() => assertSpaceMenuContract('vue/shell/workbench-menu.ts', extra)).toThrow(
      'vue/shell/workbench-menu.ts [merger]: 多出 space-members'
    );
  });

  it('参照含模板自带的订单页（ADMIN-US-284）：有 read 的成员都看得到，授权未知时不出现；某一端缺少订单页即失败', () => {
    for (const fixture of spaceMenuFixtures)
      expect(expectedSpaceMenuIds(fixture.grants).includes('space-orders'), fixture.name).toBe(
        fixture.name !== 'unknown'
      );
    const withoutOrders = (grants: SpaceGrants) =>
      goodMenu(grants).map(node =>
        node.id === 'space-collaboration' ?
          { ...node, children: node.children?.filter(child => child.id !== 'space-orders') }
        : node
      );
    expect(() => assertSpaceMenuContract('react/shell/workbench-menu.tsx', withoutOrders)).toThrow(
      'react/shell/workbench-menu.tsx [admin]: 缺少 space-orders'
    );
  });

  it('负例：某一端缺少一项时失败，并指出缺的那一项', () => {
    const missing = (grants: SpaceGrants) =>
      goodMenu(grants).map(node =>
        node.id === 'space-collaboration' ?
          { ...node, children: node.children?.filter(child => child.id !== 'space-audit') }
        : node
      );
    expect(() => assertSpaceMenuContract('angular/shell/workbench-menu.ts', missing)).toThrow(
      'angular/shell/workbench-menu.ts [admin]: 缺少 space-audit'
    );
  });
});
