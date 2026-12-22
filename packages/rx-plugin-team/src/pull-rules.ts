/**
 * @fileoverview 数据 PR 的审核聚合（US-322，Admin 协作契约 C05）：纯规则，服务端裁决批准与合并、客户端显示入口用同一份。
 *
 * @remarks
 * - 每名审核者只有他在这个 PR 上最新的一条结论（批准或要求修改）参与；撤销别人的要求修改记在撤销者名下，不是他的结论。
 * - 要求修改阻塞合并，直到他本人批准（批准只在候选可批准时接受）或有 manage 与 review 的成员撤销；新候选不自动清除它，
 *   审核者失去审核权之后它照样阻塞（C05：遗留的要求修改仍待显式解除）；命令入口打开 `onlyActiveReviewersBlock` 时，它在审核者
 *   不再是带 review 的有效成员期间不阻塞，只是权限代次变了不算，恢复审核权之后重新阻塞。
 * - 批准只在这些条件都成立时计数：针对当前候选（开了「保留已有批准」时，也可以针对批准归属相同的旧候选）；审核者此刻仍是带
 *   review 的有效成员、权限代次与批准时相同；不在回避名单上（作者、来源提交的作者、当前候选上手动填写取值的人）。
 * - 有效批准按服务端接受的先后逐条归入阶段（US-337，与 Admin `approval.ts` 的 `seatFor` 同一顺序）：只能进前置都已凑齐的阶段，
 *   没有前置的阶段同时入座；在合格、未满员的阶段里，名单指定了本人的优先，其次是最靠前的一个；一人只计一个阶段。归入是推导，
 *   不写在审核记录上。旧形状的规则按先后推出前置（{@link teamApprovalStagesOf}），即前一阶段凑齐之后才能进后一阶段。
 */
import {
  teamApprovalStagesOf,
  type TeamApprovalStage,
  type TeamCandidate,
  type TeamMergePolicy,
  type TeamPull,
  type TeamResolvedApprovalStage,
  type TeamReview,
  type TeamStageProgress
} from './pull-protocol.js';

/**
 * 一名有效成员此刻的权限与代次（邮箱已验证、启用、带 read 的成员才在其中）。
 *
 * @public
 */
export interface TeamMemberState {
  readonly userId: string;
  readonly permissions: readonly string[];
  readonly generation: number;
}

/**
 * 审核聚合的输入。
 *
 * @public
 */
export interface TeamReviewAggregateInput {
  readonly policy: TeamMergePolicy;
  /** 这个 PR 的审核记录，按服务端接受的顺序 */
  readonly reviews: readonly TeamReview[];
  /** 有效成员，以用户标识为键 */
  readonly members: ReadonlyMap<string, TeamMemberState>;
  /** 当前候选的标识与批准归属；没有候选时为 `null` */
  readonly candidate: Pick<TeamCandidate, 'candidateId' | 'approvalBase'> | null;
  /** 审核记录里出现的候选 → 它们的批准归属（只在开了「保留已有批准」时用） */
  readonly approvalBases: ReadonlyMap<string, string>;
  /** 回避名单 */
  readonly excluded: ReadonlySet<string>;
  /** 只算此刻还能审核的人的要求修改（{@link teamCanReview}）；默认关，失去审核权的审核者留下的照样算 */
  readonly onlyActiveReviewersBlock?: boolean;
}

/**
 * 审核聚合的结果。
 *
 * @public
 */
export interface TeamReviewAggregate {
  /** 仍生效的要求修改的审核者，按他们成为阻塞者的先后；打开 `onlyActiveReviewersBlock` 时不含此刻不能审核的人 */
  readonly changesRequestedBy: readonly string[];
  /** 各阶段的进度，按规则里的顺序 */
  readonly stages: readonly TeamStageProgress[];
  /** 全部阶段都凑齐了（零个阶段时为 `true`） */
  readonly approved: boolean;
}

/**
 * 成员此刻能不能审核：有效成员且带 review。
 *
 * @param members - 有效成员
 * @param userId - 用户
 * @returns 能时为 `true`
 *
 * @public
 */
export const teamCanReview = (members: ReadonlyMap<string, TeamMemberState>, userId: string): boolean =>
  members.get(userId)?.permissions.includes('review') ?? false;

/**
 * 回避名单（不能批准、不能撤销阻塞意见）：PR 作者、来源提交的作者，以及当前候选上手动填写了取值时它的生成者。
 *
 * @param pull - PR
 * @param candidate - 当前候选；没有时为 `null`
 * @returns 用户标识的集合
 *
 * @public
 */
export function teamExcluded(
  pull: Pick<TeamPull, 'authorId'>,
  candidate: Pick<TeamCandidate, 'sourceAuthors' | 'resolutions' | 'createdBy'> | null
): Set<string> {
  const excluded = new Set([pull.authorId, ...(candidate?.sourceAuthors ?? [])]);
  if (candidate?.resolutions.some(resolution => resolution.choice === 'custom')) excluded.add(candidate.createdBy);
  return excluded;
}

/**
 * 某名审核者在这个 PR 上的审核修订号：他的结论条数加上撤销他的条数。审核时带上它作为预期值，并发的旧请求被拒。
 *
 * @param reviews - 审核记录
 * @param userId - 审核者
 * @returns 修订号；从没审核过为 0
 *
 * @public
 */
export const teamReviewRevision = (reviews: readonly TeamReview[], userId: string): number =>
  reviews.filter(review =>
    review.verdict === 'dismiss' ? review.dismissedReviewerId === userId : review.reviewerId === userId
  ).length;

/**
 * 仍生效的要求修改：按记录顺序，要求修改成为阻塞者，之后他本人的批准或针对他的撤销解除。打开 `onlyActiveReviewersBlock` 时去掉此刻
 * 不能审核的人；记录照旧在，他恢复审核权之后重新算。
 */
function changesRequested({ reviews, members, onlyActiveReviewersBlock }: TeamReviewAggregateInput): string[] {
  const active = new Set<string>();
  for (const review of reviews) {
    if (review.verdict === 'request_changes') active.add(review.reviewerId);
    else active.delete(review.dismissedReviewerId ?? review.reviewerId);
  }
  return onlyActiveReviewersBlock === true ? [...active].filter(userId => teamCanReview(members, userId)) : [...active];
}

/** 一条批准此刻还算不算数。 */
function counts(review: TeamReview, input: TeamReviewAggregateInput): boolean {
  const { candidate, members, policy } = input;
  if (review.verdict !== 'approve' || candidate === null || review.candidateId === null) return false;
  const base = policy.keepApprovals ? input.approvalBases.get(review.candidateId) : undefined;
  const bound = review.candidateId === candidate.candidateId || base === candidate.approvalBase;
  const member = members.get(review.reviewerId);
  return (
    bound &&
    member !== undefined &&
    member.permissions.includes('review') &&
    member.generation === review.generation &&
    !input.excluded.has(review.reviewerId)
  );
}

/**
 * 某名审核者此刻有没有一份还算数的批准（US-342 审核收件箱里的「已批准」）：他在这个 PR 上最新的结论（撤销别人的不算）是批准，
 * 且按 {@link aggregateTeamReviews} 的同一条件计数——针对当前候选（开了「保留已有批准」时也可以是批准归属相同的旧候选）、他此刻
 * 仍是带 review 的有效成员、权限代次与批准时相同、不在回避名单上。阶段已满时多出来的批准不归入阶段，但照样算他批准过。
 *
 * @param input - 见 {@link TeamReviewAggregateInput}
 * @param userId - 审核者
 * @returns 有还算数的批准时为 `true`
 */
export function teamApprovedBy(input: TeamReviewAggregateInput, userId: string): boolean {
  const latest = input.reviews.filter(review => review.verdict !== 'dismiss' && review.reviewerId === userId).at(-1);
  return latest !== undefined && counts(latest, input);
}

/** 每名审核者最新的结论里，还算数的批准者，按接受的先后。 */
function validApprovers(input: TeamReviewAggregateInput): string[] {
  const latest = new Map<string, TeamReview>();
  for (const review of input.reviews) if (review.verdict !== 'dismiss') latest.set(review.reviewerId, review);
  return [...latest.values()]
    .sort((a, b) => a.seq - b.seq)
    .filter(review => counts(review, input))
    .map(review => review.reviewerId);
}

/** 成员在这个阶段合格（只看名单）：阶段不指定审核人，或名单里有他。 */
const qualifies = (stage: TeamApprovalStage, userId: string) =>
  stage.reviewers.length === 0 || stage.reviewers.includes(userId);

/**
 * 每个阶段直接或间接的前置，以阶段下标表示、按规则里的顺序。`after` 只引用排在前面的阶段，所以按顺序一遍就能算完；
 * 引用了不在它前面的标识（解析会拒绝这样的规则）不算前置。
 */
function prerequisitesOf(stages: readonly TeamResolvedApprovalStage[]): number[][] {
  const result: number[][] = [];
  for (const [index, stage] of stages.entries()) {
    const direct = stages.slice(0, index).flatMap((earlier, at) => (stage.after.includes(earlier.id) ? [at] : []));
    const all = new Set(direct.flatMap(at => [...result[at], at]));
    result.push([...all].sort((a, b) => a - b));
  }
  return result;
}

/** 一份批准此刻能进的阶段：前置都已凑齐、本人合格、未满员；名单指定了本人的优先，其次最靠前的。没有时为 -1。 */
function seatFor(
  stages: readonly TeamResolvedApprovalStage[],
  prerequisites: readonly (readonly number[])[],
  seated: readonly string[][],
  userId: string
): number {
  const full = stages.map((stage, index) => seated[index].length >= stage.minimum);
  const open = stages.flatMap((stage, index) =>
    !full[index] && qualifies(stage, userId) && prerequisites[index].every(at => full[at]) ? [index] : []
  );
  return open.find(index => stages[index].reviewers.includes(userId)) ?? open[0] ?? -1;
}

/** 一个阶段的进度：规则的阶段带标识时连同标识、前置与在等的阶段（US-337），旧形状照旧只有名字、人数、批准者与是否凑齐。 */
function progressOf(
  given: TeamApprovalStage,
  stage: TeamResolvedApprovalStage,
  approverIds: string[],
  waiting: string[]
): TeamStageProgress {
  const complete = approverIds.length >= stage.minimum;
  const { id, name, minimum, after } = stage;
  if (given.id === undefined) return { name, minimum, approverIds, complete };
  return { id, name, minimum, after, approverIds, complete, waiting };
}

/**
 * 聚合一个 PR 的审核：仍生效的要求修改、各阶段的进度与是否凑齐。
 *
 * @param input - 见 {@link TeamReviewAggregateInput}
 * @returns 见 {@link TeamReviewAggregate}
 *
 * @public
 */
export function aggregateTeamReviews(input: TeamReviewAggregateInput): TeamReviewAggregate {
  const stages = teamApprovalStagesOf(input.policy);
  const prerequisites = prerequisitesOf(stages);
  const seated = stages.map((): string[] => []);
  const pending = validApprovers(input);
  let changed = true;
  while (changed) {
    changed = false;
    for (const userId of [...pending]) {
      const index = seatFor(stages, prerequisites, seated, userId);
      if (index < 0) continue;
      seated[index].push(userId);
      pending.splice(pending.indexOf(userId), 1);
      changed = true;
    }
  }
  const full = stages.map((stage, index) => seated[index].length >= stage.minimum);
  const progress = stages.map((stage, index) => {
    const waiting = prerequisites[index].filter(at => !full[at]).map(at => stages[at].id);
    return progressOf(input.policy.stages[index], stage, seated[index], waiting);
  });
  return {
    changesRequestedBy: changesRequested(input),
    stages: progress,
    approved: progress.every(stage => stage.complete)
  };
}

/**
 * 批准的门：成员要在某个「前置都已凑齐」的阶段合格才能批准（阶段已满时批准照常接受、暂不计入，所以只看前置）；否则交回他在等的
 * 阶段——他合格的第一个阶段直接或间接的前置里还没凑齐的，按规则里的顺序（US-337）。旧形状的规则按先后推出前置，交回的就是从第一个
 * 没凑齐的阶段到他合格的第一个阶段之前的那几个阶段名，与之前相同。零个阶段、或他不在任何名单里时不用等（后者由
 * {@link teamListedInStages} 另行拒绝）。
 *
 * @param policy - 合并规则
 * @param progress - 此刻的阶段进度（{@link aggregateTeamReviews}），按规则里的顺序
 * @param userId - 要批准的成员
 * @returns 在等的阶段标识（旧形状即阶段名）；可以批准时为空
 *
 * @public
 */
export function teamStageWaiting(
  policy: TeamMergePolicy,
  progress: readonly TeamStageProgress[],
  userId: string
): string[] {
  const stages = teamApprovalStagesOf(policy);
  const prerequisites = prerequisitesOf(stages);
  const waitingOf = (index: number) => prerequisites[index].filter(at => !progress[at].complete);
  const listed = stages.flatMap((stage, index) => (qualifies(stage, userId) ? [index] : []));
  const [first] = listed;
  if (first === undefined || listed.some(index => waitingOf(index).length === 0)) return [];
  return waitingOf(first).map(at => stages[at].id);
}

/**
 * 成员是否列在某个审批阶段里：不在任何阶段名单里的成员不能批准。零个阶段时不限。
 *
 * @param policy - 合并规则
 * @param userId - 成员
 * @returns 列在某个阶段里，或没有阶段时为 `true`
 *
 * @public
 */
export const teamListedInStages = (policy: TeamMergePolicy, userId: string): boolean =>
  policy.stages.length === 0 || policy.stages.some(stage => qualifies(stage, userId));
