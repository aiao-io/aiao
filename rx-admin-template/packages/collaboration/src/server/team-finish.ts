/**
 * @fileoverview 经平台引擎执行的命令的收尾（ADMIN-US-290 阶段 E2，构建计划 X4、X27、X28、T21）：平台那一步写完之后得出此刻的状态，按命令
 * 拼出 Admin 的结果、写类别通知，再写结论与订阅者的通知、审计，最后是版本行与广播。
 *
 * 平台的 `afterCommand` 里由 {@link finishCommand} 收尾，用 `AdminAppStore` 的原子写法。推送之后重读状态（{@link reloadedState}）；其余命令
 * 持有团队行与变更请求行，由守卫读过的状态与平台的事件拼出，只读两把锁保护不到的行（{@link settledState}）。再由 {@link finishedResult}
 * 拼结果。回执由平台留，`output` 就是它交回的 {@link AdminOutput}（主干保护只留修订号，见 {@link storedResult}）；不写 Admin 的回执。
 *
 * 平台的请求翻回 Admin 命令（{@link adminCommandOf}）是 `team-commands/request.ts` 的反向，审计的白名单与拼结果都按 Admin 命令取字段。
 */
import type { TeamPull } from '@aiao/rx-plugin-team';
import type {
  TeamApproveMergeCommand,
  TeamAutoMergeCommand,
  TeamCandidateCommand,
  TeamCommandEvent,
  TeamCommandHookContext,
  TeamJsonObject,
  TeamMergeCommand,
  TeamPolicyCommand,
  TeamPullCreateCommand,
  TeamPullTransitionCommand,
  TeamReviewCommand,
  TeamSubmitCommand
} from '@aiao/rx-plugin-team/server';
import { reviewExclusion, stageAssignment } from '../approval.js';
import type {
  AutoMergeLapse,
  Environment,
  Identity,
  Notice,
  PullRequest,
  QuotaSettings,
  Review,
  StoredCandidate,
  Workspace
} from '../model.js';
import { nearLimitRatio, quotaLimits } from '../quota-limits.js';
import type { TeamCommand } from '../team-commands/families.js';
import { taskRef } from '../team-commands/request.js';
import { prFor, taskFor } from './access.js';
import { notifyNewVersion, notifyRequested, notifyStageReady } from './discussion.js';
import { announcePolicy } from './membership.js';
import type { SnapshotScope } from './pg-snapshot.js';
import type { HookWorkspaceLoader } from './pg-workspace.js';
import { notifyNearLimit, quotaGuard } from './quota.js';
import { signalOf } from './schema-deploy.js';
import { settleAudit, settleNotices } from './settle.js';
import { broadcastOf } from './signal.js';
import { stateChanges } from './state-changes.js';
import { RetryCommand } from './store.js';
import type { AdminAppStore, QuotaMiss } from './team-app-store.js';
import { adminRefusal, guarded } from './team-errors.js';
import { candidatesOf, mergesOf, reviewsOf, stepsOf, type TeamStepEvent } from './team-events.js';
import type { AccruedUsage, FinishWrites, FreshRows } from './team-finish-writes.js';
import { adminResolutionOf } from './team-keys.js';
import {
  approveMergeSteps,
  autoMergeGuards,
  policyOf,
  pullRequestOf,
  reviewGuards,
  reviewOf,
  stagesOf,
  storedCandidateOf
} from './team-rules.js';

export type { AccruedUsage } from './team-finish-writes.js';

/** 有收尾的命令：经平台引擎执行的十三种里去掉数据模式的登记（会话里一律拒绝，部署走 `schema-deploy.ts`）。 */
export type FinishedCommand = Exclude<TeamCommand, { type: 'schema' }>;
type Of<T extends FinishedCommand['type']> = Extract<FinishedCommand, { type: T }>;

// ———————————————————————————————————————— 平台的请求翻回 Admin 命令 ————————————————————————————————————————

/** 目标是变更请求或工作台的命令：推送之外的全部。推送由扩展的 `beforeUpload` 翻（同一份形状）。 */
export type FinishedPullCommand = Exclude<FinishedCommand, { type: 'upload' }>;

/**
 * 请求里 `meta.admin` 的内容（构建计划 X6）：Admin 的命令名与请求指纹，以及平台的请求体装不下的几项。形状由 `beforePullCommand` 先核对。
 */
export interface AdminPullMeta {
  readonly type: FinishedPullCommand['type'];
  /** Admin 请求的指纹（`requestFingerprint()`），随结果写进平台的回执 */
  readonly fingerprint: string;
  /** Admin 编号的预期修订号：改状态、生成合并预览与自动合并的开关带着 */
  readonly revision?: number;
  /** 用户看到的分支头：送审、一键合并与审核带着 */
  readonly expectedSource?: string;
  /** 建变更请求的目标 */
  readonly target?: 'shared';
}

/** 每种命令在平台上的请求（解析过的，`afterCommand` 事件的 `input`）。 */
interface PlatformInputs {
  pr: TeamPullCreateCommand;
  submit: TeamSubmitCommand | TeamPullTransitionCommand;
  merge_branch: TeamSubmitCommand;
  pr_state: TeamPullTransitionCommand;
  candidate: TeamCandidateCommand;
  review: TeamReviewCommand;
  dismiss: TeamReviewCommand;
  merge: TeamMergeCommand;
  approve_merge: TeamApproveMergeCommand;
  auto_merge: TeamAutoMergeCommand;
  policy: TeamPolicyCommand;
}
/** 平台解析过的变更请求或工作台命令，{@link adminCommandOf} 收的任一种。 */
export type PullCommandInput = PlatformInputs[FinishedPullCommand['type']];

/** 翻回命令另要的两样，都是命令执行之前的。 */
export interface RequestTarget {
  /** 目标变更请求；改主干保护与建出新变更请求的命令为 `null` */
  readonly pull: Pick<TeamPull, 'pullId' | 'sourceRef'> | null;
  /** 主干保护 */
  readonly policy: Pick<Workspace['policy'], 'keepApprovals'>;
}

/** 这种命令一定带着的一项；没有说明请求没有经过命令入口的核对，按内部错误处理。 */
function needed<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`the platform request lacks ${what}`);
  return value;
}

/** 来源引用是哪条分支。 */
function branchIn(sourceRef: string): string {
  const prefix = taskRef('');
  if (!sourceRef.startsWith(prefix)) throw new Error(`${sourceRef} is not a branch`);
  return sourceRef.slice(prefix.length);
}

/** 送审：建出新的变更请求（请求里带着来源与选定的标识），或把自己打开着的草稿转为待审核（来源与标识是草稿的）。 */
function submitCommandOf(meta: AdminPullMeta, input: PlatformInputs['submit'], { pull }: RequestTarget): Of<'submit'> {
  const { pullId, sourceRef } = 'sourceRef' in input ? input : needed(pull, 'the draft');
  return {
    type: 'submit',
    operationId: input.operationId,
    id: needed(pullId, 'pullId'),
    taskId: branchIn(sourceRef),
    title: needed(input.title, 'title'),
    description: needed(input.description, 'description'),
    expectedSource: needed(meta.expectedSource, 'expectedSource')
  };
}

/**
 * 改主干保护。平台的请求总写明要不要保留已有批准，Admin 的命令只在用户改了它时才写（保护设置页的写法，结果与审计据此决定记不记这一项）：
 * 与现值相同就是没有写。
 */
function policyCommandOf(input: TeamPolicyCommand, { policy }: RequestTarget): Of<'policy'> {
  const { keepApprovals } = input.policy;
  return {
    type: 'policy',
    operationId: input.operationId,
    stages: stagesOf(input.policy),
    expectedVersion: input.expectedRevision,
    ...(keepApprovals === (policy.keepApprovals === true) ? {} : { keepApprovals })
  };
}

const targetOf = ({ pull }: RequestTarget) => needed(pull, 'the change request').pullId;
const revisionOf = (meta: AdminPullMeta) => needed(meta.revision, 'revision');

/** 每种命令怎么翻回来（`team-commands/request.ts` 的 `translations` 的反向）。 */
const commandBuilders: {
  readonly [T in FinishedPullCommand['type']]: (
    meta: AdminPullMeta,
    input: PlatformInputs[T],
    target: RequestTarget
  ) => Of<T>;
} = {
  pr: (meta, input) => ({
    type: 'pr',
    operationId: input.operationId,
    id: needed(input.pullId, 'pullId'),
    taskId: branchIn(input.sourceRef),
    title: input.title,
    description: needed(input.description, 'description'),
    target: needed(meta.target, 'target')
  }),
  submit: submitCommandOf,
  merge_branch: (meta, input) => ({
    type: 'merge_branch',
    operationId: input.operationId,
    taskId: branchIn(input.sourceRef),
    title: input.title,
    description: needed(input.description, 'description'),
    expectedSource: needed(meta.expectedSource, 'expectedSource')
  }),
  pr_state: (meta, input, target) => ({
    type: 'pr_state',
    operationId: input.operationId,
    prId: targetOf(target),
    status: input.to,
    expectedRevision: revisionOf(meta)
  }),
  candidate: (meta, input, target) => ({
    type: 'candidate',
    operationId: input.operationId,
    prId: targetOf(target),
    expectedRevision: revisionOf(meta),
    resolutions: input.resolutions.map(adminResolutionOf)
  }),
  review: (meta, input, target) => ({
    type: 'review',
    operationId: input.operationId,
    prId: targetOf(target),
    candidateId: input.candidateId,
    expectedSource: needed(meta.expectedSource, 'expectedSource'),
    decision: verdictOf(input),
    reason: input.reason,
    expectedRevision: input.expectedRevision
  }),
  dismiss: (_meta, input, target) => ({
    type: 'dismiss',
    operationId: input.operationId,
    prId: targetOf(target),
    reviewerId: needed(input.reviewerId, 'reviewerId'),
    reason: input.reason,
    expectedRevision: input.expectedRevision
  }),
  merge: (_meta, input, target) => ({
    type: 'merge',
    operationId: input.operationId,
    prId: targetOf(target),
    candidateId: input.candidateId,
    expectedSource: input.expectedSourceHead,
    expectedTarget: input.expectedTargetHead
  }),
  approve_merge: (_meta, input, target) => ({
    type: 'approve_merge',
    operationId: input.operationId,
    prId: targetOf(target),
    candidateId: input.candidateId,
    expectedSource: input.expectedSourceHead,
    expectedTarget: input.expectedTargetHead,
    reason: input.reason,
    expectedRevision: input.expectedRevision
  }),
  auto_merge: (meta, input, target) => ({
    type: 'auto_merge',
    operationId: input.operationId,
    prId: targetOf(target),
    enabled: input.enabled,
    expectedRevision: revisionOf(meta)
  }),
  policy: (_meta, input, target) => policyCommandOf(input, target)
};

/** 批准或退回修改；撤销走 `dismiss`，走到这里说明命令名与请求对不上。 */
function verdictOf({ verdict }: TeamReviewCommand): 'approve' | 'request_changes' {
  if (verdict === 'dismiss') throw new Error('a dismissal is not a review command');
  return verdict;
}

/**
 * 平台的请求翻回 Admin 命令：`team-commands/request.ts` 的 `teamRequestOf()` 的反向，翻出来的与用户发出的那一条相同（主干保护见
 * {@link policyCommandOf}；冲突选择只记条数，实体写在取值里）。命令名与请求的对应由 `beforePullCommand` 先核对。
 *
 * @param meta - 请求里的 `meta.admin`
 * @param input - 平台解析过的请求（`afterCommand` 事件与 `beforePullCommand` 的 `input`）
 * @param target - 命令执行之前的目标变更请求与主干保护
 * @returns Admin 命令
 * @throws Error 请求缺了这种命令一定带着的一项（没有经过命令入口的核对）
 */
export function adminCommandOf(
  meta: AdminPullMeta,
  input: PullCommandInput,
  target: RequestTarget
): FinishedPullCommand {
  const build = commandBuilders[meta.type] as (
    meta: AdminPullMeta,
    input: PullCommandInput,
    target: RequestTarget
  ) => FinishedPullCommand;
  return build(meta, input, target);
}

// ———————————————————————————————————————— 重读状态 ————————————————————————————————————————

/** 平台那一步新建的 PR、候选与有新审核的 PR。 */
function createdBy(events: readonly TeamCommandEvent[]) {
  const steps = events.flatMap(stepsOf);
  return {
    prIds: steps.flatMap(item => (item.command === 'create' ? [item.result.pullId] : [])),
    candidateIds: events.flatMap(candidatesOf).map(made => made.candidate.candidateId),
    reviewPrIds: events.flatMap(reviewsOf).map(item => item.pull.pullId)
  };
}

/** 重读哪些行：执行之前读过的，加上平台那一步新建的。预览写下之后不再改，读过的不重读。 */
function reloadedIds(before: Workspace, events: readonly TeamCommandEvent[], threadIds: readonly string[]) {
  const created = createdBy(events);
  return {
    prIds: [...Object.keys(before.prs), ...created.prIds],
    candidateIds: created.candidateIds,
    reviewPrIds: [...before.reviews.map(item => item.prId), ...created.reviewPrIds],
    threadIds: [...new Set([...Object.keys(before.threads), ...threadIds])]
  };
}

/** {@link reloadedState} 要读的范围，PostgreSQL 上随工作台一条语句读好；读过而不会变的几项不再读。 */
function reloadScope(
  before: Workspace,
  command: TeamCommand,
  { reviewPrIds, ...ids }: ReturnType<typeof reloadedIds>
): SnapshotScope {
  return {
    ...ids,
    ...(reviewPrIds.length > 0 ? { reviews: true } : {}),
    // 变更请求的命令持有团队行，成员改不了；推送不持有，成员照旧重读
    ...(command.type === 'upload' ?
      { taskId: command.taskId, known: { root: before.root, schema: before.schema } }
    : { known: before })
  };
}

/**
 * 平台那一步执行之后重读状态：执行之前读过的 PR、审核与讨论按标识重读，加上平台新建的 PR、候选与有新审核的 PR。分支只有推送改得动
 * （头与版本作者，首次推送连登记）：重读推送的那一条，其余照搬执行之前读到的，读取次数因此与来源链的深度无关。预览与历史预览基准写下之后
 * 不变，照搬。
 *
 * @param loader - 同一个事务里局部状态为空的加载器
 * @param before - 执行之前的状态
 * @param command - 命令
 * @param events - 平台交出的事件（同状态的改状态没有）
 * @param threadIds - 另外要读的讨论：要重新打开、而执行之前还没读到的
 * @returns 执行之后的状态，只含读过的行
 */
async function reloadedState(
  loader: HookWorkspaceLoader,
  before: Workspace,
  command: TeamCommand,
  events: readonly TeamCommandEvent[],
  threadIds: readonly string[]
): Promise<Workspace> {
  if (!(await loader.workbench()))
    throw new Error(`workbench ${before.teamId}/${before.appId} vanished during the command`);
  const ids = reloadedIds(before, events, threadIds);
  Object.assign(loader.state.tasks, structuredClone(before.tasks));
  // 写下之后不变，上万条变更不必为重读再抄一遍（同 settlingCopyOf）
  Object.assign(loader.state.candidates, before.candidates);
  await loader.prs(ids.prIds);
  if (command.type === 'upload') {
    await loader.task(command.taskId, 'none');
    await loader.taskPrs([command.taskId]);
  }
  await loader.candidates(ids.candidateIds);
  await loader.reviewsFor(ids.reviewPrIds);
  await loader.threads(ids.threadIds);
  const state = loader.state;
  if (before.approvalBases !== undefined) state.approvalBases = structuredClone(before.approvalBases);
  return state;
}

/** 事件里新写下的预览与审核在状态里的样子：平台的行取自事件，附表的取自 `rows`（还没写，读不到）。 */
function addFreshRows(state: Workspace, events: readonly TeamCommandEvent[], { previews, reviews }: FreshRows): void {
  for (const { candidate } of events.flatMap(candidatesOf)) {
    const row = previews.find(({ candidateId }) => candidateId === candidate.candidateId);
    if (row === undefined) throw new Error(`the new preview ${candidate.candidateId} has no candidate_meta`);
    state.candidates[candidate.candidateId] = storedCandidateOf(candidate, row.meta);
  }
  for (const { pull, result } of events.flatMap(reviewsOf)) {
    const row = reviews.find(({ pullId, seq }) => pullId === pull.pullId && seq === result.seq);
    if (row === undefined) throw new Error(`the new review ${result.seq} on ${pull.pullId} has no review_meta`);
    state.reviews.push(reviewOf(pull.pullId, result, row.meta));
  }
}

/** 一个单步动过哪条变更请求；改主干保护与推送没有。 */
function pullIn(step: TeamStepEvent): string[] {
  if (step.command === 'create') return [step.result.pullId];
  if (step.command === 'review') return [step.pull.pullId];
  return 'before' in step && step.before !== null && 'pullId' in step.before ? [step.before.pullId] : [];
}

/**
 * 推送之外的命令执行之后的状态，不重读守卫读过的行：命令持有团队行与变更请求行，平台的行、主干与主干保护别人改不了，改了什么都在事件里。
 * 不受这两把锁保护的只有 `pull_meta`（订阅者）与讨论，写过 `pull_meta` 之后才读：写过的那一行由写入的语句交回，不另发语句；没有讨论时不读。
 *
 * @param context - `afterCommand` 的上下文
 * @param input - {@link finishCommand} 的输入
 * @param threadIds - 另外要读的讨论：要重新打开、而执行之前还没读到的
 * @returns 执行之后的状态，只含读过的行
 */
async function settledState(
  { app, reads, partition }: FinishContext,
  input: FinishInput,
  threadIds: readonly string[]
): Promise<Workspace> {
  const { before, events } = input;
  const state = settlingCopyOf(before);
  const steps = events.flatMap(stepsOf);
  // 转到它已经在的状态没有单步，附表照样改了
  const same = events.flatMap(event => (event.command === 'transition' ? [event.before.pullId] : []));
  const pullIds = [...new Set([...same, ...steps.flatMap(pullIn)])];
  const metas = await app.pullMeta(partition, pullIds);
  for (const id of pullIds) {
    const pull = await reads.readPull(partition, id);
    if (pull === null || !Object.hasOwn(metas, id)) throw new Error(`pull ${id} vanished during the command`);
    state.prs[id] = pullRequestOf(pull, metas[id]);
  }
  addFreshRows(state, events, input);
  state.head = events.flatMap(mergesOf).at(-1)?.result.mergeCommitId ?? before.head;
  for (const step of steps) if (step.command === 'policy') state.policy = policyOf(step.result);
  const threads = [...new Set([...Object.keys(before.threads), ...threadIds])];
  if (threads.length === 0) return state;
  const loader = app.loader(partition);
  await loader.threads(threads);
  state.threads = loader.state.threads;
  return state;
}

/** 推送之后的状态：推送不持有团队行，守卫读过的都重读，新预览的附表还没写、由事件拼出。 */
async function pushedState(
  { app, partition }: FinishContext,
  input: FinishInput,
  threadIds: readonly string[]
): Promise<Workspace> {
  const { before, command, events } = input;
  const loader = app.loader(partition, reloadScope(before, command, reloadedIds(before, [], threadIds)));
  const state = await reloadedState(loader, before, command, [], threadIds);
  addFreshRows(state, events, input);
  return state;
}

// ———————————————————————————————————————— 拼结果与类别通知 ————————————————————————————————————————

/** 平台那一步执行之后：谁、何时、执行之前的状态、重读之后的状态（收尾在它上面写）与平台交出的事件。 */
export interface Done {
  readonly user: Identity;
  readonly env: Environment;
  readonly before: Workspace;
  readonly next: Workspace;
  readonly events: readonly TeamCommandEvent[];
  /** 新预览让重新打开的讨论，按 PR 标识；`next` 里已经打开（{@link reopenThreadsIn}） */
  readonly reopened: ReadonlyMap<string, readonly string[]>;
}

/**
 * 在重读之后的状态上重新打开讨论：未解决、修订号加一，解决时的预览标识留着。
 *
 * @param next - 重读之后的状态，就地改
 * @param reopened - 要重新打开的讨论，按 PR 标识
 */
function reopenThreadsIn(next: Workspace, reopened: ReadonlyMap<string, readonly string[]>): void {
  for (const id of [...reopened.values()].flat()) {
    if (!Object.hasOwn(next.threads, id)) throw new Error(`thread ${id} to reopen is not loaded`);
    const thread = next.threads[id];
    thread.resolved = false;
    thread.revision += 1;
  }
}

/** 一条 PR 的新预览重新打开的讨论。 */
const reopenedOn = ({ reopened }: Done, prId: string) => [...(reopened.get(prId) ?? [])];

/**
 * 变更请求的当前预览（平台刚生成过，一定在）。
 *
 * @param next - 执行之后的状态
 * @param pr - 变更请求
 * @returns 当前预览
 */
export function currentPreview(next: Workspace, pr: PullRequest): StoredCandidate {
  if (pr.candidateId === null || !Object.hasOwn(next.candidates, pr.candidateId))
    throw new Error(`pull ${pr.id} has no current preview after the platform step`);
  return next.candidates[pr.candidateId];
}

/**
 * 命令结果里的合并预览摘要：标识、冲突数与检查数（界面据此即时提示，不必先读预览）、重新打开的讨论。
 *
 * @param candidate - 刚生成的合并预览
 * @param reopenedThreads - 因锚定记录在新结果里变了而重新打开的必须处理讨论
 */
const previewSummary = (candidate: StoredCandidate, reopenedThreads: readonly string[]) => ({
  candidateId: candidate.id,
  conflictCount: candidate.conflicts.length,
  checkCount: candidate.checks.length,
  reopenedThreads
});

/** 推送与改状态清掉开着的自动合并时结果里的一项（ADMIN-US-263）。 */
function clearedAutoMerge(pr: PullRequest, reason: Extract<AutoMergeLapse, 'source-updated' | 'withdrawn' | 'closed'>) {
  return pr.autoMerge === null ? {} : { autoMergeCleared: { prId: pr.id, by: pr.autoMerge.by, reason } };
}

/** 平台自动合并失效的原因在 Admin 里的写法。 */
const lapseOf = (reason: 'permission' | 'source_updated'): AutoMergeLapse =>
  reason === 'permission' ? 'permission' : 'source-updated';

/** 这条命令写进主干的合并：合并类命令一定有一次。 */
function landedMerge(events: readonly TeamCommandEvent[]) {
  const [merge] = events.flatMap(mergesOf);
  if (merge === undefined) throw new Error('the platform step produced no merge event');
  return merge;
}

/** 合并写进主干之后的结果：新的主干头、变更请求、来源分支、合并时的来源头、合并预览与此刻的策略。 */
function landed({ next, before }: Done, prId: string, head: string, candidateId: string) {
  const pr = prFor(next, prId);
  const candidate = next.candidates[candidateId] ?? before.candidates[candidateId];
  if (candidate === undefined) throw new Error(`merge preview ${candidateId} is not loaded`);
  return {
    head,
    prId: pr.id,
    taskId: pr.taskId,
    candidateId: candidate.id,
    source: candidate.source,
    policy: structuredClone(before.policy)
  };
}

/**
 * 写明计入的批准最初针对哪份预览，以及合并时采用的预览。
 *
 * @param state - 合并时的局部状态（审核记录与历史预览基准已读进来）
 * @param pr - 变更请求
 * @param candidate - 合并采用的预览
 * @returns 每条计入的批准：审核标识、它最初针对的预览与合并采用的预览
 */
function approvalPreviews(state: Workspace, pr: PullRequest, candidate: StoredCandidate) {
  const assignment = stageAssignment(
    state.policy,
    state.members,
    state.reviews,
    pr,
    candidate,
    reviewExclusion(pr, candidate, taskFor(state, pr.taskId)),
    state.approvalBases ?? state.candidates
  );
  const latest = new Map<string, Review>();
  for (const review of state.reviews)
    if (review.prId === pr.id && review.decision !== 'dismiss') latest.set(review.reviewerId, review);
  return [...assignment.assigned.keys()].map(id => {
    const review = latest.get(id)!;
    return { reviewId: review.id, originalCandidateId: review.candidateId, mergedCandidateId: candidate.id };
  });
}

/** 合并之后的结果：`landed` 加这条变更请求上的审核记录、保留批准时的批准归属与合并人。 */
function mergedOutcome(done: Done, prId: string, head: string, candidateId: string, mergedBy: string) {
  const { next, before } = done;
  const view = { ...next, approvalBases: before.approvalBases };
  const candidate = next.candidates[candidateId] ?? before.candidates[candidateId];
  if (candidate === undefined) throw new Error(`merge preview ${candidateId} is not loaded`);
  const pr = prFor(next, prId);
  return {
    ...landed(done, prId, head, candidateId),
    approvals: next.reviews.filter(review => review.prId === prId).map(review => review.id),
    ...(before.policy.keepApprovals && { approvalPreviews: approvalPreviews(view, pr, candidate) }),
    mergedBy
  };
}

/** 一次审核在收尾时的结果与类别通知：审核标识与新的审核修订号，批准让后续阶段可以审核时写「后续阶段可以审核了」。 */
function reviewed(done: Done, command: Of<'review'>) {
  const { next, before, user, env } = done;
  const { prId, expectedRevision } = command;
  const known = new Set(before.reviews.map(review => review.id));
  const entry = next.reviews.find(
    review => review.prId === prId && !known.has(review.id) && review.reviewerId === user.id
  );
  if (entry === undefined) throw new Error(`the review of ${prId} by ${user.id} is not loaded`);
  // 守卫在同一份状态上已经通过，这里只取它算出的批准（批准的预览与批准之前的阶段）
  const { approval } = reviewGuards(before, user, command);
  if (approval !== null) {
    const view = { ...next, approvalBases: before.approvalBases };
    notifyStageReady(view, user.id, prFor(next, prId), approval.candidate, approval.before, env);
    next.notifications = view.notifications;
  }
  return { reviewId: entry.id, revision: expectedRevision + 1 };
}

/** 推送：审核中的变更请求换了新预览，给审核过它的人写「有新版本」，清掉开着的自动合并。 */
function finishUpload(done: Done, command: Of<'upload'>) {
  const { before, next, user, env } = done;
  const { taskId } = command;
  const head = taskFor(next, taskId).head;
  const reviewing = Object.values(before.prs).find(pr => pr.taskId === taskId && pr.status === 'review');
  if (reviewing === undefined) return { taskId, head, preview: null };
  const pr = prFor(next, reviewing.id);
  const candidate = currentPreview(next, pr);
  notifyNewVersion(next, user.id, pr, env);
  return {
    taskId,
    head,
    preview: { prId: pr.id, ...previewSummary(candidate, reopenedOn(done, pr.id)) },
    ...clearedAutoMerge(reviewing, 'source-updated')
  };
}

/** 请求审核（送审与改状态为待审核）：新预览的摘要，给此刻能审核（或能合并）的人写通知。 */
function requested(done: Done, prId: string) {
  const { next, user, env } = done;
  const pr = prFor(next, prId);
  const candidate = currentPreview(next, pr);
  notifyRequested(next, user.id, pr, candidate, env);
  return { pr, summary: previewSummary(candidate, reopenedOn(done, prId)) };
}

function finishSubmit(done: Done, command: Of<'submit'>) {
  const { pr, summary } = requested(done, command.id);
  return { prId: pr.id, revision: pr.revision, head: taskFor(done.before, command.taskId).head, ...summary };
}

/** 一键合并：变更请求的标识由平台生成，从合并那一步里取。 */
function finishMergeBranch(done: Done) {
  const { before, result, candidate } = landedMerge(done.events);
  return landed(done, before.pullId, result.mergeCommitId, candidate.candidateId);
}

function finishState(done: Done, command: Of<'pr_state'>) {
  const { before, next, env } = done;
  const { prId, status } = command;
  if (status === 'review') {
    const { pr, summary } = requested(done, prId);
    return { prId: pr.id, revision: pr.revision, at: env.now, ...summary };
  }
  const pr = prFor(next, prId);
  const cleared = clearedAutoMerge(prFor(before, prId), status === 'closed' ? 'closed' : 'withdrawn');
  return { prId: pr.id, revision: pr.revision, at: env.now, ...cleared };
}

function finishCandidate(done: Done, { prId }: Of<'candidate'>) {
  const pr = prFor(done.next, prId);
  const made = currentPreview(done.next, pr);
  return { candidateId: made.id, revision: pr.revision, reopenedThreads: reopenedOn(done, prId) };
}

/** 批准或退回修改：批准触发了自动合并时带上合并的结果（合并人是开启者），复核不过时带上失效的原因。 */
function finishReview(done: Done, command: Of<'review'>) {
  const { prId } = command;
  const recorded = reviewed(done, command);
  const flag = prFor(done.before, prId).autoMerge;
  const [event] = done.events.flatMap(reviewsOf);
  const auto = event?.autoMerge;
  if (auto === undefined || flag === null) return recorded;
  if (auto.outcome === 'lapsed')
    return { ...recorded, autoMergeLapsed: { prId, by: flag.by, reason: lapseOf(auto.lapse.reason) } };
  const { result, candidate } = auto.merge;
  return {
    ...recorded,
    autoMerged: {
      ...mergedOutcome(done, prId, result.mergeCommitId, candidate.candidateId, flag.by),
      trigger: 'auto_merge'
    }
  };
}

function finishDismiss({ before, next }: Done, { prId }: Of<'dismiss'>) {
  const known = new Set(before.reviews.map(item => item.id));
  const entry = next.reviews.find(item => item.prId === prId && !known.has(item.id));
  if (entry === undefined) throw new Error(`the dismissal on ${prId} is not loaded`);
  return { reviewId: entry.id };
}

function finishMerge(done: Done, { prId, candidateId }: Of<'merge'>) {
  return mergedOutcome(done, prId, landedMerge(done.events).result.mergeCommitId, candidateId, done.user.id);
}

/** 批准并合并：合并人是调用者。 */
function finishApproveMerge(done: Done, command: Of<'approve_merge'>) {
  const recorded = reviewed(done, approveMergeSteps(command).review);
  const { mergeCommitId } = landedMerge(done.events).result;
  return {
    ...mergedOutcome(done, command.prId, mergeCommitId, command.candidateId, done.user.id),
    ...recorded,
    trigger: 'approve_merge'
  };
}

/** 开关自动合并：关闭时交回的是被关掉的那一位开启者。 */
function finishAutoMerge({ before, next, user }: Done, command: Of<'auto_merge'>) {
  const { previous } = autoMergeGuards(before, user, command);
  const pr = prFor(next, command.prId);
  return {
    prId: pr.id,
    enabled: command.enabled,
    by: previous === null ? user.id : previous.by,
    revision: pr.revision
  };
}

/** 每种命令怎么拼结果：在 `next` 上写类别通知，交回 Admin 的结果。 */
const finishers: {
  readonly [T in FinishedCommand['type']]: (done: Done, command: Of<T>) => Record<string, unknown>;
} = {
  upload: finishUpload,
  pr: ({ next }, command) => ({ prId: command.id, head: taskFor(next, command.taskId).head }),
  submit: finishSubmit,
  merge_branch: finishMergeBranch,
  pr_state: finishState,
  candidate: finishCandidate,
  review: finishReview,
  dismiss: finishDismiss,
  merge: finishMerge,
  approve_merge: finishApproveMerge,
  auto_merge: finishAutoMerge,
  policy: ({ before, next, user, env }, command) => announcePolicy(next, before.policy, user, command, env)
};

/**
 * 一条命令在平台执行之后的 Admin 结果；类别通知（有新版本、请求审核、后续阶段可以审核、主干保护改了）写在 `done.next` 上。
 *
 * @param done - 执行前后的状态与平台的事件
 * @param command - 命令
 * @returns Admin 的结果
 */
function finishedResult(done: Done, command: FinishedCommand): Record<string, unknown> {
  const finish = finishers[command.type] as (done: Done, command: FinishedCommand) => Record<string, unknown>;
  return finish(done, command);
}

// ———————————————————————————————————————— 平台的 afterCommand 里收尾 ————————————————————————————————————————

/**
 * 还没累下用量的一份。
 *
 * @returns 新的一份，每条命令各用各的
 */
export const noUsage = (): AccruedUsage => ({ versions: 0, storage: 0, members: {}, cap: null });

/** {@link finishCommand} 用到的上下文：`afterCommand` 的上下文就满足它。 */
export type FinishContext = Pick<
  TeamCommandHookContext<AdminAppStore>,
  'app' | 'reads' | 'partition' | 'userId' | 'now'
>;

/** {@link finishCommand} 的输入；连同平台那一步写下、附表还没写的新预览与新审核（{@link FreshRows}）。 */
export interface FinishInput extends FreshRows {
  /** 平台写之前的局部状态：守卫读过的那一份（`TxScratch.before`） */
  readonly before: Workspace;
  /** Admin 命令（{@link adminCommandOf}；推送由扩展翻） */
  readonly command: FinishedCommand;
  /** Admin 请求的指纹（`meta.admin.fingerprint`） */
  readonly fingerprint: string;
  /** 平台交出的事件；同状态的改状态平台什么都没写，没有单步 */
  readonly events: readonly TeamCommandEvent[];
  /** 新预览让重新打开的讨论，按 PR 标识（`team-history.ts` 的 `previewHistoryOf()`） */
  readonly reopened: ReadonlyMap<string, readonly string[]>;
  /** 写附表时累下、还没写的用量 */
  readonly accrued: AccruedUsage;
  /** 部署级的配额设置 */
  readonly quota: QuotaSettings;
}

/**
 * `afterCommand` 交回的 `output`：Admin 的结果（主干保护只留修订号，随历史增长的列表至多 {@link storedListLimit} 项，见
 * {@link storedResult}）与请求指纹，平台随结果与回执一起存（`team-commands/result.ts` 从里面取）。
 */
export type AdminOutput = { readonly admin: TeamJsonObject; readonly fingerprint: string };

/** 去掉一项之后的一份新的（浅拷贝）。 */
const without = (record: object, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

/**
 * 平台存的结果与合并的拦截项里，一个随历史增长的列表至多带多少项：两处平台都只收 64 KiB，超过即内部错误，而一条变更请求上的审核与讨论没有
 * 条数上限。标识至多 128 个字符，一项至多三个标识，这么多项放得下。
 */
export const storedListLimit = 100;

/** 一份结果里随历史增长的列表：合并时这条变更请求上的审核与计入的批准，新预览重新打开的讨论。 */
const growingLists: readonly string[] = ['approvals', 'approvalPreviews', 'reopenedThreads'];

/** 列表超过 {@link storedListLimit} 项时只留前面的，`omitted` 按列表名写明没带上的还有几项；都没超过时原样，没有 `omitted`。 */
function withBoundedLists(result: Record<string, unknown>): Record<string, unknown> {
  const long = growingLists.flatMap(name => {
    const list = result[name];
    return Array.isArray(list) && list.length > storedListLimit ? [{ name, list: list as unknown[] }] : [];
  });
  if (long.length === 0) return result;
  return {
    ...result,
    ...Object.fromEntries(long.map(({ name, list }) => [name, list.slice(0, storedListLimit)])),
    omitted: Object.fromEntries(long.map(({ name, list }) => [name, list.length - storedListLimit]))
  };
}

/**
 * 交给平台存的那一份结果，体积有上限。平台随回执存的 `output` 至多 64 KiB（`teamExtensionOutputLimit`），超过即整笔失败，因此：
 * - 主干保护的阶段不带，只留修订号与要不要保留批准；改主干保护的结果不带之前的阶段——阶段名每个至多 10000 个字符（D-44），20 个阶段就有
 *   几百 KB；
 * - 随历史增长的列表只留前面的，并写明没带上的还有几项（{@link withBoundedLists}）；
 * - 推送重算的预览与批准触发的自动合并各是一份结果，照同样的写法。
 *
 * 全文在同一条命令的审计里，由收尾照完整的结果写。
 */
function storedResult(result: Record<string, unknown>): Record<string, unknown> {
  const stored = withBoundedLists(without(result, 'previousStages'));
  if ('policy' in stored) stored['policy'] = without(stored['policy'] as Workspace['policy'], 'stages');
  for (const part of ['preview', 'autoMerged'])
    if (typeof stored[part] === 'object' && stored[part] !== null)
      stored[part] = storedResult(stored[part] as Record<string, unknown>);
  return stored;
}

/** 按上限条件累加没有命中：并发的写入先提交、累加之后越线，整笔拒绝。 */
function refuseMissed(missed: QuotaMiss | null): void {
  if (missed !== null) throw adminRefusal('limit', '超过工作台的配额', { ...missed });
}

/**
 * 收尾改了的 Admin 行：订阅者、讨论、通知与审计、用量，最后是版本行与广播（取锁的先后见 `team-finish-writes.ts`）。工作台的用量由这次累加越过 80%
 * 时另写「用量接近上限」，按版本行锁住之后的值与这次的增量判定，并发越线时只有越过的那一条写。
 */
function finishWritesOf(
  { before, accrued, quota, previews, reviews }: FinishInput,
  after: Workspace,
  next: Workspace,
  env: Environment
): FinishWrites {
  const changes = stateChanges(after, next);
  const limits = quotaLimits(after, quota);
  const added = ({ id, subscribers }: PullRequest) =>
    subscribers.filter(userId => !after.prs[id].subscribers.includes(userId));
  return {
    previews,
    reviews,
    subscribers: changes.prs.updated
      .map(pr => ({ pullId: pr.id, userIds: added(pr) }))
      .filter(({ userIds }) => userIds.length > 0),
    reopened: changes.threads.updated.map(thread => thread.id),
    notices: changes.notifications.created,
    audit: changes.audit,
    accrued,
    quota: after.quota,
    nearAt: { versions: limits.versions * nearLimitRatio, storage: limits.storage * nearLimitRatio },
    nearLimit: usage => {
      const state = { ...next, usage: usage.after, quota: usage.quota, notifications: [] as Notice[] };
      notifyNearLimit(state, usage.before, quota, env);
      return state.notifications;
    },
    signal: nearLimit => {
      const notifications = { ...changes.notifications, created: [...changes.notifications.created, ...nearLimit] };
      return broadcastOf(signalOf(before, after, { ...changes, notifications })).changed;
    }
  };
}

/**
 * 收尾写在上面的副本：与重读的状态逐项比出要写回的行。预览写下之后不变，两边是同一份，不必为收尾复制、比较上万条变更。
 *
 * @param after - 重读之后的状态
 * @returns 可以就地改的副本
 */
export function settlingCopyOf(after: Workspace): Workspace {
  const { candidates, ...rest } = after;
  return { ...structuredClone(rest), candidates: { ...candidates } };
}

/**
 * 推送写完 `pull_meta` 之后重读到的变更请求，条数与状态都同推送之前读到的，否则整笔重来，不按过时的状态拼结果与通知。推送只锁名下审核中的那
 * 一条变更请求行：读过之后草稿进入了审核中时，推送等在 `pull_meta` 上、等到了才看得见，下一次平台锁住它、当场重算预览。写过 `pull_meta` 之后，
 * 没在审核的那几条也改不了状态：改状态的命令都要按修订号比较交换这一行。
 */
function demandSamePulls(before: Workspace, after: Workspace, command: FinishedCommand): void {
  if (command.type !== 'upload') return;
  const statusOf = ({ prs }: Workspace) =>
    Object.values(prs)
      .filter(pr => pr.taskId === command.taskId)
      .map(pr => `${pr.id}|${pr.status}`)
      .sort();
  if (statusOf(before).join() !== statusOf(after).join()) throw new RetryCommand('PRs of the task changed');
}

/**
 * 推送的配额按重读的状态再判一次，上限取这一次的：守卫读过之后配额改小了、或别人先推送过的，以重读的为准。推送不持有团队行，守卫读到的可能
 * 已经过时；其后到版本行锁住之前再变的，由按上限条件的累加兜住。
 */
function judgeQuota({ events, accrued, quota }: FinishInput, after: Workspace, userId: string): void {
  for (const event of events)
    if (event.command === 'upload') accrued.cap = guarded(() => quotaGuard(after, userId, event.fresh, quota));
}

/**
 * 平台的 `afterCommand` 里收尾一条命令：附表与新预览的历史部分写完之后调一次。得出此刻的状态、拼出 Admin 的结果与类别通知，写结论与订阅者的通知、
 * 审计（批准并合并、批准触发的自动合并各另有一条合并的审计），把审核者加进订阅者，重新打开讨论，累加用量，最后版本行加一并广播。
 *
 * @param context - `afterCommand` 的上下文
 * @param input - 执行之前的状态、命令、事件与写附表时累下的用量
 * @returns 交给平台的 `output`
 * @throws TeamCommitError `ext:limit`（并发的写入先提交、累加之后越过配额）：整笔回滚
 * @throws Error 状态与命令对不上（内部错误）
 *
 * @example
 * ```ts
 * const output = await finishCommand(context, { before, command, fingerprint, events: [event], reopened, accrued, quota });
 * return { output };
 * ```
 */
export async function finishCommand(context: FinishContext, input: FinishInput): Promise<AdminOutput> {
  const { app, partition, userId, now } = context;
  const { before, command, events, reopened, quota } = input;
  // 收尾只用标识：操作者的邮箱取自成员行，不取会话令牌
  const user: Identity = { id: userId, email: '', verified: true };
  const env: Environment = { now, id: () => app.newId() };
  const threadIds = [...reopened.values()].flat();
  const after = await (command.type === 'upload' ? pushedState : settledState)(context, input, threadIds);
  demandSamePulls(before, after, command);
  judgeQuota(input, after, userId);
  const next = settlingCopyOf(after);
  reopenThreadsIn(next, reopened);
  const written = next.notifications.length;
  const result = finishedResult({ user, env, before, next, events, reopened }, command);
  // 用量还没累加，执行前后相同：「用量接近上限」由收尾的写按版本行判定（{@link FinishWrites.nearLimit}）
  const settlement = { next, written, usage: after.usage, user, command, result, env, quota };
  settleNotices(settlement);
  settleAudit(settlement);
  refuseMissed(await app.writeFinish(partition, finishWritesOf(input, after, next, env)));
  return { admin: structuredClone(storedResult(result)) as TeamJsonObject, fingerprint: input.fingerprint };
}
