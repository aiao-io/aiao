/**
 * 三端工作台菜单的契约断言（ADMIN-US-242 AC#7、AC#8）：三端的 `workbench-menu` 单测各调它一次，对同一组授权比对产出的菜单标识集合；
 * 每一端都与路由清单加功能权限表给出的参照相同，三端之间也就逐项相同。某一端多出或缺少一项时报出是哪一端、哪个授权夹具与哪一项。
 * 只给测试用，经 `@aiao/rx-collaboration/testing` 导出。
 */
import type { Permission } from '../model.js';
import { roleIds, rolePresets } from '../roles.js';
import { noSpaceAccess, type SpaceAccessDeclarations, type SpaceGrants } from '../space-features.js';
import {
  deliveredSpaceRoutes,
  filterSpaceMenu,
  spaceEntityMenuPrefix,
  type SpaceMenuGroup,
  type WorkbenchPageEntry
} from './space-directory.js';

/** 菜单树的结构部分（三端的 `MenuNode` 都满足它）。 */
export interface SpaceMenuLike {
  readonly id: string;
  readonly children?: readonly SpaceMenuLike[];
}

/** 比对用的授权夹具：五个角色预设、一名自定义成员（查看、评论、合并权）与授权未知。 */
export const spaceMenuFixtures: readonly { readonly name: string; readonly grants: SpaceGrants }[] = [
  ...roleIds.map(role => ({ name: role, grants: { status: 'known' as const, permissions: rolePresets[role] } })),
  { name: 'custom', grants: { status: 'known', permissions: ['read', 'comment', 'merge'] satisfies Permission[] } },
  { name: 'unknown', grants: { status: 'unknown', permissions: [] } }
];

/** 菜单里的标识（含分组），去掉实体菜单项：实体来自应用的实体清单，按声明另行比对。 */
function menuIds(menu: readonly SpaceMenuLike[]): string[] {
  const all = (nodes: readonly SpaceMenuLike[]): string[] =>
    nodes.flatMap(node => [node.id, ...all(node.children ?? [])]);
  return all(menu)
    .filter(id => !id.startsWith(spaceEntityMenuPrefix))
    .sort();
}

/** 应用登记进工作台的页面与所需权限的声明；不给时都没有。 */
export interface SpaceMenuContractApp {
  readonly pages?: readonly WorkbenchPageEntry[];
  readonly declarations?: SpaceAccessDeclarations;
}

/**
 * 参照：与三端同构的工作台菜单（顶层的概览、搜索与「我的修改」，按命名空间分的实体组「资产管理」「项目管理」，「协作」组与「设置」组，
 * 各项取路由清单里已交付的段，应用登记的页面接在各自那一组末尾），经同一个过滤函数按授权与声明过滤之后的标识集合。
 *
 * @param grants - 授权
 * @param app - 应用登记的页面与所需权限的声明
 * @returns 排好序的菜单标识（不含实体菜单项）
 */
export function expectedSpaceMenuIds(
  grants: SpaceGrants,
  { pages: registered = [], declarations = noSpaceAccess }: SpaceMenuContractApp = {}
): string[] {
  const pages = (group: SpaceMenuGroup | 'catalog') =>
    registered.filter(page => page.menu.group === group).map(page => ({ id: page.menu.key }));
  const items = (group: SpaceMenuGroup) => [
    ...deliveredSpaceRoutes.flatMap(route => (route.menu?.group === group ? [{ id: route.menu.key }] : [])),
    ...pages(group)
  ];
  const reference: SpaceMenuLike[] = [
    ...items('top'),
    // 实体菜单按命名空间分组（资产管理 / 项目管理 / 商品管理）：实体项来自应用的实体清单，这里放占位实体（比对时实体项会被去掉，只看分组标识）
    { id: 'space-assets', children: [{ id: `${spaceEntityMenuPrefix}contract/Asset` }] },
    { id: 'space-planning', children: [{ id: `${spaceEntityMenuPrefix}contract/Plan` }] },
    { id: 'space-catalog', children: [{ id: `${spaceEntityMenuPrefix}contract/Item` }, ...pages('catalog')] },
    ...(['collaboration', 'settings'] as const).map(group => ({ id: `space-${group}`, children: items(group) }))
  ];
  return menuIds(filterSpaceMenu(reference, grants, declarations));
}

/**
 * 断言一端的工作台菜单：对每个授权夹具构建一次，比对菜单标识集合（不含实体菜单项）。
 *
 * @param where - 报错时指出的位置，例如 `react/shell/workbench-menu.tsx`
 * @param build - 该端按授权构建工作台菜单
 * @param app - 应用登记的页面与所需权限的声明
 * @throws Error 某个夹具下多出或缺少一项，消息形如「where [夹具]: 多出 x，缺少 y」
 */
export function assertSpaceMenuContract(
  where: string,
  build: (grants: SpaceGrants) => readonly SpaceMenuLike[],
  app: SpaceMenuContractApp = {}
): void {
  for (const fixture of spaceMenuFixtures) {
    const actual = menuIds(build(fixture.grants));
    const expected = expectedSpaceMenuIds(fixture.grants, app);
    const problems = [
      ...actual.filter(id => !expected.includes(id)).map(id => `多出 ${id}`),
      ...expected.filter(id => !actual.includes(id)).map(id => `缺少 ${id}`)
    ];
    if (problems.length) throw new Error(`${where} [${fixture.name}]: ${problems.join('，')}`);
  }
}
