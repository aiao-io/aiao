/**
 * 底部状态栏右侧的同步状态（ADMIN-US-227，D-26 随分支芯片同批改挂状态栏）：状态标识 `sync-status`、会话过期时的「重新登录」
 * `sync-relogin`（ADMIN-US-232）与上次检查时间 `sync-checked-at`，三者在容器 `sync-status-group` 里。一份原生 DOM，由
 * `mountStatusSlot()` 懒挂到外壳状态栏的右侧扩展位，数据库连接点排在它之前。
 *
 * @remarks
 * 状态标识只表达连接与会话（ADMIN-US-232 的优先级表）：会话已过期 → 离线 → 同步中 → 在线，同时成立时取第一项作为文字，其余事实写进
 * 读屏描述（`aria-describedby`），不替换文字；需要处理数不进文字（它在侧栏「我的修改」入口上）。`role="status"` 读屏可读。
 * 上次检查时间是 ↓N 最近一次从服务端取得的时间（ADMIN-US-230），还没检查过时不显示。它不常驻（2026-12-10 拍板）：悬停容器时才以
 * 悬停提示（`title`）显示，且在指针移入的那一刻按当时的时间重算「多久以前」（内核没有定时重绘，不重算会一直停在「现在」）；
 * `sync-checked-at` 仍是一段读屏可读的文字（`sr-only`，不占状态栏的位置），`data-checked-at` 是同一时刻的 ISO 时间戳。悬停提示放在
 * 容器上，不放在 `role="status"` 的标识上（`title` 会成为它的可访问名称）。
 */
import { activityView } from './activity-view.js';
import { button, element, modal, replaceChanged } from './elements.js';
import { relativeTime } from './format.js';
import { staleText } from './stale-reminder.js';
import type { SyncWorkbench, SyncWorkbenchState } from './sync-workbench.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 挂载同步状态的选项。 */
export interface SyncStatusOptions {
  /** 内核；槽位传 `defaultSyncWorkbench()` */
  readonly workbench: Pick<SyncWorkbench, 'state' | 'subscribe' | 'relogin'> &
    Partial<Pick<SyncWorkbench, 'stale' | 'activity'>>;
  /** 应用的翻译函数 */
  readonly translate?: Translate;
  /** 订阅应用的语言切换 */
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/** 状态标识读到的快照成员。 */
type StatusState = Pick<SyncWorkbenchState, 'running' | 'session' | 'online'>;

/**
 * 状态标识的文字（未翻译的中文原文），按优先级表取第一项。
 *
 * @param state - 内核快照
 * @returns 会话已过期、离线、同步中或在线
 */
export function syncStatusText(state: StatusState): string {
  if (state.session === 'expired') return '会话已过期';
  if (!state.online) return '离线';
  if (state.running) return '同步中';
  return '在线';
}

/**
 * 读屏描述（未翻译的中文原文）：同时成立、没写进文字的事实。会话已过期且离线时写明重新登录需要先联网；同步中写明是推送、拉取还是
 * 检查更新。
 *
 * @param state - 内核快照
 * @returns 描述的各句；没有时为空
 */
export function syncStatusFacts(state: StatusState): string[] {
  const facts: string[] = [];
  if (state.session === 'expired' && !state.online) facts.push('当前离线，重新登录需要先联网');
  if (state.running === 'push') facts.push('正在推送');
  if (state.running === 'pull') facts.push('正在拉取');
  if (state.running === 'check') facts.push('正在检查更新');
  return facts;
}

let statusSequence = 0;

/**
 * 挂载状态栏里的同步状态。
 *
 * @param host - 容器元素（状态栏右侧扩展位）；卸载时清空
 * @param options - 内核、翻译与语言订阅
 * @returns 卸载函数
 */
export function mountSyncStatus(host: HTMLElement, options: SyncStatusOptions): () => void {
  useTranslation(options.translate);
  const { workbench } = options;
  const id = `sync-status-${++statusSequence}`;
  const render = () => {
    const state = workbench.state;
    const keepFocus = host.contains(host.ownerDocument.activeElement) ? host.ownerDocument.activeElement : null;
    const box = element('div', '', 'flex min-w-0 items-center gap-2');
    box.dataset['testid'] = 'sync-status-group';
    const status = element('span', syncStatusText(state), 'badge badge-ghost badge-sm whitespace-nowrap');
    status.dataset['testid'] = 'sync-status';
    status.dataset['status'] = syncStatusText(state);
    status.setAttribute('role', 'status');
    box.append(status);
    const facts = syncStatusFacts(state).map(fact => tx(fact));
    // 长期未推送提醒（ADMIN-US-234 AC#8）只写进读屏描述，不替换状态文字
    const stale = workbench.stale;
    if (stale) facts.push(staleText(stale));
    if (facts.length) {
      const described = element('span', facts.join(tx('；')), 'sr-only', true);
      described.id = `${id}-facts`;
      described.dataset['testid'] = 'sync-status-description';
      status.setAttribute('aria-describedby', described.id);
      box.append(described);
    }
    if (state.session === 'expired') box.append(...relogin(state));
    if (state.checkedAt !== null) {
      const checkedAt = state.checkedAt;
      const hint = () => tx('上次检查：{v0}', { v0: relativeTime(checkedAt) });
      // 上次检查时间不常驻：悬停状态标识时才显示（悬停提示）。没有定时重绘，悬停的那一刻按当时的时间重算「多久以前」；读屏文字与时间戳
      // 属性仍在，只是不占状态栏的位置
      box.title = hint();
      box.addEventListener('pointerenter', () => {
        box.title = hint();
      });
      const checked = element('span', hint(), 'sr-only', true);
      checked.dataset['testid'] = 'sync-checked-at';
      checked.dataset['checkedAt'] = new Date(checkedAt).toISOString();
      box.append(checked);
    }
    if (workbench.activity) box.append(activityButton());
    replaceChanged(host, [box]);
    if (keepFocus instanceof HTMLElement && keepFocus.dataset['testid'] === 'sync-relogin')
      host.querySelector<HTMLElement>('[data-testid="sync-relogin"]')?.focus();
  };
  /**
   * 会话过期时的「重新登录」：保留、可聚焦；离线时 `aria-disabled` 并读出需要先联网，点击不执行；联网后点它带着当前地址进入登录页
   * （联网后会话层自行续期成功时状态回到在线，不需要点它）。
   */
  const relogin = (state: SyncWorkbenchState): HTMLElement[] => {
    const node = button(
      '重新登录',
      () => {
        if (workbench.state.online) workbench.relogin();
      },
      false,
      { tone: 'ghost', size: 'xs', icon: 'log-in' }
    );
    node.dataset['testid'] = 'sync-relogin';
    if (state.online) return [node];
    const reason = element('span', '需要先联网才能重新登录', 'sr-only');
    reason.id = `${id}-relogin-reason`;
    node.setAttribute('aria-disabled', 'true');
    node.setAttribute('aria-describedby', reason.id);
    node.classList.add('btn-disabled', 'pointer-events-auto');
    node.title = tx('需要先联网才能重新登录');
    return [node, reason];
  };
  /** 「推拉记录」：打开只读对话框，列出本机最近 20 轮推送、拉取与检查更新；每次点开按当时的记录重读。 */
  const activityButton = (): HTMLElement => {
    const node = button('推拉记录', () => openActivity(node), false, { tone: 'ghost', size: 'xs', icon: 'history' });
    node.dataset['testid'] = 'sync-activity-open';
    node.setAttribute('aria-haspopup', 'dialog');
    return node;
  };
  const openActivity = (opener: HTMLElement): void => {
    const { dialog, box } = modal(tx('推拉记录'), {
      icon: 'history',
      description: tx('本机最近 20 轮推送、拉取与检查更新，最新的在前')
    });
    dialog.dataset['testid'] = 'sync-activity-dialog';
    box.append(activityView(workbench.activity?.() ?? []));
    dialog.addEventListener('close', () => host.ownerDocument.contains(opener) && opener.focus());
    dialog.showModal();
  };
  const unsubscribe = workbench.subscribe(render);
  const unsubscribeLanguage = options.subscribeLanguage?.(render);
  render();
  return () => {
    unsubscribe();
    unsubscribeLanguage?.();
    host.replaceChildren();
  };
}
