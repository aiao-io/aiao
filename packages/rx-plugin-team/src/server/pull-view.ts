/**
 * @fileoverview 数据 PR 此刻的状态（US-322）：当前候选是否仍是当前的、审核聚合、阻塞原因与调用者的入口。
 * 读 PR、批准与合并用同一份推导，三端显示的入口与服务端的裁决一致。
 */
import type { TeamCommitPartition } from '../commit-protocol.js';
import {
  teamProtectionOf,
  type TeamCandidate,
  type TeamMergeBlocker,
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
import type { TeamPullStore, TeamStoredWorkbench } from './pull-store.js';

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
  readonly excluded: ReadonlySet<string>;
  readonly aggregate: TeamReviewAggregate;
  readonly blockers: readonly TeamMergeBlocker[];
}

/** 候选是否仍是当前的。 */
async function isCurrent(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  candidate: TeamCandidate
): Promise<boolean> {
  const [source, target] = await Promise.all([
    store.readHead(partition, pull.sourceRef),
    store.readHead(partition, workbench.trunk)
  ]);
  return (
    candidate.source === source &&
    candidate.target === target &&
    candidate.schemaVersion === workbench.schema.version &&
    candidate.policyRevision === workbench.policyRevision
  );
}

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
  if (candidate === null) blockers.push('no_candidate');
  if (candidate !== null && !current) blockers.push('stale');
  if (candidate !== null && candidate.conflicts.length > 0) blockers.push('conflicts');
  if (candidate !== null && candidate.findings.length > 0) blockers.push('checks_failed');
  if (aggregate.changesRequestedBy.length > 0) blockers.push('changes_requested');
  if (!aggregate.approved) blockers.push('approvals_missing');
  return blockers;
}

/**
 * 推导一个 PR 此刻的状态：读当前候选、审核记录与相关成员（成员行随之锁住），聚合审核、列出阻塞原因。
 *
 * @param store - 事务里的存储
 * @param partition - 分区
 * @param workbench - 工作台
 * @param pull - PR
 * @param extraMembers - 另外要读的成员（调用者）
 * @returns 见 {@link TeamPullStatus}
 *
 * @public
 */
export async function teamPullStatus(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  extraMembers: readonly string[] = []
): Promise<TeamPullStatus> {
  const [candidate] = pull.candidateId === null ? [] : await store.readCandidates(partition, [pull.candidateId]);
  const current = candidate !== undefined && (await isCurrent(store, partition, workbench, pull, candidate));
  const reviews = await store.readReviews(partition, pull.pullId);
  const userIds = [...new Set([...reviews.map(review => review.reviewerId), ...extraMembers])].sort();
  const members = new Map(
    (await store.members(partition.teamId, userIds)).map(member => [member.userId, member] as const)
  );
  const excluded = teamExcluded(pull, candidate ?? null);
  const aggregate = aggregateTeamReviews({
    policy: workbench.policy,
    reviews,
    members,
    candidate: candidate ?? null,
    approvalBases: await approvalBasesOf(store, partition, workbench, reviews),
    excluded
  });
  return {
    candidate: candidate ?? null,
    current,
    reviews,
    members,
    excluded,
    aggregate,
    blockers: blockersOf(pull, candidate ?? null, current, aggregate)
  };
}

/** 调用者是不是 PR 作者且带 edit，或带 merge：能生成候选、关闭与重开。 */
const canSteer = (pull: TeamPull, caller: TeamMemberState) =>
  (caller.userId === pull.authorId && caller.permissions.includes('edit')) || caller.permissions.includes('merge');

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
 * 调用者此刻在这个 PR 上能用的入口：与批准、要求修改、撤销、合并、生成候选、关闭与重开的服务端裁决同一份条件。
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
  const reviewer = open && caller.permissions.includes('review');
  const approve =
    reviewer &&
    approvable(status) &&
    !status.excluded.has(caller.userId) &&
    teamListedInStages(workbench.policy, caller.userId) &&
    teamStageWaiting(workbench.policy, status.aggregate.stages, caller.userId).length === 0;
  return {
    generateCandidate: open && canSteer(pull, caller),
    approve,
    requestChanges:
      reviewer &&
      !authoredBy(pull, status.candidate, caller.userId) &&
      teamListedInStages(workbench.policy, caller.userId),
    dismiss:
      reviewer &&
      caller.permissions.includes('manage') &&
      !status.excluded.has(caller.userId) &&
      status.aggregate.changesRequestedBy.length > 0,
    merge: open && caller.permissions.includes('merge') && status.blockers.length === 0,
    close: open && canSteer(pull, caller),
    reopen: pull.state === 'closed' && canSteer(pull, caller)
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
    protection: teamProtectionOf(workbench.policy),
    viewer: {
      userId: caller.userId,
      permissions: caller.permissions,
      reviewRevision: teamReviewRevision(status.reviews, caller.userId),
      can: teamPullEntries(workbench, pull, status, caller)
    }
  };
}
