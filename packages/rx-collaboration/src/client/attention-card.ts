/**
 * 需要处理的条目卡片（ADMIN-US-232）：数据驱动的一份原生 DOM，挂在「我的修改」页需要处理区块的挂载点上。
 *
 * @remarks
 * 卡片写明原因、所在分支、云端新版本的作者与时间（有的话）、动作与折叠的技术详情。动作不可用（离线时需要联网的动作，或同一条分支
 * 有结果不确定的请求）时按钮保留、可聚焦，用 `aria-disabled` 加 `aria-describedby` 读出原因，点击时再判一次，被拦下不执行。
 * 需要专门内容的条目（将丢失的清单、新分支名称）由动作打开各自的对话框，不在卡片里另画。
 */
import type { AttentionAction, AttentionItem } from './attention.js';
import { element, withUserContent } from './elements.js';
import { timeElement } from './format.js';
import { icon, type IconName } from './icons.js';
import { quotaContactNode } from './quota-refusal.js';
import { tx } from './translate.js';

/** 挂载卡片时交进来的判定与执行。 */
export interface AttentionCardOptions {
  /** 卡片元素标识的前缀（`aria-describedby` 关联用），同一页面里唯一 */
  readonly id: string;
  /** 此刻是否在线：离线时需要联网的动作停用并写明离线原因 */
  readonly online: () => boolean;
  /**
   * 某个动作此刻被拦下的原因（已翻译）；可用时为 null。离线原因由卡片自己判定，不经它；「本机副本需要修复」条目先读它、再判离线，
   * 其余条目离线优先
   */
  readonly blocked: (item: AttentionItem, action: AttentionAction) => string | null;
  /** 执行动作；`opener` 是被点的按钮（对话框关闭后焦点回到它） */
  readonly act: (item: AttentionItem, action: AttentionAction, opener: HTMLElement) => void;
}

/** 动作按钮的图标。 */
const actionIcons: Readonly<Record<string, IconName>> = {
  fork: 'git-fork',
  'discard-follow': 'undo-2',
  confirm: 'circle-check',
  retry: 'refresh-cw',
  resend: 'send',
  abandon: 'x',
  export: 'download',
  discard: 'undo-2',
  // 本机副本修复（ADMIN-US-236）：搬到新分支、重新载入（从云端重新下载主干）与继续修复（接着上次中断的地方做）
  'move-mirror': 'git-branch',
  reload: 'cloud-download',
  resume: 'history',
  // 已被接替的分支（ADMIN-US-256 AC#4）：把修改搬到更新后的分支
  'move-successor': 'git-merge',
  // 已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：逐项选择后搬到一条新分支
  'move-resolve': 'git-branch'
};

/**
 * 一个条目的卡片（`attention-item`，带 `data-kind`、`data-branch-id`，有子类时带 `data-subkind`）。
 *
 * @param item - 条目
 * @param options - 判定与执行
 * @returns 卡片元素（`li`）
 */
export function attentionCard(item: AttentionItem, options: AttentionCardOptions): HTMLElement {
  const node = element(
    'li',
    '',
    'flex flex-col gap-2 rounded-box border border-warning/60 bg-warning/5 px-3 py-2 text-sm'
  );
  node.dataset['testid'] = 'attention-item';
  node.dataset['kind'] = item.kind;
  node.dataset['id'] = item.id;
  if (item.branchId) node.dataset['branchId'] = item.branchId;
  if (item.subkind) node.dataset['subkind'] = item.subkind;
  if (item.scope) node.dataset['scope'] = item.scope;
  const head = element('div', '', 'flex items-start gap-2');
  head.append(icon('triangle-alert', 'mt-0.5 size-4 shrink-0 text-warning'));
  const lines = element('div', '', 'min-w-0 flex-1 space-y-0.5');
  const terms = Object.fromEntries(Object.entries(item.terms ?? {}).map(([key, term]) => [key, tx(term)]));
  lines.append(element('p', tx(item.reason, { ...item.values, ...terms }), 'font-medium', true));
  if (item.branchName !== null && item.branchId !== null) lines.append(branchLine(item.branchName));
  if (item.remote) lines.append(remoteLine(item.remote));
  if (item.contact) lines.append(quotaContactNode(item.contact));
  head.append(lines);
  node.append(head, actionsRow(item, options));
  if (item.details.length) node.append(detailsView(item));
  return node;
}

/** 「分支：〈名称〉」；名称是用户内容。 */
function branchLine(name: string): HTMLElement {
  const line = element('p', '', 'text-base-content/80');
  line.dataset['testid'] = 'attention-branch';
  line.append(withUserContent('分支：{v0}', { v0: name }, 'v0'));
  return line;
}

/** 云端新版本的作者与时间：作者是用户内容，时间悬停给出完整时刻。 */
function remoteLine(remote: NonNullable<AttentionItem['remote']>): HTMLElement {
  const line = element('p', '', 'text-base-content/80');
  line.dataset['testid'] = 'attention-remote';
  line.append(withUserContent('云端新版本：{v0}', { v0: remote.author }, 'v0'), document.createTextNode(' · '));
  line.append(timeElement(remote.at));
  return line;
}

/** 动作一行：按钮与（不可用时）读屏读出的原因。 */
function actionsRow(item: AttentionItem, options: AttentionCardOptions): HTMLElement {
  const row = element('div', '', 'flex flex-wrap items-center gap-2');
  item.actions.forEach((action, index) => row.append(...actionButton(item, action, index, options)));
  return row;
}

/**
 * 此刻挡住这个动作的原因：需要联网而离线时写离线，其余交给调用方判定。「本机副本需要修复」条目（ADMIN-US-236）先问调用方：它给的
 * 原因（本页不能移除副本、此浏览器不能保存修复进度、没有编辑权）联网之后照旧成立，离线时写「联网后可用」等于许了做不到的事。
 */
function reasonOf(item: AttentionItem, action: AttentionAction, options: AttentionCardOptions): string | null {
  if (item.kind === 'local-copy') return options.blocked(item, action) ?? offlineReason(action, options);
  return offlineReason(action, options) ?? options.blocked(item, action);
}

/** 需要联网而离线时的原因；不需要联网或在线时为 null。 */
function offlineReason(action: AttentionAction, options: AttentionCardOptions): string | null {
  return action.online && !options.online() ? tx('当前离线。联网后可用；离线时不会发出请求') : null;
}

function actionButton(
  item: AttentionItem,
  action: AttentionAction,
  index: number,
  options: AttentionCardOptions
): HTMLElement[] {
  // 第一条动作是主动作
  const tone = index === 0 ? 'btn-primary' : 'btn-ghost';
  const node = element('button', '', `btn btn-sm gap-1.5 font-medium ${tone}`);
  node.type = 'button';
  node.dataset['testid'] = 'attention-action';
  node.dataset['action'] = action.id;
  node.dataset['focusKey'] = `attention:${item.id}:${action.id}`;
  node.append(icon(actionIcons[action.id] ?? 'arrow-right', 'size-4'), document.createTextNode(tx(action.label)));
  node.addEventListener('click', () => {
    if (!reasonOf(item, action, options)) options.act(item, action, node);
  });
  const reason = reasonOf(item, action, options);
  if (!reason) return [node];
  const reasonId = `${options.id}-${item.id}-${action.id}-reason`.replace(/[^\w-]/g, '_');
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', reasonId);
  node.classList.add('btn-disabled', 'pointer-events-auto');
  node.title = reason;
  const described = element('span', reason, 'sr-only', true);
  described.id = reasonId;
  described.dataset['testid'] = 'attention-action-reason';
  return [node, described];
}

/** 技术详情：默认折叠，展开后逐行列出标签与原样的值；带折叠项与焦点的键，页面重绘时据此保持展开、留住焦点。 */
function detailsView(item: AttentionItem): HTMLElement {
  const details = element('details', '', 'text-xs text-base-content/70');
  details.dataset['testid'] = 'attention-details';
  details.dataset['disclosureKey'] = `attention-details:${item.id}`;
  const summary = element('summary', '技术详情', 'cursor-pointer select-none');
  summary.dataset['focusKey'] = `attention:${item.id}:details`;
  details.append(summary);
  const list = element('dl', '', 'mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5');
  for (const detail of item.details) {
    list.append(element('dt', detail.label), element('dd', detail.value, 'break-all font-mono', true));
  }
  details.append(list);
  return details;
}
