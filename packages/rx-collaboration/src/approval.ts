import type {
  CandidateSummary,
  Member,
  Policy,
  PullRequest,
  Review,
  Stage,
  StageProgress,
  Task,
  Thread
} from './model.js';

/**
 * 审批进度的纯规则：引擎裁决批准与合并时用它，浏览器展示 PR 详情时用同一份规则推导阻塞意见与阶段进度，
 * 两边看到的永远一致。`reviews` 是该 PR 的审核记录（按写入顺序），`members` 以成员 ID 为键。
 */

/** 某个审核者在 PR 上的最新审核版本号（撤销阻塞意见记在被撤销者名下）；没有审核过为 0。 */
export function reviewRevision(reviews: readonly Review[], prId: string, reviewerId: string): number {
  return reviews
    .filter(
      r =>
        r.prId === prId &&
        (r.decision === 'dismiss' ? r.dismissedReviewerId === reviewerId : r.reviewerId === reviewerId)
    )
    .reduce((revision, r) => Math.max(revision, r.revision), 0);
}
/** 成员此刻能否审核：仍是有效成员且有审核权限。`members` 以成员 ID 为键，只含有效成员时缺席即不能审核。 */
function canReview(members: Readonly<Record<string, Member>>, id: string): boolean {
  const member = Object.hasOwn(members, id) ? members[id] : undefined;
  return !!member?.active && member.permissions.includes('review');
}
/** 判定拦截项要读的审核记录的几项：所在的变更请求、审核者、结论与撤销的对象（ADMIN-US-290 阶段 C 的扩展钩子只有这几项）。 */
export type BlockingReview = Pick<Review, 'prId' | 'reviewerId' | 'decision' | 'dismissedReviewerId'>;
/** 一条分支上仍拦着合并的两类意见（{@link branchBlockers} 的结果），各项的 `prId` 就是它所在的变更请求。 */
export interface BranchBlockers<T, R extends BlockingReview = Review> {
  /** 仍生效的退回修改：每名审核者最近一次退回修改的那条记录，按审核者第一次成为拦截者的先后 */
  reviews: R[];
  /** 未解决的必须处理讨论，按输入的顺序 */
  threads: T[];
}
/**
 * 一条分支上仍拦着合并的退回修改与必须处理的讨论（ADMIN-US-262 AC#13，契约 C12「退回修改与必须处理的讨论按分支延续」）：撤回或关闭
 * 变更请求不清除它们，同一条分支上之后的变更请求照样被拦。退回修改按审核者计，取他在这条分支各条变更请求上的最近一次结论——退回修改让他
 * 成为拦截者，之后在任一条上的批准、或针对他的撤销（不论记在哪一条上）即解除；审核者被移除或失去审核权时照旧失效——他已无法自己撤回，
 * 撤销又要求同时有管理与审核权限，不失效就可能没人解得开。与批准不同，授权代次变化本身不让阻塞意见失效：仍能审核的人随时可以自己批准
 * 撤回它，阻塞意见不因授权调整被悄悄绕过。必须处理的讨论按线程计，未解决即有效。已合并的变更请求不参与（分支此时已是终态），
 * 不在 `prs` 里的变更请求（别的分支）上的记录也不算。
 *
 * @param members - 成员，以成员标识为键
 * @param prs - 这条分支名下的变更请求
 * @param reviews - 审核记录，按写入顺序（可含别的变更请求的）
 * @param threads - 讨论线程（可含别的变更请求的）
 * @returns 仍生效的退回修改与未解决的必须处理讨论
 */
export function branchBlockers<
  T extends Pick<Thread, 'prId' | 'required' | 'resolved'>,
  R extends BlockingReview = Review
>(
  members: Readonly<Record<string, Member>>,
  prs: readonly Pick<PullRequest, 'id' | 'status'>[],
  reviews: readonly R[],
  threads: readonly T[]
): BranchBlockers<T, R> {
  const counted = new Set(prs.filter(pr => pr.status !== 'merged').map(pr => pr.id));
  const active = new Map<string, R>();
  for (const review of reviews.filter(r => counted.has(r.prId))) {
    if (review.decision === 'request_changes') active.set(review.reviewerId, review);
    else active.delete(review.dismissedReviewerId ?? review.reviewerId);
  }
  return {
    reviews: [...active.values()].filter(review => canReview(members, review.reviewerId)),
    threads: threads.filter(thread => counted.has(thread.prId) && thread.required && !thread.resolved)
  };
}
/**
 * 来源链的深度上限（RV-01a239c809df74599b501219fa5b274d，100 层是主会话定的默认值）：按来源链判定拦截项时最多追溯这么多条来源分支（不含这条
 * 分支本身）。合并与一键合并的加载在取锁之前一次读出来源链、最多读到这一层，超过时偏保守地以 `limit` 拒绝（读不到的来源分支上可能还有拦截项）；
 * 读取同样读到这一层就停，写明来源链过长。另存本身不限深度；更新分支（接替登记，ADMIN-US-256）每次多一层，到上限时以 `limit` 拒绝，不登记
 * 一条永远无法合并的分支（默认做法，待产品确认）。改这个值要一并改拒绝与停用原因里写明的层数（「来源链过长（超过 100 层）」「来源链已达
 * 100 层上限」）。
 */
export const lineageLimit = 100;
/**
 * 一条分支在来源链上的上一条（ADMIN-US-262 AC#14、ADMIN-US-256）：另存所依据的分支（`originTaskId`），或被它接替的分支（`succeededFrom`）。
 * 一条分支至多有其中一项：另存不继承接替关系，接替分支没有另存来源。接替分支同样带着被接替分支上仍生效的退回修改与必须处理的讨论
 * （默认做法，待产品确认：否则「撤回 → 更新分支 → 在接替分支上送审或一键合并」就绕过了仍生效的退回修改）。
 *
 * @param task - 分支
 * @returns 上一条分支的标识；都没有时为 null
 */
export const originOf = (task: Pick<Task, 'originTaskId' | 'succeededFrom'>): string | null =>
  task.originTaskId ?? task.succeededFrom;
/**
 * 一条分支的来源链（ADMIN-US-262 AC#14，契约 C12「另存为新分支随之延续」；ADMIN-US-256 起也沿接替关系）：这条分支本身，再沿
 * {@link originOf} 依次是它另存所依据或接替的分支、那条分支的上一条……从近到远，每条只走一次。来源分支的记录不在 `tasks` 里时写到它为止
 * （它的来源无从得知）。最多追溯到第 {@link lineageLimit} + 1 条来源分支：多出的那一条只说明来源链超过了上限（{@link lineageTooLong}），
 * 不参与判定。
 *
 * @param tasks - 手边的分支，以分支标识为键
 * @param taskId - 分支
 * @returns 分支标识，从这条分支本身起
 */
export function lineageOf(
  tasks: Readonly<Record<string, Pick<Task, 'id' | 'originTaskId' | 'succeededFrom'>>>,
  taskId: string
): string[] {
  const chain = [taskId];
  let origin = Object.hasOwn(tasks, taskId) ? originOf(tasks[taskId]) : null;
  while (origin !== null && !chain.includes(origin) && chain.length <= lineageLimit + 1) {
    chain.push(origin);
    origin = Object.hasOwn(tasks, origin) ? originOf(tasks[origin]) : null;
  }
  return chain;
}
/**
 * 来源链（{@link lineageOf} 的结果）是否超过了深度上限：来源分支多于 {@link lineageLimit} 条。按来源链判定只看前 {@link lineageLimit} 条
 * 来源分支，超过时合并与一键合并以 `limit` 拒绝（RV-01a239c809df74599b501219fa5b274d）。
 *
 * @param chain - 来源链，从这条分支本身起
 * @returns 超过上限时为 true
 */
export const lineageTooLong = (chain: readonly string[]): boolean => chain.length > lineageLimit + 1;
/**
 * 一条分支连同它的来源链上仍拦着合并的退回修改与必须处理的讨论（ADMIN-US-262 AC#14，契约 C12「另存为新分支随之延续」）：另存出的新分支
 * 带着原分支上仍生效的拦截项。来源链上各条分支按 {@link branchBlockers} 分别判定、取并集——解除仍在原来那条分支的变更请求上进行，新分支上的
 * 批准不解除原分支上的退回修改。来源链上已合并的分支（有一条已合并的变更请求，终态）不参与；这条分支自己照旧按变更请求判定（已合并的那一条
 * 不参与，AC#13），升级前留下的、已合并分支上的其余几条仍拦着它们自己的合并。
 *
 * @param members - 成员，以成员标识为键
 * @param branches - 这条分支与来源链上各条分支名下的变更请求，从近到远（{@link lineageOf} 的顺序，这条分支在最前）
 * @param reviews - 审核记录，按写入顺序（可含别的变更请求的）
 * @param threads - 讨论线程（可含别的变更请求的）
 * @returns 仍生效的退回修改与未解决的必须处理讨论，各项的 `prId` 是它所在的变更请求
 */
export function lineageBlockers<
  T extends Pick<Thread, 'prId' | 'required' | 'resolved'>,
  R extends BlockingReview = Review
>(
  members: Readonly<Record<string, Member>>,
  branches: readonly (readonly Pick<PullRequest, 'id' | 'status'>[])[],
  reviews: readonly R[],
  threads: readonly T[]
): BranchBlockers<T, R> {
  const found = branches
    .filter((prs, index) => index === 0 || !prs.some(pr => pr.status === 'merged'))
    .map(prs => branchBlockers(members, prs, reviews, threads));
  return { reviews: found.flatMap(item => item.reviews), threads: found.flatMap(item => item.threads) };
}
/**
 * 审核资格排除名单上的类别（契约 C05 修订第 ① 项）：`author` 是变更请求作者（第一类）；`owner` 是来源分支的当前或历任所有者（第二类，
 * ADMIN-US-254，含它接替的各条原分支——接替时并入名单，ADMIN-US-257）；`version-author` 是来源分支上任一版本的作者（第三类，同上）；
 * `manual-value` 是当前合并预览带手动填写取值时它的生成者（第四类，只对这份预览）。
 */
export type ExclusionCategory = 'author' | 'owner' | 'version-author' | 'manual-value';
/** 成员在排除名单上的类别（{@link reviewExclusion} 的结果）；不在名单上为 null。 */
export type Exclusion = (memberId: string) => ExclusionCategory | null;
/** 审核资格要读的来源分支的三项（ADMIN-US-254）：当前所有者与状态行上的两份名单。 */
export type ReviewBranch = Pick<Task, 'ownerId' | 'pastOwners' | 'versionAuthors'>;
/**
 * 一条变更请求此刻的审核资格排除名单（ADMIN-US-254、ADMIN-US-263，契约 C05 修订第 ①、⑥ 项），服务端与浏览器共用同一份：变更请求作者；
 * 来源分支的当前与历任所有者；来源分支上任一版本的作者；当前合并预览的冲突选择里有手动填写（`custom`）时，这份预览的生成者
 * （`CandidateSummary.actorId`）——只做了「用主干的」「用分支的」二选一的预览不排除任何人。待接收的移交在接收之前不算所有者。第四类只对
 * 这份预览：再次推送、惰性重算或重新提交冲突选择产生新预览后，按新预览的生成者与取值重新判定。名单上的人的批准不计入任何阶段、批准被拒
 * （退回修改只拒第一至三类）、不在「还能批准的成员」与被请求审核的收件人里、不能撤销阻塞意见。同一人落在几类里时按类别的先后取第一类。
 *
 * @param pr - 变更请求
 * @param candidate - 它的当前合并预览；还没有时为 null（第四类为空）
 * @param branch - 来源分支
 * @returns 按成员给出类别的判定
 */
export function reviewExclusion(
  pr: Pick<PullRequest, 'authorId'>,
  candidate: Pick<CandidateSummary, 'resolutions' | 'actorId'> | null,
  branch: ReviewBranch
): Exclusion {
  const manual =
    candidate !== null && candidate.resolutions.some(resolution => resolution.choice === 'custom') ?
      candidate.actorId
    : null;
  return memberId => {
    if (memberId === pr.authorId) return 'author';
    if (memberId === branch.ownerId || branch.pastOwners.includes(memberId)) return 'owner';
    if (branch.versionAuthors.includes(memberId)) return 'version-author';
    return memberId === manual ? 'manual-value' : null;
  };
}
/** 成员在这个阶段合格（只看名单，不看权限）：阶段不指定审核人，或名单里有他。 */
const qualifies = (stage: Stage, memberId: string) => !stage.reviewers.length || stage.reviewers.includes(memberId);
/**
 * 成员是否列在某个审批阶段里（阶段不指定审核人，或名单里有他）：不在任何阶段名单里的成员既不能批准、也不能退回修改（`forbidden`，
 * ADMIN-US-216 的保证不变）。零个审批阶段（无需审核）时不限名单。只看名单，权限由调用方另查。
 *
 * @param policy - 审批策略
 * @param memberId - 成员
 * @returns 列在某个阶段里，或没有阶段时为 true
 */
export function listedInStages(policy: Policy, memberId: string): boolean {
  return !policy.stages.length || policy.stages.some(stage => qualifies(stage, memberId));
}
/**
 * 批准的门（ADMIN-US-263，取代 ADMIN-US-216 按手选阶段的校验）：成员在至少一个前置已完成的阶段合格才能批准；否则他在等的就是他合格的
 * 那几个阶段里尚未完成的前置阶段（保留 ADMIN-US-216 AC#1 的先后语义）。阶段已满时批准照常接受、暂不计入（AC#4 配置四），所以只看前置，
 * 不看是否已满。零个审批阶段时不用等。调用方先以 {@link listedInStages} 拒绝不在任何名单里的成员。
 *
 * @param policy - 审批策略
 * @param progress - 此刻的阶段进度（{@link stageAssignment}）
 * @param memberId - 要批准的成员
 * @returns 在等的阶段标识，按策略顺序、不重复；可以批准时为空
 */
export function stageWaiting(policy: Policy, progress: readonly StageProgress[], memberId: string): string[] {
  const complete = new Set(progress.filter(stage => stage.complete).map(stage => stage.id));
  const listed = policy.stages.filter(stage => qualifies(stage, memberId));
  if (listed.some(stage => stage.after.every(id => complete.has(id)))) return [];
  const waiting = new Set(listed.flatMap(stage => stage.after.filter(id => !complete.has(id))));
  return policy.stages.filter(stage => waiting.has(stage.id)).map(stage => stage.id);
}
export type ApprovalBases = Readonly<Record<string, Pick<CandidateSummary, 'approvalBaseId'>>>;
type ApprovalCandidate = Pick<CandidateSummary, 'id' | 'approvalBaseId'>;

/**
 * 一次批准是否对当前候选有效：批准的就是这个候选、审核者仍是有审核权的有效成员，且授权代次没有变过（授权变更后旧批准作废）。
 * 审核者是否在排除名单上（含作者）另由 {@link Exclusion} 判定。
 */
function validApproval(
  members: Readonly<Record<string, Member>>,
  candidate: ApprovalCandidate,
  review: Review,
  bases?: ApprovalBases
): boolean {
  const approvalBaseId =
    review.candidateId ? (bases?.[review.candidateId]?.approvalBaseId ?? review.candidateId) : null;
  const samePreview = review.candidateId === candidate.id;
  const sameBase =
    bases !== undefined && candidate.approvalBaseId !== undefined && approvalBaseId === candidate.approvalBaseId;
  return (
    review.decision === 'approve' &&
    (samePreview || sameBase) &&
    canReview(members, review.reviewerId) &&
    members[review.reviewerId].generation === review.generation
  );
}
/**
 * 每名审核者在这条变更请求上的最新一条结论（批准或退回修改；撤销别人的阻塞意见记在撤销者名下，不是他的结论）是对当前候选的有效批准、
 * 且他不在排除名单上的，按这条结论被服务端接受的先后（审核记录的写入顺序）。
 */
function latestApprovals(
  members: Readonly<Record<string, Member>>,
  reviews: readonly Review[],
  pr: Pick<PullRequest, 'id'>,
  candidate: ApprovalCandidate,
  excluded: Exclusion,
  bases?: ApprovalBases
): string[] {
  const latest = new Map<string, number>();
  reviews.forEach((review, index) => {
    if (review.prId === pr.id && review.decision !== 'dismiss') latest.set(review.reviewerId, index);
  });
  return [...latest.values()]
    .sort((a, b) => a - b)
    .map(index => reviews[index])
    .filter(review => validApproval(members, candidate, review, bases) && excluded(review.reviewerId) === null)
    .map(review => review.reviewerId);
}
/**
 * 一份批准此刻能进的阶段：前置已完成、本人合格、尚未满员的阶段里，名单指定了本人的优先，其次是最靠前的一个（C05 修订第 ② 项）。
 * 没有能进的阶段时为 undefined。
 */
function seatFor(stages: readonly Stage[], counted: ReadonlyMap<string, readonly string[]>, memberId: string) {
  const full = (stage: Stage) => counted.get(stage.id)!.length >= stage.minimum;
  const complete = new Set(stages.filter(full).map(stage => stage.id));
  const open = stages.filter(
    stage => !full(stage) && qualifies(stage, memberId) && stage.after.every(id => complete.has(id))
  );
  return open.find(stage => stage.reviewers.includes(memberId)) ?? open[0];
}
/** 批准归入阶段的结果（{@link stageAssignment}）。 */
export interface StageAssignment {
  /** 各阶段的进度（含计入的审核者），按策略顺序 */
  stages: StageProgress[];
  /** 计入阶段的批准：审核者 → 阶段标识 */
  assigned: ReadonlyMap<string, string>;
  /** 有效、但暂不计入任何阶段的批准的审核者，按接受顺序（AC#4 配置四：他合格、前置已完成的阶段都已满） */
  uncounted: string[];
}
/**
 * 批准归入阶段（ADMIN-US-263 AC#4，契约 C05 修订第 ② 项）：归入是推导，不写在审核行上，服务端的合并校验与浏览器的清单用同一份。
 * 每名审核者只取他在这条变更请求上的最新一条结论，是对当前候选的有效批准、且他不在排除名单上的才参与；按服务端接受的先后逐条归入
 * 一个阶段——前置已完成、本人合格、尚未满员的阶段里，名单指定了本人的优先，其次是最靠前的（{@link seatFor}，每归入一条就重算前置
 * 是否完成）。一轮下来有阶段因此完成时，再给还没归入的批准找位置，直到一轮没有变化。每名审核者的批准至多计入一个阶段。有人的批准
 * 失效（撤权、任何针对他的成员命令使授权代次变化、进了排除名单）后，后面的批准按同一规则自动补位，不需要任何人重新操作。结果只取决于
 * 审核记录的先后与此刻的成员、策略和预览：同一份输入在服务端与浏览器得出同一个归入。
 *
 * @param policy - 审批策略
 * @param members - 成员，以成员标识为键
 * @param reviews - 审核记录，按写入顺序（可含别的变更请求的）
 * @param pr - 变更请求
 * @param candidate - 它的当前候选：只认针对它的批准
 * @param excluded - 排除名单（{@link reviewExclusion}）
 * @returns 各阶段进度、计入的批准与暂不计入的批准
 */
export function stageAssignment(
  policy: Policy,
  members: Readonly<Record<string, Member>>,
  reviews: readonly Review[],
  pr: Pick<PullRequest, 'id'>,
  candidate: ApprovalCandidate,
  excluded: Exclusion,
  bases?: ApprovalBases
): StageAssignment {
  const approvals = latestApprovals(
    members,
    reviews,
    pr,
    candidate,
    excluded,
    policy.keepApprovals ? bases : undefined
  );
  const counted = new Map(policy.stages.map(stage => [stage.id, [] as string[]]));
  const assigned = new Map<string, string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const reviewerId of approvals.filter(id => !assigned.has(id))) {
      const stage = seatFor(policy.stages, counted, reviewerId);
      if (stage === undefined) continue;
      counted.get(stage.id)!.push(reviewerId);
      assigned.set(reviewerId, stage.id);
      changed = true;
    }
  }
  return {
    stages: policy.stages.map(stage => {
      const approverIds = counted.get(stage.id)!;
      return {
        id: stage.id,
        name: stage.name,
        minimum: stage.minimum,
        approved: approverIds.length,
        approverIds,
        complete: approverIds.length >= stage.minimum
      };
    }),
    assigned,
    uncounted: approvals.filter(id => !assigned.has(id))
  };
}
/**
 * 各个未完成的阶段里还能批准的成员（ADMIN-US-263：清单的「还能批准的成员」与「后续阶段可以审核了」的收件人）：有效、持有审核权、不在
 * 排除名单上（含第四类）、在该阶段合格，且还没有有效批准——已计入某个阶段的不再列，已接受而暂不计入的也不列（阶段一有空位他的批准自动
 * 补上，不用再批）。不论前置阶段是否完成都列出；为空即这一阶段此刻没有可以批准此变更的成员。
 *
 * @param policy - 审批策略
 * @param members - 成员，以成员标识为键
 * @param assignment - 此刻的归入（{@link stageAssignment}）
 * @param excluded - 排除名单（{@link reviewExclusion}）
 * @returns 未完成阶段的标识 → 成员标识（按成员的顺序），按策略顺序
 */
export function approvableBy(
  policy: Policy,
  members: Readonly<Record<string, Member>>,
  assignment: StageAssignment,
  excluded: Exclusion
): Record<string, string[]> {
  const approved = new Set([...assignment.assigned.keys(), ...assignment.uncounted]);
  const ready = Object.keys(members).filter(id => canReview(members, id) && excluded(id) === null && !approved.has(id));
  const complete = new Set(assignment.stages.filter(stage => stage.complete).map(stage => stage.id));
  return Object.fromEntries(
    policy.stages
      .filter(stage => !complete.has(stage.id))
      .map(stage => [stage.id, ready.filter(id => qualifies(stage, id))])
  );
}
/** 改计入的出路（{@link reassignment}）：`reapprove` 是他现在再批准一次即改计入，`another` 是那个阶段另有一名合格成员先批准、他再批准一次。 */
export type Reassignment = 'reapprove' | 'another';
/**
 * 批准已计入别的阶段的审核者能否改计入阶段 `stageId`（ADMIN-US-263 AC#4 配置四的出路，变更请求页阶段行的说明）：按同一份归入规则
 * （{@link stageAssignment}）推演，不另立一套计数——在审核记录后面补上假设的批准再归入一次，看他是否落在这一阶段。他现在再批准一次就
 * 改计入时为 `reapprove`（例如那个阶段已有别人的批准在等空位）；要那个阶段另有一名合格成员（有效、持有审核权、不在排除名单上、在那个
 * 阶段合格、还没有有效批准）先批准、他再批准一次才改计入时为 `another`；照做也改不过来时为 null——那个阶段还差不止一人、没有别的合格
 * 成员能补上、或这一阶段另有前置阶段没完成。他没有计入任何阶段、或已计入这一阶段时也为 null。
 *
 * @param policy - 审批策略
 * @param members - 成员，以成员标识为键
 * @param reviews - 审核记录，按写入顺序（可含别的变更请求的）
 * @param pr - 变更请求
 * @param candidate - 它的当前候选
 * @param excluded - 排除名单（{@link reviewExclusion}）
 * @param reviewerId - 已计入别的阶段的审核者
 * @param stageId - 想让他改计入的阶段
 * @returns 出路；没有时为 null
 */
export function reassignment(
  policy: Policy,
  members: Readonly<Record<string, Member>>,
  reviews: readonly Review[],
  pr: Pick<PullRequest, 'id'>,
  candidate: ApprovalCandidate,
  excluded: Exclusion,
  reviewerId: string,
  stageId: string,
  bases?: ApprovalBases
): Reassignment | null {
  const now = stageAssignment(policy, members, reviews, pr, candidate, excluded, bases);
  const from = now.assigned.get(reviewerId);
  if (from === undefined || from === stageId) return null;
  const approval = (id: string): Review => ({
    id: `assumed:${id}`,
    source: null,
    prId: pr.id,
    reviewerId: id,
    candidateId: candidate.id,
    stageId: '',
    decision: 'approve',
    generation: members[id].generation,
    revision: 0,
    reason: '',
    at: 0
  });
  const lands = (...ids: string[]) =>
    stageAssignment(policy, members, [...reviews, ...ids.map(approval)], pr, candidate, excluded, bases).assigned.get(
      reviewerId
    ) === stageId;
  if (lands(reviewerId)) return 'reapprove';
  const elsewhere = policy.stages.find(stage => stage.id === from)!;
  const approved = new Set([...now.assigned.keys(), ...now.uncounted]);
  const others = Object.keys(members).filter(
    id => !approved.has(id) && canReview(members, id) && excluded(id) === null && qualifies(elsewhere, id)
  );
  return others.some(id => lands(id, reviewerId)) ? 'another' : null;
}
/** 全部阶段放在一起、一人只计一个阶段时能否凑齐（{@link stageCoverage}）。 */
export interface StageCoverage {
  /** 全部阶段所需的人次：各阶段所需人数之和 */
  seats: number;
  /** 一人只计一个阶段时至多凑得出的人次 */
  matched: number;
  /** 关键成员：凑得齐时，少了他就凑不齐的合格审核者（按成员的顺序）；凑不齐时为空 */
  critical: string[];
}
/**
 * 让阶段 `index` 上的某个已占位者换到另一个还没走过的阶段，空出一个位置（增广路径的一步，{@link augment}）。
 */
function relocate(stages: readonly Stage[], holders: string[][], index: number, visited: Set<number>): boolean {
  const moved = holders[index].findIndex(other => augment(stages, holders, other, visited));
  if (moved < 0) return false;
  holders[index].splice(moved, 1);
  return true;
}
/**
 * 给成员找一个位置（Kuhn 增广路径，每个阶段按所需人数算名额）：他合格的阶段里有空位就进；没有空位时让那里的某个占位者改去别的阶段。
 * `visited` 是这一次增广已经走过的阶段，每个至多走一次。
 */
function augment(stages: readonly Stage[], holders: string[][], memberId: string, visited: Set<number>): boolean {
  for (const [index, stage] of stages.entries()) {
    if (visited.has(index) || !qualifies(stage, memberId)) continue;
    visited.add(index);
    if (holders[index].length < stage.minimum || relocate(stages, holders, index, visited)) {
      holders[index].push(memberId);
      return true;
    }
  }
  return false;
}
/** 一人只计一个阶段时至多凑得出的人次（阶段名额与合格审核者的最大匹配）。 */
function maximumMatching(stages: readonly Stage[], reviewers: readonly string[]): number {
  const holders = stages.map((): string[] => []);
  for (const id of reviewers) augment(stages, holders, id, new Set());
  return holders.reduce((sum, ids) => sum + ids.length, 0);
}
/**
 * 「主干保护」页的「合格审核者不足」按一人只计一个阶段判断（ADMIN-US-263，ADMIN-US-243 AC#5 的第三种情形改口径）：把全部阶段放在一起，
 * 每个阶段按所需人数拆成名额，求合格审核者（有效、持有审核权、在名单内或阶段不指定审核人）与名额的最大匹配。它与批准归入共用资格判定，
 * 但不依赖批准的先后，所以只报配置本身凑不齐的情形；凑得齐时另给出关键成员——他自己发起的变更请求（不能审核自己的）凑不齐全部阶段。
 * 规模是名额数乘成员数，阶段至多 20 个。
 *
 * @param stages - 审批阶段
 * @param members - 成员，以成员标识为键
 * @returns 所需人次、至多凑得出的人次与关键成员
 */
export function stageCoverage(stages: readonly Stage[], members: Readonly<Record<string, Member>>): StageCoverage {
  const seats = stages.reduce((sum, stage) => sum + stage.minimum, 0);
  const reviewers = Object.keys(members).filter(id => canReview(members, id));
  const matched = maximumMatching(stages, reviewers);
  if (matched < seats) return { seats, matched, critical: [] };
  return {
    seats,
    matched,
    critical: reviewers.filter(
      id =>
        maximumMatching(
          stages,
          reviewers.filter(other => other !== id)
        ) < seats
    )
  };
}
/**
 * 此刻能批准这条变更请求的成员（ADMIN-US-262「被请求审核」的收件人，契约 C05、C07）：有效、持有审核权、不在排除名单内（{@link reviewExclusion}：
 * 作者与当前预览带手动填写时它的生成者），并在某个前置已完成的阶段合格（阶段不指定审核人，或名单里有他）。前置是否完成按批准归入
 * （{@link stageAssignment}）算。送审与重新打开时预览是新的、还没有批准，所以就是在没有前置的阶段合格的成员；只在后续阶段合格的审核者等
 * 前置阶段完成（ADMIN-US-263 的「后续阶段可以审核了」）。分支的历任所有者与版本作者随 ADMIN-US-254 并入排除名单。零个审批阶段（无需审核）
 * 时不需要批准，没有人。
 *
 * @param policy - 审批策略
 * @param members - 成员，以成员标识为键
 * @param reviews - 这条变更请求的审核记录（按写入顺序）
 * @param pr - 变更请求
 * @param candidate - 它的当前预览：前置阶段是否完成按针对这份预览的有效批准算，第四类按它的冲突选择与生成者判定
 * @param branch - 来源分支（第二、三类）
 * @returns 成员标识，按成员的顺序
 */
export function approversNow(
  policy: Policy,
  members: Readonly<Record<string, Member>>,
  reviews: readonly Review[],
  pr: PullRequest,
  candidate: Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId'>,
  branch: ReviewBranch
): string[] {
  const excluded = reviewExclusion(pr, candidate, branch);
  const complete = new Set(
    stageAssignment(policy, members, reviews, pr, candidate, excluded)
      .stages.filter(stage => stage.complete)
      .map(stage => stage.id)
  );
  const open = policy.stages.filter(stage => stage.after.every(id => complete.has(id)));
  return Object.keys(members).filter(
    id => canReview(members, id) && excluded(id) === null && open.some(stage => qualifies(stage, id))
  );
}
/**
 * 在这条变更请求上给过结论的审核者（ADMIN-US-262「有新版本」的收件人，契约 C07「我批准或退回过的变更请求有了新版本」）：
 * 批准或退回修改过、此刻仍能审核的成员，每人一次。撤销别人的阻塞意见记在撤销者名下，但不是他对这条变更请求的结论，不算。
 *
 * @param members - 成员，以成员标识为键
 * @param reviews - 审核记录（按写入顺序，可含别的变更请求）
 * @param prId - 变更请求标识
 * @returns 成员标识，按第一次给出结论的顺序
 */
export function concludedReviewers(
  members: Readonly<Record<string, Member>>,
  reviews: readonly Review[],
  prId: string
): string[] {
  const concluded = reviews
    .filter(review => review.prId === prId && review.decision !== 'dismiss')
    .map(review => review.reviewerId);
  return [...new Set(concluded)].filter(id => canReview(members, id));
}
/**
 * 当前候选在各审批阶段的进度（ADMIN-US-263 起按批准归入阶段，{@link stageAssignment}）：排除名单按这条变更请求与这份候选判定
 * （{@link reviewExclusion}）。审核行上的 `stageId` 不再参与计数。
 *
 * @param policy - 审批策略
 * @param members - 成员，以成员标识为键
 * @param reviews - 审核记录，按写入顺序（可含别的变更请求的）
 * @param pr - 变更请求
 * @param candidate - 它的当前候选
 * @param branch - 来源分支（第二、三类）
 * @returns 各阶段进度，按策略顺序
 */
export function stageProgress(
  policy: Policy,
  members: Readonly<Record<string, Member>>,
  reviews: readonly Review[],
  pr: PullRequest,
  candidate: Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId' | 'approvalBaseId'>,
  branch: ReviewBranch,
  bases?: ApprovalBases
): StageProgress[] {
  return stageAssignment(policy, members, reviews, pr, candidate, reviewExclusion(pr, candidate, branch), bases).stages;
}
