/**
 * 「我的修改」页的「历史」页签（照 GitHub Desktop 的 History，2026-12-08 起取代单独的历史页）：左栏是当前分支的历史与待拉取的版本，右栏是选中版本的详情。
 *
 * @remarks
 * 当前分支从此设备已确认的头读到分支起点，再从起点沿主干读到根。云端多出的版本单列在上方，拉取后不重复显示。
 *
 * 点一行（或方向键移到它）右栏显示详情：版本头（说明、人物、时间、版本标识与复制、来自哪条分支、改了几条记录，以及查看变更请求、
 * 恢复到此版本、查看完整数据的入口），下面左边是这个版本改动的记录（按实体分类的树形或列表）、右边是选中记录的字段改前与改后——清单与
 * 详情同修改页签是同一份组件（`my-changes-list.ts`、`my-changes-detail.ts`，2026-12-11 用户要求复用）。从审计等处按标识跳来的版本
 * （不在列表里）照样按标识显示详情并写明不在当前分支的历史里；恢复只对已拉取的主干旧版本可用（ADMIN-US-258 AC#4～AC#6、AC#9、AC#10），
 * 确认框写明后果；离线时已读到的内容照常可读，需要联网的入口保留、写明原因。
 */
import type { CommitContent, CommitSummary } from '../model.js';
import { commitChangesRecords, type BranchCommitChanges, type BranchRecordDetail } from './branch-changes.js';
import type { HistoryView } from './commit-history.js';
import type { CollaborationController } from './controller.js';
import {
  alert,
  badge,
  button,
  element,
  input,
  loading,
  modal,
  modalActions,
  userElement,
  type ButtonOptions,
  type Perform
} from './elements.js';
import { dateTime, relativeTime, shortId, versionLabel, versionTitle, type VersionLabel } from './format.js';
import { icon } from './icons.js';
import { entityText } from './labels.js';
import type { IncomingGroup, IncomingVersion, IncomingVersions } from './my-changes-data.js';
import { fullDataToggle, fullDataView, recordDetail, type FieldLine } from './my-changes-detail.js';
import {
  changesList,
  changesListHandlers,
  changesListState,
  changesViewToggle,
  type ChangesList,
  type ChangesListState
} from './my-changes-list.js';
import { changeNodes, entityTotals, type ChangeRecord } from './my-changes-tree.js';
import { focusOpenForm } from './space-leave.js';
import type { SyncWorkbenchState } from './sync-workbench.js';
import { testLimit } from './test-points.js';
import { tx } from './translate.js';
import { defaultOverscan } from './virtual-list.js';

/** 历史页签用到的控制器成员。 */
export type MyChangesHistorySource = Pick<
  CollaborationController,
  | 'snapshot'
  | 'user'
  | 'online'
  | 'commitHistory'
  | 'loadCommitHistory'
  | 'loadEarlierCommits'
  | 'versionFacts'
  | 'localMainHead'
  | 'commitContent'
  | 'loadedCommitContent'
  | 'schema'
  | 'feature'
  | 'changeRequestOf'
  | 'restoreVersion'
  | 'createBranchAt'
  | 'branchMenu'
>;

/** 版本所在的历史段及其拉取状态。 */
export type HistoryGroupKind = 'incoming-main' | 'incoming-branch' | 'branch' | 'main';

/** 历史页签在页面重绘之间保留的状态（随页面挂载新建）。 */
export interface HistoryTabState {
  /** 选中的版本（左列表高亮、右栏详情）；地址里的 `version` 在挂载与地址变化时写进来 */
  selected: string | null;
  /** 详情里改动的记录清单的状态（视图、选中、光标、折叠，与修改页签同一份组件）：跟着选中的版本走，换了版本从头来（视图除外，记在本机） */
  list: ChangesListState;
  /** {@link HistoryTabState.list} 现在属于哪个版本 */
  listFor: string | null;
  /** 详情里正在看这个版本的完整数据（代替记录的改动） */
  fullData: string | null;
  /** 地址里 `version` 指向的版本（「在历史里查看」）：每次重绘都标出那一行；点别的行只换选中，不改它 */
  located: string | null;
  /** 已经滚动过去的地址版本：滚动只做一次 */
  scrolled: string | null;
}

/**
 * 新的页签状态。
 *
 * @param selected - 地址里 `version` 指向的版本：一开始就选中并标出它
 * @returns 页签状态
 */
export function historyTabState(selected: string | null = null): HistoryTabState {
  return {
    selected,
    list: changesListState(),
    listFor: null,
    fullData: null,
    located: selected,
    scrolled: null
  };
}

/** 渲染历史页签要的东西（页面每次重绘传入）。 */
export interface HistoryTab {
  readonly source: MyChangesHistorySource;
  readonly state: HistoryTabState;
  readonly timeline: Timeline;
  /** 同步工作台内核的快照：联网、↓N、上次检查与拉取（页面不再显示检查时间，只取联网与 ↓N） */
  readonly sync: SyncWorkbenchState;
  /** 待拉取的版本与是否读过 */
  readonly incoming: IncomingVersions | null;
  readonly incomingRead: boolean;
  /** 页面的标识前缀（读屏关联用） */
  readonly id: string;
  readonly perform: Perform;
  /** 页面重绘 */
  readonly redraw: () => void;
  /** 重绘之后把焦点还给这个焦点键的节点（改动清单里的记录与文件夹） */
  readonly focus: (focusKey: string) => void;
  /** 选中一个版本；`open` 为真时窄屏进入详情 */
  readonly select: (versionId: string, open: boolean) => void;
  /** 待拉取一组「继续载入」 */
  readonly moreIncoming: () => void;
  /** 打开一条变更请求 */
  readonly openChangeRequest: (prId: string) => void;
  /** 当前分支此刻的 ↑N（恢复时记进新分支的本机记录） */
  readonly unpushed: () => number;
}

/** 列表里的一个版本：所在的组、说明与人物、时间、是否已拉取到此设备。 */
interface Entry {
  readonly id: string;
  readonly group: HistoryGroupKind;
  readonly label: VersionLabel;
  readonly createdAt: string | number;
  readonly candidateId?: string;
  readonly pulled: boolean;
}

/** 待拉取一组的子标题（组标识只有待拉取的主干与当前分支）。 */
const groupTitles: Readonly<Record<'incoming-main' | 'incoming-branch', string>> = {
  'incoming-main': '主干',
  'incoming-branch': '当前分支'
};

/** 待拉取一组在列表里的组标识：把 `IncomingGroup['kind']` 映射成 {@link groupTitles} 的键。 */
function incomingGroupKind(kind: IncomingGroup['kind']): keyof typeof groupTitles {
  return kind === 'main' ? 'incoming-main' : 'incoming-branch';
}

// —— 列表 ——

interface Timeline {
  readonly entries: ReadonlyMap<string, Entry>;
  readonly earlier: 'branch' | 'main' | null;
  readonly loading: boolean;
}

/** 读完分支自身的提交再接上主干，避免翻页时跨过尚未读到的版本。 */
export function historyTimeline(source: MyChangesHistorySource, incoming: IncomingVersions | null): Timeline {
  const entries = new Map<string, Entry>();
  for (const group of incoming?.groups ?? []) {
    for (const version of group.versions) entries.set(version.id, incomingEntry(version, group.kind));
  }
  for (const local of ['branch', 'main'] as const) {
    const view = source.commitHistory({ local });
    if (!view) return { entries, earlier: null, loading: true };
    for (const commit of view.commits) {
      if (!entries.has(commit.id)) entries.set(commit.id, entryOf(source, commit, local, true));
    }
    if (view.hasEarlier) return { entries, earlier: local, loading: false };
  }
  return { entries, earlier: null, loading: false };
}

/** 左栏的待拉取版本与当前分支的历史共用选择、键盘导航与地址定位。 */
export function historyList(tab: HistoryTab): HTMLElement {
  const node = element('div', '', 'flex min-w-0 flex-col');
  node.dataset['testid'] = 'history-page';
  const incoming = tab.incoming?.groups.some(group => group.versions.length);
  if (incoming || tab.sync.pullable || !tab.sync.online) node.append(incomingSection(tab));
  const { entries, earlier, loading: reading } = tab.timeline;
  const pulled = [...entries.values()].filter(entry => entry.pulled);
  if (pulled.length) {
    const list = element('ul', '', 'flex min-w-0 flex-col');
    list.dataset['testid'] = 'my-changes-history';
    list.append(...pulled.map(entry => versionLine(tab, entry)));
    node.append(list);
  }
  if (reading) node.append(tab.sync.online ? loading() : note('需要联网才能读取版本历史', 'history-offline'));
  if (earlier && tab.sync.online)
    node.append(
      button('加载更早的版本', () => tab.perform(() => tab.source.loadEarlierCommits({ local: earlier })), false, {
        tone: 'ghost',
        size: 'sm',
        testid: 'history-earlier'
      })
    );
  if (!node.childElementCount && tab.incomingRead) node.append(note('这条分支还没有版本', 'history-empty'));
  rowKeys(node, tab);
  locate(tab, node);
  return node;
}

function entryOf(
  source: Pick<MyChangesHistorySource, 'snapshot' | 'user'>,
  commit: CommitSummary,
  group: HistoryGroupKind,
  pulled: boolean
): Entry {
  return {
    id: commit.id,
    group,
    label: versionLabel(commit, source.snapshot?.members ?? [], source.user),
    createdAt: commit.createdAt,
    candidateId: commit.candidateId,
    pulled
  };
}

function incomingEntry(version: IncomingVersion, kind: IncomingGroup['kind']): Entry {
  return {
    id: version.id,
    group: incomingGroupKind(kind),
    label: version.label,
    createdAt: version.createdAt,
    pulled: false
  };
}

/** 待拉取一组（`my-changes-incoming`）：标题、数量（取内核的 ↓N）、拉取入口与版本行。 */
function incomingSection(tab: HistoryTab): HTMLElement {
  const { sync } = tab;
  const node = element('section', '', 'flex min-w-0 flex-col border-b border-base-300');
  node.dataset['testid'] = 'my-changes-incoming';
  const header = element('div', '', 'flex min-w-0 flex-wrap items-center gap-2 bg-base-200/60 px-3 py-2');
  const title = element('h3', '', 'flex items-center gap-2 text-xs font-semibold');
  title.append(icon('cloud-download', 'size-3.5'), element('span', '待拉取的版本'));
  if (sync.pullable) {
    const count = element('span', String(sync.pullable), 'badge badge-primary badge-xs', true);
    count.dataset['testid'] = 'my-changes-incoming-count';
    title.append(count);
  }
  header.append(title);
  node.append(header);
  if (!sync.online)
    node.append(element('p', '当前离线：显示的是离线前检查到的结果', 'px-3 py-1 text-xs text-base-content/70'));
  node.append(...incomingBody(tab));
  return node;
}

function incomingBody(tab: HistoryTab): HTMLElement[] {
  const { sync, incoming } = tab;
  const groups = incoming?.groups.filter(group => group.versions.length) ?? [];
  if (groups.length) return [...groups.map(group => incomingGroup(tab, group)), ...incomingMore(tab), pullRow(tab)];
  if (sync.pullable === 0 || (incoming && tab.incomingRead)) return [];
  if (!sync.online) return [note('当前离线，联网后可以查看待拉取的版本', 'my-changes-incoming-offline')];
  return tab.incomingRead ? [] : [loading()];
}

function incomingGroup(tab: HistoryTab, group: IncomingGroup): HTMLElement {
  const entries = group.versions.map(version => tab.timeline.entries.get(version.id)!);
  const heading = tx('{v0}（{v1}）', { v0: tx(groupTitles[incomingGroupKind(group.kind)]), v1: group.versions.length });
  const node = element('div', '', 'flex min-w-0 flex-col');
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', heading);
  node.dataset['group'] = group.kind;
  node.append(element('div', heading, 'px-3 pt-1 text-[11px] font-medium text-base-content/60', true));
  const list = element('ul', '', 'flex min-w-0 flex-col');
  list.append(...entries.map(entry => incomingRow(tab, entry, group.kind)));
  node.append(list);
  return node;
}

function incomingRow(tab: HistoryTab, entry: Entry, kind: IncomingGroup['kind']): HTMLElement {
  const row = versionLine(tab, entry);
  row.dataset['testid'] = 'my-changes-incoming-row';
  row.dataset['group'] = kind;
  return row;
}

/** 读到的版本少于 ↓N 时写明另有多少个更早的版本，联网时给出「继续载入」。 */
function incomingMore(tab: HistoryTab): HTMLElement[] {
  const { sync, incoming } = tab;
  if (!incoming?.groups.some(group => group.before !== null)) return [];
  const loaded = incoming.groups.reduce((sum, group) => sum + group.versions.length, 0);
  const rest = sync.pullable === null ? 0 : sync.pullable - loaded;
  const node = element('div', '', 'flex flex-col items-start gap-1 px-3 py-2');
  node.append(
    element(
      'p',
      rest > 0 ? tx('另有 {v0} 个更早的版本', { v0: rest }) : tx('还有更早的版本'),
      'text-xs text-base-content/70',
      true
    )
  );
  if (sync.online) {
    const more = button('继续载入', tab.moreIncoming, false, { tone: 'ghost', size: 'xs' });
    more.dataset['testid'] = 'my-changes-load-more';
    more.dataset['list'] = 'incoming';
    more.dataset['focusKey'] = 'more:incoming';
    node.append(more);
  }
  return [node];
}

/** 待拉取一组底部的拉取入口（与顶栏同一个判定，停用时写明原因）。 */
function pullRow(tab: HistoryTab): HTMLElement {
  const { sync } = tab;
  const node = element('div', '', 'px-3 pb-2');
  const reason = sync.pullDisabledReason;
  const pull = button('拉取', () => (reason ? undefined : tab.perform(() => sync.pull())), false, {
    icon: 'cloud-download',
    size: 'xs',
    testid: 'my-changes-incoming-pull',
    className: 'w-full'
  });
  pull.dataset['focusKey'] = 'incoming-pull';
  if (reason) {
    const text = tx('{v0}。{v1}', { v0: reason.reason, v1: reason.next });
    pull.setAttribute('aria-disabled', 'true');
    pull.setAttribute('aria-description', text);
    pull.title = text;
    pull.classList.add('btn-disabled', 'pointer-events-auto');
  }
  node.append(pull);
  return node;
}

/**
 * 一行的样子（照 GitHub Desktop 的提交行）：说明加粗一行，下面是头像首字母、人物与相对时间；待拉取的另标「尚未拉取」。整行是一个按钮，
 * 选中的带 `aria-current`；方向键在行之间移动并选中（{@link rowKeys}）。
 */
function versionLine(tab: HistoryTab, entry: Entry): HTMLElement {
  const selected = tab.state.selected === entry.id;
  const row = element(
    'li',
    '',
    selected ?
      'flex min-w-0 items-stretch border-b border-base-300 border-l-2 border-l-primary bg-primary/10'
    : 'flex min-w-0 items-stretch border-b border-base-300 border-l-2 border-l-transparent hover:bg-base-200/70'
  );
  row.dataset['testid'] = 'history-row';
  row.dataset['kind'] = entry.label.merged ? 'merge' : 'branch';
  row.dataset['versionId'] = entry.id;
  row.dataset['pulled'] = String(entry.pulled);
  if (selected) row.dataset['selected'] = 'true';
  const pick = element('button', '', 'flex min-w-0 flex-1 flex-col gap-0.5 px-3 py-2 text-start');
  pick.type = 'button';
  pick.dataset['rowKey'] = entry.id;
  pick.dataset['focusKey'] = `version:${entry.id}`;
  pick.tabIndex = selected ? 0 : -1;
  if (selected) pick.setAttribute('aria-current', 'true');
  const title = element('span', '', 'flex min-w-0 items-center gap-1.5 text-sm font-semibold');
  const text = versionTitle(entry.label);
  text.classList.add('min-w-0', 'truncate');
  if (entry.label.merged) title.append(icon('git-merge', 'size-3.5 shrink-0 text-[#8957e5]'));
  title.append(text);
  const byline = element('span', '', 'flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-base-content/70');
  byline.append(
    initial(entry.label.person),
    element('span', tx('{v0}：{v1}', { v0: entry.label.role, v1: entry.label.person }), 'min-w-0 truncate', true),
    element('span', '·', '', true),
    time(entry.createdAt)
  );
  if (!entry.pulled) {
    const mark = badge('尚未拉取', 'warning');
    mark.dataset['testid'] = 'my-changes-incoming-pending';
    mark.classList.add('badge-xs');
    byline.append(mark);
  }
  pick.append(title, byline);
  row.addEventListener('click', () => tab.select(entry.id, true));
  row.append(pick);
  return row;
}

/** 头像的首字母圆点（人物名为空时不画）。 */
function initial(person: string): HTMLElement {
  const node = element(
    'span',
    person.slice(0, 1).toUpperCase(),
    'inline-grid size-4 shrink-0 place-items-center rounded-full bg-base-300 text-[9px] font-bold text-base-content/70',
    true
  );
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function time(at: string | number): HTMLTimeElement {
  const node = document.createElement('time');
  node.dateTime = new Date(at).toISOString();
  node.textContent = relativeTime(at);
  node.title = dateTime(at);
  return node;
}

/** 左栏的方向键：在行按钮之间上下移动并选中（Home / End 到首尾）；只有选中的那一行在 Tab 序列里。 */
function rowKeys(list: HTMLElement, tab: HistoryTab): void {
  const rows = () => [...list.querySelectorAll<HTMLElement>('button[data-row-key]')];
  const all = rows();
  if (all.length && !all.some(node => node.tabIndex === 0)) all[0].tabIndex = 0;
  list.addEventListener('keydown', event => {
    const target = event.target as HTMLElement;
    const items = rows();
    const index = items.indexOf(target);
    if (index < 0) return;
    const next =
      event.key === 'ArrowDown' ? Math.min(index + 1, items.length - 1)
      : event.key === 'ArrowUp' ? Math.max(index - 1, 0)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
      : -1;
    if (next < 0) return;
    event.preventDefault();
    tab.select(items[next].dataset['rowKey']!, false);
  });
}

/**
 * 地址指向的版本（「在历史里查看」）：每次重绘都给那一行标上 `data-located`（重绘会换掉行元素），第一次画出它时滚动过去。
 */
function locate(tab: HistoryTab, list: HTMLElement): void {
  const target = tab.state.located;
  if (!target) return;
  const row = [...list.querySelectorAll<HTMLElement>('li[data-version-id]')].find(
    node => node.dataset['versionId'] === target
  );
  if (!row) return;
  row.dataset['located'] = 'true';
  if (tab.state.scrolled === target) return;
  tab.state.scrolled = target;
  queueMicrotask(() => row.scrollIntoView?.({ block: 'center' }));
}

// —— 详情 ——

/** 右栏的内容：元素，以及它里面的改动清单（有时才有）——放进文档之后要对它调用 {@link ChangesList.connect}，页面重绘时它的 `dispose()`。 */
export interface HistoryDetail {
  readonly element: HTMLElement;
  readonly list: ChangesList | null;
}

/**
 * 右栏：选中版本的详情；都没有时写明怎么选。
 *
 * @param tab - 页签的数据与回调
 * @returns 右栏内容
 */
export function historyDetail(tab: HistoryTab): HistoryDetail {
  const entry = selectedEntry(tab);
  if (!entry) {
    const node = element(
      'div',
      '',
      'grid h-full min-h-48 place-items-center p-6 text-center text-sm text-base-content/70'
    );
    node.append(element('p', '选一个版本，查看它改了哪些记录'));
    return { element: node, list: null };
  }
  return versionDetail(tab, entry);
}

/** 选中的版本：先在列表里找，找不到（例如从审计跳来的、不在当前分支历史里的主干版本）时按标识读它的内容。 */
function selectedEntry(tab: HistoryTab): Entry | null {
  const id = tab.state.selected;
  if (!id) return null;
  const listed = tab.timeline.entries.get(id);
  if (listed) return listed;
  const content = contentOf(tab.source, id);
  return content ? entryOf(tab.source, content, 'main', true) : null;
}

/**
 * 历史页签里第一个版本的标识（页面在没有选中时默认选它，照 GitHub Desktop）。
 *
 * @param tab - 页签
 * @returns 版本标识；没有版本时为 null
 */
export function firstVersion(tab: HistoryTab): string | null {
  return tab.timeline.entries.keys().next().value ?? null;
}

function contentOf(source: MyChangesHistorySource, id: string): CommitContent | undefined {
  return source.online ? source.commitContent(id) : source.loadedCommitContent(id);
}

/** 一个版本的详情：版本头、改动的记录与选中记录的字段差异（或完整数据）。 */
function versionDetail(tab: HistoryTab, entry: Entry): HistoryDetail {
  const node = element('section', '', '@container flex min-h-0 min-w-0 flex-1 flex-col');
  node.dataset['testid'] = 'history-detail';
  node.dataset['versionId'] = entry.id;
  node.setAttribute('aria-label', tx('版本详情'));
  const content = contentOf(tab.source, entry.id);
  const body = detailBody(tab, entry, content);
  node.append(detailHeader(tab, entry, content), body.element);
  return { element: node, list: body.list };
}

/** 版本头（照 GitHub Desktop 的提交详情头）：说明、人物与时间、版本标识与复制、来自哪条分支、改了几条记录，以及动作。 */
function detailHeader(tab: HistoryTab, entry: Entry, content: CommitContent | undefined): HTMLElement {
  const header = element('header', '', 'flex min-w-0 flex-col gap-2 border-b border-base-300 px-4 py-3');
  const heading = element('h3', '', 'flex min-w-0 items-start gap-2 text-base font-semibold');
  if (entry.label.merged) heading.append(icon('git-merge', 'mt-1 size-4 shrink-0 text-[#8957e5]'));
  const title = versionTitle(entry.label);
  title.classList.add('min-w-0', 'break-all');
  heading.append(title);
  const meta = element('div', '', 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-base-content/80');
  meta.append(
    initial(entry.label.person),
    element('span', tx('{v0}：{v1}', { v0: entry.label.role, v1: entry.label.person }), '', true),
    time(entry.createdAt),
    idChip(entry.id)
  );
  const fact = tab.source.versionFacts(content ? [content] : []).get(entry.id);
  const origin = fact?.origin;
  if (origin) {
    const from =
      origin.branch === null ?
        element('span', tx('来自变更请求「{v0}」', { v0: origin.title }), '', true)
      : element('span', tx('来自分支「{v0}」', { v0: origin.branch }), '', true);
    from.dataset['testid'] = 'history-origin';
    meta.append(from);
  }
  if (fact?.records !== undefined) {
    const count = element('span', tx('改了 {v0} 条记录', { v0: fact.records }), '', true);
    count.dataset['testid'] = 'history-records';
    meta.append(count);
  }
  if (!entry.pulled) {
    const mark = badge('尚未拉取到此设备', 'warning');
    mark.dataset['testid'] = 'history-not-pulled';
    meta.append(mark);
  }
  if (!tab.timeline.loading && !tab.timeline.earlier && tab.incomingRead && !tab.timeline.entries.has(entry.id)) {
    const outside = element('span', '这个版本不在当前分支的历史里', 'text-base-content/60');
    outside.dataset['testid'] = 'history-outside';
    meta.append(outside);
  }
  header.append(heading, meta);
  const actions = detailActions(tab, entry, content);
  if (actions.length) {
    const bar = element('div', '', 'flex flex-wrap items-start gap-2');
    bar.append(...actions);
    header.append(bar);
  }
  return header;
}

/** 版本标识：短写，悬停与 `title` 给完整标识；旁边是复制完整标识。 */
function idChip(id: string): HTMLElement {
  const node = element('span', '', 'inline-flex items-center gap-1');
  const code = element('code', shortId(id), 'rounded bg-base-200 px-1 font-mono text-[11px]', true);
  code.title = id;
  const copy = button('复制完整的版本标识', () => navigator.clipboard?.writeText(id), false, {
    tone: 'ghost',
    size: 'xs',
    icon: 'copy',
    iconOnly: true,
    className: 'btn-square h-5 min-h-5 w-5'
  });
  copy.dataset['testid'] = 'history-copy-id';
  node.append(code, copy);
  return node;
}

/** 版本头上的动作：查看变更请求（合并版本）、恢复到此版本（主干上的版本，有编辑权时）、查看完整数据。 */
function detailActions(tab: HistoryTab, entry: Entry, content: CommitContent | undefined): HTMLElement[] {
  const { source, perform } = tab;
  const actions: HTMLElement[] = [];
  const candidateId = entry.candidateId ?? content?.candidateId;
  if (candidateId !== undefined)
    actions.push(
      button(
        '查看变更请求',
        () => perform(async () => tab.openChangeRequest(await source.changeRequestOf(candidateId))),
        false,
        { icon: 'git-pull-request', size: 'xs', testid: 'history-open-request' }
      )
    );
  if (source.feature('create-branch').state === 'available') actions.push(...branchEntry(tab, entry));
  if (source.feature('restore-version').state === 'available') actions.push(...restoreEntry(tab, entry));
  if (content && source.schema()) {
    const full = tab.state.fullData === entry.id;
    actions.push(
      fullDataToggle(full, () => {
        tab.state.fullData = full ? null : entry.id;
        tab.redraw();
      })
    );
  }
  return actions;
}

/** 详情的主体：读到之前占位，离线且没读过时写明需要联网；读到后是改动的记录与字段差异，或只读的完整数据。 */
function detailBody(tab: HistoryTab, entry: Entry, content: CommitContent | undefined): HistoryDetail {
  const schema = tab.source.schema();
  if (!content || !schema) {
    const node = element('div', '', 'p-4');
    node.append(tab.source.online ? loading() : note('需要联网才能读取这个版本的改动', 'history-needs-online'));
    return { element: node, list: null };
  }
  if (tab.state.fullData === entry.id) return { element: fullDataView(content.records, schema), list: null };
  return recordsAndDiff(tab, entry, commitChangesRecords(content, schema));
}

/** 清单里的一条记录：改动清单的最小形状加上显示名。 */
interface ChangedItem extends ChangeRecord {
  readonly title: string;
}

/**
 * 这个版本改动的记录（2026-12-11 起与修改页签共用同一份清单与详情）：左边是按实体分类的清单（树形或列表，虚拟滚动），右边是选中记录的
 * 字段改前与改后；改动的字段在前，其余字段原样列出作上下文。
 */
function recordsAndDiff(tab: HistoryTab, entry: Entry, changes: BranchCommitChanges): HistoryDetail {
  const node = element('div', '', 'grid min-h-0 flex-1 grid-cols-1 @2xl:grid-cols-[16rem_minmax(0,1fr)]');
  if (!changes.records.length) {
    node.append(note('这个版本没有数据变化', 'history-no-records'));
    return { element: node, list: null };
  }
  const { state } = tab;
  // 清单的选择跟着版本走：换了版本从头来（选中第一条、全部展开），视图记在本机、不随版本变
  if (state.listFor !== entry.id) {
    state.listFor = entry.id;
    state.list.selected = null;
    state.list.cursor = null;
    state.list.collapsed.clear();
  }
  const items: ChangedItem[] = changes.records.map(record => ({
    key: record.id,
    entity: record.entity,
    recordId: record.id,
    operation: record.kind,
    title: record.title
  }));
  const chosen = items.some(item => item.key === state.list.selected) ? state.list.selected! : items[0].key;
  const scroller = element('div', '', 'max-h-64 min-h-0 flex-1 overflow-auto @2xl:max-h-none');
  const list = changesList({
    nodes: changeNodes(items, { view: state.list.mode, collapsed: state.list.collapsed, totals: entityTotals(items) }),
    view: state.list.mode,
    label: tx('改动的记录'),
    selectedKey: chosen,
    cursorKey: state.list.cursor,
    nameOf: item => item.title,
    entityName: entity => tx(entityText(entity)),
    handlers: changesListHandlers(state.list, { redraw: tab.redraw, focus: tab.focus }),
    scroller: () => scroller,
    overscan: testLimit('my-changes-overscan', defaultOverscan)
  });
  scroller.append(list.element);
  const column = element('div', '', 'flex min-h-0 min-w-0 flex-col border-base-300 @2xl:border-e');
  const header = element(
    'div',
    '',
    'flex shrink-0 items-center gap-2 border-b border-base-300 bg-base-200/60 ps-3 pe-1 py-1'
  );
  header.append(
    element('p', tx('改动的记录（{v0}）', { v0: items.length }), 'min-w-0 flex-1 truncate text-xs', true),
    changesViewToggle(state.list, tab.redraw)
  );
  column.append(header, scroller);
  const record = changes.records.find(item => item.id === chosen)!;
  const title = element('h3', '', 'min-w-0 text-sm font-semibold');
  title.append(userElement('span', record.title, 'break-all'));
  node.append(
    column,
    recordDetail({
      title,
      entity: tx(entityText(record.entity)),
      operation: record.kind,
      fields: fieldLines(changes.detail(chosen)),
      empty: '没有字段差异'
    })
  );
  return { element: node, list };
}

/** 选中记录的字段：改动的在前（改前与改后），其余字段原样列出作上下文（两边相同）。 */
function fieldLines(detail: BranchRecordDetail | undefined): FieldLine[] {
  if (!detail) return [];
  const changed = new Set(detail.changes.map(change => change.name));
  return [
    ...detail.changes.map(change => ({
      name: change.name,
      label: change.label,
      before: change.before,
      after: change.after,
      changed: true
    })),
    ...detail.fields
      .filter(field => !changed.has(field.name))
      .map(field => ({ name: field.name, label: field.label, before: field.text, after: field.text, changed: false }))
  ];
}

// —— 恢复 ——

/** 恢复入口为什么停用（ADMIN-US-258 AC#2、AC#5）：分支上的版本、尚未拉取、此设备主干的最新版本；可以恢复时为 null。 */
function restoreGate(tab: HistoryTab, entry: Entry) {
  const id = `${tab.id}-restore-reason-${entry.id}`;
  if (entry.group === 'branch' || entry.group === 'incoming-branch')
    return { code: 'branch-version', reason: '分支上的版本不能恢复：只能恢复到主干上的版本', id };
  if (!entry.pulled) return { code: 'not-pulled', reason: '这个版本尚未拉取到此设备：先拉取再恢复', id };
  if (entry.id === tab.source.localMainHead())
    return { code: 'latest', reason: '这就是此设备主干的最新版本，没有需要恢复的改动', id };
  return null;
}

/** 恢复入口（`history-restore`）：可以恢复时打开确认框；尚未拉取时另给拉取入口。 */
function restoreEntry(tab: HistoryTab, entry: Entry): HTMLElement[] {
  const gate = restoreGate(tab, entry);
  const parts = gated('恢复到此版本', () => tab.perform(() => confirmRestore(tab, entry)), gate, {
    icon: 'undo-2',
    size: 'xs',
    testid: 'history-restore'
  });
  if (gate?.code === 'not-pulled')
    parts.push(
      button('拉取', () => tab.perform(() => tab.sync.pull()), false, {
        icon: 'cloud-download',
        tone: 'primary',
        size: 'xs',
        testid: 'history-pull'
      })
    );
  const wrap = element('div', '', 'flex flex-col items-start gap-1');
  wrap.append(...parts);
  return [wrap];
}

/** 「从此版本新建分支」入口（`history-branch`）：只对已拉取的主干版本；停用时写明原因。 */
function branchEntry(tab: HistoryTab, entry: Entry): HTMLElement[] {
  const id = `${tab.id}-branch-reason-${entry.id}`;
  const gate =
    entry.group === 'branch' || entry.group === 'incoming-branch' ?
      { code: 'branch-version', reason: '分支上的版本不能作为起点：只能从主干上的版本新建分支', id }
    : !entry.pulled ? { code: 'not-pulled', reason: '这个版本尚未拉取到此设备：先拉取再新建分支', id }
    : null;
  const parts = gated('从此版本新建分支', () => branchDialog(tab, entry), gate, {
    icon: 'git-branch',
    size: 'xs',
    testid: 'history-branch'
  });
  const wrap = element('div', '', 'flex flex-col items-start gap-1');
  wrap.append(...parts);
  return [wrap];
}

/** 名称对话框（`history-branch-dialog`）：重名、空白时在对话框里写明原因并保留；成功后切到新分支，取消零变化。 */
function branchDialog(tab: HistoryTab, entry: Entry): void {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { dialog, box, close } = modal('从此版本新建分支', {
    icon: 'git-branch',
    description: tx('新分支以「{v0}」为起点，不带任何修改；当前分支的修改留在原处，不会自动推送。', {
      v0: entry.label.text
    })
  });
  dialog.dataset['testid'] = 'history-branch-dialog';
  const name = input('分支名称', '');
  const problem = element('div');
  const submit = async () => {
    try {
      await tab.source.createBranchAt(entry.id, name.control.value, tab.unpushed());
      close();
    } catch (error) {
      if ((error as { code?: unknown }).code === 'unsaved') {
        close();
        queueMicrotask(focusOpenForm);
        return;
      }
      problem.replaceChildren(alert(error instanceof Error ? error.message : '操作失败', 'error'));
    }
  };
  box.append(
    name.wrapper,
    problem,
    modalActions(
      button(
        '取消',
        () => {
          close();
          opener?.focus();
        },
        false,
        { tone: 'ghost', testid: 'history-branch-cancel' }
      ),
      button('新建分支', () => void submit(), false, {
        tone: 'primary',
        icon: 'git-branch',
        testid: 'history-branch-accept'
      })
    )
  );
  dialog.addEventListener('cancel', () => opener?.focus());
  dialog.showModal();
  name.control.focus();
}

/** 本机主干头在云端主干历史（已读到的）里的位置：其上的版本此设备尚未拉取。 */
function pulledFrom(source: MyChangesHistorySource, commits: readonly CommitSummary[], hasEarlier: boolean): number {
  const local = source.localMainHead();
  if (local === null) return 0;
  const index = commits.findIndex(commit => commit.id === local);
  if (index >= 0) return index;
  return local === source.snapshot?.root || hasEarlier ? commits.length : 0;
}

/**
 * 主干历史读到这个版本为止（恢复确认框要数它之后有几个版本）：第一页里没有它就接着读更早的，读到它或读完为止。这里需要云端主干的完整范围，包含尚未拉取的版本。
 *
 * @param source - 历史页签用到的控制器成员
 * @param id - 要恢复的版本
 * @returns 已读到的主干历史；读不到（离线、读取失败）时为 undefined
 */
async function sharedHistoryThrough(source: MyChangesHistorySource, id: string): Promise<HistoryView | undefined> {
  const shared = { branch: 'shared' } as const;
  let view = await source.loadCommitHistory(shared);
  let size = view?.commits.length ?? 0;
  while (view?.hasEarlier && !view.commits.some(commit => commit.id === id)) {
    await source.loadEarlierCommits(shared);
    view = source.commitHistory(shared);
    const next = view?.commits.length ?? 0;
    // 这一页被丢弃了（读取期间头变了、被重置）：再读也读不到，按已读到的数
    if (next <= size) break;
    size = next;
  }
  return view;
}

/**
 * 恢复的确认框（`history-restore-confirm`，ADMIN-US-258 AC#4）：写明会新建一条分支（名称是「恢复到」加这个版本的说明）、会撤销这个版本之后几个
 * 已拉取的版本带来的改动、不改动主干与当前分支、不会自动推送；此设备的主干落后云端时另写落后的版本数并给出先拉取的入口（仍可继续，恢复以此设备
 * 的主干为准）。取消零变化；被未保存的输入拦下时焦点回到那张表单。打开之前先读主干历史（{@link sharedHistoryThrough}）；读不到时数不出
 * 「撤销之后几个版本」，那一句不写。
 */
async function confirmRestore(tab: HistoryTab, entry: Entry): Promise<void> {
  const { source, perform } = tab;
  const shared = await sharedHistoryThrough(source, entry.id);
  // 读主干历史期间页面按 perform 重画过，打开确认框的入口已是新节点：取消之后按焦点键找回它，不能记着点击时的那个旧节点
  const returnFocus = () => tab.focus('history-restore');
  const commits = shared?.commits ?? [];
  const firstPulled = pulledFrom(source, commits, shared?.hasEarlier ?? false);
  const index = commits.findIndex(commit => commit.id === entry.id);
  const { dialog, box, close } = modal('恢复到此版本', { icon: 'undo-2' });
  dialog.dataset['testid'] = 'history-restore-confirm';
  const facts = element('ul', '', 'list-disc space-y-1 pl-5 text-sm');
  const line = (text: string, testid: string) => {
    const item = element('li', text, '', true);
    item.dataset['testid'] = testid;
    facts.append(item);
  };
  line(
    tx('会新建一条分支「{v0}」，数据恢复成这个版本时的样子', { v0: tx('恢复到 {v0}', { v0: entry.label.text }) }),
    'history-restore-name'
  );
  if (index >= 0)
    line(
      tx('会撤销这个版本之后 {v0} 个版本带来的改动', { v0: Math.max(index - firstPulled, 0) }),
      'history-restore-undo'
    );
  line(tx('不改动主干与当前分支，历史一行不少'), 'history-restore-keep');
  line(tx('不会自动推送：恢复出的修改推送并合并后才进入主干'), 'history-restore-push');
  box.append(facts);
  if (firstPulled > 0) {
    const behind = element('div', '', 'space-y-2');
    behind.append(
      element('p', tx('此设备的主干落后云端 {v0} 个版本：恢复以此设备的主干为准', { v0: firstPulled }), '', true),
      button(
        '先拉取',
        () => {
          close();
          return perform(() => tab.sync.pull());
        },
        false,
        { icon: 'cloud-download', size: 'xs', testid: 'history-restore-pull' }
      )
    );
    const warning = alert(behind, 'warning');
    warning.dataset['testid'] = 'history-restore-behind';
    box.append(warning);
  }
  const cancel = button(
    '取消',
    () => {
      close();
      returnFocus();
    },
    false,
    { testid: 'history-restore-cancel' }
  );
  const accept = button(
    '恢复',
    () => {
      close();
      return perform(() => restore(tab, entry));
    },
    false,
    { tone: 'primary', icon: 'undo-2', testid: 'history-restore-accept' }
  );
  box.append(modalActions(cancel, accept));
  dialog.addEventListener('cancel', returnFocus);
  dialog.showModal();
}

/** 确认之后恢复：被未保存的输入拦下时焦点回到那张表单（AC#6）。 */
async function restore(tab: HistoryTab, entry: Entry): Promise<void> {
  try {
    await tab.source.restoreVersion(entry.id, entry.label.text, tab.unpushed());
  } catch (error) {
    if ((error as { code?: unknown }).code === 'unsaved') queueMicrotask(focusOpenForm);
    throw error;
  }
}

// —— 小件 ——

/**
 * 做不了时保留、可聚焦的入口：`aria-disabled`，原因写在入口下方并经 `aria-describedby` 读出，原因码记在 `data-disabled-reason`，点击不执行。
 * 可以做时就是普通按钮。
 */
function gated(
  text: string,
  action: () => void | Promise<unknown>,
  gate: { readonly code: string; readonly reason: string; readonly id: string } | null,
  options: ButtonOptions & { readonly testid: string }
): HTMLElement[] {
  const node = button(text, () => (gate ? undefined : action()), false, options);
  node.dataset['focusKey'] = options.testid;
  if (!gate) return [node];
  const reason = element('p', gate.reason, 'text-xs text-base-content/70');
  reason.id = gate.id;
  reason.dataset['testid'] = `${options.testid}-reason`;
  reason.dataset['code'] = gate.code;
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', reason.id);
  node.dataset['disabledReason'] = gate.code;
  node.title = tx(gate.reason);
  node.classList.add('btn-disabled', 'pointer-events-auto');
  return [node, reason];
}

function note(text: string, testid: string): HTMLElement {
  const node = element('p', text, 'px-3 py-2 text-xs text-base-content/70');
  node.dataset['testid'] = testid;
  return node;
}
