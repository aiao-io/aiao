/**
 * @fileoverview 阶段 E2 挂在平台命令入口上的 Admin 命令扩展（ADMIN-US-290 阶段 E2，D-49、D-50，平台后续 P6～P8）。
 *
 * 浏览器经平台的客户端直接调平台的命令（`teams/:teamId/apps/:appId/...`），Admin 的规则与收尾在平台的同一个事务里成立，取代阶段 C 的
 * `lifted-commands.ts`（命令入口先跑守卫、再调平台、再收尾）：
 * - `beforeUpload` / `beforeCommand`（P6）：平台的请求翻成 Admin 的命令，以只读执行器读命令之前的 Admin 状态（与阶段 C 同一组读取，
 *   `scope.ts` 的 `gatherLifted()`），按 Admin 的先后跑守卫（第一个错误因此与现行一致），一键合并另按平台的候选预览先拒绝冲突与检查不通过
 *   （{@link oneStepRefusal}），连同拒绝详情要用的事实记进 `memo`；
 * - `afterCommand`：常设扩展（`team-extension.ts`）写附表（新预览的覆盖标注与重新打开的讨论由它按平台的数据现算，`team-history.ts`），再照阶段 C 的收尾重读状态、拼 Admin 的结果、写类别通知，走引擎同一份收尾
 *   （`engine.ts` 的 `settle()`：订阅者通知、用量越线、审计、修订号）并写回（版本行加一并广播）；Admin 的结果成为平台结果的 `extension`
 *   （回执里同样存着它）。结果里变更请求的修订号是平台 PR 的修订号（客户端以它作预期修订号）；
 * - `refineRefusal`（P8）：平台在这条命令里拒绝时，按 `memo` 里命令之前的事实换成 Admin 的错误（`team-errors.ts` 的封闭表），带 Admin
 *   的错误码（`details.problem` 为 `ext:<码>`）、说明与详情。
 *
 * 只在 PostgreSQL 上（加载器与写回经 {@link AdminCommandApp} 的执行器）。Admin 自己调平台的地方（接替分支的改指等）仍用常设扩展，不经这里。
 */
import type { TeamPull } from '@aiao/rx-plugin-team';
import {
  TeamCommitError,
  type TeamCommandEvent,
  type TeamCommandHookContext,
  type TeamCommandName,
  type TeamCommandRequest,
  type TeamCommitPartition,
  type TeamJsonObject,
  type TeamServerExtension,
  type TeamUploadHookContext
} from '@aiao/rx-plugin-team/server';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { stageWaiting } from '../approval.js';
import { uuidv7 } from '../commit.js';
import {
  CollaborationError,
  type AutoMergeLapse,
  type Command,
  type Commit,
  type Environment,
  type Identity,
  type PullRequest,
  type QuotaSettings,
  type Stage,
  type StoredCandidate,
  type Workspace
} from '../model.js';
import { quotaLimits } from '../quota-limits.js';
import { authorize, prFor, taskFor } from './access.js';
import { notifyNewVersion, notifyRequested, notifyStageReady } from './discussion.js';
import { settle, type EngineOptions } from './engine.js';
import { approvalPreviews, previewSummary } from './governance.js';
import { parseCommand } from './input.js';
import { deferredUsage, oncePerCommand, type UsageHolder } from './lifted-commands.js';
import { announcePolicy } from './membership.js';
import { PgWorkspaceLoader, PgWorkspaceWriter, type Queryable } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { gatherLifted } from './scope.js';
import { stateChanges, type WorkspaceChanges } from './state-changes.js';
import type { RefLock, WorkspaceLoader } from './store.js';
import type { AdminCommandApp } from './team-app-store.js';
import {
  adminErrorOf,
  adminMessages,
  adminRefusal,
  extensionAdminCodes,
  type ExtensionAdminCode,
  type TeamRefusalFacts
} from './team-errors.js';
import { candidatesOf, reviewsOf, stepsOf } from './team-events.js';
import { adminChecksOf, adminTeamExtension, registrationFactsOf, reopenedThreadsKey } from './team-extension.js';
import { reportsOf } from './team-history.js';
import { adminResolutionOf } from './team-keys.js';
import {
  approveMergeSteps,
  autoMergeGuards,
  blockingDetails,
  branchBlocking,
  isCurrent,
  liftedGuards,
  progress,
  reviewGuards,
  reviewRevision,
  submitGuards,
  uploadTaskGuards,
  type LiftedCommand
} from './team-rules.js';

/** 部署级的设置：配额与特殊业务检查（同 Admin 引擎的 {@link EngineOptions}）。 */
export interface AdminCommandOptions {
  readonly quota?: QuotaSettings;
  readonly checks?: EngineOptions['checks'];
}

/** `memo` 里 Admin 的命令现场的键。 */
const sceneKey = 'admin:scene';

/** 平台那一步之后拼结果：命令之前的状态、重读之后的状态（收尾在它上面写）与平台交出的事件。 */
interface Done {
  readonly before: Workspace;
  readonly next: Workspace;
  readonly events: readonly TeamCommandEvent[];
  /** 新预览让重新打开的讨论（常设扩展按平台的数据算好记在 `memo` 里），按变更请求标识 */
  readonly reopened: ReadonlyMap<string, readonly string[]>;
}
type Finisher = (done: Done) => Record<string, unknown>;

/** 一条命令的 Admin 现场：`beforeUpload` / `beforeCommand` 记下，`afterCommand` 与 `refineRefusal` 读。 */
interface Scene {
  readonly command: LiftedCommand;
  readonly user: Identity;
  readonly env: Environment;
  readonly partition: TeamCommitPartition;
  /** 守卫读到的状态（不再改） */
  readonly before: Workspace;
  /** 这条命令累下的工作台用量（收尾在版本行那条语句里累加） */
  readonly usage: UsageHolder;
  /** 平台拒绝时换成 Admin 错误要用的事实（拒绝时才算：要读的行只在拒绝它的那类命令上读过） */
  readonly facts: () => TeamRefusalFacts;
  /** 收尾时拼 Admin 结果 */
  finish: Finisher;
}

/**
 * 平台交给应用存储的执行器当加载器、写回与提交存储的连接用：写模式是事务的 `pg` 连接，读模式是只读包装（只收 `SELECT`，取锁与写入都被拒）；
 * 加载器、写回与提交存储都只发 `query(text, values)`。
 */
const queryable = (app: AdminCommandApp): Queryable => app.sql as unknown as Queryable;

const isAdminCode = (code: string): code is ExtensionAdminCode =>
  (extensionAdminCodes as readonly string[]).includes(code);

/** Admin 规则的拒绝换成扩展能抛的错误（`ext:<码>`）；别的原样抛出。 */
function refused(error: unknown): never {
  if (!(error instanceof CollaborationError)) throw error;
  if (!isAdminCode(error.code))
    throw new Error(`Admin rule refused with ${error.code}, which an extension cannot carry`);
  throw adminRefusal(error.code, error.message, error.details as TeamJsonObject);
}

/** 跑一段 Admin 的规则，拒绝换成扩展的错误。 */
async function guarded<T>(rule: () => T | Promise<T>): Promise<T> {
  try {
    return await rule();
  } catch (error) {
    return refused(error);
  }
}

/** Admin 不经平台命令入口收的命令：工作台的登记、改标题、单独重开、单独取消草稿与改指来源（Admin 有自己的入口或不提供）。 */
function unsupported(request: TeamCommandRequest): never {
  throw adminRefusal('invalid', '操作不受支持', { command: request.command });
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const branchOfRef = (ref: string): string => {
  if (!ref.startsWith('tasks/')) throw adminRefusal('invalid', '来源必须是已登记的分支', { sourceRef: ref });
  return ref.slice('tasks/'.length);
};

/**
 * 平台的写命令翻成 Admin 的命令（守卫与收尾都认 Admin 的形状）。预期修订号按 Admin 的附表填（平台按它自己的修订号核对，客户端发的就是
 * 平台的）；审核的预期来源头取分支此刻的头（平台核对候选是否仍是当前的）。
 */
async function adminCommandOf(
  request: TeamCommandRequest,
  reads: { readPull(prId: string): Promise<TeamPull | null>; admin: Workspace }
): Promise<LiftedCommand> {
  const { input } = request;
  const operationId = input.operationId;
  const prId = request.target;
  const adminPr = () => (Object.hasOwn(reads.admin.prs, prId) ? reads.admin.prs[prId] : undefined);
  switch (request.command) {
    case 'create':
      if (input['draft'] !== true || typeof input['pullId'] !== 'string') return unsupported(request);
      return {
        type: 'pr',
        operationId,
        id: input['pullId'],
        taskId: branchOfRef(textOf(input['sourceRef'])),
        title: textOf(input['title']),
        description: textOf(input['description']),
        target: 'shared'
      };
    case 'submit':
      return {
        type: 'submit',
        operationId,
        id: textOf(input['pullId']),
        taskId: branchOfRef(textOf(input['sourceRef'])),
        title: textOf(input['title']),
        description: textOf(input['description']),
        expectedSource: textOf(input['expectedSourceHead'])
      };
    case 'merge_branch':
      return {
        type: 'merge_branch',
        operationId,
        taskId: branchOfRef(textOf(input['sourceRef'])),
        title: textOf(input['title']),
        description: textOf(input['description']),
        expectedSource: textOf(input['expectedSourceHead'])
      };
    case 'ready': {
      const pull = await reads.readPull(prId);
      const pr = adminPr();
      if (pull === null || pr === undefined) throw adminRefusal('not_found', '变更请求不存在');
      // 带了标题或说明的是原地送审草稿（同 `submit`），否则是改状态为待审核
      if (pull.draft === true && (Object.hasOwn(input, 'title') || Object.hasOwn(input, 'description')))
        return {
          type: 'submit',
          operationId,
          id: prId,
          taskId: pr.taskId,
          title: textOf(input['title'] ?? pull.title),
          description: textOf(input['description'] ?? pull.description ?? ''),
          expectedSource: textOf(input['expectedSourceHead'])
        };
      return { type: 'pr_state', operationId, prId, status: 'review', expectedRevision: pr.revision };
    }
    case 'close':
    case 'draft': {
      if (request.command === 'draft' && input['draft'] !== true) return unsupported(request);
      const pr = adminPr();
      if (pr === undefined) throw adminRefusal('not_found', '变更请求不存在');
      const status = request.command === 'close' ? 'closed' : 'draft';
      return { type: 'pr_state', operationId, prId, status, expectedRevision: pr.revision };
    }
    case 'candidate': {
      const pr = adminPr();
      if (pr === undefined) throw adminRefusal('not_found', '变更请求不存在');
      const resolutions = (input['resolutions'] as Parameters<typeof adminResolutionOf>[0][]).map(adminResolutionOf);
      return { type: 'candidate', operationId, prId, expectedRevision: pr.revision, resolutions };
    }
    case 'review': {
      const expectedRevision = Number(input['expectedRevision']);
      const reason = textOf(input['reason']);
      if (input['verdict'] === 'dismiss')
        return {
          type: 'dismiss',
          operationId,
          prId,
          reviewerId: textOf(input['reviewerId']),
          reason,
          expectedRevision
        };
      // 审核带客户端看到的来源头（平台后续 P9）：Admin 的守卫照现行核对；没带时取分支此刻的头（平台照样核对候选仍是当前的）
      const pr = adminPr();
      const seen = typeof input['expectedSourceHead'] === 'string' ? input['expectedSourceHead'] : undefined;
      return {
        type: 'review',
        operationId,
        prId,
        candidateId: (input['candidateId'] as string | null | undefined) ?? null,
        expectedSource: seen ?? (pr === undefined ? '' : (reads.admin.tasks[pr.taskId]?.head ?? '')),
        decision: input['verdict'] === 'approve' ? 'approve' : 'request_changes',
        reason,
        expectedRevision
      };
    }
    case 'merge':
      return {
        type: 'merge',
        operationId,
        prId,
        candidateId: textOf(input['candidateId']),
        expectedSource: textOf(input['expectedSourceHead']),
        expectedTarget: textOf(input['expectedTargetHead'])
      };
    case 'approve_merge':
      return {
        type: 'approve_merge',
        operationId,
        prId,
        candidateId: textOf(input['candidateId']),
        expectedRevision: Number(input['expectedRevision']),
        reason: textOf(input['reason']),
        expectedSource: textOf(input['expectedSourceHead']),
        expectedTarget: textOf(input['expectedTargetHead'])
      };
    case 'auto_merge': {
      const pr = adminPr();
      if (pr === undefined) throw adminRefusal('not_found', '变更请求不存在');
      return {
        type: 'auto_merge',
        operationId,
        prId,
        enabled: input['enabled'] === true,
        expectedRevision: pr.revision
      };
    }
    case 'policy': {
      const policy = input['policy'] as { stages: Stage[]; keepApprovals?: boolean; mergeMethod?: string };
      if (policy.mergeMethod !== undefined && policy.mergeMethod !== 'squash')
        throw adminRefusal('invalid', '主干保护只能用压缩合并', { field: 'policy.mergeMethod' });
      // 客户端总发完整的规则：与「不带时沿用」算出的相同就当作没说（Admin 的结果只在命令说了时带保留批准的两项）
      const inherited = policy.stages.length > 0 && (reads.admin.policy.keepApprovals ?? false);
      return {
        type: 'policy',
        operationId,
        stages: policy.stages,
        ...(policy.keepApprovals === undefined || policy.keepApprovals === inherited ?
          {}
        : { keepApprovals: policy.keepApprovals }),
        expectedVersion: Number(input['expectedRevision'])
      };
    }
    default:
      return unsupported(request);
  }
}

/** 上传翻成 Admin 的推送：首次推送的预期头是登记的起点（平台那一侧引用还不存在，预期头为 null）。 */
function adminUploadOf(context: TeamUploadHookContext<AdminCommandApp>): Extract<LiftedCommand, { type: 'upload' }> {
  const { command } = context;
  const register = (command.meta?.['register'] ?? null) as Extract<LiftedCommand, { type: 'upload' }>['register'];
  return {
    type: 'upload',
    operationId: command.operationId,
    taskId: branchOfRef(command.ref),
    expectedHead: command.expectedHead ?? register?.base ?? '',
    commits: command.commits.map(record => serializeCommitExchangeRecord(record) as unknown as Commit),
    register: register === null ? null : { originBase: null, ...register }
  };
}

/** 守卫读到的状态之上，平台锁已在：取锁的调用换成不加锁的读（同阶段 C 的写法）。 */
class UnlockedLoader implements WorkspaceLoader {
  readonly #inner: PgWorkspaceLoader;
  get state() {
    return this.#inner.state;
  }
  constructor(inner: PgWorkspaceLoader) {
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

/** 一条命令的 Admin 现场（{@link Scene}）的骨架：读命令之前的状态、认出调用者、跑守卫。 */
async function sceneOf(
  app: AdminCommandApp,
  partition: TeamCommitPartition,
  userId: string,
  now: number,
  command: (loader: PgWorkspaceLoader) => Promise<LiftedCommand>
): Promise<Scene> {
  const loader = new PgWorkspaceLoader(queryable(app), partition.teamId, partition.appId);
  if (!(await loader.workbench())) throw adminRefusal('forbidden', '当前用户没有操作权限');
  const member = loader.state.members[userId];
  const user: Identity = { id: userId, email: member?.email ?? '', verified: true };
  await guarded(() => authorize(loader.state, user, 'read'));
  // Admin 的命令解析照旧把关字段（如标题至多 9994 个字符，合并说明要带 `Merge ` 前缀）：翻译出的命令经它再核对一遍
  const translated = await command(loader);
  const adminCommand = (await guarded(() => parseCommand(JSON.parse(JSON.stringify(translated))))) as LiftedCommand;
  await gatherLifted(new UnlockedLoader(loader), adminCommand, user);
  const before = structuredClone(loader.state);
  return {
    command: adminCommand,
    user,
    env: { now, id: () => uuidv7() },
    partition,
    before,
    usage: { versions: 0, storage: 0, members: {}, cap: null },
    facts: () => refusalFacts(before, adminCommand, user),
    finish: () => {
      throw new Error(`the finisher of ${adminCommand.type} was not prepared`);
    }
  };
}

// ———————————————————————————————————————— 结果的拼法（平台那一步之前备好） ————————————————————————————————————————

/** 变更请求的当前预览（收尾时读，平台刚生成过一定在）。 */
function currentPreview(next: Workspace, pr: PullRequest): StoredCandidate {
  if (pr.candidateId === null || !Object.hasOwn(next.candidates, pr.candidateId))
    throw new Error(`pull ${pr.id} has no current preview after the platform step`);
  return next.candidates[pr.candidateId];
}

/** 一条 PR 的新预览重新打开的讨论：写进收尾的状态（解决标记清掉、修订号加一），交回它们的标识。 */
function reopenIn({ next, reopened }: Done, prId: string): string[] {
  const ids = reopened.get(prId) ?? [];
  for (const id of ids) {
    const thread = next.threads[id];
    thread.resolved = false;
    thread.revision++;
  }
  return [...ids];
}

/** 推送与改状态清掉开着的自动合并时结果里的一项（同现行的 `clearAutoMerge()`）。 */
function clearedAutoMerge(pr: PullRequest, reason: Extract<AutoMergeLapse, 'source-updated' | 'withdrawn' | 'closed'>) {
  return pr.autoMerge === null ? {} : { autoMergeCleared: { prId: pr.id, by: pr.autoMerge.by, reason } };
}

/** 合并写进主干之后的结果（现行 `landPreview()` 的形状）。 */
function landed(next: Workspace, before: Workspace, prId: string, head: string, candidateId: string) {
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

/** 合并之后的结果（现行 `mergeCandidate()` 的形状）。 */
function mergedOutcome(done: Done, prId: string, head: string, candidateId: string, mergedBy: string) {
  const { next, before } = done;
  const view = { ...next, approvalBases: before.approvalBases };
  const candidate = next.candidates[candidateId] ?? before.candidates[candidateId];
  if (candidate === undefined) throw new Error(`merge preview ${candidateId} is not loaded`);
  const pr = prFor(next, prId);
  return {
    ...landed(next, before, prId, head, candidateId),
    approvals: next.reviews.filter(review => review.prId === prId).map(review => review.id),
    ...(before.policy.keepApprovals && { approvalPreviews: approvalPreviews(view, pr, candidate) }),
    mergedBy
  };
}

/** 一次审核在收尾时的结果与类别通知。 */
function reviewed(done: Done, scene: Scene, guards: ReturnType<typeof reviewGuards>, prId: string, expected: number) {
  const { next, before } = done;
  const known = new Set(before.reviews.map(review => review.id));
  const entry = next.reviews.find(
    review => review.prId === prId && !known.has(review.id) && review.reviewerId === scene.user.id
  );
  if (entry === undefined) throw new Error(`the review of ${prId} by ${scene.user.id} is not loaded`);
  if (guards.approval !== null) {
    const view = { ...next, approvalBases: before.approvalBases };
    notifyStageReady(
      view,
      scene.user.id,
      prFor(next, prId),
      guards.approval.candidate,
      guards.approval.before,
      scene.env
    );
    next.notifications = view.notifications;
  }
  return { reviewId: entry.id, revision: expected + 1 };
}

const lapseOf = (reason: 'permission' | 'source_updated'): AutoMergeLapse =>
  reason === 'permission' ? 'permission' : 'source-updated';

/** 推送：审核中推送时平台随即重算那条变更请求的预览，收尾写「有新版本」。 */
function prepareUpload(scene: Scene, command: Extract<LiftedCommand, { type: 'upload' }>): Finisher {
  const { before, user, env } = scene;
  const reviewing = Object.values(before.prs).find(pr => pr.taskId === command.taskId && pr.status === 'review');
  return done => {
    const { next } = done;
    const head = taskFor(next, command.taskId).head;
    if (reviewing === undefined) return { taskId: command.taskId, head, preview: null };
    const pr = prFor(next, reviewing.id);
    const candidate = currentPreview(next, pr);
    const reopenedThreads = reopenIn(done, pr.id);
    notifyNewVersion(next, user.id, pr, env);
    return {
      taskId: command.taskId,
      head,
      preview: { prId: pr.id, ...previewSummary({ candidate, reopenedThreads }) },
      ...clearedAutoMerge(reviewing, 'source-updated')
    };
  };
}

/** 平台写命令的收尾：每种 Admin 命令照阶段 C 的写法，在平台那一步之前核对守卫、备好状态，交回平台那一步之后拼结果的函数。 */
async function prepareCommand(scene: Scene): Promise<Finisher> {
  const { before, user, env } = scene;
  const command = scene.command;
  switch (command.type) {
    case 'upload':
      return prepareUpload(scene, command);
    case 'pr':
      return ({ next }) => ({ prId: command.id, head: taskFor(next, command.taskId).head });
    case 'submit': {
      const { task } = await guarded(() => submitGuards(before, user, command));
      return done => {
        const { next } = done;
        const pr = prFor(next, command.id);
        const candidate = currentPreview(next, pr);
        const reopenedThreads = reopenIn(done, pr.id);
        notifyRequested(next, user.id, pr, candidate, env);
        return {
          prId: pr.id,
          revision: pr.revision,
          head: task.head,
          ...previewSummary({ candidate, reopenedThreads })
        };
      };
    }
    case 'merge_branch':
      return ({ next, events }) => {
        const [merge] = events.flatMap(stepsOf).flatMap(event => (event.command === 'merge' ? [event] : []));
        if (merge === undefined) throw new Error('the one-step merge produced no merge event');
        return landed(next, before, merge.before.pullId, merge.result.mergeCommitId, merge.candidate.candidateId);
      };
    case 'pr_state': {
      const previous = prFor(before, command.prId);
      return done => {
        const { next } = done;
        const pr = prFor(next, command.prId);
        if (command.status !== 'review')
          return {
            prId: pr.id,
            revision: pr.revision,
            at: env.now,
            ...clearedAutoMerge(previous, command.status === 'closed' ? 'closed' : 'withdrawn')
          };
        const candidate = currentPreview(next, pr);
        const reopenedThreads = reopenIn(done, pr.id);
        notifyRequested(next, user.id, pr, candidate, env);
        return { prId: pr.id, revision: pr.revision, at: env.now, ...previewSummary({ candidate, reopenedThreads }) };
      };
    }
    case 'candidate':
      return done => {
        const { next } = done;
        const pr = prFor(next, command.prId);
        const made = currentPreview(next, pr);
        return { candidateId: made.id, revision: pr.revision, reopenedThreads: reopenIn(done, pr.id) };
      };
    case 'review': {
      const guards = await guarded(() => reviewGuards(before, user, command));
      const flag = prFor(before, command.prId).autoMerge;
      return done => {
        const recorded = reviewed(done, scene, guards, command.prId, command.expectedRevision);
        const [event] = done.events.flatMap(reviewsOf);
        const auto = event?.autoMerge;
        if (auto === undefined || flag === null) return recorded;
        if (auto.outcome === 'lapsed')
          return {
            ...recorded,
            autoMergeLapsed: { prId: command.prId, by: flag.by, reason: lapseOf(auto.lapse.reason) }
          };
        const merge = auto.merge;
        return {
          ...recorded,
          autoMerged: {
            ...mergedOutcome(done, command.prId, merge.result.mergeCommitId, merge.candidate.candidateId, flag.by),
            trigger: 'auto_merge'
          }
        };
      };
    }
    case 'dismiss':
      return ({ next }) => {
        const known = new Set(before.reviews.map(item => item.id));
        const entry = next.reviews.find(item => item.prId === command.prId && !known.has(item.id));
        if (entry === undefined) throw new Error(`the dismissal on ${command.prId} is not loaded`);
        return { reviewId: entry.id };
      };
    case 'merge':
      return done => {
        const [merge] = done.events.flatMap(stepsOf).flatMap(event => (event.command === 'merge' ? [event] : []));
        if (merge === undefined) throw new Error('the merge produced no merge event');
        return mergedOutcome(done, command.prId, merge.result.mergeCommitId, command.candidateId, user.id);
      };
    case 'approve_merge': {
      const steps = approveMergeSteps(command);
      const guards = await guarded(() => reviewGuards(before, user, steps.review));
      return done => {
        const [merge] = done.events.flatMap(stepsOf).flatMap(event => (event.command === 'merge' ? [event] : []));
        if (merge === undefined) throw new Error('the approve-and-merge produced no merge event');
        const recorded = reviewed(done, scene, guards, command.prId, command.expectedRevision);
        return {
          ...mergedOutcome(done, command.prId, merge.result.mergeCommitId, command.candidateId, user.id),
          ...recorded,
          trigger: 'approve_merge'
        };
      };
    }
    case 'auto_merge': {
      const { previous } = await guarded(() => autoMergeGuards(before, user, command));
      return ({ next }) => {
        const pr = prFor(next, command.prId);
        const by = previous === null ? user.id : previous.by;
        return { prId: pr.id, enabled: command.enabled, by, revision: pr.revision };
      };
    }
    case 'policy': {
      const previous = before.policy;
      return ({ next }) => announcePolicy(next, previous, user, command, env);
    }
    case 'schema':
      throw adminRefusal('forbidden', '数据模式只由部署登记');
    default:
      return unknownCommand(command);
  }
}

function unknownCommand(command: never): never {
  throw new Error(`unknown lifted command ${JSON.stringify(command)}`);
}

// ———————————————————————————————————————— 收尾（平台那一步之后） ————————————————————————————————————————

/** 平台那一步新建的 PR、候选与有新审核的 PR。 */
function createdBy(events: readonly TeamCommandEvent[]) {
  const steps = events.flatMap(stepsOf);
  return {
    prIds: steps.flatMap(item => (item.command === 'create' ? [item.result.pullId] : [])),
    candidateIds: events.flatMap(candidatesOf).map(made => made.candidate.candidateId),
    reviewPrIds: events.flatMap(reviewsOf).map(item => item.pull.pullId)
  };
}

/** 平台那一步之后重读状态：命令之前读过的行按标识重读，加上平台新建的 PR、候选与有新审核的 PR；首次推送另读新登记的分支。 */
async function reloaded(app: AdminCommandApp, scene: Scene, events: readonly TeamCommandEvent[]): Promise<Workspace> {
  const { before, command, partition } = scene;
  const loader = new PgWorkspaceLoader(queryable(app), partition.teamId, partition.appId);
  if (!(await loader.workbench())) throw new Error(`workbench ${partition.teamId}/${partition.appId} vanished`);
  const created = createdBy(events);
  const tasks = new Set([...Object.keys(before.tasks), ...(command.type === 'upload' ? [command.taskId] : [])]);
  await loader.prs([...Object.keys(before.prs), ...created.prIds]);
  for (const taskId of tasks) await loader.task(taskId, 'none');
  for (const pr of Object.values(loader.state.prs)) if (!tasks.has(pr.taskId)) await loader.task(pr.taskId, 'none');
  await loader.candidates([...Object.keys(before.candidates), ...created.candidateIds]);
  await loader.reviewsFor([...before.reviews.map(item => item.prId), ...created.reviewPrIds]);
  await loader.threads(Object.keys(before.threads));
  const state = loader.state;
  if (before.approvalBases !== undefined) state.approvalBases = structuredClone(before.approvalBases);
  return state;
}

/** Admin 变更请求里平台持有的与附表里的字段：两边任一变了就算这条变更请求改了（广播的 `prs` 类别）。 */
const prPrint = (pr: PullRequest) =>
  JSON.stringify([
    pr.taskId,
    pr.title,
    pr.description,
    pr.status,
    pr.revision,
    pr.candidateId,
    pr.subscribers,
    pr.autoMerge
  ]);

/** 广播按哪份差异算：Admin 自己写的行，加上平台那一步改到的行（同阶段 C）。 */
function signalOf(before: Workspace, after: Workspace, admin: WorkspaceChanges): WorkspaceChanges {
  const prs = Object.values(after.prs);
  const created = prs.filter(item => !Object.hasOwn(before.prs, item.id));
  const updated = prs.filter(
    item => Object.hasOwn(before.prs, item.id) && prPrint(before.prs[item.id]) !== prPrint(item)
  );
  const known = new Set(before.reviews.map(item => item.id));
  const tasks = Object.values(after.tasks);
  return {
    ...admin,
    policy: JSON.stringify(before.policy) === JSON.stringify(after.policy) ? null : after.policy,
    schema: before.schemaVersion === after.schemaVersion ? null : after.schema,
    tasks: tasks.filter(item => !Object.hasOwn(before.tasks, item.id)),
    heads: Object.fromEntries(
      tasks
        .filter(item => Object.hasOwn(before.tasks, item.id) && before.tasks[item.id].head !== item.head)
        .map(item => [item.id, { from: before.tasks[item.id].head, to: item.head }])
    ),
    shared: before.head === after.head ? null : { from: before.head, to: after.head },
    prs: {
      created,
      updated: [...updated, ...admin.prs.updated.filter(item => !updated.some(pr => pr.id === item.id))]
    },
    candidates: Object.values(after.candidates).filter(item => !Object.hasOwn(before.candidates, item.id)),
    reviews: after.reviews.filter(item => !known.has(item.id))
  };
}

/** 结果里变更请求的修订号换成平台 PR 的修订号（客户端以它作下一条命令的预期修订号）。 */
async function withPullRevision(
  context: TeamCommandHookContext<AdminCommandApp>,
  result: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const prId = result['prId'];
  if (typeof prId !== 'string' || typeof result['revision'] !== 'number' || Object.hasOwn(result, 'reviewId'))
    return result;
  const pull = await context.reads.readPull(context.partition, prId);
  return pull === null ? result : { ...result, revision: pull.revision };
}

/**
 * 平台那一步之后的收尾（同阶段 C 的 `finished()`）：重读状态、拼结果、写类别通知，走引擎同一份收尾，只写 Admin 自己的行，版本行加一并广播。
 */
async function finished(
  options: AdminCommandOptions,
  context: TeamCommandHookContext<AdminCommandApp>,
  scene: Scene,
  event: TeamCommandEvent
): Promise<Record<string, unknown>> {
  const app = context.app;
  const events = [event];
  const after = await reloaded(app, scene, events);
  const next = structuredClone(after);
  const written = next.notifications.length;
  const reopened = context.memo.get(reopenedThreadsKey) as ReadonlyMap<string, readonly string[]> | undefined;
  const result = scene.finish({ before: scene.before, next, events, reopened: reopened ?? new Map() });
  const quota = options.quota ?? defaultQuota;
  settle({
    next,
    written,
    usage: scene.before.usage,
    user: scene.user,
    command: scene.command as Command,
    result,
    env: scene.env,
    quota
  });
  const changes = {
    ...stateChanges(after, next),
    usage: { versions: scene.usage.versions, storage: scene.usage.storage },
    memberUsage: scene.usage.members
  };
  const writer = new PgWorkspaceWriter(queryable(app), scene.partition.teamId, scene.partition.appId, {
    actorId: scene.user.id,
    operationId: scene.command.operationId,
    quota
  });
  const effects = { ...noEffects(), quota: scene.usage.cap, limits: quotaLimits(after, quota) };
  await writer.save(changes, effects, scene.env.now, signalOf(scene.before, after, changes));
  return structuredClone(result);
}

/**
 * 一键合并的拒绝（ADMIN-US-262 步骤四，契约 C12）：平台在一步里生成候选随即合并，被拒时事务已回滚、读不到候选，所以在平台那一步之前按平台的
 * 候选预览（来源引用此刻与主干合并的结果，同一个事务里紧接着生成的候选就是它）照现行的先后与详情拒绝：有同字段冲突即 `conflict`（详情写明冲突
 * 在哪，至多 100 处，另给总数），检查不通过即 `checks`（逐条写明在哪与说明）。改动超限与分支上的修改已全在主干上由平台随后拒绝（同一个
 * `limit`、`empty`）。
 */
async function oneStepRefusal(
  options: AdminCommandOptions,
  context: TeamCommandHookContext<AdminCommandApp>,
  scene: Scene,
  command: Extract<LiftedCommand, { type: 'merge_branch' }>
): Promise<void> {
  const { reads, partition } = context;
  const preview = await reads.readCandidatePreview(partition, `tasks/${command.taskId}`, []);
  const schema = scene.before.schema;
  const { checks, places } = await adminChecksOf({ checks: options.checks }, reads, partition, schema, preview.delta);
  const reports = await reportsOf({ reads, partition }, preview, checks, places, schema);
  if (reports.conflictReport !== undefined)
    throw adminRefusal('conflict', adminMessages.mergeBranchConflict, reports.conflictReport as TeamJsonObject);
  if (reports.checkReport !== undefined)
    throw adminRefusal('checks', adminMessages.mergeBranchChecks, reports.checkReport as TeamJsonObject);
}

// ———————————————————————————————————————— 拒绝的详情 ————————————————————————————————————————

/** 命令针对的变更请求标识；没有为 null。 */
function targetPull(command: LiftedCommand): string | null {
  switch (command.type) {
    case 'pr_state':
    case 'candidate':
    case 'review':
    case 'dismiss':
    case 'merge':
    case 'approve_merge':
    case 'auto_merge':
      return command.prId;
    default:
      return null;
  }
}

/** `stale {current}` 的现值。 */
function currentOf(before: Workspace, command: LiftedCommand, user: Identity): number | string | undefined {
  const prId = targetPull(command);
  const pr = prId !== null && Object.hasOwn(before.prs, prId) ? before.prs[prId] : undefined;
  switch (command.type) {
    case 'candidate':
    case 'pr_state':
    case 'auto_merge':
      return pr?.revision;
    case 'review':
    case 'approve_merge':
      return reviewRevision(before, command.prId, user.id);
    case 'dismiss':
      return reviewRevision(before, command.prId, command.reviewerId);
    case 'policy':
      return before.policy.version;
    case 'merge':
      return before.head;
    case 'submit':
    case 'merge_branch':
    case 'upload':
    case 'pr':
      return before.tasks[command.taskId]?.head;
    case 'schema':
      return before.schemaVersion;
    default:
      return unknownCommand(command);
  }
}

/** 平台拒绝时要按状态写的详情：都从命令之前读到的状态算（平台的事务已回滚）。 */
function refusalFacts(before: Workspace, command: LiftedCommand, user: Identity): TeamRefusalFacts {
  const prId = targetPull(command);
  const pr = prId !== null && Object.hasOwn(before.prs, prId) ? before.prs[prId] : undefined;
  const previewId =
    command.type === 'merge' || command.type === 'approve_merge' || command.type === 'review' ?
      command.candidateId
    : null;
  const preview =
    previewId !== null && Object.hasOwn(before.candidates, previewId) ? before.candidates[previewId] : undefined;
  const current = currentOf(before, command, user);
  const facts: TeamRefusalFacts = { command: command.type, ...(current === undefined ? {} : { current }) };
  if (pr === undefined) return facts;
  const blocking = blockingDetails(before, branchBlocking(before, pr.taskId));
  if (preview === undefined) return { ...facts, blocking };
  const stages = progress(before, pr, preview);
  const waiting = stageWaiting(before.policy, stages, user.id);
  return {
    ...facts,
    blocking,
    previewExpired: !isCurrent(before, pr, preview.id),
    conflictCount: preview.conflicts.length,
    checks: preview.checks,
    stages,
    waiting: before.policy.stages.filter(stage => waiting.includes(stage.id)).map(({ id, name }) => ({ id, name }))
  };
}

/** 平台的命令名在 Admin 里对应的命令（在第一个钩子之前就被拒、没有现场时按它查表）。 */
const adminTypes: Readonly<Record<TeamCommandName, LiftedCommand['type']>> = {
  upload: 'upload',
  schema: 'schema',
  policy: 'policy',
  create: 'pr',
  candidate: 'candidate',
  review: 'review',
  merge: 'merge',
  close: 'pr_state',
  reopen: 'pr_state',
  submit: 'submit',
  merge_branch: 'merge_branch',
  approve_merge: 'approve_merge',
  auto_merge: 'auto_merge',
  edit: 'pr_state',
  draft: 'pr_state',
  retarget: 'pr_state',
  ready: 'pr_state'
};

/**
 * 平台的拒绝换成 Admin 的错误（`ext:<码>`）：有现场时按命令之前的事实查封闭表，在第一个钩子之前就被拒的（成员资格、终态的来源、幂等键）
 * 只按命令名查；已经是 Admin 的、可重试的与表里没有的原样交回。
 */
function refine(error: TeamCommitError, memo: ReadonlyMap<string, unknown>, command: TeamCommandName): TeamCommitError {
  const scene = memo.get(sceneKey) as Scene | undefined;
  const problem = error.details['problem'];
  if (error.code === 'unavailable' || (typeof problem === 'string' && problem.startsWith('ext:'))) return error;
  let admin: CollaborationError;
  try {
    admin = adminErrorOf(error, scene === undefined ? { command: adminTypes[command] } : scene.facts());
  } catch {
    return error;
  }
  if (!isAdminCode(admin.code)) return error;
  return adminRefusal(admin.code, admin.message, admin.details as TeamJsonObject);
}

// ———————————————————————————————————————— 扩展 ————————————————————————————————————————

/**
 * 阶段 E2 挂在平台命令入口上的 Admin 命令扩展（见文件说明）。
 *
 * @param options - 部署级的配额设置与特殊业务检查
 * @returns 交给 `teamCommitHandler` 的扩展（应用存储是 {@link AdminCommandApp}）
 *
 * @example
 * ```ts
 * const handler = teamCommitHandler({
 *   database: pgTeamDatabase(pool, {}, sql => pgAdminCommandApp(sql)),
 *   extension: adminCommandExtension({ quota: quotaSettings(env) }),
 *   verifier, origins, regenerateOnPush: true, deployOnlySchema: true
 * });
 * ```
 */
export function adminCommandExtension(options: AdminCommandOptions): TeamServerExtension<AdminCommandApp> {
  const permanent = adminTeamExtension({ quota: options.quota ?? defaultQuota, checks: options.checks });
  return {
    ...permanent,
    beforeUpload: async context => {
      await permanent.beforeUpload?.(context);
      const { app, partition, userId, now } = context;
      const scene = await sceneOf(app, partition, userId, now, () => Promise.resolve(adminUploadOf(context)));
      const command = scene.command as Extract<LiftedCommand, { type: 'upload' }>;
      await guarded(() => uploadTaskGuards(scene.before, scene.user, command));
      const facts = await registrationFactsOf(context.reads, partition, command.register);
      await guarded(() => liftedGuards(scene.before, scene.user, command, facts));
      scene.finish = await prepareCommand(scene);
      context.memo.set(sceneKey, scene);
    },
    beforeCommand: async (context, request) => {
      const { app, partition, userId, now, reads } = context;
      const scene = await sceneOf(app, partition, userId, now, async loader => {
        // 翻译要读目标变更请求（Admin 的修订号、所属分支与分支头）：先读它们，其余照守卫的读取
        if (request.target !== '') await loader.prs([request.target]);
        const pr = loader.state.prs[request.target];
        if (pr !== undefined) await loader.task(pr.taskId, 'none');
        return adminCommandOf(request, { readPull: prId => reads.readPull(partition, prId), admin: loader.state });
      });
      await guarded(() => liftedGuards(scene.before, scene.user, scene.command, {}));
      if (scene.command.type === 'merge_branch') await oneStepRefusal(options, context, scene, scene.command);
      scene.finish = await prepareCommand(scene);
      context.memo.set(sceneKey, scene);
    },
    afterCommand: async (context, event) => {
      const scene = context.memo.get(sceneKey) as Scene | undefined;
      if (scene === undefined) throw new Error(`no Admin scene for ${event.command}: the before hook did not run`);
      const app = oncePerCommand(deferredUsage(context.app, scene.usage));
      await permanent.afterCommand?.({ ...context, app }, event);
      const result = await withPullRevision(context, await finished(options, context, scene, event));
      return { output: JSON.parse(JSON.stringify(result)) as TeamJsonObject };
    },
    refineRefusal: refine
  };
}
