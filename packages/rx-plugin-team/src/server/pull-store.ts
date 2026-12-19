/**
 * @fileoverview 数据 PR 引擎读写存储的接口（US-322）：在提交交换的存储（US-321）之上加工作台、主干内容、PR、候选、审核、
 * 审计与回执。PostgreSQL 的实现见 `pg-commit-store.ts`，表与函数见参考 SQL `sql/07-pulls.sql`。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition } from '../commit-protocol.js';
import type {
  TeamCandidate,
  TeamMergePolicy,
  TeamPull,
  TeamPullState,
  TeamRecordKey,
  TeamReview,
  TeamSchemaField,
  TeamSchemaManifest
} from '../pull-protocol.js';
import type { TeamChangeUnit, TeamRecord } from '../pull-records.js';
import type { TeamMemberState } from '../pull-rules.js';
import type { TeamAuditKind, TeamAuditRecord } from '../read-protocol.js';
import type { TeamCommitRefState, TeamCommitStore } from './commit-store.js';

/**
 * 存着的工作台。
 *
 * @public
 */
export interface TeamStoredWorkbench {
  readonly trunk: string;
  readonly schema: TeamSchemaManifest;
  readonly policy: TeamMergePolicy;
  readonly policyRevision: number;
}

/**
 * 来源分支第一父链上的一个提交（从来源头往回走，直到碰到主干上的提交）。
 *
 * @public
 */
export interface TeamChainCommit {
  readonly commitId: string;
  readonly parentIds: readonly string[];
  readonly authorId: string | null;
  readonly units: readonly TeamChangeUnit[];
}

/**
 * 从来源头往回走到主干的结果。
 *
 * @public
 */
export type TeamTaskChain =
  /** 碰到主干第一父链上的提交 `base`（主干序号 `seq`，分区的根为 0）；`commits` 是它之后到来源头，父先于子 */
  | {
      readonly kind: 'mainline';
      readonly base: string;
      readonly seq: number;
      readonly commits: readonly TeamChainCommit[];
    }
  /** 碰到已经随别的合并进了主干、却不在主干第一父链上的提交：找不到可信的共同起点 */
  | { readonly kind: 'merged'; readonly commitId: string }
  /** 走了 `limit` 步还没碰到主干 */
  | { readonly kind: 'too_long' };

/**
 * 主干第一父链上 B 之后的一个合并提交与它的单元。
 *
 * @public
 */
export interface TeamMainlineMerge {
  readonly commitId: string;
  readonly seq: number;
  readonly units: readonly TeamChangeUnit[];
}

/**
 * 压缩合并要随主干上的单父版本记下的（US-336）：候选引用、PR 与来源引用。
 *
 * @public
 */
export interface TeamSquashRecord {
  /** 候选引用：记在主干上的这个版本上，主干下载据它带出 PR、来源引用与合并时的来源头 */
  readonly candidateId: string;
  /** 合并的 PR：来源引用标为由它合并（终态） */
  readonly pullId: string;
  readonly sourceRef: string;
}

/**
 * 从来源头沿第一父走到候选的共同起点（US-342，读旧候选）：共同起点的主干序号（分区的根为 0）与它之后到来源头的提交，父先于子。
 *
 * @public
 */
export interface TeamChainTo {
  readonly seq: number;
  readonly commits: readonly TeamChainCommit[];
}

/**
 * PR 列表的筛选（US-342）：不给的条件不筛。
 *
 * @public
 */
export interface TeamPullFilter {
  readonly state?: TeamPullState;
  readonly authorId?: string;
  readonly sourceRef?: string;
}

/**
 * PR 列表里的位置（US-342）：上一页最后一个 PR 的更新时间（ISO 8601）与标识，下一页只取排在它之后的。
 *
 * @public
 */
export interface TeamPullCursor {
  readonly updatedAt: string;
  readonly pullId: string;
}

/**
 * 审计的筛选（US-342）：不给的条件不筛；时刻是 ISO 8601，`from` 含、`to` 不含。
 *
 * @public
 */
export interface TeamAuditFilter {
  readonly kinds?: readonly TeamAuditKind[];
  readonly pullId?: string;
  readonly from?: string;
  readonly to?: string;
}

/**
 * 一条审计记录：合并、规则与 schema 的变更、撤销阻塞意见、改指来源（US-339）。
 *
 * @public
 */
export interface TeamAuditEntry {
  readonly kind: TeamAuditKind;
  readonly pullId: string | null;
  readonly candidateId: string | null;
  readonly commitId: string | null;
  readonly actorId: string;
  /** 细节：合并时有规则快照、计入的批准与阶段、来源作者；规则变更时有新旧规则；改指来源时有新旧来源与新来源的头 */
  readonly details: Readonly<Record<string, unknown>>;
}

/**
 * 一条 PR 命令的幂等回执。
 *
 * @public
 */
export interface TeamPullStoredReceipt {
  /** 发命令的人：回执按他与操作 ID 存取 */
  readonly actorId: string;
  readonly requestFingerprint: string;
  readonly receipt: unknown;
}

/**
 * 一个事务里的读写：在提交交换的读写（{@link TeamCommitStore}）之上加数据 PR 要的部分。
 *
 * @remarks
 * 锁顺序（与成员命令一致，Admin D-09 第 2 条）：团队行（{@link TeamPullStore.lockTeam}，`FOR NO KEY UPDATE`）→ 成员行
 * （`FOR SHARE`）→ PR 行（`FOR NO KEY UPDATE`）→ 引用（按名字排序的事务级咨询锁，与上传同一把）→ 分区的根（咨询锁）→ 扩展自己的行
 * （US-334，排在最后）。成员命令先锁团队行再锁成员行，所以撤权与批准、合并要么先提交、要么等对方提交。上传不锁团队行，写提交时外键
 * 对团队行取的 `KEY SHARE` 与 `FOR NO KEY UPDATE` 不冲突，它只与合并在引用上排队、与撤权在成员行上排队，不会与持着团队行的命令互相等待。
 * PR 行同理不用 `FOR UPDATE`：PR 命令之间照样互斥，而扩展在上传的事务里插入外键指向 PR 的行（持着来源引用）时取的 `KEY SHARE`
 * 不被持着 PR 行、等来源引用的合并挡住，两边不会互相等待成死锁。
 *
 * @public
 */
export interface TeamPullStore extends TeamCommitStore {
  /** 锁住团队行到事务结束；团队不存在为 `false`。 */
  lockTeam(teamId: string): Promise<boolean>;
  /** 读一批用户在团队里的有效成员状态（邮箱已验证、启用、带 read），锁住成员行；不是有效成员的不出现。 */
  members(teamId: string, userIds: readonly string[]): Promise<TeamMemberState[]>;
  /** 读工作台；没登记为 `null`。 */
  readWorkbench(partition: TeamCommitPartition): Promise<TeamStoredWorkbench | null>;
  /** 写工作台（新建或覆盖）；`schemaChanged` 时另记一条 schema 版本历史。 */
  writeWorkbench(
    partition: TeamCommitPartition,
    workbench: TeamStoredWorkbench,
    userId: string,
    schemaChanged: boolean
  ): Promise<void>;
  /** 读引用的头（不加锁）；不存在为 `null`。 */
  readHead(partition: TeamCommitPartition, ref: string): Promise<string | null>;
  /**
   * 读引用的状态（不加锁），连同把它压缩合并进主干的 PR（US-336）；不存在为 `null`。建 PR 在压缩合并的工作台上据它拒绝终态的来源：
   * 调用方持着团队行，与合并同一把锁，读到的是已提交的合并。
   */
  readRefState(partition: TeamCommitPartition, ref: string): Promise<TeamCommitRefState | null>;
  /** 读一批提交的完整记录（含单元）；没有的不出现。 */
  readCommitRecords(partition: TeamCommitPartition, commitIds: readonly string[]): Promise<CommitExchangeRecord[]>;
  /** 从 `head` 沿第一父往回走，直到碰到主干上的提交（见 {@link TeamTaskChain}），至多 `limit` 步。 */
  readTaskChain(partition: TeamCommitPartition, head: string, limit: number): Promise<TeamTaskChain>;
  /** 主干第一父链上序号大于 `seq` 的合并提交，按序号升序。 */
  readMainlineAfter(partition: TeamCommitPartition, seq: number): Promise<TeamMainlineMerge[]>;
  /** 读主干内容里的一批记录；不存在的不出现。 */
  readRecords(partition: TeamCommitPartition, keys: readonly TeamRecordKey[]): Promise<TeamRecord[]>;
  /**
   * 主干内容里某实体某字段取这些值之一的记录。给了取值类型（US-340，唯一检查按字段声明的类型给）时按规范化之后的取值比较：布尔的
   * 0 / 1 与 false / true 相同，有确定时刻的日期文本按时刻（规则见 `pull-checks.ts` 的 `teamUniqueValueOf()`）；不给时按原值比较。
   */
  findRecords(
    partition: TeamCommitPartition,
    entity: Pick<TeamRecordKey, 'namespace' | 'entity'>,
    field: string,
    values: readonly unknown[],
    type?: TeamSchemaField['type']
  ): Promise<TeamRecord[]>;
  /** 主干内容的全部记录（登记新 schema 版本时检查用）。 */
  allRecords(partition: TeamCommitPartition): Promise<TeamRecord[]>;
  /** 改主干内容：写入或覆盖 `upserts`，删掉 `deletes`。 */
  writeRecords(
    partition: TeamCommitPartition,
    upserts: readonly TeamRecord[],
    deletes: readonly TeamRecordKey[]
  ): Promise<void>;
  /**
   * 记下主干上的合并提交（下一个主干序号）与它带进来的侧枝提交（侧枝记下把它带进来的主干序号，主干下载按它成组下发）。
   * 压缩合并（US-336，给了 `squash`）时主干上的单父版本带候选引用，分支上的提交记作被压缩进这个序号、不随主干下发，来源引用标为
   * 由这个 PR 合并（终态）。
   */
  recordMerge(
    partition: TeamCommitPartition,
    mergeCommitId: string,
    sideCommitIds: readonly string[],
    squash?: TeamSquashRecord
  ): Promise<void>;
  /** 新建 PR。 */
  insertPull(partition: TeamCommitPartition, pull: TeamPull): Promise<void>;
  /** 读 PR；`lock` 时锁住 PR 行到事务结束。没有为 `null`。 */
  readPull(partition: TeamCommitPartition, pullId: string, lock: boolean): Promise<TeamPull | null>;
  /** 来源引用上打开着的 PR；没有为 `null`。 */
  openPullOf(partition: TeamCommitPartition, sourceRef: string): Promise<TeamPull | null>;
  /** 分区里的 PR，新的在前，至多 `limit` 个。 */
  listPulls(partition: TeamCommitPartition, limit: number): Promise<TeamPull[]>;
  /**
   * 分区里符合筛选的 PR（US-342）：按更新时间新的在前，同一时刻按 PR 标识的字节序倒序；给了 `after` 时只取排在它之后的，
   * 至多 `limit` 个。不加锁。
   */
  pagePulls(
    partition: TeamCommitPartition,
    filter: TeamPullFilter,
    after: TeamPullCursor | null,
    limit: number
  ): Promise<TeamPull[]>;
  /** 改 PR（调用方已锁住它）：状态、修订号、候选、合并、自动合并，以及来源引用、标题、描述与草稿（US-339）。 */
  updatePull(partition: TeamCommitPartition, pull: TeamPull): Promise<void>;
  /** 记下一个候选（只追加，之后不改）。 */
  insertCandidate(partition: TeamCommitPartition, candidate: TeamCandidate): Promise<void>;
  /** 读一批候选；没有的不出现。 */
  readCandidates(partition: TeamCommitPartition, candidateIds: readonly string[]): Promise<TeamCandidate[]>;
  /** 记下一条审核（只追加），交回服务端编的序号。 */
  insertReview(partition: TeamCommitPartition, pullId: string, review: Omit<TeamReview, 'seq'>): Promise<number>;
  /** 一个 PR 的审核记录，按序号。 */
  readReviews(partition: TeamCommitPartition, pullId: string): Promise<TeamReview[]>;
  /** 记一条审计（只追加）。 */
  insertAudit(partition: TeamCommitPartition, entry: TeamAuditEntry): Promise<void>;
  /** 分区里符合筛选的审计（US-342）：按序号新的在前；给了 `beforeSeq` 时只取序号比它小的，至多 `limit` 条。 */
  pageAudit(
    partition: TeamCommitPartition,
    filter: TeamAuditFilter,
    beforeSeq: number | null,
    limit: number
  ): Promise<TeamAuditRecord[]>;
  /**
   * 从 `head` 沿第一父往回走到 `base`（US-342，读旧候选）：不看途经的提交此刻是不是已经随合并进了主干，交回 `base` 的主干序号与
   * 它之后到 `head` 的提交（父先于子）；`base` 不在主干第一父链上、或走了 `limit` 步还没走到它为 `null`。
   */
  readChainTo(partition: TeamCommitPartition, head: string, base: string, limit: number): Promise<TeamChainTo | null>;
  /** 登记过的某个版本的 schema 清单（US-342，读旧候选按它生成时的系统字段重算）；没登记过为 `null`。 */
  readSchemaVersion(partition: TeamCommitPartition, version: number): Promise<TeamSchemaManifest | null>;
  /**
   * 读 `actorId` 以 `operationId` 记下的、不早于 `notBefore` 的 PR 命令回执；没有或已过期为 `null`。
   *
   * @remarks
   * 操作 ID 按调用者区分：别的调用者用同一个 ID 记下的回执不出现（合并的操作 ID 由 PR 与候选决定，团队里谁都推得出，
   * 不能让别人抢先占住它）。
   */
  readPullReceipt(
    partition: TeamCommitPartition,
    actorId: string,
    operationId: string,
    notBefore: Date
  ): Promise<TeamPullStoredReceipt | null>;
  /**
   * 记下 PR 命令的回执，键是 `receipt.actorId` × `operationId`（同一个键的过期回执被覆盖），顺带清理一批早于 `expired` 的回执。
   */
  writePullReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    receipt: TeamPullStoredReceipt,
    at: Date,
    expired: Date
  ): Promise<void>;
  /** 团队修订号加一，在同一个事务里向团队频道发 `changed`（提交才发、回滚不发）。 */
  announce(teamId: string, kinds: readonly string[], ids: readonly string[]): Promise<void>;
}

/**
 * 应用存储的模式（US-334）：`read` 给检查、推导与重放钩子（只读，写入或加锁即报错），`write` 只给 `afterCommand`。
 *
 * @public
 */
export type TeamAppMode = 'read' | 'write';

/**
 * 一个事务里应用自己的存储（US-334）：与平台的存储在同一个事务、同一条连接上。
 *
 * @public
 */
export interface TeamAppBinding<X> {
  /** 只读的应用存储：检查、推导与重放钩子用 */
  read(): X;
  /** 可写的应用存储：只有 `afterCommand` 用 */
  write(): X;
}

/**
 * 数据 PR 的数据库：给一个事务，连同同一个事务里应用自己的存储（US-334；不装扩展时 `X` 为 `void`）。
 *
 * @remarks
 * `transaction` 写成函数类型的属性而不是方法：`X` 因此按严格的函数类型检查，应用存储的类型与扩展要的不一致时编译不过。
 * 它也是提交交换的 `TeamCommitDatabase`。
 *
 * @public
 */
export interface TeamPullDatabase<X = void> {
  /**
   * 在一个事务里执行 `work`：正常返回即提交，抛错即回滚并把错误原样抛出。
   *
   * @param work - 事务体，拿到平台的存储与应用的存储
   */
  readonly transaction: <T>(work: (store: TeamPullStore, app: TeamAppBinding<X>) => Promise<T>) => Promise<T>;
}
