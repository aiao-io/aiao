import type { Presence } from '../model.js';
import type { CollaborationController } from './controller.js';
import { avatar, dropdown, element, replaceChanged } from './elements.js';
import { personName } from './format.js';
import { steadyPaint } from './press-hold.js';
import type { MobileSignal } from './sync-group.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 顶栏上至多显示的头像数（ADMIN-US-265）：其余合成「+N」，人数照常写全数。 */
export const presenceAvatarLimit = 5;

/** 顶栏在线成员的挂载选项。 */
export interface PresenceOptions {
  readonly controller: CollaborationController;
  readonly mobile?: MobileSignal;
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/**
 * 在同步按钮右侧挂载在线成员，随实时频道与外壳变化更新。
 *
 * @param host - 顶栏容器
 * @param options - 控制器、移动端判定与翻译
 * @returns 卸载函数
 */
export function mountPresence(host: HTMLElement, options: PresenceOptions): () => void {
  const { controller, mobile, translate, subscribeLanguage } = options;
  const doc = host.ownerDocument;
  let menu: HTMLDetailsElement | undefined;
  const draw = () => {
    useTranslation(translate);
    const focused = menu?.querySelector('summary') === doc.activeElement;
    const next = controller.snapshot ? presenceMenu(controller, { compact: mobile?.value }) : undefined;
    if (next && menu?.open) next.open = true;
    if (!replaceChanged(host, next ? [next] : [])) return;
    menu = next;
    if (focused) menu?.querySelector('summary')?.focus();
  };
  const outside = (event: Event) => {
    if (menu?.open && !host.contains(event.target as Node | null)) menu.open = false;
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !menu?.open) return;
    menu.open = false;
    menu.querySelector('summary')?.focus();
  };
  const paint = steadyPaint(draw, host);
  controller.addEventListener('change', paint.follow);
  doc.addEventListener('click', outside);
  host.addEventListener('keydown', escape);
  const unsubscribeMobile = mobile?.subscribe(paint.follow);
  const unsubscribeLanguage = subscribeLanguage?.(paint.follow);
  paint.now();
  return () => {
    paint.dispose();
    controller.removeEventListener('change', paint.follow);
    doc.removeEventListener('click', outside);
    host.removeEventListener('keydown', escape);
    unsubscribeMobile?.();
    unsubscribeLanguage?.();
    host.replaceChildren();
  };
}

/** 一个会话上报的位置有多具体：变更请求或记录 > 所在分支 > 只是在线。同一成员开了多个页面时取最具体的那个。 */
const detail = (session: Presence): number =>
  session.prId || session.recordId ? 2
  : session.branchId ? 1
  : 0;

/**
 * 在线成员，每人一项（ADMIN-US-265 AC#5）：同一成员开了多个页面只计一次，取位置最具体的那个会话；我自己排第一，其余按显示名称排序。
 *
 * @param sessions - 频道上可见的在线会话
 * @param name - 成员标识 → 显示名称
 * @param selfId - 当前用户；没有登录时为 null
 * @returns 每名成员一个会话
 */
export function onlineMembers(
  sessions: readonly Presence[],
  name: (userId: string) => string,
  selfId: string | null
): Presence[] {
  const people = new Map<string, Presence>();
  for (const session of sessions) {
    const known = people.get(session.userId);
    if (!known || detail(session) > detail(known)) people.set(session.userId, session);
  }
  return [...people.values()].sort((a, b) => {
    if (a.userId === selfId) return -1;
    if (b.userId === selfId) return 1;
    return name(a.userId).localeCompare(name(b.userId));
  });
}

/**
 * 在线成员的位置（ADMIN-US-254 AC#2 的显示顺序）：正在查看的变更请求（写标题）、正在查看的记录、所在分支（写分支名，读不到名称的不显示）、
 * 只是在线，取第一条。
 *
 * @returns 位置的一句话，以及显示出分支时的分支标识
 */
function location(controller: CollaborationController, person: Presence): { text: string; branchId: string | null } {
  const data = controller.snapshot!;
  if (person.prId) {
    const pr = data.prs.find(item => item.id === person.prId);
    return { text: tx('正在查看变更请求：{v0}', { v0: pr?.title ?? person.prId }), branchId: null };
  }
  if (person.recordId) return { text: tx('正在查看记录：{v0}', { v0: person.recordId }), branchId: null };
  const branch = person.branchId ? data.tasks.find(task => task.id === person.branchId) : undefined;
  if (branch) return { text: tx('在分支「{v0}」上', { v0: branch.name }), branchId: branch.id };
  return { text: tx('在线'), branchId: null };
}

/**
 * 顶栏的在线成员（ADMIN-US-265 AC#5）：叠放的头像（至多 {@link presenceAvatarLimit} 个，其余合成「+N」）与
 * 全数的人数；展开后列出全部在线成员与各自的位置，我自己排第一并带文字标记，名单超过面板高度时在面板内滚动。实时连接不在已订阅状态时
 * 名单不可用时写明离线原因（AC#7）。位置由成员自报，只作协作提示（ADMIN-US-215 AC#5）。外壳移动端判定下，
 * 顶栏只写人数（`data-compact`），展开的名单照常。
 *
 * @param controller - 控制器（读团队页快照、当前用户与频道状态）
 * @param options - `compact`：外壳的移动端判定（`workbenchShell.isMobile`），缺省为否
 * @returns 下拉元素
 */
export function presenceMenu(
  controller: CollaborationController,
  options: { readonly compact?: boolean } = {}
): HTMLDetailsElement {
  const data = controller.snapshot!;
  const nameOf = (id: string) => personName(data.members, id, controller.user);
  const { details, summary, panel } = dropdown(
    'btn btn-ghost btn-sm gap-2 text-sm font-medium',
    'div',
    'z-40 w-80 max-w-[calc(100vw-1rem)] space-y-2 rounded-box border border-base-300 bg-base-100 p-3 shadow-lg max-sm:fixed max-sm:end-2 max-sm:top-[var(--admin-header-height)]',
    'end'
  );
  details.dataset['disclosureKey'] = 'presence';
  panel.setAttribute('data-testid', 'presence');
  panel.append(element('p', '在线成员', 'px-1 text-xs font-semibold text-base-content/70'));
  if (!controller.online || !controller.feedLive) {
    details.dataset['state'] = 'offline';
    const unavailable = element(
      'span',
      '离线时无法显示在线成员',
      'text-base-content/70 max-sm:max-w-32 max-sm:truncate'
    );
    unavailable.title = unavailable.textContent ?? '';
    summary.append(unavailable);
    panel.append(element('p', '离线时无法显示在线成员', 'px-1 text-sm text-base-content/70'));
    return details;
  }
  const people = onlineMembers(data.presence, nameOf, controller.user?.id ?? null);
  details.dataset['count'] = String(people.length);
  const label = element('span', tx('{v0} 人在线', { v0: people.length }), '', true);
  if (options.compact) {
    details.dataset['compact'] = 'true';
    summary.append(label);
  } else summary.append(avatarStack(people, nameOf), label);
  const list = element('ul', '', 'max-h-80 space-y-1 overflow-y-auto');
  for (const person of people) list.append(memberRow(controller, person, nameOf));
  if (!people.length) list.append(element('li', '暂无成员在线', 'px-1 text-sm text-base-content/70'));
  panel.append(list);
  return details;
}

/** 叠放的头像：至多 {@link presenceAvatarLimit} 个，其余合成「+N」（`presence-more`）。 */
function avatarStack(people: readonly Presence[], nameOf: (id: string) => string): HTMLElement {
  const stack = element('span', '', 'flex -space-x-1.5');
  people.slice(0, presenceAvatarLimit).forEach(person => stack.append(avatar(nameOf(person.userId), 'xs')));
  const more = people.length - presenceAvatarLimit;
  if (more > 0) {
    const extra = element('span', `+${more}`, 'ms-2.5 text-xs text-base-content/70', true);
    extra.dataset['testid'] = 'presence-more';
    stack.append(extra);
  }
  return stack;
}

/** 名单里的一行：头像、名称（我自己带文字标记）与位置；显示出所在分支时带 `data-branch-id`（ADMIN-US-254 的 testid 约定）。 */
function memberRow(controller: CollaborationController, person: Presence, nameOf: (id: string) => string): HTMLElement {
  const item = element('li', '', 'flex items-center gap-2 rounded-field px-1 py-1');
  item.dataset['userId'] = person.userId;
  const where = location(controller, person);
  if (where.branchId) item.dataset['branchId'] = where.branchId;
  const text = element('div', '', 'min-w-0 text-sm');
  const name = element('p', nameOf(person.userId), 'truncate font-medium', true);
  if (person.userId === controller.user?.id) name.append(document.createTextNode(tx('（你）')));
  text.append(name, element('p', where.text, 'truncate text-xs text-base-content/70', true));
  item.append(avatar(nameOf(person.userId), 'sm'), text);
  return item;
}
