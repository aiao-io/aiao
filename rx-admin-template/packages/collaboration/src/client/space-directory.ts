/**
 * 工作台目录（ADMIN-US-237，D-25 改写）：工作台路由清单、旧地址的重定向与页签清理。
 *
 * @remarks
 * 一个部署一个工作台（契约 C12「一个工作台」）：工作台占用站点根下的业务路由，工作台标识不进地址。三端的路由表与侧栏都从
 * {@link spaceRoutes} 生成，清单一次登记信息架构里的全部段，页面与侧栏入口随各自的故事交付（`page`）。旧地址 `/s`、
 * `/s/:空间/<段>`、`/collaboration` 与已下线的本机数据子树 `/local/…`（ADMIN-US-267）重定向到工作台的同名页面
 * （{@link legacyWorkbenchPath}）。分支不进地址（C08）：恢复的是工作台库里当前激活的分支。
 * 服务端的工作区维度保留：工作台仍是「团队标识 × 应用标识」一行，{@link SpaceKey} 是它的稳定键；工作区标识的编码只为旧地址与
 * 存储键保留。
 */

import {
  featureTurnedOff,
  spaceFeatureState,
  spaceGate,
  type SpaceAccessDeclarations,
  type SpaceFeatureKey,
  type SpaceGate,
  type SpaceGateAccess,
  type SpaceGrants
} from '../space-features.js';

/** 一个工作区（工作台）的稳定键。 */
export interface SpaceKey {
  readonly teamId: string;
  readonly appId: string;
}

/** 空间标识里两项之间的分隔符。 */
const separator = '~';
/** 原样保留的字符；其余（含 `_` 与分隔符）写成 `_` 加 4 位十六进制的 UTF-16 码元。全是 URI 非保留字符，路由器解码前后不变。 */
const plain = /[^A-Za-z0-9.-]/g;
// 每一步要么吃一个纯字符、要么吃一个 `_xxxx` 转义；`_` 不在纯字符集里，两支首字符不相交，
// 没有两种切分方式，回溯是线性的（纯字符写成 `+` 再与外层量词叠加会被 CodeQL 判为多项式正则）。
const escapedPart = /^(?:[A-Za-z0-9.-]|_[0-9a-f]{4})+$/;

const escapePart = (value: string) =>
  value.replace(plain, char => `_${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
const unescapePart = (value: string) =>
  value.replace(/_([0-9a-f]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));

/**
 * 编码成地址里的一个路径段：`团队标识~应用标识`。UUID 与常见的应用标识原样可读；其他字符转义成只含 URI 非保留字符的写法，
 * 所以三端路由器交回的参数（解码过与否）都一样。
 *
 * @param space - 空间
 * @returns 路径段
 */
export function encodeSpaceId(space: SpaceKey): string {
  return `${escapePart(space.teamId)}${separator}${escapePart(space.appId)}`;
}

/**
 * 解析地址里的空间标识。
 *
 * @param segment - 路径段（路由参数）
 * @returns 空间；形状不对时为 null（守卫按「无权访问或空间不存在」处理）
 */
export function decodeSpaceId(segment: string): SpaceKey | null {
  const parts = segment.split(separator);
  if (parts.length !== 2 || parts.some(part => !escapedPart.test(part))) return null;
  const [teamId, appId] = parts.map(unescapePart);
  return { teamId, appId };
}

/** 工作台路由清单里一段对应的协作分区；`page` 是登记进工作台的自定义页面（ADMIN-US-242 AC#6）。 */
export type SpaceSection =
  | 'page'
  | 'entities'
  | 'dashboard'
  | 'search'
  | 'my-changes'
  | 'pulls'
  | 'branches'
  | 'history'
  | 'audit'
  | 'members'
  | 'invite'
  | 'invitations'
  | 'protection'
  | 'usage';

/** 侧栏里的分组（改动清单「信息架构」）：顶层（我的修改）、协作、设置。 */
export type SpaceMenuGroup = 'top' | 'collaboration' | 'settings';

/** 侧栏分组的标题（中文原文，经词条表翻译）；顶层的项不进分组。 */
export const spaceMenuGroupLabels: Readonly<Record<Exclude<SpaceMenuGroup, 'top'>, string>> = Object.freeze({
  collaboration: '协作',
  settings: '设置'
});

/** 工作台路由清单的一项。 */
export interface SpaceRoute {
  /** 地址段（相对站点根，不带前导斜杠）；带参数的段写成 `pull/:id` */
  readonly path: string;
  /** 挂载的分区 */
  readonly section: SpaceSection;
  /** 侧栏菜单项；带参数的段没有菜单项 */
  readonly menu: {
    readonly key: string;
    readonly label: string;
    readonly icon: string;
    readonly group: SpaceMenuGroup;
    /**
     * 也归属这一项的其他段（相对站点根、不带前导斜杠）：地址落在它们下面时，侧栏高亮、面包屑与外壳页签的标题仍取这一项。变更请求列表
     * `pulls` 的详情在 `pull/:id`（照 GitHub 的 `/pulls` 与 `/pull/267`，D-33），写 `['pull']`；三端交给外壳的菜单节点据此带上别名。
     */
    readonly aliases?: readonly string[];
  } | null;
  /**
   * 功能权限表里的功能键（ADMIN-US-242）：侧栏按它过滤、路由的门按它设门。「设置」组四页各对应一行（都要 manage），其余是浏览
   */
  readonly feature: SpaceFeatureKey;
  /**
   * 页面已交付：三端路由表与侧栏只收录已交付的段。未交付的段登记在清单里（改动清单「信息架构」），页面随各自的故事交付，
   * 打开它的地址时回到工作台的第一个页面。
   */
  readonly page: boolean;
  /**
   * 页签并入：写了它，这一段的地址与它指的那一段（相对站点根、不带前导斜杠）共用外壳页签栏里的一个页签（{@link spaceTabKey}），页签记着最近
   * 访问的那个地址；不写时每个路径各一个页签。「我的修改」页的历史页签 `my-changes/history` 并进 `my-changes`。
   */
  readonly tab?: string;
}

/** 工作台路由清单，按侧栏顺序；`/` 不是清单里的段，落到概览（{@link workbenchHome}，ADMIN-US-247 AC#10）。 */
export const spaceRoutes: readonly SpaceRoute[] = Object.freeze([
  // 实体页（ADMIN-US-238）：菜单项由应用按工作台库里的实体生成（侧栏的实体组），这里不带菜单项
  { path: 'entities', section: 'entities', menu: null, feature: 'browse', page: true },
  { path: 'entities/:namespace/:name', section: 'entities', menu: null, feature: 'browse', page: true },
  {
    // ADMIN-US-247：工作台的概览，站点根落到这里
    path: 'dashboard',
    section: 'dashboard',
    menu: { key: 'space-dashboard', label: '概览', icon: 'layout-dashboard', group: 'top' },
    feature: 'browse',
    page: true
  },
  {
    path: 'my-changes',
    section: 'my-changes',
    menu: { key: 'space-my-changes', label: '我的修改', icon: 'file-diff', group: 'top' },
    feature: 'browse',
    // ADMIN-US-231：页面已交付
    page: true
  },
  {
    // ADMIN-US-247：工作台的搜索页，范围是当前分支；概览与「我的修改」之后、各分组之前
    path: 'search',
    section: 'search',
    menu: { key: 'space-search', label: '搜索', icon: 'search', group: 'top' },
    feature: 'browse',
    page: true
  },
  {
    // 照 GitHub 的拉取请求（D-33）：列表在 `/pulls`，一条变更请求在 `/pull/:id`；列表的状态、分组与详情的页签写在查询里
    // （`change-request-path.ts`）。菜单标识沿用 `space-changes`
    path: 'pulls',
    section: 'pulls',
    menu: {
      key: 'space-changes',
      label: '变更请求',
      icon: 'git-pull-request',
      group: 'collaboration',
      aliases: ['pull']
    },
    feature: 'browse-changes',
    page: true
  },
  { path: 'pull/:id', section: 'pulls', menu: null, feature: 'browse-changes', page: true },
  {
    path: 'branches',
    section: 'branches',
    menu: { key: 'space-branches', label: '分支', icon: 'git-branch', group: 'collaboration' },
    feature: 'browse',
    // ADMIN-US-253：页面已交付
    page: true
  },
  {
    // 「我的修改」页的历史页签（2026-12-08 历史并进这一页，照 GitHub Desktop；2026-12-11 用户要求页签用路径、不再是 `?tab=history`）：分区是
    // `history`、页面仍是「我的修改」，与修改页签共用外壳页签栏里的一个页签（`tab`）；侧栏没有入口，要定位的版本写在查询参数 `version` 里
    path: 'my-changes/history',
    section: 'history',
    menu: null,
    feature: 'browse',
    page: true,
    tab: 'my-changes'
  },
  {
    // 旧的历史页地址 `/history?version=…`（2026-12-08 起并进「我的修改」页）：这一段的地址一律由路由桥换成 `/my-changes/history?version=…`
    // （{@link spaceRouteOf}）
    path: 'history',
    section: 'history',
    menu: null,
    feature: 'browse',
    page: true
  },
  {
    path: 'audit',
    section: 'audit',
    menu: { key: 'space-audit', label: '审计', icon: 'scroll-text', group: 'collaboration' },
    feature: 'browse',
    // ADMIN-US-259：页面已交付
    page: true
  },
  {
    path: 'members',
    section: 'members',
    menu: { key: 'space-members', label: '成员与权限', icon: 'users', group: 'settings' },
    feature: 'members',
    page: true
  },
  {
    path: 'invite',
    section: 'invite',
    menu: { key: 'space-invite', label: '邀请成员', icon: 'user-plus', group: 'settings' },
    feature: 'invite',
    page: true
  },
  {
    path: 'invitations',
    section: 'invitations',
    menu: { key: 'space-invitations', label: '邀请记录', icon: 'mail', group: 'settings' },
    feature: 'invitations',
    page: true
  },
  {
    path: 'protection',
    section: 'protection',
    menu: { key: 'space-protection', label: '主干保护', icon: 'shield', group: 'settings' },
    feature: 'protection',
    page: true
  },
  {
    // ADMIN-US-248：设置组第五项「用量与配额」，只对持有 manage 的成员显示
    path: 'usage',
    section: 'usage',
    menu: { key: 'space-usage', label: '用量与配额', icon: 'database', group: 'settings' },
    feature: 'usage',
    page: true
  }
] satisfies SpaceRoute[]);

/** 下线的工作台段与它重定向到的地址：三端路由表各按这份清单重定向，不另写一份。 */
export interface RetiredSpaceRoute {
  /** 旧地址段（相对站点根，不带前导斜杠） */
  readonly path: string;
  /** 重定向到的站内地址 */
  readonly redirect: string;
}
/**
 * 下线的工作台段（ADMIN-US-265）：通知分区并进顶栏铃铛，旧地址 `/notifications` 转到变更请求列表（侧栏随清单少一项）。改名之前的
 * `/changes`（D-33 起是 `/pulls` 与 `/pull/:id`）不在这里：产品没上线，不留旧地址，同不认识的段一样回到第一段。
 */
export const retiredSpaceRoutes: readonly RetiredSpaceRoute[] = Object.freeze([
  { path: 'notifications', redirect: '/pulls' }
]);

/** 已交付页面的段（三端路由表与侧栏的来源）。 */
export const deliveredSpaceRoutes: readonly SpaceRoute[] = Object.freeze(spaceRoutes.filter(route => route.page));

/**
 * 工作台里某一段的地址。
 *
 * @param path - 段（不带前导斜杠）；缺省为第一段
 * @returns 站内地址，如 `/pulls`
 */
export function workbenchPath(path: string = spaceRoutes[0].path): string {
  return `/${path}`;
}

/** 站点根落到的工作台页面：概览（ADMIN-US-247 AC#10）。 */
export const workbenchHome = '/dashboard';

/** 清单里各段的第一级（含未交付的段）。 */
const workbenchSegments = new Set(spaceRoutes.map(route => route.path.split('/')[0]));

/**
 * 地址是否属于工作台：站点根，或第一级是清单里的段（含未交付的段）。本机数据、登录页与旧地址不属于工作台。
 *
 * @param pathname - 站内地址（不带查询与片段）
 * @returns 是否工作台地址
 */
export function isWorkbenchPath(pathname: string): boolean {
  if (pathname === '/' || pathname === '') return true;
  return workbenchSegments.has(pathname.replace(/^\/+/, '').split('/')[0]);
}

/**
 * 段的形状对得上清单里的哪一项（带参数的段按形状匹配）。
 *
 * @param path - 相对站点根的段
 * @returns 清单项；对不上时为 undefined
 */
function routeOf(path: string): SpaceRoute | undefined {
  const parts = path.split('/');
  return spaceRoutes.find(route => {
    const pattern = route.path.split('/');
    return (
      pattern.length === parts.length && pattern.every((part, index) => part.startsWith(':') || part === parts[index])
    );
  });
}

/** 已下线的本机数据（未同步）子树的前缀（ADMIN-US-267）：旧地址只剩重定向。 */
const retiredLocalRoot = '/local';

/**
 * 旧地址的去向：`/collaboration`、`/s` 与 `/s/:空间` 到站点根，`/s/:空间/<段>` 到工作台的同名段（空间标识不再解析，ADMIN-US-237
 * AC#6）；已下线的本机数据子树 `/local` 到站点根，`/local/<段>` 到工作台的同名页面（`/local/dashboard` → `/dashboard`、
 * `/local/entities/…` → `/entities/…`、`/local/search` → `/search`，ADMIN-US-267 AC#3）。调用方保留
 * 查询参数与邀请片段。
 *
 * @param pathname - 站内地址（不带查询与片段）
 * @returns 新地址；不是旧地址时为 null
 */
export function legacyWorkbenchPath(pathname: string): string | null {
  if (pathname === '/collaboration' || pathname === '/collaboration/') return '/';
  const parts = pathname.split('/').filter(Boolean);
  // 本机数据子树：去掉 `/local` 一段；`/s` 子树：去掉 `/s` 与空间标识两段；剩下的就是工作台里的段
  const dropped =
    pathname === retiredLocalRoot || pathname.startsWith(`${retiredLocalRoot}/`) ? 1
    : pathname === '/s' || pathname.startsWith('/s/') ? 2
    : 0;
  if (!dropped) return null;
  const rest = parts.slice(dropped).join('/');
  return rest ? `/${rest}` : '/';
}

/**
 * 旧的历史页地址（`/history`，2026-12-08 并进「我的修改」页）换成「我的修改」页的历史页签，带上要定位的版本：`/history?version=X` →
 * `/my-changes/history?version=X`；位置参数 `branch` 不再生效（历史只看当前分支）。`view=changes` 同样换过去：Angular 宿主独有的
 * 分支改动页已下线（2026-12-10），别的分支的改动在分支页的「查看改动」面板里看。
 *
 * @param search - 地址的查询（可带 `?`）
 * @returns 新地址
 */
export function movedHistoryPath(search: string): string {
  const version = new URLSearchParams(search).get('version');
  const path = workbenchPath('my-changes/history');
  return version ? `${path}?${new URLSearchParams({ version })}` : path;
}

/**
 * 去掉地址路径末尾的全部斜杠。不用 `replace(/\/+$/, '')`：地址来自浏览器，长串斜杠上这条正则按平方回溯（三万个斜杠要一秒多），
 * CodeQL 把它报成高危的 `js/polynomial-redos`；循环是线性的。
 *
 * @param path - 地址的路径（不带查询与片段）
 * @returns 去掉末尾斜杠后的路径；全是斜杠时为空串
 */
export function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  return path.slice(0, end);
}

/**
 * 工作台地址在外壳页签栏里的页签键（三端交给外壳的 `tabKey` 选项，同一个函数）：去掉查询串、哈希与末尾斜杠的路径，每个路径一个页签；
 * 路由清单里写了 `tab` 的段并进它指的那一段——「我的修改」页的历史页签 `/my-changes/history` 与修改页签 `/my-changes` 是同一个页签，
 * 页签记着最近访问的那个地址，点页签回到那里。
 *
 * @param url - 站内地址（可带查询与片段）
 * @returns 页签键
 */
export function spaceTabKey(url: string): string {
  const path = trimTrailingSlashes(url.split(/[?#]/, 1)[0]) || '/';
  const target = routeOf(path.replace(/^\/+/, ''))?.tab;
  return target === undefined ? path : workbenchPath(target);
}

/** 地址解析出的协作位置：分区与 `pull/:id` 里的变更请求。 */
export interface SpaceRouteLocation {
  readonly section: SpaceSection;
  readonly changeId: string | null;
}

/**
 * 三端共用的地址解析：工作台里的段不在清单里、页面尚未交付或这个部署没有启用时给出改去的地址（第一段），三端路由按它替换当前地址。
 * 登记进工作台的自定义页面（ADMIN-US-242 AC#6）占站点根下的 `/<段名>`，位置是 `page`。
 *
 * @param pathname - 站内地址（工作台地址；站点根按第一段）
 * @param pages - 登记进工作台的自定义页面（三端的 `app/space-pages.ts`）
 * @returns 位置，以及要替换成的地址（不需要时为 null）
 */
export function spaceRouteOf(
  pathname: string,
  pages: readonly WorkbenchPageEntry[] = [],
  search = ''
): { location: SpaceRouteLocation; redirect: string | null } {
  const path = pathname.split('/').filter(Boolean).join('/');
  const first: SpaceRouteLocation = { section: spaceRoutes[0].section, changeId: null };
  if (!path) return { location: first, redirect: null };
  if (pageOf(path, pages)) return { location: { section: 'page', changeId: null }, redirect: null };
  // 下线的段（ADMIN-US-265）：按清单转到它的去处，协作界面与三端路由同一个落点
  const retired = retiredSpaceRoutes.find(item => item.path === path);
  if (retired) return { location: spaceRouteOf(retired.redirect, pages).location, redirect: retired.redirect };
  if (path === 'history')
    return { location: { section: 'history', changeId: null }, redirect: movedHistoryPath(search) };
  const route = routeOf(path);
  if (!route?.page || featureTurnedOff(route.feature)) return { location: first, redirect: workbenchPath() };
  const id = path.split('/')[1];
  const changeId = route.section === 'pulls' ? (id ?? null) : null;
  return { location: { section: route.section, changeId }, redirect: null };
}

/** 外壳页签栏里关页签要用到的部分（平台 `TabsStore`）。 */
export interface SpaceTabs {
  readonly value: {
    readonly tabs: readonly { readonly key: string; readonly url: string; readonly pinned: boolean }[];
  };
  close(key: string): unknown;
  togglePin(key: string): void;
}

/**
 * 关掉页签栏里全部工作台地址（站点根、清单里的段与旧地址）的页签，本机数据的页签不动（ADMIN-US-237 AC#9）：页签栏按设备共用，
 * 工作台地址里有变更请求标识与记录筛选，退出账号或换成另一个账号时不能留给下一个人。固定的页签先取消固定再关。
 *
 * @param tabs - 外壳的页签栏
 */
export function closeSpaceTabs(tabs: SpaceTabs): void {
  closeMatchingTabs(tabs, url => {
    const pathname = new URL(url, 'https://tabs.invalid').pathname;
    return isWorkbenchPath(pathname) || legacyWorkbenchPath(pathname) !== null;
  });
}

/**
 * 清理升级前存下来的备份页签，包括原本机库和工作区的旧地址。
 * @param tabs - 外壳的页签栏
 */
export function closeRemovedBackupTabs(tabs: SpaceTabs): void {
  closeMatchingTabs(tabs, url => {
    const pathname = trimTrailingSlashes(url.split(/[?#]/, 1)[0]);
    return (legacyWorkbenchPath(pathname) ?? pathname) === '/backup';
  });
}

function closeMatchingTabs(tabs: SpaceTabs, matches: (url: string) => boolean): void {
  for (const tab of tabs.value.tabs.filter(item => matches(item.url))) {
    if (tab.pinned) tabs.togglePin(tab.key);
    tabs.close(tab.key);
  }
}

/**
 * 两个工作区键是否相同。
 *
 * @param a - 工作区
 * @param b - 工作区
 * @returns 团队与应用都相同
 */
export function sameSpace(a: SpaceKey, b: SpaceKey): boolean {
  return a.teamId === b.teamId && a.appId === b.appId;
}

/**
 * 部署里唯一的工作区（C12「一个工作台」）：账号可见的工作区里取一个。部署里固定一个工作区，可见的只有它；读到多个时
 * （部署配置错误）按团队标识与应用标识的顺序取第一个，结果稳定。
 *
 * @param workspaces - 账号可见的工作区
 * @returns 工作台；一个都没有时为 null（不是成员）
 */
export function pickWorkbench<T extends SpaceKey>(workspaces: readonly T[]): T | null {
  const sorted = [...workspaces].sort((a, b) => a.teamId.localeCompare(b.teamId) || a.appId.localeCompare(b.appId));
  return sorted[0] ?? null;
}

/**
 * 登记进工作台的自定义页面（ADMIN-US-242 AC#6）的描述：站点根下的段名与侧栏菜单项。三端应用把要在工作台里出现的自定义页面写在
 * `app/space-pages.ts`（不依赖路由表与框架组件，页面以懒加载函数给出），路由、侧栏、门与启动期校验都从它取；没有登记的自定义页面在
 * 不在工作台里出现（本机工作台库已下线，ADMIN-US-267）。
 */
export interface WorkbenchPageEntry {
  /** 地址段：站点根下的 `/<段名>`，不能与路由清单里的段重名 */
  readonly segment: string;
  /** 侧栏菜单项：标识（也是所需权限声明的键）、显示名（中文原文，经应用的词条表翻译）与所在分组 */
  readonly menu: {
    readonly key: string;
    readonly label: string;
    readonly group: Exclude<SpaceMenuGroup, 'top'> | 'catalog';
  };
}

/** 工作台侧栏实体组里实体菜单项标识的前缀（ADMIN-US-238）：其后是 `<命名空间>/<实体名>`，即所需权限声明的键。 */
export const spaceEntityMenuPrefix = 'space-entity:';

/** 菜单树的结构部分：三端的 `MenuNode` 都满足它。 */
export interface SpaceMenuNode<T> {
  readonly id: string;
  readonly children?: readonly T[];
}

/** 菜单项对应的声明键：实体菜单项去掉前缀，其余（登记进工作台的自定义页面）就是菜单标识。 */
const declarationKey = (id: string): string =>
  id.startsWith(spaceEntityMenuPrefix) ? id.slice(spaceEntityMenuPrefix.length) : id;

/**
 * 工作台侧栏里的一项该不该出现（ADMIN-US-242）：路由清单里的项按它的功能键查功能权限表，判为可用才出现（「设置」组四项都要 manage；
 * 浏览类的项授权未知时照常出现）；实体菜单与登记进工作台的自定义页面另按所需权限的声明判定（AC#6），与路由的门同一个函数。
 *
 * @param id - 菜单项标识
 * @param grants - 授权状态与权限集合
 * @param declarations - 所需权限的声明
 * @returns 是否出现
 */
export function spaceMenuVisible(id: string, grants: SpaceGrants, declarations: SpaceAccessDeclarations): boolean {
  const route = spaceRoutes.find(item => item.menu?.key === id);
  if (route && spaceFeatureState(route.feature, grants).state !== 'available') return false;
  const declared = Object.hasOwn(declarations, declarationKey(id)) ? declarations[declarationKey(id)] : undefined;
  if (!declared) return true;
  return spaceGate(
    { feature: 'browse', notice: false, declared: declared.requires },
    { ...grants, role: null, ready: true }
  ).open;
}

/**
 * 三端在把工作台菜单交给外壳之前调用的同一个过滤函数（ADMIN-US-242）：去掉判为不出现的项，空分组一并去掉——没有 manage 的成员
 * 「设置」组整组不出现。命令面板的菜单来源读的就是交给外壳的这份菜单，过滤后自动一致；平台 `MenuNode` 不加字段。
 *
 * @param menu - 菜单树（各端的 `MenuNode`，图标类型不同）
 * @param grants - 授权状态与权限集合
 * @param declarations - 所需权限的声明
 * @returns 过滤后的菜单树
 */
export function filterSpaceMenu<T extends SpaceMenuNode<T>>(
  menu: readonly T[],
  grants: SpaceGrants,
  declarations: SpaceAccessDeclarations
): T[] {
  return menu.flatMap(node => {
    if (!node.children) return spaceMenuVisible(node.id, grants, declarations) ? [node] : [];
    const children = filterSpaceMenu(node.children, grants, declarations);
    return children.length ? [{ ...node, children }] : [];
  });
}

/**
 * 工作台地址要过的门（ADMIN-US-242，三端的门组件与协作界面共用）：按路由清单里该项的功能键与地址的所需权限声明，经功能权限表判定。
 * 不满足时门在内容区显示无权访问页，地址不变；直达、刷新、从页签进入与角色中途变化走同一段代码。门只决定呈现，不拦读取。
 *
 * @param pathname - 站内地址（工作台地址；站点根按第一段）
 * @param access - 授权状态、权限集合与我当前的角色（`useSpaceAccess()`），以及工作台本机库是否已打开
 * @param declarations - 所需权限的声明
 * @param pages - 登记进工作台的自定义页面
 * @returns 门
 */
export function spaceRouteGate(
  pathname: string,
  access: SpaceGateAccess,
  declarations: SpaceAccessDeclarations,
  pages: readonly WorkbenchPageEntry[] = []
): SpaceGate {
  const path = pathname.split('/').filter(Boolean).join('/');
  const page = pageOf(path, pages);
  // 登记进工作台的自定义页面：浏览类的页面，按它的菜单标识找所需权限的声明
  if (page) {
    const declared = Object.hasOwn(declarations, page.menu.key) ? declarations[page.menu.key].requires : null;
    return spaceGate({ feature: 'browse', notice: true, declared }, access);
  }
  const route = (path && routeOf(path)) || spaceRoutes[0];
  const entity =
    route.section === 'entities' && path.split('/').length === 3 ? path.split('/').slice(1).join('/') : null;
  const declared = entity && Object.hasOwn(declarations, entity) ? declarations[entity].requires : null;
  // 实体页的「还没取到授权」由三端 EntityList 的提示条负责（`deriveWriteBlockedReason()`），门不重复
  return spaceGate({ feature: route.feature, notice: route.section !== 'entities', declared }, access);
}

/** 地址落在哪个登记进工作台的自定义页面上（第一段是它的段名）。 */
function pageOf(path: string, pages: readonly WorkbenchPageEntry[]): WorkbenchPageEntry | undefined {
  const segment = path.split('/')[0];
  return pages.find(page => page.segment === segment);
}

/** 工作台之外已被占用的第一段：本机数据子树、登录页与旧地址。 */
const reservedSegments = ['local', 'login', 's', 'collaboration'];

/**
 * 启动期校验登记进工作台的自定义页面（ADMIN-US-242 AC#6）：段名是一个路径段、不与工作台路由清单和站点里已占用的段重名，菜单标识
 * 不与路由清单和别的页面重复。三端在派生工作台实体清单处（任何库建库之前）调用，违反时应用启动即报错并指出是哪一项。
 *
 * @param pages - 登记进工作台的自定义页面
 * @throws Error 有误，消息以 `workbench page "<段名>"` 开头
 */
export function validateWorkbenchPages(pages: readonly WorkbenchPageEntry[]): void {
  const keys = new Set(spaceRoutes.flatMap(route => (route.menu ? [route.menu.key] : [])));
  for (const page of pages) {
    const where = `workbench page ${JSON.stringify(page.segment)}`;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(page.segment))
      throw new Error(`${where}: segment must be a single path segment`);
    if (workbenchSegments.has(page.segment) || reservedSegments.includes(page.segment))
      throw new Error(`${where}: segment is already used by the workbench`);
    if (keys.has(page.menu.key)) throw new Error(`${where}: menu key ${JSON.stringify(page.menu.key)} is already used`);
    keys.add(page.menu.key);
  }
}
