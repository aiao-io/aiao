/**
 * @fileoverview 平台扩展钩子用的 Admin 存储（ADMIN-US-290 阶段 C，构建计划 §5、T12）：钩子在平台的同一个事务里读写 Admin 自己的行——
 * 分支登记与状态、成员的分支用量、工作台的配额与用量、数据模式的 Admin 描述（`schema_meta`），以及阶段 C 新的附表 `pull_meta`、
 * `candidate_meta`、`review_meta` 与合并的变更日志。
 *
 * 平台按模式给出两种：检查与推导钩子拿只读的（PostgreSQL 上是平台的只读执行器，写或加锁即 `TeamExtensionFault`；内存里是冻结的副本，
 * 写即抛 TypeError），`afterCommand` 拿可写的。这里定义接口与内存实现（`MemoryTeamDatabase` 的应用存储）；PostgreSQL 实现落在附表建出
 * 之后（S3）。
 */
import type { TeamCommitPartition, TeamHookReads } from '@aiao/rx-plugin-team/server';
import type { MemoryTeamExtension } from '@aiao/rx-plugin-team/testing';
import { uuidv7 } from '../commit.js';
import type { DataRow, MemberUsage, QuotaOverride, SchemaManifest, Task, Thread, WorkspaceUsage } from '../model.js';
import type { CandidateMeta, PullMeta, ReviewMeta } from './team-rules.js';

/** Admin 的分支登记与状态行（头取自平台的引用）。 */
export type TeamTaskRow = Omit<Task, 'head'>;

/** 工作台的 Admin 行：主干的根、配额覆盖值与用量（`admin_private.workspaces` 精简之后的那几列）。 */
export interface AdminWorkbenchRow {
  readonly root: string;
  readonly quota: QuotaOverride;
  readonly usage: WorkspaceUsage;
}

/** 合并写进 `admin_changes` 的一条：新的主干头与逐条记录的前后值。 */
export interface AdminChangeLog {
  readonly head: string;
  readonly records: readonly { readonly id: string; readonly before: DataRow | null; readonly after: DataRow | null }[];
}

/**
 * 钩子读写 Admin 行的接口。都按分区（团队 × 应用）读写；只读模式下的写会失败（见文件说明）。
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
  /** 写 `pull_meta` 的一行（新建或整行替换） */
  putPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta): Promise<void>;
  /** 写 `candidate_meta` 的一行 */
  putCandidateMeta(partition: TeamCommitPartition, candidateId: string, meta: CandidateMeta): Promise<void>;
  /** 写 `review_meta` 的一行 */
  putReviewMeta(partition: TeamCommitPartition, pullId: string, seq: number, meta: ReviewMeta): Promise<void>;
  /** 累加用量：工作台的主干版本数与存储，分支上的版本另计入写入者 */
  addUsage(
    partition: TeamCommitPartition,
    usage: WorkspaceUsage,
    member: { readonly userId: string; readonly versions: number; readonly bytes: number } | null
  ): Promise<void>;
  /** 追加一条合并的变更日志 */
  appendChanges(partition: TeamCommitPartition, log: AdminChangeLog): Promise<void>;
  /** 新的 Admin 标识（UUIDv7，审核记录等用） */
  newId(): string;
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
  changes: {}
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

const pick = <T>(table: Record<string, T>, keys: readonly string[], partition: TeamCommitPartition) =>
  Object.fromEntries(
    keys.flatMap(key =>
      Object.hasOwn(table, adminKey(partition, key)) ? [[key, structuredClone(table[adminKey(partition, key)])]] : []
    )
  ) as Record<string, T>;

/** 一个事务里的内存 Admin 存储：直接读写状态副本（只读模式下是冻结的副本）。 */
class MemoryAdminStore implements AdminAppStore {
  readonly #state: AdminAppState;
  readonly #reads: TeamHookReads;

  constructor(state: AdminAppState, reads: TeamHookReads) {
    this.#state = state;
    this.#reads = reads;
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

  async putPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta) {
    this.#state.pullMeta[adminKey(partition, pullId)] = structuredClone(meta);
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
    member: { readonly userId: string; readonly versions: number; readonly bytes: number } | null
  ) {
    const key = adminKey(partition);
    const row = this.#state.workbenches[key];
    if (row === undefined) throw new Error(`workbench ${key} is not initialised`);
    this.#state.workbenches[key] = {
      ...row,
      usage: { versions: row.usage.versions + usage.versions, storage: row.usage.storage + usage.storage }
    };
    if (member === null) return;
    const mine = this.#state.memberUsage[adminKey(partition, member.userId)] ?? { versions: 0, bytes: 0 };
    this.#state.memberUsage[adminKey(partition, member.userId)] = {
      versions: mine.versions + member.versions,
      bytes: mine.bytes + member.bytes
    };
  }

  async appendChanges(partition: TeamCommitPartition, log: AdminChangeLog) {
    (this.#state.changes[adminKey(partition)] ??= []).push(structuredClone(log));
  }

  newId(): string {
    return uuidv7();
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
  return {
    state,
    attach: (draft: AdminAppState, reads: TeamHookReads) => new MemoryAdminStore(draft, reads)
  };
}
