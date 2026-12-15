/**
 * 同步部件的宿主槽位（ADMIN-US-227、ADMIN-US-249 候选阶段 D），在轻量入口里：只订阅外壳的位置信号，在工作台且首次载入已完成时才
 * 动态导入协作包主入口、挂上部件；位置变回本机数据或变为载入中时卸载。三端的薄宿主都调它，内核、芯片与同步组的代码因此不进首屏。
 *
 * @remarks
 * 外壳槽位（D-26）：
 * - {@link mountSyncSlot}：顶栏的同步部件（`sync`），挂同步组（检查更新、拉取、推送）；
 * - {@link mountPresenceSlot}：顶栏的在线成员部件（`presence`），挂叠放的头像与「N 人在线」；
 * - {@link mountNotificationsSlot}：顶栏的通知部件（`bell`），挂通知铃铛（ADMIN-US-265）；
 * - {@link mountBranchSlot}：底部状态栏左侧扩展位，挂分支芯片（ADMIN-US-249）；
 * - {@link mountStatusSlot}：底部状态栏右侧扩展位，挂数据库连接点与状态标识，上次检查时间在状态标识的悬停提示里。
 *
 * 顶栏的三个部件在偏好「顶栏部件」列表里与平台部件一起排序、都不可隐藏（2026-12-10 拍板），位置由外壳的部件顺序决定，
 * 不再有各自的显隐开关。
 */
import { pageStatusSlot } from './page-slot.js';
import { shellLocation, showsSyncGroup, type ShellLocationSignal } from './shell-location.js';
import type { MobileSignal } from './sync-group.js';
import type { Translate } from './translate.js';

/** 动态导入后用到的主入口成员。 */
export interface SyncSlotModule {
  mountSyncGroup: typeof import('./sync-group.js').mountSyncGroup;
  mountPresence: typeof import('./presence-menu.js').mountPresence;
  mountBranchChip: typeof import('./branch-chip.js').mountBranchChip;
  mountSyncStatus: typeof import('./sync-status.js').mountSyncStatus;
  mountNotifications: typeof import('./notification-bell.js').mountNotifications;
  defaultSyncWorkbench: typeof import('./sync-workbench.js').defaultSyncWorkbench;
}

/** 挂载槽位的选项。 */
export interface SyncSlotOptions {
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /** 外壳的移动端判定（`workbenchShell.isMobile`）；移动端同步组只显示图标与徽标，在线入口只写人数 */
  readonly mobile?: MobileSignal;
  /** 应用的路由导航（拉取结果的「查看本次更新」、分支菜单里的主动作）；不给时不显示这些入口 */
  readonly navigate?: (path: string) => void;
  /** 位置信号；缺省全应用共用的那一个 */
  readonly signal?: ShellLocationSignal;
  /** 导入主入口；缺省 `import('../index.js')`（单测替身） */
  readonly load?: () => Promise<SyncSlotModule>;
}

/** 在导入回来的主入口上挂一个部件，返回它的卸载函数。 */
type MountPart = (module: SyncSlotModule, host: HTMLElement, options: SyncSlotOptions) => () => void;

/**
 * 挂载顶栏的同步组（检查更新、拉取、推送）：只在工作台的页面上、首次载入完成之后挂上，本机数据的页面上没有同步组。
 *
 * @param host - 容器元素（外壳顶栏部件 `sync` 的位置）
 * @param options - 翻译、语言订阅、移动端判定与导航
 * @returns 卸载函数
 */
export function mountSyncSlot(host: HTMLElement, options: SyncSlotOptions = {}): () => void {
  return lazySlot(host, options, (module, target, { translate, subscribeLanguage, mobile, navigate }) =>
    module.mountSyncGroup(target, {
      workbench: module.defaultSyncWorkbench(),
      translate,
      subscribeLanguage,
      mobile,
      navigate
    })
  );
}

/**
 * 挂载顶栏的在线成员（ADMIN-US-265 AC#5）：叠放的头像与「N 人在线」，展开后列出在线成员与各自的位置。只在工作台的页面上、首次
 * 载入完成之后挂上。
 *
 * @param host - 容器元素（外壳顶栏部件 `presence` 的位置）
 * @param options - 翻译、语言订阅与移动端判定（移动端只写人数）
 * @returns 卸载函数
 */
export function mountPresenceSlot(host: HTMLElement, options: SyncSlotOptions = {}): () => void {
  return lazySlot(host, options, (module, target, { translate, subscribeLanguage, mobile }) =>
    module.mountPresence(target, {
      controller: module.defaultSyncWorkbench().controller(),
      translate,
      subscribeLanguage,
      mobile
    })
  );
}

/**
 * 挂载底部状态栏左侧的分支芯片槽位（ADMIN-US-249 候选阶段 D）。
 *
 * @param host - 容器元素（外壳状态栏左侧扩展位）
 * @param options - 翻译、语言订阅与导航（分支菜单里的主动作打开变更请求页，ADMIN-US-262）
 * @returns 卸载函数
 */
export function mountBranchSlot(host: HTMLElement, options: SyncSlotOptions = {}): () => void {
  return lazySlot(host, options, (module, target, { translate, subscribeLanguage, navigate }) =>
    module.mountBranchChip(target, { workbench: module.defaultSyncWorkbench(), translate, subscribeLanguage, navigate })
  );
}

/**
 * 挂载底部状态栏右侧的状态槽位：数据库连接点排在状态标识之前，两者并排（2026-12-10 拍板，D-26 修订：连接点从左侧移来，与在线状态
 * 放在一起）；上次检查时间不再常驻，悬停状态标识时才显示（ADMIN-US-227，随分支芯片同批改挂）。连接点只依赖位置信号，在轻量入口里
 * 渲染：首次载入期间同步部件还没挂上时它已经在。
 *
 * @param host - 容器元素（外壳状态栏右侧扩展位）
 * @param options - 翻译与语言订阅
 * @returns 卸载函数
 */
export function mountStatusSlot(host: HTMLElement, options: SyncSlotOptions = {}): () => void {
  const signal = options.signal ?? shellLocation;
  const page = document.createElement('span');
  page.className = 'contents';
  const detachPage = pageStatusSlot.attach(page);
  const status = document.createElement('span');
  status.className = 'contents';
  const dot = document.createElement('span');
  dot.dataset['testid'] = 'database-connection-status';
  dot.setAttribute('role', 'img');
  const render = () => {
    const location = signal.value;
    if (location.kind === 'local') {
      host.replaceChildren();
      return;
    }
    const { databaseConnected } = location;
    // 右侧扩展位放不下时会收缩：连接点保持原大小，不被压扁
    dot.className =
      databaseConnected ? 'status status-sm status-success shrink-0' : 'status status-sm status-error shrink-0';
    const label = databaseConnected ? '数据库已连接' : '数据库未连接';
    dot.title = options.translate?.(`collaboration.${label}`, {}) ?? label;
    dot.setAttribute('aria-label', dot.title);
    if (!host.contains(dot)) host.replaceChildren(dot, status, page);
  };
  const unsubscribe = signal.subscribe(render);
  const unsubscribeLanguage = options.subscribeLanguage?.(render);
  const disposeStatus = lazySlot(status, options, (module, target, { translate, subscribeLanguage }) =>
    module.mountSyncStatus(target, { workbench: module.defaultSyncWorkbench(), translate, subscribeLanguage })
  );
  render();
  return () => {
    unsubscribe();
    unsubscribeLanguage?.();
    detachPage();
    disposeStatus();
    host.replaceChildren();
  };
}

/**
 * 挂载顶栏的通知铃铛槽位（ADMIN-US-265）：只在工作台的页面上、首次载入完成之后挂上，本机数据的页面上没有铃铛。
 *
 * @param host - 容器元素（外壳顶栏部件 `bell` 的位置）
 * @param options - 翻译、语言订阅与导航（点开通知到达去向）
 * @returns 卸载函数
 */
export function mountNotificationsSlot(host: HTMLElement, options: SyncSlotOptions = {}): () => void {
  return lazySlot(host, options, (module, target, { translate, subscribeLanguage, navigate }) => {
    const workbench = module.defaultSyncWorkbench();
    return module.mountNotifications(target, {
      workbench: {
        controller: () => workbench.controller(),
        subscribe: listener => workbench.subscribe(listener)
      },
      translate,
      subscribeLanguage,
      navigate
    });
  });
}

/**
 * 按位置信号懒挂一个部件：在工作台且首次载入已完成时导入主入口并挂上，变回本机数据或载入中时卸载；导入回来时位置已变就不挂。
 */
function lazySlot(host: HTMLElement, options: SyncSlotOptions, mountPart: MountPart): () => void {
  const signal = options.signal ?? shellLocation;
  const load = options.load ?? (() => import('../index.js'));
  let unmount: (() => void) | undefined;
  let attempt = 0;
  let disposed = false;
  const update = () => {
    if (!showsSyncGroup(signal.value)) {
      attempt++;
      unmount?.();
      unmount = undefined;
      return;
    }
    if (unmount) return;
    const current = ++attempt;
    void load().then(module => {
      if (disposed || current !== attempt || unmount || !showsSyncGroup(signal.value)) return;
      // 部件放在一个不参与布局的容器里，卸载时连同容器一起清掉
      const part = document.createElement('div');
      part.className = 'contents';
      host.replaceChildren(part);
      const unmountPart = mountPart(module, part, options);
      unmount = () => {
        unmountPart();
        host.replaceChildren();
      };
    });
  };
  const unsubscribe = signal.subscribe(update);
  update();
  return () => {
    disposed = true;
    unsubscribe();
    unmount?.();
    unmount = undefined;
  };
}
