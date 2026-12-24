/**
 * 分支管理的数据来源与命令（ADMIN-US-253）：从控制器读本机记录、团队页与分支概览，合成分支页的行（`branch-list.ts`）；改名、归档、恢复与
 * 删除按行分两路——仅在此设备的分支只写本机记录（删除删平台分支），已登记的分支经控制器的命令队列发服务端命令（结果不确定时按
 * ADMIN-US-232 留待确认记录与「需要处理」条目，D-29 起不停用任何命令）。另交出「分支已在另一台设备删除」的需要处理条目与本机副本清理，
 * 以及分支页页头与主干一行要的几样：「新建分支」入口（同分支菜单）、「主干」一行此刻是不是当前所在、切到主干；变更请求一列的「新建变更请求」
 * （D-33）：判定现场随行交给 `branch-list.ts`，执行走 `new-request.ts` 的送审对话框与送审命令。
 *
 * @remarks
 * 只用控制器的公开入口，不改控制器的状态机：命令走 `run()`（串行队列、先查回执、幂等键），本机记录走 `tasks`，状态变化之后 `changed()`
 * 通知重绘。「不与我已有的分支重名」由本机判定（服务端看不到仅在此设备的分支）。
 */
import { CollaborationError, demand, type Member, type Notice, type Task } from '../model.js';
import type { BranchOverview } from '../reader.js';
import { isTransferNotice, transferRecipients } from '../transfer.js';
import { attentionActions, type AttentionItem } from './attention.js';
import { branchChangesSource, type BranchChangesSource } from './branch-changes.js';
import {
  branchRows,
  type BranchListFacts,
  type BranchManageAction,
  type BranchRow,
  type BranchRows,
  type LocalBranchFact
} from './branch-list.js';
import { changeRequestPath } from './change-request-path.js';
import type { CollaborationController } from './controller.js';
import { personName, shortId } from './format.js';
import { newRequestFacts, newRequest as submitNewRequest } from './new-request.js';
import { sameSpace } from './space-directory.js';
import type { Context, TaskEntry } from './task-ledger.js';
import { tx } from './translate.js';

/**
 * 新建分支对话框要的几样：分支菜单的「新建分支…」与分支页的「新建分支」共用同一个对话框（`branch-chip.ts` 的 `openNewBranchDialog()`）。
 */
export interface NewBranchRequest {
  /** 当前分支此刻未推送的修改项数（内核现算）；停在主干位置时为 0 */
  readonly unpushed: number;
  /** 「带到新分支」此刻不能选的原因（中文原文）；可以选时为 null */
  carryBlocker(): string | null;
  /** 确认：新建分支，按用户的选择带走或留下当前的修改；失败（空白、重名、带不过去）时抛出，对话框里写明原因 */
  create(name: string, mode: 'carry' | 'stay'): Promise<void>;
}

/** 分支页「新建分支」的入口：对话框要的几样，外加打开之前对未保存输入的检查（同分支菜单）。 */
export interface BranchCreation extends NewBranchRequest {
  /** 编辑界面里还有没保存的输入时抛出 `unsaved`：先保存或取消输入，再新建分支 */
  ensureSaved(): void;
}

/** 「主干」一行（GitHub 分支页的默认分支）要的现场。 */
export interface BranchTrunk {
  /** 此刻停在主干位置（不在任何命名的分支上） */
  readonly current: boolean;
}

/** 分支页要的数据与动作；单测可以换一份桩。 */
export interface BranchesSource {
  /** 四组行：我的分支、我的已归档、团队分支与同事的已归档分支（ADMIN-US-254） */
  rows(): BranchRows;
  /** 订阅变化；返回取消订阅 */
  subscribe(listener: () => void): () => void;
  /** 读一次已登记分支的概览（领先、落后、最近推送与变更请求）；离线时什么都不做 */
  refreshOverview(): Promise<void>;
  rename(row: BranchRow, name: string): Promise<void>;
  archive(row: BranchRow): Promise<void>;
  restore(row: BranchRow): Promise<void>;
  remove(row: BranchRow): Promise<void>;
  switchTo(row: BranchRow): Promise<void>;
  /** 切到主干位置（同分支菜单里的「主干」一项） */
  switchToTrunk(): Promise<void>;
  /** 「主干」一行：此刻是否停在主干位置 */
  trunk(): BranchTrunk;
  /**
   * 「新建分支」入口（同分支菜单里的「新建分支…」）：功能权限表的「新建分支」行放行时才有；没有进入工作台、或没有这项权限时为 null
   */
  newBranch(): BranchCreation | null;
  /**
   * 查看改动的只读面板（ADMIN-US-253、ADMIN-US-254 AC#1）：已登记分支的净改动与版本，只读云端，我的分支与同事的分支同一个面板；
   * 行不在团队页里（也不在这一次会话读到的团队分支里）时抛出
   */
  changes(row: BranchRow): BranchChangesSource;
  /** 关联的变更请求页 */
  requestPath(row: BranchRow): string | null;
  /**
   * 新建变更请求（D-33，行上的 `newRequest` 不为 null 时）：打开送审对话框（无需审核时是请求合并）并送出，分支在确认之前有了新的版本时
   * 重读之后再确认；此设备上这条分支还没推送的项数写进对话框，说明它们不纳入这次送审。
   *
   * @param row - 分支行
   * @returns 送出去了、或另一个标签页先送审了（交回已有的那一条）时为变更请求标识；取消与失败（原因已提示）时为 null
   */
  newRequest(row: BranchRow): Promise<string | null>;
  /**
   * 团队分支（ADMIN-US-254 AC#3）：这一次会话里最近一次读到的时间（毫秒，不落盘）；从未读到过为 null。离线时分区据此写明读取时间
   */
  teamReadAt(): number | null;
  /** 此刻是否在线（团队分支离线时只写需要联网的说明） */
  online(): boolean;
  /** 一个人的显示名：成员显示邮箱，已离开工作台的成员写「已离开的成员」加短标识（ADMIN-US-254） */
  personName(userId: string): string;
  /** 移交对话框里可选的接收方：有编辑权的其他有效成员（`transfer.ts` 的 `transferRecipients()`） */
  recipients(row: BranchRow): Member[];
  /** 发起移交（ADMIN-US-254） */
  transfer(row: BranchRow, toId: string): Promise<void>;
  /** 撤回尚未答复的移交 */
  cancelTransfer(row: BranchRow): Promise<void>;
  /** 接收或拒绝待我接收的移交 */
  answerTransfer(row: BranchRow, accept: boolean): Promise<void>;
}

/** 团队分支一次读的最近分支条数（工作台里全部已登记的分支，按写入顺序；超过时只列最近的）。 */
const teamWindow = 200;

/** 移交动作与功能权限表的行（ADMIN-US-254）。 */
const transferFeatures = {
  transfer: 'transfer-branch',
  'transfer-cancel': 'cancel-transfer',
  'transfer-accept': 'answer-transfer'
} as const;

/** 管理动作与功能权限表的行。 */
const manageFeatures = {
  rename: 'rename-branch',
  archive: 'archive-branch',
  restore: 'restore-branch',
  delete: 'delete-branch'
} as const satisfies Record<BranchManageAction, string>;

/**
 * 分支管理：一个控制器一份。
 */
export class BranchManagement implements BranchesSource {
  readonly #controller: CollaborationController;
  readonly #pushable: () => number;
  #overview = new Map<string, BranchOverview>();
  #overviewFor = '';
  #sweeping = false;
  /** 正在做、中途不能清的事有几件（{@link BranchManagement.uninterrupted}） */
  #uninterrupted = 0;
  /** 清理过（或试过）的分支：每条只试一次，失败不反复重试（{@link BranchManagement.sweep} 写明的两种除外） */
  readonly #swept = new Set<string>();
  /** 这一次会话读到的团队分支与读取时间（ADMIN-US-254 AC#3：离线前读到的行保留并标明读取时间，不落盘） */
  #team: Task[] | null = null;
  #teamAt: number | null = null;

  /**
   * @param controller - 协作控制器
   * @param pushable - 当前分支此刻的 ↑N（内核现算）
   */
  constructor(controller: CollaborationController, pushable: () => number) {
    this.#controller = controller;
    this.#pushable = pushable;
  }

  rows(): BranchRows {
    const facts = this.facts();
    return facts ? branchRows(facts) : { mine: [], archived: [], team: [], teamArchived: [] };
  }

  subscribe(listener: () => void): () => void {
    this.#controller.addEventListener('change', listener);
    return () => this.#controller.removeEventListener('change', listener);
  }

  /**
   * 合成行要的现场；没有进入工作台时为 null。团队页还没读到（离线冷启动）时已登记的分支取本机记录（名称与上次在线时的状态由芯片沿用，
   * 这里只列名称），概览为空。
   */
  facts(): BranchListFacts | null {
    const controller = this.#controller;
    const user = controller.user;
    const workspace = controller.workspace;
    if (!user || !workspace) return null;
    const entries = controller.tasks.ledger.list(user.id).filter(entry => sameSpace(entry.context, workspace));
    const current = this.#currentId();
    const registered = entries.filter(entry => entry.registered);
    return {
      userId: user.id,
      local: entries.filter(entry => !entry.registered && entry.nameSource !== 'unnamed').map(localFact),
      tasks: controller.snapshot?.tasks ?? registered.map(entry => rememberedTask(entry, user.id)),
      team: this.#team,
      prs: controller.snapshot?.prs ?? [],
      newRequest: newRequestFacts(controller),
      overview: this.#overview,
      unpushed: new Map(registered.map(entry => [entry.context.taskId, entry.unpushed])),
      fetched: new Set(registered.map(entry => entry.context.taskId)),
      current,
      ...(current && { currentUnpushed: this.#pushable() }),
      online: controller.online,
      manage: new Set(
        (Object.keys(manageFeatures) as BranchManageAction[]).filter(
          action => controller.feature(manageFeatures[action]).state === 'available'
        )
      ),
      transfer: new Set(
        (Object.keys(transferFeatures) as (keyof typeof transferFeatures)[]).filter(
          action => controller.feature(transferFeatures[action]).state === 'available'
        )
      ),
      manager: controller.grants().permissions.includes('manage'),
      members: Object.fromEntries((controller.snapshot?.members ?? []).map(member => [member.id, member]))
    };
  }

  async refreshOverview(): Promise<void> {
    const controller = this.#controller;
    const workspace = controller.workspace;
    const user = controller.user;
    if (!workspace || !user || !controller.online || !controller.snapshot) return;
    // 团队分支（ADMIN-US-254）：工作台里最近登记的分支（不按所有者过滤），同事名下的进「团队分支」与「全部成员」筛选
    this.#team = (await controller.reader.branches(workspace, { limit: teamWindow, ids: [] })).tasks;
    this.#teamAt = Date.now();
    const owned = [...controller.snapshot.tasks, ...this.#team].filter(
      (task, index, all) => !task.deletedAt && all.findIndex(other => other.id === task.id) === index
    );
    // 分支头、主干头或这些分支名下的变更请求（新建、状态变化，D-33）变了才重读：同一份团队页不重复发请求
    const ids = new Set(owned.map(task => task.id));
    const key = [
      controller.snapshot.head,
      ...owned.map(task => `${task.id}:${task.head}`),
      ...controller.snapshot.prs.filter(pr => ids.has(pr.taskId)).map(pr => `${pr.id}:${pr.status}`)
    ].join('|');
    if (key === this.#overviewFor) return;
    this.#overviewFor = key;
    this.#overview = await controller.reader.branchOverview(
      workspace,
      owned.map(task => task.id)
    );
    controller.changed();
  }

  async rename(row: BranchRow, name: string): Promise<void> {
    const controller = this.#controller;
    const label = name.trim();
    demand(label && label.length <= 10_000, 'invalid', '名称不能为空');
    demand(!this.#names(row.id).includes(label), 'conflict', '与我已有的分支重名');
    if (!row.registered) {
      if (row.current) await controller.renameBranch(label);
      else controller.tasks.renameLocal(this.#context(row.id), label, this.#names(row.id));
      // 两条路都只写本机记录、不经跨标签页的独占段：告诉同一浏览器里的其他标签页重绘（AC#2 第二个标签页不刷新即跟上）
      controller.tasks.announceChange();
      controller.changed();
      return;
    }
    await controller.run({ type: 'rename_task', taskId: row.id, name: label, expectedRevision: row.revision });
    this.#writeEntry(row.id, entry => ({ ...entry, name: label }));
    if (row.current) await controller.refreshTask();
    controller.changed();
  }

  async archive(row: BranchRow): Promise<void> {
    const controller = this.#controller;
    demand(!row.current, 'state', '这是当前所在的分支：先切到别的分支');
    if (row.registered) await controller.run({ type: 'archive_task', taskId: row.id, expectedRevision: row.revision });
    else {
      controller.tasks.archiveLocal(this.#context(row.id), true, null);
      controller.tasks.announceChange();
    }
    controller.changed();
  }

  async restore(row: BranchRow): Promise<void> {
    const controller = this.#controller;
    if (row.registered) {
      await controller.run({ type: 'restore_task', taskId: row.id, expectedRevision: row.revision });
      // 恢复之后清掉这台设备的 archived 遮罩记号：再次被归档时重新起一次（AC#15）
      this.#writeEntry(row.id, entry => ({ ...entry, archivedSeen: undefined }));
    } else {
      controller.tasks.archiveLocal(this.#context(row.id), false, null);
      controller.tasks.announceChange();
    }
    controller.changed();
  }

  async remove(row: BranchRow): Promise<void> {
    const controller = this.#controller;
    demand(!row.current, 'state', '这是当前所在的分支：先切到别的分支');
    // 副本已由更新的应用打开过时不丢未推送的修改（ADMIN-US-292 AC#8）：在云端删掉之前就拒绝
    const local = this.#entry(row.id);
    if (local && (local.unpushed > 0 || local.uploads.length)) controller.assertCopyCurrent();
    if (row.registered) await controller.run({ type: 'delete_task', taskId: row.id, expectedRevision: row.revision });
    await this.#removeCopy(row.id);
    controller.changed();
  }

  async switchTo(row: BranchRow): Promise<void> {
    await this.#controller.switchBranch(row.id);
  }

  async switchToTrunk(): Promise<void> {
    await this.#controller.switchBranch(null);
  }

  trunk(): BranchTrunk {
    const { user, workspace } = this.#controller;
    return { current: !!user && !!workspace && this.#currentId() === null };
  }

  newBranch(): BranchCreation | null {
    const controller = this.#controller;
    if (!controller.user || !controller.workspace || controller.feature('create-branch').state !== 'available')
      return null;
    // 停在主干位置时没有未推送的修改（同分支芯片：主干位置的 ↑N 为 0）
    const unpushed = this.#currentId() ? this.#pushable() : 0;
    return {
      unpushed,
      ensureSaved: () => controller.ensureSaved(),
      carryBlocker: () => controller.carryBlocker(),
      create: (name, mode) => controller.createBranch(name, mode)
    };
  }

  changes(row: BranchRow): BranchChangesSource {
    // 我的已登记分支在团队页的分支里；同事的分支取这一次会话读到的团队分支
    const task =
      this.#controller.snapshot?.tasks.find(item => item.id === row.id) ?? this.#team?.find(item => item.id === row.id);
    demand(task, 'stale', '版本已变化，请刷新后重试');
    return branchChangesSource(this.#controller, task);
  }

  requestPath(row: BranchRow): string | null {
    return row.request ? changeRequestPath(row.request.id) : null;
  }

  async newRequest(row: BranchRow): Promise<string | null> {
    const outcome = await submitNewRequest(this.#controller, row.id, { unpushed: row.unpushed });
    return outcome.kind === 'submitted' || outcome.kind === 'exists' ? outcome.prId : null;
  }

  teamReadAt(): number | null {
    return this.#teamAt;
  }

  online(): boolean {
    return this.#controller.online;
  }

  personName(userId: string): string {
    const controller = this.#controller;
    const members = controller.snapshot?.members ?? [];
    if (members.some(member => member.id === userId) || controller.user?.id === userId)
      return personName(members, userId, controller.user);
    return tx('已离开的成员 {v0}', { v0: shortId(userId) });
  }

  recipients(row: BranchRow): Member[] {
    return transferRecipients(this.#controller.snapshot?.members ?? [], row.ownerId);
  }

  async transfer(row: BranchRow, toId: string): Promise<void> {
    await this.#controller.run({ type: 'transfer_task', taskId: row.id, toId, expectedRevision: row.revision });
    await this.#refreshTeam();
  }

  async cancelTransfer(row: BranchRow): Promise<void> {
    await this.#controller.run({ type: 'cancel_transfer', taskId: row.id, expectedRevision: row.revision });
    await this.#refreshTeam();
  }

  async answerTransfer(row: BranchRow, accept: boolean): Promise<void> {
    await this.#controller.run({ type: 'answer_transfer', taskId: row.id, accept, expectedRevision: row.revision });
    await this.#refreshTeam();
  }

  /**
   * 已在别处删除的分支：本机记录里已登记、团队页里已删除的，连同此设备上的未推送项数（当前分支取内核现算的数）。
   *
   * @returns 分支与项数
   */
  deletedBranches(): { readonly entry: TaskEntry; readonly unpushed: number }[] {
    const controller = this.#controller;
    const user = controller.user;
    const workspace = controller.workspace;
    // 团队页里没有已删除的分支时不读本机记录（多数时候如此）
    const deleted = new Set(controller.snapshot?.tasks.filter(task => !!task.deletedAt).map(task => task.id));
    if (!user || !workspace || !deleted.size) return [];
    const current = controller.task?.context.taskId;
    return controller.tasks.ledger
      .list(user.id)
      .filter(entry => entry.registered && sameSpace(entry.context, workspace))
      .filter(entry => deleted.has(entry.context.taskId))
      .map(entry => ({ entry, unpushed: entry.context.taskId === current ? this.#pushable() : entry.unpushed }));
  }

  /**
   * 已移交给他人的分支（ADMIN-US-254 AC#9）：本机记录里已登记、团队页里这条分支此刻的所有者不是我（未删除）的，连同此设备上的未推送项数
   * （当前分支取内核现算的数）与新所有者。
   *
   * @returns 分支、项数与新所有者
   */
  transferredBranches(): { readonly entry: TaskEntry; readonly unpushed: number; readonly ownerId: string }[] {
    const controller = this.#controller;
    const user = controller.user;
    const workspace = controller.workspace;
    if (!user || !workspace) return [];
    const owners = new Map(
      (controller.snapshot?.tasks ?? [])
        .filter(task => task.ownerId !== user.id && !task.deletedAt)
        .map(task => [task.id, task.ownerId])
    );
    if (!owners.size) return [];
    const current = controller.task?.context.taskId;
    return controller.tasks.ledger
      .list(user.id)
      .filter(entry => entry.registered && sameSpace(entry.context, workspace) && owners.has(entry.context.taskId))
      .map(entry => ({
        entry,
        unpushed: entry.context.taskId === current ? this.#pushable() : entry.unpushed,
        ownerId: owners.get(entry.context.taskId)!
      }));
  }

  /**
   * 清掉已在别处删除、此设备没有未推送修改、也不是当前分支的本机副本（AC#17）：没有新增「需要处理」，分支菜单不再列出。同一时刻只清一轮。
   *
   * 没有打开着的分支时不清：多半正在切换，先占了锁，用户的这次切换就被拒了；切完控制器还会通知。连着切换几次的事（
   * {@link BranchManagement.uninterrupted}）同样等它做完。另一个标签页占着、或停在要清的分支上时这一轮到此为止，下次变化再试；不通知变化，
   * 免得接着又来一轮。
   */
  async sweep(): Promise<void> {
    const current = this.#controller.task?.context.taskId;
    if (!current || this.#uninterrupted) return;
    const stale = this.deletedBranches().filter(
      ({ entry, unpushed }) =>
        !unpushed && !entry.uploads.length && entry.context.taskId !== current && !this.#swept.has(entry.context.taskId)
    );
    if (this.#sweeping || !stale.length) return;
    this.#sweeping = true;
    let cleared = 0;
    try {
      for (const { entry } of stale) {
        if (!(await this.#clear(entry.context))) break;
        cleared++;
      }
    } finally {
      this.#sweeping = false;
    }
    if (cleared) this.#controller.changed();
  }

  /**
   * 做一件要连着切换几次分支的事：做完之前不清（{@link BranchManagement.sweep}）。切走一步就清，会抢先占锁、让下一步被拒，还会把等下要切
   * 回来的那条清掉。做完（出错也一样）通知一次变化，补上这期间没清的。
   *
   * @param work - 要做的事
   * @returns `work` 的结果
   */
  async uninterrupted<T>(work: () => Promise<T>): Promise<T> {
    this.#uninterrupted++;
    try {
      return await work();
    } finally {
      this.#uninterrupted--;
      this.#controller.changed();
    }
  }

  /**
   * 「分支已在另一台设备删除」条目上的动作（AC#16）：另存为新分支（先停到这条分支上，再走现有的另存）；放弃修改（是当前分支时先放弃
   * 未推送的修改、回到主干，再清掉本机副本）。副本已由更新的应用打开过时两样都拒绝（ADMIN-US-292 AC#8）。
   *
   * @param branchId - 已删除的分支
   * @param action - `fork` 或 `discard`
   * @param name - 另存时的新分支名称
   */
  attend(branchId: string, action: string, name = ''): Promise<void> {
    return this.uninterrupted(() => this.#attend(branchId, action, name));
  }

  async #attend(branchId: string, action: string, name: string): Promise<void> {
    const controller = this.#controller;
    const open = controller.task?.context.taskId === branchId;
    if (action === attentionActions.fork.id) {
      const label = name.trim();
      demand(label, 'invalid', '名称不能为空');
      if (!open) await controller.switchBranch(branchId);
      await controller.fork(label);
      return;
    }
    if (action !== attentionActions.discard.id) throw new CollaborationError('invalid', '不支持的操作');
    controller.assertCopyCurrent();
    if (open) {
      await controller.discardUnpushed();
      await controller.switchBranch(null);
    }
    await this.#removeCopy(branchId);
  }

  /**
   * 删除分支、放弃它的修改之后清掉本机副本。失效通知触发的 {@link BranchManagement.sweep} 或另一个标签页可能先清了，或正在清：占着时等那一段
   * 结束再看，已不在就不用再删，不把已经做成的报成失败。
   */
  async #removeCopy(branchId: string): Promise<void> {
    const { tasks } = this.#controller;
    if (!this.#entry(branchId)) return;
    try {
      await tasks.removeLocal(this.#context(branchId));
    } catch (error) {
      if (!(error instanceof CollaborationError) || error.code !== 'running') throw error;
      await tasks.waitTurn();
      if (this.#entry(branchId)) await tasks.removeLocal(this.#context(branchId));
    }
  }

  /** 当前所在的命名分支；停在主干位置（含还没起名的工作分支）时为 null。 */
  #currentId(): string | null {
    const task = this.#controller.task;
    return task && task.nameSource !== 'unnamed' ? task.context.taskId : null;
  }

  /** 移交之后重读团队分支（团队页由失效通知重读，团队分支是分支页自己读的）。 */
  async #refreshTeam(): Promise<void> {
    this.#overviewFor = '';
    await this.refreshOverview();
  }

  /** 我已有的分支名称（本机仅在此设备的与团队页里我名下的，都不含已删除的），除去 `except` 这一条。 */
  #names(except: string): string[] {
    const facts = this.facts();
    if (!facts) return [];
    const local = facts.local.filter(entry => !entry.deleted && entry.id !== except).map(entry => entry.name);
    const remote = facts.tasks
      .filter(task => task.ownerId === facts.userId && !task.deletedAt && task.id !== except)
      .map(task => task.name);
    return [...local, ...remote];
  }

  /** 清掉一条分支的本机副本；这时清不了（{@link BranchManagement.sweep}）时交回 false，留着下次再试。 */
  async #clear(context: Context): Promise<boolean> {
    this.#swept.add(context.taskId);
    try {
      const removed = await this.#controller.tasks.removeLocal(context, { unattended: true });
      // 发现还有修改、留下了：条数已记成正数，不会马上又来；修改另存走之后再清一次
      if (!removed) this.#swept.delete(context.taskId);
      return true;
    } catch (error) {
      if (!(error instanceof CollaborationError) || !['running', 'state'].includes(error.code)) throw error;
      this.#swept.delete(context.taskId);
      return false;
    }
  }

  #context(taskId: string): Context {
    const { user, workspace } = this.#controller;
    demand(user && workspace, 'locked', '先进入工作台');
    return { userId: user.id, teamId: workspace.teamId, appId: workspace.appId, taskId };
  }

  #entry(taskId: string): TaskEntry | undefined {
    return this.#controller.tasks.ledger.read(this.#context(taskId));
  }

  /** 改写这条分支的本机记录（此设备有它时）。 */
  #writeEntry(taskId: string, change: (entry: TaskEntry) => TaskEntry): void {
    if (!this.#entry(taskId)) return;
    this.#controller.tasks.ledger.write(this.#context(taskId), entry => change(entry!));
  }
}

/** 本机记录里的一条仅在此设备的分支。 */
function localFact(entry: TaskEntry): LocalBranchFact {
  return {
    id: entry.context.taskId,
    name: entry.name,
    createdAt: entry.createdAt,
    unpushed: entry.unpushed,
    behind: entry.behind,
    archivedAt: entry.archivedAt ?? null,
    ...(entry.deleted && { deleted: true })
  };
}

/** 离线冷启动没有团队页时，已登记分支按本机记录列出（名称；状态按已推送，计数与变更请求要联网）。 */
function rememberedTask(entry: TaskEntry, userId: string): Task {
  return {
    id: entry.context.taskId,
    name: entry.name,
    ownerId: userId,
    base: entry.base,
    head: entry.remoteHead,
    originTaskId: null,
    succeededFrom: entry.succeededFrom ?? null,
    originBase: entry.originBase ?? null,
    archivedAt: null,
    deletedAt: null,
    stateRevision: 0,
    stateChangedAt: null,
    stateChangedBy: null,
    pastOwners: [userId],
    versionAuthors: [userId],
    transfer: null
  };
}

/**
 * 「分支已移交给他人」的需要处理条目（ADMIN-US-254 AC#9，类型 `branch-transferred`）：此设备还有未推送修改时一条，写明分支名、新所有者与
 * 修改项数，出路是「另存为新分支」与「放弃修改」；各标签页由本机记录与团队页各自算出，显示相同。
 *
 * @param branches - 已移交给他人的分支、此设备上的项数与新所有者
 * @param name - 新所有者的显示名
 * @returns 条目，每条分支至多一条
 */
export function transferredItems(
  branches: readonly { readonly entry: TaskEntry; readonly unpushed: number; readonly ownerId: string }[],
  name: (userId: string) => string
): AttentionItem[] {
  return branches
    .filter(branch => branch.unpushed > 0)
    .map(({ entry, unpushed, ownerId }) => ({
      id: `branch-transferred:${entry.context.taskId}`,
      kind: 'branch-transferred' as const,
      branchId: entry.context.taskId,
      branchName: entry.name,
      createdAt: entry.createdAt,
      reason: '分支「{v0}」已移交给 {v1}，此设备上还有 {v2} 项未推送的修改：另存为新分支，或放弃这些修改',
      values: { v0: entry.name, v1: name(ownerId), v2: unpushed },
      actions: [attentionActions.fork, attentionActions.discard],
      details: [],
      blocks: false,
      relatesTo: null
    }));
}

/**
 * 「分支已移交」条目承接的通知（ADMIN-US-254 AC#9，契约 C07 同一事件只进一个入口）：条目在的期间，此设备上原所有者收到的、未读的「已被接收」
 * 通知（`branch-transferred`，同一条分支、原所有者是我）不列出、不计未读；条目随另存或放弃消失时由调用方把它们记进待补发的已读。
 *
 * @param items - 此刻的需要处理条目
 * @param notices - 通知窗口
 * @param userId - 当前用户
 * @returns 承接的通知标识
 */
export function transferredNotices(
  items: readonly AttentionItem[],
  notices: readonly Notice[],
  userId: string
): string[] {
  const branches = new Set(items.filter(item => item.kind === 'branch-transferred').map(item => item.branchId));
  return notices
    .filter(
      notice =>
        !notice.read &&
        notice.kind === 'branch-transferred' &&
        isTransferNotice(notice) &&
        branches.has(notice.details.taskId) &&
        notice.details.fromId === userId
    )
    .map(notice => notice.id);
}

/**
 * 「分支已在另一台设备删除」的需要处理条目（AC#16，类型 `branch-deleted`）：此设备还有未推送修改时一条，写明分支名与修改项数，出路是
 * 「另存为新分支」与「放弃修改」。没有未推送修改的由 {@link BranchManagement.sweep} 直接清掉本机副本，不进需要处理。
 *
 * @param branches - 已在别处删除的分支与此设备上的项数
 * @returns 条目，每条分支至多一条
 */
export function deletedItems(
  branches: readonly { readonly entry: TaskEntry; readonly unpushed: number }[]
): AttentionItem[] {
  return branches
    .filter(branch => branch.unpushed > 0)
    .map(({ entry, unpushed }) => ({
      id: `branch-deleted:${entry.context.taskId}`,
      kind: 'branch-deleted' as const,
      branchId: entry.context.taskId,
      branchName: entry.name,
      createdAt: entry.createdAt,
      reason: '分支「{v0}」已在另一台设备删除，此设备上还有 {v1} 项未推送的修改：另存为新分支，或放弃这些修改',
      values: { v0: entry.name, v1: unpushed },
      actions: [attentionActions.fork, attentionActions.discard],
      details: [],
      blocks: false,
      relatesTo: null
    }));
}
