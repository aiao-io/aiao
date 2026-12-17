/**
 * 「退出工作台」的轻量入口（ADMIN-US-272）：账号菜单在首屏的轻量入口里，不能为了这一项去加载协作包其余部分。同步工作台内核接上控制器时
 * 在这里登记退出的流程（拦截、核对、确认框与接任，`leave-workbench.ts`），菜单项只调用它；菜单项本身（`workbench-leave`）也在这里，
 * 排在「我的角色」之下、「退出账号」之上，与退出账号分开写明。
 *
 * @remarks
 * 本页没有加载内核、或还没进入工作台时没有登记，菜单里不出现这一项。离线时入口保留、可聚焦但停用（`aria-disabled`），带
 * `data-disabled-reason="offline"` 并经 `aria-describedby` 读出需要联网，点它不发出任何请求、不留下待确认的请求（AC#8）。
 */
import { element } from './elements.js';
import { icon } from './icons.js';

/** 退出流程的上下文：账号菜单给出的应用内跳转（只剩本人时前往「邀请成员」）。 */
export interface LeaveContext {
  readonly navigate: (url: string) => void;
}

/**
 * 退出流程：被拦下（本页或其他标签页有未保存的输入、待确认的请求核对不出结果、读不到名下的工作）时交回写明原因的一句（已翻译），
 * 账号菜单把它显示在菜单里；打开了确认框（或只剩本人时的说明）时交回 null。
 */
export type WorkbenchLeaver = (context: LeaveContext) => Promise<string | null>;

let current: WorkbenchLeaver | undefined;
const listeners = new Set<() => void>();

/**
 * 登记退出流程（同步工作台内核接上控制器时）。
 *
 * @param leaver - 退出流程
 * @returns 撤销登记（只撤自己登记的那一个）
 */
export function registerWorkbenchLeaver(leaver: WorkbenchLeaver): () => void {
  current = leaver;
  for (const listener of [...listeners]) listener();
  return () => {
    if (current !== leaver) return;
    current = undefined;
    for (const listener of [...listeners]) listener();
  };
}

/**
 * 当前登记的退出流程；本页没有开着工作台时为 undefined。
 *
 * @returns 退出流程
 */
export function workbenchLeaver(): WorkbenchLeaver | undefined {
  return current;
}

/**
 * 订阅登记的变化（账号菜单早于内核挂载：内核登记之后菜单重绘出这一项）。
 *
 * @param listener - 登记或撤销时调用
 * @returns 取消订阅
 */
export function subscribeWorkbenchLeaver(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 联网状态变了（同步工作台内核收到浏览器的 `online` / `offline` 时）：通知订阅者重绘，账号菜单里的「退出工作台」离线时停用、
 * 恢复联网后不刷新即可用（AC#8）。
 */
export function notifyWorkbenchLeaver(): void {
  for (const listener of [...listeners]) listener();
}

/** 停用原因的标识计数（同一页可能有几个账号菜单的实例先后重绘）。 */
let reasons = 0;

/**
 * 账号菜单里的「退出工作台」一项（`workbench-leave`）。
 *
 * @param online - 此刻是否联网；离线时保留、可聚焦但停用，读出需要联网
 * @param leave - 点它（联网时）
 * @returns 菜单的一行
 */
export function leaveWorkbenchItem(online: boolean, leave: () => void): HTMLLIElement {
  const item = element('li');
  const node = element('button', '');
  node.type = 'button';
  node.dataset['testid'] = 'workbench-leave';
  node.append(icon('log-out'), element('span', '退出工作台'));
  node.addEventListener('click', () => {
    if (node.getAttribute('aria-disabled') !== 'true') leave();
  });
  item.append(node);
  if (online) return item;
  const reason = element('span', '需要联网才能退出工作台', 'px-4 pb-1 text-xs text-base-content/70');
  reason.id = `workbench-leave-reason-${++reasons}`;
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', reason.id);
  node.dataset['disabledReason'] = 'offline';
  node.classList.add('menu-disabled', 'pointer-events-auto');
  item.append(reason);
  return item;
}
