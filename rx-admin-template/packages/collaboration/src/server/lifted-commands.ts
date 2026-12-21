/**
 * @fileoverview 阶段 C 的命令入口经平台引擎执行 13 种上移命令（ADMIN-US-290 阶段 C，构建计划 C1～C3、C6、C7、C14、C15、§4、§5、§7、§8），
 * 阶段 E2 删掉。
 *
 * 一条上移命令在 Admin 的一个事务里（`repository.ts` 开启、重试与提交）：
 * 1. 平台的头几把锁：变更请求类先锁团队行、再共享锁调用者的成员行；推送只共享锁调用者的成员行（{@link firstLocks}）；
 * 2. Admin 的回执（`admin_private.operations`）：有则按 Admin 的规则重放，什么都不写；
 * 3. 其余的行锁：目标变更请求（推送锁分支名下的全部变更请求，构建计划 F14），改修订号的命令再锁 `pull_meta`（C6）；
 * 4. 守卫预检（C2）：照内存引擎同一组读取读状态（`scope.ts` 的 `gatherLifted()`，取锁的调用换成不加锁的读），按 Admin 的先后跑
 *    `team-rules.ts` 的守卫，第一个错误因此与现行一致；
 * 5. 翻译之后经平台的解析与引擎函数执行（{@link handlers}），绑在这个事务上（`pgTeamBoundDatabase()`，每一步一个保存点），扩展是常设扩展
 *    外包一层（{@link liftedExtension}）；组合命令的每一步用由 Admin 操作 ID 派生的平台操作 ID（C7）；
 * 6. 收尾：按执行之前读过的行重读状态，照现行的写法拼出结果与类别通知，再走引擎同一份收尾（`engine.ts` 的 `settle()`：订阅者通知、
 *    用量越线、审计、回执、修订号），只写 Admin 自己的行，广播带上平台那一步改到的行。
 *
 * 平台的拒绝（守卫预检之后只剩并发或两边规则的差异）经 `team-errors.ts` 的封闭表换成 Admin 的错误；平台已有回执而 Admin 没有时按内部错误
 * 拒绝（构建计划 [G6]）。
 */
import type { TeamPull } from '@aiao/rx-plugin-team';
import {
  approveAndMergeTeamPull,
  createTeamPull,
  deployTeamSchema,
  editTeamPull,
  generateTeamCandidate,
  mergeTeamBranch,
  mergeTeamPull,
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamCommitUpload,
  parseTeamMergeCommand,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullStateCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand,
  pgTeamBoundDatabase,
  pgTeamStore,
  reviewTeamPull,
  setTeamAutoMerge,
  setTeamMergePolicy,
  setTeamPullDraft,
  setTeamPullState,
  submitTeamPull,
  TeamCommitError,
  uploadTeamCommits,
  type TeamCommandEvent,
  type TeamCommitPartition,
  type TeamHookReads,
  type TeamPullContext,
  type TeamPullStore,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import type { PoolClient } from 'pg';
import { stageWaiting } from '../approval.js';
import { uuidv7, verifyFingerprints } from '../commit.js';
import {
  CollaborationError,
  demand,
  type AutoMergeLapse,
  type ChangeSet,
  type Check,
  type Command,
  type Environment,
  type Identity,
  type PullRequest,
  type QuotaLimits,
  type Resolution,
  type StoredCandidate,
  type Task,
  type Thread,
  type Workspace
} from '../model.js';
import type { OverrideMark } from '../overrides.js';
import { quotaLimits } from '../quota-limits.js';
import { authorize, prFor, taskFor } from './access.js';
import { preload } from './content.js';
import { notifyNewVersion, notifyRequested, notifyStageReady } from './discussion.js';
import { stepOperationId } from './encoding.js';
import { replayReceipt, settle, type EngineOptions } from './engine.js';
import { approvalPreviews, generatePreview, mergeIntoMain, previewInputs, previewSummary } from './governance.js';
import { announcePolicy } from './membership.js';
import { PgCommitStore } from './pg-store.js';
import { PgWorkspaceLoader, PgWorkspaceWriter, taskRef } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminTrunk } from './repository.js';
import { reportedViolations, schemaViolations } from './schemas.js';
import { gatherLifted, RetryCommand } from './scope.js';
import { stateChanges, type WorkspaceChanges } from './state-changes.js';
import type { RefLock, WorkspaceLoader } from './store.js';
import { adminKey, pgAdminAppStore, type AdminAppStore } from './team-app-store.js';
import { adminErrorOf, adminRefusal, type TeamRefusalFacts } from './team-errors.js';
import { candidatesOf, reviewsOf, stepsOf } from './team-events.js';
import { adminTeamExtension, needsHistory, registrationFactsOf, uploadChainRules } from './team-extension.js';
import { platformResolutionOf, recordIndexOf } from './team-keys.js';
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
  schemaGuards,
  submitGuards,
  uploadTaskGuards,
  type LiftedCommand,
  type PullMeta
} from './team-rules.js';
import { teamSchemaOf } from './team-schema.js';

/** 一次请求（一次尝试）的范围：平台交出的事件记在这里；是不是最后一次重试。 */
export interface LiftedScope {
  readonly events: TeamCommandEvent[];
  readonly lastAttempt: boolean;
}

/**
 * 包在常设扩展外面的阶段 C 扩展：钩子都委托给常设扩展；`afterCommand` 成功之后记下事件；`mapError` 在最后一次重试时把常设扩展交给
 * 重试的跨工作台商品标识冲突换成 `invalid`「商品的记录标识已被别的工作台占用」（详情 `reason: 'id-taken'`，同现行）。
 *
 * @param permanent - 常设扩展
 * @param scope - 这次请求的范围
 * @returns 交给平台引擎的扩展
 */
export function liftedExtension(
  permanent: TeamServerExtension<AdminAppStore>,
  scope: LiftedScope
): TeamServerExtension<AdminAppStore> {
  return {
    ...permanent,
    afterCommand: async (context, event) => {
      const effects = await permanent.afterCommand?.(context, event);
      scope.events.push(event);
      return effects;
    },
    mapError: error => {
      const mapped = permanent.mapError?.(error) ?? null;
      if (mapped !== 'transient' || !scope.lastAttempt) return mapped;
      return adminRefusal('invalid', '商品的记录标识已被别的工作台占用', { reason: 'id-taken' });
    }
  };
}

/**
 * 一条 Admin 命令范围内的 Admin 存储：`pull_meta` 的修订号相对这条命令开始时（这条命令里新建的 PR 是它建出时）至多加一，当前预览与
 * 订阅者取最后一次写入的；别的读写原样委托。每条 Admin 命令新包一个。
 *
 * @param store - 这个事务的 Admin 存储（可写）
 * @returns 包过的存储
 */
export function oncePerCommand(store: AdminAppStore): AdminAppStore {
  const baselines = new Map<string, number>();
  const baselineOf = async (partition: TeamCommitPartition, pullId: string, meta: PullMeta) => {
    const key = adminKey(partition, pullId);
    const known = baselines.get(key);
    if (known !== undefined) return known;
    const existing = (await store.pullMeta(partition, [pullId]))[pullId];
    const baseline = existing === undefined ? meta.revision : existing.revision;
    baselines.set(key, baseline);
    return baseline;
  };
  return {
    workbench: partition => store.workbench(partition),
    schema: (partition, version) => store.schema(partition, version),
    tasks: (partition, taskIds) => store.tasks(partition, taskIds),
    pullIdsOf: (partition, sourceRef) => store.pullIdsOf(partition, sourceRef),
    memberUsage: (partition, userId) => store.memberUsage(partition, userId),
    pullMeta: (partition, pullIds) => store.pullMeta(partition, pullIds),
    candidateMeta: (partition, candidateIds) => store.candidateMeta(partition, candidateIds),
    reviewMeta: (partition, pullId) => store.reviewMeta(partition, pullId),
    threads: (partition, pullIds) => store.threads(partition, pullIds),
    registerTask: (partition, task) => store.registerTask(partition, task),
    addVersionAuthor: (partition, taskId, userId) => store.addVersionAuthor(partition, taskId, userId),
    putPullMeta: async (partition, pullId, meta) => {
      const baseline = await baselineOf(partition, pullId, meta);
      await store.putPullMeta(partition, pullId, { ...meta, revision: Math.min(meta.revision, baseline + 1) });
    },
    putCandidateMeta: (partition, candidateId, meta) => store.putCandidateMeta(partition, candidateId, meta),
    putReviewMeta: (partition, pullId, seq, meta) => store.putReviewMeta(partition, pullId, seq, meta),
    addUsage: (partition, usage, member, cap) => store.addUsage(partition, usage, member, cap),
    appendChanges: (partition, log) => store.appendChanges(partition, log),
    newId: () => store.newId()
  };
}

/** 一条 Admin 命令里累下的用量（{@link deferredUsage}）：主干版本数、存储、各写入者的分支用量与推送通过配额判定时的上限。 */
export interface UsageHolder {
  versions: number;
  storage: number;
  readonly members: Record<string, { versions: number; bytes: number }>;
  cap: QuotaLimits | null;
}

/**
 * 一条 Admin 命令范围内的 Admin 存储：用量不在平台那一步里累加，记在 `holder` 里，由收尾在写回的最后几条语句里按上限条件累加（写入者的
 * 分支用量、版本行，同 Admin 专属命令的写回 `pg-workspace.ts`）：并发的写入先提交、累加之后越线即以 `limit` 整笔回滚，越过 80% 按版本行
 * 那条语句带回的前后值判定。行锁因此只覆盖提交本身，同一成员推送不同的分支、合并与推送彼此不在用量行上排队。
 *
 * @param store - 这个事务的 Admin 存储（可写）
 * @param holder - 这条命令累下的用量
 * @returns 包过的存储
 */
export function deferredUsage(store: AdminAppStore, holder: UsageHolder): AdminAppStore {
  return {
    ...bound(store),
    addUsage: (_partition, usage, member, cap) => {
      holder.versions += usage.versions;
      holder.storage += usage.storage;
      if (member !== null) {
        const mine = holder.members[member.userId] ?? { versions: 0, bytes: 0 };
        holder.members[member.userId] = { versions: mine.versions + member.versions, bytes: mine.bytes + member.bytes };
      }
      if (cap !== undefined && cap !== null) holder.cap = cap;
      return Promise.resolve(null);
    }
  };
}

/** 存储的方法绑在它自己身上（类的方法展开之后不带 `this`）。 */
function bound(store: AdminAppStore): AdminAppStore {
  return {
    workbench: partition => store.workbench(partition),
    schema: (partition, version) => store.schema(partition, version),
    tasks: (partition, taskIds) => store.tasks(partition, taskIds),
    pullIdsOf: (partition, sourceRef) => store.pullIdsOf(partition, sourceRef),
    memberUsage: (partition, userId) => store.memberUsage(partition, userId),
    pullMeta: (partition, pullIds) => store.pullMeta(partition, pullIds),
    candidateMeta: (partition, candidateIds) => store.candidateMeta(partition, candidateIds),
    reviewMeta: (partition, pullId) => store.reviewMeta(partition, pullId),
    threads: (partition, pullIds) => store.threads(partition, pullIds),
    registerTask: (partition, task) => store.registerTask(partition, task),
    addVersionAuthor: (partition, taskId, userId) => store.addVersionAuthor(partition, taskId, userId),
    putPullMeta: (partition, pullId, meta) => store.putPullMeta(partition, pullId, meta),
    putCandidateMeta: (partition, candidateId, meta) => store.putCandidateMeta(partition, candidateId, meta),
    putReviewMeta: (partition, pullId, seq, meta) => store.putReviewMeta(partition, pullId, seq, meta),
    addUsage: (partition, usage, member, cap) => store.addUsage(partition, usage, member, cap),
    appendChanges: (partition, log) => store.appendChanges(partition, log),
    newId: () => store.newId()
  };
}

// ———————————————————————————————————————— 命令入口 ————————————————————————————————————————

/** 一条上移命令的执行上下文（{@link runLiftedCommand}）：事务里的连接、调用者、工作台、时刻与部署注入的扩展。 */
export interface LiftedRun {
  /** 仓储开好事务的连接（以协作专用角色或迁移所有者登录） */
  readonly client: PoolClient;
  readonly user: Identity;
  readonly teamId: string;
  readonly appId: string;
  readonly env: Environment;
  /** 部署注入的扩展：特殊业务检查与配额设置 */
  readonly options: EngineOptions;
  /** 这是不是命令的最后一次重试（跨工作台的商品标识冲突在最后一次换成可读的拒绝） */
  readonly lastAttempt: boolean;
}

/** 平台那一步执行之后拼结果的函数：拿到执行之前与之后的状态与平台交出的事件，在 `next` 上写类别通知并交回 Admin 的结果。 */
type Finisher = (done: Done) => Record<string, unknown>;

/** 平台那一步执行之后：执行之前的状态、重读之后的状态（收尾在它上面写）与平台交出的事件。 */
interface Done {
  readonly before: Workspace;
  readonly next: Workspace;
  readonly events: readonly TeamCommandEvent[];
}

/** 平台那一步的上下文（{@link handlers} 用）。 */
interface Step {
  readonly run: LiftedRun;
  readonly partition: TeamCommitPartition;
  /** 守卫预检读到的状态（不再改） */
  readonly before: Workspace;
  /** 交给平台引擎函数的上下文：绑在 Admin 事务上的数据库、包过的扩展、调用者与时刻 */
  readonly pulls: TeamPullContext<AdminAppStore>;
  /** 平台的存储（读平台的 PR 修订号、分支名下的 PR 等） */
  readonly store: TeamPullStore;
  /** 新预览的覆盖标注，按 PR 标识（调平台之前算好，扩展写 `candidate_meta` 时取） */
  readonly histories: Map<string, readonly OverrideMark[]>;
  /** 新预览让重新打开的讨论（调平台之前算好，收尾时写进 `next`），按 PR 标识 */
  readonly reopened: Map<string, Thread[]>;
  /** 一键合并在平台的一步里生成、附表还没写的预览的 Admin 检查（调平台之前按现行算好；没有算时为 null） */
  pendingChecks: readonly Check[] | null;
  /** 这条命令有意不经平台（Admin 允许、平台不收的原地改状态，见 {@link stateSteps}）：没有平台的事件不是平台按回执重放 */
  local: boolean;
  /**
   * 一键合并那条 PR 的覆盖标注（调平台之前按现行算好；不是一键合并时为 null）。它的标识由平台生成、调平台之前不知道，这条命令又只建这一条
   * PR，所以按命令记，不按 PR 标识记（{@link histories}）
   */
  oneStepOverrides: readonly OverrideMark[] | null;
  /** 这条命令累下的工作台用量（{@link deferredUsage}），收尾在版本行那条语句里累加 */
  readonly usage: UsageHolder;
}

/** 每种上移命令在平台上怎么执行：调平台之前与调用本身，交回拼结果的函数。 */
type Handlers = {
  [K in LiftedCommand['type']]: (step: Step, command: Extract<LiftedCommand, { type: K }>) => Promise<Finisher>;
};

/**
 * 在调用方开好的事务里经平台引擎执行一条上移命令（见文件说明）。
 *
 * @param run - 执行上下文
 * @param command - 上移命令（命令解析已按 Admin 的 29 种形状核对过）
 * @returns Admin 的结果（形状与现行相同）
 * @throws CollaborationError Admin 的拒绝（守卫预检，或平台的拒绝经封闭表换来的）
 * @throws TeamCommitError 平台那一步遇到的可重试冲突（`unavailable`，带 SQLSTATE，由仓储整体重试）
 * @throws RetryCommand 推送之后分支名下的变更请求集合变了（仓储整体重试）
 */
export async function runLiftedCommand(run: LiftedRun, command: LiftedCommand): Promise<Record<string, unknown>> {
  const { client, user, env } = run;
  const partition = { teamId: run.teamId, appId: run.appId };
  demand(user.verified, 'forbidden', '需要已验证的用户身份');
  // 部署身份登记数据模式（ADMIN-US-246）：不是成员，不按查看权核对，走部署登记（同 `repository.registerSchema()`）
  if (command.type === 'schema' && user.deploy !== undefined)
    return deploySchema({ client, user, teamId: run.teamId, appId: run.appId, options: run.options }, command);
  const loader = new PgWorkspaceLoader(client, run.teamId, run.appId);
  demand(await loader.workbench(), 'forbidden', '当前用户没有操作权限');
  await firstLocks(loader, command, user);
  authorize(loader.state, user, 'read');
  if (await loader.receipt(command.operationId, env.now)) return replayed(loader, user, command);
  await rowLocks(loader, command);
  await gatherLifted(new UnlockedLoader(loader), command, user);
  const before = structuredClone(loader.state);
  const store = pgTeamStore(client);
  if (command.type === 'upload') {
    // 现行的先后：所有者与分支状态 → 版本指纹 → 首次登记与分支头（引擎在 plan() 之后、执行之前复算指纹）
    uploadTaskGuards(before, user, command);
    verifyFingerprints(command.commits);
  }
  const facts =
    command.type === 'upload' ? await registrationFactsOf(store, partition, command.register) : ({} as const);
  liftedGuards(before, user, command, facts);
  const scope: LiftedScope = { events: [], lastAttempt: run.lastAttempt };
  const step = stepOf(run, partition, before, store, scope);
  const finish = await (handlers[command.type] as (step: Step, command: LiftedCommand) => Promise<Finisher>)(
    step,
    command
  );
  if (scope.events.length === 0 && executes(command) && !step.local)
    return platformReplayed(loader, user, command, env.now);
  return finished(step, command, finish, scope.events);
}

/** 平台那一步的上下文：常设扩展带上调平台之前算好的覆盖标注，外包一层记事件；Admin 存储在这条命令里只给 `pull_meta` 加一次修订号。 */
function stepOf(
  run: LiftedRun,
  partition: TeamCommitPartition,
  before: Workspace,
  store: TeamPullStore,
  scope: LiftedScope
): Step {
  const histories = new Map<string, readonly OverrideMark[]>();
  const permanent = adminTeamExtension({
    quota: run.options.quota ?? defaultQuota,
    history: made => {
      const overrides = step.oneStepOverrides ?? histories.get(made.pullId);
      if (overrides === undefined)
        throw new Error(`the history of ${made.pullId} was not computed before the platform step`);
      return { overrides };
    },
    pendingChecks: () => {
      if (step.pendingChecks === null) throw new Error('a fresh preview was merged without its Admin checks');
      return step.pendingChecks;
    }
  });
  const usage: UsageHolder = { versions: 0, storage: 0, members: {}, cap: null };
  const app = oncePerCommand(deferredUsage(pgAdminAppStore(run.client), usage));
  const database = pgTeamBoundDatabase(run.client, (sql, mode) => (mode === 'write' ? app : pgAdminAppStore(sql)));
  const step: Step = {
    run,
    partition,
    before,
    pulls: { database, extension: liftedExtension(permanent, scope), userId: run.user.id, partition, now: run.env.now },
    store,
    histories,
    reopened: new Map(),
    pendingChecks: null,
    local: false,
    oneStepOverrides: null,
    usage
  };
  return step;
}

/** 会话里的数据模式登记由守卫预检拒绝（C12），从不调平台；别的命令都调平台、都交出事件。 */
const executes = (command: LiftedCommand) => command.type !== 'schema';

// ———————————————————————————————————————— 锁与回执 ————————————————————————————————————————

/** 变更请求类命令（推送之外）：平台先锁团队行。 */
const pullFamily = (command: LiftedCommand) => command.type !== 'upload' && command.type !== 'schema';

/**
 * 平台的头几把锁（构建计划 §4.1 第 3 步、§6）：变更请求类是团队行 → 调用者的成员行，推送只共享锁调用者的成员行（与平台 `commit_writer`
 * 同一把）。会话里的数据模式登记不取锁（守卫预检直接拒绝）。
 */
async function firstLocks(loader: PgWorkspaceLoader, command: LiftedCommand, user: Identity): Promise<void> {
  if (command.type === 'schema') return;
  if (pullFamily(command)) await loader.lockTeam();
  await loader.lockMembers([user.id]);
}

/** 命令的目标变更请求（没有目标的为空）。 */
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

/** 按命令的 Admin 修订号比较交换的命令（C6）：再锁 `pull_meta`。 */
const revisesPull = (command: LiftedCommand) =>
  command.type === 'candidate' || command.type === 'pr_state' || command.type === 'auto_merge';

/**
 * 其余的行锁（构建计划 §4.1 第 5 步）：推送锁分支名下的全部变更请求（F14），建与送审锁分支名下的全部变更请求，撤销阻塞意见锁所在分支名下
 * 的全部（与现行同一组），其余锁目标变更请求；改修订号的命令再锁它的 `pull_meta`（C6）。都按标识的顺序。
 */
async function rowLocks(loader: PgWorkspaceLoader, command: LiftedCommand): Promise<void> {
  if (
    command.type === 'upload' ||
    command.type === 'pr' ||
    command.type === 'submit' ||
    command.type === 'merge_branch'
  ) {
    await loader.lockPullMetaRows(await loader.lockTaskPrs(command.taskId));
    return;
  }
  const prId = targetPull(command);
  if (prId === null) return;
  const taskId = command.type === 'dismiss' ? await loader.prTask(prId) : undefined;
  if (taskId !== undefined) await loader.lockPullMetaRows(await loader.lockTaskPrs(taskId));
  else await loader.lockPrs([prId]);
  if (revisesPull(command)) await loader.lockPullMeta(prId);
  else if (taskId === undefined) await loader.lockPullMetaRows([prId]);
}

/**
 * 内存引擎同一组读取在命令入口这里的样子（{@link gatherLifted}）：锁已按平台的顺序取好，取锁的调用换成不加锁的读，其余原样委托。
 */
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

/** 按 Admin 的回执重放（C14）：推送另读分支，核对此刻仍可编辑。 */
async function replayed(loader: PgWorkspaceLoader, user: Identity, command: LiftedCommand) {
  if (command.type === 'upload') await loader.task(command.taskId, 'none');
  const state = loader.state;
  return replayReceipt(state, user, command, state.receipts[command.operationId]);
}

/**
 * 平台按它的回执重放、没有执行（构建计划 §7）：两个相同的推送同时到达，后到的一方等在引用锁上，平台在锁之下读到先到那一方的回执。先到
 * 那一方已提交，Admin 的回执此刻读得到，按 Admin 的规则重放；读不到说明两边的回执不一致（[G6]），按内部错误拒绝，什么都不写。
 */
async function platformReplayed(loader: PgWorkspaceLoader, user: Identity, command: LiftedCommand, now: number) {
  if (!(await loader.receipt(command.operationId, now)))
    throw new Error(
      `receipt stores disagree on ${command.operationId}: the platform replayed without an Admin receipt`
    );
  return replayed(loader, user, command);
}

// ———————————————————————————————————————— 调平台 ————————————————————————————————————————

/**
 * 跑一步平台的引擎函数：平台的拒绝（守卫预检之后只剩并发与规则差异）经封闭表换成 Admin 的错误，要按状态写的详情从守卫预检读到的状态
 * 取（保存点已回滚，锁还在，状态与预检时相同）；可重试的冲突原样抛给仓储。
 */
async function onPlatform<T>(step: Step, command: LiftedCommand, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof TeamCommitError) || error.code === 'unavailable') throw error;
    throw adminErrorOf(error, await refusalFacts(step, command));
  }
}

/** 组合命令里一步的平台操作 ID（C7）：`<步骤>:<Admin 操作 ID 的 SHA-256>`，重试时相同。 */
const stepId = (name: string, command: LiftedCommand) => stepOperationId(name, command.operationId);

/** 平台的 PR（守卫预检之后一定在）。 */
async function platformPull(step: Step, prId: string): Promise<TeamPull> {
  const pull = await step.store.readPull(step.partition, prId, false);
  if (pull === null) throw new Error(`pull ${prId} vanished after the guards`);
  return pull;
}

/** 分支名下全部 PR 的标识（升序）。 */
async function branchPullIds(step: Step, taskId: string): Promise<string[]> {
  return (await pgAdminAppStore(step.run.client).pullIdsOf(step.partition, taskRef(taskId))).sort();
}

/**
 * 新预览要读历史预览的部分（覆盖标注与重新打开的讨论，见 `team-extension.ts` 的 `CandidateHistory`）：要读时在调平台之前、在同一份三方
 * 输入上照现行的写法算好（`governance.ts` 的 `generatePreview()`，在状态的副本上），覆盖标注交给扩展写进 `candidate_meta`，重新打开的讨论
 * 留到收尾写进 `next`。
 *
 * @param step - 平台那一步的上下文
 * @param task - 来源分支
 * @param pr - 变更请求（送审新建时是即将建出的那一条）
 * @param resolutions - 冲突选择
 * @param pending - 还没入库的来源侧单元（推送带的新版本）
 */
async function prepareHistory(
  step: Step,
  task: Task,
  pr: PullRequest,
  resolutions: Resolution[],
  pending: readonly ChangeSet[] = []
): Promise<void> {
  const threads = Object.values(step.before.threads).filter(thread => thread.prId === pr.id);
  if (!needsHistory(task, threads)) return;
  const { run, before } = step;
  const scratch = structuredClone(before);
  scratch.prs[pr.id] = structuredClone(pr);
  const declaration = previewInputs(
    scratch,
    task,
    Object.hasOwn(before.prs, pr.id) ? pr : undefined,
    resolutions,
    pending
  );
  const facts = await preload(new PgCommitStore(run.client, run.teamId, run.appId, run.user.id, before.schema), {
    type: 'inputs',
    ...declaration
  });
  const effects = noEffects();
  const preview = generatePreview(scratch, run.user, scratch.prs[pr.id], resolutions, run.env, {
    facts,
    effects,
    checks: run.options.checks,
    quota: run.options.quota ?? defaultQuota
  });
  step.histories.set(pr.id, preview.candidate.overrides);
  step.reopened.set(
    pr.id,
    preview.reopenedThreads.map(id => scratch.threads[id])
  );
}

/** 一条 PR 的新预览重新打开的讨论（收尾写进 `next`），交回它们的标识。 */
function reopenIn(step: Step, next: Workspace, prId: string): string[] {
  const threads = step.reopened.get(prId) ?? [];
  for (const thread of threads) next.threads[thread.id] = structuredClone(thread);
  return threads.map(thread => thread.id);
}

/** 变更请求的当前预览（收尾时读，平台刚生成过一定在）。 */
function currentPreview(next: Workspace, pr: PullRequest): StoredCandidate {
  if (pr.candidateId === null || !Object.hasOwn(next.candidates, pr.candidateId))
    throw new Error(`pull ${pr.id} has no current preview after the platform step`);
  return next.candidates[pr.candidateId];
}

/** 推送与改状态清掉开着的自动合并时结果里的一项（ADMIN-US-263，同现行的 `clearAutoMerge()`）。 */
function clearedAutoMerge(pr: PullRequest, reason: Extract<AutoMergeLapse, 'source-updated' | 'withdrawn' | 'closed'>) {
  return pr.autoMerge === null ? {} : { autoMergeCleared: { prId: pr.id, by: pr.autoMerge.by, reason } };
}

/** 新的冲突选择翻成平台的：按任务分支与主干自共同起点以来改到的记录找实体（`team-keys.ts`）。 */
async function platformResolutions(step: Step, task: Task, resolutions: readonly Resolution[]) {
  if (!resolutions.length) return [];
  const { store, partition } = step;
  const chain = await store.readTaskChain(partition, task.head, 10_000);
  if (chain.kind !== 'mainline')
    return resolutions.map(resolution => platformResolutionOf(resolution, recordIndexOf([])));
  const merges = await store.readMainlineAfter(partition, chain.seq);
  const keys = [...chain.commits.flatMap(commit => commit.units), ...merges.flatMap(merge => merge.units)];
  const index = recordIndexOf(keys);
  return resolutions.map(resolution => platformResolutionOf(resolution, index));
}

// ———————————————————————————————————————— 各命令 ————————————————————————————————————————

/** 平台存储上扩展钩子读的那几样（不加锁地读 PR）：守卫预检照扩展的写法读版本链与主干。 */
function readsOf(store: TeamPullStore): TeamHookReads {
  return {
    readTrunk: partition => store.readTrunk(partition),
    readWorkbench: partition => store.readWorkbench(partition),
    readHead: (partition, ref) => store.readHead(partition, ref),
    readCommits: (partition, ids) => store.readCommits(partition, ids),
    readCommitRecords: (partition, ids) => store.readCommitRecords(partition, ids),
    readTaskChain: (partition, head, limit) => store.readTaskChain(partition, head, limit),
    readMainlineAfter: (partition, seq) => store.readMainlineAfter(partition, seq),
    readRecords: (partition, keys) => store.readRecords(partition, keys),
    findRecords: (partition, entity, field, values, type) => store.findRecords(partition, entity, field, values, type),
    openPullOf: (partition, sourceRef) => store.openPullOf(partition, sourceRef),
    listPulls: (partition, limit) => store.listPulls(partition, limit),
    readCandidates: (partition, ids) => store.readCandidates(partition, ids),
    readReviews: (partition, pullId) => store.readReviews(partition, pullId),
    readPull: (partition, pullId) => store.readPull(partition, pullId, false),
    readCandidatePreview: () => Promise.reject(new Error('the guard pre-checks never read a candidate preview'))
  };
}

/**
 * 推送（构建计划 §4.2 第一行）：守卫预检之后照扩展的写法先判配额与版本链（平台的解析先于扩展的钩子拒绝不是普通版本的提交，Admin 的
 * 先后要求配额在前），再经平台上传（审核中推送时平台在同一事务里重算预览）；平台返回之后分支名下的变更请求集合变了就整体重试。
 */
async function upload(step: Step, command: Extract<LiftedCommand, { type: 'upload' }>): Promise<Finisher> {
  const { before, run, partition } = step;
  const task = Object.hasOwn(before.tasks, command.taskId) ? before.tasks[command.taskId] : undefined;
  const locked = Object.values(before.prs)
    .filter(pr => pr.taskId === command.taskId)
    .map(pr => pr.id)
    .sort();
  const reviewing = Object.values(before.prs).find(pr => pr.taskId === command.taskId && pr.status === 'review');
  // 配额与版本链先核对（与扩展的 beforeUpload 同一份规则），通过了才拿这些单元算审核中那条变更请求的历史预览
  const scope = { app: pgAdminAppStore(run.client), reads: readsOf(step.store), partition, userId: run.user.id };
  await onPlatform(step, command, () =>
    uploadChainRules({ quota: run.options.quota ?? defaultQuota }, scope, {
      expectedHead: command.expectedHead,
      commits: command.commits
    })
  );
  if (task !== undefined && reviewing !== undefined)
    await prepareHistory(
      step,
      task,
      reviewing,
      [],
      command.commits.flatMap(commit => commit.units)
    );
  const body = {
    operationId: command.operationId,
    ref: taskRef(command.taskId),
    expectedHead: task === undefined ? null : command.expectedHead,
    commits: command.commits,
    ...(command.register === null ? {} : { meta: { register: command.register } })
  };
  await onPlatform(step, command, () =>
    uploadTeamCommits(step.pulls.database, run.user.id, parseTeamCommitUpload(partition, body), {
      extension: step.pulls.extension,
      regenerateOnPush: true,
      now: run.env.now
    })
  );
  const after = await branchPullIds(step, command.taskId);
  if (after.length !== locked.length || after.some((id, index) => id !== locked[index]))
    throw new RetryCommand('PRs of the task changed');
  return ({ next }) => {
    const head = taskFor(next, command.taskId).head;
    if (reviewing === undefined) return { taskId: command.taskId, head, preview: null };
    const pr = prFor(next, reviewing.id);
    const candidate = currentPreview(next, pr);
    const reopenedThreads = reopenIn(step, next, pr.id);
    notifyNewVersion(next, run.user.id, pr, run.env);
    return {
      taskId: command.taskId,
      head,
      preview: { prId: pr.id, ...previewSummary({ candidate, reopenedThreads }) },
      ...clearedAutoMerge(reviewing, 'source-updated')
    };
  };
}

/** 建草稿（`createTeamPull`，客户端选定的 PR 标识，P1）。 */
async function pr(step: Step, command: Extract<LiftedCommand, { type: 'pr' }>): Promise<Finisher> {
  const parsed = parseTeamPullCreateCommand({
    operationId: command.operationId,
    pullId: command.id,
    sourceRef: taskRef(command.taskId),
    title: command.title,
    description: command.description,
    draft: true
  });
  await onPlatform(step, command, () => createTeamPull(step.pulls, parsed));
  return ({ next }) => ({ prId: command.id, head: taskFor(next, command.taskId).head });
}

/** 送审：新建是平台的一步送审，原地送审草稿是改标题说明 → 转为待审核 → 生成预览（构建计划 §4.3）。 */
async function submit(step: Step, command: Extract<LiftedCommand, { type: 'submit' }>): Promise<Finisher> {
  const { before, run } = step;
  const { task, draft } = submitGuards(before, run.user, command);
  const target: PullRequest = draft ?? {
    id: command.id,
    taskId: task.id,
    authorId: run.user.id,
    title: command.title,
    description: command.description,
    target: 'shared',
    status: 'review',
    revision: 0,
    candidateId: null,
    subscribers: [run.user.id],
    autoMerge: null
  };
  await prepareHistory(step, task, target, []);
  if (draft === undefined) {
    const parsed = parseTeamSubmitCommand({
      operationId: command.operationId,
      pullId: command.id,
      sourceRef: taskRef(task.id),
      title: command.title,
      description: command.description,
      expectedSourceHead: command.expectedSource
    });
    await onPlatform(step, command, () => submitTeamPull(step.pulls, parsed));
  } else await promoteDraft(step, command, draft);
  return ({ next }) => {
    const pr = prFor(next, command.id);
    const candidate = currentPreview(next, pr);
    const reopenedThreads = reopenIn(step, next, pr.id);
    notifyRequested(next, run.user.id, pr, candidate, run.env);
    return {
      prId: pr.id,
      revision: pr.revision,
      head: task.head,
      ...previewSummary({ candidate, reopenedThreads })
    };
  };
}

/** 原地送审草稿：改标题与说明 → 转为待审核 → 生成预览，每一步一个派生的平台操作 ID。 */
async function promoteDraft(step: Step, command: Extract<LiftedCommand, { type: 'submit' }>, draft: PullRequest) {
  const edit = parseTeamPullEditCommand({
    operationId: await stepId('edit', command),
    expectedRevision: (await platformPull(step, draft.id)).revision,
    title: command.title,
    description: command.description
  });
  await onPlatform(step, command, () => editTeamPull(step.pulls, draft.id, edit));
  await toReview(step, command, draft.id);
}

/** 草稿转为待审核再生成预览（送审草稿与改状态为待审核共用）。 */
async function toReview(step: Step, command: LiftedCommand, prId: string): Promise<void> {
  const pull = await platformPull(step, prId);
  if (pull.draft === true) {
    const draft = parseTeamPullDraftCommand({
      operationId: await stepId('draft', command),
      draft: false,
      expectedRevision: pull.revision
    });
    await onPlatform(step, command, () => setTeamPullDraft(step.pulls, prId, draft));
  }
  const candidate = parseTeamCandidateCommand({
    operationId: await stepId('candidate', command),
    expectedRevision: (await platformPull(step, prId)).revision,
    resolutions: []
  });
  await onPlatform(step, command, () => generateTeamCandidate(step.pulls, prId, candidate));
}

/** 一键合并到主干（平台的 `mergeTeamBranch`：建 PR、生成预览与合并在平台的一步里）。 */
async function mergeBranch(step: Step, command: Extract<LiftedCommand, { type: 'merge_branch' }>): Promise<Finisher> {
  const { before } = step;
  const preview = await oneStepPreview(step, command);
  step.pendingChecks = preview.checks;
  step.oneStepOverrides = preview.overrides;
  const parsed = parseTeamSubmitCommand({
    operationId: command.operationId,
    sourceRef: taskRef(command.taskId),
    title: command.title,
    description: command.description,
    expectedSourceHead: command.expectedSource
  });
  await onPlatform(step, command, () => mergeTeamBranch(step.pulls, parsed));
  return ({ next, events }) => {
    const [merge] = events.flatMap(stepsOf).flatMap(event => (event.command === 'merge' ? [event] : []));
    if (merge === undefined) throw new Error('the one-step merge produced no merge event');
    return landed(next, before, merge.before.pullId, merge.result.mergeCommitId, merge.candidate.candidateId);
  };
}

/** 合并写进主干之后的结果（现行 `landPreview()` 的形状）：新的主干头、变更请求、来源分支、合并时的来源头、合并预览与此刻的策略。 */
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

/** 合并之后的结果（现行 `mergeCandidate()` 的形状）：`landed` 加这条变更请求上的审核记录、保留批准时的批准归属与合并人。 */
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

/** 改状态（构建计划 §4.3）：关闭；转为草稿（关闭的先重开）；转为待审核（关闭的先重开，草稿再转为待审核）并生成预览。 */
async function prState(step: Step, command: Extract<LiftedCommand, { type: 'pr_state' }>): Promise<Finisher> {
  const { before, run } = step;
  const previous = prFor(before, command.prId);
  const task = taskFor(before, previous.taskId);
  if (command.status === 'review') await prepareHistory(step, task, previous, []);
  await stateSteps(step, command, previous);
  return ({ next }) => {
    const pr = prFor(next, command.prId);
    if (command.status !== 'review')
      return {
        prId: pr.id,
        revision: pr.revision,
        at: run.env.now,
        ...clearedAutoMerge(previous, command.status === 'closed' ? 'closed' : 'withdrawn')
      };
    const candidate = currentPreview(next, pr);
    const reopenedThreads = reopenIn(step, next, pr.id);
    notifyRequested(next, run.user.id, pr, candidate, run.env);
    return { prId: pr.id, revision: pr.revision, at: run.env.now, ...previewSummary({ candidate, reopenedThreads }) };
  };
}

/**
 * 改状态在平台上的几步。Admin 允许的两种原地「改状态」平台不收（关闭已关闭的、草稿再转为草稿）：平台的行不动，只按 Admin 的编号给
 * `pull_meta` 加一、清掉当前预览（与现行相同）。
 */
async function stateSteps(step: Step, command: Extract<LiftedCommand, { type: 'pr_state' }>, previous: PullRequest) {
  const same =
    (command.status === 'closed' && previous.status === 'closed') ||
    (command.status === 'draft' && previous.status === 'draft');
  if (same) return revisePullMeta(step, previous);
  if (command.status === 'closed') return setState(step, command, previous.id, 'closed', command.operationId);
  if (previous.status === 'closed') await setState(step, command, previous.id, 'open', await stepId('reopen', command));
  if (command.status === 'review') return toReview(step, command, previous.id);
  const pull = await platformPull(step, previous.id);
  if (pull.draft === true) return;
  const draft = parseTeamPullDraftCommand({
    operationId: await stepId('draft', command),
    draft: true,
    expectedRevision: pull.revision
  });
  await onPlatform(step, command, () => setTeamPullDraft(step.pulls, previous.id, draft));
}

/** 平台的关闭或重开。 */
async function setState(
  step: Step,
  command: LiftedCommand,
  prId: string,
  state: 'open' | 'closed',
  operationId: string
): Promise<void> {
  const parsed = parseTeamPullStateCommand({
    operationId,
    expectedRevision: (await platformPull(step, prId)).revision
  });
  await onPlatform(step, command, () => setTeamPullState(step.pulls, prId, state, parsed));
}

/** 平台不动、Admin 照常加修订号的改状态：`pull_meta` 加一、清掉当前预览。 */
async function revisePullMeta(step: Step, previous: PullRequest): Promise<void> {
  step.local = true;
  await pgAdminAppStore(step.run.client).putPullMeta(step.partition, previous.id, {
    revision: previous.revision + 1,
    candidateId: null,
    subscribers: previous.subscribers
  });
}

/** 生成预览（平台的 `generateTeamCandidate`；冲突选择按记录翻成平台的位置，平台的预期修订号读平台的，C6）。 */
async function candidate(step: Step, command: Extract<LiftedCommand, { type: 'candidate' }>): Promise<Finisher> {
  const { before } = step;
  const previous = prFor(before, command.prId);
  const task = taskFor(before, previous.taskId);
  const resolutions = await platformResolutions(step, task, command.resolutions);
  await prepareHistory(step, task, previous, command.resolutions);
  const parsed = parseTeamCandidateCommand({
    operationId: command.operationId,
    expectedRevision: (await platformPull(step, command.prId)).revision,
    resolutions
  });
  await onPlatform(step, command, () => generateTeamCandidate(step.pulls, command.prId, parsed));
  return ({ next }) => {
    const pr = prFor(next, command.prId);
    const made = currentPreview(next, pr);
    return { candidateId: made.id, revision: pr.revision, reopenedThreads: reopenIn(step, next, pr.id) };
  };
}

/** 一次审核在收尾时的结果与类别通知：审核标识与新的审核修订号，批准让后续阶段可以审核时写「后续阶段可以审核了」。 */
function reviewed(
  done: Done,
  run: LiftedRun,
  guarded: ReturnType<typeof reviewGuards>,
  prId: string,
  expectedRevision: number
) {
  const { next, before } = done;
  const known = new Set(before.reviews.map(review => review.id));
  const entry = next.reviews.find(
    review => review.prId === prId && !known.has(review.id) && review.reviewerId === run.user.id
  );
  if (entry === undefined) throw new Error(`the review of ${prId} by ${run.user.id} is not loaded`);
  const { approval } = guarded;
  if (approval !== null) {
    const view = { ...next, approvalBases: before.approvalBases };
    notifyStageReady(view, run.user.id, prFor(next, prId), approval.candidate, approval.before, run.env);
    next.notifications = view.notifications;
  }
  return { reviewId: entry.id, revision: expectedRevision + 1 };
}

/** 平台自动合并失效的原因在 Admin 里的写法。 */
const lapseOf = (reason: 'permission' | 'source_updated'): AutoMergeLapse =>
  reason === 'permission' ? 'permission' : 'source-updated';

/** 批准或退回修改（平台的 `reviewTeamPull`；批准可能在同一步里触发自动合并）。 */
async function review(step: Step, command: Extract<LiftedCommand, { type: 'review' }>): Promise<Finisher> {
  const { before, run } = step;
  const guarded = reviewGuards(before, run.user, command);
  const flag = prFor(before, command.prId).autoMerge;
  const parsed = parseTeamReviewCommand({
    operationId: command.operationId,
    verdict: command.decision,
    candidateId: command.candidateId,
    reason: command.reason,
    expectedRevision: command.expectedRevision
  });
  await onPlatform(step, command, () => reviewTeamPull(step.pulls, command.prId, parsed));
  return done => {
    const recorded = reviewed(done, run, guarded, command.prId, command.expectedRevision);
    const [event] = done.events.flatMap(reviewsOf);
    const auto = event?.autoMerge;
    if (auto === undefined || flag === null) return recorded;
    if (auto.outcome === 'lapsed')
      return { ...recorded, autoMergeLapsed: { prId: command.prId, by: flag.by, reason: lapseOf(auto.lapse.reason) } };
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

/** 撤销阻塞意见（平台的 `reviewTeamPull`，结论 `dismiss`，记在被撤销者名下的修订号上）。 */
async function dismiss(step: Step, command: Extract<LiftedCommand, { type: 'dismiss' }>): Promise<Finisher> {
  const parsed = parseTeamReviewCommand({
    operationId: command.operationId,
    verdict: 'dismiss',
    reviewerId: command.reviewerId,
    reason: command.reason,
    expectedRevision: command.expectedRevision
  });
  await onPlatform(step, command, () => reviewTeamPull(step.pulls, command.prId, parsed));
  return ({ next, before }) => {
    const known = new Set(before.reviews.map(item => item.id));
    const entry = next.reviews.find(item => item.prId === command.prId && !known.has(item.id));
    if (entry === undefined) throw new Error(`the dismissal on ${command.prId} is not loaded`);
    return { reviewId: entry.id };
  };
}

/** 合并（平台的 `mergeTeamPull`，压缩合并，提交说明由扩展给 `Merge <标题>`）。 */
async function merge(step: Step, command: Extract<LiftedCommand, { type: 'merge' }>): Promise<Finisher> {
  const { run } = step;
  const parsed = parseTeamMergeCommand({
    operationId: command.operationId,
    candidateId: command.candidateId,
    expectedSourceHead: command.expectedSource,
    expectedTargetHead: command.expectedTarget
  });
  const receipt = await onPlatform(step, command, () => mergeTeamPull(step.pulls, command.prId, parsed));
  return done => mergedOutcome(done, command.prId, receipt.mergeCommitId, command.candidateId, run.user.id);
}

/** 批准并合并（平台的 `approveAndMergeTeamPull`）：两条审计、合并人是调用者。 */
async function approveMerge(step: Step, command: Extract<LiftedCommand, { type: 'approve_merge' }>): Promise<Finisher> {
  const { before, run } = step;
  const steps = approveMergeSteps(command);
  const guarded = reviewGuards(before, run.user, steps.review);
  const parsed = parseTeamApproveMergeCommand({
    operationId: command.operationId,
    candidateId: command.candidateId,
    expectedRevision: command.expectedRevision,
    reason: command.reason,
    expectedSourceHead: command.expectedSource,
    expectedTargetHead: command.expectedTarget
  });
  const result = await onPlatform(step, command, () => approveAndMergeTeamPull(step.pulls, command.prId, parsed));
  return done => {
    const recorded = reviewed(done, run, guarded, command.prId, command.expectedRevision);
    return {
      ...mergedOutcome(done, command.prId, result.merge.mergeCommitId, command.candidateId, run.user.id),
      ...recorded,
      trigger: 'approve_merge'
    };
  };
}

/** 开关自动合并（平台的 `setTeamAutoMerge`，平台的预期修订号读平台的，C6）。 */
async function autoMerge(step: Step, command: Extract<LiftedCommand, { type: 'auto_merge' }>): Promise<Finisher> {
  const { before, run } = step;
  const { previous } = autoMergeGuards(before, run.user, command);
  const parsed = parseTeamAutoMergeCommand({
    operationId: command.operationId,
    enabled: command.enabled,
    expectedRevision: (await platformPull(step, command.prId)).revision
  });
  await onPlatform(step, command, () => setTeamAutoMerge(step.pulls, command.prId, parsed));
  return ({ next }) => {
    const pr = prFor(next, command.prId);
    const by = previous === null ? run.user.id : previous.by;
    return { prId: pr.id, enabled: command.enabled, by, revision: pr.revision };
  };
}

/** 改主干保护（平台的 `setTeamMergePolicy`：阶段带标识与前置，压缩合并）。 */
async function policy(step: Step, command: Extract<LiftedCommand, { type: 'policy' }>): Promise<Finisher> {
  const { before, run } = step;
  const previous = before.policy;
  const keepApprovals = command.stages.length > 0 && (command.keepApprovals ?? previous.keepApprovals ?? false);
  const parsed = parseTeamPolicyCommand({
    operationId: command.operationId,
    expectedRevision: command.expectedVersion,
    policy: {
      stages: command.stages.map(({ id, name, minimum, reviewers, after }) => ({
        id,
        name,
        minimum,
        reviewers,
        after
      })),
      keepApprovals,
      mergeMethod: 'squash'
    }
  });
  await onPlatform(step, command, () => setTeamMergePolicy(step.pulls, parsed));
  return ({ next }) => announcePolicy(next, previous, run.user, command, run.env);
}

/** 会话里登记数据模式：守卫预检已拒绝（`schemaGuards()` 只放行部署身份，部署身份走 `repository.registerSchema()`）。 */
function schema(): Promise<Finisher> {
  throw new Error('schema commands in member sessions are refused by the guards before any platform step');
}

/** 每种上移命令在平台上怎么执行（构建计划 §4.2、§4.3）。 */
const handlers: Handlers = {
  upload,
  pr,
  submit,
  merge_branch: mergeBranch,
  pr_state: prState,
  candidate,
  review,
  dismiss,
  merge,
  approve_merge: approveMerge,
  auto_merge: autoMerge,
  policy,
  schema
};

// ———————————————————————————————————————— 部署登记数据模式 ————————————————————————————————————————

/** {@link deploySchema} 的上下文：事务里的连接、部署身份与工作台。 */
export interface SchemaDeployRun {
  readonly client: PoolClient;
  /** 部署身份 `deploy:<发布标识>`（`deploy` 字段是发布标识） */
  readonly user: Identity;
  readonly teamId: string;
  readonly appId: string;
  readonly options: EngineOptions;
}

/**
 * 部署登记新版本的数据模式（ADMIN-US-246 AC#4、AC#5，ADMIN-US-290 构建计划 C12、§4.6），在调用方开好的事务里：
 * 1. 平台的团队行锁（与平台的部署登记、变更请求命令同一把），读 Admin 的回执（同一发布重跑按回执交回）；
 * 2. Admin 的守卫（只放行部署身份、预期版本、清单格式、版本递增）与 Admin 对主干全部记录的检查（不满足以 `checks` 拒绝，前 100 条与总数）；
 * 3. 经平台的 `deployTeamSchema()`（绑在这个事务上，部署身份，主干 `shared`）升到新版本，再写 `schema_meta`；
 * 4. 收尾同命令入口：审计、回执、修订号加一，广播 `schema` 与 `audit`。
 *
 * @param run - 上下文
 * @param command - 数据模式命令（操作 ID 由发布标识与编号派生）
 * @returns `{ schemaVersion }`
 */
export async function deploySchema(
  run: SchemaDeployRun,
  command: Extract<Command, { type: 'schema' }>
): Promise<Record<string, unknown>> {
  const { client, user } = run;
  const env: Environment = { now: Date.now(), id: uuidv7 };
  const partition = { teamId: run.teamId, appId: run.appId };
  const loader = new PgWorkspaceLoader(client, run.teamId, run.appId);
  demand(await loader.workbench(), 'not_found', '工作台不存在', { workspace: `${run.teamId}/${run.appId}` });
  await loader.lockTeam();
  if (await loader.receipt(command.operationId, env.now))
    return replayReceipt(loader.state, user, command, loader.state.receipts[command.operationId]);
  const before = structuredClone(loader.state);
  const schema = schemaGuards(before, user, command);
  const found = schemaViolations(schema, await new PgCommitStore(client, run.teamId, run.appId).shared());
  demand(!found.length, 'checks', '主干数据不符合新的数据模式', {
    checks: found.slice(0, reportedViolations),
    total: found.length
  });
  try {
    await deployTeamSchema({
      database: pgTeamBoundDatabase(client, () => undefined),
      partition,
      deployId: user.id,
      schema: teamSchemaOf(schema),
      trunk: adminTrunk
    });
  } catch (error) {
    if (!(error instanceof TeamCommitError) || error.code === 'unavailable') throw error;
    throw adminErrorOf(error, { command: 'schema', current: before.schemaVersion });
  }
  await client.query(
    'INSERT INTO admin_private.schema_meta(team_id, app_id, version, manifest) VALUES ($1, $2, $3, $4)',
    [run.teamId, run.appId, schema.schemaVersion, JSON.stringify(schema)]
  );
  const after = new PgWorkspaceLoader(client, run.teamId, run.appId);
  if (!(await after.workbench())) throw new Error(`workbench ${run.teamId}/${run.appId} vanished during the deploy`);
  const next = structuredClone(after.state);
  const result = { schemaVersion: schema.schemaVersion };
  const quota = run.options.quota ?? defaultQuota;
  settle({ next, written: 0, usage: before.usage, user, command, result, env, quota });
  const changes = stateChanges(after.state, next);
  const writer = new PgWorkspaceWriter(client, run.teamId, run.appId, {
    actorId: user.id,
    operationId: command.operationId,
    quota
  });
  await writer.save(changes, noEffects(), env.now, signalOf(before, after.state, changes));
  return result;
}

// ———————————————————————————————————————— 收尾 ————————————————————————————————————————

/**
 * 平台那一步执行之后（构建计划 §4.1 第 9 步）：按执行之前读过的行（连同平台新建的 PR、候选与审核）重读状态，在它的副本上拼结果、写类别
 * 通知，再走引擎同一份收尾；只写 Admin 自己的行（通知、审计、回执、订阅者、重新打开的讨论），版本行加一并广播，广播的类别与标识另算上
 * 平台那一步改到的行。用量与配额越线已由扩展与收尾写好，写回不再累加、不再判定。
 */
async function finished(
  step: Step,
  command: LiftedCommand,
  finish: Finisher,
  events: readonly TeamCommandEvent[]
): Promise<Record<string, unknown>> {
  const { run, before } = step;
  const after = await reloaded(run, before, command, events);
  const next = structuredClone(after);
  const written = next.notifications.length;
  const result = finish({ before, next, events });
  settle({
    next,
    written,
    usage: before.usage,
    user: run.user,
    command: command as Command,
    result,
    env: run.env,
    quota: run.options.quota ?? defaultQuota
  });
  const changes = {
    ...stateChanges(after, next),
    usage: { versions: step.usage.versions, storage: step.usage.storage },
    memberUsage: step.usage.members
  };
  const quota = run.options.quota ?? defaultQuota;
  const writer = new PgWorkspaceWriter(run.client, run.teamId, run.appId, {
    actorId: run.user.id,
    operationId: command.operationId,
    quota
  });
  // 用量在写回的最后几条语句里按推送时的上限条件累加；越过 80% 按版本行那条语句带回的前后值判定（收尾按读到的用量算出的那几条不写）
  const effects = { ...noEffects(), quota: step.usage.cap, limits: quotaLimits(after, quota) };
  await writer.save(changes, effects, run.env.now, signalOf(before, after, changes));
  return structuredClone(result);
}

/** 平台那一步新建的 PR、候选与有新审核的 PR。 */
function createdBy(events: readonly TeamCommandEvent[]) {
  const steps = events.flatMap(stepsOf);
  return {
    prIds: steps.flatMap(item => (item.command === 'create' ? [item.result.pullId] : [])),
    candidateIds: events.flatMap(candidatesOf).map(made => made.candidate.candidateId),
    reviewPrIds: events.flatMap(reviewsOf).map(item => item.pull.pullId)
  };
}

/**
 * 平台那一步执行之后重读状态：执行之前读过的 PR、分支、候选、审核与讨论按标识重读，加上平台新建的 PR、候选与有新审核的 PR；首次推送另读
 * 新登记的分支。历史预览基准不变（批准不改它们），照搬。
 */
async function reloaded(
  run: LiftedRun,
  before: Workspace,
  command: LiftedCommand,
  events: readonly TeamCommandEvent[]
): Promise<Workspace> {
  const loader = new PgWorkspaceLoader(run.client, run.teamId, run.appId);
  if (!(await loader.workbench())) throw new Error(`workbench ${run.teamId}/${run.appId} vanished during the command`);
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

/**
 * 广播按哪份差异算（构建计划 C19，与现行的广播相同）：Admin 自己写的行（通知、审计、订阅者、讨论），加上平台那一步改到的行——新建与改了的
 * 变更请求、新的候选与审核、分支头与新登记的分支、主干头、策略与数据模式。
 */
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

// ———————————————————————————————————————— 拒绝的详情 ————————————————————————————————————————

/** 命令针对的变更请求（守卫预检读到的）；没有目标为 undefined。 */
function targetOf(before: Workspace, command: LiftedCommand): PullRequest | undefined {
  const prId = targetPull(command);
  return prId === null || !Object.hasOwn(before.prs, prId) ? undefined : before.prs[prId];
}

/** 合并类命令合并的预览（守卫预检读到的）；没有为 undefined。 */
function mergedPreview(before: Workspace, command: LiftedCommand): StoredCandidate | undefined {
  const id =
    command.type === 'merge' || command.type === 'approve_merge' ? command.candidateId
    : command.type === 'review' ? command.candidateId
    : null;
  return id === null || !Object.hasOwn(before.candidates, id) ? undefined : before.candidates[id];
}

/** `stale {current}` 的现值：按命令取 Admin 编号的修订号、审核修订号、策略修订号或分支头。 */
function currentOf(before: Workspace, command: LiftedCommand, user: Identity): number | string | undefined {
  const pr = targetOf(before, command);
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

/** 新的上移命令：编译期报出来。 */
function unknownCommand(command: never): never {
  throw new Error(`unknown lifted command ${JSON.stringify(command)}`);
}

/**
 * 一键合并的预览照现行算一遍（构建计划 C2 的守卫预检在一键合并上的延续，现行 `mergeIntoMain()`，在状态的副本上）：同字段冲突、检查不通过、
 * 没有改动按现行的先后与详情（至多 100 处，带记录的显示名）拒绝；通过时交回预览，它的 Admin 检查交给扩展（平台在一步里生成预览随即合并，
 * `candidate_meta` 要到命令末尾才写）。
 */
async function oneStepPreview(step: Step, command: Extract<LiftedCommand, { type: 'merge_branch' }>) {
  const { run, before } = step;
  const scratch = structuredClone(before);
  const task = taskFor(scratch, command.taskId);
  const pr: PullRequest = {
    id: `preview-${command.operationId}`,
    taskId: task.id,
    authorId: run.user.id,
    title: command.title,
    description: command.description,
    target: 'shared',
    status: 'review',
    revision: 0,
    candidateId: null,
    subscribers: [run.user.id],
    autoMerge: null
  };
  scratch.prs[pr.id] = pr;
  const facts = await preload(new PgCommitStore(run.client, run.teamId, run.appId, run.user.id, before.schema), {
    type: 'inputs',
    ...previewInputs(scratch, task, undefined, [])
  });
  mergeIntoMain(scratch, run.user, pr, run.env, {
    facts,
    effects: noEffects(),
    checks: run.options.checks,
    quota: run.options.quota ?? defaultQuota
  });
  return currentPreview(scratch, prFor(scratch, pr.id));
}

/** 一键合并在平台上因冲突或检查被拒时 Admin 的详情：照现行再算一遍，取它的拒绝详情（{@link oneStepPreview}）。 */
async function oneStepReports(step: Step, command: Extract<LiftedCommand, { type: 'merge_branch' }>) {
  try {
    await oneStepPreview(step, command);
    return {};
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    if (error.code === 'conflict') return { conflictReport: error.details };
    return error.code === 'checks' ? { checkReport: error.details } : {};
  }
}

/** 调用者在等的审批阶段（同现行 `team-rules.ts` 的批准门的写法：标识与名字）。 */
function waitingStages(before: Workspace, stages: ReturnType<typeof progress>, userId: string) {
  const waiting = stageWaiting(before.policy, stages, userId);
  return before.policy.stages.filter(stage => waiting.includes(stage.id)).map(({ id, name }) => ({ id, name }));
}

/**
 * 平台拒绝时要按状态写的详情（`team-errors.ts` 的 {@link TeamRefusalFacts}）：都从守卫预检读到的状态算（平台那一步的保存点已回滚，锁还在）。
 */
async function refusalFacts(step: Step, command: LiftedCommand): Promise<TeamRefusalFacts> {
  const { before, run } = step;
  const pr = targetOf(before, command);
  const preview = mergedPreview(before, command);
  const current = currentOf(before, command, run.user);
  const reports = command.type === 'merge_branch' ? await oneStepReports(step, command) : {};
  const facts: TeamRefusalFacts = {
    command: command.type,
    ...(current === undefined ? {} : { current }),
    ...reports
  };
  if (pr === undefined) return facts;
  const task = taskFor(before, pr.taskId);
  const blocking = blockingDetails(before, branchBlocking(before, task.id));
  if (preview === undefined) return { ...facts, blocking };
  return {
    ...facts,
    blocking,
    previewExpired: !isCurrent(before, pr, preview.id),
    conflictCount: preview.conflicts.length,
    checks: preview.checks,
    stages: progress(before, pr, preview),
    waiting: waitingStages(before, progress(before, pr, preview), run.user.id)
  };
}
