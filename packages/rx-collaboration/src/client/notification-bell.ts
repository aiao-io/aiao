import type { Notice, NoticeKind } from '../model.js';
import { roleLabel } from '../roles.js';
import type { SpaceFeatureKey } from '../space-features.js';
import { changeRequestPath } from './change-request-path.js';
import type { CollaborationController } from './controller.js';
import { adopt, element, keepChildren, sameChildren, steadyButton, userElement, type Perform } from './elements.js';
import { dateTime, personName, shortId } from './format.js';
import { icon } from './icons.js';
import { noticeRow } from './notifications-view.js';
import { steadyPaint } from './press-hold.js';
import { protectionLevelNames } from './protection-view.js';
import { tx, useTranslation, type Translate } from './translate.js';

/**
 * 铃铛面板的三个筛选（ADMIN-US-265）：全部、未读、待我审核。未读与徽标同一口径（扣除「需要处理」承接的通知之后）；待我审核列出的是
 * 变更请求（服务端的待我审核读取函数），不是通知。
 */
export const notificationFilters = ['all', 'unread', 'review'] as const;
/** 铃铛面板的筛选，见 {@link notificationFilters}。 */
export type NotificationFilter = (typeof notificationFilters)[number];
/** 筛选的名称（中文原文，经词条表翻译）。 */
const filterLabels: Readonly<Record<NotificationFilter, string>> = {
  all: '全部',
  unread: '未读',
  review: '待我审核'
};

/**
 * 点开一条通知的去向（ADMIN-US-265 技术笔记「去向的规则」）：`navigate` 到收件人此刻有权打开的页面；没有这样的页面时 `detail`，在面板里
 * 展开详情、不跳转；`stay` 是行内带动作的类别（分支移交，接收与拒绝在行上），点开只标为已读。
 */
export type NoticeDestination =
  { readonly kind: 'navigate'; readonly path: string } | { readonly kind: 'detail' } | { readonly kind: 'stay' };

/**
 * 没有变更请求的类别的去向：要求的功能（功能权限表，ADMIN-US-242）可用时进入它的页面，否则展开详情；`null` 是一律展开详情（收件人通常
 * 没有对应页面的权限，例如角色变更），分支移交的三类留在行内。
 */
const pageDestinations: Readonly<
  Record<
    Exclude<NoticeKind, Extract<Notice, { prId: string }>['kind']>,
    { feature: SpaceFeatureKey; path: string } | null | 'stay'
  >
> = {
  'invite-declined': { feature: 'invitations', path: '/invitations' },
  protection: { feature: 'protection', path: '/protection' },
  'quota-near-limit': { feature: 'usage', path: '/usage' },
  'role-changed': null,
  'member-left': null,
  'branch-transfer-offered': 'stay',
  'branch-transferred': 'stay',
  'branch-transfer-declined': 'stay'
};

/**
 * 一条通知的去向（{@link NoticeDestination}）：变更请求类去那条变更请求的地址，带讨论的另带 `thread` 查询参数（页面按它滚动并定位，刷新后
 * 仍在同一处）；其余按 {@link pageDestinations} 用工作台的授权快照判定。
 *
 * @param controller - 控制器（按功能权限表判定）
 * @param notice - 通知
 * @returns 去向
 */
export function noticeDestination(
  controller: Pick<CollaborationController, 'feature'>,
  notice: Notice
): NoticeDestination {
  if (notice.prId !== null)
    return { kind: 'navigate', path: changeRequestPath(notice.prId, 'conversation', notice.threadId) };
  const page = pageDestinations[notice.kind];
  if (page === 'stay') return { kind: 'stay' };
  if (page && controller.feature(page.feature).state === 'available') return { kind: 'navigate', path: page.path };
  return { kind: 'detail' };
}

/**
 * 铃铛里显示的通知与未读数（ADMIN-US-265 AC#8，与「需要处理」互斥）：扣除内核按设备承接的通知（{@link CollaborationController.heldNotices}）
 * 之后的窗口（新的在前）与未读总数（含窗口之外的）。没有团队页（离线冷启动）时为 null。
 *
 * @param controller - 控制器
 * @returns 通知（新的在前）与未读数
 */
export function shownNotices(
  controller: Pick<CollaborationController, 'snapshot' | 'heldNotices'>
): { readonly notices: readonly Notice[]; readonly unread: number } | null {
  const data = controller.snapshot;
  if (!data) return null;
  const held = controller.heldNotices;
  const notices = data.notifications.filter(notice => !held.has(notice.id)).reverse();
  const heldUnread = data.notifications.filter(notice => held.has(notice.id) && !notice.read).length;
  return { notices, unread: Math.max(0, data.unread - heldUnread) };
}

/** 详情里的一行：标签与取值；取值是用户内容（邮箱）时原样显示。 */
function fact(label: string, value: string, literal = false): HTMLElement {
  const row = element('div', '', 'flex gap-2');
  row.append(
    element('dt', label, 'shrink-0 text-base-content/70'),
    literal ? userElement('dd', value, 'min-w-0 break-words') : element('dd', value, 'min-w-0 break-words', true)
  );
  return row;
}

/**
 * 无权跳转时在面板里展开的详情（`notification-detail`，ADMIN-US-265 AC#1、AC#10）：角色变更写调整人、原角色与新角色；主干保护变更写
 * 调整人、原档与新档；成员离开后的遗留写离开者与名下进行中的分支数、变更请求数；其余写发生时间。只有标识换出的名称，不含业务内容。
 */
function noticeDetail(controller: CollaborationController, notice: Notice): HTMLElement {
  const box = element('dl', '', 'space-y-1 border-t border-base-300 bg-base-200/40 px-4 py-2 ps-11 text-sm');
  box.dataset['testid'] = 'notification-detail';
  box.dataset['noticeId'] = notice.id;
  const name = (id: string) => personName(controller.snapshot?.members ?? [], id, controller.user);
  if (notice.kind === 'role-changed')
    box.append(
      fact('调整人', name(notice.details.actorId), true),
      fact('原角色', tx(roleLabel(notice.details.from))),
      fact('新角色', tx(roleLabel(notice.details.to)))
    );
  else if (notice.kind === 'protection')
    box.append(
      fact('调整人', name(notice.details.actorId), true),
      fact('原档', tx(protectionLevelNames[notice.details.from])),
      fact('新档', tx(protectionLevelNames[notice.details.to]))
    );
  else if (notice.kind === 'member-left')
    box.append(
      fact('离开者', notice.details.email, true),
      fact('进行中的分支', String(notice.details.branches)),
      fact('进行中的变更请求', String(notice.details.requests))
    );
  else box.append(fact('时间', dateTime(notice.at)));
  return box;
}

/** 挂载铃铛的选项。 */
export interface NotificationBellOptions {
  /** 同步工作台内核：取它持有的控制器，并订阅它的变化 */
  readonly workbench: {
    readonly controller: () => CollaborationController;
    readonly subscribe: (listener: () => void) => () => void;
  };
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /** 应用的路由导航：点开通知到达去向 */
  readonly navigate?: (path: string) => void;
}

/**
 * 顶栏的通知铃铛（ADMIN-US-265，D-26 顶栏只留的全局入口之一）：按钮带未读数徽标（`shell-notifications`，`data-unread`），点开是通知面板
 * （`notification-panel`），有「全部」「未读」「待我审核」三个筛选（`notification-filter`，`data-filter`、`aria-pressed`）。行按类别登记的
 * 渲染（`notification-row`，`data-notice-kind`、`data-unread`）：点一条先标为已读，再到达去向（{@link noticeDestination}）——无权跳转的
 * 在面板里展开详情。离线时显示上次读到的列表并写明读取时间，点开不标为已读；离线冷启动没有团队页时不显示数字、写明联网后显示。
 * 未读数变化经不打断的读屏区域读出。Esc 收起面板、焦点回到按钮；点在面板外收起。只挂在工作台的页面上（宿主槽位按位置信号挂卸）。
 * 铃铛与读屏区域常驻、随每次发布就地更新，不在按下与松开之间被换掉；面板随每次发布重建，指针按着时推迟到松开。
 *
 * @param host - 容器元素（外壳顶栏 `headerEnd`，同步组之后、账号菜单之前）
 * @param options - 内核、翻译、语言订阅与导航
 * @returns 卸载函数
 */
export function mountNotifications(host: HTMLElement, options: NotificationBellOptions): () => void {
  useTranslation(options.translate);
  const { workbench } = options;
  let open = false;
  let filter: NotificationFilter = 'all';
  const expanded = new Set<string>();
  let disposed = false;
  // 点在铃铛与面板里的那次点击：面板随之重绘，点中的元素可能已不在文档里，按事件本身认出来，不当成点在外面
  let inside: Event | null = null;
  let announced: number | null = null;
  let controller: CollaborationController | undefined;
  const live = element('span', '', 'sr-only');
  live.setAttribute('aria-live', 'polite');
  live.dataset['testid'] = 'notification-live';
  // 常驻的铃铛：只建一次、不离开文档，之后每次重绘就地更新（`adopt`）。内核与控制器随变化频繁发布，按下与松开之间换掉的按钮
  // 收不到这次点击
  const wrapper = element('div', '', 'relative flex items-center');
  const bell = steadyButton(() => {
    open = !open;
    render();
    if (open) host.querySelector<HTMLElement>('[data-testid="notification-filter"][aria-pressed="true"]')?.focus();
  });

  const perform: Perform = async work => {
    const current = controller;
    try {
      await work();
    } catch (error) {
      if (current) await current.failure(error);
    }
  };
  const follow = (notice: Notice) => {
    const target = noticeDestination(controller!, notice);
    if (target.kind === 'navigate') {
      open = false;
      options.navigate?.(target.path);
    } else if (target.kind === 'detail') expanded.add(notice.id);
    render();
  };

  /** 用户在这里的动作：铃铛与面板马上画。 */
  const render = () => {
    if (disposed) return;
    drawBell();
    panels.now();
  };
  /** 数据、联网或语言变了：铃铛就地更新；面板整块重建，指针按着时推迟到松开。换了控制器（换账号）时不推迟，上一个账号的通知不留在面板里。 */
  const refresh = () => {
    if (disposed) return;
    const known = controller;
    drawBell();
    if (controller === known) panels.follow();
    else panels.now();
  };
  const drawBell = () => {
    const shown = shownNotices(attach());
    const unread = shown?.unread ?? null;
    announce(unread);
    adopt(bell, bellButton(unread));
  };
  const drawPanel = () => {
    const current = attach();
    const focused = (host.ownerDocument.activeElement as HTMLElement | null)?.dataset?.['focusKey'];
    keepChildren(wrapper, open ? [bell, panel(current, shownNotices(current))] : [bell]);
    if (!sameChildren(host, [wrapper, live])) host.replaceChildren(wrapper, live);
    if (focused) host.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`)?.focus();
  };
  const panels = steadyPaint(drawPanel, wrapper);
  /** 跟上内核持有的控制器：换了控制器（换账号）时改听新的那个。 */
  const attach = (): CollaborationController => {
    const next = workbench.controller();
    if (next !== controller) {
      controller?.removeEventListener('change', refresh);
      controller = next;
      controller.addEventListener('change', refresh);
    }
    return next;
  };
  /** 未读数变化时经读屏区域读出（第一次渲染不读）。 */
  const announce = (unread: number | null) => {
    if (unread !== null && announced !== null && unread !== announced)
      live.textContent = tx('{v0} 条未读通知', { v0: unread });
    announced = unread;
  };
  /** 铃铛此刻的样子：未读数徽标、可访问名称与展开状态；点击由常驻的铃铛处理。 */
  const bellButton = (unread: number | null): HTMLButtonElement => {
    const node = element(
      'button',
      '',
      // 子元素（图标、未读角标）不接指针事件：未读数变化时它们会被换掉，按在上面的点击目标始终是常驻的按钮本身
      'btn btn-ghost btn-sm btn-square relative focus-visible:outline-2 focus-visible:outline-primary [&>*]:pointer-events-none'
    );
    node.type = 'button';
    node.dataset['testid'] = 'shell-notifications';
    node.dataset['focusKey'] = 'bell';
    node.dataset['unread'] = unread === null ? '' : String(unread);
    const label = unread === null ? tx('通知') : tx('通知（{v0} 条未读）', { v0: unread });
    node.setAttribute('aria-label', label);
    node.title = label;
    node.setAttribute('aria-expanded', String(open));
    node.setAttribute('aria-haspopup', 'dialog');
    node.append(icon('bell', 'size-4'));
    if (unread)
      node.append(
        element(
          'span',
          unread > 99 ? '99+' : String(unread),
          'badge badge-primary badge-xs absolute -end-1 -top-1 px-1 tabular-nums',
          true
        )
      );
    return node;
  };
  const panel = (current: CollaborationController, shown: ReturnType<typeof shownNotices>): HTMLElement => {
    // 窄屏（max-sm）改贴视口：铃铛不在顶栏最右时（部件可以排序），向左展开的 w-96 会越出视口左缘
    const box = element(
      'div',
      '',
      'absolute end-0 top-full z-40 mt-2 flex max-h-[70vh] w-96 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-box border border-base-300 bg-base-100 shadow-lg max-sm:fixed max-sm:inset-x-2 max-sm:top-[var(--admin-header-height)] max-sm:mt-0 max-sm:w-auto'
    );
    box.dataset['testid'] = 'notification-panel';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', tx('通知'));
    const head = element('div', '', 'flex flex-wrap items-center gap-2 border-b border-base-300 px-3 py-2');
    head.append(
      shown ?
        element('h2', tx('通知（{v0} 条未读）', { v0: shown.unread }), 'me-auto text-sm font-semibold', true)
      : element('h2', '通知', 'me-auto text-sm font-semibold')
    );
    const filters = element('div', '', 'join');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', tx('筛选通知'));
    for (const key of notificationFilters) filters.append(filterButton(key));
    head.append(filters);
    box.append(head);
    if (!current.online && shown)
      box.append(
        element(
          'p',
          tx('离线：显示的是 {v0} 读到的通知', { v0: dateTime(current.readAt) }),
          'bg-warning/10 px-3 py-1.5 text-xs',
          true
        )
      );
    box.append(body(current, shown));
    return box;
  };
  const filterButton = (key: NotificationFilter): HTMLButtonElement => {
    const node = element('button', filterLabels[key], 'btn join-item btn-xs');
    node.type = 'button';
    node.dataset['testid'] = 'notification-filter';
    node.dataset['filter'] = key;
    node.dataset['focusKey'] = `filter-${key}`;
    node.setAttribute('aria-pressed', String(filter === key));
    if (filter === key) node.classList.add('btn-active');
    node.addEventListener('click', () => {
      filter = key;
      render();
    });
    return node;
  };
  const body = (current: CollaborationController, shown: ReturnType<typeof shownNotices>): HTMLElement => {
    const box = element('div', '', 'min-h-0 overflow-y-auto');
    if (shown && filter === 'review') {
      box.append(...reviewRows(current));
      return box;
    }
    if (!shown) {
      box.append(element('p', '联网后显示通知', 'px-4 py-6 text-center text-sm text-base-content/70'));
      return box;
    }
    const notices = filter === 'unread' ? shown.notices.filter(notice => !notice.read) : shown.notices;
    if (!notices.length) {
      box.append(element('p', '暂无通知', 'px-4 py-6 text-center text-sm text-base-content/70'));
      return box;
    }
    const list = element('ul', '', 'divide-y divide-base-300');
    for (const notice of notices) {
      const item = element('li');
      item.append(noticeRow(current, perform, async () => follow(notice), notice));
      if (expanded.has(notice.id)) item.append(noticeDetail(current, notice));
      list.append(item);
    }
    box.append(list);
    if (current.snapshot?.earlier.notices) box.append(earlierButton(current));
    return box;
  };
  /**
   * 「待我审核」筛选（ADMIN-US-265 AC#2、AC#4）：列出服务端读取函数返回的变更请求（与变更请求页的分组同一份），点一条到达它；离线时显示
   * 上次读到的结果并写明读取时间。团队页里没有标题的（窗口之外）写短标识。
   */
  const reviewRows = (current: CollaborationController): HTMLElement[] => {
    const inbox = current.reviewInbox;
    if (!inbox)
      return [element('p', '正在读取待我审核的变更请求…', 'px-4 py-6 text-center text-sm text-base-content/70')];
    const nodes: HTMLElement[] = [];
    if (!current.online)
      nodes.push(
        element(
          'p',
          tx('读取于 {v0}', { v0: dateTime(inbox.readAt) }),
          'px-3 py-1.5 text-xs text-base-content/70',
          true
        )
      );
    if (!inbox.ids.length) {
      nodes.push(element('p', '没有待你审核的变更请求', 'px-4 py-6 text-center text-sm text-base-content/70'));
      return nodes;
    }
    const list = element('ul', '', 'divide-y divide-base-300');
    for (const id of [...inbox.ids].reverse()) {
      const pr = current.snapshot?.prs.find(item => item.id === id);
      const node = element(
        'button',
        '',
        'flex w-full items-center gap-3 px-4 py-3 text-start transition hover:bg-base-200/60 focus-visible:outline-2 focus-visible:outline-primary'
      );
      node.type = 'button';
      node.dataset['testid'] = 'notification-review-row';
      node.dataset['prId'] = id;
      node.append(
        icon('eye', 'size-4 text-base-content/70'),
        pr ?
          userElement('span', pr.title, 'min-w-0 flex-1 break-words')
        : element('span', tx('较早的变更请求 {v0}', { v0: shortId(id) }), 'min-w-0 flex-1 break-words', true)
      );
      node.addEventListener('click', () => {
        open = false;
        options.navigate?.(changeRequestPath(id));
        render();
      });
      const item = element('li');
      item.append(node);
      list.append(item);
    }
    nodes.push(list);
    return nodes;
  };
  const earlierButton = (current: CollaborationController): HTMLButtonElement => {
    const node = element('button', '加载更早的通知', 'btn btn-ghost btn-xs m-2');
    node.type = 'button';
    node.addEventListener('click', () => void perform(() => current.loadEarlierNotices()));
    return node;
  };

  /** Esc 收起面板，焦点回到铃铛。 */
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return;
    open = false;
    render();
    host.querySelector<HTMLElement>('[data-testid="shell-notifications"]')?.focus();
  };
  /** 点在面板与铃铛之外收起。 */
  const markInside = (event: Event) => {
    inside = event;
  };
  const outside = (event: Event) => {
    if (!open || event === inside) return;
    open = false;
    render();
  };
  const unsubscribe = workbench.subscribe(refresh);
  const unsubscribeLanguage = options.subscribeLanguage?.(refresh);
  host.addEventListener('keydown', keys);
  host.addEventListener('click', markInside, true);
  host.ownerDocument.addEventListener('click', outside);
  render();
  return () => {
    disposed = true;
    panels.dispose();
    unsubscribe();
    unsubscribeLanguage?.();
    controller?.removeEventListener('change', refresh);
    host.removeEventListener('keydown', keys);
    host.removeEventListener('click', markInside, true);
    host.ownerDocument.removeEventListener('click', outside);
    host.replaceChildren();
  };
}
