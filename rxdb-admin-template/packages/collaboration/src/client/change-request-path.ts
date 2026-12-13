/**
 * 变更请求的地址（D-33，照 GitHub 的拉取请求）：列表是 `/pulls`（GitHub 的 `/pulls`），一条变更请求是 `/pull/:id`（GitHub 的 `/pull/267`）。
 * 列表的状态与分组写在查询里（`?state=closed`、`?group=review|mine`，ADMIN-US-265 的三组；概览的「待我审核」进入 `/pulls?group=review`，
 * ADMIN-US-247 AC#3），详情的页签也写在查询里（`?tab=commits|files`）：外壳的页签栏按路径区分页签，换详情的页签不另开一个外壳页签。
 * （「我的修改」页的页签原先同样写在查询里，2026-12-11 起改成路径 `/my-changes/history`，靠外壳的 `tabKey` 选项并进同一个外壳页签。）
 * 单独成文件，概览、铃铛与分支页不必引入变更请求页的整个视图。
 */
import { workbenchPath } from './space-directory.js';

/** 变更请求列表的三组（ADMIN-US-265）：待我审核、我发起的、全部。 */
export const changeRequestGroups = ['review', 'mine', 'all'] as const;
/** 变更请求列表的分组，见 {@link changeRequestGroups}。 */
export type ChangeRequestGroup = (typeof changeRequestGroups)[number];

/** 列表的两种状态（GitHub 的 Open / Closed）：打开的（未送审与审核中）、已关闭的（已关闭与已合并）。 */
export const changeRequestStates = ['open', 'closed'] as const;
/** 列表的状态，见 {@link changeRequestStates}。 */
export type ChangeRequestState = (typeof changeRequestStates)[number];

/** 详情的三个页签（GitHub 的 Conversation / Commits / Files changed）：对话、版本、改动。 */
export const changeRequestTabs = ['conversation', 'commits', 'files'] as const;
/** 详情的页签，见 {@link changeRequestTabs}。 */
export type ChangeRequestTab = (typeof changeRequestTabs)[number];

/** 列表所在的段。 */
const listSegment = 'pulls';
/** 一条变更请求所在的段（后面接标识）。 */
const itemSegment = 'pull';

/** 查询串写成地址的后缀：没有参数时为空串。 */
const suffix = (query: URLSearchParams): string => {
  const text = query.toString();
  return text ? `?${text}` : '';
};

/**
 * 变更请求列表的地址：打开的、「全部」分组（列表的缺省）不带查询参数，其余写 `state=closed`、`group=<分组>`。
 *
 * @param group - 分组；缺省「全部」
 * @param state - 状态；缺省打开的
 * @returns 站内地址，如 `/pulls?group=review`
 */
export function changeRequestsPath(group: ChangeRequestGroup = 'all', state: ChangeRequestState = 'open'): string {
  const query = new URLSearchParams();
  if (state !== 'open') query.set('state', state);
  if (group !== 'all') query.set('group', group);
  return `${workbenchPath(listSegment)}${suffix(query)}`;
}

/**
 * 一条变更请求的地址：对话页签不带查询，版本与改动写 `tab=commits`、`tab=files`；通知的去向带讨论标识（`thread`，讨论在对话页签上）。
 *
 * @param id - 变更请求标识
 * @param tab - 页签；缺省对话
 * @param thread - 要定位的讨论；没有时不写
 * @returns 站内地址，如 `/pull/<标识>?tab=files`
 */
export function changeRequestPath(
  id: string,
  tab: ChangeRequestTab = 'conversation',
  thread: string | null = null
): string {
  const query = new URLSearchParams();
  if (tab !== 'conversation') query.set('tab', tab);
  if (thread) query.set('thread', thread);
  return `${workbenchPath(`${itemSegment}/${id}`)}${suffix(query)}`;
}

/**
 * 从地址的查询串读分组：只认 {@link changeRequestGroups} 之一。
 *
 * @param search - 地址的查询串（可带 `?`）
 * @returns 分组；没有写或不认识时为 null
 */
export function changeRequestGroupOf(search: string): ChangeRequestGroup | null {
  const value = new URLSearchParams(search).get('group');
  return changeRequestGroups.find(group => group === value) ?? null;
}

/**
 * 从地址的查询串读列表的状态：只认 `closed`，其余（没有写、写错）都是打开的——GitHub 的列表缺省就是 `is:open`。
 *
 * @param search - 地址的查询串（可带 `?`）
 * @returns 状态
 */
export function changeRequestStateOf(search: string): ChangeRequestState {
  return new URLSearchParams(search).get('state') === 'closed' ? 'closed' : 'open';
}

/**
 * 从地址的查询串读详情的页签：只认 `commits` 与 `files`，其余是对话；带讨论标识（`thread`）时总是对话，讨论在对话页签上。
 *
 * @param search - 地址的查询串（可带 `?`）
 * @returns 页签
 */
export function changeRequestTabOf(search: string): ChangeRequestTab {
  const query = new URLSearchParams(search);
  if (query.get('thread')) return 'conversation';
  const value = query.get('tab');
  return value === 'commits' || value === 'files' ? value : 'conversation';
}
