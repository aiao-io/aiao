/**
 * 顶栏同步组（ADMIN-US-227，D-26 改写）：一份原生 DOM，三端各用一个薄宿主挂到 `headerEnd`、排在账号菜单之前。
 *
 * @remarks
 * 顶栏只有一个同步按钮。优先拉取，其次推送，空闲时「检查更新」读取远端状态（照 GitHub Desktop 的 Fetch origin，D-32）。状态与上次检查时间在底部状态栏。
 * 不可用的按钮经 `aria-describedby` 读出原因。每轮结束更新 `data-sync-round`，成功的检查与推送只更新状态，拉到新版本时显示摘要。
 * 推送态的按钮在任何页面上都弹出推送弹窗、不跳转（`push-dialog.ts`，2026-12-10 用户拍板）：弹窗里是「我的修改」页的提交视图，推送由弹窗里的按钮执行。
 * 当前分支分叉时（原因码 `diverged`，ADMIN-US-232），按钮旁给出前往「我的修改」页需要处理的入口 `sync-attention-link`；结果不确定的
 * 请求随 D-29 不停用按钮，也不给这个入口。
 * 恢复联网之后的联网提示 `sync-reconnect`（ADMIN-US-252）与结果提示在同一区域、排在它之后：不是一轮，不带轮次。
 * 更新分支的结果提示 `branch-update-result`（ADMIN-US-256）同样不是一轮：比上一轮的结果新，显示时遮住它。
 * 同步按钮与组内的入口常驻、随每次发布就地更新，不重建；提示的内容没变时也不重建：发布落在按下与松开之间时不吞掉这次点击。
 */
import { routerPath } from './base-path.js';
import { branchUpdateResult, type BranchUpdateResult, type UpdateProblem } from './branch-update.js';
import {
  adopt,
  button,
  element,
  faceOnly,
  keepChildren,
  replaceChanged,
  sameChildren,
  steadyButton,
  withUserContent,
  workbenchToasts
} from './elements.js';
import { timeElement, versionTitle } from './format.js';
import type { IconName } from './icons.js';
import { steadyPaint } from './press-hold.js';
import { updatesPath } from './pull-summary.js';
import { quotaContactNode } from './quota-refusal.js';
import { recordListSearch } from './record-filter.js';
import { workbenchPath } from './space-directory.js';
import type { SyncDisabledReason } from './sync-reasons.js';
import type {
  SyncAction,
  SyncLanding,
  SyncPullDetail,
  SyncRoundResult,
  SyncWorkbench,
  SyncWorkbenchState
} from './sync-workbench.js';
import { offerSyncCheck } from './test-points.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 外壳的移动端判定：三端宿主直接交 `workbenchShell.isMobile`（`ReadableStore<boolean>`）。 */
export interface MobileSignal {
  /** 当前是否为移动端 */
  readonly value: boolean;
  /** 订阅变化，返回取消订阅 */
  subscribe(listener: () => void): () => void;
}

/** 同步组读的内核成员；联网提示（ADMIN-US-252）只有内核本身给，替身可以不给。 */
export type SyncGroupSource = Pick<SyncWorkbench, 'state' | 'subscribe'> &
  Partial<Pick<SyncWorkbench, 'reconnect' | 'dismissReconnect' | 'priorHistory'>>;

/** 同步组用到的 toast 最小接口。 */
export interface SyncToast {
  success(message: string, options?: { readonly duration?: number }): string;
  error(message: string, options?: { readonly duration?: number }): string;
  dismiss(id?: string): void;
}

/** 挂载同步组的选项，约定同 `mountAccount`。 */
export interface SyncGroupOptions {
  /** 内核；三端宿主传 `defaultSyncWorkbench()` */
  readonly workbench: SyncGroupSource;
  /** 应用的翻译函数 */
  readonly translate?: Translate;
  /** 订阅应用的语言切换 */
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /** 外壳的移动端判定；不传则始终显示文字 */
  readonly mobile?: MobileSignal;
  /** 应用的路由导航（拉取结果的「查看本次更新」经它跳到实体页）；不给时不显示该入口 */
  readonly navigate?: (path: string) => void;
  /** 结果 toast；不给时由同步组自己挂一个 toast 区域。 */
  readonly toast?: SyncToast;
}

/** 同步按钮在各动作下的文字与图标。 */
const actionFaces: Readonly<Record<SyncAction, { readonly label: string; readonly icon: IconName }>> = {
  pull: { label: '拉取', icon: 'cloud-download' },
  push: { label: '推送', icon: 'cloud-upload' },
  check: { label: '检查更新', icon: 'refresh-cw' }
};

let groupSequence = 0;

/**
 * 同步按钮此刻的停用原因：推送看推送的，拉取与检查更新看拉取的。
 *
 * @param state - 内核快照
 * @returns 停用原因；可用时为 null
 */
export function syncActionReason(
  state: Pick<SyncWorkbenchState, 'action' | 'pushDisabledReason' | 'pullDisabledReason'>
) {
  return state.action === 'push' ? state.pushDisabledReason : state.pullDisabledReason;
}

/**
 * 同步按钮的可访问名称：按钮上看得见的文字（默认是动作名）加带单位的待推送与待拉取（紧凑形态下只剩图标与徽标，靠它读出）。
 * 名称以看得见的文字开头，后面先写这个动作自己的数：语音控制按看到的字就能点到（WCAG 2.5.3）。
 *
 * @param state - 内核快照
 * @param face - 按钮上看得见的文字（已翻译），例如推送框的「推送到 〈分支〉」；不给时按顶栏的同步按钮取：动作名，两个徽标都在或
 *   正在分批推送时连同徽标与批次
 * @returns 已翻译的名称
 */
export function syncActionName(
  state: Pick<SyncWorkbenchState, 'action' | 'pushable' | 'pullable'> &
    Partial<Pick<SyncWorkbenchState, 'uploadProgress'>>,
  face = shownText(state)
): string {
  return tx('{v0}：{v1}', { v0: face, v1: syncCounts(state) });
}

/**
 * 顶栏同步按钮上看得见的文字，次序同按钮：动作名、批次、↓M、↑N。只有一个徽标时只取动作名：后面带单位的说法先写的就是这个数，
 * 「拉取 1」已经连着；两个徽标都在时，两个数被单位隔开，要整段写出来。
 */
function shownText(state: Parameters<typeof syncActionName>[0]): string {
  const { action, pushable, pullable, uploadProgress } = state;
  const label = tx(actionFaces[action].label);
  if (!uploadProgress && !(pullable && pushable)) return label;
  const shown = [label];
  if (uploadProgress) shown.push(batchText(uploadProgress));
  if (pullable) shown.push(`↓${pullable}`);
  if (pushable) shown.push(`↑${pushable}`);
  return shown.join(' ');
}

/** 分批推送正在传第几批、共几批（ADMIN-US-229 AC#7）。 */
function batchText({ done, total }: NonNullable<SyncWorkbenchState['uploadProgress']>): string {
  return tx('第 {v0} 批，共 {v1} 批', { v0: Math.min(done + 1, total), v1: total });
}

/** 带单位的待推送与待拉取，此刻动作的那个数在前。 */
function syncCounts({ action, pushable, pullable }: Pick<SyncWorkbenchState, 'action' | 'pushable' | 'pullable'>) {
  if (pullable === null) return tx('待推送 {v0} 条记录，待拉取尚未检查', { v0: pushable });
  if (action === 'pull') return tx('待拉取 {v1} 个版本，待推送 {v0} 条记录', { v0: pushable, v1: pullable });
  return tx('待推送 {v0} 条记录，待拉取 {v1} 个版本', { v0: pushable, v1: pullable });
}

/** 同步失败或拉取带来新版本时显示结果；检查更新的结果走 toast。 */
export function showsSyncRoundResult(result: SyncRoundResult): boolean {
  return result.kind === 'failure' || (result.command === 'pull' && !!result.pull);
}

/** 成功的拉取结果提示保留的时长：几秒后自动收起，不再一直浮在同步组下方盖住页面内容（协作:1319）；失败的结果保留到关闭或下一轮。 */
const resultDismissMs = 7_000;

/**
 * 挂载顶栏同步组。
 *
 * @param host - 承载同步组的容器元素（外壳顶栏的扩展位）；卸载时清空
 * @param options - 内核、翻译、语言订阅与移动端判定
 * @returns 卸载函数
 */
export function mountSyncGroup(host: HTMLElement, options: SyncGroupOptions): () => void {
  useTranslation(options.translate);
  const { workbench, mobile } = options;
  const id = `sync-group-${++groupSequence}`;
  let dismissedRound = 0;
  let dismissedLanding: SyncLanding | null = null;
  let dismissedUpdate: BranchUpdateResult | null = null;
  let toastedCheckRound = 0;
  let disposed = false;
  /** 已为哪一轮的成功结果臂过自动收起计时器：同一轮只臂一次，重绘（内核随变化频繁通知）不重置收起时钟。 */
  let dismissArmedRound = 0;
  /** 已为哪一份落地提示臂过自动收起计时器：同一份只臂一次。 */
  let dismissArmedLanding: SyncLanding | null = null;
  /** 自动收起成功的拉取结果与落地提示用的计时器：卸载时清掉。 */
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const localToasts = options.toast ? null : workbenchToasts();
  const toast = options.toast ?? localToasts!.toast;
  if (localToasts) host.ownerDocument.body.append(localToasts.region);

  // 常驻的部件：只建一次、不离开文档，之后每次重绘就地更新（`adopt`）。内核随变化频繁发布，发布落在按下与松开之间时，换掉的按钮
  // 收不到这次点击（usage.spec.ts react-en：点拉取时另一个标签页的进入片段刚好发布，没有开始一轮）。
  // 外层容器：结果提示贴在同步组下方，放进一个参与布局的相对定位容器（宿主多是 `display: contents`，定位会落到整页，
  // 提示就跑到外壳之外、把页面撑高，底部状态栏随之离开窗口底边）
  const box = element('div', '', 'relative flex items-center');
  const group = element('div');
  const action = steadyButton(() => run());
  const reason = element('span');
  const attention = steadyButton(() => options.navigate?.(workbenchPath('my-changes')));
  // 窄屏（max-sm）改贴视口：同步组在顶栏中间时，向左展开的 w-80 会越出视口左缘
  const stack = element(
    'div',
    '',
    'absolute right-0 top-full z-40 mt-1 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-1 max-sm:fixed max-sm:inset-x-2 max-sm:top-[var(--admin-header-height)] max-sm:mt-0 max-sm:w-auto'
  );

  const render = () => {
    if (disposed) return;
    const state = workbench.state;
    const result = state.lastResult;
    if (!result || result.command !== 'check') toastedCheckRound = 0;
    if (!state.running && result?.command === 'check' && result.round > toastedCheckRound) {
      toastedCheckRound = result.round;
      const show = result.kind === 'failure' ? toast.error : toast.success;
      show(result.message, { duration: result.kind === 'failure' ? 5_000 : 3_000 });
    }
    const keepFocus = focusedTestId(host);
    adopt(group, groupFace(state), false);
    adopt(action, actionButton(state));
    const reasonFace = reasons(state);
    if (reasonFace) adopt(reason, reasonFace);
    const link = attentionLink(state);
    if (link) adopt(attention, link);
    keepChildren(group, [action, ...(reasonFace ? [reason] : []), ...(link ? [attention] : [])]);
    if (!sameChildren(host, [box])) host.replaceChildren(box);
    if (keepFocus) host.querySelector<HTMLElement>(`[data-testid="${keepFocus}"]`)?.focus();
    notices.follow();
  };
  /** 提示上次画出来时的现场：关闭按钮只收起用户看见的那几条，按着它时新到的提示照常显示。 */
  let noticed = workbench.state;
  /** 同步组下方的结果提示：内容没变时不重建；变了就整条换掉，其中的动作与关闭按钮正被按着时推迟到松开。 */
  const drawNotices = () => {
    if (disposed) return;
    const state = workbench.state;
    noticed = state;
    const nodes = [updateNotice(state) ?? landingNotice(state) ?? resultNotice(state), reconnectNotice(state)].filter(
      (node): node is HTMLElement => !!node
    );
    const keepFocus = focusedTestId(host);
    replaceChanged(stack, nodes);
    keepChildren(box, nodes.length ? [group, stack] : [group]);
    if (keepFocus) host.querySelector<HTMLElement>(`[data-testid="${keepFocus}"]`)?.focus();
  };
  const notices = steadyPaint(drawNotices, stack);

  /** 点同步按钮：再按原因表判一次，被拦下不调用命令。 */
  const run = () => {
    const state = workbench.state;
    if (syncActionReason(state)) return;
    if (state.action === 'push') {
      void state.push(() => host.querySelector<HTMLElement>('[data-testid="sync-action"]')?.focus());
      return;
    }
    void state[state.action]();
  };

  /**
   * 唯一的同步按钮此刻的样子：文字（紧凑形态下只有图标）、↓M 与 ↑N 徽标、进行中标记与停用原因。里面的图标、徽标与进度不接指针事件，
   * 按下与松开都落在按钮本身。
   */
  const actionButton = (state: SyncWorkbenchState): HTMLButtonElement => {
    const compact = !!mobile?.value;
    const face = actionFaces[state.action];
    const node = button(face.label, faceOnly, false, {
      tone: 'ghost',
      icon: face.icon,
      iconOnly: compact,
      className: '[&>.loading-xs]:hidden [&>*]:pointer-events-none'
    });
    node.dataset['testid'] = 'sync-action';
    node.dataset['action'] = state.action;
    node.setAttribute('aria-label', syncActionName(state));
    if (state.running) {
      node.setAttribute('aria-busy', 'true');
      const spinner = element('span', '', 'loading loading-spinner size-4');
      spinner.setAttribute('aria-hidden', 'true');
      node.firstElementChild?.replaceWith(spinner);
    }
    // 分批推送（ADMIN-US-229 AC#7）：正在传第几批、共几批
    if (state.uploadProgress) {
      const progress = element('span', batchText(state.uploadProgress), 'text-xs font-normal', true);
      progress.dataset['testid'] = 'sync-upload-progress';
      node.append(' ', progress);
    }
    if (state.pullable) node.append(countBadge('↓', state.pullable, 'sync-pullable-count'));
    if (state.pushable) node.append(countBadge('↑', state.pushable, 'sync-pushable-count'));
    const reason = syncActionReason(state);
    if (reason) {
      node.setAttribute('aria-disabled', 'true');
      node.setAttribute('aria-describedby', `${id}-reason`);
      node.classList.add('btn-disabled', 'pointer-events-auto');
      node.title = reasonText(reason);
    }
    return node;
  };

  /**
   * 停用原因指向需要处理时（此分支已分叉，ADMIN-US-232）：前往「我的修改」页需要处理的入口此刻的样子。没有导航时不给。
   */
  const attentionLink = (state: SyncWorkbenchState): HTMLButtonElement | undefined => {
    const code = syncActionReason(state)?.code;
    if (!options.navigate || code !== 'diverged') return undefined;
    const node = button('前往需要处理', faceOnly, false, {
      tone: 'ghost',
      size: 'xs',
      icon: 'triangle-alert',
      className: '[&>*]:pointer-events-none'
    });
    node.dataset['testid'] = 'sync-attention-link';
    node.dataset['code'] = code;
    return node;
  };

  /** 原因文本此刻的样子：读屏经 `aria-describedby` 读出，视觉上隐藏。 */
  const reasons = (state: SyncWorkbenchState): HTMLElement | undefined => {
    const reason = syncActionReason(state);
    if (!reason) return undefined;
    const node = element('span', reasonText(reason), 'sr-only', true);
    node.id = `${id}-reason`;
    return node;
  };

  /** 本轮的结果提示：保留到下一轮开始或被关闭。 */
  const resultNotice = (state: SyncWorkbenchState): HTMLElement | undefined => {
    const result = state.lastResult;
    if (!result || state.running || result.round <= dismissedRound) return undefined;
    if (!showsSyncRoundResult(result)) return undefined;
    const node = floatingNotice(result.kind, [element('p', result.message, '', true)], () => {
      dismissedRound = result.round;
      notices.now();
    });
    if (result.pull) node.firstElementChild!.append(...pullDetail(result.pull, options.navigate));
    // 超过配额或本人份额被拒（ADMIN-US-248 AC#5、AC#7）：按角色给出的联系对象
    if (result.quota) node.firstElementChild!.append(quotaContactNode(result.quota.contact));
    node.dataset['testid'] = 'sync-result';
    node.dataset['source'] = `sync-round-${result.round}`;
    node.dataset['kind'] = result.kind;
    if (result.branchHead) node.dataset['branchHead'] = result.branchHead;
    if (result.mainHead) node.dataset['mainHead'] = result.mainHead;
    if (result.kind === 'success' && dismissArmedRound !== result.round) {
      dismissArmedRound = result.round;
      timers.add(
        setTimeout(() => {
          dismissedRound = Math.max(dismissedRound, result.round);
          notices.follow();
        }, resultDismissMs)
      );
    }
    return node;
  };

  /**
   * 合并之后的本机落地提示（ADMIN-US-235）：不是一轮，不带轮次；比上一轮的结果新，显示时遮住它，关闭时一并收起。保留到下一轮开始
   * （内核清掉）或被关闭。
   */
  const landingNotice = (state: SyncWorkbenchState): HTMLElement | undefined => {
    const landing = state.landing;
    if (!landing || landing === dismissedLanding) return undefined;
    const body = [element('p', landing.message, '', true), ...pullDetail(landing.pull, options.navigate)];
    // 内容没变的提示不重建，建它时的快照可能已旧：关闭时读上次画出来的现场
    const node = floatingNotice('success', body, () => {
      dismissedLanding = noticed.landing;
      dismissedRound = noticed.round;
      notices.now();
    });
    node.dataset['testid'] = 'merge-landing-result';
    node.dataset['mainHead'] = landing.mainHead;
    if (dismissArmedLanding !== landing) {
      dismissArmedLanding = landing;
      timers.add(
        setTimeout(() => {
          dismissedLanding = landing;
          dismissedRound = state.round;
          notices.follow();
        }, resultDismissMs)
      );
    }
    return node;
  };

  /**
   * 更新分支的结果提示（ADMIN-US-256）：不是一轮，不带轮次；比上一轮的结果与落地提示新，显示时遮住它们，关闭时一并收起。完成时以 status、
   * 被定向检查拦下时以 alert 读出；被拒的每一项可经导航跳到那条记录所在实体页的记录清单（不给导航时没有这个按钮）。保留到下一轮开始
   * （内核清掉）或被关闭。已推送的分支更新完成时有「更新前的历史」（ADMIN-US-256 步骤三，AC#3），经内核打开原分支的只读历史；内核不给
   * 打开动作（替身）时没有这个按钮。
   */
  const updateNotice = (state: SyncWorkbenchState): HTMLElement | undefined => {
    const result = state.branchUpdate;
    if (!result || result === dismissedUpdate) return undefined;
    const navigate = options.navigate;
    const gotoRecord = navigate && ((problem: UpdateProblem) => goToRecord(problem, navigate));
    const priorHistory = options.workbench.priorHistory?.bind(options.workbench);
    // 内容没变的提示不重建，建它时的快照可能已旧：关闭时读上次画出来的现场
    return floatingNotice(
      result.outcome === 'done' ? 'success' : 'failure',
      [branchUpdateResult(result, { gotoRecord, priorHistory })],
      () => {
        dismissedUpdate = noticed.branchUpdate;
        dismissedLanding = noticed.landing;
        dismissedRound = noticed.round;
        notices.now();
      }
    );
  };

  /**
   * 联网提示（ADMIN-US-252）：写明当前分支待推送的项数，有待拉取的版本时再写一句；动作「拉取」（有待拉取的版本时）排在「推送」之前，
   * 推送打开推送弹窗（交给内核的推送）、不替用户执行。动作按各自的停用原因保留、可聚焦并读出原因。一轮进行中不显示；关闭按工作台记下。
   */
  const reconnectNotice = (state: SyncWorkbenchState): HTMLElement | undefined => {
    const notice = workbench.reconnect;
    if (!notice || state.running) return undefined;
    const lines = [
      element('p', '已恢复联网，修改没有自动推送', 'font-medium'),
      withUserContent('当前分支「{v0}」有 {v1} 项修改待推送', { v0: notice.branch, v1: notice.pushable }, 'v0', 'block')
    ];
    if (notice.pullable)
      lines.push(
        element(
          'p',
          tx(notice.local ? '主干有 {v0} 个新版本待拉取' : '有 {v0} 个新版本待拉取', { v0: notice.pullable }),
          '',
          true
        )
      );
    const actions = element('div', '', 'flex flex-wrap gap-1');
    if (notice.pullable) actions.append(noticeAction('拉取', 'sync-reconnect-pull', state.pullDisabledReason, 'pull'));
    actions.append(noticeAction('推送', 'sync-reconnect-push', state.pushDisabledReason, 'push'));
    const node = floatingNotice('info', [...lines, actions], () => workbench.dismissReconnect?.());
    node.dataset['testid'] = 'sync-reconnect';
    node.dataset['pushable'] = String(notice.pushable);
    node.dataset['pullable'] = String(notice.pullable);
    (node.lastElementChild as HTMLElement).dataset['testid'] = 'sync-reconnect-dismiss';
    return node;
  };

  /** 联网提示上的一个动作：停用时保留、可聚焦并读出原因，点击时再按原因判一次。 */
  const noticeAction = (
    label: string,
    testid: string,
    reason: SyncDisabledReason | null,
    command: 'pull' | 'push'
  ): HTMLButtonElement => {
    const node = button(
      label,
      () => {
        const current = workbench.state;
        const blocked = command === 'push' ? current.pushDisabledReason : current.pullDisabledReason;
        if (!blocked) void current[command]();
      },
      false,
      { tone: command === 'push' ? 'primary' : 'default', size: 'xs' }
    );
    node.dataset['testid'] = testid;
    if (!reason) return node;
    node.setAttribute('aria-disabled', 'true');
    node.setAttribute('aria-description', reasonText(reason));
    node.title = reasonText(reason);
    node.classList.add('btn-disabled', 'pointer-events-auto');
    return node;
  };

  const detachSyncCheck = offerSyncCheck(async () => {
    const state = workbench.state;
    if (state.pullDisabledReason) return false;
    await state.check();
    return true;
  });
  const unsubscribe = workbench.subscribe(render);
  const unsubscribeMobile = mobile?.subscribe(render);
  const unsubscribeLanguage = options.subscribeLanguage?.(render);
  render();
  return () => {
    disposed = true;
    notices.dispose();
    detachSyncCheck();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    localToasts?.toast.dismiss();
    localToasts?.region.remove();
    unsubscribe();
    unsubscribeMobile?.();
    unsubscribeLanguage?.();
    host.replaceChildren();
  };
}

/** 同步组容器此刻的样子（子元素由挂载处按槽位放）：标识、读屏名称、轮次与上一轮的成败。 */
function groupFace(state: SyncWorkbenchState): HTMLElement {
  const face = element('div', '', 'relative flex items-center gap-1.5');
  face.dataset['testid'] = 'workbench-sync-group';
  face.setAttribute('role', 'group');
  face.setAttribute('aria-label', tx('推送与拉取'));
  face.dataset['syncRound'] = String(state.round);
  if (!state.running && state.lastResult) {
    face.dataset['kind'] = state.lastResult.kind;
    if (state.lastResult.branchHead) face.dataset['branchHead'] = state.lastResult.branchHead;
  }
  return face;
}

/** 浮动提示的语气到样式：成功、失败与说明（联网提示）。 */
const noticeTones = { success: 'alert-success', failure: 'alert-error', info: 'alert-info' } as const;

/**
 * 浮在同步组下方的结果提示（不占顶栏一行的宽度：结果文字可能很长，放进顶栏的弹性行会把其他部件挤出视口）：正文在第一个子元素里，
 * 末尾是关闭按钮。
 */
function floatingNotice(
  tone: 'success' | 'failure' | 'info',
  body: readonly HTMLElement[],
  close: () => void
): HTMLElement {
  const node = element(
    'div',
    '',
    `alert alert-soft text-base-content flex w-full items-start gap-2 text-sm shadow-lg ${noticeTones[tone]}`
  );
  node.setAttribute('role', tone === 'failure' ? 'alert' : 'status');
  const content = element('div', '', 'min-w-0 flex-1 space-y-1');
  content.append(...body);
  node.append(content, button('关闭', close, false, { tone: 'ghost', size: 'xs', icon: 'x', iconOnly: true }));
  return node;
}

/** 跳到更新分支被拒的那条记录（ADMIN-US-256 AC#6）：落到那条记录所在的实体页、只列出它的记录清单。 */
function goToRecord(problem: UpdateProblem, navigate: (path: string) => void): void {
  navigate(
    `${workbenchPath(`entities/${problem.namespace}/${problem.entity}`)}${recordListSearch([problem.recordId])}`
  );
}

/** 计数徽标：方向箭头只作视觉提示（可访问名称里已有带单位的说法），数字带标识。 */
function countBadge(arrow: string, value: number, testid: string): HTMLElement {
  const badge = element('span', '', 'badge badge-primary badge-sm gap-0.5');
  badge.append(element('span', arrow, '', true));
  const count = element('span', String(value), '', true);
  count.dataset['testid'] = testid;
  badge.append(count);
  badge.setAttribute('aria-hidden', 'true');
  return badge;
}

/** 重绘前有焦点的部件，重绘后把焦点还给同名的新元素（键盘操作不因重绘丢焦点）。 */
function focusedTestId(host: HTMLElement): string | undefined {
  const active = host.ownerDocument.activeElement;
  return active instanceof HTMLElement && host.contains(active) ? active.dataset['testid'] : undefined;
}

/** 原因与下一步连成一句（中文用句号，英文由词条给出）。 */
function reasonText(reason: SyncDisabledReason): string {
  return tx('{v0}。{v1}', { v0: reason.reason, v1: reason.next });
}

/**
 * 拉取结果的摘要（ADMIN-US-230）：记录增删改条数、逐个主干版本（「合并：〈标题〉」、合并人与时间），超过上限时写明其余数量，
 * 以及「查看本次更新」。
 */
function pullDetail(pull: SyncPullDetail, navigate: ((path: string) => void) | undefined): HTMLElement[] {
  const counts = element(
    'p',
    tx('新增 {v0} 条、修改 {v1} 条、删除 {v2} 条记录', { v0: pull.added, v1: pull.modified, v2: pull.removed }),
    '',
    true
  );
  const list = element('ul', '', 'max-h-48 space-y-1 overflow-y-auto');
  for (const version of pull.versions) {
    const item = element('li', '', 'text-xs');
    item.dataset['testid'] = 'pull-version';
    item.dataset['versionId'] = version.id;
    if (version.authorId) item.dataset['authorId'] = version.authorId;
    if (version.parentId) item.dataset['parentId'] = version.parentId;
    const title = versionTitle(version.label);
    title.className = 'block font-medium';
    const meta = element('span', tx('{v0}：{v1}', { v0: version.label.role, v1: version.label.person }), '', true);
    item.append(title, meta, element('span', ' · ', '', true), timeElement(version.createdAt));
    list.append(item);
  }
  const parts: HTMLElement[] = [counts, list];
  if (pull.more) parts.push(element('p', tx('还有 {v0} 个版本，可在历史里查看', { v0: pull.more }), 'text-xs', true));
  if (navigate && pull.updated.size) {
    // 点的时候再读地址：提示打开期间用户可能已换到别的实体页
    const go = () => {
      const path = updatesPath(routerPath(document.location.pathname), pull.updated);
      if (path) navigate(path);
    };
    const show = button('查看本次更新', go, false, { tone: 'ghost', size: 'xs' });
    show.dataset['testid'] = 'pull-show-updates';
    parts.push(show);
  }
  return parts;
}
