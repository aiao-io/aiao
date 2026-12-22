/**
 * @fileoverview 平台扩展钩子用的 Admin 存储（ADMIN-US-290 阶段 C，构建计划 §5、T12）：钩子在平台的同一个事务里读写 Admin 自己的行——
 * 分支登记与状态、成员的分支用量、工作台的配额与用量、数据模式的 Admin 描述（`schema_meta`），以及阶段 C 新的附表 `pull_meta`、
 * `candidate_meta`、`review_meta` 与合并的变更日志。
 *
 * 平台按模式给出两种：检查与推导钩子拿只读的（PostgreSQL 上是平台的只读执行器，写或加锁即 `TeamExtensionFault`；内存里是冻结的副本，
 * 写或取锁即抛 TypeError），`afterCommand` 拿可写的。这里定义接口、内存实现（`MemoryTeamDatabase` 的应用存储）与 PostgreSQL 实现
 * （{@link pgAdminAppStore}，读写迁移 `202612200290_team_storage.sql` 的附表与 Admin 自己的表，S3）。
 *
 * 阶段 E2 起钩子承担整条命令（构建计划 §3.3、X20、X27）：`pull_meta` 的原子写法、通知与审计、版本行与广播，以及引擎用的加载器与写回
 * （PostgreSQL 的在 `pg-workspace.ts`，内存的在这里）也在这个接口里。
 */
import type { TeamReview } from '@aiao/rx-plugin-team';
import type { TeamAppMode, TeamCommitPartition, TeamHookReads, TeamSqlExecutor } from '@aiao/rx-plugin-team/server';
import type { MemoryTeamExtension } from '@aiao/rx-plugin-team/testing';
import { lineageLimit, originOf, type BlockingReview } from '../approval.js';
import { uuidv7 } from '../commit.js';
import {
  CollaborationError,
  demand,
  receiptRetentionMs,
  signalKinds,
  type Comment,
  type DataRow,
  type Member,
  type MemberUsage,
  type Notice,
  type PullRequest,
  type QuotaItem,
  type QuotaLimits,
  type QuotaOverride,
  type Receipt,
  type Review,
  type SchemaManifest,
  type Task,
  type Thread,
  type Workspace,
  type WorkspaceSignal,
  type WorkspaceUsage
} from '../model.js';
import { commentOf, threadOf, type CommentRow, type TaskRow, type ThreadRow } from '../rows.js';
import { parseSchemaManifest } from '../schema.js';
import type { TeamCommand } from '../team-commands/families.js';
import { taskRef } from '../team-commands/request.js';
import { finishStatement, type FinishStatement, type WrittenRow } from './pg-finish-writes.js';
import { lineageFactsSelect, type LineageRows } from './pg-lineage.js';
import { SnapshotLoader, type PushedChain, type PushedFacts, type SnapshotScope } from './pg-snapshot.js';
import {
  assertAdminOnly,
  emptyState,
  insertAuditEntries,
  insertNotices,
  PgWorkspaceLoader,
  PgWorkspaceWriter,
  platformFields,
  receiptSweepLimit,
  sideRow,
  teamRefLockKey,
  withoutNearLimit,
  writePullMeta,
  type HookWorkspaceLoader,
  type HookWorkspaceWriter,
  type WriterContext
} from './pg-workspace.js';
import type { Effects } from './plan.js';
import { notifyNearLimit } from './quota.js';
import { broadcastOf, type Broadcast } from './signal.js';
import type { AuditEntry, ThreadComment, WorkspaceChanges } from './state-changes.js';
import type { RefLock } from './store.js';
import { writeInSteps, type FinishWrites } from './team-finish-writes.js';
import { trunkSeqOf } from './team-history.js';
import { commitMetaOf } from './team-hook-reads.js';
import {
  policyOf,
  pullRequestOf,
  pullStatusOf,
  reviewOf,
  storedCandidateOf,
  type CandidateMeta,
  type PullMeta,
  type ReviewMeta,
  type RuleState
} from './team-rules.js';

/** Admin 的分支登记与状态行（头取自平台的引用）。 */
export type TeamTaskRow = Omit<Task, 'head'>;

/** 工作台的 Admin 行：主干的根、配额覆盖值与用量（`admin_private.workspaces` 精简之后的那几列）。 */
export interface AdminWorkbenchRow {
  readonly root: string;
  readonly quota: QuotaOverride;
  readonly usage: WorkspaceUsage;
}

/** 条件累加没有命中的一项（{@link AdminAppStore.addUsage}）：越过的是哪一项、提交之后的用量与配额（`limit` 拒绝的详情）。 */
export interface QuotaMiss {
  readonly item: Extract<QuotaItem, 'storage' | 'member-versions' | 'member-bytes'>;
  readonly used: number;
  readonly quota: number;
}

/** 合并写进 `admin_changes` 的一条：新的主干头与逐条记录的前后值。 */
export interface AdminChangeLog {
  readonly head: string;
  readonly records: readonly { readonly id: string; readonly before: DataRow | null; readonly after: DataRow | null }[];
}

/**
 * 一条分支连同来源链上各条分支，判定合并的拦截项要看的行（{@link AdminAppStore.lineage}）：只有判定要用的几列，不带讨论的评论与审核的
 * 附表——组合命令里刚建的变更请求与刚写的审核要到 `afterCommand` 才有附表。
 */
export interface LineageFacts {
  /** 来源链上的分支，从这条分支起由近到远，至多到来源链的深度上限；分支没有登记时为空 */
  readonly tasks: readonly Pick<Task, 'id' | 'originTaskId' | 'succeededFrom'>[];
  /** 这些分支名下的全部变更请求（任何状态） */
  readonly prs: readonly Pick<PullRequest, 'id' | 'taskId' | 'status'>[];
  /** 这些变更请求上的审核记录，按写入的先后（平台的审核序号）跨变更请求排好 */
  readonly reviews: readonly BlockingReview[];
  /** 这些变更请求上未解决的必须处理讨论，按创建的先后 */
  readonly threads: readonly Pick<Thread, 'id' | 'prId' | 'required' | 'resolved'>[];
}

/** `pull_meta` 的原子写法除了修订号加一还改什么：不给 `candidateId` 时当前预览不动，给 `null` 清掉，给标识换成它。 */
export interface PullMetaPatch {
  readonly candidateId?: string | null;
}

/** 守卫判过的一条命令（阶段 E2）：请求翻回的 Admin 命令，与 `meta.admin` 里写附表、收尾还要用的两项。 */
export interface GuardedRequest {
  readonly command: Exclude<TeamCommand, { type: 'schema' }>;
  /** Admin 请求的指纹，随结果存进平台的回执 */
  readonly fingerprint: string;
  /** 请求写明的 Admin 修订号，写 `pull_meta` 时按它比较交换；这种命令不按它核对时为 `null` */
  readonly revision: number | null;
}

/**
 * 一次尝试（一个事务）里钩子之间共用的暂存：平台在同一个事务里先后调用几个钩子，前面读到的由后面接着用。只活在内存里，不随事务写回，
 * 因此读模式下也能写。
 */
export interface TxScratch {
  /** 平台写之前的局部状态（算命令前后的差异用）；还没读过为 `null` */
  before: Workspace | null;
  /** 守卫读过的状态，同一个事务里不重读；还没读过为 `null` */
  rules: RuleState | null;
  /** 守卫判过的命令；守卫没有跑（推送主干的根）时没有 */
  request?: GuardedRequest;
  /** `before` 连来源链上各条分支名下的变更请求、审核记录与必须处理的讨论都在（合并的几种命令） */
  lineage?: boolean;
}

/**
 * 一份空的暂存：每次尝试建一份，只读与可写的存储都交进它（`team-database.ts`）。
 *
 * @returns 新的暂存
 */
export const freshScratch = (): TxScratch => ({ before: null, rules: null });

/** 新建变更请求的来源分支：引用，与守卫读到的头。 */
export interface PullSource {
  readonly ref: string;
  readonly head: string;
}

/** 一条分支与它所在的工作台，连同要推送的版本链要的已有数据，见 {@link AdminAppStore.branchState}。 */
export interface BranchState extends PushedFacts {
  /** 局部状态，不含变更请求 */
  readonly state: Workspace;
  /** 名下全部变更请求的标识 */
  readonly pullIds: readonly string[];
}

/**
 * 钩子与引擎读写 Admin 行的接口（ADMIN-US-290 构建计划 §3.3、X20、X27）。都按分区（团队 × 应用）读写；只读模式下的写会失败（见文件说明）。
 *
 * @remarks
 * `pull_meta` 只有原子的写法：不先读再整行写，并发的订阅不会被写丢。
 *
 * 写的先后（X28）：`pull_meta` → 其余 Admin 行 → {@link AdminAppStore.bumpVersion} 最后。
 */
export interface AdminAppStore {
  /** 工作台的 Admin 行；没有初始化为 `null` */
  workbench(partition: TeamCommitPartition): Promise<AdminWorkbenchRow | null>;
  /** 某个版本的 Admin 清单（`schema_meta`）；没有为 `null` */
  schema(partition: TeamCommitPartition, version: number): Promise<SchemaManifest | null>;
  /** 分支登记与状态行（带「被谁接替」）；不在的不出现 */
  tasks(partition: TeamCommitPartition, taskIds: readonly string[]): Promise<TeamTaskRow[]>;
  /** 来源引用的全部 PR 标识（任何状态） */
  pullIdsOf(partition: TeamCommitPartition, sourceRef: string): Promise<string[]>;
  /** 成员的分支用量；没写过为零 */
  memberUsage(partition: TeamCommitPartition, userId: string): Promise<MemberUsage>;
  /** `pull_meta`，以 PR 标识为键；没有的不出现 */
  pullMeta(partition: TeamCommitPartition, pullIds: readonly string[]): Promise<Record<string, PullMeta>>;
  /** `candidate_meta`，以候选标识为键；没有的不出现 */
  candidateMeta(
    partition: TeamCommitPartition,
    candidateIds: readonly string[]
  ): Promise<Record<string, CandidateMeta>>;
  /** 某个 PR 的 `review_meta`，以平台审核序号为键 */
  reviewMeta(partition: TeamCommitPartition, pullId: string): Promise<Record<string, ReviewMeta>>;
  /** 这些 PR 上的讨论线程（含评论），按创建顺序 */
  threads(partition: TeamCommitPartition, pullIds: readonly string[]): Promise<Thread[]>;
  /** 写分支登记与状态行（首次推送） */
  registerTask(partition: TeamCommitPartition, task: TeamTaskRow): Promise<void>;
  /** 版本作者追加一人（已有则不变） */
  addVersionAuthor(partition: TeamCommitPartition, taskId: string, userId: string): Promise<void>;
  /** 写 `candidate_meta` 的一行 */
  putCandidateMeta(partition: TeamCommitPartition, candidateId: string, meta: CandidateMeta): Promise<void>;
  /** 写 `review_meta` 的一行 */
  putReviewMeta(partition: TeamCommitPartition, pullId: string, seq: number, meta: ReviewMeta): Promise<void>;
  /**
   * 累加用量：工作台的主干版本数与存储，分支上的版本另计入写入者。给了 `cap`（推送通过配额判定时的上限，ADMIN-US-248）时按它做条件累加：
   * 累加之后存储超过配额、或写入者超过本人份额（并发的写入先提交）即不累加那一项，交回越过的是哪一项、提交之后的用量与配额；调用方
   * 整笔拒绝（扩展抛出拒绝，平台回滚这一步）。合并不判定配额，不给 `cap`。
   */
  addUsage(
    partition: TeamCommitPartition,
    usage: WorkspaceUsage,
    member: { readonly userId: string; readonly versions: number; readonly bytes: number } | null,
    cap?: QuotaLimits | null
  ): Promise<QuotaMiss | null>;
  /** 追加一条合并的变更日志 */
  appendChanges(partition: TeamCommitPartition, log: AdminChangeLog): Promise<void>;
  /** 新的 Admin 标识（UUIDv7，审核记录等用） */
  newId(): string;
  /**
   * 引擎用的加载器，读这个事务里的行。取锁的读法要用可写的存储：变更请求与 `pull_meta` 的行锁、引用锁在只读的存储上被拒（PostgreSQL 上
   * 是平台的只读执行器拒绝，内存里抛 TypeError）。
   *
   * @param partition - 分区
   * @param scope - 接下来要读的范围：PostgreSQL 上随 `workbench()` 一条语句读好，范围之外的照旧逐条读；不给就都逐条读。只影响往返的次数，
   *   读到的相同
   * @returns 局部状态为空的新加载器
   */
  loader(partition: TeamCommitPartition, scope?: SnapshotScope): HookWorkspaceLoader;
  /**
   * 工作台、成员与用量，连同一条分支的登记行、头与名下变更请求的标识，以及核对要推送的版本链要的（{@link PushedFacts}）：推送先按它判，判过了、
   * 名下又有变更请求时才去读它们。PostgreSQL 上一条语句。
   *
   * @param partition - 分区
   * @param taskId - 分支；没有登记时局部状态里没有它
   * @param pushed - 要推送的版本链
   * @returns 见 {@link BranchState}；工作台没有初始化为 `null`
   */
  branchState(partition: TeamCommitPartition, taskId: string, pushed: PushedChain): Promise<BranchState | null>;
  /**
   * Admin 专属命令的写回（自带版本行与广播，不再另调 {@link AdminAppStore.bumpVersion}）。
   *
   * @param partition - 分区
   * @param context - 操作者、操作 ID 与配额设置
   * @returns 写回
   */
  writer(partition: TeamCommitPartition, context: WriterContext): HookWorkspaceWriter;
  /**
   * 判定一条分支的合并拦截项要看的行：来源链、链上各条分支名下的变更请求、它们的审核记录与未解决的必须处理讨论，一次读完——往返次数与来源链
   * 的深度、变更请求的条数都无关（ADMIN-US-262 的技术笔记，RV-01a239c809df74599b501219fa5b274d）。
   *
   * @param partition - 分区
   * @param taskId - 分支标识
   * @returns 见 {@link LineageFacts}
   */
  lineage(partition: TeamCommitPartition, taskId: string): Promise<LineageFacts>;
  /**
   * 共享锁住一条分支的引用：到提交为止，推送这条分支的命令等在它上面，合并与它不互斥的读照常。
   *
   * @param partition - 分区
   * @param sourceRef - 分支的引用
   */
  holdBranch(partition: TeamCommitPartition, sourceRef: string): Promise<void>;
  /**
   * 写新建变更请求的附表，只在来源分支的头仍是 `source.head` 时。先以 {@link AdminAppStore.holdBranch} 锁住它：核对在另一条语句里，等到锁
   * 之后才取快照，锁释放前刚提交的推送看得到。
   *
   * @param partition - 分区
   * @param pullId - PR 标识
   * @param meta - 附表的一行
   * @param source - 来源分支的引用与预期的头
   * @returns 写下了没有；头已经移动时交回 `false`、什么都不写
   */
  createPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta, source: PullSource): Promise<boolean>;
  /**
   * 这些 PR 的修订号各加一，按需换当前预览；订阅者不动。一条语句，按标识的顺序取锁。
   *
   * @param partition - 分区
   * @param pullIds - PR 标识，重复的只算一次；空列表什么都不做
   * @param patch - 当前预览怎么改
   * @throws Error 有 PR 没有附表（内部错误）
   */
  bumpPullMeta(partition: TeamCommitPartition, pullIds: readonly string[], patch: PullMetaPatch): Promise<void>;
  /**
   * 修订号等于 `expected` 时加一，按需换当前预览（比较交换）。
   *
   * @param partition - 分区
   * @param pullId - PR 标识
   * @param expected - 预期的修订号
   * @param patch - 当前预览怎么改
   * @returns 写下了没有；对不上（或没有附表）交回 `false`、什么都不写
   */
  casPullRevision(
    partition: TeamCommitPartition,
    pullId: string,
    expected: number,
    patch: PullMetaPatch
  ): Promise<boolean>;
  /**
   * 追加一个订阅者（已订阅则不变），不动修订号与当前预览。并发的两次追加都留下。
   *
   * @param partition - 分区
   * @param pullId - PR 标识
   * @param userId - 订阅者
   * @throws Error PR 没有附表（内部错误）
   */
  addSubscriber(partition: TeamCommitPartition, pullId: string, userId: string): Promise<void>;
  /**
   * 移走一个订阅者（没订阅则不变），不动修订号与当前预览。同时别人的追加与移走都留下。
   *
   * @param partition - 分区
   * @param pullId - PR 标识
   * @param userId - 订阅者
   * @throws Error PR 没有附表（内部错误）
   */
  removeSubscriber(partition: TeamCommitPartition, pullId: string, userId: string): Promise<void>;
  /**
   * 写通知（只新增）。
   *
   * @param partition - 分区
   * @param notices - 新通知
   */
  insertNotifications(partition: TeamCommitPartition, notices: readonly Notice[]): Promise<void>;
  /**
   * 写审计（只新增），按发生顺序。条数要另交给 {@link AdminAppStore.bumpVersion} 计入版本行。
   *
   * @param partition - 分区
   * @param entries - 新审计事件
   */
  insertAudit(partition: TeamCommitPartition, entries: readonly AuditEntry[]): Promise<void>;
  /**
   * 重新打开讨论并把修订号加一；解决时的预览标识留着。
   *
   * @param partition - 分区
   * @param threadIds - 讨论标识；空列表什么都不做
   * @throws Error 有讨论不在（内部错误）
   */
  reopenThreads(partition: TeamCommitPartition, threadIds: readonly string[]): Promise<void>;
  /**
   * 版本行加一、累加审计条数，并在同一条语句里向团队频道广播失效通知。必须是事务的最后一次写：所有写事务只在版本行上排队。
   *
   * @param partition - 分区
   * @param change - 新审计的条数与广播的内容（修订号由这里补上）
   * @returns 新的修订号
   * @throws Error 版本行不在（内部错误）
   */
  bumpVersion(
    partition: TeamCommitPartition,
    change: { readonly auditCount: number; readonly signal: Broadcast['changed'] }
  ): Promise<number>;
  /**
   * 收尾要写的 Admin 行（`team-finish.ts`）：与 {@link writeInSteps} 一样一样写的相同，PostgreSQL 上是一条语句；越过「接近上限」的线时另有
   * 通知与广播各一条。必须是命令对 Admin 的最后一次写。
   *
   * @param partition - 分区
   * @param writes - 要写的行
   * @returns 写完为 `null`；并发的写入先提交、累加之后越过配额时是越过的那一项，这时整笔要回滚
   * @throws Error 要改的行不在（内部错误）
   */
  writeFinish(partition: TeamCommitPartition, writes: FinishWrites): Promise<QuotaMiss | null>;
  /**
   * 这次尝试共用的暂存：同一个事务里只读与可写的存储交回同一个对象，下一次尝试是新的。
   *
   * @returns 暂存
   * @throws Error PostgreSQL 的存储建出来时没有交进暂存（内部错误，见 {@link pgAdminAppStore}）
   */
  scratch(): TxScratch;
}

/**
 * 内存里的 Admin 状态（键是 `团队|应用|…`）：与平台的状态放在同一份事务副本里，一起提交、一起丢弃。
 */
export interface AdminAppState {
  workbenches: Record<string, AdminWorkbenchRow>;
  schemas: Record<string, SchemaManifest>;
  tasks: Record<string, TeamTaskRow>;
  memberUsage: Record<string, MemberUsage>;
  pullMeta: Record<string, PullMeta>;
  candidateMeta: Record<string, CandidateMeta>;
  reviewMeta: Record<string, ReviewMeta>;
  threads: Record<string, Thread>;
  changes: Record<string, AdminChangeLog[]>;
  /** 成员的兼容视图（PostgreSQL 上是平台成员表上的 `admin_private.memberships`），键的末段是用户标识 */
  members: Record<string, Member>;
  /** 各分区的通知，按写入顺序 */
  notifications: Record<string, Notice[]>;
  /** 各分区的审计，按写入顺序 */
  audit: Record<string, AuditEntry[]>;
  /** Admin 专属命令的回执，键的末段是操作 ID */
  receipts: Record<string, Receipt>;
  /** 各分区的版本行；还没动过的分区不出现 */
  version: Record<string, { revision: number; auditCount: number }>;
  /** 各分区广播过的失效通知，按先后（PostgreSQL 上写进 `realtime.messages`） */
  broadcasts: Record<string, WorkspaceSignal[]>;
}

/**
 * 空的内存 Admin 状态。
 *
 * @returns 新的状态
 */
export const emptyAdminState = (): AdminAppState => ({
  workbenches: {},
  schemas: {},
  tasks: {},
  memberUsage: {},
  pullMeta: {},
  candidateMeta: {},
  reviewMeta: {},
  threads: {},
  changes: {},
  members: {},
  notifications: {},
  audit: {},
  receipts: {},
  version: {},
  broadcasts: {}
});

/**
 * 内存 Admin 状态的键。
 *
 * @param partition - 分区
 * @param rest - 其余的部分
 * @returns `团队|应用|…`
 */
export const adminKey = (partition: TeamCommitPartition, ...rest: readonly (string | number)[]) =>
  [partition.teamId, partition.appId, ...rest].join('|');

/** 内存里的条件累加（同 PostgreSQL 的 {@link AdminAppStore.addUsage}）：先判存储，再判写入者的版本数与字节数。 */
function memoryMiss(
  current: WorkspaceUsage,
  usage: WorkspaceUsage,
  mine: MemberUsage | null,
  member: { readonly versions: number; readonly bytes: number } | null,
  cap: QuotaLimits
): QuotaMiss | null {
  if (current.storage + usage.storage > cap.storage)
    return { item: 'storage', used: current.storage, quota: cap.storage };
  if (mine === null || member === null) return null;
  if (mine.versions + member.versions > cap.memberVersions)
    return { item: 'member-versions', used: mine.versions, quota: cap.memberVersions };
  if (mine.bytes + member.bytes > cap.memberBytes)
    return { item: 'member-bytes', used: mine.bytes, quota: cap.memberBytes };
  return null;
}

const pick = <T>(table: Record<string, T>, keys: readonly string[], partition: TeamCommitPartition) =>
  Object.fromEntries(
    keys.flatMap(key =>
      Object.hasOwn(table, adminKey(partition, key)) ? [[key, structuredClone(table[adminKey(partition, key)])]] : []
    )
  ) as Record<string, T>;

/** 这个分区的行（键带后缀的表），按写入顺序。 */
const rowsOf = <T>(table: Record<string, T>, partition: TeamCommitPartition): T[] =>
  Object.entries(table)
    .filter(([key]) => key.startsWith(adminKey(partition, '')))
    .map(([, row]) => row);

/**
 * 内存里的加载器：与 `PgWorkspaceLoader` 同一份翻译、同样的缺行即内部错误。锁在内存里没有意义（事务依次执行），可写的存储上取锁的读法
 * 只读；只读的存储上照 PostgreSQL 拒绝它们，而且不看有没有行（PostgreSQL 上没有行可锁时不发取锁的语句，碰巧能过）。
 * 工作台的名称与初始管理员不在内存状态里，留空。
 */
class MemoryWorkspaceLoader implements HookWorkspaceLoader {
  readonly #partition: TeamCommitPartition;
  readonly #app: AdminAppState;
  readonly #reads: TeamHookReads;
  readonly #admin: AdminAppStore;
  readonly #mode: TeamAppMode;
  state: Workspace;

  constructor(
    partition: TeamCommitPartition,
    app: AdminAppState,
    reads: TeamHookReads,
    admin: AdminAppStore,
    mode: TeamAppMode
  ) {
    this.#partition = partition;
    this.#app = app;
    this.#reads = reads;
    this.#admin = admin;
    this.#mode = mode;
    this.state = emptyState(partition.teamId, partition.appId);
  }

  async workbench() {
    const admin = await this.#admin.workbench(this.#partition);
    if (admin === null) return false;
    const where = `${this.#partition.teamId}/${this.#partition.appId}`;
    const workbench = await this.#reads.readWorkbench(this.#partition);
    if (workbench === null) throw new Error(`The platform workbench of ${where} is missing`);
    const schema = await this.#admin.schema(this.#partition, workbench.schema.version);
    if (schema === null) throw new Error(`The schema ${workbench.schema.version} of ${where} is missing`);
    const usage = Object.entries(this.#app.memberUsage).flatMap(([key, value]) => {
      const prefix = adminKey(this.#partition, '');
      return key.startsWith(prefix) && (value.versions > 0 || value.bytes > 0) ?
          [[key.slice(prefix.length), value]]
        : [];
    });
    Object.assign(this.state, {
      schemaVersion: schema.schemaVersion,
      schema,
      policy: policyOf(workbench),
      head: await this.#head(workbench.trunk),
      root: admin.root,
      members: Object.fromEntries(this.#members().map(member => [member.id, member])),
      quota: admin.quota,
      usage: admin.usage,
      memberUsage: structuredClone(Object.fromEntries(usage) as Workspace['memberUsage'])
    });
    return true;
  }

  async lockTeam() {
    // 内存里的事务依次执行，团队行没有可等的锁
  }

  async lockMembers(userIds: readonly string[]) {
    const fresh = new Map(this.#members().map(member => [member.id, member]));
    for (const id of userIds) {
      const member = fresh.get(id);
      if (member) this.state.members[id] = member;
      else delete this.state.members[id];
    }
  }

  async receipt(operationId: string, now: number) {
    const key = adminKey(this.#partition, operationId);
    if (!Object.hasOwn(this.#app.receipts, key)) return false;
    const receipt = this.#app.receipts[key];
    if (receipt.at < now - receiptRetentionMs) return false;
    this.state.receipts[operationId] = structuredClone(receipt);
    return true;
  }

  async lockPrs(ids: readonly string[]) {
    this.#lock('update', 'lockPrs');
    await this.prs([...ids].sort());
  }

  async lockTaskPrs(taskId: string) {
    this.#lock('update', 'lockTaskPrs');
    const ids = await this.taskPrIds(taskId);
    await this.prs(ids);
    return ids;
  }

  async lockPullMeta(prId: string) {
    this.#lock('update', 'lockPullMeta');
    await this.prs([prId]);
  }

  async taskPrIds(taskId: string) {
    return this.#pullIdsOf([taskId]);
  }

  async prs(ids: readonly string[]) {
    const meta = await this.#admin.pullMeta(this.#partition, ids);
    for (const id of new Set(ids)) {
      const pull = await this.#reads.readPull(this.#partition, id);
      if (pull !== null) this.state.prs[id] = pullRequestOf(pull, sideRow(meta, id, 'pull'));
    }
  }

  async taskPrs(taskIds: readonly string[]) {
    await this.prs(await this.#pullIdsOf(taskIds));
  }

  async sharedRef(lock: RefLock) {
    this.#lock(lock, 'sharedRef');
    const workbench = await this.#reads.readWorkbench(this.#partition);
    if (workbench === null)
      throw new Error(`The platform workbench of ${this.#partition.teamId}/${this.#partition.appId} is missing`);
    this.state.head = await this.#head(workbench.trunk);
  }

  async task(id: string, lock: RefLock) {
    this.#lock(lock, 'task');
    const head = await this.#reads.readHead(this.#partition, taskRef(id));
    const [row] = await this.#admin.tasks(this.#partition, [id]);
    if (row === undefined && head === null) return;
    // 登记行与引用一同写下，缺了哪一样都说明数据已损坏（钩子忘了登记分支也落在这里），同 PostgreSQL 按内部错误处理
    if (row === undefined || head === null)
      throw new Error(
        `Task ${id} in ${this.#partition.teamId}/${this.#partition.appId} lacks its registration or its ref`
      );
    this.state.tasks[id] = { ...row, head };
  }

  async taskLineage(taskId: string) {
    const chain: string[] = [];
    let id: string | null = taskId;
    // 同 PostgreSQL 的递归查询：这条分支与最多 lineageLimit 条来源分支，每条只走一次；不读「被谁接替」
    while (id !== null && !chain.includes(id) && chain.length <= lineageLimit) {
      const [row] = await this.#admin.tasks(this.#partition, [id]);
      if (row === undefined) break;
      chain.push(id);
      const task: Task = { ...row, head: await this.#head(taskRef(id)) };
      delete task.succeededBy;
      this.state.tasks[id] = task;
      id = originOf(row);
    }
    return chain;
  }

  async threads(ids: readonly string[]) {
    this.#readThreads(thread => ids.includes(thread.id));
  }

  async prThreads(prId: string) {
    this.#readThreads(thread => thread.prId === prId);
  }

  async requiredThreads(taskIds: readonly string[]) {
    const pulls = await this.#pullIdsOf(taskIds);
    this.#readThreads(thread => thread.required && pulls.includes(thread.prId));
  }

  async prReviews(prId: string) {
    await this.reviewsFor([prId]);
  }

  async taskReviews(taskIds: readonly string[]) {
    await this.reviewsFor(await this.#pullIdsOf(taskIds));
  }

  async reviewsFor(prIds: readonly string[]) {
    const written: { readonly seq: number; readonly review: Review }[] = [];
    for (const id of new Set(prIds)) {
      const meta = await this.#admin.reviewMeta(this.#partition, id);
      for (const review of await this.#reads.readReviews(this.#partition, id))
        written.push({ seq: review.seq, review: reviewOf(id, review, sideRow(meta, String(review.seq), 'review')) });
    }
    // 规则要按写入的先后读；时刻在取锁之前记下，先后可以与写入的不同
    this.state.reviews = written.sort((a, b) => a.seq - b.seq).map(({ review }) => review);
  }

  async candidates(ids: readonly string[]) {
    const meta = await this.#admin.candidateMeta(this.#partition, ids);
    for (const candidate of await this.#reads.readCandidates(this.#partition, [...new Set(ids)]))
      this.state.candidates[candidate.candidateId] = storedCandidateOf(
        candidate,
        sideRow(meta, candidate.candidateId, 'candidate')
      );
  }

  async approvalBases(prId: string, ids: readonly string[]) {
    if (!ids.length) return;
    const found = await this.#reads.readCandidates(this.#partition, [...new Set(ids)]);
    this.state.approvalBases = Object.fromEntries(
      found
        .filter(candidate => candidate.pullId === prId)
        .map(candidate => [
          candidate.candidateId,
          candidate.approvalBase === candidate.candidateId ? {} : { approvalBaseId: candidate.approvalBase }
        ])
    );
  }

  async notification(id: string, userId: string) {
    const notices = this.#app.notifications[adminKey(this.#partition)] ?? [];
    const found = notices.filter(notice => notice.id === id && notice.userId === userId);
    this.state.notifications.push(...structuredClone(found));
  }

  async threadPr(threadId: string) {
    const key = adminKey(this.#partition, threadId);
    return Object.hasOwn(this.#app.threads, key) ? this.#app.threads[key].prId : undefined;
  }

  async prTask(prId: string) {
    const pull = await this.#reads.readPull(this.#partition, prId);
    return pull === null ? undefined : pull.sourceRef.slice(taskRef('').length);
  }

  /** 取锁的读法只给可写的存储；`none` 不取锁，两种都行。 */
  #lock(lock: RefLock, method: string): void {
    if (lock !== 'none' && this.#mode === 'read')
      throw new TypeError(`${method}() takes a lock, which the read-only Admin store refuses`);
  }

  #members(): Member[] {
    return structuredClone(rowsOf(this.#app.members, this.#partition));
  }

  /** 引用的头；主干与登记过的分支一定有头，没有说明数据已损坏。 */
  async #head(ref: string): Promise<string> {
    const head = await this.#reads.readHead(this.#partition, ref);
    if (head === null)
      throw new Error(`The ref ${ref} of ${this.#partition.teamId}/${this.#partition.appId} is missing`);
    return head;
  }

  /** 这些分支名下全部 PR 的标识，升序。 */
  async #pullIdsOf(taskIds: readonly string[]): Promise<string[]> {
    const refs = new Set(taskIds.map(taskRef));
    const pulls = await this.#reads.listPulls(this.#partition, Number.MAX_SAFE_INTEGER);
    return pulls
      .filter(pull => refs.has(pull.sourceRef))
      .map(pull => pull.pullId)
      .sort();
  }

  #readThreads(wanted: (thread: Thread) => boolean): void {
    for (const thread of rowsOf(this.#app.threads, this.#partition).filter(wanted))
      this.state.threads[thread.id] = structuredClone(thread);
  }
}

/**
 * 平台的审核记录里判定拦截项要看的几项。
 *
 * @param prId - 变更请求标识
 * @param review - 平台的审核记录
 * @returns 审核记录
 */
export const blockingReviewOf = (
  prId: string,
  { reviewerId, verdict, dismissedReviewerId }: Pick<TeamReview, 'reviewerId' | 'verdict' | 'dismissedReviewerId'>
): BlockingReview => ({
  prId,
  reviewerId,
  decision: verdict,
  ...(dismissedReviewerId === null ? {} : { dismissedReviewerId })
});

/** 差异里的评论去掉它所属的线程与 PR，就是线程里存的那一条。 */
const bareComment = ({ id, authorId, body, deleted, revision, at }: ThreadComment): Comment => ({
  id,
  authorId,
  body,
  deleted,
  revision,
  at
});

/**
 * 内存里的写回：只写 Admin 自己的行，写的先后、比较交换与配额的硬上限同 `PgWorkspaceWriter`。平台的行不写（钩子手里没有平台的写法）：
 * 新分支要写引用、接替要经平台改指来源，差异里出现它们按内部错误处理；这两种命令由 PostgreSQL 的用例覆盖。
 */
class MemoryWorkspaceWriter implements HookWorkspaceWriter {
  readonly #partition: TeamCommitPartition;
  readonly #app: AdminAppState;
  readonly #admin: AdminAppStore;
  readonly #context: WriterContext;

  constructor(partition: TeamCommitPartition, app: AdminAppState, admin: AdminAppStore, context: WriterContext) {
    this.#partition = partition;
    this.#app = app;
    this.#admin = admin;
    this.#context = context;
  }

  async save(written: WorkspaceChanges, effects: Effects, now: number, signal?: WorkspaceChanges) {
    const changes = withoutNearLimit(written, effects);
    assertAdminOnly(changes);
    this.#refusePlatformRows(changes);
    for (const pr of changes.prs.updated)
      await writePullMeta(this.#admin, this.#partition, sideRow(changes.prsBefore, pr.id, 'pull'), pr);
    this.#taskStates(changes.states);
    this.#taskLists(changes.lists);
    this.#threads(changes);
    await this.#admin.insertNotifications(this.#partition, changes.notifications.created);
    const read = new Set(changes.notifications.read.map(notice => notice.id));
    for (const notice of this.#app.notifications[adminKey(this.#partition)] ?? [])
      if (read.has(notice.id)) notice.read = true;
    await this.#admin.insertAudit(this.#partition, changes.audit);
    for (const receipt of changes.receipts)
      this.#app.receipts[adminKey(this.#partition, receipt.operationId)] = structuredClone(receipt);
    this.#memberUsage(changes.memberUsage, effects.quota);
    if (!changes.revised) return;
    this.#sweep(now);
    await this.#publish(changes, effects, now, signal ?? changes);
  }

  #refusePlatformRows(changes: WorkspaceChanges): void {
    const moved = (pr: PullRequest) => platformFields(sideRow(changes.prsBefore, pr.id, 'pull')) !== platformFields(pr);
    const rows = [
      ...changes.tasks.map(task => `task ${task.id}`),
      ...changes.comparisons.map(item => `comparison ${item.taskId}`),
      ...changes.prs.updated.filter(moved).map(pr => `pull ${pr.id}`)
    ];
    if (rows.length) throw new Error(`The memory writer does not write platform rows: ${rows.join(', ')}`);
  }

  #taskStates(states: WorkspaceChanges['states']): void {
    for (const [taskId, move] of Object.entries(states)) {
      const key = adminKey(this.#partition, taskId);
      const task = Object.hasOwn(this.#app.tasks, key) ? this.#app.tasks[key] : undefined;
      demand(task?.stateRevision === move.from, 'stale', '版本已变化，请刷新后重试');
      Object.assign(task, structuredClone(move.to));
    }
  }

  #taskLists(lists: WorkspaceChanges['lists']): void {
    for (const [taskId, value] of Object.entries(lists)) {
      const task = sideRow(this.#app.tasks, adminKey(this.#partition, taskId), 'task');
      task.pastOwners = [...new Set([...task.pastOwners, ...value.pastOwners])];
      task.versionAuthors = [...new Set([...task.versionAuthors, ...value.versionAuthors])].sort();
    }
  }

  #threads({ threads, comments }: Pick<WorkspaceChanges, 'threads' | 'comments'>): void {
    const table = this.#app.threads;
    const keyOf = (id: string) => adminKey(this.#partition, id);
    for (const row of threads.created) table[keyOf(row.id)] = { ...structuredClone(row), comments: [] };
    for (const row of threads.updated) Object.assign(sideRow(table, keyOf(row.id), 'thread'), structuredClone(row));
    for (const row of comments.created) sideRow(table, keyOf(row.threadId), 'thread').comments.push(bareComment(row));
    for (const row of comments.updated) {
      const thread = sideRow(table, keyOf(row.threadId), 'thread');
      thread.comments = thread.comments.map(item => (item.id === row.id ? bareComment(row) : item));
    }
  }

  #memberUsage(deltas: WorkspaceChanges['memberUsage'], limits: Effects['quota']): void {
    const nothing = { versions: 0, storage: 0 };
    for (const [userId, delta] of Object.entries(deltas)) {
      const key = adminKey(this.#partition, userId);
      const mine = this.#app.memberUsage[key] ?? { versions: 0, bytes: 0 };
      const missed = limits === null ? null : memoryMiss(nothing, nothing, mine, delta, limits);
      if (missed !== null) throw new CollaborationError('limit', '超过工作台的配额', { ...missed });
      this.#app.memberUsage[key] = { versions: mine.versions + delta.versions, bytes: mine.bytes + delta.bytes };
    }
  }

  /** 有界清理过期回执，最旧的先删。 */
  #sweep(now: number): void {
    const prefix = adminKey(this.#partition, '');
    const expired = Object.entries(this.#app.receipts)
      .filter(([key, receipt]) => key.startsWith(prefix) && receipt.at < now - receiptRetentionMs)
      .sort(([, a], [, b]) => a.at - b.at);
    for (const [key] of expired.slice(0, receiptSweepLimit)) delete this.#app.receipts[key];
  }

  /** 最后动版本行：累加用量（存储带硬上限）、越过 80% 时给管理员写「用量接近上限」，再加修订号并广播。 */
  async #publish(changes: WorkspaceChanges, effects: Effects, now: number, signal: WorkspaceChanges): Promise<void> {
    const before = sideRow(this.#app.workbenches, adminKey(this.#partition), 'workspace').usage;
    const missed = await this.#admin.addUsage(this.#partition, changes.usage, null, effects.quota);
    if (missed !== null) throw new CollaborationError('limit', '超过工作台的配额', { ...missed });
    const crossed = this.#nearLimit(before, effects.limits, now);
    await this.#admin.insertNotifications(this.#partition, crossed);
    const { changed } = broadcastOf(signal);
    await this.#admin.bumpVersion(this.#partition, {
      auditCount: changes.audit.length,
      signal: {
        ...changed,
        kinds: signalKinds.filter(kind => changed.kinds.includes(kind) || (kind === 'notices' && crossed.length > 0)),
        noticeUserIds: [...new Set([...changed.noticeUserIds, ...crossed.map(notice => notice.userId)])].sort()
      }
    });
  }

  /** 这次累加让哪一项越过 80%，各给持有 manage 的有效成员写什么；没有给出生效的配额时不判定。 */
  #nearLimit(before: WorkspaceUsage, limits: Effects['limits'], now: number): Notice[] {
    if (limits === null) return [];
    const state: Workspace = {
      ...emptyState(this.#partition.teamId, this.#partition.appId),
      members: Object.fromEntries(rowsOf(this.#app.members, this.#partition).map(member => [member.id, member])),
      usage: this.#app.workbenches[adminKey(this.#partition)].usage,
      quota: limits
    };
    notifyNearLimit(state, before, this.#context.quota, { id: () => this.#admin.newId(), now });
    return state.notifications;
  }
}

/**
 * 一个事务里的内存 Admin 存储：直接读写状态副本（只读模式下是冻结的副本，加载器也拒绝取锁）；暂存由同一个事务的两种模式共用。
 */
class MemoryAdminStore implements AdminAppStore {
  readonly #state: AdminAppState;
  readonly #reads: TeamHookReads;
  readonly #scratch: TxScratch;
  readonly #mode: TeamAppMode;

  constructor(state: AdminAppState, reads: TeamHookReads, scratch: TxScratch, mode: TeamAppMode) {
    this.#state = state;
    this.#reads = reads;
    this.#scratch = scratch;
    this.#mode = mode;
  }

  loader(partition: TeamCommitPartition): HookWorkspaceLoader {
    return new MemoryWorkspaceLoader(partition, this.#state, this.#reads, this, this.#mode);
  }

  async branchState(partition: TeamCommitPartition, taskId: string, { start, commitIds }: PushedChain) {
    const loader = this.loader(partition);
    if (!(await loader.workbench())) return null;
    await loader.task(taskId, 'none');
    return {
      state: loader.state,
      pullIds: await loader.taskPrIds(taskId),
      stored: (await this.#reads.readCommitRecords(partition, commitIds)).map(commitMetaOf),
      startSeq: await trunkSeqOf(this.#reads, partition, start),
      trunkRecords: null
    };
  }

  writer(partition: TeamCommitPartition, context: WriterContext): HookWorkspaceWriter {
    return new MemoryWorkspaceWriter(partition, this.#state, this, context);
  }

  scratch(): TxScratch {
    return this.#scratch;
  }

  async workbench(partition: TeamCommitPartition) {
    const row = this.#state.workbenches[adminKey(partition)];
    return row === undefined ? null : structuredClone(row);
  }

  async schema(partition: TeamCommitPartition, version: number) {
    const manifest = this.#state.schemas[adminKey(partition, version)];
    return manifest === undefined ? null : structuredClone(manifest);
  }

  async tasks(partition: TeamCommitPartition, taskIds: readonly string[]) {
    const all = Object.entries(this.#state.tasks).filter(([key]) => key.startsWith(adminKey(partition, '')));
    return taskIds.flatMap(id => {
      const row = this.#state.tasks[adminKey(partition, id)];
      if (row === undefined) return [];
      const successor = all.find(([, other]) => other.succeededFrom === id)?.[1].id ?? null;
      return [{ ...structuredClone(row), succeededBy: successor }];
    });
  }

  async pullIdsOf(partition: TeamCommitPartition, sourceRef: string) {
    const pulls = await this.#reads.listPulls(partition, Number.MAX_SAFE_INTEGER);
    return pulls.filter(pull => pull.sourceRef === sourceRef).map(pull => pull.pullId);
  }

  async memberUsage(partition: TeamCommitPartition, userId: string) {
    return structuredClone(this.#state.memberUsage[adminKey(partition, userId)] ?? { versions: 0, bytes: 0 });
  }

  async pullMeta(partition: TeamCommitPartition, pullIds: readonly string[]) {
    return pick(this.#state.pullMeta, pullIds, partition);
  }

  async candidateMeta(partition: TeamCommitPartition, candidateIds: readonly string[]) {
    return pick(this.#state.candidateMeta, candidateIds, partition);
  }

  async reviewMeta(partition: TeamCommitPartition, pullId: string) {
    const prefix = adminKey(partition, pullId, '');
    return Object.fromEntries(
      Object.entries(this.#state.reviewMeta)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, meta]) => [key.slice(prefix.length), structuredClone(meta)])
    );
  }

  async threads(partition: TeamCommitPartition, pullIds: readonly string[]) {
    return Object.entries(this.#state.threads)
      .filter(([key, thread]) => key.startsWith(adminKey(partition, '')) && pullIds.includes(thread.prId))
      .map(([, thread]) => structuredClone(thread));
  }

  async registerTask(partition: TeamCommitPartition, task: TeamTaskRow) {
    this.#state.tasks[adminKey(partition, task.id)] = structuredClone(task);
  }

  async addVersionAuthor(partition: TeamCommitPartition, taskId: string, userId: string) {
    const task = this.#state.tasks[adminKey(partition, taskId)];
    if (task === undefined) throw new Error(`task ${taskId} is not registered`);
    if (!task.versionAuthors.includes(userId)) task.versionAuthors.push(userId);
  }

  async holdBranch() {
    // 命令一条一条执行，没有别人可等；只核对存储可写，同 PostgreSQL 上锁只能用可写的执行器
    if (this.#mode === 'read')
      throw new TypeError('holdBranch() takes a lock, which the read-only Admin store refuses');
  }

  async createPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta, { ref, head }: PullSource) {
    if ((await this.#reads.readHead(partition, ref)) !== head) return false;
    this.#putPullMeta(partition, pullId, meta);
    return true;
  }

  async lineage(partition: TeamCommitPartition, taskId: string) {
    const tasks: TeamTaskRow[] = [];
    let id: string | null = taskId;
    while (id !== null && tasks.length <= lineageLimit && !tasks.some(task => task.id === id)) {
      const [row] = await this.tasks(partition, [id]);
      if (row === undefined) break;
      tasks.push(row);
      id = originOf(row);
    }
    const refs = new Map(tasks.map(task => [taskRef(task.id), task.id]));
    const pulls = (await this.#reads.listPulls(partition, Number.MAX_SAFE_INTEGER)).filter(pull =>
      refs.has(pull.sourceRef)
    );
    const written: { readonly seq: number; readonly review: BlockingReview }[] = [];
    for (const { pullId } of pulls)
      for (const review of await this.#reads.readReviews(partition, pullId))
        written.push({ seq: review.seq, review: blockingReviewOf(pullId, review) });
    const threads = await this.threads(
      partition,
      pulls.map(pull => pull.pullId)
    );
    return {
      tasks: tasks.map(({ id, originTaskId, succeededFrom }) => ({ id, originTaskId, succeededFrom })),
      prs: pulls.map(pull => ({ id: pull.pullId, taskId: refs.get(pull.sourceRef)!, status: pullStatusOf(pull) })),
      reviews: written.sort((a, b) => a.seq - b.seq).map(({ review }) => review),
      threads: threads
        .filter(thread => thread.required && !thread.resolved)
        .map(({ id, prId, required, resolved }) => ({ id, prId, required, resolved }))
    };
  }

  async bumpPullMeta(partition: TeamCommitPartition, pullIds: readonly string[], patch: PullMetaPatch) {
    for (const pullId of new Set(pullIds)) {
      const meta = this.#pullMetaOf(partition, pullId);
      this.#putPullMeta(partition, pullId, this.#bumped(meta, patch));
    }
  }

  async casPullRevision(partition: TeamCommitPartition, pullId: string, expected: number, patch: PullMetaPatch) {
    const { [pullId]: meta } = await this.pullMeta(partition, [pullId]);
    if (meta?.revision !== expected) return false;
    this.#putPullMeta(partition, pullId, this.#bumped(meta, patch));
    return true;
  }

  async addSubscriber(partition: TeamCommitPartition, pullId: string, userId: string) {
    const meta = this.#pullMetaOf(partition, pullId);
    if (meta.subscribers.includes(userId)) return;
    this.#putPullMeta(partition, pullId, { ...meta, subscribers: [...meta.subscribers, userId] });
  }

  async removeSubscriber(partition: TeamCommitPartition, pullId: string, userId: string) {
    const meta = this.#pullMetaOf(partition, pullId);
    this.#putPullMeta(partition, pullId, { ...meta, subscribers: meta.subscribers.filter(id => id !== userId) });
  }

  async insertNotifications(partition: TeamCommitPartition, notices: readonly Notice[]) {
    if (notices.length) (this.#state.notifications[adminKey(partition)] ??= []).push(...structuredClone([...notices]));
  }

  async insertAudit(partition: TeamCommitPartition, entries: readonly AuditEntry[]) {
    if (entries.length) (this.#state.audit[adminKey(partition)] ??= []).push(...structuredClone([...entries]));
  }

  async reopenThreads(partition: TeamCommitPartition, threadIds: readonly string[]) {
    for (const id of new Set(threadIds)) {
      const thread = sideRow(this.#state.threads, adminKey(partition, id), 'thread');
      Object.assign(thread, { resolved: false, revision: thread.revision + 1 });
    }
  }

  async bumpVersion(
    partition: TeamCommitPartition,
    { auditCount, signal }: { readonly auditCount: number; readonly signal: Broadcast['changed'] }
  ) {
    const key = adminKey(partition);
    // 版本行随工作台一起初始化：有工作台而没动过的版本行是零
    if (!Object.hasOwn(this.#state.workbenches, key))
      throw new Error(`The workspace version of ${partition.teamId}/${partition.appId} is missing`);
    const { revision, auditCount: audited } = this.#state.version[key] ?? { revision: 0, auditCount: 0 };
    this.#state.version[key] = { revision: revision + 1, auditCount: audited + auditCount };
    (this.#state.broadcasts[key] ??= []).push({ revision: revision + 1, ...structuredClone(signal) });
    return revision + 1;
  }

  writeFinish(partition: TeamCommitPartition, writes: FinishWrites) {
    return writeInSteps(this, partition, writes);
  }

  async putCandidateMeta(partition: TeamCommitPartition, candidateId: string, meta: CandidateMeta) {
    this.#state.candidateMeta[adminKey(partition, candidateId)] = structuredClone(meta);
  }

  async putReviewMeta(partition: TeamCommitPartition, pullId: string, seq: number, meta: ReviewMeta) {
    this.#state.reviewMeta[adminKey(partition, pullId, seq)] = structuredClone(meta);
  }

  async addUsage(
    partition: TeamCommitPartition,
    usage: WorkspaceUsage,
    member: { readonly userId: string; readonly versions: number; readonly bytes: number } | null,
    cap: QuotaLimits | null = null
  ) {
    const key = adminKey(partition);
    const row = this.#state.workbenches[key];
    if (row === undefined) throw new Error(`workbench ${key} is not initialised`);
    const mine =
      member === null ? null : (
        (this.#state.memberUsage[adminKey(partition, member.userId)] ?? { versions: 0, bytes: 0 })
      );
    const missed = cap === null ? null : memoryMiss(row.usage, usage, mine, member, cap);
    if (missed !== null) return missed;
    this.#state.workbenches[key] = {
      ...row,
      usage: { versions: row.usage.versions + usage.versions, storage: row.usage.storage + usage.storage }
    };
    if (member === null || mine === null) return null;
    this.#state.memberUsage[adminKey(partition, member.userId)] = {
      versions: mine.versions + member.versions,
      bytes: mine.bytes + member.bytes
    };
    return null;
  }

  async appendChanges(partition: TeamCommitPartition, log: AdminChangeLog) {
    (this.#state.changes[adminKey(partition)] ??= []).push(structuredClone(log));
  }

  newId(): string {
    return uuidv7();
  }

  /** 写 `pull_meta` 的一行（新建或整行替换）。 */
  #putPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta) {
    this.#state.pullMeta[adminKey(partition, pullId)] = structuredClone(meta);
  }

  #pullMetaOf(partition: TeamCommitPartition, pullId: string): PullMeta {
    const key = adminKey(partition, pullId);
    if (!Object.hasOwn(this.#state.pullMeta, key)) throw new Error(`pull ${pullId} has no pull_meta`);
    return this.#state.pullMeta[key];
  }

  #bumped(meta: PullMeta, { candidateId }: PullMetaPatch): PullMeta {
    return { ...meta, revision: meta.revision + 1, ...(candidateId === undefined ? {} : { candidateId }) };
  }
}

/**
 * `MemoryTeamDatabase` 的 Admin 应用存储：状态 `AdminAppState` 与平台的状态在同一份事务副本里。
 *
 * @param state - 初值（内存库取它的副本）
 * @returns 交给 `new MemoryTeamDatabase({ extension })` 的扩展
 *
 * @example
 * ```ts
 * const database = new MemoryTeamDatabase<AdminAppStore, AdminAppState>({ extension: memoryAdminExtension(emptyAdminState()) });
 * ```
 */
export function memoryAdminExtension(state: AdminAppState): MemoryTeamExtension<AdminAppStore, AdminAppState> {
  // 平台给一个事务的只读与可写存储交同一份读法：暂存以它为键，两种模式因此共用一份，下一个事务另起一份
  const scratches = new WeakMap<TeamHookReads, TxScratch>();
  const scratchOf = (reads: TeamHookReads) => {
    const scratch = scratches.get(reads) ?? freshScratch();
    scratches.set(reads, scratch);
    return scratch;
  };
  return {
    state,
    attach: (draft, reads, mode) => new MemoryAdminStore(draft, reads, scratchOf(reads), mode)
  };
}

/** 可空的计数列（bigint 读回来是文本）。 */
const optionalCount = (value: unknown) => (value === null ? null : Number(value));

/** `taskOf()` 读的那些列，头之外（头取自平台的引用，这里不读）。 */
const taskColumns = `t.id, st.name, st.owner_id, t.base, t.origin_task_id, t.succeeded_from, t.origin_base,
  st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
  st.changed_by AS state_changed_by, st.past_owners, st.version_authors, st.transfer_to, st.transfer_by, st.transfer_at,
  (SELECT n.id FROM admin_private.tasks n
    WHERE n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id) AS succeeded_by`;

/** 读回来或写入的语句交回的 `pull_meta` 的一行：PR 标识与附表。 */
function pullMetaRow(row: Record<string, unknown>): [pullId: string, meta: PullMeta] {
  const candidateId = row['candidate_id'] === null ? null : String(row['candidate_id']);
  const meta = { revision: Number(row['revision']), candidateId, subscribers: row['subscribers'] as string[] };
  return [String(row['pull_id']), meta];
}

/** 读回来的分支行转成 Admin 的分支登记与状态行。 */
function taskRowOf(row: Omit<TaskRow, 'head'> & { succeeded_by: string | null }): TeamTaskRow {
  const optional = (value: string | number | null) => (value === null ? null : Number(value));
  const transfer =
    row.transfer_to === null || row.transfer_by === null || row.transfer_at === null ?
      null
    : { toId: row.transfer_to, byId: row.transfer_by, at: Number(row.transfer_at) };
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    base: row.base,
    originTaskId: row.origin_task_id,
    succeededFrom: row.succeeded_from,
    originBase: row.origin_base,
    succeededBy: row.succeeded_by,
    archivedAt: optional(row.archived_at),
    deletedAt: optional(row.deleted_at),
    stateRevision: row.state_revision,
    stateChangedAt: optional(row.state_changed_at),
    stateChangedBy: row.state_changed_by,
    pastOwners: row.past_owners,
    versionAuthors: row.version_authors,
    transfer
  };
}

/** 按范围一次读好的加载器；范围之外的照旧逐条去读。 */
const snapshotLoader = (
  sql: TeamSqlExecutor,
  partition: TeamCommitPartition,
  scope: SnapshotScope,
  manifests: Pick<AdminAppStore, 'schema'>
) =>
  new SnapshotLoader(sql, partition, scope, new PgWorkspaceLoader(sql, partition.teamId, partition.appId), version =>
    manifests.schema(partition, version)
  );

/**
 * 一个事务里的 PostgreSQL Admin 存储：每个方法一两条语句，读写 Admin 自己的表（分支登记与状态、成员份额、讨论、版本行与变更日志）与
 * 阶段 C 的附表（`pull_meta`、`candidate_meta`、`review_meta`、`schema_meta`）。缺了按设计必在的行（工作区没有版本行、主干没有根、给
 * 没登记的分支加版本作者）按内部错误抛出，不补默认值。
 */
class PgAdminStore implements AdminAppStore {
  readonly #sql: TeamSqlExecutor;
  readonly #scratch: TxScratch | undefined;
  /** 这个事务里写过的 `pull_meta`：行锁持有到事务结束，别人改不了，再读时交回写下的那一行 */
  readonly #written = new Map<string, PullMeta>();

  constructor(sql: TeamSqlExecutor, scratch: TxScratch | undefined) {
    this.#sql = sql;
    this.#scratch = scratch;
  }

  loader(partition: TeamCommitPartition, scope?: SnapshotScope): HookWorkspaceLoader {
    if (scope !== undefined) return snapshotLoader(this.#sql, partition, scope, this);
    return new PgWorkspaceLoader(this.#sql, partition.teamId, partition.appId);
  }

  async branchState(partition: TeamCommitPartition, taskId: string, pushed: PushedChain) {
    const loader = snapshotLoader(this.#sql, partition, { branch: { taskId, ...pushed } }, this);
    if (!(await loader.workbench())) return null;
    await loader.task(taskId, 'none');
    return { state: loader.state, pullIds: await loader.taskPrIds(taskId), ...loader.pushed() };
  }

  writer(partition: TeamCommitPartition, context: WriterContext): HookWorkspaceWriter {
    return new PgWorkspaceWriter(this.#sql, partition.teamId, partition.appId, context);
  }

  scratch(): TxScratch {
    // 平台给每个钩子各建一次存储：在这里现建一份，前一个钩子存下的到后一个钩子手里就是空的，而且没有报错
    if (this.#scratch === undefined)
      throw new Error('This Admin store has no scratch: pass one scratch per attempt to pgAdminAppStore()');
    return this.#scratch;
  }

  async workbench(partition: TeamCommitPartition) {
    const { rows } = await this.#sql.query(
      `SELECT (SELECT c.commit_id FROM rx_team.commits c
           WHERE c.team_id = w.team_id AND c.app_id = w.app_id AND cardinality(c.parent_ids) = 0) AS root,
         w.quota_versions, w.quota_storage, v.mainline_versions, v.storage_bytes
       FROM admin_private.workspaces w
       JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
       WHERE w.team_id = $1 AND w.app_id = $2`,
      [partition.teamId, partition.appId]
    );
    const row = rows.at(0);
    if (row === undefined) return null;
    if (typeof row['root'] !== 'string')
      throw new Error(`workbench ${partition.teamId}/${partition.appId} has no trunk root`);
    return {
      root: row['root'],
      quota: { versions: optionalCount(row['quota_versions']), storage: optionalCount(row['quota_storage']) },
      usage: { versions: Number(row['mainline_versions']), storage: Number(row['storage_bytes']) }
    };
  }

  async schema(partition: TeamCommitPartition, version: number) {
    const { rows } = await this.#sql.query(
      'SELECT manifest FROM admin_private.schema_meta WHERE team_id = $1 AND app_id = $2 AND version = $3',
      [partition.teamId, partition.appId, version]
    );
    const row = rows.at(0);
    return row === undefined ? null : parseSchemaManifest(row['manifest']);
  }

  async tasks(partition: TeamCommitPartition, taskIds: readonly string[]) {
    const { rows } = await this.#sql.query(
      `SELECT ${taskColumns}
       FROM admin_private.tasks t
       JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
       WHERE t.team_id = $1 AND t.app_id = $2 AND t.id = ANY ($3::text[])
       ORDER BY t.seq`,
      [partition.teamId, partition.appId, [...taskIds]]
    );
    return rows.map(row => taskRowOf(row as unknown as Omit<TaskRow, 'head'> & { succeeded_by: string | null }));
  }

  async pullIdsOf(partition: TeamCommitPartition, sourceRef: string) {
    const { rows } = await this.#sql.query(
      'SELECT pull_id FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND source_ref = $3 ORDER BY seq',
      [partition.teamId, partition.appId, sourceRef]
    );
    return rows.map(row => String(row['pull_id']));
  }

  async memberUsage(partition: TeamCommitPartition, userId: string) {
    const { rows } = await this.#sql.query(
      `SELECT branch_versions, branch_bytes FROM admin_private.member_usage
       WHERE team_id = $1 AND app_id = $2 AND user_id = $3`,
      [partition.teamId, partition.appId, userId]
    );
    const row = rows.at(0);
    return row === undefined ?
        { versions: 0, bytes: 0 }
      : { versions: Number(row['branch_versions']), bytes: Number(row['branch_bytes']) };
  }

  async pullMeta(partition: TeamCommitPartition, pullIds: readonly string[]) {
    const written = pullIds.flatMap(id => {
      const meta = this.#written.get(adminKey(partition, id));
      return meta === undefined ? [] : [[id, meta] as const];
    });
    const known = Object.fromEntries(written);
    const rest = pullIds.filter(id => !Object.hasOwn(known, id));
    if (rest.length === 0) return known;
    const { rows } = await this.#sql.query(
      `SELECT pull_id, revision, candidate_id, subscribers FROM admin_private.pull_meta
       WHERE team_id = $1 AND app_id = $2 AND pull_id = ANY ($3::text[])`,
      [partition.teamId, partition.appId, rest]
    );
    return { ...known, ...Object.fromEntries(rows.map(pullMetaRow)) };
  }

  async candidateMeta(partition: TeamCommitPartition, candidateIds: readonly string[]) {
    const { rows } = await this.#sql.query(
      `SELECT candidate_id, resolutions, conflicts, checks, changes, overrides FROM admin_private.candidate_meta
       WHERE team_id = $1 AND app_id = $2 AND candidate_id = ANY ($3::text[])`,
      [partition.teamId, partition.appId, [...candidateIds]]
    );
    return Object.fromEntries(
      rows.map(row => [
        String(row['candidate_id']),
        {
          resolutions: row['resolutions'],
          conflicts: row['conflicts'],
          checks: row['checks'],
          changes: row['changes'],
          overrides: row['overrides']
        } as CandidateMeta
      ])
    );
  }

  async reviewMeta(partition: TeamCommitPartition, pullId: string) {
    const { rows } = await this.#sql.query(
      `SELECT seq, id, source, revision, stage_id FROM admin_private.review_meta
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3`,
      [partition.teamId, partition.appId, pullId]
    );
    return Object.fromEntries(
      rows.map(row => [
        String(row['seq']),
        {
          id: String(row['id']),
          source: row['source'] === null ? null : String(row['source']),
          revision: Number(row['revision']),
          stageId: String(row['stage_id'])
        }
      ])
    );
  }

  async threads(partition: TeamCommitPartition, pullIds: readonly string[]) {
    const threads = await this.#sql.query(
      `SELECT id, pr_id, candidate_id, record_id, field, required, resolved, resolved_candidate_id, revision
       FROM admin_private.threads WHERE team_id = $1 AND app_id = $2 AND pr_id = ANY ($3::text[]) ORDER BY seq`,
      [partition.teamId, partition.appId, [...pullIds]]
    );
    const comments = await this.#sql.query(
      `SELECT c.id, c.thread_id, c.author_id, c.body, c.deleted, c.revision, c.at
       FROM admin_private.comments c
       JOIN admin_private.threads t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.id = c.thread_id
       WHERE c.team_id = $1 AND c.app_id = $2 AND t.pr_id = ANY ($3::text[]) ORDER BY c.seq`,
      [partition.teamId, partition.appId, [...pullIds]]
    );
    const byThread = Map.groupBy(comments.rows as unknown as CommentRow[], row => row.thread_id);
    return (threads.rows as unknown as ThreadRow[]).map(row =>
      threadOf(row, (byThread.get(row.id) ?? []).map(commentOf))
    );
  }

  async registerTask(partition: TeamCommitPartition, task: TeamTaskRow) {
    // 登记行与登记时的整行可变状态一条语句写下：外键在语句结束时才核对，分支表的插入后触发器看到状态行已经在，不再写初始的那一行
    await this.#sql.query(
      `WITH state AS (
         INSERT INTO admin_private.task_states (team_id, app_id, task_id, name, owner_id, archived_at, deleted_at, revision,
           changed_at, changed_by, past_owners, version_authors, transfer_to, transfer_by, transfer_at)
         VALUES ($1, $2, $3, $4, $5, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       )
       INSERT INTO admin_private.tasks (team_id, app_id, id, name, owner_id, base, origin_task_id, succeeded_from, origin_base)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        partition.teamId,
        partition.appId,
        task.id,
        task.name,
        task.ownerId,
        task.base,
        task.originTaskId,
        task.succeededFrom,
        task.originBase,
        task.archivedAt,
        task.deletedAt,
        task.stateRevision,
        task.stateChangedAt,
        task.stateChangedBy,
        task.pastOwners,
        task.versionAuthors,
        task.transfer?.toId ?? null,
        task.transfer?.byId ?? null,
        task.transfer?.at ?? null
      ]
    );
  }

  async addVersionAuthor(partition: TeamCommitPartition, taskId: string, userId: string) {
    const { rowCount } = await this.#sql.query(
      `UPDATE admin_private.task_states
       SET version_authors = CASE WHEN $4 = ANY (version_authors) THEN version_authors ELSE array_append(version_authors, $4) END
       WHERE team_id = $1 AND app_id = $2 AND task_id = $3`,
      [partition.teamId, partition.appId, taskId, userId]
    );
    if (rowCount !== 1) throw new Error(`task ${taskId} is not registered`);
  }

  async lineage(partition: TeamCommitPartition, taskId: string) {
    const { rows } = await this.#sql.query(lineageFactsSelect, [
      partition.teamId,
      partition.appId,
      taskId,
      lineageLimit
    ]);
    const { tasks, prs, reviews, threads } = rows[0] as unknown as LineageRows;
    return {
      tasks,
      prs: prs.map(({ id, taskId: task, state, draft }) => ({
        id,
        taskId: task,
        status: pullStatusOf({ state, draft })
      })),
      reviews: reviews.map(({ prId, ...review }) => blockingReviewOf(prId, review)),
      threads: threads.map(({ id, prId }) => ({ id, prId, required: true, resolved: false }))
    };
  }

  async holdBranch(partition: TeamCommitPartition, sourceRef: string) {
    await this.#sql.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [
      teamRefLockKey(partition, sourceRef)
    ]);
  }

  async createPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta, { ref, head }: PullSource) {
    const { rowCount } = await this.#sql.query(
      `INSERT INTO admin_private.pull_meta (team_id, app_id, pull_id, revision, candidate_id, subscribers)
       SELECT $1, $2, $3, $4, $5, $6 FROM rx_team.refs r
       WHERE r.team_id = $1 AND r.app_id = $2 AND r.ref = $7 AND r.head = $8`,
      [partition.teamId, partition.appId, pullId, meta.revision, meta.candidateId, [...meta.subscribers], ref, head]
    );
    if (rowCount === 1) this.#written.set(adminKey(partition, pullId), meta);
    return rowCount === 1;
  }

  async bumpPullMeta(partition: TeamCommitPartition, pullIds: readonly string[], { candidateId }: PullMetaPatch) {
    const ids = [...new Set(pullIds)];
    if (!ids.length) return;
    // 先按标识的顺序锁行再改：两条命令各改几条 PR 时不会互相等成死锁；等到锁之后按最新的行加一
    const { rows, rowCount } = await this.#sql.query(
      `WITH locked AS (
         SELECT pull_id FROM admin_private.pull_meta
         WHERE team_id = $1 AND app_id = $2 AND pull_id = ANY ($3::text[]) ORDER BY pull_id FOR UPDATE
       )
       UPDATE admin_private.pull_meta AS m SET revision = m.revision + 1,
         candidate_id = CASE WHEN $4::boolean THEN $5::text ELSE m.candidate_id END
       FROM locked WHERE m.team_id = $1 AND m.app_id = $2 AND m.pull_id = locked.pull_id
       RETURNING m.pull_id, m.revision, m.candidate_id, m.subscribers`,
      [partition.teamId, partition.appId, ids, candidateId !== undefined, candidateId ?? null]
    );
    if (rowCount !== ids.length) throw new Error(`one of the pulls ${ids.join(', ')} has no pull_meta`);
    this.#keepWritten(partition, rows);
  }

  async casPullRevision(
    partition: TeamCommitPartition,
    pullId: string,
    expected: number,
    { candidateId }: PullMetaPatch
  ) {
    const { rows, rowCount } = await this.#sql.query(
      `UPDATE admin_private.pull_meta SET revision = revision + 1,
         candidate_id = CASE WHEN $5::boolean THEN $6::text ELSE candidate_id END
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3 AND revision = $4
       RETURNING pull_id, revision, candidate_id, subscribers`,
      [partition.teamId, partition.appId, pullId, expected, candidateId !== undefined, candidateId ?? null]
    );
    this.#keepWritten(partition, rows);
    return rowCount === 1;
  }

  async addSubscriber(partition: TeamCommitPartition, pullId: string, userId: string) {
    const { rowCount } = await this.#sql.query(
      `UPDATE admin_private.pull_meta
       SET subscribers = CASE WHEN $4 = ANY (subscribers) THEN subscribers ELSE array_append(subscribers, $4) END
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3`,
      [partition.teamId, partition.appId, pullId, userId]
    );
    this.#written.delete(adminKey(partition, pullId));
    if (rowCount !== 1) throw new Error(`pull ${pullId} has no pull_meta`);
  }

  async removeSubscriber(partition: TeamCommitPartition, pullId: string, userId: string) {
    const { rowCount } = await this.#sql.query(
      `UPDATE admin_private.pull_meta SET subscribers = array_remove(subscribers, $4)
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3`,
      [partition.teamId, partition.appId, pullId, userId]
    );
    this.#written.delete(adminKey(partition, pullId));
    if (rowCount !== 1) throw new Error(`pull ${pullId} has no pull_meta`);
  }

  async insertNotifications(partition: TeamCommitPartition, notices: readonly Notice[]) {
    await insertNotices(this.#sql, [partition.teamId, partition.appId], notices);
  }

  async insertAudit(partition: TeamCommitPartition, entries: readonly AuditEntry[]) {
    await insertAuditEntries(this.#sql, [partition.teamId, partition.appId], entries);
  }

  async reopenThreads(partition: TeamCommitPartition, threadIds: readonly string[]) {
    const ids = [...new Set(threadIds)];
    if (!ids.length) return;
    const { rowCount } = await this.#sql.query(
      `UPDATE admin_private.threads SET resolved = false, revision = revision + 1
       WHERE team_id = $1 AND app_id = $2 AND id = ANY ($3::text[])`,
      [partition.teamId, partition.appId, ids]
    );
    if (rowCount !== ids.length) throw new Error(`one of the threads ${ids.join(', ')} is missing`);
  }

  async bumpVersion(
    partition: TeamCommitPartition,
    { auditCount, signal }: { readonly auditCount: number; readonly signal: Broadcast['changed'] }
  ) {
    const { rows } = await this.#sql.query(
      `WITH version AS (
         UPDATE public.admin_workspace_versions SET revision = revision + 1, audit_count = audit_count + $3
         WHERE team_id = $1 AND app_id = $2 RETURNING revision
       )
       SELECT version.revision,
         admin_private.broadcast($1, $2, jsonb_build_object('revision', version.revision) || $4::jsonb)
       FROM version`,
      [partition.teamId, partition.appId, auditCount, JSON.stringify(signal)]
    );
    const row = rows.at(0);
    if (row === undefined)
      throw new Error(`The workspace version of ${partition.teamId}/${partition.appId} is missing`);
    return Number(row['revision']);
  }

  async writeFinish(partition: TeamCommitPartition, writes: FinishWrites) {
    for (const { pullId } of writes.subscribers) this.#written.delete(adminKey(partition, pullId));
    const statement = finishStatement(partition, writes);
    const { rows } = await this.#sql.query(statement.sql, statement.params);
    const row = rows[0] as unknown as WrittenRow;
    const missed = await this.finishMiss(partition, writes, statement, row);
    if (missed !== null || !row.crossed) return missed;
    if (row.quota === null) throw new Error('the finish crossed a line without adding any usage');
    const { quota } = row;
    const { accrued } = writes;
    const after = { versions: Number(row.versions), storage: Number(row.storage) };
    const before = { versions: after.versions - accrued.versions, storage: after.storage - accrued.storage };
    const notices = writes.nearLimit({ quota, before, after });
    await this.insertNotifications(partition, notices);
    await this.#sql.query('SELECT admin_private.broadcast($1, $2, $3::jsonb)', [
      partition.teamId,
      partition.appId,
      JSON.stringify({ revision: Number(row.revision), ...writes.signal(notices) })
    ]);
    return null;
  }

  async putCandidateMeta(partition: TeamCommitPartition, candidateId: string, meta: CandidateMeta) {
    await this.#sql.query(
      `INSERT INTO admin_private.candidate_meta (team_id, app_id, candidate_id, resolutions, conflicts, checks, changes, overrides)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        partition.teamId,
        partition.appId,
        candidateId,
        JSON.stringify(meta.resolutions),
        JSON.stringify(meta.conflicts),
        JSON.stringify(meta.checks),
        JSON.stringify(meta.changes),
        JSON.stringify(meta.overrides)
      ]
    );
  }

  async putReviewMeta(partition: TeamCommitPartition, pullId: string, seq: number, meta: ReviewMeta) {
    await this.#sql.query(
      `INSERT INTO admin_private.review_meta (team_id, app_id, pull_id, seq, id, source, revision, stage_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [partition.teamId, partition.appId, pullId, seq, meta.id, meta.source, meta.revision, meta.stageId]
    );
  }

  async addUsage(
    partition: TeamCommitPartition,
    usage: WorkspaceUsage,
    member: { readonly userId: string; readonly versions: number; readonly bytes: number } | null,
    cap: QuotaLimits | null = null
  ) {
    const scope = [partition.teamId, partition.appId];
    // 工作台的两项为零时不碰版本行：版本行的锁只覆盖提交本身
    if (usage.versions !== 0 || usage.storage !== 0) {
      // 存储按这次的上限做条件累加：并发写入先提交、累加之后超过配额时不命中
      const { rowCount } = await this.#sql.query(
        `UPDATE public.admin_workspace_versions
         SET mainline_versions = mainline_versions + $3, storage_bytes = storage_bytes + $4
         WHERE team_id = $1 AND app_id = $2 AND ($5::bigint IS NULL OR storage_bytes + $4 <= $5)`,
        [...scope, usage.versions, usage.storage, cap?.storage ?? null]
      );
      if (rowCount !== 1) return this.storageMiss(partition, cap);
    }
    if (member === null) return null;
    // 写入者的分支用量：还没有份额行时按 0 计，增量不超过份额才插入；已有行时按累加之后的值判定（并发的第一次写入等在同一个键上）
    const added = await this.#sql.query(
      `INSERT INTO admin_private.member_usage AS u (team_id, app_id, user_id, branch_versions, branch_bytes)
       SELECT $1, $2, $3, $4, $5
       WHERE ($6::bigint IS NULL OR $4 <= $6) AND ($7::bigint IS NULL OR $5 <= $7)
       ON CONFLICT (team_id, app_id, user_id) DO UPDATE
         SET branch_versions = u.branch_versions + EXCLUDED.branch_versions, branch_bytes = u.branch_bytes + EXCLUDED.branch_bytes
         WHERE ($6::bigint IS NULL OR u.branch_versions + EXCLUDED.branch_versions <= $6)
           AND ($7::bigint IS NULL OR u.branch_bytes + EXCLUDED.branch_bytes <= $7)`,
      [...scope, member.userId, member.versions, member.bytes, cap?.memberVersions ?? null, cap?.memberBytes ?? null]
    );
    return added.rowCount === 1 ? null : this.shareMiss(partition, member, cap);
  }

  async appendChanges(partition: TeamCommitPartition, log: AdminChangeLog) {
    if (log.records.length === 0) return;
    await this.#sql.query(
      `INSERT INTO public.admin_changes (team_id, app_id, merge_id, record_id, before_data, after_data)
       SELECT $1, $2, $3, x.id, x.before, x.after
       FROM jsonb_to_recordset($4::jsonb) AS x(id text, before jsonb, after jsonb)`,
      [partition.teamId, partition.appId, log.head, JSON.stringify(log.records)]
    );
  }

  newId(): string {
    return uuidv7();
  }

  /** 收尾的一条语句没有写够：写入者的份额与存储越过配额时交回越过的那一项，别的行不在是内部错误；写够了为 `null`。 */
  private async finishMiss(
    partition: TeamCommitPartition,
    { accrued: { members, cap } }: FinishWrites,
    { expected }: FinishStatement,
    { written, revision }: WrittenRow
  ): Promise<QuotaMiss | null> {
    const short = Object.keys(expected).find(name => written[name] !== expected[name]);
    if (short === undefined) return revision === null ? this.storageMiss(partition, cap) : null;
    if (!short.startsWith('shared_'))
      throw new Error(`the finish wrote ${written[short]} of ${expected[short]} rows: ${short}`);
    const [userId, mine] = Object.entries(members)[Number(short.slice('shared_'.length))];
    return this.shareMiss(partition, { userId, versions: mine.versions }, cap);
  }

  /** 存储的条件累加没有命中：提交之后的存储与配额；没有上限时不会落空，版本行根本不在说明工作台没有初始化。 */
  private async storageMiss(partition: TeamCommitPartition, cap: QuotaLimits | null): Promise<QuotaMiss> {
    const { rows } = await this.#sql.query(
      'SELECT storage_bytes FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      [partition.teamId, partition.appId]
    );
    const row = rows.at(0) as { storage_bytes: string } | undefined;
    if (row === undefined || cap === null)
      throw new Error(`workbench ${partition.teamId}/${partition.appId} is not initialised`);
    return { item: 'storage', used: Number(row.storage_bytes), quota: cap.storage };
  }

  /** 份额的条件累加没有命中：越过的是版本数还是字节数、提交之后的用量与份额（还没有份额行时用量是 0）。 */
  private async shareMiss(
    partition: TeamCommitPartition,
    member: { readonly userId: string; readonly versions: number },
    cap: QuotaLimits | null
  ): Promise<QuotaMiss> {
    if (cap === null) throw new Error(`the member usage of ${member.userId} missed without a limit`);
    const { rows } = await this.#sql.query(
      'SELECT branch_versions, branch_bytes FROM admin_private.member_usage WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
      [partition.teamId, partition.appId, member.userId]
    );
    const row = (rows.at(0) as { branch_versions: string; branch_bytes: string } | undefined) ?? {
      branch_versions: '0',
      branch_bytes: '0'
    };
    const versions = Number(row.branch_versions);
    if (versions + member.versions > cap.memberVersions)
      return { item: 'member-versions', used: versions, quota: cap.memberVersions };
    return { item: 'member-bytes', used: Number(row.branch_bytes), quota: cap.memberBytes };
  }

  /** 记下写入的语句交回的 `pull_meta`，之后再读不发语句。 */
  #keepWritten(partition: TeamCommitPartition, rows: readonly Record<string, unknown>[]): void {
    for (const [id, meta] of rows.map(pullMetaRow)) this.#written.set(adminKey(partition, id), meta);
  }
}

/**
 * PostgreSQL 上的 Admin 存储（ADMIN-US-290 阶段 C，构建计划 §5）：读写 Admin 自己的表与附表，交给 `pgTeamBoundDatabase()` /
 * `pgTeamDatabase()` 的 `app` 参数。平台按模式给出执行器：读模式是只读的执行器，这里的写语句在那里被拒（`TeamExtensionFault`）。
 *
 * @param sql - 这个事务的执行器（连接以协作专用角色或迁移所有者登录）
 * @param scratch - 这次尝试的暂存：平台给每个钩子各建一次存储，由调用方每次尝试建一份、每次都交进来。不用
 *   {@link AdminAppStore.scratch} 的调用方可以不给，这时取暂存按内部错误失败
 * @returns Admin 存储
 *
 * @example
 * ```ts
 * // `client` 上已开好这次尝试的事务
 * const scratch: TxScratch = { before: null, rules: null };
 * const database = pgTeamBoundDatabase(client, sql => pgAdminAppStore(sql, scratch));
 * await uploadTeamCommits(database, userId, command, { extension: adminTeamExtension({ quota }) });
 * ```
 */
export function pgAdminAppStore(sql: TeamSqlExecutor, scratch?: TxScratch): AdminAppStore {
  return new PgAdminStore(sql, scratch);
}
