/**
 * 「我的修改」页（ADMIN-US-231，D-26 第 5 项；2026-12-08 起照 GitHub Desktop 与历史页合成一页）：工作台路由 `/my-changes` 上的一份原生 DOM，
 * 由协作界面按分区挂载。
 *
 * @remarks
 * 照 GitHub Desktop 的仓库窗口：没有页头栏（2026-12-08 用户拍板：当前分支与上次检查时间不占页头，分支状态在分支菜单里），
 * 内容也不套一层圆角框、直接铺在页面上（2026-12-08 用户拍板：像是切入到整体一样）；
 * 有需要处理的条目时上面是需要处理（标题与数量、条目卡片与最近一个动作的结果，没有条目时整块不出现），下面是左右两栏。左栏上方是
 * 「修改」「历史」两个页签（`role="tablist"`，方向键切换，当前页签写在地址的路径里：`/my-changes` 是修改，`/my-changes/history` 是历史，
 * 2026-12-11 用户要求页签用路径，外壳页签栏里两者共用一个页签）：修改页签是筛选栏（筛选框，右边依次是「放弃修改」与树形 / 列表切换）、
 * 按实体分类的记录清单（没有「N 项修改」表头，条数看页签与侧栏上的徽标）与底部的推送框（推送说明与按钮，与顶栏同一个判定）；历史页签是当前分支的版本与待拉取的版本（`my-changes-history.ts`，取代单独的历史页）。
 * 右栏是选中那一行的详情：修改页签是字段的改前与改后，详情顶部最右边是「查看这个版本的完整数据」与「隐藏相同项」开关（2026-12-11 用户拍板），
 * 没有修改时是「没有未推送的修改」与建议的下一步；历史页签是选中版本的详情。两个页签的改动清单（分类）与记录详情是同一份组件
 * （`my-changes-list.ts`、`my-changes-detail.ts`）。
 * 外壳的移动端判定为真时只有一栏：先列表，点一行进入详情，详情上有返回列表的入口，返回后焦点回到那一行；列表与详情不同屏，
 * 「隐藏相同项」改在筛选栏里（全部收起之后没有记录可点，开关不能只放在详情里）。
 *
 * 数字一律读同步工作台内核的快照（↑N、↓N、需要处理条目），页面自己不算数；逐行清单经 `my-changes-data.ts` 读取。
 * 推送框的按钮与顶栏同步按钮同一个判定：有待拉取的版本时先是拉取（按钮上写要拉取几个版本），其余是推送（按钮上只有「推送到 〈分支〉」，不写还有几项修改，
 * 2026-12-11 用户拍板），都没有时推送停用并写明原因。这一页就是推送用的提交页
 * （2026-12-10 用户拍板）：清单与字段的改前 → 改后就在页面上，说明框预填自动摘要；推送框只有说明框、推送按钮与停用原因，不再有推送前的提示
 * 与目的地说明（用户 2026-12-10：信息太密集，简化）。顶栏的「推送」在任何页面上都不跳转，而是弹出推送弹窗（`push-dialog.ts`），里面挂的就是这一页的
 * 提交视图（选项 `embedded`：只有修改页签，没有页签与需要处理区块，点推送时把说明与捕获位交给弹窗、弹窗关闭后由内核推送）。不可用的按钮用 `aria-disabled` 保留焦点，
 * 经 `aria-describedby` 读出原因与下一步（原因表同顶栏）。
 *
 * 推送进行中清单与说明框停在推送前的样子（2026-12-11 用户反馈：推送时界面闪烁）：存成版本、上传与确认之间读到的清单是中间状态（先是空清单、再是
 * 「上次未完成上传的版本」），逐个采用就一闪一闪；这一轮结束时再读一次，页面一直停在推送时的样子（按钮转着圈）到读完，一次换成最终的结果。
 */
import type { Records, SchemaManifest } from '../model.js';
import { maxTextLength } from '../records.js';
import { roleLabel } from '../roles.js';
import { systemFieldOf } from '../schema.js';
import { attentionCard } from './attention-card.js';
import type { AttentionAction, AttentionItem } from './attention.js';
import { routerPath, siteHref, trimTrailingSlashes } from './base-path.js';
import { changeRequestPath, changeRequestsPath } from './change-request-path.js';
import type { CollaborationController } from './controller.js';
import { OpenDisclosures } from './disclosure.js';
import {
  adopt,
  badge,
  button,
  checkControl,
  element,
  focusKeyIn,
  input,
  keepChildren,
  keepTabs,
  linkClass,
  loading,
  modal,
  modalActions,
  plainClick,
  refocus,
  sameChildren,
  tabContentClass,
  tabList,
  tabPanel,
  userElement,
  type Perform,
  type TabItem
} from './elements.js';
import { dateTime } from './format.js';
import { icon, type IconName } from './icons.js';
import { entityText } from './labels.js';
import {
  applyPending,
  readIncoming,
  readIncomingMore,
  readPendingChanges,
  readWorkingBase,
  type IncomingVersions,
  type MyChangesSource,
  type PendingChanges,
  type UnfinishedVersion
} from './my-changes-data.js';
import {
  detailHead,
  detailNote,
  fullDataToggle,
  fullDataView,
  operations,
  pendingFieldChanges,
  pendingFieldLines,
  recordDetail
} from './my-changes-detail.js';
import {
  firstVersion,
  historyDetail,
  historyList,
  historyTabState,
  historyTimeline,
  type HistoryTab,
  type HistoryTabState,
  type MyChangesHistorySource
} from './my-changes-history.js';
import {
  changesList,
  changesListHandlers,
  changesListState,
  changesViewToggle,
  type ChangesList,
  type ChangesListState
} from './my-changes-list.js';
import { changeNodes, entityTotals } from './my-changes-tree.js';
import { commandName, operationIdOf, versionedCommands } from './pending-requests.js';
import { isSameRow, type PendingRow } from './pending-rows.js';
import { recordName } from './pending-text.js';
import { steadyPaint } from './press-hold.js';
import { pushSummary } from './push-records.js';
import { recordListSearch } from './record-filter.js';
import { mirrorMoveConfirm, mirrorMoveName, openReloadDialog } from './repair-dialog.js';
import { takeGotoPush } from './sign-out-confirm.js';
import { workbenchPath } from './space-directory.js';
import { focusOpenForm } from './space-leave.js';
import { staleReminder } from './stale-reminder.js';
import { syncActionName, type MobileSignal } from './sync-group.js';
import type { SyncDisabledReason } from './sync-reasons.js';
import type { SyncAttentionOutcome, SyncPushRequest, SyncWorkbench, SyncWorkbenchState } from './sync-workbench.js';
import { testLimit } from './test-points.js';
import { tx, useTranslation, type Translate } from './translate.js';
import { downloadUnpushed } from './unpushed-export.js';
import { defaultOverscan } from './virtual-list.js';

/** 页签：修改（待推送）与历史（当前分支的版本与待拉取）。 */
export type MyChangesTab = 'changes' | 'history';

/** 页面读写的内核成员：`defaultSyncWorkbench()` 满足它，单测换替身。 */
export type MyChangesWorkbench = Pick<
  SyncWorkbench,
  'state' | 'access' | 'persisted' | 'stale' | 'subscribe' | 'pushWith' | 'retryUpload' | 'attend' | 'localCopyBlocked'
>;

/** 页面用到的控制器成员：读清单与数据模式、放弃修改、未保存输入的拦截与变化通知，以及历史页签的版本历史（ADMIN-US-258）。 */
export type MyChangesController = MyChangesSource &
  MyChangesHistorySource &
  Pick<
    CollaborationController,
    | 'schema'
    | 'discardDraft'
    | 'ensureSaved'
    | 'failure'
    | 'openTask'
    | 'spaceLoading'
    | 'uploadExpired'
    | 'pendingRequests'
    | 'reloadCopy'
    | 'branchRows'
    | 'addEventListener'
    | 'removeEventListener'
  >;

/**
 * 「我的修改」页读的站内地址（三端的路由桥 `SpaceRouteBridge` 满足它，ADMIN-US-237）：当前分区与查询（带 `?`，没有参数时为空串）。
 * 分区 `my-changes` 是修改页签（`/my-changes`），分区 `history` 是历史页签（`/my-changes/history`）。
 */
export interface MyChangesAddress {
  /** 当前位置：分区（已离开本页时不再跟）与查询 */
  readonly current: () => { readonly section: string; readonly search: string };
  /** 订阅位置变化（站内跳转只换了查询也通知）；返回退订函数 */
  readonly subscribe: (listener: () => void) => () => void;
}

/** 挂载「我的修改」页的选项，约定同 `mountSyncGroup()`。 */
export interface MyChangesOptions {
  /** 同步工作台内核 */
  readonly workbench: MyChangesWorkbench;
  /** 内核持有的协作控制器 */
  readonly controller: MyChangesController;
  /** 执行一个会改状态的动作（放弃修改）：协作界面的 `perform`，失败交给控制器提示 */
  readonly perform: Perform;
  /** 站内导航：详情里的记录显示名经它跳到实体页 */
  readonly navigate: (path: string) => void;
  /** 当前页签记进地址查询参数 `tab`（刷新后保留）；不给时只在页面内切换 */
  readonly selectTab?: (tab: MyChangesTab) => void;
  /**
   * 站内地址（D-32）：只换了查询的站内跳转——历史页签上点侧栏「我的修改」回到修改页签、带 `version` 的历史地址——也跟着换页签与
   * 选中的版本；不给时只跟浏览器的前进后退（`popstate`）
   */
  readonly address?: MyChangesAddress;
  /** 打开时的页签；缺省读地址查询参数 `tab` */
  readonly tab?: MyChangesTab;
  /** 外壳的移动端判定：为真时列表与详情上下切换；不给时始终左右两栏 */
  readonly mobile?: MobileSignal;
  /** 页底按钮旁条件主动作的挂载点（ADMIN-US-262 挂送审、请求合并与合并到主干）；不给时不渲染，返回卸载函数 */
  readonly mainActions?: (host: HTMLElement) => () => void;
  /** 打开一条变更请求（历史页签里合并版本的「查看变更请求」）；不给时按地址导航到它的版本页签 `/pull/:id?tab=commits` */
  readonly openChangeRequest?: (prId: string) => void;
  /** 应用的翻译函数 */
  readonly translate?: Translate;
  /** 订阅应用的语言切换 */
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /**
   * 挂在推送弹窗里（顶栏的「推送」，ADMIN-US-229，2026-12-10）：只有修改页签的提交视图——没有页签（历史不在弹窗里）与需要处理区块，不读退出确认
   * 记下的分支、不跟地址；点推送按钮时不自己推送，而是把说明与渲染清单时的捕获位交给 `submit`（弹窗随即关闭，由内核推送）
   */
  readonly embedded?: { readonly submit: (request: SyncPushRequest) => void };
}

/** 要在条目所在的分支上做的动作：另存、放弃并跟上（ADMIN-US-232）与搬到更新后的分支（ADMIN-US-256 AC#4）。 */
const onBranchActions: ReadonlySet<string> = new Set(['fork', 'discard-follow', 'move-successor']);

let pageSequence = 0;

/**
 * 退出确认里点了「先去推送」（ADMIN-US-234 AC#1）：本页只列当前分支，所以挂载时若记下了要切到的分支就切过去。
 *
 * @remarks
 * 已在工作台里时站内导航不会让内核再收到控制器的变化，内核进入工作台时读意图的那一次已经过去；本页是意图的落点，在这里补读。
 * 工作台还在首次载入或定位置时不取，留给内核在定位置之后读；意图读一次即清，两处不会各切一次。
 *
 * @param controller - 内核持有的协作控制器
 */
function followGotoPush(controller: MyChangesController): void {
  const userId = controller.user?.id;
  // 位置还没定（进入工作台的定位置还在进行）时不取，留给内核在定位置之后读（同 `SyncWorkbench` 的同名处理）
  if (!userId || !controller.workspace || !controller.snapshot || controller.spaceLoading || !controller.task) return;
  const taskId = takeGotoPush(window.sessionStorage, userId);
  if (!taskId || controller.task?.context.taskId === taskId) return;
  void controller.openTask(taskId).catch((error: unknown) => controller.failure(error));
}

/**
 * 「我的修改」页的地址（2026-12-11 起页签用路径）：修改页签是 `/my-changes`，历史页签是 `/my-changes/history`，要定位的版本写在查询参数
 * `version` 里（旧的历史页地址 `/history?version=…` 经路由桥换成它）。
 *
 * @param tab - 页签
 * @param version - 历史页签里要选中的版本
 * @returns 站内地址
 */
export function myChangesPath(tab: MyChangesTab, version?: string | null): string {
  if (tab !== 'history') return workbenchPath('my-changes');
  const path = workbenchPath('my-changes/history');
  return version ? `${path}?${new URLSearchParams({ version })}` : path;
}

/**
 * 从地址的路径读当前页签：`/my-changes/history` 是历史页签，其余都是修改页签。
 *
 * @param pathname - 地址的路径（不带查询与片段）
 * @returns 页签
 */
export function myChangesTabOf(pathname: string): MyChangesTab {
  return trimTrailingSlashes(pathname) === workbenchPath('my-changes/history') ? 'history' : 'changes';
}

/**
 * 从地址的查询串读历史页签要选中的版本（`version`）。
 *
 * @param search - 地址的查询串（可带 `?`）
 * @returns 版本标识；没有时为 null
 */
export function myChangesVersionOf(search: string): string | null {
  return new URLSearchParams(search).get('version') || null;
}

/** 页面自己的状态：页签、两份清单与它们的选中行、窄屏时是否在看详情、修改清单的视图与光标。 */
interface PageView {
  tab: MyChangesTab;
  changes: PendingChanges | null;
  changesRead: boolean;
  incoming: IncomingVersions | null;
  incomingRead: boolean;
  /** 历史页签的选择与定位 */
  history: HistoryTabState;
  detailOpen: boolean;
  /** 修改清单的状态：视图（树形按实体分类、或列表，记在本机）、选中的记录、光标与折叠着的实体（与历史页签里改动清单同一份组件） */
  list: ChangesListState;
  /** 隐藏没有字段差异的记录（改了又改回的、新增时没填数据的；记在本机） */
  hideSame: boolean;
  /** 右栏正在看「完整数据」（云端基线版本叠上未推送的修改），代替选中记录的字段差异；选中另一条记录时回到字段差异 */
  fullData: boolean;
  /** 上次点推送时清单已变（捕获位对不上），已按最新的修改重读 */
  stale: boolean;
  /** 需要处理条目上最近一个动作的结果（ADMIN-US-232），下一个动作开始时清掉 */
  attentionResult: SyncAttentionOutcome | null;
  /** 正在执行动作的条目 */
  attending: string | null;
}

/**
 * 挂载「我的修改」页。
 *
 * @param host - 承载页面的容器元素；卸载时清空
 * @param options - 内核、控制器、导航与页签、移动端判定、翻译与语言订阅
 * @returns 卸载函数
 */
export function mountMyChanges(host: HTMLElement, options: MyChangesOptions): () => void {
  useTranslation(options.translate);
  const { workbench, controller, embedded } = options;
  if (!embedded) followGotoPush(controller);
  /** 区块标题的级别：页面上接在外壳的一级标题之下，弹窗里接在对话框的二级标题之下。 */
  const sectionHeading = embedded ? 'h3' : 'h2';
  const id = `my-changes-${++pageSequence}`;
  const view: PageView = {
    tab: embedded ? 'changes' : (options.tab ?? myChangesTabOf(routerPath(window.location.pathname))),
    changes: null,
    changesRead: false,
    incoming: null,
    incomingRead: false,
    history: historyTabState(myChangesVersionOf(window.location.search)),
    detailOpen: false,
    list: changesListState(),
    hideSame: storedHideSame(),
    fullData: false,
    stale: false,
    attentionResult: null,
    attending: null
  };
  let disposed = false;
  /** 见到推送开始的次数：读清单的期间推送来过（读到的可能是中间状态），读到的就不采用（见 `holdingChanges`）。 */
  let pushRuns = 0;
  /** 上次看到推送是否进行中。 */
  let pushing = false;
  /** 一轮推送刚结束、最终的清单还在读：页面停在推送时的样子不重绘，读完一次换成最终的。 */
  let settling = false;
  /** 当前的改动清单（修改页签的清单、历史页签版本详情里的清单，每次重绘重建）：下一次重绘要滚进视口的节点在它的状态里。 */
  let list: ChangesList | null = null;
  /** 当前清单的自动摘要；用户改过说明（与摘要不同）之后清单再变也不覆盖他的说明。 */
  let summary = '';
  let edited = false;
  const compact = () => !!options.mobile?.value;

  const root = element('section', '', '');
  root.dataset['testid'] = 'my-changes';
  const top = element('div', '', 'flex min-w-0 flex-col');
  /** 条目卡片上展开着的技术详情：卡片每次重绘都换成新的。 */
  const details = new OpenDisclosures(top);
  const sidebarTop = element('div', '', 'flex min-w-0 shrink-0 flex-col');
  // 列表收缩包裹（不撑满左栏）：提交没几条时高度跟随真实条数、推送框紧贴内容；多时收缩到可用空间、内部滚动，推送框仍贴底
  const sidebarList = element('div', '', 'min-h-0 min-w-0 shrink overflow-y-auto');
  sidebarList.dataset['testid'] = 'my-changes-sidebar-list';
  const sidebar = element('aside', '', 'relative flex min-h-0 min-w-0 flex-col bg-base-100');
  sidebar.dataset['testid'] = 'my-changes-sidebar';
  sidebar.setAttribute('aria-label', tx('修改与历史'));
  const main = element('div', '', 'flex min-h-0 min-w-0 flex-col overflow-y-auto bg-base-100');
  const columns = element('div', '', '');
  columns.style.setProperty('--my-changes-aside', `${storedAsideWidth()}px`);
  const resizer = asideResizer(columns);
  // 筛选框与说明框常驻：重绘不换掉它们，左栏的子元素也不摘下再插回（见 `fillSidebar`），输入、光标与焦点都不丢
  const filter = element('input', '', 'grow');
  filter.type = 'search';
  filter.dataset['testid'] = 'my-changes-filter';
  filter.addEventListener('input', () => paint.now());
  const filterField = element(
    'label',
    '',
    'input input-sm flex min-w-0 flex-1 items-center gap-2 border-base-300 bg-base-100 focus-within:outline-primary'
  );
  filterField.append(icon('search', 'size-3.5 opacity-60'), filter);
  // 筛选框右边是「放弃修改」（2026-12-10 用户拍板，照 VS Code 源代码管理）：按钮随清单重建，放在常驻的容器里
  const filterActions = element('div', '', 'flex shrink-0 items-center');
  const filterBar = element('div', '', 'flex items-center gap-1 border-b border-base-300 bg-base-200/60 px-2 py-2');
  filterBar.append(filterField, filterActions);
  const message = element(
    'textarea',
    '',
    'textarea textarea-sm w-full resize-none border-base-300 bg-base-100 leading-snug'
  );
  message.dataset['testid'] = 'my-changes-message';
  // 重绘会把左栏的子元素整体换一遍：带焦点键，说明框上的焦点与光标不因重绘丢失，顶栏的「推送」把焦点放进来之后也留得住
  message.dataset['focusKey'] = 'message';
  message.rows = 3;
  message.maxLength = maxTextLength;
  message.addEventListener('input', () => {
    edited = message.value !== summary;
  });
  const messageLabel = element('span', '', 'sr-only');
  const avatarSlot = element('span', '', 'mt-1 shrink-0');
  const messageField = element('label', '', 'flex w-full min-w-0 items-start gap-2');
  messageField.append(messageLabel, avatarSlot, message);
  const footerTail = element('div', '', 'flex min-w-0 flex-col gap-2');
  const footer = element(
    'footer',
    '',
    'flex min-w-0 shrink-0 flex-col gap-2 border-t border-base-300 bg-base-200/60 p-3'
  );
  footer.dataset['testid'] = 'my-changes-footer';
  footer.append(messageField, footerTail);
  root.append(top, columns);
  host.replaceChildren(root);
  const mainActions = element('div', '', 'flex flex-wrap items-center gap-2');
  mainActions.dataset['testid'] = 'my-changes-main-actions';
  const unmountMainActions = options.mainActions?.(mainActions);

  const draw = () => {
    if (disposed || (settling && workbench.state.running !== 'push')) return;
    const state = workbench.state;
    const focus = focusKeyIn(root);
    const narrow = compact();
    root.dataset['tab'] = view.tab;
    const splitHistory = !narrow && view.tab === 'history';
    root.className =
      narrow ? 'flex min-w-0 flex-col'
      : splitHistory ? 'flex h-full min-h-0 min-w-0 flex-col overflow-hidden'
      : 'flex h-full min-h-[32rem] min-w-0 flex-col';
    sidebarList.classList.toggle('overscroll-y-contain', splitHistory);
    main.classList.toggle('overscroll-y-contain', splitHistory);
    const attention = embedded ? null : attentionView(state);
    details.remember();
    top.replaceChildren(...(attention ? [attention] : []));
    details.restore();
    columns.className =
      narrow ?
        'flex min-w-0 flex-col border-t border-base-300'
      : 'grid min-h-0 min-w-0 flex-1 grid-cols-[var(--my-changes-aside)_minmax(0,1fr)] border-t border-base-300';
    sidebar.classList.toggle('border-e', !narrow);
    sidebar.classList.toggle('border-base-300', !narrow);
    // 窄屏只有一栏：列表或详情，另一栏不在文档里
    const shown = narrow ? [view.detailOpen ? main : sidebar] : [sidebar, main];
    if (!sameChildren(columns, shown)) columns.replaceChildren(...shown);
    // 弹窗里只有提交视图：没有页签，历史不在这里
    if (!embedded) keepTabs(sidebarTop, tabs(state));
    list?.dispose();
    list = null;
    if (view.tab === 'changes') renderChanges(state);
    else renderHistory(state);
    // 重绘不是使用者移动焦点：不把页面滚回有焦点的那一处
    refocus(root, focus, { preventScroll: true });
  };
  /**
   * 需要处理的卡片、清单、详情与筛选栏的工具每次重绘都换成新的：指针按在这几处上时推迟到松开。页签与推送框就地更新，按在它们上面
   * 不推迟——推送框按的那份清单变了要马上换掉按钮（见 `footerRow`）。
   */
  const paint = steadyPaint(draw, top, main, sidebarList, filterActions);

  // —— 需要处理（ADMIN-US-232）——
  /**
   * 需要处理区块（照 GitHub Desktop 窗口顶部的横幅）：标题与数量（快照里的条目数），有条目时整块提亮并列出卡片与最近一个动作的结果；
   * 没有条目、也没有刚执行的动作结果时整块不渲染（2026-12-08 用户拍板：不再有「需要处理 0」的空态横幅）。在两栏之上，两个页签都看得到。
   */
  const attentionView = (state: SyncWorkbenchState): HTMLElement | null => {
    const items = state.attention;
    if (!items.length && !view.attentionResult) return null;
    const node = element('section', '', 'flex flex-col gap-2 border-t border-base-300 bg-warning/5 px-4 py-3');
    node.dataset['testid'] = 'my-changes-attention';
    node.setAttribute('aria-labelledby', `${id}-attention`);
    const title = element('h2', '', 'flex items-center gap-2 text-xs font-semibold');
    title.id = `${id}-attention`;
    const count = element(
      'span',
      String(items.length),
      `badge badge-xs ${items.length ? 'badge-warning' : 'badge-ghost'}`,
      true
    );
    count.dataset['testid'] = 'my-changes-attention-count';
    title.append(
      icon(items.length ? 'triangle-alert' : 'circle-check', 'size-3.5'),
      element('span', '需要处理'),
      count
    );
    node.append(title);
    if (view.attentionResult) node.append(attentionResult(view.attentionResult));
    if (!items.length) return node;
    const list = element('ul', '', 'flex flex-col gap-2');
    list.dataset['testid'] = 'my-changes-attention-list';
    list.append(...items.map(item => attentionCard(item, cardOptions)));
    node.append(list);
    return node;
  };
  /** 卡片的判定与执行：离线原因由卡片判定，其余（进行中、不在这条分支上、同分支有结果不确定的请求）在这里。 */
  const cardOptions = {
    id,
    online: () => workbench.state.online,
    blocked: (item: AttentionItem, action: AttentionAction) => attentionBlocked(item, action),
    act: (item: AttentionItem, action: AttentionAction, opener: HTMLElement) => void attend(item, action, opener)
  };
  const attentionBlocked = (item: AttentionItem, action: AttentionAction): string | null => {
    const state = workbench.state;
    if (view.attending) return tx('正在处理另一项，结束后可用');
    // 本机副本需要修复（ADMIN-US-236）：搬到新分支、重新载入与继续修复的停用原因由内核判定（与执行时再判的是同一个）
    if (item.kind === 'local-copy') return workbench.localCopyBlocked(item, action.id);
    const discarding = action.id === 'discard' || action.id === 'discard-follow';
    if (discarding && (!view.changes || (state.pushable > 0 && view.changes.rows.length === 0))) {
      return tx('正在读取改动…');
    }
    if (!onBranchActions.has(action.id)) return null;
    // 另存、放弃并跟上与搬到更新后的分支（ADMIN-US-256）都要在这条分支上做：要从它的历史另起分支、导入云端版本
    // 同一条分支上结果不确定的请求不拦这些动作（D-29，契约 C13）
    return item.branchId === state.branch?.id ?
        null
      : tx('先在分支菜单里切到分支「{v0}」，再在这里处理', { v0: item.branchName ?? '' });
  };
  /** 本页有没有未保存的输入：有时拦下（交给控制器写明原因），焦点回到表单（AC#11）。 */
  const savedBefore = (): boolean => {
    try {
      controller.ensureSaved();
      return true;
    } catch (error) {
      void controller.failure(error);
      focusOpenForm();
      return false;
    }
  };
  /** 点了条目上的一个动作：另存、放弃并跟上、搬到新分支与不带版本的重新发送先开确认框，其余直接执行。 */
  const attend = async (item: AttentionItem, action: AttentionAction, opener: HTMLElement) => {
    // 搬到更新后的分支（ADMIN-US-256 AC#4）会换到接替分支，逐项选择后搬到新分支（AC#7）会换到新分支：开始前同样先拦本页的未保存输入；
    // 不弹确认框，有冲突时由内核开冲突处理
    if ((action.id === 'move-successor' || action.id === 'move-resolve') && !savedBefore()) return;
    if (
      action.id === 'fork' ||
      action.id === 'discard-follow' ||
      action.id === 'discard' ||
      action.id === 'move-mirror'
    ) {
      // 会换分支或丢掉修改：开始前先拦本页的未保存输入，不弹确认框，焦点回到表单（AC#11）。搬到新分支（ADMIN-US-236）同样要先卸载
      // 编辑界面：这里回得到表单，先保存或取消，不在确认框里放弃输入
      try {
        controller.ensureSaved();
      } catch (error) {
        await controller.failure(error);
        focusOpenForm();
        return;
      }
      if (action.id === 'fork') forkDialog(item, opener);
      else if (action.id === 'move-mirror') moveMirrorDialog(item, action, opener);
      // 已合并分支上的放弃（ADMIN-US-235 AC#4）：不是平台的放弃，原分支是终态，说法另写
      else if (item.kind === 'merged') discardDialog(item, opener, mergedDiscard, await mergedRows(item));
      else discardDialog(item, opener, discardVariants[action.id], view.changes?.rows);
      return;
    }
    if (action.id === 'reload' || action.id === 'resume') {
      // 重新载入本机副本（ADMIN-US-236 步骤二）：修复对话框逐步执行；本页有未保存的输入时不开始，焦点回到表单
      try {
        const reload = controller.reloadCopy();
        void openReloadDialog({ reload, resume: action.id === 'resume', schema: () => controller.schema() });
      } catch (error) {
        await controller.failure(error);
        focusOpenForm();
      }
      return;
    }
    if (action.id === 'export') {
      // 权限变化条目的导出（ADMIN-US-233）：与修改页签的「导出修改清单」同一份清单，不改任何修改
      exportChanges(view.changes);
      return;
    }
    if (action.id === 'resend' && !versionedResend(item)) {
      resendDialog(item, opener);
      return;
    }
    await runAttend(item, action);
  };
  /** 结果不确定的这一条是不是带版本的命令（推送、另存）：重新发送送出的是同一个版本，不会重复生效，不用再确认。 */
  const versionedResend = (item: AttentionItem): boolean => {
    const operationId = operationIdOf(item);
    const request = controller.pendingRequests().find(value => value.operationId === operationId);
    return !!request && versionedCommands.includes(request.type);
  };
  const runAttend = async (item: AttentionItem, action: AttentionAction, input: { name?: string } = {}) => {
    view.attending = item.id;
    view.attentionResult = null;
    paint.now();
    const outcome = await workbench.attend(item, action.id, input);
    if (disposed) return;
    view.attending = null;
    view.attentionResult = outcome;
    paint.now();
    root.querySelector<HTMLElement>('[data-testid="attention-result"]')?.focus();
  };
  /**
   * 另存为新分支的确认框（AC#2）：写明会上传的修改项数，以及新分支一经上传、工作台里有查看权的成员都能看到；名称默认「原分支名
   * （分叉）」。
   */
  const forkDialog = (item: AttentionItem, opener: HTMLElement) => {
    const state = workbench.state;
    const { dialog, box, close } = modal('另存为新分支', { icon: 'git-fork' });
    dialog.dataset['testid'] = 'attention-fork-dialog';
    box.append(
      element(
        'p',
        tx(
          '将把这条分支上 {v0} 项未推送的修改上传成一条新分支，并切到新分支；新分支一经上传，工作台里有查看权的成员都能看到。原分支随后跟上云端，原变更请求仍对应原分支。',
          { v0: state.pushable }
        ),
        'text-sm',
        true
      )
    );
    const name = input('新分支名称', tx('{v0}（分叉）', { v0: item.branchName ?? '' }), 'text', { size: 'md' });
    name.control.dataset['testid'] = 'attention-fork-name';
    box.append(name.wrapper);
    const cancel = button(
      '取消',
      () => {
        close();
        opener.focus();
      },
      false,
      { tone: 'ghost' }
    );
    cancel.dataset['testid'] = 'attention-fork-cancel';
    const confirm = button(
      '另存为新分支',
      () => {
        close();
        return runAttend(item, attentionAction(item, 'fork'), { name: name.control.value });
      },
      false,
      { tone: 'primary', icon: 'git-fork' }
    );
    confirm.dataset['testid'] = 'attention-fork-confirm';
    box.append(modalActions(cancel, confirm));
    dialog.addEventListener('cancel', () => opener.focus());
    dialog.showModal();
  };
  /**
   * 「搬到新分支」的确认框（ADMIN-US-236 AC#2）：与 `mirror-dirty` 遮罩上的第二步同一份说明（`repair-dialog.ts`）——写明搬几条（条目
   * 登记时的条数）、搬到哪条新分支（「找回」加按界面语言写的日期与时间）、搬完回到原来的位置、全程在此设备上完成。返回不执行、焦点回到
   * 按钮；确认后带着确认框里的同一个名称交给内核。
   */
  const moveMirrorDialog = (item: AttentionItem, action: AttentionAction, opener: HTMLElement) => {
    const count = item.values?.['v0'];
    if (typeof count !== 'number') throw new Error(`attention item ${item.id} has no change count`);
    const name = mirrorMoveName(Date.now());
    const { dialog, box, close } = modal('搬到新分支', { icon: 'git-branch' });
    dialog.dataset['testid'] = 'attention-move-mirror-dialog';
    const cancel = async () => {
      close();
      opener.focus();
    };
    const accept = async () => {
      close();
      await runAttend(item, action, { name });
    };
    box.append(...mirrorMoveConfirm({ count, name, unsaved: false, cancel, accept }));
    dialog.addEventListener('cancel', () => opener.focus());
    dialog.showModal();
  };
  /**
   * 丢掉这条分支全部未推送修改的确认框：分叉条目的「放弃本机修改并跟上」（ADMIN-US-232 AC#3）与权限变化条目的「放弃修改」
   * （ADMIN-US-233 AC#3）。逐条列出将丢失的记录与字段的改前→改后（含上次未完成上传的版本里的），项数即 ↑N；取消零变化。
   */
  const discardDialog = (
    item: AttentionItem,
    opener: HTMLElement,
    variant: DiscardVariant,
    rows: readonly PendingRow[] | undefined
  ) => {
    const schema = controller.schema();
    if (!rows) return;
    const { dialog, box, close } = modal(variant.title, { icon: 'undo-2', description: variant.description });
    dialog.dataset['testid'] = 'attention-discard-dialog';
    box.append(element('p', tx('将丢失 {v0} 条记录的修改：', { v0: rows.length }), 'text-sm font-medium', true));
    const list = element('ul', '', 'max-h-72 space-y-2 overflow-y-auto text-sm');
    for (const row of rows) {
      const line = element('li', '', 'space-y-1');
      line.dataset['testid'] = 'attention-discard-row';
      line.dataset['entity'] = row.entity;
      line.dataset['recordId'] = row.recordId;
      const heading = element('div', '', 'flex flex-wrap items-center gap-2');
      heading.append(
        userElement('span', recordName(row, schema), 'font-medium'),
        badge(operations[row.operation].label, operations[row.operation].tone)
      );
      line.append(heading, pendingFieldChanges(row, schema));
      list.append(line);
    }
    box.append(list);
    const cancel = button(
      '取消',
      () => {
        close();
        opener.focus();
      },
      false,
      { tone: 'ghost' }
    );
    cancel.dataset['testid'] = 'attention-discard-cancel';
    const confirm = button(
      variant.confirm,
      () => {
        close();
        return runAttend(item, attentionAction(item, variant.action));
      },
      false,
      { tone: 'danger', icon: 'undo-2' }
    );
    confirm.dataset['testid'] = 'attention-discard-confirm';
    box.append(modalActions(cancel, confirm));
    dialog.addEventListener('cancel', () => opener.focus());
    dialog.showModal();
  };
  /**
   * 已合并分支条目要丢掉的修改（ADMIN-US-235 AC#4）：就是当前分支时取本页的清单；停在别处（例如在分支菜单里选了「主干」）时读那条分支的。
   */
  const mergedRows = async (item: AttentionItem): Promise<readonly PendingRow[] | undefined> =>
    item.branchId && item.branchId !== controller.task?.context.taskId ?
      controller.branchRows(item.branchId)
    : view.changes?.rows;
  /**
   * 不带版本的请求超过期限后的重新发送（AC#13）：先确认，写明可能重复生效，并给出查看云端现状的入口（对应的变更请求或讨论）。
   */
  const resendDialog = (item: AttentionItem, opener: HTMLElement) => {
    const operationId = operationIdOf(item);
    const request = controller.pendingRequests().find(value => value.operationId === operationId);
    const { dialog, box, close } = modal('重新发送', { icon: 'send' });
    dialog.dataset['testid'] = 'attention-resend-dialog';
    box.append(
      element(
        'p',
        tx('这次{v0}可能已经生效：重新发送可能让它重复生效（例如重复发表同一条评论）。先查看云端现状再决定。', {
          v0: tx(commandName(request?.type ?? ''))
        }),
        'text-sm',
        true
      )
    );
    const prId = typeof request?.command?.['prId'] === 'string' ? request.command['prId'] : null;
    const look = button(
      prId ? '查看该讨论' : '查看变更请求',
      () => {
        close();
        options.navigate(prId ? changeRequestPath(prId) : changeRequestsPath());
      },
      false,
      { tone: 'ghost', icon: 'eye' }
    );
    look.dataset['testid'] = 'attention-resend-view';
    const cancel = button(
      '取消',
      () => {
        close();
        opener.focus();
      },
      false,
      { tone: 'ghost' }
    );
    cancel.dataset['testid'] = 'attention-resend-cancel';
    const confirm = button(
      '重新发送',
      () => {
        close();
        return runAttend(item, attentionAction(item, 'resend'));
      },
      false,
      { tone: 'primary', icon: 'send' }
    );
    confirm.dataset['testid'] = 'attention-resend-confirm';
    box.append(modalActions(look, cancel, confirm));
    dialog.addEventListener('cancel', () => opener.focus());
    dialog.showModal();
  };

  // —— 页签 ——
  /** 左栏上方的两个页签（照 GitHub Desktop 的 Changes / History）：修改带 ↑N，历史带 ↓N（为 0 时不显示数字）。 */
  const tabs = (state: SyncWorkbenchState): HTMLElement => {
    const items: TabItem<MyChangesTab>[] = [
      { id: 'changes', label: '修改', count: state.pushable, quietCount: true, tone: 'primary' },
      { id: 'history', label: '历史', count: state.pullable ?? 0, quietCount: true, tone: 'primary' }
    ];
    const list = tabList('我的修改', id, items, view.tab, chooseTab);
    list.className = 'grid shrink-0 grid-cols-2 border-b border-base-300 bg-base-100';
    for (const tab of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
      const name = tab.id.slice(`${id}-tab-`.length);
      const active = name === view.tab;
      tab.className =
        active ?
          'relative flex h-10 items-center justify-center gap-1.5 text-sm font-semibold text-base-content after:absolute after:inset-x-0 after:-bottom-px after:h-[3px] after:rounded-t after:bg-primary'
        : 'relative flex h-10 items-center justify-center gap-1.5 text-sm text-base-content/70 hover:text-base-content';
      tab.classList.add(tabContentClass);
      tab.dataset['testid'] = 'my-changes-tab';
      tab.dataset['tab'] = name;
      tab.dataset['focusKey'] = `tab:${name}`;
    }
    return list;
  };
  /** 两个页签的改动清单共用一个视图（树形 / 列表）：切到另一个页签时带上刚才那个页签选的（只有看得见的页签能换视图）。 */
  const carryViewMode = (to: MyChangesTab) => {
    if (to === view.tab) return;
    if (to === 'history') view.history.list.mode = view.list.mode;
    else view.list.mode = view.history.list.mode;
  };
  const chooseTab = (tab: MyChangesTab, focus: boolean) => {
    if (tab !== view.tab) {
      carryViewMode(tab);
      view.tab = tab;
      view.detailOpen = false;
      options.selectTab?.(tab);
    }
    paint.now();
    if (focus) refocus(root, `tab:${tab}`);
  };
  /**
   * 左栏：页签、页签面板（列表滚动）与修改页签底部的推送框。组成没变时原样留着、不摘下再插回：筛选框每输入一个字重绘一次，
   * 摘下再插回会让它丢掉焦点（2026-12-10：筛选一次只能输入一个字），说明框同理。
   */
  const fillSidebar = (panel: HTMLElement, footerShown: boolean) => {
    sidebarList.replaceChildren(panel);
    const parts: HTMLElement[] = [sidebarTop];
    if (view.tab === 'changes') parts.push(filterBar);
    parts.push(sidebarList);
    if (footerShown) parts.push(footer);
    if (!compact()) parts.push(resizer);
    if (!sameChildren(sidebar, parts)) sidebar.replaceChildren(...parts);
  };
  /** 右栏：详情；窄屏时第一项是「返回列表」。 */
  const fillMain = (label: string, ...content: HTMLElement[]) => {
    main.dataset['testid'] = 'my-changes-detail';
    main.setAttribute('aria-label', tx(label));
    main.setAttribute('role', 'region');
    main.replaceChildren(...(compact() ? [backButton()] : []), ...content);
  };

  // —— 修改页签 ——
  const renderChanges = (state: SyncWorkbenchState) => {
    const panel = tabPanel(id, 'changes', 'flex min-w-0 flex-col');
    const data = view.changes;
    // 没有修改时不显示筛选栏（照 GitHub Desktop：列表空时左栏只有一句说明）
    filterBar.hidden = !data?.rows.length;
    filter.setAttribute('aria-label', tx('筛选修改'));
    filter.placeholder = tx('筛选修改');
    filterActions.replaceChildren(...filterTools(data));
    if (!view.changesRead) panel.append(loading());
    else {
      if (view.stale) panel.append(staleNotice());
      panel.append(...staleNote(), ...readonlyNote(data));
      if (data?.unfinished.length) panel.append(unfinishedView(data.unfinished));
      panel.append(data?.rows.length ? pendingList(data) : emptyList());
    }
    fillSidebar(panel, true);
    // 清单已经在文档里：量位置、渲染窗口；键盘走过的节点要滚进视口
    list?.connect(view.list.reveal);
    view.list.reveal = null;
    renderFooter(state);
    fillMain('修改详情', ...changeDetail(data, state));
  };
  /**
   * 筛选框右边的工具（2026-12-10 起「放弃修改」，2026-12-11 用户拍板再加树形 / 列表切换，排在最后一个）：没有修改时一个都没有。
   * 窄屏只有一栏、详情与列表不同屏，「隐藏相同项」也在这里（宽屏时它在详情顶部最右边，见 `detailTools`）：
   * 全部收起之后没有记录可点，开关不能只放在详情里。
   */
  const filterTools = (data: PendingChanges | null): HTMLElement[] => {
    if (!data?.rows.length) return [];
    return [
      // 只有还没存成版本的修改才有可放弃的
      ...(data.worktree.length ? [discardButton()] : []),
      ...(compact() ? [hideSameToggle()] : []),
      changesViewToggle(view.list, paint.now)
    ];
  };
  /**
   * 「隐藏相同项」开关（2026-12-10 起；2026-12-11 用户拍板由图标按钮改成真正的开关：开着隐藏、关着不隐藏）：业务字段没有差异的记录
   * （字段改回了原值、新增的记录没填数据）从清单里收起；侧栏与顶栏的 ↑N 都不变，清单底下写明收起了几项。记在本机。
   * ui-sdk 开关（`role="switch"`），文字是它的名称，说明写在 `title` 里。
   */
  const hideSameToggle = (): HTMLElement => {
    const node = element('label', '', 'flex shrink-0 cursor-pointer items-center gap-2 text-xs text-base-content/80');
    node.title = tx('隐藏没有字段差异的记录（字段改回了原值，或新增的记录没有填数据）');
    const control = checkControl(view.hideSame, 'switch', true);
    control.setAttribute('aria-label', tx('隐藏相同项'));
    control.dataset['testid'] = 'my-changes-hide-same';
    control.dataset['focusKey'] = 'hide-same';
    control.addEventListener('change', () => {
      view.hideSame = control.checked;
      rememberHideSame(view.hideSame);
      paint.now();
    });
    node.append(element('span', '隐藏相同项'), control);
    return node;
  };
  /**
   * 导出修改清单（ADMIN-US-234 AC#4）：当前分支的清单（含上次未完成上传的版本）在本机生成 CSV 下载；离线可用，不改任何修改与计数。
   * 清单上不再有下载按钮（2026-12-10 用户拍板），这一页上只有需要处理条目的「导出」动作（权限变化，ADMIN-US-233）用它。
   */
  const exportChanges = (data: PendingChanges | null): void => {
    if (!data?.rows.length || !controller.task) return;
    downloadUnpushed([{ name: controller.task.name, rows: data.rows }], controller.schema());
  };
  /** 长期未推送提醒（ADMIN-US-234 AC#8）：常驻在这一页，直到推送或放弃修改；导出沿用 `unpushed-export`。 */
  const staleNote = (): HTMLElement[] => {
    const stale = workbench.stale;
    if (!stale) return [];
    const node = staleReminder(stale, { failed: message => void controller.failure(new Error(message)) });
    node.classList.add('m-2');
    return [node];
  };
  /** 降权后仍保留修改的成员（ADMIN-US-233）：照常列出，写明恢复编辑权后可以推送。 */
  const readonlyNote = (data: PendingChanges | null): HTMLElement[] => {
    const access = workbench.access;
    // 推送行判为停用、原因是没有编辑权（ADMIN-US-242：查功能权限表，授权未知时由推送的停用原因写明）
    const push = access.feature('push');
    if (!data?.rows.length || push.state === 'available' || push.reason !== 'no-edit') return [];
    const node = element(
      'p',
      tx('你现在是{v0}，修改保留在此设备；恢复编辑权后可以推送', { v0: tx(roleLabel(access.role ?? 'custom')) }),
      'border-b border-base-300 bg-base-200 px-3 py-2 text-xs',
      true
    );
    node.dataset['testid'] = 'my-changes-readonly';
    node.setAttribute('role', 'status');
    return [node];
  };
  /** 没有修改时左栏的列表区只留一句（详情在右栏）。 */
  const emptyList = (): HTMLElement =>
    element('p', '保存的修改会列在这里，推送之前可以逐条核对', 'px-3 py-4 text-xs text-base-content/70');
  /** 要列出的记录：全部待推送的，开着「隐藏相同项」时去掉没有字段差异的。选中与默认选中都在这个范围里。 */
  const listedRows = (): readonly PendingRow[] => {
    const rows = view.changes?.rows ?? [];
    if (!view.hideSame) return rows;
    const same = sameTest();
    return rows.filter(row => !same(row));
  };
  /** 相同项的判定：业务字段没有差异。平台的修改单元带着 updatedAt，所以要按数据模式清单认出系统字段（见 `isSameRow()`）。 */
  const sameTest = (): ((row: PendingRow) => boolean) => {
    const schema = controller.schema();
    const system = schema ? systemFieldOf(schema) : () => false;
    return row => isSameRow(row, system);
  };
  /**
   * 修改页签的清单（2026-12-10）：树形（每个实体一个可折叠的文件夹）或列表（一行一条记录），虚拟滚动，只渲染视口附近的行；
   * 筛选框按显示名过滤，「隐藏相同项」开着时没有字段差异的记录不列出，清单底下写明收起了几项。清单本身与历史页签里改动的清单是同一份组件
   * （`my-changes-list.ts`，2026-12-11）。
   */
  const pendingList = (data: PendingChanges): HTMLElement => {
    const wrapper = element('div', '', 'flex min-w-0 flex-col');
    const schema = controller.schema();
    const needle = filter.value.trim().toLowerCase();
    const matches = (row: PendingRow) => !needle || recordName(row, schema).toLowerCase().includes(needle);
    const rows = listedRows().filter(matches);
    const hidden = view.hideSame ? data.rows.filter(sameTest()).length : 0;
    const nodes = changeNodes(rows, {
      view: view.list.mode,
      collapsed: view.list.collapsed,
      totals: entityTotals(data.rows)
    });
    if (!nodes.length) {
      const empty = element('div', '', 'flex min-w-0 flex-col');
      empty.dataset['testid'] = 'my-changes-list';
      empty.append(
        element(
          'p',
          needle ? tx('没有符合筛选的修改') : tx('没有可显示的修改：{v0} 项相同的修改已隐藏', { v0: hidden }),
          'px-3 py-4 text-xs text-base-content/70',
          true
        )
      );
      wrapper.append(empty);
      return wrapper;
    }
    list = changesList({
      nodes,
      view: view.list.mode,
      label: tx('未推送的修改'),
      selectedKey: selectedRowKey(),
      cursorKey: view.list.cursor,
      nameOf: row => recordName(row, schema),
      entityName: entity => tx(entityText(entity)),
      handlers: listHandlers,
      // 左栏的列表区在滚动时用它；没有高度上限（窄屏、弹窗里由内容区自己滚）时取离清单最近的、真的在滚动的祖先
      scroller: () => sidebarList,
      overscan: testLimit('my-changes-overscan', defaultOverscan)
    });
    wrapper.append(list.element);
    if (hidden) {
      const note = element(
        'p',
        tx('已隐藏 {v0} 项相同的修改', { v0: hidden }),
        'px-3 py-2 text-xs text-base-content/70',
        true
      );
      note.dataset['testid'] = 'my-changes-hidden-note';
      wrapper.append(note);
    }
    return wrapper;
  };
  /** 选中的行：用户选过的那一行；没选过时宽屏默认第一行（照 GitHub Desktop），窄屏不选。 */
  const selectedRowKey = (): string | null => {
    const rows = listedRows();
    if (view.list.selected && rows.some(row => row.key === view.list.selected)) return view.list.selected;
    return compact() ? null : (rows[0]?.key ?? null);
  };
  /** 选中之后：窄屏进了详情时焦点到「返回列表」，否则留在这一行。 */
  const focusSelection = (key: string) => {
    if (view.detailOpen) root.querySelector<HTMLElement>('[data-testid="my-changes-back"]')?.focus();
    else refocus(root, key);
  };
  /**
   * 清单交回的动作（选中、展开折叠、键盘走位）：选中一条记录回到它的字段差异（「完整数据」不再占着右栏），窄屏点一行进入详情；
   * 选中之后窄屏进了详情时焦点到「返回列表」。
   */
  const listHandlers = changesListHandlers(view.list, {
    redraw: () => paint.now(),
    selected: (_key, open) => {
      view.fullData = false;
      if (open && compact()) view.detailOpen = true;
    },
    focus: focusKey => (focusKey.startsWith('row:') ? focusSelection(focusKey) : refocus(root, focusKey))
  });
  /**
   * 详情顶部右边的工具（2026-12-11 用户拍板）：「查看这个版本的完整数据」（弹窗里的提交视图不带）与「隐藏相同项」开关，开关在最右边。
   * 窄屏的开关在筛选栏里（见 `filterTools`），这里没有它。
   */
  const detailTools = (): HTMLElement[] => [
    ...(embedded ? [] : [fullDataToggle(view.fullData, toggleFullData)]),
    ...(compact() ? [] : [hideSameToggle()])
  ];
  const toggleFullData = () => {
    view.fullData = !view.fullData;
    paint.now();
  };
  /** 「完整数据」的内存：云端基线版本与清单没变时不重算（筛选框每输入一个字都会重绘）。 */
  let working: { readonly base: Records; readonly data: PendingChanges; readonly records: Records } | null = null;
  const workingRecords = (base: Records, data: PendingChanges): Records => {
    if (working?.base !== base || working.data !== data)
      working = { base, data, records: applyPending(base, data.rows) };
    return working.records;
  };
  /**
   * 右栏的「完整数据」（2026-12-11 用户要求修改页签也有「查看这个版本的完整数据」）：这条分支云端基线版本的全部记录叠上未推送的修改，
   * 与历史页签里同一份只读呈现；基线读到之前占位，离线且没读过时写明需要联网。
   */
  const fullDataPane = (data: PendingChanges): HTMLElement[] => {
    const head = detailHead([element('span', '完整数据', 'text-sm font-semibold')], detailTools());
    const schema = controller.schema();
    const base = readWorkingBase(controller);
    if (schema && base.state === 'ready') return [head, fullDataView(workingRecords(base.records, data), schema)];
    const body = element('div', '', 'p-4');
    body.append(base.state === 'offline' ? detailNote('需要联网才能读取这个版本的完整数据') : loading());
    return [head, body];
  };
  /** 右栏（修改页签）：选中记录的字段差异或完整数据；没有修改时是空态与建议的下一步。 */
  const changeDetail = (data: PendingChanges | null, state: SyncWorkbenchState): HTMLElement[] => {
    if (!view.changesRead) return [loading()];
    if (!data?.rows.length) return [changesEmpty(state)];
    if (view.fullData) return fullDataPane(data);
    const row = data.rows.find(item => item.key === selectedRowKey());
    if (!row) {
      const hint = element('p', '选一条修改，查看字段的改前与改后', 'p-6 text-sm text-base-content/70');
      // 窄屏的开关在筛选栏里，没有记录可选时这里不需要那一行
      return compact() ? [hint] : [detailHead([], detailTools()), hint];
    }
    const schema = controller.schema();
    return [
      recordDetail({
        title: recordHeading(row, schema),
        entity: tx(entityText(row.entity)),
        operation: row.operation,
        fields: pendingFieldLines(row, schema),
        empty: row.operation === 'insert-delete' ? '推送后云端不留这条记录' : '没有字段差异',
        notes:
          data.inUnfinished.has(row.key) ?
            [element('p', '这条记录在上次未完成上传的版本里也有修改', 'text-sm text-base-content/70')]
          : [],
        tools: detailTools()
      })
    ];
  };
  /**
   * 没有未推送的修改（照 GitHub Desktop 的「No local changes」）：大标题与一句说明，下面是建议的下一步——有待拉取的版本时拉取、去概览浏览
   * 与修改数据、去分支页管理分支。从来没有编辑权的成员写明不能修改数据。
   */
  const changesEmpty = (state: SyncWorkbenchState): HTMLElement => {
    const access = workbench.access;
    const write = access.feature('write');
    const readonly = write.state !== 'available' && write.reason === 'missing-permission';
    const node = element('section', '', 'mx-auto flex w-full max-w-2xl flex-col gap-5 px-6 py-10');
    node.dataset['testid'] = 'my-changes-empty';
    const heading = element('div', '', 'flex items-end gap-4');
    const text = element('div', '', 'min-w-0 flex-1');
    text.append(
      readonly ?
        element(
          'h2',
          tx('你在工作台是{v0}，不能修改数据', { v0: tx(roleLabel(access.role ?? 'custom')) }),
          'text-2xl font-light',
          true
        )
      : element('h2', '没有未推送的修改', 'text-3xl font-light'),
      element('p', '这条分支上没有还没推送的修改。下面是一些可以接着做的事：', 'mt-1 text-sm text-base-content/70')
    );
    heading.append(text, icon(readonly ? 'lock' : 'file-diff', 'size-16 text-base-content/20'));
    node.append(heading, suggestions(state, readonly));
    return node;
  };
  /** 建议的下一步：一张张卡片，左边标题与说明、右边一个按钮。 */
  const suggestions = (state: SyncWorkbenchState, readonly: boolean): HTMLElement => {
    const list = element('div', '', 'flex flex-col divide-y divide-base-300 rounded-box border border-base-300');
    list.dataset['testid'] = 'my-changes-suggestions';
    if (state.pullable) {
      const reason = state.pullDisabledReason;
      list.append(
        suggestion(
          tx('拉取 {v0} 个版本', { v0: state.pullable }),
          tx('云端有此设备尚未拉取的版本，拉取后实体页显示最新的数据'),
          '拉取',
          'cloud-download',
          'my-changes-suggest-pull',
          () => (reason ? undefined : options.perform(() => state.pull())),
          reason ? reasonText(reason) : null
        )
      );
    }
    if (!readonly)
      list.append(
        suggestion(
          tx('在实体页修改数据'),
          tx('保存即进入当前分支，修改会列在左边，推送之前可以逐条核对'),
          '打开概览',
          'layout-dashboard',
          'my-changes-suggest-browse',
          () => options.navigate(workbenchPath('dashboard')),
          null
        )
      );
    list.append(
      suggestion(
        tx('管理分支'),
        tx('查看我的分支与团队分支，切换、改名、归档或删除'),
        '打开分支页',
        'git-branch',
        'my-changes-suggest-branches',
        () => options.navigate(workbenchPath('branches')),
        null
      )
    );
    return list;
  };
  /** 一张建议卡片：标题与说明是已翻译的文字。 */
  const suggestion = (
    title: string,
    description: string,
    label: string,
    name: IconName,
    testid: string,
    run: () => void,
    blocked: string | null
  ) => {
    const card = element(
      'article',
      '',
      'flex flex-wrap items-center gap-4 bg-base-100 px-5 py-4 first:rounded-t-box last:rounded-b-box'
    );
    const copy = element('div', '', 'min-w-0 flex-1');
    copy.append(
      element('h3', title, 'text-sm font-semibold', true),
      element('p', description, 'text-sm text-base-content/70', true)
    );
    const action = button(label, run, false, { icon: name, size: 'sm', testid });
    action.dataset['focusKey'] = testid;
    if (blocked) {
      action.setAttribute('aria-disabled', 'true');
      action.setAttribute('aria-description', blocked);
      action.title = blocked;
      action.classList.add('btn-disabled', 'pointer-events-auto');
    }
    card.append(copy, action);
    return card;
  };
  const recordHeading = (row: PendingRow, schema: SchemaManifest | undefined): HTMLElement => {
    const heading = element(sectionHeading, '', 'min-w-0 text-sm font-semibold');
    const name = recordName(row, schema);
    if (row.operation === 'delete' || row.operation === 'insert-delete') {
      heading.append(userElement('span', name, 'break-all'));
      return heading;
    }
    const path = recordPath(row);
    const link = userElement('a', name, `${linkClass} break-all`);
    link.href = siteHref(path);
    link.title = tx('打开这条记录所在的实体页，只看这一条');
    link.dataset['testid'] = 'my-changes-open';
    link.dataset['focusKey'] = 'open';
    link.addEventListener('click', event => {
      if (plainClick(event)) options.navigate(path);
    });
    heading.append(link);
    return heading;
  };
  const backButton = (): HTMLElement => {
    const node = button('返回列表', back, false, { tone: 'ghost', size: 'xs', icon: 'arrow-left' });
    node.dataset['testid'] = 'my-changes-back';
    node.dataset['focusKey'] = 'back';
    node.classList.add('m-2', 'self-start');
    return node;
  };
  const back = () => {
    view.detailOpen = false;
    paint.now();
    refocus(root, view.tab === 'changes' ? `row:${view.list.selected}` : `version:${view.history.selected}`);
  };
  /** 上次未完成上传的版本：说明、存成时间与所含记录数；「重试」按原幂等键重发，停用原因同推送。 */
  const unfinishedView = (versions: readonly UnfinishedVersion[]): HTMLElement => {
    const node = element(
      'section',
      '',
      'flex flex-col gap-2 border-b border-warning/60 bg-warning/5 px-3 py-2 text-xs'
    );
    node.dataset['testid'] = 'my-changes-unfinished';
    node.append(element(sectionHeading, '上次未完成上传的版本', 'font-semibold'));
    const list = element('ul', '', 'flex flex-col gap-1');
    list.append(...versions.map(unfinishedItem));
    node.append(list);
    if (controller.uploadExpired())
      node.append(element('p', '上次的推送已超过自动重试期限，请先核对云端版本；重试即按原请求再发一次'));
    node.append(
      guardedRow(
        { text: '重试', testid: 'my-changes-retry', icon: 'refresh-cw', reasonId: `${id}-retry-reason` },
        () => workbench.state.pushDisabledReason,
        () => void workbench.retryUpload()
      )
    );
    return node;
  };
  /** 「放弃修改」图标按钮（筛选框右边，与筛选框同高）：点了先确认，确认框逐条列出会丢掉修改的记录。 */
  const discardButton = (): HTMLElement => {
    // 点的时候再读清单：确认框列出的要是放弃时真的会丢掉的修改
    const open = () => {
      if (view.changes?.worktree.length) confirmDiscard(view.changes);
    };
    const node = button('放弃修改', open, false, {
      tone: 'ghost',
      icon: 'undo-2',
      size: 'sm',
      iconOnly: true
    });
    node.dataset['testid'] = 'my-changes-discard';
    node.dataset['focusKey'] = 'my-changes-discard';
    return node;
  };
  /**
   * 放弃之前确认（ADMIN-US-221 AC#3 的行为，入口自上下文区迁来）：逐条列出会丢掉修改的记录，未完成上传的版本里也改过的写明放弃后
   * 仍计入待推送；有未保存的输入时不弹框，拦下并把焦点放回表单。
   */
  const confirmDiscard = (data: PendingChanges): void => {
    try {
      controller.ensureSaved();
    } catch (error) {
      void controller.failure(error);
      focusOpenForm();
      return;
    }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const schema = controller.schema();
    const { dialog, box, close } = modal('放弃修改', {
      icon: 'undo-2',
      description: '还没存成版本的修改会全部撤回，列表与表单回到这条分支上次存成的版本；放弃后不能恢复。'
    });
    dialog.dataset['testid'] = 'my-changes-discard-dialog';
    box.append(
      element('p', tx('将丢失 {v0} 条记录的修改：', { v0: data.worktree.length }), 'text-sm font-medium', true)
    );
    const list = element('ul', '', 'max-h-60 list-disc space-y-1 overflow-y-auto ps-5 text-sm');
    // 显示名按清单里同一条记录的整行找：工作树只改了说明时，名称在未完成上传的版本里（AC#8、AC#15）
    list.append(
      ...data.worktree.map(row =>
        discardItem(
          row,
          schema,
          data.inUnfinished.has(row.key),
          data.rows.filter(item => item.key === row.key)
        )
      )
    );
    box.append(list);
    if (data.unfinished.length)
      box.append(element('p', '上次未完成上传的版本不受影响，仍计入待推送', 'text-sm text-base-content/70'));
    const cancel = button(
      '取消',
      () => {
        close();
        opener?.focus();
      },
      false,
      { tone: 'ghost' }
    );
    cancel.dataset['testid'] = 'my-changes-discard-cancel';
    const confirm = button(
      '确认放弃',
      () => {
        close();
        return options.perform(() => controller.discardDraft());
      },
      false,
      { tone: 'danger', icon: 'undo-2' }
    );
    confirm.dataset['testid'] = 'my-changes-discard-confirm';
    box.append(modalActions(cancel, confirm));
    dialog.addEventListener('cancel', () => opener?.focus());
    dialog.showModal();
  };

  // —— 历史页签 ——
  let historyBranch: string | undefined;
  /** 当前分支的版本在左栏，选中版本的详情在右栏。 */
  const renderHistory = (state: SyncWorkbenchState) => {
    const branch = controller.task?.context.taskId;
    if (branch && historyBranch && historyBranch !== branch) {
      view.history = historyTabState();
      view.detailOpen = false;
    }
    if (branch) historyBranch = branch;
    const tab = historyTab(state);
    if (!compact()) tab.state.selected ??= firstVersion(tab);
    const panel = tabPanel(id, 'history', 'flex min-w-0 flex-col');
    panel.append(historyList(tab));
    fillSidebar(panel, false);
    // 版本详情里的改动清单（与修改页签同一份组件）放进文档之后才能量位置、渲染窗口
    const detail = historyDetail(tab);
    fillMain('版本详情', detail.element);
    list = detail.list;
    list?.connect(tab.state.list.reveal);
    tab.state.list.reveal = null;
  };
  const historyTab = (state: SyncWorkbenchState): HistoryTab => ({
    source: controller,
    state: view.history,
    timeline: historyTimeline(controller, view.incoming),
    sync: state,
    incoming: view.incoming,
    incomingRead: view.incomingRead,
    id,
    perform: options.perform,
    redraw: paint.now,
    focus: focusKey => refocus(root, focusKey),
    select: selectVersion,
    moreIncoming: () => void moreIncoming(),
    openChangeRequest: prId =>
      options.openChangeRequest ? options.openChangeRequest(prId) : options.navigate(changeRequestPath(prId, 'commits'))
  });
  const selectVersion = (versionId: string, open: boolean) => {
    view.history.selected = versionId;
    if (open && compact()) view.detailOpen = true;
    paint.now();
    focusSelection(`version:${versionId}`);
  };

  // —— 推送框 ——
  /** 推送框此刻的按钮行，与点它会做的事（{@link actionSubject}）。 */
  let footerAction: { readonly row: HTMLElement; readonly subject: string } | null = null;
  const renderFooter = (state: SyncWorkbenchState) => {
    const data = view.changes;
    // 只剩上次没传完的版本：说明已随版本固定（ADMIN-US-229）
    const locked = !!data && data.captured.entryCount === 0 && data.unfinished.length > 0;
    messageLabel.textContent = tx('推送说明');
    message.setAttribute('aria-label', tx('推送说明'));
    message.placeholder = tx('推送说明');
    message.readOnly = locked || !state.pushable;
    avatarSlot.replaceChildren(avatarOf(controller.user?.email ?? ''));
    const parts: HTMLElement[] = [];
    if (locked) parts.push(element('p', '说明已随上次存成的版本固定', 'text-xs text-base-content/70'));
    parts.push(footerRow(state));
    if (options.mainActions) parts.push(mainActions);
    keepChildren(footerTail, parts);
  };
  /**
   * 推送框的主按钮此刻是不是「拉取」：整页上与顶栏同步按钮同一个判定（有待拉取的版本时先拉取）；推送弹窗里是用户明确要推送才打开的（联网提示里的
   * 「推送」就是「不拉取直接推送」，ADMIN-US-252 AC#4），按钮永远是推送，不替用户改成拉取。
   */
  const pulling = (state: SyncWorkbenchState) => !embedded && state.action === 'pull';
  /** 点推送框的按钮会做的事：动作、写在按钮上的分支，推送时还有要推送的那份清单（渲染清单时的捕获位）。 */
  const actionSubject = (state: SyncWorkbenchState): string => {
    const pull = pulling(state);
    return JSON.stringify([pull, state.branch?.name, pull ? null : view.changes?.captured]);
  };
  /**
   * 推送框此刻的按钮行。点它会做的事没变时留着原来的按钮、就地更新，状态刷新落在按下与松开之间也收得到点击；变了就换新：按下时看到的
   * 是另一个动作或另一份清单，松开时不替用户执行没有按过的动作，也不推送没核对过的清单。
   */
  const footerRow = (state: SyncWorkbenchState): HTMLElement => {
    const row = actionRow(state);
    const subject = actionSubject(state);
    if (footerAction?.subject === subject) adoptRow(footerAction.row, row);
    else footerAction = { row, subject };
    return footerAction.row;
  };
  /**
   * 推送框的主按钮（照 GitHub Desktop 的「Commit to main」写作「推送到 〈分支〉」，占满一行）：与顶栏同步按钮同一个判定，有待拉取的版本时先拉取，
   * 其余是推送；都没有时是停用的推送。
   */
  const actionRow = (state: SyncWorkbenchState): HTMLElement => {
    const pull = pulling(state);
    const branch = state.branch;
    const named = !!branch && branch.state !== 'trunk';
    const row = guardedRow(
      {
        text:
          pull ? '拉取'
          : named ? tx('推送到 {v0}', { v0: branch.name })
          : '推送',
        testid: 'my-changes-action',
        icon: pull ? 'cloud-download' : 'cloud-upload',
        reasonId: `${id}-action-reason`,
        primary: true,
        literal: !pull && named
      },
      () => (pulling(workbench.state) ? workbench.state.pullDisabledReason : workbench.state.pushDisabledReason),
      () => void act()
    );
    const node = row.querySelector<HTMLElement>('[data-testid="my-changes-action"]')!;
    node.classList.add('w-full', 'justify-center', '[&>*]:pointer-events-none');
    node.dataset['action'] = pull ? 'pull' : 'push';
    node.setAttribute(
      'aria-label',
      syncActionName(
        { action: pull ? 'pull' : 'push', pushable: state.pushable, pullable: state.pullable },
        node.textContent ?? ''
      )
    );
    // 推送按钮上不写还有几项修改（2026-12-11 用户拍板：条数看页签、顶栏与侧栏上的徽标）；拉取按钮上写要拉取几个版本
    if (pull && state.pullable) node.append(countBadge('↓', state.pullable, 'my-changes-pullable-count'));
    if (state.running) {
      node.setAttribute('aria-busy', 'true');
      node.append(element('span', '', 'loading loading-spinner loading-xs'));
    }
    return row;
  };
  /** 点推送框的按钮：拉取走内核的拉取；推送用说明框与渲染清单时的捕获位，清单已变时重读并提示再点一次。 */
  const act = async () => {
    const state = workbench.state;
    // 清单那边还按着、重绘推迟着时清单已经变了：先画出来，不替用户推送没核对过的清单
    if (footerAction?.subject !== actionSubject(state)) return paint.now();
    if (pulling(state)) {
      if (!state.pullDisabledReason) await state.pull();
      return;
    }
    const data = view.changes;
    if (state.pushDisabledReason || !data) return;
    // 弹窗里只负责核对与确认：说明与渲染清单时的捕获位交给弹窗，弹窗关了之后由内核推送（顶栏显示进行中与结果；过期时重新打开弹窗）
    if (embedded) {
      embedded.submit({ message: message.value, captured: data.captured });
      return;
    }
    const outcome = await workbench.pushWith({ message: message.value, captured: data.captured });
    if (disposed || outcome === 'blocked') return;
    view.stale = outcome === 'stale';
    if (outcome === 'done') edited = false;
    if (view.stale) await reloadChanges();
    paint.follow();
  };

  // —— 读取 ——
  const applyChanges = (data: PendingChanges | null) => {
    view.changes = data;
    if (view.list.selected && !data?.rows.some(row => row.key === view.list.selected)) {
      view.list.selected = null;
      if (view.tab === 'changes') view.detailOpen = false;
    }
    // 修改都推送完了：「完整数据」不再占着右栏，之后再有修改回到字段差异
    if (!data?.rows.length) view.fullData = false;
    summary = data?.rows.length ? pushSummary(data.rows) : '';
    if (!edited) message.value = summary;
  };
  /**
   * 推送进行中清单停在推送前的样子（2026-12-11 用户反馈：推送时界面闪烁）：存成版本、上传与确认之间读到的清单是中间状态——先是「没有未推送的修改」，
   * 再是「上次未完成上传的版本」，最后才是推完之后的结果，逐个采用的话左栏、详情与说明框就一闪一闪。这一轮结束时再读一次，页面一直停在推送时的样子
   * （`settling` 期间不重绘）到读完，一次换成最终的。还没读到过清单（推送进行中才打开本页）时没有可停留的，照常读。
   */
  const holdingChanges = () => view.changesRead && workbench.state.running === 'push';
  /** 记下推送的进出；返回这一次刚好结束了一轮推送。 */
  const trackPush = (): boolean => {
    const running = workbench.state.running === 'push';
    if (running && !pushing) pushRuns++;
    const ended = pushing && !running;
    pushing = running;
    return ended;
  };
  const reloadChanges = serialReader(async () => {
    const runs = pushRuns;
    if (holdingChanges()) return;
    try {
      const data = await readPendingChanges(controller);
      if (holdingChanges() || (view.changesRead && runs !== pushRuns)) return;
      if (!disposed) applyChanges(data);
    } catch (error) {
      if (!disposed) await controller.failure(error);
    }
    settling = false;
    view.changesRead = true;
    paint.follow();
  });
  const reloadIncoming = serialReader(async () => {
    try {
      const data = await readIncoming(controller);
      if (disposed) return;
      view.incoming = data;
    } catch (error) {
      if (!disposed) await controller.failure(error);
    }
    view.incomingRead = true;
    paint.follow();
  });
  const moreIncoming = async () => {
    const data = view.incoming;
    if (!data || !controller.online) return;
    try {
      const groups = await Promise.all(
        data.groups.map(group => (group.before === null ? group : readIncomingMore(controller, group)))
      );
      if (!disposed) view.incoming = { groups };
    } catch (error) {
      if (!disposed) await controller.failure(error);
    }
    paint.follow();
  };
  /** 清单的依据：分支、工作树条目数、未上传的版本、↑N 与轮次；变了才重读。 */
  const changesKey = () => {
    const task = controller.task;
    const state = workbench.state;
    return JSON.stringify([
      task?.context.taskId,
      task?.branchId,
      task?.saved,
      task?.unpushed,
      task?.localHead,
      task?.remoteHead,
      state.pushable,
      state.round
    ]);
  };
  /** 待拉取的依据：↓N、上次检查时间、轮次、云端与本机的头、联网；变了才重读（离线时只取上一次的结果）。 */
  const incomingKey = () => {
    const task = controller.task;
    const state = workbench.state;
    const remote = task && controller.snapshot?.tasks.find(item => item.id === task.context.taskId)?.head;
    return JSON.stringify([
      state.pullable,
      state.checkedAt,
      state.round,
      controller.snapshot?.head,
      controller.localMainHead(),
      controller.online,
      task?.context.taskId,
      task?.remoteHead,
      remote
    ]);
  };
  let readChanges = '';
  let readIncomingKey = '';
  let watched: unknown;
  let unwatch: (() => void) | undefined;
  /** 本机写入（实体页保存、撤销）时重读清单：条数不变的修改也要换上新的改前→改后。 */
  const watchWrites = () => {
    const database = controller.teamDatabase();
    if (database === watched) return;
    unwatch?.();
    watched = database;
    unwatch = database?.onWrite(() => void reloadChanges());
  };
  const follow = () => {
    if (disposed) return;
    watchWrites();
    const pushEnded = trackPush();
    const changes = changesKey();
    // 推送进行中不重读（见 `holdingChanges`）；这一轮结束时无论依据变没变都读一次最终的
    if (!holdingChanges() && (changes !== readChanges || pushEnded)) {
      readChanges = changes;
      if (pushEnded) settling = true;
      void reloadChanges();
    }
    const incoming = incomingKey();
    if (!embedded && incoming !== readIncomingKey) {
      readIncomingKey = incoming;
      void reloadIncoming();
    }
    paint.follow();
  };
  const followMobile = () => {
    if (!compact()) view.detailOpen = false;
    paint.follow();
  };
  /** 浏览器前进后退或站内跳转换了页签（路径）或查询参数：跟着换页签与历史页签里选中的版本。 */
  const followAddress = (tab: MyChangesTab, search: string) => {
    const version = myChangesVersionOf(search);
    const moved = version !== null && version !== view.history.selected;
    // 地址指向的版本换了（即使它恰好就是选中的那个）：标记跟着换，并再滚动过去一次
    const relocated = version !== null && version !== view.history.located;
    if (tab === view.tab && !moved && !relocated) return;
    carryViewMode(tab);
    view.tab = tab;
    if (moved) {
      view.history.selected = version;
    }
    if (relocated) view.history.located = version;
    view.detailOpen = moved && compact();
    paint.follow();
  };

  // 地址的来源：给了路由桥时跟它（它也转达浏览器的前进后退），只跟本页的位置——离开本页之后、卸载之前它还会通知一次；没给时跟 popstate
  const address = options.address;
  const followRoute = () => {
    const now = address?.current();
    // 分区 `history` 是历史页签（`/my-changes/history`），分区 `my-changes` 是修改页签
    if (now?.section === 'my-changes' || now?.section === 'history')
      followAddress(now.section === 'history' ? 'history' : 'changes', now.search);
  };
  const followHistory = () =>
    followAddress(myChangesTabOf(routerPath(window.location.pathname)), window.location.search);
  const unsubscribeAddress = address?.subscribe(followRoute);
  if (!address && !embedded) window.addEventListener('popstate', followHistory);

  const unsubscribe = workbench.subscribe(follow);
  const unsubscribeMobile = options.mobile?.subscribe(followMobile);
  const unsubscribeLanguage = options.subscribeLanguage?.(paint.follow);
  controller.addEventListener('change', follow);
  follow();
  return () => {
    disposed = true;
    paint.dispose();
    unsubscribe();
    unsubscribeMobile?.();
    unsubscribeLanguage?.();
    controller.removeEventListener('change', follow);
    unsubscribeAddress?.();
    window.removeEventListener('popstate', followHistory);
    unwatch?.();
    unmountMainActions?.();
    list?.dispose();
    host.replaceChildren();
  };
}

/** 左栏宽度的范围与本机记忆的键（照 GitHub Desktop 的侧栏拖宽；只是本机的偏好，读写失败时用默认宽度）。 */
const asideWidths = { min: 240, max: 560, initial: 320, step: 16 } as const;
const asideKey = 'rx-admin.my-changes.aside';
/** 「隐藏相同项」在本机的记忆键（只是本机的偏好，读写失败时用默认值：不隐藏；清单的视图记在 `my-changes-list.ts`）。 */
const hideSameKey = 'rx-admin.my-changes.hide-same';

function storedHideSame(): boolean {
  try {
    return window.localStorage.getItem(hideSameKey) === '1';
  } catch {
    return false;
  }
}

function rememberHideSame(hide: boolean): void {
  try {
    window.localStorage.setItem(hideSameKey, hide ? '1' : '0');
  } catch {
    // 本机记不住时只是下次回到不隐藏
  }
}

function storedAsideWidth(): number {
  try {
    const value = Number(window.localStorage.getItem(asideKey));
    return Number.isFinite(value) && value > 0 ? clampAside(value) : asideWidths.initial;
  } catch {
    return asideWidths.initial;
  }
}

function clampAside(width: number): number {
  return Math.min(asideWidths.max, Math.max(asideWidths.min, Math.round(width)));
}

/**
 * 左栏右边缘的拖宽手柄（`my-changes-resizer`，`role="separator"`）：拖动或用左右方向键、Home / End 调整左栏宽度，记在本机，下次打开照旧。
 *
 * @param columns - 两栏的容器（宽度写在它的 `--my-changes-aside` 上）
 * @returns 手柄（常驻元素，重绘不换掉）
 */
function asideResizer(columns: HTMLElement): HTMLElement {
  const handle = element(
    'div',
    '',
    'absolute inset-y-0 -end-1 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-primary/30 focus-visible:bg-primary/40'
  );
  handle.dataset['testid'] = 'my-changes-resizer';
  handle.dataset['focusKey'] = 'resizer';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', tx('调整左栏宽度'));
  handle.setAttribute('aria-valuemin', String(asideWidths.min));
  handle.setAttribute('aria-valuemax', String(asideWidths.max));
  const current = () => clampAside(Number.parseFloat(columns.style.getPropertyValue('--my-changes-aside')) || 0);
  const apply = (width: number, remember: boolean) => {
    const next = clampAside(width);
    columns.style.setProperty('--my-changes-aside', `${next}px`);
    handle.setAttribute('aria-valuenow', String(next));
    if (!remember) return;
    try {
      window.localStorage.setItem(asideKey, String(next));
    } catch {
      // 本机记不住时只是下次回到默认宽度
    }
  };
  apply(current(), false);
  handle.addEventListener('pointerdown', event => {
    event.preventDefault();
    const start = event.clientX;
    const from = current();
    handle.setPointerCapture?.(event.pointerId);
    const move = (next: PointerEvent) => apply(from + next.clientX - start, false);
    const up = () => {
      handle.removeEventListener('pointermove', move);
      apply(current(), true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('pointercancel', up, { once: true });
  });
  handle.addEventListener('keydown', event => {
    const keys: Readonly<Record<string, number>> = {
      ArrowLeft: current() - asideWidths.step,
      ArrowRight: current() + asideWidths.step,
      Home: asideWidths.min,
      End: asideWidths.max
    };
    if (!(event.key in keys)) return;
    event.preventDefault();
    apply(keys[event.key], true);
  });
  return handle;
}

/** 推送框左上角的头像：当前账号邮箱的首字母。 */
function avatarOf(email: string): HTMLElement {
  const node = element(
    'span',
    email.slice(0, 1).toUpperCase(),
    'inline-grid size-6 place-items-center rounded-full bg-primary text-xs font-bold text-primary-content',
    true
  );
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** 条目上某个动作（按标识取，确认框里确认之后执行它）。 */
function attentionAction(item: AttentionItem, id: string): AttentionAction {
  const action = item.actions.find(value => value.id === id);
  if (!action) throw new Error(`attention action ${id} is not on item ${item.id}`);
  return action;
}

/** 最近一个动作的结果：成败与说法，`role="status"`，可聚焦以便读屏读出。 */
function attentionResult(outcome: SyncAttentionOutcome): HTMLElement {
  const node = element(
    'p',
    outcome.message,
    `rounded-box px-3 py-2 text-sm ${outcome.kind === 'success' ? 'bg-success/10' : 'bg-error/10'}`,
    true
  );
  node.dataset['testid'] = 'attention-result';
  node.dataset['kind'] = outcome.kind;
  node.setAttribute('role', 'status');
  node.tabIndex = -1;
  return node;
}

/** 一个上次未完成上传的版本：说明、存成时间与所含记录数。 */
function unfinishedItem(version: UnfinishedVersion): HTMLElement {
  const item = element('li', '', 'flex min-w-0 flex-col');
  item.dataset['versionId'] = version.id;
  item.append(
    userElement('span', version.message, 'break-words font-medium'),
    element(
      'span',
      tx('存成于 {v0} · {v1} 条记录', { v0: dateTime(version.createdAt), v1: version.records }),
      'text-base-content/70',
      true
    )
  );
  return item;
}

/** 丢掉全部未推送修改的确认框的两种说法：分叉条目的「放弃本机修改并跟上」与权限变化条目的「放弃修改」。 */
interface DiscardVariant {
  readonly action: 'discard-follow' | 'discard';
  readonly title: string;
  readonly description: string;
  readonly confirm: string;
}

const discardVariants: Readonly<Record<DiscardVariant['action'], DiscardVariant>> = {
  'discard-follow': {
    action: 'discard-follow',
    title: '放弃本机修改并跟上',
    description:
      '这条分支在此设备上的修改与没推送的版本都会丢掉，分支跟上云端；云端这条分支上的版本保留。放弃后不能恢复，不会向云端发送任何修改。',
    confirm: '放弃并跟上'
  },
  discard: {
    action: 'discard',
    title: '放弃修改',
    description:
      '这条分支在此设备上的修改与没推送的版本都会丢掉，回到云端已确认的版本；放弃后不能恢复，你的角色不变。其他分支上的修改不受影响。',
    confirm: '确认放弃'
  }
};

/** 已合并分支上的「放弃修改」的确认框（ADMIN-US-235 AC#4）。 */
const mergedDiscard: DiscardVariant = {
  action: 'discard',
  title: '放弃修改',
  description:
    '这条分支已合并，它在此设备上的这些修改都会丢掉，不再计入未推送；放弃后不能恢复，主干与合并的结果不变，你回到「主干」。',
  confirm: '确认放弃'
};

function discardItem(
  row: PendingRow,
  schema: SchemaManifest | undefined,
  inUnfinished: boolean,
  context: readonly PendingRow[]
): HTMLElement {
  const item = element('li');
  item.dataset['testid'] = 'my-changes-discard-row';
  item.dataset['recordId'] = row.recordId;
  item.append(userElement('span', recordName(row, schema, context), 'font-medium'));
  if (inUnfinished)
    item.append(element('span', '（在上次未完成上传的版本里另有修改，放弃后仍计入待推送）', 'text-base-content/70'));
  return item;
}

/** 清单的提示：点推送时清单已变（期间别处保存过），已按最新的修改重读。 */
function staleNotice(): HTMLElement {
  const node = element(
    'p',
    '清单在你核对之后有变化，已换成最新的修改；核对后再点一次推送',
    'alert alert-warning alert-soft text-base-content text-sm'
  );
  node.dataset['testid'] = 'my-changes-stale';
  node.setAttribute('role', 'status');
  return node;
}

/** 记录所在实体页的地址，带只筛出这一条记录的 `filter`（实体列表的 `initialFilter`，用户可以清除）。 */
function recordPath(row: PendingRow): string {
  const namespace = row.key.slice(0, row.key.indexOf(':'));
  return `${workbenchPath(`entities/${namespace}/${row.entity}`)}${recordListSearch([row.recordId])}`;
}

/** 带停用原因的按钮的样子。 */
interface GuardedButton {
  readonly text: string;
  readonly testid: string;
  readonly icon: IconName;
  /** 原因文本的元素标识（`aria-describedby` 指向它） */
  readonly reasonId: string;
  readonly primary?: boolean;
  /** 文字已翻译（含用户内容，如分支名），原样显示 */
  readonly literal?: boolean;
}

/**
 * 不可用时保留焦点的按钮：`aria-disabled` 加 `aria-describedby` 读出原因与下一步（原因表同顶栏），点击时再按当前原因判一次，被拦下
 * 不调用动作。
 */
function guardedRow(spec: GuardedButton, reason: () => SyncDisabledReason | null, run: () => void): HTMLElement {
  const row = element('div', '', 'flex flex-wrap items-center gap-2');
  const node = element('button', '', `btn btn-sm gap-1.5 font-medium ${spec.primary ? 'btn-primary' : ''}`);
  node.type = 'button';
  node.dataset['testid'] = spec.testid;
  node.dataset['focusKey'] = spec.testid;
  node.append(icon(spec.icon, 'size-4'), document.createTextNode(spec.literal ? spec.text : tx(spec.text)));
  node.addEventListener('click', () => {
    if (!reason()) run();
  });
  row.append(node);
  const current = reason();
  if (!current) return row;
  const text = reasonText(current);
  node.setAttribute('aria-disabled', 'true');
  // 页面内保留并停用的入口带原因码（ADMIN-US-242 的 testid 契约）
  node.dataset['disabledReason'] = current.code;
  node.setAttribute('aria-describedby', spec.reasonId);
  node.classList.add('btn-disabled', 'pointer-events-auto');
  node.title = text;
  const described = element('span', text, 'sr-only', true);
  described.id = spec.reasonId;
  described.dataset['testid'] = `${spec.testid}-reason`;
  described.dataset['code'] = current.code;
  row.append(described);
  return row;
}

/**
 * 把新画的按钮行（{@link guardedRow}）搬到文档里现有的那一行上：按钮是原来的元素（按下与松开之间换掉它，浏览器不派这次点击），
 * 停用原因随之增删。
 *
 * @param kept - 文档里现有的按钮行
 * @param next - 照此刻的状态新画的按钮行
 */
function adoptRow(kept: HTMLElement, next: HTMLElement): void {
  const [face, ...reason] = next.children;
  adopt(kept.children[0], face);
  keepChildren(kept, [kept.children[0], ...reason]);
}

/** 原因与下一步连成一句（同顶栏）。 */
function reasonText(reason: SyncDisabledReason): string {
  return tx('{v0}。{v1}', { v0: reason.reason, v1: reason.next });
}

/** 计数徽标：方向箭头只作视觉提示（可访问名称里已有带单位的说法）。 */
function countBadge(arrow: string, value: number, testid: string): HTMLElement {
  const node = element('span', '', 'badge badge-sm gap-0.5');
  node.append(element('span', arrow, '', true));
  const count = element('span', String(value), '', true);
  count.dataset['testid'] = testid;
  node.append(count);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** 串行重读：同一时刻只有一个读取在进行，期间再要求重读的，结束后再读一次。 */
function serialReader(read: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  const run = async (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = read().finally(() => {
      running = null;
    });
    await running;
    if (!again) return;
    again = false;
    await run();
  };
  return run;
}
