import type { AutoMergeLapse, Notice, PrNoticeKind, PullRequest, Task, TransferNoticeKind } from '../model.js';
import { roleLabel } from '../roles.js';
import { transferRecipients, transferState } from '../transfer.js';
import { transferDialog } from './branch-transfer.js';
import type { CollaborationController } from './controller.js';
import { badge, button, element, statusDot, userElement, withUserContent, type Perform } from './elements.js';
import { personName, shortId, timeElement } from './format.js';
import { icon, type IconName } from './icons.js';
import { prStatus } from './pr-view.js';
import { protectionLevelDescriptions, protectionLevelNames } from './protection-view.js';
import { tx } from './translate.js';
import { byteText } from './usage-view.js';

/** 变更请求类的通知（带变更请求标识）：订阅的变更请求有新动态、被提及，以及一步送审的三类。 */
type RequestNotice = Extract<Notice, { prId: string }>;

/**
 * 按类别写的变更请求通知在一行上的说法与图标（契约 C07）：一步送审的三类（ADMIN-US-262 步骤三）——被请求审核、被请求合并、我批准或
 * 退回修改过的变更请求有了新版本；后续阶段可以审核了（ADMIN-US-263 AC#4：前置审批阶段已完成，现在可以批准）。中文原文，经词条表翻译。
 */
const requestNoticeTexts: Readonly<Record<PrNoticeKind, { text: string; icon: IconName }>> = {
  'review-requested': { text: '请你审核这条变更请求', icon: 'eye' },
  'merge-requested': { text: '请你合并这条变更请求', icon: 'git-merge' },
  'new-version': { text: '你批准或退回修改过的变更请求有了新版本', icon: 'git-commit-horizontal' },
  'stage-ready': { text: '前置审批阶段已完成，现在可以审核这条变更请求', icon: 'list-checks' }
};
/** 写明操作者的三类变更请求通知（ADMIN-US-263 AC#8）。 */
type ActorNotice = Extract<RequestNotice, { kind: 'mentioned' | 'returned' | 'merged' }>;
/**
 * 写明操作者的三类在一行上的说法与图标（ADMIN-US-263 AC#8，契约 C07）：被提及写谁在讨论里提及了你，被退回修改写退回人，已合并写合并人——
 * 只称合并人，不称主干版本的「作者」（ADMIN-US-230 的 `versionLabel()` 口径）。`{v0}` 是操作者的邮箱（用户内容，原样显示）。
 */
const actorNoticeTexts: Readonly<Record<ActorNotice['kind'], { text: string; icon: IconName }>> = {
  mentioned: { text: '{v0} 在讨论里提及了你', icon: 'at-sign' },
  returned: { text: '{v0} 退回了修改', icon: 'circle-alert' },
  merged: { text: '{v0} 合并了这条变更请求', icon: 'git-merge' }
};

/**
 * 「自动合并已失效」按原因的说法（ADMIN-US-263 AC#6，契约 C07）：批准到位时开启者已没有合并权、来源有新版本、被撤回、被关闭，或被别人关闭
 * （`{v0}` 是关闭人的邮箱）。中文原文，经词条表翻译。
 */
const lapsedNoticeTexts: Readonly<Record<AutoMergeLapse, string>> = {
  permission: '自动合并已失效：批准到位时开启者已没有合并权，需重新开启或由有合并权的成员手动合并',
  'source-updated': '自动合并已关闭：来源分支有了新版本',
  withdrawn: '自动合并已关闭：变更请求被撤回',
  closed: '自动合并已关闭：变更请求被关闭',
  disabled: '{v0} 关闭了你开启的自动合并'
};

/**
 * 按类别取一行通知（ADMIN-US-265：顶栏铃铛的面板按同一份行渲染）：各类别的说法、图标与行内动作见各自的行；点开先标为已读（离线时不标、
 * 不排队），再做 `open` 给出的去向。
 *
 * @param controller - 控制器
 * @param perform - 执行一次操作（失败由调用方处理）
 * @param open - 点开之后的去向：跳转或在面板里展开详情
 * @param notice - 通知
 * @returns 这一行
 */
export function noticeRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: Notice
): HTMLElement {
  if (notice.kind === 'invite-declined') return declinedRow(controller, perform, open, notice);
  if (notice.kind === 'protection') return protectionRow(controller, perform, open, notice);
  if (notice.kind === 'role-changed') return roleRow(controller, perform, open, notice);
  if (notice.kind === 'member-left') return memberLeftRow(controller, perform, open, notice);
  if (notice.kind === 'quota-near-limit') return quotaRow(controller, perform, open, notice);
  if (notice.prId === null) return transferRow(controller, perform, notice);
  return requestRow(controller, perform, open, notice);
}

/** 移交通知（ADMIN-US-254）。 */
type TransferNotice = Extract<Notice, { kind: TransferNoticeKind }>;
/** 三类移交通知在一行上的说法（`{v0}` 是分支名，`{v1}` 是对方的邮箱；都是用户内容，原样显示）。 */
const transferTexts: Readonly<Record<TransferNoticeKind, { text: string; icon: IconName }>> = {
  'branch-transfer-offered': { text: '{v1} 要把分支「{v0}」移交给你', icon: 'git-branch' },
  'branch-transferred': { text: '{v1} 接收了分支「{v0}」', icon: 'git-branch' },
  'branch-transfer-declined': { text: '{v1} 拒绝接收分支「{v0}」', icon: 'git-branch' }
};
/** 「有人要把分支移交给你」此刻的情形：待答复（行内有接收与拒绝）、已撤回（或已答复过）、已失效。 */
type OfferState = 'pending' | 'withdrawn' | 'expired';
/** 已撤回与已失效的说法。 */
const offerStateTexts: Readonly<Record<Exclude<OfferState, 'pending'>, string>> = {
  withdrawn: '这条移交已撤回或已答复',
  expired: '这条移交已失效'
};

/**
 * 「有人要把分支移交给你」此刻的情形：按团队页里这条分支此刻的待接收移交判定（同一次发起按发起时间认）。分支已读不到时按已失效。
 */
function offerState(controller: CollaborationController, notice: TransferNotice): OfferState {
  const data = controller.snapshot!;
  const task = data.tasks.find(item => item.id === notice.details.taskId);
  if (!task) return 'expired';
  const members = Object.fromEntries(data.members.map(member => [member.id, member]));
  const merged = data.prs.some(pr => pr.taskId === task.id && pr.status === 'merged');
  const found = transferState(task, members, merged);
  if (found.state === 'none' || found.transfer.at !== notice.details.offeredAt) return 'withdrawn';
  return found.state === 'pending' ? 'pending' : 'expired';
}

/**
 * 移交通知的一行（ADMIN-US-254 AC#4、AC#5、AC#8）：写明分支与对方。「有人要把分支移交给你」另写明接收后的后果；待答复时行下有「接收」
 * 「拒绝」（`notice-transfer-accept`、`notice-transfer-decline`），已撤回或已失效时写明、不再有这两个动作。点开即标为已读，留在通知页。
 */
function transferRow(controller: CollaborationController, perform: Perform, notice: TransferNotice): HTMLElement {
  const data = controller.snapshot!;
  const { taskId, fromId, toId, byId } = notice.details;
  const task = data.tasks.find(item => item.id === taskId);
  const branch = task?.name ?? shortId(taskId);
  const other = notice.kind === 'branch-transfer-offered' ? byId : toId;
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  text.append(
    withUserContent(
      transferTexts[notice.kind].text,
      { v0: branch, v1: personName(data.members, other, controller.user) },
      ['v0', 'v1'],
      notice.read ? 'block break-words' : 'block break-words font-semibold'
    )
  );
  if (notice.kind === 'branch-transferred' && fromId !== byId && controller.user?.id === fromId)
    text.append(element('span', '这条分支已不再由你管理', 'block text-sm'));
  const state = notice.kind === 'branch-transfer-offered' ? offerState(controller, notice) : null;
  if (state !== null) text.append(element('span', '接收后你不能审核这条分支的变更请求', 'block text-sm'));
  if (state !== null && state !== 'pending') {
    const note = element('span', offerStateTexts[state], 'block text-sm text-base-content/70');
    note.dataset['testid'] = 'notice-transfer-state';
    note.dataset['state'] = state;
    text.append(note);
  }
  const meta = element('span', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(timeElement(notice.at));
  text.append(meta);
  const node = row(controller, perform, notice, { icon: transferTexts[notice.kind].icon, text }, async () => undefined);
  node.dataset['noticeKind'] = notice.kind;
  node.dataset['branchId'] = taskId;
  if (state !== 'pending' || !task || controller.feature('answer-transfer').state !== 'available') return node;
  const wrapper = element('div', '', 'flex flex-col');
  const actions = element('div', '', 'flex gap-2 px-4 pb-3 ps-11');
  const answer = (accept: boolean) => () =>
    void perform(async () => {
      await controller.run({ type: 'answer_transfer', taskId, accept, expectedRevision: task.stateRevision });
      if (!notice.read) await controller.run({ type: 'read_notice', id: notice.id });
    });
  actions.append(
    button('接收', answer(true), false, { tone: 'primary', size: 'xs', testid: 'notice-transfer-accept' }),
    button('拒绝', answer(false), false, { tone: 'ghost', size: 'xs', testid: 'notice-transfer-decline' })
  );
  wrapper.append(node, actions);
  return wrapper;
}

/**
 * 成员离开后的遗留的一行（ADMIN-US-272 AC#3，ADMIN-US-254 AC#16）：写明谁退出了或被移出了工作台（当时的邮箱）、名下进行中的分支数与
 * 变更请求数，以及处置的出路：变更请求可以在变更请求页关闭，分支可以由管理员移交给其他成员，处置之前保持原状。行下的「逐条处置」
 * （`notice-leftover-open`）现读他名下遗留的分支与变更请求（{@link leftoverList}），逐条移交或关闭。点开行即标为已读，留在通知页。
 */
function memberLeftRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: Extract<Notice, { kind: 'member-left' }>
): HTMLElement {
  const { email, branches, requests, removedBy } = notice.details;
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  text.append(
    withUserContent(
      removedBy === undefined ? '{v0} 已退出工作台' : '{v0} 已被移出工作台',
      { v0: email },
      'v0',
      notice.read ? 'block break-words' : 'block break-words font-semibold'
    ),
    element(
      'span',
      tx(
        '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求：变更请求可以在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: branches, v1: requests }
      ),
      'block text-sm',
      true
    )
  );
  const meta = element('span', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(timeElement(notice.at));
  text.append(meta);
  const node = row(controller, perform, notice, { icon: 'log-out', text }, async () => open(notice));
  node.dataset['noticeKind'] = 'member-left';
  node.dataset['branches'] = String(branches);
  node.dataset['requests'] = String(requests);
  if (controller.feature('members').state !== 'available') return node;
  const wrapper = element('div', '', 'flex flex-col');
  const list = element('div', '', 'px-4 pb-3 ps-11');
  // 读到的遗留按通知记下：处置动作之后整页重绘，列表从这里重画，不随重绘丢失
  const load = () =>
    perform(async () => {
      const workspace = controller.workspace;
      if (!workspace) return;
      const now = await controller.reader.leftover(workspace, notice.details.userId);
      leftovers.set(notice.id, withHandled(leftovers.get(notice.id), now));
      controller.changed();
    });
  const found = leftovers.get(notice.id);
  list.append(
    found ?
      leftoverList(controller, perform, found, notice.details.userId, load)
    : button('逐条处置', () => void load(), !controller.online, {
        tone: 'ghost',
        size: 'xs',
        testid: 'notice-leftover-open'
      })
  );
  wrapper.append(node, list);
  return wrapper;
}

/** 一条遗留通知读到的分支与变更请求，连同本次会话里已处置掉（重读时不再遗留）的那几条。 */
interface Leftover {
  readonly tasks: readonly Task[];
  readonly prs: readonly PullRequest[];
  readonly handled: { readonly tasks: readonly Task[]; readonly prs: readonly PullRequest[] };
}

/** 已展开的遗留通知读到的分支与变更请求，按通知标识（本次会话内，不落盘）。 */
const leftovers = new Map<string, Leftover>();

/** 重读之后：上一次列出、这次不再遗留的分支与变更请求记为已处置，仍留在列表里标「已处理」（ADMIN-US-265 AC#1）。 */
function withHandled(
  previous: Leftover | undefined,
  now: { readonly tasks: readonly Task[]; readonly prs: readonly PullRequest[] }
): Leftover {
  const gone = <T extends { id: string }>(before: readonly T[], after: readonly T[]) =>
    before.filter(item => !after.some(other => other.id === item.id));
  return {
    ...now,
    handled: {
      tasks: [...(previous?.handled.tasks ?? []), ...gone(previous?.tasks ?? [], now.tasks)],
      prs: [...(previous?.handled.prs ?? []), ...gone(previous?.prs ?? [], now.prs)]
    }
  };
}

/** 遗留列表里一条已处置的行：名称加「已处理」，没有动作（`data-handled="true"`）。 */
function handledItem(text: HTMLElement, key: 'branchId' | 'prId', id: string): HTMLLIElement {
  const item = element('li', '', 'flex flex-wrap items-center gap-2 text-base-content/70');
  item.dataset[key] = id;
  item.dataset['handled'] = 'true';
  item.append(text, badge('已处理', 'success'));
  return item;
}

/**
 * 遗留的分支与变更请求（ADMIN-US-254 AC#16）：每条分支一行带「移交」（`notice-leftover-transfer`，打开分支页同一个移交对话框；没有移交权时
 * 不出现），每条进行中的变更请求一行带「关闭变更请求」（`notice-leftover-close`，没有合并权时停用并写明原因）。处置完一条即重读。
 */
function leftoverList(
  controller: CollaborationController,
  perform: Perform,
  found: Leftover,
  leaverId: string,
  reload: () => Promise<void>
): HTMLElement {
  const data = controller.snapshot!;
  const members = data.members;
  const list = element('ul', '', 'flex flex-col gap-1 text-sm');
  list.dataset['testid'] = 'notice-leftover';
  const branchText = (task: Task) => withUserContent('分支「{v0}」', { v0: task.name }, 'v0', 'min-w-0 break-words');
  // 团队页此刻读到的这条分支（移交给出、被接收之后通知会把它读进来）：所有者已不是离开者即已处置
  const live = (task: Task) => data.tasks?.find(item => item.id === task.id) ?? task;
  const handedOver = found.tasks.filter(task => live(task).ownerId !== leaverId);
  const open = found.tasks.filter(task => live(task).ownerId === leaverId);
  if (!open.length && !found.prs.length) list.append(element('li', '名下已没有进行中的分支与变更请求'));
  for (const task of open) {
    const item = element('li', '', 'flex flex-wrap items-center gap-2');
    item.dataset['branchId'] = task.id;
    item.append(branchText(task));
    const current = live(task);
    const merged = data.prs.some(pr => pr.taskId === task.id && pr.status === 'merged');
    const pending = transferState(current, Object.fromEntries(members.map(member => [member.id, member])), merged);
    if (pending.state === 'pending') {
      // 已发起、待接收：写明待谁接收，不再给「移交」（有待接收的移交时不能再发起）
      item.dataset['transferPending'] = 'outgoing';
      item.append(
        withUserContent(
          '待 {v0} 接收',
          { v0: personName(members, pending.transfer.toId, controller.user) },
          'v0',
          'text-xs'
        )
      );
    } else if (controller.feature('transfer-branch').state === 'available')
      item.append(
        button(
          '移交',
          () =>
            transferDialog({
              row: task,
              recipients: transferRecipients(members, task.ownerId),
              confirm: toId =>
                perform(async () => {
                  await controller.run({
                    type: 'transfer_task',
                    taskId: task.id,
                    toId,
                    expectedRevision: task.stateRevision
                  });
                  await reload();
                })
            }),
          false,
          { tone: 'ghost', size: 'xs', testid: 'notice-leftover-transfer' }
        )
      );
    list.append(item);
  }
  for (const pr of found.prs) {
    const item = element('li', '', 'flex flex-wrap items-center gap-2');
    item.dataset['prId'] = pr.id;
    item.append(withUserContent('变更请求「{v0}」', { v0: pr.title }, 'v0', 'min-w-0 break-words'));
    const canClose = controller.feature('merge').state === 'available';
    const close = button(
      '关闭变更请求',
      () =>
        void perform(async () => {
          await controller.run({ type: 'pr_state', prId: pr.id, status: 'closed', expectedRevision: pr.revision });
          await reload();
        }),
      !canClose,
      { tone: 'ghost', size: 'xs', testid: 'notice-leftover-close' }
    );
    if (!canClose) close.title = tx('关闭变更请求需要合并权');
    item.append(close);
    list.append(item);
  }
  for (const task of [...handedOver, ...found.handled.tasks])
    list.append(handledItem(branchText(task), 'branchId', task.id));
  for (const pr of found.handled.prs)
    list.append(
      handledItem(withUserContent('变更请求「{v0}」', { v0: pr.title }, 'v0', 'min-w-0 break-words'), 'prId', pr.id)
    );
  return list;
}

/**
 * 我的角色被调整的一行（ADMIN-US-233 AC#2）：写明调整人、原角色与新角色；点开即标为已读，留在通知页。
 */
function roleRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: Extract<Notice, { kind: 'role-changed' }>
): HTMLButtonElement {
  const { actorId, from, to } = notice.details;
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  const title = element('span', '', 'flex flex-wrap items-center gap-2');
  title.append(
    element('span', '你的角色已调整', notice.read ? 'break-words' : 'break-words font-semibold'),
    badge(roleLabel(to), 'info')
  );
  const change = withUserContent(
    '{v0} 把你的角色由「{v1}」改为「{v2}」',
    {
      v0: personName(controller.snapshot!.members, actorId, controller.user),
      v1: tx(roleLabel(from)),
      v2: tx(roleLabel(to))
    },
    'v0',
    'block text-sm'
  );
  const meta = element('span', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(timeElement(notice.at));
  text.append(title, change, meta);
  const node = row(controller, perform, notice, { icon: 'users', text }, async () => open(notice));
  node.dataset['noticeKind'] = 'role-changed';
  return node;
}

/**
 * 主干保护变更的一行（ADMIN-US-243）：写明调整人、原档与新档（含新修订号），以及新档的说明；点开即标为已读
 * （管理员进入「主干保护」页，其他成员留在通知页）。
 */
function protectionRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: Extract<Notice, { kind: 'protection' }>
): HTMLButtonElement {
  const { actorId, from, to, policyVersion } = notice.details;
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  const title = element('span', '', 'flex flex-wrap items-center gap-2');
  title.append(
    element('span', '主干保护已调整', notice.read ? 'break-words' : 'break-words font-semibold'),
    badge(protectionLevelNames[to], 'info')
  );
  const change = withUserContent(
    '{v0} 把主干保护由「{v1}」改为「{v2}」（修订 {v3}）',
    {
      v0: personName(controller.snapshot!.members, actorId, controller.user),
      v1: tx(protectionLevelNames[from]),
      v2: tx(protectionLevelNames[to]),
      v3: policyVersion
    },
    'v0',
    'block text-sm'
  );
  const meta = element('span', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(element('span', protectionLevelDescriptions[to]), element('span', '·', '', true), timeElement(notice.at));
  text.append(title, change, meta);
  const node = row(controller, perform, notice, { icon: 'shield-check', text }, async () => open(notice));
  node.dataset['noticeKind'] = 'protection';
  return node;
}

/**
 * 「用量接近上限」的一行（ADMIN-US-248 AC#4）：写明哪一项、用量与配额；点开进入「用量与配额」页（挂载方按类别打开）。
 */
function quotaRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: Extract<Notice, { kind: 'quota-near-limit' }>
): HTMLButtonElement {
  const { item, used, quota } = notice.details;
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  text.append(
    element('span', '用量接近上限', notice.read ? 'break-words' : 'break-words font-semibold'),
    element(
      'span',
      item === 'versions' ?
        tx('主干版本数已用 {v0} / {v1} 个版本', { v0: used, v1: quota })
      : tx('存储已用 {v0} / {v1}', { v0: byteText(used), v1: byteText(quota) }),
      'block text-sm',
      true
    ),
    timeElement(notice.at)
  );
  const node = row(controller, perform, notice, { icon: 'circle-alert', text }, async () => open(notice));
  node.dataset['noticeKind'] = 'quota-near-limit';
  return node;
}

/** 一行通知的按钮外壳：未读加圆点，点击先标为已读再做 `follow`。 */
function row(
  controller: CollaborationController,
  perform: Perform,
  notice: Notice,
  content: { icon: IconName; text: HTMLElement },
  follow: () => Promise<void>
): HTMLButtonElement {
  const node = element(
    'button',
    '',
    'flex w-full items-start gap-3 px-4 py-3 text-start transition hover:bg-base-200/60 focus-visible:outline-2 focus-visible:outline-primary'
  );
  node.type = 'button';
  node.dataset['noticeId'] = notice.id;
  node.append(
    icon(content.icon, 'mt-0.5 size-4 text-base-content/70'),
    content.text,
    element('span', notice.read ? '已读' : '未读', notice.read ? 'text-xs text-base-content/70' : 'sr-only')
  );
  if (!notice.read) node.append(statusDot('info'));
  node.dataset['testid'] = 'notification-row';
  node.dataset['unread'] = String(!notice.read);
  // 离线时点开照常到达去向，但不标为已读、不排队（ADMIN-US-265 AC#7）
  node.addEventListener(
    'click',
    () =>
      void perform(async () => {
        if (!notice.read && controller.online) await controller.run({ type: 'read_notice', id: notice.id });
        await follow();
      })
  );
  return node;
}

/**
 * 变更请求类的一行：变更请求的标题与状态，下面一句写明为什么收到（讨论里有新意见、订阅的变更请求有新动态，或按类别写的七类：
 * 被请求审核、被请求合并、有新版本、后续阶段可以审核了、被提及、被退回修改、已合并，这七类的行上带 `data-notice-kind`）；点开打开对应的
 * 变更请求（被提及的由挂载方定位到那条讨论）。
 */
function requestRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: RequestNotice
): HTMLButtonElement {
  const data = controller.snapshot!;
  const pr = data.prs.find(item => item.id === notice.prId);
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  const title = element('span', '', 'flex flex-wrap items-center gap-2');
  title.append(
    pr ?
      userElement('span', pr.title, notice.read ? 'break-words' : 'break-words font-semibold')
    : element(
        'span',
        tx('较早的变更请求 {v0}', { v0: shortId(notice.prId) }),
        notice.read ? 'break-words' : 'break-words font-semibold',
        true
      ),
    ...(pr ? [badge(prStatus[pr.status].label, prStatus[pr.status].tone)] : [])
  );
  const reason = requestReason(controller, notice);
  const meta = element('span', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(reason.node, element('span', '·', '', true), timeElement(notice.at));
  text.append(title, meta);
  const node = row(controller, perform, notice, { icon: reason.icon, text }, async () => {
    await controller.loadPr(notice.prId);
    open(notice);
  });
  if (notice.kind !== 'change-request') node.dataset['noticeKind'] = notice.kind;
  return node;
}

/**
 * 变更请求类通知为什么收到：写明操作者的三类（{@link actorReason}）与按类别写的四类各有一句，通用的那类按有没有讨论线程区分。被提及另有
 * 一类（ADMIN-US-263 AC#8），带讨论线程的通用通知只发给没被提及的订阅者，所以那一句只说讨论里有新的意见。
 */
function requestReason(
  controller: CollaborationController,
  notice: RequestNotice
): { node: HTMLElement; icon: IconName } {
  if (notice.kind === 'mentioned' || notice.kind === 'returned' || notice.kind === 'merged')
    return actorReason(controller, notice);
  if (notice.kind === 'auto-merge-lapsed') return lapsedReason(controller, notice);
  const { text, icon } =
    notice.kind !== 'change-request' ? requestNoticeTexts[notice.kind]
    : notice.threadId ? { text: '讨论里有新的意见', icon: 'message-square' as const }
    : { text: '你订阅的变更请求有新动态', icon: 'git-pull-request' as const };
  return { node: element('span', text), icon };
}
/** 「自动合并已失效」的一句（{@link lapsedNoticeTexts}）：被别人关闭时写明关闭人。 */
function lapsedReason(
  controller: CollaborationController,
  notice: Extract<RequestNotice, { kind: 'auto-merge-lapsed' }>
): { node: HTMLElement; icon: IconName } {
  const text = lapsedNoticeTexts[notice.details.reason];
  if (notice.details.reason !== 'disabled') return { node: element('span', text), icon: 'circle-alert' };
  const name = personName(controller.snapshot!.members, notice.details.actorId, controller.user);
  return { node: withUserContent(text, { v0: name }, 'v0'), icon: 'circle-alert' };
}
/** 写明操作者的一句（{@link actorNoticeTexts}）：被提及、被退回修改写操作者，已合并写合并人。 */
function actorReason(controller: CollaborationController, notice: ActorNotice): { node: HTMLElement; icon: IconName } {
  const { text, icon } = actorNoticeTexts[notice.kind];
  const actorId = notice.kind === 'merged' ? notice.details.mergedBy : notice.details.actorId;
  const name = personName(controller.snapshot!.members, actorId, controller.user);
  return { node: withUserContent(text, { v0: name }, 'v0'), icon };
}

/**
 * 邀请被拒绝的一行（ADMIN-US-245）：写明哪份邀请——通知详情里只有邀请标识，管理员在邀请记录里读得到的邮箱从团队页的邀请里按标识取；
 * 点开进入「邀请记录」。
 */
function declinedRow(
  controller: CollaborationController,
  perform: Perform,
  open: (notice: Notice) => void,
  notice: Notice
): HTMLButtonElement {
  const id = String(notice.details['invitationId']);
  const invitation = controller.snapshot!.invitations.find(item => item.id === id);
  const text = element('span', '', 'min-w-0 flex-1 space-y-0.5');
  const title = element('span', '', 'flex flex-wrap items-center gap-2');
  title.append(
    element('span', '邀请被拒绝', notice.read ? 'break-words' : 'break-words font-semibold'),
    invitation ?
      userElement('span', invitation.email, 'break-all')
    : element('span', shortId(id), 'font-mono text-xs', true)
  );
  const meta = element('span', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
  meta.append(
    element('span', '受邀人拒绝了这份邀请，可以在「邀请记录」里重发'),
    element('span', '·', '', true),
    timeElement(notice.at)
  );
  text.append(title, meta);
  const node = row(controller, perform, notice, { icon: 'user-plus', text }, async () => open(notice));
  node.dataset['noticeKind'] = 'invite-declined';
  return node;
}
