/**
 * 版本历史的行（ADMIN-US-258）：一个版本一行、可展开逐字段改动与只读完整数据，变更请求页的版本历史、更新前的历史等处共用；以及历史的地址。
 *
 * @remarks
 * 2026-12-08 起单独的历史页并进「我的修改」页的「历史」页签（`my-changes-history.ts`，照 GitHub Desktop 只看当前分支），这里只留共用的行与地址。
 */
import type { CommitSummary } from '../model.js';
import type { VersionOrigin } from '../reader.js';
import type { CollaborationController } from './controller.js';
import { changeTable } from './diff-table.js';
import { lazyDetails, type Disclosures } from './disclosure.js';
import { badge, code, element, loading } from './elements.js';
import { shortId, timeElement, versionLabel, versionTitle, type VersionLabel } from './format.js';
import { icon } from './icons.js';
import { readOnlyRecords } from './records-view.js';
import { workbenchPath } from './space-directory.js';
import { tx } from './translate.js';
import type { VersionFact } from './version-facts.js';

/**
 * 历史的地址（ADMIN-US-258；2026-12-08 起历史并进「我的修改」页的「历史」页签，照 GitHub Desktop 只看当前分支；2026-12-11 起页签用路径）：
 * `/my-changes/history`，要定位的版本写在查询参数 `version` 里。`branch` 不再生效（按位置看别的分支取消了，别的分支在分支页查看），
 * 只为旧调用方保留。
 *
 * @param target - 要定位的版本
 * @returns 站内地址
 */
export function historyPath(
  target: { readonly branch?: string | null; readonly version?: string | null } = {}
): string {
  const path = workbenchPath('my-changes/history');
  return target.version ? `${path}?${new URLSearchParams({ version: target.version })}` : path;
}

/** 需要联网才能读取的说明（离线时代替加载占位）。 */
function needsOnline(text: string, testid: string): HTMLElement {
  const node = element('p', text, 'rounded-box bg-base-200 px-4 py-3 text-sm text-base-content/70');
  node.dataset['testid'] = testid;
  return node;
}

/** 历史行用到的控制器成员（ADMIN-US-258）：历史页与「我的修改」页的历史页签共用。 */
export type HistoryRowSource = Pick<
  CollaborationController,
  'snapshot' | 'user' | 'online' | 'commitContent' | 'loadedCommitContent' | 'schema'
>;

/** 历史行的可选部分（ADMIN-US-258）：勾选框、展开后的动作与展开状态的键由所在页面决定。 */
export interface VersionRowOptions {
  /** 主干上的合并版本，或分支上的版本 */
  readonly kind: 'merge' | 'branch';
  /** 此设备已拉取（分支上的版本恒为 true） */
  readonly pulled: boolean;
  /** 改了几条记录、来自哪条分支 */
  readonly fact?: VersionFact;
  /** 展开状态的键前缀（同一版本在不同位置各自展开） */
  readonly key: string;
  /** 不论展开状态都生成并展开（按地址定位的那一行） */
  readonly open?: boolean;
  /** 行首（历史页的勾选框） */
  readonly lead?: HTMLElement;
  /** 展开后的动作 */
  readonly actions?: (label: VersionLabel) => HTMLElement[];
}

/**
 * 一个版本一行（`history-row`，ADMIN-US-258），历史页与「我的修改」页的历史页签共用：摘要写明说明、合并人或作者、来自哪条分支、时间、改了
 * 几条记录与是否尚未拉取；展开后才生成内容——逐字段的改前与改后，以及可再展开的只读完整数据。离线时只显示本次已读到的内容。
 *
 * @param controller - 控制器
 * @param disclosures - 展开状态
 * @param commit - 版本
 * @param options - 种类、拉取状态、两项、键与动作
 * @returns 列表项
 */
export function versionRow(
  controller: HistoryRowSource,
  disclosures: Disclosures,
  commit: CommitSummary,
  options: VersionRowOptions
): HTMLElement {
  const label = versionLabel(commit, controller.snapshot?.members ?? [], controller.user);
  const row = element('li', '', 'flex items-start gap-2 px-2');
  row.dataset['testid'] = 'history-row';
  row.dataset['versionId'] = commit.id;
  row.dataset['pulled'] = String(options.pulled);
  row.dataset['kind'] = options.kind;
  if (options.lead) row.append(options.lead);
  const key = `${options.key}:${commit.id}`;
  const lazy = lazyDetails(key, disclosures);
  const { details } = lazy;
  const open = lazy.open || options.open === true;
  details.open = open;
  details.className = 'group/commit min-w-0 flex-1';
  details.dataset['commitId'] = commit.id;
  details.append(rowSummary(controller, commit, label, options));
  if (open) details.append(rowBody(controller, disclosures, commit, key, options.actions?.(label) ?? []));
  row.append(details);
  return row;
}

/** 行摘要：说明、人物、来源、时间、记录数、尚未拉取的标记与短标识。 */
function rowSummary(
  controller: HistoryRowSource,
  commit: CommitSummary,
  label: VersionLabel,
  options: VersionRowOptions
): HTMLElement {
  const summary = element(
    'summary',
    '',
    'flex cursor-pointer list-none items-center gap-3 px-2 py-3 text-sm hover:bg-base-200/60'
  );
  const text = element('div', '', 'min-w-0 flex-1 space-y-0.5');
  const title = versionTitle(label);
  title.className = 'block truncate font-medium';
  const meta = element('p', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(element('span', tx('{v0}：{v1}', { v0: label.role, v1: label.person }), '', true));
  const origin = options.fact?.origin;
  if (origin) meta.append(originText(origin));
  meta.append(timeElement(commit.createdAt));
  const records = options.fact?.records;
  if (records !== undefined) {
    const count = element('span', tx('改了 {v0} 条记录', { v0: records }), '', true);
    count.dataset['testid'] = 'history-records';
    meta.append(count);
  }
  if (!options.pulled) {
    const mark = badge('尚未拉取到此设备', 'warning');
    mark.dataset['testid'] = 'history-not-pulled';
    meta.append(mark);
  }
  text.append(title, meta);
  summary.append(
    icon('chevron-down', 'size-4 -rotate-90 transition group-open/commit:rotate-0'),
    // 图标按版本说明的同一判定（压缩合并版本的种类是 normal，按合并预览认出）
    icon(label.merged ? 'git-merge' : 'git-commit-horizontal', 'size-4 text-base-content/70'),
    text,
    code(shortId(commit.id), commit.id)
  );
  return summary;
}

/** 「来自分支「X」」：分支读不到时写变更请求的标题。 */
function originText(origin: VersionOrigin): HTMLElement {
  const node =
    origin.branch === null ?
      element('span', tx('来自变更请求「{v0}」', { v0: origin.title }), '', true)
    : element('span', tx('来自分支「{v0}」', { v0: origin.branch }), '', true);
  node.dataset['testid'] = 'history-origin';
  return node;
}

/** 展开后的内容：这个版本的改动、只读的完整数据与动作；离线且没读过时写明需要联网。 */
function rowBody(
  controller: HistoryRowSource,
  disclosures: Disclosures,
  commit: CommitSummary,
  key: string,
  actions: readonly HTMLElement[]
): HTMLElement {
  const body = element('div', '', 'space-y-3 px-2 pb-4');
  const content = controller.online ? controller.commitContent(commit.id) : controller.loadedCommitContent(commit.id);
  const schema = controller.schema();
  if (content && schema) {
    const full = lazyDetails(`${key}:full`, disclosures);
    full.details.className = 'rounded-box border border-base-300';
    const label = element('summary', '查看这个版本的完整数据', 'cursor-pointer px-3 py-2 text-sm font-medium');
    label.dataset['testid'] = 'history-full-data';
    full.details.append(label);
    if (full.open) full.details.append(readOnlyRecords(content.records, schema, `${key}:full`));
    body.append(
      element('h3', '这个版本的改动', 'text-sm font-semibold'),
      changeTable(content.changes, schema, content.records, { key, columns: ['改前', '改后'] }),
      full.details
    );
  } else if (!controller.online) body.append(needsOnline('需要联网才能读取这个版本的改动', 'history-needs-online'));
  else body.append(loading());
  if (actions.length) {
    const bar = element('div', '', 'flex flex-wrap items-start gap-2');
    bar.append(...actions);
    body.append(bar);
  }
  return body;
}
