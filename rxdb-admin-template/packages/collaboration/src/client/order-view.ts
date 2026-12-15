/**
 * 订单页（ADMIN-US-289，契约 C14）。三端的 EntityList 订阅同一份订单投影，页面提供订单项、处理动作、推拉状态和授权生命周期。
 *
 * @remarks
 * 页面打开本账号在这个工作台的订单库（{@link openOrderDatabase}），按「云端的订单 + 还没推送的操作」显示（{@link OrderBook}）：
 * - 列表：订单号、来源、用户邮箱（管理者在线可见完整邮箱）、状态、合计、下单时间与本机标记；按状态与来源筛选；写明待处理的用户订单有几张；
 * - 详情：订单项（品名、单价、数量）、合计、状态与处理备注，用户订单的备注旁写明下单的用户看得到；
 * - 有编辑权时：新建、修改、删除成员建的订单；确认、完成、取消与写处理备注；持有成员管理权时另能删除已取消的用户订单；
 * - 推送与拉取订单两个入口，旁边常驻「直接生效，不经变更请求」；未推送与结果待确认的条数、待拉取提示、撤销与重做、被拒清单；
 * - 离线时推送与拉取停用并写明需要联网；没有编辑权时写明只能查看，写入口不出现、推送停用；
 * - 被拒清单里的建单与成员建的订单的改单可以重新编辑（表单里写明被拒的原因），保存之后记下新操作、移出清单。
 * 订单不计入顶栏的 ↑N 与 ↓N、「我的修改」页与分支芯片：订单库与工作台副本是两个库，切换分支不影响这里。订单表单与处理备注里有未保存的
 * 输入时报给工作台（`reportSpaceUnsaved`），切换分支等动作照契约 C07 被拦下并回到表单（处理备注不在对话框里，经 `markUnsavedInput`
 * 标出，ADMIN-US-287 AC#11）。
 *
 * 页面跟随工作台副本（ADMIN-US-284 AC#10、AC#11、AC#20）：工作台副本的授权快照变了（降权、恢复编辑权），或与订单库的对不上时，重读
 * 订单库的授权，写入口不刷新、不拉取即随之重算；离开工作台、被移出或授权里没有查看权时，订单库与工作台副本一起锁定——关掉订单库（未推送
 * 的订单操作留在库里）、不展示订单；重新加入并在线验证之后重新打开。换了账号同样关掉上一个账号的订单库。
 */
import { getEntityMetadata, type RxDBIdentity } from '@aiao/rxdb';
import {
  extractEntityFields,
  validateEntityFieldValue,
  type EntityFieldConfig,
  type EntityListDataSource
} from '@aiao/rxdb-model';
import { orderWords } from '../glossary.js';
import { CollaborationError, permissions } from '../model.js';
import { spaceFeatureState } from '../space-features.js';
import { alert, button, element, workbenchToasts } from './elements.js';
import { icon, type IconName } from './icons.js';
import {
  OrderBook,
  orderFeature,
  transitionTarget,
  type OrderBookState,
  type OrderCommandSender,
  type OrderDraft,
  type OrderOperationType,
  type OrderRejectReason,
  type OrderStore,
  type OrderTransition,
  type OrderView
} from './order-book.js';
import { recordOrderCopy } from './order-copy.js';
import {
  openOrderDatabase,
  orderCommandSender,
  type OrderDatabase,
  type OrderDatabaseFactory
} from './order-database.js';
import { readOrderEmails } from './order-emails.js';
import { AdminOrder, AdminOrderItem, ORDER_MODEL } from './order-entities.js';
import { orderListSchema, orderListSource } from './order-list.js';
import { orderMessage } from './order-messages.js';
import { pageStatusSlot, type createPageSlot } from './page-slot.js';
import { authSession, type AuthSession } from './session.js';
import { markUnsavedInput, reportSpaceUnsaved } from './space-leave.js';
import { openLockName, spaceKey, type SpaceLocks } from './space-lock.js';
import type { LedgerStorage, SpaceScope } from './task-ledger.js';
import type { TeamGrantsSession } from './team-database.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 订单页读的工作台部分：进入的是哪个工作台，与工作台副本的授权快照。 */
export interface OrderPageWorkbench {
  readonly state: { readonly space: { readonly teamId: string; readonly appId: string } | null };
  /**
   * 工作台副本的授权快照（菜单与路由的门读的那一份，三端的 `defaultSyncWorkbench().access`）：变了或与订单库的对不上时重读订单库的
   * 授权；已取到而没有查看权时锁定订单库
   */
  readonly access: { readonly status: 'unknown' | 'known'; readonly permissions: readonly string[] };
  subscribe(listener: () => void): () => void;
}

/** 挂载订单页的选项；三端传入的内容对称。 */
export interface OrderPageOptions {
  /** 标准实体列表的顶栏扩展位。 */
  readonly toolbar: ReturnType<typeof createPageSlot>;
  /** 工作台只负责挂载标准列表，库关闭时撤下数据。 */
  readonly onSource: (source: EntityListDataSource | null) => void;
  /** 应用的订单库工厂 */
  readonly createOrderDatabase: OrderDatabaseFactory;
  /** 同步工作台：进入的是哪个工作台（三端的 `defaultSyncWorkbench()`） */
  readonly workbench: OrderPageWorkbench;
  /** 全局会话，默认 {@link authSession} */
  readonly session?: AuthSession;
  /** 应用的翻译函数，约定同 `mountCollaboration`；不给时沿用已安装的 */
  readonly translate?: Translate;
  /** 订阅应用的语言切换，收到通知后重绘；返回取消订阅函数 */
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /** 本机记录所在的存储，默认 `localStorage`（订单库的未推送条数写在这里，见 `order-copy.ts`） */
  readonly storage?: LedgerStorage;
  /** Web Locks，默认 `navigator.locks`：订单库开着时持「工作台的库开着」的共享锁，移除副本时等它关掉 */
  readonly locks?: SpaceLocks;
  /** 打开订单库（单测替换），默认 {@link openOrderDatabase} */
  readonly open?: (
    factory: OrderDatabaseFactory,
    scope: SpaceScope,
    identity: RxDBIdentity,
    session: TeamGrantsSession
  ) => Promise<OrderDatabase>;
  /** 发订单命令（单测替换），默认经全局会话的 Supabase 客户端 */
  readonly send?: OrderCommandSender;
  /** 只有管理者能读取完整邮箱，不进入本机副本。 */
  readonly readEmails?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
}

/** 被拒原因的显示名。 */
const reasonLabels: Readonly<Record<OrderRejectReason, string>> = {
  not_found: '云端已不存在',
  stale: '已被他人修改',
  invalid: '不合规则',
  state: '订单状态不允许',
  exists: '订单已存在',
  forbidden: '没有编辑权',
  dependency: '同一张订单上前一个操作被拒',
  error: '服务端没有执行'
};
/** 操作类型的显示名。 */
const operationLabels: Readonly<Record<OrderOperationType, string>> = {
  create: '新建订单',
  update: '修改订单',
  delete: '删除订单',
  confirm: '确认订单',
  complete: '完成订单',
  cancel: '取消订单',
  note: '写处理备注'
};
/** 状态动作的按钮。 */
const transitionButtons: readonly { type: OrderTransition; label: string; testid: string }[] = [
  { type: 'confirm', label: '确认订单', testid: 'orders-confirm' },
  { type: 'complete', label: '完成订单', testid: 'orders-complete' },
  { type: 'cancel', label: '取消订单', testid: 'orders-cancel' },
  { type: 'note', label: '保存备注', testid: 'orders-note' }
];

const money = (value: number): string => value.toFixed(2);

/** 说明的语气：装饰图标与它的颜色（类名写全，样式扫描才认得）。 */
const tones = {
  info: { icon: 'info', color: 'text-info' },
  warning: { icon: 'triangle-alert', color: 'text-warning' },
  error: { icon: 'circle-alert', color: 'text-error' }
} as const satisfies Record<string, { icon: IconName; color: string }>;

/** 语气图标：装饰，对辅助技术隐藏（含义由旁边的文字给出）。 */
const toneIcon = (tone: keyof typeof tones): SVGSVGElement =>
  icon(tones[tone].icon, `mt-0.5 size-3.5 ${tones[tone].color}`);

/**
 * 带语气的一句说明（推送停用的原因、结果待确认、待拉取、用户订单的备注提示）：文字保持正文颜色，语气只体现在前面的装饰图标上——语气色
 * 写字在浅色主题的白底上对比度不够（同 {@link alert} 的约定，ADMIN-US-284 AC#16、ADMIN-US-287 AC#13）。
 *
 * @param tag - 标签
 * @param text - 已翻译的文字
 * @param tone - 语气
 * @param className - 版面（图标与文字并排）
 * @returns 元素
 */
function toned<K extends 'p' | 'span'>(
  tag: K,
  text: string,
  tone: keyof typeof tones,
  className: string
): HTMLElementTagNameMap[K] {
  const node = element(tag, text, className, true);
  node.prepend(toneIcon(tone));
  return node;
}

/** 工作台副本的授权快照的指纹：变了才算授权变了。 */
const accessKey = (access: OrderPageWorkbench['access']): string =>
  `${access.status}:${[...access.permissions].sort().join(',')}`;

/** 工作台副本与订单库的授权快照（都已取到，来自同一个授权函数）在任何一项权限上对不上。 */
const disagrees = (access: OrderPageWorkbench['access'], store: Pick<OrderStore, 'grantsStatus' | 'permits'>) =>
  access.status === 'known' &&
  store.grantsStatus() === 'known' &&
  permissions.some(permission => access.permissions.includes(permission) !== store.permits(permission));

/** 同一个「身份 × 工作台」。 */
const sameScope = (a: SpaceScope | null, b: SpaceScope | null): boolean =>
  !!a && !!b && a.userId === b.userId && a.teamId === b.teamId && a.appId === b.appId;

/** 页面上一张订单的表单初值。 */
const draftOf = (order: OrderView): OrderDraft => ({
  number: order.number,
  amount: order.amount,
  items: order.items.map(({ id, name, unitPrice, quantity }) => ({ id, name, unitPrice, quantity }))
});

/** 订单页的界面状态（不在订单库里的部分）。 */
interface PageState {
  selected: string | null;
  /** 正在编辑的处理备注（按订单） */
  note: { orderId: string; text: string } | null;
  /** 最近一次动作被拒的说明（本机判定） */
  notice: string | null;
}

/**
 * 挂载订单页。
 *
 * @param host - 宿主元素（三端页面组件的容器）；卸载时清空
 * @param options - 订单库工厂、工作台与会话
 * @returns 卸载函数：关闭订单库、放开锁
 */
export function mountOrderPage(host: HTMLElement, options: OrderPageOptions): () => void {
  if (options.translate) useTranslation(options.translate);
  const session = options.session ?? authSession();
  const storage = options.storage ?? localStorage;
  const locks = options.locks ?? (globalThis.navigator as { locks?: SpaceLocks } | undefined)?.locks;
  const root = element('div', '', 'contents');
  const { region, toast } = workbenchToasts();
  host.replaceChildren(root, region);
  const tools = element('div', '', 'flex min-w-0 flex-wrap items-center gap-1.5');
  tools.dataset['testid'] = 'orders-tools';
  const status = element(
    'span',
    '',
    'flex min-w-0 shrink items-center gap-1 overflow-x-auto border-l border-base-300 pl-1 text-xs sm:gap-3 sm:pl-2 [scrollbar-width:none]'
  );
  status.dataset['testid'] = 'orders-status';
  status.setAttribute('role', 'status');
  let releaseTools: (() => void) | undefined;
  let releaseStatus: (() => void) | undefined;
  const page: PageState = { selected: null, note: null, notice: null };
  const removing = new Set<string>();
  let book: OrderBook | null = null;
  let database: OrderDatabase | null = null;
  /** 开着的订单库属于哪个「身份 × 工作台」 */
  let scope: SpaceScope | null = null;
  let failure: string | null = null;
  let disposed = false;
  let release: () => void = () => undefined;
  let stopRender: () => void = () => undefined;
  let dirty = false;
  /** 正在打开订单库 */
  let opening = false;
  /** 订单库与工作台副本一起锁定（移出、没有查看权） */
  let locked = false;
  /** 上次看到的工作台副本的授权快照（{@link accessKey}） */
  let seenAccess: string | null = null;
  /** 正在重读订单库的授权 */
  let refreshing = false;
  /** 关库排成一队：重新打开之前等上一个关完，不同时开着同一个库 */
  let closed: Promise<void> = Promise.resolve();
  const cleanups: (() => void)[] = [];

  const setDirty = (next: boolean) => {
    if (dirty === next) return;
    dirty = next;
    reportSpaceUnsaved(next);
  };

  const online = () => globalThis.navigator?.onLine !== false && session.online;

  let emails: ReadonlyMap<string, string> = new Map();
  let emailRequest: readonly string[] = [];

  const clearEmails = () => {
    emailRequest = [];
    emails = new Map();
  };

  const syncEmails = (state: OrderBookState) => {
    const access = options.workbench.access;
    if (
      !database ||
      !online() ||
      spaceFeatureState('orders-customer-email', access).state !== 'available' ||
      !orderFeature(database, 'orders-customer-email')
    ) {
      if (emailRequest.length) clearEmails();
      return;
    }
    const ids = state.orders.filter(order => order.source === 'customer').map(order => order.id);
    if (ids.length === emailRequest.length && ids.every((id, index) => id === emailRequest[index])) return;
    clearEmails();
    if (!ids.length) return;
    emailRequest = ids;
    const request = options.readEmails?.(ids) ?? readOrderEmails(session.auth!, scope!, ids);
    void request.then(
      result => {
        if (ids !== emailRequest) return;
        emails = result;
        render();
      },
      () => undefined
    );
  };

  const hasUnsavedNote = (id: string) => page.note?.orderId === id && !!page.note.text;

  const publishSource = () => {
    if (!book) return;
    const current = book;
    options.onSource(
      orderListSource(current, emails, {
        create: openCreate,
        view: select,
        hasUnsavedNote,
        removing,
        remove: async order => {
          if (current === book) await removeOrder(order);
        },
        undo: () => void act(() => current.undo()),
        redo: () => void act(() => current.redo())
      })
    );
  };

  const clearList = () => {
    if (!releaseTools) return;
    releaseTools();
    releaseStatus?.();
    releaseTools = undefined;
    releaseStatus = undefined;
    options.onSource(null);
  };

  const renderDetail = (state: OrderBookState) => {
    const messages = element('div', '', 'col-span-full row-start-1 max-h-52 overflow-auto');
    messages.append(...notices(state));
    root.replaceChildren(messages, ...(page.selected ? [detail(state)] : []));
  };

  const render = () => {
    if (disposed) return;
    if (failure || (locked && !book)) {
      clearList();
      const message = failure ? failed(failure) : lockedNote();
      if (failure) message.append(button('重试', retryOpen, false, { testid: 'orders-retry' }));
      message.classList.add('col-span-full');
      root.replaceChildren(message);
      return;
    }
    if (!book?.state.ready) {
      options.onSource({ ...orderListSchema(), loading: true, records: [], view: select });
      renderSlots();
      root.replaceChildren(loadingNote());
      return;
    }
    const state = book.state;
    // 重绘不打断输入：焦点原本在页面里的控件上时，交还给重绘之后同一个控件
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && (root.contains(active) || tools.contains(active)) ?
        active.dataset['testid']
      : undefined;
    syncEmails(state);
    publishSource();
    renderSlots(state);
    renderDetail(state);
    if (focused) {
      const selector = `[data-testid="${focused}"]`;
      (tools.querySelector<HTMLElement>(selector) ?? root.querySelector<HTMLElement>(selector))?.focus({
        preventScroll: true
      });
    }
  };

  /** 动作失败时写明原因（本机判定或服务端），不改页面的其他部分。 */
  const act = async (work: () => Promise<unknown>) => {
    page.notice = null;
    try {
      await work();
    } catch (error) {
      page.notice = error instanceof Error && error.message ? error.message : '操作失败';
    }
    render();
  };

  const renderSlots = (state?: OrderBookState): void => {
    const busy = !state || state.running !== null;
    const offline = state?.online === false;
    const pushBlocked =
      offline ? '需要联网才能推送订单'
      : state?.canEdit === false ? '没有编辑权，不能推送订单操作'
      : null;
    const push = button(orderWords.push.zh, () => act(() => book!.push()), busy || !!pushBlocked, {
      tone: 'ghost',
      icon: 'cloud-upload',
      testid: 'orders-push'
    });
    const pull = button(
      orderWords.pull.zh,
      () =>
        act(async () => {
          clearEmails();
          await book!.pull();
        }),
      busy || offline,
      {
        tone: 'ghost',
        icon: 'cloud-download',
        testid: 'orders-pull'
      }
    );
    const hint = element('span', orderWords.direct.zh, 'text-xs text-base-content/75 max-lg:sr-only');
    push.title = tx(orderWords.direct.zh);
    hint.id = 'orders-direct-hint';
    hint.dataset['testid'] = 'orders-direct-hint';
    const reasons = [pushBlocked, offline ? '需要联网才能拉取订单' : null].filter(Boolean) as string[];
    const blocked = toned(
      'p',
      reasons.map(reason => tx(reason)).join(tx('；')),
      'warning',
      'flex items-start gap-1.5 text-sm'
    );
    blocked.dataset['testid'] = 'orders-push-blocked';
    blocked.hidden = !reasons.length;
    blocked.id = 'orders-push-blocked';
    push.setAttribute('aria-describedby', reasons.length ? blocked.id : hint.id);
    if (offline) pull.setAttribute('aria-describedby', blocked.id);
    tools.replaceChildren(push, pull, hint, blocked);
    releaseTools ??= options.toolbar.show(tools);
    if (!state) return;
    const waiting = state.orders.filter(order => order.source === 'customer' && order.status === 'pending').length;
    const pending = statusItem('orders-pending-customers', 'clock', '待处理 {v0}', waiting);
    const unpushed = statusItem('orders-unpushed', 'cloud-upload', '未推送 {v0}', state.unpushed);
    status.replaceChildren(pending, unpushed);
    if (state.unconfirmed)
      status.append(statusItem('orders-unconfirmed', 'triangle-alert', '结果待确认：{v0} 个', state.unconfirmed));
    if (state.pullable) status.append(statusItem('orders-pullable', 'cloud-download', '待拉取 {v0}', state.pullable));
    releaseStatus ??= pageStatusSlot.show(status);
  };

  const statusItem = (testid: string, glyph: IconName, label: string, count: number) => {
    const item = element('span', '', 'inline-flex shrink-0 items-center gap-0.5 tabular-nums sm:gap-1');
    item.dataset['testid'] = testid;
    item.dataset['count'] = String(count);
    item.title = tx(label, { v0: count });
    if (!count) item.classList.add('max-sm:sr-only');
    const compact = element('span', '', 'after:content-[attr(data-count)] sm:hidden');
    compact.dataset['count'] = String(count);
    compact.setAttribute('aria-hidden', 'true');
    item.append(icon(glyph, 'size-3 sm:size-3.5'), element('span', item.title, 'max-sm:sr-only', true), compact);
    return item;
  };

  const notices = (state: OrderBookState): HTMLElement[] => {
    const parts: HTMLElement[] = [];
    const tagged = (node: HTMLElement, testid: string) => {
      node.dataset['testid'] = testid;
      parts.push(node);
    };
    if (!state.online) tagged(alert('当前离线，订单修改仅保存在本机', 'warning'), 'orders-offline');
    if (!state.canEdit)
      tagged(
        alert(state.grants === 'unknown' ? '正在获取权限，订单暂时只读' : '当前账号没有编辑权，订单仅供查看', 'info'),
        'orders-readonly'
      );
    if (state.summary) tagged(summaryNote(state), 'orders-summary');
    if (state.failure) tagged(alert(tx(state.failure), 'error'), 'orders-failure');
    if (page.notice) tagged(alert(tx(page.notice), 'error'), 'orders-notice');
    if (state.rejected.length) parts.push(rejectedList(state));
    return parts;
  };

  const summaryNote = (state: OrderBookState): HTMLElement => {
    const summary = state.summary!;
    const text = tx('已生效 {v0} 个，被拒 {v1} 个，结果待确认 {v2} 个', {
      v0: summary.applied,
      v1: summary.rejected,
      v2: summary.unconfirmed
    });
    const node = alert(text, summary.rejected || summary.unconfirmed || summary.stopped ? 'warning' : 'success');
    node.dataset['applied'] = String(summary.applied);
    node.dataset['rejected'] = String(summary.rejected);
    node.dataset['unconfirmed'] = String(summary.unconfirmed);
    node.dataset['stopped'] = summary.stopped ?? '';
    return node;
  };

  const rejectedList = (state: OrderBookState): HTMLElement => {
    const box = element('section', '', 'space-y-2 rounded-box border border-error/40 p-3');
    box.dataset['testid'] = 'orders-rejected';
    box.setAttribute('aria-labelledby', 'orders-rejected-title');
    const heading = element('h2', '被拒的订单操作', 'font-medium');
    heading.id = 'orders-rejected-title';
    const items = element('ul', '', 'space-y-1 text-sm');
    for (const rejected of state.rejected) {
      const item = element('li', '', 'flex flex-wrap items-center gap-2');
      item.dataset['testid'] = 'orders-rejected-item';
      item.dataset['reason'] = rejected.reason;
      item.dataset['orderId'] = rejected.orderId;
      const what = tx('{v0}「{v1}」：{v2}', {
        v0: tx(operationLabels[rejected.type]),
        v1: rejected.number,
        v2: tx(reasonLabels[rejected.reason])
      });
      item.append(element('span', what, 'min-w-0 flex-1', true));
      if (rejected.message) item.append(element('span', orderMessage(rejected.message), 'text-base-content/70', true));
      // 建单与成员建的订单的改单：对照原因改正之后再推送（AC#9、AC#20、AC#23）
      if (rejected.revisable && state.canEdit)
        item.append(
          button('重新编辑', () => openRevision(rejected.id, rejected.message), false, {
            tone: 'ghost',
            size: 'xs',
            icon: 'pencil',
            testid: 'orders-rejected-revise'
          })
        );
      item.append(
        button('已核对', () => act(() => book!.dismiss(rejected.id)), false, {
          tone: 'ghost',
          size: 'xs',
          testid: 'orders-rejected-dismiss'
        })
      );
      items.append(item);
    }
    box.append(
      heading,
      element('p', '以下修改未生效。请拉取最新订单后重新编辑，或将记录移出清单。', 'text-sm text-base-content/70'),
      items
    );
    return box;
  };

  const select = (orderId: string | null) => {
    if (!book?.state.ready) return;
    if (page.note?.text && orderId !== page.selected) {
      page.notice = '请先保存或清空当前订单的处理备注';
      renderDetail(book.state);
      root.querySelector<HTMLElement>('[data-testid="orders-note-input"]')?.focus();
      return;
    }
    page.notice = null;
    page.selected = orderId;
    renderDetail(book.state);
  };

  const detail = (state: OrderBookState): HTMLElement => {
    const order = state.orders.find(item => item.id === page.selected);
    const box = element(
      'section',
      '',
      'col-start-1 row-start-2 z-10 bg-base-100 border-base-300 min-h-0 space-y-4 overflow-auto border-l p-4 lg:col-start-2 lg:w-96'
    );
    box.dataset['testid'] = 'orders-detail';
    const closeDetail = button('关闭', () => select(null), false, {
      iconOnly: true,
      icon: 'x',
      size: 'xs',
      tone: 'ghost',
      className: 'float-right',
      testid: 'orders-close-detail'
    });
    box.append(closeDetail);
    if (!order) {
      box.append(element('p', '该订单已移除', 'text-sm text-base-content/70'));
      return box;
    }
    box.dataset['orderId'] = order.id;
    box.setAttribute('aria-labelledby', 'orders-detail-title');
    const heading = element('h2', tx('订单 {v0}', { v0: order.number }), 'font-medium', true);
    heading.id = 'orders-detail-title';
    const facts = element(
      'p',
      tx('{v0}；{v1}；合计 {v2}', {
        v0: tx(ORDER_MODEL.source[order.source]),
        v1: tx(ORDER_MODEL.status[order.status]),
        v2: money(order.amount)
      }),
      'text-sm',
      true
    );
    facts.dataset['testid'] = 'orders-detail-facts';
    box.append(heading, facts);
    const email = emails.get(order.id) ?? order.customerEmail;
    if (email) box.append(element('p', email, 'text-sm break-all', true));
    box.append(itemsTable(order), noteBlock(order, state), ...detailActions(order, state));
    return box;
  };

  const itemsTable = (order: OrderView): HTMLElement => {
    const table = element('table', '', 'table table-xs');
    const head = element('tr');
    for (const column of [
      orderFields.name.displayName,
      orderFields.unitPrice.displayName,
      orderFields.quantity.displayName,
      '小计'
    ])
      head.append(element('th', column));
    const thead = element('thead');
    thead.append(head);
    const body = element('tbody');
    for (const item of order.items) {
      const tr = element('tr');
      tr.dataset['testid'] = 'orders-detail-item';
      tr.dataset['itemId'] = item.id;
      tr.append(
        element('td', item.name),
        element('td', money(item.unitPrice)),
        element('td', String(item.quantity)),
        element('td', money(item.unitPrice * item.quantity))
      );
      body.append(tr);
    }
    table.append(thead, body);
    return table;
  };

  const noteBlock = (order: OrderView, state: OrderBookState): HTMLElement => {
    const block = element('div', '', 'space-y-1');
    const current = element('p', tx('处理备注：{v0}', { v0: order.note ?? tx('没有') }), 'text-sm', true);
    current.dataset['testid'] = 'orders-detail-note';
    block.append(current);
    if (order.source === 'customer') {
      const hint = toned('p', tx('处理备注对下单用户可见'), 'warning', 'flex items-start gap-1.5 text-xs');
      hint.dataset['testid'] = 'orders-note-hint';
      block.append(hint);
    }
    if (!state.canEdit || removing.has(order.id) || !transitionTarget(order.status, 'note')) return block;
    const id = `orders-note-${order.id}`;
    const label = element('label', '处理备注', 'text-sm font-medium');
    label.htmlFor = id;
    const input = element('textarea', '', 'textarea textarea-sm w-full');
    input.id = id;
    input.maxLength = 500;
    input.dataset['testid'] = 'orders-note-input';
    input.value = page.note?.orderId === order.id ? page.note.text : '';
    // 处理备注不在对话框里：有未保存的输入时标出来，被拦下的切换分支与离开把焦点带回这里（ADMIN-US-287 AC#11）
    markUnsavedInput(input, input.value !== '');
    input.addEventListener('input', () => {
      if (!root.contains(input)) return;
      const hadNote = hasUnsavedNote(order.id);
      const hasNote = input.value !== '';
      page.note = hasNote ? { orderId: order.id, text: input.value } : null;
      markUnsavedInput(input, hasNote);
      setDirty(hasNote);
      if (hadNote === hasNote) return;
      const remove = root.querySelector<HTMLButtonElement>('[data-testid="orders-delete"]');
      if (!remove) return;
      remove.disabled = hasNote;
      publishSource();
    });
    block.append(label, input);
    return block;
  };

  const detailActions = (order: OrderView, state: OrderBookState): HTMLElement[] => {
    if (!state.canEdit || removing.has(order.id)) return [];
    const bar = element('div', '', 'flex flex-wrap gap-2');
    for (const action of transitionButtons) {
      if (!transitionTarget(order.status, action.type)) continue;
      bar.append(button(action.label, () => transition(order, action.type), false, { testid: action.testid }));
    }
    if (ORDER_MODEL.canEdit(order))
      bar.append(
        button('修改订单', () => openEdit(order), false, { tone: 'ghost', icon: 'pencil', testid: 'orders-edit' })
      );
    if (ORDER_MODEL.canDelete(order, state.canManage))
      bar.append(
        button('删除订单', () => act(() => removeOrder(order)), hasUnsavedNote(order.id), {
          tone: 'danger',
          icon: 'trash-2',
          testid: 'orders-delete'
        })
      );
    if (!bar.childElementCount) {
      const none = element('p', '当前状态下无可用操作', 'text-sm text-base-content/70');
      none.dataset['testid'] = 'orders-no-actions';
      return [none];
    }
    return [bar];
  };

  const transition = (order: OrderView, type: OrderTransition) =>
    act(async () => {
      const text = page.note?.orderId === order.id ? page.note.text : '';
      if (type === 'note' && !text.trim()) throw new CollaborationError('invalid', '先写处理备注');
      await book!.transition(order.id, type, text.trim() ? text : undefined);
      page.note = null;
      setDirty(false);
    });

  const removeOrder = async (order: OrderView) => {
    const current = book;
    if (!current || removing.has(order.id) || hasUnsavedNote(order.id)) return;
    removing.add(order.id);
    render();
    try {
      await current.remove(order.id);
      if (book === current && page.selected === order.id) page.selected = null;
    } finally {
      removing.delete(order.id);
      if (book === current) render();
    }
  };

  /** 新建或修改订单的表单（原生对话框）：保存记下一个操作，取消丢弃输入。 */
  const openForm = (form: OrderFormContent, save: (draft: OrderDraft) => Promise<void>) => {
    const dialog = orderForm(form, save);
    dialog.addEventListener('close', () => {
      dialog.remove();
      setDirty(!!page.note?.text);
      render();
    });
    dialog.addEventListener('input', () => setDirty(true));
    // 对话框挂在宿主上、不在页面内容里：订单簿变化时页面内容整体重绘，不能把打开着的表单一起换掉
    host.append(dialog);
    dialog.showModal();
  };

  const openCreate = () => {
    if (page.note?.text) return select(null);
    openForm({ title: '新建订单', draft: null, rejected: null }, async draft => {
      page.selected = await book!.create(draft);
    });
  };

  const openEdit = (order: OrderView) =>
    openForm({ title: '修改订单', draft: draftOf(order), rejected: null }, draft => book!.update(order.id, draft));

  /** 从被拒清单重新编辑：表单里是被拒时的内容，写明被拒的原因；保存记下新操作、移出清单。 */
  const openRevision = (id: string, message: string | null) => {
    const revision = book!.revision(id);
    if (!revision) return;
    const title = revision.orderId ? '修改订单' : '新建订单';
    openForm({ title, draft: revision.draft, rejected: message && orderMessage(message) }, async draft => {
      page.selected = await book!.revise(id, draft);
    });
  };

  /** 工作台此刻能打开的订单库：已登录、在工作台里，且工作台副本的授权没有确定地缺查看权；否则为 null。 */
  const reachable = (): SpaceScope | null => {
    const user = session.user;
    const space = options.workbench.state.space;
    if (!user || !space || denied()) return null;
    return { userId: user.id, teamId: space.teamId, appId: space.appId };
  };

  /** 工作台副本的授权已取到，而没有查看权。 */
  const denied = (): boolean => {
    const access = options.workbench.access;
    return access.status === 'known' && !access.permissions.includes('read');
  };

  /** 跟随工作台与会话：该打开时打开，该锁定时锁定，授权变了时重读订单库的授权。 */
  const follow = () => {
    if (disposed) return;
    const target = reachable();
    if (database && !sameScope(scope, target)) return void lock();
    if (!database && target && !opening && !failure) return void open(target);
    if (!database && denied() && !locked) {
      locked = true;
      render();
    }
    followGrants();
  };

  /**
   * 工作台副本的授权快照变了（降权、恢复编辑权），或与订单库的对不上：重读订单库的授权，写入口随订单库的快照重算（AC#10、AC#20）。
   * 同一时刻只重读一次；离线时不读（联网后下一次推送或拉取会读）。
   */
  const followGrants = () => {
    const access = options.workbench.access;
    const key = accessKey(access);
    const changed = key !== seenAccess;
    seenAccess = key;
    const current = database;
    if (current && changed) render();
    if (!current || refreshing || !online() || !(changed || disagrees(access, current))) return;
    refreshing = true;
    void current.refreshGrants().then(
      () => {
        refreshing = false;
      },
      (error: unknown) => {
        refreshing = false;
        page.notice = error instanceof Error && error.message ? error.message : '操作失败';
        render();
      }
    );
  };

  /**
   * 失去查看权、离开工作台或换了账号：关掉订单库（未推送的订单操作留在库里），页面写明已锁定。打开着的表单与处理备注里的输入不保留
   * （同工作台副本被移出时，ADMIN-US-233 AC#4）。
   */
  const lock = async () => {
    locked = true;
    host.querySelector<HTMLDialogElement>('dialog[data-testid="orders-form"]')?.close();
    page.note = null;
    page.selected = null;
    setDirty(false);
    const closing = close();
    render();
    await closing;
    follow();
  };

  /** 关掉订单簿与订单库：推送或拉取进行中时先等它落地，再关库、放开锁。 */
  const close = (): Promise<void> => {
    const closing = { book, database, release };
    toast.dismiss();
    clearList();
    clearEmails();
    book = null;
    database = null;
    scope = null;
    release = () => undefined;
    stopRender();
    closing.book?.dispose();
    closed = closed.then(async () => {
      await closing.book?.idle();
      // 关库失败对用户不可处置：下一次打开照常报出打不开的原因
      await closing.database?.close().catch(() => undefined);
      closing.release();
    });
    return closed;
  };

  const retryOpen = () => {
    failure = null;
    render();
    follow();
  };

  const open = async (target: SpaceScope) => {
    opening = true;
    await closed;
    if (disposed) return;
    const hold = holdOpen(locks, target);
    const opened = await (options.open ?? openOrderDatabase)(
      options.createOrderDatabase,
      target,
      session.databaseIdentityFor(target.userId),
      session
    ).catch((error: unknown) => {
      failure = error instanceof Error && error.message ? error.message : '订单库没有打开';
      return null;
    });
    opening = false;
    if (!opened || disposed || !sameScope(target, reachable())) {
      await opened?.close();
      hold();
      render();
      if (opened) follow();
      return;
    }
    database = opened;
    scope = target;
    release = hold;
    locked = false;
    seenAccess = accessKey(options.workbench.access);
    const auth = session.auth;
    book = new OrderBook({
      store: opened,
      send: options.send ?? orderCommandSender(auth!),
      userId: target.userId,
      workspace: { teamId: target.teamId, appId: target.appId },
      online,
      onOnline: listener => {
        session.addEventListener('change', listener);
        globalThis.addEventListener?.('online', listener);
        globalThis.addEventListener?.('offline', listener);
        return () => {
          session.removeEventListener('change', listener);
          globalThis.removeEventListener?.('online', listener);
          globalThis.removeEventListener?.('offline', listener);
        };
      },
      onUnpushed: count => recordOrderCopy(storage, target, count)
    });
    const current = book;
    let previous: number | undefined;
    stopRender = current.subscribe(() => {
      const { online, canEdit, summary, unpushed } = current.state;
      const pending = online && canEdit && !summary ? unpushed : 0;
      if (previous !== undefined && pending > previous)
        toast.success(tx('订单修改已保存到本机，推送后生效'), { id: 'orders-saved', duration: 3000 });
      if (previous && !pending) toast.dismiss('orders-saved');
      previous = pending;
      render();
    });
    try {
      await current.reload();
    } catch (error) {
      if (book !== current) return;
      failure = error instanceof Error && error.message ? error.message : '订单库没有打开';
      void close();
      render();
      return;
    }
    if (book !== current) return;
    if (online()) await opened.refreshPullable().catch(() => undefined);
    // 打开期间工作台或会话变了：照此刻的再判一次（锁定、重读授权）
    follow();
  };

  cleanups.push(options.workbench.subscribe(follow));
  session.addEventListener('change', follow);
  cleanups.push(() => session.removeEventListener('change', follow));
  if (options.subscribeLanguage) cleanups.push(options.subscribeLanguage(render));
  render();
  follow();

  return () => {
    disposed = true;
    for (const cleanup of cleanups.splice(0)) cleanup();
    setDirty(false);
    host.replaceChildren();
    void close();
  };
}

/** 持「工作台的库开着」的共享锁（与工作台副本同一把，`whenSpaceClosed()` 等它放开再删库）；没有 Web Locks 时不持。 */
function holdOpen(locks: SpaceLocks | undefined, scope: SpaceScope): () => void {
  if (!locks) return () => undefined;
  let release: () => void = () => undefined;
  const released = new Promise<void>(resolve => (release = resolve));
  void locks.request(openLockName(spaceKey(scope)), { mode: 'shared' }, () => released);
  return () => release();
}

const loadingNote = (): HTMLElement => {
  const node = element('p', '正在打开订单…', 'sr-only');
  node.setAttribute('role', 'status');
  node.dataset['testid'] = 'orders-loading';
  return node;
};

const failed = (reason: string): HTMLElement => {
  const node = alert(tx('订单没有打开：{v0}', { v0: tx(reason) }), 'error');
  node.dataset['testid'] = 'orders-open-failed';
  return node;
};

const lockedNote = (): HTMLElement => {
  const node = alert(
    '订单库已与工作台副本一起锁定：你现在不能查看这个工作台的订单。重新加入并联网验证之后解锁，未推送的订单操作仍保留在此设备',
    'warning'
  );
  node.dataset['testid'] = 'orders-locked';
  return node;
};

/** 表单里的一行订单项。 */
interface ItemRow {
  readonly id?: string;
  readonly name: HTMLInputElement;
  readonly unitPrice: HTMLInputElement;
  readonly quantity: HTMLInputElement;
  readonly node: HTMLElement;
}

const orderFields = Object.fromEntries(
  [AdminOrder, AdminOrderItem]
    .flatMap(entity => extractEntityFields(getEntityMetadata(entity)))
    .filter(config => config.displayName !== config.field)
    .map(config => [config.field, config])
);

let formSerial = 0;

/** 带标签的输入框。 */
function field(
  config: EntityFieldConfig,
  value: string,
  testid: string
): { wrapper: HTMLElement; control: HTMLInputElement } {
  const id = `orders-field-${++formSerial}`;
  const wrapper = element('div', '', 'flex flex-col gap-1 text-sm');
  const caption = element('label', config.displayName, 'font-medium');
  caption.htmlFor = id;
  const control = element('input', '', 'input input-sm w-full');
  control.id = id;
  control.type = config.type === 'string' ? 'text' : 'number';
  control.required = !!config.required;
  control.value = value;
  control.dataset['testid'] = testid;
  if (control.type === 'number') control.step = config.type === 'integer' ? '1' : 'any';
  if (config.format?.kind === 'number' && config.format.min !== undefined) control.min = String(config.format.min);
  wrapper.append(caption, control);
  return { wrapper, control };
}

/** 表单的内容：标题、初值，从被拒清单重新编辑时还有被拒的原因。 */
interface OrderFormContent {
  readonly title: string;
  /** 初值；新建时为 null */
  readonly draft: OrderDraft | null;
  /** 被拒的原因（已翻译）；不是从被拒清单打开时为 null */
  readonly rejected: string | null;
}

/**
 * 新建或修改订单的表单：订单号、金额与订单项（品名、单价、数量），本机先做格式校验（服务端照样裁决）。
 *
 * @param form - 标题、初值与被拒的原因
 * @param save - 保存：记下操作；抛错时表单保留输入并写明原因
 * @returns 还没打开的原生对话框
 */
function orderForm(form: OrderFormContent, save: (draft: OrderDraft) => Promise<void>): HTMLDialogElement {
  const dialog = element('dialog', '', 'modal');
  dialog.dataset['testid'] = 'orders-form';
  dialog.setAttribute('aria-labelledby', 'orders-form-title');
  const box = element('form', '', 'modal-box space-y-3');
  box.method = 'dialog';
  const heading = element('h2', form.title, 'text-lg font-semibold');
  heading.id = 'orders-form-title';
  const initial = form.draft;
  const number = field(orderFields.number, initial?.number ?? '', 'orders-form-number');
  const amount = field(orderFields.amount, initial ? String(initial.amount) : '0', 'orders-form-amount');
  const rows: ItemRow[] = [];
  const itemsBox = element('div', '', 'space-y-2');
  const error = element('p', '', 'flex items-start gap-1.5 text-sm', true);
  error.dataset['testid'] = 'orders-form-error';
  error.setAttribute('role', 'alert');
  // 格式错误同样保持正文颜色，语气只给装饰图标
  const showError = (message: string) => error.replaceChildren(toneIcon('error'), message);
  const addRow = (item?: { id?: string; name: string; unitPrice: number; quantity: number }) => {
    const node = element('fieldset', '', 'grid grid-cols-[1fr_6rem_5rem_auto] items-end gap-2');
    node.dataset['testid'] = 'orders-form-item';
    const name = field(orderFields.name, item?.name ?? '', 'orders-form-item-name');
    const unitPrice = field(orderFields.unitPrice, item ? String(item.unitPrice) : '', 'orders-form-item-price');
    const quantity = field(orderFields.quantity, item ? String(item.quantity) : '1', 'orders-form-item-quantity');
    const entry: ItemRow = {
      id: item?.id,
      name: name.control,
      unitPrice: unitPrice.control,
      quantity: quantity.control,
      node
    };
    const remove = button(
      '移除这一行',
      () => {
        rows.splice(rows.indexOf(entry), 1);
        node.remove();
      },
      false,
      { tone: 'ghost', icon: 'x', iconOnly: true, size: 'xs', testid: 'orders-form-item-remove' }
    );
    node.append(name.wrapper, unitPrice.wrapper, quantity.wrapper, remove);
    rows.push(entry);
    itemsBox.append(node);
  };
  for (const item of initial?.items ?? []) addRow(item);
  const add = button('添加订单项', () => addRow(), false, {
    tone: 'ghost',
    icon: 'plus',
    testid: 'orders-form-item-add'
  });
  const cancel = button('取消', () => dialog.close(), false, { tone: 'ghost', testid: 'orders-form-cancel' });
  const submit = button(
    '保存',
    async () => {
      const draft = readDraft(number.control, amount.control, rows);
      if (typeof draft === 'string') {
        showError(tx(draft));
        return;
      }
      try {
        await save(draft);
        dialog.close();
      } catch (problem) {
        showError(problem instanceof Error && problem.message ? tx(problem.message) : tx('操作失败'));
      }
    },
    false,
    { tone: 'primary', testid: 'orders-form-save' }
  );
  const actions = element('div', '', 'modal-action');
  actions.append(cancel, submit);
  // 被拒的原因：提示条（语气在边框、底色与图标上，文字保持正文颜色）
  const rejected = form.rejected ? [alert(element('p', form.rejected, 'break-words', true), 'warning')] : [];
  for (const note of rejected) note.dataset['testid'] = 'orders-form-rejected';
  box.append(
    heading,
    ...rejected,
    number.wrapper,
    amount.wrapper,
    element('h3', '订单项', 'font-medium'),
    itemsBox,
    add,
    error,
    actions
  );
  dialog.append(box);
  return dialog;
}

/** 读表单：格式不对时返回说明（词条键）。 */
function readDraft(number: HTMLInputElement, amount: HTMLInputElement, rows: readonly ItemRow[]): OrderDraft | string {
  const total = Number(amount.value);
  if (validateEntityFieldValue(orderFields.number, number.value.trim())) return '订单号不能为空';
  if (validateEntityFieldValue(orderFields.amount, amount.value)) return '金额不能为负';
  const items = rows.map(row => ({
    ...(row.id && { id: row.id }),
    name: row.name.value.trim(),
    unitPrice: Number(row.unitPrice.value),
    quantity: Number(row.quantity.value)
  }));
  const bad = rows.some(
    row =>
      validateEntityFieldValue(orderFields.name, row.name.value.trim()) ||
      validateEntityFieldValue(orderFields.unitPrice, row.unitPrice.value) ||
      validateEntityFieldValue(orderFields.quantity, row.quantity.value)
  );
  if (bad) return '每条订单项都要有品名、不小于 0 的单价与至少为 1 的整数数量';
  return { number: number.value.trim(), amount: total, items };
}
