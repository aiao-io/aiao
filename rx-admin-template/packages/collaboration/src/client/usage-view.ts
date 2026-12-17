/**
 * 「用量与配额」页（ADMIN-US-248 AC#4，设置组第五项 `/usage`，只对持有 manage 的成员显示）：主干版本数与存储各自的用量、配额与百分比，
 * 达到 80% 的一项用文字标明「接近上限」，写明配额由部署方设置、需要提高时联系部署方；主干版本数超过首次载入提示阈值时写明新设备首次进入
 * 需要下载全部历史。页面只读，数据取团队页里的工作区用量与配额覆盖值（只读投影，随元数据自动刷新）与命令入口公开配置里的部署级默认值；
 * 离线时显示上次读到的值与时间，不发请求。
 */
import type { QuotaLimits, QuotaSettings, WorkspaceUsage } from '../model.js';
import { element, section } from './elements.js';
import { dateTime } from './format.js';
import { tx } from './translate.js';

/** 接近上限的比例（同服务端 `server/quota.ts` 的 `nearLimitRatio`）。 */
const nearLimit = 0.8;

/** 用量区的一项：主干版本数或存储。 */
export interface UsageItem {
  readonly item: 'versions' | 'storage';
  readonly used: number;
  readonly quota: number;
  /** 百分比（向下取整，可以超过 100：合并不判定配额） */
  readonly percent: number;
  readonly nearLimit: boolean;
}

/**
 * 用量区的两项（纯函数）。
 *
 * @param usage - 工作台的用量
 * @param limits - 生效的配额
 * @returns 主干版本数与存储两项
 */
export function usageItems(usage: WorkspaceUsage, limits: Pick<QuotaLimits, 'versions' | 'storage'>): UsageItem[] {
  return (['versions', 'storage'] as const).map(item => ({
    item,
    used: usage[item],
    quota: limits[item],
    percent: Math.floor((usage[item] * 100) / limits[item]),
    nearLimit: usage[item] >= limits[item] * nearLimit
  }));
}

/** 字节数的写法：B、KiB、MiB、GiB，保留一位小数。 */
export function byteText(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const step = Math.min(units.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)));
  const value = bytes / 1024 ** step;
  return `${step === 0 ? String(value) : value.toFixed(1)} ${units[step]}`;
}

/** 渲染用量区要的数据：用量、生效的配额、首次载入提示阈值、上次读到的时间与是否在线。 */
export interface UsageInput {
  readonly usage: WorkspaceUsage;
  readonly limits: Pick<QuotaLimits, 'versions' | 'storage'>;
  readonly settings: Pick<QuotaSettings, 'historyHint'>;
  readonly readAt: number;
  readonly online: boolean;
}

/** 一项的文字：用量、配额与百分比，数字带单位。 */
function itemText(item: UsageItem): string {
  if (item.item === 'versions')
    return tx('主干版本数：{v0} / {v1} 个版本（{v2}%）', { v0: item.used, v1: item.quota, v2: item.percent });
  return tx('存储：{v0} / {v1}（{v2}%）', { v0: byteText(item.used), v1: byteText(item.quota), v2: item.percent });
}

/**
 * 「用量与配额」页。还没有读到用量（团队页或公开配置没读到）时写明正在读取。
 *
 * @param input - 用量与配额；还没读到时为 null
 * @returns 页面
 */
export function usagePage(input: UsageInput | null): HTMLElement {
  const page = element('div', '', 'flex flex-col gap-4');
  page.dataset['testid'] = 'usage-page';
  const node = section('用量与配额', {
    icon: 'database',
    description: '配额由部署方设置；需要提高时联系部署方'
  });
  node.dataset['testid'] = 'settings-usage';
  page.append(node);
  if (input === null) {
    node.append(element('p', '正在读取用量…', 'text-sm text-base-content/70'));
    return page;
  }
  const list = element('ul', '', 'space-y-2 text-sm');
  for (const item of usageItems(input.usage, input.limits)) {
    const row = element('li', '', 'flex flex-wrap items-center gap-2');
    row.dataset['testid'] = 'settings-usage-item';
    row.dataset['item'] = item.item;
    row.dataset['nearLimit'] = String(item.nearLimit);
    row.append(element('span', itemText(item), 'break-words', true));
    if (item.nearLimit) row.append(element('span', '接近上限', 'badge badge-warning badge-sm'));
    list.append(row);
  }
  node.append(list);
  if (input.usage.versions > input.settings.historyHint) {
    const hint = element(
      'p',
      tx('主干已有 {v0} 个版本：新设备首次进入需要下载全部历史', { v0: input.usage.versions }),
      'text-xs text-base-content/70',
      true
    );
    hint.dataset['testid'] = 'settings-usage-history-hint';
    node.append(hint);
  }
  const read = element(
    'p',
    input.online ?
      tx('上次读取：{v0}', { v0: dateTime(input.readAt) })
    : tx('当前离线，显示的是上次读到的值（{v0}）', { v0: dateTime(input.readAt) }),
    'text-xs text-base-content/70',
    true
  );
  read.dataset['testid'] = 'settings-usage-read-at';
  node.append(read);
  return page;
}
