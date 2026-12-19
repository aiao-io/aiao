/**
 * @fileoverview 提交交换引擎读写存储的接口（US-321）：引擎只经它读写，PostgreSQL 的实现见 `pg-commit-store.ts`。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition, TeamCommitReceipt } from '../commit-protocol.js';

/**
 * 服务端已有的一个提交：引擎判「同一个 ID 是不是同一个提交」只看内容指纹。
 *
 * @public
 */
export interface TeamCommitStoredCommit {
  readonly commitId: string;
  readonly contentFingerprint: string;
}

/**
 * 一条幂等回执：谁发的、请求指纹与当时的回执。
 *
 * @public
 */
export interface TeamCommitStoredReceipt {
  readonly actorId: string;
  readonly requestFingerprint: string;
  readonly receipt: TeamCommitReceipt;
}

/**
 * 引用的当前状态。
 *
 * @public
 */
export interface TeamCommitRefState {
  readonly head: string;
  readonly revision: number;
  /**
   * 把这条引用作为来源压缩合并进主干的 PR（US-336）：带着它的引用是终态，不再收上传、不能再作 PR 的来源。没被压缩合并过的引用
   * 不带这一项
   */
  readonly squashedBy?: string;
}

/**
 * 一个事务里的读写：引擎在 {@link TeamCommitDatabase.transaction} 给的那一个上面做完一次上传，任何一步抛错整个事务回滚。
 *
 * @public
 */
export interface TeamCommitStore {
  /**
   * 调用者能不能往这个团队上传：有效成员、带 read 与 edit、邮箱已验证。
   *
   * @remarks
   * 能时锁住成员行到事务结束，撤权等这次上传提交之后再生效。
   */
  canWrite(partition: TeamCommitPartition, userId: string): Promise<boolean>;
  /** 读一条不早于 `notBefore` 的回执；没有或已过期为 `null`。 */
  readReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    notBefore: Date
  ): Promise<TeamCommitStoredReceipt | null>;
  /**
   * 这个分区登记的工作台的主干名（US-322）：主干只经合并命令推进，上传不能推进它；没登记工作台为 `null`。
   */
  readTrunk(partition: TeamCommitPartition): Promise<string | null>;
  /** 锁住这条引用（还不存在也锁住这个名字）到事务结束，读它的当前状态；不存在为 `null`。 */
  lockRef(partition: TeamCommitPartition, ref: string): Promise<TeamCommitRefState | null>;
  /** 按 ID 读分区里已有的提交；没有的不出现在结果里。 */
  readCommits(partition: TeamCommitPartition, commitIds: readonly string[]): Promise<TeamCommitStoredCommit[]>;
  /** 锁住分区的根到事务结束，读已有的根（没有父的提交）；没有为 `null`。 */
  lockRoot(partition: TeamCommitPartition): Promise<string | null>;
  /** 写入新提交连同它们的单元，父先于子；`uploadedBy` 是上传者。 */
  insertCommits(
    partition: TeamCommitPartition,
    commits: readonly CommitExchangeRecord[],
    uploadedBy: string
  ): Promise<void>;
  /**
   * 推进引用（`previous` 为 `null` 时新建），返回新的修订号。
   *
   * @throws Error 引用不是 `previous` 那个状态（调用方已锁住它，不该发生）
   */
  writeRef(
    partition: TeamCommitPartition,
    ref: string,
    head: string,
    previous: TeamCommitRefState | null,
    userId: string
  ): Promise<number>;
  /** 记下回执（同一个 ID 的过期回执被覆盖）。 */
  writeReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    receipt: TeamCommitStoredReceipt,
    at: Date
  ): Promise<void>;
  /** 清理一批早于 `before` 的回执（有界，每次至多若干条）。 */
  sweepReceipts(partition: TeamCommitPartition, before: Date): Promise<void>;
  /**
   * 向团队频道发「引用推进了」（US-343）：`changed`，类别 `refs`、标识是引用名，不带团队修订号；随事务提交才发、回滚不发。
   *
   * @remarks
   * 不锁团队行（团队修订号加一要锁它，所以不带修订号）：上传照旧不与成员命令、合并在团队行上串行。
   */
  announceRef(teamId: string, ref: string): Promise<void>;
}

/**
 * 提交交换的数据库：给一个事务。
 *
 * @public
 */
export interface TeamCommitDatabase {
  /**
   * 在一个事务里执行 `work`：正常返回即提交，抛错即回滚并把错误原样抛出。
   *
   * @param work - 事务体
   */
  transaction<T>(work: (store: TeamCommitStore) => Promise<T>): Promise<T>;
}
