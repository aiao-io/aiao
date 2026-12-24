/**
 * 退出工作台与接任（ADMIN-US-272，契约 C01 修订第 ④ 项、C08「降权、撤权与退出」、C12「一个工作台」）：账号菜单点「退出工作台」之后的
 * 拦截、核对、确认框与接任者选择，三端共用这一份原生 DOM，由同步工作台内核登记到轻量入口（`leave-workbench-entry.ts`）。
 *
 * @remarks
 * 打开确认框之前依次：
 * 1. 本页编辑界面有未保存的输入时拦下，焦点回到表单；
 * 2. 经账号通道（ADMIN-US-234）问开着工作台的其他标签页，任一有未保存的输入时拦下并指出那个标签页，确认框写明标签页数；
 * 3. 按原幂等键核对此设备在工作台的每条待确认请求（ADMIN-US-232）：退出之后已不是成员，回执再也读不到。已被接受的按成功处理、条目消失；
 *    服务端没有收到的推送，修改仍在本机、计入未推送项数；不带分支的（评论、审核结论、成员与设置的修改）在确认框里逐条写明退出后不会再
 *    发出。任何一条查不出结果（离线、超时）就停下、不打开确认框，写明结果仍不知道的条数（这一条与之后没核对的）、先联网确认；
 * 4. 读名下进行中的分支与变更请求（C09 阶段 3 的口径，同移除成员的确认框），以及此设备的未推送项数与这个工作台未推送的订单操作数
 *    （读本机记录，同退出账号的确认；订单库与工作台副本一起锁定，ADMIN-US-284 AC#11、契约 C14）；名下的工作读不到时不打开确认框，
 *    写明读取失败的原因（与第 3 步的核对分开报告）。
 *
 * 退出之后不再有六项俱全的有效成员时（唯一的管理员，另有只持有成员管理的自定义成员也一样），确认框里必须先选接任者，判定与服务端是同一个
 * 不变式函数（`roles.ts` 的 `dropsLastFullMember()`）。确认时先发一条 `member` 把接任者设为管理员，再发退出；两条各自幂等，前一条成功、
 * 后一条失败时写明已设好接任者、可以重试退出，重试不再发前一条。只剩本人一名成员时没有确认按钮：写明没有可接任的成员，给出前往
 * 「邀请成员」的入口，没有改为归档的出路（D-25）。
 */
import { invitationsEnabled } from '../invitations-switch.js';
import type { Member } from '../model.js';
import { dropsLastFullMember, roleLabel, roleOf, rolePresets } from '../roles.js';
import { askTabs, pageId, type AccountChannel } from './account-channel.js';
import type { CollaborationController } from './controller.js';
import { alert, button, element, modal, modalActions, select, withUserContent, type ModalDialog } from './elements.js';
import { readableError } from './error-text.js';
import type { LeaveContext } from './leave-workbench-entry.js';
import { orderCopies } from './order-copy.js';
import { commandName, type PendingRequest } from './pending-requests.js';
import { unpushedBranches } from './sign-out-confirm.js';
import { workbenchPath } from './space-directory.js';
import { focusOpenForm } from './space-leave.js';
import { TaskLedger, type LedgerStorage } from './task-ledger.js';
import { tx } from './translate.js';
import { unpushedExportButton } from './unpushed-exporter.js';

/** 退出流程用到的控制器部分。 */
export type LeaveController = Pick<
  CollaborationController,
  | 'user'
  | 'workspace'
  | 'snapshot'
  | 'online'
  | 'reader'
  | 'ensureSaved'
  | 'pendingRequests'
  | 'confirmRequest'
  | 'setMember'
  | 'leaveWorkbench'
>;

/** 退出流程的依赖：同步工作台内核给出。 */
export interface LeaveWorkbenchDeps {
  readonly controller: LeaveController;
  /** 本机记录所在的存储（浏览器里是 `localStorage`）：读各分支的未推送记录数、记下主动退出 */
  readonly storage: LedgerStorage;
  /** 按账号派生的标签页通道（浏览器里是 BroadcastChannel）；不给、或运行时没有时不问，确认框不写标签页数 */
  readonly channel?: (userId: string) => AccountChannel | undefined;
  /** 等标签页回执的上限（毫秒）；单测调小 */
  readonly askWait?: number;
}

/** 确认框里接任的规则：候选（除本人之外的全部有效成员）与是否必须先选接任者。 */
export interface SuccessorRule {
  readonly candidates: readonly Member[];
  /** 退出之后不再有六项俱全的有效成员：必须先选接任者 */
  readonly required: boolean;
}

/**
 * 退出时的接任规则（同服务端的退出命令，C08 的六项俱全不变式）。
 *
 * @param members - 工作台的有效成员
 * @param userId - 退出的人
 * @returns 候选与是否必须先选接任者；没有候选时只剩本人一名成员，不能退出
 */
export function successorRule(members: readonly Member[], userId: string): SuccessorRule {
  return {
    candidates: members.filter(member => member.id !== userId && member.active),
    required: dropsLastFullMember(members, { userId, active: false, permissions: [] })
  };
}

/** 确认框的内容。 */
export interface LeaveConfirmInput {
  /** 工作台的有效成员（接任者的候选从中取） */
  readonly members: readonly Member[];
  /** 退出的人 */
  readonly userId: string;
  /** 此设备上工作台的未推送项数（各分支的 ↑N 之和） */
  readonly unpushed: number;
  /** 此设备上这个工作台的订单库里未推送（含结果待确认）的订单操作数（读订单库的本机记录） */
  readonly orders: number;
  /** 名下进行中的分支数与变更请求数 */
  readonly owned: { readonly branches: number; readonly requests: number };
  /** 此浏览器开着工作台的标签页数（含本页）；问不到时为 null，不写 */
  readonly tabs: number | null;
  /** 没有送达、退出后不会再发出的请求（不带分支的待确认请求） */
  readonly unsent: readonly PendingRequest[];
}

/** 确认框的动作。 */
export interface LeaveConfirmActions {
  /** 先把接任者设为管理员（发 `member` 命令） */
  readonly promote: (successor: Member) => Promise<void>;
  /** 发出退出（同一个确认框里的重试沿用同一个幂等键） */
  readonly leave: () => Promise<void>;
  /** 前往「邀请成员」（只剩本人一名成员时） */
  readonly invite: () => void;
}

/** 确认框里的一行，`data-effect` 标明哪一类。 */
function effectLine(kind: string, content: HTMLElement): HTMLLIElement {
  const item = element('li');
  item.dataset['testid'] = 'leave-confirm-effect';
  item.dataset['effect'] = kind;
  item.append(content);
  return item;
}

/** 确认框里的后果：未推送的修改、名下的工作、没有送达的请求与开着工作台的标签页。 */
function effectLines(input: LeaveConfirmInput, failed: (message: string) => void): HTMLLIElement[] {
  const unpushed = effectLine(
    'unpushed',
    element(
      'span',
      input.unpushed ?
        tx('此设备有 {v0} 项未推送的修改：退出后锁定保留在此设备、不会上传，也不能再导出；确认之前可以导出修改清单', {
          v0: input.unpushed
        })
      : tx('此设备没有未推送的修改'),
      '',
      true
    )
  );
  unpushed.dataset['count'] = String(input.unpushed);
  if (input.unpushed) unpushed.append(document.createTextNode(' '), unpushedExportButton(failed));
  const lines = [unpushed];
  // 订单操作不属于任何分支，同样只在此设备：退出后订单库与工作台副本一起锁定（ADMIN-US-284 AC#11、契约 C14）
  if (input.orders) {
    const orders = effectLine(
      'orders',
      element(
        'span',
        tx(
          '此设备有 {v0} 个未推送的订单操作：退出后订单库与工作台副本一起锁定、保留在此设备，不会推送；重新加入并联网验证之后才能继续推送',
          { v0: input.orders }
        ),
        '',
        true
      )
    );
    orders.dataset['count'] = String(input.orders);
    lines.push(orders);
  }
  const { branches, requests } = input.owned;
  const owned = effectLine(
    'owned',
    element(
      'span',
      branches + requests ?
        tx(
          '你名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
          { v0: branches, v1: requests }
        )
      : tx('你名下没有进行中的分支与变更请求'),
      '',
      true
    )
  );
  owned.dataset['branches'] = String(branches);
  owned.dataset['requests'] = String(requests);
  lines.push(owned);
  for (const request of input.unsent)
    lines.push(
      effectLine(
        'unsent',
        element('span', tx('{v0}没有送达：退出后不会再发出', { v0: tx(commandName(request.type)) }), '', true)
      )
    );
  if (input.tabs !== null) {
    const tabs = effectLine(
      'tabs',
      element('span', tx('此浏览器有 {v0} 个标签页开着工作台，确认后都会离开', { v0: input.tabs }), '', true)
    );
    tabs.dataset['count'] = String(input.tabs);
    lines.push(tabs);
  }
  return lines;
}

/** 候选在下拉里的写法：邮箱（用户内容）加当前角色。 */
const candidateLabel = (member: Member) => `${member.email}（${tx(roleLabel(roleOf(member.permissions)))}）`;

/**
 * 打开退出确认框（`leave-confirm`）。只剩本人一名成员时打开的是不能退出的说明（`leave-no-successor`），没有确认按钮。
 *
 * @param input - 确认框的内容
 * @param actions - 设接任者、退出与前往「邀请成员」
 */
export function openLeaveConfirm(input: LeaveConfirmInput, actions: LeaveConfirmActions): void {
  for (const stale of document.querySelectorAll<ModalDialog>('ui-dialog[data-testid="leave-confirm"]')) stale.close();
  const rule = successorRule(input.members, input.userId);
  const { dialog, box, close } = modal('退出工作台', {
    icon: 'log-out',
    description:
      invitationsEnabled() ?
        '退出后你不再是这个工作台的成员，账号仍保持登录；重新加入需要新的邀请。'
      : '退出后你不再是这个工作台的成员，账号仍保持登录；重新加入需要管理员把你加为成员。'
  });
  dialog.dataset['testid'] = 'leave-confirm';
  if (!rule.candidates.length) {
    alone(box, close, actions);
    dialog.showModal();
    return;
  }
  const notes = element('div', '', 'space-y-2');
  const failed = (message: string) => notes.replaceChildren(alert(message, 'error'));
  const list = element('ul', '', 'list-disc space-y-2 ps-5 text-sm');
  list.append(...effectLines(input, failed));
  box.append(list);
  const picker = rule.required ? successorPicker(box, rule.candidates) : null;
  box.append(notes);
  /** 接任者已经设为管理员（前一条成功、退出失败之后重试时不再发它） */
  let promoted: Member | null = null;
  const cancel = button('取消', close, false, { tone: 'ghost', testid: 'leave-confirm-cancel' });
  const reasonId = `${dialog.getAttribute('aria-labelledby') ?? 'leave'}-submit-reason`;
  const reason = element('p', '先选择接任管理员的成员', 'text-xs text-base-content/70');
  reason.id = reasonId;
  /** 先设接任者（还没设好时）：失败时写明原因并交回 false */
  const promote = async (successor: Member): Promise<boolean> => {
    if (promoted?.id === successor.id) return true;
    try {
      await actions.promote(successor);
    } catch (error) {
      failed(readableError(error).message);
      return false;
    }
    promoted = successor;
    return true;
  };
  /** 退出没有完成：结果未确认时确认按钮改为「重试」（沿用原幂等键，由 `actions.leave` 持有）；已设好接任者时写明可以重试退出 */
  const unfinished = (error: unknown, submit: HTMLButtonElement) => {
    const readable = readableError(error);
    submit.lastChild?.replaceWith(document.createTextNode(tx(readable.code === 'uncertain' ? '重试' : '确认退出')));
    if (promoted)
      notes.append(
        alert(
          withUserContent('已把 {v0} 设为管理员，退出没有完成：可以重试退出', { v0: promoted.email }, 'v0'),
          'warning'
        )
      );
    notes.append(alert(readable.message, 'error'));
  };
  const submit: HTMLButtonElement = button(
    '确认退出',
    async () => {
      const successor = picker ? picker.chosen() : null;
      if (picker && !successor) return;
      notes.replaceChildren();
      if (successor && !(await promote(successor))) return;
      await actions.leave().then(close, (error: unknown) => unfinished(error, submit));
    },
    false,
    { tone: 'danger', icon: 'log-out', testid: 'leave-confirm-submit' }
  );
  const follow = () => {
    const blocked = !!picker && !picker.chosen();
    submit.setAttribute('aria-disabled', String(blocked));
    submit.classList.toggle('btn-disabled', blocked);
    submit.classList.toggle('pointer-events-auto', blocked);
    if (blocked) submit.setAttribute('aria-describedby', reasonId);
    else submit.removeAttribute('aria-describedby');
    reason.hidden = !blocked;
  };
  picker?.control.addEventListener('change', follow);
  follow();
  box.append(modalActions(cancel, submit), reason);
  dialog.showModal();
  cancel.focus();
}

/**
 * 接任者选择（`leave-successor`）：写明退出之后不再有管理员、要先选一名成员接任，接任者将成为管理员、已有的批准会因角色调整失效。
 * 候选是除本人之外的全部有效成员，没有预选。
 */
function successorPicker(box: HTMLElement, candidates: readonly Member[]) {
  const section = element('div', '', 'space-y-2 rounded-box bg-base-200 px-4 py-3 text-sm');
  section.append(element('p', '你退出之后工作台里不再有管理员（六项权限俱全）：先选一名成员接任管理员', 'font-medium'));
  const { wrapper, control } = select(
    '接任管理员的成员',
    [
      { value: '', label: tx('请选择接任者') },
      ...candidates.map(member => ({ value: member.id, label: candidateLabel(member) }))
    ],
    ''
  );
  control.dataset['testid'] = 'leave-successor';
  section.append(wrapper, element('p', '接任者将成为管理员；他已有的批准会因角色调整失效', 'text-base-content/70'));
  box.append(section);
  return {
    control,
    chosen: (): Member | null => candidates.find(member => member.id === control.value) ?? null
  };
}

/** 只剩本人一名成员：不能退出，写明没有可接任的成员，给出前往「邀请成员」的入口（不用邀请的部署没有）；没有确认按钮，也没有改为归档的出路。 */
function alone(box: HTMLElement, close: () => void, actions: LeaveConfirmActions): void {
  const note = element(
    'p',
    invitationsEnabled() ?
      '工作台里只剩你一名成员，没有可接任的成员，不能退出：先邀请一名成员并让他接任管理员。'
    : '工作台里只剩你一名成员，没有可接任的成员，不能退出：先加入另一名成员并让他接任管理员。',
    'text-sm'
  );
  note.setAttribute('role', 'status');
  note.dataset['testid'] = 'leave-no-successor';
  box.append(note);
  const cancel = button('关闭', close, false, { tone: 'ghost', testid: 'leave-confirm-cancel' });
  if (!invitationsEnabled()) {
    box.append(modalActions(cancel));
    return;
  }
  const invite = button(
    '邀请成员',
    () => {
      close();
      actions.invite();
    },
    false,
    { tone: 'primary', icon: 'user-plus', testid: 'leave-invite' }
  );
  box.append(modalActions(cancel, invite));
}

/** 问开着工作台的其他标签页：开着工作台的标签页数（含本页）与第一个有未保存输入的其他标签页；问不到时标签页数为 null。 */
async function askOthers(deps: LeaveWorkbenchDeps, userId: string) {
  const channel = deps.channel?.(userId);
  if (!channel) return { tabs: null, blocking: undefined };
  const answers = await askTabs(channel, deps.askWait).finally(() => channel.close());
  return {
    tabs: answers.filter(answer => answer.workbench || answer.from === pageId).length,
    blocking: answers.find(answer => answer.unsaved && answer.from !== pageId)
  };
}

/** 核对待确认请求的结果：退出之后不会再发出的请求，与结果仍不知道的条数（0 表示每条都核对出了结果）。 */
interface Reconciled {
  readonly unsent: PendingRequest[];
  readonly unknown: number;
}

/**
 * 按原幂等键核对每条待确认请求（不重发）：已被接受的由控制器按成功处理、记录清掉；服务端没有收到的保留。`unsent` 是其中不带分支、
 * 退出之后不会再发出的那几条。某一条查不出结果（离线、超时）时停下：这一条与之后还没核对的计入 `unknown`，已核对出结果的不计。
 */
async function reconcile(controller: LeaveController): Promise<Reconciled> {
  const requests = controller.pendingRequests();
  const unsent: PendingRequest[] = [];
  for (const [index, request] of requests.entries()) {
    const result = await controller.confirmRequest(request.operationId).catch(() => null);
    if (!result) return { unsent, unknown: requests.length - index };
    if (result === 'missing' && request.branchId === null) unsent.push(request);
  }
  return { unsent, unknown: 0 };
}

/**
 * 「退出工作台」：拦截与核对之后打开确认框（或只剩本人时的说明）。
 *
 * @param deps - 控制器、本机记录与标签页通道
 * @param context - 账号菜单给出的应用内跳转
 * @returns 被拦下时写明原因的一句（账号菜单显示在菜单里）；打开了确认框时为 null
 */
export async function startLeave(deps: LeaveWorkbenchDeps, context: LeaveContext): Promise<string | null> {
  const { controller } = deps;
  const { user, workspace, snapshot } = controller;
  if (!user || !workspace || !snapshot) return tx('先进入工作台');
  if (!controller.online) return tx('需要联网才能退出工作台');
  try {
    controller.ensureSaved();
  } catch (error) {
    focusOpenForm();
    return tx(readableError(error).message);
  }
  const { tabs, blocking } = await askOthers(deps, user.id);
  if (blocking) return tx('标签页「{v0}」有未保存的输入：先在那里保存或取消，再退出', { v0: blocking.path || '/' });
  const { unsent, unknown } = await reconcile(controller);
  if (unknown) return tx('有 {v0} 条发往云端的请求核对不出结果：先联网确认这几条的结果，再退出工作台', { v0: unknown });
  // 名下的工作单独读：请求都核对出了结果之后读取失败，写明的是读取失败的原因，不说请求核对不出结果
  let owned: { branches: number; requests: number };
  try {
    owned = await controller.reader.ownedWork(workspace, user.id);
  } catch (error) {
    return tx(readableError(error).message);
  }
  const ledger = new TaskLedger(deps.storage);
  openLeaveConfirm(
    {
      members: snapshot.members,
      userId: user.id,
      unpushed: unpushedBranches(deps.storage, user.id).reduce((sum, branch) => sum + branch.unpushed, 0),
      orders: orderCopies(deps.storage, user.id)
        .filter(copy => copy.teamId === workspace.teamId && copy.appId === workspace.appId)
        .reduce((sum, copy) => sum + copy.unpushed, 0),
      owned,
      tabs,
      unsent
    },
    {
      // 接任经平台的调整权限命令（ADMIN-US-290 阶段 M）：接任者设为管理员预设，带读到的代次
      promote: successor => controller.setMember(successor.id, rolePresets.admin, successor.generation),
      leave: async () => {
        // 先记下主动退出：退出生效的那一刻其他标签页收到撤权事件，按退出（不是被移出）显示无权访问页；没有成功时清掉
        ledger.markLeft(user.id);
        await controller.leaveWorkbench().catch((error: unknown) => {
          ledger.forgetLeft(user.id);
          throw error;
        });
      },
      invite: () => context.navigate(workbenchPath('invite'))
    }
  );
  return null;
}
