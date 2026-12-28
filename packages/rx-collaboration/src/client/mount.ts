import { bindPersistentLayer } from '@ui-sdk/core';
import { invitationsEnabled } from '../invitations-switch.js';
import { CollaborationError, demand } from '../model.js';
import { quotaLimits } from '../quota-limits.js';
import { noSpaceAccess } from '../space-features.js';
import { auditView } from './audit-view.js';
import { mountBranches } from './branches-view.js';
import {
  changeRequestGroupOf,
  changeRequestPath,
  changeRequestsPath,
  changeRequestStateOf,
  changeRequestTabOf,
  type ChangeRequestGroup,
  type ChangeRequestState,
  type ChangeRequestTab
} from './change-request-path.js';
import type { SpaceGate } from './controller.js';
import { deviceDataLogout } from './device-data-entry.js';
import { isDetails, type Disclosures } from './disclosure.js';
import {
  alert,
  button,
  closeModals,
  element,
  emptyState,
  modalActions,
  sameChildren,
  selectFocusKey,
  showToned,
  toned,
  userElement,
  workbenchToasts
} from './elements.js';
import { entityPageNotes } from './entity-notes.js';
import { FormDrafts } from './form-drafts.js';
import {
  leaveInvitationInAddress,
  mountInvitationCard,
  showInvitationInAddress,
  type InvitationCardActions
} from './invitation-card.js';
import { carriesInvitation } from './invitation-link.js';
import { invitationsView } from './invitations-view.js';
import { inviteView } from './invite-view.js';
import { useLabels, type CollaborationLabels } from './labels.js';
import { mountMainAction } from './main-action.js';
import { membersView } from './members-view.js';
import { mountMyChanges, myChangesPath } from './my-changes.js';
import {
  appVersion,
  markOfflineReady,
  offlineReadyFor,
  prepareOfflineShell,
  type OfflineShellLocation
} from './offline-shell.js';
import { PullRequestView } from './pr-view.js';
import { protectionView } from './protection-view.js';
import { openPushDialog } from './push-dialog.js';
import { mirrorMoveConfirm, mirrorMoveName, openReloadDialog } from './repair-dialog.js';
import { appSchemaVersion, reloadPage, schemaNotice, schemaReloadPrompt, supersededNotice } from './schema-gate.js';
import { authSession, type AuthSession } from './session.js';
import { unpushedBranches } from './sign-out-confirm.js';
import { encodeSpaceId, sameSpace, spaceRouteGate, workbenchPath, type SpaceSection } from './space-directory.js';
import { focusOpenForm, registerSpaceLeaveGuard, registerSpaceUnsavedSink, spaceUnsavedPath } from './space-leave.js';
import { spaceLoadingPage } from './space-loading.js';
import type { SpaceOperation } from './space-lock.js';
import { mountSpaceUnavailable, type SpaceUnavailableReason } from './space-unavailable.js';
import type { MobileSignal } from './sync-group.js';
import { defaultSyncWorkbench } from './sync-workbench.js';
import { TaskLedger } from './task-ledger.js';
import type { TeamDatabaseFactory } from './team-database.js';
import { invitationEntry } from './team-picker.js';
import { tx, useTranslation, type Translate } from './translate.js';
import { UnsavedInput } from './unsaved-input.js';
import { usagePage, type UsageInput } from './usage-view.js';
import type { WorkbenchEntityVisibility } from './workbench-overview.js';
import { workbenchPages, type WorkbenchPageSettings } from './workbench-pages.js';
/** 本页自己的独占段：遮罩立即挡住，过这么久才显出来（ADMIN-US-250）。 */
const ownGateRevealMs = 400;

/** 挂载协作界面时的选项；三端应用传入的内容对称。 */
export interface CollaborationOptions {
  /** 协作 HTTP 接口的路径前缀，默认 `/collaboration-api`（开发与预览服务器把它代理到真实服务端）。 */
  apiBase?: string;
  /** 应用的全局登录会话，默认 `authSession(apiBase)`；登录与退出在全局登录页与顶栏账号菜单里，团队协作只跟随它的身份。 */
  session?: AuthSession;
  /** 会话失效时页面上「去登录」的去处（应用跳到登录页，并记下回到这里的地址）。 */
  signIn?: () => void;
  /** 应用的翻译函数，入参是 `collaboration.<中文原文>` 形式的消息键与占位符取值；不传则直接显示中文原文。 */
  translate?: Translate;
  /** 订阅应用的语言切换，收到通知后重新渲染；返回取消订阅函数，卸载界面时调用。 */
  subscribeLanguage?: (listener: () => void) => () => void;
  /** 实体与字段在只读面板（共享数据、提交与候选）上的标签（中文原文，经词条表翻译）；不传则实体显示实体名、字段显示清单里声明的显示名。 */
  labels?: CollaborationLabels;
  /**
   * 团队库工厂（ADMIN-US-221）：按「用户 × 团队 × 应用」返回尚未初始化的 AiaoRx，约定见 {@link TeamDatabaseFactory}。
   * 协作包在第一次打开任务时打开它（装上 working-tree 并在空库上启用），切换团队、退出或锁定时关闭。
   */
  createTeamDatabase: TeamDatabaseFactory;
  /**
   * 应用内置的数据模式编号（ADMIN-US-246 步骤二）：三端 `entities/workbench-entities.ts` 的 `WORKBENCH_SCHEMA_VERSION`。与工作台登记的编号
   * 比对：应用较新时工作台副本只读、推送停用，应用较旧时拉取停用；工作台布局常驻说明条，另一个标签页载入了更高编号的应用时提示刷新。
   */
  schemaVersion: number;
  /**
   * 路由（ADMIN-US-237）：分区来自工作台路由（站点根下的段）。界面里换分区与选中变更请求都经它导航，地址变了再按新地址重绘；
   * 工作台不进地址（D-25），挂载即进入部署里唯一的工作台。
   */
  route: CollaborationRoute;
  /** 外壳的移动端判定（`workbenchShell.isMobile`）：「我的修改」页据它把左列表右详情改为上下切换（ADMIN-US-231）；不给时始终两栏。 */
  mobile?: MobileSignal;
  /**
   * 预取工作台路由的各懒加载路由（ADMIN-US-239）：依次 `import()`、不渲染。工作台库打开（首次载入完成）之后、交给离线外壳缓存之前调用，
   * 联网时没打开过的页面离线也打得开。三端各自列出自己的懒加载路由；不给时只缓存已加载的资源。
   */
  prefetch?: () => Promise<unknown>;
  /**
   * 离线外壳：不给时注册包自带的脚本 `/collaboration-sw.js`，它占用站点根；应用登记了自己的页面时给 `offlineShellFor(pages)`，这些页面离线
   * 也打得开。同一来源下还有别的应用（例如用户端占着站点根、管理端在
   * `/admin/`）时，给出自己的脚本地址与范围，或给 `false` 完全不注册——管理端因此不能离线冷启动，其余离线能力不受影响。
   */
  offlineShell?: OfflineShellLocation | false;
  /**
   * 概览、搜索与命令面板里实体的可见范围（ADMIN-US-247）：侧栏列出的命名空间与所需权限的声明，与侧栏同一口径。不给时工作台副本注册的
   * 实体都出现。
   */
  entityVisibility?: WorkbenchEntityVisibility;
  /**
   * 概览与搜索页读的宿主设置（ADMIN-US-247、ADMIN-US-267）：搜索每页条数取外壳偏好。不给时每页 20 条。
   */
  pageSettings?: WorkbenchPageSettings;
}

/** 地址解析出的位置（ADMIN-US-237）。 */
export interface SpaceRouteState {
  /** 工作台路由里的分区 */
  readonly section: SpaceSection;
  /** `pull/:id` 里的变更请求标识 */
  readonly changeId: string | null;
  /**
   * 地址的查询（带 `?`，没有参数时为空串；片段不算）：不是位置，但读查询的页面按它重绘，例如审计页的筛选条件（ADMIN-US-259 AC#4）。
   */
  readonly search: string;
}

/** 应用交给协作界面的路由：读当前位置、订阅地址变化、导航到站内地址。 */
export interface CollaborationRoute {
  readonly current: () => SpaceRouteState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly navigate: (path: string) => void;
}

/** 遮罩上写明的动作名（ADMIN-US-250 占用表）。 */
const gateOperations: Readonly<Record<SpaceOperation | 'push', string>> = {
  pull: '拉取',
  switch: '切换分支',
  enter: '进入工作台',
  // 本机副本修复（ADMIN-US-236）：其他标签页在轻修复的独占段里时遮罩写明它
  repair: '本机副本修复',
  // 更新分支（ADMIN-US-256）：两段与接替登记的确认、放弃都占它
  update: '更新分支',
  // 删除分支（ADMIN-US-253）：分支页删除仅在此设备的分支、清掉已删除分支的本机副本
  remove: '删除分支',
  push: '推送'
};

type CollaborationView =
  | 'workspace'
  | 'dashboard'
  | 'search'
  | 'my-changes'
  | 'branches'
  | 'prs'
  | 'audit'
  | 'members'
  | 'invite'
  | 'invitations'
  | 'protection'
  | 'usage';

/**
 * 变更请求分区的地址（D-33）：一条变更请求带页签（`/pull/:id?tab=…`），列表带状态与分组（`/pulls?state=…&group=…`）。界面里的选中态与地址
 * 各算一次、比较之后决定要不要导航（{@link mountCollaboration} 里的 `reconcileRoute()`）。
 */
function prsAddress(
  id: string | null,
  tab: ChangeRequestTab,
  group: ChangeRequestGroup,
  state: ChangeRequestState
): string {
  return id ? changeRequestPath(id, tab) : changeRequestsPath(group, state);
}

/** 已交付页面的分区与界面内视图的对应；清单里登记、页面尚未交付的分区由路由桥改去第一段（ADMIN-US-237）。 */
const sectionViews: Readonly<Partial<Record<SpaceSection, CollaborationView>>> = {
  // 实体页：协作界面只渲染实体页上方的上下文区（ADMIN-US-238）
  entities: 'workspace',
  // ADMIN-US-247：工作台的概览与搜索页
  dashboard: 'dashboard',
  search: 'search',
  'my-changes': 'my-changes',
  // 「我的修改」页的历史页签（`/my-changes/history`，2026-12-11 起页签用路径）：与修改页签是同一个页面，页面按分区认出当前页签
  history: 'my-changes',
  // 变更请求（D-33，照 GitHub 的拉取请求）：列表 `/pulls` 与详情 `/pull/:id`
  pulls: 'prs',
  // ADMIN-US-253：分支页
  branches: 'branches',
  audit: 'audit',
  members: 'members',
  invite: 'invite',
  invitations: 'invitations',
  protection: 'protection',
  // ADMIN-US-248：「用量与配额」页
  usage: 'usage'
};
/** 分区对应的界面内视图；没有页面的分区按实体页。 */
const viewOf = (section: SpaceSection): CollaborationView => sectionViews[section] ?? 'workspace';
/**
 * 内容只从云端读取的视图：离线冷启动（没有云端的工作区快照）时显示统一的「需要联网」说明（ADMIN-US-239）。邀请成员与邀请记录读的
 * 也是云端快照（ADMIN-US-245）。成员页与主干保护页离线时自己写明原因或只读显示，不在其中。
 */
const cloudViews: ReadonlySet<CollaborationView> = new Set(['prs', 'invite', 'invitations']);
/** ui-sdk 给新建的部件自动编的 id（`ui-sdk-select-N-trigger` 等）：每次重绘都换，不能拿来找回重绘之后的同一元素。 */
const automaticId = /^ui-sdk-/;

/** 一次重绘里各区域的内容：顶栏、提示、左栏与主栏。 */
interface Regions {
  top: HTMLElement[];
  aside: HTMLElement[];
  main: HTMLElement[];
  /** 这一屏是工作台实体页上方的上下文区：首次保存的说明只在这里出现（ADMIN-US-240） */
  context?: boolean;
}

/**
 * 三端共享的协作界面，所有用户内容均通过文本节点渲染。
 *
 * @remarks
 * 分区来自工作台路由（ADMIN-US-237，D-25：一个部署一个工作台，挂载即进入部署里唯一的工作台）。页面结构：吸顶的页头（标题、
 * 在线成员与刷新）、提示条，以及内容区。未登录时内容区是登录提示；不是成员时是「还不是成员」页与接受邀请；进入工作台后按分区：
 * 实体页上方的上下文区（D-28 之后在线与离线都只有出现时才有的说明，ADMIN-US-238；实体页本身由应用在工作台路由里渲染）、变更请求、
 * 历史、审计（ADMIN-US-259）、通知与成员。
 * 各区域每次变化整块重绘。
 *
 * 空间实体页经轻量入口报告对话框里还没保存的输入（`reportSpaceUnsaved`）：有的时候分支状态里另起一行标出，离开页面前浏览器提示，
 * 推送、切换与离开空间都被拦下。
 * @param host 承载界面的容器元素；卸载时会清空其内容。
 * @param options 团队库工厂、路由，以及接口前缀、翻译与标签等可选项。
 * @returns 卸载函数：移除全部监听、关闭还开着的对话框并清空容器；控制器由同步工作台内核持有（ADMIN-US-227），不随界面释放。
 */
export function mountCollaboration(host: HTMLElement, options: CollaborationOptions): () => void {
  useTranslation(options.translate);
  useLabels(options.labels);
  const apiBase = options.apiBase ?? '/collaboration-api';
  const session = options.session ?? authSession(apiBase);
  // 控制器由应用级的同步工作台内核持有（ADMIN-US-227）：初始化、联网监听与退出拦截都在内核里，页面卸载只卸界面。
  // 团队库的身份取自全局会话、主体是作用域里的用户；会话换了人时按会话失效处理（ADMIN-US-222），
  // 授权快照经全局会话的同一个客户端读（ADMIN-US-224）。
  const workbench = defaultSyncWorkbench(apiBase, session);
  workbench.registerTeamDatabaseFactory(options.createTeamDatabase);
  workbench.registerAppSchemaVersion(appSchemaVersion(options.schemaVersion));
  const controller = workbench.controller();
  const formDrafts = new FormDrafts(host);
  host.addEventListener('input', formDrafts.remember);
  host.addEventListener('change', formDrafts.remember);
  const frame = element('div', '', 'flex w-full flex-col gap-4 pb-6');
  const top = element('div');
  const alerts = element('div', '', 'flex flex-col gap-3 empty:hidden');
  const body = element('div');
  body.id = 'collaboration-panel';
  const aside = element('aside', '', 'flex min-w-0 flex-col gap-4');
  const main = element('div', '', 'flex min-w-0 flex-col gap-4');
  const mainTop = element('div', '', 'flex min-w-0 flex-col gap-4 empty:hidden');
  // 首次保存的说明（ADMIN-US-240）：常驻的区域，紧挨上下文条；不随上下文区重绘，读屏只读一次、焦点不丢
  main.append(mainTop);
  body.append(aside, main);
  frame.append(top, alerts, body);
  host.className = 'collaboration page-host group overflow-auto';
  const { region, toast } = workbenchToasts();
  host.replaceChildren(frame, region);
  let busy = 0;
  let disposed = false;
  let offlineFailed = false;
  const offlineWarning = toned('p', '', 'warning', 'text-xs');
  offlineWarning.dataset['testid'] = 'offline-status';
  offlineWarning.dataset['state'] = 'failed';
  const offlineWarnings = () => {
    if (!offlineFailed) return [];
    showToned(offlineWarning, 'warning', tx('离线页面缓存失败：离线时可能打不开页面，在线使用不受影响'));
    return [offlineWarning];
  };
  /** 当前地址与它对应的分区（ADMIN-US-237：空间与分区来自地址）。 */
  let route = options.route.current();
  let view: CollaborationView = viewOf(route.section);
  const render = () => {
    if (!disposed) renderPage();
  };
  /**
   * 空间实体页里未保存的输入（ADMIN-US-238）：实体页经轻量入口报上来，同步给控制器（它据此拦下推送与切换）、
   * 有输入时挂离开提示，并重绘分支状态。
   */
  const unsaved = new UnsavedInput(window, dirty => {
    controller.unsavedInput = dirty;
    // 旧应用的副本等输入保存或取消之后才转为只读（ADMIN-US-292 AC#8）：内核按控制器的变化重开
    if (!dirty && workbench.schema.superseded) controller.changed();
    else render();
  });
  const unregisterUnsaved = registerSpaceUnsavedSink(unsaved.open());
  /** 打开着的分支与所在空间的标识：比较一次操作前后有没有换分支、换空间。 */
  const taskKey = () => {
    const task = controller.task;
    return task ? `${task.context.taskId}|${task.branchId}` : '';
  };
  const spaceKey = () => (controller.workspace ? encodeSpaceId(controller.workspace) : '');
  const perform = async (work: () => Promise<unknown>) => {
    busy++;
    host.setAttribute('aria-busy', 'true');
    const task = taskKey();
    const space = spaceKey();
    const priorLanding = controller.landing;
    try {
      await work();
      // 在同一个空间里打开了另一条分支（新建、打开、从历史恢复、另存）：在线时回到实体页，分支面板与状态条在它上方；
      // 进入空间时回到原来的分支（换了空间）不跳，留在地址指向的页面。本页发出的合并落地了（ADMIN-US-235：「主干」位置换到建在
      // 新主干头上的一条，或来源分支回到「主干」）不算打开了另一条分支：合并成功之后留在原地，同一键合并到主干（ADMIN-US-262 AC#10）
      const mergeLanded = controller.landing !== null && controller.landing !== priorLanding;
      if (taskKey() && taskKey() !== task && spaceKey() === space && controller.snapshot && !mergeLanded)
        view = 'workspace';
    } catch (error) {
      await controller.failure(error);
    } finally {
      busy--;
      host.setAttribute('aria-busy', String(busy > 0));
      render();
    }
  };
  // 首次载入的进度页（ADMIN-US-239）：常驻、原地更新，进度变化时读屏只读变了的那一句，Tab 到「重试」之后焦点不丢
  const loadingPage = spaceLoadingPage(() => void perform(() => controller.retrySpaceLoad()));
  const disclosures: Disclosures = { isOpen: key => formDrafts.isOpen(key), reveal: render };
  // 变更请求页写明本机还有几项未推送（ADMIN-US-262 AC#5）：本机打开着的分支与 ↑N 取同步工作台内核的；合并条件清单上缺人时的出路
  // 经应用路由打开「邀请成员」「主干保护」（ADMIN-US-263 AC#3）
  /** 下一次画出「邀请成员」页时把焦点放在角色下拉上：从变更请求页清单上的「邀请审核者」进入（ADMIN-US-263 AC#3），画出一次即清掉。 */
  let inviteFocusRole = false;
  const prs = new PullRequestView(
    controller,
    perform,
    render,
    disclosures,
    path => {
      inviteFocusRole = path === workbenchPath('invite');
      options.route.navigate(path);
    },
    () => workbench.state.branch
  );
  /** 上一次上报的查看位置（{@link reportViewing}）。 */
  let viewing = '';
  /**
   * 按路由上报在线位置（ADMIN-US-265 AC#5，Realtime Presence，只是协作提示）：正在查看的变更请求取路由参数，正在查看的记录取变更请求页的
   * 选中记录；只在路由、选中记录或上下文变化时调用，与上次相同时不上报，不随每次重绘。所在分支由控制器在状态变化时补上（ADMIN-US-254 AC#2）。
   */
  const reportViewing = () => {
    const prId = view === 'prs' && route.section === 'pulls' ? route.changeId : null;
    const recordId = prId ? prs.selectedRecord : null;
    const key = JSON.stringify([prId, recordId]);
    if (key === viewing) return;
    viewing = key;
    controller.trackPresence(prId, recordId);
  };
  prs.viewingChanged = reportViewing;
  /** 通知要定位的讨论线程属于哪个 PR：离开这个 PR 的讨论就不再定位。 */
  let focusPr: string | null = null;
  /** 刚定位过的讨论（{@link keepLandedThread}）；用户动手或离开这条变更请求之后为 null。 */
  let landedThread: string | null = null;
  /** 此刻的账号 × 团队 × 应用。 */
  const contextKey = () =>
    JSON.stringify([controller.user?.id, controller.workspace?.teamId, controller.workspace?.appId]);
  /** 上一次重绘的账号 × 团队 × 应用：变了，PR 的选中状态就属于上一个上下文。 */
  let renderedContext = '';
  /** 正在加入工作台：控制器随之进入工作台，这期间清单还没重读，不能因此判为不是成员（见 {@link enterRoute}）。 */
  let accepting = false;
  /** 加入成功之后（命令已生效、控制器已进入工作台）：回到工作区，去掉地址里的邀请片段，提示并导航。 */
  const afterJoin = () => {
    leaveInvitationInAddress();
    controller.notify('邀请已接受', 'success');
    options.route.navigate('/');
    render();
  };
  /**
   * 平台确定失败的拒绝（`failed`：函数没有执行权等，ADMIN-US-290 阶段 M）照实提示：卡片随后重读预览换呈现，提示写明这次没有完成。
   */
  const shownIfFailed = (work: Promise<void>) =>
    work.catch((error: unknown) => {
      if (error instanceof CollaborationError && error.code === 'failed') void controller.failure(error);
      throw error;
    });
  /**
   * 邀请的落地卡片（ADMIN-US-245）：不经 `perform`——命令被拒与结果不确定都由卡片自己按预览、成员投影核对并换呈现，
   * 不弹全局的失败提示。令牌只在卡片的内存里，不写任何本机存储；接受与拒绝经平台的 RPC（ADMIN-US-290 阶段 M），没有幂等键。
   */
  const landingActions: InvitationCardActions = {
    preview: ticket => controller.previewInvitation(ticket),
    join: async ticket => {
      accepting = true;
      try {
        await shownIfFailed(controller.acceptInvitation(ticket.teamId, ticket.appId, ticket.id, ticket.token));
      } finally {
        accepting = false;
      }
      afterJoin();
    },
    decline: ticket => shownIfFailed(controller.declineInvitation(ticket.teamId, ticket.id, ticket.token)),
    joined: async ticket => {
      accepting = true;
      try {
        if (!(await controller.enterIfMember(ticket.teamId, ticket.appId))) return false;
      } finally {
        accepting = false;
      }
      afterJoin();
      return true;
    },
    enter: () => {
      options.route.navigate('/');
      render();
    },
    switchAccount: async () => {
      const logout = deviceDataLogout();
      demand(logout, 'configuration', '账号清理入口尚未就绪');
      await logout();
    },
    leave: leaveInvitationInAddress,
    online: () => navigator.onLine,
    changed: render
  };
  const landing = mountInvitationCard(landingActions);
  /**
   * 页面地址带着邀请（打开链接、登录之后回来）时，登录之后才读预览、打开落地卡片；同一个账号只开一次，
   * 地址片段后来换成另一份邀请（在已打开的页面里再打开一条链接）时重新开（`reopen`）。
   */
  let landedFor: string | null = null;
  const landOnInvitation = (reopen = false) => {
    const user = controller.user?.id ?? null;
    if (!user || (landedFor === user && !reopen) || !carriesInvitation(location.href)) return;
    landedFor = user;
    landing.open(location.href);
  };
  const hashChanged = () => landOnInvitation(true);
  /** 粘贴框解析成功：把链接带到地址上（换账号登录、刷新都回到这张卡片）并打开它。 */
  const openInvitation = (link: string) => {
    landedFor = controller.user?.id ?? null;
    showInvitationInAddress(link);
    landing.open(link);
  };
  /** 邀请表单指向成员表里的某一行（ADMIN-US-245）：导航到成员页，重绘之后把焦点放到那一行。 */
  let memberToShow: string | null = null;
  const showMember = (userId: string) => {
    memberToShow = userId;
    options.route.navigate(workbenchPath('members'));
  };
  /** 正在进入的工作台（工作区标识）：同一个工作台的进入不重复发起。 */
  let entering: string | null = null;
  /**
   * 进入部署里唯一的工作台。云端目录还没返回时可先打开此身份已验证的本机副本。
   * 读到的清单里没有工作台时，页面显示「还不是成员」或无权访问。
   */
  const enterRoute = () => {
    // 工作台副本在本页开着时被移除（ADMIN-US-234）：停在说明页，不按地址重新进入
    // 另一个标签页正在重新载入本机副本（ADMIN-US-236 AC#8）：库已关、遮住，等修复完成的通知，不按地址重新进入
    if (!controller.user || controller.removedCopy || controller.repairHeld) return;
    if (!controller.online) {
      enterOffline();
      return;
    }
    const cached = controller.cachedWorkbench();
    const target = controller.directoryLoaded ? controller.workbench() : cached;
    if (!target) {
      if (controller.workspace && controller.directoryLoaded && !accepting)
        void perform(() => controller.leaveWorkspace());
      return;
    }
    if (controller.workspace && sameSpace(controller.workspace, target)) return;
    if (controller.spaceLocksMissing) return;
    const key = encodeSpaceId(target);
    if (entering === key) return;
    entering = key;
    // 换了上下文的那次重绘按地址取分区与选中态（见 renderPage）
    void perform(() =>
      cached && sameSpace(cached, target) ?
        controller.selectWorkspace(target, { localFirst: true })
      : controller.selectWorkspace(target)
    ).finally(() => {
      if (entering === key) entering = null;
    });
  };
  /**
   * 离线进入工作台（ADMIN-US-237 AC#5）：取此设备上这个身份进入过的那一个；载入过就不访问网络打开它的库，没载入过的由页面说明
   * 首次进入需要联网。
   */
  const enterOffline = () => {
    const target = controller.rememberedWorkbench();
    if (!target || (controller.workspace && sameSpace(controller.workspace, target))) return;
    if (!controller.spaceLoadedOnDevice(target)) return;
    const key = encodeSpaceId(target);
    if (entering === key) return;
    entering = key;
    void perform(() => controller.enterSpaceOffline(target)).finally(() => {
      if (entering === key) entering = null;
    });
  };
  /**
   * 分区与变更请求的选中态按地址取：地址变了、或换了上下文之后。变更请求的列表与详情都由地址给出（D-33）：列表的状态与分组、详情的页签都写在
   * 查询里，界面里换了它们由 {@link reconcileRoute} 把地址带过去。
   */
  const fromRoute = () => {
    view = viewOf(route.section);
    const id = route.section === 'pulls' ? route.changeId : null;
    // 通知的去向带讨论标识（ADMIN-US-265：`/pull/:id?thread=<讨论>`）：定位到那条讨论，刷新后按地址再定位一次
    const thread = id ? new URLSearchParams(route.search).get('thread') : null;
    if (id && thread) {
      prs.focusThread = thread;
      focusPr = id;
      prs.filter = 'all';
    }
    if (!id) {
      prs.selected = null;
      prs.selectedRecord = null;
      if (route.section !== 'pulls') return;
      // 列表（概览的待我审核进入 `/pulls?group=review`，ADMIN-US-247 AC#3）：状态与分组照地址，不写的是打开的、全部
      prs.group = changeRequestGroupOf(route.search) ?? 'all';
      prs.state = changeRequestStateOf(route.search);
      return;
    }
    if (id !== prs.selected) prs.show(id);
    prs.tab = changeRequestTabOf(route.search);
  };
  /** 地址变了：按新地址换分区与选中的变更请求，再让控制器跟上工作台。 */
  const applyRoute = () => {
    route = options.route.current();
    fromRoute();
    reportViewing();
    enterRoute();
    render();
  };
  /** 在线读到的清单里没有工作区（不是成员、已被移出）：页面显示「还不是成员」或无权访问；接受邀请进行中不下这个结论。 */
  const unreachable = () => controller.directoryLoaded && !controller.workbench() && !accepting;
  /** 不可进入页：同一种原因在重绘之间复用同一个元素，换原因或离开时卸载。 */
  let unavailable: { reason: SpaceUnavailableReason; node: HTMLElement; dispose: () => void } | undefined;
  /** 空间的遮罩（ADMIN-US-250）与它对应的状态。 */
  let gateNode: HTMLDialogElement | undefined;
  /** 撤掉遮罩在 UI SDK 常驻层里的登记。 */
  let releaseGateLayer: (() => void) | undefined;
  let gateKey = '';
  /** 遮罩不变时的上一次内容键：换了遮罩就退出放弃输入的二次确认。 */
  let gateBase = '';
  /**
   * 遮罩上的二次确认：`moved` 遮罩上点了「放弃输入并跟随」（ADMIN-US-250 AC#2），或 `mirror-dirty` 遮罩上点了「搬到新分支」
   * （ADMIN-US-236 AC#2）。
   */
  let discarding = false;
  /** 遮罩打开前有焦点的元素（撤遮罩时还回去）。 */
  let gateReturn: { node: HTMLElement | null; testid: string | null } | undefined;
  /** 本页自己的动作：遮罩立即挡住，过一会儿才显出来。 */
  let gateReveal: ReturnType<typeof setTimeout> | undefined;
  const unavailablePage = (reason: SpaceUnavailableReason): HTMLElement => {
    if (unavailable?.reason === reason) return unavailable.node;
    unavailable?.dispose();
    const node = element('div');
    // 「还不是成员」与无权访问（曾是成员、此设备留有锁定副本）两页都给出从邀请链接加入的路径（ADMIN-US-240）：落地卡片在说明之上，
    // 粘贴邀请链接的框在说明之下（ADMIN-US-245）；离线时同样给，卡片写明需要联网。不用邀请的部署两样都没有
    const joinable = invitationsEnabled() && (reason === 'not-member' || reason === 'no-access');
    const user = controller.user;
    const dispose = mountSpaceUnavailable(node, {
      reason,
      // 被移出之后：保留并锁定的未推送项数读本机记录（服务端此时已读不到），当时未保存的输入只在不刷新的这一次写（ADMIN-US-233）；
      // 主动退出的（ADMIN-US-272，本机记录里有退出的标记）写明你已退出工作台
      left:
        reason === 'no-access' && user ?
          {
            unpushed: unpushedBranches(localStorage, user.id).reduce((sum, branch) => sum + branch.unpushed, 0),
            inputLost: controller.leftWithUnsavedInput,
            reason: new TaskLedger(localStorage).leftWorkbench(user.id) ? 'left' : 'removed'
          }
        : undefined,
      lead: joinable ? landing.node : undefined,
      extra: joinable ? invitationEntry(openInvitation) : undefined,
      actions: {
        signIn: () => options.signIn?.(),
        retry: () => void perform(() => controller.retrySpaceLoad()),
        reload: () => window.location.reload()
      }
    });
    unavailable = { reason, node, dispose };
    return node;
  };
  const dropUnavailable = () => {
    unavailable?.dispose();
    unavailable = undefined;
  };
  /**
   * 「我的修改」页（ADMIN-US-231）：自己订阅内核与控制器、自己重绘（说明框里的输入与列表的焦点在整块重绘之间不丢），在重绘之间复用
   * 同一个元素，离开这个分区时卸载。
   */
  let myChanges: { node: HTMLElement; dispose: () => void } | undefined;
  /** 「我的修改」页与推送弹窗共用的那一份选项：弹窗里挂的是同一个提交视图（ADMIN-US-229，2026-12-10）。 */
  const myChangesShared = () => ({
    workbench,
    controller,
    perform,
    navigate: (path: string) => options.route.navigate(path),
    mobile: options.mobile,
    translate: options.translate,
    subscribeLanguage: options.subscribeLanguage
  });
  const myChangesPage = (): HTMLElement => {
    if (myChanges) return myChanges.node;
    const node = element('div');
    const dispose = mountMyChanges(node, {
      ...myChangesShared(),
      selectTab: tab => options.route.navigate(myChangesPath(tab)),
      // 站内跳转只换了查询（侧栏点「我的修改」回到修改页签、带版本的历史地址）也跟着换页签与选中的版本（D-32）
      address: options.route,
      // 页底推送按钮旁的主动作（ADMIN-US-262）：与分支菜单里的同一个判定与执行；「合并到主干」不在这里挂（用户 2026-12-08 拍板），
      // 「查看变更请求」也不在这里挂（用户 2026-12-10：推送框信息太密集，简化；分支菜单里仍有）
      mainActions: target =>
        mountMainAction(target, {
          workbench,
          navigate: path => options.route.navigate(path),
          testid: 'my-changes-main-action',
          exclude: ['merge-to-main', 'view-change-request'],
          translate: options.translate,
          subscribeLanguage: options.subscribeLanguage
        }),
      // 历史页签里合并版本的「查看变更请求」：切到变更请求分区并展开它的版本（ADMIN-US-275 AC#2）
      openChangeRequest
    });
    node.className = 'flex min-h-0 min-w-0 flex-1 flex-col';
    myChanges = { node, dispose };
    return node;
  };
  // 顶栏的「推送」在任何页面上都弹出推送弹窗、不跳转（ADMIN-US-229，2026-12-10 用户拍板）：内核的 `push()` 经这里打开，弹窗里挂「我的修改」页的提交视图
  const unregisterPushDialog = workbench.registerPushDialog(({ restoreFocus }) =>
    openPushDialog({ page: myChangesShared(), restoreFocus })
  );
  const dropMyChanges = () => {
    myChanges?.dispose();
    myChanges = undefined;
  };
  /** 「分支」页（ADMIN-US-253）：同「我的修改」页，在重绘之间复用同一个元素，离开这个分区时卸载。 */
  let branches: { node: HTMLElement; dispose: () => void } | undefined;
  const branchesPage = (): HTMLElement => {
    if (branches) return branches.node;
    const node = element('div');
    const dispose = mountBranches(node, {
      source: workbench.branchManagement(controller),
      perform,
      navigate: path => options.route.navigate(path),
      mobile: options.mobile,
      translate: options.translate,
      subscribeLanguage: options.subscribeLanguage
    });
    branches = { node, dispose };
    return node;
  };
  const dropBranches = () => {
    branches?.dispose();
    branches = undefined;
  };
  /** 概览与搜索页（ADMIN-US-247）：同分支页，在重绘之间复用同一个元素；搜索暂不可用时的重试重新载入页面，带搜索插件重开工作台副本。 */
  const overview = workbenchPages({
    workbench,
    controller,
    navigate: path => options.route.navigate(path),
    visibility: options.entityVisibility,
    retrySearch: () => window.location.reload(),
    settings: options.pageSettings,
    translate: options.translate,
    subscribeLanguage: options.subscribeLanguage
  });
  /** 已交给离线外壳缓存过的工作台库：库打开之后才懒加载的资源（sqlite-wasm 等）也要缓存，离线冷启动才打得开。 */
  let offlinePrepared: unknown;
  const prepareOffline = () => {
    const database = controller.teamDatabase();
    if (!database || database === offlinePrepared) return;
    offlinePrepared = database;
    refreshOfflineShell(true);
  };
  /**
   * 焦点在面板的输入控件里：用户正在打字，整块重绘会打断输入。ui-sdk 下拉（ADMIN-US-278）同原生 `<select>`：焦点在触发按钮或展开的
   * 列表里的一项上都算，免得与数据无关的重绘把展开着的列表换掉。取值只来自地址的控件（`data-route-control`，如审计页的筛选；ui-sdk
   * 下拉挂在触发按钮上）不算：重绘按地址画回同一个取值，焦点由重绘接回（{@link routeControlOf}），推迟反而让新条件的结果停在占位上。
   */
  const typing = () => {
    const active = document.activeElement;
    if (!active || !host.contains(active)) return false;
    const picker = active.closest('ui-select');
    if (picker) return !picker.querySelector('[data-route-control]');
    return active.matches('input, select, textarea') && !active.matches('[data-route-control]');
  };
  /** 打字期间或指针按着时收到变化、跳过了重绘：焦点离开输入控件、指针松开之后补上，免得面板停在过期的画面上。 */
  let stale = false;
  /**
   * 按着的指针（没有按着时为 null）：这期间的重绘等点击落定再做。按下与松开之间换掉按钮，浏览器就不派发点击，用户点了没有反应。
   * 只记最近按下的那个：两个手指同时按着时浏览器不派发点击。
   */
  let pressed: number | null = null;
  /** 松开之后等点击落定的定时器。 */
  let settling: ReturnType<typeof setTimeout> | undefined;
  /**
   * 触屏与手写笔抬起之后最多等点击这么久（毫秒）。真实 Chromium 里触屏的点击在 pointerup 之后另派一个任务，重绘抢在前面的话，点击会落在
   * 新换上的按钮上，带的就是用户没看过的数据。划过一段才抬起这类没有点击的，等满为止。
   */
  const tapWait = 1000;
  /**
   * 上一次画出来的控制器快照修订号与内容代次：修订前进（广播、checkUpdates 的刷新采纳了新修订）或内容缓存交付了新数据（详情重读完成等）时，
   * 打字也照常重绘，免得把数据变化一起冻住；两者都没变的纯提示噪音仍推迟（协作:81）。指针按着时推迟的也记在这里，由 `urgent` 补画。
   */
  let renderedRevision: number | undefined;
  let renderedGeneration: number | undefined;
  /** 指针按着时推迟的重绘里有新数据，或推迟时命令还在执行：松开之后照常画，不再等焦点离开输入控件。 */
  let urgent = false;
  /**
   * 指针按着：这次重绘推迟到松开。按钮留在原处，点击照常到达，动作带的是用户看着的那一份的修订与预览，数据已变时由服务端照常拒绝。
   * 退出登录、换了账号或工作台、失去访问权时旧页面不再作数，不推迟；空间的遮罩立即挡住，不等松开。
   *
   * @param fresh - 这次变化带来了新数据
   * @returns 推迟了；false 时由调用方照常画
   */
  const holdForPress = (fresh = false) => {
    if (pressed === null || !controller.snapshot || contextKey() !== renderedContext) return false;
    stale = true;
    urgent ||= fresh || busy > 0;
    renderGate();
    return true;
  };
  const change = () => {
    landOnInvitation();
    enterRoute();
    prepareOffline();
    const revision = controller.snapshot?.revision;
    const generation = controller.contentGeneration;
    const same = revision === renderedRevision && generation === renderedGeneration;
    const held = holdForPress(!same);
    if (!held && controller.user && !busy && typing() && same) {
      stale = true;
      return;
    }
    renderedRevision = revision;
    renderedGeneration = generation;
    if (!held) render();
  };
  /** 补上推迟的重绘；还在打字时只补 `urgent` 的，与 {@link change} 同一个口径。 */
  const catchUp = () => {
    if (stale && pressed === null && (urgent || !typing())) render();
  };
  // 失焦时焦点还没落到下一个控件上：等这一轮事件处理完再看
  const leaveInput = () => setTimeout(catchUp);
  /**
   * 左键（触摸、笔尖）按下，或中键（在新标签页打开链接）按下；右键弹出菜单，不推迟。上一次松开还没落定时一并作废，等这一次松开。
   */
  const press = ({ button, pointerId }: PointerEvent) => {
    if (button > 1) return;
    clearTimeout(settling);
    settling = undefined;
    pressed = pointerId;
  };
  /** 已松开：等 `wait` 毫秒补上推迟的重绘；不写时是下一个任务，点击已经落定。 */
  const settle = (wait = 0) => {
    if (pressed === null) return;
    clearTimeout(settling);
    settling = setTimeout(() => {
      settling = undefined;
      pressed = null;
      catchUp();
    }, wait);
  };
  /** 指针抬起：鼠标的 click 与 pointerup 在同一个任务里派发；触屏与手写笔等点击到了再算（{@link tapWait}）。 */
  const lift = ({ pointerId, pointerType }: PointerEvent) => {
    if (pointerId === pressed) settle(pointerType === 'touch' || pointerType === 'pen' ? tapWait : 0);
  };
  /** 抬起之后等的点击到了。 */
  const tapped = () => {
    if (settling !== undefined) settle();
  };
  /** 指针被取消（开始滚动、原生拖放）：不会再有点击。 */
  const cancel = ({ pointerId }: PointerEvent) => {
    if (pointerId === pressed) settle();
  };
  /** 弹出系统菜单、切走窗口：松开不一定送到本页。 */
  const interrupt = () => settle();
  /** 按着的指针移动时已没有键按下：松开没有送到本页，按已松开算，免得页面一直不刷新。 */
  const move = ({ pointerId, buttons }: PointerEvent) => {
    if (pointerId === pressed && buttons === 0 && settling === undefined) settle();
  };
  controller.addEventListener('change', change);
  // 首次保存的说明出现与关闭只改同步状态、控制器不派发变化（ADMIN-US-240 AC#6）：说明换了才重绘，打字时照旧推迟（AC#7）
  // 变更请求页的「本机还有 N 项未推送」读本机分支的 ↑N（ADMIN-US-262 AC#5）：推送让它归零同样只改同步状态，
  // 变更请求的修订先于它到达时，页面上的说明会留下，所以 ↑N 变了也重绘
  let shownHint = workbench.state.hint;
  let shownUnpushed = workbench.state.branch?.unpushed;
  // 另一个标签页载入了更高编号的应用（ADMIN-US-246 AC#7）：只改内核的比对快照，控制器不派发变化，换了才重绘
  let shownNewer = workbench.schema.newer;
  const unsubscribeHint = workbench.subscribe(() => {
    const { hint, branch } = workbench.state;
    const { newer } = workbench.schema;
    if (hint === shownHint && branch?.unpushed === shownUnpushed && newer === shownNewer) return;
    shownHint = hint;
    shownUnpushed = branch?.unpushed;
    shownNewer = newer;
    if (holdForPress()) return;
    if (controller.user && !busy && typing()) {
      stale = true;
      return;
    }
    render();
  });
  // 已在另一台设备删除、此设备没有未推送修改的分支：清掉本机副本（ADMIN-US-253 AC#17），每条只试一次
  const sweepBranches = () =>
    void workbench
      .branchManagement(controller)
      .sweep()
      .catch((error: unknown) => controller.failure(error));
  controller.addEventListener('change', sweepBranches);
  host.addEventListener('focusout', leaveInput);
  host.addEventListener('pointerdown', press);
  document.addEventListener('pointerup', lift);
  document.addEventListener('pointermove', move);
  document.addEventListener('click', tapped, true);
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('contextmenu', interrupt);
  window.addEventListener('blur', interrupt);
  /** 点在下拉之外即收起（团队切换、在线成员）。 */
  const closeMenus = (event: Event) => {
    for (const menu of host.querySelectorAll<HTMLDetailsElement>('details.dropdown[open]'))
      if (!(event.target instanceof Node && menu.contains(event.target))) menu.open = false;
  };
  /** Esc 收起展开着的下拉，焦点回到它的开关上。 */
  const escapeMenus = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    for (const menu of host.querySelectorAll<HTMLDetailsElement>('details.dropdown[open]')) {
      menu.open = false;
      menu.querySelector<HTMLElement>(':scope > summary')?.focus();
    }
  };
  document.addEventListener('click', closeMenus);
  host.addEventListener('keydown', escapeMenus);
  for (const type of ['wheel', 'pointerdown', 'keydown'] as const) host.addEventListener(type, releaseLandedThread);
  window.addEventListener('hashchange', hashChanged);
  function renderPage() {
    stale = false;
    urgent = false;
    const context = contextKey();
    if (context !== renderedContext) {
      renderedContext = context;
      toast.dismiss();
      // 换了账号或工作台：上一个上下文的选中态作废，按地址重新取
      prs.selected = null;
      prs.selectedRecord = null;
      fromRoute();
      viewing = '';
      reportViewing();
    }
    formDrafts.rememberDisclosures();
    const disclosure = formDrafts.focusedDisclosure();
    const active = document.activeElement;
    const typed = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
    const focusLabel = typed ? typed.getAttribute('aria-label') : null;
    const selection = typed?.selectionStart ?? null;
    const routeControl = routeControlOf(active);
    const kept = typed ? null : keptFocus(active);
    const layout = regions();
    // 实体页上方的上下文区只占它需要的高度，下面是应用的实体页（ADMIN-US-238）；其余分区占满页面
    const contextArea = !!layout.context;
    host.className =
      contextArea ?
        'collaboration group max-h-[45vh] shrink-0 overflow-auto'
      : 'collaboration page-host group overflow-auto';
    host.dataset['section'] = contextArea ? 'entities' : view;
    top.className =
      'sticky top-0 z-20 flex flex-col gap-3 border-b border-base-300 bg-base-100/95 px-4 py-4 backdrop-blur md:px-6';
    top.replaceChildren(...layout.top);
    top.hidden = !layout.top.length;
    alerts.replaceChildren(...notices());
    aside.replaceChildren(...layout.aside);
    // 自己重绘的页面（「我的修改」）在重绘之间是同一个元素：原样留着，不摘下再插回（那样会丢掉页面里的焦点）
    if (!sameChildren(mainTop, layout.main)) mainTop.replaceChildren(...layout.main);
    // 实体页上方没有要说明的事（D-28）：整块不占位
    frame.hidden = !!layout.context && !layout.main.length && !alerts.childElementCount;
    const filled = !!myChanges && layout.main.includes(myChanges.node) && !options.mobile?.value;
    if (myChanges && !layout.main.includes(myChanges.node)) dropMyChanges();
    if (branches && !layout.main.includes(branches.node)) dropBranches();
    overview.sweep(layout.main);
    aside.hidden = !layout.aside.length;
    body.className =
      layout.aside.length ? 'grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]' : 'flex flex-col gap-4';
    fillHeight(filled);
    if (prs.focusThread) focusThread(prs.focusThread);
    else keepLandedThread();
    // 草稿键不含当前分支：评论、回复这些输入属于变更请求，不属于位置，另一个标签页换了位置之后未发送的文字与焦点照旧保留（ADMIN-US-250 AC#12）
    formDrafts.restore(
      JSON.stringify([controller.user?.id, controller.workspace?.teamId, controller.workspace?.appId, prs.selected]),
      JSON.stringify([controller.user?.id, controller.workspace?.teamId, controller.workspace?.appId])
    );
    if (focusLabel) restoreFocus(focusLabel, selection);
    if (routeControl) restoreRouteControl(routeControl);
    if (disclosure) formDrafts.focusDisclosure(disclosure);
    if (kept) restoreKept(kept);
    reconcileRoute();
    renderGate();
    focusMember();
  }
  /** 成员页渲染出来之后，把焦点放到邀请表单指向的那一行（找不到就留到下一次重绘）。 */
  function focusMember() {
    if (!memberToShow || view !== 'members') return;
    const row = host.querySelector<HTMLElement>(`[data-member-id="${CSS.escape(memberToShow)}"]`);
    if (!row) return;
    memberToShow = null;
    row.tabIndex = -1;
    row.scrollIntoView?.({ block: 'center' });
    row.focus();
  }
  /**
   * 界面里换了分区或选中的变更请求（打开任务、点开通知、建好变更请求、没有成员管理权时回到第一个页面）：
   * 把地址带过去。地址对变更请求分区的选中态有权威（协作:442）：地址已到列表而重绘时选中态还留着一条变更请求（送审后回到列表的竞态），
   * 按地址清掉选中、留在列表，不把地址弹回详情；详情地址与选中不符时按地址取。按地址取完之后的下一个微任务再重绘并重估（列表的筛选变化
   * 仍把地址带过去），导航同样放到下一个微任务，免得在这次重绘里重入。
   */
  function reconcileRoute() {
    if (!controller.snapshot || !controller.workspace) return;
    // 登记进工作台的自定义页面（ADMIN-US-242 AC#6）：协作界面只渲染上方的上下文区，地址留在页面上
    if (route.section === 'page' && view === 'workspace') return;
    if (view === 'prs' && route.section === 'pulls') {
      const stale =
        route.changeId === null ? prs.selected !== null : prs.selected !== null && prs.selected !== route.changeId;
      if (stale) {
        // 地址是列表而选中态还留着一条，或地址的详情与选中不符：按地址取（与地址变化时的 fromRoute 同一套）
        fromRoute();
        queueMicrotask(() => {
          reportViewing();
          render();
        });
        return;
      }
    }
    const shown =
      route.section === 'pulls' ?
        prsAddress(
          route.changeId,
          changeRequestTabOf(route.search),
          changeRequestGroupOf(route.search) ?? 'all',
          changeRequestStateOf(route.search)
        )
      : workbenchPath(route.section);
    // 地址的分区本来就渲染这个视图时不动它：「我的修改」页的历史页签（分区 `history`）与修改页签是同一个视图，不能弹回修改页签
    const desired =
      view === 'prs' ? prsAddress(prs.selected, prs.tab, prs.group, prs.state)
      : viewOf(route.section) === view ? shown
      : workbenchPath(sectionOf(view));
    if (desired !== shown) {
      queueMicrotask(() => options.route.navigate(desired));
    }
  }
  /** 按登录状态与地址决定各区域的内容。 */
  function regions(): Regions {
    const empty = { aside: [], top: [] };
    if (!controller.user) {
      // 离线打开工作台地址、身份已过期：说明需要联网重新登录，登录入口离线时停用（ADMIN-US-237 AC#5）
      return { ...empty, main: [controller.online ? signedOut() : unavailablePage('locked')] };
    }
    // 工作台副本在本页开着时被移除（ADMIN-US-234 AC#5、AC#6）：停在说明页，点「重新载入」才走首次载入
    if (controller.removedCopy) return { ...empty, main: [unavailablePage('removed')] };
    // 在线读不到部署的工作区：此设备留有该身份的副本为无权访问（曾是成员），否则为「还不是成员」（C12「一个工作台」）
    if (unreachable())
      return { ...empty, main: [unavailablePage(controller.hasDeviceCopy() ? 'no-access' : 'not-member')] };
    // 浏览器不支持工作台级协调（Web Locks、BroadcastChannel）：不进入工作台（ADMIN-US-250）
    if (controller.spaceLocksMissing) return { ...empty, main: [unavailablePage('locks-unavailable')] };
    const here = !!controller.snapshot && !!controller.workspace;
    if (!here && !controller.online) return offlineRegions();
    dropUnavailable();
    // 首次载入（ADMIN-US-239）：进度页写明已载入与总数；暂停与失败停在同一页写明原因、给出重试。载完之前不显示任何记录、不放行到页面
    const load = here ? controller.spaceLoad : null;
    if (load) {
      loadingPage.show(load);
      return { ...empty, main: [loadingPage.node] };
    }
    const pending = { ...empty, main: [] };
    if (gated()) return pending;
    if (here || controller.teamDatabase()) {
      const local = localRegions();
      if (local) return local;
    }
    // 本机副本优先打开（刷新页面）：团队页还在后台读、库也还没打开时，概览与搜索页先画出来，写明正在打开副本与正在建立索引，不留空白
    // （ADMIN-US-247 AC#6）；其余分区的内容要等团队页或库
    if (controller.workspace && (view === 'dashboard' || view === 'search')) return overviewRegions(view);
    if (!here) return pending;
    const content = {
      prs: () => prs.view(),
      members: () => membersView(controller, perform, { navigate: path => options.route.navigate(path) }),
      invite: () => {
        const focusRole = inviteFocusRole;
        inviteFocusRole = false;
        return inviteView(controller, perform, { showMember, focusRole });
      },
      invitations: () => invitationsView(controller, perform),
      // 审计页的筛选条件写在地址的查询里（ADMIN-US-259 AC#4）：换条件即导航，按新地址重绘
      audit: () =>
        auditView(controller, perform, disclosures, {
          navigate: path => options.route.navigate(path),
          search: route.search,
          mobile: options.mobile
        }),
      protection: () => protectionView(controller, perform, { navigate: path => options.route.navigate(path) }),
      usage: () => usagePage(usageInput())
    }[view as Exclude<CollaborationView, 'workspace' | 'my-changes' | 'branches' | 'dashboard' | 'search'>]();
    return { ...empty, top: offlineWarnings(), main: [...landed(), content] };
  }
  /**
   * 「用量与配额」页的数据（ADMIN-US-248）：团队页里的用量与配额覆盖值，加上命令入口公开配置里的部署级默认值；两样都读到之前为 null。
   * 离线时团队页是上次读到的那一份，页面写明显示的是上次读到的值。
   */
  function usageInput(): UsageInput | null {
    const data = controller.snapshot;
    const settings = controller.quotaSettings();
    if (!data || !settings) return null;
    return {
      usage: data.usage,
      limits: quotaLimits(data, settings),
      settings,
      readAt: controller.readAt,
      online: controller.online
    };
  }
  /**
   * 当前分区过不过得了路由的门（ADMIN-US-242）：与三端的门组件同一个判定（`spaceRouteGate()`）。不放行时协作界面不渲染分区的内容
   * （成员表等不出现在页面上），地址不变，无权访问页由门组件显示；工作台本机库还没打开时不下结论。
   */
  function gated(): boolean {
    const access = { ...controller.grants(), role: null, ready: !!controller.teamDatabase() };
    return !spaceRouteGate(workbenchPath(sectionOf(view)), access, noSpaceAccess).open;
  }
  /** 已是成员时，邀请的落地卡片显示在落地页面的内容区上方（ADMIN-US-245）。 */
  function landed(): HTMLElement[] {
    return landing.visible() ? [landing.node] : [];
  }
  /**
   * 实体页与登记进工作台的自定义页面上方的上下文区，在线与离线同一个布局：不再有旧「工作台」面板（D-28，ADMIN-US-238）。同步走顶栏，
   * 分支的上下文条、落后说明与另存在分支菜单里（离线时在此设备已有的分支之间切换也在那里，ADMIN-US-252 AC#2），待处理事项在
   * 「我的修改」页；只剩邀请的落地卡片与跟着实体页走的说明（未保存的输入、历史恢复），都没有时整块不占位。
   */
  function entityContext(): Regions {
    return { top: [], aside: [], main: [...landed(), ...entityPageNotes(controller)], context: true };
  }
  /** 「我的修改」页自带页头，缓存失败警告在页头之上。 */
  function myChangesRegions(): Regions {
    return { aside: [], top: [], main: [...offlineWarnings(), ...landed(), myChangesPage()] };
  }
  /** 分支页（ADMIN-US-253）自带标题，自己订阅和重绘。 */
  function branchesRegions(): Regions {
    return { aside: [], top: [], main: [...offlineWarnings(), ...landed(), branchesPage()] };
  }
  /** 概览与搜索页（ADMIN-US-247）自带标题，自己订阅和重绘。离线时从本机读取。 */
  function overviewRegions(page: 'dashboard' | 'search'): Regions {
    return { aside: [], top: [], main: [...offlineWarnings(), ...landed(), overview[page]()] };
  }
  /**
   * 离线时（ADMIN-US-237 AC#5）：此设备上这个身份载入过的工作台不联网进入；没载入过（或首次载入没有完成）时说明首次进入需要联网。
   * 进入之后实体页、自定义页面与「我的修改」页与在线时同一个布局；依赖云端的页面写明需要联网。
   */
  function offlineRegions(): Regions {
    const empty = { aside: [], top: [] };
    const remembered = controller.rememberedWorkbench();
    if (!remembered || !controller.spaceLoadedOnDevice(remembered))
      return { ...empty, main: [unavailablePage('offline-first-entry')] };
    dropUnavailable();
    if (gated()) return { ...empty, main: [] };
    // 成员与权限需要联网：页面自己写明原因、不显示名单，恢复联网后不刷新即载入（ADMIN-US-241 AC#1）
    if (view === 'members') return { ...empty, main: [membersView(controller, perform)] };
    // 主干保护离线只读：显示此设备上次在线读到的配置，从未读到过时写明需要联网（ADMIN-US-243 AC#8）
    if (view === 'protection')
      return {
        ...empty,
        main: [protectionView(controller, perform, { navigate: path => options.route.navigate(path) })]
      };
    // 审计页离线冷启动（ADMIN-US-259 AC#7）：审计页自己写明查看审计需要联网，不显示空列表、不发请求
    if (view === 'audit')
      return {
        ...empty,
        main: [
          auditView(controller, perform, disclosures, {
            navigate: path => options.route.navigate(path),
            search: route.search,
            mobile: options.mobile
          })
        ]
      };
    // 依赖云端的页面（变更请求、历史、通知，以及读云端工作区快照的邀请成员、邀请记录）离线且没有已加载的内容：统一的
    // 「需要联网」说明，不发请求（ADMIN-US-239、ADMIN-US-245）
    if (cloudViews.has(view)) return { ...empty, main: [onlineRequired()] };
    const entered = !!controller.workspace && sameSpace(controller.workspace, remembered);
    return (entered ? localRegions() : null) ?? { aside: [], top: [], main: [] };
  }
  function localRegions(): Regions | null {
    if (view === 'workspace') return entityContext();
    if (view === 'my-changes') return myChangesRegions();
    if (view === 'branches') return branchesRegions();
    if (view === 'dashboard' || view === 'search') return overviewRegions(view);
    return null;
  }
  /** 依赖云端的页面在离线时的说明（`space-online-required`，ADMIN-US-239）：这几个页面同一份，恢复联网后照常进入。 */
  function onlineRequired(): HTMLElement {
    const node = emptyState(
      'cloud-off',
      '需要联网',
      '这个页面的内容从云端读取，离线时不发请求；恢复联网后即可查看。实体页离线照常可用。'
    );
    node.dataset['testid'] = 'space-online-required';
    return node;
  }
  /** 会话失效或已退出（应用的路由随后会带到登录页）：说明并提供「去登录」。 */
  function signedOut(): HTMLElement {
    const actions =
      options.signIn ? [button('去登录', options.signIn, false, { tone: 'primary', icon: 'log-in' })] : [];
    return emptyState('lock', '登录后进入工作台', '登录状态已失效或已退出，重新登录后回到这里。', actions);
  }
  /** 关掉画出来的那一条提示 `message`；它之后又来了新的（指针按着时推迟了重绘），留下新的。 */
  function dismissMessage(message: string) {
    if (controller.message === message) controller.notify('');
    render();
  }
  /**
   * 「我的修改」页照 GitHub Desktop 占满内容区的高度（左栏列表与右栏详情各自滚动）：从页面框到页面本身一路设 `min-h-0` 与 `flex-1`，
   * 页面框底部不留间距（2026-12-10 用户拍板），页面贴着内容区的底边；其余分区照旧随内容增高、由宿主滚动，页面下方留一段间距。
   */
  function fillHeight(fill: boolean) {
    frame.classList.toggle('h-full', fill);
    frame.classList.toggle('pb-6', !fill);
    for (const node of [body, main, mainTop]) {
      node.classList.toggle('min-h-0', fill);
      node.classList.toggle('flex-1', fill);
    }
  }
  /**
   * 历史页签从合并版本打开它的变更请求（ADMIN-US-275 AC#2）：切到变更请求分区并选中它，落在版本页签（D-33）——分支上的版本与作者不在主干的
   * 祖先链里，在这里列出；地址直接跟上（`/pull/:id?tab=commits`），不等重绘之后的 {@link reconcileRoute}（协作:442：地址对选中态有权威）。
   */
  function openChangeRequest(prId: string) {
    prs.show(prId, 'history');
    view = 'prs';
    options.route.navigate(changeRequestPath(prId, 'commits'));
    render();
  }
  /**
   * 滚动到通知要定位的讨论线程并把焦点移到它上面（通知列表已被替换，键盘与读屏从这条讨论接着读）。线程要等 PR 详情加载完才出现在
   * 讨论里：没找到就留到下一次重绘，离开这个 PR 才放弃（讨论与清单、改动在同一屏上，ADMIN-US-263）。地址还没跟上时也留到下一次重绘：
   * {@link reconcileRoute} 在下一个微任务导航，导航之后整页重绘，在那之前移过去的焦点会随重绘丢到 body。
   */
  function focusThread(threadId: string) {
    if (view !== 'prs' || prs.selected !== focusPr) {
      prs.focusThread = null;
      return;
    }
    if (route.section !== 'pulls' || route.changeId !== focusPr) return;
    const selector = `#thread-${CSS.escape(threadId)}`;
    let thread = host.querySelector<HTMLElement>(selector);
    if (!thread) return;
    if (isDetails(thread) && !thread.open) {
      // 已解决的讨论折叠着（对话页签）：展开触发 toggle 通知重绘，重绘后渲染完整讨论并恢复展开状态
      thread.open = true;
      thread = host.querySelector<HTMLElement>(selector);
      if (!thread) return;
    }
    // 展开后聚焦讨论卡本身（折叠容器的内部），焦点不落在 details 外壳上
    if (thread.tagName === 'DETAILS') {
      const article = thread.querySelector<HTMLElement>(selector);
      if (article) thread = article;
    }
    thread.scrollIntoView({ block: 'center' });
    thread.focus({ preventScroll: true });
    prs.focusThread = null;
    landedThread = threadId;
  }
  /**
   * 定位之后、用户动手之前（滚轮、按键、按下指针）详情里还在陆续载入的区块（改动、合并预览）会把讨论挤出视口：每次重绘若它已不在视口里，
   * 再滚回去一次，焦点不动（ADMIN-US-265：通知点开或刷新之后仍落在这条讨论上）。离开这条变更请求或用户动手之后不再管。
   */
  function keepLandedThread() {
    if (!landedThread) return;
    if (view !== 'prs' || prs.selected !== focusPr) {
      landedThread = null;
      return;
    }
    const thread = host.querySelector<HTMLElement>(`#thread-${CSS.escape(landedThread)}`);
    const box = thread?.getBoundingClientRect();
    if (!thread || !box?.height) return;
    if (box.bottom < 0 || box.top > window.innerHeight) thread.scrollIntoView({ block: 'center' });
  }
  /** 用户动手之后不再把讨论滚回视口。 */
  function releaseLandedThread() {
    landedThread = null;
  }
  /**
   * 页头下方的提示：最近一条提示与待确认的请求。最近一条提示在未登录时也显示：
   * 初始化失败（离线时缓存授权已过期等）的原因只在这里。
   */
  function notices(): HTMLElement[] {
    const list: HTMLElement[] = [];
    // 数据模式比对（ADMIN-US-246 AC#6、AC#7）：工作台布局里的常驻说明条与旧标签页的刷新提示
    const schema = workbench.schema;
    const notice = schema.superseded ? supersededNotice(reloadPage) : schemaNotice(schema.direction);
    if (notice) list.push(notice);
    if (schema.newer !== null && !schema.superseded) list.push(schemaReloadPrompt(reloadPage));
    if (controller.followed !== null) list.push(followedNotice(controller.followed));
    if (controller.messageDisplay === 'toast') {
      const { message, messageTone } = controller;
      controller.notify('');
      toast[messageTone](tx(message), { duration: messageTone === 'warning' ? 8000 : 3000 });
    } else if (controller.message) list.push(messageNotice());
    return list;
  }
  /**
   * 最近一条提示；失败提示带折叠的技术详情（错误码与原始消息，ADMIN-US-232）——原始消息只在这里，不进提示正文。
   * 结果不确定的请求不在这里：它们是「我的修改」页需要处理里的条目（ADMIN-US-232），全局的待确认提示随之下线。
   */
  function messageNotice(): HTMLElement {
    const { message, messageDetail: detail } = controller;
    const dismiss = () => dismissMessage(message);
    if (!detail) return alert(message, controller.messageTone, dismiss);
    const content = element('div', '', 'min-w-0 space-y-1');
    content.append(element('p', message));
    const details = element('details', '', 'text-xs opacity-80');
    details.dataset['testid'] = 'notice-details';
    details.append(
      element('summary', '技术详情', 'cursor-pointer select-none'),
      element('p', tx('错误码：{v0}', { v0: detail.code }), 'font-mono', true),
      element('p', detail.raw, 'break-all font-mono', true)
    );
    content.append(details);
    return alert(content, controller.messageTone, dismiss);
  }
  /** 跟随另一个标签页换了位置之后的常驻提示（ADMIN-US-250 AC#1）。 */
  function followedNotice(branch: string): HTMLElement {
    const node = alert(tx('另一个标签页已切换到分支：{v0}', { v0: branch }), 'info');
    node.dataset['testid'] = 'space-notice';
    node.dataset['kind'] = 'followed';
    // 按着时又换了位置：留下新的那一条
    const confirm = () => (controller.followed === branch ? controller.dismissFollowed() : render());
    const dismiss = button('知道了', confirm, false, { tone: 'ghost', size: 'xs' });
    dismiss.dataset['testid'] = 'space-notice-dismiss';
    node.append(dismiss);
    return node;
  }
  /**
   * 空间的遮罩（ADMIN-US-250）：原生模态对话框，它之外的内容（含实体页的表单对话框与顶栏）都不可交互，表单的输入不动；Esc 不关闭。
   * `busy` 写明哪个动作、由谁发起、已进行多久，结束后自动消失；`moved` 给出切回与放弃输入并跟随两个出路。
   */
  function renderGate(): void {
    const current = controller.gate;
    const gate = current?.reason === 'busy' && current.operation === 'enter' && !current.remote ? null : current;
    // 「搬到新分支」停用与否（ADMIN-US-236）、切不切得回去（ADMIN-US-292 AC#8）也写在遮罩上：它们变了要重绘
    const base =
      gate ?
        JSON.stringify(
          gate.reason === 'mirror-dirty' ? { ...gate, blocked: controller.mirrorMoveBlocked }
          : gate.reason === 'repairing' ? { ...gate, blocked: controller.reloadBlocked, online: controller.online }
          : gate.reason === 'moved' ? { ...gate, superseded: controller.copySuperseded() }
          : gate
        )
      : '';
    if (base !== gateBase) discarding = false;
    gateBase = base;
    const key = base && discarding ? `${base}#discard` : base;
    if (key === gateKey) return;
    gateKey = key;
    closeGate();
    if (!gate) return;
    const dialog = element('dialog', '', 'modal');
    // 本页自己的短动作（切换分支常在几百毫秒内结束）不闪一下遮罩：照样立即挡住，只是晚一点显出来
    if (gate.reason === 'busy' && !gate.remote) {
      dialog.style.opacity = '0';
      gateReveal = setTimeout(() => (dialog.style.opacity = ''), ownGateRevealMs);
    }
    dialog.dataset['testid'] = 'space-gate';
    dialog.dataset['reason'] = gate.reason;
    dialog.addEventListener('cancel', event => event.preventDefault());
    const box = element('div', '', 'modal-box space-y-3');
    box.setAttribute('role', 'status');
    if (gate.reason === 'busy') {
      const by = gate.remote ? tx('另一个标签页') : tx('本页');
      box.append(
        element(
          'p',
          tx('{v0}正在{v1}，结束后自动恢复', { v0: by, v1: tx(gateOperations[gate.operation]) }),
          'font-medium',
          true
        )
      );
      const elapsed = element('p', '', 'text-sm text-base-content/70', true);
      elapsed.dataset['testid'] = 'space-gate-elapsed';
      const tick = () => {
        elapsed.textContent = tx('已进行 {v0} 秒', { v0: Math.floor((Date.now() - gate.startedAt) / 1000) });
      };
      tick();
      const timer = setInterval(() => (elapsed.isConnected ? tick() : clearInterval(timer)), 1000);
      box.append(elapsed);
    } else if (gate.reason === 'mirror-dirty') {
      box.append(...mirrorGate(gate));
    } else if (gate.reason === 'merged') {
      box.append(...mergedGate(gate));
    } else if (gate.reason === 'archived') {
      box.append(...archivedGate(gate));
    } else if (gate.reason === 'repairing') {
      box.append(...repairingGate());
    } else if (gate.reason === 'misplaced') {
      // 事后核对发现刚才的保存落在了别的分支（ADMIN-US-250 AC#9）：保存不回退，「知道了」之后本页跟随到那条分支
      box.append(
        element(
          'p',
          tx('刚才保存的记录（{v0} {v1}）存到了分支「{v2}」，保存没有回退', {
            v0: gate.entity,
            v1: gate.record,
            v2: gate.branch
          }),
          'font-medium',
          true
        ),
        modalActions(gateAction(tx('知道了'), 'acknowledge', () => controller.resolveMisplaced()))
      );
    } else {
      box.append(
        element(
          'p',
          tx('这张表单是在「{v0}」上打开的，另一个标签页已切到「{v1}」', { v0: gate.from, v1: gate.to }),
          'font-medium',
          true
        ),
        ...movedActions(gate)
      );
    }
    dialog.append(box);
    document.body.append(dialog);
    // 登记为 UI SDK 的常驻层：实体表单这类模态弹层（早于遮罩打开）把它外面的按下当外部按下、吞掉随后的点击，遮罩上的按钮就点不动；
    // 常驻层不被模态层置为 inert，在它里面的按下也不算外部按下（ADMIN-US-250 AC#2）
    releaseGateLayer = bindPersistentLayer(dialog);
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    gateReturn = { node: active, testid: active?.dataset['testid'] ?? null };
    dialog.showModal();
    gateNode = dialog;
  }
  /**
   * 撤遮罩并把焦点还回去：遮罩打开前有焦点的元素还在就还给它；被重绘换掉了（例如芯片）就还给同一标识的新元素。
   */
  function closeGate(): void {
    clearTimeout(gateReveal);
    if (!gateNode) return;
    releaseGateLayer?.();
    releaseGateLayer = undefined;
    gateNode.close();
    gateNode.remove();
    gateNode = undefined;
    const back = gateReturn;
    gateReturn = undefined;
    if (back?.node?.isConnected) back.node.focus();
    else if (back?.testid) document.querySelector<HTMLElement>(`[data-testid="${back.testid}"]`)?.focus();
  }
  /**
   * `moved` 遮罩的出路：切回原分支，或放弃输入并跟随；放弃要二次确认（ADMIN-US-250 AC#2），确认之前「返回」回到两个出路。副本已由更新的
   * 应用打开过时切不了分支，不给「切回」（ADMIN-US-292 AC#8）。
   */
  function movedActions(gate: Extract<SpaceGate, { reason: 'moved' }>) {
    const redraw = (next: boolean) => async () => {
      discarding = next;
      renderGate();
    };
    if (!discarding)
      return [
        modalActions(
          ...(controller.copySuperseded() ?
            []
          : [gateAction(tx('切回「{v0}」', { v0: gate.from }), 'switch-back', () => controller.resolveMoved('back'))]),
          gateAction(tx('放弃输入并跟随'), 'discard-follow', redraw(true))
        )
      ];
    return [
      element(
        'p',
        tx('放弃这张表单里未保存的输入，跟随到「{v0}」？放弃的输入不能恢复', { v0: gate.to }),
        'text-sm',
        true
      ),
      modalActions(
        gateAction(tx('返回'), 'discard-cancel', redraw(false)),
        gateAction(tx('确认放弃'), 'discard-confirm', () => controller.resolveMoved('follow'))
      )
    ];
  }
  /**
   * `merged` 遮罩（ADMIN-US-235 AC#2）：当前分支已被别人合并，写明去向；「拉取」与同步按钮的拉取是同一轮，本页有未保存的输入时停用并
   * 写明原因，去向写的是继续保存的修改在拉取时搬到新分支（AC#5）；「继续编辑」撤遮罩。两个动作都记下这条分支已确认，这台设备不再为它
   * 起遮罩。
   */
  function mergedGate(gate: Extract<SpaceGate, { reason: 'merged' }>): HTMLElement[] {
    const next =
      gate.unpushed || controller.unsavedInput ?
        tx('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支')
      : tx('拉取后回到主干，看到合并后的数据');
    const pull = gateAction(tx('拉取'), 'pull', async () => {
      if (controller.unsavedInput) return;
      controller.acknowledgeMergedGate();
      await workbench.state.pull();
    });
    pull.dataset['testid'] = 'merged-gate-pull';
    const parts = [
      element('p', tx('分支「{v0}」已合并', { v0: gate.branch }), 'font-medium', true),
      element('p', next, 'text-sm', true)
    ];
    if (controller.unsavedInput) {
      const reason = toned('p', tx('有未保存的输入：先保存或取消，再拉取'), 'warning', 'text-sm');
      reason.id = 'merged-gate-pull-reason';
      pull.setAttribute('aria-disabled', 'true');
      pull.setAttribute('aria-describedby', reason.id);
      pull.classList.add('btn-disabled');
      parts.push(reason);
    }
    const resume = gateAction(tx('继续编辑'), 'continue', async () => controller.acknowledgeMergedGate());
    resume.dataset['testid'] = 'merged-gate-continue';
    return [...parts, modalActions(pull, resume)];
  }
  /**
   * `archived` 遮罩（ADMIN-US-253 AC#15）：当前分支已在另一台设备归档，写明保存只留在此设备、恢复后才能推送；「去分支页恢复」导航到分支页，
   * 「继续编辑」撤遮罩、表单原样留着。两个动作都记下这台设备已为它起过遮罩。
   */
  function archivedGate(gate: Extract<SpaceGate, { reason: 'archived' }>): HTMLElement[] {
    const restore = gateAction(tx('去分支页恢复'), 'restore', async () => {
      controller.acknowledgeArchivedGate();
      options.route.navigate(workbenchPath('branches'));
    });
    const resume = gateAction(tx('继续编辑'), 'continue', async () => controller.acknowledgeArchivedGate());
    return [
      element('p', tx('分支「{v0}」已在另一台设备归档', { v0: gate.branch }), 'font-medium', true),
      element('p', '在这里保存的修改只留在此设备，恢复分支后才能推送', 'text-sm'),
      modalActions(restore, resume)
    ];
  }
  /**
   * `mirror-dirty` 遮罩（ADMIN-US-250 AC#7、ADMIN-US-236 AC#1、AC#2）：写明几条修改存到了不该存的位置、修改没有丢，列出记录的显示名
   * （用户内容，不带错误码）。出路是「搬到新分支」（D-25 只有一个工作台，没有「离开此空间」；本机工作台库下线之后也没有本机数据这条出路，
   * ADMIN-US-267）。「搬到新分支」先在遮罩上确认（写明新分支的名称），确认后交给控制器，完成后遮罩随之撤掉；修复停用（没有修复包存储、没有编辑权）
   * 时停用并读出原因。
   */
  function mirrorGate(gate: Extract<SpaceGate, { reason: 'mirror-dirty' }>): HTMLElement[] {
    const list = element('ul', '', 'list-disc space-y-1 ps-5 text-sm');
    for (const record of gate.records) {
      const row = userElement('li', record.name);
      row.dataset['testid'] = 'mirror-gate-record';
      list.append(row);
    }
    const parts: HTMLElement[] = [
      element('p', '本机副本需要修复，修改没有丢', 'font-medium'),
      element('p', tx('有 {v0} 条修改存到了不该存的位置', { v0: gate.records.length }), 'text-sm', true),
      list
    ];
    const back = async () => {
      discarding = false;
      renderGate();
    };
    if (discarding) {
      const name = mirrorMoveName(Date.now());
      const accept = () => perform(() => controller.moveMirror(name));
      const confirm = { count: gate.records.length, name, unsaved: controller.unsavedInput, cancel: back, accept };
      return [...parts, ...mirrorMoveConfirm(confirm)];
    }
    const blocked = controller.mirrorMoveBlocked;
    const move = gateAction(tx('搬到新分支'), 'move-mirror', async () => {
      if (blocked) return;
      discarding = true;
      renderGate();
    });
    move.dataset['testid'] = 'mirror-gate-move';
    if (blocked) {
      const reason = toned('p', tx(blocked), 'warning', 'text-sm');
      reason.id = 'mirror-gate-move-reason';
      move.setAttribute('aria-disabled', 'true');
      move.setAttribute('aria-describedby', reason.id);
      move.classList.add('btn-disabled');
      parts.push(reason);
    }
    return [...parts, modalActions(move)];
  }
  /**
   * `repairing` 遮罩（ADMIN-US-236 AC#6）：重新载入本机副本在中途被打断，写明修复未完成、导出的修改仍在此设备上，完成之前实体页不可
   * 编辑。「继续修复」打开修复对话框从记下的那一步继续（离线、或此页面不能修复时停用并读出原因）；D-25 之后没有「离开此空间」，
   * 本机工作台库下线之后也没有本机数据这条出路（ADMIN-US-267）。
   */
  function repairingGate(): HTMLElement[] {
    const parts: HTMLElement[] = [
      element('p', '本机副本修复未完成', 'font-medium'),
      element('p', '导出的修改仍在此设备上；修复完成之前不能编辑。点继续修复，结果与一次做完相同', 'text-sm')
    ];
    const blocked = controller.reloadBlocked ?? (controller.online ? null : tx('继续修复要从云端取回数据：联网后再试'));
    const resume = gateAction(tx('继续修复'), 'resume', async () => {
      if (blocked) return;
      const reload = controller.reloadCopy();
      controller.gate = null;
      controller.changed();
      await openReloadDialog({ reload, resume: true, schema: () => controller.schema() });
    });
    resume.dataset['testid'] = 'repair-gate-resume';
    if (blocked) {
      const reason = toned('p', blocked, 'warning', 'text-sm');
      reason.id = 'repair-gate-resume-reason';
      resume.setAttribute('aria-disabled', 'true');
      resume.setAttribute('aria-describedby', reason.id);
      resume.classList.add('btn-disabled');
      parts.push(reason);
    }
    return [...parts, modalActions(resume)];
  }
  function gateAction(text: string, action: string, run: () => Promise<void>): HTMLElement {
    const node = button(text, () => perform(run), false, {
      tone:
        ['switch-back', 'acknowledge', 'discard-confirm', 'pull', 'move-mirror', 'resume'].includes(action) ? 'primary'
        : 'ghost',
      literal: true
    });
    node.dataset['testid'] = 'space-gate-action';
    node.dataset['action'] = action;
    return node;
  }
  function restoreFocus(label: string, selection: number | null) {
    const candidates = [
      ...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[aria-label], textarea[aria-label]')
    ];
    const target = candidates.find(node => node.getAttribute('aria-label') === label);
    if (!target) return;
    target.focus({ preventScroll: true });
    // email、number 等类型的输入框不支持选区，调用 setSelectionRange 会抛错
    const selectable =
      target instanceof HTMLTextAreaElement || ['text', 'search', 'password', 'tel', 'url'].includes(target.type);
    if (selection !== null && selectable) target.setSelectionRange(selection, selection);
  }
  /** 重绘前焦点所在的、取值只来自地址的控件的键（`data-route-control`）；焦点不在这样的控件上时为 undefined。 */
  function routeControlOf(active: Element | null): string | undefined {
    // 在展开的原生下拉里回车选定时，change 事件发出的那一刻焦点在被选的 option 上：取它所在的下拉
    return active instanceof HTMLElement && host.contains(active) ?
        active.closest<HTMLElement>('[data-route-control]')?.dataset['routeControl']
      : undefined;
  }
  /** 重绘换掉了取值只来自地址的控件：同一个键的新控件接回焦点（键盘用户换了筛选条件之后不掉到页面开头，ADMIN-US-259 AC#10）。 */
  function restoreRouteControl(key: string) {
    host.querySelector<HTMLElement>(`[data-route-control="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  /**
   * 重绘前焦点停在协作界面里一个不是输入框的元素上（停用的合并按钮、清单上的一项、讨论，ADMIN-US-263 AC#2；ui-sdk 下拉的触发按钮或
   * 展开的列表里的一项，ADMIN-US-278 AC#8）：记下重绘之后找回它的选择器——有 `id` 按 `id`（ui-sdk 自动编的不算，每次新建都换），
   * 在 ui-sdk 下拉里时按它触发按钮上的焦点键，否则按界面里唯一的 `data-testid`（{@link keptSelector}）；都没有就不记。输入框由
   * {@link restoreFocus} 按标签找回。
   */
  function keptFocus(active: Element | null): { node: Element; selector: string } | null {
    if (!(active instanceof HTMLElement) || !host.contains(active)) return null;
    if (active.id && !automaticId.test(active.id)) return { node: active, selector: `#${CSS.escape(active.id)}` };
    const selector = keptSelector(active);
    return selector && host.querySelectorAll(selector).length === 1 ? { node: active, selector } : null;
  }
  /**
   * 没有可用 `id` 时找回焦点元素的选择器：在 ui-sdk 下拉里时按它触发按钮上的焦点键（{@link selectFocusKey}），重绘之后焦点交给新下拉的
   * 触发按钮，展开着的列表随旧下拉一起换掉了；否则按 `data-testid`。
   */
  function keptSelector(active: HTMLElement): string | null {
    const key = selectFocusKey(active);
    if (key) return `[data-focus-key="${CSS.escape(key)}"]`;
    const testid = active.dataset['testid'];
    return testid ? `[data-testid="${CSS.escape(testid)}"]` : null;
  }
  /**
   * 与本人无关的整页重绘（详情懒加载、实时送来的变化）换掉了有焦点的元素、焦点随之落到 body：还给重绘后的同一元素，键盘与读屏
   * 从原处接着读。元素还在、或别的逻辑已经移过焦点时不动；重绘之后找不到唯一的那一个也不另找别处。
   */
  function restoreKept(kept: { node: Element; selector: string }) {
    if (kept.node.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    const found = host.querySelectorAll<HTMLElement>(kept.selector);
    if (found.length === 1) found[0].focus({ preventScroll: true });
  }
  /**
   * 把已加载的资源交给离线外壳缓存（ADMIN-US-239）。`full` 表示工作台库已打开，先预取懒加载路由再缓存。
   * 宿主的 `data-offline-ready` 表示本版应用已完成预取和缓存。
   */
  function refreshOfflineShell(full: boolean) {
    const shell = options.offlineShell;
    if (shell === false) return;
    const version = appVersion();
    host.dataset['offlineReady'] = String(offlineReadyFor(version));
    void (async () => {
      // 首次载入尚未完成时也要缓存账号菜单的设备数据对话框。先等这次导入完成，资源清单才能包含它。
      if (navigator.onLine) await import('./device-data.js');
      if (full) await options.prefetch?.();
      const cached = await prepareOfflineShell(version, shell);
      if (full && cached) markOfflineReady(version);
    })()
      .then(() => (offlineFailed = false))
      .catch(() => (offlineFailed = true))
      .finally(() => {
        if (disposed) return;
        host.dataset['offlineReady'] = String(offlineReadyFor(version));
        render();
      });
  }
  landOnInvitation();
  enterRoute();
  reportViewing();
  render();
  const unsubscribeLanguage = options.subscribeLanguage?.(render);
  const unsubscribeRoute = options.route.subscribe(applyRoute);
  // 移动端判定翻转时整体重绘：审计页等按宽窄取版式的分区跟着换版式
  const unsubscribeMobile = options.mobile?.subscribe(render);
  // 离开工作台（例如后退）之前：编辑界面还有未保存的输入就拦下，提示先保存或取消并把焦点放回表单
  const unregisterLeave = registerSpaceLeaveGuard(pathname => {
    // 有未保存的输入时只放行留在那个实体页上的导航（只换查询参数）；去别的页面一律拦下，焦点回到打开着的表单。会话已失效（身份已清掉）
    // 时放行：各标签页都带着当前地址回到登录页，输入随页面丢失（D-10，ADMIN-US-232 AC#6）
    if (!controller.unsavedInput || !session.user || pathname === spaceUnsavedPath()) return true;
    void controller.failure(new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入'));
    focusOpenForm();
    return false;
  });
  refreshOfflineShell(false);
  return () => {
    disposed = true;
    window.removeEventListener('hashchange', hashChanged);
    landing.dispose();
    closeGate();
    unsubscribeLanguage?.();
    unsubscribeRoute();
    unsubscribeMobile?.();
    unregisterLeave();
    unregisterPushDialog();
    dropUnavailable();
    dropMyChanges();
    dropBranches();
    overview.dispose();
    controller.removeEventListener('change', sweepBranches);
    document.removeEventListener('click', closeMenus);
    host.removeEventListener('keydown', escapeMenus);
    for (const type of ['wheel', 'pointerdown', 'keydown'] as const)
      host.removeEventListener(type, releaseLandedThread);
    controller.removeEventListener('change', change);
    unsubscribeHint();
    host.removeEventListener('focusout', leaveInput);
    host.removeEventListener('pointerdown', press);
    clearTimeout(settling);
    document.removeEventListener('pointerup', lift);
    document.removeEventListener('pointermove', move);
    document.removeEventListener('click', tapped, true);
    document.removeEventListener('pointercancel', cancel);
    document.removeEventListener('contextmenu', interrupt);
    window.removeEventListener('blur', interrupt);
    host.removeEventListener('input', formDrafts.remember);
    host.removeEventListener('change', formDrafts.remember);
    // 撤下离开提示与未保存输入的接收：协作界面整个卸载了
    unregisterUnsaved();
    unsaved.close();
    closeModals();
    toast.dismiss();
    host.replaceChildren();
  };
}

/** 界面内视图对应的地址段（变更请求另带标识，由调用方处理）。 */
function sectionOf(view: CollaborationView): SpaceSection {
  return (Object.keys(sectionViews) as SpaceSection[]).find(section => sectionViews[section] === view)!;
}
