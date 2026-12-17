/**
 * 新建变更请求（D-33，照 GitHub 的「New pull request」）：分支页「变更请求」一列、状态栏与变更请求列表页头的入口，以及变更请求页上升级前未送审
 * 那一条的「送审」。
 *
 * @remarks
 * 判定与「我的修改」页、分支菜单的主动作同一张表（`submission.ts` 的 `mainActionOf()`，服务端送审命令用的也是它），只是不计未推送与合并权：
 * 新建的总是一条变更请求（送审，无需审核时请求合并，同一条命令），审核的是已推送的版本；推送并送审、一键合并到主干留在「我的修改」页与
 * 分支菜单。执行是送审对话框加 `sendSubmit()`：分支在确认之前有了新的版本（`stale`）时重读之后再确认，另一个标签页先送审了（`exists`）时
 * 交回已有的那一条。
 */
import type { PullRequest, Task } from '../model.js';
import { protectionOf, type ProtectionLevel } from '../protection.js';
import { mainActionOf } from '../submission.js';
import type { CollaborationController } from './controller.js';
import { button, element, modal, modalActions, userElement } from './elements.js';
import { icon } from './icons.js';
import { workbenchPath } from './space-directory.js';
import { sendSubmit, submitStopped, type SubmitAgain, type SubmitOutcome } from './submit-command.js';
import { confirmSubmit, type SubmitAnswer, type SubmitDialogInput } from './submit-dialog.js';
import type { SyncBranch } from './sync-workbench.js';
import { tx } from './translate.js';

/** 一条分支此刻的「新建变更请求」：模式、要原地送审的升级前未送审的那一条，以及停用的原因。 */
export interface NewRequestEntry {
  /** 送审，或主干保护为无需审核时的请求合并（同一条命令） */
  readonly mode: 'submit' | 'request-merge';
  /** 升级前未送审的那一条：原地送审它（对话框预填它的标题与说明）；新建时为 null */
  readonly draftId: string | null;
  /** 停用的原因（中文原文，写明原因与出路，显示前经 `tx()`）；可用时为 null */
  readonly blocked: string | null;
}

/** 判定要用的现场。 */
export interface NewRequestFacts {
  /** 主干保护档位（`protectionOf()`）：无需审核时是请求合并 */
  readonly protection: ProtectionLevel;
  /** 功能权限表放行「新建变更请求」（`create-change-request`，持有编辑权） */
  readonly allowed: boolean;
  /** 我 */
  readonly userId: string;
  readonly online: boolean;
  /** 工作台里的变更请求（判定审核中、已合并与升级前未送审的那一条） */
  readonly prs: readonly Pick<PullRequest, 'id' | 'taskId' | 'status'>[];
}

/** 停用的原因（中文原文）。 */
export const newRequestBlocks = {
  empty: '这条分支还没有推送过修改：先推送，再新建变更请求',
  offline: '需要联网：恢复联网后可用'
} as const;

/**
 * 一条已登记分支此刻的「新建变更请求」：我是它的当前所有者、功能权限表放行，分支没有归档、删除、被接替或合并，也没有审核中的变更请求
 * 时才有；没有推送过版本时停用并写明先推送，离线时停用。有审核中的、已合并的没有（入口处写它的状态）。
 *
 * @param task - 分支（团队页里的，`head` 是云端分支头）
 * @param facts - 主干保护、权限、我、联网与变更请求
 * @returns 入口；不出现时为 null
 */
export function newRequestOf(task: Task, facts: NewRequestFacts): NewRequestEntry | null {
  if (task.succeededBy) return null;
  const decision = mainActionOf({
    protection: facts.protection,
    canEdit: facts.allowed,
    canMerge: false,
    branch: {
      owner: task.ownerId === facts.userId,
      pushed: task.head !== task.base,
      closed: task.archivedAt !== null || task.deletedAt !== null
    },
    prs: facts.prs.filter(pr => pr.taskId === task.id),
    unpushed: 0
  });
  if (!decision || (decision.action !== 'submit' && decision.action !== 'request-merge')) return null;
  const blocked =
    decision.blocked ? newRequestBlocks.empty
    : facts.online ? null
    : newRequestBlocks.offline;
  return { mode: decision.action, draftId: decision.prId, blocked };
}

/**
 * 控制器此刻的判定现场。
 *
 * @param controller - 协作控制器
 * @returns 现场；还没有团队页或没有登录时为 null
 */
export function newRequestFacts(
  controller: Pick<CollaborationController, 'snapshot' | 'user' | 'online' | 'feature'>
): NewRequestFacts | null {
  const data = controller.snapshot;
  const user = controller.user;
  if (!data || !user) return null;
  return {
    protection: protectionOf(data.policy.stages),
    allowed: controller.feature('create-change-request').state === 'available',
    userId: user.id,
    online: controller.online,
    prs: data.prs
  };
}

/** 发起时的可选项。 */
export interface NewRequestOptions {
  /** 此设备上这条分支还没推送的项数：对话框写明它们不纳入这次送审；缺省 0 */
  readonly unpushed?: number;
  /** 替换送审对话框（单测）；缺省是 `confirmSubmit()` */
  readonly confirm?: (input: SubmitDialogInput) => Promise<SubmitAnswer | null>;
}

/**
 * 为一条分支新建变更请求：打开送审对话框（标题预填分支名，升级前未送审的那一条预填它原来的标题与说明，写明审核的是截至云端分支头的
 * 已推送版本），确认后发送审命令；分支在确认之前有了新的版本时重读之后再确认。此刻不能新建（见 {@link newRequestOf}）时什么都不做。
 *
 * @param controller - 协作控制器
 * @param taskId - 分支标识
 * @param options - 未推送项数与对话框
 * @returns 去向：送出去了、分支已有审核中的那一条，或没有送出（原因已提示）
 */
export async function newRequest(
  controller: CollaborationController,
  taskId: string,
  options: NewRequestOptions = {}
): Promise<SubmitOutcome> {
  let step = await newRequestOnce(controller, taskId, null, options);
  while (step.kind === 'again') step = await newRequestOnce(controller, taskId, step.notice, options);
  return step;
}

/** 一次确认与发送；交回 `again` 时要重读之后再确认。 */
async function newRequestOnce(
  controller: CollaborationController,
  taskId: string,
  notice: string | null,
  options: NewRequestOptions
): Promise<SubmitOutcome | SubmitAgain> {
  const data = controller.snapshot;
  const task = data?.tasks.find(item => item.id === taskId);
  const facts = newRequestFacts(controller);
  const entry = task && facts ? newRequestOf(task, facts) : null;
  if (!data || !task || !entry || entry.blocked) return submitStopped;
  const draft = entry.draftId ? data.prs.find(pr => pr.id === entry.draftId) : undefined;
  // 本机打开着的就是这条分支时写明已推送的版本数；别的分支本机不知道，只写截至的版本
  const local = controller.task;
  const answer = await (options.confirm ?? confirmSubmit)({
    mode: entry.mode,
    branchName: task.name,
    title: draft?.title ?? task.name,
    description: draft?.description ?? '',
    versions: local?.context.taskId === task.id ? local.commits.filter(commit => commit.synced).length : null,
    head: task.head,
    rows: [],
    unpushed: options.unpushed ?? 0,
    schema: controller.schema(),
    notice
  });
  if (!answer) return submitStopped;
  return sendSubmit(controller, {
    id: draft?.id ?? crypto.randomUUID(),
    taskId: task.id,
    title: answer.title,
    description: answer.description,
    expectedSource: task.head,
    merge: entry.mode === 'request-merge'
  });
}

type LocalBranch = Pick<SyncBranch, 'id' | 'unpushed'> | null;

/** 新建变更请求的焦点行为。 */
export interface StartNewRequestOptions {
  /** 取消选分支对话框后是否把焦点还给入口。 */
  readonly restoreFocus?: boolean;
}

/**
 * 列表页和状态栏共用的「新建变更请求」。选定分支后重读本机未推送数，送审只包含已推送的版本。
 *
 * @returns 新建或已有的变更请求标识，取消或未送出时为 null
 */
export async function startNewRequest(
  controller: CollaborationController,
  navigate: (path: string) => void,
  localBranch: () => LocalBranch,
  options: StartNewRequestOptions = {}
): Promise<string | null> {
  const taskId = await pickBranch(controller, navigate, localBranch(), options.restoreFocus ?? true);
  if (!taskId) return null;
  const local = localBranch();
  const outcome = await newRequest(controller, taskId, { unpushed: local?.id === taskId ? local.unpushed : 0 });
  return outcome.kind === 'submitted' || outcome.kind === 'exists' ? outcome.prId : null;
}

/** 只列出自己可新建的分支。没有可选项时，按当前分支的状态给出下一步。 */
function pickBranch(
  controller: CollaborationController,
  navigate: (path: string) => void,
  local: LocalBranch,
  restoreFocus: boolean
): Promise<string | null> {
  const facts = newRequestFacts(controller);
  const tasks = controller.snapshot?.tasks ?? [];
  const choices = facts ? tasks.toReversed().flatMap(task => withEntry(task, facts)) : [];
  const reviewing = facts?.prs.some(pr => pr.taskId === local?.id && pr.status === 'review');
  const needsPush = !reviewing && !!local?.unpushed;
  const description =
    choices.length ? '选择要合并到主干的分支。仅包含已推送的修改。'
    : reviewing ? '当前分支已有审核中的变更请求。'
    : needsPush ? '请先推送本地修改，再新建变更请求。'
    : '暂无可选分支。只能选择已推送且未在审核中的分支。';
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { dialog, box, close } = modal('新建变更请求', { icon: 'git-pull-request-create', description });
  dialog.dataset['testid'] = 'new-request-dialog';
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      close();
      if (restoreFocus) opener?.focus();
      resolve(value);
    };
    const cancel = button('取消', () => finish(null), false, { tone: 'ghost' });
    if (choices.length) {
      const list = element('ul', '', 'divide-y divide-base-300 overflow-hidden rounded-box border border-base-300');
      for (const { task, entry } of choices) list.append(choiceRow(task, entry, finish));
      box.append(list, modalActions(cancel));
    } else {
      const open = button(
        needsPush ? '去推送' : '打开分支页',
        () => {
          finish(null);
          navigate(workbenchPath(needsPush ? 'my-changes' : 'branches'));
        },
        false,
        { tone: 'primary', icon: needsPush ? 'cloud-upload' : 'git-branch' }
      );
      box.append(modalActions(cancel, open));
    }
    dialog.addEventListener('close', () => finish(null));
    dialog.addEventListener('cancel', () => finish(null));
    dialog.showModal();
    (box.querySelector<HTMLElement>('[data-testid="new-request-branch"]:not([aria-disabled])') ?? cancel).focus();
  });
}

/** 一条分支与它的入口；没有入口时为空。 */
function withEntry(task: Task, facts: NewRequestFacts): { task: Task; entry: NewRequestEntry }[] {
  const entry = newRequestOf(task, facts);
  return entry ? [{ task, entry }] : [];
}

/** 选分支对话框里的一行：分支名、送审还是请求合并；停用时保留、可聚焦，写明原因，点了不选。 */
function choiceRow(task: Task, entry: NewRequestEntry, choose: (id: string) => void): HTMLElement {
  const node = element(
    'button',
    '',
    'flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-start hover:bg-base-200/60 focus-visible:bg-base-200/60'
  );
  node.type = 'button';
  node.dataset['testid'] = 'new-request-branch';
  node.dataset['branchId'] = task.id;
  node.dataset['mode'] = entry.mode;
  const name = userElement('span', task.name, 'min-w-0 flex-1 truncate font-mono text-sm');
  name.title = task.name;
  node.append(
    icon('git-branch', 'size-4 text-base-content/60'),
    name,
    element('span', entry.mode === 'request-merge' ? '请求合并' : '送审', 'badge badge-sm badge-ghost')
  );
  if (entry.blocked) {
    const reason = tx(entry.blocked);
    node.setAttribute('aria-disabled', 'true');
    node.setAttribute('aria-description', reason);
    node.title = reason;
    node.classList.add('cursor-not-allowed', 'text-base-content/60');
    node.append(element('span', reason, 'basis-full ps-7 text-xs', true));
  } else node.addEventListener('click', () => choose(task.id));
  const item = element('li');
  item.append(node);
  return item;
}
