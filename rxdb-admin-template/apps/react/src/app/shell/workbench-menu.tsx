import type { MenuNode } from '@aiao/rxdb-admin';
import type { I18n } from '@aiao/rxdb-i18n';
import { useI18n } from '@aiao/rxdb-i18n-react';
import {
  deliveredSpaceRoutes,
  filterSpaceMenu,
  locationGrants,
  spaceEntityMenuPrefix,
  spaceMenuGroupLabels,
  spaceRoutes,
  workbenchPath,
  type ShellLocation,
  type SpaceGrants,
  type SpaceMenuGroup
} from '@rxdb-admin-template/collaboration/auth';
import {
  Bell,
  Boxes,
  Database,
  Download,
  FileDiff,
  Flag,
  FolderKanban,
  GitBranch,
  GitPullRequest,
  History,
  LayoutDashboard,
  Mail,
  ReceiptText,
  ScrollText,
  Search,
  Shield,
  ShoppingBag,
  Tags,
  UserPlus,
  Users,
  Wrench
} from 'lucide-react';
import { useMemo, type JSX, type ReactNode } from 'react';
import { entityDisplayName } from '../entities/entity-labels';
import { visibleEntityEntries } from '../entities/entity-registry';
import { ENTITIES, SPACE_ACCESS } from '../entities/workbench-entities';
import { domainZhMessages } from '../i18n/domain-messages';
import { SPACE_PAGES } from '../space-pages';

/** 实体图标（按实体名映射，未知实体用通用盒子图标）。 */
const ENTITY_ICONS: Record<string, JSX.Element> = {
  Asset: <Boxes size={16} />,
  AssetCategory: <Tags size={16} />,
  AssetEvent: <Wrench size={16} />,
  Project: <FolderKanban size={16} />,
  Milestone: <Flag size={16} />,
  CatalogItem: <ShoppingBag size={16} />
};

/** 工作台实体组菜单项 id 的前缀（ADMIN-US-238）：协作包的同一个常量（所需权限声明按它找到实体）。 */
export const SPACE_ENTITY_MENU_PREFIX = spaceEntityMenuPrefix;

/** 「我的修改」入口的菜单项 id：路由清单里的菜单键。 */
const MY_CHANGES_MENU_ID = spaceRoutes.find(route => route.section === 'my-changes')?.menu?.key;

/** 设置组「用量与配额」入口的菜单项 id（ADMIN-US-248）：路由清单里的菜单键。 */
const USAGE_MENU_ID = spaceRoutes.find(route => route.section === 'usage')?.menu?.key;

/**
 * 工作台菜单项上挂哪个徽标：「我的修改」入口挂 ↑N，实体组的实体挂该实体的未推送数（ADMIN-US-231），「用量与配额」入口挂接近上限的
 * 文字标记（ADMIN-US-248 AC#4），其余不挂。
 * @param id - 菜单项 id。
 * @returns 徽标的目标（实体为 `命名空间/实体名`，「我的修改」入口不带实体，「用量与配额」入口为 `usage`）；不挂时为 `undefined`。
 */
export function pushableBadgeOf(id: string): { readonly entity?: string; readonly usage?: true } | undefined {
  if (id === MY_CHANGES_MENU_ID) return {};
  if (id === USAGE_MENU_ID) return { usage: true };
  return id.startsWith(SPACE_ENTITY_MENU_PREFIX) ? { entity: id.slice(SPACE_ENTITY_MENU_PREFIX.length) } : undefined;
}

/** 工作台菜单项的图标：按路由清单里的图标名映射。 */
const SPACE_ICONS: Record<string, JSX.Element> = {
  'layout-dashboard': <LayoutDashboard size={16} />,
  search: <Search size={16} />,
  'file-diff': <FileDiff size={16} />,
  'git-pull-request': <GitPullRequest size={16} />,
  'git-branch': <GitBranch size={16} />,
  history: <History size={16} />,
  'scroll-text': <ScrollText size={16} />,
  bell: <Bell size={16} />,
  users: <Users size={16} />,
  'user-plus': <UserPlus size={16} />,
  mail: <Mail size={16} />,
  shield: <Shield size={16} />,
  database: <Database size={16} />,
  download: <Download size={16} />
};

/** 工作台实体按命名空间分的菜单组（资产管理 / 项目管理）：组内是该命名空间注册的实体，各一个工作台的实体页地址。 */
const ENTITY_GROUPS: readonly {
  readonly id: string;
  readonly namespace: string;
  readonly labelKey: keyof typeof domainZhMessages;
}[] = [
  { id: 'space-assets', namespace: 'assets', labelKey: 'nav.assets' },
  { id: 'space-planning', namespace: 'planning', labelKey: 'nav.planning' },
  { id: 'space-catalog', namespace: 'catalog', labelKey: 'nav.catalog' }
];

/**
 * 工作台的侧栏（ADMIN-US-237，D-25 改写）：顶层按路由清单生成——概览（ADMIN-US-247）与「我的修改」（ADMIN-US-231）排最前，
 * 其后是工作台库里按命名空间分组的实体组「资产管理」「项目管理」（ADMIN-US-238），再后按协作包的路由清单生成「协作」「设置」分组，
 * 菜单项的标识与顺序和清单相同；登记进工作台的自定义页面（`space-pages.ts`）接在各自的分组末尾。交给外壳之前经协作包的同一个过滤函数
 * 按功能权限表与所需权限的声明去掉无权的项，空分组一并去掉（ADMIN-US-242）：没有 manage 的成员「设置」组整组不出现，命令面板读的是同一份菜单。
 * @param grants - 我在工作台的授权（位置信号里的授权快照，`locationGrants()`）。
 * @param translate - 当前应用的翻译函数（协作词条以 `collaboration.` 为前缀）。
 * @returns 菜单树。
 */
export function buildSpaceMenu(grants: SpaceGrants, translate?: I18n['t']): MenuNode<ReactNode>[] {
  const label = (text: string): string => translate?.(`collaboration.${text}`) ?? text;
  const domain = (key: keyof typeof domainZhMessages): string => translate?.(key) ?? domainZhMessages[key];
  const items = (group: SpaceMenuGroup | 'catalog'): MenuNode<ReactNode>[] => [
    ...deliveredSpaceRoutes.flatMap(route =>
      route.menu?.group === group ?
        [
          {
            id: route.menu.key,
            label: label(route.menu.label),
            icon: SPACE_ICONS[route.menu.icon],
            route: workbenchPath(route.path),
            // 详情在另一个段下（变更请求的 /pull/:id，D-33）：外壳据别名仍把它当作这一项
            ...(route.menu.aliases && { aliases: route.menu.aliases.map(alias => workbenchPath(alias)) }),
            testId: route.menu.key
          }
        ]
      : []
    ),
    // 登记进工作台的自定义页面（ADMIN-US-242 AC#6）接在分组末尾；菜单标识就是所需权限声明的键
    ...SPACE_PAGES.filter(page => page.menu.group === group).map(page => ({
      id: page.menu.key,
      label: translate?.(page.menu.label) ?? page.menu.label,
      icon: page.menu.group === 'catalog' ? <ReceiptText size={16} /> : <LayoutDashboard size={16} />,
      route: workbenchPath(page.segment),
      testId: page.menu.key
    }))
  ];
  const groups = (['collaboration', 'settings'] as const).flatMap(group => {
    const children = items(group);
    return children.length ?
        [{ id: `space-${group}`, label: label(spaceMenuGroupLabels[group]), expanded: true, children }]
      : [];
  });
  // 实体组（ADMIN-US-238）：命名空间里注册的实体，各一个工作台的实体页地址；徽标是该实体在当前分支上的未推送条数（ADMIN-US-231）
  const entityGroups = ENTITY_GROUPS.flatMap((group): MenuNode<ReactNode>[] => {
    const entities = visibleEntityEntries(ENTITIES)
      .filter(entry => entry.namespace === group.namespace)
      .map(entry => ({
        id: `${SPACE_ENTITY_MENU_PREFIX}${entry.namespace}/${entry.name}`,
        label: entityDisplayName(entry, translate),
        icon: ENTITY_ICONS[entry.name] ?? <Boxes size={16} />,
        route: workbenchPath(`entities/${entry.namespace}/${entry.name}`),
        testId: 'space-entity-nav-link'
      }));
    const children = group.namespace === 'catalog' ? [...entities, ...items('catalog')] : entities;
    return children.length ? [{ id: group.id, label: domain(group.labelKey), expanded: true, children }] : [];
  });
  const menu: MenuNode<ReactNode>[] = [
    // 概览与「我的修改」排最前，其后是实体组，再后是「协作」「设置」分组
    ...items('top'),
    ...entityGroups,
    ...groups
  ];
  // 交给外壳之前按功能权限表与所需权限的声明过滤（ADMIN-US-242）：三端同一个函数，空分组一并去掉
  return filterSpaceMenu(menu, grants, SPACE_ACCESS);
}

/**
 * 外壳读的工作台菜单（侧栏、页签标题、文档标题与命令面板都读它）：按位置信号的当前值与界面语言记忆。
 * 翻译函数的引用不随语言变化，记忆键带上当前语言，切换语言后菜单按新语言重建。
 * @param location - 位置信号的当前值（`shellLocation.value`）。
 * @returns 菜单树，同 {@link buildSpaceMenu}。
 */
export function useSpaceMenu(location: ShellLocation): MenuNode<ReactNode>[] {
  const { t, locale } = useI18n();
  // 记忆的结果带上建它时的语言：语言是记忆键的一部分
  const built = useMemo(() => ({ locale, menu: buildSpaceMenu(locationGrants(location), t) }), [location, t, locale]);
  return built.menu;
}
