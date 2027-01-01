/**
 * 「分支」页（ADMIN-US-253，`/branches`）：协作包里的一份原生 DOM，约定同 `mountMyChanges()`——自己订阅数据来源、自己重绘，返回卸载函数；
 * 三端由同一个工作台宿主挂它（路由清单的 `branches` 段），不各写一份。版式照 GitHub 的 branches 页（`branch-cells.ts` 画一行里的各列）。
 *
 * @remarks
 * 页头是一条顶栏（照实体页的工具条，2026-12-08 用户拍板）：左边标题「分支」，右边搜索框（`branches-search`，按名称过滤各分区，大小写
 * 不敏感）与主题色的「新建分支」（`branches-new`，同分支菜单里「新建分支…」的同一个对话框与判定，没有这项权限时不出现）；顶栏吸顶固定在
 * 滚动容器顶并占满页面宽度，下面的内容左右留出边距、随页面滚动。下面大屏是两栏：左侧页签竖排菜单（`branches-tab`，`data-tab` 取
 * `overview`、`mine`、`team`、`archived`、`all`，页面内状态、不进地址，`aria-orientation="vertical"`，吸顶在顶栏之下不随右栏滚动），
 * 右侧是分区内容；窄屏单列排布，页签是横排页签条、分区内容在下。概览依次是四个 Box：主干（`branches-trunk`）、我的分支（`branches-mine`）、
 * 团队分支（`branches-team`）与已归档（`branches-archived`），照旧全部列出、不截断；其余页签只显示对应的那一个，「全部」是我的、团队
 * 与全部成员的已归档。每个 Box 顶部是浅灰底的表头行，下面是表格行。
 *
 * 每行 `branch-row` 带 `data-branch-id`、`data-branch-state` 与 `data-current`，列为名称（胶囊、当前所在、状态、未推送）、更新（最近推送）、
 * 落后与领先（双向细条）、关联的变更请求与行内动作；数字的可访问名称带单位，超过 100 写「100+」。行内动作 `branch-row-<动作>` 是图标按钮
 * （接收与拒绝保留文字），停用的保留、可聚焦，`aria-disabled` 加读得出的原因与出路（`aria-description`）。改名与删除各有一个对话框：改名
 * 写明空白与重名的原因、名称不变；删除写明分支名、将丢失的未推送项数、已登记分支云端的版本会保留与删除后不能撤销，取消零变化。
 *
 * 团队分支（ADMIN-US-254）：`branches-team` 列出同事已推送、审核中的分支，行多所有者（`data-owner-id`），只读——查看改动，待我接收时有
 * 接收与拒绝；离线时写明需要联网才能刷新，本次会话读到过的行保留并标明读取时间。「已归档」分区带「我的 / 全部成员」筛选
 * （`branches-archived-filter`，在该 Box 表头右侧），切到全部成员时同事的已归档、已合并、已被接替的分支只读列出。待接收的移交在行上标
 * `data-transfer-pending`（`outgoing` 我发起、`incoming` 待我接收）。移交对话框见 `branch-transfer.ts`。
 *
 * 查看改动：已登记的分支（我的与同事的）打开同一个只读面板（`branch-changes.ts`），三端一样、地址不变。
 *
 * 新建变更请求（D-33，照 GitHub 的 New pull request）：变更请求一列里，我的已推送分支（行带 `newRequest`）在已有的状态链接旁放文字按钮
 * 「新建变更请求」（`branch-row-new-request`，`data-mode` 取 `submit` 或 `request-merge`，升级前未送审的那一条带 `data-draft-id`）：点了打开
 * 送审对话框，送出去了（或另一个标签页先送审了）就打开那条变更请求（`/pull/<标识>`），取消与失败留在原处。没有推送过版本、离线时按钮保留、
 * 停用并读出原因与出路；有审核中、已合并的变更请求的行没有这个按钮。
 */
import { CollaborationError } from '../model.js';
import {
  divergenceCell,
  keepFocusDisabled,
  namePill,
  pillClass,
  requestCell,
  smallAvatar,
  stateBadge,
  tableColumns,
  unpushedBadge,
  updatedCell
} from './branch-cells.js';
import { branchChangesPanel } from './branch-changes.js';
import { openNewBranchDialog } from './branch-chip.js';
import type { BranchRow, BranchRowAction, BranchRowEntry, BranchRows } from './branch-list.js';
import type { BranchesSource } from './branch-management.js';
import { transferDialog } from './branch-transfer.js';
import { changeRequestPath } from './change-request-path.js';
import {
  alert,
  button,
  dangerIconClass,
  element,
  input,
  keepTabs,
  modal,
  modalActions,
  tabList,
  withUserContent,
  type ButtonTone
} from './elements.js';
import { dateTime } from './format.js';
import { icon, type IconName } from './icons.js';
import { steadyPaint } from './press-hold.js';
import { focusOpenForm } from './space-leave.js';
import type { MobileSignal } from './sync-group.js';
import { tx, useTranslation, type Translate } from './translate.js';

export { branchStateLabels } from './branch-cells.js';

/** 挂载分支页的选项。 */
export interface BranchesViewOptions {
  /** 数据与动作（生产里是 `BranchManagement`） */
  readonly source: BranchesSource;
  /** 执行一个动作：失败交给控制器统一提示（含结果不确定进需要处理）；不给时直接执行 */
  readonly perform?: (work: () => Promise<unknown>) => Promise<void>;
  /** 站内导航（打开变更请求） */
  readonly navigate: (path: string) => void;
  /** 移动端判定：为真时页签与搜索框在分区内容之上单列排布，否则页签与搜索框在左侧栏、分区内容在右侧（2026-12-08 用户拍板） */
  readonly mobile?: MobileSignal;
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/** 页签：概览、我的、团队分支、已归档、全部（页面内状态，不进地址）。 */
type BranchesTab = 'overview' | 'mine' | 'team' | 'archived' | 'all';

const tabs: readonly { readonly id: BranchesTab; readonly label: string }[] = [
  { id: 'overview', label: '概览' },
  { id: 'mine', label: '我的' },
  { id: 'team', label: '团队分支' },
  { id: 'archived', label: '已归档' },
  { id: 'all', label: '全部' }
];

/** 行内动作的文字：图标按钮的可访问名称与悬停提示，文字按钮的文字。 */
const actionLabels: Readonly<Record<BranchRowAction, string>> = {
  switch: '切换',
  rename: '改名…',
  archive: '归档',
  restore: '恢复',
  delete: '删除…',
  changes: '查看改动',
  transfer: '移交…',
  'transfer-cancel': '撤回移交',
  'transfer-accept': '接收',
  'transfer-decline': '拒绝'
};

/** 行内动作的 testid（功能权限表登记的入口按字面量写出，`space-features.spec.ts` 的登记完整性扫描据此找到它们）。 */
const actionTestids: Readonly<Record<BranchRowAction, string>> = {
  switch: 'branch-row-switch',
  rename: 'branch-row-rename',
  archive: 'branch-row-archive',
  restore: 'branch-row-restore',
  delete: 'branch-row-delete',
  changes: 'branch-row-changes',
  transfer: 'branch-row-transfer',
  'transfer-cancel': 'branch-row-transfer-cancel',
  'transfer-accept': 'branch-row-transfer-accept',
  'transfer-decline': 'branch-row-transfer-decline'
};

/** 行内动作的外观：图标按钮（lucide 的图标），接收与拒绝是需要显眼的文字按钮。 */
const actionLooks: Readonly<
  Record<BranchRowAction, { readonly icon?: IconName; readonly tone: ButtonTone; readonly className?: string }>
> = {
  switch: { icon: 'arrow-right-left', tone: 'ghost' },
  rename: { icon: 'pencil', tone: 'ghost' },
  archive: { icon: 'archive', tone: 'ghost' },
  restore: { icon: 'archive-restore', tone: 'ghost' },
  delete: { icon: 'trash-2', tone: 'ghost', className: dangerIconClass },
  changes: { icon: 'file-diff', tone: 'ghost' },
  transfer: { icon: 'user-round-plus', tone: 'ghost' },
  'transfer-cancel': { icon: 'undo-2', tone: 'ghost' },
  'transfer-accept': { tone: 'success' },
  'transfer-decline': { tone: 'default' }
};

/** 已归档分区的筛选（ADMIN-US-254）：只看我的，或全部成员。 */
type ArchivedFilter = 'mine' | 'all';

/** 一个分区（GitHub 的 Box）：圆角、1 像素边框，顶部是浅灰底的表头行。 */
const boxClass = 'overflow-hidden rounded-box border border-base-300 bg-base-100';

/** 一行的样式：窄屏是卡片（名称一行、数字一行、动作一行），宽屏是网格里的一行。 */
const rowClass = [
  'flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-base-200/50 focus-within:bg-base-200/50 data-[current=true]:bg-primary/5 @min-[57rem]:min-h-12 @min-[57rem]:py-2',
  tableColumns
].join(' ');

/**
 * 挂载分支页。
 *
 * @param host - 容器元素
 * @param options - 数据来源、导航与翻译
 * @returns 卸载函数
 */
export function mountBranches(host: HTMLElement, options: BranchesViewOptions): () => void {
  useTranslation(options.translate);
  const { source } = options;
  const perform = options.perform ?? (async (work: () => Promise<unknown>) => void (await work()));
  let disposed = false;
  let tab: BranchesTab = 'overview';
  let archivedFilter: ArchivedFilter = 'mine';
  /** 搜索词（去掉首尾空白、转小写）：不空时每个分区只列名称含它的分支。 */
  let query = '';

  // 外壳只建一次：重绘只换页头文字与按钮、页签与分区，搜索框留在原处（输入法组字与光标不被打断）
  const page = element('div', '', '@container flex min-w-0 flex-col gap-4');
  page.dataset['testid'] = 'branches-page';
  // 顶栏（照实体页的工具条）：左边标题，右边搜索框与「新建分支」；吸顶固定在滚动容器顶（2026-12-08 用户拍板），下面内容滚动。
  // 窄容器（页面左右收窄）里改成两行：标题与「新建分支」一行，搜索框占满下面一行，标题不会挤到搜索框下一行去
  const header = element(
    'header',
    '',
    'border-base-300 sticky top-0 z-20 grid min-h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b bg-base-100 px-4 py-1 md:px-6 @lg:flex @lg:flex-wrap @lg:items-center @lg:gap-2'
  );
  const titleHost = element('div', '', 'flex shrink-0 items-center gap-2 text-sm');
  const search = searchBox(text => {
    query = text.trim().toLowerCase();
    paintPanel();
  });
  const searchHost = element('div', '', 'col-span-2 w-full min-w-0 @lg:col-auto @lg:ms-auto @lg:w-72');
  searchHost.append(search.node);
  const createHost = element(
    'div',
    '',
    'col-start-2 row-start-1 flex items-center gap-2 justify-self-end @lg:col-auto @lg:row-auto @lg:justify-self-auto'
  );
  header.append(titleHost, searchHost, createHost);
  const tabsHost = element('div', '', 'border-b border-base-300');
  // 分区自己是容器：一行放不放得下表格的各列，量的是这一栏，不是连同左侧页签的整页
  const panel = element('div', '', '@container flex min-w-0 flex-col gap-4');
  panel.id = 'branches-panel';
  panel.setAttribute('role', 'tabpanel');
  // 大屏：页签（竖排菜单，吸顶）在左侧栏，分区内容在右侧；窄屏：单列排布，页签、内容依次往下
  const aside = element('aside', '', 'flex min-w-0 flex-col gap-3');
  aside.append(tabsHost);
  const columns = element('div', '', 'flex min-w-0 flex-col gap-4');
  columns.append(aside, panel);
  page.append(header, columns);
  host.replaceChildren(page);

  const matches = (name: string) => !query || name.toLowerCase().includes(query);
  const draw = () => {
    if (disposed) return;
    const focused = focusedKey();
    const wide = !options.mobile?.value;
    columns.className =
      wide ?
        'grid min-w-0 items-start gap-4 px-4 md:grid-cols-[13rem_minmax(0,1fr)] md:px-6'
      : 'flex min-w-0 flex-col gap-4 px-4 md:px-6';
    aside.className = wide ? 'md:sticky md:top-14 flex min-w-0 flex-col gap-3' : 'flex min-w-0 flex-col gap-3';
    tabsHost.className = wide ? '' : 'border-b border-base-300';
    search.retitle();
    paintHeading();
    paintTabs(wide);
    paintPanel();
    restoreFocus(focused);
  };
  /** 重绘前焦点所在的按钮（带 `data-focus-key`）：重绘之后把焦点还给同一个。 */
  function focusedKey(): string | null {
    const active = document.activeElement;
    return active instanceof HTMLElement && host.contains(active) ? (active.dataset['focusKey'] ?? null) : null;
  }
  function restoreFocus(key: string | null): void {
    if (!key) return;
    [...host.querySelectorAll<HTMLElement>('[data-focus-key]')].find(node => node.dataset['focusKey'] === key)?.focus();
  }
  /** 页头：标题与「新建分支」（功能权限表放行时才有）。 */
  function paintHeading(): void {
    titleHost.replaceChildren(element('h2', '分支', 'font-medium whitespace-nowrap'));
    const nodes: HTMLElement[] = [];
    if (source.newBranch()) {
      const create = button('新建分支', () => void newBranch(), false, {
        tone: 'primary',
        icon: 'plus',
        testid: 'branches-new'
      });
      create.dataset['focusKey'] = 'new';
      nodes.push(create);
    }
    createHost.replaceChildren(...nodes);
  }
  /** 页签：大屏是左侧竖排菜单，窄屏是横排页签条；键盘移动之后把焦点放到新选中的页签上。 */
  function paintTabs(wide: boolean): void {
    const list = tabList(
      '分支视图',
      'branches',
      tabs,
      tab,
      (id, focus) => {
        tab = id;
        paint.now();
        if (focus) tabsHost.querySelector<HTMLElement>(`[data-tab="${id}"]`)?.focus();
      },
      wide
    );
    list.querySelectorAll<HTMLElement>('[role="tab"]').forEach((node, index) => {
      const { id } = tabs[index]!;
      node.dataset['testid'] = 'branches-tab';
      node.dataset['tab'] = id;
      node.dataset['focusKey'] = `tab:${id}`;
    });
    keepTabs(tabsHost, list);
  }
  function paintPanel(): void {
    panel.setAttribute('aria-labelledby', `branches-tab-${tab}`);
    const layout = sections(source.rows());
    panel.replaceChildren(...layout[tab]().filter(node => node !== null));
  }
  /** 每个页签显示的分区：概览是四个，其余只有对应的那一个，「全部」是我的、团队与全部成员的已归档。 */
  function sections(rows: BranchRows): Record<BranchesTab, () => (HTMLElement | null)[]> {
    const mine = () => box('branches-mine', '我的分支', '还没有分支', rows.mine);
    const team = () => box('branches-team', '团队分支', '同事还没有已推送的分支', rows.team, { note: teamNote() });
    const archived = () => {
      const everyone = tab === 'all' || archivedFilter === 'all';
      const list = everyone ? [...rows.archived, ...rows.teamArchived] : rows.archived;
      return box('branches-archived', '已归档', '没有已归档的分支', list, {
        control: tab === 'all' ? null : archivedFilterNode()
      });
    };
    return {
      overview: () => [trunkBox(), mine(), team(), archived()],
      mine: () => [mine()],
      team: () => [team()],
      archived: () => [archived()],
      all: () => [mine(), team(), archived()]
    };
  }
  /** 「新建分支」：打开同分支菜单里「新建分支…」的对话框；有未保存的输入时与分支菜单同样拦下，焦点回到表单（ADMIN-US-249 AC#19）。 */
  async function newBranch(): Promise<void> {
    const creation = source.newBranch();
    if (!creation) return;
    try {
      creation.ensureSaved();
    } catch (error) {
      await perform(() => Promise.reject(error));
      return focusOpenForm();
    }
    await openNewBranchDialog(creation).catch((error: unknown) => perform(() => Promise.reject(error)));
  }
  /** 一个分区：表头行（标题、数量、列标题、右侧的筛选），说明，然后是行；没有行（或搜索不到）时写明。 */
  function box(
    testid: string,
    title: string,
    empty: string,
    rows: readonly BranchRow[],
    extra: { readonly control?: HTMLElement | null; readonly note?: HTMLElement | null } = {}
  ): HTMLElement {
    const shown = rows.filter(row => matches(row.name));
    const node = element('section', '', boxClass);
    node.dataset['testid'] = testid;
    node.setAttribute('aria-labelledby', `${testid}-title`);
    node.append(boxHeader(testid, title, { count: shown.length, control: extra.control ?? null, columns: true }));
    if (extra.note) node.append(extra.note);
    if (!shown.length) {
      node.append(element('p', query ? '没有匹配的分支' : empty, 'px-4 py-6 text-sm text-base-content/70'));
      return node;
    }
    node.append(rowList(shown.map(rowNode)));
    return node;
  }
  /**
   * 主干一行（GitHub 的默认分支）：「主干」加「默认」标签；停在主干位置时写「当前所在」，否则有「切换」。搜索词对不上「主干」时整个
   * 分区不出现。
   */
  function trunkBox(): HTMLElement | null {
    if (!matches(tx('主干'))) return null;
    const { current } = source.trunk();
    const node = element('section', '', boxClass);
    node.dataset['testid'] = 'branches-trunk';
    node.setAttribute('aria-labelledby', 'branches-trunk-title');
    const line = element(
      'li',
      '',
      'flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 transition-colors hover:bg-base-200/50 data-[current=true]:bg-primary/5'
    );
    line.dataset['testid'] = 'branches-trunk-row';
    line.dataset['current'] = String(current);
    line.append(
      element('span', '主干', pillClass),
      element('span', '默认', 'badge badge-sm badge-outline whitespace-nowrap')
    );
    if (current) line.append(currentMark('branches-trunk-current'));
    else line.append(trunkSwitch());
    node.append(boxHeader('branches-trunk', '主干', { count: null, control: null, columns: false }), rowList([line]));
    return node;
  }
  function trunkSwitch(): HTMLElement {
    const control = button('切换', () => perform(() => source.switchToTrunk()), false, {
      tone: 'ghost',
      size: 'xs',
      icon: 'arrow-right-left',
      iconOnly: true,
      testid: 'branches-trunk-switch'
    });
    control.dataset['focusKey'] = 'trunk:switch';
    const holder = element('span', '', 'ms-auto');
    holder.append(control);
    return holder;
  }
  /**
   * 团队分支的离线说明（ADMIN-US-254 AC#3）：离线时写明需要联网才能刷新；本次会话读到过时另写读取时间，从未读到过只有这句说明。
   */
  function teamNote(): HTMLElement | null {
    if (source.online()) return null;
    const at = source.teamReadAt();
    const note = element(
      'p',
      at === null ?
        tx('需要联网才能刷新团队分支')
      : tx('需要联网才能刷新团队分支；下面是 {v0} 读到的', { v0: dateTime(new Date(at).toISOString()) }),
      'border-b border-base-300 px-4 py-2 text-sm text-base-content/70',
      true
    );
    note.dataset['testid'] = 'branches-team-offline';
    note.setAttribute('role', 'note');
    return note;
  }
  /** 已归档分区的筛选（ADMIN-US-254 AC#1）：我的 / 全部成员，在该 Box 表头右侧。 */
  function archivedFilterNode(): HTMLElement {
    const group = element('div', '', 'join');
    group.dataset['testid'] = 'branches-archived-filter';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', tx('已归档的筛选'));
    const choices: [ArchivedFilter, string][] = [
      ['mine', '我的'],
      ['all', '全部成员']
    ];
    for (const [value, label] of choices) {
      const choice = button(
        label,
        () => {
          archivedFilter = value;
          paint.now();
        },
        false,
        { tone: archivedFilter === value ? 'primary' : 'ghost', size: 'xs' }
      );
      choice.classList.add('join-item');
      choice.dataset['filter'] = value;
      choice.dataset['focusKey'] = `filter:${value}`;
      choice.setAttribute('aria-pressed', String(archivedFilter === value));
      group.append(choice);
    }
    return group;
  }
  function rowNode(row: BranchRow): HTMLElement {
    const node = element('li', '', rowClass);
    node.dataset['testid'] = 'branch-row';
    node.dataset['branchId'] = row.id;
    node.dataset['branchState'] = row.state;
    node.dataset['current'] = String(row.current);
    node.dataset['ownerId'] = row.ownerId;
    if (row.transferPending) node.dataset['transferPending'] = row.transferPending;
    node.append(
      nameCell(row),
      updatedCell(row.pushedAt, source.personName(row.ownerId)),
      divergenceCell(row.ahead, row.behind),
      requestCell(
        row,
        source.requestPath(row),
        path => options.navigate(path),
        () => newRequest(row)
      ),
      actionsCell(row)
    );
    return node;
  }
  /** 「新建变更请求」：打开送审对话框并送出，送出去了（或另一个标签页先送审了）就打开那条变更请求；取消与失败不导航。 */
  function newRequest(row: BranchRow): Promise<void> {
    return perform(async () => {
      const id = await source.newRequest(row);
      if (id) options.navigate(changeRequestPath(id));
    });
  }
  /** 「分支」一列：名称胶囊、当前所在、状态、未推送；下面一行小字是所有者（团队分支）、移交的标注。 */
  function nameCell(row: BranchRow): HTMLElement {
    const team = row.partition === 'team' || row.partition === 'team-archived';
    const cell = element('div', '', 'flex min-w-0 basis-full flex-col gap-1 @min-[57rem]:basis-auto');
    const line = element('div', '', 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1');
    line.append(namePill(row.name, `copy:${row.id}`));
    if (row.current) line.append(currentMark('branch-row-current'));
    line.append(stateBadge(row.state));
    if (!team && row.unpushed) line.append(unpushedBadge(row.unpushed));
    cell.append(line);
    const notes = [team ? ownerNote(row) : null, ...handoverNotes(row), pendingNote(row)].filter(note => note !== null);
    if (!notes.length) return cell;
    // 标注里的邮箱可能比这一列还长：在邮箱中间折行，不伸到旁边的列
    const meta = element(
      'div',
      '',
      'flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-base-content/70 wrap-anywhere'
    );
    meta.append(...notes);
    cell.append(meta);
    return cell;
  }
  /**
   * 我的分支行上移交来的标注（ADMIN-US-254 AC#4，同分支菜单）：移交自谁（`branch-row-transferred-from`），此设备还没有它时「未取回」
   * （`branch-row-unfetched`，切过去时先取回它的云端版本）。
   */
  function handoverNotes(row: BranchRow): HTMLElement[] {
    const notes: HTMLElement[] = [];
    if (row.transferredFrom) {
      const from = withUserContent('移交自 {v0}', { v0: source.personName(row.transferredFrom) }, 'v0');
      from.dataset['testid'] = 'branch-row-transferred-from';
      notes.push(from);
    }
    if (row.registered && !row.fetched && row.partition === 'mine') {
      const unfetched = element('span', '未取回');
      unfetched.dataset['testid'] = 'branch-row-unfetched';
      notes.push(unfetched);
    }
    return notes;
  }
  /** 待接收的移交在行上的说明（ADMIN-US-254 AC#4）：我发起的写「待某人接收」，待我接收的写「待你接收」。 */
  function pendingNote(row: BranchRow): HTMLElement | null {
    if (!row.transferPending || !row.transferTo) return null;
    const node =
      row.transferPending === 'incoming' ?
        element('span', '待你接收', 'font-medium')
      : withUserContent('待 {v0} 接收', { v0: source.personName(row.transferTo) }, 'v0', 'font-medium');
    node.dataset['testid'] = 'branch-row-transfer-state';
    return node;
  }
  /** 同事分支的所有者（ADMIN-US-254 AC#1）：小头像加「所有者：邮箱」，已离开的成员写明；这一列放不下时截断，悬停读到全文。 */
  function ownerNote(row: BranchRow): HTMLElement {
    const name = source.personName(row.ownerId);
    const owner = withUserContent('所有者：{v0}', { v0: name }, 'v0', 'truncate');
    owner.dataset['testid'] = 'branch-row-owner';
    owner.title = owner.textContent;
    const node = element('span', '', 'inline-flex max-w-full min-w-0 items-center gap-1');
    node.append(smallAvatar(name, 'sm'), owner);
    return node;
  }
  /** 行尾的动作：图标按钮，窄屏里单独一行靠左，宽屏里靠右。 */
  function actionsCell(row: BranchRow): HTMLElement {
    if (!row.actions.length) return element('div', '', 'hidden @min-[57rem]:block');
    const cell = element(
      'div',
      '',
      'flex basis-full flex-wrap items-center justify-start gap-1 @min-[57rem]:basis-auto @min-[57rem]:justify-end'
    );
    cell.append(...row.actions.map(entry => actionButton(row, entry)));
    return cell;
  }
  function actionButton(row: BranchRow, entry: BranchRowEntry): HTMLElement {
    const look = actionLooks[entry.action];
    const node = button(actionLabels[entry.action], () => run(row, entry.action), false, {
      tone: look.tone,
      size: 'xs',
      testid: actionTestids[entry.action],
      ...(look.icon && { icon: look.icon, iconOnly: true }),
      ...(look.className && { className: look.className })
    });
    node.dataset['action'] = entry.action;
    node.dataset['focusKey'] = `row:${row.id}:${entry.action}`;
    // 停用但保留焦点：读屏读出原因与出路，点击不执行（ADMIN-US-227 的保留焦点的停用写法，同「新建变更请求」按钮）
    return entry.blocked ? keepFocusDisabled(node, entry.blocked) : node;
  }
  function run(row: BranchRow, action: BranchRowAction): Promise<void> | void {
    if (action === 'rename') return renameDialog(row);
    if (action === 'delete') return deleteDialog(row);
    if (action === 'changes') return viewChanges(row);
    if (action === 'transfer')
      return transferDialog({
        row,
        recipients: source.recipients(row),
        confirm: toId => perform(() => source.transfer(row, toId))
      });
    return perform(() => direct[action](row));
  }
  /** 查看改动：已登记的分支（我的与同事的）在只读面板里看（ADMIN-US-253、ADMIN-US-254 AC#1）。 */
  function viewChanges(row: BranchRow): Promise<void> {
    return perform(async () => branchChangesPanel(source.changes(row)));
  }
  const direct: Readonly<
    Record<
      'switch' | 'archive' | 'restore' | 'transfer-cancel' | 'transfer-accept' | 'transfer-decline',
      (row: BranchRow) => Promise<void>
    >
  > = {
    switch: row => source.switchTo(row),
    archive: row => source.archive(row),
    restore: row => source.restore(row),
    'transfer-cancel': row => source.cancelTransfer(row),
    'transfer-accept': row => source.answerTransfer(row, true),
    'transfer-decline': row => source.answerTransfer(row, false)
  };
  function renameDialog(row: BranchRow): void {
    const { dialog, box, close } = modal('改名', { icon: 'git-branch' });
    dialog.dataset['testid'] = 'branch-row-dialog';
    const name = input('分支名称', row.name);
    const problem = element('div');
    const save = button('保存名称', () => submit(), false, { tone: 'primary' });
    save.dataset['action'] = 'save';
    box.append(name.wrapper, problem, modalActions(button('取消', close, false, { tone: 'ghost' }), save));
    // 回车等同点「保存名称」：确认改名；输入法里选词的回车不算，提交中（按钮已禁用）不再重复提交
    name.control.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      save.click();
    });
    async function submit(): Promise<void> {
      try {
        await source.rename(row, name.control.value);
        close();
      } catch (error) {
        // 空白与重名写在对话框里、名称不变；其余（结果不确定、被服务端拒绝）关掉对话框交给统一的失败提示
        if (error instanceof CollaborationError && (error.code === 'invalid' || error.code === 'conflict')) {
          problem.replaceChildren(alert(error.message, 'error'));
          return;
        }
        close();
        await perform(() => Promise.reject(error));
      }
    }
    dialog.showModal();
    name.control.focus();
  }
  function deleteDialog(row: BranchRow): void {
    const { dialog, box, close } = modal('删除分支', { icon: 'trash-2' });
    dialog.dataset['testid'] = 'branch-delete-confirm';
    const lines = [withUserContent('删除分支「{v0}」', { v0: row.name }, 'v0', 'font-medium')];
    if (row.unpushed) lines.push(element('span', tx('将丢失 {v0} 项未推送的修改', { v0: row.unpushed }), '', true));
    if (row.registered) lines.push(element('span', '云端已有的版本会保留'));
    lines.push(element('span', '删除后不能撤销'));
    const body = element('div', '', 'flex flex-col gap-1 text-sm');
    for (const line of lines) {
      line.dataset['testid'] = 'branch-delete-line';
      body.append(line);
    }
    const accept = button(
      '删除',
      async () => {
        close();
        await perform(() => source.remove(row));
      },
      false,
      { tone: 'danger' }
    );
    accept.dataset['action'] = 'delete';
    const cancel = button('取消', close, false, { tone: 'ghost' });
    cancel.dataset['action'] = 'cancel';
    box.append(body, modalActions(cancel, accept));
    dialog.showModal();
    cancel.focus();
  }
  // 各行随每次变化换成新的元素：指针按着时推迟到松开，不吞掉这次点击
  const paint = steadyPaint(draw, host);
  const unsubscribe = source.subscribe(paint.follow);
  const unsubscribeLanguage = options.subscribeLanguage?.(paint.follow);
  const unsubscribeMobile = options.mobile?.subscribe(paint.follow);
  paint.now();
  void perform(() => source.refreshOverview());
  return () => {
    disposed = true;
    paint.dispose();
    unsubscribe();
    unsubscribeLanguage?.();
    unsubscribeMobile?.();
    host.replaceChildren();
  };
}

/** 「当前所在」标记（行与主干一行共用）。 */
function currentMark(testid: string): HTMLElement {
  const mark = element('span', '当前所在', 'badge badge-sm badge-primary whitespace-nowrap');
  mark.dataset['testid'] = testid;
  return mark;
}

/** 行列表：语义列表，行间细分隔线。 */
function rowList(rows: readonly HTMLElement[]): HTMLElement {
  const list = element('ul', '', 'divide-y divide-base-300');
  list.setAttribute('role', 'list');
  list.append(...rows);
  return list;
}

/**
 * 分区的表头行（浅灰底）：标题（分区的可访问名称）与数量，宽屏里依次是「更新」「落后 | 领先」「变更请求」的列标题（对辅助技术隐藏，
 * 每个单元格自己写明含义），右侧放筛选；窄屏里列标题不出现。
 */
function boxHeader(
  testid: string,
  title: string,
  options: { readonly count: number | null; readonly control: HTMLElement | null; readonly columns: boolean }
): HTMLElement {
  const header = element(
    'header',
    '',
    options.columns ?
      `flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-base-300 bg-base-200 px-4 py-2 text-xs font-medium text-base-content/70 ${tableColumns}`
    : 'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-base-300 bg-base-200 px-4 py-2 text-xs font-medium text-base-content/70'
  );
  const heading = element('div', '', 'flex min-w-0 items-center gap-2');
  const name = element('h2', title, 'text-sm font-semibold whitespace-nowrap text-base-content');
  name.id = `${testid}-title`;
  heading.append(name);
  if (options.count !== null)
    heading.append(
      element('span', String(options.count), 'badge badge-sm border-0 bg-base-content/10 text-base-content', true)
    );
  header.append(heading);
  if (options.columns) {
    for (const [text, className] of [
      ['更新', 'hidden @min-[57rem]:block'],
      ['落后 | 领先', 'hidden text-center @min-[57rem]:block'],
      ['变更请求', 'hidden @min-[57rem]:block']
    ]) {
      const column = element('span', text, className);
      column.setAttribute('aria-hidden', 'true');
      header.append(column);
    }
  }
  if (options.control) {
    const control = element('div', '', 'ms-auto flex justify-end');
    control.append(options.control);
    header.append(control);
  }
  return header;
}

/**
 * 搜索框（`branches-search`）：带放大镜的输入框。输入法组字期间不过滤，组字结束再过滤；占位与可访问名称随界面语言重写（`retitle`）。
 */
function searchBox(change: (text: string) => void): { node: HTMLElement; retitle: () => void } {
  const label = element('label', '', 'input input-sm flex w-full max-w-xs items-center gap-2');
  const control = element('input', '', 'grow');
  control.type = 'search';
  control.autocomplete = 'off';
  control.dataset['testid'] = 'branches-search';
  label.append(icon('search', 'size-4 opacity-60'), control);
  let composing = false;
  control.addEventListener('compositionstart', () => {
    composing = true;
  });
  control.addEventListener('compositionend', () => {
    composing = false;
    change(control.value);
  });
  control.addEventListener('input', () => {
    if (!composing) change(control.value);
  });
  const retitle = () => {
    control.placeholder = tx('搜索分支…');
    control.setAttribute('aria-label', tx('搜索分支'));
  };
  return { node: label, retitle };
}
