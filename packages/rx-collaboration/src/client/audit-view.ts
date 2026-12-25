import type {
  Audit,
  CandidateSummary,
  Member,
  PullRequestDetail,
  Resolution,
  SchemaManifest,
  Stage
} from '../model.js';
import { schemaModel } from '../schema.js';
import {
  auditActionsOf,
  auditActor,
  auditBadgeOf,
  auditCategories,
  auditCategoryLabels,
  auditObjects,
  auditOverrides,
  auditPerson,
  auditProtectionName,
  auditSentence,
  describeAudit,
  type AuditActor,
  type AuditBadge,
  type AuditCategory,
  type AuditContext,
  type AuditDescription,
  type AuditOverrides,
  type AuditPerson,
  type AuditTone
} from './audit-text.js';
import type { AuditFeedFilter, AuditFeedView } from './audit-timeline.js';
import { siteHref } from './base-path.js';
import { changeRequestPath } from './change-request-path.js';
import type { CollaborationController } from './controller.js';
import { lazyDetails, type Disclosures } from './disclosure.js';
import {
  alert,
  avatar,
  badge,
  button,
  element,
  emptyState,
  loading,
  plainClick,
  select,
  userElement,
  withParts,
  withUserContent,
  type Perform,
  type SelectField
} from './elements.js';
import { dateTime, shortId, timeElement, trunkVersionLabel, versionLabel, versionTitle } from './format.js';
import { historyPath } from './history-view.js';
import { icon, type IconName } from './icons.js';
import { fieldText, nameText } from './labels.js';
import { titleOf } from './records-view.js';
import { workbenchPath } from './space-directory.js';
import type { MobileSignal } from './sync-group.js';
import { tx } from './translate.js';

/**
 * 审计页用到的控制器成员（ADMIN-US-259）：各组筛选条件的时间线，以及合并追溯展开时才读的变更请求详情、合并预览、主干版本、来源分支的
 * 版本与数据模式（都是同步读，没读到时在后台读、读完重绘）。
 */
export type AuditViewSource = Pick<
  CollaborationController,
  | 'snapshot'
  | 'user'
  | 'online'
  | 'auditFeed'
  | 'loadEarlierAuditFeed'
  | 'loadPr'
  | 'prDetail'
  | 'candidateContent'
  | 'commitContent'
  | 'commitHistory'
  | 'schema'
>;

/** 审计页的入口参数（ADMIN-US-259）。 */
export interface AuditViewOptions {
  /** 应用内跳转：换筛选条件时把新的条件写进地址 */
  readonly navigate: (path: string) => void;
  /** 地址的查询（带 `?`）：筛选条件只从这里读 */
  readonly search: string;
  /** 移动端判定：为真时类别快捷切换与两个下拉在列表之上单列排布，否则类别快捷切换在左侧栏、列表在右侧（2026-12-08 用户拍板） */
  readonly mobile?: MobileSignal;
}

/** 审计页的筛选条件（ADMIN-US-259 AC#4）：类别与操作者，不筛的项为 null；写在地址的查询里，刷新与转发给别人都保持。 */
export interface AuditFilter {
  readonly category: AuditCategory | null;
  readonly actor: string | null;
}

/** 筛选条件在地址查询里的参数名：三端都经协作包读写地址，参数名只在这里。 */
export const auditQueryKeys = Object.freeze(['category', 'actor'] as const);

/** 地址里一个认不出的筛选参数与它的取值（原样）。 */
export interface AuditUnknownFilter {
  readonly key: (typeof auditQueryKeys)[number];
  readonly value: string;
}

/** 从地址读出的筛选条件：认得出的部分，与认不出的参数（不悄悄丢掉，页面写明）。 */
export interface AuditFilterReading {
  readonly filter: AuditFilter;
  readonly unknown: readonly AuditUnknownFilter[];
}

/**
 * 筛选条件写成审计页的地址：只带要筛的项，参数按 {@link auditQueryKeys} 的顺序。
 *
 * @param filter - 筛选条件
 * @returns 站内地址
 */
export function auditPath(filter: AuditFilter): string {
  const query = new URLSearchParams();
  if (filter.category) query.set('category', filter.category);
  if (filter.actor) query.set('actor', filter.actor);
  const search = query.toString();
  return search ? `${workbenchPath('audit')}?${search}` : workbenchPath('audit');
}

/**
 * 从地址的查询读出筛选条件（{@link auditPath} 的逆）。取值为空等于不筛；类别须是六个类别之一，操作者须是工作台的有效成员；
 * 同一参数给了多次、或取值认不出的，列进 `unknown`，不当作不筛悄悄丢掉。与筛选无关的参数不读。成员名单还没读到（离线冷启动没有工作台页）
 * 时操作者判断不了：原样留在条件里、不算认不出，免得把有效成员说成认不出。
 *
 * @param search - 地址的查询（可带 `?`）
 * @param members - 工作台的有效成员；还没读到时为 undefined
 * @returns 认得出的筛选条件与认不出的参数
 */
export function auditFilterOf(search: string, members: readonly Pick<Member, 'id'>[] | undefined): AuditFilterReading {
  const query = new URLSearchParams(search);
  const unknown: AuditUnknownFilter[] = [];
  const read = (key: AuditUnknownFilter['key'], known: (value: string) => boolean): string | null => {
    const values = query.getAll(key).filter(value => value !== '');
    if (!values.length) return null;
    if (values.length === 1 && known(values[0])) return values[0];
    unknown.push({ key, value: values.join(', ') });
    return null;
  };
  const category = read('category', value => (auditCategories as readonly string[]).includes(value));
  const actor = read('actor', value => !members || members.some(member => member.id === value));
  return { filter: { category: category as AuditCategory | null, actor }, unknown };
}

/** 交给控制器的筛选条件：类别展开成它的动作名，操作者原样；审计页不按变更请求筛。 */
const feedFilterOf = (filter: AuditFilter): AuditFeedFilter => ({
  actions: filter.category ? auditActionsOf(filter.category) : null,
  actorId: filter.actor,
  prId: null
});

/**
 * 「审计」页（`/audit`，ADMIN-US-259）：工作台里谁在何时对什么做了什么，新的在上，每条一句看得懂的话（事件文案登记表
 * `audit-text.ts`），有改动的写明改前与改后；默认不出现 JSON 与内部标识，展开「技术详情」才列出事件、操作、操作者与对象的标识。
 * 读到登记表里没有的事件原样呈现为「未登记的事件」加动作名，不丢条目。可以按类别与操作者筛选（在服务端筛，筛选条件写在地址里，见
 * {@link auditPath}）；地址里认不出的条件写明是哪几项、不显示列表，给出清除筛选的链接。还有更早的事件时末尾可以加载更早的一页，没有时
 * 写明。页面不显示事件总数（版本行的计数含升级前写下的订阅与已读记录，与列表对不上）。审计只在内存里，每组筛选条件一条时间线：修订号
 * 变化后只重读正在看的那组的第一页，期间照常显示已读到的条目；离线时保留已读到的条目并写明读取时间，加载更早与切换筛选停用并写明需要
 * 联网；这组条件本次没读到过任何条目（含离线冷启动）时写明查看审计需要联网，不显示空列表。合并与一键合并的条目另有收起的「合并追溯」
 * （AC#5，见 {@link mergeTrace}），展开才读，读到之前各部分显示占位，不挡列表。
 *
 * 呈现照 GitHub 拉取请求的列表与对话时间线（2026-12-08）：页头是一条顶栏（照实体页的工具条）——左边标题，右边操作者
 * （`audit-filter-actor`，「全部成员」加工作台的有效成员）的无边框下拉；窄屏时类别（`audit-filter-category`，「全部」加六个类别）
 * 也在页头（大屏时类别在左侧栏的快捷切换里，页头不再重复）。顶栏
 * 吸顶固定在滚动容器顶并占满页面宽度，下面的内容左右留出边距、随页面滚动。主体是一个圆角描边的 Box——表头行（类别的快捷切换）、
 * 按天分组的条目（组头「今天」「昨天」或日期，组内新的在上）与底部的分页区（加载更早 / 没有更早）。大屏时类别的快捷切换是左侧栏的竖排菜单（吸顶在
 * 顶栏之下，不随列表滚动），条目列表在右侧（`audit-columns`）。每条
 * 左边是按动作着色的圆形图标徽章（{@link auditBadgeOf}），同一天里相邻的条用竖线串起来；右边第一行是头像、操作者与句子，第二行是相对时间、
 * 类别名与收起的技术详情。进入主干的条目整行紫色强调，合并追溯展开成 GitHub 详情页头式的卡片。
 *
 * @param controller - 控制器（各组筛选条件的时间线、成员与当前已读到的变更请求和分支）
 * @param perform - 用户操作的统一执行（失败时提示）
 * @param disclosures - 展开状态（技术详情按需生成）
 * @param options - 应用内跳转与地址的查询
 * @returns 页面元素
 */
export function auditView(
  controller: AuditViewSource,
  perform: Perform,
  disclosures: Disclosures,
  options: AuditViewOptions
): HTMLElement {
  const page = element('div', '', 'flex flex-col gap-4');
  page.dataset['testid'] = 'audit-page';
  const wide = !options.mobile?.value;
  const snapshot = controller.snapshot;
  // 离线冷启动没有工作台页：成员名单未知，操作者不判断，下面按这组条件没读到过写明需要联网
  const { filter, unknown } = auditFilterOf(options.search, snapshot?.members);
  page.append(pageHeader(controller, filter, options, wide));
  // 页头占满宽度，下面的内容左右留出与页头内边距相同的边距
  const content = element('div', '', 'flex min-w-0 flex-col gap-4 px-4 md:px-6');
  page.append(content);
  /** 内容区的外框：窄屏是原来的 Box（类别快捷切换的表头行在列表之上）；大屏左侧栏是类别快捷切换（竖排菜单，吸顶），右侧 Box 是列表。 */
  const frame = (...parts: HTMLElement[]): HTMLElement => {
    if (!wide) return box(filterBar(controller, filter, options), ...parts);
    const columns = element('div', '', 'grid min-w-0 items-start gap-4 md:grid-cols-[13rem_minmax(0,1fr)]');
    columns.dataset['testid'] = 'audit-columns';
    const aside = element('aside', '', 'md:sticky md:top-14');
    aside.append(categoryTabs(filter, options, controller.online, true));
    columns.append(aside, box(...parts));
    return columns;
  };
  if (unknown.length) {
    content.append(frame(padded(unknownNote(unknown, options))));
    return page;
  }
  // 在线时读这组条件的第一页（未命中在后台读，修订号刚变时也是），读到之前与离线时交回本次已读到的条目，离线不发请求
  const feed = controller.auditFeed(feedFilterOf(filter));
  if (!feed && !controller.online) {
    content.append(offlineNote(null));
    return page;
  }
  if (!feed) {
    content.append(frame(padded(loading())));
    return page;
  }
  if (!controller.online) content.append(offlineNote(feed.readAt));
  const context: AuditContext = {
    members: snapshot?.members ?? [],
    user: controller.user,
    prs: snapshot?.prs ?? [],
    tasks: snapshot?.tasks ?? []
  };
  const filtered = filter.category !== null || filter.actor !== null;
  const view: EntryView = { controller, perform, disclosures, navigate: options.navigate, context };
  content.append(frame(timeline(feed.events, filtered, view), listEnd(controller, feed, filter, perform)));
  return page;
}

/** 渲染条目要用的东西：控制器（合并追溯的读取）、操作执行、展开状态、站内跳转与句子的上下文。 */
interface EntryView {
  readonly controller: AuditViewSource;
  readonly perform: Perform;
  readonly disclosures: Disclosures;
  readonly navigate: (path: string) => void;
  readonly context: AuditContext;
}

/**
 * 页头（照实体页的工具条）：左边标题，右边无边框的下拉（{@link filterFields}）；大屏时类别在左侧栏的快捷切换里，页头只有操作者，
 * 窄屏时页头是类别与操作者两个下拉。顶栏吸顶固定在滚动容器顶，下面内容滚动。
 */
function pageHeader(
  controller: AuditViewSource,
  filter: AuditFilter,
  options: AuditViewOptions,
  wide: boolean
): HTMLElement {
  const header = element(
    'header',
    '',
    'border-base-300 sticky top-0 z-20 flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-base-100 px-4 py-1 md:px-6'
  );
  header.append(
    element('h2', '审计', 'text-sm font-medium whitespace-nowrap'),
    filterFields(controller, filter, options, controller.online, !wide)
  );
  return header;
}

/** GitHub 列表页的 Box：圆角加 1px 边框，里面依次是表头行、列表与底部的分页区。 */
function box(...parts: HTMLElement[]): HTMLElement {
  const node = element('div', '', 'overflow-hidden rounded-box border border-base-300 bg-base-100');
  node.dataset['testid'] = 'audit-box';
  node.append(...parts);
  return node;
}

/** Box 里表头行之外的内容区（占位与说明）。 */
function padded(content: HTMLElement): HTMLElement {
  const node = element('div', '', 'p-4');
  node.append(content);
  return node;
}

/** 六个类别在快捷切换里的图标。 */
const categoryIcons: Readonly<Record<AuditCategory, IconName>> = Object.freeze({
  workbench: 'layout-dashboard',
  members: 'users',
  branches: 'git-branch',
  requests: 'git-pull-request',
  main: 'git-merge',
  discussion: 'message-square'
});

/**
 * Box 的表头行（ADMIN-US-259 AC#4，窄屏）：类别的快捷切换（{@link categoryTabs}），在表头里横向滚动；类别与操作者两个下拉在页头顶栏里。
 * 离线时切换停用并写明需要联网。
 */
function filterBar(controller: AuditViewSource, filter: AuditFilter, options: AuditViewOptions): HTMLElement {
  const online = controller.online;
  const bar = element('div', '', 'border-b border-base-300 bg-base-200/60 px-4 py-2');
  bar.dataset['testid'] = 'audit-filters';
  bar.append(categoryTabs(filter, options, online));
  return bar;
}

/** 页头顶栏的筛选下拉：类别（窄屏，大屏时类别在左侧栏的快捷切换里）与操作者，离线时停用并写明需要联网。 */
function filterFields(
  controller: AuditViewSource,
  filter: AuditFilter,
  options: AuditViewOptions,
  online: boolean,
  withCategory: boolean
): HTMLElement {
  const category =
    withCategory ?
      select(
        '类别',
        [
          { value: '', label: tx('全部') },
          ...auditCategories.map(value => ({ value, label: tx(auditCategoryLabels[value]) }))
        ],
        filter.category ?? '',
        { ghost: true }
      )
    : null;
  const actor = select(
    '操作者',
    [
      { value: '', label: tx('全部成员') },
      ...(controller.snapshot?.members ?? []).map(member => ({ value: member.id, label: member.email }))
    ],
    filter.actor ?? '',
    { ghost: true }
  );
  const go = (next: AuditFilter) => options.navigate(auditPath(next));
  if (category) {
    category.control.addEventListener('change', () =>
      go({ ...filter, category: (category.control.value || null) as AuditCategory | null })
    );
  }
  actor.control.addEventListener('change', () => go({ ...filter, actor: actor.control.value || null }));
  const fields = element('div', '', 'flex flex-wrap items-center gap-x-2');
  fields.dataset['testid'] = 'audit-filter-fields';
  const rendered: { field: ReturnType<typeof select>; testid: string }[] = [
    ...(category ? [{ field: category, testid: 'audit-filter-category' as const }] : []),
    { field: actor, testid: 'audit-filter-actor' }
  ];
  for (const { field, testid } of rendered) {
    ghostSelect(field, testid);
    fields.append(field.wrapper);
  }
  if (online) return fields;
  const reason = element('p', '需要联网', 'basis-full text-right text-xs text-base-content/70');
  reason.id = 'audit-filter-reason';
  reason.dataset['testid'] = 'audit-filter-reason';
  for (const { field } of rendered) {
    field.control.disabled = true;
    field.control.dataset['disabledReason'] = 'offline';
    field.trigger.setAttribute('aria-describedby', reason.id);
  }
  fields.append(reason);
  return fields;
}

/**
 * 页头顶栏的下拉：无边框的文字下拉，灰色的名称只给辅助技术（`sr-only`，2026-12-11 用户拍板：页头右侧不需要「操作者」标题，高度与
 * 分支页一致），可访问名称仍是「类别」「操作者」。
 */
function ghostSelect(field: SelectField, testid: string): void {
  field.control.dataset['testid'] = testid;
  // 取值只来自地址：挂载方重绘时不当作打字推迟，焦点由它接回新的下拉（键盘换了条件之后不掉到页面开头，AC#10）
  field.trigger.dataset['routeControl'] = testid;
  delete field.control.dataset['formKey'];
  field.wrapper.className = 'flex min-w-0 items-center gap-1 text-sm';
  field.caption.className = 'sr-only';
}

/** 类别快捷切换里的一项：「全部」或一个类别。 */
interface CategoryChoice {
  readonly value: AuditCategory | null;
  readonly label: string;
  readonly icon: IconName;
}

/**
 * 类别的快捷切换（`audit-category-tab`，照 GitHub 列表表头里的 Open / Closed）：「全部」加六个类别，带图标，当前的加粗并带
 * `aria-current`；是真的链接，点了与在类别下拉里选它是同一个跳转（`auditPath()`，操作者的筛选保留；类别下拉只在窄屏的页头）。
 * 窄屏时在表头里横向滚动，大屏时是左侧栏的竖排菜单（`vertical`，`audit-category-menu`，吸顶不随列表滚动）。
 */
function categoryTabs(filter: AuditFilter, options: AuditViewOptions, online: boolean, vertical = false): HTMLElement {
  const nav = element(
    'nav',
    '',
    vertical ? 'flex min-w-0 flex-col gap-0.5' : 'flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto'
  );
  nav.setAttribute('aria-label', tx('按类别查看'));
  if (vertical) nav.dataset['testid'] = 'audit-category-menu';
  const choices: CategoryChoice[] = [
    { value: null, label: '全部', icon: 'list-checks' },
    ...auditCategories.map(value => ({ value, label: auditCategoryLabels[value], icon: categoryIcons[value] }))
  ];
  for (const choice of choices) nav.append(categoryTab(choice, filter, options, online, vertical));
  return nav;
}

function categoryTab(
  choice: CategoryChoice,
  filter: AuditFilter,
  options: AuditViewOptions,
  online: boolean,
  vertical = false
): HTMLAnchorElement {
  const current = choice.value === filter.category;
  const path = auditPath({ ...filter, category: choice.value });
  const tab = element(
    'a',
    '',
    vertical ?
      current ?
        'flex w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-field bg-base-200 px-2 py-1.5 text-sm font-semibold text-base-content'
      : 'flex w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-field px-2 py-1.5 text-sm text-base-content/70 hover:bg-base-200/50 hover:text-base-content'
    : current ?
      'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-semibold text-base-content'
    : 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-sm text-base-content/70 hover:bg-base-300/40 hover:text-base-content'
  );
  tab.setAttribute('href', siteHref(path));
  tab.dataset['testid'] = 'audit-category-tab';
  tab.dataset['category'] = choice.value ?? '';
  // 取值只来自地址，与两个下拉一样：重绘换掉了点击的链接之后，焦点由挂载方接回同一个切换项
  tab.dataset['routeControl'] = `audit-category-tab:${choice.value ?? ''}`;
  if (current) tab.setAttribute('aria-current', 'page');
  tab.append(icon(choice.icon), element('span', choice.label));
  tab.addEventListener('click', event => {
    if (!online) event.preventDefault();
    else if (plainClick(event)) options.navigate(path);
  });
  if (online) return tab;
  // 离线时切换筛选需要联网：保留、可聚焦，写明原因（与两个下拉同一句说明）
  tab.setAttribute('aria-disabled', 'true');
  tab.setAttribute('aria-describedby', 'audit-filter-reason');
  tab.dataset['disabledReason'] = 'offline';
  tab.classList.add('cursor-not-allowed', 'opacity-60');
  return tab;
}

/**
 * 地址里认不出的筛选条件（`audit-filter-unknown`）：原样写明是哪几项（标为数据），列表不显示——免得把不符合地址的条目当成筛选结果；
 * 给出清除筛选的链接（`audit-filter-reset`），筛选条照常可以重新选择。
 */
function unknownNote(unknown: readonly AuditUnknownFilter[], options: AuditViewOptions): HTMLElement {
  const body = element('div', '', 'space-y-1');
  const items = unknown.map(item => `${item.key}=${item.value}`).join(', ');
  body.append(
    withUserContent('地址里有认不出的筛选条件：{v0}', { v0: items }, 'v0', 'block'),
    element('p', '为免显示与地址不符的结果，列表暂不显示：可以在上面重新选择，或清除筛选')
  );
  const reset = element('a', '清除筛选，查看全部事件', 'link link-primary text-sm');
  const all = auditPath({ category: null, actor: null });
  reset.href = siteHref(all);
  reset.dataset['testid'] = 'audit-filter-reset';
  reset.addEventListener('click', event => {
    if (plainClick(event)) options.navigate(all);
  });
  body.append(reset);
  const note = alert(body, 'warning');
  note.dataset['testid'] = 'audit-filter-unknown';
  return note;
}

/**
 * 离线说明（`audit-offline`）：给了读取时刻时 `data-reason` 为 `offline`，写明已读到的条目是什么时候读到的；没有（这组条件本次一页都没读到过）
 * 时为 `never-loaded`，写明查看审计需要联网。
 */
function offlineNote(readAt: number | null): HTMLElement {
  const node =
    readAt === null ?
      emptyState('cloud-off', '查看审计需要联网：恢复联网后即可查看')
    : alert(
        tx('当前离线：显示的是 {v0} 读到的条目；加载更早的事件与切换筛选需要联网', { v0: dateTime(readAt) }),
        'warning'
      );
  node.dataset['testid'] = 'audit-offline';
  node.dataset['reason'] = readAt === null ? 'never-loaded' : 'offline';
  return node;
}

/** 一天的条目：键（本地日期）、组头的文字与当天的条目（新的在上）。 */
interface DayGroup {
  readonly key: string;
  readonly label: string;
  readonly events: readonly Audit[];
}

const twoDigits = (value: number) => String(value).padStart(2, '0');
/** 时刻所在的本地日期（`2026-12-08`）。 */
const dayKeyOf = (date: Date) => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;

/** 组头的文字：今天与昨天写「今天」「昨天」，更早的写完整日期（含星期），按界面语言格式化。 */
function dayLabel(date: Date, now: Date): string {
  const key = dayKeyOf(date);
  if (key === dayKeyOf(now)) return tx('今天');
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === dayKeyOf(yesterday)) return tx('昨天');
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: 'full' }).format(date);
}

/**
 * 按本地日期给条目分组（控制器交回的时间线是时间正序）：组按新的在上，组内也是新的在上；同一天不相邻的条目（时间不是单调的）分成两组，
 * 不重排。
 */
function dayGroups(events: readonly Audit[], now: number): DayGroup[] {
  const groups: { key: string; at: Date; events: Audit[] }[] = [];
  for (const event of [...events].reverse()) {
    const at = new Date(event.at);
    const key = dayKeyOf(at);
    const last = groups.at(-1);
    if (last?.key === key) last.events.push(event);
    else groups.push({ key, at, events: [event] });
  }
  return groups.map(group => ({ key: group.key, label: dayLabel(group.at, new Date(now)), events: group.events }));
}

/**
 * 条目列表（Box 的主体）：按天分组，每组一个组头（`audit-day`，二级标题，`data-day` 是本地日期）与一个以它命名的列表；空时按有没有筛选写明。
 */
function timeline(events: readonly Audit[], filtered: boolean, view: EntryView): HTMLElement {
  const body = element('div', '', '');
  if (!events.length) {
    body.append(
      element(
        'p',
        filtered ? '没有符合筛选条件的事件' : '还没有审计事件',
        'px-4 py-8 text-center text-sm text-base-content/70'
      )
    );
    return body;
  }
  dayGroups(events, Date.now()).forEach((group, position) => {
    const heading = element(
      'h2',
      group.label,
      'border-y border-base-300 bg-base-200/60 px-4 py-1.5 text-xs font-semibold text-base-content/70 first:border-t-0',
      true
    );
    // 标识按位置排：同一天不相邻的条目分成的两组日期相同
    heading.id = `audit-day-${position}`;
    heading.dataset['testid'] = 'audit-day';
    heading.dataset['day'] = group.key;
    const list = element('ol', '', '');
    // 预检样式去掉了列表的圆点，Safari 随之不再把它当列表读：显式写出角色，并以组头命名
    list.setAttribute('role', 'list');
    list.setAttribute('aria-labelledby', heading.id);
    group.events.forEach((event, index) =>
      list.append(entry(event, view, { first: index === 0, last: index === group.events.length - 1 }))
    );
    body.append(heading, list);
  });
  return body;
}

/** 一条在它所在那一天里的位置：竖线只画在相邻的两条之间。 */
interface RowPlace {
  readonly first: boolean;
  readonly last: boolean;
}

/** 条目行的样式：左边徽章、右边内容；悬停浅底。进入主干的行整行紫色强调（浅紫底加左侧紫色竖条）。 */
const rowClass = 'relative flex gap-3 px-4 py-3 hover:bg-base-200/40';
const mergedRowClass =
  'relative flex gap-3 bg-[#8957e5]/5 px-4 py-3 shadow-[inset_3px_0_0_#8957e5] hover:bg-[#8957e5]/10';

/** 徽章的色调：实心底色配对应前景色（合并是 GitHub 的紫），中性的是描边的灰。 */
const badgeTones: Readonly<Record<AuditTone, string>> = Object.freeze({
  merged: 'bg-[#8957e5] text-white',
  success: 'bg-success text-success-content',
  danger: 'bg-error text-error-content',
  info: 'bg-info text-info-content',
  neutral: 'border border-base-300 bg-base-200 text-base-content/70'
});

/** 条目左边的圆形图标徽章（装饰，对辅助技术隐藏：做了什么由句子写明）；`data-tone` 与 `data-icon` 写明配色与图标。 */
function entryBadge(mark: AuditBadge): HTMLElement {
  const node = element('span', '', `grid size-8 shrink-0 place-items-center rounded-full ${badgeTones[mark.tone]}`);
  node.dataset['testid'] = 'audit-entry-badge';
  node.dataset['tone'] = mark.tone;
  node.dataset['icon'] = mark.icon;
  node.setAttribute('aria-hidden', 'true');
  node.append(icon(mark.icon));
  return node;
}

/** 串起同一天里相邻两个徽章的竖线（装饰）：只画徽章之外的一段，徽章四周留 4px 的空隙。 */
function connector(position: string): HTMLElement {
  const node = element('span', '', `pointer-events-none absolute left-[31px] w-0.5 bg-base-300 ${position}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/**
 * 一条：左边是徽章，右边第一行是头像、操作者与句子（含改前与改后），第二行是相对时间、类别名与收起的技术详情；接替条目另有逐处的覆盖留痕，
 * 合并与一键合并另有收起的合并追溯。
 */
function entry(event: Audit, view: EntryView, place: RowPlace): HTMLElement {
  const { context, disclosures } = view;
  const description = describeAudit(event, context);
  const actor = auditActor(event, context);
  const item = element('li', '', description.category === 'main' ? mergedRowClass : rowClass);
  item.dataset['testid'] = 'audit-entry';
  item.dataset['eventId'] = event.id;
  item.dataset['action'] = event.action;
  item.dataset['registered'] = String(description.registered);
  if (description.category) item.dataset['category'] = description.category;
  if (!place.first) item.append(connector('top-0 h-2'));
  if (!place.last) item.append(connector('top-12 bottom-0'));
  const body = element('div', '', 'min-w-0 flex-1 space-y-1');
  body.append(entryLine(description, actor));
  const overrides = description.registered ? auditOverrides(event) : null;
  if (overrides) body.append(overridesNode(overrides, view.controller.schema()));
  body.append(entryMeta(event, description, actor, disclosures));
  if (description.registered && mergeActions.includes(event.action)) body.append(mergeTrace(event, actor, view));
  item.append(entryBadge(auditBadgeOf(event)), body);
  return item;
}

/**
 * 第一行（照 GitHub 时间线：小头像、加粗的操作者、动作文字）：头像是操作者的首字母；操作者（`audit-entry-actor`，`data-state`）后面
 * 已离开的另标「已离开」；句子里的对象名称（用户录入的内容）加粗。
 */
function entryLine(description: AuditDescription, actor: AuditActor): HTMLElement {
  const line = element('p', '', 'break-words text-sm leading-6', true);
  const face = avatar(actor.text, 'xs');
  face.classList.add('align-middle');
  const who =
    actor.state === 'member' || actor.state === 'departed' ?
      userElement('span', actor.text, 'font-semibold')
    : element('span', actor.text, 'font-semibold', true);
  who.dataset['testid'] = 'audit-entry-actor';
  who.dataset['state'] = actor.state;
  line.append(face, ' ', who);
  if (actor.state === 'departed') line.append(' ', badge('已离开'));
  const sentence = auditSentence(description);
  sentence.className = '[&_[data-user-content]]:font-semibold';
  line.append(' ', sentence);
  return line;
}

/** 第二行：相对时间（悬停是完整时间）、类别名（未登记的事件没有）与收起的技术详情，用圆点隔开。 */
function entryMeta(
  event: Audit,
  description: AuditDescription,
  actor: AuditActor,
  disclosures: Disclosures
): HTMLElement {
  const meta = element(
    'div',
    '',
    'group/meta flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-base-content/70'
  );
  const dot = (className = '') => {
    const node = element('span', '·', className, true);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  meta.append(timeElement(event.at));
  if (description.category) {
    const category = element('span', auditCategoryLabels[description.category]);
    category.dataset['testid'] = 'audit-entry-category';
    meta.append(dot(), category);
  }
  // 技术详情展开后独占一行，它前面的圆点留在上一行末尾就多余了：展开着时藏起来
  meta.append(dot('group-has-[details[open]]/meta:hidden'), technicalDetails(event, actor.run, disclosures));
  return meta;
}

/**
 * 接替条目的留痕（`audit-entry-overrides`，ADMIN-US-257 AC#3、ADMIN-US-259 AC#2）：先写两个处数——覆盖了主干的更新与与更新前不一致的，
 * 再逐处列出覆盖所在的记录与字段（`audit-entry-override`）：记录用写入时记下的显示名，字段用数据模式里的标签（数据模式还没读到时写字段名），
 * 整条记录的情形写「整条记录」；逐处记下的位置少于总处数时写明另有几处。
 */
function overridesNode(overrides: AuditOverrides, schema: SchemaManifest | undefined): HTMLElement {
  const node = element('div', '', 'rounded-md border border-base-300 bg-base-200/50 px-3 py-2 text-sm');
  node.dataset['testid'] = 'audit-entry-overrides';
  node.dataset['overrides'] = String(overrides.total);
  node.dataset['mismatches'] = String(overrides.mismatches);
  const counts = tx('覆盖了主干的更新 {v0} 处，与更新前不一致 {v1} 处', {
    v0: overrides.total,
    v1: overrides.mismatches
  });
  node.append(element('p', counts, 'font-medium', true));
  if (overrides.places.length) {
    const list = element('ul', '', 'list-disc pl-5');
    for (const place of overrides.places) {
      const label =
        place.field === null ? tx('整条记录')
        : schema ? tx(fieldText(schema, place.entity, place.field))
        : place.field;
      const item = element('li', '', '', true);
      item.dataset['testid'] = 'audit-entry-override';
      item.dataset['recordId'] = place.recordId;
      item.append(withUserContent('{v0} · {v1}', { v0: nameText(place.entity, place), v1: label }, 'v0'));
      list.append(item);
    }
    node.append(list);
  }
  const rest = overrides.total - overrides.places.length;
  if (rest > 0) node.append(element('p', tx('另有 {v0} 处未逐一列出', { v0: rest }), 'text-base-content/70', true));
  return node;
}

/**
 * 技术详情（`audit-entry-details`）：默认收起，展开才生成；列出标识与完整时间，不出现 JSON。展开后在第二行里独占一行（摘要换到时间与类别
 * 的下一行），标识列表接在摘要下面。
 */
function technicalDetails(event: Audit, run: string | undefined, disclosures: Disclosures): HTMLElement {
  const { details, open } = lazyDetails(`audit-details:${event.id}`, disclosures);
  details.dataset['testid'] = 'audit-entry-details';
  details.className = 'open:basis-full';
  details.append(element('summary', '技术详情', 'w-fit cursor-pointer hover:text-base-content'));
  if (!open) return details;
  const objects = auditObjects(event);
  const rows: [string, string][] = [
    ['事件标识', event.id],
    ['操作标识', event.operationId],
    ['操作者标识', event.actorId],
    ...(objects.length ? [['对象标识', objects.join(', ')] as [string, string]] : []),
    ...(run === undefined ? [] : [['部署运行标识', run] as [string, string]]),
    ['完整时间', dateTime(event.at)]
  ];
  const list = element('dl', '', 'mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md bg-base-200/60 px-3 py-2');
  // 取值是标识与时刻，原样显示、标为数据（停用词走查跳过它）
  for (const [term, value] of rows)
    list.append(element('dt', term, 'font-medium'), userElement('dd', value, 'break-all font-mono'));
  details.append(list);
  return details;
}

/**
 * Box 底部的分页区（居中）：还有更早的事件时是「加载更早的事件」（沿用当前的筛选条件；离线时保留、可聚焦，写明需要联网），没有时写明没有
 * 更早的事件。
 */
function listEnd(controller: AuditViewSource, feed: AuditFeedView, filter: AuditFilter, perform: Perform): HTMLElement {
  const footer = element('div', '', 'flex flex-col items-center gap-1 border-t border-base-300 px-4 py-3');
  if (!feed.hasEarlier) {
    const end = element('p', '没有更早的事件', 'text-center text-xs text-base-content/70');
    end.dataset['testid'] = 'audit-end';
    footer.append(end);
    return footer;
  }
  const offline = !controller.online;
  const more = button(
    '加载更早的事件',
    () => (offline ? undefined : perform(() => controller.loadEarlierAuditFeed(feedFilterOf(filter)))),
    false,
    { testid: 'audit-load-more' }
  );
  footer.append(more);
  if (!offline) return footer;
  const reason = element('p', '需要联网', 'text-xs text-base-content/70');
  reason.id = 'audit-load-more-reason';
  reason.dataset['testid'] = 'audit-load-more-reason';
  more.setAttribute('aria-disabled', 'true');
  more.setAttribute('aria-describedby', reason.id);
  more.dataset['disabledReason'] = 'offline';
  more.title = tx('需要联网');
  more.classList.add('btn-disabled', 'pointer-events-auto');
  footer.append(reason);
  return footer;
}

/** 进入主干的两种动作：变更请求的合并与一键合并到主干，条目带合并追溯。 */
const mergeActions: readonly string[] = ['merge', 'merge_branch'];

/** 合并追溯要用的几项，取自事件详情（服务端按白名单写下的）；升级前的事件缺的项为 null。 */
interface MergeFacts {
  /** 变更请求：合并是命令里的，一键合并是结果里服务端新建的 */
  readonly prId: string | null;
  /** 变更请求当时的标题：写入时的快照，或一键合并命令里的标题 */
  readonly title: string | null;
  /** 来源分支 */
  readonly taskId: string | null;
  /** 来源分支当时的名称：写入时的快照；升级前的事件没有 */
  readonly branch: string | null;
  /** 所依据的合并预览 */
  readonly candidateId: string | null;
  /** 合并进来的主干版本 */
  readonly head: string | null;
  /** 合并时的主干保护：修订号与阶段配置（只记了修订号的事件没有阶段配置，档名不写） */
  readonly policy: { readonly version: number; readonly stages: readonly Stage[] | null } | null;
  /** 合并时服务端按合并条件同一份归入算出的批准人（`approvedBy`）；一键合并与升级前写下的合并没有，为 null */
  readonly approvedBy: readonly string[] | null;
  /** 写入时记下的人的脱敏邮箱，以成员标识为键：操作者（快照的 `actor`）与合并追溯点名的人（快照的 `people`）；升级前的事件没有 */
  readonly people: Readonly<Record<string, string>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown) => (typeof value === 'string' ? value : null);
const recordOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

/** 合并时的主干保护：修订号是数字才算。 */
function policyOf(value: unknown): MergeFacts['policy'] {
  if (!isRecord(value) || typeof value['version'] !== 'number') return null;
  return { version: value['version'], stages: Array.isArray(value['stages']) ? (value['stages'] as Stage[]) : null };
}
/** 一组标识：是数组时取其中的文本项，否则为 null。 */
const idsOf = (value: unknown): string[] | null =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : null;
/** 快照里点名的人：只收取值是文本的项。 */
const peopleOf = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(recordOf(value)).filter((item): item is [string, string] => typeof item[1] === 'string')
  );
/** 从合并或一键合并的事件详情里取追溯要用的几项。 */
function factsOf(event: Audit): MergeFacts {
  const { details } = event;
  const result = recordOf(details['result']);
  const snapshot = recordOf(details['snapshot']);
  const actor = textOf(snapshot['actor']);
  return {
    prId: textOf(details['prId']) ?? textOf(result['prId']),
    title: textOf(snapshot['request']) ?? textOf(details['title']),
    taskId: textOf(result['taskId']) ?? textOf(details['taskId']),
    branch: textOf(snapshot['branch']),
    candidateId: textOf(result['candidateId']) ?? textOf(details['candidateId']),
    head: textOf(result['head']),
    policy: policyOf(result['policy']),
    approvedBy: idsOf(details['approvedBy']),
    people: { ...(actor === null ? {} : { [event.actorId]: actor }), ...peopleOf(snapshot['people']) }
  };
}

/** 每个控制器为合并追溯读过的变更请求：读不到（已删除或无权）的不再读，重绘也不重复读。 */
const requestedPrs = new WeakMap<AuditViewSource, Set<string>>();
/** 变更请求不在已读到的团队页里时读进来一次（之后详情、来源分支的版本才读得到）；离线不读，联网后展开着的追溯重绘时再读。 */
function requestPr(view: EntryView, prId: string): void {
  const { controller } = view;
  if (!controller.online || controller.snapshot?.prs.some(pr => pr.id === prId)) return;
  const requested = requestedPrs.get(controller) ?? new Set<string>();
  requestedPrs.set(controller, requested);
  if (requested.has(prId)) return;
  requested.add(prId);
  void view.perform(() => controller.loadPr(prId));
}

/**
 * 追溯里的一个人（`auditPerson()`）：有效成员写当前邮箱；已离开的写写入时记下的脱敏邮箱（操作者与快照的 `people`），没有记下的写「已离开的
 * 成员」加短标识。合并人一格另取操作者的呈现（还认得出部署身份）。
 */
const who = (view: EntryView, facts: MergeFacts, id: string): AuditPerson =>
  auditPerson(view.context, id, Object.hasOwn(facts.people, id) ? facts.people[id] : null);
/** 单独一格里的一个人：邮箱是用户内容，已离开的另标「已离开」；「已离开的成员」、部署方与受邀人是产品文案。 */
function personNode(person: AuditPerson | AuditActor): Node {
  const node = element('span', '', '', true);
  const named = person.state === 'member' || person.state === 'departed';
  node.append(named ? userElement('span', person.text) : element('span', person.text, '', true));
  if (person.state === 'departed') node.append(' ', badge('已离开'));
  return node;
}
/** 句子里的人只写称呼（邮箱或「已离开的成员」），不另标；哪些占位符是用户内容：称呼是邮箱（有效成员或记下的脱敏邮箱）的那几个。 */
const userKeys = (people: Readonly<Record<string, AuditPerson>>) =>
  Object.entries(people)
    .filter(([, person]) => person.state !== 'departed-unknown')
    .map(([key]) => key);
/** 站内链接：普通点击经路由跳转，按着修饰键时由浏览器打开。 */
function link(content: Node | string, path: string, view: EntryView): HTMLAnchorElement {
  const anchor = element('a', '', 'link link-primary', true);
  anchor.setAttribute('href', siteHref(path));
  anchor.append(content);
  anchor.addEventListener('click', event => {
    if (plainClick(event)) view.navigate(path);
  });
  return anchor;
}
/** 所依据的合并预览的摘要（取自变更请求详情）；没读到时为 undefined。 */
const summaryOf = (detail: PullRequestDetail | undefined, facts: MergeFacts): CandidateSummary | undefined =>
  detail && facts.candidateId !== null && Object.hasOwn(detail.candidates, facts.candidateId) ?
    detail.candidates[facts.candidateId]
  : undefined;
/** 变更请求的标题：当时的（写入时的快照），其次是已读到的；都没有时为 undefined。 */
const requestTitleOf = (facts: MergeFacts, view: EntryView): string | undefined =>
  facts.title ?? view.controller.snapshot?.prs.find(pr => pr.id === facts.prId)?.title;
/** 来源分支的名称：写入时的快照，其次是已读到的，都没有时写短标识；事件里连分支标识都没有记下时为 null。 */
function branchNameOf(facts: MergeFacts, view: EntryView): string | null {
  if (facts.branch !== null) return facts.branch;
  if (facts.taskId === null) return null;
  return view.context.tasks.find(task => task.id === facts.taskId)?.name ?? shortId(facts.taskId);
}

/** 合并追溯卡片里的一行：名称、取值（没读到为 null）与前面的图标。 */
interface TraceRow {
  readonly term: string;
  readonly testid: string;
  readonly icon: IconName;
  readonly value: Node | null;
}

/**
 * 合并追溯（`audit-entry-trace`，ADMIN-US-259 AC#5）：收起时只有一个「合并追溯」按钮；展开才读，展开后是一张 GitHub 详情页头式的卡片——
 * 页头是「合并：〈变更请求标题〉」加紫色的「已合并」胶囊，下面一句「〈合并人〉 把分支 〈名称〉 合并进主干」（分支名是胶囊）；再按 GitHub 合并框的
 * 样子逐行列出（每行一个图标、名称与内容），各部分取自现有读面——变更请求（链到变更请求页）、所依据的合并预览（谁在何时生成）、逐项的冲突选择
 * （记录显示名 · 字段标签：用分支的、用主干的或手动填写，不写取值）、批准人（合并时服务端记下的计入批准，`approvedBy`）、被撤销的阻塞意见及理由
 * （合并之前的）、当时的主干保护修订与档、实际合并人、合并进来的主干版本（「合并：〈标题〉」，只标合并人，链到历史里的那个版本）与来源分支上的
 * 版本（各标作者，分开显示）；底部是「打开变更请求」与「在历史里查看这个主干版本」两个链接。之后离开了工作台的人写合并时记下的脱敏邮箱（单独一格
 * 的另标「已离开」），没有记下的写「已离开的成员」加短标识。每一项读到之前或读不到时显示占位（`data-state="pending"`），不挡列表；变更请求不在
 * 已读到的团队页里时先读进来一次。
 */
function mergeTrace(event: Audit, actor: AuditActor, view: EntryView): HTMLElement {
  const { details, open } = lazyDetails(`audit-trace:${event.id}`, view.disclosures);
  details.dataset['testid'] = 'audit-entry-trace';
  details.className = 'group/trace';
  const toggle = element(
    'summary',
    '',
    'inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md border border-base-300 bg-base-100 px-2.5 py-1 text-xs font-medium hover:bg-base-200'
  );
  toggle.append(
    icon('chevron-down', 'size-3.5 -rotate-90 transition group-open/trace:rotate-0'),
    element('span', '合并追溯')
  );
  details.append(toggle);
  if (!open) return details;
  const facts = factsOf(event);
  if (facts.prId !== null) requestPr(view, facts.prId);
  const detail = facts.prId === null ? undefined : view.controller.prDetail(facts.prId);
  const summary = summaryOf(detail, facts);
  const rows: TraceRow[] = [
    { term: '变更请求', testid: 'audit-trace-request', icon: 'git-pull-request', value: requestNode(facts, view) },
    {
      term: '合并预览',
      testid: 'audit-trace-preview',
      icon: 'eye',
      value: summary ? previewNode(summary, facts, view) : null
    },
    {
      term: '冲突选择',
      testid: 'audit-trace-resolutions',
      icon: 'git-compare',
      value: summary ? resolutionsNode(summary, view) : null
    },
    { term: '批准人', testid: 'audit-trace-approvers', icon: 'circle-check', value: approversNode(event, facts, view) },
    {
      term: '被撤销的阻塞意见',
      testid: 'audit-trace-dismissed',
      icon: 'circle-x',
      value: detail ? dismissedNode(detail, event, facts, view) : null
    },
    { term: '主干保护', testid: 'audit-trace-policy', icon: 'shield-check', value: policyNode(facts) },
    { term: '合并人', testid: 'audit-trace-merger', icon: 'git-merge', value: personNode(actor) },
    {
      term: '主干版本',
      testid: 'audit-trace-version',
      icon: 'git-commit-horizontal',
      value: versionNode(facts, view)
    },
    {
      term: '来源分支上的版本',
      testid: 'audit-trace-branch-versions',
      icon: 'git-branch',
      value: branchVersionsNode(facts, view)
    }
  ];
  const card = element('div', '', 'mt-2 overflow-hidden rounded-box border border-base-300 bg-base-100');
  card.dataset['testid'] = 'audit-trace-card';
  const list = element('dl', '', 'divide-y divide-base-300');
  list.append(...rows.map(traceRow));
  card.append(traceHead(actor, facts, view), list);
  const links = traceLinks(facts, view);
  if (links) card.append(links);
  details.append(card);
  return details;
}

/** 合并追溯卡片的页头（照 GitHub 详情页头）：「合并：〈标题〉」、紫色的「已合并」胶囊，下面是谁把哪条分支合并进了主干。 */
function traceHead(actor: AuditActor, facts: MergeFacts, view: EntryView): HTMLElement {
  const head = element('div', '', 'space-y-2 border-b border-base-300 px-4 py-3');
  head.dataset['testid'] = 'audit-trace-head';
  const top = element('div', '', 'flex flex-wrap items-center gap-x-3 gap-y-1.5');
  const title = requestTitleOf(facts, view);
  if (title !== undefined) {
    const heading = element('h3', '', 'min-w-0 break-words text-base font-semibold');
    heading.append(withUserContent('合并：{v0}', { v0: title }, 'v0'));
    top.append(heading);
  }
  const merged = element(
    'span',
    '',
    'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#8957e5] px-3 py-1 text-sm font-medium text-white'
  );
  merged.dataset['testid'] = 'audit-trace-merged';
  merged.append(icon('git-merge'), tx('已合并'));
  top.append(merged);
  const branch = branchNameOf(facts, view);
  const sentence = element('p', '', 'text-sm', true);
  sentence.append(
    branch === null ?
      withParts('{v0} 合并进了主干', {}, { v0: personNode(actor) })
    : withParts('{v0} 把分支 {v1} 合并进主干', {}, { v0: personNode(actor), v1: branchPill(branch) })
  );
  head.append(top, sentence);
  return head;
}

/** 分支名的胶囊（GitHub 的蓝色等宽分支名）；名称是用户内容。 */
function branchPill(name: string): HTMLElement {
  const pill = userElement(
    'span',
    name,
    'inline-block max-w-full truncate rounded-md bg-info/15 px-1.5 py-0.5 align-middle font-mono text-xs'
  );
  pill.dataset['testid'] = 'audit-trace-branch';
  return pill;
}

/** 卡片里的一行（照 GitHub 合并框）：图标、名称与内容；窄屏时内容排在名称下面。批准人读到之后图标是绿色。 */
function traceRow(row: TraceRow): HTMLElement {
  const line = element(
    'div',
    '',
    'grid grid-cols-[1rem_1fr] gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm sm:grid-cols-[1rem_9rem_1fr]'
  );
  const approved = row.value !== null && row.testid === 'audit-trace-approvers';
  const mark = icon(row.icon, approved ? 'mt-0.5 size-4 text-success' : 'mt-0.5 size-4 text-base-content/60');
  const cell = element('dd', '', 'col-start-2 min-w-0 break-words sm:col-start-3', true);
  cell.dataset['testid'] = row.testid;
  cell.dataset['state'] = row.value ? 'loaded' : 'pending';
  cell.append(row.value ?? element('span', '还没读到', 'text-base-content/60'));
  line.append(mark, element('dt', row.term, 'font-medium'), cell);
  return line;
}

/** 卡片底部的两个链接：打开变更请求（`/pull/:id`）、在历史里查看这个主干版本；事件里没有记下的那个不给。 */
function traceLinks(facts: MergeFacts, view: EntryView): HTMLElement | null {
  const bar = element(
    'div',
    '',
    'flex flex-wrap gap-x-5 gap-y-1 border-t border-base-300 bg-base-200/60 px-4 py-2.5 text-sm'
  );
  bar.dataset['testid'] = 'audit-trace-links';
  if (facts.prId !== null) {
    const request = link(tx('打开变更请求'), changeRequestPath(facts.prId), view);
    request.dataset['testid'] = 'audit-trace-open-request';
    bar.append(request);
  }
  if (facts.head !== null) {
    const version = link(tx('在历史里查看这个主干版本'), historyPath({ version: facts.head }), view);
    version.dataset['testid'] = 'audit-trace-open-version';
    bar.append(version);
  }
  return bar.childElementCount ? bar : null;
}

/** 变更请求：标题（当时的，其次是已读到的）链到变更请求页。 */
function requestNode(facts: MergeFacts, view: EntryView): Node | null {
  if (facts.prId === null) return null;
  const title = requestTitleOf(facts, view);
  return title === undefined ? null : link(userElement('span', title), changeRequestPath(facts.prId), view);
}
/** 所依据的合并预览：谁在何时生成。 */
function previewNode(summary: CandidateSummary, facts: MergeFacts, view: EntryView): Node {
  const generator = who(view, facts, summary.actorId);
  return withUserContent(
    '{v1} 于 {v0} 生成',
    { v0: dateTime(summary.at), v1: generator.text },
    userKeys({ v1: generator })
  );
}
/** 冲突选择的三种写法。 */
const choiceWords: Readonly<Record<Resolution['choice'], string>> = Object.freeze({
  source: '用分支的',
  target: '用主干的',
  custom: '手动填写'
});
/** 逐项的冲突选择：记录显示名与字段标签取自合并预览的结果与数据模式，两者都读到才写；手动填写的取值不写。 */
function resolutionsNode(summary: CandidateSummary, view: EntryView): Node | null {
  if (!summary.resolutions.length) return element('span', '没有冲突选择');
  const content = view.controller.candidateContent(summary.id);
  const schema = view.controller.schema();
  if (!content || !schema) return null;
  const model = schemaModel(schema);
  const list = element('ul', '', 'list-disc pl-5');
  for (const resolution of summary.resolutions) {
    // 冲突位置的键是「记录标识/字段」，整条记录的冲突字段处是 $record（记录标识里没有斜杠）
    const split = resolution.key.indexOf('/');
    const [recordId, field] = [resolution.key.slice(0, split), resolution.key.slice(split + 1)];
    const row = Object.hasOwn(content.records, recordId) ? content.records[recordId] : undefined;
    const name = row ? titleOf(model.entity(row.entity), recordId, row) : tx('（已删除的记录）');
    const label =
      field === '$record' ? tx('整条记录')
      : row ? tx(fieldText(schema, row.entity, field))
      : field;
    const item = element('li', '', '', true);
    item.append(
      withUserContent('{v0} · {v1}：{v2}', { v0: name, v1: label, v2: tx(choiceWords[resolution.choice]) }, 'v0')
    );
    list.append(item);
  }
  return list;
}
/**
 * 批准人：合并时服务端按合并条件同一份归入记下的（`approvedBy`：每人只看最新一条结论、授权代次没变的有效批准），不按审核记录重算——浏览器
 * 看不到合并那一刻的授权代次。一键合并不经批准写「没有批准」；升级前写下的合并没有记下，写「没有记下」。
 */
function approversNode(event: Audit, facts: MergeFacts, view: EntryView): Node {
  if (event.action === 'merge_branch') return element('span', '没有批准');
  if (facts.approvedBy === null) return element('span', '没有记下');
  if (!facts.approvedBy.length) return element('span', '没有批准');
  const node = element('span', '', '', true);
  facts.approvedBy.forEach((id, index) => {
    if (index) node.append(tx('、'));
    node.append(personNode(who(view, facts, id)));
  });
  return node;
}
/** 被撤销的阻塞意见及理由：这条变更请求上、合并之前的撤销；撤销的人与被撤销的审核者已离开时写合并时记下的脱敏邮箱。 */
function dismissedNode(detail: PullRequestDetail, event: Audit, facts: MergeFacts, view: EntryView): Node {
  const dismissed = detail.reviews.filter(review => review.decision === 'dismiss' && review.at <= event.at);
  if (!dismissed.length) return element('span', '没有被撤销的阻塞意见');
  const list = element('ul', '', 'list-disc pl-5');
  for (const review of dismissed) {
    const item = element('li', '', '', true);
    // 撤销记录一定带被撤销的审核者（服务端写下的形状）
    const people = { v0: who(view, facts, review.reviewerId), v1: who(view, facts, review.dismissedReviewerId!) };
    const values = { v0: people.v0.text, v1: people.v1.text, v2: review.reason };
    item.append(withUserContent('{v0} 撤销了 {v1} 的阻塞意见，理由：{v2}', values, [...userKeys(people), 'v2']));
    list.append(item);
  }
  return list;
}
/** 当时的主干保护：修订号与档（取自事件详情，不另读）。 */
function policyNode(facts: MergeFacts): Node {
  if (!facts.policy) return element('span', '没有记下');
  const { version, stages } = facts.policy;
  const text =
    stages === null ?
      tx('修订 {v0}', { v0: version })
    : tx('修订 {v0}，{v1}', { v0: version, v1: tx(auditProtectionName(stages)) });
  return element('span', text, '', true);
}
/** 版本的作者（{@link who}）；没有作者（主干起点）时不写。 */
const authorNode = (view: EntryView, facts: MergeFacts, authorId: string | null): Node =>
  authorId === null ? document.createTextNode('') : personNode(who(view, facts, authorId));
/**
 * 合并进来的主干版本：「合并：〈标题〉」只标合并人（与历史、拉取摘要同一写法），链到历史里的那个版本。合并版本的作者就是合并人，已离开的
 * 写写入时记下的称呼并标「已离开」。
 */
function versionNode(facts: MergeFacts, view: EntryView): Node | null {
  if (facts.head === null) return element('span', '没有记下');
  const version = view.controller.commitContent(facts.head);
  if (!version) return null;
  const label = trunkVersionLabel(version, view.context.members, view.context.user);
  const node = element('span', '', '', true);
  node.append(
    link(versionTitle(label), historyPath({ version: facts.head }), view),
    ` · ${label.role} `,
    authorNode(view, facts, version.authorId)
  );
  return node;
}
/** 来源分支上的版本：各标作者，与主干版本分开；还有更早的链到变更请求页（那里有完整的版本列表）。 */
function branchVersionsNode(facts: MergeFacts, view: EntryView): Node | null {
  if (facts.prId === null) return null;
  const history = view.controller.commitHistory({ prId: facts.prId });
  if (!history) return null;
  const node = element('div', '', 'space-y-1', true);
  if (!history.commits.length) node.append(element('span', '没有版本'));
  const list = element('ul', '', 'list-disc pl-5');
  for (const commit of history.commits) {
    const label = versionLabel(commit, view.context.members, view.context.user);
    const item = element('li', '', '', true);
    item.append(versionTitle(label), ` · ${label.role} `, authorNode(view, facts, commit.authorId));
    list.append(item);
  }
  if (history.commits.length) node.append(list);
  if (history.hasEarlier)
    node.append(link(tx('在变更请求里查看全部版本'), changeRequestPath(facts.prId, 'commits'), view));
  return node;
}
