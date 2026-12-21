/**
 * @fileoverview 平台扩展钩子用的 Admin 存储（ADMIN-US-290 阶段 C，构建计划 §5、T12）：钩子在平台的同一个事务里读写 Admin 自己的行——
 * 分支登记与状态、成员的分支用量、工作台的配额与用量、数据模式的 Admin 描述（`schema_meta`），以及阶段 C 新的附表 `pull_meta`、
 * `candidate_meta`、`review_meta` 与合并的变更日志。
 *
 * 平台按模式给出两种：检查与推导钩子拿只读的（PostgreSQL 上是平台的只读执行器，写或加锁即 `TeamExtensionFault`；内存里是冻结的副本，
 * 写即抛 TypeError），`afterCommand` 拿可写的。这里定义接口、内存实现（`MemoryTeamDatabase` 的应用存储）与 PostgreSQL 实现
 * （{@link pgAdminAppStore}，读写迁移 `202612200290_team_storage.sql` 的附表与 Admin 自己的表，S3）。
 */
import type { TeamCommitPartition, TeamHookReads, TeamSqlExecutor } from '@aiao/rx-plugin-team/server';
import type { MemoryTeamExtension } from '@aiao/rx-plugin-team/testing';
import { uuidv7 } from '../commit.js';
import type {
  DataRow,
  MemberUsage,
  QuotaItem,
  QuotaLimits,
  QuotaOverride,
  SchemaManifest,
  Task,
  Thread,
  WorkspaceUsage
} from '../model.js';
import { commentOf, threadOf, type CommentRow, type TaskRow, type ThreadRow } from '../rows.js';
import { parseSchemaManifest } from '../schema.js';
import type { CandidateMeta, PullMeta, ReviewMeta } from './team-rules.js';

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
  /**
   * 排他锁住这些 PR 的 `pull_meta` 行（按标识升序）再读出（构建计划 C6）：扩展整行写回修订号、当前预览与订阅者，订阅只锁这一行，
   * 不先锁就会把同时提交的订阅者写丢。读到的是等锁之后提交的最新值；没有的不出现。
   */
  lockPullMeta(partition: TeamCommitPartition, pullIds: readonly string[]): Promise<Record<string, PullMeta>>;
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

  async lockPullMeta(partition: TeamCommitPartition, pullIds: readonly string[]) {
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

/** 可空的计数列（bigint 读回来是文本）。 */
const optionalCount = (value: unknown) => (value === null ? null : Number(value));

/** `taskOf()` 读的那些列，头之外（头取自平台的引用，这里不读）。 */
const taskColumns = `t.id, st.name, st.owner_id, t.base, t.origin_task_id, t.succeeded_from, t.origin_base,
  st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
  st.changed_by AS state_changed_by, st.past_owners, st.version_authors, st.transfer_to, st.transfer_by, st.transfer_at,
  (SELECT n.id FROM admin_private.tasks n
    WHERE n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id) AS succeeded_by`;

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

/**
 * 一个事务里的 PostgreSQL Admin 存储：每个方法一两条语句，读写 Admin 自己的表（分支登记与状态、成员份额、讨论、版本行与变更日志）与
 * 阶段 C 的附表（`pull_meta`、`candidate_meta`、`review_meta`、`schema_meta`）。缺了按设计必在的行（工作区没有版本行、主干没有根、给
 * 没登记的分支加版本作者）按内部错误抛出，不补默认值。
 */
class PgAdminStore implements AdminAppStore {
  readonly #sql: TeamSqlExecutor;

  /** 这个事务的 SQL 执行器（阶段 E2 的命令扩展拿它建加载器与写回，见 {@link AdminCommandApp}）。 */
  get sql(): TeamSqlExecutor {
    return this.#sql;
  }

  constructor(sql: TeamSqlExecutor) {
    this.#sql = sql;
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
    return this.#pullMeta(partition, pullIds, '');
  }

  async lockPullMeta(partition: TeamCommitPartition, pullIds: readonly string[]) {
    return this.#pullMeta(partition, pullIds, 'ORDER BY pull_id FOR UPDATE');
  }

  async candidateMeta(partition: TeamCommitPartition, candidateIds: readonly string[]) {
    const { rows } = await this.#sql.query(
      `SELECT candidate_id, pull_id, resolutions, conflicts, checks, changes, overrides FROM admin_private.candidate_meta
       WHERE team_id = $1 AND app_id = $2 AND candidate_id = ANY ($3::text[])`,
      [partition.teamId, partition.appId, [...candidateIds]]
    );
    return Object.fromEntries(
      rows.map(row => [
        String(row['candidate_id']),
        {
          pullId: String(row['pull_id']),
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
    const scope = [partition.teamId, partition.appId, task.id];
    // 分支表的插入后触发器写下初始状态行（名称与所有者），这里再按登记时的整行写可变状态
    await this.#sql.query(
      `INSERT INTO admin_private.tasks (team_id, app_id, id, name, owner_id, base, origin_task_id, succeeded_from, origin_base)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [...scope, task.name, task.ownerId, task.base, task.originTaskId, task.succeededFrom, task.originBase]
    );
    await this.#sql.query(
      `UPDATE admin_private.task_states SET name = $4, owner_id = $5, archived_at = $6, deleted_at = $7, revision = $8,
         changed_at = $9, changed_by = $10, past_owners = $11, version_authors = $12, transfer_to = $13, transfer_by = $14,
         transfer_at = $15
       WHERE team_id = $1 AND app_id = $2 AND task_id = $3`,
      [
        ...scope,
        task.name,
        task.ownerId,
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

  async putPullMeta(partition: TeamCommitPartition, pullId: string, meta: PullMeta) {
    await this.#sql.query(
      `INSERT INTO admin_private.pull_meta AS m (team_id, app_id, pull_id, revision, candidate_id, subscribers)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (team_id, app_id, pull_id) DO UPDATE
         SET revision = EXCLUDED.revision, candidate_id = EXCLUDED.candidate_id, subscribers = EXCLUDED.subscribers`,
      [partition.teamId, partition.appId, pullId, meta.revision, meta.candidateId, [...meta.subscribers]]
    );
  }

  async putCandidateMeta(partition: TeamCommitPartition, candidateId: string, meta: CandidateMeta) {
    await this.#sql.query(
      `INSERT INTO admin_private.candidate_meta (team_id, app_id, candidate_id, pull_id, resolutions, conflicts, checks, changes, overrides)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        partition.teamId,
        partition.appId,
        candidateId,
        meta.pullId,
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
    // 工作台的两项为零时不碰版本行（`team-command-extension.ts` 的命令扩展把它们留到事务最后一条语句累加，版本行锁只覆盖提交本身）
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

  /** 读 `pull_meta`；`tail` 是语句的收尾（取锁时按标识升序加排他锁）。 */
  async #pullMeta(partition: TeamCommitPartition, pullIds: readonly string[], tail: string) {
    const { rows } = await this.#sql.query(
      `SELECT pull_id, revision, candidate_id, subscribers FROM admin_private.pull_meta
       WHERE team_id = $1 AND app_id = $2 AND pull_id = ANY ($3::text[]) ${tail}`,
      [partition.teamId, partition.appId, [...pullIds]]
    );
    return Object.fromEntries(
      rows.map(row => [
        String(row['pull_id']),
        {
          revision: Number(row['revision']),
          candidateId: row['candidate_id'] === null ? null : String(row['candidate_id']),
          subscribers: row['subscribers'] as string[]
        }
      ])
    );
  }
}

/**
 * PostgreSQL 上的 Admin 存储（ADMIN-US-290 阶段 C，构建计划 §5）：读写 Admin 自己的表与附表，交给 `pgTeamBoundDatabase()` /
 * `pgTeamDatabase()` 的 `app` 参数。平台按模式给出执行器：读模式是只读的执行器，这里的写语句在那里被拒（`TeamExtensionFault`）。
 *
 * @param sql - 这个事务的执行器（连接以协作专用角色或迁移所有者登录）
 * @returns Admin 存储
 *
 * @example
 * ```ts
 * const database = pgTeamBoundDatabase(client, sql => pgAdminAppStore(sql));
 * await uploadTeamCommits(database, userId, command, { extension: adminTeamExtension({ quota }) });
 * ```
 */
export function pgAdminAppStore(sql: TeamSqlExecutor): AdminAppStore {
  return new PgAdminStore(sql);
}

/**
 * 阶段 E2 挂在平台命令入口上的 Admin 应用存储（ADMIN-US-290）：Admin 的附表，加这个事务的 SQL 执行器——命令扩展
 * （`team-command-extension.ts`）在钩子里用它读命令之前的 Admin 状态、在收尾时写回通知、审计与版本行。读模式拿到的是只读执行器。
 *
 * @public
 */
export interface AdminCommandApp extends AdminAppStore {
  readonly sql: TeamSqlExecutor;
}

/**
 * PostgreSQL 上的 {@link AdminCommandApp}：交给 `pgTeamDatabase(pool, options, (sql) => pgAdminCommandApp(sql))`。
 *
 * @param sql - 平台交给应用存储的执行器（写模式是事务的连接，读模式是只读的包装）
 * @returns Admin 应用存储
 */
export function pgAdminCommandApp(sql: TeamSqlExecutor): AdminCommandApp {
  return new PgAdminStore(sql);
}
