/**
 * @fileoverview 走平台的变更请求与工作台命令在写之前的 Admin 守卫（ADMIN-US-290 阶段 E2，构建计划 X6、X7、X21、§3.2、T19）：平台的钩子
 * `beforePullCommand` 在自己的锁（团队行 → 调用者的成员行 → 变更请求行）与查回执之后、任何校验与写入之前调用 {@link guardPullCommand}。
 *
 * 一条命令依次核对，第一个拒绝与阶段 C 的命令入口（`lifted-commands.ts`）调平台之前的那几步相同：
 * 1. 请求写明了是哪一种 Admin 操作（{@link adminMetaOf}）；Admin 从不直接发的平台命令一律拒绝；
 * 2. 请求体是翻译层（`team-commands/request.ts`）写得出的样子，翻回 Admin 命令之后按命令入口的字段规则（`input.ts`）核对；
 * 3. 一次读好守卫要的状态（{@link rulesOf}），留在这次尝试的暂存里，后面的钩子接着用；
 * 4. `team-rules.ts` 的守卫按 Admin 的先后判，Admin 编号的修订号在平台的锁之下核对。
 *
 * 只读：读状态不取锁，什么都不写。读哪些行与内存引擎、阶段 C 的命令入口是同一份（{@link gatherLifted}，从 `scope.ts` 搬来）。一键合并的
 * 冲突、检查与没有改动要等平台在同一步里生成预览之后才知道，不在这里。
 */
import {
  teamExtensionError,
  type TeamCommandHookContext,
  type TeamCommitUploadCommand,
  type TeamJsonObject,
  type TeamPullCommandCheck
} from '@aiao/rx-plugin-team/server';
import { demand, type Command, type Identity, type Workspace } from '../model.js';
import { platformMetaTypes } from '../team-commands/families.js';
import { taskRef } from '../team-commands/request.js';
import { authorize, expected, mayManagePr, prFor } from './access.js';
import { parseCommand } from './input.js';
import { RetryCommand, type RefLock, type WorkspaceLoader } from './store.js';
import type { AdminCommandStore, GuardedRequest } from './team-app-store.js';
import { adminMessages, guarded, type LiftedCommandType } from './team-errors.js';
import { adminCommandOf, type AdminPullMeta, type FinishedPullCommand, type PullCommandInput } from './team-finish.js';
import { liftedGuards } from './team-rules.js';

// ———————————————————————————————————————— 守卫要读的行 ————————————————————————————————————————

/** 经平台引擎执行的一种命令要读的行。 */
type Gatherer<K extends LiftedCommandType> = (
  loader: WorkspaceLoader,
  command: Extract<Command, { type: K }>,
  user: { id: string }
) => Promise<void>;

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
 * 看到已合并或进行中的那一条）。变更请求由服务端新建，不用读请求里的标识。治理行的共享锁由 `scope.ts` 的 `gather()` 先取：改主干保护与成员命令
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
const liftedGatherers: { readonly [K in LiftedCommandType]: Gatherer<K> } = {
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

/**
 * 读一条上移命令要读的行（ADMIN-US-290 构建计划 §4.1 第 6 步）：内存引擎（`scope.ts` 的 `gather()`）、阶段 C 的命令入口与平台的钩子是同一组
 * 读取，守卫因此读到相同的状态。后两者的锁已按平台的顺序取好（团队行 → 成员行 → 变更请求行），取锁的调用换成不加锁的读（{@link rulesOf}）。
 *
 * @param loader - 加载器
 * @param command - 上移命令
 * @param user - 调用者
 */
export function gatherLifted(
  loader: WorkspaceLoader,
  command: Extract<Command, { type: LiftedCommandType }>,
  user: { id: string }
): Promise<void> {
  return (liftedGatherers[command.type] as Gatherer<LiftedCommandType>)(loader, command, user);
}

/**
 * 内存引擎同一组读取在命令入口与平台的钩子里的样子（{@link gatherLifted}）：锁已按平台的顺序取好，取锁的调用换成不加锁的读，其余原样委托。
 */
class UnlockedLoader implements WorkspaceLoader {
  readonly #inner: WorkspaceLoader;
  get state() {
    return this.#inner.state;
  }
  constructor(inner: WorkspaceLoader) {
    this.#inner = inner;
  }
  workbench() {
    return this.#inner.workbench();
  }
  lockTeam() {
    return Promise.resolve();
  }
  lockMembers() {
    return Promise.resolve();
  }
  receipt(operationId: string, now: number) {
    return this.#inner.receipt(operationId, now);
  }
  lockPrs(ids: readonly string[]) {
    return this.#inner.prs(ids);
  }
  async lockTaskPrs(taskId: string) {
    const ids = await this.#inner.taskPrIds(taskId);
    await this.#inner.prs(ids);
    return ids;
  }
  lockPullMeta(prId: string) {
    return this.#inner.prs([prId]);
  }
  taskPrIds(taskId: string) {
    return this.#inner.taskPrIds(taskId);
  }
  prs(ids: readonly string[]) {
    return this.#inner.prs(ids);
  }
  taskPrs(taskIds: readonly string[]) {
    return this.#inner.taskPrs(taskIds);
  }
  sharedRef(lock: RefLock) {
    void lock;
    return this.#inner.sharedRef('none');
  }
  task(id: string, lock: RefLock) {
    void lock;
    return this.#inner.task(id, 'none');
  }
  taskLineage(taskId: string) {
    return this.#inner.taskLineage(taskId);
  }
  threads(ids: readonly string[]) {
    return this.#inner.threads(ids);
  }
  prThreads(prId: string) {
    return this.#inner.prThreads(prId);
  }
  prReviews(prId: string) {
    return this.#inner.prReviews(prId);
  }
  taskReviews(taskIds: readonly string[]) {
    return this.#inner.taskReviews(taskIds);
  }
  requiredThreads(taskIds: readonly string[]) {
    return this.#inner.requiredThreads(taskIds);
  }
  candidates(ids: readonly string[]) {
    return this.#inner.candidates(ids);
  }
  approvalBases(prId: string, ids: readonly string[]) {
    return this.#inner.approvalBases(prId, ids);
  }
  notification(id: string, userId: string) {
    return this.#inner.notification(id, userId);
  }
  threadPr(threadId: string) {
    return this.#inner.threadPr(threadId);
  }
  prTask(prId: string) {
    return this.#inner.prTask(prId);
  }
}

/**
 * 守卫要读的状态（阶段 C 的命令入口与平台的钩子共用）：锁已由调用方或平台取好，这里只读，见 {@link gatherLifted}。
 *
 * @param loader - 已读过工作台的加载器
 * @param command - 上移命令
 * @param user - 调用者
 * @returns 加载器的局部状态（不是副本）
 */
export async function rulesOf(
  loader: WorkspaceLoader,
  command: Extract<Command, { type: LiftedCommandType }>,
  user: { id: string }
): Promise<Workspace> {
  await gatherLifted(new UnlockedLoader(loader), command, user);
  return loader.state;
}

// ———————————————————————————————————————— 请求写明的 Admin 操作（X6） ————————————————————————————————————————

type AdminType = FinishedPullCommand['type'];
type MetaKey = Exclude<keyof AdminPullMeta, 'type'>;

/** `meta.admin` 里各项怎么算合法。 */
const metaRules: Readonly<Record<MetaKey, (value: unknown) => boolean>> = {
  fingerprint: value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
  revision: value => Number.isSafeInteger(value) && Number(value) >= 0,
  expectedSource: value => typeof value === 'string',
  target: value => value === 'shared'
};
/** 每种命令的 `meta.admin` 在命令名与指纹之外恰好带哪几项；一步转换里送审一条草稿的另带草稿的修订号。 */
const metaKeys: Readonly<Record<AdminType, readonly MetaKey[]>> = {
  pr: ['target'],
  submit: ['expectedSource'],
  merge_branch: ['expectedSource'],
  pr_state: ['revision'],
  candidate: ['revision'],
  review: ['expectedSource'],
  dismiss: [],
  merge: [],
  approve_merge: [],
  auto_merge: ['revision'],
  policy: []
};

/** 用户看到的分支头在 `meta.admin` 与请求体里各写了一份，要相同。 */
const sameSource = (meta: AdminPullMeta, input: TeamJsonObject) => input['expectedSourceHead'] === meta.expectedSource;
/** 写明的命令与请求体对得上：送审不能是撤回或关闭，撤销阻塞意见与批准、退回修改分得开。不在表里的不用核对。 */
const agreements: Readonly<Partial<Record<AdminType, (meta: AdminPullMeta, input: TeamJsonObject) => boolean>>> = {
  submit: (meta, input) => sameSource(meta, input) && (!Object.hasOwn(input, 'to') || input['to'] === 'review'),
  merge_branch: sameSource,
  review: (_meta, input) => input['verdict'] !== 'dismiss',
  dismiss: (_meta, input) => input['verdict'] === 'dismiss'
};

const isObject = (value: unknown): value is TeamJsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `meta.admin` 是不是这种平台命令收的、形状与请求体都对得上的一份。 */
function isLegalMeta({ name, input }: TeamPullCommandCheck, value: unknown): value is AdminPullMeta {
  const legal: readonly unknown[] = platformMetaTypes[name];
  if (!isObject(value) || !legal.includes(value['type'])) return false;
  const meta = value as unknown as AdminPullMeta;
  const promoted: readonly MetaKey[] = name === 'transition' && meta.type === 'submit' ? ['revision'] : [];
  const keys: readonly MetaKey[] = ['fingerprint', ...metaKeys[meta.type], ...promoted];
  return (
    Object.keys(value).length === keys.length + 1 &&
    keys.every(key => metaRules[key](value[key])) &&
    (agreements[meta.type]?.(meta, input) ?? true)
  );
}

/**
 * 取出请求里的 `meta.admin`（构建计划 X6）：平台的命令入口谁都能直接调，不带它、写的不是这种平台命令收的 Admin 命令，或与请求体对不上的
 * 都拒绝；平台的改标题、转草稿、关闭、重开、改指来源与登记数据模式 Admin 从不经命令入口发，一律拒绝。
 *
 * @param check - 平台交来的命令
 * @returns 形状已核对过的 `meta.admin`
 * @throws TeamCommitError `forbidden`（`ext:admin_path`）、`invalid`（`ext:admin_meta`）
 */
export function adminMetaOf(check: TeamPullCommandCheck): AdminPullMeta {
  if (platformMetaTypes[check.name].length === 0)
    throw teamExtensionError('forbidden', 'ext:admin_path', adminMessages.adminPath);
  const { meta } = check.input;
  const declared = isObject(meta) ? meta['admin'] : undefined;
  if (!isLegalMeta(check, declared)) throw teamExtensionError('invalid', 'ext:admin_meta', adminMessages.adminMeta);
  return declared;
}

type UploadMeta = Pick<TeamCommitUploadCommand, 'expectedHead' | 'meta'>;

/** 推送的 `meta.admin`：命令名与指纹；只有登记分支、请求体的预期头是 null 时可以另写命令自己的预期头。 */
function isUploadMeta({ expectedHead, meta }: UploadMeta, value: unknown): value is { readonly fingerprint: string } {
  if (!isObject(value) || value['type'] !== 'upload' || !metaRules.fingerprint(value['fingerprint'])) return false;
  if (!Object.hasOwn(value, 'expectedHead')) return Object.keys(value).length === 2;
  const registering = expectedHead === null && isObject(meta?.['register']);
  return registering && typeof value['expectedHead'] === 'string' && Object.keys(value).length === 3;
}

/**
 * 取出推送里 `meta.admin` 的请求指纹（X6）：推送的平台命令只有一种，`meta.admin` 恰好写明命令名与指纹。登记分支时请求体的预期头是 null，
 * 命令的预期头不是声明的起点就另写在这里（翻译层的 `upload`），`adminUploadOf()` 据它核对；别的时候写了它即拒绝。
 *
 * @param command - 平台解析过的推送
 * @returns Admin 请求的指纹
 * @throws TeamCommitError `invalid`（`ext:admin_meta`）
 */
export function uploadFingerprintOf(command: UploadMeta): string {
  const declared = command.meta?.['admin'];
  if (!isUploadMeta(command, declared)) throw teamExtensionError('invalid', 'ext:admin_meta', adminMessages.adminMeta);
  return declared.fingerprint;
}

// ———————————————————————————————————————— 请求体翻回 Admin 命令 ————————————————————————————————————————

const carries = (input: TeamJsonObject, ...fields: readonly string[]) =>
  fields.every(field => Object.hasOwn(input, field));
/** 来源引用是一条分支；分支标识合不合法由命令的字段规则核对。 */
const fromBranch = ({ sourceRef }: TeamJsonObject) =>
  typeof sourceRef === 'string' && sourceRef.startsWith(taskRef(''));
/** 主干保护写的是压缩合并，每个阶段都带标识与前置。 */
const squashedStages = ({ policy }: TeamJsonObject) => {
  const { mergeMethod, stages } = policy as unknown as PolicyBody;
  return mergeMethod === 'squash' && stages.every(stage => stage.id !== undefined && stage.after !== undefined);
};
type PolicyBody = Extract<PullCommandInput, { policy: unknown }>['policy'];

/**
 * 平台当作可选、或另有取值，而翻译层写死的几项：缺了或写成别的，说明请求不是翻译出来的，翻回去的命令也不是这个请求要做的事（例如不是草稿的
 * 变更请求、改状态时顺带改标题、不压缩的合并方式）。不在表里的命令，平台的必填字段就是全部。
 */
const translated: Readonly<Partial<Record<AdminType, (input: TeamJsonObject) => boolean>>> = {
  pr: input => fromBranch(input) && carries(input, 'pullId', 'description') && input['draft'] === true,
  submit: input =>
    carries(input, 'to') ?
      carries(input, 'title', 'description') && !carries(input, 'resolutions')
    : fromBranch(input) && carries(input, 'pullId', 'description'),
  merge_branch: input => fromBranch(input) && carries(input, 'description'),
  pr_state: input =>
    ['title', 'description', 'resolutions', 'expectedSourceHead'].every(field => !carries(input, field)),
  policy: squashedStages
};

/**
 * 目标变更请求不存在时顶替它的一条：新生成的标识，状态里一定没有。平台的钩子不告诉命令指的是哪个标识，守卫照样按 Admin 的先后判——先报
 * 没有权限，再报「变更请求不存在」。
 */
const absentPull = (app: Pick<AdminCommandStore, 'newId'>) => ({
  pullId: app.newId(),
  sourceRef: taskRef(app.newId())
});

// ———————————————————————————————————————— 守卫 ————————————————————————————————————————

/** 钩子的上下文里守卫要用的：这次尝试的 Admin 存储（只读的即可）、分区与调用者。 */
export type GuardContext = Pick<TeamCommandHookContext<AdminCommandStore>, 'app' | 'partition' | 'userId'>;

/**
 * 守卫与修订号（X7）。改状态、生成预览与自动合并的开关按 Admin 编号的预期修订号判，已在各自的守卫里；送审一条草稿的 Admin 命令不带修订号
 * （阶段 C 的命令入口不核对它），翻译时读到的那个写在 `meta.admin.revision`，排在送审的守卫之后核对。
 */
function runGuards(state: Workspace, user: Identity, command: FinishedPullCommand, { revision }: AdminPullMeta): void {
  if (command.type !== 'submit' || revision === undefined) return liftedGuards(state, user, command, {});
  const draft = prFor(state, command.id);
  liftedGuards(state, user, command, {});
  expected(draft.revision, revision);
}

/**
 * 平台写之前的 Admin 守卫（`beforePullCommand` 调它，见文件说明）。只读；状态只读一次，留在这次尝试的暂存里（`before` 与 `rules` 是同一份，
 * 后面的钩子不得改它），翻回的命令、请求指纹与写明的修订号也留在那里（`request`），写附表与收尾接着用。
 *
 * @param context - 钩子的上下文
 * @param check - 平台交来的命令
 * @throws TeamCommitError 第一个不满足的规则（`ext:<Admin 错误码>`，说明与详情同阶段 C 的命令入口），或 {@link adminMetaOf} 的两种
 *
 * @example
 * ```ts
 * const extension: TeamServerExtension<AdminCommandStore> = { beforePullCommand: guardPullCommand };
 * ```
 */
export async function guardPullCommand(context: GuardContext, check: TeamPullCommandCheck): Promise<void> {
  const { app, partition, userId } = context;
  const { input } = check;
  const meta = adminMetaOf(check);
  guarded(() => demand(translated[meta.type]?.(input) ?? true, 'invalid', adminMessages.invalidRequest));
  const user: Identity = { id: userId, email: '', verified: true };
  const loader = app.loader(partition);
  const initialised = await loader.workbench();
  const command = guarded(() => {
    demand(initialised, 'forbidden', adminMessages.noPermission);
    const target = { pull: check.pull ?? absentPull(app), policy: loader.state.policy };
    // 命令名就是 `meta.admin.type`，字段规则核对的是同一种命令
    const parsed = parseCommand(adminCommandOf(meta, input as unknown as PullCommandInput, target));
    authorize(loader.state, user, 'read');
    return parsed as FinishedPullCommand;
  });
  const state = await rulesOf(loader, command, user);
  const request: GuardedRequest = { command, fingerprint: meta.fingerprint, revision: meta.revision ?? null };
  Object.assign(app.scratch(), { before: state, rules: state, request });
  guarded(() => runGuards(state, user, command, meta));
}
