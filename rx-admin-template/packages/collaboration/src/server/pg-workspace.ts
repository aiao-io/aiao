import type { PoolClient } from 'pg';
import { lineageLimit } from '../approval.js';
import {
  channelTopic,
  CollaborationError,
  demand,
  receiptRetentionMs,
  signalKinds,
  type Comment,
  type Invitation,
  type Member,
  type PullRequest,
  type Receipt,
  type Review,
  type SchemaManifest,
  type StoredCandidate,
  type Task,
  type TaskComparison,
  type Workspace
} from '../model.js';
import { nearLimitRatio } from '../quota-limits.js';
import {
  asNumber,
  candidateOf,
  invitationOf,
  noticeOf,
  prColumns,
  prOf,
  reviewColumns,
  reviewOf,
  taskOf,
  threadOf,
  type CandidateRow,
  type InvitationRow,
  type NoticeRow,
  type PrRow,
  type ReviewRow,
  type SucceededTaskRow,
  type TaskRow,
  type ThreadRow as ThreadRecord
} from '../rows.js';
import { parseSchemaManifest } from '../schema.js';
import type { Effects, MergeLog } from './plan.js';
import { broadcastOf } from './signal.js';
import type { HeadMove, RowChanges, ThreadComment, ThreadRow, WorkspaceChanges } from './state-changes.js';
import type { GovernanceLock, RefLock, WorkspaceLoader } from './store.js';

/** 只需要 `query` 的数据库连接：命令与只读查询都在调用方开好的事务里执行。 */
export type Queryable = Pick<PoolClient, 'query'>;
/** 每个写事务最多清理的过期回执条数：清理成本有上限，不会因为积压而让某一条命令变慢。 */
export const receiptSweepLimit = 20;

const lockClause: Record<RefLock, string> = { update: ' FOR UPDATE', share: ' FOR SHARE', none: '' };
/**
 * 治理行（工作区行）的锁（ADMIN-US-290 阶段 M，M7）：策略与数据模式命令排他用 FOR NO KEY UPDATE，不用 FOR UPDATE。平台成员命令的触发器
 * 写 Admin 审计时对工作区行取 KEY SHARE（外键），FOR UPDATE 与它冲突：保护命令持着工作区行等成员行、调权限持着成员行等工作区行，就成
 * 死锁。FOR NO KEY UPDATE 与 KEY SHARE 相容，与其余引擎命令的 FOR SHARE 照样互斥。引用行的锁仍按 {@link lockClause}。
 */
const governanceClause: Record<GovernanceLock, string> = {
  update: ' FOR NO KEY UPDATE',
  share: ' FOR SHARE',
  none: ''
};
const sharedRef = 'shared';
/** 任务引用的名字：`tasks/<任务 ID>`（任务 ID 不含斜杠）。 */
export const taskRef = (taskId: string) => `tasks/${taskId}`;

/**
 * 只含治理字段的空局部状态：其余集合由加载器按需填入。修订号不在治理行里，命令只看它是否前进。
 * 数据模式在读到治理行之前是没有实体的占位（版本 0），共享头与根是空串占位，读到治理行之后都换成真实的值；
 * 引擎只在治理行读到之后运行。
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
    invitations: {},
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

/** 可空的 bigint 计数列（驱动读成字符串）。 */
const optionalCount = (value: string | number | null) => (value === null ? null : Number(value));
/** 治理行里命令路径读的列：不含初始化密钥（专用数据库角色没有读它的权限，命令也用不到它）。 */
interface GovernanceRow {
  name: string;
  initial_admin_id: string;
  schema_version: number;
  policy_version: number;
  quota_versions: string | number | null;
  quota_storage: string | number | null;
}
/** 命令路径读的线程：线程行加上按写入顺序聚合好的评论。 */
type ThreadRowData = ThreadRecord & { comments: Comment[] };
/** 成员行（`admin_private.lock_members()` 与成员的兼容视图读出的列）。 */
interface MemberRow {
  user_id: string;
  email: string;
  permissions: Member['permissions'];
  generation: number;
  active: boolean;
  seq: string;
}
/** 命令路径读的邀请：比公开投影多出令牌摘要，接受邀请时要核对它。 */
type PrivateInvitationRow = InvitationRow & { token_hash: string };
interface ReceiptRow {
  operation_id: string;
  actor_id: string;
  fingerprint: string;
  result: Record<string, unknown>;
  at: string;
}

/** 分支的登记行（登记时写定、此后不变的列）与引用表里的分支头；名称、所有者与可变状态在状态行里（ADMIN-US-253）。 */
const taskSelect = `SELECT t.id, t.base, t.origin_task_id, t.succeeded_from, t.origin_base, r.head
  FROM admin_private.tasks t
  JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id`;
/** 状态行（别名 `s`）里的名称、所有者与可变状态，列名同只读投影 `admin_tasks`（ADMIN-US-253）。 */
const stateColumns = `s.name, s.owner_id, s.archived_at, s.deleted_at, s.revision AS state_revision,
  s.changed_at AS state_changed_at, s.changed_by AS state_changed_by, s.past_owners, s.version_authors, s.transfer_to,
  s.transfer_by, s.transfer_at`;
/**
 * 这些分支（`$3`，数组）的状态行（ADMIN-US-253：名称、所有者、归档、删除与修订号）连同被谁接替（ADMIN-US-256：接替自指向它的登记行，走唯一
 * 的部分索引 `tasks_succeeded_once`）。必须是加锁读分支之后的另一条语句：READ COMMITTED 下等在分支引用行锁上的推送、送审若在加锁的那条
 * 语句里同读，读到的是语句开始时的快照——接替、改名、归档与删除都不改这条分支的引用行，锁释放之后那条语句仍看不到它们，已归档的分支会在
 * 归档之后又被推进。新语句取新快照，看得到锁释放前提交的变化。
 */
const stateSelect = `SELECT s.task_id, ${stateColumns},
    (SELECT n.id FROM admin_private.tasks n
     WHERE n.team_id = s.team_id AND n.app_id = s.app_id AND n.succeeded_from = s.task_id) AS succeeded_by
  FROM admin_private.task_states s
  WHERE s.team_id = $1 AND s.app_id = $2 AND s.task_id = ANY($3::text[])`;
/**
 * 分支（`$3`）的来源链，一条递归查询一次读出（RV-01a239c809df74599b501219fa5b274d）：沿另存所依据的分支（`origin_task_id`）或被它接替的分支
 * （`succeeded_from`，ADMIN-US-256，与 `approval.ts` 的 `originOf()` 同一口径）走，`depth` 是第几条来源分支（这条分支本身为 0），最多走到
 * 第 `$4` 条；`seen` 是走过的分支，成环时每条只走一次。每一步按主键找来源分支，读的行数只与上限有关。按 `depth` 从近到远排好，行的形状是
 * {@link taskSelect} 加上状态行的列：来源链不加锁，状态行在同一条语句里连着读（已删除的来源分支照样在链上，ADMIN-US-253）。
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
  SELECT t.id, t.base, t.origin_task_id, t.succeeded_from, t.origin_base, r.head, ${stateColumns}
  FROM admin_private.tasks t
  JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
  JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
  JOIN chain ON chain.id = t.id
  WHERE t.team_id = $1 AND t.app_id = $2
  ORDER BY chain.depth`;
const candidateColumns =
  'id, pr_id, base, source, target, schema_version, policy_version, resolutions, conflicts, checks, actor_id, at, changes, overrides, approval_base_id';
const threadSelect = `SELECT th.id, th.pr_id, th.candidate_id, th.record_id, th.field, th.required, th.resolved,
    th.resolved_candidate_id, th.revision,
    coalesce((SELECT json_agg(json_build_object('id', c.id, 'authorId', c.author_id, 'body', c.body, 'deleted', c.deleted,
        'revision', c.revision, 'at', c.at) ORDER BY c.seq)
      FROM admin_private.comments c WHERE c.team_id = th.team_id AND c.app_id = th.app_id AND c.thread_id = th.id),
      '[]'::json) AS comments
  FROM admin_private.threads th`;
/**
 * 一组任务（`$3`，数组）名下全部 PR 的标识：按分支读审核记录与必须处理讨论的子查询（ADMIN-US-262 AC#13），连同分支的来源链（AC#14）。
 */
const taskPrIds = 'SELECT id FROM admin_private.prs WHERE team_id = $1 AND app_id = $2 AND task_id = ANY($3::text[])';
const noticeColumns = 'id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details';
const invitationColumns = 'id, email, permissions, inviter_id, token_hash, version, expires_at, state, accepted_by';

/** 登记行加引用头（{@link taskSelect} 读出的列）。 */
type RegistrationRow = Pick<TaskRow, 'id' | 'base' | 'origin_task_id' | 'succeeded_from' | 'origin_base' | 'head'>;
/** 状态行连同被谁接替（{@link stateSelect} 读出的列）。 */
type StateRow = Pick<
  SucceededTaskRow,
  | 'name'
  | 'owner_id'
  | 'archived_at'
  | 'deleted_at'
  | 'state_revision'
  | 'state_changed_at'
  | 'state_changed_by'
  | 'past_owners'
  | 'version_authors'
  | 'transfer_to'
  | 'transfer_by'
  | 'transfer_at'
> & { task_id: string; succeeded_by: string | null };

const privateInvitationOf = (row: PrivateInvitationRow): Invitation => ({
  ...invitationOf(row),
  tokenHash: row.token_hash
});
const receiptOf = (row: ReceiptRow): Receipt => ({
  operationId: row.operation_id,
  actorId: row.actor_id,
  fingerprint: row.fingerprint,
  value: row.result,
  at: asNumber(row.at)
});

/**
 * 命令路径对工作区各表的 PostgreSQL 读取，绑定一个团队下的一个应用与一个连接，随该连接所在的事务执行。
 * 每个方法只发一两条查询，范围由所问的行决定，不扫描工作区的历史。浏览器的只读查询不经这里，走 public 下的只读投影。
 */
class PgWorkspaceRows {
  state: Workspace;
  constructor(
    protected readonly client: Queryable,
    protected readonly teamId: string,
    protected readonly appId: string
  ) {
    this.state = emptyState(teamId, appId);
  }
  async governance(lock: GovernanceLock): Promise<boolean> {
    // 治理行单独加锁：锁等待之后的读取都是新语句，必然看到在此之前提交的成员与策略变更
    const found = await this.query<GovernanceRow>(
      `SELECT name, initial_admin_id, schema_version, policy_version, quota_versions, quota_storage
       FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2${governanceClause[lock]}`
    );
    const row = found.rows[0];
    if (!row) return false;
    const members = await this.members(lock);
    const rest = await this.query<{
      stages: Workspace['policy']['stages'] | null;
      keep_approvals: boolean;
      schema: unknown;
      head: string | null;
      root: string | null;
      usage: { versions: string | number; storage: string | number } | null;
      member_usage: { id: string; versions: string | number; bytes: string | number }[];
    }>(
      `SELECT
         (SELECT stages FROM admin_private.policies WHERE team_id = $1 AND app_id = $2 AND version = $3) AS stages,
         (SELECT keep_approvals FROM admin_private.policies WHERE team_id = $1 AND app_id = $2 AND version = $3) AS keep_approvals,
         (SELECT manifest FROM admin_private.schemas WHERE team_id = $1 AND app_id = $2 AND version = $4) AS schema,
         (SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared') AS head,
         (SELECT id FROM admin_private.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline') AS root,
         (SELECT json_build_object('versions', mainline_versions, 'storage', storage_bytes)
          FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2) AS usage,
         (SELECT coalesce(json_agg(json_build_object('id', user_id, 'versions', branch_versions, 'bytes', branch_bytes)), '[]'::json)
          FROM admin_private.member_usage WHERE team_id = $1 AND app_id = $2
            AND (branch_versions > 0 OR branch_bytes > 0)) AS member_usage`,
      [row.policy_version, row.schema_version]
    );
    const {
      stages,
      keep_approvals: keepApprovals,
      schema,
      head,
      root,
      usage,
      member_usage: memberUsage
    } = rest.rows[0];
    // 当前版本的策略与清单、共享引用与共享分支根都随初始化写入，缺了说明数据已损坏，按内部错误处理
    if (stages === null) throw new Error(`The policy ${row.policy_version} of ${this.teamId}/${this.appId} is missing`);
    if (schema === null) throw new Error(`The schema ${row.schema_version} of ${this.teamId}/${this.appId} is missing`);
    if (head === null || root === null)
      throw new Error(`The shared branch of ${this.teamId}/${this.appId} has no head or root`);
    if (usage === null) throw new Error(`The workspace version of ${this.teamId}/${this.appId} is missing`);
    Object.assign(this.state, {
      name: row.name,
      initialAdminId: row.initial_admin_id,
      schemaVersion: row.schema_version,
      schema: parseSchemaManifest(schema),
      policy: { version: row.policy_version, stages, ...(keepApprovals && { keepApprovals }) },
      head,
      root,
      members: Object.fromEntries(members.map(member => [member.id, member])),
      quota: { versions: optionalCount(row.quota_versions), storage: optionalCount(row.quota_storage) },
      usage: { versions: Number(usage.versions), storage: Number(usage.storage) },
      memberUsage: Object.fromEntries(
        memberUsage.map(item => [item.id, { versions: Number(item.versions), bytes: Number(item.bytes) }])
      )
    });
    return true;
  }
  async receipt(operationId: string, now: number): Promise<boolean> {
    const found = await this.query<ReceiptRow>(
      `SELECT operation_id, actor_id, fingerprint, result, at FROM admin_private.operations
       WHERE team_id = $1 AND app_id = $2 AND operation_id = $3 AND at > $4`,
      [operationId, now - receiptRetentionMs]
    );
    for (const row of found.rows) this.state.receipts[row.operation_id] = receiptOf(row);
    return found.rows.length > 0;
  }
  async prs(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.readPrs(`id = ANY($3::text[]) ORDER BY id`, [[...ids]]);
  }
  async taskPrs(taskIds: readonly string[]): Promise<void> {
    if (!taskIds.length) return;
    await this.readPrs(`task_id = ANY($3::text[]) ORDER BY id`, [[...taskIds]]);
  }
  async task(id: string, lock: RefLock): Promise<void> {
    const found = await this.query<RegistrationRow>(
      `${taskSelect} WHERE t.team_id = $1 AND t.app_id = $2 AND t.id = $3${lock === 'none' ? '' : `${lockClause[lock]} OF r`}`,
      [id]
    );
    if (!found.rows.length) return;
    // 取得行锁之后另发一条语句读状态行与「被谁接替」（见 stateSelect）
    const states = await this.query<StateRow>(stateSelect, [found.rows.map(row => row.id)]);
    const by = new Map(states.rows.map(({ task_id, ...state }) => [task_id, state]));
    for (const row of found.rows) {
      const state = by.get(row.id);
      // 每条分支都由分支表的插入触发器得到状态行（迁移 202612050253），缺了说明数据已损坏，按内部错误处理，不按初始状态放行
      if (!state) throw new Error(`The state row of task ${row.id} in ${this.teamId}/${this.appId} is missing`);
      this.state.tasks[row.id] = taskOf({ ...row, ...state });
    }
  }
  async taskLineage(taskId: string): Promise<string[]> {
    const found = await this.query<TaskRow>(lineageSelect, [taskId, lineageLimit]);
    for (const row of found.rows) this.state.tasks[row.id] = taskOf(row);
    return found.rows.map(row => row.id);
  }
  async candidates(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const found = await this.query<CandidateRow>(
      `SELECT ${candidateColumns} FROM admin_private.candidates
       WHERE team_id = $1 AND app_id = $2 AND id = ANY($3::text[]) ORDER BY seq`,
      [[...ids]]
    );
    for (const row of found.rows) this.state.candidates[row.id] = candidateOf(row);
  }
  /** 带团队与应用参数（`$1`、`$2`）的查询，其余参数从 `$3` 起。 */
  protected query<R extends object>(sql: string, params: unknown[] = []) {
    return this.client.query<R>(sql, [this.teamId, this.appId, ...params]);
  }
  protected async readPrs(where: string, params: unknown[], lock = ''): Promise<PullRequest[]> {
    const found = await this.query<PrRow>(
      `SELECT ${prColumns.join(', ')} FROM admin_private.prs WHERE team_id = $1 AND app_id = $2 AND ${where}${lock}`,
      params
    );
    const prs = found.rows.map(prOf);
    for (const pr of prs) this.state.prs[pr.id] = pr;
    return prs;
  }
  protected async readThreads(where: string, params: unknown[]): Promise<void> {
    const found = await this.query<ThreadRowData>(
      `${threadSelect} WHERE th.team_id = $1 AND th.app_id = $2 AND ${where} ORDER BY th.seq`,
      params
    );
    for (const row of found.rows) this.state.threads[row.id] = threadOf(row, row.comments);
  }
  /**
   * 工作区的全部成员，按加入顺序（ADMIN-US-290 阶段 M，M7）：命令事务经 `admin_private.lock_members()` 读平台的成员表，团队的全部成员按
   * 用户标识的顺序加 FOR SHARE（与平台的 `pull_members()` 同序）。引擎的裁决要读别人的权限（阶段的审核人、合并时计入的批准、通知的管理者），
   * 共享锁让在途的降级与移出先提交、之后的命令按新的成员行裁决；不加锁的读取（`none`）读成员的兼容视图。
   */
  private async members(lock: GovernanceLock): Promise<Member[]> {
    const found =
      lock === 'none' ?
        await this.query<MemberRow>(
          `SELECT user_id, email, permissions, generation, active, seq FROM admin_private.memberships
           WHERE team_id = $1 AND app_id = $2 ORDER BY seq`
        )
      : await this.client.query<MemberRow>(
          'SELECT user_id, email, permissions, generation, active, seq FROM admin_private.lock_members($1) ORDER BY seq',
          [this.teamId]
        );
    return found.rows.map(row => ({
      id: row.user_id,
      email: row.email,
      permissions: row.permissions,
      generation: row.generation,
      active: row.active
    }));
  }
}

/**
 * 命令事务的 PostgreSQL 加载器：按调用顺序加行锁（治理行 → PR 行 → 引用行），把命令涉及的行读进局部状态。
 * 引擎在局部状态上裁决，之后由 {@link PgWorkspaceWriter} 只写回差异。
 */
export class PgWorkspaceLoader extends PgWorkspaceRows implements WorkspaceLoader {
  async lockPrs(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.readPrs(`id = ANY($3::text[]) ORDER BY id`, [[...ids]], ' FOR UPDATE');
  }
  async lockTaskPrs(taskId: string): Promise<string[]> {
    return (await this.readPrs(`task_id = $3 ORDER BY id`, [taskId], ' FOR UPDATE')).map(pr => pr.id);
  }
  async taskPrIds(taskId: string): Promise<string[]> {
    const found = await this.query<{ id: string }>(
      'SELECT id FROM admin_private.prs WHERE team_id = $1 AND app_id = $2 AND task_id = $3 ORDER BY id',
      [taskId]
    );
    return found.rows.map(row => row.id);
  }
  async sharedRef(lock: RefLock): Promise<void> {
    const found = await this.query<{ head: string | null }>(
      `SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = '${sharedRef}'${lockClause[lock]}`
    );
    // 共享引用随工作区初始化建立、头从根开始，缺了或为空说明数据已损坏，按内部错误处理，不当作空分支
    const row = found.rows[0];
    if (!row || row.head === null) throw new Error(`The shared ref of ${this.teamId}/${this.appId} is missing`);
    this.state.head = row.head;
  }
  threads(ids: readonly string[]): Promise<void> {
    return ids.length ? this.readThreads('th.id = ANY($3::text[])', [[...ids]]) : Promise.resolve();
  }
  prThreads(prId: string): Promise<void> {
    return this.readThreads('th.pr_id = $3', [prId]);
  }
  async approvalBases(prId: string, ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const found = await this.query<{ id: string; approval_base_id: string | null }>(
      `SELECT id, approval_base_id FROM admin_private.candidates
       WHERE team_id = $1 AND app_id = $2 AND pr_id = $3 AND id = ANY($4::text[])`,
      [prId, [...ids]]
    );
    this.state.approvalBases = Object.fromEntries(
      found.rows.map(row => [row.id, row.approval_base_id ? { approvalBaseId: row.approval_base_id } : {}])
    );
  }
  async prReviews(prId: string): Promise<void> {
    const found = await this.query<ReviewRow>(
      `SELECT ${reviewColumns.join(', ')} FROM admin_private.reviews
       WHERE team_id = $1 AND app_id = $2 AND pr_id = $3 ORDER BY seq`,
      [prId]
    );
    this.state.reviews = found.rows.map(reviewOf);
  }
  async taskReviews(taskIds: readonly string[]): Promise<void> {
    const found = await this.query<ReviewRow>(
      `SELECT ${reviewColumns.join(', ')} FROM admin_private.reviews
       WHERE team_id = $1 AND app_id = $2 AND pr_id IN (${taskPrIds}) ORDER BY seq`,
      [[...taskIds]]
    );
    this.state.reviews = found.rows.map(reviewOf);
  }
  requiredThreads(taskIds: readonly string[]): Promise<void> {
    return this.readThreads(`th.required AND th.pr_id IN (${taskPrIds})`, [[...taskIds]]);
  }
  async invitation(id: string): Promise<void> {
    const found = await this.query<PrivateInvitationRow>(
      `SELECT ${invitationColumns} FROM admin_private.invitations WHERE team_id = $1 AND app_id = $2 AND id = $3`,
      [id]
    );
    for (const row of found.rows) this.state.invitations[row.id] = privateInvitationOf(row);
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
    const found = await this.query<{ task_id: string }>(
      'SELECT task_id FROM admin_private.prs WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [prId]
    );
    return found.rows[0]?.task_id;
  }
  async ownedWork(userId: string): Promise<void> {
    // 一次往返两个计数（C09 的读法，与浏览器的 `CollaborationReader.ownedWork()` 同一口径）：分支按状态行里的当前所有者计（ADMIN-US-253，
    // 走状态行的所有者索引 task_states_owner），排除已归档与已删除的；已合并按 prs_task 判，已被接替（ADMIN-US-256，同样是终态）按唯一部分
    // 索引 tasks_succeeded_once 判；变更请求按来源分支的当前所有者（状态行）与状态计数，不按作者（ADMIN-US-254，C09）
    const found = await this.query<{ branches: string; requests: string }>(
      `SELECT
         (SELECT count(*) FROM admin_private.task_states s
          WHERE s.team_id = $1 AND s.app_id = $2 AND s.owner_id = $3
            AND s.archived_at IS NULL AND s.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM admin_private.prs p
              WHERE p.team_id = s.team_id AND p.app_id = s.app_id AND p.task_id = s.task_id AND p.status = 'merged')
            AND NOT EXISTS (SELECT 1 FROM admin_private.tasks n
              WHERE n.team_id = s.team_id AND n.app_id = s.app_id AND n.succeeded_from = s.task_id)) AS branches,
         (SELECT count(*) FROM admin_private.prs p
          JOIN admin_private.task_states s ON s.team_id = p.team_id AND s.app_id = p.app_id AND s.task_id = p.task_id
          WHERE p.team_id = $1 AND p.app_id = $2 AND s.owner_id = $3 AND p.status IN ('draft', 'review')) AS requests`,
      [userId]
    );
    const { branches, requests } = found.rows[0];
    this.state.owned = { ...this.state.owned, [userId]: { branches: Number(branches), requests: Number(requests) } };
  }
}

/** 按列名把对象数组批量写入一张表：一条 `INSERT ... SELECT FROM jsonb_to_recordset`，`suffix` 是冲突处理等附加子句。 */
async function insertRows(
  client: Queryable,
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
  client: Queryable,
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

const prWrite: [string, string][] = [
  ['task_id', 'text'],
  ['author_id', 'text'],
  ['title', 'text'],
  ['description', 'text'],
  ['target', 'text'],
  ['status', 'text'],
  ['revision', 'int'],
  ['candidate_id', 'text'],
  ['subscribers', 'text[]'],
  ['auto_merge_by', 'text'],
  ['auto_merge_generation', 'int'],
  ['auto_merge_source', 'text']
];
const prRow = (pr: PullRequest) => ({
  id: pr.id,
  task_id: pr.taskId,
  author_id: pr.authorId,
  title: pr.title,
  description: pr.description,
  target: pr.target,
  status: pr.status,
  revision: pr.revision,
  candidate_id: pr.candidateId,
  subscribers: pr.subscribers,
  auto_merge_by: pr.autoMerge?.by ?? null,
  auto_merge_generation: pr.autoMerge?.generation ?? null,
  auto_merge_source: pr.autoMerge?.source ?? null
});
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
 */
function withoutNearLimit(changes: WorkspaceChanges, effects: Effects): WorkspaceChanges {
  if (effects.limits === null) return changes;
  const created = changes.notifications.created.filter(notice => notice.kind !== 'quota-near-limit');
  if (created.length === changes.notifications.created.length) return changes;
  return { ...changes, notifications: { ...changes.notifications, created } };
}

/**
 * 把一条命令的结果写回 PostgreSQL：只写局部状态差异列出的行与命令效果，顺序固定——业务行 → 引用（比较交换）→
 * 审计 → 回执 → 有界清理过期回执 → 版本行与广播。版本行是最后一条语句：所有写事务只在这一步排队，持锁时间只覆盖提交本身。
 * 同一条语句经 `admin_private.broadcast()`（定义者函数，内部调用 `realtime.send()`）向私有频道 `collab:<团队>:<应用>`
 * 写入失效通知（撤权时另加撤权事件）：通知是事务的一部分，提交后 Realtime 才从 WAL 读到并广播，回滚则不发；
 * 载荷只含修订号、类别与标识（见 `signal.ts`）。专用数据库角色没有 realtime schema 的权限，只能经这个函数向协作频道广播。
 */
export class PgWorkspaceWriter {
  private readonly scope: [string, string];
  constructor(
    private readonly client: Queryable,
    teamId: string,
    appId: string
  ) {
    this.scope = [teamId, appId];
  }
  async save(written: WorkspaceChanges, effects: Effects, now: number): Promise<void> {
    const changes = withoutNearLimit(written, effects);
    await this.members(changes.members);
    await this.invitations(changes.invitations);
    if (changes.policy) await this.policy(changes.policy);
    if (changes.schema) await this.schema(changes.schema);
    await this.tasks(changes.tasks);
    for (const [taskId, move] of Object.entries(changes.heads)) await this.advanceTask(taskId, move);
    await this.taskStates(changes.states);
    await this.taskLists(changes.lists);
    await this.prs(changes.prs);
    await this.candidates(changes.candidates);
    await this.comparisons(changes.comparisons);
    await this.reviews(changes.reviews);
    await this.threads(changes.threads, changes.comments);
    await this.notifications(changes.notifications);
    if (changes.shared) await this.advanceShared(changes.shared);
    if (effects.log) await this.changeLog(effects.log);
    await this.audit(changes);
    await this.receipts(changes.receipts);
    await this.memberUsage(changes, effects);
    if (!changes.revised) return;
    await this.sweep(now);
    await this.publish(changes, effects, now);
  }
  /**
   * 写事务的最后一条语句：版本行加一，并以新的修订号广播失效通知；有成员失去读权限时同一条语句再广播撤权事件。
   * 广播只是往 realtime.messages 插一行（Realtime 提交后从 WAL 读取），不另开往返，版本行的持锁时间因此不变。
   * 版本行随初始化写入，缺了说明数据已损坏：语句不产出行（不加修订号也不广播），按内部错误回滚整个事务。
   *
   * 同一条语句累加用量（ADMIN-US-248）：存储按这次的上限做条件累加（并发写入先提交、累加之后超过配额时不命中，按 `limit` 回滚）；累加带回的
   * 新值减去这次的增量就是累加之前的值，某一项由低于配额的 80% 变为不低于 80% 时，在同一条语句里给持有 manage 的有效成员各写一条「用量接近
   * 上限」（AC#4），广播随之带上通知类别与收件人。版本行在这里按提交顺序串行，并发的两笔写入各自看到对方提交后的值，越线只发一次。
   */
  private async publish(changes: WorkspaceChanges, effects: Effects, now: number): Promise<void> {
    const { changed, revoked } = broadcastOf(changes);
    const [teamId, appId] = this.scope;
    const cap = effects.quota?.storage ?? null;
    const noticed = {
      ...changed,
      kinds: signalKinds.filter(kind => kind === 'notices' || changed.kinds.includes(kind))
    };
    const published = await this.client.query(
      `WITH version AS (
         UPDATE public.admin_workspace_versions SET revision = revision + 1, audit_count = audit_count + $3,
           mainline_versions = mainline_versions + $6, storage_bytes = storage_bytes + $7
         WHERE team_id = $1 AND app_id = $2 AND ($8::bigint IS NULL OR storage_bytes + $7 <= $8)
         RETURNING revision, mainline_versions, storage_bytes
       ), crossed AS (
         SELECT usage.item, usage.used, usage.quota
         FROM version, LATERAL (VALUES
           ('versions', version.mainline_versions, $9::bigint, $6::bigint),
           ('storage', version.storage_bytes, $10::bigint, $7::bigint)
         ) AS usage(item, used, quota, delta)
         WHERE usage.quota IS NOT NULL AND usage.used - usage.delta < usage.quota * ${nearLimitRatio}
           AND usage.used >= usage.quota * ${nearLimitRatio}
       ), notices AS (
         INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details)
         SELECT $1, $2, gen_random_uuid()::text, m.user_id, NULL, NULL, NULL, false, $11, 'quota-near-limit',
           jsonb_build_object('item', crossed.item, 'used', crossed.used, 'quota', crossed.quota)
         FROM crossed
         JOIN admin_private.memberships m ON m.team_id = $1 AND m.app_id = $2
         WHERE m.can_read AND 'manage' = ANY(m.permissions)
         RETURNING user_id
       ), signal AS (
         SELECT CASE WHEN count(*) = 0 THEN $4::jsonb ELSE $12::jsonb || jsonb_build_object('noticeUserIds', (
           SELECT jsonb_agg(DISTINCT id ORDER BY id) FROM (
             SELECT jsonb_array_elements_text($4::jsonb -> 'noticeUserIds') AS id UNION SELECT user_id FROM notices
           ) AS recipients)) END AS payload
         FROM notices
       )
       SELECT admin_private.broadcast(jsonb_build_object('revision', version.revision) || signal.payload, 'changed', $5)${
         revoked.length ?
           `,
         admin_private.broadcast(jsonb_build_object('revision', version.revision, 'userIds', $13::jsonb), 'revoked', $5)`
         : ''
       }
       FROM version, signal`,
      [
        teamId,
        appId,
        changes.audit.length,
        JSON.stringify(changed),
        channelTopic({ teamId, appId }),
        changes.usage.versions,
        changes.usage.storage,
        cap,
        effects.limits?.versions ?? null,
        effects.limits?.storage ?? null,
        now,
        JSON.stringify(noticed),
        ...(revoked.length ? [JSON.stringify(revoked)] : [])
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
    const found = await this.client.query<{ storage_bytes: string }>(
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
   * 没有上限（`effects.quota` 为 null）。份额行在版本行之前写，都排在任务引用之后。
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
    const found = await this.client.query<{ branch_versions: string; branch_bytes: string }>(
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
  /** 成员变更：写回成员行。失去读权限的成员由撤权事件通知各端移出在线列表（见 {@link PgWorkspaceWriter.publish}）。 */
  private async members(members: Member[]): Promise<void> {
    await insertRows(
      this.client,
      this.scope,
      'admin_private.memberships',
      [
        ['user_id', 'text'],
        ['email', 'text'],
        ['permissions', 'text[]'],
        ['generation', 'int'],
        ['active', 'boolean']
      ],
      members.map(member => ({ user_id: member.id, ...member })),
      ` ON CONFLICT (team_id, app_id, user_id) DO UPDATE SET email = EXCLUDED.email, permissions = EXCLUDED.permissions,
          generation = EXCLUDED.generation, active = EXCLUDED.active`
    );
  }
  private invitations(invitations: Invitation[]): Promise<void> {
    return insertRows(
      this.client,
      this.scope,
      'admin_private.invitations',
      [
        ['id', 'text'],
        ['email', 'text'],
        ['permissions', 'text[]'],
        ['inviter_id', 'text'],
        ['token_hash', 'text'],
        ['version', 'int'],
        ['expires_at', 'bigint'],
        ['state', 'text'],
        ['accepted_by', 'text']
      ],
      invitations.map(item => ({
        id: item.id,
        email: item.email,
        permissions: item.permissions,
        inviter_id: item.inviterId,
        token_hash: item.tokenHash,
        version: item.version,
        expires_at: item.expiresAt,
        state: item.state,
        accepted_by: item.acceptedBy
      })),
      ` ON CONFLICT (team_id, app_id, id) DO UPDATE SET email = EXCLUDED.email, permissions = EXCLUDED.permissions,
          inviter_id = EXCLUDED.inviter_id, token_hash = EXCLUDED.token_hash, version = EXCLUDED.version,
          expires_at = EXCLUDED.expires_at, state = EXCLUDED.state, accepted_by = EXCLUDED.accepted_by`
    );
  }
  /** 新策略版本只追加，治理行指向它；只有持治理行排他锁的策略命令会走到这里。 */
  private async policy(policy: Workspace['policy']): Promise<void> {
    await this.client.query(
      'INSERT INTO admin_private.policies(team_id, app_id, version, stages, keep_approvals) VALUES ($1, $2, $3, $4, $5)',
      [...this.scope, policy.version, JSON.stringify(policy.stages), policy.keepApprovals === true]
    );
    await this.client.query(
      'UPDATE admin_private.workspaces SET policy_version = $3 WHERE team_id = $1 AND app_id = $2',
      [...this.scope, policy.version]
    );
  }
  /** 新的数据模式版本只追加，治理行指向它；只有持治理行排他锁的登记命令会走到这里。 */
  private async schema(schema: SchemaManifest): Promise<void> {
    await this.client.query(
      'INSERT INTO admin_private.schemas(team_id, app_id, version, manifest) VALUES ($1, $2, $3, $4)',
      [...this.scope, schema.schemaVersion, JSON.stringify(schema)]
    );
    await this.client.query(
      'UPDATE admin_private.workspaces SET schema_version = $3 WHERE team_id = $1 AND app_id = $2',
      [...this.scope, schema.schemaVersion]
    );
  }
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
      // 接替自与原起点在插入时写定（ADMIN-US-256），表仍只追加；「被谁接替」不存列，读取时现算。名称与所有者是登记时的值，状态行由
      // 插入触发器以它们与初始状态写入（ADMIN-US-253），此后的改名与移交只改状态行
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
    await insertRows(
      this.client,
      this.scope,
      'admin_private.refs',
      [
        ['ref', 'text'],
        ['head', 'text']
      ],
      tasks.map(task => ({ ref: taskRef(task.id), head: task.head }))
    );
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
   * 接手的追加在后，重复的留第一次出现的位置）：分支菜单的「移交自」取我之前的那一位（`controller.ts` 的 `previousOwner()`），按标识排序
   * 会让它随标识的字典序时对时错；版本作者只当集合用，仍按标识排序。名单只增不减，不按修订号比较交换：上传追加版本作者
   * 时状态行的修订号不变，改名、归档用的修订号因此不受推送影响；并发的两次追加取并集都留下。新登记的分支由插入触发器先写初值，这里再补上。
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
  /** 推进任务引用：按期望的旧头比较交换，失败时给出与「任务已分叉」相同的冲突错误和远端头。 */
  private async advanceTask(taskId: string, move: HeadMove): Promise<void> {
    const current = await advance(this.client, this.scope, taskRef(taskId), move);
    demand(current === undefined, 'diverged', '此分支已分叉，请另存为新分支', { remoteHead: current ?? null });
  }
  /**
   * 推进共享引用并同步公开的共享头投影；比较交换失败时给出「版本已变化」。
   * 投影行随初始化写入，缺了说明数据已损坏，按内部错误回滚，不让浏览器读到的共享头停在旧值。
   */
  private async advanceShared(move: HeadMove): Promise<void> {
    const current = await advance(this.client, this.scope, sharedRef, move);
    demand(current === undefined, 'stale', '版本已变化，请刷新后重试', { current: current ?? null });
    const projected = await this.client.query(
      'UPDATE public.admin_shared SET head = $3 WHERE team_id = $1 AND app_id = $2',
      [...this.scope, move.to]
    );
    if (!projected.rowCount) throw new Error(`The shared head projection of ${this.scope.join('/')} is missing`);
  }
  private async prs(prs: RowChanges<PullRequest>): Promise<void> {
    await insertRows(
      this.client,
      this.scope,
      'admin_private.prs',
      [['id', 'text'], ...prWrite],
      prs.created.map(prRow)
    );
    await updateRows(this.client, this.scope, 'admin_private.prs', 'id', prWrite, prs.updated.map(prRow));
  }
  private candidates(candidates: StoredCandidate[]): Promise<void> {
    return insertRows(
      this.client,
      this.scope,
      'admin_private.candidates',
      [
        ['id', 'text'],
        ['pr_id', 'text'],
        ['base', 'text'],
        ['source', 'text'],
        ['target', 'text'],
        ['schema_version', 'int'],
        ['policy_version', 'int'],
        ['resolutions', 'jsonb'],
        ['conflicts', 'jsonb'],
        ['checks', 'jsonb'],
        ['actor_id', 'text'],
        ['at', 'bigint'],
        ['changes', 'jsonb'],
        ['overrides', 'jsonb'],
        ['approval_base_id', 'text']
      ],
      candidates.map(item => ({
        id: item.id,
        pr_id: item.prId,
        base: item.base,
        source: item.source,
        target: item.target,
        schema_version: item.schemaVersion,
        policy_version: item.policyVersion,
        resolutions: item.resolutions,
        conflicts: item.conflicts,
        checks: item.checks,
        actor_id: item.actorId,
        at: item.at,
        changes: item.changes,
        overrides: item.overrides,
        approval_base_id: item.approvalBaseId ?? null
      }))
    );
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
  private reviews(reviews: Review[]): Promise<void> {
    return insertRows(
      this.client,
      this.scope,
      'admin_private.reviews',
      [
        ['id', 'text'],
        ['pr_id', 'text'],
        ['reviewer_id', 'text'],
        ['source', 'text'],
        ['candidate_id', 'text'],
        ['stage_id', 'text'],
        ['decision', 'text'],
        ['generation', 'int'],
        ['revision', 'int'],
        ['reason', 'text'],
        ['at', 'bigint'],
        ['dismissed_reviewer_id', 'text']
      ],
      reviews.map(review => ({
        id: review.id,
        pr_id: review.prId,
        reviewer_id: review.reviewerId,
        source: review.source,
        candidate_id: review.candidateId,
        stage_id: review.stageId,
        decision: review.decision,
        generation: review.generation,
        revision: review.revision,
        reason: review.reason,
        at: review.at,
        dismissed_reviewer_id: review.dismissedReviewerId ?? null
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
    await insertRows(
      this.client,
      this.scope,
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
      notifications.created.map(notice => ({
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
    if (notifications.read.length)
      await this.client.query(
        'UPDATE admin_private.notifications SET read = true WHERE team_id = $1 AND app_id = $2 AND id = ANY($3::text[])',
        [...this.scope, notifications.read.map(notice => notice.id)]
      );
  }
  /** 逐记录变更日志：每次合并改动到的记录各一行，带合并前后的整行；它是合并改动的唯一载体。 */
  private changeLog(log: MergeLog): Promise<void> {
    return insertRows(
      this.client,
      this.scope,
      'public.admin_changes',
      [
        ['merge_id', 'text'],
        ['record_id', 'text'],
        ['before_data', 'jsonb'],
        ['after_data', 'jsonb']
      ],
      log.records.map(record => ({
        merge_id: log.head,
        record_id: record.id,
        before_data: record.before,
        after_data: record.after
      }))
    );
  }
  /** 审计只追加：整条事件存进 details，另登记所属 PR 与线程供分页筛选；seq 由数据库按写入顺序生成。 */
  private async audit(changes: WorkspaceChanges): Promise<void> {
    if (!changes.audit.length) return;
    await this.client.query(
      `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at, pr_id, thread_id)
       SELECT $1, $2, x.id, x.actor_id, x.action, x.event, to_timestamp(x.at / 1000.0), x.pr_id, x.thread_id
       FROM jsonb_to_recordset($3::jsonb)
         AS x(ord int, id text, actor_id text, action text, event jsonb, at double precision, pr_id text, thread_id text)
       ORDER BY x.ord`,
      [
        ...this.scope,
        JSON.stringify(
          changes.audit.map((entry, ord) => ({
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
         WHERE team_id = $1 AND app_id = $2 AND at <= $3 ORDER BY at LIMIT $4 FOR UPDATE SKIP LOCKED
       ))`,
      [...this.scope, now - receiptRetentionMs, receiptSweepLimit]
    );
  }
}

/**
 * 按期望头比较交换推进一个引用：成功返回 undefined；引用当前的头不是期望值时不改动，返回当前头
 * （引用不存在时返回 null）。调用方已对引用加锁时它总会成功，仍保留比较交换作为防线。
 */
export async function advance(
  client: Queryable,
  scope: [teamId: string, appId: string],
  ref: string,
  move: HeadMove
): Promise<string | null | undefined> {
  const moved = await client.query(
    `UPDATE admin_private.refs SET head = $5, revision = revision + 1
     WHERE team_id = $1 AND app_id = $2 AND ref = $3 AND head IS NOT DISTINCT FROM $4::text RETURNING revision`,
    [...scope, ref, move.from, move.to]
  );
  if (moved.rowCount) return undefined;
  const current = await client.query<{ head: string | null }>(
    'SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
    [...scope, ref]
  );
  return current.rows[0]?.head ?? null;
}
