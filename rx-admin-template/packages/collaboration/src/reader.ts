import {
  teamPullPageLimit,
  type TeamCandidate,
  type TeamPull,
  type TeamPullPageQuery,
  type TeamReview
} from '@aiao/rx-plugin-team';
import { type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { lineageBlockers, lineageLimit, stageProgress } from './approval.js';
import {
  candidateContent,
  candidateSummary,
  changesOf,
  commitContent,
  commitSummaryOf,
  historyPage,
  lineageOf,
  pageLimit,
  pathOf,
  versionDiff,
  type ChangeRow,
  type CommitRow,
  type ContentSource,
  type HistoryBranchRange,
  type LinkRow,
  type SharedBranch,
  type VersionDiff,
  type VersionPair
} from './derive.js';
import {
  auditPageSize,
  auditSummarySize,
  CollaborationError,
  demand,
  prPageSize,
  type Audit,
  type AuditPage,
  type AuditQuery,
  type Candidate,
  type CandidateSummary,
  type CommitContent,
  type CommitExchangePage,
  type CommitPage,
  type CommitSummary,
  type DataRow,
  type Governance,
  type InvitationPreview,
  type InvitationSummary,
  type Member,
  type Notice,
  type OwnedWork,
  type Permission,
  type Policy,
  type PreviewStamp,
  type PrPage,
  type PullRequest,
  type PullRequestDetail,
  type QuotaOverride,
  type Records,
  type SchemaManifest,
  type SharedRecords,
  type StoredCandidate,
  type Task,
  type WorkspaceUsage
} from './model.js';
import {
  candidateRowOf,
  platformFailure,
  policyOf,
  pullRowOf,
  reviewRowOf,
  stampOf,
  statusOf,
  taskIdOf,
  type PlatformReads,
  type PullMetaRow,
  type ReviewMetaRow
} from './platform-reads.js';
import { readPageSize, type Filter, type ReadSource } from './read-source.js';
import { sortRecords } from './records.js';
import {
  candidateMetaColumns,
  candidateOf,
  commentOf,
  comparisonColumns,
  comparisonOf,
  invitationOf,
  noticeOf,
  noticeRowOf,
  prOf,
  reviewOf,
  taskOf,
  taskRowOf,
  threadOf,
  type CandidateMetaRow,
  type CommentRow,
  type ComparisonRow,
  type InvitationRow,
  type NoticePageRow,
  type PrRow,
  type ReviewRow,
  type SucceededTaskRow,
  type TaskPageRow,
  type ThreadRow
} from './rows.js';
import { parseSchemaManifest } from './schema.js';
import { isTransferNotice } from './transfer.js';

/** 一个可访问的团队与应用；`name` 是展示名。 */
export type WorkspaceEntry = { teamId: string; appId: string; name: string };
/**
 * 团队页的取数窗口：最近多少个 PR、本人最近多少个任务与多少条通知，以及无论窗口如何都要带上的任务（例如当前草稿的任务）
 * 与 PR（例如通知指向的较早 PR）。
 */
export interface TeamWindow {
  prs: number;
  tasks: number;
  notices: number;
  taskIds: readonly string[];
  /** 窗口之外也要带上的 PR：不在窗口里的按标识补读、按写入顺序并入，读不到（已删除或无权访问）的不出现在结果里。 */
  prIds: readonly string[];
}
/** 团队页的元数据：成员、策略、引用与 PR 列表元数据、管理者可见的邀请与审计总数。 */
export interface TeamPage {
  teamId: string;
  appId: string;
  name: string;
  revision: number;
  schemaVersion: number;
  head: string;
  /** 共享分支的根（初始化写下的 `baseline` 提交）。 */
  root: string;
  policy: Policy;
  members: Member[];
  invitations: InvitationSummary[];
  tasks: Task[];
  prs: PullRequest[];
  /**
   * 列表里审核中变更请求的当前预览的五列摘要，以预览标识为键（ADMIN-US-262「预览待刷新」）：列表据此判断哪条预览待刷新，
   * 不读变更内容。
   */
  previews: Record<string, PreviewStamp>;
  earlier: { prs: boolean; tasks: boolean };
  notices: NoticeWindow;
  auditCount: number;
  /** 工作台的用量（ADMIN-US-248） */
  usage: WorkspaceUsage;
  /** 工作区行上的配额覆盖值（ADMIN-US-248） */
  quota: QuotaOverride;
}
/**
 * 一条已登记分支的概览（ADMIN-US-253 分支页的一行）：领先、落后与推送时间由只读读取函数 `admin_branch_overview` 现算（只读 Admin 的分支登记与
 * 平台的公开读取），两个计数各自最多数到 101（超过 100 时界面显示「100+」），成本与分支和主干的历史长度无关；名下最近的变更请求取自平台命令入口。
 */
export interface BranchOverview {
  /** 领先：云端分支头沿第一父链回到分支起点经过的版本数（不含起点），最多 101 */
  readonly ahead: number;
  /** 落后：云端主干头沿第一父链回到分支起点经过的版本数（不含起点），最多 101 */
  readonly behind: number;
  /**
   * 最近推送：云端分支头版本的时间（ISO 8601，UTC、毫秒；版本在作者设备上存成时写下的时间）。分支头等于起点（从未推送过版本）时为 null
   */
  readonly pushedAt: string | null;
  /** 名下最近一条变更请求（按创建顺序）；没有时为 null */
  readonly request: Pick<PullRequest, 'id' | 'title' | 'status'> | null;
}
/** 主干版本的来源（ADMIN-US-258）：它依据的合并预览、变更请求与变更请求的分支。 */
export interface VersionOrigin {
  readonly candidateId: string;
  readonly prId: string;
  /** 变更请求标题 */
  readonly title: string;
  /** 来源分支的标识 */
  readonly taskId: string;
  /** 来源分支的名称；读不到分支时为 null */
  readonly branch: string | null;
}
/** 某成员名下进行中的工作（{@link CollaborationReader.ownedWork}）：类型定义在 `model.ts`，服务端的退出命令同一个口径。 */
export type { OwnedWork } from './model.js';
/** 本人通知的一个窗口：最近的若干条（时间正序）、窗口之外是否还有更早的，以及未读总数。 */
export interface NoticeWindow {
  notices: Notice[];
  earlier: boolean;
  unread: number;
}
/** 工作区行：共享头、修订号、审计总数、用量与配额（规则与数据模式版本读平台的 GET workbench，根版本读 `rx_team_commit_root`）。 */
interface WorkspaceRow {
  team_id: string;
  app_id: string;
  name: string;
  head: string;
  revision: string | number;
  audit_count: string | number;
  /** 用量与配额覆盖值（ADMIN-US-248，迁移 202612070248）；bigint，驱动读成字符串 */
  mainline_versions: string | number;
  storage_bytes: string | number;
  quota_versions: string | number | null;
  quota_storage: string | number | null;
}
interface MemberRow {
  user_id: string;
  email: string;
  permissions: Permission[];
  generation: number;
}
/** 平台读取函数 `rx_team_records` 的一页：同一条语句读出的主干头与（可只取部分的）主干记录。 */
interface SharedRows {
  head: string | null;
  records: { entityId: string; entity: string; namespace: string; fields: DataRow['fields'] }[];
  more: boolean;
}
/** 平台版本历史读取函数交回的提交元数据（`rx_team_commits`、`rx_team_commit_history`、`rx_team_commit_lineage`）。 */
interface CommitMetaRow {
  commitId: string;
  parentIds: string[];
  kind: CommitRow['kind'];
  message: string;
  authorId: string | null;
  createdAt: string;
  candidateId: string | null;
}
/** 平台读取函数 `rx_team_commit_changes` 的一个单元（交换记录的单元另带所属提交）。 */
interface CommitChangeRow {
  commitId: string;
  unitId: string;
  transactionId: string | null;
  namespace: string;
  entity: string;
  entityId: string;
  operation: ChangeRow['operation'];
  patch: ChangeRow['patch'];
  inversePatch: ChangeRow['inverse_patch'];
  origin: ChangeRow['origin'];
}
/** 平台元数据换成提交元数据行。 */
const commitRowOf = (meta: CommitMetaRow): CommitRow => ({
  id: meta.commitId,
  parent_ids: meta.parentIds,
  kind: meta.kind,
  author_id: meta.authorId,
  message: meta.message,
  created_at: meta.createdAt,
  candidate_id: meta.candidateId
});
/** 平台元数据换成走图的一行。 */
const linkRowOf = (meta: CommitMetaRow): LinkRow => ({
  id: meta.commitId,
  parent_id: meta.parentIds[0] ?? null,
  kind: meta.kind,
  candidate_id: meta.candidateId
});
/** 平台的变更单元换成单元行（序号只用来保持顺序：平台已按提交与写入顺序排好）。 */
const changeRowOf = (unit: CommitChangeRow, sequence: number): ChangeRow => ({
  commit_id: unit.commitId,
  sequence,
  unit_id: unit.unitId,
  transaction_id: unit.transactionId,
  namespace: unit.namespace,
  entity: unit.entity,
  entity_id: unit.entityId,
  operation: unit.operation,
  patch: unit.patch,
  inverse_patch: unit.inversePatch,
  origin: unit.origin
});
/** 平台版本历史读取函数一次至多读多少个提交（`rx_team_commits`、`rx_team_commit_changes` 与 `rx_team_commit_change_counts`）。 */
const commitsPerCall = 100;
/** 平台读取函数 `rx_team_records` 一页至多多少条（也是按实体 ID 读时一次至多带多少个）。 */
const recordsPerCall = 1000;
/** 按给定的批大小分批；没有元素时没有批次。 */
const chunksOf = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
/** 同时发给平台命令入口的读取至多几个（按标识逐个读 PR、候选与来源分支名下的变更请求时分批并行）。 */
const platformConcurrency = 8;
/** 平台版本历史的合并版本按页扫描找来源变更请求时至多扫几页，扫不到的再按标识逐个读。 */
const mergedScanPages = 3;
/** 分批并行：每批至多 {@link platformConcurrency} 个同时进行，结果按输入顺序。 */
async function inBatches<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const found: R[] = [];
  for (const batch of chunksOf(items, platformConcurrency)) found.push(...(await Promise.all(batch.map(work))));
  return found;
}
/** 变更请求的先后键：平台的创建时间（毫秒精度的 ISO 8601，可直接比较）与标识。平台的 PR 没有序号，按创建先后排列用它。 */
type CreatedKey = readonly [createdAt: string, id: string];
const createdKey = (pull: Pick<TeamPull, 'createdAt' | 'pullId'>): CreatedKey => [pull.createdAt, pull.pullId];
const byCreated = (a: CreatedKey, b: CreatedKey) =>
  a[0] < b[0] ? -1
  : a[0] > b[0] ? 1
  : a[1] < b[1] ? -1
  : a[1] > b[1] ? 1
  : 0;
const byCreatedPull = (a: TeamPull, b: TeamPull) => byCreated(createdKey(a), createdKey(b));
/**
 * 下发接口要读的分支：共享分支，或某个任务分支。每页最多 {@link exchangePageSize}.maximum 个提交。
 */
export type ExchangeBranch = { branch: 'shared' } | { taskId: string };
/** 下发接口的每页提交数：不传时取 `default`，超过 `maximum` 的请求被拒绝。 */
export const exchangePageSize = { default: 100, maximum: 100 } as const;

const workspaceColumns = [
  'team_id',
  'app_id',
  'name',
  'head',
  'revision',
  'audit_count',
  'mainline_versions',
  'storage_bytes',
  'quota_versions',
  'quota_storage'
];
/**
 * 分支投影读的列：接替自、原起点与现算的被谁接替（ADMIN-US-256）随登记行一起读；名称、所有者与可变状态（归档、删除、状态修订号与最后一次
 * 变化，ADMIN-US-253）取自状态行。
 */
const taskColumns = [
  'id',
  'name',
  'owner_id',
  'base',
  'origin_task_id',
  'head',
  'seq',
  'succeeded_from',
  'origin_base',
  'succeeded_by',
  'archived_at',
  'deleted_at',
  'state_revision',
  'state_changed_at',
  'state_changed_by',
  'past_owners',
  'version_authors',
  'transfer_to',
  'transfer_by',
  'transfer_at'
];
const threadColumns = [
  'id',
  'pr_id',
  'candidate_id',
  'record_id',
  'field',
  'required',
  'resolved',
  'resolved_candidate_id',
  'revision',
  'seq'
];
const commentColumns = ['id', 'thread_id', 'author_id', 'body', 'deleted', 'revision', 'at', 'seq'];
const invitationColumns = [
  'id',
  'email',
  'permissions',
  'inviter_id',
  'version',
  'expires_at',
  'state',
  'accepted_by',
  'seq'
];
/** 按标识读取时每次带多少个标识：PostgREST 的筛选写在 URL 里，过长会被网关拒绝。 */
const idsPerRequest = 50;
/** 把标识按 {@link idsPerRequest} 个一批分好；没有标识时没有批次。 */
const batchesOf = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / idsPerRequest) }, (_, index) =>
    ids.slice(index * idsPerRequest, (index + 1) * idsPerRequest)
  );
/**
 * 审计事件的只读投影：热表 `admin_audit` 与归档表合在一起（ADMIN-US-217 AC#6），按策略归档之后照常读得到归档的事件；不含升级前写下的
 * 订阅与标记通知已读（迁移 `202612060259_audit_log.sql`，ADMIN-US-259）。游标（事件 ID → 写入顺序）按它查，每张表一次主键查找。
 */
const auditView = 'admin_audit_events';
/**
 * 审计分页的读取函数（迁移 `202612060259_audit_log.sql`）：热表与归档表各自带上限地按写入顺序倒序取，再合并取前若干条，读的行数只与页大小
 * （按动作筛选时还有所选动作数）有关。投影是 security_barrier 视图，经它分页时排序与上限推不进两张表，每页都要读出游标之前的全部事件
 * （ADMIN-US-217 AC#6 部署预演发现）。
 */
const auditPageFunction = 'admin_audit_page';
/**
 * 团队页两个窗口的读取函数（迁移 `202612090248_team_page_windows.sql`，ADMIN-US-248 AC#1）：本人的分支与本人的通知（最近的变更请求自阶段 E2 起
 * 读平台命令入口的 `GET pull-page`，不再经读取函数）。投影是 security_barrier 视图，经它取「按 seq 倒序的前若干条」时排序与上限推不进去，
 * 读取耗时随已合并的分支与变更请求数增长；读取函数先判定一次成员资格再走索引，每页的成本只与页大小有关。交回的行是紧凑写法
 * （`rows.ts` 的 {@link taskRowOf} 等按约定还原）。
 */
const windowFunctions = { tasks: 'admin_task_page', notices: 'admin_notice_page' } as const;
/** 按动作筛选时一次至多带几个动作名（与读取函数的上限相同）。 */
const auditActionLimit = 32;
/** 动作名的格式（与命令入口的标识规则相同）。 */
const auditActionPattern = /^[a-zA-Z0-9_-]{1,128}$/;
/** 操作者标识的格式：成员标识，或部署身份 `deploy:` 加运行标识（ADMIN-US-248）。 */
const auditActorPattern = /^[a-zA-Z0-9_:.-]{1,128}$/;
const reservedKeys = ['__proto__', 'constructor', 'prototype'];
/** 读取函数返回的一条审计事件（按写入顺序倒序）。 */
interface AuditRow {
  id: string;
  seq: number;
  details: Audit;
}
/**
 * 一次审计读取：游标之前（写入顺序，不含）最新的 `limit` 条，可按 PR 或线程筛选，或按动作与操作者筛选（ADMIN-US-259；两组不同用）。
 */
interface AuditSlice {
  before: number | null;
  limit: number;
  prId: string | null;
  threadId: string | null;
  actions: readonly string[] | null;
  actorId: string | null;
}
/**
 * 审计查询里的动作与操作者筛选（ADMIN-US-259）：动作 1～{@link auditActionLimit} 个、格式同命令标识，操作者格式见 {@link auditActorPattern}；
 * 不能与按变更请求、讨论的筛选同用（读取函数同样拒绝）。不合法即 `invalid`，不发请求。
 */
function auditFilterOf(query: AuditQuery): Pick<AuditSlice, 'actions' | 'actorId'> {
  const { actions, actorId } = query;
  const filtered = actions !== undefined || actorId !== undefined;
  demand(!filtered || (query.prId === undefined && query.threadId === undefined), 'invalid', '请求字段不合法');
  demand(
    actions === undefined ||
      (actions.length >= 1 &&
        actions.length <= auditActionLimit &&
        actions.every(action => auditActionPattern.test(action) && !reservedKeys.includes(action))),
    'invalid',
    '请求字段不合法'
  );
  demand(actorId === undefined || auditActorPattern.test(actorId), 'invalid', '请求字段不合法');
  return { actions: actions ?? null, actorId: actorId ?? null };
}
type Sequenced = { seq: string | number };
/**
 * 拦截项推导时读的 PR（ADMIN-US-262 AC#13、AC#14）：同一条分支与来源链上各条分支上的 PR；先后按平台的创建时间（`createdAt`，见
 * {@link byCreated}）。
 */
type BranchPrRow = Pick<PullRequest, 'id' | 'title' | 'status'> & { task_id: string; createdAt: string };
/** Admin 附表投影 `admin_review_meta` 读的列。 */
const reviewMetaColumns = ['pr_id', 'seq', 'id', 'source', 'revision', 'stage_id'];
/**
 * 来源链上的一条分支（读的列，ADMIN-US-262 AC#14）：标识、名称与它另存所依据的分支，以及被它接替的分支（ADMIN-US-256，与 `approval.ts`
 * 的 `originOf()` 同一口径）。
 */
type LineageRow = {
  id: string;
  name: string;
  origin_task_id: string | null;
  succeeded_from: string | null;
  owner_id: string;
  past_owners: string[];
  version_authors: string[];
};
const lineageColumns = ['id', 'name', 'origin_task_id', 'succeeded_from', 'owner_id', 'past_owners', 'version_authors'];
/** 来源链上的上一条：另存所依据的分支，或被它接替的分支。 */
const lineageOrigin = (row: LineageRow): string | null => row.origin_task_id ?? row.succeeded_from;
const bySeq = (a: Sequenced, b: Sequenced) => Number(a.seq) - Number(b.seq);
/**
 * 平台的审核记录配上 Admin 附表里同一个接受顺序的行（审核标识、审核时的来源头、Admin 的审核修订号与阶段），按接受顺序；每条审核都有附表的行，
 * 没有即数据不一致。
 *
 * @param prId - 审核所属的变更请求
 * @param reviews - 平台的审核记录
 * @param metas - 这个变更请求在 Admin 附表里的审核行
 * @returns 审核行（带接受顺序）
 */
function reviewRowsOf(
  prId: string,
  reviews: readonly TeamReview[],
  metas: readonly ReviewMetaRow[]
): (ReviewRow & Sequenced)[] {
  const bySequence = new Map(metas.map(meta => [Number(meta.seq), meta]));
  return reviews.map(review => {
    const meta = bySequence.get(review.seq);
    demand(meta, 'unavailable', '审核缺少 Admin 的附表行', { prId, seq: review.seq });
    return { ...reviewRowOf(review, prId, meta), seq: review.seq };
  });
}
/**
 * 按分支推导的拦截项（ADMIN-US-262 AC#13、AC#14，契约 C12）：这一条与这条分支、来源链上其余各条的审核记录按写入顺序（seq）合在一起、讨论按
 * 创建顺序，按 `approval.ts` 的 `lineageBlockers()` 判定——撤回或关闭的那几条上、另存所依据的分支上仍生效的同样拦着；另列出拦截项所在的其他
 * PR（标识、标题、状态与所在的分支），按创建顺序。
 *
 * @param members - 成员，以成员标识为键
 * @param pr - 这一条
 * @param lineage - 这条分支与它的来源链，从近到远
 * @param others - 这些分支上的其余 PR
 * @param reviews - 这一条与其余要判定的各条的审核记录
 * @param threads - 这一条的讨论与其余要判定的各条上未解决的必须处理讨论
 * @returns 治理状态里按分支推导的部分
 */
function branchGovernance(
  members: Readonly<Record<string, Member>>,
  pr: PullRequest,
  lineage: readonly LineageRow[],
  others: readonly BranchPrRow[],
  reviews: readonly (ReviewRow & Sequenced)[],
  threads: readonly (ThreadRow & Sequenced)[]
): Omit<Governance, 'stages' | 'branch'> {
  const branches = lineage.map(task => {
    const rows = others.filter(row => row.task_id === task.id);
    return task.id === pr.taskId ? [pr, ...rows] : rows;
  });
  const found = lineageBlockers(
    members,
    branches,
    [...reviews].sort(bySeq).map(reviewOf),
    [...threads]
      .sort(bySeq)
      .map(row => ({ id: row.id, prId: row.pr_id, required: row.required, resolved: row.resolved }))
  );
  const where = new Set([...found.reviews, ...found.threads].map(item => item.prId));
  const requests = lineage
    .flatMap(task => others.filter(row => row.task_id === task.id && where.has(row.id)).map(row => ({ row, task })))
    .sort((a, b) => byCreated([a.row.createdAt, a.row.id], [b.row.createdAt, b.row.id]))
    .map(({ row, task }) => ({ id: row.id, title: row.title, status: row.status, taskId: task.id, branch: task.name }));
  return {
    prId: pr.id,
    blockers: found.reviews,
    threads: found.threads.map(({ id, prId }) => ({ id, prId })),
    requests
  };
}

/** 按页读版本链（平台的 `rx_team_commit_history`）时每页的版本数：读取函数允许的上限。 */
export const pathPageSize = 100;

/**
 * 协作数据的只读访问：浏览器经 Supabase 的只读投影读取团队页、通知、审计与数据模式，变更请求、候选、审核、收件箱、回执与提交下发读平台
 * （命令入口的 GET 与平台的下载函数，ADMIN-US-290 阶段 E2，D-49）再与 Admin 附表的只读投影按标识拼起来；提交与候选的内容由提交图在客户端
 * 推导（与服务端同一份 `derive.ts`）。全部不加锁、不写库，可见范围由投影的成员资格条件与平台的成员校验裁决：
 * 工作区行读不到（不是成员、被撤权或工作区不存在）即按无权访问处理。
 * 多条查询组成的读取按「先读工作区行、再读其余部分」的顺序发出，其余部分都不早于工作区行里的修订号。
 */
export class CollaborationReader {
  /** 已合并的平台 PR（按工作台与标识缓存）：合并之后标题与来源都不再变，版本来源与历史页反复要用。 */
  private readonly mergedCache = new Map<string, TeamPull>();
  /** 工作台的根版本（按团队与应用缓存）：初始化时写下、此后不变，团队页每次刷新不必再读。 */
  private readonly rootCache = new Map<string, string>();

  /**
   * @param source 返回当前的读取来源；浏览器里随认证客户端建立，测试里直连数据库。
   * @param platform 返回平台的读取入口（命令入口的 GET 与提交下发）；浏览器里用 {@link browserPlatformReads}，测试里是替身或进程内的命令入口。
   */
  constructor(
    private readonly source: () => ReadSource,
    private readonly platform: () => PlatformReads
  ) {}

  /**
   * 当前账号可访问的团队与应用，按团队、应用排序。工作区投影没有写入顺序列，按偏移每页 {@link readPageSize} 行翻页，
   * 不足一页即读完；行数以账号所在的团队计。
   */
  async workspaces(): Promise<WorkspaceEntry[]> {
    const found: WorkspaceRow[] = [];
    for (;;) {
      const page = await this.source().rows<WorkspaceRow>('admin_workspaces', {
        columns: ['team_id', 'app_id', 'name'],
        where: {},
        order: [
          ['team_id', 'asc'],
          ['app_id', 'asc']
        ],
        offset: found.length,
        limit: readPageSize
      });
      found.push(...page);
      if (page.length < readPageSize)
        return found.map(row => ({ teamId: row.team_id, appId: row.app_id, name: row.name }));
    }
  }
  /**
   * 某成员名下进行中的分支数与进行中的变更请求数（ADMIN-US-241 移除成员的确认框，C09 的口径）。不用团队页窗口内的列表：
   * 窗口之外的会漏，所以现读——分支按 `owner_id`（状态行里的当前所有者，ADMIN-US-253）翻页读完只读投影 `admin_tasks` 的标识、「被谁接替」
   * 与归档、删除时间，去掉已被接替的（ADMIN-US-256，同已合并是终态）与已归档、已删除的（ADMIN-US-253），再按分支向平台读它名下的变更请求
   * （`GET pull-page` 按来源引用筛，ADMIN-US-290 阶段 E2）：去掉其中已有已合并变更请求的分支；变更请求数是这些分支（含已归档的）名下未送审与
   * 审核中的变更请求，按来源分支的当前所有者计、不按作者（ADMIN-US-254，C09）。与服务端的计数（`pg-workspace.ts` 的 `ownedWork()`）同一口径。
   *
   * @param workspace - 工作台
   * @param userId - 成员的用户标识
   * @returns 进行中的分支数与变更请求数
   */
  async ownedWork(workspace: WorkspaceEntry, userId: string): Promise<OwnedWork> {
    const scope = this.scope(workspace);
    const owned = await this.all<
      Sequenced & Pick<SucceededTaskRow, 'id' | 'succeeded_by' | 'archived_at' | 'deleted_at'>
    >('admin_tasks', { ...scope, owner_id: { eq: userId } }, [
      'id',
      'seq',
      'succeeded_by',
      'archived_at',
      'deleted_at'
    ]);
    const live = owned.filter(task => task.succeeded_by === null && task.deleted_at === null);
    const merged = new Set<string>();
    let requests = 0;
    for (const { id, pulls } of await this.branchPulls(
      workspace,
      live.map(task => task.id)
    )) {
      for (const pull of pulls) {
        if (pull.state === 'merged') merged.add(id);
        if (pull.state === 'open') requests++;
      }
    }
    const branches = live.filter(task => task.archived_at === null && !merged.has(task.id)).length;
    return { branches, requests };
  }
  /**
   * 离开的成员名下遗留的工作（ADMIN-US-254 AC#16，管理员在 `member-left` 通知上逐条处置）：与 {@link CollaborationReader.ownedWork} 同一口径，
   * 只是读出行——进行中的分支（未删除、未归档、未合并、未被接替）与这些分支（含已归档的）名下未送审、审核中的变更请求。
   *
   * @param workspace - 工作台
   * @param userId - 离开者的用户标识
   * @returns 进行中的分支与进行中的变更请求，按登记先后
   */
  async leftover(workspace: WorkspaceEntry, userId: string): Promise<{ tasks: Task[]; prs: PullRequest[] }> {
    const scope = this.scope(workspace);
    const owned = (
      await this.all<SucceededTaskRow & Sequenced>('admin_tasks', { ...scope, owner_id: { eq: userId } }, taskColumns)
    ).filter(task => task.succeeded_by === null && task.deleted_at === null);
    const pulls = (
      await this.branchPulls(
        workspace,
        owned.map(task => task.id)
      )
    ).flatMap(({ pulls }) => pulls);
    const merged = new Set(pulls.filter(pull => pull.state === 'merged').map(pull => taskIdOf(pull.sourceRef)));
    const open = pulls.filter(pull => pull.state === 'open').sort(byCreatedPull);
    return {
      tasks: owned.filter(task => task.archived_at === null && !merged.has(task.id)).map(taskOf),
      prs: (await this.prRowsOf(workspace, open)).map(prOf)
    };
  }
  /**
   * 进行中的变更请求数（ADMIN-US-243 保存主干保护前的确认框）：未送审与审核中的变更请求，改档会让它们的合并预览与已有批准过期。
   * 读平台命令入口里打开着的变更请求并数一遍（`GET pull-page` 按状态筛、翻页读完），不用团队页窗口内的列表：窗口之外的会漏。
   *
   * @param workspace - 工作台
   * @returns 进行中的变更请求数
   */
  async openRequests(workspace: WorkspaceEntry): Promise<number> {
    return (await this.pullsOf(workspace, { state: 'open' })).length;
  }
  /**
   * 团队页：工作区行之后，工作台的规则与数据模式版本（平台命令入口的 `GET workbench`）、根版本（`rx_team_commit_root`，按工作台缓存）、
   * 成员、邀请（只有管理者读得到）、最近的 PR、本人最近的任务与通知并行读取（PR 窗口经平台命令入口的 `GET pull-page`，
   * 分支与通知窗口经读取函数 {@link windowFunctions}），再按标识补读 `window.prIds` 里不在窗口内的 PR（平台的 `GET pulls/:id`），把 PR 与
   * Admin 附表的订阅者按标识拼起来（`admin_pull_meta`），最后补读这些 PR 的来源任务与 `window.taskIds` 里不在窗口内的任务，同时按标识补读
   * 其中审核中变更请求当前预览的摘要（ADMIN-US-262「预览待刷新」：标识、分支版本、主干版本、策略修订与数据模式版本，{@link stampOf}，按变更请求读平台的
   * `GET pulls/:id/candidates/:cid`，只取候选、不取改动）。
   * PR 按平台的更新时间取最近的 `window.prs` 个，返回时按创建先后排列；体积只与窗口大小、成员数与要带上的标识数有关，与讨论、审核、通知与提交的
   * 总条数无关；读取耗时同样与已合并的分支与变更请求数无关。
   */
  async team(workspace: WorkspaceEntry, userId: string, window: TeamWindow): Promise<TeamPage> {
    const row = await this.workspaceRow(workspace);
    const scope = this.scope(workspace);
    const args = { p_team_id: workspace.teamId, p_app_id: workspace.appId };
    const [governance, root, members, invitations, recent, mine, notices] = await Promise.all([
      this.governance(workspace),
      this.root(workspace),
      this.all<MemberRow & Sequenced>('admin_members', scope, ['user_id', 'email', 'permissions', 'generation', 'seq']),
      this.all<InvitationRow & Sequenced>('admin_invitations', scope, invitationColumns),
      this.pullWindow(workspace, window.prs),
      this.functionWindow<TaskPageRow>(windowFunctions.tasks, { ...args, p_owner_id: userId }, window.tasks),
      this.notices(workspace, userId, window.notices)
    ]);
    const listed = new Set(recent.pulls.map(pull => pull.pullId));
    const pinned = await this.pullsById(
      workspace,
      [...new Set(window.prIds)].filter(id => !listed.has(id))
    );
    const pulls = [...recent.pulls, ...pinned].sort(byCreatedPull);
    const prRows = await this.prRowsOf(workspace, pulls);
    const owned = mine.rows.map(task => taskRowOf(task, userId));
    const known = new Set(owned.map(task => task.id));
    // 移交通知（ADMIN-US-254）指向的分支一并读进团队页：通知行按它此刻的待接收移交写明待答复、已撤回或已失效
    const noticed = notices.notices.flatMap(notice => (isTransferNotice(notice) ? [notice.details.taskId] : []));
    const wanted = [...new Set([...prRows.map(pr => pr.task_id), ...window.taskIds, ...noticed])].filter(
      id => !known.has(id)
    );
    const reviewing = prRows.filter(pr => pr.status === 'review' && pr.candidate_id !== null);
    const [others, stamps] = await Promise.all([
      this.byIds<SucceededTaskRow & Sequenced>('admin_tasks', scope, taskColumns, wanted),
      inBatches(reviewing, pr => this.currentCandidate(workspace, pr.id))
    ]);
    const tasks = [...owned, ...others].sort((a, b) => Number(a.seq) - Number(b.seq));
    return {
      teamId: row.team_id,
      appId: row.app_id,
      name: row.name,
      revision: Number(row.revision),
      schemaVersion: governance.schemaVersion,
      head: row.head,
      root,
      policy: governance.policy,
      members: members.map(member => ({
        id: member.user_id,
        email: member.email,
        permissions: member.permissions,
        generation: member.generation,
        active: true
      })),
      invitations: invitations.map(invitationOf),
      tasks: tasks.map(taskOf),
      prs: prRows.map(prOf),
      previews: Object.fromEntries(stamps.map(candidate => [candidate.candidateId, stampOf(candidate)])),
      earlier: { prs: recent.earlier, tasks: mine.earlier },
      notices,
      auditCount: Number(row.audit_count),
      usage: { versions: Number(row.mainline_versions), storage: Number(row.storage_bytes) },
      quota: {
        versions: row.quota_versions === null ? null : Number(row.quota_versions),
        storage: row.quota_storage === null ? null : Number(row.quota_storage)
      }
    };
  }
  /** 工作区行里的修订号、审计总数与共享头：失效通知只改动了通知、审计或讨论时，团队页只需重读这一行。 */
  async version(workspace: WorkspaceEntry): Promise<{ revision: number; auditCount: number; head: string }> {
    const row = await this.workspaceRow(workspace);
    return { revision: Number(row.revision), auditCount: Number(row.audit_count), head: row.head };
  }
  /**
   * 一个 PR 的详情：候选（不含变更）、审核记录与讨论（含评论），各自按写入顺序全部读取——审核记录读平台命令入口（`GET pulls/:id` 带全部审核），审核标识与
   * Admin 的审核修订号、阶段读 Admin 附表的只读投影 `admin_review_meta`，按接受顺序拼起来（ADMIN-US-290 阶段 E2）；候选的标识、冲突选择、冲突、检查与覆盖标注读
   * `admin_candidate_meta`，在平台的列读平台（当前候选取自读这个 PR 的回答，旧候选各读一次 `GET pulls/:id/candidates/:cid`）；当前候选的阶段进度按 `approval.ts` 的规则，用团队页的
   * 成员与策略推导。拦着合并的阻塞意见与必须处理讨论按分支推导（ADMIN-US-262 AC#13、AC#14）：同时读这条分支与它名下的 PR；它是另存出来的时
   * 沿来源链逐条读来源分支与它们名下的 PR，最多读到深度上限，超过时不再往前读、`governance.lineageTooLong` 写明来源链过长
   * （RV-01a239c809df74599b501219fa5b274d）；其余要判定的几条另读它们的审核记录与未解决的必须处理讨论（{@link branchGovernance}）。
   */
  async prDetail(
    workspace: WorkspaceEntry,
    pr: PullRequest,
    team: { members: readonly Member[]; policy: Policy }
  ): Promise<PullRequestDetail> {
    const scope = { ...this.scope(workspace), pr_id: { eq: pr.id } };
    const [view, candidates, reviewMetas, threads, comments, branch, own, comparisons] = await Promise.all([
      this.fromPlatform(platform => platform.pulls.read(this.partition(workspace), pr.id)),
      this.all<CandidateMetaRow & Sequenced>('admin_candidate_meta', scope, [...candidateMetaColumns, 'seq']),
      this.all<ReviewMetaRow & Sequenced>('admin_review_meta', scope, reviewMetaColumns),
      this.all<ThreadRow & Sequenced>('admin_threads', scope, threadColumns),
      this.all<CommentRow & Sequenced>('admin_comments', scope, commentColumns),
      this.branchPrs(workspace, [pr.taskId]),
      this.branchRow(workspace, pr.taskId),
      this.all<ComparisonRow & Sequenced>('admin_task_comparisons', scope, [...comparisonColumns, 'seq'])
    ]);
    const reviews = reviewRowsOf(pr.id, view.reviews, reviewMetas);
    const { chain, tooLong } = await this.lineage(workspace, own);
    const others = [...branch, ...(await this.originPrs(workspace, chain))].filter(row => row.id !== pr.id);
    const elsewhere = await this.elsewhere(workspace, pr.taskId, others);
    const summaries: Record<string, CandidateSummary> = {};
    const made = await inBatches(candidates, async meta =>
      candidateRowOf(
        view.candidate?.candidateId === meta.id ?
          view.candidate
        : await this.platformCandidate(workspace, pr.id, meta.id),
        meta,
        []
      )
    );
    for (const row of made) summaries[row.id] = candidateSummary(candidateOf(row));
    const list = reviews.map(reviewOf);
    const members = Object.fromEntries(team.members.map(member => [member.id, member]));
    const reviewBranch = { ownerId: own.owner_id, pastOwners: own.past_owners, versionAuthors: own.version_authors };
    const current = pr.candidateId === null ? undefined : summaries[pr.candidateId];
    return {
      prId: pr.id,
      candidates: summaries,
      reviews: list,
      threads: threads.map(thread =>
        threadOf(thread, comments.filter(comment => comment.thread_id === thread.id).map(commentOf))
      ),
      comparisons: comparisons.map(comparisonOf),
      governance: {
        ...branchGovernance(
          members,
          pr,
          chain,
          others,
          [...reviews, ...elsewhere.reviews],
          [...threads, ...elsewhere.threads]
        ),
        ...(tooLong ? { lineageTooLong: true as const } : {}),
        stages: current ? stageProgress(team.policy, members, list, pr, current, reviewBranch, summaries) : [],
        branch: reviewBranch
      }
    };
  }
  /**
   * 本人最近的 `limit` 条通知（时间正序）与未读总数：窗口经读取函数 `admin_notice_page`（{@link windowFunctions}），未读数经通知投影；
   * 两者都只返回调用者本人的。
   *
   * @param workspace - 工作台
   * @param userId - 调用者本人（读取函数交回的行不带收件人，按它补回）
   * @param limit - 窗口大小
   * @returns 通知窗口
   */
  async notices(workspace: WorkspaceEntry, userId: string, limit: number): Promise<NoticeWindow> {
    const [page, unread] = await Promise.all([
      this.functionWindow<NoticePageRow>(
        windowFunctions.notices,
        { p_team_id: workspace.teamId, p_app_id: workspace.appId },
        limit
      ),
      this.source().count('admin_notifications', { ...this.scope(workspace), read: { eq: false } })
    ]);
    return { notices: page.rows.map(row => noticeOf(noticeRowOf(row, userId))), earlier: page.earlier, unread };
  }
  /**
   * 待我审核（ADMIN-US-265）：调用者在工作台里待审核的变更请求标识，读平台命令入口的收件箱（`GET inbox`，ADMIN-US-290 阶段 E2，D-49 第 2 项），
   * 口径是契约 C07：由 Admin 常设扩展的 `reviewInbox` 钩子（D-52 第 1 项）裁决，而不是平台自己的「此刻能批准」——有审批阶段时是我持有 review、
   * 不在排除名单上、至少在一个阶段合格、最近一次结论不针对当前内容的打开着的变更请求（预览因主干前进而过期的仍在，要求修改之后来源没有新版本的不在），
   * 直接推送时是我持有 merge 的；都不含草稿与我自己发起的。按创建先后排列。这是呈现用的读模型，能不能批准仍由引擎裁决。
   *
   * @param workspace - 工作台
   * @returns 变更请求标识
   */
  async reviewInbox(workspace: WorkspaceEntry): Promise<string[]> {
    const items = await this.fromPlatform(platform => platform.pulls.inbox(this.partition(workspace)));
    return items
      .map(item => item.pull)
      .sort(byCreatedPull)
      .map(pull => pull.pullId);
  }
  /**
   * 变更请求分页（ADMIN-US-265 变更请求页的「我发起的」「全部」两组）：平台命令入口的 `GET pull-page`（ADMIN-US-290 阶段 E2，D-49 第 2 项），
   * 按作者筛（`authorId` 为空时不筛），从新到旧——按平台的更新时间，同一时刻按标识倒序；`before` 是上一页的 `nextBefore`（平台的游标，原样带回）。
   * 每页 1～{@link prPageSize}.maximum 条，一页的体积与工作台里变更请求的总数无关；订阅者按标识取 Admin 附表（`admin_pull_meta`）。
   *
   * @param workspace - 工作台
   * @param query - 作者（为空时不筛）、游标与条数
   * @returns 这一页的变更请求（新的在前）与下一页的游标（没有更早的时为 null）
   */
  async prPage(
    workspace: WorkspaceEntry,
    query: { readonly authorId: string | null; readonly before: string | null; readonly limit: number }
  ): Promise<PrPage> {
    const limit = pageLimit(query.limit, prPageSize);
    const page = await this.fromPlatform(platform =>
      platform.pulls.listPage(this.partition(workspace), {
        limit,
        ...(query.authorId !== null && { authorId: query.authorId }),
        ...(query.before !== null && { cursor: query.before })
      })
    );
    const rows = await this.prRowsOf(
      workspace,
      page.items.map(item => item.pull)
    );
    return { prs: rows.map(prOf), nextBefore: page.nextCursor };
  }
  /** 最近的一窗审计事件（{@link auditSummarySize} 条，时间正序），含已归档的事件（经 {@link auditPageFunction}）。 */
  async recentAudit(workspace: WorkspaceEntry): Promise<Audit[]> {
    const rows = await this.auditRows(workspace, {
      before: null,
      limit: auditSummarySize,
      prId: null,
      threadId: null,
      actions: null,
      actorId: null
    });
    return rows.map(row => row.details).reverse();
  }
  /**
   * 审计分页（新到旧）：`before` 是游标事件 ID，只返回比它更早（按写入顺序）的事件；`prId` / `threadId` 按写入时登记的归属筛选，
   * `actions` / `actorId` 按动作与操作者筛选（ADMIN-US-259，在服务端筛，不能与前两项同用）。还有更早的匹配事件时 `nextBefore` 是本页最旧
   * 事件的 ID。未知游标返回 `not_found`，`limit` 须是 1～100 的整数，筛选不合法即 `invalid`（见 {@link auditFilterOf}）。
   * 游标按 {@link auditView} 查、各页经 {@link auditPageFunction} 读：已归档的事件照常出现在分页里，游标落在归档的事件上也能接着往前读，
   * 每页读的行数只与页大小（与所选动作数）有关。升级前写下的订阅与标记通知已读不在结果里。
   */
  async audit(workspace: WorkspaceEntry, query: AuditQuery): Promise<AuditPage> {
    const limit = pageLimit(query.limit, auditPageSize);
    const filter = auditFilterOf(query);
    let before: number | null = null;
    if (query.before !== undefined) {
      const [cursor] = await this.source().rows<Sequenced>(auditView, {
        columns: ['seq'],
        where: { ...this.scope(workspace), id: { eq: query.before } }
      });
      demand(cursor, 'not_found', '审计事件不存在');
      before = Number(cursor.seq);
    }
    const rows = await this.auditRows(workspace, {
      before,
      limit: limit + 1,
      prId: query.prId ?? null,
      threadId: query.threadId ?? null,
      ...filter
    });
    const events = rows.slice(0, limit).map(row => row.details);
    return { events, nextBefore: rows.length > limit ? events[events.length - 1].id : null };
  }
  /**
   * 邀请预览（读取函数 `admin_invitation_preview`，ADMIN-US-245）：受邀人还不是成员，工作区投影读不到，这是第一个对非成员开放的
   * 读面。ADMIN-US-290 阶段 M 起邀请属于团队（平台的邀请表），预览按团队读，不带应用。入参是令牌摘要（SHA-256 的十六进制小写，由浏览器
   * 求出；摘要不能用来加入，加入要明文令牌）。
   * 身份不满足（邀请标识或令牌不对、登录邮箱与受邀邮箱不同或未验证）时返回 null，不区分原因；其余按
   * {@link InvitationPreview} 的状态返回，只有可加入与已是成员两种带内容。
   *
   * @param teamId - 邀请所属的团队
   * @param id - 邀请标识
   * @param tokenDigest - 令牌的 SHA-256 摘要
   * @returns 预览；身份不满足时为 null
   */
  invitationPreview(teamId: string, id: string, tokenDigest: string): Promise<InvitationPreview | null> {
    return this.source().call<InvitationPreview>('admin_invitation_preview', {
      p_team_id: teamId,
      p_invitation_id: id,
      p_token_hash: tokenDigest
    });
  }
  /**
   * 幂等回执：只读得到本人的、保留期内的回执，读不到即 `unknown`。先读 Admin 自己命令的回执（只读投影 `admin_receipts`），没有再读平台命令入口里
   * 数据 PR 命令的回执（`GET receipts/pulls/:operationId`，ADMIN-US-290 阶段 E2，D-49 第 2 项）；平台这边只在查询那一刻服务端没有回执时为 `unknown`，
   * 判定命令没有生效之前要确认请求已经结束。
   */
  async receipt(
    workspace: WorkspaceEntry,
    operationId: string
  ): Promise<{ status: 'accepted' | 'unknown'; value?: Record<string, unknown> }> {
    const [row] = await this.source().rows<{ result: Record<string, unknown> }>('admin_receipts', {
      columns: ['result'],
      where: { ...this.scope(workspace), operation_id: { eq: operationId } }
    });
    if (row) return { status: 'accepted', value: row.result };
    const value = await this.fromPlatform(platform => platform.pulls.receipt(this.partition(workspace), operationId));
    return value === null ? { status: 'unknown' } : { status: 'accepted', value: { ...value } };
  }
  /** 按版本读取登记过的数据模式清单并严格解析；未登记的版本返回 `not_found`。清单只追加、不可修改，可按版本长期缓存。 */
  async schema(workspace: WorkspaceEntry, version: number): Promise<SchemaManifest> {
    const [row] = await this.source().rows<{ manifest: unknown }>('admin_schemas', {
      columns: ['manifest'],
      where: { ...this.scope(workspace), version: { eq: version } }
    });
    demand(row, 'not_found', '数据模式不存在');
    return parseSchemaManifest(row.manifest);
  }
  /** 共享分支在 `head` 时的全部记录；服务端的共享头已不是 `head` 时按「版本已变化」拒绝。 */
  async records(workspace: WorkspaceEntry, head: string): Promise<SharedRecords> {
    return { head, records: sortRecords(await this.content(workspace, head).shared()) };
  }
  /** 一个提交的完整内容（元数据、自身的单元与推导出的整份记录）；`shared` 是当前共享头与根。未知 ID 返回 `not_found`。 */
  commit(workspace: WorkspaceEntry, shared: SharedBranch, id: string): Promise<CommitContent> {
    return commitContent(this.content(workspace, shared.head), shared, id);
  }
  /**
   * 一个合并候选的完整内容（由它的目标版本加存储的变更推导）；`shared` 是当前共享头与根。未知 ID 返回 `not_found`。Admin 形状的冲突选择、检查与存储的变更
   * 读 Admin 附表的只读投影 `admin_candidate_meta`（见迁移 `202612200290_team_storage.sql`），基准、来源、目标、版本、生成者与时间读平台的
   * `GET pulls/:id/candidates/:cid`（变更请求取自附表的 `pr_id`）。
   */
  async candidate(workspace: WorkspaceEntry, shared: SharedBranch, id: string): Promise<Candidate> {
    const [meta] = await this.source().rows<CandidateMetaRow & { changes: StoredCandidate['changes'] }>(
      'admin_candidate_meta',
      {
        columns: [...candidateMetaColumns, 'changes'],
        where: { ...this.scope(workspace), id: { eq: id } }
      }
    );
    demand(meta, 'not_found', '合并预览不存在');
    const candidate = await this.platformCandidate(workspace, meta.pr_id, id);
    return candidateContent(
      this.content(workspace, shared.head),
      shared,
      candidateOf(candidateRowOf(candidate, meta, meta.changes))
    );
  }
  /**
   * 合并预览所属的变更请求（ADMIN-US-275 AC#2）：主干上的合并版本经它的合并预览找回变更请求，只读 Admin 附表的投影 `admin_candidate_meta` 的 `pr_id` 一列
   * （候选到变更请求的对应是 Admin 自己的概念，平台没有这个公开读取，D-49 第 1 项）。
   * 不可读或不存在的合并预览返回 `not_found`。
   */
  async candidatePr(workspace: WorkspaceEntry, candidateId: string): Promise<string> {
    const [row] = await this.source().rows<{ pr_id: string }>('admin_candidate_meta', {
      columns: ['pr_id'],
      where: { ...this.scope(workspace), id: { eq: candidateId } }
    });
    demand(row, 'not_found', '合并预览不存在');
    return row.pr_id;
  }
  /**
   * 主干版本来自哪条分支（ADMIN-US-258）：按合并预览标识分批读 `admin_candidate_meta` 的变更请求，再读这些变更请求的标题与来源分支（平台命令入口：
   * 先翻几页已合并的变更请求，翻不到的按标识逐个读，合并之后不再变、读到就缓存）与分支的名称（`admin_tasks`）。压缩合并与升级前的双父合并版本都带合并
   * 预览标识，读法相同，不沿第二父去找。读不到的合并预览与变更请求不在结果里；分支读不到时名称为 null。
   *
   * @param workspace - 工作台
   * @param candidateIds - 合并预览标识（可重复）
   * @returns 合并预览标识 → 来源
   */
  async versionOrigins(
    workspace: WorkspaceEntry,
    candidateIds: readonly string[]
  ): Promise<Map<string, VersionOrigin>> {
    const scope = this.scope(workspace);
    const unique = (ids: readonly string[]) => [...new Set(ids)];
    const candidates = await this.byIds<{ id: string; pr_id: string }>(
      'admin_candidate_meta',
      scope,
      ['id', 'pr_id'],
      unique(candidateIds)
    );
    const prs = await this.mergedPulls(workspace, unique(candidates.map(row => row.pr_id)));
    const tasks = await this.byIds<{ id: string; name: string }>(
      'admin_tasks',
      scope,
      ['id', 'name'],
      unique([...prs.values()].map(pull => taskIdOf(pull.sourceRef)))
    );
    const names = new Map(tasks.map(row => [row.id, row.name]));
    const found = new Map<string, VersionOrigin>();
    for (const candidate of candidates) {
      const request = prs.get(candidate.pr_id);
      if (!request) continue;
      const taskId = taskIdOf(request.sourceRef);
      found.set(candidate.id, {
        candidateId: candidate.id,
        prId: request.pullId,
        title: request.title,
        taskId,
        branch: names.get(taskId) ?? null
      });
    }
    return found;
  }
  /**
   * 每个版本改了几条记录（ADMIN-US-258）：平台的只读读取函数 `rx_team_commit_change_counts`（ADMIN-US-290 阶段 E2，D-49 第 1 项），
   * 标识按每批 100 个调用，改动不下发到浏览器。没有改动的版本不在结果里（按 0 呈现）；读取函数返回 NULL 即无权访问。
   *
   * @param workspace - 工作台
   * @param ids - 版本标识（可重复）
   * @returns 版本标识 → 改动的记录数
   */
  async changeCounts(workspace: WorkspaceEntry, ids: readonly string[]): Promise<Map<string, number>> {
    const found = new Map<string, number>();
    for (const batch of chunksOf([...new Set(ids)], commitsPerCall)) {
      const counts = await this.source().call<Record<string, number>>('rx_team_commit_change_counts', {
        p_team_id: workspace.teamId,
        p_app_id: workspace.appId,
        p_commit_ids: batch
      });
      demand(counts !== null, 'forbidden', '当前用户没有操作权限');
      for (const [id, count] of Object.entries(counts)) found.set(id, Number(count));
    }
    return found;
  }
  /**
   * 已登记分支的概览（ADMIN-US-253 分支页）：领先、落后与最近推送来自只读读取函数 `admin_branch_overview`（迁移 `202612200290_team_storage.sql`，只读 Admin 的
   * 分支登记与平台的公开读取），标识去重后按每批 50 个调用；名下最近一条变更请求（按创建先后）读平台命令入口（`GET pull-page` 按来源引用筛）。不认识的
   * 标识与别的工作台的分支不在结果里；读取函数返回 NULL 即无权访问。
   *
   * @param workspace - 工作台
   * @param ids - 分支标识（可重复）
   * @returns 分支标识 → 概览
   */
  async branchOverview(workspace: WorkspaceEntry, ids: readonly string[]): Promise<Map<string, BranchOverview>> {
    const counted = new Map<string, Omit<BranchOverview, 'request'>>();
    for (const batch of batchesOf([...new Set(ids)])) {
      const overview = await this.source().call<Record<string, Omit<BranchOverview, 'request'>>>(
        'admin_branch_overview',
        { p_team_id: workspace.teamId, p_app_id: workspace.appId, p_task_ids: batch }
      );
      demand(overview !== null, 'forbidden', '当前用户没有操作权限');
      for (const [id, item] of Object.entries(overview)) counted.set(id, item);
    }
    const requests = await this.branchPrs(workspace, [...counted.keys()]);
    const found = new Map<string, BranchOverview>();
    for (const [id, item] of counted) {
      const latest = requests.filter(row => row.task_id === id).at(-1);
      found.set(id, {
        ...item,
        request: latest ? { id: latest.id, title: latest.title, status: latest.status } : null
      });
    }
    return found;
  }
  /**
   * 工作台里全部已登记的分支（ADMIN-US-258 历史页的位置选择器）：按写入顺序读最近 `window.limit` 条，不按所有者过滤（我的与同事的，含已合并
   * 与已被接替的），`window.ids` 里不在窗口内的按标识补读、按写入顺序并入。
   *
   * @param workspace - 工作台
   * @param window - 窗口大小与无论窗口如何都要带上的分支
   * @returns 分支（按写入顺序）与窗口外是否还有更早的
   */
  async branches(
    workspace: WorkspaceEntry,
    window: { readonly limit: number; readonly ids: readonly string[] }
  ): Promise<{ tasks: Task[]; earlier: boolean }> {
    const scope = this.scope(workspace);
    const recent = await this.window<SucceededTaskRow & Sequenced>('admin_tasks', scope, taskColumns, window.limit);
    const listed = new Set(recent.rows.map(row => row.id));
    const pinned = await this.byIds<SucceededTaskRow & Sequenced>(
      'admin_tasks',
      scope,
      taskColumns,
      [...new Set(window.ids)].filter(id => !listed.has(id))
    );
    return { tasks: [...recent.rows, ...pinned].sort(bySeq).map(taskOf), earlier: recent.earlier };
  }
  /**
   * 两个版本之间的净差异（ADMIN-US-258 AC#3，`derive.ts` 的 `versionDiff()`）：只读云端的版本链与改动，不产生任何写入。版本链经
   * 平台的 `rx_team_commit_history` 按页读（每页至多 {@link pathPageSize} 个版本），单次响应只与页大小有关。
   *
   * @param workspace - 工作台
   * @param shared - 当前共享头与根
   * @param pair - 较早与较晚的版本（分支上的给出起点）
   * @param limit - 内容不同的记录数上限（缺省为单个版本的上限）
   * @returns 净差异
   */
  compare(workspace: WorkspaceEntry, shared: SharedBranch, pair: VersionPair, limit?: number): Promise<VersionDiff> {
    return versionDiff(this.content(workspace, shared.head), shared, pair, limit);
  }
  /**
   * 一条分支从起点到云端分支头的净改动（ADMIN-US-254 AC#1，团队分支的「查看改动」）：同 {@link compare}，起点与分支头定死在这条分支上；
   * 长期推送的分支单次响应也只与页大小有关。只读云端，不导入本机。
   *
   * @param workspace - 工作台
   * @param shared - 当前共享头与根
   * @param task - 分支的起点与云端分支头
   * @param limit - 内容不同的记录数上限（缺省为单个版本的上限）
   * @returns 净差异；分支在起点之后还没有版本时为空
   */
  branchChanges(
    workspace: WorkspaceEntry,
    shared: SharedBranch,
    task: Pick<Task, 'base' | 'head'>,
    limit?: number
  ): Promise<VersionDiff> {
    if (task.head === task.base) return Promise.resolve({ before: {}, after: {}, changed: 0 });
    const pair = { older: task.base, newer: task.head, base: task.base };
    return versionDiff(this.content(workspace, shared.head), shared, pair, limit);
  }
  /**
   * 下发接口（平台的下载函数 `rx_team_commit_page`，ADMIN-US-290 阶段 E2，D-49 第 1 项）：`known` 是客户端已有的提交，其后到分支头为止要导入的交换记录，
   * 按平台 `importCommits()` 收的批次排好——父先于子，最后一个是这一页的头，合并提交带进来的侧枝提交排在它前面；记录已经由平台客户端严格解析，可以原样
   * 交给 `importCommits()`。平台的下载只认这条分支第一父链上的一个已知提交，所以 `known` 从后往前试：最后一个在第一父链上的作起点，不在的（只可能是客户端还
   * 没上传的本机提交，例如新设备本机库的初始提交）被忽略，一个都不在就从根开始；与上移的下发函数「不认识的已知提交忽略」同一口径。分页只在分支第一父链上的
   * 提交处断开（合并提交与它的侧枝不拆开）；`more` 为 true 时以这一页的头为 `known` 接着读。可见范围是可读成员；不可读时 `forbidden`，分支不存在时
   * `not_found`，`limit` 须是 1～100 的整数。
   */
  async exchange(
    workspace: WorkspaceEntry,
    branch: ExchangeBranch,
    known: readonly string[],
    limit?: number
  ): Promise<CommitExchangePage<CommitExchangeRecord>> {
    const request = {
      ref: 'taskId' in branch ? `tasks/${branch.taskId}` : 'shared',
      limit: pageLimit(limit, exchangePageSize)
    };
    const page = await this.downloaded(workspace, request, [...known].reverse());
    demand(page.head !== null, 'not_found', '分支不存在');
    return { head: page.head, more: page.more, remaining: page.remaining, commits: [...page.commits] };
  }
  /** 提交历史的一页（从新到旧，只含元数据）：分支从 `range.head` 走到 `range.until`（不含），`before` 接着上一页往前读。 */
  history(
    workspace: WorkspaceEntry,
    range: HistoryBranchRange,
    query: { before?: string; limit?: number }
  ): Promise<CommitPage> {
    return historyPage(this.content(workspace, range.head), range, query);
  }

  /**
   * 经 {@link auditPageFunction} 读一段审计（按写入顺序倒序）。读取函数对不可读的工作区返回 null：与经投影读取时一样，
   * 这时没有任何可见的事件，按空处理。
   */
  private async auditRows(workspace: WorkspaceEntry, slice: AuditSlice): Promise<AuditRow[]> {
    const rows = await this.source().call<AuditRow[]>(auditPageFunction, {
      p_team_id: workspace.teamId,
      p_app_id: workspace.appId,
      p_before: slice.before,
      p_limit: slice.limit,
      p_pr_id: slice.prId,
      p_thread_id: slice.threadId,
      p_actions: slice.actions,
      p_actor_id: slice.actorId
    });
    return rows ?? [];
  }
  /** 一条分支的标识、名称与它另存所依据或接替的分支；读不到即不存在。 */
  private async branchRow(workspace: WorkspaceEntry, taskId: string): Promise<LineageRow> {
    const [row] = await this.source().rows<LineageRow>('admin_tasks', {
      columns: lineageColumns,
      where: { ...this.scope(workspace), id: { eq: taskId } }
    });
    demand(row, 'not_found', '分支不存在');
    return row;
  }
  /**
   * 分支的来源链（ADMIN-US-262 AC#14）：从这条分支起，沿 `origin_task_id` 逐条读它另存所依据的分支、沿 `succeeded_from` 读被它接替的分支
   * （ADMIN-US-256），从近到远，每条只走一次。最多读 `lineageLimit` 条来源分支（RV-01a239c809df74599b501219fa5b274d，同合并的加载）：读到的
   * 最后一条仍有来源时不再往前读，`tooLong` 写明来源链过长。不是另存或接替出来的分支不多读。
   */
  private async lineage(
    workspace: WorkspaceEntry,
    own: LineageRow
  ): Promise<{ chain: LineageRow[]; tooLong: boolean }> {
    const chain = [own];
    const seen = new Set([own.id]);
    let origin = lineageOrigin(own);
    while (origin !== null && !seen.has(origin) && chain.length <= lineageLimit) {
      const row = await this.branchRow(workspace, origin);
      chain.push(row);
      seen.add(row.id);
      origin = lineageOrigin(row);
    }
    return { chain, tooLong: origin !== null && !seen.has(origin) };
  }
  /**
   * 来源链上各条分支（不含这条分支本身）名下的 PR（ADMIN-US-262 AC#14），按创建先后；不是另存出来的分支不读。
   */
  private originPrs(workspace: WorkspaceEntry, lineage: readonly LineageRow[]): Promise<BranchPrRow[]> {
    return this.branchPrs(
      workspace,
      lineage.slice(1).map(task => task.id)
    );
  }
  /**
   * 其余要判定的 PR 的审核记录与未解决的必须处理讨论（ADMIN-US-262 AC#13、AC#14）：这条分支上其余未合并的几条，以及来源链上未合并分支名下的
   * 各条；审核记录按 PR 读平台命令入口、配上 Admin 附表的审核标识，讨论标识按 {@link idsPerRequest} 个一批并行读；没有这样的 PR 时不读。已合并的 PR
   * 不参与，来源链上已合并的分支整条不参与（终态）。
   */
  private async elsewhere(workspace: WorkspaceEntry, ownTaskId: string, others: readonly BranchPrRow[]) {
    const merged = new Set(
      others.filter(row => row.status === 'merged' && row.task_id !== ownTaskId).map(row => row.task_id)
    );
    const ids = others.filter(row => row.status !== 'merged' && !merged.has(row.task_id)).map(row => row.id);
    const found = await Promise.all(
      batchesOf(ids).map(async batch => {
        const scope = { ...this.scope(workspace), pr_id: { in: batch } };
        const blocking = { ...scope, required: { eq: true }, resolved: { eq: false } };
        const [metas, threads, views] = await Promise.all([
          this.all<ReviewMetaRow & Sequenced>('admin_review_meta', scope, reviewMetaColumns),
          this.all<ThreadRow & Sequenced>('admin_threads', blocking, threadColumns),
          inBatches(batch, id => this.fromPlatform(platform => platform.pulls.read(this.partition(workspace), id)))
        ]);
        return {
          reviews: views.flatMap(view =>
            reviewRowsOf(
              view.pull.pullId,
              view.reviews,
              metas.filter(meta => meta.pr_id === view.pull.pullId)
            )
          ),
          threads
        };
      })
    );
    return { reviews: found.flatMap(item => item.reviews), threads: found.flatMap(item => item.threads) };
  }
  /** 一页下载：已知提交按给的先后（最近的在前）逐个试作起点，平台说不在第一父链上（`ancestry`）就换下一个，都不在就从根开始。 */
  private async downloaded(
    workspace: WorkspaceEntry,
    request: { ref: string; limit: number },
    candidates: readonly string[]
  ) {
    for (const afterCommitId of candidates) {
      try {
        return await this.fromPlatform(platform =>
          platform.commits.download(this.partition(workspace), { ...request, afterCommitId })
        );
      } catch (error) {
        if (!(error instanceof CollaborationError && error.code === 'ancestry')) throw error;
      }
    }
    return this.fromPlatform(platform =>
      platform.commits.download(this.partition(workspace), { ...request, afterCommitId: null })
    );
  }
  private partition(workspace: WorkspaceEntry): { teamId: string; appId: string } {
    return { teamId: workspace.teamId, appId: workspace.appId };
  }
  /**
   * 读平台的变更请求带出的当前候选（只要候选的头：预览摘要用）：不走 `GET pulls/:id/candidates/:cid`，那一条要把来源链整条重放、重算改动，
   * 摘要用不到；当前候选在审核中的变更请求上一定存在，没有即数据不一致。
   */
  private async currentCandidate(workspace: WorkspaceEntry, prId: string): Promise<TeamCandidate> {
    const view = await this.fromPlatform(platform => platform.pulls.read(this.partition(workspace), prId));
    demand(view.candidate, 'unavailable', '审核中的变更请求缺少当前合并预览', { prId });
    return view.candidate;
  }
  /** 读平台的候选（`GET pulls/:id/candidates/:cid`，只要候选这一项：改动取第一条即可，Admin 形状的变更读附表）。 */
  private async platformCandidate(
    workspace: WorkspaceEntry,
    prId: string,
    candidateId: string
  ): Promise<TeamCandidate> {
    const page = await this.fromPlatform(platform =>
      platform.pulls.candidate(this.partition(workspace), prId, candidateId, { limit: 1 })
    );
    return page.candidate;
  }
  /** 经平台入口读：失败换成协作错误（{@link platformFailure}）。 */
  private async fromPlatform<T>(read: (platform: PlatformReads) => Promise<T>): Promise<T> {
    try {
      return await read(this.platform());
    } catch (error) {
      throw platformFailure(error);
    }
  }
  /** 按条件读完平台的变更请求（一页至多 {@link teamPullPageLimit} 条，按更新时间新的在前）。 */
  private async pullsOf(
    workspace: WorkspaceEntry,
    query: Pick<TeamPullPageQuery, 'state' | 'authorId' | 'sourceRef'>
  ): Promise<TeamPull[]> {
    const found: TeamPull[] = [];
    for (let cursor: string | undefined; ;) {
      const page = await this.fromPlatform(platform =>
        platform.pulls.listPage(this.partition(workspace), {
          ...query,
          limit: teamPullPageLimit,
          ...(cursor !== undefined && { cursor })
        })
      );
      found.push(...page.items.map(item => item.pull));
      if (page.nextCursor === null) return found;
      cursor = page.nextCursor;
    }
  }
  /** 一组分支名下的全部变更请求（平台按来源引用筛），分批并行；每条分支一项，按传入的先后。 */
  private branchPulls(
    workspace: WorkspaceEntry,
    taskIds: readonly string[]
  ): Promise<{ id: string; pulls: TeamPull[] }[]> {
    return inBatches(taskIds, async id => ({ id, pulls: await this.pullsOf(workspace, { sourceRef: `tasks/${id}` }) }));
  }
  /** 一组分支名下的变更请求（拦截项推导与分支概览用），按创建先后。 */
  private async branchPrs(workspace: WorkspaceEntry, taskIds: readonly string[]): Promise<BranchPrRow[]> {
    const found = await this.branchPulls(workspace, taskIds);
    return found
      .flatMap(({ id, pulls }) =>
        pulls.map(pull => ({
          id: pull.pullId,
          title: pull.title,
          status: statusOf(pull),
          task_id: id,
          createdAt: pull.createdAt
        }))
      )
      .sort((a, b) => byCreated([a.createdAt, a.id], [b.createdAt, b.id]));
  }
  /**
   * 团队页的变更请求窗口：平台按更新时间新的在前取最近的 `limit` 个（一页至多 {@link teamPullPageLimit}，不够再翻），以及窗口之外是否还有更早的。
   */
  private async pullWindow(workspace: WorkspaceEntry, limit: number): Promise<{ pulls: TeamPull[]; earlier: boolean }> {
    const found: TeamPull[] = [];
    for (let cursor: string | undefined; ;) {
      const page = await this.fromPlatform(platform =>
        platform.pulls.listPage(this.partition(workspace), {
          limit: Math.min(teamPullPageLimit, limit - found.length),
          ...(cursor !== undefined && { cursor })
        })
      );
      found.push(...page.items.map(item => item.pull));
      if (page.nextCursor === null || found.length >= limit) return { pulls: found, earlier: page.nextCursor !== null };
      cursor = page.nextCursor;
    }
  }
  /** 按标识读平台的变更请求；不存在的（已删除）标识不出现在结果里，其余失败照常抛出。 */
  private async pullsById(workspace: WorkspaceEntry, ids: readonly string[]): Promise<TeamPull[]> {
    const found = await inBatches(ids, async id => {
      try {
        return (await this.fromPlatform(platform => platform.pulls.read(this.partition(workspace), id))).pull;
      } catch (error) {
        if (error instanceof CollaborationError && error.code === 'not_found') return null;
        throw error;
      }
    });
    return found.filter(pull => pull !== null);
  }
  /** Admin 附表的变更请求行（订阅者）按标识取，分批；返回以标识为键的表。 */
  private async pullMetas(workspace: WorkspaceEntry, ids: readonly string[]): Promise<Map<string, PullMetaRow>> {
    const rows = await this.byIds<PullMetaRow>(
      'admin_pull_meta',
      this.scope(workspace),
      ['id', 'candidate_id', 'subscribers'],
      [...new Set(ids)]
    );
    return new Map(rows.map(row => [row.id, row]));
  }
  /** 平台的变更请求配上 Admin 附表的订阅者，换成变更请求行；每个平台的变更请求都有附表的行，没有即数据不一致。 */
  private async prRowsOf(workspace: WorkspaceEntry, pulls: readonly TeamPull[]): Promise<PrRow[]> {
    const metas = await this.pullMetas(
      workspace,
      pulls.map(pull => pull.pullId)
    );
    return pulls.map(pull => {
      const meta = metas.get(pull.pullId);
      demand(meta, 'unavailable', '变更请求缺少 Admin 的附表行', { prId: pull.pullId });
      return pullRowOf(pull, meta);
    });
  }
  private mergedKey(workspace: WorkspaceEntry, id: string): string {
    return `${workspace.teamId}/${workspace.appId}/${id}`;
  }
  /**
   * 已合并的变更请求按标识读（版本来源与历史页）：缓存里没有的先翻几页平台的已合并列表（最近合并的在前，历史页要的多半就在前几页），
   * 翻不到的再按标识逐个读；已合并的读到就缓存。读不到的标识不在结果里。
   */
  private async mergedPulls(workspace: WorkspaceEntry, ids: readonly string[]): Promise<Map<string, TeamPull>> {
    const key = (id: string) => this.mergedKey(workspace, id);
    const missing = () => ids.filter(id => !this.mergedCache.has(key(id)));
    const remember = (pull: TeamPull) => {
      if (pull.state === 'merged') this.mergedCache.set(key(pull.pullId), pull);
    };
    let cursor: string | undefined;
    for (let page = 0; page < mergedScanPages && missing().length > 0 && (page === 0 || cursor !== undefined); page++) {
      const read = await this.fromPlatform(platform =>
        platform.pulls.listPage(this.partition(workspace), {
          state: 'merged',
          limit: teamPullPageLimit,
          ...(cursor !== undefined && { cursor })
        })
      );
      for (const item of read.items) remember(item.pull);
      cursor = read.nextCursor ?? undefined;
    }
    for (const pull of await this.pullsById(workspace, missing())) remember(pull);
    return new Map(
      ids.flatMap(id => {
        const pull = this.mergedCache.get(key(id));
        return pull ? [[id, pull] as const] : [];
      })
    );
  }
  /** 工作台此刻的数据模式版本与审批策略：平台命令入口的 `GET workbench`（登记过才有，没有即无权访问）。 */
  private async governance(workspace: WorkspaceEntry): Promise<{ schemaVersion: number; policy: Policy }> {
    const workbench = await this.fromPlatform(platform => platform.pulls.workbench(this.partition(workspace)));
    demand(workbench !== null, 'forbidden', '当前用户没有操作权限');
    return { schemaVersion: workbench.schema.version, policy: policyOf(workbench) };
  }
  /** 工作台的根版本（共享分支的第一个版本）：读平台的 `rx_team_commit_root`，读到之后按工作台缓存。 */
  private async root(workspace: WorkspaceEntry): Promise<string> {
    const key = `${workspace.teamId}/${workspace.appId}`;
    const known = this.rootCache.get(key);
    if (known !== undefined) return known;
    const found = await this.source().call<CommitMetaRow[]>('rx_team_commit_root', {
      p_team_id: workspace.teamId,
      p_app_id: workspace.appId
    });
    demand(found !== null, 'forbidden', '当前用户没有操作权限');
    demand(found.length === 1, 'unavailable', '工作台还没有根版本', {
      teamId: workspace.teamId,
      appId: workspace.appId
    });
    this.rootCache.set(key, found[0].commitId);
    return found[0].commitId;
  }
  private scope(workspace: WorkspaceEntry): Record<string, Filter> {
    return { team_id: { eq: workspace.teamId }, app_id: { eq: workspace.appId } };
  }
  private async workspaceRow(workspace: WorkspaceEntry): Promise<WorkspaceRow> {
    const [row] = await this.source().rows<WorkspaceRow>('admin_workspaces', {
      columns: workspaceColumns,
      where: this.scope(workspace)
    });
    demand(row, 'forbidden', '当前用户没有操作权限');
    return row;
  }
  /**
   * 读出全部匹配的行，按写入顺序：与 {@link window} 一样按 seq 游标从新到旧一页页往前读（每页 {@link readPageSize} 行，
   * 不足一页即读完），再恢复成正序。投影并不都只追加（成员被移除时成员投影少一行），按游标读不受行数变化影响，
   * 不会像按偏移翻页那样错位漏读或重读；翻页期间新写入的行比游标新，不会读到。`columns` 必须含 `seq`。
   */
  private async all<T extends Sequenced>(
    view: string,
    where: Readonly<Record<string, Filter>>,
    columns: readonly string[]
  ): Promise<T[]> {
    return (await this.window<T>(view, where, columns, Number.POSITIVE_INFINITY)).rows;
  }
  /**
   * 最近的 `limit` 行（按 seq 从新到旧读，返回时恢复成正序），以及窗口之外是否还有更早的行。
   * 窗口超过一页时按 seq 往前接着读；`limit` 为无穷大即读出全部（见 {@link all}）。
   */
  private async window<T extends Sequenced>(
    view: string,
    where: Readonly<Record<string, Filter>>,
    columns: readonly string[],
    limit: number
  ): Promise<{ rows: T[]; earlier: boolean }> {
    return this.pagedWindow<T>(
      (before, wanted) =>
        this.source().rows<T>(view, {
          columns,
          where: before === null ? where : { ...where, seq: { lt: before } },
          order: [['seq', 'desc']],
          limit: wanted
        }),
      limit
    );
  }
  /**
   * 经团队页窗口的读取函数取最近的 `limit` 行（{@link windowFunctions}，入参 `p_before` 是游标、`p_limit` 是这一页的行数），与
   * {@link window} 同样按 seq 往前接着读、返回时恢复成正序。读取函数对不可读的工作区返回 null：按无权访问处理，不当作空窗口。
   */
  private async functionWindow<T extends Sequenced>(
    fn: string,
    args: Readonly<Record<string, unknown>>,
    limit: number
  ): Promise<{ rows: T[]; earlier: boolean }> {
    return this.pagedWindow<T>(async (before, wanted) => {
      const page = await this.source().call<T[]>(fn, { ...args, p_before: before, p_limit: wanted });
      demand(page !== null, 'forbidden', '当前用户没有操作权限');
      return page;
    }, limit);
  }
  /**
   * 按 seq 从新到旧一页页取（每页不超过 {@link readPageSize} 行，多取一行判断窗口之外还有没有），取满 `limit` 行或不足一页即停；
   * 返回最近的 `limit` 行（恢复成正序）与窗口之外是否还有更早的行。`page(before, wanted)` 取游标 `before`（不含，null 为从最新的取）
   * 之前最多 `wanted` 行，按 seq 倒序。
   */
  private async pagedWindow<T extends Sequenced>(
    page: (before: number | null, wanted: number) => Promise<T[]>,
    limit: number
  ): Promise<{ rows: T[]; earlier: boolean }> {
    const found: T[] = [];
    for (;;) {
      const last = found.at(-1);
      const wanted = Math.min(readPageSize, limit + 1 - found.length);
      const rows = await page(last ? Number(last.seq) : null, wanted);
      found.push(...rows);
      if (rows.length < wanted || found.length > limit)
        return { rows: found.slice(0, limit).reverse(), earlier: found.length > limit };
    }
  }
  /** 按标识读取若干行（分批，免得 URL 过长）；读不到的标识不出现在结果里。 */
  private async byIds<T extends object>(
    view: string,
    where: Readonly<Record<string, Filter>>,
    columns: readonly string[],
    ids: readonly string[]
  ): Promise<T[]> {
    const found: T[] = [];
    for (let start = 0; start < ids.length; start += idsPerRequest)
      found.push(
        ...(await this.source().rows<T>(view, {
          columns,
          where: { ...where, id: { in: ids.slice(start, start + idsPerRequest) } }
        }))
      );
    return found;
  }
  /**
   * 推导提交与候选内容用的读取：`expected` 是调用方手里的共享头，读到的共享记录必须正是这个版本。都经平台的版本历史读取函数
   * （ADMIN-US-290 阶段 E2，D-49 第 1 项）：按标识读元数据、沿第一父链按页读历史（版本链也按页读，单次响应不随历史增长）、读谱系、
   * 读字段级变更与主干记录；读取函数返回 NULL 即无权访问。
   */
  private content(workspace: WorkspaceEntry, expected: string): ContentSource {
    const source = this.source();
    const args = { p_team_id: workspace.teamId, p_app_id: workspace.appId };
    const readable = <T>(value: T | null): T => {
      demand(value !== null, 'forbidden', '当前用户没有操作权限');
      return value;
    };
    /** 沿第一父链读一页（至多 100 个）。 */
    const historyPage = async (from: string, until: string | null, limit: number) =>
      readable(
        await source.call<{ commits: CommitMetaRow[]; more: boolean }>('rx_team_commit_history', {
          ...args,
          p_from: from,
          p_until: until,
          p_limit: limit
        })
      );
    /** 按页读一段版本链：以每页最后一个版本的第一父接着读，走到终点、链断开或回到读过的版本（环交给 pathOf 拒绝）为止。 */
    const pagedPath = async (from: string, until: string | null) => {
      const rows: LinkRow[] = [];
      const seen = new Set<string>();
      let cursor: string | null = from;
      while (cursor !== null && cursor !== until && !seen.has(cursor)) {
        const page = await historyPage(cursor, until, pathPageSize);
        const links = page.commits.map(linkRowOf);
        for (const row of links) seen.add(row.id);
        rows.push(...links);
        cursor = page.more ? links[links.length - 1].parent_id : null;
      }
      return pathOf(rows, from, until);
    };
    /** 读主干记录：给了实体 ID 按每批 1000 个读，不给时按页读完；每一页的主干头都必须正是 `expected`。 */
    const sharedRows = async (records: readonly string[] | undefined) => {
      const pages: SharedRows[] = [];
      const read = async (call: Record<string, unknown>) => {
        const page = readable(await source.call<SharedRows>('rx_team_records', { ...args, ...call }));
        demand(page.head === expected, 'stale', '版本已变化，请刷新后重试');
        pages.push(page);
        return page;
      };
      if (records)
        for (const batch of chunksOf([...new Set(records)], recordsPerCall))
          await read({ p_entity_ids: batch, p_after: null, p_limit: recordsPerCall });
      else
        for (let after: Record<string, string> | null = null, more = true; more;) {
          const page = await read({ p_entity_ids: null, p_after: after, p_limit: recordsPerCall });
          const last = page.records.at(-1);
          more = page.more && last !== undefined;
          after = last ? { namespace: last.namespace, entity: last.entity, entityId: last.entityId } : null;
        }
      return pages.flatMap(page => page.records);
    };
    return {
      commits: async ids => {
        const found = new Map<string, CommitSummary>();
        for (const batch of chunksOf([...new Set(ids)], commitsPerCall)) {
          const rows = readable(await source.call<CommitMetaRow[]>('rx_team_commits', { ...args, p_ids: batch }));
          for (const row of rows) found.set(row.commitId, commitSummaryOf(commitRowOf(row)));
        }
        return found;
      },
      path: async (from, until) => {
        if (from === until) return { links: [], reached: true };
        return pagedPath(from, until);
      },
      history: async (from, until, limit) => {
        if (from === until || limit < 1) return [];
        // 一页至多 100 个；调用方多要一个（判断是否还有更早的）时，走满了这一页再从最后一个的第一父补读
        const page = await historyPage(from, until, Math.min(limit, pathPageSize));
        const rows = [...page.commits];
        const last = rows.at(-1)?.parentIds[0];
        if (limit > pathPageSize && page.more && last !== undefined)
          rows.push(...(await historyPage(last, until, limit - pathPageSize)).commits);
        return rows.map(row => commitSummaryOf(commitRowOf(row)));
      },
      lineage: async id =>
        lineageOf(
          readable(await source.call<CommitMetaRow[]>('rx_team_commit_lineage', { ...args, p_commit_id: id })).map(
            linkRowOf
          ),
          id
        ),
      changes: async (ids, records) => {
        if (!ids.length) return new Map();
        const rows: ChangeRow[] = [];
        for (const batch of chunksOf([...new Set(ids)], commitsPerCall)) {
          // 平台一次至多按 1000 个实体 ID 筛：更多时不筛、在这里按实体 ID 留下，单元的先后不变
          const filter = records && records.length <= recordsPerCall ? [...records] : null;
          const units = readable(
            await source.call<CommitChangeRow[]>('rx_team_commit_changes', {
              ...args,
              p_commit_ids: batch,
              p_entity_ids: filter
            })
          );
          const wanted = records && filter === null ? new Set(records) : null;
          rows.push(
            ...units
              .filter(unit => wanted === null || wanted.has(unit.entityId))
              .map((unit, index) => changeRowOf(unit, index))
          );
        }
        return changesOf(rows);
      },
      shared: async records => {
        const rows: Records = {};
        for (const row of await sharedRows(records)) rows[row.entityId] = { entity: row.entity, fields: row.fields };
        return rows;
      }
    };
  }
}
