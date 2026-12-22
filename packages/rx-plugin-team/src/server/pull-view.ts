/**
 * @fileoverview 数据 PR 此刻的状态（US-322）：当前候选是否仍是当前的、审核聚合（阶段按 US-337 的前置并行）、阻塞原因与调用者的入口。
 * 读 PR、批准与合并用同一份推导，三端显示的入口与服务端的裁决一致。装了扩展时（US-334），掌舵人、扩展的回避名单与合并阻塞
 * 并进同一份推导。
 */
import type { TeamCommitPartition } from '../commit-protocol.js';
import {
  teamApprovalStagesOf,
  teamProtectionOf,
  type TeamCandidate,
  type TeamExtensionBlocker,
  type TeamMergeBlocker,
  type TeamMergePolicy,
  type TeamPull,
  type TeamPullEntries,
  type TeamPullView,
  type TeamReview
} from '../pull-protocol.js';
import {
  aggregateTeamReviews,
  teamExcluded,
  teamListedInStages,
  teamReviewRevision,
  teamStageWaiting,
  type TeamMemberState,
  type TeamReviewAggregate
} from '../pull-rules.js';
import type { TeamPullStatusView } from './extension.js';
import type { TeamPullStore, TeamStoredWorkbench } from './pull-store.js';

/**
 * 扩展给的推导（US-334）：交回的值都已校验。不装扩展时不给。
 */
export interface TeamPullDerivations {
  /** 掌舵人：代替 PR 作者生成候选、关闭与重开，也不能审核 */
  steward(pull: TeamPull): Promise<string>;
  /** 扩展的回避名单 */
  excluded(pull: TeamPull, candidate: TeamCandidate | null): Promise<readonly string[]>;
  /** 扩展的合并阻塞：只对打开着的 PR 求值；审核时不求值（`null`） */
  readonly blockers: ((pull: TeamPull, status: TeamPullStatusView) => Promise<readonly TeamExtensionBlocker[]>) | null;
}

/** 推导要看的那几项上下文：命令的上下文（`TeamPullContext`）整个交进来即可。 */
export interface TeamPullStatusScope {
  readonly partition: TeamCommitPartition;
  /** 只算此刻还能审核的人的要求修改，默认关 */
  readonly onlyActiveReviewersBlock?: boolean;
}

/**
 * 一个 PR 此刻的状态。
 *
 * @public
 */
export interface TeamPullStatus {
  readonly candidate: TeamCandidate | null;
  /** 当前候选仍是当前的：来源头、主干头、schema 版本与规则版本都与生成时相同 */
  readonly current: boolean;
  readonly reviews: readonly TeamReview[];
  readonly members: ReadonlyMap<string, TeamMemberState>;
  /** 掌舵人：扩展给的，或 PR 作者 */
  readonly steward: string;
  /** 平台自己的回避名单：作者、来源提交的作者、当前候选上手动取值的人 */
  readonly platformExcluded: ReadonlySet<string>;
  /** 不能要求修改的人：作者、来源提交的作者、掌舵人与扩展的回避名单 */
  readonly authored: ReadonlySet<string>;
  /** 不能批准与撤销、批准不计数的人：平台的回避名单加上 {@link TeamPullStatus.authored} */
  readonly excluded: ReadonlySet<string>;
  /** 审核记录里出现的候选 → 批准归属（只在保留已有批准时读） */
  readonly approvalBases: ReadonlyMap<string, string>;
  /** 聚合时是不是只算此刻还能审核的人的要求修改（{@link TeamPullStatusScope}） */
  readonly onlyActiveReviewersBlock: boolean;
  readonly aggregate: TeamReviewAggregate;
  /** 阻塞原因；扩展给了阻塞时以 `extension` 结尾 */
  readonly blockers: readonly TeamMergeBlocker[];
  /** 扩展给的阻塞 */
  readonly extensionBlockers: readonly TeamExtensionBlocker[];
}

/**
 * 规则的读出形状（US-337）：每个阶段都带标识与前置，旧形状按先后推出。读工作台与聚合审核都用它，阶段进度因此总带标识、前置
 * 与在等的阶段；存着的规则与命令交回的规则不变。
 */
export const resolvedPolicy = (policy: TeamMergePolicy): TeamMergePolicy => ({
  ...policy,
  stages: teamApprovalStagesOf(policy)
});

/**
 * 候选按给定的两个头是否仍是当前的：来源头、主干头、schema 版本与规则版本都与生成时相同（纯函数，审核者刷新时按事务里读到的
 * 两个头判定，US-339）。
 *
 * @param candidate - 候选
 * @param heads - 来源头与主干头（不存在为 `null`）
 * @param workbench - 工作台
 * @returns 仍是当前的时为 `true`
 */
export const teamCandidateCurrent = (
  candidate: TeamCandidate,
  heads: { readonly source: string | null; readonly target: string | null },
  workbench: TeamStoredWorkbench
): boolean =>
  candidate.source === heads.source &&
  candidate.target === heads.target &&
  candidate.schemaVersion === workbench.schema.version &&
  candidate.policyRevision === workbench.policyRevision;

/** 来源头与主干头此刻的样子；不存在的是 `null`。 */
async function headsNow(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  pull: TeamPull
) {
  const [source, target] = await Promise.all([
    store.readHead(partition, pull.sourceRef),
    store.readHead(partition, workbench.trunk)
  ]);
  return { source, target };
}

/** 候选相对主干没有改动（US-339）：新增、修改与删除都是零，也没有冲突。 */
export const teamCandidateEmpty = (candidate: Pick<TeamCandidate, 'conflicts' | 'summary'>): boolean =>
  candidate.conflicts.length === 0 &&
  candidate.summary.inserted === 0 &&
  candidate.summary.updated === 0 &&
  candidate.summary.deleted === 0;

/** 审核记录里出现的候选的批准归属（只在保留已有批准时要）。 */
async function approvalBasesOf(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  reviews: readonly TeamReview[]
): Promise<Map<string, string>> {
  if (!workbench.policy.keepApprovals) return new Map();
  const ids = [...new Set(reviews.flatMap(review => (review.candidateId === null ? [] : [review.candidateId])))];
  const candidates = ids.length > 0 ? await store.readCandidates(partition, ids) : [];
  return new Map(candidates.map(candidate => [candidate.candidateId, candidate.approvalBase]));
}

/** 阻塞原因，按固定顺序。 */
function blockersOf(
  pull: TeamPull,
  candidate: TeamCandidate | null,
  current: boolean,
  aggregate: TeamReviewAggregate
): TeamMergeBlocker[] {
  // 关闭或已合并的 PR 只有这一个原因：别的条件对它没有意义（合并之后主干前进，候选当然不再是当前的）
  if (pull.state !== 'open') return ['closed'];
  const blockers: TeamMergeBlocker[] = [];
  if (pull.draft === true) blockers.push('draft');
  if (candidate === null) blockers.push('no_candidate');
  if (candidate !== null && !current) blockers.push('stale');
  if (candidate !== null && candidate.conflicts.length > 0) blockers.push('conflicts');
  if (candidate !== null && candidate.findings.length > 0) blockers.push('checks_failed');
  if (candidate !== null && current && teamCandidateEmpty(candidate)) blockers.push('empty');
  if (aggregate.changesRequestedBy.length > 0) blockers.push('changes_requested');
  if (!aggregate.approved) blockers.push('approvals_missing');
  return blockers;
}

/**
 * 推导一个 PR 此刻的状态：读当前候选、审核记录与相关成员（成员行随之锁住），聚合审核、列出阻塞原因。
 *
 * @param store - 事务里的存储
 * @param scope - 分区，与只算此刻还能审核的人的要求修改的开关
 * @param workbench - 工作台
 * @param pull - PR
 * @param extraMembers - 另外要读的成员（调用者）
 * @param derive - 扩展给的推导（US-334）；不装扩展时不给，结果与之前相同
 * @returns 见 {@link TeamPullStatus}
 *
 * @public
 */
export async function teamPullStatus(
  store: TeamPullStore,
  { partition, onlyActiveReviewersBlock = false }: TeamPullStatusScope,
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  extraMembers: readonly string[] = [],
  derive?: TeamPullDerivations
): Promise<TeamPullStatus> {
  const { candidateId } = pull;
  // 候选、两个头与审核记录互不相干，同时发出：PostgreSQL 的存储合成一条语句
  const [[candidate = null], heads, reviews] = await Promise.all([
    candidateId === null ? [] : store.readCandidates(partition, [candidateId]),
    candidateId === null ? null : headsNow(store, partition, workbench, pull),
    store.readReviews(partition, pull.pullId)
  ]);
  const current = candidate !== null && heads !== null && teamCandidateCurrent(candidate, heads, workbench);
  const userIds = [...new Set([...reviews.map(review => review.reviewerId), ...extraMembers])].sort();
  const members = new Map(
    (await store.members(partition.teamId, userIds)).map(member => [member.userId, member] as const)
  );
  const steward = derive === undefined ? pull.authorId : await derive.steward(pull);
  const extra = derive === undefined ? [] : await derive.excluded(pull, candidate);
  const platformExcluded = teamExcluded(pull, candidate);
  const authored = new Set([pull.authorId, ...(candidate?.sourceAuthors ?? []), steward, ...extra]);
  const excluded = new Set([...platformExcluded, ...authored]);
  const approvalBases = await approvalBasesOf(store, partition, workbench, reviews);
  const aggregate = aggregateTeamReviews({
    policy: resolvedPolicy(workbench.policy),
    reviews,
    members,
    candidate,
    approvalBases,
    excluded,
    onlyActiveReviewersBlock
  });
  const platform = blockersOf(pull, candidate, current, aggregate);
  const derived = pull.state === 'open' ? derive?.blockers : null;
  const extensionBlockers =
    derived ? await derived(pull, { candidate, current, reviews, aggregate, blockers: platform }) : [];
  return {
    candidate,
    current,
    reviews,
    members,
    steward,
    platformExcluded,
    authored,
    excluded,
    approvalBases,
    onlyActiveReviewersBlock,
    aggregate,
    blockers: extensionBlockers.length > 0 ? [...platform, 'extension'] : platform,
    extensionBlockers
  };
}

/** 调用者是不是掌舵人（PR 作者，或扩展给的）且带 edit，或带 merge：能生成候选、关闭与重开。 */
const canSteer = (status: TeamPullStatus, caller: TeamMemberState) =>
  (caller.userId === status.steward && caller.permissions.includes('edit')) || caller.permissions.includes('merge');

/** 调用者是不是掌舵人且带 edit，或带 manage：能改指来源（US-339）。 */
const canRetarget = (status: TeamPullStatus, caller: TeamMemberState) =>
  (caller.userId === status.steward && caller.permissions.includes('edit')) || caller.permissions.includes('manage');

/**
 * 刷新过期的候选（US-339）：有候选且已过期；能掌舵的人随时可以，只有 review 的成员只在 PR 不是草稿时可以。
 */
function canRefresh(pull: TeamPull, status: TeamPullStatus, caller: TeamMemberState): boolean {
  if (pull.state !== 'open' || status.candidate === null || status.current) return false;
  return canSteer(status, caller) || (pull.draft !== true && caller.permissions.includes('review'));
}

/** 候选能不能被批准：当前、没有冲突、检查通过。 */
export const approvable = (status: TeamPullStatus): boolean =>
  status.candidate !== null &&
  status.current &&
  status.candidate.conflicts.length === 0 &&
  status.candidate.findings.length === 0;

/** 调用者是作者或来源提交的作者（不能要求修改自己的 PR）。 */
export const authoredBy = (pull: TeamPull, candidate: TeamCandidate | null, userId: string): boolean =>
  userId === pull.authorId || (candidate?.sourceAuthors.includes(userId) ?? false);

/**
 * 加上一条审核之后的聚合（纯计算：审核记录加上这一条，成员里补上审核者）。审核命令交给扩展的聚合与「批准并合并」的入口共用。
 *
 * @param workbench - 工作台
 * @param status - {@link teamPullStatus} 的结果
 * @param caller - 审核者
 * @param review - 这条审核
 * @returns 聚合
 */
export function aggregateWith(
  workbench: TeamStoredWorkbench,
  status: TeamPullStatus,
  caller: TeamMemberState,
  review: TeamReview
): TeamReviewAggregate {
  return aggregateTeamReviews({
    policy: resolvedPolicy(workbench.policy),
    reviews: [...status.reviews, review],
    members: new Map([...status.members, [caller.userId, caller]]),
    candidate: status.candidate,
    approvalBases: status.approvalBases,
    excluded: status.excluded,
    onlyActiveReviewersBlock: status.onlyActiveReviewersBlock
  });
}

/**
 * 记下调用者对当前候选的批准之后是否再没有阻塞（US-338「批准并合并」的入口）：除了缺批准之外没有别的阻塞，且加上这份批准之后
 * 各阶段都凑齐。
 */
function clearAfterApproval(workbench: TeamStoredWorkbench, status: TeamPullStatus, caller: TeamMemberState): boolean {
  if (status.candidate === null || status.blockers.some(blocker => blocker !== 'approvals_missing')) return false;
  const seq = Math.max(0, ...status.reviews.map(review => review.seq)) + 1;
  const approval: TeamReview = {
    seq,
    reviewerId: caller.userId,
    verdict: 'approve',
    candidateId: status.candidate.candidateId,
    generation: caller.generation,
    dismissedReviewerId: null,
    reason: '',
    createdAt: ''
  };
  return aggregateWith(workbench, status, caller, approval).approved;
}

/**
 * 调用者此刻在这个 PR 上能用的入口：与批准、要求修改、撤销、合并、生成候选、关闭与重开的服务端裁决同一份条件；批准并合并与开关
 * 自动合并（US-338），刷新候选、改标题与描述、转草稿或待审核与改指来源（US-339）同理。
 *
 * @param workbench - 工作台
 * @param pull - PR
 * @param status - {@link teamPullStatus} 的结果
 * @param caller - 调用者
 * @returns 入口
 *
 * @public
 */
export function teamPullEntries(
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  status: TeamPullStatus,
  caller: TeamMemberState
): TeamPullEntries {
  const open = pull.state === 'open';
  const draft = pull.draft === true;
  const reviews = caller.permissions.includes('review');
  const reviewer = open && !draft && reviews;
  const approve =
    reviewer &&
    approvable(status) &&
    !status.excluded.has(caller.userId) &&
    teamListedInStages(workbench.policy, caller.userId) &&
    teamStageWaiting(workbench.policy, status.aggregate.stages, caller.userId).length === 0;
  const merger = open && caller.permissions.includes('merge');
  const staged = teamProtectionOf(workbench.policy) !== 'direct';
  const steering = open && canSteer(status, caller);
  return {
    generateCandidate: steering,
    approve,
    requestChanges:
      reviewer && !status.authored.has(caller.userId) && teamListedInStages(workbench.policy, caller.userId),
    dismiss:
      (open || pull.state === 'closed') &&
      reviews &&
      caller.permissions.includes('manage') &&
      !status.excluded.has(caller.userId) &&
      status.aggregate.changesRequestedBy.length > 0,
    merge: merger && status.blockers.length === 0,
    close: steering,
    reopen: pull.state === 'closed' && canSteer(status, caller),
    approveAndMerge: approve && merger && clearAfterApproval(workbench, status, caller),
    enableAutoMerge: merger && !draft && staged && pull.autoMerge === null,
    disableAutoMerge: merger && pull.autoMerge !== null,
    refreshCandidate: canRefresh(pull, status, caller),
    edit: steering,
    convertToDraft: steering && !draft,
    markReady: steering && draft,
    retarget: open && canRetarget(status, caller)
  };
}

/**
 * 组装读 PR 的结果。
 *
 * @param workbench - 工作台
 * @param pull - PR
 * @param status - {@link teamPullStatus} 的结果
 * @param caller - 调用者
 * @returns 见 {@link TeamPullView}
 *
 * @public
 */
export function teamPullViewOf(
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  status: TeamPullStatus,
  caller: TeamMemberState
): TeamPullView {
  return {
    pull,
    candidate: status.candidate,
    current: status.current,
    reviews: status.reviews,
    stages: status.aggregate.stages,
    changesRequestedBy: status.aggregate.changesRequestedBy,
    blockers: status.blockers,
    extensionBlockers: status.extensionBlockers,
    protection: teamProtectionOf(workbench.policy),
    viewer: {
      userId: caller.userId,
      permissions: caller.permissions,
      reviewRevision: teamReviewRevision(status.reviews, caller.userId),
      can: teamPullEntries(workbench, pull, status, caller)
    }
  };
}
