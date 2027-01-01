/**
 * 分支页一行里的各个单元格（ADMIN-US-253，照 GitHub 的 branches 页）：名称胶囊、状态徽标、更新时间、落后与领先的双向细条、变更请求的状态
 * 与「新建变更请求」入口（D-33）。都是纯 DOM 构造，不读数据来源；testid 与读屏文字沿用原来的分支页（`branch-row-*`）。
 *
 * @remarks
 * 版式用容器查询（`@min-[57rem]`）而不是视口断点：分支页在应用侧栏右边、大屏时自己左边还有一栏页签，量的是分区内容那一栏的宽度。那一栏够宽时
 * 每个分区是一张网格表（列：分支、更新、落后与领先、变更请求、行内动作），窄时每行折成卡片——名称一行、数字一行、动作一行。没有内容的列在宽屏里
 * 留一个空位保持对齐，窄屏里不占位。
 * 变更请求一列的宽度按「新建变更请求」中英文按钮的实际宽度留（英文 New change request 比中文宽），放不下状态链接加按钮时折行，不撑出横向滚动。
 */
import {
  aheadLabel,
  behindLabel,
  countText,
  divergenceWidth,
  type BranchRow,
  type BranchRowState
} from './branch-list.js';
import { avatar, button, dangerIconClass, element, userElement } from './elements.js';
import { dateTime, timeElement } from './format.js';
import { icon, type IconName } from './icons.js';
import type { NewRequestEntry } from './new-request.js';
import { tx } from './translate.js';

/** 状态词（颜色只作辅助，状态一律写出来）。 */
export const branchStateLabels: Readonly<Record<BranchRowState, string>> = {
  local: '仅在此设备',
  pushed: '已推送',
  'in-review': '审核中',
  merged: '已合并',
  succeeded: '已被接替',
  archived: '已归档'
};

/** 状态词前的小圆点（装饰，含义由旁边的状态词给出）：已合并是 GitHub 的合并紫。 */
const stateDots: Readonly<Record<BranchRowState, string>> = {
  local: 'bg-base-content/40',
  pushed: 'bg-info',
  'in-review': 'bg-warning',
  merged: 'bg-[#8957e5]',
  succeeded: 'bg-base-content/40',
  archived: 'bg-base-content/40'
};

/** 变更请求状态的说法、图标与颜色：打开绿、已合并紫、关闭红、未送审灰（同 GitHub 的拉取请求）。 */
const requestLooks: Readonly<
  Record<'draft' | 'review' | 'closed' | 'merged', { label: string; icon: IconName; color: string }>
> = {
  draft: { label: '未送审', icon: 'git-pull-request-draft', color: 'text-base-content/60' },
  review: { label: '审核中', icon: 'git-pull-request', color: 'text-success' },
  closed: { label: '已撤回', icon: 'git-pull-request-closed', color: 'text-error' },
  merged: { label: '已合并', icon: 'git-merge', color: 'text-[#8957e5]' }
};

/**
 * 宽屏时每个分区表头与每一行共用的列：分支、更新、落后与领先、变更请求、行内动作。变更请求一列 9.5rem：「新建变更请求」按钮中文约 104 像素、
 * 英文 New change request 约 148 像素（量过），留出余量；放不下状态链接加按钮时折行。分支一列至少 9rem：放得下英文的状态徽标 Only on this device
 * 与分区标题 Team branches 加数量（约 142 像素，中文更短）。后四列、列间距与内边距共 47.5rem，加上它是 56.5rem，连边框落在 57rem 以内：
 * 给某一列加宽时，本文件与 `branches-view.ts` 里的 `@min-[57rem]` 要一起放大。
 */
export const tableColumns =
  '@min-[57rem]:grid @min-[57rem]:grid-cols-[minmax(9rem,1fr)_7rem_15.5rem_9.5rem_10.5rem] @min-[57rem]:gap-x-3';

/** 宽屏里留空位、窄屏里不占位的列（这一行没有这项内容时）。 */
const emptyColumn = 'hidden @min-[57rem]:block';

/** 名称胶囊的样式：主色的浅底、正文色、等宽字体（GitHub 的分支名）。主干一行的名称沿用它。 */
export const pillClass =
  'group/pill inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 ps-2.5 pe-1.5 font-mono text-xs text-base-content';

/**
 * 小号圆形头像：首字母与配色取自 `avatar()`，只改尺寸，用在行里。
 *
 * @param name - 人名（邮箱）
 * @param size - `sm` 用在说明行（16 像素），`md` 用在更新列（20 像素）
 * @returns 对辅助技术隐藏的头像
 */
export function smallAvatar(name: string, size: 'sm' | 'md'): HTMLElement {
  const node = avatar(name, 'xs');
  node.classList.remove('size-6', 'text-[0.65rem]');
  node.classList.add(...(size === 'sm' ? ['size-4', 'text-[0.5rem]'] : ['size-5', 'text-[0.6rem]']));
  return node;
}

/**
 * 一个计数：页面上的短写（对读屏隐藏）与读屏读的带单位的完整说法（视觉隐藏）；没有完整说法时只有短写。
 *
 * @param testid - 测试标识
 * @param text - 页面上的短写（文字，或现成的节点）
 * @param label - 读屏读的完整说法；空串表示没有
 * @param className - 样式
 * @returns 行内元素
 */
export function fact(testid: string, text: string | HTMLElement, label: string, className = 'text-sm'): HTMLElement {
  const node = element('span', '', `whitespace-nowrap ${className}`);
  node.dataset['testid'] = testid;
  const short = typeof text === 'string' ? element('span', text, '', true) : text;
  if (!label) {
    node.append(short);
    return node;
  }
  short.setAttribute('aria-hidden', 'true');
  node.append(short, element('span', label, 'sr-only', true));
  return node;
}

/**
 * 状态徽标（`branch-row-state`）：状态词，前面一个按状态着色的小圆点。
 *
 * @param state - 行的状态
 * @returns 徽标
 */
export function stateBadge(state: BranchRowState): HTMLElement {
  const node = element('span', '', 'badge badge-sm badge-ghost gap-1.5 whitespace-nowrap');
  node.dataset['testid'] = 'branch-row-state';
  const dot = element('span', '', `size-2 shrink-0 rounded-full ${stateDots[state]}`);
  dot.setAttribute('aria-hidden', 'true');
  node.append(dot, document.createTextNode(tx(branchStateLabels[state])));
  return node;
}

/**
 * 未推送徽标（`branch-row-unpushed`）：页面上写「未推送 N」，读屏读「未推送 N 条记录」。
 *
 * @param count - 此设备上未推送的项数
 * @returns 徽标
 */
export function unpushedBadge(count: number): HTMLElement {
  return fact(
    'branch-row-unpushed',
    tx('未推送 {v0}', { v0: count }),
    tx('未推送 {v0} 条记录', { v0: count }),
    'badge badge-sm border-warning/60 bg-warning/10 text-base-content'
  );
}

/**
 * 分支名胶囊（GitHub 的分支名）：名称是用户内容，悬停或键盘聚焦时右边出现复制名称的小图标。
 *
 * @param name - 分支名称（用户内容）
 * @param focusKey - 复制按钮的焦点标识（重绘之后据它把焦点还回来）
 * @returns 胶囊
 */
export function namePill(name: string, focusKey: string): HTMLElement {
  const pill = element('span', '', pillClass);
  const label = userElement('span', name, 'truncate');
  // 名称太长被截断时，悬停可以读到全名
  label.title = name;
  pill.append(label, copyButton(name, label, focusKey));
  return pill;
}

/** 复制名称的小按钮：成功时图标换成对勾、一会儿之后还原；浏览器不允许时选中名称，请用户手动复制。 */
function copyButton(name: string, label: HTMLElement, focusKey: string): HTMLButtonElement {
  const control = element(
    'button',
    '',
    'grid size-4 shrink-0 place-items-center rounded-full opacity-0 transition-opacity hover:bg-primary/20 focus-visible:opacity-100 group-hover/pill:opacity-100 pointer-coarse:opacity-100'
  );
  control.type = 'button';
  control.dataset['testid'] = 'branch-row-copy';
  control.dataset['focusKey'] = focusKey;
  const show = (text: string, glyph: IconName) => {
    control.title = text;
    control.setAttribute('aria-label', text);
    control.replaceChildren(icon(glyph, 'size-3'));
  };
  show(tx('复制分支名称'), 'copy');
  control.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(name);
      show(tx('已复制到剪贴板'), 'check');
      setTimeout(() => show(tx('复制分支名称'), 'copy'), 1500);
    } catch {
      document.getSelection()?.selectAllChildren(label);
      show(tx('浏览器不允许直接复制，已选中文字，请手动复制'), 'copy');
    }
  });
  return control;
}

/**
 * 「更新」一列（`branch-row-pushed-at`）：推送者的小头像加相对时间，悬停显示完整时刻，读屏读「最近推送 〈完整时刻〉」。没有推送过时留空位。
 *
 * @param pushedAt - 最近推送的时间（ISO 8601）；没有时为 null
 * @param person - 推送者（分支所有者）的名字，头像取它的首字母
 * @returns 单元格
 */
export function updatedCell(pushedAt: string | null, person: string): HTMLElement {
  if (!pushedAt) return element('div', '', emptyColumn);
  const cell = element('div', '', 'flex min-w-0 items-center gap-1.5');
  const time = timeElement(pushedAt);
  cell.append(
    smallAvatar(person, 'md'),
    fact('branch-row-pushed-at', time, tx('最近推送 {v0}', { v0: dateTime(pushedAt) }), 'text-xs text-base-content/80')
  );
  return cell;
}

/** 一边的细条：贴着中间的竖线，落后向左长、领先向右长；没有版本时是空槽。 */
function bar(count: number | null, side: 'behind' | 'ahead'): HTMLElement {
  const track = element(
    'span',
    '',
    side === 'behind' ?
      'flex h-1.5 w-8 justify-end @min-[57rem]:w-12'
    : 'flex h-1.5 w-8 justify-start @min-[57rem]:w-12'
  );
  track.setAttribute('aria-hidden', 'true');
  const width = count === null ? 0 : divergenceWidth(count);
  if (!width) return track;
  const fill = element('span', '', 'h-full rounded-full bg-base-content/30');
  fill.style.width = `${width}%`;
  track.append(fill);
  return track;
}

/** 一边的数字（`branch-row-behind` 或 `branch-row-ahead`）：没有数据时留一个等宽的空位。 */
function divergenceFact(side: 'behind' | 'ahead', count: number | null): HTMLElement {
  if (count === null) {
    const spacer = element('span', '', 'hidden shrink-0 @min-[57rem]:block @min-[57rem]:w-[4.25rem]');
    spacer.setAttribute('aria-hidden', 'true');
    return spacer;
  }
  const behind = side === 'behind';
  const text = behind ? tx('落后 {v0}', { v0: countText(count) }) : tx('领先 {v0}', { v0: countText(count) });
  return fact(
    behind ? 'branch-row-behind' : 'branch-row-ahead',
    text,
    behind ? behindLabel(count) : aheadLabel(count),
    [
      'shrink-0 text-xs tabular-nums @min-[57rem]:w-[4.25rem]',
      behind ? 'text-end' : 'text-start',
      count ? '' : 'text-base-content/70'
    ].join(' ')
  );
}

/**
 * 「落后｜领先」一列（GitHub 的双向细条）：中间一条竖线，左边是落后数与向左长的灰色细条，右边是领先数与向右长的细条，条长随数量成比例、
 * 有上限（`divergenceWidth()`）。两个数都没读到时留空位。
 *
 * @param ahead - 领先的版本数；没有（仅在此设备的分支）或还没读到时为 null
 * @param behind - 落后的主干版本数；还没读到时为 null
 * @returns 单元格
 */
export function divergenceCell(ahead: number | null, behind: number | null): HTMLElement {
  if (ahead === null && behind === null) return element('div', '', emptyColumn);
  const cell = element('div', '', 'flex items-center gap-1 @min-[57rem]:justify-center');
  const divider = element('span', '', 'h-4 w-px shrink-0 bg-base-300');
  divider.setAttribute('aria-hidden', 'true');
  cell.append(
    divergenceFact('behind', behind),
    bar(behind, 'behind'),
    divider,
    bar(ahead, 'ahead'),
    divergenceFact('ahead', ahead)
  );
  return cell;
}

/** 变更请求状态的内容：状态图标、窄屏里才看得见的「变更请求：」前缀（宽屏有列标题）与状态词。 */
function requestContent(status: keyof typeof requestLooks): Node[] {
  const look = requestLooks[status];
  return [
    icon(look.icon, `size-4 ${look.color}`),
    element('span', tx('变更请求：{v0}', { v0: '' }), '@min-[57rem]:sr-only', true),
    element('span', look.label)
  ];
}

/**
 * 停用但保留焦点的按钮（ADMIN-US-227 的写法）：返回的副本保留、可聚焦，`aria-disabled` 加读得出的原因与出路（`aria-description` 与悬停提示），
 * 点了不执行（克隆不带事件监听）；指针事件放开，鼠标悬停也能读到原因。它还能聚焦、要让人找得到原因，所以文字与图标用 70% 的正文色：
 * daisyUI 停用按钮的 20% 只有 1.4～1.9，看不清是哪个操作。
 *
 * @param node - 可用状态的按钮（testid、`data-*` 与焦点标识已写好，克隆时一并带上）
 * @param blocked - 停用原因（中文原文，写明原因与出路，显示前经 `tx()`）
 * @returns 停用的副本
 */
export function keepFocusDisabled(node: HTMLButtonElement, blocked: string): HTMLButtonElement {
  const reason = tx(blocked);
  const copy = node.cloneNode(true) as HTMLButtonElement;
  copy.setAttribute('aria-disabled', 'true');
  copy.setAttribute('aria-description', reason);
  copy.title = reason;
  copy.classList.remove(dangerIconClass);
  copy.classList.add('btn-disabled', 'text-base-content/70', 'pointer-events-auto', 'cursor-not-allowed');
  return copy;
}

/** 已有变更请求的状态链接：状态图标加状态词，点了打开它。 */
function requestLink(
  row: BranchRow,
  request: NonNullable<BranchRow['request']>,
  path: string,
  open: (path: string) => void
): HTMLElement {
  const link = button('', () => open(path), false, {
    tone: 'ghost',
    size: 'xs',
    literal: true,
    testid: 'branch-row-request',
    className: 'px-1.5 font-normal'
  });
  link.dataset['requestId'] = request.id;
  link.dataset['requestStatus'] = request.status;
  link.dataset['focusKey'] = `request:${row.id}`;
  link.append(...requestContent(request.status));
  return link;
}

/** 升级前遗留、未送审的变更请求：一句说明，不是按钮（要送审走旁边的「新建变更请求」）。 */
function unsubmittedNote(): HTMLElement {
  const note = element('span', '', 'inline-flex items-center gap-1.5 whitespace-nowrap text-xs');
  note.dataset['testid'] = 'branch-row-request';
  note.append(...requestContent('draft'));
  return note;
}

/**
 * 「新建变更请求」按钮（`branch-row-new-request`，照 GitHub 的 New pull request）：小号文字按钮，前面一个图标。`data-mode` 是 `submit`（送审）
 * 或 `request-merge`（主干保护为无需审核时请求合并），升级前未送审的那一条带 `data-draft-id`（原地送审它）。停用时保留、可聚焦，读出原因与出路，
 * 点了不执行；`data-focus-key` 让重绘之后焦点回到这一个按钮。
 */
function newRequestButton(
  row: BranchRow,
  entry: NewRequestEntry,
  create: () => void | Promise<unknown>
): HTMLButtonElement {
  const node = button('新建变更请求', create, false, {
    tone: 'default',
    size: 'xs',
    icon: 'git-pull-request-create',
    className: 'whitespace-nowrap',
    testid: 'branch-row-new-request'
  });
  node.dataset['mode'] = entry.mode;
  if (entry.draftId) node.dataset['draftId'] = entry.draftId;
  node.dataset['focusKey'] = `new-request:${row.id}`;
  return entry.blocked ? keepFocusDisabled(node, entry.blocked) : node;
}

/** 变更请求一列里已有的那一条：可点的状态链接；只有升级前遗留、未送审的变更请求时是一句说明；都没有时为 null。 */
function requestStatus(row: BranchRow, path: string | null, open: (path: string) => void): HTMLElement | null {
  if (row.request && path) return requestLink(row, row.request, path, open);
  return row.unsubmitted ? unsubmittedNote() : null;
}

/**
 * 「变更请求」一列：状态图标加状态词（`branch-row-request`）；有变更请求时是可点的按钮（`data-request-id`、`data-request-status`），
 * 打开它；只有升级前遗留、未送审的变更请求时是一句说明。行上有「新建变更请求」入口（`row.newRequest`）时在它后面放按钮
 * （`branch-row-new-request`）：上一条已撤回、已关闭，或有升级前未送审的那一条时两样都显示，放不下时折行。两样都没有时留空位。
 * 读屏读「变更请求：〈状态〉」。
 *
 * @param row - 分支行
 * @param path - 变更请求页的地址；没有变更请求时为 null
 * @param open - 打开地址
 * @param create - 点「新建变更请求」时执行（按钮在执行期间显示加载标记）
 * @returns 单元格
 */
export function requestCell(
  row: BranchRow,
  path: string | null,
  open: (path: string) => void,
  create: () => void | Promise<unknown>
): HTMLElement {
  const status = requestStatus(row, path, open);
  const entry = row.newRequest ? newRequestButton(row, row.newRequest, create) : null;
  const nodes = [status, entry].filter(node => node !== null);
  if (!nodes.length) return element('div', '', emptyColumn);
  const cell = element('div', '', 'flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1');
  cell.append(...nodes);
  return cell;
}
