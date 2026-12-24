/**
 * 「此设备上的数据」（ADMIN-US-234 AC#5～AC#7、AC#10）：列出当前账号在此设备上的工作台副本，可移除工作台副本，可全部移除并退出。对话框代码按需加载（账号菜单点入口时才导入），不进首屏。
 *
 * @remarks
 * 数据是一张行表：每行有类型（`workbench` 工作台副本）、状态与动作；后续故事登记新的行或动作，不改对话框结构。本机工作台库已下线
 * （ADMIN-US-267）：本机数据那一行（`local`）删去，旧库不打开、不列、不删（D-11 第 4 条）。D-29 之后没有「从备份恢复…」：ADMIN-US-268 只在移除确认里补写云端重建的范围。行只读本机记录，不打开团队库；别的账号的数据不读、不列、
 * 不删。
 *
 * 工作台副本那一行的占用读平台的按库占用（根 US-242，不打开团队库）。
 *
 * 移除工作台副本的顺序固定：经账号通道询问各标签页（任一有未保存的输入即拦下并指出页面）→ 确认框写明将永久丢失的项数与开着工作台的
 * 标签页个数 → 让开着工作台的标签页（含本页）关库、停在说明页 → 平台的按身份移除（根 US-042）→ 成功之后才清本机记录与协作包自有存储。删库
 * 失败时什么都不清，通知离开过的标签页回到工作台，那一行标为失败并写明原因与下一步，可重试（AC#6）。
 *
 * 全部移除并退出（AC#7）逐项进行：工作台副本 → 该账号的本机记录 → 退出账号；任何一步失败即停，已移除的不恢复，逐项显示结果，从
 * 失败的那一项重试，账号不退出。此设备上的旧本机库（按账号派生的与此前版本的设备共用库）按 D-11 第 4 条不打开、不删除，确认框不提它们。
 */
import type { AiaoRxIdentity } from '@aiao/rx';
import { demand } from '../model.js';

import { askTabs, keepTabs, leaveTabs, pageId, type AccountChannel, type TabAnswer } from './account-channel.js';
import type { AttentionStorage } from './attention.js';
import {
  clearWorkbenchStorage,
  dropWorkbenchCopy,
  workbenchCopy,
  workbenchCopyUsage,
  type WorkbenchCopy
} from './device-copy.js';
import { alert, button, element, modal, modalActions } from './elements.js';
import { dateTime } from './format.js';
import { clearOrderCopy, orderCopies, type OrderCopy } from './order-copy.js';
import type { OrderDatabaseFactory } from './order-database.js';
import { whenSpaceClosed, type SpaceLocks } from './space-lock.js';
import { persistenceNote, persistenceOf } from './storage-persistence.js';
import { TaskLedger, type LedgerStorage, type SpaceScope } from './task-ledger.js';
import type { TeamDatabaseFactory } from './team-database.js';
import { tx } from './translate.js';
import { unpushedExportButton } from './unpushed-exporter.js';

/** 打开「此设备上的数据」所需的一切（账号菜单组装，单测换替身）。 */
export interface DeviceDataOptions {
  /** 当前账号 */
  readonly userId: string;
  /** 当前账号的本机库身份（与打开团队库时同一份） */
  readonly identity: () => AiaoRxIdentity;
  /** 本机记录所在的存储（浏览器里是 `localStorage`） */
  readonly storage: LedgerStorage & AttentionStorage;
  /** 会话存储（浏览器里是 `sessionStorage`）：全部移除时清表单草稿与「先去推送」的去向 */
  readonly session: Pick<Storage, 'key' | 'length' | 'removeItem'>;
  /** 应用的团队库工厂（按需加载）：移除工作台副本用它建未连接的实例删库；不给时工作台副本那一行不能移除 */
  readonly teamDatabase?: () => Promise<TeamDatabaseFactory>;
  /**
   * 应用的订单库工厂（按需加载，ADMIN-US-284 AC#12）：移除工作台副本时用它建未连接的实例、一起删掉这个工作台的订单库。不给时订单库那一行
   * 照常列出，移除工作台副本时不动订单库
   */
  readonly orderDatabase?: () => Promise<OrderDatabaseFactory>;
  /** 按账号派生的标签页通道；运行时没有时不询问 */
  readonly channel: () => AccountChannel | undefined;
  /** 是否在线 */
  readonly online: () => boolean;
  /** 退出前运行未保存输入检查，必须在删库之前执行。 */
  readonly assertCanLogout: () => void;
  /** 退出账号（全部移除的最后一步；此前已逐项确认，不再弹退出确认） */
  readonly logout: () => Promise<void>;
  /** 等标签页确认离开的上限（毫秒）；缺省 5 秒 */
  readonly leaveWait?: number;
  /** 等标签页回执询问的上限（毫秒）；缺省沿用 ADMIN-US-250 的回执等待 */
  readonly askWait?: number;
  /** Web Locks（缺省 `navigator.locks`）：删库前确认所有页面都已关掉工作台的库（{@link whenSpaceClosed}） */
  readonly locks?: SpaceLocks;
  /** 等离开的标签页关库的上限（毫秒）；缺省 3 秒 */
  readonly closeWait?: number;
}

/** 全部移除并退出的一步。 */
type Step = 'preflight' | 'workbench' | 'records' | 'logout';
const stepLabels: Readonly<Record<Step, string>> = {
  preflight: '检查未保存输入',
  workbench: '移除工作台副本',
  records: '清除此账号的本机记录',
  logout: '退出账号'
};

/** 读成可显示的失败原因。 */
const reasonOf = (error: unknown) => (error instanceof Error && error.message ? error.message : tx('移除失败'));

/**
 * 打开「此设备上的数据」。
 *
 * @param options - 账号、存储、移除入口与通道
 * @param removeAllOnOpen - 已在退出确认中获准时立即清理并退出
 * @returns 对话框关闭时完成
 */
export function openDeviceData(options: DeviceDataOptions, removeAllOnOpen = false): Promise<void> {
  const { dialog, box, close } = modal('此设备上的数据', {
    icon: 'hard-drive',
    description: '只列出当前账号在此设备上的数据；其他账号的数据不在这里。'
  });
  dialog.dataset['testid'] = 'device-data';
  const content = element('div', '', 'space-y-3');
  const usage = element('p', '', 'text-sm text-base-content/70');
  usage.dataset['testid'] = 'device-data-usage';
  usage.hidden = true;
  box.append(usage, content);
  /** 工作台副本那一行的失败原因（AC#6）；没有失败时为 null */
  let failure: string | null = null;
  /** 对话框里最近一条结果（成功或拦下的原因） */
  let notice: HTMLElement | null = null;
  /** 全部移除并退出的进度（AC#7）：已完成的步与失败的那一步 */
  let removal: { done: Step[]; failed: { step: Step; reason: string } | null } | null = null;
  let busy = false;
  let preflightAnswers: TabAnswer[] = [];

  const scopeOf = (copy: WorkbenchCopy): SpaceScope => ({
    userId: options.userId,
    teamId: copy.teamId,
    appId: copy.appId
  });

  /** 工作台副本在此设备上的占用（平台按库读占用，US-242）：不打开团队库；没有副本、不给团队库工厂或后端读不了时不显示 */
  const showUsage = async () => {
    const copy = workbenchCopy(options.storage, options.userId);
    if (!copy || !options.teamDatabase) return;
    const bytes = await workbenchCopyUsage(await options.teamDatabase(), scopeOf(copy), options.identity());
    if (bytes === null) return;
    usage.textContent = tx('工作台副本在此设备上占用约 {v0} MB', { v0: (bytes / 1_048_576).toFixed(1) });
    usage.hidden = false;
  };
  void showUsage();

  const render = () => {
    const copy = workbenchCopy(options.storage, options.userId);
    const persisted = persistenceOf(options.storage, options.userId);
    const rows = element('ul', '', 'divide-y divide-base-300 rounded-box border border-base-300');
    if (copy) rows.append(workbenchRow(copy));
    // 订单库（ADMIN-US-284 AC#12）：与工作台副本一起移除、一起锁定，只列出条数，不单独移除
    const orders = copy && ordersOf(copy);
    if (copy && orders) rows.append(orderRow(orders, copy.locked));
    const parts: HTMLElement[] = [];
    if (persisted !== null) {
      const note = element('p', '', 'text-sm text-base-content/70');
      note.append(persistenceNote(persisted));
      parts.push(note);
    }
    parts.push(
      rows.childElementCount ? rows : element('p', '此设备上没有当前账号的数据', 'text-sm text-base-content/70')
    );
    if (removal) parts.push(progress(removal));
    if (notice) parts.push(notice);
    content.replaceChildren(...parts);
    closeButton.disabled = busy;
    const closeIcon = dialog.querySelector<HTMLButtonElement>('[data-testid="dialog-close"]');
    if (closeIcon) closeIcon.disabled = busy;
  };

  const workbenchRow = (copy: WorkbenchCopy) => {
    const row = element('li', '', 'flex flex-wrap items-center gap-2 px-3 py-2');
    row.dataset['testid'] = 'device-data-row';
    row.dataset['rowKind'] = 'workbench';
    row.dataset['state'] =
      failure ? 'failed'
      : copy.locked ? 'locked'
      : 'normal';
    row.dataset['unpushed'] = String(copy.unpushed);
    const text = element('div', '', 'min-w-0 flex-1 space-y-0.5');
    text.append(element('p', tx('工作台副本：{v0}', { v0: copy.name }), 'font-medium', true));
    const facts = [
      tx('未推送 {v0} 项', { v0: copy.unpushed }),
      tx(copy.locked ? '已锁定' : '正常'),
      copy.openedAt ? tx('上次打开：{v0}', { v0: dateTime(copy.openedAt) }) : tx('还没有打开过')
    ];
    text.append(element('p', facts.join(tx('；')), 'text-sm text-base-content/70', true));
    row.append(text);
    if (failure) {
      const failed = alert(
        tx('移除未完成：{v0}。副本与本机记录保持原样，仍可打开；关闭仍占用它的标签页后重试', { v0: failure }),
        'error'
      );
      failed.dataset['testid'] = 'device-data-failure';
      row.append(
        failed,
        button('重试', () => removeCopy(copy, true), busy, { tone: 'ghost', testid: 'device-data-retry' })
      );
      return row;
    }
    if (options.teamDatabase)
      row.append(
        button('移除', () => removeCopy(copy, false), busy, {
          tone: 'danger',
          icon: 'trash-2',
          testid: 'device-data-remove'
        })
      );
    return row;
  };

  /** 这个工作台的订单库记录（打开过订单页才有）。 */
  const ordersOf = (copy: WorkbenchCopy): OrderCopy | null =>
    orderCopies(options.storage, options.userId).find(
      item => item.teamId === copy.teamId && item.appId === copy.appId
    ) ?? null;

  const orderRow = (orders: OrderCopy, locked: boolean) => {
    const row = element('li', '', 'flex flex-wrap items-center gap-2 px-3 py-2');
    row.dataset['testid'] = 'device-data-row';
    row.dataset['rowKind'] = 'orders';
    row.dataset['state'] = locked ? 'locked' : 'normal';
    row.dataset['unpushed'] = String(orders.unpushed);
    const text = element('div', '', 'min-w-0 flex-1 space-y-0.5');
    text.append(element('p', '订单库', 'font-medium'));
    const facts = [tx('未推送的订单操作 {v0} 个', { v0: orders.unpushed }), tx(locked ? '已锁定' : '正常')];
    text.append(element('p', facts.join(tx('；')), 'text-sm text-base-content/70', true));
    text.append(element('p', '移除工作台副本时一起移除', 'text-xs text-base-content/70'));
    row.append(text);
    return row;
  };

  /** 全部移除并退出的逐项结果。 */
  const progress = (state: NonNullable<typeof removal>) => {
    const list = element('ol', '', 'space-y-1 text-sm');
    for (const step of stepsOf()) {
      const item = element('li', '', 'flex flex-wrap items-center gap-2');
      item.dataset['testid'] = 'device-data-step';
      item.dataset['step'] = step;
      const failed = state.failed?.step === step;
      item.dataset['state'] =
        state.done.includes(step) ? 'done'
        : failed ? 'failed'
        : 'pending';
      item.append(element('span', stepLabels[step]));
      if (failed) {
        const next = step === 'preflight' ? '保存或取消未保存的输入后重试' : '关闭其他标签页后从这一项重试';
        item.append(
          element('span', tx('失败：{v0}。{v1}', { v0: state.failed!.reason, v1: tx(next) }), 'text-error', true)
        );
        item.append(button('重试', () => removeAll(), busy, { tone: 'ghost', testid: 'device-data-retry' }));
      }
      list.append(item);
    }
    return list;
  };

  /** 全部移除的步骤：此设备上有工作台副本时先移除它。 */
  const stepsOf = (): Step[] => [
    'preflight',
    ...(workbenchCopy(options.storage, options.userId) || removal?.done.includes('workbench') ?
      (['workbench'] as const)
    : []),
    'records',
    'logout'
  ];

  /** 询问各标签页；有未保存的输入时拦下并指出页面。 */
  const askOthers = async (channel: AccountChannel | undefined): Promise<TabAnswer[] | null> => {
    const answers = channel ? await askTabs(channel, options.askWait) : [];
    const blocking = answers.find(answer => answer.unsaved);
    if (!blocking) return answers;
    notice = alert(
      tx('标签页「{v0}」有未保存的输入：先在那里保存或取消，再移除', { v0: blocking.path || '/' }),
      'warning'
    );
    notice.dataset['testid'] = 'device-data-blocked';
    render();
    return null;
  };

  /** 让开着工作台的标签页离开、删库；成功之后才清本机记录。失败时什么都不清，离开过的标签页回到工作台。 */
  const dropCopy = async (copy: WorkbenchCopy, channel: AccountChannel | undefined, answers: readonly TabAnswer[]) => {
    const open = answers.filter(answer => answer.workbench).map(answer => answer.from);
    if (channel) await leaveTabs(channel, open, options.leaveWait ?? 5000);
    try {
      const factory = await options.teamDatabase!();
      const locks = options.locks ?? (globalThis.navigator as { locks?: SpaceLocks } | undefined)?.locks;
      demand(locks, 'configuration', '此设备的存储不支持移除工作台副本');
      // 仍有页面开着这个库时不发出删除：IndexedDB 被挡住的删除取消不了，库一放开就会被删掉，副本与记录就对不上了
      const orders = ordersOf(copy);
      const orderFactory = orders && options.orderDatabase ? await options.orderDatabase() : null;
      await whenSpaceClosed(locks, scopeOf(copy), options.closeWait ?? 3000, async () => {
        // 订单库先删（ADMIN-US-284 AC#12）：它删不掉时工作台副本与记录都不动，可以重试
        if (orderFactory) await dropWorkbenchCopy(orderFactory, scopeOf(copy), options.identity());
        await dropWorkbenchCopy(factory, scopeOf(copy), options.identity());
      });
    } catch (error) {
      if (channel) keepTabs(channel);
      throw error;
    }
    if (options.orderDatabase) clearOrderCopy(options.storage, scopeOf(copy));
    clearWorkbenchStorage(options.storage, scopeOf(copy));
  };

  const removeCopy = async (copy: WorkbenchCopy, retry: boolean) => {
    notice = null;
    const channel = options.channel();
    try {
      const answers = await askOthers(channel);
      if (!answers) return;
      const others = answers.filter(answer => answer.workbench && answer.from !== pageId).length;
      const orders = ordersOf(copy)?.unpushed ?? 0;
      if (!retry && !(await confirmRemove(copy, others, options.online(), orders))) return;
      busy = true;
      render();
      await dropCopy(copy, channel, answers);
      failure = null;
      notice = alert('已从此设备移除工作台副本', 'success');
      notice.dataset['testid'] = 'device-data-removed';
    } catch (error) {
      failure = reasonOf(error);
    } finally {
      busy = false;
      channel?.close();
      render();
    }
  };

  /** 全部移除并退出：从第一项没完成的开始逐项做，失败即停。 */
  const removeAll = async () => {
    if (busy) return;
    removal ??= { done: [], failed: null };
    const state = removal;
    state.done = state.done.filter(step => step !== 'preflight');
    state.failed = null;
    notice = null;
    busy = true;
    render();
    const channel = options.channel();
    try {
      for (const step of stepsOf()) {
        if (state.done.includes(step)) continue;
        try {
          await runStep(step, channel);
          state.done.push(step);
        } catch (error) {
          state.failed = { step, reason: reasonOf(error) };
          return;
        } finally {
          render();
        }
      }
      close();
    } finally {
      busy = false;
      channel?.close();
      if (dialog.isConnected) render();
    }
  };

  const runStep = async (step: Step, channel: AccountChannel | undefined) => {
    if (step === 'preflight') {
      options.assertCanLogout();
      preflightAnswers = channel ? await askTabs(channel, options.askWait) : [];
      const blocking = preflightAnswers.find(answer => answer.unsaved);
      if (blocking) throw new Error(tx('标签页「{v0}」有未保存的输入', { v0: blocking.path || '/' }));
      return;
    }
    if (step === 'workbench') {
      const copy = workbenchCopy(options.storage, options.userId);
      if (!copy) return;
      await dropCopy(copy, channel, preflightAnswers);
      return;
    }
    if (step === 'records') return clearAccount(options);
    await options.logout();
  };

  const confirmAll = async () => {
    const copy = workbenchCopy(options.storage, options.userId);
    if (!(await confirmRemoveAll(copy, (copy && ordersOf(copy)?.unpushed) ?? 0))) return;
    await removeAll();
  };

  const closeButton = button('关闭', () => close(), false, { tone: 'ghost', testid: 'device-data-close' });
  render();
  const actions = [closeButton];
  if (!removeAllOnOpen)
    actions.unshift(
      button('全部移除并退出', () => confirmAll(), false, {
        tone: 'danger',
        icon: 'log-out',
        testid: 'device-data-remove-all'
      })
    );
  box.append(modalActions(...actions));
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve());
    dialog.addEventListener('cancel', event => {
      if (busy) event.preventDefault();
    });
    dialog.showModal();
    if (removeAllOnOpen) void removeAll();
  });
}

/** 清掉这个账号在此设备上的本机记录与界面偏好（全部移除的第三步）：各工作台的记录、持久存储结果、表单草稿与「先去推送」的去向。 */
function clearAccount(options: DeviceDataOptions): void {
  const { storage, session, userId } = options;
  const scopes = new Map<string, SpaceScope>();
  for (const entry of new TaskLedger(storage).list(userId)) {
    const { teamId, appId } = entry.context;
    scopes.set(JSON.stringify([teamId, appId]), { userId, teamId, appId });
  }
  for (const scope of scopes.values()) clearWorkbenchStorage(storage, scope);
  for (const orders of orderCopies(storage, userId)) clearOrderCopy(storage, { userId, ...orders });
  storage.removeItem(`admin-collaboration-persistence:${userId}`);
  const drafts: string[] = [];
  for (let index = 0; index < session.length; index++) {
    const key = session.key(index);
    if (key && (ownerOfFormDraft(key) === userId || key === `admin-collaboration-goto-push:${userId}`))
      drafts.push(key);
  }
  for (const key of drafts) session.removeItem(key);
}

/** 按键中的工作台身份读取表单草稿归属；损坏或旧格式的键不归入任何账号。 */
function ownerOfFormDraft(key: string): string | null {
  const prefix = 'admin-collaboration-form:';
  if (!key.startsWith(prefix)) return null;
  const suffix =
    key.startsWith(`${prefix}conflicts:`) ? key.slice(`${prefix}conflicts:`.length) : key.slice(prefix.length);
  try {
    const context: unknown = JSON.parse(suffix);
    return Array.isArray(context) && typeof context[0] === 'string' ? context[0] : null;
  } catch {
    return null;
  }
}

/** 移除工作台副本前的确认（AC#5、AC#6）；订单库一起移除，写明将丢失的订单操作条数（ADMIN-US-284 AC#12）。 */
function confirmRemove(copy: WorkbenchCopy, others: number, online: boolean, orders: number): Promise<boolean> {
  return new Promise(resolve => {
    const { dialog, box, close } = modal('移除工作台副本', {
      icon: 'trash-2',
      description: '移除后此设备上不再有这个工作台的数据，无法恢复；云端的数据不受影响。'
    });
    dialog.dataset['testid'] = 'device-data-remove-confirm';
    const lines = element('ul', '', 'list-disc space-y-1 ps-5 text-sm');
    if (copy.unpushed) {
      const loss = element('li', tx('将永久丢失 {v0} 项未推送的修改', { v0: copy.unpushed }), '', true);
      loss.dataset['testid'] = 'device-data-remove-loss';
      loss.dataset['unpushed'] = String(copy.unpushed);
      // 云端重建的范围（ADMIN-US-268 AC#3）：重新载入只取回已推送的内容，未推送的修改只能凭导出的清单人工补回
      const rebuild = element('li', '从云端重建只取回已推送的内容；未推送的修改只能凭导出的清单人工补回');
      rebuild.dataset['testid'] = 'device-data-remove-rebuild';
      lines.append(loss, rebuild);
    }
    if (orders) {
      const loss = element('li', tx('订单库一起移除：将永久丢失 {v0} 个未推送的订单操作', { v0: orders }), '', true);
      loss.dataset['testid'] = 'device-data-remove-orders';
      loss.dataset['unpushed'] = String(orders);
      lines.append(loss);
    }
    if (others) {
      const tabs = element('li', tx('有 {v0} 个标签页开着工作台，移除时它们会离开', { v0: others }), '', true);
      tabs.dataset['testid'] = 'device-data-remove-tabs';
      tabs.dataset['tabs'] = String(others);
      lines.append(tabs);
    }
    if (!online) {
      const offline = element('li', '当前离线：移除后再次进入工作台需要联网');
      offline.dataset['testid'] = 'device-data-remove-offline';
      lines.append(offline);
    }
    if (lines.childElementCount) box.append(lines);
    // 先答复再关：关闭本身也会答复（不移除），以先到的为准
    const settle = (answer: boolean) => {
      resolve(answer);
      close();
    };
    const cancel = button('取消', () => settle(false), false, { tone: 'ghost', testid: 'device-data-cancel' });
    // 移除之前可先导出修改清单（AC#5）
    const exported = unpushedExportButton(message => box.append(alert(message, 'error')));
    box.append(
      modalActions(
        cancel,
        exported,
        button('移除', () => settle(true), false, { tone: 'danger', icon: 'trash-2', testid: 'device-data-confirm' })
      )
    );
    dialog.addEventListener('cancel', () => resolve(false));
    dialog.addEventListener('close', () => resolve(false));
    dialog.showModal();
    cancel.focus();
  });
}

/** 全部移除并退出前的二次确认（AC#7）；订单库的未推送订单操作另列一行（ADMIN-US-284 AC#12）。 */
function confirmRemoveAll(copy: WorkbenchCopy | null, orders: number): Promise<boolean> {
  return new Promise(resolve => {
    const { dialog, box, close } = modal('全部移除并退出', {
      icon: 'log-out',
      description: '移除当前账号在此设备上的全部数据后退出账号，移除后无法恢复。'
    });
    dialog.dataset['testid'] = 'device-data-remove-all-confirm';
    const lines = element('ul', '', 'list-disc space-y-1 ps-5 text-sm');
    if (copy) {
      const item = element(
        'li',
        tx('工作台副本「{v0}」：将永久丢失 {v1} 项未推送的修改', { v0: copy.name, v1: copy.unpushed }),
        '',
        true
      );
      item.dataset['testid'] = 'device-data-remove-all-item';
      item.dataset['rowKind'] = 'workbench';
      item.dataset['unpushed'] = String(copy.unpushed);
      lines.append(item);
    }
    if (orders) {
      const item = element('li', tx('订单库：将永久丢失 {v0} 个未推送的订单操作', { v0: orders }), '', true);
      item.dataset['testid'] = 'device-data-remove-all-item';
      item.dataset['rowKind'] = 'orders';
      item.dataset['unpushed'] = String(orders);
      lines.append(item);
    }
    box.append(lines);
    // 先答复再关：关闭本身也会答复（不移除），以先到的为准
    const settle = (answer: boolean) => {
      resolve(answer);
      close();
    };
    const cancel = button('取消', () => settle(false), false, { tone: 'ghost', testid: 'device-data-cancel' });
    // 先导出的入口（AC#7）：本机工作台库下线之后没有「先去备份」本机数据（ADMIN-US-267）
    const actions: HTMLElement[] = [cancel, unpushedExportButton(message => box.append(alert(message, 'error')))];
    actions.push(
      button('全部移除并退出', () => settle(true), false, {
        tone: 'danger',
        icon: 'log-out',
        testid: 'device-data-confirm'
      })
    );
    box.append(modalActions(...actions));
    dialog.addEventListener('cancel', () => resolve(false));
    dialog.addEventListener('close', () => resolve(false));
    dialog.showModal();
    cancel.focus();
  });
}
