import type {
  Comment,
  InvitationSummary,
  Notice,
  NoticeKind,
  Permission,
  PreviewStamp,
  PullRequest,
  Review,
  StoredCandidate,
  Task,
  TaskComparison,
  Thread
} from './model.js';

/**
 * 协作表的行与模型之间的转换。服务端命令路径读私有表，浏览器经 PostgREST 读 public 下的只读投影，
 * 两者列名相同，因此共用这里的行类型与转换。PostgreSQL 驱动把 bigint 读成字符串、PostgREST 读成数字，统一按数字处理。
 */
export const asNumber = (value: string | number) => Number(value);

/** PR 行。 */
export interface PrRow {
  id: string;
  task_id: string;
  author_id: string;
  title: string;
  description: string;
  target: 'shared';
  status: PullRequest['status'];
  revision: number;
  candidate_id: string | null;
  subscribers: string[];
  /** 通过后自动合并的开启者、开启时他的授权代次与来源分支头（ADMIN-US-263）；没有开启时三列都为空 */
  auto_merge_by: string | null;
  auto_merge_generation: number | null;
  auto_merge_source: string | null;
}
/**
 * 任务行（含引用表里的任务头；共享分支有根，共同起点与任务头都不为空）。名称、所有者与后五列取自分支状态行（ADMIN-US-253，只读投影
 * `admin_tasks` 连状态行读出；命令路径在取得引用行锁之后另读，`server/pg-workspace.ts`）；时间是毫秒数（bigint，驱动读成字符串）。
 */
export interface TaskRow {
  id: string;
  name: string;
  owner_id: string;
  base: string;
  origin_task_id: string | null;
  /** 接替自（ADMIN-US-256） */
  succeeded_from: string | null;
  /** 原起点（ADMIN-US-256） */
  origin_base: string | null;
  head: string;
  /** 归档时间（ADMIN-US-253） */
  archived_at: string | number | null;
  /** 删除时间（ADMIN-US-253） */
  deleted_at: string | number | null;
  /** 状态修订号（ADMIN-US-253） */
  state_revision: number;
  /** 状态最后一次变化的时间（ADMIN-US-253） */
  state_changed_at: string | number | null;
  /** 状态最后一次变化的操作者（ADMIN-US-253） */
  state_changed_by: string | null;
  /** 历任所有者（ADMIN-US-254） */
  past_owners: string[];
  /** 版本作者（ADMIN-US-254） */
  version_authors: string[];
  /** 待接收移交的接收方（ADMIN-US-254）：没有待接收的移交时为 null，下两列同 */
  transfer_to: string | null;
  /** 待接收移交的发起人（ADMIN-US-254） */
  transfer_by: string | null;
  /** 待接收移交的发起时间（ADMIN-US-254） */
  transfer_at: string | number | null;
}
/**
 * 带「被谁接替」的任务行（ADMIN-US-256）：只读投影 `admin_tasks` 现算的列；命令路径在取得行锁之后另发一条查询读它
 * （`server/pg-workspace.ts`），不与加锁的那条语句同读。
 */
export type SucceededTaskRow = TaskRow & { succeeded_by: string | null };
/** 候选行；摘要读取时 `changes` 为空数组。 */
export interface CandidateRow {
  id: string;
  pr_id: string;
  base: string;
  source: string;
  target: string;
  schema_version: number;
  policy_version: number;
  approval_base_id?: string | null;
  resolutions: StoredCandidate['resolutions'];
  conflicts: StoredCandidate['conflicts'];
  checks: StoredCandidate['checks'];
  actor_id: string;
  at: string | number;
  changes: StoredCandidate['changes'];
  overrides: StoredCandidate['overrides'];
}
/** 审核行。 */
export interface ReviewRow {
  id: string;
  pr_id: string;
  reviewer_id: string;
  source: string | null;
  candidate_id: string | null;
  stage_id: string;
  decision: Review['decision'];
  generation: number;
  revision: number;
  reason: string;
  at: string | number;
  dismissed_reviewer_id: string | null;
}
/** 讨论线程行（评论另读，按线程拼回）。 */
export interface ThreadRow {
  id: string;
  pr_id: string;
  candidate_id: string | null;
  record_id: string | null;
  field: string | null;
  required: boolean;
  resolved: boolean;
  resolved_candidate_id: string | null;
  revision: number;
}
/** 评论行。 */
export interface CommentRow {
  id: string;
  thread_id: string;
  author_id: string;
  body: string;
  deleted: boolean;
  revision: number;
  at: string | number;
}
/** 通知行：变更请求类带 `pr_id`，其余类别为空，由 `kind` 区分、`details` 带各类自己的标识。 */
export interface NoticeRow {
  id: string;
  user_id: string;
  pr_id: string | null;
  thread_id: string | null;
  candidate_id: string | null;
  read: boolean;
  at: string | number;
  kind: NoticeKind;
  details: Notice['details'];
}
/** 邀请行；公开投影里没有令牌摘要。 */
export interface InvitationRow {
  id: string;
  email: string;
  permissions: Permission[];
  inviter_id: string;
  version: number;
  expires_at: string | number;
  state: InvitationSummary['state'];
  accepted_by: string | null;
}

/** PR 行的列，按表里的顺序。 */
export const prColumns = [
  'id',
  'task_id',
  'author_id',
  'title',
  'description',
  'target',
  'status',
  'revision',
  'candidate_id',
  'subscribers',
  'auto_merge_by',
  'auto_merge_generation',
  'auto_merge_source'
] as const;
/** 候选行的列（不含变更）。 */
export const candidateSummaryColumns = [
  'id',
  'pr_id',
  'base',
  'source',
  'target',
  'schema_version',
  'policy_version',
  'resolutions',
  'conflicts',
  'checks',
  'actor_id',
  'at',
  'overrides',
  'approval_base_id'
] as const;
/**
 * 团队页补读的预览摘要的五列（ADMIN-US-262「预览待刷新」）：标识、分支版本、主干版本、策略修订与数据模式版本，判定是否仍是当前的
 * 只要这些（`preview.ts`），不读冲突、检查与变更内容。
 */
export const previewColumns = ['id', 'source', 'target', 'policy_version', 'schema_version'] as const;
/** 预览摘要的五列（{@link previewColumns}）。 */
export type PreviewRow = Pick<CandidateRow, (typeof previewColumns)[number]>;
/** 审核行的列。 */
export const reviewColumns = [
  'id',
  'pr_id',
  'reviewer_id',
  'source',
  'candidate_id',
  'stage_id',
  'decision',
  'generation',
  'revision',
  'reason',
  'at',
  'dismissed_reviewer_id'
] as const;
/** 通知行的列。 */
export const noticeColumns = [
  'id',
  'user_id',
  'pr_id',
  'thread_id',
  'candidate_id',
  'read',
  'at',
  'kind',
  'details'
] as const;

/** PR 行转模型。 */
export const prOf = (row: PrRow): PullRequest => ({
  id: row.id,
  taskId: row.task_id,
  authorId: row.author_id,
  title: row.title,
  description: row.description,
  target: row.target,
  status: row.status,
  revision: row.revision,
  candidateId: row.candidate_id,
  subscribers: row.subscribers,
  autoMerge:
    row.auto_merge_by === null ?
      null
    : { by: row.auto_merge_by, generation: row.auto_merge_generation!, source: row.auto_merge_source! }
});
/**
 * 团队页窗口的读取函数（迁移 `202612090248_team_page_windows.sql`）交回的一行的写入顺序：读取层按它续读下一页、与按标识补读的行合并排序。
 */
export interface PageSequence {
  seq: number;
}
/**
 * 读取函数交回的一行变更请求（紧凑写法，团队页体积，ADMIN-US-248 AC#1；阶段 E2 起读平台的 pull-page，上移的 `admin_pr_page` 与 `admin_prs` 已删）：列名同变更请求的行；值为空的列不写，
 * 目标恒为 `shared` 不写，说明为空串时不写，订阅名单正好只有作者时不写。{@link prRowOf} 按同一份约定还原。
 */
export type PrPageRow = Omit<
  PrRow,
  | 'description'
  | 'target'
  | 'candidate_id'
  | 'subscribers'
  | 'auto_merge_by'
  | 'auto_merge_generation'
  | 'auto_merge_source'
> &
  Partial<
    Pick<
      PrRow,
      'description' | 'candidate_id' | 'subscribers' | 'auto_merge_by' | 'auto_merge_generation' | 'auto_merge_source'
    >
  > &
  PageSequence;
/**
 * 把 {@link PrPageRow} 还原成投影的行：省去的列按读取函数的约定补回（这是读取函数的输出约定，不是读不到时的兜底）。
 *
 * @param row - 读取函数交回的一行
 * @returns 变更请求的行，带写入顺序
 */
export const prRowOf = (row: PrPageRow): PrRow & PageSequence => ({
  id: row.id,
  task_id: row.task_id,
  author_id: row.author_id,
  title: row.title,
  description: row.description ?? '',
  target: 'shared',
  status: row.status,
  revision: row.revision,
  candidate_id: row.candidate_id ?? null,
  subscribers: row.subscribers ?? [row.author_id],
  auto_merge_by: row.auto_merge_by ?? null,
  auto_merge_generation: row.auto_merge_generation ?? null,
  auto_merge_source: row.auto_merge_source ?? null,
  seq: row.seq
});
/** 分支行里一定有值的列（{@link TaskPageRow} 照写）。 */
type TaskPageRequired = 'id' | 'name' | 'base' | 'head' | 'state_revision';
/**
 * 读取函数 `admin_task_page` 交回的一行分支（紧凑写法，团队页体积，ADMIN-US-248 AC#1）：列名同只读投影 `admin_tasks`；值为空的列不写，
 * 所有者就是入参（当前所有者）不写，历任所有者与版本作者名单正好只有当前所有者时不写。{@link taskRowOf} 按同一份约定还原。
 */
export type TaskPageRow = Pick<TaskRow, TaskPageRequired> &
  Partial<Omit<SucceededTaskRow, TaskPageRequired | 'owner_id'>> &
  PageSequence;
/**
 * 把 {@link TaskPageRow} 还原成投影的行：所有者取读取时的入参，省去的列按读取函数的约定补回。
 *
 * @param row - 读取函数交回的一行
 * @param ownerId - 读取函数的入参：这一窗分支的当前所有者
 * @returns 与只读投影 `admin_tasks` 同形的行（带被谁接替），带写入顺序
 */
export const taskRowOf = (row: TaskPageRow, ownerId: string): SucceededTaskRow & PageSequence => ({
  id: row.id,
  name: row.name,
  owner_id: ownerId,
  base: row.base,
  origin_task_id: row.origin_task_id ?? null,
  head: row.head,
  succeeded_from: row.succeeded_from ?? null,
  origin_base: row.origin_base ?? null,
  succeeded_by: row.succeeded_by ?? null,
  archived_at: row.archived_at ?? null,
  deleted_at: row.deleted_at ?? null,
  state_revision: row.state_revision,
  state_changed_at: row.state_changed_at ?? null,
  state_changed_by: row.state_changed_by ?? null,
  past_owners: row.past_owners ?? [ownerId],
  version_authors: row.version_authors ?? [ownerId],
  transfer_to: row.transfer_to ?? null,
  transfer_by: row.transfer_by ?? null,
  transfer_at: row.transfer_at ?? null,
  seq: row.seq
});
/**
 * 读取函数 `admin_notice_page` 交回的一行通知（紧凑写法，团队页体积，ADMIN-US-248 AC#1）：列名同只读投影 `admin_notifications`；顶层值为空
 * 的列不写（详情原样），收件人就是调用者不写。{@link noticeRowOf} 按同一份约定还原。
 */
export type NoticePageRow = Omit<NoticeRow, 'user_id' | 'pr_id' | 'thread_id' | 'candidate_id'> &
  Partial<Pick<NoticeRow, 'pr_id' | 'thread_id' | 'candidate_id'>> &
  PageSequence;
/**
 * 把 {@link NoticePageRow} 还原成投影的行：收件人取调用者，省去的列按读取函数的约定补回。
 *
 * @param row - 读取函数交回的一行
 * @param userId - 调用者（读取函数只交回他本人的通知）
 * @returns 与只读投影 `admin_notifications` 同形的行，带写入顺序
 */
export const noticeRowOf = (row: NoticePageRow, userId: string): NoticeRow & PageSequence => ({
  id: row.id,
  user_id: userId,
  pr_id: row.pr_id ?? null,
  thread_id: row.thread_id ?? null,
  candidate_id: row.candidate_id ?? null,
  read: row.read,
  at: row.at,
  kind: row.kind,
  details: row.details,
  seq: row.seq
});
/** 可空的毫秒时间列转数字。 */
const optionalTime = (value: string | number | null) => (value === null ? null : asNumber(value));
/**
 * 任务行转模型；行里带「被谁接替」时一并带上（只读投影与命令路径读分支时都带，命令路径读来源链时不带）。可变状态（ADMIN-US-253）的时间列
 * 换成毫秒数。
 */
export const taskOf = (row: TaskRow | SucceededTaskRow): Task => ({
  id: row.id,
  name: row.name,
  ownerId: row.owner_id,
  base: row.base,
  head: row.head,
  originTaskId: row.origin_task_id,
  succeededFrom: row.succeeded_from,
  originBase: row.origin_base,
  ...('succeeded_by' in row ? { succeededBy: row.succeeded_by } : {}),
  archivedAt: optionalTime(row.archived_at),
  deletedAt: optionalTime(row.deleted_at),
  stateRevision: row.state_revision,
  stateChangedAt: optionalTime(row.state_changed_at),
  stateChangedBy: row.state_changed_by,
  pastOwners: row.past_owners,
  versionAuthors: row.version_authors,
  transfer: transferOf(row)
});
/** 待接收的移交（ADMIN-US-254）：三列同为空或同不为空，由表上的检查约束保证。 */
const transferOf = (row: TaskRow) =>
  row.transfer_to === null || row.transfer_by === null || row.transfer_at === null ?
    null
  : { toId: row.transfer_to, byId: row.transfer_by, at: asNumber(row.transfer_at) };
/** 候选行转模型（存储形态，含相对目标版本的变更）。 */
export const candidateOf = (row: CandidateRow): StoredCandidate => ({
  id: row.id,
  prId: row.pr_id,
  base: row.base,
  source: row.source,
  target: row.target,
  schemaVersion: row.schema_version,
  policyVersion: row.policy_version,
  ...(row.approval_base_id && { approvalBaseId: row.approval_base_id }),
  resolutions: row.resolutions,
  conflicts: row.conflicts,
  checks: row.checks,
  actorId: row.actor_id,
  at: asNumber(row.at),
  changes: row.changes,
  overrides: row.overrides
});
/** 接替比对的投影行（ADMIN-US-257 步骤三，`admin_task_comparisons`）。 */
export interface ComparisonRow {
  task_id: string;
  from_id: string;
  pr_id: string | null;
  previous_base: string;
  base: string;
  overrides: number;
  counts: TaskComparison['counts'];
  marks: TaskComparison['marks'];
  actor_id: string;
  at: string | number;
}
/** 接替比对投影读取的列。 */
export const comparisonColumns = [
  'task_id',
  'from_id',
  'pr_id',
  'previous_base',
  'base',
  'overrides',
  'counts',
  'marks',
  'actor_id',
  'at'
] as const;
/** 接替比对行转 {@link TaskComparison}。 */
export const comparisonOf = (row: ComparisonRow): TaskComparison => ({
  taskId: row.task_id,
  fromId: row.from_id,
  prId: row.pr_id,
  previousBase: row.previous_base,
  base: row.base,
  overrides: Number(row.overrides),
  counts: row.counts,
  marks: row.marks,
  actorId: row.actor_id,
  at: asNumber(row.at)
});
/** 预览摘要的五列转成判定用的 {@link PreviewStamp}。 */
export const previewOf = (row: PreviewRow): PreviewStamp => ({
  id: row.id,
  source: row.source,
  target: row.target,
  policyVersion: row.policy_version,
  schemaVersion: row.schema_version
});
/** 审核行转模型；撤销他人阻塞意见的记录才带 `dismissedReviewerId`。 */
export const reviewOf = (row: ReviewRow): Review => {
  const review: Review = {
    id: row.id,
    source: row.source,
    prId: row.pr_id,
    reviewerId: row.reviewer_id,
    candidateId: row.candidate_id,
    stageId: row.stage_id,
    decision: row.decision,
    generation: row.generation,
    revision: row.revision,
    reason: row.reason,
    at: asNumber(row.at)
  };
  if (row.dismissed_reviewer_id !== null) review.dismissedReviewerId = row.dismissed_reviewer_id;
  return review;
};
/** 评论行转模型。 */
export const commentOf = (row: CommentRow): Comment => ({
  id: row.id,
  authorId: row.author_id,
  body: row.body,
  deleted: row.deleted,
  revision: row.revision,
  at: asNumber(row.at)
});
/** 线程行连同它的评论（按写入顺序）转模型。 */
export const threadOf = (row: ThreadRow, comments: Comment[]): Thread => ({
  id: row.id,
  prId: row.pr_id,
  candidateId: row.candidate_id,
  recordId: row.record_id,
  field: row.field,
  required: row.required,
  resolved: row.resolved,
  resolvedCandidateId: row.resolved_candidate_id,
  revision: row.revision,
  comments
});
/** 通知行转模型。 */
export const noticeOf = (row: NoticeRow): Notice =>
  // 类别决定有没有变更请求（迁移里的检查约束保证变更请求类的 pr_id 非空）：行是类别与变更请求的联合，这里是唯一一处按类别收窄
  ({
    id: row.id,
    userId: row.user_id,
    prId: row.pr_id,
    threadId: row.thread_id,
    candidateId: row.candidate_id,
    read: row.read,
    at: asNumber(row.at),
    kind: row.kind,
    details: row.details
  }) as Notice;
/** 邀请行转管理者可见的邀请视图（不含令牌摘要）。 */
export const invitationOf = (row: InvitationRow): InvitationSummary => ({
  id: row.id,
  email: row.email,
  permissions: row.permissions,
  inviterId: row.inviter_id,
  version: row.version,
  expiresAt: asNumber(row.expires_at),
  state: row.state,
  acceptedBy: row.accepted_by
});
