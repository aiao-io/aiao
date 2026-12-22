import type { Command, Workspace } from '../model.js';
import type { WorkspaceLoader } from './store.js';
import { liftedCommandTypes, type LiftedCommandType } from './team-errors.js';
import { gatherLifted } from './team-guards.js';

export { RetryCommand } from './store.js';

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
    await gatherLifted(loader, command, user);
    return loader.state;
  }
  await (adminGatherers[command.type] as Gatherer<AdminOnlyType>)(loader, command, user);
  await loader.receipt(command.operationId, now);
  return loader.state;
}
