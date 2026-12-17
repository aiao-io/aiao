import { lineageLimit, lineageOf, lineageTooLong } from '../approval.js';
import { applyChanges, applyVerified } from '../changes.js';
import { commitBatchLimit } from '../commit.js';
import {
  auditOverrideLimit,
  demand,
  type AutoMergeLapse,
  type Command,
  type Commit,
  type Environment,
  type Identity,
  type OverridePlace,
  type PullRequest,
  type Records,
  type Task,
  type TaskComparison,
  type Workspace
} from '../model.js';
import { compareSummary, compareUpdate, overridesOf, type OverrideMark } from '../overrides.js';
import { protectionOf } from '../protection.js';
import { rowAt } from '../records.js';
import { assertChangesFit, recordNameParts, schemaModel, systemFieldOf } from '../schema.js';
import { mainActionOf } from '../submission.js';
import { authorize, branchMerged, editTask, expected, forkTask, managePr, prFor, taskFor } from './access.js';
import { notifyNewVersion, notifyRequested, notifySucceeded } from './discussion.js';
import { assertBranchClear, generatePreview, mergeIntoMain, previewInputs, previewSummary } from './governance.js';
import { preloaded, type MergeDeclaration, type Plan, type Run } from './plan.js';
import { assertQuota, recordUsage } from './quota.js';
import { isTransferCommand, transferCommand } from './transfer.js';

type Submit = Extract<Command, { type: 'submit' }>;
type MergeBranch = Extract<Command, { type: 'merge_branch' }>;
type PrState = Extract<Command, { type: 'pr_state' }>;
type Upload = Extract<Command, { type: 'upload' }>;
type Succeed = Extract<Command, { type: 'succeed' }>;
/** 改名、归档、恢复与删除已登记的分支（ADMIN-US-253）。 */
type StateCommand = Extract<Command, { type: 'rename_task' | 'archive_task' | 'restore_task' | 'delete_task' }>;
const stateCommands: readonly Command['type'][] = ['rename_task', 'archive_task', 'restore_task', 'delete_task'];
const isStateCommand = (command: Command): command is StateCommand => stateCommands.includes(command.type);
/**
 * 新登记的分支的初始状态（ADMIN-US-253）：没有归档、没有删除、修订号 0、从未变化。PostgreSQL 上状态行由分支表的插入触发器以同样的初值写入
 * （迁移 `202612050253_branch_states.sql`），内存存储随分支行一起存下。
 */
const initialState: Readonly<
  Pick<Task, 'archivedAt' | 'deletedAt' | 'stateRevision' | 'stateChangedAt' | 'stateChangedBy' | 'transfer'>
> = { archivedAt: null, deletedAt: null, stateRevision: 0, stateChangedAt: null, stateChangedBy: null, transfer: null };
/**
 * 新登记的分支的两份审核资格名单（ADMIN-US-254）：历任所有者是所有者本人，版本作者先为空、由接受的版本链补上。PostgreSQL 上插入触发器以
 * 同样的初值写入状态行，另有的作者由写回按名单的并集补上。
 */
const initialLists = (ownerId: string, authors: readonly string[] = []) => ({
  pastOwners: [ownerId],
  versionAuthors: [...new Set(authors)]
});
/** 版本链里的作者（去重，按先后）。 */
const authorsOf = (commits: readonly Commit[]) => [
  ...new Set(commits.flatMap(commit => (commit.authorId === null ? [] : [commit.authorId])))
];

/** 分支是否已合并，见 `access.ts` 的 {@link branchMerged}。 */
const merged = (state: Workspace, task: Task) => branchMerged(state, task.id);
/** 分支上进行中的变更请求（未送审的草稿或审核中），C09：一条分支至多一条。 */
const ongoing = (pr: PullRequest) => pr.status === 'draft' || pr.status === 'review';
/**
 * 已被接替的分支是终态（ADMIN-US-256，契约 C09）：不能再推送、送审、一键合并、更新，也不能在它上面新建或重开变更请求，以 state 拒绝，
 * 详情带接替分支的标识（客户端据此指向更新后的分支）。另存为新分支（`fork`）不受影响。分支要经加载器的 `task()` 读出（带「被谁接替」）。
 */
function assertNotSucceeded(task: Task): void {
  demand(!task.succeededBy, 'state', '此分支已被接替，请在更新后的分支上继续', { successorId: task.succeededBy });
}
/** 已归档或已删除（ADMIN-US-253）：在送审与一键合并的判定表里同已合并一样是终态。 */
const closed = (task: Task) => task.archivedAt !== null || task.deletedAt !== null;
/**
 * 已归档、已删除的分支（ADMIN-US-253，契约 C09）不能推送、送审、一键合并、更新，也不能在它上面新建或重开变更请求，以 state 拒绝；另存为
 * 新分支（`fork`）不受影响（AC#16 的出路）。已删除的先报：删除不能撤销，已归档的还能恢复。分支要经加载器的 `task()` 读出（带状态行）。
 */
function assertOpen(task: Task): void {
  demand(task.deletedAt === null, 'state', '此分支已删除');
  demand(task.archivedAt === null, 'state', '此分支已归档');
}
/** 版本链里的版本标识与改动到的记录（排好序）：上传、另存分叉与接替登记都只按这些记录推导父内容。 */
function chainScope(commits: readonly Commit[]) {
  const ids = commits.map(commit => commit.commitId);
  const touched = [...new Set(commits.flatMap(commit => commit.units.map(unit => unit.entityId)))].sort();
  return { ids, touched };
}

/**
 * 上传、另存分叉、接替登记、送审与重新打开需要预加载的数据：上传与分叉要命令里已存在的提交、新提交改动到的记录在起点时的内容（只按这些记录
 * 推导），分叉另需原任务头到共同起点的路径；接替登记的起点是新起点，另要核对它在主干上、不早于被接替分支的起点（ADMIN-US-256）；上传到有
 * 审核中变更请求的分支，以及送审与改为待审核，另要生成合并预览的三方输入（ADMIN-US-262）。其余任务命令不需要。
 */
export function taskPlan(state: Workspace, user: Identity, command: Command): Plan | undefined {
  if (command.type === 'submit') {
    const { task, draft } = submitGuards(state, user, command);
    return { type: 'inputs', ...previewInputs(state, task, draft, []) };
  }
  if (command.type === 'merge_branch') {
    const task = mergeBranchGuards(state, user, command);
    return { type: 'inputs', ...previewInputs(state, task, undefined, []) };
  }
  if (command.type === 'pr_state') {
    if (command.status !== 'review') return undefined;
    const { pr, task } = prStateGuards(state, user, command);
    return { type: 'inputs', ...previewInputs(state, task, pr, []) };
  }
  if (command.type === 'succeed') {
    const original = succeedGuards(state, user, command);
    const { ids, touched } = chainScope(command.commits);
    const content = { shared: { head: state.head, root: state.root }, base: command.base, head: command.base, touched };
    return {
      type: 'succeed',
      ids,
      content,
      base: command.base,
      since: original.base,
      previousHead: original.head,
      origin: original.originBase ?? original.base
    };
  }
  if (command.type !== 'upload' && command.type !== 'fork') return undefined;
  const task = command.type === 'upload' ? registeredTask(state, user, command) : taskFor(state, command.taskId);
  if (task && command.type === 'upload') editTask(state, user, task);
  if (task && command.type === 'fork') forkTask(state, user, task);
  const { ids, touched } = chainScope(command.commits);
  const shared = { head: state.head, root: state.root };
  if (command.type === 'upload') {
    // 首次推送：分支还没在云端登记，起点就是声明的起点（父内容与分支头都从它算）
    const base = task?.base ?? command.register!.base;
    const head = task?.head ?? command.register!.base;
    const content = { shared, base, head, touched };
    return {
      type: 'upload',
      ids,
      content,
      register: task ? null : base,
      origin: task ? null : declaredOrigin(command),
      inputs: uploadInputs(state, user, command, task)
    };
  }
  const content = { shared, base: task!.base, head: task!.head, touched };
  const chain = command.commits.map(commit => ({ id: commit.commitId, parent: commit.parentIds[0] ?? null }));
  return { type: 'fork', ids, chain, content };
}
/**
 * 版本链的形状是否可能被上传接受：1～100 个普通版本，作者都是调用者，父链从 `head` 起逐个相接。这些是 {@link acceptChain} 在应用单元
 * 之前就判定的条件，只有满足它们的上传才为审核中的变更请求预读三方输入——不合格的照旧由 {@link acceptChain} 按原来的错误拒绝，
 * 预读不会抢先因单元不符报错。
 */
function chained(user: Identity, head: string, commits: readonly Commit[]): boolean {
  return (
    commits.length > 0 &&
    commits.length <= commitBatchLimit &&
    commits.every(
      (commit, index) =>
        commit.kind === 'normal' &&
        commit.authorId === user.id &&
        commit.parentIds.length === 1 &&
        commit.parentIds[0] === (index === 0 ? head : commits[index - 1].commitId)
    )
  );
}
/**
 * 上传到有审核中变更请求的分支时，为它重新生成预览要的三方输入：来源侧在已入库的分支头之后接上本次的新版本（ADMIN-US-262，D-19）。
 * 分支还没登记、没有审核中的变更请求、分支头已不是请求里的版本（上传将以 diverged 被拒）或版本链形状不对时不需要，为 null。
 */
function uploadInputs(
  state: Workspace,
  user: Identity,
  command: Upload,
  task: Task | undefined
): MergeDeclaration | null {
  const reviewing = task && Object.values(state.prs).find(pr => pr.taskId === task.id && pr.status === 'review');
  if (!task || !reviewing || command.expectedHead !== task.head || !chained(user, task.head, command.commits))
    return null;
  return previewInputs(
    state,
    task,
    reviewing,
    [],
    command.commits.flatMap(commit => commit.units)
  );
}

export function taskCommand(
  state: Workspace,
  user: Identity,
  command: Command,
  env: Environment,
  run: Run
): Record<string, unknown> | undefined {
  if (command.type === 'task') {
    authorize(state, user, 'edit');
    expected(state.head, command.expectedHead);
    demand(!state.tasks[command.id], 'exists', '分支标识已存在');
    state.tasks[command.id] = {
      id: command.id,
      name: command.name,
      ownerId: user.id,
      base: state.head,
      head: state.head,
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      ...initialState,
      ...initialLists(user.id)
    };
    return { taskId: command.id, head: state.head };
  }
  if (isStateCommand(command)) return branchState(state, user, command, env);
  if (isTransferCommand(command)) return transferCommand(state, user, command, env);
  if (command.type === 'upload') return upload(state, user, command, env, run);
  if (command.type === 'fork') return fork(state, user, command, run);
  if (command.type === 'succeed') return succeed(state, user, command, env, run);
  if (command.type === 'pr') {
    demand(command.target === 'shared', 'invalid', '变更请求的目标必须是主干');
    const task = taskFor(state, command.taskId);
    editTask(state, user, task);
    assertNotSucceeded(task);
    assertOpen(task);
    // 合并之后来源分支是终态（C09、C12）：不能再在它上面建变更请求，与推送同一句
    demand(!merged(state, task), 'state', '此分支已合并，请新建分支');
    demand(task.head !== task.base, 'empty', '先推送分支的修改再创建变更请求');
    demand(!state.prs[command.id], 'exists', '变更请求标识已存在');
    demand(
      !Object.values(state.prs).some(pr => pr.taskId === task.id && ongoing(pr)),
      'exists',
      '分支已有打开的变更请求'
    );
    state.prs[command.id] = {
      id: command.id,
      taskId: task.id,
      title: command.title,
      description: command.description,
      target: command.target,
      authorId: user.id,
      status: 'draft',
      revision: 0,
      candidateId: null,
      subscribers: [user.id],
      autoMerge: null
    };
    return { prId: command.id, head: task.head };
  }
  if (command.type === 'submit') return submit(state, user, command, env, run);
  if (command.type === 'merge_branch') return mergeBranch(state, user, command, env, run);
  if (command.type === 'pr_state') return prState(state, user, command, env, run);
  return undefined;
}
/**
 * 送审的校验（ADMIN-US-262，契约 C04 修订第 ① 项、C09）：调用者是分支所有者且有 edit（forbidden）；分支头就是对话框里写明的
 * `expectedSource`（stale，对话框重读后再确认，审核的因此就是用户看到的那个版本）；其余按界面同一张判定表（`submission.ts`）：
 * 分支没有已合并的变更请求（state）；没有待审核的变更请求（exists）；分支有已推送的版本（empty）；有升级前的草稿时请求的标识就是它，
 * 没有草稿时标识没被占用（exists）。已被接替的分支以 state 拒绝（ADMIN-US-256）；已归档、已删除的分支同样以 state 拒绝（ADMIN-US-253，
 * 判定表里按终态传入）。
 *
 * @returns 分支，以及要原地送审的草稿（没有时为 undefined）
 */
function submitGuards(state: Workspace, user: Identity, command: Submit) {
  const task = taskFor(state, command.taskId);
  editTask(state, user, task);
  assertNotSucceeded(task);
  assertOpen(task);
  expected(task.head, command.expectedSource);
  // 与「我的修改」页、分支菜单同一张判定表（`submission.ts`）：所有者与编辑权上面已核对，未推送条数只有本机知道，按 0 算；
  // 合并权不计：有合并权的成员同样可以送审或请求合并（例如变更请求页上升级前未送审的那一条），一键合并走 `merge_branch`
  const decision = mainActionOf({
    protection: protectionOf(state.policy.stages),
    canEdit: true,
    canMerge: false,
    branch: { owner: true, pushed: task.head !== task.base, closed: closed(task) },
    prs: Object.values(state.prs).filter(pr => pr.taskId === task.id),
    unpushed: 0
  });
  demand(decision, 'state', '此分支已合并，请新建分支');
  demand(decision.action !== 'view-change-request', 'exists', '分支已有打开的变更请求');
  demand(!decision.blocked, 'empty', '先推送分支的修改再创建变更请求');
  if (decision.prId) demand(decision.prId === command.id, 'exists', '分支已有打开的变更请求');
  else demand(!Object.hasOwn(state.prs, command.id), 'exists', '变更请求标识已存在');
  return { task, draft: decision.prId ? state.prs[decision.prId] : undefined };
}
/**
 * 送审，也是请求合并（ADMIN-US-262）：在同一次执行里建出变更请求——状态直接是待审核，作者自动订阅——或把升级前的草稿原地改为
 * 待审核（标题与说明按请求更新，修订号加一），再生成合并预览。有冲突或检查不通过不算失败，结果带上冲突数与检查数。
 * 随后写「被请求审核」或「被请求合并」（步骤三，`discussion.ts` 的 `notifyRequested()`）。
 */
function submit(state: Workspace, user: Identity, command: Submit, env: Environment, run: Run) {
  const { task, draft } = submitGuards(state, user, command);
  const pr = draft ?? opened(state, user, command, task);
  pr.title = command.title;
  pr.description = command.description;
  pr.status = 'review';
  if (draft) pr.revision++;
  const preview = generatePreview(state, user, pr, [], env, run);
  notifyRequested(state, user.id, pr, preview.candidate, env);
  return { prId: pr.id, revision: pr.revision, head: task.head, ...previewSummary(preview) };
}
/**
 * 一键合并到主干的校验（ADMIN-US-262 步骤四，契约 C12「主干保护与一键合并」），全部按事务内读到的状态：调用者是分支的当前所有者且此刻
 * 同时持有 edit 与 merge（forbidden）；主干保护为无需审核，即零个审批阶段（state，改档先提交时按新策略判定）；分支头就是对话框里写明的
 * `expectedSource`（stale）；其余按界面同一张判定表（`submission.ts` 的「合并到主干」一行）：分支没有已合并的变更请求（state），没有
 * 进行中的变更请求——审核中或升级前未送审的那一条（exists），有已推送的版本（empty）。最后按分支判定退回修改与必须处理的讨论
 * （ADMIN-US-262 AC#13，`governance.ts` 的 `assertBranchClear()`）：撤回不清除它们，这条分支名下已关闭的变更请求上仍生效的照样以
 * review、thread 拒绝，详情写明拦在哪一条的哪一项上；判定表不读审核记录，界面的主动作因此不预先停用。不判定配额：不带入新的上传内容。
 *
 * @returns 分支
 */
function mergeBranchGuards(state: Workspace, user: Identity, command: MergeBranch): Task {
  const task = taskFor(state, command.taskId);
  editTask(state, user, task);
  demand(
    state.members[user.id].permissions.includes('merge'),
    'forbidden',
    '没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并'
  );
  assertNotSucceeded(task);
  assertOpen(task);
  demand(protectionOf(state.policy.stages) === 'none', 'state', '主干保护需要审核，请先送审');
  expected(task.head, command.expectedSource);
  const decision = mainActionOf({
    protection: 'none',
    canEdit: true,
    canMerge: true,
    branch: { owner: true, pushed: task.head !== task.base, closed: closed(task) },
    prs: Object.values(state.prs).filter(pr => pr.taskId === task.id),
    unpushed: 0
  });
  demand(decision, 'state', '此分支已合并，请新建分支');
  demand(decision.action === 'merge-to-main', 'exists', '分支已有打开的变更请求');
  demand(!decision.blocked, 'empty', '这条分支还没有可合并的修改');
  assertBranchClear(state, task.id);
  return task;
}
/**
 * 一键合并到主干（ADMIN-US-262 步骤四）：在同一次执行里建出变更请求（作者是调用者并自动订阅，与其他变更请求一样列出），再生成合并预览、
 * 检查并压缩合并进主干（`governance.ts` 的 `mergeIntoMain()`）；来源分支随之是终态。冲突、检查不通过与超限整笔拒绝。作者就是合并人，
 * 不写已合并与被请求合并的通知。
 */
function mergeBranch(state: Workspace, user: Identity, command: MergeBranch, env: Environment, run: Run) {
  const task = mergeBranchGuards(state, user, command);
  const pr: PullRequest = {
    id: env.id(),
    taskId: task.id,
    authorId: user.id,
    title: command.title,
    description: command.description,
    target: 'shared',
    status: 'review',
    revision: 0,
    candidateId: null,
    subscribers: [user.id],
    autoMerge: null
  };
  state.prs[pr.id] = pr;
  return mergeIntoMain(state, user, pr, env, run);
}
/** 送审新建的变更请求：作者是调用者并自动订阅，修订号从 0 起；状态与合并预览由送审随即填上。 */
function opened(state: Workspace, user: Identity, command: Submit, task: Task): PullRequest {
  const pr: PullRequest = {
    id: command.id,
    taskId: task.id,
    authorId: user.id,
    title: command.title,
    description: command.description,
    target: 'shared',
    status: 'review',
    revision: 0,
    candidateId: null,
    subscribers: [user.id],
    autoMerge: null
  };
  state.prs[pr.id] = pr;
  return pr;
}
/**
 * 改状态的校验：可管理、修订号一致、不是已合并的变更请求；改为待审核或草稿（重开）时分支不能已合并、不能已被接替（C09：两者都是终态），
 * 不能已归档或已删除（ADMIN-US-253），
 * 分支上也不能已有别的进行中的变更请求。改为待审核只接受已关闭与草稿：已是待审核的再改一次不改状态，却会重算预览、作废批准并再次
 * 给全体审核者或合并者写被请求审核或被请求合并（RV-01a238dd36e6789fb01a3ad53c31e83a），按 state 拒绝。
 */
function prStateGuards(state: Workspace, user: Identity, command: PrState) {
  const pr = prFor(state, command.prId);
  managePr(state, user, pr);
  expected(pr.revision, command.expectedRevision);
  demand(pr.status !== 'merged', 'state', '已合并的变更请求不能重开');
  const task = taskFor(state, pr.taskId);
  if (command.status === 'closed') return { pr, task };
  demand(command.status !== 'review' || pr.status !== 'review', 'state', '变更请求已在审核中');
  demand(!merged(state, task), 'state', '此分支已合并，请新建分支');
  assertNotSucceeded(task);
  assertOpen(task);
  demand(
    !Object.values(state.prs).some(other => other.id !== pr.id && other.taskId === pr.taskId && ongoing(other)),
    'exists',
    '分支已有打开的变更请求'
  );
  return { pr, task };
}
/**
 * 改状态：改为待审核（已关闭的重新打开，以及发布窗口内上一版前端的请求审核）时在同一事务里生成合并预览（ADMIN-US-262），
 * 结果带上冲突数与检查数，并与送审一样写「被请求审核」或「被请求合并」；改为已关闭（撤回或关闭）与草稿时照旧让预览过期。
 */
function prState(state: Workspace, user: Identity, command: PrState, env: Environment, run: Run) {
  const { pr } = prStateGuards(state, user, command);
  pr.status = command.status;
  pr.revision++;
  pr.candidateId = null;
  if (command.status !== 'review')
    return {
      prId: pr.id,
      revision: pr.revision,
      at: env.now,
      ...clearAutoMerge(pr, command.status === 'closed' ? 'closed' : 'withdrawn')
    };
  const preview = generatePreview(state, user, pr, [], env, run);
  notifyRequested(state, user.id, pr, preview.candidate, env);
  return { prId: pr.id, revision: pr.revision, at: env.now, ...previewSummary(preview) };
}
/**
 * 上传要用的分支：已在云端登记的照常取（已被接替的以 state 拒绝，ADMIN-US-256；已归档、已删除的同样以 state 拒绝，ADMIN-US-253；带登记信息
 * 时起点必须与已登记的一致）；还没登记时要求带
 * 登记信息并有编辑权，返回 undefined，由上传在同一个事务里写入分支行（ADMIN-US-229）。
 */
function registeredTask(state: Workspace, user: Identity, command: Extract<Command, { type: 'upload' }>) {
  const task = state.tasks[command.taskId];
  if (task) {
    editTask(state, user, task);
    assertNotSucceeded(task);
    assertOpen(task);
    demand(!command.register || command.register.base === task.base, 'invalid', '登记信息与云端的分支不一致');
    return task;
  }
  demand(command.register, 'not_found', '分支不存在');
  authorize(state, user, 'edit');
  return undefined;
}
/**
 * 首次登记声明的原起点（ADMIN-US-256）：仅在此设备时更新过的分支才有；不声明（缺省或 null）为 null。解析命令时已把缺省补成 null，
 * 内存里直接执行的命令（测试）可能不带这一项，按同一含义处理。
 */
const declaredOrigin = (command: Upload): string | null => command.register?.originBase ?? null;
/**
 * 首次推送：核对声明的起点在主干的第一父链上、声明的原起点（有时）在主干第一父链上且不晚于起点（ADMIN-US-256），写入分支行（所有者是
 * 调用者，起点与头都是声明的起点，原起点存下供 ADMIN-US-257 计算，本身只存不算）。
 */
function register(state: Workspace, user: Identity, command: Extract<Command, { type: 'upload' }>, run: Run) {
  const declared = command.register!;
  demand(run.facts.onMain === true, 'ancestry', '分支的起点不在主干的历史上');
  const originBase = declaredOrigin(command);
  demand(originBase === null || run.facts.originOnMain === true, 'ancestry', '分支的原起点不在主干的历史上或晚于起点');
  demand(command.expectedHead === declared.base, 'diverged', '此分支已分叉，请另存为新分支', {
    remoteHead: declared.base
  });
  state.tasks[command.taskId] = {
    id: command.taskId,
    name: declared.name,
    ownerId: user.id,
    base: declared.base,
    head: declared.base,
    originTaskId: null,
    succeededFrom: null,
    originBase,
    ...initialState,
    ...initialLists(user.id)
  };
}
/**
 * 上传：接受版本链、推进分支头；分支名下的变更请求修订号都加一。审核中的那一条在同一事务里按新的分支头重新生成合并预览
 * （ADMIN-US-262、D-19：不出现没有预览的中间状态；不带冲突选择，上一份预览里的选择不沿用），结果的 `preview` 是它的摘要；
 * 草稿与已关闭的照旧让预览过期。没有审核中的变更请求时 `preview` 为 null。审核中的那一条有了新版本：批准或退回修改过的审核者各收到
 * 一条「有新版本」（步骤三，`discussion.ts` 的 `notifyNewVersion()`），推送者本人除外。
 */
function upload(state: Workspace, user: Identity, command: Upload, env: Environment, run: Run) {
  if (!registeredTask(state, user, command)) register(state, user, command, run);
  const task = taskFor(state, command.taskId);
  demand(task.head === command.expectedHead, 'diverged', '此分支已分叉，请另存为新分支', { remoteHead: task.head });
  demand(!merged(state, task), 'state', '此分支已合并，请新建分支');
  // 起点就是任务头，而任务头沿父链必然回到共同起点（建任务与每次上传都保持这一点），无需再回溯整条链
  const head = acceptWithinQuota(state, user, command.expectedHead, command.commits, run);
  task.head = head;
  // 版本作者（ADMIN-US-254）：上传的版本作者都是调用者
  if (!task.versionAuthors.includes(user.id)) task.versionAuthors.push(user.id);
  const prs = Object.values(state.prs).filter(item => item.taskId === task.id);
  for (const pr of prs) {
    pr.revision++;
    pr.candidateId = null;
  }
  const reviewing = prs.find(pr => pr.status === 'review');
  if (!reviewing) return { taskId: task.id, head, preview: null };
  const preview = generatePreview(state, user, reviewing, [], env, run);
  notifyNewVersion(state, user.id, reviewing, env);
  return {
    taskId: task.id,
    head,
    preview: { prId: reviewing.id, ...previewSummary(preview) },
    ...clearAutoMerge(reviewing, 'source-updated')
  };
}
/**
 * 清掉变更请求上的自动合并（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：来源有新版本（上传）、被撤回或被关闭（`pr_state`）时。之后重新进入审核中
 * 不恢复。结果里的 `autoMergeCleared`（变更请求、开启者与原因）进审计，引擎据它给开启者写「自动合并已失效」（`discussion.ts` 的
 * `notifyOutcome()`）；没有开启时什么都不加。
 *
 * @param pr - 变更请求（引擎的副本）
 * @param reason - 原因
 * @returns 要并进命令结果的一项
 */
function clearAutoMerge(pr: PullRequest, reason: Extract<AutoMergeLapse, 'source-updated' | 'withdrawn' | 'closed'>) {
  const flag = pr.autoMerge;
  if (flag === null) return {};
  pr.autoMerge = null;
  return { autoMergeCleared: { prId: pr.id, by: flag.by, reason } };
}
/**
 * 另存为新分支（C03）：已被接替的分支照样可以另存（ADMIN-US-256 AC#4 的出路之一），已归档、已删除的分支同样可以（ADMIN-US-253 AC#16 的
 * 出路）。另存不是接替：新分支不继承接替关系（接替自为 null，「被谁接替」只在读取时现算，不随原分支带过来），也不继承原分支的状态（取初始
 * 状态）；起点与原起点沿用原分支的——新分支上的版本接在原分支的版本链上，原起点仍是这段内容第一次更新之前的起点。
 */
function fork(state: Workspace, user: Identity, command: Extract<Command, { type: 'fork' }>, run: Run) {
  const original = taskFor(state, command.taskId);
  forkTask(state, user, original);
  demand(!state.tasks[command.id], 'exists', '分支标识已存在');
  // 分叉起点必须落在原任务头到共同起点（含）之间
  demand(preloaded(run.facts.path, 'fork path').has(command.expectedHead), 'ancestry', '无法确认分叉起点');
  const head = acceptWithinQuota(state, user, command.expectedHead, command.commits, run);
  state.tasks[command.id] = {
    id: command.id,
    name: command.name,
    ownerId: user.id,
    base: original.base,
    head,
    originTaskId: original.id,
    succeededFrom: null,
    originBase: original.originBase,
    ...initialState,
    // 另存出来的分支带着原分支的版本：版本作者并入原分支的名单（ADMIN-US-254）
    ...initialLists(user.id, [...original.versionAuthors, ...authorsOf(command.commits)])
  };
  return { taskId: command.id, head };
}
/**
 * 接替登记的校验（ADMIN-US-256，契约 C09），规划与执行共用，全部按事务内读到的状态：调用者是被接替分支的所有者且有 edit（forbidden，
 * 管理员不例外）；新分支标识没被占用（exists：换幂等键重发同一新分支标识落在这里，重试必须沿用幂等键）；被接替分支的头就是预期头
 * （diverged，带回云端头）；被接替分支没有合并（state）、没有被接替过（state，带接替分支）；名下有进行中的变更请求时照常接替，变更请求
 * 改指接替分支（ADMIN-US-257 步骤二）；接替分支的来源链没有超过深度上限（limit：接替分支比被接替分支多一层来源，超过
 * `lineageLimit` 层的分支合并与一键合并都以 `limit` 拒绝，不登记一条永远无法合并的分支；默认做法，待产品确认）。已归档、已删除的分支
 * 同样以 state 拒绝（ADMIN-US-253）。来源链由加载按深度上限预读（`scope.ts`）。
 *
 * @returns 被接替的分支
 */
function succeedGuards(state: Workspace, user: Identity, command: Succeed): Task {
  const original = taskFor(state, command.taskId);
  editTask(state, user, original);
  demand(!state.tasks[command.id], 'exists', '分支标识已存在');
  demand(original.head === command.expectedHead, 'diverged', '此分支已分叉，请另存为新分支', {
    remoteHead: original.head
  });
  demand(!merged(state, original), 'state', '此分支已合并，请新建分支');
  assertNotSucceeded(original);
  assertOpen(original);
  demand(
    !lineageTooLong([command.id, ...lineageOf(state.tasks, original.id)]),
    'limit',
    '来源链已达 100 层上限，不能再更新：更新后的分支将无法合并',
    { limit: lineageLimit }
  );
  return original;
}
/**
 * 接替登记（ADMIN-US-256）：新起点在主干的第一父链上、且不早于被接替分支的起点（ancestry）；版本链不空时走 {@link acceptChain} 的全部校验
 * （普通版本、单父且第一个接在新起点上、作者是调用者、已存在的版本不能接管、前像核对），为空时接替分支的头就是新起点（不产生空版本）。
 * 插入接替分支的登记行与引用：名称与所有者取被接替分支的，接替自写被接替分支，原起点取被接替分支的原起点、没有则取它的起点；被接替分支的
 * 行与引用都不动（「被谁接替」只在读取时现算）。结果带新旧分支与新旧起点，引擎写下的审计因此自足。ADMIN-US-248 交付后在
 * {@link acceptChain} 之前接配额判定。
 *
 * 被接替分支有进行中的变更请求时（至多一条，ADMIN-US-257 步骤二）：同一事务里把它改指接替分支、修订号加一、当前合并预览清空（写法同
 * {@link upload} 让预览过期），批准因此一律不再计入、需要重新生成合并预览；退回修改与必须处理的讨论按变更请求保留。订阅者与给过结论的审核者
 * 各收到一条通知（操作者本人除外）。结果另带改指的变更请求（没有时为 null），审计按它归到这条变更请求名下。
 */
function succeed(state: Workspace, user: Identity, command: Succeed, env: Environment, run: Run) {
  const original = succeedGuards(state, user, command);
  demand(run.facts.onMain === true, 'ancestry', '新起点不在主干的历史上');
  demand(run.facts.descends === true, 'ancestry', '新起点早于分支原来的起点');
  const head =
    command.commits.length ? acceptWithinQuota(state, user, command.base, command.commits, run) : command.base;
  const originBase = original.originBase ?? original.base;
  state.tasks[command.id] = {
    id: command.id,
    name: original.name,
    ownerId: original.ownerId,
    base: command.base,
    head,
    originTaskId: null,
    succeededFrom: original.id,
    originBase,
    ...initialState,
    // 审核资格名单并入接替分支（ADMIN-US-257 步骤一，C05 修订第 ① 项）：重放出的版本只记在接替者名下，原分支的历任所有者与版本作者
    // 靠这一步带过来；连续接替时逐次并入，名单覆盖整条接替链
    pastOwners: [...new Set([...original.pastOwners, original.ownerId])],
    versionAuthors: [...new Set([...original.versionAuthors, ...authorsOf(command.commits)])]
  };
  const pr = Object.values(state.prs).find(item => item.taskId === original.id && ongoing(item));
  if (pr) {
    pr.taskId = command.id;
    pr.revision++;
    pr.candidateId = null;
    notifySucceeded(state, user.id, pr, env);
  }
  const trace = traceSuccession(state, user, command, original, pr?.id ?? null, run, env);
  return {
    taskId: command.id,
    head,
    succeededFrom: original.id,
    base: command.base,
    previousBase: original.base,
    originBase,
    prId: pr?.id ?? null,
    overrides: trace?.comparison.overrides ?? 0,
    mismatches: trace ? mismatchCount(trace.comparison) : 0,
    overridden: trace?.places ?? []
  };
}
/** 「与更新前相比」三类不一致的总处数。 */
const mismatchCount = (comparison: TaskComparison) =>
  comparison.counts.added + comparison.counts.missing + comparison.counts.changed;
/**
 * 一处覆盖在审计里的位置（ADMIN-US-259 AC#2）：记录与字段，加上写入时的记录名称两部分，取接替分支头的那一行，记录被删除时取起点的。
 */
function placeOf(state: Workspace, mark: OverrideMark, rows: readonly Records[]): OverridePlace {
  // 覆盖标注的记录取自起点与接替分支头的并集，两份内容都在 rows 里，找不到说明计算输入已损坏
  const row = rows.map(records => rowAt(records, mark.recordId)).find(item => item !== undefined);
  if (!row) throw new Error(`override mark without a row: ${mark.recordId}`);
  const name = recordNameParts(schemaModel(state.schema).entity(mark.entity), row);
  return { recordId: mark.recordId, entity: mark.entity, field: mark.field, ...name };
}
/**
 * 接替的留痕（ADMIN-US-257 步骤三）：服务端按自己存下的版本算出接替分支覆盖了主干的更新的处数（`overrides.ts` 的 `overridesOf()`，起算点是
 * 原起点）与「与更新前相比」的三类不一致（`compareUpdate()`），写一行只追加的比对；客户端不提交任何比对结果（命令里没有这些字段）。
 * 接替分支头的内容是新起点时的内容加上本次的版本。留痕输入读不到（被接替分支的头不经过它的起点）时不写，返回 null。
 */
function traceSuccession(
  state: Workspace,
  user: Identity,
  command: Succeed,
  original: Task,
  prId: string | null,
  run: Run,
  env: Environment
): { comparison: TaskComparison; places: OverridePlace[] } | null {
  const facts = preloaded(run.facts.comparison, 'succession trace');
  if (!facts) return null;
  const system = systemFieldOf(state.schema);
  const after = applyChanges(
    structuredClone(facts.target),
    command.commits.flatMap(commit => commit.units)
  );
  const marks = facts.trace ? overridesOf({ ...facts.trace, base: facts.target, head: after, system }) : [];
  const rows = [after, facts.target];
  const places = marks.slice(0, auditOverrideLimit).map(mark => placeOf(state, mark, rows));
  const overrides = marks.length;
  const comparison: TaskComparison = {
    taskId: command.id,
    fromId: original.id,
    prId,
    previousBase: original.base,
    base: command.base,
    overrides,
    ...compareSummary(compareUpdate({ base: facts.base, source: facts.source, target: facts.target, after, system })),
    actorId: user.id,
    at: env.now
  };
  state.comparisons = { ...state.comparisons, [command.id]: comparison };
  return { comparison, places };
}
/**
 * 改名、归档、恢复与删除（ADMIN-US-253，契约 C09「状态与转换」）。判定顺序固定，非所有者因此总是先得到 forbidden（AC#12 与契约矩阵），
 * 不会因为分支的状态或修订号先得到 state、stale：
 * 1. 分支存在（not_found），调用者是分支的当前所有者且有编辑权（forbidden，管理员与失去编辑权的所有者都不例外）；
 * 2. 已删除（删除不能撤销）、已合并、已被接替（带接替分支）的分支只读留档（state）；
 * 3. 状态修订号就是预期的（stale，带回当前修订号）：两台设备同时改，只有先到的生效；
 * 4. 各命令自己的前置（{@link transition}）。
 * 通过后写入新状态，修订号加一并记下操作者与时间；结果带变更前后的名称与归档状态，引擎写下的审计因此自足（不另建变更日志）。
 * 加载先锁分支引用、再读名下的变更请求（`scope.ts`），「归档与删除时没有进行中的变更请求」不会被并发的建变更请求、送审与重开打破。
 */
function branchState(state: Workspace, user: Identity, command: StateCommand, env: Environment) {
  const task = taskFor(state, command.taskId);
  editTask(state, user, task);
  demand(task.deletedAt === null, 'state', '此分支已删除');
  demand(!merged(state, task), 'state', '已合并的分支只读留档，不能改名、归档、恢复或删除');
  assertNotSucceeded(task);
  expected(task.stateRevision, command.expectedRevision);
  const before = { name: task.name, archived: task.archivedAt !== null };
  transition(state, task, command, env.now);
  task.stateRevision++;
  task.stateChangedAt = env.now;
  task.stateChangedBy = user.id;
  return {
    taskId: task.id,
    revision: task.stateRevision,
    before,
    after: { name: task.name, archived: task.archivedAt !== null, deleted: task.deletedAt !== null }
  };
}
/**
 * 四条命令各自的前置与改动（C09 的转换表）：改名不能对已归档的分支（先恢复），名称去掉首尾空白后存下；恢复只对已归档的分支有效；归档要求
 * 还没归档；归档与删除都要求名下没有进行中的变更请求（审核中的，或升级前遗留、未送审的——归档后上传与重开都被拒，它将既不能送审也无从
 * 处理），出路是先撤回；已归档的分支可以直接删除。
 */
function transition(state: Workspace, task: Task, command: StateCommand, now: number): void {
  if (command.type === 'rename_task') {
    demand(task.archivedAt === null, 'state', '此分支已归档，先恢复再改名');
    task.name = command.name.trim();
    return;
  }
  if (command.type === 'restore_task') {
    demand(task.archivedAt !== null, 'state', '此分支没有归档');
    task.archivedAt = null;
    return;
  }
  if (command.type === 'archive_task') demand(task.archivedAt === null, 'state', '此分支已归档');
  demand(
    !Object.values(state.prs).some(pr => pr.taskId === task.id && ongoing(pr)),
    'state',
    '分支有进行中的变更请求：先撤回变更请求'
  );
  if (command.type === 'archive_task') task.archivedAt = now;
  else task.deletedAt = now;
}
/**
 * 接受一条提交链（平台交换记录，`parseCommits()` 已按平台规则判过批次形状、服务端已复算过内容指纹）：
 * 每个提交都必须是普通提交（`normal`），唯一的父接上前一个（第一个接上 `start`，即任务头或分叉起点）。
 * 已存在的提交只做指纹相等与归属校验，不重复写入，归属以预加载的路径为准——同 ID 同指纹即同一个提交，幂等；
 * 同 ID 不同内容拒绝。新提交的作者必须是当前用户；单元必须符合当前的数据模式清单（实体、命名空间、记录字段与系统字段），
 * 并且能按顺序应用到父内容上：新增的记录原来不存在，修改与删除的记录原来存在且 `inversePatch` 与原值一致
 * （按落库形态核对，见 `applyVerified`），任一项不符整批以 `invalid` 拒绝、不写入。
 * 父内容只含新提交改动到的记录，由仓储按任务分叉以来的变更推导，成本与历史长度无关。
 * 新 ID 的提交不可能成环（此前没有任何提交引用它），所以不需要沿祖先链回溯环检测。
 */
/**
 * 写入新版本的三处（上传、另存为新分支、接替登记）共用：先按配额判定这次真正新增的版本（ADMIN-US-248，`quota.ts` 的 `assertQuota()`：
 * 存储、写入者的分支用量、主干版本数，超限整笔以 `limit` 拒绝），再接受版本链（{@link acceptChain}），最后记下用量。重发已接受的版本
 * 不重复计。
 */
function acceptWithinQuota(
  state: Workspace,
  user: Identity,
  start: string,
  commits: readonly Commit[],
  run: Run
): string {
  const known = preloaded(run.facts.existing, 'existing commits');
  const fresh = commits.filter(commit => !known.has(commit.commitId));
  assertQuota(state, user.id, fresh, run.quota, run.effects);
  const head = acceptChain(state, user, start, commits, run);
  recordUsage(state, fresh, user.id);
  return head;
}
function acceptChain(state: Workspace, user: Identity, start: string, commits: readonly Commit[], run: Run): string {
  demand(commits.length > 0 && commits.length <= commitBatchLimit, 'invalid', '一次推送需要 1～100 个版本');
  const known = new Map(preloaded(run.facts.existing, 'existing commits'));
  const path = preloaded(run.facts.path, 'commit ancestry');
  const content = structuredClone(preloaded(run.facts.content, 'parent content'));
  const model = schemaModel(state.schema);
  let head = start;
  for (const commit of commits) {
    demand(commit.kind === 'normal', 'invalid', '分支上的版本必须是普通版本');
    demand(commit.parentIds.length === 1 && commit.parentIds[0] === head, 'ancestry', '版本的父链不连续');
    const existing = known.get(commit.commitId);
    demand(
      !existing || existing.contentFingerprint === commit.contentFingerprint,
      'idempotency',
      '相同版本 ID 不能修改内容或作者'
    );
    demand(existing || commit.authorId === user.id, 'forbidden', '新版本的作者必须是当前用户');
    demand(!existing || path.has(commit.commitId), 'ancestry', '不能接管其他分支的版本');
    if (!existing) {
      assertChangesFit(state.schema, commit.units);
      demand(content, 'ancestry', '找不到可信共同起点');
      applyVerified(content, commit.units, model);
      known.set(commit.commitId, {
        id: commit.commitId,
        parentIds: [...commit.parentIds],
        kind: commit.kind,
        authorId: commit.authorId,
        message: commit.message,
        createdAt: commit.createdAt,
        contentFingerprint: commit.contentFingerprint
      });
      run.effects.commits.push({ record: structuredClone(commit), candidateId: null });
    }
    head = commit.commitId;
  }
  return head;
}
