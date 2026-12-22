import type { TeamPull } from '@aiao/rx-plugin-team';
import {
  parseTeamPullRetargetCommand,
  pgTeamBoundDatabase,
  pgTeamStore,
  retargetTeamPull,
  type TeamCommitPartition,
  type TeamPullStore,
  type TeamSqlExecutor
} from '@aiao/rx-plugin-team/server';
import type { PoolClient } from 'pg';
import { lineageLimit } from '../approval.js';
import {
  CollaborationError,
  demand,
  receiptRetentionMs,
  signalKinds,
  type Comment,
  type Member,
  type Notice,
  type PullRequest,
  type QuotaSettings,
  type Receipt,
  type Task,
  type TaskComparison,
  type Workspace
} from '../model.js';
import { nearLimitRatio } from '../quota-limits.js';
import { canonical } from '../records.js';
import {
  asNumber,
  noticeOf,
  taskOf,
  threadOf,
  type NoticeRow,
  type TaskRow,
  type ThreadRow as ThreadRecord
} from '../rows.js';
import { taskRef } from '../team-commands/request.js';
import { stepOperationId } from './encoding.js';
import type { Effects } from './plan.js';
import { broadcastOf } from './signal.js';
import type { AuditEntry, RowChanges, ThreadComment, ThreadRow, WorkspaceChanges } from './state-changes.js';
import type { RefLock, WorkspaceLoader } from './store.js';
import { pgAdminAppStore, type AdminAppStore, type AdminCommandStore } from './team-app-store.js';
import { adminTeamExtension } from './team-extension.js';
import { policyOf, pullRequestOf, reviewOf, storedCandidateOf } from './team-rules.js';

/** 只需要 `query` 的数据库连接：命令与只读查询都在调用方开好的事务里执行。 */
export type Queryable = Pick<PoolClient, 'query'>;
/** 每个写事务最多清理的过期回执条数：清理成本有上限，不会因为积压而让某一条命令变慢。 */
export const receiptSweepLimit = 20;

const sharedRef = 'shared';
/**
 * 平台引用锁的键（与平台 `pg-commit-store.ts` 的 `lockKey('ref', …)` 同一写法）：共享锁（`share`）在同一个键上取
 * `pg_advisory_xact_lock_shared`，与平台的上传、合并取的排他锁互斥。集成用例核对两边确实是同一把锁（`admin-commands.integration.spec.ts`）。
 */
export const teamRefLockKey = (partition: TeamCommitPartition, ref: string) =>
  ['rx_team', 'ref', partition.teamId, partition.appId, ref].join('/');

/**
 * 只含工作台字段的空局部状态：其余集合由加载器按需填入。修订号不在工作台行里，命令只看它是否前进。
 * 数据模式在读到工作台之前是没有实体的占位（版本 0），共享头与根是空串占位，读到之后都换成真实的值；引擎只在工作台读到之后运行。
 */
export function emptyState(teamId: string, appId: string): Workspace {
  return {
    teamId,
    appId,
    name: '',
    bootstrapKey: '',
    initialAdminId: '',
    schemaVersion: 0,
    schema: { schemaVersion: 0, entities: [] },
    revision: 0,
    head: '',
    root: '',
    policy: { version: 1, stages: [] },
    members: {},
    tasks: {},
    prs: {},
    candidates: {},
    reviews: [],
    threads: {},
    notifications: [],
    receipts: {},
    audit: [],
    quota: { versions: null, storage: null },
    usage: { versions: 0, storage: 0 },
    memberUsage: {}
  };
}

/** 命令路径读的线程：线程行加上按写入顺序聚合好的评论。 */
type ThreadRowData = ThreadRecord & { comments: Comment[] };
/** 成员的兼容视图（`admin_private.memberships`，平台的成员表）读出的列。 */
interface MemberRow {
  user_id: string;
  email: string;
  permissions: Member['permissions'];
  generation: number;
  active: boolean;
}
interface ReceiptRow {
  operation_id: string;
  actor_id: string;
  fingerprint: string;
  result: Record<string, unknown>;
  at: string;
}

/**
 * 分支（`$3`）的来源链，一条递归查询一次读出（RV-01a239c809df74599b501219fa5b274d）：沿另存所依据的分支（`origin_task_id`）或被它接替的分支
 * （`succeeded_from`，ADMIN-US-256，与 `approval.ts` 的 `originOf()` 同一口径）走，`depth` 是第几条来源分支（这条分支本身为 0），最多走到
 * 第 `$4` 条；`seen` 是走过的分支，成环时每条只走一次。每一步按主键找来源分支，读的行数只与上限有关。按 `depth` 从近到远排好；分支头读
 * 平台的引用 `tasks/<分支>`。来源链不加锁，状态行在同一条语句里连着读（已删除的来源分支照样在链上，ADMIN-US-253）。
 */
const lineageSelect = `WITH RECURSIVE chain AS (
    SELECT t.id, coalesce(t.origin_task_id, t.succeeded_from) AS origin, 0 AS depth, ARRAY[t.id] AS seen
    FROM admin_private.tasks t
    WHERE t.team_id = $1 AND t.app_id = $2 AND t.id = $3
    UNION ALL
    SELECT t.id, coalesce(t.origin_task_id, t.succeeded_from), chain.depth + 1, chain.seen || t.id FROM chain
    JOIN admin_private.tasks t ON t.team_id = $1 AND t.app_id = $2 AND t.id = chain.origin
    WHERE chain.depth < $4 AND t.id <> ALL (chain.seen)
  )
  SELECT t.id, t.base, t.origin_task_id, t.succeeded_from, t.origin_base, r.head, s.name, s.owner_id, s.archived_at,
    s.deleted_at, s.revision AS state_revision, s.changed_at AS state_changed_at, s.changed_by AS state_changed_by,
    s.past_owners, s.version_authors, s.transfer_to, s.transfer_by, s.transfer_at
  FROM admin_private.tasks t
  JOIN rx_team.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
  JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
  JOIN chain ON chain.id = t.id
  WHERE t.team_id = $1 AND t.app_id = $2
  ORDER BY chain.depth`;
const threadSelect = `SELECT th.id, th.pr_id, th.candidate_id, th.record_id, th.field, th.required, th.resolved,
    th.resolved_candidate_id, th.revision,
    coalesce((SELECT json_agg(json_build_object('id', c.id, 'authorId', c.author_id, 'body', c.body, 'deleted', c.deleted,
        'revision', c.revision, 'at', c.at) ORDER BY c.seq)
      FROM admin_private.comments c WHERE c.team_id = th.team_id AND c.app_id = th.app_id AND c.thread_id = th.id),
      '[]'::json) AS comments
  FROM admin_private.threads th`;
/** 一组分支（`$3`，数组）名下全部变更请求的标识（平台的 PR，来源是 `tasks/<分支>`）。 */
const taskPullIds = `SELECT p.pull_id FROM rx_team.pulls p
  WHERE p.team_id = $1 AND p.app_id = $2 AND p.source_ref = ANY (SELECT 'tasks/' || x FROM unnest($3::text[]) AS x)`;
const noticeColumns = 'id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details';

const receiptOf = (row: ReceiptRow): Receipt => ({
  operationId: row.operation_id,
  actorId: row.actor_id,
  fingerprint: row.fingerprint,
  value: row.result,
  at: asNumber(row.at)
});
const memberOf = (row: MemberRow): Member => ({
  id: row.user_id,
  email: row.email,
  permissions: row.permissions,
  generation: row.generation,
  active: row.active
});

/**
 * 在执行器上跑一条语句，行按调用方声明的列类型读：命令入口给的是 `pg` 的连接，平台的钩子给的是平台的执行器（{@link TeamSqlExecutor}，
 * 读模式下只读），两者都只用 `query`，交回的行不带列的类型。
 */
async function runSql<R extends object>(client: TeamSqlExecutor, sql: string, params: readonly unknown[]) {
  const { rows } = await client.query(sql, params);
  return { rows: rows as unknown as readonly R[] };
}

/**
 * 取一行附表；缺了说明附表不完整（安装核对的 pullMetaComplete 守着），按内部错误抛出，不补默认值。
 *
 * @param table - 附表的行，以标识为键
 * @param key - 标识
 * @param what - 这一行说的是什么（报错用）
 * @returns 那一行
 */
export function sideRow<T>(table: Readonly<Record<string, T>>, key: string, what: string): T {
  if (!Object.hasOwn(table, key)) throw new Error(`${what} ${key} has no Admin side row`);
  return table[key];
}

/**
 * 平台的钩子里用的加载器（ADMIN-US-290 阶段 E2，`team-app-store.ts` 的 `AdminCommandStore.loader()`）：命令事务的 {@link WorkspaceLoader}，
 * 另加平台写过之后按变更请求重读审核记录。PostgreSQL 与内存各有一份实现。
 */
export interface HookWorkspaceLoader extends WorkspaceLoader {
  /**
   * 读取（不加锁）这些变更请求的审核记录，替换局部状态里的审核记录。
   *
   * @param prIds - 变更请求标识
   */
  reviewsFor(prIds: readonly string[]): Promise<void>;
}

/** 平台的钩子里用的写回（ADMIN-US-290 阶段 E2，`AdminCommandStore.writer()`）：只写 Admin 自己的行，最后动版本行并广播。 */
export interface HookWorkspaceWriter {
  /**
   * 写回一条命令的差异。
   *
   * @param written - 局部状态的差异（只含 Admin 自己的行）
   * @param effects - 命令效果
   * @param now - 当前时刻
   * @param signal - 广播按哪份差异算类别与标识，缺省就是 `written`
   */
  save(written: WorkspaceChanges, effects: Effects, now: number, signal?: WorkspaceChanges): Promise<void>;
}

/**
 * 命令事务的 PostgreSQL 加载器（ADMIN-US-290 阶段 C 起读平台的 `rx_team` 与 Admin 的附表），绑定一个团队下的一个应用与一个连接，随该连接
 * 所在的事务执行：平台的行经平台的存储接口读与锁（团队行、成员行、PR 行、引用的咨询锁），附表与 Admin 自己的表经 `pgAdminAppStore()` 与
 * 这里的几条查询读，再用 `team-rules.ts` 的翻译换成引擎读的形状（与守卫预检、扩展钩子同一份翻译）。按调用顺序加锁（构建计划 §6），引擎在
 * 局部状态上裁决，之后由 {@link PgWorkspaceWriter} 只写回差异。浏览器的只读查询不经这里，走 public 下的只读投影。
 */
export class PgWorkspaceLoader implements HookWorkspaceLoader {
  private readonly partition: TeamCommitPartition;
  private readonly team: TeamPullStore;
  private readonly admin: AdminAppStore;
  state: Workspace;
  constructor(
    private readonly client: TeamSqlExecutor,
    teamId: string,
    appId: string
  ) {
    this.state = emptyState(teamId, appId);
    this.partition = { teamId, appId };
    this.team = pgTeamStore(client);
    this.admin = pgAdminAppStore(client);
  }
  async workbench(): Promise<boolean> {
    const found = await this.query<{
      name: string;
      initial_admin_id: string;
      member_usage: { id: string; versions: string | number; bytes: string | number }[];
    }>(
      `SELECT w.name, w.initial_admin_id,
         (SELECT coalesce(json_agg(json_build_object('id', user_id, 'versions', branch_versions, 'bytes', branch_bytes)), '[]'::json)
          FROM admin_private.member_usage WHERE team_id = $1 AND app_id = $2
            AND (branch_versions > 0 OR branch_bytes > 0)) AS member_usage
       FROM admin_private.workspaces w WHERE w.team_id = $1 AND w.app_id = $2`
    );
    const row = found.rows[0];
    if (!row) return false;
    // 工作台行、当前版本的清单、主干头、根与版本行都随初始化写入，缺了说明数据已损坏，按内部错误处理
    const where = `${this.partition.teamId}/${this.partition.appId}`;
    const workbench = await this.team.readWorkbench(this.partition);
    if (workbench === null) throw new Error(`The platform workbench of ${where} is missing`);
    const schema = await this.admin.schema(this.partition, workbench.schema.version);
    if (schema === null) throw new Error(`The schema ${workbench.schema.version} of ${where} is missing`);
    const head = await this.team.readHead(this.partition, workbench.trunk);
    if (head === null) throw new Error(`The shared branch of ${where} has no head`);
    const admin = await this.admin.workbench(this.partition);
    if (admin === null) throw new Error(`The workspace version of ${where} is missing`);
    const members = await this.query<MemberRow>(
      `SELECT user_id, email, permissions, generation, active FROM admin_private.memberships
       WHERE team_id = $1 AND app_id = $2 ORDER BY seq`
    );
    Object.assign(this.state, {
      name: row.name,
      initialAdminId: row.initial_admin_id,
      schemaVersion: schema.schemaVersion,
      schema,
      policy: policyOf(workbench),
      head,
      root: admin.root,
      members: Object.fromEntries(members.rows.map(member => [member.user_id, memberOf(member)])),
      quota: admin.quota,
      usage: admin.usage,
      memberUsage: Object.fromEntries(
        row.member_usage.map(item => [item.id, { versions: Number(item.versions), bytes: Number(item.bytes) }])
      )
    });
    return true;
  }
  async lockTeam(): Promise<void> {
    // 工作台在，团队行就在（外键）：锁不到说明数据已损坏
    if (!(await this.team.lockTeam(this.partition.teamId)))
      throw new Error(`The team ${this.partition.teamId} of a workspace is missing`);
  }
  async lockMembers(userIds: readonly string[]): Promise<void> {
    if (!userIds.length) return;
    await this.team.members(this.partition.teamId, userIds);
    // 取锁之后另发一条语句重读：等在成员行锁上的命令读得到锁释放之前刚提交的降级与移出
    const found = await this.query<MemberRow>(
      `SELECT user_id, email, permissions, generation, active FROM admin_private.memberships
       WHERE team_id = $1 AND app_id = $2 AND user_id = ANY($3::text[])`,
      [[...userIds]]
    );
    const fresh = new Map(found.rows.map(row => [row.user_id, memberOf(row)]));
    for (const id of userIds) {
      const member = fresh.get(id);
      if (member) this.state.members[id] = member;
      else delete this.state.members[id];
    }
  }
  async receipt(operationId: string, now: number): Promise<boolean> {
    const found = await this.query<ReceiptRow>(
      `SELECT operation_id, actor_id, fingerprint, result, at FROM admin_private.operations
       WHERE team_id = $1 AND app_id = $2 AND operation_id = $3 AND at >= $4`,
      [operationId, now - receiptRetentionMs]
    );
    for (const row of found.rows) this.state.receipts[row.operation_id] = receiptOf(row);
    return found.rows.length > 0;
  }
  async lockPrs(ids: readonly string[]): Promise<void> {
    await this.readPulls([...new Set(ids)].sort(), true);
  }
  async lockTaskPrs(taskId: string): Promise<string[]> {
    const ids = await this.taskPrIds(taskId);
    await this.readPulls(ids, true);
    return ids;
  }
  /**
   * 排他锁住这些 PR 的 `pull_meta` 行（按标识升序，锁顺序在 PR 行之后）。上移命令的扩展在平台那一步里整行写回 `pull_meta`（修订号、
   * 当前预览与订阅者），订阅只锁这一行：不锁就会把同时提交的订阅者写丢。只取锁，状态由之后的读取装进来。
   *
   * @param prIds - PR 标识
   */
  async lockPullMetaRows(prIds: readonly string[]): Promise<void> {
    if (!prIds.length) return;
    await this.query(
      `SELECT 1 FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = ANY($3::text[])
       ORDER BY pull_id FOR UPDATE`,
      [[...prIds].sort()]
    );
  }
  async taskPrIds(taskId: string): Promise<string[]> {
    return (await this.admin.pullIdsOf(this.partition, taskRef(taskId))).sort();
  }
  async prs(ids: readonly string[]): Promise<void> {
    await this.readPulls([...new Set(ids)], false);
  }
  async taskPrs(taskIds: readonly string[]): Promise<void> {
    // 来源链上各条分支名下的 PR 标识一条查询读完（RV-01a239c809df74599b501219fa5b274d：往返次数与来源链的深度无关）
    if (!taskIds.length) return;
    const found = await this.query<{ pull_id: string }>(taskPullIds, [[...taskIds]]);
    await this.readPulls(found.rows.map(row => row.pull_id).sort(), false);
  }
  async lockPullMeta(prId: string): Promise<void> {
    const pull = await this.team.readPull(this.partition, prId, false);
    if (pull === null) return;
    const found = await this.query<{ revision: number; candidate_id: string | null; subscribers: string[] }>(
      `SELECT revision, candidate_id, subscribers FROM admin_private.pull_meta
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3 FOR UPDATE`,
      [prId]
    );
    const row = found.rows[0];
    if (!row) throw new Error(`pull ${prId} has no Admin side row`);
    this.state.prs[prId] = pullRequestOf(pull, {
      revision: row.revision,
      candidateId: row.candidate_id,
      subscribers: row.subscribers
    });
  }
  async sharedRef(lock: RefLock): Promise<void> {
    const head = await this.refHead(sharedRef, lock);
    // 共享引用随工作区初始化建立、头从根开始，缺了说明数据已损坏，按内部错误处理，不当作空分支
    if (head === null) throw new Error(`The shared ref of ${this.partition.teamId}/${this.partition.appId} is missing`);
    this.state.head = head;
  }
  async task(id: string, lock: RefLock): Promise<void> {
    const head = await this.refHead(taskRef(id), lock);
    // 取锁之后另发一条语句读登记行、状态行与「被谁接替」：等在引用锁上的命令看得到锁释放前刚提交的接替、改名、归档与删除
    const [row] = await this.admin.tasks(this.partition, [id]);
    if (row === undefined && head === null) return;
    // 登记行、状态行（插入触发器写）与引用一同写下（首次推送、分支登记、另存与接替），缺了哪一样都说明数据已损坏，不按初始状态放行
    if (row === undefined || head === null)
      throw new Error(
        `Task ${id} in ${this.partition.teamId}/${this.partition.appId} lacks its registration or its ref`
      );
    this.state.tasks[id] = { ...row, head };
  }
  async taskLineage(taskId: string): Promise<string[]> {
    const found = await this.query<TaskRow>(lineageSelect, [taskId, lineageLimit]);
    for (const row of found.rows) this.state.tasks[row.id] = taskOf(row);
    return found.rows.map(row => row.id);
  }
  threads(ids: readonly string[]): Promise<void> {
    return ids.length ? this.readThreads('th.id = ANY($3::text[])', [[...ids]]) : Promise.resolve();
  }
  prThreads(prId: string): Promise<void> {
    return this.readThreads('th.pr_id = $3', [prId]);
  }
  requiredThreads(taskIds: readonly string[]): Promise<void> {
    return this.readThreads(`th.required AND th.pr_id IN (${taskPullIds})`, [[...taskIds]]);
  }
  async prReviews(prId: string): Promise<void> {
    this.state.reviews = await this.reviewsOf([prId]);
  }
  /**
   * 读取（不加锁）这些变更请求的审核记录（替换局部状态里的审核记录，同 {@link PgWorkspaceLoader.prReviews}）：阶段 C 的命令入口在平台
   * 执行之后按执行之前读过的那几条重读（ADMIN-US-290 构建计划 §4.1 第 9 步）。
   *
   * @param prIds - 变更请求标识
   */
  async reviewsFor(prIds: readonly string[]): Promise<void> {
    this.state.reviews = await this.reviewsOf([...new Set(prIds)]);
  }
  async taskReviews(taskIds: readonly string[]): Promise<void> {
    const found = await this.query<{ pull_id: string }>(taskPullIds, [[...taskIds]]);
    this.state.reviews = await this.reviewsOf(found.rows.map(row => row.pull_id));
  }
  async candidates(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const found = await this.team.readCandidates(this.partition, [...new Set(ids)]);
    const meta = await this.admin.candidateMeta(
      this.partition,
      found.map(candidate => candidate.candidateId)
    );
    for (const candidate of found)
      this.state.candidates[candidate.candidateId] = storedCandidateOf(
        candidate,
        sideRow(meta, candidate.candidateId, 'candidate')
      );
  }
  async approvalBases(prId: string, ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const found = await this.team.readCandidates(this.partition, [...new Set(ids)]);
    this.state.approvalBases = Object.fromEntries(
      found
        .filter(candidate => candidate.pullId === prId)
        .map(candidate => [
          candidate.candidateId,
          candidate.approvalBase === candidate.candidateId ? {} : { approvalBaseId: candidate.approvalBase }
        ])
    );
  }
  async notification(id: string, userId: string): Promise<void> {
    const found = await this.query<NoticeRow>(
      `SELECT ${noticeColumns} FROM admin_private.notifications
       WHERE team_id = $1 AND app_id = $2 AND id = $3 AND user_id = $4`,
      [id, userId]
    );
    this.state.notifications.push(...found.rows.map(noticeOf));
  }
  async threadPr(threadId: string): Promise<string | undefined> {
    const found = await this.query<{ pr_id: string }>(
      'SELECT pr_id FROM admin_private.threads WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [threadId]
    );
    return found.rows[0]?.pr_id;
  }
  async prTask(prId: string): Promise<string | undefined> {
    const pull = await this.team.readPull(this.partition, prId, false);
    return pull === null ? undefined : pull.sourceRef.slice('tasks/'.length);
  }
  /** 带团队与应用参数（`$1`、`$2`）的查询，其余参数从 `$3` 起。 */
  private query<R extends object>(sql: string, params: unknown[] = []) {
    return runSql<R>(this.client, sql, [this.partition.teamId, this.partition.appId, ...params]);
  }
  /**
   * 按 `lock` 锁引用再读它的头：排他锁就是平台的 `lockRef()`（与平台的上传、合并同一把），共享锁取同一个键上的
   * `pg_advisory_xact_lock_shared`；引用不存在时为 null（排他锁照样锁住这个名字）。
   */
  private async refHead(ref: string, lock: RefLock): Promise<string | null> {
    if (lock === 'update') return (await this.team.lockRef(this.partition, ref))?.head ?? null;
    if (lock === 'share')
      await this.client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [
        teamRefLockKey(this.partition, ref)
      ]);
    return this.team.readHead(this.partition, ref);
  }
  /** 按标识的顺序读（或锁，FOR NO KEY UPDATE，同平台）这些 PR，连同它们的 `pull_meta`；不存在的忽略。 */
  private async readPulls(ids: readonly string[], lock: boolean): Promise<void> {
    const pulls: TeamPull[] = [];
    for (const id of ids) {
      const pull = await this.team.readPull(this.partition, id, lock);
      if (pull !== null) pulls.push(pull);
    }
    if (!pulls.length) return;
    const meta = await this.admin.pullMeta(
      this.partition,
      pulls.map(pull => pull.pullId)
    );
    for (const pull of pulls) this.state.prs[pull.pullId] = pullRequestOf(pull, sideRow(meta, pull.pullId, 'pull'));
  }
  /** 这些 PR 的审核记录连同 `review_meta`，按写入的先后（平台的审核序号）排好：时刻在取锁之前记下，先后可以与写入的不同。 */
  private async reviewsOf(pullIds: readonly string[]) {
    const written = [];
    for (const pullId of pullIds) {
      const meta = await this.admin.reviewMeta(this.partition, pullId);
      for (const review of await this.team.readReviews(this.partition, pullId))
        written.push({
          seq: review.seq,
          review: reviewOf(pullId, review, sideRow(meta, String(review.seq), 'review'))
        });
    }
    return written.sort((a, b) => a.seq - b.seq).map(({ review }) => review);
  }
  private async readThreads(where: string, params: unknown[]): Promise<void> {
    const found = await this.query<ThreadRowData>(
      `${threadSelect} WHERE th.team_id = $1 AND th.app_id = $2 AND ${where} ORDER BY th.seq`,
      params
    );
    for (const row of found.rows) this.state.threads[row.id] = threadOf(row, row.comments);
  }
}

/** 按列名把对象数组批量写入一张表：一条 `INSERT ... SELECT FROM jsonb_to_recordset`，`suffix` 是冲突处理等附加子句。 */
async function insertRows(
  client: TeamSqlExecutor,
  scope: [teamId: string, appId: string],
  table: string,
  columns: [name: string, type: string][],
  rows: Record<string, unknown>[],
  suffix = ''
): Promise<void> {
  if (!rows.length) return;
  const names = columns.map(([name]) => name);
  await client.query(
    `INSERT INTO ${table}(team_id, app_id, ${names.join(', ')})
     SELECT $1, $2, ${names.map(name => `x.${name}`).join(', ')}
     FROM jsonb_to_recordset($3::jsonb) AS x(${columns.map(([name, type]) => `${name} ${type}`).join(', ')})${suffix}`,
    [...scope, JSON.stringify(rows)]
  );
}
/** 按主键批量更新一张表的若干列：一条 `UPDATE ... FROM jsonb_to_recordset`。 */
async function updateRows(
  client: TeamSqlExecutor,
  scope: [teamId: string, appId: string],
  table: string,
  key: string,
  columns: [name: string, type: string][],
  rows: Record<string, unknown>[]
): Promise<void> {
  if (!rows.length) return;
  await client.query(
    `UPDATE ${table} AS t SET ${columns.map(([name]) => `${name} = x.${name}`).join(', ')}
     FROM jsonb_to_recordset($3::jsonb) AS x(${key} text, ${columns.map(([name, type]) => `${name} ${type}`).join(', ')})
     WHERE t.team_id = $1 AND t.app_id = $2 AND t.${key} = x.${key}`,
    [...scope, JSON.stringify(rows)]
  );
}

/**
 * 写通知（只新增），命令的写回与钩子的 `insertNotifications()` 共用。
 *
 * @param client - 事务里的执行器
 * @param scope - 团队与应用
 * @param notices - 新通知
 */
export async function insertNotices(
  client: TeamSqlExecutor,
  scope: [teamId: string, appId: string],
  notices: readonly Notice[]
): Promise<void> {
  await insertRows(
    client,
    scope,
    'admin_private.notifications',
    [
      ['id', 'text'],
      ['user_id', 'text'],
      ['pr_id', 'text'],
      ['thread_id', 'text'],
      ['candidate_id', 'text'],
      ['read', 'boolean'],
      ['at', 'bigint'],
      ['kind', 'text'],
      ['details', 'jsonb']
    ],
    notices.map(notice => ({
      id: notice.id,
      user_id: notice.userId,
      pr_id: notice.prId,
      thread_id: notice.threadId,
      candidate_id: notice.candidateId,
      read: notice.read,
      at: notice.at,
      kind: notice.kind,
      details: notice.details
    }))
  );
}
/**
 * 写审计，命令的写回与钩子的 `insertAudit()` 共用。审计只追加：整条事件存进 details，另登记所属 PR 与线程供分页筛选；seq 由数据库按
 * 写入顺序生成。
 *
 * @param client - 事务里的执行器
 * @param scope - 团队与应用
 * @param entries - 新审计事件，按发生顺序
 */
export async function insertAuditEntries(
  client: TeamSqlExecutor,
  scope: [teamId: string, appId: string],
  entries: readonly AuditEntry[]
): Promise<void> {
  if (!entries.length) return;
  await client.query(
    `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at, pr_id, thread_id)
     SELECT $1, $2, x.id, x.actor_id, x.action, x.event, to_timestamp(x.at / 1000.0), x.pr_id, x.thread_id
     FROM jsonb_to_recordset($3::jsonb)
       AS x(ord int, id text, actor_id text, action text, event jsonb, at double precision, pr_id text, thread_id text)
     ORDER BY x.ord`,
    [
      ...scope,
      JSON.stringify(
        entries.map((entry, ord) => ({
          ord,
          id: entry.event.id,
          actor_id: entry.event.actorId,
          action: entry.event.action,
          event: entry.event,
          at: entry.event.at,
          pr_id: entry.prId,
          thread_id: entry.threadId
        }))
      )
    ]
  );
}

const threadWrite: [string, string][] = [
  ['candidate_id', 'text'],
  ['record_id', 'text'],
  ['field', 'text'],
  ['required', 'boolean'],
  ['resolved', 'boolean'],
  ['resolved_candidate_id', 'text'],
  ['revision', 'int']
];
const threadRow = (thread: ThreadRow) => ({
  id: thread.id,
  pr_id: thread.prId,
  candidate_id: thread.candidateId,
  record_id: thread.recordId,
  field: thread.field,
  required: thread.required,
  resolved: thread.resolved,
  resolved_candidate_id: thread.resolvedCandidateId,
  revision: thread.revision
});
const commentWrite: [string, string][] = [
  ['author_id', 'text'],
  ['body', 'text'],
  ['deleted', 'boolean'],
  ['revision', 'int'],
  ['at', 'bigint']
];
const commentRow = (comment: ThreadComment) => ({
  id: comment.id,
  thread_id: comment.threadId,
  author_id: comment.authorId,
  body: comment.body,
  deleted: comment.deleted,
  revision: comment.revision,
  at: comment.at
});

/**
 * 写回之前去掉引擎按事务内读到的用量算出的「用量接近上限」（ADMIN-US-248 AC#4）：PostgreSQL 写回按版本行累加语句带回的前后值重新判定
 * （{@link PgWorkspaceWriter} 的 `publish()`）。引擎没有给出生效的配额时（直接调用写回的测试）原样保留。
 *
 * @param changes - 局部状态的差异
 * @param effects - 命令效果
 * @returns 去掉那类通知之后的差异
 */
export function withoutNearLimit(changes: WorkspaceChanges, effects: Effects): WorkspaceChanges {
  if (effects.limits === null) return changes;
  const created = changes.notifications.created.filter(notice => notice.kind !== 'quota-near-limit');
  if (created.length === changes.notifications.created.length) return changes;
  return { ...changes, notifications: { ...changes.notifications, created } };
}

/**
 * 只有上移命令（阶段 C 起经平台引擎执行，见 `repository.ts`）才会写的那几类：策略、数据模式、已有分支头的推进、主干、新的变更请求、
 * 候选、审核与合并的变更日志。16 种 Admin 专属命令从不写它们；写回里出现说明有上移命令绕过了命令入口的拒绝，按内部错误处理。
 *
 * @param changes - 局部状态的差异
 * @param effects - 命令效果
 */
export function assertAdminOnly(changes: WorkspaceChanges, effects: Effects): void {
  const lifted = [
    changes.policy !== null && 'policy',
    changes.schema !== null && 'schema',
    Object.keys(changes.heads).length > 0 && 'branch heads',
    changes.shared !== null && 'trunk',
    changes.prs.created.length > 0 && 'new pulls',
    changes.candidates.length > 0 && 'candidates',
    changes.reviews.length > 0 && 'reviews',
    (effects.log !== null || effects.shared !== null || effects.reindex !== null) && 'merged records'
  ].filter(item => item !== false);
  if (lifted.length)
    throw new Error(`Admin-only commands never write ${lifted.join(', ')}: they belong to the platform engine`);
}

/**
 * 平台持有的 PR 字段（状态、标题、说明、作者、来源分支、自动合并）：Admin 专属命令只经平台的命令改它们（改指来源）。
 *
 * @param pr - Admin 的变更请求
 * @returns 这几个字段的规范文本，供比较
 */
export const platformFields = (pr: PullRequest) =>
  canonical({
    taskId: pr.taskId,
    authorId: pr.authorId,
    title: pr.title,
    description: pr.description,
    target: pr.target,
    status: pr.status,
    autoMerge: pr.autoMerge
  });

/**
 * 把一条 Admin 专属命令对一条变更请求的 `pull_meta` 的改动写下去：命令自己改了什么就写什么，每样一条原子语句。命令读到这一行时没有锁它（锁的是
 * 变更请求行与引用），读过之后订阅与推送照样能先提交；把读到的整行写回去会盖掉它们加的订阅者与修订号。修订号因此按库里此刻的加一，订阅者按
 * 人增减（名单只当集合用），只换了先后不算改动。
 *
 * 引擎一条命令至多让修订号加一，换预览一定同时加修订号；对不上说明引擎与存储约定不一致，按内部错误处理。
 *
 * @param admin - Admin 存储
 * @param partition - 分区
 * @param before - 命令开始时读到的变更请求
 * @param after - 引擎的结果
 * @throws Error 修订号不是不动或加一、换了预览却没有加修订号，或没有附表
 */
export async function writePullMeta(
  admin: Pick<AdminCommandStore, 'bumpPullMeta' | 'addSubscriber' | 'removeSubscriber'>,
  partition: TeamCommitPartition,
  before: PullRequest,
  after: PullRequest
): Promise<void> {
  const { id, candidateId } = after;
  const bumped = after.revision !== before.revision;
  const replaced = candidateId !== before.candidateId;
  if ((bumped && after.revision !== before.revision + 1) || (replaced && !bumped))
    throw new Error(`Admin-only commands revise pull ${id} by one: ${before.revision} → ${after.revision}`);
  if (bumped) await admin.bumpPullMeta(partition, [id], replaced ? { candidateId } : {});
  for (const userId of after.subscribers)
    if (!before.subscribers.includes(userId)) await admin.addSubscriber(partition, id, userId);
  for (const userId of before.subscribers)
    if (!after.subscribers.includes(userId)) await admin.removeSubscriber(partition, id, userId);
}

/** 写回需要的命令上下文：操作者、Admin 操作 ID（平台那一步的操作 ID 由它派生）与部署级的配额设置（交给平台改指时的 Admin 扩展）。 */
export interface WriterContext {
  readonly actorId: string;
  readonly operationId: string;
  readonly quota: QuotaSettings;
}

/**
 * 把一条 Admin 专属命令的结果写回 PostgreSQL（ADMIN-US-290 阶段 C 起平台的行只经平台的存储接口与命令写）：只写局部状态差异列出的行与
 * 命令效果，顺序固定——新分支的登记行与引用（平台的 `writeRef()`，另存与接替的版本已由 `PgCommitStore` 经 `insertCommits()` 写下）→ 变更
 * 请求（接替时经平台的 `retargetTeamPull()` 改指，再按 {@link writePullMeta} 写 `pull_meta`）→ 分支状态行 → 接替比对 → 讨论与通知 → 审计 →
 * 回执 → 份额 → 有界清理过期回执 → 版本行与广播。会等别人的几张表与走平台的命令先后相同（X28）：引用之后先是 `pull_meta`，再是其余的
 * Admin 行。版本行是最后一条语句：所有写事务只在这一步排队，持锁时间只覆盖提交本身。
 * 同一条语句经 `admin_private.broadcast()`（定义者函数，内部调用平台的 `rx_team_broadcast()`）向团队私有频道 `rx:team:<团队>` 写入失效通知
 * （ADMIN-US-290 阶段 E1，编码见 `team-signal.ts`）：通知是事务的一部分，提交后 Realtime 才从 WAL 读到并广播，回滚则不发；载荷只含修订号、
 * 类别与标识（见 `signal.ts`）。
 */
export class PgWorkspaceWriter implements HookWorkspaceWriter {
  private readonly scope: [string, string];
  private readonly partition: TeamCommitPartition;
  private readonly team: TeamPullStore;
  private readonly admin: AdminCommandStore;
  constructor(
    private readonly client: TeamSqlExecutor,
    teamId: string,
    appId: string,
    private readonly context: WriterContext
  ) {
    this.scope = [teamId, appId];
    this.partition = { teamId, appId };
    this.team = pgTeamStore(client);
    this.admin = pgAdminAppStore(client);
  }
  /**
   * 写回一条命令的差异（顺序见类的说明）。
   *
   * @param written - 局部状态的差异（只含 Admin 自己的行）
   * @param effects - 命令效果
   * @param now - 当前时刻
   * @param signal - 广播按哪份差异算类别与标识：缺省就是 `written`；阶段 C 的命令入口另交上平台那一步改到的行（变更请求、候选、审核、
   *   分支头与主干），广播与现行相同（ADMIN-US-290 构建计划 C19）
   */
  async save(written: WorkspaceChanges, effects: Effects, now: number, signal?: WorkspaceChanges): Promise<void> {
    const changes = withoutNearLimit(written, effects);
    assertAdminOnly(changes, effects);
    await this.tasks(changes.tasks);
    await this.prs(changes.prs.updated, changes.prsBefore);
    await this.taskStates(changes.states);
    await this.taskLists(changes.lists);
    await this.comparisons(changes.comparisons);
    await this.threads(changes.threads, changes.comments);
    await this.notifications(changes.notifications);
    await insertAuditEntries(this.client, this.scope, changes.audit);
    await this.receipts(changes.receipts);
    await this.memberUsage(changes, effects);
    if (!changes.revised) return;
    await this.sweep(now);
    await this.publish(changes, effects, now, signal ?? changes);
  }
  /**
   * 写事务的最后一条语句：版本行加一，并以新的修订号在平台的团队频道上广播失效通知（`admin_private.broadcast()`，ADMIN-US-290 阶段 E1）。
   * 撤权事件只由平台成员表上的触发器广播（引擎命令不改成员行）。
   * 广播只是往 realtime.messages 插一行（Realtime 提交后从 WAL 读取），不另开往返，版本行的持锁时间因此不变。
   * 版本行随初始化写入，缺了说明数据已损坏：语句不产出行（不加修订号也不广播），按内部错误回滚整个事务。
   *
   * 同一条语句累加用量（ADMIN-US-248）：存储按这次的上限做条件累加（并发写入先提交、累加之后超过配额时不命中，按 `limit` 回滚）；累加带回的
   * 新值减去这次的增量就是累加之前的值，某一项由低于配额的 80% 变为不低于 80% 时，在同一条语句里给持有 manage 的有效成员各写一条「用量接近
   * 上限」（AC#4），广播随之带上通知类别与收件人。版本行在这里按提交顺序串行，并发的两笔写入各自看到对方提交后的值，越线只发一次。
   */
  private async publish(
    changes: WorkspaceChanges,
    effects: Effects,
    now: number,
    signal: WorkspaceChanges
  ): Promise<void> {
    const { changed } = broadcastOf(signal);
    const [teamId, appId] = this.scope;
    const cap = effects.quota?.storage ?? null;
    const noticed = {
      ...changed,
      kinds: signalKinds.filter(kind => kind === 'notices' || changed.kinds.includes(kind))
    };
    const published = await this.client.query(
      `WITH version AS (
         UPDATE public.admin_workspace_versions SET revision = revision + 1, audit_count = audit_count + $3,
           mainline_versions = mainline_versions + $5, storage_bytes = storage_bytes + $6
         WHERE team_id = $1 AND app_id = $2 AND ($7::bigint IS NULL OR storage_bytes + $6 <= $7)
         RETURNING revision, mainline_versions, storage_bytes
       ), crossed AS (
         SELECT usage.item, usage.used, usage.quota
         FROM version, LATERAL (VALUES
           ('versions', version.mainline_versions, $8::bigint, $5::bigint),
           ('storage', version.storage_bytes, $9::bigint, $6::bigint)
         ) AS usage(item, used, quota, delta)
         WHERE usage.quota IS NOT NULL AND usage.used - usage.delta < usage.quota * ${nearLimitRatio}
           AND usage.used >= usage.quota * ${nearLimitRatio}
       ), notices AS (
         INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details)
         SELECT $1, $2, gen_random_uuid()::text, m.user_id, NULL, NULL, NULL, false, $10, 'quota-near-limit',
           jsonb_build_object('item', crossed.item, 'used', crossed.used, 'quota', crossed.quota)
         FROM crossed
         JOIN admin_private.memberships m ON m.team_id = $1 AND m.app_id = $2
         WHERE m.can_read AND 'manage' = ANY(m.permissions)
         RETURNING user_id
       ), signal AS (
         SELECT CASE WHEN count(*) = 0 THEN $4::jsonb ELSE $11::jsonb || jsonb_build_object('noticeUserIds', (
           SELECT jsonb_agg(DISTINCT id ORDER BY id) FROM (
             SELECT jsonb_array_elements_text($4::jsonb -> 'noticeUserIds') AS id UNION SELECT user_id FROM notices
           ) AS recipients)) END AS payload
         FROM notices
       )
       SELECT admin_private.broadcast($1, $2, jsonb_build_object('revision', version.revision) || signal.payload)
       FROM version, signal`,
      [
        teamId,
        appId,
        changes.audit.length,
        JSON.stringify(changed),
        changes.usage.versions,
        changes.usage.storage,
        cap,
        effects.limits?.versions ?? null,
        effects.limits?.storage ?? null,
        now,
        JSON.stringify(noticed)
      ]
    );
    if (!published.rows.length) await this.refuseStorage(cap);
  }
  /**
   * 版本行的条件累加没有命中（ADMIN-US-248）：并发写入先提交、这次累加之后会超过存储配额，以 `limit` 整笔回滚；版本行根本不在说明数据
   * 已损坏，按内部错误处理。
   */
  private async refuseStorage(cap: number | null): Promise<never> {
    const [teamId, appId] = this.scope;
    const found = await runSql<{ storage_bytes: string }>(
      this.client,
      'SELECT storage_bytes FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      [teamId, appId]
    );
    const row = found.rows[0];
    if (!row || cap === null) throw new Error(`The workspace version of ${teamId}/${appId} is missing`);
    throw new CollaborationError('limit', '超过工作台的配额', {
      item: 'storage',
      used: Number(row.storage_bytes),
      quota: cap
    });
  }
  /**
   * 成员的分支用量（ADMIN-US-248；ADMIN-US-290 阶段 M 起在 `admin_private.member_usage`）：同一事务里条件累加，累加之后超过本人份额即
   * 不命中、以 `limit` 整笔回滚（并发写入同一成员时只有先提交的成功）。还没有份额行的成员按 0 计：增量不超过份额才插入，已有行时按累加
   * 之后的值判定（`INSERT … ON CONFLICT DO UPDATE … WHERE`，并发的第一次写入等在同一个键上，按先提交的值重新判定）。不写入新版本的命令
   * 没有上限（`effects.quota` 为 null）。
   */
  private async memberUsage(changes: WorkspaceChanges, effects: Effects): Promise<void> {
    const limits = effects.quota;
    for (const [userId, delta] of Object.entries(changes.memberUsage)) {
      const updated = await this.client.query(
        `INSERT INTO admin_private.member_usage AS u (team_id, app_id, user_id, branch_versions, branch_bytes)
         SELECT $1, $2, $3, $4, $5
         WHERE ($6::bigint IS NULL OR $4 <= $6) AND ($7::bigint IS NULL OR $5 <= $7)
         ON CONFLICT (team_id, app_id, user_id) DO UPDATE
           SET branch_versions = u.branch_versions + EXCLUDED.branch_versions,
             branch_bytes = u.branch_bytes + EXCLUDED.branch_bytes
           WHERE ($6::bigint IS NULL OR u.branch_versions + EXCLUDED.branch_versions <= $6)
             AND ($7::bigint IS NULL OR u.branch_bytes + EXCLUDED.branch_bytes <= $7)`,
        [
          ...this.scope,
          userId,
          delta.versions,
          delta.bytes,
          limits?.memberVersions ?? null,
          limits?.memberBytes ?? null
        ]
      );
      if (!updated.rowCount) await this.refuseShare(userId, delta, limits);
    }
  }
  /**
   * 份额的条件累加没有命中（ADMIN-US-248 AC#7）：这次累加之后超过本人份额（或并发写入同一成员先提交），以 `limit` 整笔回滚，详情写明超过的是
   * 版本数还是字节数、提交后的用量与份额（客户端据此写结果提示）。还没有份额行的成员用量是 0（ADMIN-US-290 阶段 M）。没有生效的份额时
   * 条件累加不会落空，走到这里说明状态已损坏，按内部错误处理。
   */
  private async refuseShare(
    userId: string,
    delta: { versions: number; bytes: number },
    limits: Effects['quota']
  ): Promise<never> {
    if (!limits) throw new Error(`The member usage of ${userId} in ${this.scope.join('/')} missed without a limit`);
    const found = await runSql<{ branch_versions: string; branch_bytes: string }>(
      this.client,
      'SELECT branch_versions, branch_bytes FROM admin_private.member_usage WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
      [...this.scope, userId]
    );
    const row = found.rows.at(0) ?? { branch_versions: '0', branch_bytes: '0' };
    const versions = Number(row.branch_versions);
    const overVersions = versions + delta.versions > limits.memberVersions;
    throw new CollaborationError('limit', '超过工作台的配额', {
      item: overVersions ? 'member-versions' : 'member-bytes',
      used: overVersions ? versions : Number(row.branch_bytes),
      quota: overVersions ? limits.memberVersions : limits.memberBytes
    });
  }
  /**
   * 新分支（分支登记、另存与接替）：Admin 的登记行（插入后触发器写下初始状态行，名单由 {@link taskLists} 补上），再经平台的存储接口写引用
   * `tasks/<分支>`（加载时已排他锁住这个名字）并向团队频道发「引用推进了」。另存与接替的版本已先写下，引用指向的头一定在。
   */
  private async tasks(tasks: Task[]): Promise<void> {
    await insertRows(
      this.client,
      this.scope,
      'admin_private.tasks',
      [
        ['id', 'text'],
        ['name', 'text'],
        ['owner_id', 'text'],
        ['base', 'text'],
        ['origin_task_id', 'text'],
        ['succeeded_from', 'text'],
        ['origin_base', 'text']
      ],
      tasks.map(task => ({
        id: task.id,
        name: task.name,
        owner_id: task.ownerId,
        base: task.base,
        origin_task_id: task.originTaskId,
        succeeded_from: task.succeededFrom,
        origin_base: task.originBase
      }))
    );
    for (const task of tasks) {
      await this.team.writeRef(this.partition, taskRef(task.id), task.head, null, this.context.actorId);
      await this.team.announceRef(this.partition.teamId, taskRef(task.id));
    }
  }
  /**
   * 写回分支的可变状态（ADMIN-US-253）：按期望的旧修订号比较交换，一条语句写完这次变化的全部分支。改状态的命令都先锁分支引用、锁后另读
   * 状态行，正常不会落空；落空说明状态行此间被别的写入改过，以 stale 拒绝、整条命令回滚，不丢更新。
   */
  private async taskStates(states: WorkspaceChanges['states']): Promise<void> {
    const rows = Object.entries(states).map(([taskId, move]) => ({
      task_id: taskId,
      expected: move.from,
      name: move.to.name,
      owner_id: move.to.ownerId,
      archived_at: move.to.archivedAt,
      deleted_at: move.to.deletedAt,
      revision: move.to.stateRevision,
      changed_at: move.to.stateChangedAt,
      changed_by: move.to.stateChangedBy,
      transfer_to: move.to.transfer?.toId ?? null,
      transfer_by: move.to.transfer?.byId ?? null,
      transfer_at: move.to.transfer?.at ?? null
    }));
    if (!rows.length) return;
    const updated = await this.client.query(
      `UPDATE admin_private.task_states AS s SET name = x.name, owner_id = x.owner_id, archived_at = x.archived_at,
         deleted_at = x.deleted_at, revision = x.revision, changed_at = x.changed_at, changed_by = x.changed_by,
         transfer_to = x.transfer_to, transfer_by = x.transfer_by, transfer_at = x.transfer_at
       FROM jsonb_to_recordset($3::jsonb) AS x(task_id text, expected int, name text, owner_id text, archived_at bigint,
         deleted_at bigint, revision int, changed_at bigint, changed_by text, transfer_to text, transfer_by text,
         transfer_at bigint)
       WHERE s.team_id = $1 AND s.app_id = $2 AND s.task_id = x.task_id AND s.revision = x.expected`,
      [...this.scope, JSON.stringify(rows)]
    );
    demand(updated.rowCount === rows.length, 'stale', '版本已变化，请刷新后重试');
  }
  /**
   * 写回两份审核资格名单（ADMIN-US-254）：取库里现有名单与这次名单的并集，一条语句写完。历任所有者按先后保留顺序（库里已有的在前，新
   * 接手的追加在后，重复的留第一次出现的位置）：分支菜单的「移交自」取我之前的那一位；版本作者只当集合用，按标识排序。名单只增不减，
   * 不按修订号比较交换；并发的两次追加取并集都留下。新登记的分支由插入触发器先写初值，这里再补上。
   */
  private async taskLists(lists: WorkspaceChanges['lists']): Promise<void> {
    const rows = Object.entries(lists).map(([taskId, value]) => ({
      task_id: taskId,
      past_owners: value.pastOwners,
      version_authors: value.versionAuthors
    }));
    if (!rows.length) return;
    const updated = await this.client.query(
      `UPDATE admin_private.task_states AS s
       SET past_owners = ARRAY(
           SELECT u.owner FROM unnest(s.past_owners || x.past_owners) WITH ORDINALITY AS u(owner, position)
           GROUP BY u.owner ORDER BY min(u.position)
         ),
         version_authors = ARRAY(SELECT DISTINCT unnest(s.version_authors || x.version_authors) ORDER BY 1)
       FROM jsonb_to_recordset($3::jsonb) AS x(task_id text, past_owners text[], version_authors text[])
       WHERE s.team_id = $1 AND s.app_id = $2 AND s.task_id = x.task_id`,
      [...this.scope, JSON.stringify(rows)]
    );
    // 每条分支都有状态行（插入触发器，迁移 202612050253），落空说明数据已损坏
    if (updated.rowCount !== rows.length) throw new Error('The state rows of the tasks are missing');
  }
  /**
   * 改过的变更请求：按命令开始时的副本（`prsBefore`）判断引擎改了什么。来源分支变了（接替，ADMIN-US-257；接替已锁住这条 PR）经平台的
   * `retargetTeamPull()` 改指——平台清掉当前候选与自动合并、自己的修订号加一并记一条 `retarget` 审计——之后平台持有的字段必须与引擎的结果
   * 一致；别的平台持有的字段 Admin 专属命令不改，改了即内部错误。不重读平台的行：订阅只锁 `pull_meta`，平台的 PR 行此间可能被并发的命令
   * 改过，与 Admin 写的那几列无关。`pull_meta`（Admin 的修订号、当前预览与订阅者）都由 {@link writePullMeta} 写，按标识的先后取锁。
   */
  private async prs(updated: readonly PullRequest[], before: Readonly<Record<string, PullRequest>>): Promise<void> {
    for (const pr of updated.toSorted((a, b) => (a.id < b.id ? -1 : 1))) {
      const previous = sideRow(before, pr.id, 'pull');
      const moved = previous.taskId === pr.taskId ? previous : await this.retarget(previous, pr.taskId);
      if (platformFields(moved) !== platformFields(pr))
        throw new Error(`Admin-only commands changed platform-owned fields of pull ${pr.id}`);
      await writePullMeta(this.admin, this.partition, previous, pr);
    }
  }
  /**
   * 经平台改指来源（构建计划 §4.3 最后一行）：绑在这个事务上的平台存储与 Admin 常设扩展的规则（接替登记自己做守卫与收尾，平台的命令里不写明
   * Admin 操作）；扩展的附表这里不写，改指只动 `pull_meta`，由 {@link writePullMeta} 一次写完。操作 ID 由 Admin 操作 ID 派生（C7），预期的
   * PR 修订号读平台的；团队行、成员行、PR 行与两条分支的引用都已由加载器锁住，平台再锁一遍不多等。平台在这里拒绝说明加载之后有人绕过了
   * 这些锁，原样抛出（内部错误）。
   *
   * @param pr - 命令开始时的变更请求
   * @param taskId - 新的来源分支
   * @returns 平台改指之后的变更请求；Admin 的编号还是改指之前的
   */
  private async retarget(pr: PullRequest, taskId: string): Promise<PullRequest> {
    const pull = await this.team.readPull(this.partition, pr.id, false);
    if (pull === null) throw new Error(`pull ${pr.id} vanished during the command`);
    const command = parseTeamPullRetargetCommand({
      operationId: await stepOperationId('retarget', this.context.operationId),
      sourceRef: taskRef(taskId),
      expectedRevision: pull.revision
    });
    const moved = await retargetTeamPull(
      {
        database: pgTeamBoundDatabase(this.client, sql => pgAdminAppStore(sql)),
        extension: { ...adminTeamExtension({ quota: this.context.quota }).sideData, afterCommand: undefined },
        userId: this.context.actorId,
        partition: this.partition
      },
      pr.id,
      command
    );
    return pullRequestOf(moved, pr);
  }
  /** 接替比对（ADMIN-US-257 步骤三）：只追加，每次接替一行。 */
  private comparisons(comparisons: TaskComparison[]): Promise<void> {
    return insertRows(
      this.client,
      this.scope,
      'admin_private.task_comparisons',
      [
        ['task_id', 'text'],
        ['from_id', 'text'],
        ['pr_id', 'text'],
        ['previous_base', 'text'],
        ['base', 'text'],
        ['overrides', 'int'],
        ['counts', 'jsonb'],
        ['marks', 'jsonb'],
        ['actor_id', 'text'],
        ['at', 'bigint']
      ],
      comparisons.map(item => ({
        task_id: item.taskId,
        from_id: item.fromId,
        pr_id: item.prId,
        previous_base: item.previousBase,
        base: item.base,
        overrides: item.overrides,
        counts: item.counts,
        marks: item.marks,
        actor_id: item.actorId,
        at: item.at
      }))
    );
  }
  private async threads(threads: RowChanges<ThreadRow>, comments: RowChanges<ThreadComment>): Promise<void> {
    await insertRows(
      this.client,
      this.scope,
      'admin_private.threads',
      [['id', 'text'], ['pr_id', 'text'], ...threadWrite],
      threads.created.map(threadRow)
    );
    await updateRows(
      this.client,
      this.scope,
      'admin_private.threads',
      'id',
      threadWrite,
      threads.updated.map(threadRow)
    );
    await insertRows(
      this.client,
      this.scope,
      'admin_private.comments',
      [['id', 'text'], ['thread_id', 'text'], ...commentWrite],
      comments.created.map(commentRow)
    );
    await updateRows(
      this.client,
      this.scope,
      'admin_private.comments',
      'id',
      commentWrite,
      comments.updated.map(commentRow)
    );
  }
  private async notifications(notifications: WorkspaceChanges['notifications']): Promise<void> {
    await insertNotices(this.client, this.scope, notifications.created);
    if (notifications.read.length)
      await this.client.query(
        'UPDATE admin_private.notifications SET read = true WHERE team_id = $1 AND app_id = $2 AND id = ANY($3::text[])',
        [...this.scope, notifications.read.map(notice => notice.id)]
      );
  }
  private receipts(receipts: Receipt[]): Promise<void> {
    return insertRows(
      this.client,
      this.scope,
      'admin_private.operations',
      [
        ['operation_id', 'text'],
        ['actor_id', 'text'],
        ['fingerprint', 'text'],
        ['result', 'jsonb'],
        ['at', 'bigint']
      ],
      receipts.map(receipt => ({
        operation_id: receipt.operationId,
        actor_id: receipt.actorId,
        fingerprint: receipt.fingerprint,
        result: receipt.value,
        at: receipt.at
      }))
    );
  }
  /**
   * 有界清理过期回执：每个写事务最多删 {@link receiptSweepLimit} 条最旧的；并发的写事务用 SKIP LOCKED 各删各的，
   * 不会因为争同一批过期行而互相等待。待删的 ID 先收进数组（InitPlan 只求值一次）：若写成 `DELETE ... USING (子查询)`，
   * 规划器可能重扫带锁的子查询，而本语句已删的行在重扫时被跳过，LIMIT 就会越取越多，清理不再有界。
   */
  private async sweep(now: number): Promise<void> {
    await this.client.query(
      `DELETE FROM admin_private.operations
       WHERE team_id = $1 AND app_id = $2 AND operation_id = ANY(ARRAY(
         SELECT operation_id FROM admin_private.operations
         WHERE team_id = $1 AND app_id = $2 AND at < $3 ORDER BY at LIMIT $4 FOR UPDATE SKIP LOCKED
       ))`,
      [...this.scope, now - receiptRetentionMs, receiptSweepLimit]
    );
  }
}
