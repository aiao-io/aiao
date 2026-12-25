/**
 * 推拉记录（最近活动，ADMIN-US-231）的列表：本机最近 20 轮推送、拉取与检查更新，最新的在前，只读。
 *
 * @remarks
 * 入口在底部状态栏的同步状态里（`sync-status.ts` 的「推拉记录」，2026-12-11 用户拍板：它不是版本历史，从「我的修改」页的历史页签移出）。
 * 数据是同步工作台内核记下的 {@link SyncActivity}，只在本机，换设备或清理本机数据后没有。
 */
import type { SyncActivity } from './activity-log.js';
import { badge, element, withUserContent } from './elements.js';
import { dateTime } from './format.js';
import { tx } from './translate.js';

/** 最近活动的方向。 */
const directions: Readonly<Record<SyncActivity['command'], string>> = {
  push: '推送',
  pull: '拉取',
  check: '检查更新'
};

/**
 * 最近活动的列表区块（`my-changes-activity`）：没有记录时写明还没有。
 *
 * @param entries - 内核记下的轮次，最新的在前
 * @returns 区块元素
 */
export function activityView(entries: readonly SyncActivity[]): HTMLElement {
  const node = element('section', '', 'flex min-w-0 flex-col gap-2');
  node.dataset['testid'] = 'my-changes-activity';
  if (!entries.length) {
    node.append(element('p', '还没有推送、拉取或检查更新的记录', 'text-xs text-base-content/70'));
    return node;
  }
  const list = element('ol', '', 'flex flex-col gap-1');
  list.append(...entries.map(activityRow));
  node.append(list);
  return node;
}

/** 一轮：日期与时间、方向、数量与单位（推送按记录条数、拉取与检查按版本个数）、所在分支与结果；失败写明原因。 */
function activityRow(entry: SyncActivity): HTMLElement {
  const item = element(
    'li',
    '',
    'flex min-w-0 flex-col gap-0.5 rounded-field border border-base-300 px-2 py-1.5 text-xs'
  );
  item.dataset['testid'] = 'my-changes-activity-row';
  item.dataset['command'] = entry.command;
  item.dataset['kind'] = entry.kind;
  const line = element('p', '', 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1');
  const time = document.createElement('time');
  time.dateTime = new Date(entry.at).toISOString();
  time.textContent = dateTime(entry.at);
  line.append(time, element('span', directions[entry.command], 'font-medium'));
  if (entry.count !== null) line.append(element('span', countText(entry.command, entry.count), '', true));
  line.append(
    entry.branch ? withUserContent('分支：{v0}', { v0: entry.branch }, 'v0') : element('span', '主干'),
    badge(entry.kind === 'success' ? '成功' : '失败', entry.kind === 'success' ? 'success' : 'error')
  );
  item.append(line);
  if (entry.kind === 'failure') item.append(element('p', entry.message, 'break-words text-error', true));
  return item;
}

function countText(command: SyncActivity['command'], count: number): string {
  return command === 'push' ? tx('{v0} 条记录', { v0: count }) : tx('{v0} 个版本', { v0: count });
}
