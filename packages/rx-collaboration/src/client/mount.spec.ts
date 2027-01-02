import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setInvitationsEnabled } from '../invitations-switch.js';
import { CollaborationError, type Identity, type InvitationPreview } from '../model.js';
import { snapshotGrants, spaceFeatureState } from '../space-features.js';
import type { SpaceLoadState, WorkspaceEntry } from './controller.js';
import { registerDeviceDataLogout } from './device-data-entry.js';
import { modal } from './elements.js';
import { firstSaveHint } from './hints.js';
import { createInvitationLink } from './invitation-link.js';
import { mountCollaboration, type CollaborationOptions, type SpaceRouteState } from './mount.js';
import { press } from './press.testing.js';
import { schemaTabChannelName } from './schema-gate.js';
import type { AuthSession } from './session.js';
import { pickWorkbench, sameSpace, spaceRouteOf, workbenchHome } from './space-directory.js';
import { canLeaveSpace, reportSpaceUnsaved } from './space-leave.js';
import { defaultSyncWorkbench, resetSyncWorkbenches } from './sync-workbench.js';
import { disposeUiSdkDom, installUiSdkDom, queryRequired } from './ui-sdk-dom.testing.js';

/**
 * mount.ts 只做编排：控制器与各分区视图都换成替身，用例只看编排本身——进入唯一的工作台、重绘时机、界面上下文（分区与
 * PR 选中态）、工作台实体页报来的未保存输入、提示条与卸载清理。
 */
const h = vi.hoisted(() => {
  /** 功能权限表的判定在用例模块载入之后装上（`vi.hoisted` 里不能静态导入）。 */
  const judge = {} as {
    snapshotGrants: (typeof import('../space-features.js'))['snapshotGrants'];
    spaceFeatureState: (typeof import('../space-features.js'))['spaceFeatureState'];
  };
  const controllers: FakeController[] = [];
  const prs: FakePrs[] = [];
  /** 登记到 UI SDK 常驻层的元素与各自的撤销次数（遮罩，ADMIN-US-250 AC#2）。 */
  const layers = { bound: [] as Element[], released: 0 };
  const state = {
    /** PR 视图里已经渲染出来的讨论线程（详情加载完之前没有）。 */
    threads: [] as string[],
    /** PR 视图里画出合并按钮（`pr-merge`，没有 `id`）与清单上冲突一项（`#merge-condition-conflicts`）：每次重绘都是新元素。 */
    controls: false,
    /** `controls` 时画出几个 `pr-merge`：大于 1 时页面里的 data-testid 不唯一（焦点找回时不认）。 */
    mergeButtons: 1,
    /** 共享数据区里放一个面板上的输入框（编辑区之外），用来模拟用户在面板上打字。 */
    sharedInput: false,
    /** 成员页里放一个 ui-sdk 结构的角色下拉（{@link roleSelect}），用来模拟焦点停在下拉上时的重绘（ADMIN-US-278 AC#8）。 */
    roleSelect: false,
    /** 角色下拉的标签文字：随界面语言变（切换语言之后的重绘里换成另一种语言）。 */
    roleLabel: 'vic@example.test 的角色',
    /** 工作台本机库的授权快照（ADMIN-US-242：入口与门都经功能权限表读它）；缺省六项俱全。 */
    grants: { status: 'known', permissions: ['read', 'edit', 'comment', 'review', 'merge', 'manage'] } as {
      status: 'unknown' | 'known';
      permissions: string[];
    }
  };
  /** 控制器替身：只有 mount.ts 直接用到的状态与方法。 */
  class FakeController extends EventTarget {
    user: Identity | null = null;
    workspaces: WorkspaceEntry[] = [];
    directoryLoaded = false;
    /** 部署里唯一的工作区：同真实控制器，按标识顺序取可见清单里的第一个。 */
    workbench = vi.fn((): WorkspaceEntry | null => pickWorkbench(this.workspaces));
    /** 此设备上这个身份进入过的工作台（离线进入取它）。 */
    rememberedWorkbench = vi.fn((): WorkspaceEntry | null => null);
    cachedWorkbench = vi.fn((): WorkspaceEntry | null => null);
    /** 此设备留有这个身份的工作台副本（区分无权访问与还不是成员）。 */
    hasDeviceCopy = vi.fn(() => false);
    spaceLoading = false;
    spaceLoadFailed = false;
    /** 首次载入的进度页状态（ADMIN-US-239）。 */
    spaceLoad: SpaceLoadState | null = null;
    spaceLocksMissing = false;
    retrySpaceLoad = vi.fn(async () => undefined);
    workspace: WorkspaceEntry | null = null;
    snapshot: unknown = null;
    /** 内容缓存每次交付新内容都会前进（真实控制器据此让打字期间的「内容变了」照常重绘）。 */
    contentGeneration = 0;
    task: unknown = null;
    /** 本页发出的合并之后的本机落地（ADMIN-US-235）：落地成功时换成新的一份。 */
    landing: unknown = null;
    database: unknown = undefined;
    message = '';
    messageTone = 'info';
    messageDisplay = 'inline';
    online = true;
    unsavedInput = false;
    initialize = vi.fn(async () => undefined);
    reconnect = vi.fn(async () => undefined);
    failure = vi.fn(async (error: unknown) => {
      this.notify(error instanceof Error ? error.message : '操作失败', 'error');
      this.changed();
    });
    notify = vi.fn((message: string, tone = 'info', display = 'inline') => {
      this.messageDisplay = display;
      this.message = message;
      this.messageTone = tone;
    });
    ensureSaved = vi.fn();
    trackPresence = vi.fn();
    pendingRequests = vi.fn((): unknown[] => []);
    heldNotices: ReadonlySet<string> = new Set();
    holdNotices = vi.fn();
    mergedBranches = vi.fn((): unknown[] => []);
    succeededBranches = vi.fn((): unknown[] => []);
    messageDetail: { code: string; raw: string } | null = null;
    selectWorkspace = vi.fn(async (workspace: WorkspaceEntry) => {
      this.workspace = workspace;
      this.snapshot = {
        prs: [{ id: 'p1', taskId: 't1', title: 'PR', status: 'review' }],
        root: 'root',
        notifications: [],
        policy: { stages: [] },
        tasks: []
      };
      this.changed();
    });
    leaveWorkspace = vi.fn(async () => {
      this.workspace = null;
      this.snapshot = null;
      this.changed();
    });
    // 同步工作台内核读的（ADMIN-US-230 ↓N、ADMIN-US-249 修改清零）
    localMainHead = vi.fn((): string | null => null);
    pendingPull = vi.fn(async (): Promise<number | null> => null);
    cloudBehind = vi.fn(async (): Promise<{ taskId: string; behind: number } | null> => null);
    settleName = vi.fn(async () => undefined);
    /** 重算 ↑N 读完时核对读数作不作数：替身的分支不换 */
    stillAt = vi.fn(() => true);
    recordUnpushed = vi.fn();
    gate: unknown = null;
    followed: string | null = null;
    resolveMoved = vi.fn(async () => undefined);
    resolveMisplaced = vi.fn(async () => undefined);
    /** 「搬到新分支」此刻被拦下的原因（ADMIN-US-236）；可用时为 null。 */
    mirrorMoveBlocked: string | null = null;
    /** 「重新载入本机副本」此刻被拦下的原因（ADMIN-US-236 步骤二）；可用时为 null。 */
    reloadBlocked: string | null = null;
    repairHeld = false;
    reloadCopy = vi.fn(() => ({
      prepare: vi.fn(),
      run: vi.fn(() => new Promise(() => undefined)),
      release: vi.fn(),
      abandon: vi.fn(),
      cancel: vi.fn(),
      acknowledge: vi.fn()
    }));
    /** 内核随变化取走的「本机副本需要修复」登记（ADMIN-US-236）：替身没有 */
    takeLocalCopyReports = vi.fn((): unknown[] => []);
    moveMirror = vi.fn<(name: string) => Promise<void>>(async () => undefined);
    acknowledgeMergedGate = vi.fn(() => {
      this.gate = null;
    });
    dismissFollowed = vi.fn(() => {
      this.followed = null;
      this.changed();
    });
    spaceLoadedOnDevice = vi.fn<(space: WorkspaceEntry) => boolean>(() => false);
    enterSpaceOffline = vi.fn(async (space: WorkspaceEntry) => {
      this.workspace = { teamId: space.teamId, appId: space.appId, name: space.teamId };
      this.changed();
    });
    acceptInvitation = vi.fn<(teamId: string, appId: string, id: string, token: string) => Promise<void>>(
      async (teamId, appId) => this.selectWorkspace({ teamId, appId, name: teamId })
    );
    declineInvitation = vi.fn<(teamId: string, id: string, token: string) => Promise<void>>(async () => undefined);
    previewInvitation = vi.fn<(ticket: unknown) => Promise<InvitationPreview | null>>(async () => null);
    enterIfMember = vi.fn<(teamId: string, appId: string) => Promise<boolean>>(async () => false);
    logout = vi.fn(async () => undefined);
    /** 进入工作台即开库（ADMIN-US-237）：替身库只带授权快照与写入订阅，授权取自 `state.grants`。 */
    teamDatabase = vi.fn(() => {
      if (this.task) return this.database;
      if (!this.workspace) return undefined;
      // 同真实控制器：同一个工作台库是同一个对象
      this.spaceDatabase ??= {
        // 按数据模式比对的只读开关打开（ADMIN-US-246）：替身照比对结果给，内核不重开
        rx: { readOnly: this.direction === 'app-newer' },
        grantsStatus: () => state.grants.status,
        permits: (permission: string) =>
          state.grants.status === 'known' && state.grants.permissions.includes(permission),
        onWrite: () => () => undefined
      };
      return this.spaceDatabase;
    });
    /** 工作台库的替身：同一个工作台是同一个对象。 */
    spaceDatabase: object | undefined;
    /** 同真实控制器：经同一个读法读授权快照，按功能权限表判定（ADMIN-US-242）。 */
    grants = vi.fn(() => judge.snapshotGrants(this.teamDatabase() as never));
    feature = vi.fn((key: string) => judge.spaceFeatureState(key as never, this.grants()));
    dispose = vi.fn();
    /** 应用与工作台的数据模式比对（ADMIN-US-246）：缺省一致 */
    direction: 'ok' | 'app-newer' | 'app-older' = 'ok';
    /** 内核交进来的应用内置编号 */
    appSchemaVersion: number | null = null;
    /** 副本已由更新的应用打开过（ADMIN-US-292 AC#8）：缺省没有 */
    superseded = false;
    reopenSpace = vi.fn(async () => undefined);
    /** 部署级的配额设置（ADMIN-US-248）：缺省还没读到 */
    quotaSettings = vi.fn(() => null);
    constructor() {
      super();
      controllers.push(this);
    }
    schemaDirection() {
      return this.direction;
    }
    copySuperseded() {
      return this.superseded;
    }
    copyReadOnly() {
      return this.superseded || this.direction === 'app-newer';
    }
    changed() {
      this.dispatchEvent(new Event('change'));
    }
  }
  /**
   * PR 分区替身：选中态、列表的状态与分组、详情的页签与通知定位的字段同真实视图（D-33：列表 `/pulls`、详情 `/pull/:id` 的三个页签）；讨论
   * 线程按 `state.threads` 渲染。记下每次 `show()` 与挂载方传入的站内导航。
   */
  class FakePrs {
    selected: string | null = null;
    selectedRecord: string | null = null;
    filter = 'all';
    group = 'all';
    state = 'open';
    tab = 'conversation';
    focusThread: string | null = null;
    readonly shown: [string, string | null][] = [];
    readonly navigate: (path: string) => void;
    constructor(...args: unknown[]) {
      this.navigate = args[4] as (path: string) => void;
      prs.push(this);
    }
    /** 选中记录变了（真实视图在 `selectedRecord` 变化时调用）；挂载时由协作界面换成上报在线位置 */
    viewingChanged = () => undefined;
    show(id: string, reveal: string | null = null) {
      this.selected = id;
      this.selectedRecord = null;
      this.tab = reveal === 'history' ? 'commits' : 'conversation';
      this.shown.push([id, reveal]);
    }
    view() {
      const node = document.createElement('div');
      node.dataset['view'] = 'prs';
      for (const id of state.threads) {
        const thread = document.createElement('div');
        thread.id = `thread-${id}`;
        thread.tabIndex = -1;
        node.append(thread);
      }
      if (state.controls) {
        for (let index = 0; index < state.mergeButtons; index++) {
          const merge = document.createElement('button');
          merge.dataset['testid'] = 'pr-merge';
          merge.setAttribute('aria-disabled', 'true');
          node.append(merge);
        }
        const condition = document.createElement('li');
        condition.id = 'merge-condition-conflicts';
        condition.tabIndex = -1;
        node.append(condition);
      }
      return node;
    }
  }
  /** 画出过的角色下拉个数：ui-sdk 给每个新建的下拉自动编号，id 每次都不同。 */
  let selects = 0;
  /**
   * 成员页里一名成员的角色下拉，结构同 ui-sdk 的 `ui-select`：标签、触发按钮与展开时的选项列表（列表留在下拉元素里）。每次画出都是新元素，
   * id 照 ui-sdk 自动编号；触发按钮带不随语言变的焦点键（成员页按成员标识给）。
   */
  const roleSelect = () => {
    const serial = ++selects;
    const picker = document.createElement('ui-select');
    const label = document.createElement('ui-select-label');
    label.textContent = state.roleLabel;
    const slot = document.createElement('ui-select-trigger');
    const trigger = document.createElement('button');
    trigger.setAttribute('role', 'combobox');
    trigger.id = `ui-sdk-select-${serial}-trigger`;
    trigger.dataset['focusKey'] = 'member-role:vic';
    slot.append(trigger);
    const content = document.createElement('ui-select-content');
    const option = document.createElement('ui-select-item');
    option.setAttribute('role', 'option');
    option.id = `ui-sdk-select-${serial}-option-viewer`;
    option.tabIndex = -1;
    content.append(option);
    picker.append(label, slot, content);
    return picker;
  };
  return {
    layers,
    FakeController,
    FakePrs,
    roleSelect,
    judge,
    controllers,
    prs,
    state,
    /** 「还不是成员」页的粘贴框解析成功之后调的函数（挂载方传给邀请入口的）。 */
    openInvitation: undefined as ((link: string) => void) | undefined,
    /** 成员页拿到的应用内跳转（确认框里「去调整审批阶段」用，ADMIN-US-241）。 */
    membersNavigate: undefined as ((path: string) => void) | undefined,
    /** 主干保护页拿到的应用内跳转（合格审核者不足时的出路用，ADMIN-US-243）。 */
    protectionNavigate: undefined as ((path: string) => void) | undefined,
    /** 审计页拿到的应用内跳转（换筛选条件时写进地址，ADMIN-US-259 AC#4）。 */
    auditNavigate: undefined as ((path: string) => void) | undefined,
    /** 审计页画出的次数（判断收到变化之后有没有重绘）。 */
    auditRenders: 0,
    /** 邀请页每次画出时拿到的入口参数（ADMIN-US-263 AC#3：从清单上的「邀请审核者」进入时把焦点放在角色下拉上）。 */
    inviteOptions: [] as { focusRole?: boolean }[]
  };
});
type FakeController = InstanceType<typeof h.FakeController>;

vi.mock('./controller.js', () => ({ CollaborationController: h.FakeController }));
vi.mock('@ui-sdk/core', () => ({
  bindPersistentLayer: (el: Element) => {
    h.layers.bound.push(el);
    return () => void h.layers.released++;
  }
}));
vi.mock('./pr-view.js', () => ({ PullRequestView: h.FakePrs }));
vi.mock('./team-picker.js', () => ({
  invitationEntry: (open: (link: string) => void) => {
    h.openInvitation = open;
    const node = document.createElement('div');
    node.dataset['view'] = 'invitation';
    return node;
  }
}));
vi.mock('./audit-view.js', () => ({
  // 审计页（ADMIN-US-259）：记下画出时是否在线（离线冷启动时由审计页自己写明需要联网）与地址里的查询（筛选条件），并留下它的导航；
  // 每次画出都是新元素（带画出的次数），里面放一个取值只来自地址的筛选下拉（`data-route-control`）
  auditView: (
    controller: { online: boolean },
    _perform: unknown,
    _disclosures: unknown,
    options: { search: string; navigate: (path: string) => void }
  ) => {
    h.auditNavigate = options.navigate;
    const node = document.createElement('div');
    node.dataset['view'] = 'audit';
    node.dataset['online'] = String(controller.online);
    node.dataset['search'] = options.search;
    node.dataset['renders'] = String(++h.auditRenders);
    const filter = document.createElement('select');
    filter.setAttribute('aria-label', '类别');
    filter.dataset['testid'] = 'audit-filter-category';
    filter.dataset['routeControl'] = 'audit-filter-category';
    filter.append(document.createElement('option'));
    // 页头右边的「操作者」筛选：ui-sdk 结构的下拉，取值只来自地址的标记挂在触发按钮上（同真实审计页）
    const actor = document.createElement('ui-select');
    const slot = document.createElement('ui-select-trigger');
    const trigger = document.createElement('button');
    trigger.setAttribute('role', 'combobox');
    trigger.dataset['routeControl'] = 'audit-filter-actor';
    slot.append(trigger);
    actor.append(slot);
    node.append(filter, actor);
    return node;
  }
}));
vi.mock('./members-view.js', () => ({
  membersView: (_controller: unknown, _perform: unknown, options?: { navigate?: (path: string) => void }) => {
    h.membersNavigate = options?.navigate;
    const node = document.createElement('div');
    node.dataset['view'] = 'members';
    if (h.state.roleSelect) node.append(h.roleSelect());
    return node;
  }
}));
vi.mock('./invite-view.js', () => ({
  // 邀请页：放一个输入框与按钮，用来模拟用户在协作界面里打字、点按钮（D-28 之后实体页上方没有可输入的面板）
  inviteView: (_controller: unknown, _perform: unknown, options: { focusRole?: boolean }) => {
    h.inviteOptions.push(options);
    const node = document.createElement('div');
    if (!h.state.sharedInput) return node;
    const input = document.createElement('input');
    input.setAttribute('aria-label', '邀请邮箱');
    const press = document.createElement('button');
    press.textContent = '发送邀请';
    node.append(input, press);
    return node;
  }
}));
vi.mock('./invitations-view.js', () => ({ invitationsView: () => document.createElement('div') }));
vi.mock('./protection-view.js', () => ({
  protectionView: (_controller: unknown, _perform: unknown, options: { navigate: (path: string) => void }) => {
    h.protectionNavigate = options.navigate;
    const node = document.createElement('div');
    node.dataset['view'] = 'protection';
    return node;
  }
}));
/** 「我的修改」页（ADMIN-US-231）的替身：记下每次挂载与卸载。 */
const myChangesMounts = vi.hoisted(() => [] as { host: HTMLElement; options: unknown; disposed: boolean }[]);
vi.mock('./my-changes.js', () => ({
  mountMyChanges: (host: HTMLElement, options: unknown) => {
    const mounted = { host, options, disposed: false };
    myChangesMounts.push(mounted);
    host.dataset['view'] = 'my-changes';
    return () => {
      mounted.disposed = true;
    };
  },
  myChangesPath: (tab: string) => (tab === 'history' ? '/my-changes/history' : '/my-changes')
}));
/** 最近一次挂上的「我的修改」页拿到的 perform（历史页签里的恢复等在分区里打开分支的操作经它执行）。 */
const myChangesPerform = () =>
  (myChangesMounts.at(-1)!.options as { perform: (work: () => Promise<unknown>) => Promise<void> }).perform;
/** 离线外壳的替身（ADMIN-US-239）：版本固定，就绪标记记在内存里，`cached` 决定缓存成功、跳过还是失败。 */
const offline = vi.hoisted(() => ({ ready: new Set<string>(), result: 'cached' as 'cached' | 'skipped' | 'failed' }));
vi.mock('./offline-shell.js', () => ({
  appVersion: () => 'v1',
  offlineReadyFor: (version: string) => offline.ready.has(version),
  markOfflineReady: (version: string) => void offline.ready.add(version),
  prepareOfflineShell: vi.fn(async () => {
    if (offline.result === 'failed') throw new Error('离线页面缓存失败');
    return offline.result === 'cached';
  })
}));
vi.mock('./team-database.js', () => ({ openTeamDatabase: vi.fn() }));
/** 概览与搜索页（ADMIN-US-247）的替身：每页一个元素，记下卸载。 */
const overviewPages = vi.hoisted(() => ({ disposed: 0 }));
vi.mock('./workbench-pages.js', () => ({
  workbenchPages: () => {
    const nodes = new Map<string, HTMLElement>();
    const page = (name: string) => {
      if (!nodes.has(name)) {
        const node = document.createElement('div');
        node.dataset['view'] = name;
        nodes.set(name, node);
      }
      return nodes.get(name)!;
    };
    return {
      dashboard: () => page('dashboard'),
      search: () => page('search'),
      sweep: () => undefined,
      dispose: () => {
        overviewPages.disposed += 1;
      }
    };
  }
}));
vi.mock('./session.js', () => ({ authSession: vi.fn() }));

h.judge.snapshotGrants = snapshotGrants;
h.judge.spaceFeatureState = spaceFeatureState;

let window: Window;
const mounted = new Set<() => void>();
beforeEach(() => {
  window = new Window({ url: 'https://app.test/' });
  for (const name of [
    'document',
    'history',
    'location',
    'CSS',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLElement',
    'Node',
    'KeyboardEvent',
    'sessionStorage',
    'localStorage'
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
  vi.stubGlobal('navigator', { onLine: true });
  window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  h.controllers.length = 0;
  h.prs.length = 0;
  h.membersNavigate = undefined;
  h.state.threads = [];
  h.state.controls = false;
  h.state.mergeButtons = 1;
  h.state.sharedInput = false;
  h.state.roleSelect = false;
  h.state.roleLabel = 'vic@example.test 的角色';
  h.state.grants = { status: 'known', permissions: ['read', 'edit', 'comment', 'review', 'merge', 'manage'] };
  offline.ready.clear();
  offline.result = 'cached';
});
afterEach(() => {
  for (const dispose of mounted) dispose();
  // 控制器由同步工作台内核持有（按接口前缀单例）：每条用例结束释放，下一条重新建
  resetSyncWorkbenches();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const alice: Identity = { id: 'alice', email: 'alice@example.test', verified: true };
const teamA: WorkspaceEntry = { teamId: 'a', appId: 'app', name: 'A' };
const teamB: WorkspaceEntry = { teamId: 'b', appId: 'app', name: 'B' };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** 应用路由的替身：导航即按站点根下的地址改位置并通知订阅者（同真实路由，地址变了才重绘）。 */
class FakeRoute {
  state: SpaceRouteState = { section: 'entities', changeId: null, search: '' };
  readonly listeners = new Set<() => void>();
  readonly navigate = vi.fn((path: string) => this.go(path));
  readonly replace = vi.fn((path: string) => this.go(path));
  go(path: string) {
    const url = new URL(path, 'https://app.test');
    this.state = { ...spaceRouteOf(url.pathname).location, search: url.search };
    for (const listener of [...this.listeners]) listener();
  }
  readonly current = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

function setup(
  prepare: (controller: FakeController) => void = () => undefined,
  path = '/entities',
  extra: Partial<CollaborationOptions> = {}
) {
  const host = document.createElement('div');
  document.body.append(host);
  const session = new EventTarget() as unknown as AuthSession;
  Object.assign(session, {
    guardLogout: vi.fn(() => () => undefined),
    user: { id: 'alice', email: 'alice@example.com', verified: true }
  });
  const route = new FakeRoute();
  route.go(path);
  const unmount = mountCollaboration(host, {
    session,
    signIn: vi.fn(),
    createTeamDatabase: vi.fn(),
    schemaVersion: 2,
    route,
    ...extra
  });
  const dispose = () => {
    if (mounted.delete(dispose)) unmount();
  };
  mounted.add(dispose);
  const controller = h.controllers[0];
  const prs = h.prs[0];
  prepare(controller);
  controller.changed();
  const view = () => host.querySelector<HTMLElement>('[data-view]')?.dataset['view'];
  return { host, controller, prs, dispose, view, route, session };
}
/** 已登录，是部署里唯一的工作台 A 的成员。 */
function member(controller: FakeController) {
  controller.user = alice;
  controller.workspaces = [teamA];
  controller.directoryLoaded = true;
}
/** 已登录并进入工作台 A，按地址在变更请求分区里选中 p1。 */
async function inPullRequest() {
  const page = setup(member, '/pull/p1');
  await settle();
  expect(page.controller.selectWorkspace).toHaveBeenCalledWith(teamA);
  expect(page.view()).toBe('prs');
  expect(page.prs.selected).toBe('p1');
  return page;
}

it.each([
  ['/pulls', 'prs'],
  // 旧的历史页地址落到「我的修改」页（2026-12-08 起历史并进它的历史页签）
  ['/history', 'my-changes'],
  ['/members', 'members']
])('%s 不显示重复的工作台页头', async (path, section) => {
  const { host } = setup(member, path);
  await settle();
  expect(host.dataset['section']).toBe(section);
  expect(host.querySelector('header')).toBeNull();
});

it('页面框架全宽：不套内边距与最大宽（2026-12-08 用户拍板：内页左右不要有空隙）', async () => {
  const { host } = setup(member, '/pulls');
  await settle();
  const frame = host.firstElementChild as HTMLElement;
  expect(frame.className).toBe('flex w-full flex-col gap-4 pb-6');
});

describe('「我的修改」页（ADMIN-US-231）', () => {
  it('地址 /my-changes 挂上页面、不挂工作台的页头；重绘之间是同一个元素、不摘下再插回；页签经路由记进地址；离开分区时卸载', async () => {
    myChangesMounts.length = 0;
    const { host, controller, route } = setup(member, '/my-changes');
    await settle();
    expect(myChangesMounts).toHaveLength(1);
    const [mounted] = myChangesMounts;
    expect(host.contains(mounted.host)).toBe(true);
    expect(host.dataset['section']).toBe('my-changes');
    const parent = mounted.host.parentElement!;
    const moved = vi.spyOn(parent, 'replaceChildren');
    controller.changed();
    await settle();
    expect(myChangesMounts).toHaveLength(1);
    expect(moved).not.toHaveBeenCalled();
    expect(host.contains(mounted.host)).toBe(true);
    (mounted.options as { selectTab: (tab: string) => void }).selectTab('history');
    expect(route.navigate).toHaveBeenLastCalledWith('/my-changes/history');
    expect(myChangesMounts).toHaveLength(1);
    // 站内跳转换页签（侧栏点「我的修改」回到修改页签、带版本的历史地址）由页面自己跟路由桥（D-32）
    expect((mounted.options as { address: unknown }).address).toBe(route);
    route.go('/pulls');
    await settle();
    expect(mounted.disposed).toBe(true);
    expect(host.contains(mounted.host)).toBe(false);
  });

  it('历史页签的地址 /my-changes/history（分区 history）渲染的也是这一页：不被弹回修改页签，切换页签只换分区、页面不重新挂载（2026-12-11 页签用路径）', async () => {
    myChangesMounts.length = 0;
    const { host, route } = setup(member, '/my-changes/history?version=v1');
    await settle();
    expect(myChangesMounts).toHaveLength(1);
    expect(host.contains(myChangesMounts[0].host)).toBe(true);
    // 协作界面对账地址与视图时，分区 history 与分区 my-changes 是同一个视图：地址不动
    expect(route.navigate).not.toHaveBeenCalled();
    expect(route.state.section).toBe('history');
    route.go('/my-changes');
    await settle();
    route.go('/my-changes/history');
    await settle();
    expect(myChangesMounts).toHaveLength(1);
    expect(myChangesMounts[0].disposed).toBe(false);
    expect(route.navigate).not.toHaveBeenCalled();
    // 离开「我的修改」这一页才卸载
    route.go('/pulls');
    await settle();
    expect(myChangesMounts[0].disposed).toBe(true);
  });

  it('占满内容区高度：页面框贴着内容区底边、不留底部空隙；离开这一页之后其余分区照旧留底部间距（2026-12-10 用户拍板：下面的 padding 不要）', async () => {
    const { host, route } = setup(member, '/my-changes');
    await settle();
    const frame = host.firstElementChild as HTMLElement;
    expect(frame.classList.contains('h-full')).toBe(true);
    expect(frame.className).not.toMatch(/\bpb-\d/);
    route.go('/pulls');
    await settle();
    expect(frame.classList.contains('h-full')).toBe(false);
    expect(frame.classList.contains('pb-6')).toBe(true);
  });
});

describe('首次保存（ADMIN-US-240）', () => {
  it('实体页上方不渲染首次保存提示也不留空位', async () => {
    const page = setup(member, '/entities/assets/Asset');
    await settle();
    const workbench = defaultSyncWorkbench();
    const state = workbench.state;
    vi.spyOn(workbench, 'state', 'get').mockReturnValue({ ...state, hint: firstSaveHint() });
    page.controller.changed();
    await settle();

    expect(page.host.querySelector('[data-testid="hint-first-save"]')).toBeNull();
    expect((page.host.firstElementChild as HTMLElement).hidden).toBe(true);
  });
});

describe('变更请求页的「本机还有 N 项未推送」跟随同步状态（ADMIN-US-262 AC#5）', () => {
  it('推送让 ↑N 归零只改同步状态、控制器没有紧接着派发变化：变更请求页照样重绘，说明不留在页面上', async () => {
    const page = await inPullRequest();
    const workbench = defaultSyncWorkbench();
    const state = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(workbench), 'state')!.get!;
    let unpushed = 1;
    vi.spyOn(workbench, 'state', 'get').mockImplementation(() => ({
      ...state.call(workbench),
      branch: { id: 't1', unpushed } as never
    }));
    workbench.state.dismissHint('first-save');
    await settle();
    h.state.controls = true;
    unpushed = 0;
    workbench.state.dismissHint('first-save');
    await settle();
    expect(page.host.querySelector('[data-testid="pr-merge"]')).not.toBeNull();
  });
});

describe('实体页上方不再有旧「工作台」面板（D-28，ADMIN-US-238）', () => {
  it('输入未保存时实体页上方不显示提示，历史恢复与缓存失败说明仍显示', async () => {
    offline.result = 'failed';
    const page = setup(member, '/entities/assets/Asset');
    await settle();
    page.controller.task = {
      context: { taskId: 't1' },
      branchId: 'b1',
      name: '调价',
      nameSource: 'user',
      uploads: [],
      restoring: false
    };
    page.controller.changed();
    await settle();
    const frame = page.host.firstElementChild as HTMLElement;
    expect(page.host.dataset['section']).toBe('entities');
    expect(page.host.querySelector('header')).toBeNull();
    expect(page.host.querySelector('[data-testid="offline-status"]')).toBeNull();
    expect(page.host.querySelector('[data-view]')).toBeNull();
    expect(frame.hidden).toBe(true);
    page.controller.unsavedInput = true;
    page.controller.changed();
    await settle();
    expect(frame.hidden).toBe(true);
    expect(page.host.querySelector('[data-unsaved-input]')).toBeNull();
    page.controller.unsavedInput = false;
    page.controller.task = { ...(page.controller.task as object), restoring: true };
    page.controller.changed();
    await settle();
    expect(page.host.querySelector('[data-unsaved-input]')).toBeNull();
    expect(page.host.textContent).toContain('修改来自历史版本的恢复，推送后形成新的版本');
    page.route.go('/my-changes');
    await vi.waitFor(() =>
      expect(page.host.querySelector<HTMLElement>('[data-testid="offline-status"]')?.dataset['state']).toBe('failed')
    );
  });
});

describe('挂载与卸载', () => {
  it('挂载即初始化控制器；卸载后移除监听、关闭还开着的对话框并清空容器', async () => {
    const { host, controller, dispose } = setup(controller => {
      controller.user = alice;
    });
    expect(controller.initialize).toHaveBeenCalledTimes(1);
    const dialog = modal('另存为新分支');
    dialog.dialog.showModal();
    dispose();
    // 页面卸载只卸界面：控制器由同步工作台内核持有，不随页面释放（ADMIN-US-227）
    expect(controller.dispose).not.toHaveBeenCalled();
    expect(dialog.dialog.isConnected).toBe(false);
    expect(host.childElementCount).toBe(0);
    // 联网监听在内核里，页面卸载后照样跟随（顶栏同步组还要它）
    window.dispatchEvent(new window.Event('online'));
    expect(controller.reconnect).toHaveBeenCalledTimes(1);
    controller.changed();
    expect(host.childElementCount).toBe(0);
  });
  it('sessionStorage 里的持久草稿损坏时照常挂载与初始化，坏值被清掉', () => {
    sessionStorage.setItem('admin-collaboration-form:[null,null,null]', '{oops');
    const { controller, host } = setup();
    expect(controller.initialize).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('登录后进入工作台');
    expect(sessionStorage.getItem('admin-collaboration-form:[null,null,null]')).toBeNull();
  });
  it('未登录时也显示最近一条提示：初始化失败（离线时缓存授权已过期等）的原因不被吞掉', async () => {
    const { controller, host } = setup();
    await controller.failure(new Error('请联网验证身份后再打开工作台里的修改'));
    expect(host.textContent).toContain('请联网验证身份后再打开工作台里的修改');
  });
});

describe('进入唯一的工作台与地址驱动的分区（ADMIN-US-237，D-25 改写）', () => {
  it('挂载即进入部署里唯一的工作台，地址里没有工作台标识；可见多个工作区时按标识顺序稳定地取第一个', async () => {
    const page = setup(controller => {
      member(controller);
      controller.workspaces = [teamB, teamA];
    }, '/audit');
    await settle();
    expect(page.controller.selectWorkspace).toHaveBeenCalledTimes(1);
    expect(page.controller.selectWorkspace).toHaveBeenCalledWith(teamA);
    expect(page.route.current().section).toBe('audit');
    // 已经在工作台里：之后的变化不再重复进入
    page.controller.changed();
    await settle();
    expect(page.controller.selectWorkspace).toHaveBeenCalledTimes(1);
  });
  it('地址 /audit 是审计页（ADMIN-US-259）：渲染审计页，地址不被带走', async () => {
    const page = setup(member, '/audit');
    await settle();
    expect(page.view()).toBe('audit');
    expect(page.host.dataset['section']).toBe('audit');
    expect(page.route.current().section).toBe('audit');
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  it('审计页的筛选写在地址的查询里（ADMIN-US-259 AC#4）：审计页拿到当前查询；只换查询时按新查询重绘；审计页经路由导航', async () => {
    const page = setup(member, '/audit?category=members&actor=u-yi');
    await settle();
    const audit = () => page.host.querySelector<HTMLElement>('[data-view="audit"]');
    expect(audit()?.dataset['search']).toBe('?category=members&actor=u-yi');
    h.auditNavigate?.('/audit?category=branches');
    await settle();
    expect(page.route.navigate).toHaveBeenLastCalledWith('/audit?category=branches');
    expect(page.view()).toBe('audit');
    expect(audit()?.dataset['search']).toBe('?category=branches');
    page.route.go('/audit');
    await settle();
    expect(audit()?.dataset['search']).toBe('');
  });
  it('取值只来自地址的下拉（审计页的筛选，ADMIN-US-259 AC#10）：换了条件按新地址重绘、之后收到变化照常重绘，焦点都接回同一个下拉', async () => {
    const page = setup(member, '/audit');
    await settle();
    const audit = () => page.host.querySelector<HTMLElement>('[data-view="audit"]')!;
    const filter = () => page.host.querySelector<HTMLSelectElement>('[data-route-control="audit-filter-category"]')!;
    const before = filter();
    before.focus();
    h.auditNavigate?.('/audit?category=members');
    await settle();
    expect(audit().dataset['search']).toBe('?category=members');
    expect(filter()).not.toBe(before);
    expect(document.activeElement).toBe(filter());
    // 第一页读到（控制器的变化）：下拉的取值由地址画回，不算打字，不推迟重绘；焦点照样接回
    const renders = Number(audit().dataset['renders']);
    const shown = filter();
    page.controller.changed();
    expect(Number(audit().dataset['renders'])).toBeGreaterThan(renders);
    expect(filter()).not.toBe(shown);
    expect(document.activeElement).toBe(filter());
  });
  it('取值只来自地址的下拉：在展开的下拉里回车选定时 change 发出那一刻焦点在被选的 option 上，重绘之后焦点同样接回新的下拉', async () => {
    const page = setup(member, '/audit');
    await settle();
    const filter = () => page.host.querySelector<HTMLSelectElement>('[data-route-control="audit-filter-category"]')!;
    const before = filter();
    before.focus();
    const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(before.options[0]!);
    h.auditNavigate?.('/audit?category=members');
    await settle();
    active.mockRestore();
    expect(filter()).not.toBe(before);
    expect(document.activeElement).toBe(filter());
  });
  it('在分区里打开了另一条分支（如从「我的修改」页的历史页签恢复）：回到实体页', async () => {
    const page = setup(member, '/my-changes/history');
    await settle();
    const perform = myChangesPerform();
    page.controller.task = { context: { taskId: 't1' }, branchId: 'b1' };
    page.route.navigate.mockClear();
    await perform(async () => {
      page.controller.task = { context: { taskId: 't2' }, branchId: 'b2' };
    });
    await settle();
    expect(page.route.navigate).toHaveBeenLastCalledWith('/entities');
  });
  it('本页发出的合并落地了（ADMIN-US-235）：「主干」位置换到建在新主干头上的那一条、或来源分支回到「主干」都不算打开了另一条分支，留在原地不导航', async () => {
    const page = setup(member, '/my-changes');
    await settle();
    const perform = myChangesPerform();
    page.controller.task = { context: { taskId: 't1' }, branchId: 'b1' };
    page.route.navigate.mockClear();
    await perform(async () => {
      page.controller.task = { context: { taskId: 't2' }, branchId: 'b2' };
      page.controller.landing = { head: 'm1' };
    });
    await settle();
    expect(page.route.navigate).not.toHaveBeenCalled();
    expect(page.route.current().section).toBe('my-changes');
    // 之后在分区里真正打开另一条分支（落地的那一份没有再换）：照常回到实体页
    await perform(async () => {
      page.controller.task = { context: { taskId: 't3' }, branchId: 'b3' };
    });
    await settle();
    expect(page.route.navigate).toHaveBeenLastCalledWith('/entities');
  });
  it('界面里选中别的变更请求或打开分支时把地址带过去', async () => {
    const { controller, prs, route } = await inPullRequest();
    // 协作:442 起地址对选中态有权威：变更请求页自己选中另一条时把地址一起带过去（视图选中时直接导航，不再靠重绘之后的对账）
    prs.show('p2');
    prs.navigate('/pull/p2');
    controller.changed();
    await settle();
    expect(route.navigate).toHaveBeenLastCalledWith('/pull/p2');
    // 详情的页签写在查询里（D-33）：界面里换了页签，地址跟上；地址里的页签交给详情
    prs.tab = 'files';
    controller.changed();
    await settle();
    expect(route.navigate).toHaveBeenLastCalledWith('/pull/p2?tab=files');
    route.go('/pull/p2?tab=commits');
    expect(prs.tab).toBe('commits');
    expect(prs.shown.at(-1)).toEqual(['p2', null]);
    route.go('/pull/p2');
    expect(prs.tab).toBe('conversation');
  });
  it('登记进工作台的自定义页面（ADMIN-US-242 AC#6）：协作界面只渲染实体页上方的上下文区，不把地址带回实体页', async () => {
    const page = setup(member, '/entities');
    await settle();
    page.route.navigate.mockClear();
    page.route.state = { section: 'page', changeId: null, search: '' };
    for (const listener of [...page.route.listeners]) listener();
    page.controller.changed();
    await settle();
    expect(page.host.dataset['section']).toBe('entities');
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  it('没有成员管理权时成员页停在原地址，协作界面不渲染成员页；无权访问页由三端的门组件显示（ADMIN-US-242 AC#3）', async () => {
    h.state.grants = { status: 'known', permissions: ['read', 'edit', 'comment'] };
    const page = setup(member, '/members');
    await settle();
    expect(page.view()).toBeUndefined();
    expect(h.membersNavigate).toBeUndefined();
    expect(page.route.navigate).not.toHaveBeenCalled();
    // 授权未知时同样不渲染「设置」组的页面，地址不变
    h.state.grants = { status: 'unknown', permissions: [] };
    page.route.go('/invitations');
    await settle();
    expect(page.view()).toBeUndefined();
    expect(page.route.navigate).not.toHaveBeenCalled();
    // 角色中途变成管理员：不刷新即渲染
    h.state.grants = { status: 'known', permissions: ['read', 'edit', 'comment', 'review', 'merge', 'manage'] };
    page.route.go('/members');
    page.controller.changed();
    await settle();
    expect(page.view()).toBe('members');
  });
  it('成员页拿到应用内跳转：确认框里调整审批阶段的入口经路由去主干保护页（ADMIN-US-241 AC#4）', async () => {
    const { route } = setup(member, '/members');
    await settle();
    expect(h.membersNavigate).toBeTypeOf('function');
    h.membersNavigate!('/protection');
    expect(route.navigate).toHaveBeenLastCalledWith('/protection');
  });
  it('主干保护页拿到应用内跳转（合格审核者不足时去邀请成员，ADMIN-US-243）', async () => {
    const page = setup(member, '/protection');
    await settle();
    expect(page.view()).toBe('protection');
    h.protectionNavigate!('/invite');
    expect(page.route.navigate).toHaveBeenLastCalledWith('/invite');
  });
  it('读不到部署的工作区：清单还没读到时不下结论；此设备没有副本是「还不是成员」页，留有副本是无权访问页，两页都带粘贴邀请链接的框与落地卡片（ADMIN-US-240、ADMIN-US-245）', async () => {
    const page = setup(controller => {
      controller.user = alice;
    }, '/pulls');
    await settle();
    expect(page.host.querySelector('[data-testid="space-unavailable"]')).toBeNull();
    page.controller.directoryLoaded = true;
    page.controller.changed();
    const unavailable = () => page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]');
    expect(unavailable()?.dataset['reason']).toBe('not-member');
    expect(unavailable()?.querySelector('[data-view="invitation"]')).not.toBeNull();
    // 落地卡片没有邀请时隐藏
    expect(page.host.querySelector<HTMLElement>('[data-testid="invite-card"]')?.hidden).toBe(true);
    expect(page.controller.selectWorkspace).not.toHaveBeenCalled();
    page.controller.hasDeviceCopy.mockReturnValue(true);
    page.controller.changed();
    expect(unavailable()?.dataset['reason']).toBe('no-access');
    // 曾是成员的账号拿到新的邀请链接也要能加入：无权访问页同样给出粘贴框与落地卡片
    expect(unavailable()?.querySelector('[data-view="invitation"]')).not.toBeNull();
    expect(page.host.querySelector<HTMLElement>('[data-testid="invite-card"]')?.hidden).toBe(true);
    // 两种页面都不出现回到空间列表的入口（D-25 没有空间列表）
    expect(page.host.querySelector('[data-testid="space-unavailable-to-spaces"]')).toBeNull();
  });
  it('不用邀请的部署：「还不是成员」与无权访问页都没有粘贴框与落地卡片', async () => {
    setInvitationsEnabled(false);
    try {
      const page = setup(controller => {
        controller.user = alice;
        controller.directoryLoaded = true;
      }, '/pulls');
      await settle();
      const reason = () => page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')?.dataset['reason'];
      for (const [expected, copy] of [
        ['not-member', false],
        ['no-access', true]
      ] as const) {
        page.controller.hasDeviceCopy.mockReturnValue(copy);
        page.controller.changed();
        expect(reason()).toBe(expected);
        expect(page.host.querySelector('[data-view="invitation"]'), expected).toBeNull();
        expect(page.host.querySelector('[data-testid="invite-card"]'), expected).toBeNull();
      }
    } finally {
      setInvitationsEnabled(true);
    }
  });
  it('刚才还在的工作台不可访问了（被移出、失去查看权）：离开工作台，此设备留有副本时显示无权访问页', async () => {
    const { controller, host } = setup(member, '/entities');
    await settle();
    controller.workspaces = [];
    controller.hasDeviceCopy.mockReturnValue(true);
    controller.changed();
    await settle();
    expect(controller.leaveWorkspace).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')?.dataset['reason']).toBe('no-access');
  });
  it('浏览器没有 Web Locks：显示不支持页，不进入工作台（ADMIN-US-250）', async () => {
    const page = setup(controller => {
      member(controller);
      controller.spaceLocksMissing = true;
    });
    await settle();
    const unavailable = page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')!;
    expect(unavailable.dataset['reason']).toBe('locks-unavailable');
    expect(unavailable.textContent).toContain('浏览器不支持');
    expect(page.controller.selectWorkspace).not.toHaveBeenCalled();
  });
  it('此设备首次载入期间停在进度页、不显示任何记录；暂停与失败停在同一页写明原因，点重试续传；载完进入页面（ADMIN-US-237 AC#2、ADMIN-US-239 AC#1、AC#2、AC#11）', async () => {
    const page = setup(member);
    await settle();
    page.controller.spaceLoading = true;
    page.controller.spaceLoad = { state: 'running', loaded: 100, total: 251, reason: null };
    page.controller.changed();
    const loading = () => page.host.querySelector<HTMLElement>('[data-testid="space-loading"]');
    expect(page.view()).toBeUndefined();
    expect(loading()?.dataset['state']).toBe('running');
    expect(loading()?.textContent).toContain('已载入 100 / 共 251 个版本');
    expect(page.host.querySelector('[data-view="shared"]')).toBeNull();
    const shown = loading();
    page.controller.spaceLoad = { state: 'running', loaded: 200, total: 251, reason: null };
    page.controller.changed();
    // 进度原地更新：同一个元素
    expect(loading()).toBe(shown);
    expect(loading()?.dataset['loaded']).toBe('200');
    page.controller.spaceLoading = false;
    page.controller.spaceLoadFailed = true;
    page.controller.spaceLoad = { state: 'paused', loaded: 200, total: 251, reason: '网络已断开' };
    page.controller.changed();
    expect(loading()?.dataset['state']).toBe('paused');
    expect(page.host.querySelector('[data-testid="space-unavailable"]')).toBeNull();
    expect(page.view()).toBeUndefined();
    loading()!.querySelector<HTMLElement>('[data-testid="space-loading-retry"]')!.click();
    await settle();
    expect(page.controller.retrySpaceLoad).toHaveBeenCalledTimes(1);
    page.controller.spaceLoadFailed = false;
    page.controller.spaceLoad = null;
    page.controller.changed();
    expect(loading()).toBeNull();
    expect(page.host.dataset['section']).toBe('entities');
  });
  it('预取和缓存完成后设置离线就绪标记，缓存失败才在「我的修改」页显示警告（ADMIN-US-239）', async () => {
    const prefetch = vi.fn(async () => undefined);
    const page = setup(member, '/my-changes', { prefetch });
    await vi.waitFor(() => expect(page.host.dataset['offlineReady']).toBe('true'));
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(page.host.querySelector('[data-testid="offline-status"]')).toBeNull();
    page.dispose();
    // 同一版应用已预取过：挂载即为就绪；缓存失败时写明后果，不影响就绪标记
    offline.result = 'failed';
    const again = setup(member, '/my-changes', { prefetch });
    expect(again.host.dataset['offlineReady']).toBe('true');
    await settle();
    const failed = () => again.host.querySelector<HTMLElement>('[data-testid="offline-status"]');
    await vi.waitFor(() => expect(failed()?.dataset['state']).toBe('failed'));
    expect(failed()?.textContent).toContain('离线时可能打不开页面');
    again.dispose();
    // 离线或不支持 Service Worker（跳过缓存）：不记就绪
    offline.ready.clear();
    offline.result = 'skipped';
    const skipped = setup(member, '/my-changes', { prefetch });
    await settle();
    await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(3));
    await settle();
    expect(skipped.host.dataset['offlineReady']).toBe('false');
    expect(skipped.host.querySelector('[data-testid="offline-status"]')).toBeNull();
    skipped.dispose();
  });
  it('offlineShell：给 false 时不注册离线外壳、不预取、不报失败；给了脚本与范围时照用', async () => {
    const { prepareOfflineShell } = await import('./offline-shell.js');
    const prepare = vi.mocked(prepareOfflineShell);
    prepare.mockClear();
    offline.result = 'failed';
    const prefetch = vi.fn(async () => undefined);
    const off = setup(member, '/my-changes', { prefetch, offlineShell: false });
    await settle();
    expect(prepare).not.toHaveBeenCalled();
    expect(prefetch).not.toHaveBeenCalled();
    expect(off.host.querySelector('[data-testid="offline-status"]')).toBeNull();
    off.dispose();
    offline.result = 'cached';
    const location = { script: '/admin/sw.js', scope: '/admin/' };
    const own = setup(member, '/my-changes', { offlineShell: location });
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith('v1', location));
    own.dispose();
  });
  it('实体页有未保存的输入时，去本机数据、工作台里的另一个菜单与后退都被拦下并提示；只换查询参数放行；输入保存或取消后放行；卸载后不再拦（ADMIN-US-237 AC#8、ADMIN-US-238 AC#4）', async () => {
    const entity = '/entities/assets/Asset';
    const { controller, dispose } = setup(member, entity);
    await settle();
    history.replaceState(null, '', entity);
    expect(canLeaveSpace('/local')).toBe(true);
    reportSpaceUnsaved(true);
    expect(canLeaveSpace('/local')).toBe(false);
    expect(canLeaveSpace('/local/entities/assets/Asset')).toBe(false);
    expect(canLeaveSpace('/history')).toBe(false);
    expect(canLeaveSpace('/entities/assets/AssetCategory')).toBe(false);
    expect(controller.failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'unsaved' }));
    expect(canLeaveSpace(`${entity}?filter=x`)).toBe(true);
    reportSpaceUnsaved(false);
    expect(canLeaveSpace('/history')).toBe(true);
    reportSpaceUnsaved(true);
    dispose();
    expect(canLeaveSpace('/local')).toBe(true);
  });
  it('会话已失效（身份已清掉）时有未保存的输入也放行去登录页：各标签页都回到登录页，输入随页面丢失（D-10，ADMIN-US-232 AC#6）', async () => {
    const entity = '/entities/assets/Asset';
    const { controller, session } = setup(member, entity);
    await settle();
    history.replaceState(null, '', entity);
    reportSpaceUnsaved(true);
    expect(canLeaveSpace('/login')).toBe(false);
    Object.assign(session, { user: null });
    controller.failure.mockClear();
    expect(canLeaveSpace('/login')).toBe(true);
    expect(controller.failure).not.toHaveBeenCalled();
    reportSpaceUnsaved(false);
    history.replaceState(null, '', '/');
  });
});

/** 邀请的落地卡片（ADMIN-US-245）：真实的卡片挂在「还不是成员」页上，控制器是替身。 */
describe('邀请的落地卡片', () => {
  const ticket = { teamId: 'b', appId: 'app', id: 'i', token: 'secret-token' };
  const link = createInvitationLink('https://app.test/', ticket);
  const joinable: InvitationPreview = {
    status: 'joinable',
    workbench: 'B 工作台',
    inviter: 'admin@example.test',
    permissions: ['read', 'edit', 'comment'],
    expiresAt: Date.now() + 86_400_000
  };
  const alreadyMember: InvitationPreview = {
    status: 'member',
    workbench: 'A',
    currentPermissions: ['read', 'edit', 'comment'],
    permissions: ['read', 'edit', 'comment', 'review', 'merge']
  };
  const outsider = (controller: FakeController) => {
    controller.user = alice;
    controller.directoryLoaded = true;
    controller.previewInvitation.mockResolvedValue(joinable);
  };
  /** 页面地址带着邀请：happy-dom 在 replaceState 改了地址片段之后异步派发 hashchange（浏览器不派发），等它过去再挂载。 */
  const openAddress = async () => {
    history.replaceState(null, '', `/${new URL(link).hash}`);
    await settle();
  };
  const card = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="invite-card"]')!;
  /** 卡片此刻在页面上显示着（收起后要么隐藏，要么已不在页面里）。 */
  const shown = (host: HTMLElement) => {
    const node = host.querySelector<HTMLElement>('[data-testid="invite-card"]');
    return !!node && !node.hidden;
  };
  const action = (host: HTMLElement, testid: string) =>
    host.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!;

  it('粘贴框解析成功：把邀请片段写到地址上、读预览并在说明之上显示卡片；加入被拒时不导航，卡片按预览换呈现', async () => {
    const { controller, host, route } = setup(outsider);
    await settle();
    expect(card(host).hidden).toBe(true);
    h.openInvitation!(link);
    expect(location.hash).toMatch(/^#join=/);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    expect(controller.previewInvitation).toHaveBeenCalledWith(ticket);
    // 卡片是说明页的第一个孩子，在「还不是成员」的说明之上
    const unavailable = host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')!;
    expect(unavailable.previousElementSibling).toBe(card(host));
    controller.previewInvitation.mockResolvedValue({ status: 'voided' });
    controller.acceptInvitation.mockRejectedValueOnce(
      new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入')
    );
    action(host, 'invite-join').click();
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('voided'));
    expect(route.navigate).not.toHaveBeenCalled();
    expect(controller.workspace).toBeNull();
  });

  it('平台确定失败的加入与拒绝（failed，ADMIN-US-290 阶段 M）照实提示，卡片随后重读预览换呈现；平台明确的拒绝只换呈现、不提示', async () => {
    const { controller, host } = setup(outsider);
    await settle();
    h.openInvitation!(link);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    const failed = new CollaborationError('failed', '操作没有完成：服务端拒绝了这次请求，原因不明，请联系管理员');
    controller.acceptInvitation.mockRejectedValueOnce(failed);
    action(host, 'invite-join').click();
    await vi.waitFor(() => expect(controller.failure).toHaveBeenCalledWith(failed));
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    controller.failure.mockClear();
    controller.previewInvitation.mockResolvedValue({ status: 'voided' });
    controller.acceptInvitation.mockRejectedValueOnce(new CollaborationError('voided', '邀请已失效，请管理员重新邀请'));
    action(host, 'invite-join').click();
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('voided'));
    expect(controller.failure).not.toHaveBeenCalled();
  });

  it('加入成功：令牌交给控制器（经平台接受，没有幂等键），清掉地址里的邀请、进入工作台并到概览（替换邀请这一条历史，不新增），卡片随之收起', async () => {
    const { controller, host, route } = setup(outsider);
    await settle();
    h.openInvitation!(link);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    controller.acceptInvitation.mockImplementationOnce(async (teamId: string, appId: string) => {
      controller.workspaces = [{ teamId, appId, name: 'B' }];
      await controller.selectWorkspace({ teamId, appId, name: 'B' });
    });
    action(host, 'invite-join').click();
    await vi.waitFor(() => expect(route.replace.mock.calls).toEqual([[workbenchHome]]));
    expect(route.navigate).not.toHaveBeenCalled();
    expect(controller.acceptInvitation.mock.calls).toEqual([['b', 'app', 'i', 'secret-token']]);
    // 接受期间清单还没重读：不能因此离开工作台（否则接受被静默取消）
    expect(controller.leaveWorkspace).not.toHaveBeenCalled();
    expect(location.hash).toBe('');
    expect(host.textContent).toContain('邀请已接受');
    await vi.waitFor(() => expect(shown(host)).toBe(false));
  });

  it('从概览接受邀请：路由还未完成导航时，重绘不会再把首页改成实体页', async () => {
    const { controller, host, route } = setup(outsider, '/dashboard');
    await settle();
    h.openInvitation!(link);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    route.replace.mockImplementation(() => undefined);
    controller.acceptInvitation.mockImplementationOnce(async () => {
      controller.workspaces = [teamB];
      await controller.selectWorkspace(teamB);
    });
    action(host, 'invite-join').click();
    await vi.waitFor(() => expect(route.replace).toHaveBeenCalledWith(workbenchHome));
    expect(route.replace.mock.calls).toEqual([[workbenchHome]]);
    expect(route.navigate).not.toHaveBeenCalled();
  });

  it('拒绝：经平台拒绝（团队、邀请标识与令牌），卡片显示已拒绝，仍停在「还不是成员」页，不选工作台', async () => {
    const { controller, host } = setup(outsider);
    await settle();
    h.openInvitation!(link);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    action(host, 'invite-decline').click();
    await vi.waitFor(() => expect(action(host, 'invite-decline-confirm')).not.toBeNull());
    action(host, 'invite-decline-confirm').click();
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('declined'));
    expect(controller.declineInvitation.mock.calls).toEqual([['b', 'i', 'secret-token']]);
    expect(controller.selectWorkspace).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="space-unavailable"]')).not.toBeNull();
    expect(location.hash).toBe('');
  });

  it.each([
    ['拒绝', 'joinable', ['invite-decline', 'invite-decline-confirm']],
    ['关闭卡片', 'expired', ['invite-close']]
  ] as const)(
    '%s：先去掉浏览器地址里的邀请，再让应用的路由替换成同一个地址（路由器自己记着的旧地址带令牌，之后会写回历史）',
    async (_name, state, buttons) => {
      history.replaceState(null, '', `/pulls?state=closed${new URL(link).hash}`);
      await settle();
      const { host, route } = setup(prepared => {
        outsider(prepared);
        if (state === 'expired') prepared.previewInvitation.mockResolvedValue({ status: 'expired' });
      }, '/pulls?state=closed');
      await vi.waitFor(() => expect(card(host).dataset['state']).toBe(state));
      const hashes: string[] = [];
      route.replace.mockImplementation(() => void hashes.push(location.hash));
      for (const testid of buttons) {
        await vi.waitFor(() => expect(action(host, testid)).not.toBeNull());
        action(host, testid).click();
      }
      await vi.waitFor(() => expect(route.replace).toHaveBeenCalled());
      expect(route.replace.mock.calls).toEqual([['/pulls?state=closed']]);
      expect(hashes).toEqual(['']);
      expect(route.navigate).not.toHaveBeenCalled();
    }
  );

  it('页面地址带着邀请（打开链接、登录之后回来）：登录之后自动读预览并显示卡片，同一个账号只开一次', async () => {
    await openAddress();
    const { controller, host } = setup(outsider);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    controller.changed();
    controller.changed();
    await settle();
    expect(controller.previewInvitation).toHaveBeenCalledTimes(1);
    expect(location.hash).toMatch(/^#join=/);
  });

  it('未登录时不读预览：登录之后才读', async () => {
    await openAddress();
    const { controller } = setup();
    await settle();
    expect(controller.previewInvitation).not.toHaveBeenCalled();
    outsider(controller);
    controller.changed();
    await vi.waitFor(() => expect(controller.previewInvitation).toHaveBeenCalledTimes(1));
  });

  it('曾是成员、此设备留有锁定副本（无权访问页）：页面地址带着邀请时同样在说明之上显示卡片，旧链接只有已失效、没有加入入口（ADMIN-US-240、AC#6）', async () => {
    await openAddress();
    const { host } = setup(prepared => {
      outsider(prepared);
      prepared.hasDeviceCopy.mockReturnValue(true);
      prepared.previewInvitation.mockResolvedValue({ status: 'voided' });
    });
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('voided'));
    const unavailable = host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')!;
    expect(unavailable.dataset['reason']).toBe('no-access');
    expect(unavailable.previousElementSibling).toBe(card(host));
    expect(action(host, 'invite-join')).toBeNull();
    expect(host.textContent).not.toContain('B 工作台');
  });

  it('已是成员：卡片显示在工作台内容区上方，写明已是成员与当前角色；「进入工作台」只导航（同样替换，不新增历史），不发加入命令', async () => {
    await openAddress();
    const { controller, host, route } = setup(prepared => {
      member(prepared);
      prepared.previewInvitation.mockResolvedValue(alreadyMember);
    });
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('member'));
    expect(card(host).textContent).toContain('你已是工作台「A」的成员');
    const region = card(host).parentElement!;
    expect(region.firstElementChild).toBe(card(host));
    route.navigate.mockClear();
    action(host, 'invite-enter-workbench').click();
    expect(controller.acceptInvitation).not.toHaveBeenCalled();
    expect(route.navigate).not.toHaveBeenCalled();
    expect(route.replace).toHaveBeenLastCalledWith(workbenchHome);
    expect(location.hash).toBe('');
    expect(shown(host)).toBe(false);
  });

  it.each([
    ['进入工作台', 'member', 'invite-enter-workbench'],
    ['加入', 'joinable', 'invite-join']
  ] as const)(
    '卡片开着时先去了别的页面，再点「%s」：当前这一条历史不是邀请，照常新增，不换掉那个页面',
    async (_name, state, button) => {
      await openAddress();
      const { controller, host, route } = setup(prepared => {
        if (state === 'joinable') return outsider(prepared);
        member(prepared);
        prepared.previewInvitation.mockResolvedValue(alreadyMember);
      });
      await vi.waitFor(() => expect(card(host).dataset['state']).toBe(state));
      controller.acceptInvitation.mockImplementationOnce(async () => {
        controller.workspaces = [teamB];
        await controller.selectWorkspace(teamB);
      });
      history.replaceState(null, '', '/pulls');
      await settle();
      route.go('/pulls');
      route.navigate.mockClear();
      route.replace.mockClear();
      action(host, button).click();
      await vi.waitFor(() => expect(route.navigate.mock.calls).toEqual([[workbenchHome]]));
      expect(route.replace).not.toHaveBeenCalled();
    }
  );

  it('页面上有未保存的输入（订单的处理备注）时点「进入工作台」：提示先保存，留在这一页，只把地址里的邀请换掉——连着两次替换会被拦成一次都没完成，路由器还记着令牌', async () => {
    const orders = '/orders';
    history.replaceState(null, '', `${orders}${new URL(link).hash}`);
    await settle();
    const { controller, host, route } = setup(prepared => {
      member(prepared);
      prepared.previewInvitation.mockResolvedValue(alreadyMember);
    }, orders);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('member'));
    reportSpaceUnsaved(true);
    action(host, 'invite-enter-workbench').click();
    expect(controller.failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'unsaved' }));
    expect(route.replace.mock.calls).toEqual([[orders]]);
    expect(route.navigate).not.toHaveBeenCalled();
    expect(location.hash).toBe('');
    expect(shown(host)).toBe(false);
    reportSpaceUnsaved(false);
  });

  it('离线：粘贴框仍在，卡片写明查看邀请需要联网，不读预览；联网后不用刷新即显示内容', async () => {
    const { controller, host } = setup(outsider);
    await settle();
    controller.online = false;
    vi.stubGlobal('navigator', { onLine: false });
    controller.changed();
    expect(host.querySelector('[data-view="invitation"]')).not.toBeNull();
    h.openInvitation!(link);
    expect(card(host).dataset['state']).toBe('offline');
    expect(controller.previewInvitation).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { onLine: true });
    window.dispatchEvent(new window.Event('online'));
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
  });

  it('「换用其他账号」退出当前账号：地址里的邀请片段留着，登录页回得来', async () => {
    await openAddress();
    const { controller, host } = setup(prepared => {
      outsider(prepared);
      prepared.previewInvitation.mockResolvedValue(null);
    });
    const logout = vi.fn(async () => controller.logout());
    const unregister = registerDeviceDataLogout(logout);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('invalid'));
    action(host, 'invite-switch-account').click();
    await vi.waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    expect(controller.logout).toHaveBeenCalledTimes(1);
    expect(location.hash).toMatch(/^#join=/);
    unregister();
  });

  it('页面已经打开时地址的片段换成另一份邀请（在地址栏里再打开一条链接）：卡片重新读预览；卸载后不再响应', async () => {
    const { controller, host, dispose } = setup(outsider);
    await settle();
    h.openInvitation!(link);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    const next = createInvitationLink('https://app.test/', { ...ticket, id: 'other' });
    history.replaceState(null, '', `/${new URL(next).hash}`);
    window.dispatchEvent(new window.Event('hashchange'));
    await vi.waitFor(() => expect(controller.previewInvitation).toHaveBeenLastCalledWith({ ...ticket, id: 'other' }));
    dispose();
    controller.previewInvitation.mockClear();
    window.dispatchEvent(new window.Event('hashchange'));
    await settle();
    expect(controller.previewInvitation).not.toHaveBeenCalled();
  });

  it('卸载时卡片一并清理', async () => {
    const { host, dispose } = setup(outsider);
    await settle();
    h.openInvitation!(link);
    await vi.waitFor(() => expect(card(host).dataset['state']).toBe('joinable'));
    dispose();
    expect(host.childElementCount).toBe(0);
  });
});

describe('工作台启动', () => {
  it('云端目录未返回时先进入已载入的本机副本，进入期间没有提示或模态框', async () => {
    const opening = Promise.withResolvers<void>();
    const page = setup(controller => {
      controller.user = alice;
      controller.rememberedWorkbench.mockReturnValue(teamA);
      controller.spaceLoadedOnDevice.mockReturnValue(true);
      controller.cachedWorkbench.mockReturnValue(teamA);
      controller.selectWorkspace.mockReturnValue(opening.promise);
      controller.gate = { reason: 'busy', operation: 'enter', remote: false, startedAt: Date.now() };
    }, '/entities/assets/Asset');
    await settle();
    expect(page.controller.selectWorkspace).toHaveBeenCalledWith(teamA, { localFirst: true });
    expect(page.host.textContent).not.toContain('正在进入工作台');
    expect(document.querySelector('[data-testid="space-gate"]')).toBeNull();
    page.controller.workspace = teamA;
    page.controller.gate = null;
    page.controller.changed();
    opening.resolve();
    await settle();
    expect(page.controller.snapshot).toBeNull();
    expect(page.host.dataset['section']).toBe('entities');
    expect(page.host.classList.contains('page-host')).toBe(false);
  });

  it('已登录且还没有本机库和云端目录时不显示启动提示', async () => {
    const page = setup(controller => {
      controller.user = alice;
    });
    await settle();
    expect(page.host.textContent).not.toContain('正在进入工作台');
    expect(page.controller.selectWorkspace).not.toHaveBeenCalled();
  });
});

describe('离线打开工作台地址（ADMIN-US-237 AC#5）', () => {
  /** 已登录（身份来自本机缓存）但离线；此设备上这个身份进入过工作台 A。 */
  const offline = (loaded: boolean) => (controller: FakeController) => {
    controller.user = alice;
    controller.online = false;
    controller.rememberedWorkbench.mockReturnValue(teamA);
    controller.spaceLoadedOnDevice.mockImplementation(space => loaded && sameSpace(space, teamA));
  };
  it('此设备载入过工作台：不联网进入它；实体页与自定义页面上方同在线时一样没有旧「工作台」面板（D-28）——没有页头与离线分支列表，没有要说明的事时整块不占位；在此设备已有的分支之间切换走分支芯片（ADMIN-US-252 AC#2）', async () => {
    const page = setup(offline(true), '/entities/assets/Asset');
    await settle();
    expect(page.controller.enterSpaceOffline).toHaveBeenCalledWith(teamA);
    expect(page.controller.selectWorkspace).not.toHaveBeenCalled();
    const frame = page.host.firstElementChild as HTMLElement;
    const bare = () => {
      expect(page.host.dataset['section']).toBe('entities');
      expect(page.host.querySelector('header')).toBeNull();
      expect(page.host.querySelector('[data-view]')).toBeNull();
      expect(page.host.textContent).not.toContain('正在进入工作台…');
      expect(frame.hidden).toBe(true);
    };
    bare();
    // 跟着实体页走的说明照常只在出现时标出
    page.controller.unsavedInput = true;
    page.controller.changed();
    await settle();
    expect(frame.hidden).toBe(true);
    expect(page.host.querySelector('[data-unsaved-input]')).toBeNull();
    page.controller.unsavedInput = false;
    // 登记进工作台的自定义页面（ADMIN-US-242 AC#6）同实体页
    page.route.state = { section: 'page', changeId: null, search: '' };
    for (const listener of [...page.route.listeners]) listener();
    await settle();
    bare();
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  it('离线冷启动正常进入自带页头的「我的修改」页（ADMIN-US-231）', async () => {
    myChangesMounts.length = 0;
    const page = setup(offline(true), '/my-changes');
    await settle();
    expect(page.controller.enterSpaceOffline).toHaveBeenCalledWith(teamA);
    expect(myChangesMounts).toHaveLength(1);
    expect(page.host.contains(myChangesMounts[0].host)).toBe(true);
    expect(page.host.querySelector('[data-testid="offline-status"]')).toBeNull();
    expect(page.host.querySelector('header')).toBeNull();
    expect(page.host.textContent).not.toContain('正在进入工作台…');
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  it('没载入过（或此设备从未进入过）：说明首次进入需要联网，不进入', async () => {
    const page = setup(offline(false), '/history');
    await settle();
    expect(page.controller.enterSpaceOffline).not.toHaveBeenCalled();
    expect(page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')?.dataset['reason']).toBe(
      'offline-first-entry'
    );
  });
  it('离线且身份已过期（没有可用身份）：说明需要联网重新登录', async () => {
    const page = setup(controller => {
      controller.online = false;
    }, '/entities');
    await settle();
    expect(page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')?.dataset['reason']).toBe('locked');
  });
  it('离线冷启动打开成员页：按此设备留存的授权快照判定（不读成员名单），成员页自己写明需要联网（ADMIN-US-241 AC#1、ADMIN-US-242 AC#4）', async () => {
    // 授权快照随库落盘：离线照样知道我有成员管理权；地址不被带走
    const page = setup(offline(true), '/members');
    await settle();
    expect(page.controller.enterSpaceOffline).toHaveBeenCalledWith(teamA);
    expect(page.view()).toBe('members');
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  it('离线冷启动打开主干保护页：按留存的授权快照判定，不退回实体页，主干保护页自己只读显示此设备上次读到的配置（ADMIN-US-243 AC#8）', async () => {
    const page = setup(offline(true), '/protection');
    await settle();
    expect(page.controller.enterSpaceOffline).toHaveBeenCalledWith(teamA);
    expect(page.view()).toBe('protection');
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  // 邀请成员与邀请记录（ADMIN-US-245）读的是云端的工作区快照：离线冷启动时没有，同样写明需要联网，不停在载入中
  it.each(['/pulls', '/invite', '/invitations'])(
    '离线冷启动打开依赖云端的页面（%s）：显示统一的「需要联网」说明，不显示载入中、不发请求（ADMIN-US-239）',
    async path => {
      const page = setup(offline(true), path);
      await settle();
      expect(page.controller.enterSpaceOffline).toHaveBeenCalledWith(teamA);
      const required = page.host.querySelector<HTMLElement>('[data-testid="space-online-required"]');
      expect(required?.textContent).toContain('需要联网');
      expect(page.host.textContent).not.toContain('正在进入工作台…');
      expect(page.route.navigate).not.toHaveBeenCalled();
    }
  );
  it('离线冷启动打开审计页：审计页自己写明查看审计需要联网（ADMIN-US-259 AC#7），不是统一的说明，不显示载入中、地址不被带走', async () => {
    const page = setup(offline(true), '/audit');
    await settle();
    expect(page.controller.enterSpaceOffline).toHaveBeenCalledWith(teamA);
    expect(page.view()).toBe('audit');
    expect(page.host.querySelector<HTMLElement>('[data-view="audit"]')?.dataset['online']).toBe('false');
    expect(page.host.querySelector('[data-testid="space-online-required"]')).toBeNull();
    expect(page.host.textContent).not.toContain('正在进入工作台…');
    expect(page.route.navigate).not.toHaveBeenCalled();
  });
  it('此设备没载入过工作台时，成员页的地址同样只说明首次进入需要联网，不显示成员页（ADMIN-US-241 AC#1）', async () => {
    const page = setup(offline(false), '/members');
    await settle();
    expect(page.view()).toBeUndefined();
    expect(page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')?.dataset['reason']).toBe(
      'offline-first-entry'
    );
  });
});

describe('空间的遮罩与跟随提示（ADMIN-US-250）', () => {
  it('busy：原生模态对话框写明谁在做什么与已进行多久，Esc 不关闭；结束后自动消失', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'busy', operation: 'pull', remote: true, startedAt: Date.now() };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.dataset['reason']).toBe('busy');
    expect(gate.hasAttribute('open')).toBe(true);
    expect(gate.textContent).toContain('另一个标签页正在拉取');
    expect(gate.querySelector('[data-testid="space-gate-elapsed"]')?.textContent).toBe('已进行 0 秒');
    const cancel = new window.Event('cancel', { cancelable: true });
    gate.dispatchEvent(cancel as unknown as Event);
    expect(cancel.defaultPrevented).toBe(true);
    page.controller.gate = null;
    page.controller.changed();
    await settle();
    expect(document.querySelector('[data-testid="space-gate"]')).toBeNull();
  });
  it('busy：另一个标签页在修复本机副本时，遮罩的动作名取占用表的「本机副本修复」（ADMIN-US-236）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'busy', operation: 'repair', remote: true, startedAt: Date.now() };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.dataset['reason']).toBe('busy');
    expect(gate.textContent).toContain('另一个标签页正在本机副本修复，结束后自动恢复');
    page.controller.gate = null;
    page.controller.changed();
    await settle();
  });
  it('busy：另一个标签页在更新分支时，遮罩的动作名取占用表的「更新分支」（ADMIN-US-256）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'busy', operation: 'update', remote: true, startedAt: Date.now() };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.dataset['reason']).toBe('busy');
    expect(gate.textContent).toContain('另一个标签页正在更新分支，结束后自动恢复');
    page.controller.gate = null;
    page.controller.changed();
    await settle();
  });
  it('遮罩打开期间登记为 UI SDK 的常驻层、撤掉时注销：实体表单这类模态层不把遮罩里的按下当外部按下吞掉点击（ADMIN-US-250 AC#2）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    h.layers.bound.length = 0;
    h.layers.released = 0;
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'moved', from: '调价', to: '补货' };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(h.layers.bound).toEqual([gate]);
    expect(h.layers.released).toBe(0);
    page.controller.gate = null;
    page.controller.changed();
    await settle();
    expect(h.layers.released).toBe(1);
  });
  it('本页自己的独占段：遮罩立即挡住但晚一点显出来；撤掉后焦点还给同一标识的元素（被重绘换掉的芯片）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    const chip = document.createElement('button');
    chip.dataset['testid'] = 'branch-chip';
    document.body.append(chip);
    chip.focus();
    page.controller.gate = { reason: 'busy', operation: 'switch', remote: false, startedAt: Date.now() };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.hasAttribute('open')).toBe(true);
    expect(gate.style.opacity).toBe('0');
    expect(gate.textContent).toContain('本页正在切换分支');
    // 重绘换掉了芯片
    chip.remove();
    const redrawn = document.createElement('button');
    redrawn.dataset['testid'] = 'branch-chip';
    document.body.append(redrawn);
    page.controller.gate = null;
    page.controller.changed();
    await settle();
    expect(document.activeElement).toBe(redrawn);
    redrawn.remove();
  });
  it('moved：副本已由更新的应用打开过时切不回去，只给「放弃输入并跟随」（ADMIN-US-292 AC#8）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.superseded = true;
    page.controller.gate = { reason: 'moved', from: '调价', to: '补货' };
    page.controller.changed();
    await settle();
    const actions = [...document.querySelectorAll<HTMLElement>('[data-testid="space-gate-action"]')];
    expect(actions.map(node => node.dataset['action'])).toEqual(['discard-follow']);
  });

  it('moved：遮罩开着的时候副本换了更新的应用，「切回」随即撤下（ADMIN-US-292 AC#8）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    const offered = () =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="space-gate-action"]')].map(
        node => node.dataset['action']
      );
    page.controller.gate = { reason: 'moved', from: '调价', to: '补货' };
    page.controller.changed();
    await settle();
    expect(offered()).toEqual(['switch-back', 'discard-follow']);
    page.controller.superseded = true;
    page.controller.changed();
    await settle();
    expect(offered()).toEqual(['discard-follow']);
  });

  it('moved：给出切回与放弃输入并跟随；跟随后的常驻提示可以点「知道了」', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'moved', from: '调价', to: '补货' };
    page.controller.changed();
    await settle();
    const actions = [...document.querySelectorAll<HTMLElement>('[data-testid="space-gate-action"]')];
    expect(actions.map(node => node.dataset['action'])).toEqual(['switch-back', 'discard-follow']);
    expect(actions[0]!.textContent).toBe('切回「调价」');
    actions[0]!.click();
    await settle();
    expect(page.controller.resolveMoved).toHaveBeenCalledWith('back');
    // 放弃输入要二次确认（AC#2）：先换成确认，「返回」回到两个出路，「确认放弃」才放弃并跟随
    const actionOf = (name: string) =>
      document.querySelector<HTMLElement>(`[data-testid="space-gate-action"][data-action="${name}"]`)!;
    actionOf('discard-follow').click();
    await settle();
    expect(page.controller.resolveMoved).toHaveBeenCalledTimes(1);
    const confirming = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(confirming.textContent).toContain('放弃这张表单里未保存的输入，跟随到「补货」？放弃的输入不能恢复');
    expect(
      [...confirming.querySelectorAll<HTMLElement>('[data-testid="space-gate-action"]')].map(n => n.dataset['action'])
    ).toEqual(['discard-cancel', 'discard-confirm']);
    actionOf('discard-cancel').click();
    await settle();
    expect(document.querySelector('[data-action="switch-back"]')).not.toBeNull();
    actionOf('discard-follow').click();
    await settle();
    actionOf('discard-confirm').click();
    await settle();
    expect(page.controller.resolveMoved).toHaveBeenLastCalledWith('follow');
    page.controller.gate = null;
    page.controller.followed = '补货';
    page.controller.changed();
    await settle();
    const notice = page.host.querySelector<HTMLElement>('[data-testid="space-notice"]')!;
    expect(notice.dataset['kind']).toBe('followed');
    expect(notice.textContent).toContain('另一个标签页已切换到分支：补货');
    notice.querySelector<HTMLElement>('[data-testid="space-notice-dismiss"]')!.click();
    await settle();
    expect(page.host.querySelector('[data-testid="space-notice"]')).toBeNull();
  });
  it('mirror-dirty：写明本机副本需要修复、修改没有丢；没有「离开此空间」，本机工作台库下线之后也没有本机数据，出路只有「搬到新分支」（ADMIN-US-250 AC#7，D-25，ADMIN-US-267）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'mirror-dirty', records: [{ entity: 'AssetCategory', name: '甲' }] };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.textContent).toContain('本机副本需要修复，修改没有丢');
    const actions = [...gate.querySelectorAll<HTMLElement>('[data-testid="space-gate-action"]')];
    expect(actions).toEqual([]);
    expect(gate.querySelector('[data-testid="mirror-gate-move"]')).not.toBeNull();
    expect(gate.textContent).not.toContain('本机数据');
  });
  it('mirror-dirty（ADMIN-US-236 AC#1、AC#2）：写明几条修改存到了不该存的位置并列出记录显示名，不带错误码；「搬到新分支」先在遮罩上确认，返回回到第一步，确认后以「找回」加日期时间的名称交给控制器', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = {
      reason: 'mirror-dirty',
      records: [
        { entity: 'AssetCategory', name: '甲' },
        { entity: 'AssetCategory', name: '乙' }
      ]
    };
    page.controller.changed();
    await settle();
    const gate = () => document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate().dataset['reason']).toBe('mirror-dirty');
    expect(gate().textContent).toContain('有 2 条修改存到了不该存的位置');
    const names = [...gate().querySelectorAll<HTMLElement>('[data-testid="mirror-gate-record"]')];
    expect(names.map(node => node.textContent)).toEqual(['甲', '乙']);
    expect(names.every(node => node.dataset['userContent'] === 'true')).toBe(true);
    expect(gate().textContent).not.toMatch(/mirror|错误码|AssetCategory/);
    gate().querySelector<HTMLElement>('[data-testid="mirror-gate-move"]')!.click();
    await settle();
    expect(gate().querySelector('[data-testid="mirror-move-confirm"]')!.textContent).toContain('2 条修改');
    expect(page.controller.moveMirror).not.toHaveBeenCalled();
    gate().querySelector<HTMLElement>('[data-testid="mirror-move-cancel"]')!.click();
    await settle();
    expect(gate().querySelector('[data-testid="mirror-move-confirm"]')).toBeNull();
    gate().querySelector<HTMLElement>('[data-testid="mirror-gate-move"]')!.click();
    await settle();
    gate().querySelector<HTMLElement>('[data-testid="mirror-move-accept"]')!.click();
    await settle();
    expect(page.controller.moveMirror).toHaveBeenCalledOnce();
    expect(page.controller.moveMirror.mock.calls[0]![0]).toMatch(/^找回 /);
  });
  it('mirror-dirty：修复停用（此浏览器不能保存修复进度、或没有编辑权）时「搬到新分支」停用并读出原因，点它不进确认', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.mirrorMoveBlocked = '此浏览器不能保存修复进度，无法修复本机副本';
    page.controller.gate = { reason: 'mirror-dirty', records: [{ entity: 'AssetCategory', name: '甲' }] };
    page.controller.changed();
    await settle();
    const gate = () => document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    const move = gate().querySelector<HTMLElement>('[data-testid="mirror-gate-move"]')!;
    expect(move.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(move.getAttribute('aria-describedby')!)!;
    expect(reason.textContent).toBe('此浏览器不能保存修复进度，无法修复本机副本');
    move.click();
    await settle();
    expect(gate().querySelector('[data-testid="mirror-move-confirm"]')).toBeNull();
    page.controller.mirrorMoveBlocked = null;
    page.controller.changed();
    await settle();
    expect(gate().querySelector('[data-testid="mirror-gate-move"]')!.hasAttribute('aria-disabled')).toBe(false);
  });
  it('repairing（ADMIN-US-236 AC#6）：写明修复未完成、导出的修改仍在此设备上；「继续修复」打开修复对话框从记下的那一步继续；离线或不能修复时停用并读出原因；本机工作台库下线之后没有本机数据这条出路（ADMIN-US-267）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.online = false;
    page.controller.gate = { reason: 'repairing' };
    page.controller.changed();
    await settle();
    const gate = () => document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate().dataset['reason']).toBe('repairing');
    expect(gate().textContent).toContain('本机副本修复未完成');
    expect(gate().textContent).toContain('导出的修改仍在此设备上');
    expect(gate().textContent).not.toContain('离开此空间');
    const resume = () => gate().querySelector<HTMLElement>('[data-testid="repair-gate-resume"]')!;
    expect(resume().getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(resume().getAttribute('aria-describedby')!)!.textContent).toBe(
      '继续修复要从云端取回数据：联网后再试'
    );
    resume().click();
    await settle();
    expect(page.controller.reloadCopy).not.toHaveBeenCalled();
    expect(gate().querySelector('[data-action="local-data"]')).toBeNull();
    page.controller.online = true;
    page.controller.changed();
    await settle();
    resume().click();
    await settle();
    expect(page.controller.reloadCopy).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="repair-dialog"]')).not.toBeNull();
  });
  it('misplaced：写明哪条记录存到了哪条分支、保存没有回退；唯一的出路是「知道了」（ADMIN-US-250 AC#9）', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'misplaced', entity: 'Item', record: 'r1', branch: '补货', branchId: 'b' };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.dataset['reason']).toBe('misplaced');
    expect(gate.textContent).toContain('刚才保存的记录（Item r1）存到了分支「补货」，保存没有回退');
    const actions = [...gate.querySelectorAll<HTMLElement>('[data-testid="space-gate-action"]')];
    expect(actions.map(node => node.dataset['action'])).toEqual(['acknowledge']);
    expect(actions[0]!.textContent).toBe('知道了');
    actions[0]!.click();
    await settle();
    expect(page.controller.resolveMisplaced).toHaveBeenCalledOnce();
  });
});

describe('已合并的遮罩（ADMIN-US-235 AC#2、AC#5）', () => {
  it('写明分支已合并与去向，动作为拉取与继续编辑；有未保存的输入时拉取停用并写明原因；继续编辑交给控制器记下已确认', async () => {
    window.HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const page = setup(member);
    await settle();
    page.controller.gate = { reason: 'merged', branchId: 't', branch: '调价', unpushed: false };
    page.controller.changed();
    await settle();
    const gate = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(gate.dataset['reason']).toBe('merged');
    expect(gate.textContent).toContain('分支「调价」已合并');
    expect(gate.textContent).toContain('拉取后回到主干，看到合并后的数据');
    const pull = gate.querySelector<HTMLElement>('[data-testid="merged-gate-pull"]')!;
    expect(pull.textContent).toBe('拉取');
    expect(pull.getAttribute('aria-disabled')).toBeNull();
    gate.querySelector<HTMLElement>('[data-testid="merged-gate-continue"]')!.click();
    await settle();
    expect(page.controller.acknowledgeMergedGate).toHaveBeenCalledOnce();
    // 没有未推送的修改、只有未保存的输入（AC#5）：继续保存的修改在拉取时搬走
    page.controller.unsavedInput = true;
    page.controller.gate = { reason: 'merged', branchId: 't', branch: '调价', unpushed: false };
    page.controller.changed();
    await settle();
    const again = document.querySelector<HTMLElement>('[data-testid="space-gate"]')!;
    expect(again.textContent).toContain('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支');
    const blocked = again.querySelector<HTMLElement>('[data-testid="merged-gate-pull"]')!;
    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    expect(again.querySelector(`#${blocked.getAttribute('aria-describedby')}`)?.textContent).toBe(
      '有未保存的输入：先保存或取消，再拉取'
    );
    blocked.click();
    await settle();
    expect(page.controller.acknowledgeMergedGate).toHaveBeenCalledOnce();
  });
});

describe('打字期间的重绘', () => {
  it('在协作界面的输入框里打字时收到变化先不重绘；焦点离开输入框之后补上', async () => {
    vi.useFakeTimers();
    h.state.sharedInput = true;
    const { controller, host } = setup(member, '/invite');
    await vi.advanceTimersByTimeAsync(0);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
    input.focus();
    controller.notify('团队访问已撤销', 'error');
    controller.changed();
    expect(host.textContent).not.toContain('团队访问已撤销');
    input.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.textContent).toContain('团队访问已撤销');
  });
  it('控制器快照的修订前进时（广播或刷新采纳了新修订），即使焦点在输入框里也照常重绘，不把数据变化一起推迟（协作:81）', async () => {
    vi.useFakeTimers();
    h.state.sharedInput = true;
    const { controller, host } = setup(member, '/invite');
    await vi.advanceTimersByTimeAsync(0);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
    input.focus();
    const snapshot = controller.snapshot as { revision: number };
    snapshot.revision = (snapshot.revision ?? 0) + 1;
    controller.notify('团队访问已撤销', 'error');
    controller.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.textContent).toContain('团队访问已撤销');
  });
  it('同修订下内容缓存交付了新数据（如详情重读完成）时，打字也照常重绘，不把数据变化一起推迟（协作:81）', async () => {
    vi.useFakeTimers();
    h.state.sharedInput = true;
    const { controller, host } = setup(member, '/invite');
    await vi.advanceTimersByTimeAsync(0);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
    input.focus();
    // 修订没动：是内容缓存（详情/讨论等）读完替换了内容之后的通知
    controller.contentGeneration++;
    controller.notify('团队访问已撤销', 'error');
    controller.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.textContent).toContain('团队访问已撤销');
  });
  it('打字时筛选自己的重绘抢在变化的通知之前：通知到了照常重绘，后读到的内容不等焦点离开', async () => {
    h.state.sharedInput = true;
    const { controller, host, route } = setup(member, '/invite');
    await settle();
    host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!.focus();
    const snapshot = controller.snapshot as { revision?: number };
    controller.snapshot = { ...snapshot, revision: (snapshot.revision ?? 0) + 1 };
    route.go('/invite');
    host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!.focus();
    controller.notify('随后读到的', 'error');
    controller.changed();
    expect(host.textContent).toContain('随后读到的');
  });
  it('失焦由点击引起时等点击落定再补重绘，不换掉正被点击的按钮', async () => {
    vi.useFakeTimers();
    h.state.sharedInput = true;
    const { controller, host } = setup(member, '/invite');
    await vi.advanceTimersByTimeAsync(0);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
    const press = [...host.querySelectorAll('button')].find(node => node.textContent === '发送邀请')!;
    input.focus();
    controller.notify('团队访问已撤销', 'error');
    controller.changed();
    press.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }) as unknown as Event);
    input.blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(press.isConnected).toBe(true);
    expect(host.textContent).not.toContain('团队访问已撤销');
    press.dispatchEvent(new window.PointerEvent('pointerup', { bubbles: true }) as unknown as Event);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.textContent).toContain('团队访问已撤销');
  });
  it('焦点在 ui-sdk 下拉上（触发按钮，或展开的列表里的一项）时收到与数据无关的变化先不重绘，展开的列表不被换掉；焦点离开之后补上（同原生下拉，ADMIN-US-278 AC#8）', async () => {
    vi.useFakeTimers();
    h.state.roleSelect = true;
    const { controller, host } = setup(member, '/members');
    await vi.advanceTimersByTimeAsync(0);
    const parts = [
      ['button[role="combobox"]', '团队访问已撤销'],
      ['ui-select-item', '成员名单已过期']
    ] as const;
    for (const [part, message] of parts) {
      const focused = queryRequired(host, `ui-select ${part}`);
      focused.focus();
      controller.notify(message, 'error');
      controller.changed();
      expect(focused.isConnected, part).toBe(true);
      expect(host.textContent, part).not.toContain(message);
      focused.blur();
      await vi.advanceTimersByTimeAsync(0);
      expect(host.textContent, part).toContain(message);
    }
  });
  it('取值只来自地址的 ui-sdk 下拉（审计页的筛选，标记在触发按钮上）不算打字：焦点在它上面时收到变化照常重绘，焦点接回新的下拉', async () => {
    const page = setup(member, '/audit');
    await settle();
    const audit = () => queryRequired(page.host, '[data-view="audit"]');
    const actor = () => queryRequired(page.host, '[data-route-control="audit-filter-actor"]');
    const before = actor();
    before.focus();
    const renders = Number(audit().dataset['renders']);
    page.controller.changed();
    expect(Number(audit().dataset['renders'])).toBeGreaterThan(renders);
    expect(actor()).not.toBe(before);
    expect(document.activeElement).toBe(actor());
  });
  it('焦点在 ui-sdk 下拉上（触发按钮，或展开的列表里的一项）时整页重绘换掉了它（切换语言的重绘不经打字判断）：焦点交给新下拉的触发按钮，按触发按钮上不随语言变的焦点键找，不认 ui-sdk 自动编的 id（ADMIN-US-278 AC#8）', async () => {
    h.state.roleSelect = true;
    const languageListeners = new Set<() => void>();
    const page = setup(member, '/members', {
      subscribeLanguage: listener => {
        languageListeners.add(listener);
        return () => languageListeners.delete(listener);
      }
    });
    await settle();
    const trigger = () => queryRequired(page.host, 'ui-select button[role="combobox"]');
    const labels = ['Role of vic@example.test', 'vic@example.test 的角色'];
    for (const [index, part] of ['button[role="combobox"]', 'ui-select-item'].entries()) {
      const before = trigger();
      queryRequired(page.host, `ui-select ${part}`).focus();
      h.state.roleLabel = labels[index];
      for (const listener of languageListeners) listener();
      expect(trigger(), part).not.toBe(before);
      expect(trigger().id, part).not.toBe(before.id);
      expect(page.host.querySelector('ui-select-label')?.textContent, part).toBe(labels[index]);
      expect(document.activeElement, part).toBe(trigger());
    }
  });
});

describe('指针按着时的重绘（按下与松开之间换掉按钮，浏览器就不派发点击）', () => {
  /** 在 `target` 上派发一个指针事件；不写时是左键。 */
  const pointer = (target: EventTarget, type: string, init: PointerEventInit = {}) =>
    target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, ...(init as object) }) as unknown as Event);
  /** 停在变更请求详情页，画出「合并到主干」；`draws` 数此后画了几次，`clicks` 数按钮收到几次点击。 */
  async function onMergeButton() {
    h.state.controls = true;
    const page = await inPullRequest();
    // 离线外壳缓存完成时会再重绘一次：等它过去再数
    await vi.waitFor(() => expect(page.host.dataset['offlineReady']).toBe('true'));
    page.controller.changed();
    await settle();
    const q = (testid: string) => page.host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    const merge = q('pr-merge')!;
    const clicks = vi.fn();
    merge.addEventListener('click', clicks);
    const draws = vi.spyOn(page.prs, 'view');
    /** 广播或刷新采纳了新修订，附一句提示。 */
    const publish = (message: string) => {
      const snapshot = page.controller.snapshot as { revision?: number };
      page.controller.snapshot = { ...snapshot, revision: (snapshot.revision ?? 0) + 1 };
      page.controller.notify(message, 'error');
      page.controller.changed();
    };
    return { ...page, q, merge, clicks, draws, publish };
  }

  it('按着「合并到主干」时来了几次新修订：按钮不换、点击照常到达；松开后只画一次，画的是最新的', async () => {
    const { host, q, merge, clicks, draws, publish } = await onMergeButton();
    press(q, 'pr-merge', () => {
      publish('第一次刷新');
      publish('第二次刷新');
      publish('第三次刷新');
      expect(merge.isConnected).toBe(true);
      expect(draws).not.toHaveBeenCalled();
    });
    expect(clicks).toHaveBeenCalledTimes(1);
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('第三次刷新');
    expect(host.textContent).not.toContain('第一次刷新');
    expect(q('pr-merge')).not.toBe(merge);
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });
  it('按着时只有同步状态变了（推送让 ↑N 归零）：同样推迟到松开再画一次', async () => {
    const { q, merge, clicks, draws } = await onMergeButton();
    const workbench = defaultSyncWorkbench();
    const state = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(workbench), 'state')!.get!;
    let unpushed = 2;
    vi.spyOn(workbench, 'state', 'get').mockImplementation(() => ({
      ...state.call(workbench),
      branch: { id: 't1', unpushed } as never
    }));
    press(q, 'pr-merge', () => {
      workbench.state.dismissHint('first-save');
      unpushed = 0;
      workbench.state.dismissHint('first-save');
      expect(merge.isConnected).toBe(true);
    });
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(draws).not.toHaveBeenCalled();
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });
  it('按着时没有变化：松开不多画', async () => {
    const { q, draws } = await onMergeButton();
    press(q, 'pr-merge', () => undefined);
    await settle();
    expect(draws).not.toHaveBeenCalled();
  });
  it('右键不算按着：收到变化立即重绘', async () => {
    const { host, merge, publish } = await onMergeButton();
    pointer(merge, 'pointerdown', { button: 2 });
    publish('右键菜单开着');
    expect(host.textContent).toContain('右键菜单开着');
  });
  it('打完字用中键点链接（在新标签页打开）：同样等松开再补上重绘，按着的元素不换', async () => {
    h.state.sharedInput = true;
    const { controller, host } = setup(member, '/invite');
    await settle();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
    const target = [...host.querySelectorAll('button')].find(node => node.textContent === '发送邀请')!;
    input.focus();
    controller.notify('打字时的提示', 'error');
    controller.changed();
    pointer(target, 'pointerdown', { button: 1 });
    input.blur();
    await settle();
    expect(target.isConnected).toBe(true);
    pointer(target, 'pointerup', { button: 1 });
    await settle();
    expect(host.textContent).toContain('打字时的提示');
  });
  it('按着旧提示的关闭按钮时来了新提示：松开只关掉看见的那一条，新提示照常出现', async () => {
    const { controller, host, publish } = await onMergeButton();
    publish('旧提示');
    const close = queryRequired(host, '[role="alert"] button, [role="status"] button');
    pointer(close, 'pointerdown');
    controller.notify('新提示', 'error');
    controller.changed();
    pointer(close, 'pointerup');
    close.click();
    await settle();
    expect(host.textContent).not.toContain('旧提示');
    expect(host.textContent).toContain('新提示');
  });
  it('按着「知道了」时位置又换到了另一条分支：松开之后写明新的那一条', async () => {
    const { controller, host, q } = await onMergeButton();
    controller.followed = '调价';
    controller.changed();
    press(q, 'space-notice-dismiss', () => {
      controller.followed = '补货';
      controller.changed();
    });
    await settle();
    expect(host.textContent).toContain('另一个标签页已切换到分支：补货');
    press(q, 'space-notice-dismiss', () => undefined);
    await settle();
    expect(q('space-notice')).toBeNull();
  });
  it.each<[string, (merge: HTMLElement) => void]>([
    ['弹出系统菜单（macOS 上按住 Control 点左键）', merge => pointer(merge, 'contextmenu')],
    ['切走窗口', () => window.dispatchEvent(new window.Event('blur'))],
    ['指针被取消', merge => pointer(merge, 'pointercancel')],
    ['在别处松开、回来时已没有键按着', merge => pointer(merge, 'pointermove', { buttons: 0 })]
  ])('按下之后%s、收不到 pointerup：推迟的重绘补上，之后的变化立即重绘', async (_name, end) => {
    const { host, merge, draws, publish } = await onMergeButton();
    pointer(merge, 'pointerdown');
    publish('按着时的变化');
    pointer(merge, 'pointermove', { buttons: 1 });
    await settle();
    expect(draws).not.toHaveBeenCalled();
    end(merge);
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('按着时的变化');
    publish('之后的变化');
    expect(host.textContent).toContain('之后的变化');
  });
  it('别的指针松开、移过或被取消不算松开', async () => {
    const { merge, draws, publish } = await onMergeButton();
    pointer(merge, 'pointerdown', { pointerId: 7 });
    publish('按着时的变化');
    pointer(document, 'pointermove', { pointerId: 1, buttons: 0 });
    pointer(document, 'pointerup', { pointerId: 1 });
    pointer(document, 'pointercancel', { pointerId: 1 });
    await settle();
    expect(draws).not.toHaveBeenCalled();
    pointer(document, 'pointerup', { pointerId: 7 });
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });
  it('松开之后、点击落定之前又按下（连点）：上一次松开的定时器作废，第二次松开才画', async () => {
    const { merge, draws, publish } = await onMergeButton();
    pointer(merge, 'pointerdown');
    publish('按着时的变化');
    pointer(merge, 'pointerup');
    pointer(merge, 'pointerdown');
    await settle();
    expect(merge.isConnected).toBe(true);
    expect(draws).not.toHaveBeenCalled();
    pointer(merge, 'pointerup');
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });
  it('按下时焦点落进输入框：推迟的那次带着新修订，松开后照常画出，不等焦点离开；修订没变的仍等焦点离开（协作:81）', async () => {
    h.state.sharedInput = true;
    const { controller, host } = setup(member, '/invite');
    await settle();
    const into = () => {
      const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
      pointer(input, 'pointerdown');
      input.focus();
      return input;
    };
    const up = async () => {
      pointer(document, 'pointerup');
      await settle();
    };
    into();
    const snapshot = controller.snapshot as { revision?: number };
    controller.snapshot = { ...snapshot, revision: (snapshot.revision ?? 0) + 1 };
    controller.notify('新修订', 'error');
    controller.changed();
    expect(host.textContent).not.toContain('新修订');
    await up();
    expect(host.textContent).toContain('新修订');
    into();
    controller.contentGeneration++;
    controller.notify('新内容', 'error');
    controller.changed();
    expect(host.textContent).not.toContain('新内容');
    await up();
    expect(host.textContent).toContain('新内容');
    const input = into();
    controller.notify('只是提示', 'error');
    controller.changed();
    await up();
    expect(host.textContent).not.toContain('只是提示');
    input.blur();
    await settle();
    expect(host.textContent).toContain('只是提示');
  });
  it.each(['touch', 'pen'])(
    '%s：点击在抬起之后另派一个任务（真实 Chromium 触屏实测，0 毫秒的定时器会先跑），等点击到了再画，点击落在按下的那个按钮上',
    async pointerType => {
      const { host, merge, clicks, draws, publish } = await onMergeButton();
      pointer(merge, 'pointerdown', { pointerType });
      publish('按着时的变化');
      pointer(merge, 'pointerup', { pointerType });
      await settle();
      expect(merge.isConnected).toBe(true);
      expect(draws).not.toHaveBeenCalled();
      merge.click();
      expect(clicks).toHaveBeenCalledTimes(1);
      await settle();
      expect(draws).toHaveBeenCalledTimes(1);
      expect(host.textContent).toContain('按着时的变化');
    }
  );
  it('触屏抬起之后没有点击（划过一段才抬起）：等满一秒补上重绘', async () => {
    const { merge, draws, publish } = await onMergeButton();
    vi.useFakeTimers();
    pointer(merge, 'pointerdown', { pointerType: 'touch' });
    publish('按着时的变化');
    pointer(merge, 'pointerup', { pointerType: 'touch' });
    await vi.advanceTimersByTimeAsync(999);
    expect(draws).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(draws).toHaveBeenCalledTimes(1);
  });
  it('按着时别处派发的点击（脚本触发）不算松开', async () => {
    const { merge, draws, publish } = await onMergeButton();
    pointer(merge, 'pointerdown');
    publish('按着时的变化');
    document.body.click();
    await settle();
    expect(draws).not.toHaveBeenCalled();
    expect(merge.isConnected).toBe(true);
  });
  it('命令还在执行时按进输入框：推迟的提示松开后照常画出，不等焦点离开（执行期间打字本来就不推迟）', async () => {
    h.state.sharedInput = true;
    const { controller, host, route } = setup(member, '/my-changes');
    await settle();
    let finish = () => undefined as void;
    const work = myChangesPerform()(() => new Promise<void>(resolve => (finish = resolve)));
    route.go('/invite');
    const input = host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!;
    pointer(input, 'pointerdown');
    input.focus();
    controller.notify('执行期间的提示', 'error');
    controller.changed();
    expect(host.textContent).not.toContain('执行期间的提示');
    pointer(input, 'pointerup');
    await settle();
    expect(host.textContent).toContain('执行期间的提示');
    finish();
    await work;
  });
  it.each<[string, (controller: FakeController) => void]>([
    ['退出登录', controller => (controller.user = null)],
    ['换了账号', controller => (controller.user = { id: 'bob', email: 'bob@example.test', verified: true })],
    [
      '失去访问权（被移出、在别的标签页退出）',
      controller => {
        controller.workspace = null;
        controller.snapshot = null;
        controller.workspaces = [];
      }
    ],
    ['工作台的数据撤下了（正在重新载入）', controller => (controller.snapshot = null)]
  ])('按着时%s：旧页面不再作数，立即画出，不等松开', async (_name, change) => {
    const { controller, merge } = await onMergeButton();
    pointer(merge, 'pointerdown');
    change(controller);
    controller.changed();
    expect(merge.isConnected).toBe(false);
  });
  it('推迟的变化由点击自己的重绘画出之后：再来与数据无关的提示，照旧不打断正在打的字（协作:81）', async () => {
    h.state.sharedInput = true;
    const { controller, host, route } = setup(member, '/invite');
    await settle();
    pointer(host, 'pointerdown');
    controller.contentGeneration++;
    controller.notify('新内容', 'error');
    controller.changed();
    pointer(host, 'pointerup');
    route.go('/invite');
    await settle();
    expect(host.textContent).toContain('新内容');
    host.querySelector<HTMLInputElement>('input[aria-label="邀请邮箱"]')!.focus();
    controller.notify('只是提示', 'error');
    controller.changed();
    expect(host.textContent).not.toContain('只是提示');
  });
  it('按着时来了遮罩：遮罩立即挡住，页面等松开再画', async () => {
    const { controller, merge, draws } = await onMergeButton();
    pointer(merge, 'pointerdown');
    controller.gate = { reason: 'busy', operation: 'pull', remote: true, startedAt: Date.now() };
    controller.changed();
    expect(document.querySelector('[data-testid="space-gate"]')).not.toBeNull();
    expect(draws).not.toHaveBeenCalled();
    pointer(document, 'pointerup');
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[data-testid="space-gate"]')).toHaveLength(1);
  });
  it('松开之后、点击落定之前卸载：不再画', async () => {
    const { host, dispose, merge, draws, publish } = await onMergeButton();
    pointer(merge, 'pointerdown');
    publish('按着时的变化');
    pointer(merge, 'pointerup');
    dispose();
    await settle();
    expect(draws).not.toHaveBeenCalled();
    expect(host.childElementCount).toBe(0);
  });
});

describe('按地址上的状态与分组打开变更请求列表（D-33：照 GitHub 的 /pulls；ADMIN-US-247 AC#3：概览的待我审核进入 /pulls?group=review）', () => {
  it('挂载（含刷新后按同一地址重新挂载）时地址带 group=review：列表停在「待我审核」分组', async () => {
    const page = setup(member, '/pulls?group=review');
    await settle();
    expect(page.view()).toBe('prs');
    expect(page.prs.group).toBe('review');
    expect(page.prs.state).toBe('open');
  });
  it('列表的状态与分组照地址：不写分组是全部、不写状态是打开的；打开一条变更请求不动列表的筛选', async () => {
    const page = setup(member, '/pulls');
    await settle();
    expect([page.prs.group, page.prs.state]).toEqual(['all', 'open']);
    page.prs.group = 'mine';
    page.route.go('/pull/p1');
    expect(page.prs.group).toBe('mine');
    page.route.go('/pulls?state=closed&group=review');
    expect([page.prs.group, page.prs.state]).toEqual(['review', 'closed']);
    page.route.go('/pulls');
    expect([page.prs.group, page.prs.state]).toEqual(['all', 'open']);
  });
  it('界面里换了状态或分组时把地址带过去（写进查询）；回到列表时地址带着当时的筛选', async () => {
    const page = setup(member, '/pulls');
    await settle();
    page.prs.state = 'closed';
    page.prs.group = 'mine';
    page.controller.changed();
    await settle();
    expect(page.route.navigate).toHaveBeenLastCalledWith('/pulls?state=closed&group=mine');
    expect([page.prs.group, page.prs.state]).toEqual(['mine', 'closed']);
  });
});

describe('地址对变更请求分区的选中态有权威（协作:442：送审后回到列表的竞态）', () => {
  it('列表地址下渲染时选中态还留着变更请求：按地址清掉选中、留在列表，不把地址弹回详情', async () => {
    const page = setup(member, '/pulls');
    await settle();
    // 竞态窗口：地址已到列表，重绘时选中态还留着旧的那一条
    page.prs.selected = 'p1';
    page.controller.changed();
    await settle();
    expect(page.route.navigate).not.toHaveBeenCalledWith(expect.stringMatching(/^\/pull\//));
    expect(page.prs.selected).toBeNull();
    expect(page.view()).toBe('prs');
  });
  it('详情地址与选中不符：按地址取那一条，不把地址弹到选中留下的一条', async () => {
    const page = setup(member, '/pull/p1');
    await settle();
    page.prs.selected = 'p2';
    page.controller.changed();
    await settle();
    expect(page.route.navigate).not.toHaveBeenCalledWith('/pull/p2');
    expect(page.prs.selected).toBe('p1');
  });
});

describe('按地址上的讨论标识定位讨论线程（ADMIN-US-265：通知的去向是 /pull/:id?thread=<讨论>）', () => {
  it('线程要等 PR 详情加载完才出现：出现之后的那次重绘再滚动过去，只滚一次', async () => {
    const { controller, prs, route } = await inPullRequest();
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    route.go('/pull/p1?thread=th1');
    controller.changed();
    await settle();
    expect(scroll).not.toHaveBeenCalled();
    expect(prs.focusThread).toBe('th1');
    h.state.threads = ['th1'];
    controller.changed();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(prs.focusThread).toBeNull();
    controller.changed();
    expect(scroll).toHaveBeenCalledTimes(1);
  });
  it('线程还没出现就离开了这个 PR 的讨论：放弃定位', async () => {
    const { controller, prs, route } = await inPullRequest();
    route.go('/pull/p1?thread=th1');
    controller.changed();
    await settle();
    route.go('/history');
    expect(prs.focusThread).toBeNull();
  });
  it('刷新（按同一地址重新挂载）之后仍定位到同一条讨论', async () => {
    h.state.threads = ['th1'];
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    const page = setup(member, '/pull/p1?thread=th1');
    await settle();
    page.controller.changed();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.id).toBe('thread-th1');
  });
});

describe('在线位置按路由上报（ADMIN-US-265 AC#5）', () => {
  it('查看的变更请求取路由参数、记录取变更请求页的选中记录，只在路由或选中记录变化时上报，不随每次重绘；离开变更请求页后上报不在看任何一条', async () => {
    const { controller, prs, route } = await inPullRequest();
    expect(controller.trackPresence).toHaveBeenLastCalledWith('p1', null);
    controller.trackPresence.mockClear();
    // 重绘不上报
    controller.changed();
    controller.changed();
    await settle();
    expect(controller.trackPresence).not.toHaveBeenCalled();
    // 变更请求页里选了一条记录
    prs.selectedRecord = 'record-9';
    prs.viewingChanged();
    expect(controller.trackPresence).toHaveBeenLastCalledWith('p1', 'record-9');
    // 换一条变更请求（经地址）
    route.go('/pull/p2');
    expect(controller.trackPresence).toHaveBeenLastCalledWith('p2', null);
    controller.trackPresence.mockClear();
    route.go('/entities');
    expect(controller.trackPresence).toHaveBeenLastCalledWith(null, null);
    controller.trackPresence.mockClear();
    controller.changed();
    await settle();
    expect(controller.trackPresence).not.toHaveBeenCalled();
  });
});

describe('变更请求页一屏之后的打开与定位（ADMIN-US-263 步骤三）', () => {
  it('打开带讨论标识的地址（被提及的通知）：选中那条变更请求，定位到那条讨论并把焦点移到它上面；不带讨论的（已合并）只选中、不定位', async () => {
    const { controller, prs, route } = await inPullRequest();
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    h.state.threads = ['th1'];
    route.go('/pull/p1?thread=th1');
    controller.changed();
    await settle();
    expect(document.activeElement?.id).toBe('thread-th1');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(prs.focusThread).toBeNull();
    // 定位只做一次：之后的重绘不再滚动、不再抢焦点
    controller.changed();
    expect(scroll).toHaveBeenCalledTimes(1);
    route.go('/pull/p2');
    expect(prs.shown.at(-1)).toEqual(['p2', null]);
    expect(prs.focusThread).toBeNull();
  });
  it('「我的修改」页的历史页签从合并版本打开变更请求：选中它并落在版本页签，切到变更请求分区，地址是 /pull/:id?tab=commits（D-33）', async () => {
    const page = setup(member, '/my-changes/history');
    await settle();
    (myChangesMounts.at(-1)!.options as { openChangeRequest: (prId: string) => void }).openChangeRequest('p9');
    expect(page.prs.shown.at(-1)).toEqual(['p9', 'history']);
    expect(page.view()).toBe('prs');
    await settle();
    expect(page.route.navigate).toHaveBeenLastCalledWith('/pull/p9?tab=commits');
    expect(page.prs.tab).toBe('commits');
  });
  it('变更请求页拿到站内导航：清单上缺人时的出路经应用路由打开「邀请成员」「主干保护」（AC#3）', async () => {
    const { prs, route } = await inPullRequest();
    prs.navigate('/invite');
    expect(route.navigate).toHaveBeenLastCalledWith('/invite');
    prs.navigate('/protection');
    expect(route.navigate).toHaveBeenLastCalledWith('/protection');
  });
  it('从清单上的「邀请审核者」进入邀请页：这一次画出把焦点放在角色下拉上，之后的重绘与从别处进入都不移焦点（AC#3）', async () => {
    const { controller, prs, route } = await inPullRequest();
    h.inviteOptions.length = 0;
    prs.navigate('/invite');
    await settle();
    expect(route.state.section).toBe('invite');
    expect(h.inviteOptions.map(options => options.focusRole)).toEqual([true]);
    controller.changed();
    expect(h.inviteOptions.at(-1)?.focusRole).toBe(false);
    route.go('/pull/p1');
    route.go('/invite');
    expect(h.inviteOptions.at(-1)?.focusRole).toBe(false);
  });
  it('与本人无关的整页重绘（详情懒加载、实时）不把焦点丢到 body：停在合并按钮、清单上的一项或讨论上的焦点还给重绘后的同一元素（AC#2）', async () => {
    const { controller, host } = await inPullRequest();
    h.state.controls = true;
    h.state.threads = ['th1'];
    controller.changed();
    const merge = host.querySelector<HTMLElement>('[data-testid="pr-merge"]')!;
    merge.focus();
    controller.changed();
    // 键盘停在停用的合并按钮上：重绘换掉了它，焦点落在新画出的那一个上（没有 id，按页面里唯一的 data-testid 找）
    expect(merge.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(merge);
    expect(document.activeElement).toBe(host.querySelector('[data-testid="pr-merge"]'));
    // 按下它焦点移到清单上的那一项、「查看讨论」移到那条讨论：之后的重绘照样留在原处（按 id 找）
    for (const id of ['merge-condition-conflicts', 'thread-th1']) {
      host.querySelector<HTMLElement>(`#${id}`)!.focus();
      controller.changed();
      expect(document.activeElement?.id).toBe(id);
      expect(document.activeElement?.isConnected).toBe(true);
    }
    // 重绘之后那个元素不在了：不另找别处，焦点留在 body
    h.state.threads = [];
    controller.changed();
    expect(document.activeElement).toBe(document.body);
    // 焦点在协作界面之外（应用的实体页、对话框）：重绘不碰它
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    controller.changed();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
  it('重绘前后找不到唯一的那一个、或同一次重绘里别的逻辑（通知定位讨论）已经移过焦点时，不把焦点还给重绘后的元素（AC#2）', async () => {
    const { controller, host, route } = await inPullRequest();
    h.state.controls = true;
    h.state.threads = ['th1'];
    const focusMerge = (count: number) => {
      h.state.mergeButtons = count;
      controller.changed();
      host.querySelector<HTMLElement>('[data-testid="pr-merge"]')!.focus();
    };
    // 重绘前 data-testid 不唯一：不记，重绘后只剩一个也不还
    focusMerge(2);
    h.state.mergeButtons = 1;
    controller.changed();
    expect(document.activeElement).toBe(document.body);
    // 重绘前唯一、重绘后有两个：不知道是哪一个，不还
    focusMerge(1);
    h.state.mergeButtons = 2;
    controller.changed();
    expect(document.activeElement).toBe(document.body);
    // 键盘停在合并按钮上时打开一条定位到这里讨论的通知（地址带讨论标识）：这次重绘里定位已把焦点移到讨论，不再抢回合并按钮
    focusMerge(1);
    route.go('/pull/p1?thread=th1');
    controller.changed();
    expect(document.activeElement?.id).toBe('thread-th1');
  });
});

describe('空间实体页报来的未保存输入（ADMIN-US-238）', () => {
  it('报 true 时控制器拦下推送与切换、挂离开提示；报 false 或卸载后撤下；卸载之后的报告不再算数', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { controller, dispose } = setup(member);
    await settle();
    reportSpaceUnsaved(true);
    expect(controller.unsavedInput).toBe(true);
    expect(add).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    reportSpaceUnsaved(false);
    expect(controller.unsavedInput).toBe(false);
    expect(remove).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    reportSpaceUnsaved(true);
    dispose();
    controller.unsavedInput = false;
    reportSpaceUnsaved(true);
    expect(controller.unsavedInput).toBe(false);
  });
});

describe('变更请求的短提示', () => {
  beforeEach(async () => {
    const nodeEvent = Event;
    await installUiSdkDom(window);
    vi.stubGlobal('Event', nodeEvent);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await disposeUiSdkDom();
  });

  it('请求合并后右上角只显示一次，跳转与重绘不续期，消失后不会再出现', async () => {
    const { controller, host, route } = setup(member, '/pulls');
    await settle();
    vi.useFakeTimers();
    const message = '已请求合并，变更请求进入审核中';
    controller.notify(message, 'success', 'toast');
    controller.changed();
    await vi.advanceTimersByTimeAsync(0);
    const selector = 'ui-toast-region[data-side="top"][data-align="end"] ui-toast[data-type="success"]';
    expect(document.querySelector(selector)?.textContent).toBe(message);
    expect(host.firstElementChild?.textContent).not.toContain(message);
    expect(controller.message).toBe('');
    await vi.advanceTimersByTimeAsync(2000);
    route.go('/pull/p1');
    controller.changed();
    expect(document.querySelectorAll('ui-toast')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1100);
    controller.changed();
    expect(document.querySelector('ui-toast')).toBeNull();
    expect(host.textContent).not.toContain(message);
  });

  it('预览警告可以读完再手动关闭，后来的失败提示保留；卸载时移除提示区', async () => {
    const { controller, host, dispose } = await inPullRequest();
    vi.useFakeTimers();
    controller.notify('合并预览有 1 处冲突', 'warning', 'toast');
    controller.changed();
    await vi.advanceTimersByTimeAsync(3100);
    const warning = document.querySelector('ui-toast[data-type="warning"]');
    expect(warning?.textContent).toContain('合并预览有 1 处冲突');
    controller.notify('送审没有完成', 'error');
    controller.changed();
    warning!.querySelector<HTMLButtonElement>('button[aria-label="关闭提示"]')!.click();
    await vi.advanceTimersByTimeAsync(100);
    expect(document.querySelector('ui-toast')).toBeNull();
    expect(host.textContent).toContain('送审没有完成');
    dispose();
    expect(document.querySelector('ui-toast-region')).toBeNull();
  });
});

describe('结果不确定的请求与失败提示（ADMIN-US-232）', () => {
  it('全局的待确认提示下线：结果不确定的请求是「我的修改」页需要处理里的条目，页头下方不再有「确认或重试上次请求」', async () => {
    const { host } = setup(controller => {
      member(controller);
      controller.pendingRequests.mockReturnValue([{ operationId: 'op', type: 'thread', branchId: null }]);
    });
    await settle();
    expect(host.textContent).not.toContain('上次请求还没有得到确认');
    expect([...host.querySelectorAll('button')].some(node => node.textContent === '确认或重试上次请求')).toBe(false);
  });

  it('失败提示不显示原始错误消息：正文是可读的说法，错误码与原始消息在默认折叠的技术详情里（AC#8）', async () => {
    const { controller, host } = setup(member);
    await settle();
    controller.message = '网络中断：请求没有送到，联网后可以重试';
    controller.messageTone = 'error';
    controller.messageDetail = { code: 'network', raw: 'TypeError: Failed to fetch' };
    controller.changed();
    await settle();
    const details = host.querySelector<HTMLDetailsElement>('[data-testid="notice-details"]')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('错误码：network');
    expect(details.textContent).toContain('TypeError: Failed to fetch');
    expect(host.textContent).toContain('网络中断：请求没有送到，联网后可以重试');
  });
});

describe('此设备从未进入过的工作台（ADMIN-US-252 AC#5，D-25 之后没有空间切换器）', () => {
  it('离线时写明首次进入需要联网，不进入、不空白；恢复联网（云端确认）之后同一地址进入并开始载入，不需刷新', async () => {
    const page = setup(controller => {
      controller.user = alice;
      controller.online = false;
      controller.workspaces = [teamA];
      controller.directoryLoaded = true;
    }, '/entities/assets/Asset');
    await settle();
    expect(page.host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')?.dataset['reason']).toBe(
      'offline-first-entry'
    );
    expect(page.controller.enterSpaceOffline).not.toHaveBeenCalled();
    expect(page.controller.selectWorkspace).not.toHaveBeenCalled();
    page.controller.online = true;
    page.controller.changed();
    await settle();
    expect(page.controller.selectWorkspace).toHaveBeenCalledWith(teamA);
    expect(page.host.querySelector('[data-testid="space-unavailable"]')).toBeNull();
  });
});

describe('应用与工作台的数据模式比对（ADMIN-US-246 AC#6、AC#7）', () => {
  /** 已登录并进入工作台 A，比对结果为 `direction`。 */
  async function entered(direction: 'ok' | 'app-newer' | 'app-older') {
    const page = setup(controller => {
      member(controller);
      controller.direction = direction;
    });
    await settle();
    return page;
  }

  it('挂载时把应用内置的编号交给控制器', async () => {
    const { controller } = await entered('ok');
    expect(controller.appSchemaVersion).toBe(2);
  });

  it('应用较新：工作台布局常驻说明条，写明只能浏览、自动恢复与修改保留；一致时没有说明条', async () => {
    const { host, controller } = await entered('app-newer');
    const notice = host.querySelector<HTMLElement>('[data-testid="workbench-schema-notice"]')!;
    expect(notice.dataset['direction']).toBe('app-newer');
    expect(notice.textContent).toContain('暂时只能浏览');
    controller.direction = 'ok';
    controller.changed();
    await settle();
    expect(host.querySelector('[data-testid="workbench-schema-notice"]')).toBeNull();
  });

  it('应用较旧：说明条的方向为 app-older，写明刷新页面后可以拉取', async () => {
    const { host } = await entered('app-older');
    const notice = host.querySelector<HTMLElement>('[data-testid="workbench-schema-notice"]')!;
    expect(notice.dataset['direction']).toBe('app-older');
    expect(notice.textContent).toContain('刷新页面后可以拉取');
  });

  it('另一个标签页载入了内置编号更高的应用：不刷新即出现刷新提示（旧标签页，AC#7）', async () => {
    const { host } = await entered('ok');
    expect(host.querySelector('[data-testid="schema-reload-prompt"]')).toBeNull();
    const other = new BroadcastChannel(schemaTabChannelName);
    other.postMessage({ type: 'schema-version', version: 3 });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="schema-reload-prompt"]')).not.toBeNull());
    other.close();
  });

  it('副本已由新版应用打开过：只留一条说明，写明只能浏览和推送，带「刷新页面」；另一条刷新提示不再重复（ADMIN-US-292 AC#8）', async () => {
    const { host, controller } = await entered('app-older');
    const other = new BroadcastChannel(schemaTabChannelName);
    other.postMessage({ type: 'schema-version', version: 3 });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="schema-reload-prompt"]')).not.toBeNull());
    other.close();
    controller.superseded = true;
    controller.changed();
    await settle();
    const notices = host.querySelectorAll<HTMLElement>('[data-testid="workbench-schema-notice"]');
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toContain('只能浏览和推送');
    expect(notices[0].querySelector('[data-testid="schema-reload"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="schema-reload-prompt"]')).toBeNull();
  });
});

describe('概览与搜索页（ADMIN-US-247）', () => {
  it('AC#10 /dashboard、/search 是工作台的页面：按地址挂上，换地址换页，卸载时一并卸载', async () => {
    overviewPages.disposed = 0;
    const page = setup(member, '/dashboard');
    await settle();
    expect(page.view()).toBe('dashboard');
    expect(page.host.dataset['section']).toBe('dashboard');
    page.route.go('/search');
    await settle();
    expect(page.view()).toBe('search');
    expect(page.route.navigate).not.toHaveBeenCalled();
    page.dispose();
    expect(overviewPages.disposed).toBe(1);
  });

  it('AC#6 本机副本优先打开（刷新页面）：团队页还在后台读、库也还没打开时，概览与搜索页先画出来，不留空白；库打开之前其余分区仍等团队页', async () => {
    const opening = (controller: FakeController) => {
      member(controller);
      controller.workspace = teamA;
      controller.snapshot = null;
      controller.teamDatabase.mockReturnValue(undefined);
    };
    const page = setup(opening, '/dashboard');
    await settle();
    expect(page.view()).toBe('dashboard');
    page.route.go('/search');
    await settle();
    expect(page.view()).toBe('search');
    // 分支页等的是团队页或库：库打开之前停在空白
    page.route.go('/branches');
    await settle();
    expect(page.view()).toBeUndefined();
  });

  it('AC#7 离线进入此设备载入过的工作台：概览与搜索照常打开，不显示「需要联网」', async () => {
    const page = setup(controller => {
      member(controller);
      controller.online = false;
      controller.rememberedWorkbench.mockReturnValue(teamA);
      controller.spaceLoadedOnDevice.mockReturnValue(true);
    }, '/search');
    await settle();
    expect(page.view()).toBe('search');
    expect(page.host.querySelector('[data-testid="space-online-required"]')).toBeNull();
  });
});
