/**
 * @fileoverview Admin 的守卫，一处规则两处用（ADMIN-US-290 阶段 C、E2，构建计划 C2、C4、T8）。
 *
 * 守卫都是纯函数：只读一份 {@link RuleState}、按 Admin 现行的先后拒绝第一项不满足的，什么都不写。两个调用方用同一份：
 * - Admin 引擎（16 种 Admin 专属命令）与数据模式的部署登记（`schema-deploy.ts`）：引擎的局部状态 `Workspace` 就满足 `RuleState`；
 * - 平台扩展点上常设的钩子（C3，`team-guards.ts` 与 `team-extension.ts`）：走平台的命令在平台的锁之下判，规则在平台的事务里成立。
 */
import type { TeamCandidate, TeamMergePolicy, TeamPull, TeamReview } from '@aiao/rx-plugin-team';
import type { TeamMemberState, TeamStoredWorkbench } from '@aiao/rx-plugin-team/server';
import {
  branchBlockers,
  lineageBlockers,
  lineageLimit,
  lineageOf,
  lineageTooLong,
  listedInStages,
  reviewExclusion,
  reviewRevision as sharedReviewRevision,
  stageProgress,
  stageWaiting,
  type BranchBlockers
} from '../approval.js';
import { applyVerified } from '../changes.js';
import { commitBatchLimit } from '../commit.js';
import {
  conditionKeys,
  conditionRefusals,
  firstUnmet,
  mergeConditions,
  type ConditionKey,
  type MergeCondition
} from '../merge-conditions.js';
import {
  CollaborationError,
  demand,
  type ChangeSet,
  type Check,
  type Command,
  type Commit,
  type CommitMeta,
  type Conflict,
  type Environment,
  type Identity,
  type Member,
  type Policy,
  type PullRequest,
  type Records,
  type Resolution,
  type Review,
  type SchemaManifest,
  type Stage,
  type StageProgress,
  type StoredCandidate,
  type Task,
  type Thread,
  type Workspace
} from '../model.js';
import type { OverrideMark } from '../overrides.js';
import { previewCurrent } from '../preview.js';
import { assertStage, protectionOf } from '../protection.js';
import { copyRecords } from '../records.js';
import { assertChangesFit, parseSchemaManifest, schemaModel } from '../schema.js';
import { mainActionOf } from '../submission.js';
import { carriesMergedMessage } from '../team-commands/errors.js';
import type { TeamCommand } from '../team-commands/families.js';
import {
  authorize,
  branchMerged,
  editTask,
  expected,
  managePr,
  mayManagePr,
  openPr,
  prFor,
  taskFor,
  unmergedPr
} from './access.js';

/**
 * 守卫读的状态：引擎局部状态 `Workspace` 的一部分。成员只含有效成员（启用、邮箱已验证、持有 read）；不在里面的人与停用成员一样
 * 不能做任何事。分支的头取自引用。
 */
export type RuleState = Pick<
  Workspace,
  | 'members'
  | 'tasks'
  | 'prs'
  | 'candidates'
  | 'approvalBases'
  | 'reviews'
  | 'threads'
  | 'policy'
  | 'schemaVersion'
  | 'schema'
  | 'head'
  | 'root'
  | 'quota'
  | 'usage'
  | 'memberUsage'
>;

type CommandOf<T extends Command['type']> = Extract<Command, { type: T }>;
type Upload = CommandOf<'upload'>;
type Submit = CommandOf<'submit'>;
type MergeBranch = CommandOf<'merge_branch'>;
type PrState = CommandOf<'pr_state'>;
type ReviewCommand = CommandOf<'review'>;
type ApproveMerge = CommandOf<'approve_merge'>;

// ———————————————————————————————————————— 分支 ————————————————————————————————————————

/** 分支上进行中的变更请求（未送审的草稿或审核中），C09：一条分支至多一条。 */
export const ongoing = (pr: PullRequest) => pr.status === 'draft' || pr.status === 'review';
/** 分支是否已合并，见 `access.ts` 的 {@link branchMerged}。 */
const merged = (state: Pick<RuleState, 'prs'>, task: Task) => branchMerged(state, task.id);
/**
 * 已被接替的分支是终态（ADMIN-US-256，契约 C09）：不能再推送、送审、一键合并、更新，也不能在它上面新建或重开变更请求，以 state 拒绝，
 * 详情带接替分支的标识（客户端据此指向更新后的分支）。另存为新分支（`fork`）不受影响。分支要经加载器的 `task()` 读出（带「被谁接替」）。
 */
export function assertNotSucceeded(task: Pick<Task, 'succeededBy'>): void {
  demand(!task.succeededBy, 'state', '此分支已被接替，请在更新后的分支上继续', { successorId: task.succeededBy });
}
/** 已归档或已删除（ADMIN-US-253）：在送审与一键合并的判定表里同已合并一样是终态。 */
const closed = (task: Task) => task.archivedAt !== null || task.deletedAt !== null;
/**
 * 已归档、已删除的分支（ADMIN-US-253，契约 C09）不能推送、送审、一键合并、更新，也不能在它上面新建或重开变更请求，以 state 拒绝；另存为
 * 新分支（`fork`）不受影响（AC#16 的出路）。已删除的先报：删除不能撤销，已归档的还能恢复。分支要经加载器的 `task()` 读出（带状态行）。
 */
export function assertOpen(task: Pick<Task, 'archivedAt' | 'deletedAt'>): void {
  demand(task.deletedAt === null, 'state', '此分支已删除');
  demand(task.archivedAt === null, 'state', '此分支已归档');
}

// ———————————————————————————————————————— 上传 ————————————————————————————————————————

/**
 * 上传要用的分支：已在云端登记的照常取（已被接替的以 state 拒绝，ADMIN-US-256；已归档、已删除的同样以 state 拒绝，ADMIN-US-253；带登记信息
 * 时起点必须与已登记的一致）；还没登记时要求带登记信息并有编辑权，返回 undefined，由上传在同一个事务里写入分支行（ADMIN-US-229）。
 *
 * @returns 已登记的分支；还没登记为 undefined
 */
export function uploadTaskGuards(
  state: Pick<RuleState, 'members' | 'tasks'>,
  user: Identity,
  command: Upload
): Task | undefined {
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

/** 首次登记要核对的两件事：声明的起点、原起点在主干的第一父链上（由加载按声明读出）。 */
export interface RegistrationFacts {
  readonly onMain?: boolean;
  readonly originOnMain?: boolean;
}

/**
 * 首次登记声明的原起点（ADMIN-US-256）：仅在此设备时更新过的分支才有；不声明（缺省或 null）为 null。解析命令时已把缺省补成 null，
 * 内存里直接执行的命令（测试）可能不带这一项，按同一含义处理。
 */
export const declaredOrigin = (command: Pick<Upload, 'register'>): string | null =>
  command.register?.originBase ?? null;

/**
 * 首次推送的核对：声明的起点在主干的第一父链上、声明的原起点（有时）在主干第一父链上且不晚于起点（ADMIN-US-256），预期头就是声明的起点。
 *
 * @param command - 带登记信息的上传
 * @param facts - 加载按声明读出的两项
 * @returns 登记信息
 */
export function registrationGuards(command: Upload, facts: RegistrationFacts): NonNullable<Upload['register']> {
  const declared = command.register;
  demand(declared, 'not_found', '分支不存在');
  demand(facts.onMain === true, 'ancestry', '分支的起点不在主干的历史上');
  const originBase = declaredOrigin(command);
  demand(originBase === null || facts.originOnMain === true, 'ancestry', '分支的原起点不在主干的历史上或晚于起点');
  demand(command.expectedHead === declared.base, 'diverged', '此分支已分叉，请另存为新分支', {
    remoteHead: declared.base
  });
  return declared;
}

/**
 * 分支头与终态的核对：分支头就是预期头（diverged，带回云端头），分支没有合并（state）。
 *
 * @param state - 状态（含这条分支名下的变更请求）
 * @param task - 分支（还没登记时是即将写入的那一行：头是声明的起点）
 * @param command - 上传
 */
export function uploadHeadGuards(state: Pick<RuleState, 'prs'>, task: Task, command: Upload): void {
  demand(task.head === command.expectedHead, 'diverged', '此分支已分叉，请另存为新分支', { remoteHead: task.head });
  demand(!merged(state, task), 'state', '此分支已合并，请新建分支');
}

/**
 * 上传的守卫（构建计划 F5 第 1～7 步，按现行的先后）：所有者与编辑权、被接替、已删除与已归档、登记信息与云端不一致、首次登记的核对、
 * 分支头、已合并。配额与版本链的核对（第 8、9 步）要读已有的版本与父内容，由 {@link acceptedChain} 与 `quota.ts` 的 `quotaGuard()` 在
 * 之后判定。
 *
 * @param state - 状态
 * @param user - 调用者
 * @param command - 上传
 * @param facts - 首次登记要核对的两项（分支已登记时不读）
 */
export function uploadGuards(state: RuleState, user: Identity, command: Upload, facts: RegistrationFacts): void {
  const task = uploadTaskGuards(state, user, command);
  if (task) {
    uploadHeadGuards(state, task, command);
    return;
  }
  registrationGuards(command, facts);
}

export { carriesMergedMessage };

/** 接受一条版本链要的已有数据：命令里已存在的版本、分支头到共同起点路径上的版本，与新版本改到的记录在起点时的内容。 */
export interface ChainFacts {
  /** 命令里已存在的版本，以标识为键 */
  readonly existing: ReadonlyMap<string, CommitMeta>;
  /** 分支头（或分叉起点）到共同起点（含）路径上的版本 */
  readonly path: ReadonlySet<string>;
  /** 新版本改到的记录在起点时的内容；找不到可信共同起点为 null */
  readonly content: Records | null;
  /** 起点沿第一父链往回走碰到了已经压缩合并进主干的版本（{@link carriesMergedMessage}）；此时 `content` 为 null */
  readonly carriesMerged: boolean;
}

/**
 * 接受一条提交链（平台交换记录，`parseCommits()` 已按平台规则判过批次形状、服务端已复算过内容指纹），只判不写：
 * 每个提交都必须是普通提交（`normal`），唯一的父接上前一个（第一个接上 `start`，即任务头或分叉起点）。
 * 已存在的提交只做指纹相等与归属校验——同 ID 同指纹即同一个提交，幂等；同 ID 不同内容拒绝。新提交的作者必须是当前用户；
 * 单元必须符合当前的数据模式清单（实体、命名空间、记录字段与系统字段），并且能按顺序应用到父内容上：新增的记录原来不存在，
 * 修改与删除的记录原来存在且 `inversePatch` 与原值一致（按落库形态核对，见 `applyVerified`），任一项不符整批以 `invalid` 拒绝。
 * 父内容只含新提交改动到的记录，成本与历史长度无关。新 ID 的提交不可能成环（此前没有任何提交引用它），不需要沿祖先链回溯。
 *
 * @param state - 带数据模式清单的状态
 * @param user - 调用者
 * @param start - 链要接上的版本
 * @param commits - 版本链
 * @param facts - 已有的数据
 * @returns 链的新头，与按顺序的新版本（服务端还没有的）
 */
export function acceptedChain(
  state: Pick<RuleState, 'schema'>,
  user: Identity,
  start: string,
  commits: readonly Commit[],
  facts: ChainFacts
): { readonly head: string; readonly fresh: readonly Commit[] } {
  demand(commits.length > 0 && commits.length <= commitBatchLimit, 'invalid', '一次推送需要 1～100 个版本');
  const known = new Map(facts.existing);
  const content = facts.content && copyRecords(facts.content);
  const model = schemaModel(state.schema);
  const fresh: Commit[] = [];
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
    demand(!existing || facts.path.has(commit.commitId), 'ancestry', '不能接管其他分支的版本');
    if (!existing) {
      assertChangesFit(state.schema, commit.units);
      demand(!facts.carriesMerged, 'ancestry', carriesMergedMessage);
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
      fresh.push(commit);
    }
    head = commit.commitId;
  }
  return { head, fresh };
}

// ———————————————————————————————————————— 建 PR、送审、一键合并、改状态 ————————————————————————————————————————

/**
 * 建变更请求（草稿）的校验：目标是主干，调用者是分支所有者且有 edit；分支没被接替、没归档或删除、没合并，有已推送的版本，标识没被占用，
 * 分支上没有进行中的变更请求。
 *
 * @returns 来源分支
 */
function prGuards(state: RuleState, user: Identity, command: CommandOf<'pr'>): Task {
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
  return task;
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
function submitGuards(state: RuleState, user: Identity, command: Submit) {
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
 * 一键合并到主干的校验（ADMIN-US-262 步骤四，契约 C12「主干保护与一键合并」），全部按事务内读到的状态：调用者是分支的当前所有者且此刻
 * 同时持有 edit 与 merge（forbidden）；主干保护为无需审核，即零个审批阶段（state，改档先提交时按新策略判定）；分支头就是对话框里写明的
 * `expectedSource`（stale）；其余按界面同一张判定表（`submission.ts` 的「合并到主干」一行）：分支没有已合并的变更请求（state），没有
 * 进行中的变更请求——审核中或升级前未送审的那一条（exists），有已推送的版本（empty）。最后按分支判定退回修改与必须处理的讨论
 * （ADMIN-US-262 AC#13，{@link assertBranchClear}）：撤回不清除它们，这条分支名下已关闭的变更请求上仍生效的照样以 review、thread 拒绝，
 * 详情写明拦在哪一条的哪一项上；判定表不读审核记录，界面的主动作因此不预先停用。不判定配额：不带入新的上传内容。
 *
 * @returns 分支
 */
function mergeBranchGuards(state: RuleState, user: Identity, command: MergeBranch): Task {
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
 * 改状态的校验：可管理、修订号一致、不是已合并的变更请求；改为待审核或草稿（重开）时分支不能已合并、不能已被接替（C09：两者都是终态），
 * 不能已归档或已删除（ADMIN-US-253），分支上也不能已有别的进行中的变更请求。改为待审核只接受已关闭与草稿：已是待审核的再改一次不改状态，
 * 却会重算预览、作废批准并再次给全体审核者或合并者写被请求审核或被请求合并（RV-01a238dd36e6789fb01a3ad53c31e83a），按 state 拒绝。
 *
 * @returns 变更请求与来源分支
 */
function prStateGuards(state: RuleState, user: Identity, command: PrState) {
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

// ———————————————————————————————————————— 预览、拦截项与阶段 ————————————————————————————————————————

/**
 * 预览 `id` 对变更请求是否仍是当前的：就是它的当前预览，记下的来源头、主干头、策略修订与数据模式修订都与现值相同。
 * 任一项不同即「预览待刷新」（契约 C04；与界面的列表和变更请求页同一份纯函数 `preview.ts` 的 `previewCurrent()`）。
 * 预览行要已读进状态。
 */
export function isCurrent(state: RuleState, pr: PullRequest, id: string | null): boolean {
  const candidate = id !== null && Object.hasOwn(state.candidates, id) ? state.candidates[id] : undefined;
  const task = taskFor(state, pr.taskId);
  return (
    candidate !== undefined &&
    pr.candidateId === id &&
    candidate.prId === pr.id &&
    previewCurrent(candidate, {
      source: task.head,
      target: state.head,
      policyVersion: state.policy.version,
      schemaVersion: state.schemaVersion
    })
  );
}
/** 预览 `id` 是变更请求当前、仍是当前的那一份，否则 stale「合并预览已过期」。 */
export function currentCandidate(state: RuleState, pr: PullRequest, id: string): StoredCandidate {
  demand(isCurrent(state, pr, id), 'stale', '合并预览已过期，请重新预览、检查和审核');
  return state.candidates[id];
}
/** 当前预览而且没有冲突、检查通过。 */
export function checkedCandidate(state: RuleState, pr: PullRequest, id: string): StoredCandidate {
  const candidate = currentCandidate(state, pr, id);
  demand(!candidate.conflicts.length, 'conflict', '还有未解决的冲突');
  demand(!candidate.checks.length, 'checks', '最终结果检查未通过', { checks: candidate.checks });
  return candidate;
}
/** 某个审核者在 PR 上的最新审核版本号，规则见 `approval.ts`。 */
export function reviewRevision(state: Pick<RuleState, 'reviews'>, prId: string, reviewerId: string): number {
  return sharedReviewRevision(state.reviews, prId, reviewerId);
}
/** 状态里这条分支名下的变更请求。 */
const branchPrs = (state: Pick<RuleState, 'prs'>, taskId: string) =>
  Object.values(state.prs).filter(pr => pr.taskId === taskId);
/**
 * 一条分支连同它的来源链上仍拦着合并的退回修改与必须处理的讨论，规则见 `approval.ts` 的 `lineageBlockers()`（ADMIN-US-262 AC#13、AC#14，
 * 契约 C12）：另存出的新分支带着原分支上仍生效的拦截项。取状态里这条分支与来源链上各条分支名下的变更请求、审核记录与讨论线程——合并与
 * 一键合并的加载按来源链预读了它们；来源链上的分支没读进来说明加载与规则不同步，按内部错误处理。来源链只看前 `lineageLimit`
 * 条来源分支（RV-01a239c809df74599b501219fa5b274d，同读取）：超过上限时合并（合并条件的 `lineage` 一项，排在拦截项之前）与一键合并
 * （{@link assertBranchClear}）都先以 `limit` 拒绝。
 *
 * @returns 仍生效的退回修改与未解决的必须处理讨论，各项的 `prId` 是它所在的变更请求
 */
export function branchBlocking(state: RuleState, taskId: string): BranchBlockers<Thread> {
  const chain = lineageOf(state.tasks, taskId).slice(0, lineageLimit + 1);
  const missing = chain.find(id => !Object.hasOwn(state.tasks, id));
  if (missing !== undefined) throw new Error(`The origin branch ${missing} of ${taskId} was not preloaded`);
  return lineageBlockers(
    state.members,
    chain.map(id => branchPrs(state, id)),
    state.reviews,
    Object.values(state.threads)
  );
}
/**
 * 这条变更请求所在分支自己名下仍生效的退回修改（按分支判定，ADMIN-US-262 AC#13），规则见 `approval.ts` 的 `branchBlockers()`。撤销阻塞意见
 * 按它核对：被撤销的必须记在这条变更请求上，来源链上的退回修改在它们自己那条分支的变更请求上撤销（AC#14）。
 */
export function blockers(state: RuleState, prId: string): Review[] {
  const taskId = prFor(state, prId).taskId;
  return branchBlockers(state.members, branchPrs(state, taskId), state.reviews, Object.values(state.threads)).reviews;
}
/**
 * 拦截项被拒时的详情：两类都列出，逐项写明拦在哪条分支（标识与名称）的哪条变更请求（标识与标题）的哪一项上，退回修改写审核者，
 * 讨论写线程。变更请求的合并与一键合并到主干共用。
 */
export function blockingDetails(state: RuleState, { reviews, threads }: BranchBlockers<Thread>) {
  const where = (prId: string) => {
    const pr = state.prs[prId];
    return { prId, title: pr.title, taskId: pr.taskId, branch: state.tasks[pr.taskId].name };
  };
  return {
    reviews: reviews.map(review => ({ ...where(review.prId), reviewerId: review.reviewerId })),
    threads: threads.map(thread => ({ ...where(thread.prId), threadId: thread.id }))
  };
}
/**
 * 退回修改与必须处理的讨论按分支拦下一键合并到主干（ADMIN-US-262 AC#13、AC#14，契约 C12「退回修改与必须处理的讨论按分支延续」）：这条
 * 分支连同来源链上仍生效的退回修改以 `review`、未解决的必须处理讨论以 `thread` 拒绝，详情见 {@link blockingDetails}。来源链超过深度上限
 * （`lineageLimit` 条来源分支，RV-01a239c809df74599b501219fa5b274d）时先以 `limit` 拒绝、写明来源链过长：加载只读到上限，再往前的来源
 * 分支上可能还有拦截项，偏保守、不放行。拒绝码与说法同变更请求的合并（`merge-conditions.ts` 的 `conditionRefusals`）。
 */
function assertBranchClear(state: RuleState, taskId: string): void {
  const { lineage, blockers: sentBack, threads: required } = conditionRefusals;
  demand(!lineageTooLong(lineageOf(state.tasks, taskId)), lineage.code, lineage.message, { limit: lineageLimit });
  const blocking = branchBlocking(state, taskId);
  const details = blockingDetails(state, blocking);
  demand(!blocking.reviews.length, sentBack.code, sentBack.message, details);
  demand(!blocking.threads.length, required.code, required.message, details);
}
/** 当前候选在各审批阶段的进度，规则见 `approval.ts`。 */
export function progress(state: RuleState, pr: PullRequest, candidate: StoredCandidate): StageProgress[] {
  return stageProgress(
    state.policy,
    state.members,
    state.reviews,
    pr,
    candidate,
    taskFor(state, pr.taskId),
    state.approvalBases ?? state.candidates
  );
}

/**
 * 生成候选前的授权与状态校验（契约 C04 修订第 ① 项）：PR 打开、修订号一致、任务已有同步的提交（任务头不是共同起点）。
 * 能管理这条变更请求的成员（作者且有 edit，或有 merge）随时可以生成、可以带冲突选择；只持有 review 的成员只能刷新（`refresh`）：
 * 变更请求待审核、不带冲突选择（否则 forbidden），而且当前预览已不是当前的（预览待刷新），否则 state——以免审核者随手重算让别人的
 * 批准失效。修订号先于「仍是当前的」核对：两人同时刷新时后到的得到 stale，界面把它当作别人已经刷新。三项权限都没有时 forbidden。
 *
 * @returns 变更请求、来源分支，与这次是不是只有审核权的刷新
 */
export function candidateGuards(state: RuleState, user: Identity, command: CommandOf<'candidate'>) {
  const pr = openPr(state, command.prId);
  const refresh = !mayManagePr(state, user, pr);
  if (refresh) {
    demand(
      state.members[user.id].permissions.includes('review') && !command.resolutions.length,
      'forbidden',
      '没有管理此变更请求的权限'
    );
    demand(pr.status === 'review', 'state', '先送审');
  }
  expected(pr.revision, command.expectedRevision);
  const task = taskFor(state, pr.taskId);
  demand(task.head !== task.base, 'empty', '分支没有已推送的版本');
  demand(!refresh || !isCurrent(state, pr, pr.candidateId), 'state', '合并预览仍是当前的，不需要刷新');
  return { pr, task, refresh };
}

// ———————————————————————————————————————— 审核与撤销 ————————————————————————————————————————

/**
 * 批准的门（ADMIN-US-263，取代 ADMIN-US-216 按手选阶段的校验）：批准的是当前合并预览且没有冲突、检查通过（{@link checkedCandidate}）；
 * 调用者不在排除名单上——作者已在前面拒绝，这里拦的是在这份预览上手动填写过取值的人（第四类，C05 修订第 ① 项）；他至少在一个前置已完成
 * 的阶段合格，否则以 `stage` 拒绝、详情写明在等哪几个阶段。阶段已满时照常接受、暂不计入（AC#4 配置四）。
 *
 * @returns 这份预览与批准写入前的阶段进度（用来判断这次批准使哪些后续阶段可以审核了）
 */
function approvalGate(
  state: RuleState,
  pr: PullRequest,
  command: ReviewCommand,
  user: Identity
): { candidate: StoredCandidate; before: StageProgress[] } {
  demand(command.candidateId, 'candidate', '尚未生成最终合并预览，检查未通过');
  const candidate = checkedCandidate(state, pr, command.candidateId);
  demand(
    reviewExclusion(pr, candidate, taskFor(state, pr.taskId))(user.id) === null,
    'forbidden',
    '你在当前合并预览上手动填写过取值，不能批准它'
  );
  const before = progress(state, pr, candidate);
  const waiting = stageWaiting(state.policy, before, user.id);
  demand(!waiting.length, 'stage', '前置审批阶段尚未完成', {
    waiting: state.policy.stages.filter(stage => waiting.includes(stage.id)).map(({ id, name }) => ({ id, name }))
  });
  return { candidate, before };
}

/** 通过审核守卫之后写审核记录要的东西。 */
export interface GuardedReview {
  readonly member: Member;
  readonly pr: PullRequest;
  /** 审核时的来源分支头 */
  readonly source: string;
  /** 批准时的预览与批准写入前的阶段进度；退回修改为 null */
  readonly approval: { readonly candidate: StoredCandidate; readonly before: StageProgress[] } | null;
}

/**
 * 批准或退回修改的校验（契约 C05；ADMIN-US-263 起审核者不选阶段，批准由服务端归入阶段，C05 修订第 ② 项）。依次核对：审核权 → 变更请求
 * 打开且待审核 → 来源版本与本人的审核修订号 → 不是作者 → 列在某个审批阶段里（没有阶段时不限，`listedInStages()`）。批准另经批准的门；
 * 退回修改不绑定阶段，带预览时核对它是当前的，要写原因。
 *
 * @returns 写审核记录要的东西
 */
export function reviewGuards(state: RuleState, user: Identity, command: ReviewCommand): GuardedReview {
  const member = authorize(state, user, 'review');
  const pr = openPr(state, command.prId);
  demand(pr.status === 'review', 'state', '先送审');
  // 对已不是当前的那份合并预览的审核（接替登记或重新生成之后，ADMIN-US-257 AC#1）：先写明合并预览已过期，而不是笼统的版本已变化
  if (command.candidateId !== null && command.candidateId !== pr.candidateId)
    currentCandidate(state, pr, command.candidateId);
  const task = taskFor(state, pr.taskId);
  const source = task.head;
  expected(source, command.expectedSource);
  expected(reviewRevision(state, pr.id, user.id), command.expectedRevision);
  // 排除名单的前三类（C05 修订第 ① 项，ADMIN-US-254）批准与退回修改都不能给；第四类只拦批准，见 approvalGate()
  const excluded = reviewExclusion(pr, null, task)(user.id);
  demand(excluded !== 'author', 'forbidden', '不能审核自己的变更请求');
  demand(excluded !== 'owner', 'forbidden', '你是这条分支的当前或历任所有者，不能审核它的变更请求');
  demand(excluded !== 'version-author', 'forbidden', '你写过这条分支上的版本，不能审核它的变更请求');
  demand(listedInStages(state.policy, user.id), 'forbidden', '你不在任何审批阶段的审核人名单里');
  const approval = command.decision === 'approve' ? approvalGate(state, pr, command, user) : null;
  if (approval === null) {
    if (command.candidateId) currentCandidate(state, pr, command.candidateId);
    demand(command.reason.trim(), 'invalid', '退回修改必须填写原因');
  }
  return { member, pr, source, approval };
}

/**
 * 通过审核守卫之后的那条审核记录（审核行的 `stage_id` 写空串：归入是推导，不写在行上）。
 *
 * @param guarded - {@link reviewGuards} 的结果
 * @param user - 审核者
 * @param command - 审核
 * @param env - 时间与标识生成器
 * @returns 审核记录（调用方写进状态）
 */
function reviewEntry(guarded: GuardedReview, user: Identity, command: ReviewCommand, env: Environment): Review {
  return {
    id: env.id(),
    prId: guarded.pr.id,
    reviewerId: user.id,
    source: guarded.source,
    candidateId: command.candidateId,
    stageId: '',
    decision: command.decision,
    generation: guarded.member.generation,
    revision: command.expectedRevision + 1,
    reason: command.reason,
    at: env.now
  };
}

/**
 * 变更请求此刻指向的合并预览（排除名单的第四类按它判定，ADMIN-US-263）：还没有时为 null。不核对它是否仍是当前的——在这份预览上手动
 * 填写过取值的人，对这份预览一直在排除名单上。预览行要已读进状态；没读进来说明加载与规则不同步，按内部错误处理。
 */
function currentPreview(state: RuleState, pr: PullRequest): StoredCandidate | null {
  if (pr.candidateId === null) return null;
  if (!Object.hasOwn(state.candidates, pr.candidateId))
    throw new Error(`The preview ${pr.candidateId} of ${pr.id} was not preloaded`);
  return state.candidates[pr.candidateId];
}

/**
 * 撤销阻塞意见的校验（契约 C05）：要 manage 与 review、写理由并留审计，不产生批准。变更请求进行中，或已关闭而分支还没合并（ADMIN-US-262
 * AC#13：撤回不清除退回修改，已关闭的那条上同样要能撤销，`access.ts` 的 `unmergedPr()`）；被撤销的必须是这名审核者按分支仍生效、且就记在
 * 这条变更请求上的退回修改。调用者不能在这条分支上任一条未合并的变更请求的审核资格排除名单上（ADMIN-US-263，C05 修订第 ⑥ 项）：持有
 * manage 与 review 的作者不能撤销自己变更请求上的阻塞意见，在当前合并预览上手动填写过取值的人也不能（第四类按请求当下各条的当前预览判定）；
 * 都以 `forbidden` 拒绝。按整条分支判定，因为退回修改按分支拦着合并。这一项排在原有的核对之后，其余拒绝的先后不变。
 *
 * @returns 变更请求
 */
function dismissGuards(state: RuleState, user: Identity, command: CommandOf<'dismiss'>): PullRequest {
  authorize(state, user, 'manage');
  authorize(state, user, 'review');
  const pr = unmergedPr(state, command.prId);
  expected(reviewRevision(state, pr.id, command.reviewerId), command.expectedRevision);
  demand(command.reason.trim(), 'invalid', '撤销阻塞意见必须填写理由');
  demand(
    blockers(state, pr.id).some(r => r.reviewerId === command.reviewerId && r.prId === pr.id),
    'state',
    '没有可撤销的阻塞意见'
  );
  const excluded = branchPrs(state, pr.taskId)
    .filter(other => other.status !== 'merged')
    .map(other => reviewExclusion(other, currentPreview(state, other), taskFor(state, other.taskId))(user.id));
  demand(!excluded.includes('author'), 'forbidden', '不能撤销自己变更请求上的阻塞意见');
  demand(
    !excluded.includes('owner') && !excluded.includes('version-author'),
    'forbidden',
    '你持有过或写过这条分支，不能撤销阻塞意见'
  );
  demand(!excluded.includes('manual-value'), 'forbidden', '你在当前合并预览上手动填写过取值，不能撤销阻塞意见');
  return pr;
}

// ———————————————————————————————————————— 合并 ————————————————————————————————————————

/**
 * 变更请求此刻的合并条件（规则见 `merge-conditions.ts`，与浏览器的合并条件清单同一份）：当前合并预览取状态里 `pr.candidateId`
 * 那一行——合并只预读命令指明的那份预览，命令指的不是当前的那份时这里没有它，按没有预览判定；拦截项按分支连同来源链判定
 * （{@link branchBlocking}，加载按来源链读到深度上限，超过时 `lineage` 一项未满足）。
 *
 * @returns 当前合并预览（没有时为 null）、拦截项与合并条件
 */
function mergeState(state: RuleState, pr: PullRequest) {
  const candidate =
    pr.candidateId !== null && Object.hasOwn(state.candidates, pr.candidateId) ?
      state.candidates[pr.candidateId]
    : null;
  const blocking = branchBlocking(state, pr.taskId);
  const conditions = mergeConditions({
    pr,
    candidate,
    changeCount: candidate === null ? null : candidate.changes.length,
    now: {
      source: taskFor(state, pr.taskId).head,
      target: state.head,
      policyVersion: state.policy.version,
      schemaVersion: state.schemaVersion
    },
    policy: state.policy,
    members: state.members,
    reviews: state.reviews,
    approvalBases: state.approvalBases ?? state.candidates,
    blocking,
    requests: Object.values(state.prs),
    lineageTooLong: lineageTooLong(lineageOf(state.tasks, pr.taskId)),
    branch: taskFor(state, pr.taskId)
  });
  return { candidate, blocking, conditions };
}
/**
 * 按合并条件拒绝：排在 `through`（含）之前的条件里第一项未满足的，以它的拒绝码与说法（`conditionRefusals`）拒绝。详情：检查未通过列出
 * 检查问题，来源链过长写上限，退回修改与必须处理的讨论两类都列出（{@link blockingDetails}），审批不满足列出各阶段进度。
 */
function refuseUnmet(
  state: RuleState,
  conditions: readonly MergeCondition[],
  blocking: BranchBlockers<Thread>,
  through: ConditionKey
): void {
  const unmet = firstUnmet(conditions.slice(0, conditionKeys.indexOf(through) + 1));
  if (unmet === undefined) return;
  const { code, message } = conditionRefusals[unmet.key];
  if (unmet.key === 'checks') throw new CollaborationError(code, message, { checks: unmet.params.checks });
  if (unmet.key === 'lineage') throw new CollaborationError(code, message, { limit: unmet.params.limit });
  if (unmet.key === 'blockers' || unmet.key === 'threads')
    throw new CollaborationError(code, message, blockingDetails(state, blocking));
  if (unmet.key === 'stages') throw new CollaborationError(code, message, { stages: unmet.params.stages });
  throw new CollaborationError(code, message);
}
/**
 * 合并前的授权与状态校验：按合并条件（{@link mergeState}）的顺序拒绝第一项未满足的——变更请求在审核中、合并预览是当前的、没有冲突、
 * 检查通过、预览有改动、来源链没有过长、这条分支连同来源链上没有仍生效的退回修改与未解决的必须处理讨论（按分支判定，ADMIN-US-262
 * AC#13、AC#14：撤回或关闭的那几条上的同样拦着）、审批阶段全部满足。请求与现值的核对穿插在原来的位置：预览是当前的之后核对命令指的
 * 就是当前预览（不是即与预览过期同一说法），检查通过之后核对来源与目标是浏览器看到的那两个版本。这两处的位置由
 * `merge-conditions.contract.spec.ts` 钉住（有冲突时请求里的来源不对仍报冲突，没有改动或缺批准时报版本已变化），挪动即改变行为。
 * 预览没有改动（分支上的修改已全部在主干上）时压缩合并没有可写的单元（平台的 `normal` 版本至少一个单元），先于审批拒绝：这条变更请求
 * 可以关闭，等批准也合不进去（ADMIN-US-275）。
 *
 * @returns 变更请求与要合并的预览
 */
export function mergeGuards(state: RuleState, user: Identity, command: CommandOf<'merge'>) {
  authorize(state, user, 'merge');
  const pr = prFor(state, command.prId);
  const { candidate, blocking, conditions } = mergeState(state, pr);
  refuseUnmet(state, conditions, blocking, 'preview');
  demand(
    candidate !== null && candidate.id === command.candidateId,
    conditionRefusals.preview.code,
    conditionRefusals.preview.message
  );
  refuseUnmet(state, conditions, blocking, 'checks');
  expected(candidate.source, command.expectedSource);
  expected(candidate.target, command.expectedTarget);
  refuseUnmet(state, conditions, blocking, 'stages');
  return { pr, candidate };
}
/** 合并提交的消息：`Merge <PR 标题>`。PR 标题的长度上限据此让出前缀，生成的消息因此不超过提交消息的上限（见 `input.ts`）。 */
export const mergeMessage = (title: string) => `Merge ${title}`;

/**
 * 批准并合并拆成的两步（ADMIN-US-263 AC#5，C05 修订第 ④ 项）：对当前合并预览的批准，与合并同一份预览；带同一个幂等键，引擎据此写两条
 * 审计（动作仍是 `review` 与 `merge`）。
 *
 * @param command - 批准并合并
 * @returns 批准与合并两条命令
 */
export function approveMergeSteps(command: ApproveMerge): {
  review: ReviewCommand;
  merge: CommandOf<'merge'>;
} {
  const { operationId, prId, candidateId, expectedSource, expectedTarget, reason, expectedRevision } = command;
  return {
    review: {
      type: 'review',
      operationId,
      prId,
      candidateId,
      expectedSource,
      decision: 'approve',
      reason,
      expectedRevision
    },
    merge: { type: 'merge', operationId, prId, candidateId, expectedSource, expectedTarget }
  };
}
/** 规划时用的环境：批准写在状态的副本上，只为算出合并的校验结果，时间与标识不落地。 */
const planEnv: Environment = { now: 0, id: () => 'plan' };
/**
 * 批准并合并的校验：在状态的副本上依次做与执行相同的授权、批准与合并校验（任一项不过即以同样的错误拒绝），返回要合并的那份预览。
 * 批准只写进副本，不写通知。
 *
 * @returns 要合并的预览
 */
function approveMergeGuards(state: RuleState, user: Identity, command: ApproveMerge): StoredCandidate {
  const trial = structuredClone(state);
  const steps = approveMergeSteps(command);
  authorize(trial, user, 'merge');
  trial.reviews.push(reviewEntry(reviewGuards(trial, user, steps.review), user, steps.review, planEnv));
  return mergeGuards(trial, user, steps.merge).candidate;
}

/**
 * 开启或关闭「通过后自动合并」的校验（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：调用者持有合并权，变更请求未关闭、修订号一致。开启要求变更请求
 * 在审核中、主干保护至少有一个审批阶段（无需审核时没有批准可等）、还没有开启；关闭要求已开启。
 *
 * @returns 调用者的成员行、变更请求与之前的开关
 */
export function autoMergeGuards(state: RuleState, user: Identity, command: CommandOf<'auto_merge'>) {
  const member = authorize(state, user, 'merge');
  const pr = openPr(state, command.prId);
  expected(pr.revision, command.expectedRevision);
  const previous = pr.autoMerge;
  if (command.enabled) {
    demand(pr.status === 'review', 'state', '先送审');
    demand(protectionOf(state.policy.stages) !== 'none', 'state', '主干保护为无需审核时没有自动合并');
    demand(previous === null, 'state', '自动合并已开启');
  } else demand(previous !== null, 'state', '自动合并没有开启');
  return { member, pr, previous };
}

// ———————————————————————————————————————— 主干保护与数据模式 ————————————————————————————————————————

/** 成员此刻是否以有效身份持有某项权限：停用成员存储的权限不算。 */
const holds = (member: Pick<Member, 'active' | 'permissions'>, permission: Member['permissions'][number]) =>
  member.active && member.permissions.includes(permission);
/** 阶段配置的服务端校验：逐个阶段先判自身的规则（{@link assertStage}），再判指定审核人是有效且持有审核权的成员。 */
function assertStages(state: Pick<RuleState, 'members'>, stages: readonly Stage[]): void {
  const seen = new Set<string>();
  for (const stage of stages) {
    assertStage(stage, seen);
    demand(
      stage.reviewers.every(id => Object.hasOwn(state.members, id) && holds(state.members[id], 'review')),
      'invalid',
      '阶段审核人没有审核权限'
    );
    seen.add(stage.id);
  }
}
/**
 * 修改主干保护的校验（ADMIN-US-243，契约 C10「修改保护级别」）：只有成员管理者，带预期的策略修订号，过期即拒；阶段配置不合法、没有阶段却
 * 开启保留批准时被拒。
 */
export function policyGuards(state: RuleState, user: Identity, command: CommandOf<'policy'>): void {
  authorize(state, user, 'manage');
  expected(state.policy.version, command.expectedVersion);
  assertStages(state, command.stages);
  demand(command.keepApprovals !== true || command.stages.length > 0, 'invalid', '需要审核时才能开启保留批准');
}
/**
 * 登记新版本前的授权与状态校验：数据模式只由部署登记（ADMIN-US-246 AC#5，成员的会话含管理员一律拒绝），期望的当前版本一致、新清单
 * 合法且版本更高。
 *
 * @returns 解析后的新清单
 */
export function schemaGuards(state: Pick<RuleState, 'schemaVersion'>, user: Identity, command: CommandOf<'schema'>) {
  demand(user.deploy, 'forbidden', '数据模式只由部署登记');
  expected(state.schemaVersion, command.expectedVersion);
  const schema = parseSchemaManifest(command.schema);
  demand(schema.schemaVersion > state.schemaVersion, 'invalid', '数据模式版本必须递增', {
    current: state.schemaVersion
  });
  return schema;
}

// ———————————————————————————————————————— 按命令跑守卫 ————————————————————————————————————————

/**
 * 按命令跑走平台的命令的守卫，在第一项不满足的规则上拒绝；只读、什么都不写。上传只判 F5 第 1～7 步，
 * 配额与版本链由平台扩展的 `beforeUpload` 在引用锁之下判（它们要读已有的版本与父内容）；合并条件、预览与阶段按这份状态判。
 *
 * @param state - 状态（`Workspace`，或 {@link ruleStateOf} 从平台的形状翻出来的）
 * @param user - 调用者
 * @param command - 经平台引擎执行的命令
 * @param facts - 上传首次登记要核对的两项
 */
export function teamGuards(state: RuleState, user: Identity, command: TeamCommand, facts: RegistrationFacts): void {
  switch (command.type) {
    case 'upload':
      return uploadGuards(state, user, command, facts);
    case 'pr':
      prGuards(state, user, command);
      return;
    case 'submit':
      submitGuards(state, user, command);
      return;
    case 'merge_branch':
      mergeBranchGuards(state, user, command);
      return;
    case 'pr_state':
      prStateGuards(state, user, command);
      return;
    case 'candidate':
      candidateGuards(state, user, command);
      return;
    case 'review':
      reviewGuards(state, user, command);
      return;
    case 'dismiss':
      dismissGuards(state, user, command);
      return;
    case 'merge':
      mergeGuards(state, user, command);
      return;
    case 'approve_merge':
      approveMergeGuards(state, user, command);
      return;
    case 'auto_merge':
      autoMergeGuards(state, user, command);
      return;
    case 'policy':
      return policyGuards(state, user, command);
    case 'schema':
      schemaGuards(state, user, command);
      return;
    default:
      return unknownCommand(command);
  }
}

/** 新的走平台的命令：编译期报出来。 */
function unknownCommand(command: never): never {
  throw new Error(`unknown team command ${JSON.stringify(command)}`);
}

// ———————————————————————————————————————— 从平台的形状翻出 RuleState ————————————————————————————————————————

/** `admin_private.pull_meta` 的一行：Admin 编号的修订号、Admin 的当前预览与订阅者（构建计划 §3.4、C6）。 */
export interface PullMeta {
  readonly revision: number;
  readonly candidateId: string | null;
  readonly subscribers: readonly string[];
}
/** `admin_private.candidate_meta` 的一行：Admin 形状的选择、冲突、检查、变更与覆盖标注（构建计划 §3.4）。 */
export interface CandidateMeta {
  readonly resolutions: readonly Resolution[];
  readonly conflicts: readonly Conflict[];
  readonly checks: readonly Check[];
  readonly changes: readonly ChangeSet[];
  readonly overrides: readonly OverrideMark[];
}
/** `admin_private.review_meta` 的一行：Admin 的审核标识、审核时的来源头、Admin 的审核修订号与阶段（构建计划 §3.4）。 */
export interface ReviewMeta {
  readonly id: string;
  readonly source: string | null;
  readonly revision: number;
  readonly stageId: string;
}

/** {@link ruleStateOf} 的输入：`rx_team` 的形状加 Admin 的附表与 Admin 自己的表。 */
export interface RuleSources {
  readonly workbench: TeamStoredWorkbench;
  /** 当前版本的 Admin 清单（`schema_meta`）：版本号必须与工作台的相同 */
  readonly schema: SchemaManifest;
  /** 主干头与根 */
  readonly head: string;
  readonly root: string;
  /** 有效成员（平台的 `members()`：启用、邮箱已验证、持有 read），带邮箱 */
  readonly members: readonly (TeamMemberState & { readonly email: string })[];
  /** Admin 的分支登记与状态行（头另取自引用） */
  readonly tasks: readonly Omit<Task, 'head'>[];
  /** 分支的头（引用 `tasks/<分支>`），以分支标识为键 */
  readonly heads: Readonly<Record<string, string>>;
  readonly pulls: readonly TeamPull[];
  /** 以 PR 标识为键 */
  readonly pullMeta: Readonly<Record<string, PullMeta>>;
  readonly candidates: readonly TeamCandidate[];
  /** 以候选标识为键 */
  readonly candidateMeta: Readonly<Record<string, CandidateMeta>>;
  /** 每个 PR 的审核记录（平台的顺序） */
  readonly reviews: Readonly<Record<string, readonly TeamReview[]>>;
  /** 以 `PR 标识|序号` 为键 */
  readonly reviewMeta: Readonly<Record<string, ReviewMeta>>;
  readonly threads: Readonly<Record<string, Thread>>;
  readonly quota: Workspace['quota'];
  readonly usage: Workspace['usage'];
  readonly memberUsage: Workspace['memberUsage'];
}

/** 取一行附表；缺了说明 `pull_meta` 等不完整（安装核对与不变式用例守着），按内部错误抛出，不补默认值。 */
function metaOf<T>(table: Readonly<Record<string, T>>, key: string, what: string): T {
  if (!Object.hasOwn(table, key)) throw new Error(`${what} ${key} has no Admin side row`);
  return table[key];
}

/** 来源引用对应的分支：Admin 的变更请求都来自 `tasks/<分支>`。 */
function taskIdOf(sourceRef: string): string {
  if (!sourceRef.startsWith('tasks/')) throw new Error(`pull source ${sourceRef} is not an Admin branch`);
  return sourceRef.slice('tasks/'.length);
}

/**
 * 平台 PR 的状态在 Admin 里的写法：打开的按草稿与否分成两种。
 *
 * @param pull - 平台的 PR
 * @returns Admin 的状态
 */
export const pullStatusOf = ({ state, draft }: Pick<TeamPull, 'state' | 'draft'>): PullRequest['status'] =>
  state !== 'open' ? state
  : draft === true ? 'draft'
  : 'review';

/** 翻成 Admin 的变更请求要用的几项平台 PR（{@link pullRequestOf}）。 */
export type PullFacts = Pick<
  TeamPull,
  'pullId' | 'sourceRef' | 'authorId' | 'title' | 'description' | 'state' | 'draft'
> & {
  readonly autoMerge: Pick<NonNullable<TeamPull['autoMerge']>, 'enabledBy' | 'generation' | 'sourceHead'> | null;
};
/** 翻成 Admin 存储的预览要用的几项平台候选（{@link storedCandidateOf}）。 */
export type CandidateFacts = Pick<
  TeamCandidate,
  | 'candidateId'
  | 'pullId'
  | 'base'
  | 'source'
  | 'target'
  | 'schemaVersion'
  | 'policyRevision'
  | 'approvalBase'
  | 'createdBy'
  | 'createdAt'
>;

/**
 * 平台的 PR 加 `pull_meta` 翻成 Admin 的变更请求：状态由平台的状态与草稿推导，修订号、当前预览与订阅者取附表，自动合并取平台的。
 *
 * @param pull - 平台的 PR
 * @param meta - 附表的一行
 * @returns Admin 的变更请求
 */
export function pullRequestOf(pull: PullFacts, meta: PullMeta): PullRequest {
  return {
    id: pull.pullId,
    taskId: taskIdOf(pull.sourceRef),
    authorId: pull.authorId,
    title: pull.title,
    description: pull.description ?? '',
    target: 'shared',
    status: pullStatusOf(pull),
    revision: meta.revision,
    candidateId: meta.candidateId,
    subscribers: [...meta.subscribers],
    autoMerge:
      pull.autoMerge === null ?
        null
      : { by: pull.autoMerge.enabledBy, generation: pull.autoMerge.generation, source: pull.autoMerge.sourceHead }
  };
}

/**
 * 平台的候选加 `candidate_meta` 翻成 Admin 存储的预览：沿用批准的基准只在不是它自己时出现。
 *
 * @param candidate - 平台的候选
 * @param meta - 附表的一行
 * @returns Admin 存储的预览
 */
export function storedCandidateOf(candidate: CandidateFacts, meta: CandidateMeta): StoredCandidate {
  return {
    id: candidate.candidateId,
    prId: candidate.pullId,
    base: candidate.base,
    source: candidate.source,
    target: candidate.target,
    schemaVersion: candidate.schemaVersion,
    policyVersion: candidate.policyRevision,
    ...(candidate.approvalBase === candidate.candidateId ? {} : { approvalBaseId: candidate.approvalBase }),
    resolutions: structuredClone([...meta.resolutions]),
    conflicts: structuredClone([...meta.conflicts]),
    checks: structuredClone([...meta.checks]),
    actorId: candidate.createdBy,
    at: Date.parse(candidate.createdAt),
    overrides: structuredClone([...meta.overrides]),
    // 一份预览有上万条变更，写下之后没有谁改它们：沿用附表交来的，不逐条复制
    changes: [...meta.changes]
  };
}

/**
 * 平台的审核加 `review_meta` 翻成 Admin 的审核记录。
 *
 * @param pullId - 所在的 PR
 * @param review - 平台的审核
 * @param meta - 附表的一行
 * @returns Admin 的审核记录
 */
export function reviewOf(pullId: string, review: TeamReview, meta: ReviewMeta): Review {
  return {
    id: meta.id,
    source: meta.source,
    prId: pullId,
    reviewerId: review.reviewerId,
    candidateId: review.candidateId,
    stageId: meta.stageId,
    decision: review.verdict,
    generation: review.generation,
    revision: meta.revision,
    reason: review.reason,
    at: Date.parse(review.createdAt),
    ...(review.dismissedReviewerId === null ? {} : { dismissedReviewerId: review.dismissedReviewerId })
  };
}

/**
 * 平台合并规则里的审批阶段翻成 Admin 的：Admin 写的阶段都带标识与前置；没有标识的阶段说明规则不是 Admin 写的，按内部错误抛出。
 *
 * @param policy - 平台的合并规则
 * @returns Admin 的审批阶段
 */
export function stagesOf(policy: Pick<TeamMergePolicy, 'stages'>): Stage[] {
  return policy.stages.map(stage => {
    if (stage.id === undefined) throw new Error(`stage ${stage.name} has no id: Admin always writes stage ids`);
    return {
      id: stage.id,
      name: stage.name,
      minimum: stage.minimum,
      reviewers: [...stage.reviewers],
      after: [...(stage.after ?? [])]
    };
  });
}

/**
 * 平台的合并规则翻成 Admin 的策略（阶段见 {@link stagesOf}）。
 *
 * @param workbench - 平台的工作台行
 * @returns Admin 的策略（版本号是平台的规则修订号）
 */
export function policyOf(workbench: Pick<TeamStoredWorkbench, 'policy' | 'policyRevision'>): Policy {
  return {
    version: workbench.policyRevision,
    stages: stagesOf(workbench.policy),
    ...(workbench.policy.keepApprovals ? { keepApprovals: true } : {})
  };
}

/**
 * 从平台的形状加 Admin 的附表翻出 {@link RuleState}（扩展的钩子读的状态）。纯函数；附表缺行、分支没有头、阶段没有标识、
 * 清单版本对不上都按内部错误抛出，不补默认值。
 *
 * @param sources - 见 {@link RuleSources}
 * @returns 守卫读的状态
 */
export function ruleStateOf(sources: RuleSources): RuleState {
  if (sources.schema.schemaVersion !== sources.workbench.schema.version)
    throw new Error(
      `schema_meta v${sources.schema.schemaVersion} does not match workbench v${sources.workbench.schema.version}`
    );
  const tasks = Object.fromEntries(
    sources.tasks.map(task => [task.id, { ...structuredClone(task), head: metaOf(sources.heads, task.id, 'branch') }])
  );
  const prs = Object.fromEntries(
    sources.pulls.map(pull => [pull.pullId, pullRequestOf(pull, metaOf(sources.pullMeta, pull.pullId, 'pull'))])
  );
  const candidates = Object.fromEntries(
    sources.candidates.map(candidate => [
      candidate.candidateId,
      storedCandidateOf(candidate, metaOf(sources.candidateMeta, candidate.candidateId, 'candidate'))
    ])
  );
  const reviews = Object.entries(sources.reviews)
    .flatMap(([pullId, list]) => list.map(review => ({ pullId, review })))
    .sort((a, b) => a.review.seq - b.review.seq)
    .map(({ pullId, review }) =>
      reviewOf(pullId, review, metaOf(sources.reviewMeta, `${pullId}|${review.seq}`, 'review'))
    );
  const members = Object.fromEntries(
    sources.members.map(member => [
      member.userId,
      {
        id: member.userId,
        email: member.email,
        permissions: [...member.permissions],
        generation: member.generation,
        active: true
      }
    ])
  ) as Workspace['members'];
  return {
    members,
    tasks,
    prs,
    candidates,
    reviews,
    threads: structuredClone({ ...sources.threads }),
    policy: policyOf(sources.workbench),
    schemaVersion: sources.workbench.schema.version,
    schema: structuredClone(sources.schema),
    head: sources.head,
    root: sources.root,
    quota: { ...sources.quota },
    usage: { ...sources.usage },
    memberUsage: structuredClone({ ...sources.memberUsage })
  };
}
