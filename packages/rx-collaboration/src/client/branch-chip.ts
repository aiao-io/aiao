import { CollaborationError } from '../model.js';
import type { NewBranchRequest } from './branch-management.js';
import { carryAdvice, carryRefusedLead, problemParts, type CarryProblem } from './carry.js';
import { changeRequestPath } from './change-request-path.js';
import type { BranchMenuItem, CollaborationController } from './controller.js';
import {
  alert,
  button,
  element,
  input,
  modal,
  modalActions,
  replaceChanged,
  userElement,
  withUserContent
} from './elements.js';
import { forkDialog } from './fork-dialog.js';
import { icon } from './icons.js';
import { mainActionLabels, mainActionReasonText, runMainAction } from './main-action.js';
import { startNewRequest } from './new-request.js';
import { steadyPaint } from './press-hold.js';
import { workbenchPath } from './space-directory.js';
import { focusOpenForm } from './space-leave.js';
import type { SpaceAccessState, SyncBranch, SyncBranchState, SyncMainAction, SyncWorkbench } from './sync-workbench.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 挂载状态栏分支芯片的选项；约定同顶栏账号菜单（`mountAccount`）。 */
export interface BranchChipOptions {
  /** 同步工作台内核（芯片读它快照里的 `branch`） */
  readonly workbench: Pick<SyncWorkbench, 'state' | 'subscribe'> & {
    /** 下拉里的分支清单与切换、新建、改名动作；单测可不给，只渲染芯片 */
    readonly controller?: () => CollaborationController;
    /** 按功能判定（ADMIN-US-242）：「新建分支…」查功能权限表的「新建分支」行 */
    readonly access?: Pick<SpaceAccessState, 'feature'>;
    /** 主动作里送审类动作的执行（ADMIN-US-262）；单测可不给，下拉里不出现主动作 */
    readonly submit?: SyncWorkbench['submit'];
    /** 更新分支（ADMIN-US-256）；单测可不给，下拉里不出现「更新分支」 */
    readonly updateBranch?: SyncWorkbench['updateBranch'];
    /** 「更新前的历史」（ADMIN-US-256 AC#3）；单测可不给，下拉里不出现这一项 */
    readonly priorHistory?: SyncWorkbench['priorHistory'];
  };
  /** 站内导航（ADMIN-US-262）：主动作打开变更请求页；不给时下拉里不出现主动作 */
  readonly navigate?: (path: string) => void;
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/** 分支状态的文字（颜色只作辅助，状态一律写出来）。 */
const stateLabels: Readonly<Record<Exclude<SyncBranchState, 'trunk'>, string>> = {
  local: '仅在此设备',
  pushed: '已推送',
  'in-review': '审核中',
  merged: '已合并',
  // 已被接替（ADMIN-US-256 AC#4，C09 的词）：同一账号在另一台设备上更新了这条分支
  succeeded: '已被接替',
  // 已归档（ADMIN-US-253 AC#15）：当前分支在另一台设备被归档
  archived: '已归档'
};

/**
 * 状态栏分支芯片（ADMIN-US-249）：常驻写明我在哪里——「主干」，或「分支：名称 · 状态 · 未推送 n · 落后 m」，为 0 的数字不显示。
 * 可访问名称与悬停提示是带单位的完整描述；窄屏（不大于 768 像素）只显示名称，其余信息在可访问名称里。不在空间里（内核快照没有
 * 分支）时不渲染。
 *
 * @param host - 容器元素（底部状态栏左侧）
 * @param options - 内核、翻译与语言订阅
 * @returns 卸载函数
 */
export function mountBranchChip(host: HTMLElement, options: BranchChipOptions): () => void {
  useTranslation(options.translate);
  const { workbench } = options;
  let disposed = false;
  let open = false;
  const draw = () => {
    if (disposed) return;
    const branch = workbench.state.branch;
    const focused =
      host.contains(document.activeElement) ? document.activeElement?.getAttribute('data-menu-key') : null;
    replaceChanged(host, branch ? [dropdown(branch)] : []);
    placeMenu();
    if (focused) host.querySelector<HTMLElement>(`[data-menu-key="${focused}"]`)?.focus();
  };
  const paint = steadyPaint(draw, host);
  /**
   * 下拉里的动作结束后焦点回到芯片（AC#13）：动作期间芯片会消失又重绘、本页的遮罩会盖住它，所以隔一会儿再试，直到芯片拿到焦点、
   * 用户把焦点移到了别处、或试满为止。
   */
  let refocus = 0;
  const pullFocus = () => {
    if (!refocus || disposed) return;
    const active = document.activeElement;
    const elsewhere =
      active instanceof HTMLElement &&
      active !== document.body &&
      !host.contains(active) &&
      !active.closest('[data-testid="space-gate"]');
    if (elsewhere) {
      refocus = 0;
      return;
    }
    const node = host.querySelector<HTMLElement>('[data-testid="branch-chip"]');
    node?.focus();
    if (node && document.activeElement === node) {
      refocus = 0;
      return;
    }
    refocus--;
    setTimeout(pullFocus, 50);
  };
  const toggle = (next: boolean, focusChip = false) => {
    open = next;
    paint.now();
    if (open) host.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    else if (focusChip) {
      refocus = 60;
      pullFocus();
    }
  };
  /**
   * 执行下拉里的一个动作：收起下拉，失败交给控制器提示；被未保存的输入拦下时焦点回到那张表单（AC#19）。动作完成之后再把焦点拉回
   * 芯片一次：切换期间位置未定时芯片不渲染、遮罩会拿走焦点，收起时拉回的那一下保不住（AC#13）。
   */
  const act = (work: (controller: CollaborationController) => Promise<void>) => {
    const controller = workbench.controller?.();
    if (!controller) return;
    toggle(false, true);
    void work(controller).then(
      () => {
        refocus = 60;
        pullFocus();
      },
      async (error: unknown) => {
        await controller.failure(error);
        if ((error as { code?: string }).code === 'unsaved') focusOpenForm();
      }
    );
  };
  // 点在下拉之外即收起；展开下拉的那次点击冒泡到文档时芯片已经重绘过，按事件本身认出来
  let toggling: Event | null = null;
  const outside = (event: Event) => {
    if (event === toggling) return;
    if (open && !(event.target instanceof Node && host.contains(event.target))) toggle(false);
  };
  document.addEventListener('click', outside);
  /**
   * 下拉用固定定位贴着芯片展开（D-26：芯片在底部状态栏里）：状态栏横向裁剪溢出，绝对定位的下拉会被裁掉、并落到视口之外。
   * 芯片在视口下半部时向上展开，否则向下；左边与芯片对齐，不超出视口。
   */
  function placeMenu(): void {
    const list = host.querySelector<HTMLElement>('[data-testid="branch-menu"]');
    const chip = host.querySelector<HTMLElement>('[data-testid="branch-chip"]');
    const view = host.ownerDocument.defaultView;
    if (!list || !chip || !view) return;
    const rect = chip.getBoundingClientRect();
    const upward = rect.top > view.innerHeight / 2;
    list.style.left = `${Math.max(8, Math.min(rect.left, view.innerWidth - list.offsetWidth - 8))}px`;
    list.style.top = upward ? '' : `${rect.bottom + 4}px`;
    list.style.bottom = upward ? `${view.innerHeight - rect.top + 4}px` : '';
  }
  /** 视口变化时收起下拉（固定定位的位置按打开时的芯片算）。 */
  const resize = () => {
    if (open) toggle(false);
  };
  host.ownerDocument.defaultView?.addEventListener('resize', resize);
  function dropdown(branch: SyncBranch): HTMLElement {
    const wrapper = element('div', '', 'relative flex min-w-0 items-center gap-1');
    const node = chip(branch);
    node.setAttribute('aria-haspopup', 'menu');
    node.setAttribute('aria-expanded', String(open));
    node.dataset['menuKey'] = 'chip';
    node.addEventListener('click', event => {
      toggling = event;
      toggle(!open);
    });
    wrapper.append(node);
    const navigate = options.navigate;
    if (navigate && workbench.controller && workbench.access?.feature('create-change-request').state === 'available')
      wrapper.append(requestButton(navigate));
    if (open && workbench.controller) wrapper.append(menu(branch, workbench.controller()));
    wrapper.addEventListener('keydown', event => keys(event, wrapper));
    return wrapper;
  }
  function requestButton(navigate: (path: string) => void): HTMLElement {
    const node = element('button', '', 'btn btn-ghost btn-sm shrink-0 gap-1 font-normal max-md:btn-square');
    node.type = 'button';
    node.dataset['testid'] = 'branch-new-request';
    node.dataset['menuKey'] = 'new-request';
    node.title = tx('新建变更请求');
    node.setAttribute('aria-label', node.title);
    node.setAttribute('aria-haspopup', 'dialog');
    node.append(icon('git-pull-request-create', 'size-4'), element('span', '新建变更请求', 'max-md:hidden'));
    node.addEventListener('click', async () => {
      if (open) toggle(false);
      const current = workbench.controller?.();
      if (!current) return;
      try {
        const id = await startNewRequest(current, navigate, () => workbench.state.branch, { restoreFocus: false });
        if (id && !disposed) navigate(changeRequestPath(id));
      } catch (error) {
        await current.failure(error);
      }
    });
    return node;
  }
  function keys(event: KeyboardEvent, wrapper: HTMLElement): void {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      toggle(false, true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...wrapper.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
  }
  function menu(branch: SyncBranch, controller: CollaborationController): HTMLElement {
    const list = element(
      'ul',
      '',
      'menu dropdown-content fixed z-50 max-h-[70vh] w-80 flex-nowrap overflow-y-auto rounded-box bg-base-100 p-1 shadow-lg'
    );
    list.setAttribute('role', 'menu');
    list.dataset['testid'] = 'branch-menu';
    const running = workbench.state.running;
    const busy =
      running ? tx(running === 'push' ? '正在推送，结束后可以切换分支' : '正在拉取，结束后可以切换分支') : '';
    const first = element('li', '', 'menu-title text-wrap normal-case text-base-content/70');
    first.setAttribute('role', 'none');
    first.append(describeNode(branch));
    list.append(first);
    // 离线（ADMIN-US-252 AC#2）：此设备没有取回的、已锁定的分支停用并写明需要联网
    const offline = !workbench.state.online;
    // D-35：菜单只留切换（纯列表）——上下文条、落后说明与离线说明一律不写（状态与条数到分支页看），芯片保留「未推送 n」「落后 m」数字
    // 更新分支（ADMIN-US-256）：内核给了入口才出现（没有编辑权时不出现），停用时保留、可聚焦并读出原因与原因码
    const update = updateItem(branch);
    if (update) list.append(update);
    list.append(item('主干', 'trunk', 'trunk', branch.state === 'trunk', busy, () => act(c => c.switchBranch(null))));
    // 分支菜单只列进行中的分支（ADMIN-US-253）：已合并、已归档的在分支页的「已归档」分区；已合并而还留着未推送修改的、当前所在的照列
    const active = controller
      .branchMenu()
      .filter(entry => entry.state !== 'merged' || entry.unpushed || entry.id === branch.id);
    for (const entry of active) {
      const blocked = (offline ? offlineBlock(entry) : '') || busy;
      list.append(
        item(label(entry), entry.id, entry.state, entry.id === branch.id, blocked, () =>
          act(c => c.switchBranch(entry.id))
        )
      );
    }
    if (controller.snapshot?.earlier.tasks)
      list.append(
        item('加载更早的分支', 'earlier', '', false, '', () => act(c => c.loadEarlierTasks()), 'branch-earlier')
      );
    if (workbench.access?.feature('create-branch').state === 'available')
      list.append(item('新建分支…', 'new', '', false, busy, () => newBranchDialog(controller), 'branch-new'));
    if (branch.state === 'local') list.append(item('改名…', 'rename', '', false, busy, renameDialog, 'branch-rename'));
    const prior = priorHistoryItem(branch, controller);
    if (prior) list.append(prior);
    // 已合并、还留着未推送修改（ADMIN-US-249 AC#17）：另存为新分支，原来在实体页上方的操作条里（D-28）
    if (branch.state === 'merged' && branch.unpushed)
      list.append(
        item(
          '另存为新分支…',
          'fork',
          '',
          false,
          forkBlock(offline, busy),
          () => {
            toggle(false, true);
            forkDialog(controller, work => act(async () => void (await work())));
          },
          'branch-fork'
        )
      );
    const main = workbench.state.mainAction;
    if (main) list.append(...mainActionItem(main));
    // 「管理分支…」（ADMIN-US-253）：菜单底部，通到分支页
    const navigate = options.navigate;
    if (navigate)
      list.append(
        item(
          '管理分支…',
          'manage',
          '',
          false,
          '',
          () => {
            toggle(false);
            navigate(workbenchPath('branches'));
          },
          'branch-manage'
        )
      );
    return list;
  }
  /** 推送行可用，或授权还不知道（不下没有编辑权的结论）：落后说明据此写下一步（ADMIN-US-233 AC#11）。 */
  function canPush(): boolean {
    const push = workbench.access?.feature('push');
    return !push || push.state === 'available' || push.reason === 'grants-unknown';
  }
  /**
   * 「另存为新分支…」此刻做不了的原因：要联网；服务端的另存要编辑权（同推送行，被改为只读成员时不给一个注定被拒、还先在本机存了版本的
   * 入口，ADMIN-US-233）；推送或拉取进行中。都不是时为空串。
   */
  function forkBlock(offline: boolean, busy: string): string {
    if (offline) return tx('需要联网才能另存为新分支');
    return canPush() ? busy : tx('没有编辑权，不能另存为新分支');
  }
  /**
   * 下拉末尾的主动作（ADMIN-US-262）：与「我的修改」页同一个判定与执行，写法同「新建分支…」；停用时保留、可聚焦并写明原因与原因码。
   * 点了收起下拉、焦点回到芯片，再执行（送审类打开送审对话框，查看变更请求打开它）。
   */
  function mainActionItem(main: SyncMainAction): HTMLElement[] {
    const submit = workbench.submit?.bind(workbench);
    const navigate = options.navigate;
    if (!submit || !navigate) return [];
    const reason = main.disabledReason;
    const entry = item(
      mainActionLabels[main.action],
      'main-action',
      '',
      false,
      reason ? mainActionReasonText(reason) : '',
      () => {
        toggle(false, true);
        void runMainAction(workbench.state.mainAction, submit, navigate);
      },
      'branch-main-action'
    );
    const node = entry.querySelector<HTMLElement>('[role="menuitem"]')!;
    node.dataset['action'] = main.action;
    if (reason) node.dataset['disabledReason'] = reason.code;
    return [entry];
  }
  /**
   * 「更新分支」一项（ADMIN-US-256，`branch-update`，`data-position="branch"`）：内核快照里的当前位置带着入口时才有。点了收起下拉、焦点回到
   * 芯片，再交给内核（冲突处理、确认框与结果提示都在内核里）。
   */
  function updateItem(branch: SyncBranch): HTMLElement | null {
    const run = workbench.updateBranch?.bind(workbench);
    if (!branch.update || !run) return null;
    const reason = branch.update.disabledReason;
    const entry = item(
      '更新分支',
      'update',
      '',
      false,
      reason ? mainActionReasonText(reason) : '',
      () => {
        toggle(false, true);
        void run();
      },
      'branch-update'
    );
    const node = entry.querySelector<HTMLElement>('[role="menuitem"]')!;
    node.dataset['position'] = 'branch';
    if (reason) node.dataset['disabledReason'] = reason.code;
    return entry;
  }
  /**
   * 「更新前的历史」（ADMIN-US-256 AC#3，`branch-prior-history`）：当前分支是更新出来的（团队页里它接替自另一条）时才有。只读，离线也
   * 可以打开（没读过时写明需要联网）。点了收起下拉、焦点回到芯片，再打开被它接替的那条原分支的历史。
   */
  function priorHistoryItem(branch: SyncBranch, controller: CollaborationController): HTMLElement | null {
    const open = workbench.priorHistory?.bind(workbench);
    if (!open || branch.state === 'trunk') return null;
    const origin = controller.snapshot?.tasks.find(task => task.id === branch.id)?.succeededFrom;
    if (!origin) return null;
    return item(
      '更新前的历史',
      'prior-history',
      '',
      false,
      '',
      () => {
        toggle(false, true);
        open(origin);
      },
      'branch-prior-history'
    );
  }
  /** 下拉里的一项；`disabled` 非空时停用但仍可聚焦，并关联原因（AC#18）。 */
  function item(
    text: string | HTMLElement,
    key: string,
    state: string,
    current: boolean,
    disabled: string,
    run: () => void,
    testid = 'branch-menu-item'
  ): HTMLElement {
    const li = element('li');
    li.setAttribute('role', 'none');
    // 产品文案经词条表翻译；分支的一行是拼好的节点（名称是用户内容）
    const action = element('button', typeof text === 'string' ? text : '', current ? 'menu-active' : '');
    if (typeof text !== 'string') action.append(text);
    action.type = 'button';
    action.setAttribute('role', 'menuitem');
    action.dataset['testid'] = testid;
    action.dataset['menuKey'] = key;
    if (testid === 'branch-menu-item') {
      action.dataset['branchId'] = key;
      action.dataset['branchState'] = state;
    }
    if (current) action.setAttribute('aria-current', 'true');
    if (disabled) {
      action.setAttribute('aria-disabled', 'true');
      action.title = disabled;
      action.setAttribute('aria-description', disabled);
    } else action.addEventListener('click', run);
    li.append(action);
    return li;
  }
  /** 改名对话框（只对仅在此设备的分支）：重名或空白时写明原因、对话框保留。下拉里的动作点的时候再读当前分支：指针按着时下拉不跟着变化重画。 */
  function renameDialog(): void {
    const { branch } = workbench.state;
    if (!branch) return;
    act(async controller => {
      await ask('改名', branch.name, null, async (value: string) => controller.renameBranch(value));
    });
  }
  /** 新建分支对话框：当前位置有未推送修改时要求在两种处置里选一种，没有默认选中项（AC#20～#24）。 */
  function newBranchDialog(controller: CollaborationController): void {
    const { branch } = workbench.state;
    if (!branch) return;
    // 有未保存的输入时不打开对话框：与切换同样拦下，焦点回到表单（AC#19）
    if (controller.unsavedInput) {
      act(async current => current.ensureSaved());
      return;
    }
    toggle(false);
    void openNewBranchDialog({
      unpushed: branch.state === 'trunk' ? 0 : branch.unpushed,
      carryBlocker: () => controller.carryBlocker(),
      create: (value, mode) => controller.createBranch(value, mode)
    }).catch((error: unknown) => controller.failure(error));
  }
  const unsubscribe = workbench.subscribe(paint.follow);
  const unsubscribeLanguage = options.subscribeLanguage?.(paint.follow);
  paint.now();
  return () => {
    disposed = true;
    paint.dispose();
    unsubscribe();
    unsubscribeLanguage?.();
    document.removeEventListener('click', outside);
    host.ownerDocument.defaultView?.removeEventListener('resize', resize);
    host.replaceChildren();
  };
}

/**
 * 离线时点不了的一条分支的原因（ADMIN-US-252 AC#2）：此设备没有取回的要联网取回；此设备上已锁定的（退出账号时锁定、还没联网重新验证）
 * 要联网重新验证身份。能离线打开时为空串。
 */
function offlineBlock(entry: BranchMenuItem): string {
  if (!entry.fetched) return tx('需要联网才能取回这条分支');
  return entry.locked ? tx('需要联网重新验证身份后才能打开这条分支') : '';
}

/** 下拉里一条分支的文字：只写名称（用户内容）；状态与条数到分支页看，点不了的原因以停用说明出现。 */
function label(entry: BranchMenuItem): HTMLElement {
  return userElement('span', entry.name);
}

/** 新建分支时当前未推送修改的去向：项数，与「带到新分支」此刻不能选的原因（中文原文，可以选时为 null）。 */
interface CarryChoices {
  readonly unpushed: number;
  readonly blocked: string | null;
}

/**
 * 打开「新建分支」对话框（`branch-dialog`）：分支菜单的「新建分支…」与分支页的「新建分支」共用同一个对话框与判定。当前分支有未推送修改
 * 时多一组「带到新分支 / 留在原分支」的单选，没有默认选中项；失败（空白、重名、带不过去）时在对话框里写明原因并保留对话框，取消时零变化。
 *
 * @param request - 当前位置的未推送项数、「带到新分支」此刻能不能选，与确认时执行的新建
 * @returns 确认后的名称；取消时为 null
 */
export function openNewBranchDialog(request: NewBranchRequest): Promise<string | null> {
  const choices = request.unpushed ? { unpushed: request.unpushed, blocked: request.carryBlocker() } : null;
  return ask('新建分支', '', choices, async (value: string, mode?: 'carry' | 'stay') =>
    request.create(value, mode ?? 'stay')
  );
}

/**
 * 名称对话框：确认时调用 `submit`，失败（空白、重名、带不过去）时在对话框里写明原因并保留对话框；取消时零变化。
 * @param choices 当前分支有未推送修改时多一组「带到新分支 / 留在原分支」的单选，没有默认选中项。
 * @returns 确认后的名称；取消时为 null。
 */
function ask(
  title: string,
  value: string,
  choices: CarryChoices | null,
  submit: (name: string, mode?: 'carry' | 'stay') => Promise<void>
): Promise<string | null> {
  return new Promise(resolve => {
    const { dialog, box, close } = modal(title, { icon: 'git-branch' });
    dialog.dataset['testid'] = 'branch-dialog';
    const name = input('分支名称', value);
    const problem = element('div');
    box.append(name.wrapper);
    let mode: 'carry' | 'stay' | undefined;
    const confirm = button(title === '改名' ? '保存名称' : '新建分支', () => void done(), !!choices, {
      tone: 'primary'
    });
    if (choices)
      box.append(
        carryChoices(choices, chosen => {
          mode = chosen;
          confirm.disabled = false;
        })
      );
    box.append(problem, modalActions(button('取消', close, false, { tone: 'ghost' }), confirm));
    // 标题栏的「关闭」与 Esc 也是取消；确认时先交回名称，随后的这一次不起作用
    dialog.addEventListener('close', () => resolve(null));
    async function done(): Promise<void> {
      try {
        await submit(name.control.value, mode);
        resolve(name.control.value.trim());
        close();
      } catch (error) {
        problem.replaceChildren(failureNote(error));
      }
    }
    dialog.showModal();
    name.control.focus();
  });
}

/**
 * 对话框里的失败说明：带不走（`carry`，ADMIN-US-273）时写明整组都没带走、逐项写原因（记录显示名是用户内容）与出路，标识
 * `branch-carry-problem`，每一项是带 `data-kind` 与 `data-record-id` 的 `branch-carry-problem-item`；其余写错误消息。
 */
function failureNote(error: unknown): HTMLElement {
  if (!(error instanceof CollaborationError) || error.code !== 'carry')
    return alert(error instanceof Error ? error.message : '操作失败', 'error');
  const problems = error.details['problems'] as readonly CarryProblem[];
  const list = element('ul', '', 'list-disc space-y-1 ps-5');
  for (const problem of problems) {
    const { template, values } = problemParts(problem);
    const item = element('li');
    item.dataset['testid'] = 'branch-carry-problem-item';
    item.dataset['kind'] = problem.kind;
    item.dataset['recordId'] = problem.recordId;
    item.append(withUserContent(template, values, 'v0'));
    list.append(item);
  }
  const body = element('div', '', 'space-y-1');
  body.append(element('p', carryRefusedLead), list, element('p', carryAdvice(problems)));
  const note = alert(body, 'error');
  note.dataset['testid'] = 'branch-carry-problem';
  return note;
}

/**
 * 「把这些修改带到新分支 / 留在原分支」：写明项数；「带到新分支」此刻不能选时（已推送的分支上有未确认的推送，ADMIN-US-273 AC#5）
 * 停用、可聚焦并写明原因。
 */
function carryChoices(choices: CarryChoices, chose: (mode: 'carry' | 'stay') => void): HTMLElement {
  const group = element('fieldset', '', 'space-y-2');
  const legend = element(
    'legend',
    tx('当前有 {v0} 项未推送的修改，选择怎么处理', { v0: choices.unpushed }),
    'text-sm',
    true
  );
  group.append(legend);
  for (const [mode, text] of [
    ['carry', '把这些修改带到新分支'],
    ['stay', '留在原分支']
  ] as const) {
    const row = element('label', '', 'flex items-center gap-2 text-sm');
    const radio = element('input', '', 'radio radio-sm');
    radio.type = 'radio';
    radio.name = 'branch-carry';
    radio.value = mode;
    radio.dataset['testid'] = `branch-carry-${mode}`;
    if (mode === 'carry' && choices.blocked) {
      radio.setAttribute('aria-disabled', 'true');
      radio.setAttribute('aria-description', tx(choices.blocked));
      radio.title = tx(choices.blocked);
      radio.addEventListener('click', event => event.preventDefault());
    } else radio.addEventListener('change', () => chose(mode));
    row.append(radio, element('span', text));
    group.append(row);
  }
  return group;
}

/** 芯片按钮。 */
function chip(branch: SyncBranch): HTMLElement {
  const node = element('button', '', 'btn btn-ghost btn-sm min-w-0 max-w-2xl flex-nowrap gap-1 font-normal');
  node.setAttribute('type', 'button');
  node.dataset['testid'] = 'branch-chip';
  node.dataset['branchState'] = branch.state;
  const label = describe(branch);
  node.setAttribute('aria-label', label);
  node.title = label;
  node.append(icon('git-branch', 'size-4 shrink-0'));
  if (branch.state === 'trunk') {
    node.append(element('span', '主干'));
    return node;
  }
  node.append(withUserContent('分支：{v0}', { v0: branch.name }, 'v0', 'truncate min-w-20'));
  node.append(element('span', ` · ${tx(stateLabels[branch.state])}`, 'shrink-0 whitespace-nowrap max-md:hidden', true));
  if (branch.unpushed) node.append(count(tx('未推送 {v0}', { v0: branch.unpushed }), 'branch-chip-unpushed'));
  if (branch.behind) node.append(count(tx('落后 {v0}', { v0: branch.behind }), 'branch-chip-behind'));
  return node;
}

/** 芯片上的一个数字（窄屏收起）。 */
function count(text: string, testid: string): HTMLElement {
  const node = element('span', ` · ${text}`, 'shrink-0 whitespace-nowrap max-md:hidden', true);
  node.dataset['testid'] = testid;
  return node;
}

/** 下拉第一行：与 {@link describe} 同一句，分支名标为用户内容。 */
function describeNode(branch: SyncBranch): HTMLElement {
  const text = describe(branch);
  if (branch.state === 'trunk') return element('span', text, '', true);
  const node = withUserContent('分支：{v0}', { v0: branch.name }, 'v0');
  node.append(text.slice(tx('分支：{v0}', { v0: branch.name }).length));
  return node;
}

/** 带单位的完整描述：可访问名称、悬停提示与下拉的第一行（ADMIN-US-249 AC#3）。 */
export function describe(branch: SyncBranch): string {
  if (branch.state === 'trunk') return tx('当前位置：主干');
  const parts = [tx('分支：{v0}', { v0: branch.name }), tx(stateLabels[branch.state])];
  if (branch.unpushed) parts.push(tx('未推送 {v0} 条记录', { v0: branch.unpushed }));
  if (branch.behind) parts.push(tx('落后 {v0} 个主干版本', { v0: branch.behind }));
  return parts.join(' · ');
}
