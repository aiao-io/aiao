/**
 * 长期未推送提醒（ADMIN-US-234 AC#8）：工作台有修改保存后超过阈值天数（缺省 7 天）还没推送时，打开应用时页面顶部提示一次（可去推送、
 * 导出或稍后），「我的修改」页常驻这条提醒，状态标识的读屏描述带上同一句（状态文字不变，ADMIN-US-232 的优先级表）。
 *
 * @remarks
 * 提醒只读本机记录，不联网：每条分支记着未推送记录数与「最早一项未推送修改的保存时间」（内核在 ↑N 从 0 变为正数时记下、归零时清除）。
 * 阈值放在三端各自的 `app.config.json`（`staleUnpushedDays`），由账号菜单在首屏登记到这里（{@link configureStaleDays}），终端用户不能改。
 * 「稍后」按账号记下本机日期：同一本机日期内再打开应用不再弹出，次日再次弹出。
 */
import { button, element } from './elements.js';
import { TaskLedger, type LedgerStorage } from './task-ledger.js';
import { tx } from './translate.js';
import { unpushedExportButton } from './unpushed-exporter.js';

/** 缺省阈值（天）。 */
export const defaultStaleDays = 7;
const dayMs = 86_400_000;
let threshold = defaultStaleDays;

/**
 * 登记阈值（账号菜单按应用配置调用）。
 *
 * @param days - 天数；不给时用缺省 7 天
 */
export function configureStaleDays(days: number | undefined): void {
  threshold = days ?? defaultStaleDays;
}

/** 超过阈值还没推送的修改。 */
export interface StaleUnpushed {
  /** 超过阈值的那些分支的未推送记录数之和 */
  readonly count: number;
  /** 其中最早一项已停留的天数 */
  readonly days: number;
  /** 最早那条分支（「去推送」切到它） */
  readonly taskId: string;
}

/**
 * 当前账号超过阈值还没推送的修改；没有时为 null。
 *
 * @param storage - 本机记录所在的存储
 * @param userId - 当前账号
 * @param now - 此刻
 * @param days - 阈值（天）；缺省是登记的那个
 * @returns 项数、停留天数与最早的那条分支
 */
export function staleUnpushed(
  storage: LedgerStorage,
  userId: string,
  now: number,
  days = threshold
): StaleUnpushed | null {
  const stale = new TaskLedger(storage)
    .list(userId)
    .filter(
      entry => entry.unpushed > 0 && entry.unpushedSince !== undefined && now - entry.unpushedSince >= days * dayMs
    )
    .sort((a, b) => a.unpushedSince! - b.unpushedSince!);
  const oldest = stale[0];
  if (!oldest) return null;
  return {
    count: stale.reduce((sum, entry) => sum + entry.unpushed, 0),
    days: Math.floor((now - oldest.unpushedSince!) / dayMs),
    taskId: oldest.context.taskId
  };
}

/**
 * 提醒的那一句（已翻译）。
 *
 * @param stale - 超过阈值的修改
 * @returns 写明项数与已停留的天数
 */
export function staleText(stale: StaleUnpushed): string {
  return tx('有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备', { v0: stale.count, v1: stale.days });
}

/** 本机日期（YYYY-MM-DD）。 */
const localDate = (at: number) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const laterKey = (userId: string) => `admin-collaboration-stale-later:${userId}`;

/**
 * 今天（本机日期）是否已选过「稍后」。
 *
 * @param storage - 本机存储
 * @param userId - 当前账号
 * @param now - 此刻
 * @returns 已选过时为 true
 */
export function snoozedToday(storage: Pick<Storage, 'getItem'>, userId: string, now: number): boolean {
  return storage.getItem(laterKey(userId)) === localDate(now);
}

/**
 * 记下今天选了「稍后」。
 *
 * @param storage - 本机存储
 * @param userId - 当前账号
 * @param now - 此刻
 */
export function snooze(storage: Pick<Storage, 'setItem'>, userId: string, now: number): void {
  storage.setItem(laterKey(userId), localDate(now));
}

/** 提醒上的动作。 */
export interface StaleActions {
  /** 去推送（打开应用时的提醒条才有；「我的修改」页本身就有推送） */
  readonly push?: () => void;
  /** 稍后（打开应用时的提醒条才有） */
  readonly later?: () => void;
  /** 导出失败时交回原因 */
  readonly failed: (message: string) => void;
}

/**
 * 提醒（`stale-reminder`）：写明项数与停留天数，动作是去推送、导出与稍后（导出沿用 `unpushed-export`）。
 *
 * @param stale - 超过阈值的修改
 * @param actions - 动作
 * @returns 提醒元素
 */
export function staleReminder(stale: StaleUnpushed, actions: StaleActions): HTMLElement {
  const node = element(
    'div',
    '',
    'flex flex-wrap items-center gap-2 rounded-box border border-warning/40 bg-warning/10 px-3 py-2 text-sm'
  );
  node.dataset['testid'] = 'stale-reminder';
  node.dataset['unpushed'] = String(stale.count);
  node.dataset['days'] = String(stale.days);
  node.setAttribute('role', 'status');
  node.append(element('span', staleText(stale), 'min-w-0 flex-1', true));
  if (actions.push)
    node.append(
      button('去推送', actions.push, false, { tone: 'primary', icon: 'cloud-upload', testid: 'stale-reminder-push' })
    );
  node.append(unpushedExportButton(actions.failed));
  if (actions.later)
    node.append(button('稍后', actions.later, false, { tone: 'ghost', testid: 'stale-reminder-later' }));
  return node;
}
