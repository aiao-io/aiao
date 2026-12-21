import type { Command, Workspace } from '../model.js';
import { mayManagePr } from './access.js';
import type { WorkspaceLoader } from './store.js';
import { liftedCommandTypes, type LiftedCommandType } from './team-errors.js';

/**
 * 锁定之后发现需要的行集合变了（例如上传锁定任务名下的 PR 之后、取得任务引用之前，又有人在这个任务上建了 PR），
 * 已取得的锁不够覆盖新行，又不能逆着锁顺序补锁。仓储收到它就回滚整个事务并从头重试。
 */
export class RetryCommand extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'RetryCommand';
  }
}

/** 经平台引擎执行的命令（阶段 C 的 S5 起由命令入口交给平台，这里的取锁只剩内存引擎的单元测试用）。 */
type LiftedType = LiftedCommandType;
/** 阶段 C 起仍由 Admin 引擎执行的 16 种命令（构建计划 §4.5）。 */
type AdminOnlyType = Exclude<Command['type'], LiftedType>;
type Gatherer<K extends Command['type']> = (
  loader: WorkspaceLoader,
  command: Extract<Command, { type: K }>,
  user: { id: string }
) => Promise<void>;
type Gatherers<T extends Command['type']> = { [K in T]: Gatherer<K> };

const nothing = () => Promise.resolve();
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * 生成合并预览要读的讨论：变更请求的全部讨论线程（不加锁，变更请求行已锁定，改线程的命令都先锁它），以及已解决的必须处理线程所锚定的
 * 历史预览（重新打开线程时比较），外加 `also` 里另要读的预览。
 */
async function discussion(loader: WorkspaceLoader, prId: string, also: readonly string[] = []) {
  await loader.prThreads(prId);
  const anchored = Object.values(loader.state.threads)
    .filter(
      thread => thread.prId === prId && thread.required && thread.resolved && thread.candidateId && thread.recordId
    )
    .map(thread => thread.resolvedCandidateId ?? thread.candidateId!);
  await loader.candidates([...new Set([...anchored, ...also])]);
}
/**
 * 上传：锁定任务名下的全部 PR（上传要让它们的候选过期）→ 共享引用加共享锁（推导父内容要读共享记录并沿共享分支回退，
 * 期间合并不能推进）→ 锁定任务引用 → 确认这期间没有新建 PR。有审核中的 PR 时它的预览在同一事务里重新生成（ADMIN-US-262），
 * 另读它的讨论与历史预览（同生成候选），以及它的审核记录（「有新版本」写给批准或退回修改过的审核者；改审核记录的命令都先锁 PR 行）。
 */
async function upload(loader: WorkspaceLoader, command: Extract<Command, { type: 'upload' }>) {
  const locked = await loader.lockTaskPrs(command.taskId);
  await loader.sharedRef('share');
  await loader.task(command.taskId, 'update');
  if (!sameIds(locked, await loader.taskPrIds(command.taskId))) throw new RetryCommand('PRs of the task changed');
  const reviewing = Object.values(loader.state.prs).find(pr => pr.taskId === command.taskId && pr.status === 'review');
  if (!reviewing) return;
  await discussion(loader, reviewing.id);
  await loader.prReviews(reviewing.id);
}
/**
 * 送审（ADMIN-US-262）：照上传的写法，锁定任务名下的全部 PR → 共享引用加共享锁（读主干内容期间不许合并推进）→ 锁定任务引用 →
 * 确认这期间没有新建 PR（两个标签页同时送审因此只成一条，后到的重来一次，看到已有的那条）→ 读请求里的标识（判重）；
 * 送审升级前的草稿时另读它的讨论、历史预览与审核记录（「被请求审核」的收件人按审批阶段的进度算）。
 */
async function submit(loader: WorkspaceLoader, command: Extract<Command, { type: 'submit' }>) {
  const locked = await loader.lockTaskPrs(command.taskId);
  await loader.sharedRef('share');
  await loader.task(command.taskId, 'update');
  if (!sameIds(locked, await loader.taskPrIds(command.taskId))) throw new RetryCommand('PRs of the task changed');
  await loader.prs([command.id]);
  const draft = Object.values(loader.state.prs).find(pr => pr.taskId === command.taskId && pr.status === 'draft');
  if (!draft) return;
  await discussion(loader, draft.id);
  await loader.prReviews(draft.id);
}
/**
 * 一键合并到主干（ADMIN-US-262 步骤四）：取合并的加锁集合与顺序，最前面加上上传的写法——锁定任务名下的全部 PR → 锁定共享引用（写主干）→
 * 任务引用加共享锁（合并期间分支不许推进）→ 确认这期间没有新建 PR（两次一键合并、或一键合并与送审同时发生时只成一条，后到的重来一次，
 * 看到已合并或进行中的那一条）。变更请求由服务端新建，不用读请求里的标识。治理行的共享锁由 {@link gather} 先取：改主干保护与成员命令
 * 持排他锁，先提交的一方决定这条命令按哪份策略与授权裁决。分支的来源链（AC#14）在取行锁之前一次读完（`taskLineage()`，最多读到深度上限，
 * RV-01a239c809df74599b501219fa5b274d：持有主干排他锁的时长不随来源链深度增长）；锁内不加锁地按标识一起读来源分支名下的 PR，以及这些分支
 * 名下各条 PR 的审核记录与必须处理的讨论（步骤五，AC#13：退回修改与必须处理的讨论按分支拦截，撤回的那几条上的同样算），往返次数与深度无关。
 * 只多读不多锁：新的退回修改与必须处理讨论只能记在进行中的 PR 上，这条分支上的已被锁住；来源分支上与本次并发写下的，按「在本次提交之后生效」
 * 处理（同合并不加锁地读分支名下其余几条的口径）。
 */
async function mergeBranch(loader: WorkspaceLoader, command: Extract<Command, { type: 'merge_branch' }>) {
  const branches = await loader.taskLineage(command.taskId);
  // 分支不存在（在读来源链之后才建出来的，按这条命令在先处理）：不取锁，引擎以 not_found 拒绝
  if (!branches.length) return;
  const locked = await loader.lockTaskPrs(command.taskId);
  await loader.sharedRef('update');
  await loader.task(command.taskId, 'share');
  if (!sameIds(locked, await loader.taskPrIds(command.taskId))) throw new RetryCommand('PRs of the task changed');
  await loader.taskPrs(branches.slice(1));
  await loader.taskReviews(branches);
  await loader.requiredThreads(branches);
}
/**
 * 改 PR 状态：锁定 PR →（改为待审核时）共享引用加共享锁 → 锁定其任务引用（与建 PR、重开同一任务的其他 PR 串行）→ 读该任务名下的全部 PR。
 * 改为待审核要在同一事务里生成合并预览（ADMIN-US-262），读主干内容期间不许合并推进，最后另读讨论、历史预览与审核记录
 * （「被请求审核」的收件人按审批阶段的进度算）。
 */
async function prState(loader: WorkspaceLoader, command: Extract<Command, { type: 'pr_state' }>) {
  const taskId = await loader.prTask(command.prId);
  await loader.lockPrs([command.prId]);
  if (taskId === undefined) return;
  const reopening = command.status === 'review';
  if (reopening) await loader.sharedRef('share');
  await loader.task(taskId, 'update');
  await loader.taskPrs([taskId]);
  if (!reopening) return;
  await discussion(loader, command.prId);
  await loader.prReviews(command.prId);
}
/**
 * 生成候选：锁定 PR → 共享引用加共享锁（读共享内容期间不许合并推进）→ 来源任务、讨论与重新打开线程要比较的历史候选。
 * 调用者不能管理这条 PR（只持有 review，只能刷新待刷新的预览）时另读当前预览，判断它是否仍是当前的；能管理的成员不多读。
 */
async function candidate(
  loader: WorkspaceLoader,
  command: Extract<Command, { type: 'candidate' }>,
  user: { id: string }
) {
  await loader.lockPrs([command.prId]);
  const pr = loader.state.prs[command.prId];
  if (!pr) return;
  await loader.sharedRef('share');
  await loader.task(pr.taskId, 'none');
  const refresh =
    (!mayManagePr(loader.state, user, pr) || loader.state.policy.keepApprovals === true) && pr.candidateId !== null;
  await discussion(loader, pr.id, refresh ? [pr.candidateId!] : []);
}
/**
 * 审核：锁定 PR → 来源任务、该 PR 的审核记录与所审的候选；共享头只用来判断候选是否当前，读最新已提交值即可。PR 开启了自动合并
 * （ADMIN-US-263 AC#6）而这是一次批准时，批准可能在同一事务里合并：锁住 PR 之后读到标记，再按合并的集合与顺序取其余的锁
 * （{@link mergeRows}：主干引用排他锁先于来源分支引用的共享锁，讨论、来源链上的 PR、审核记录与必须处理的讨论）。来源链在取主干锁之前读完。
 */
async function review(loader: WorkspaceLoader, command: Extract<Command, { type: 'review' }>) {
  await loader.lockPrs([command.prId]);
  const pr = loader.state.prs[command.prId];
  if (!pr) return;
  if (pr.autoMerge !== null && command.decision === 'approve') {
    const branches = await loader.taskLineage(pr.taskId);
    await mergeRows(loader, pr.id, pr.taskId, command.candidateId === null ? [] : [command.candidateId], branches);
    return;
  }
  await loader.task(pr.taskId, 'none');
  await loader.prReviews(pr.id);
  if (command.candidateId !== null) await loader.candidates([command.candidateId]);
  await reviewedBases(loader, pr.id);
}
/**
 * 合并在锁定 PR 之后要取的锁与读的行（合并、批准并合并与批准时的自动合并共用）：锁定共享引用 → 来源任务引用加共享锁 → 候选与这条 PR 的
 * 讨论线程，再不加锁地按标识一起读来源链上各条分支名下的全部 PR、各条的审核记录与必须处理的讨论。
 */
async function mergeRows(
  loader: WorkspaceLoader,
  prId: string,
  taskId: string,
  candidates: readonly string[],
  branches: readonly string[]
) {
  await loader.sharedRef('update');
  await loader.task(taskId, 'share');
  await loader.candidates(candidates);
  await loader.prThreads(prId);
  await loader.taskPrs(branches);
  await loader.taskReviews(branches);
  await loader.requiredThreads(branches);
  await reviewedBases(loader, prId);
}
/** 只按当前变更请求各审核者的最近一次批准读历史基准。 */
async function reviewedBases(loader: WorkspaceLoader, prId: string): Promise<void> {
  if (loader.state.policy.keepApprovals !== true) return;
  const latest = new Map<string, (typeof loader.state.reviews)[number]>();
  for (const review of loader.state.reviews)
    if (review.prId === prId && review.decision !== 'dismiss') latest.set(review.reviewerId, review);
  const ids = [
    ...new Set(
      [...latest.values()].flatMap(review =>
        review.decision === 'approve' && review.candidateId ? [review.candidateId] : []
      )
    )
  ];
  if (ids.length) await loader.approvalBases(prId, ids);
}

/**
 * 撤销阻塞意见（ADMIN-US-262 AC#13：退回修改按分支判定，被撤销的要按分支仍生效；已关闭的 PR 上撤销要求分支还没合并）：照一键合并的写法，
 * 锁定 PR 所在任务名下的全部 PR → 任务引用加共享锁 → 确认这期间没有新建 PR → 读这些 PR 的审核记录。锁住全部 PR，撤销才与这条分支上任一条的
 * 审核（只锁它所审的那一条）有共同的行锁、彼此串行：只锁撤销所在的那一条时，撤销按读到的旧审核记录裁决，写入却可能排在同一审核者在另一条上
 * 新的退回修改之后，按分支判定时把它一并解除（RV-01a2395349f87ff396e9b055e80350a7）。任务引用的共享锁挡住期间新建 PR（建 PR 与送审都排他锁
 * 任务引用）。最后读这些 PR（已合并的除外）当前指向的合并预览（ADMIN-US-263：在这条分支任一条的当前预览上手动填写过取值的人不能撤销
 * 阻塞意见，退回修改按分支拦着它们）：生成预览的命令都先锁所在的 PR，所以读到的就是本次裁决时各条的当前预览。
 */
async function dismiss(loader: WorkspaceLoader, command: Extract<Command, { type: 'dismiss' }>) {
  const taskId = await loader.prTask(command.prId);
  if (taskId === undefined) return;
  const locked = await loader.lockTaskPrs(taskId);
  await loader.task(taskId, 'share');
  if (!sameIds(locked, await loader.taskPrIds(taskId))) throw new RetryCommand('PRs of the task changed');
  await loader.taskReviews([taskId]);
  const previews = Object.values(loader.state.prs)
    .filter(pr => pr.taskId === taskId && pr.status !== 'merged')
    .flatMap(pr => (pr.candidateId === null ? [] : [pr.candidateId]));
  await loader.candidates(previews);
}
/**
 * 合并：取锁之前先读 PR 所属的任务（不可变）与分支的来源链（AC#14，`taskLineage()` 一次读完、最多读到深度上限，
 * RV-01a239c809df74599b501219fa5b274d：持有主干排他锁的时长不随来源链深度增长）→ 锁定 PR → 锁定共享引用 → 来源任务引用加共享锁 → 候选与
 * 这条 PR 的讨论线程，再不加锁地按标识一起读这些分支名下的全部 PR、各条的审核记录与必须处理的讨论（ADMIN-US-262 AC#13：退回修改与必须处理的
 * 讨论按分支拦截），往返次数与深度无关。锁的集合与顺序不变：新的退回修改与必须处理讨论只能记在进行中的 PR 上，这条分支至多一条进行中的，就是
 * 锁住的这条；任务引用的共享锁挡住期间新建 PR（送审先锁任务名下的 PR，再排他锁任务引用）。PR 不存在时不取锁，引擎以 not_found 拒绝。
 */
async function merge(loader: WorkspaceLoader, command: { prId: string; candidateId: string }) {
  const taskId = await loader.prTask(command.prId);
  if (taskId === undefined) return;
  const branches = await loader.taskLineage(taskId);
  await loader.lockPrs([command.prId]);
  const pr = loader.state.prs[command.prId];
  if (!pr) return;
  await mergeRows(loader, pr.id, pr.taskId, [command.candidateId], branches);
}

/** 每种上移命令要加载与加锁的行（内存引擎的单元测试用，阶段 C 的 S5 起 PostgreSQL 上经平台引擎执行）。 */
const liftedGatherers: Gatherers<LiftedType> = {
  policy: nothing,
  schema: nothing,
  upload,
  pr: async (loader, command) => {
    // 锁定任务引用后再读任务名下的 PR：建 PR 与重开 PR 都先锁任务引用，「每个任务至多一个打开的 PR」因此不会被并发打破
    await loader.task(command.taskId, 'update');
    await loader.taskPrs([command.taskId]);
    await loader.prs([command.id]);
  },
  submit,
  merge_branch: mergeBranch,
  pr_state: prState,
  candidate,
  review,
  dismiss,
  merge,
  // 批准并合并（ADMIN-US-263 AC#5）：取合并的集合与顺序——批准要的 PR 行锁、来源分支、审核记录与所审的预览都在其中
  approve_merge: merge,
  // 自动合并的开关：只改 PR 行，锁定它并读来源分支（开启时记下来源头）
  auto_merge: async (loader, command) => {
    await loader.lockPrs([command.prId]);
    const pr = loader.state.prs[command.prId];
    if (pr) await loader.task(pr.taskId, 'none');
  }
};

// ———————————————————————————————— Admin 专属命令：平台的锁顺序（构建计划 C10、§6） ————————————————————————————————

/** 共享锁这些成员的行（去重、按用户标识）：调用者，以及移交的接收方与讨论里被提及的人。别的成员不锁。 */
const members = (loader: WorkspaceLoader, ...userIds: readonly string[]) =>
  loader.lockMembers([...new Set(userIds)].sort());

/** 按引用名的顺序排他锁这些分支的引用（`tasks/<分支>`，平台的 `lockRef()`）并读分支：两条命令按同一顺序取引用锁，不会互相等待成环。 */
async function lockBranches(loader: WorkspaceLoader, taskIds: readonly string[]): Promise<void> {
  for (const taskId of [...new Set(taskIds)].sort()) await loader.task(taskId, 'update');
}

/**
 * 接替登记（ADMIN-US-256、ADMIN-US-257）：来源链在取任何锁之前一次读完（`taskLineage()`，最多读到深度上限，来源关系写定之后不变）→ 团队行
 * （平台的建 PR、送审、改指与合并都先锁它，被接替分支名下的变更请求集合在取锁之后不会变）→ 调用者的成员行 → 被接替分支名下的全部变更请求
 * （改指要改其中进行中的那一条）→ 主干的共享锁（核对新起点与推导父内容期间主干不能推进）→ 两条分支的引用按名字（与同一分支上的推送、
 * 再次接替串行；加载器在取锁之后另发一条语句读「被谁接替」与状态行）。进行中的那一条另读审核记录：给过结论的审核者收到通知。
 * 分支不存在时不取锁，引擎以 not_found 拒绝。
 */
async function succeed(loader: WorkspaceLoader, command: Extract<Command, { type: 'succeed' }>, user: { id: string }) {
  if (!(await loader.taskLineage(command.taskId)).length) return;
  await loader.lockTeam();
  await members(loader, user.id);
  await loader.lockTaskPrs(command.taskId);
  await loader.sharedRef('share');
  await lockBranches(loader, [command.taskId, command.id]);
  const ongoing = Object.values(loader.state.prs).find(
    pr => pr.taskId === command.taskId && (pr.status === 'draft' || pr.status === 'review')
  );
  if (ongoing) await loader.prReviews(ongoing.id);
}
/**
 * 改名（ADMIN-US-253）：调用者的成员行 → 分支引用（与同一分支上的推送、接替串行；状态行在取锁之后另发一条语句读）→ 名下的变更请求（不加锁，
 * 只读状态）。写回时按状态修订号比较交换。
 */
async function rename(loader: WorkspaceLoader, command: { taskId: string }, user: { id: string }) {
  await members(loader, user.id);
  await loader.task(command.taskId, 'update');
  await loader.taskPrs([command.taskId]);
}
/**
 * 归档、恢复、删除与移交（ADMIN-US-253、ADMIN-US-254）：团队行（平台的建 PR、送审与重开都先锁它，「归档与删除时没有进行中的变更请求」不会
 * 被并发打破；掌舵人与回避名单随所有者变，与变更请求命令串行）→ 涉及的成员行（调用者，发起移交时另有接收方）→ 分支名下的全部变更请求
 * （接收移交要把新所有者加进进行中那一条的订阅者）→ 分支引用（与同一分支上的推送串行：推送在引用锁之下另读状态行，看得到归档与删除）。
 */
async function branchState(
  loader: WorkspaceLoader,
  command: { taskId: string; toId?: string },
  user: { id: string }
): Promise<void> {
  await loader.lockTeam();
  await members(loader, user.id, ...(command.toId === undefined ? [] : [command.toId]));
  await loader.lockTaskPrs(command.taskId);
  await loader.task(command.taskId, 'update');
}
/**
 * 发起讨论：调用者与被提及的人 → 变更请求行（与平台的合并、审核同一把；合并读必须处理的讨论时它已提交或还没开始）→ 同 ID 的线程（判重）
 * 与锚定的候选；锚定到记录时再共享锁主干，推导锚点期间主干内容不变。
 */
async function thread(loader: WorkspaceLoader, command: Extract<Command, { type: 'thread' }>, user: { id: string }) {
  await members(loader, user.id, ...command.mentions);
  await loader.lockPrs([command.prId]);
  await loader.threads([command.id]);
  if (command.candidateId !== null) await loader.candidates([command.candidateId]);
  if (command.recordId !== null) await loader.sharedRef('share');
}
/** 回复、编辑评论、处理线程：经线程找到所属 PR（不可变，不加锁）→ 调用者（与被提及的人）→ 锁定 PR → 读线程与全部评论。 */
async function threadAction(
  loader: WorkspaceLoader,
  command: { threadId: string; mentions?: readonly string[] },
  user: { id: string }
): Promise<string | undefined> {
  const prId = await loader.threadPr(command.threadId);
  await members(loader, user.id, ...(command.mentions ?? []));
  if (prId === undefined) return undefined;
  await loader.lockPrs([prId]);
  await loader.threads([command.threadId]);
  return prId;
}
/**
 * 处理线程：同 {@link threadAction}；线程所在的 PR 已关闭时另读（不加锁）它的任务名下的全部 PR——处理讨论放宽到分支还没合并的已关闭 PR
 * （ADMIN-US-262 AC#13），要知道分支是否已合并。
 */
async function resolveThread(
  loader: WorkspaceLoader,
  command: Extract<Command, { type: 'resolve_thread' }>,
  user: { id: string }
) {
  const prId = await threadAction(loader, command, user);
  const pr = prId !== undefined && Object.hasOwn(loader.state.prs, prId) ? loader.state.prs[prId] : undefined;
  if (pr?.status === 'closed') await loader.taskPrs([pr.taskId]);
}

/** 每种 Admin 专属命令要加载与加锁的行，调用顺序就是加锁顺序（构建计划 §6）。 */
const adminGatherers: Gatherers<AdminOnlyType> = {
  task: async (loader, command, user) => {
    await members(loader, user.id);
    await loader.task(command.id, 'update');
  },
  fork: async (loader, command, user) => {
    // 推导父内容要读共享记录并沿主干回退：共享锁主干，期间合并不能推进；新分支的引用排他锁住名字，同标识的并发登记排在后面
    await members(loader, user.id);
    await loader.sharedRef('share');
    await loader.task(command.id, 'update');
    await loader.task(command.taskId, 'none');
  },
  succeed,
  rename_task: rename,
  archive_task: branchState,
  restore_task: branchState,
  delete_task: branchState,
  transfer_task: branchState,
  answer_transfer: branchState,
  cancel_transfer: branchState,
  thread,
  reply: (loader, command, user) => threadAction(loader, command, user).then(nothing),
  edit_comment: (loader, command, user) => threadAction(loader, command, user).then(nothing),
  resolve_thread: resolveThread,
  // 订阅只改 pull_meta 的订阅者：不锁平台的 PR 行，只锁 pull_meta 那一行（在全局顺序里排在变更请求行之后，持有它时不再等别的锁）
  subscribe: async (loader, command, user) => {
    await members(loader, user.id);
    await loader.lockPullMeta(command.prId);
  },
  read_notice: async (loader, command, user) => {
    await members(loader, user.id);
    await loader.notification(command.id, user.id);
  }
};

/**
 * 读一条上移命令要读的行（`team-command-extension.ts` 的命令扩展用，ADMIN-US-290 构建计划 §4.1 第 6 步）：与内存引擎同一组读取，守卫因此读到与现行相同的
 * 状态。命令入口交进来的加载器已按平台的锁顺序取好锁（团队行 → 成员行 → 变更请求行），这里的取锁调用由它换成不加锁的读。
 *
 * @param loader - 加载器
 * @param command - 上移命令
 * @param user - 调用者
 */
export function gatherLifted(
  loader: WorkspaceLoader,
  command: Extract<Command, { type: LiftedType }>,
  user: { id: string }
): Promise<void> {
  return (liftedGatherers[command.type] as Gatherer<LiftedType>)(loader, command, user);
}

const isLifted = (command: Command): command is Extract<Command, { type: LiftedType }> =>
  (liftedCommandTypes as readonly string[]).includes(command.type);

/**
 * 按命令加载并锁定它涉及的行，返回只含这些行的局部状态；工作区不存在时返回 undefined。
 * 先不加锁地读工作台与全部成员，再按平台的锁顺序（构建计划 §6）取这条命令要的锁，取锁之后才读回执：并发的同一请求排在同一把锁后面，
 * 读得到先到的那一条已提交的回执，原样返回而不是按「已存在」拒绝。所有裁决都读取锁之后的行，撤权一旦提交，后续命令必然按撤权后的
 * 成员关系裁决；撤权（平台的成员命令）本身要等在途的、锁了那名成员的命令提交。
 * 上移命令在内存引擎里照旧先读回执、再按原来的集合取锁（阶段 C 的 S5 起 PostgreSQL 上经平台引擎执行，见 `repository.ts`）。
 */
export async function gather(
  loader: WorkspaceLoader,
  user: { id: string },
  command: Command,
  now: number
): Promise<Workspace | undefined> {
  if (!(await loader.workbench())) return undefined;
  if (isLifted(command)) {
    if (await loader.receipt(command.operationId, now)) {
      if (command.type === 'upload') await loader.task(command.taskId, 'none');
      return loader.state;
    }
    await (liftedGatherers[command.type] as Gatherer<LiftedType>)(loader, command, user);
    return loader.state;
  }
  await (adminGatherers[command.type] as Gatherer<AdminOnlyType>)(loader, command, user);
  await loader.receipt(command.operationId, now);
  return loader.state;
}
