/**
 * 合并条件：一份规则，两处使用（ADMIN-US-263 步骤一，AC#2）。服务端的合并校验（`server/governance.ts` 的 `mergeGuards()`）按这份有序列表里
 * 第一项未满足的条件拒绝，浏览器的合并条件清单与「合并到主干」的停用原因用同一份列表画，两边报的永远是同一项。
 *
 * @remarks
 * 放在 `src/` 而不是 `client/`，做法同 `approval.ts`、`preview.ts`：服务端也引用它。纯函数，不读写任何存储；入参是调用方已经读到的数据，
 * 服务端取引擎的局部状态，浏览器取团队页与变更请求详情。拦截项（退回修改与必须处理的讨论）两边各按自己的读取推导（服务端
 * `branchBlocking()`，浏览器 `reader.ts` 的治理状态），规则都在 `approval.ts` 的 `lineageBlockers()`。
 */
import { lineageLimit, stageProgress, type ApprovalBases, type BranchBlockers, type ReviewBranch } from './approval.js';
import type {
  BlockingRequest,
  BlockingThread,
  CandidateSummary,
  Check,
  Member,
  Policy,
  PullRequest,
  PullRequestDetail,
  Review,
  StageProgress
} from './model.js';
import { previewCurrent, type PreviewNow } from './preview.js';

/**
 * 合并条件的键，顺序就是服务端合并校验的顺序：变更请求在审核中 → 合并预览是当前的 → 没有未解决的冲突 → 检查通过 → 预览有改动 →
 * 来源链没有超过深度上限 → 没有未解除的退回修改 → 必须处理的讨论都已解决 → 各审批阶段满足。
 */
export const conditionKeys = [
  'status',
  'preview',
  'conflicts',
  'checks',
  'changes',
  'lineage',
  'blockers',
  'threads',
  'stages'
] as const;
/** 合并条件的键。 */
export type ConditionKey = (typeof conditionKeys)[number];
/** 一项条件的状态：已满足、未满足，或等待中（排在它前面的条件未满足，或判定它要的数据还没读到）。 */
export type ConditionState = 'met' | 'unmet' | 'waiting';
/** 拦截项在哪：就在这条变更请求上、同一条分支的另一条变更请求上，或来源链上某条分支的变更请求上。 */
export type BlockingPlace = 'here' | 'branch' | 'origin';

/** 各项条件的参数：清单据此写明原因，服务端拒绝时据此给出详情。 */
export interface ConditionParams {
  /** 变更请求此刻的状态 */
  status: { status: PullRequest['status'] };
  /** 合并预览不是当前的原因：还没有（或给的不是它当前的那份）为 `missing`，已过期为 `stale`；是当前的为 null */
  preview: { reason: 'missing' | 'stale' | null };
  /** 未解决的冲突数 */
  conflicts: { count: number };
  /** 未通过的检查 */
  checks: { checks: Check[] };
  /** 合并预览的改动数 */
  changes: { count: number };
  /** 来源链的深度上限（来源分支条数） */
  lineage: { limit: number };
  /** 仍生效的退回修改：审核者、所在的变更请求与位置 */
  blockers: { reviews: { reviewerId: string; prId: string; place: BlockingPlace }[] };
  /** 未解决的必须处理讨论：线程、所在的变更请求与位置 */
  threads: { threads: { id: string; prId: string; place: BlockingPlace }[] };
  /** 当前合并预览在各审批阶段的进度 */
  stages: { stages: StageProgress[] };
}
/** 判定过的一项条件：已满足或未满足，带参数。 */
export type EvaluatedCondition = {
  [K in ConditionKey]: { readonly key: K; readonly state: 'met' | 'unmet'; readonly params: ConditionParams[K] };
}[ConditionKey];
/** 等待中的一项条件：没有判定，所以没有参数。 */
export interface WaitingCondition {
  readonly key: ConditionKey;
  readonly state: 'waiting';
  readonly params: null;
}
/** 合并条件列表里的一项。 */
export type MergeCondition = EvaluatedCondition | WaitingCondition;

/** 判定合并条件要的数据：服务端取引擎的局部状态，浏览器取团队页与变更请求详情。 */
export interface MergeConditionInput {
  /** 变更请求 */
  readonly pr: PullRequest;
  /** 它当前的合并预览（`pr.candidateId` 那一份）；没有，或还没读到时为 null */
  readonly candidate: CandidateSummary | null;
  /** 当前合并预览的改动数；还不知道（浏览器还没读到预览内容）时为 null */
  readonly changeCount: number | null;
  /** 此刻的来源分支头、主干头、策略修订与数据模式版本 */
  readonly now: PreviewNow;
  /** 审批策略 */
  readonly policy: Policy;
  /** 成员，以成员标识为键 */
  readonly members: Readonly<Record<string, Member>>;
  /** 审核记录，按写入顺序（可含别的变更请求的） */
  readonly reviews: readonly Review[];
  /** 已读到的不可变预览，用于追溯已有批准的基准。 */
  readonly approvalBases?: ApprovalBases;
  /** 这条分支连同来源链上仍拦着合并的退回修改与必须处理的讨论（`approval.ts` 的 `lineageBlockers()`） */
  readonly blocking: BranchBlockers<BlockingThread>;
  /** 拦截项所在的变更请求（可以含这一条与其他无关的），用来写明拦截项在哪 */
  readonly requests: readonly Pick<BlockingRequest, 'id' | 'taskId'>[];
  /** 来源链是否超过了深度上限（`approval.ts` 的 `lineageTooLong()`） */
  readonly lineageTooLong: boolean;
  /** 来源分支的当前所有者与两份审核资格名单（ADMIN-US-254，`approval.ts` 的 `reviewExclusion()`） */
  readonly branch: ReviewBranch;
}

/**
 * 每一项条件未满足时服务端的拒绝码与说法：沿用合并校验今天的错误码与词条（`messages.ts` 里已有英文），界面的停用原因与服务端报错
 * 因此同一句话。
 */
export const conditionRefusals: Readonly<Record<ConditionKey, { readonly code: string; readonly message: string }>> = {
  status: { code: 'state', message: '变更请求不在可合并状态' },
  preview: { code: 'stale', message: '合并预览已过期，请重新预览、检查和审核' },
  conflicts: { code: 'conflict', message: '还有未解决的冲突' },
  checks: { code: 'checks', message: '最终结果检查未通过' },
  changes: { code: 'empty', message: '合并预览没有改动：分支上的修改已全部在主干上，可以关闭这条变更请求' },
  lineage: { code: 'limit', message: '来源链过长（超过 100 层），无法合并' },
  blockers: { code: 'review', message: '存在未解除的退回修改' },
  threads: { code: 'thread', message: '必须处理的讨论尚未解决' },
  stages: { code: 'approval', message: '缺少当前合并预览的有效批准' }
};

const evaluated = <K extends ConditionKey>(key: K, met: boolean, params: ConditionParams[K]) =>
  ({ key, state: met ? 'met' : 'unmet', params }) as const;
const waiting = (key: ConditionKey): WaitingCondition => ({ key, state: 'waiting', params: null });

/**
 * 拦截项在哪：就是这条变更请求为 `here`，与它同一条分支为 `branch`，否则在来源链上为 `origin`。拦截项所在的变更请求不在
 * `requests` 里说明两份输入对不上，按错误报告。
 */
function placeOf(pr: PullRequest, requests: MergeConditionInput['requests']) {
  return (prId: string): BlockingPlace => {
    if (prId === pr.id) return 'here';
    const request = requests.find(item => item.id === prId);
    if (request === undefined) throw new Error(`The blocking request ${prId} is missing from the requests`);
    return request.taskId === pr.taskId ? 'branch' : 'origin';
  };
}
/** 合并预览是当前的之后其余各项的判定：`candidate` 就是这条变更请求当前的、仍是当前的那份预览。 */
function currentConditions(input: MergeConditionInput, candidate: CandidateSummary): MergeCondition[] {
  const { pr, blocking, changeCount } = input;
  const place = placeOf(pr, input.requests);
  const stages = stageProgress(
    input.policy,
    input.members,
    input.reviews,
    pr,
    candidate,
    input.branch,
    input.approvalBases
  );
  return [
    evaluated('conflicts', !candidate.conflicts.length, { count: candidate.conflicts.length }),
    evaluated('checks', !candidate.checks.length, { checks: candidate.checks }),
    changeCount === null ? waiting('changes') : evaluated('changes', changeCount > 0, { count: changeCount }),
    evaluated('lineage', !input.lineageTooLong, { limit: lineageLimit }),
    evaluated('blockers', !blocking.reviews.length, {
      reviews: blocking.reviews.map(({ reviewerId, prId }) => ({ reviewerId, prId, place: place(prId) }))
    }),
    evaluated('threads', !blocking.threads.length, {
      threads: blocking.threads.map(({ id, prId }) => ({ id, prId, place: place(prId) }))
    }),
    evaluated(
      'stages',
      stages.every(stage => stage.complete),
      { stages }
    )
  ];
}

/**
 * 变更请求此刻的合并条件，按 {@link conditionKeys} 的顺序逐项判定。变更请求不在审核中、或合并预览不是当前的时候，其后各项都是等待中：
 * 冲突、检查与批准都是针对当前预览的，旧预览上的结论不作数。改动数不知道时「有改动」一项等待中，其余照常判定。
 *
 * @param input - 变更请求、当前合并预览与判定要的现值
 * @returns 合并条件，一项一个键，按服务端合并校验的顺序
 */
export function mergeConditions(input: MergeConditionInput): MergeCondition[] {
  const { pr, candidate } = input;
  const later = conditionKeys.slice(2).map(waiting);
  const status = evaluated('status', pr.status === 'review', { status: pr.status });
  if (status.state === 'unmet') return [status, waiting('preview'), ...later];
  const current = candidate !== null && candidate.id === pr.candidateId && candidate.prId === pr.id ? candidate : null;
  if (current === null) return [status, evaluated('preview', false, { reason: 'missing' }), ...later];
  if (!previewCurrent(current, input.now)) return [status, evaluated('preview', false, { reason: 'stale' }), ...later];
  return [status, evaluated('preview', true, { reason: null }), ...currentConditions(input, current)];
}

/**
 * 第一项未满足的条件：服务端按它拒绝合并（{@link conditionRefusals}），清单按它写停用原因。等待中的项不算未满足——排在未满足的
 * 一项之后的不会先于它，单独等待的只有浏览器还没读到改动数时的「有改动」；服务端手里的数据都齐，从不出现单独等待的项。
 *
 * @param conditions - {@link mergeConditions} 的结果
 * @returns 第一项未满足的条件；全部满足（或只剩等待中的）时为 undefined
 */
export function firstUnmet(conditions: readonly MergeCondition[]): EvaluatedCondition | undefined {
  return conditions.find((condition): condition is EvaluatedCondition => condition.state === 'unmet');
}

/** 按读到的数据拼合并条件的入参（{@link detailConditions}）：变更请求详情与团队页的几项。 */
export interface DetailConditionInput {
  /** 变更请求（团队页里的那一行） */
  readonly pr: PullRequest;
  /** 它的详情：合并预览摘要、审核记录与治理状态（拦截项、所在的变更请求、来源链是否过长） */
  readonly detail: Pick<PullRequestDetail, 'candidates' | 'reviews' | 'governance'>;
  /** 当前合并预览的改动数；还没读到预览内容时为 null */
  readonly changeCount: number | null;
  /** 此刻的来源分支头、主干头、策略修订与数据模式版本（团队页） */
  readonly now: PreviewNow;
  /** 审批策略（团队页） */
  readonly policy: Policy;
  /** 有效成员（团队页的列表） */
  readonly members: readonly Member[];
}

/**
 * 按读到的变更请求详情与团队页算合并条件（ADMIN-US-263 步骤三）：浏览器的合并条件清单与「合并到主干」的停用原因用它，矩阵用例
 * （`server/merge-conditions.contract.spec.ts`）用同一份拼装比对服务端的拒绝。当前合并预览取详情里 `pr.candidateId` 那一份——团队页里的
 * 变更请求已指向详情还没读到的新预览时按没有预览判定；拦截项、所在的变更请求与来源链是否过长取详情的治理状态。
 *
 * @param input - 详情与团队页的几项
 * @returns 合并条件（{@link mergeConditions}）
 */
export function detailConditions(input: DetailConditionInput): MergeCondition[] {
  const { pr, detail } = input;
  const candidate =
    pr.candidateId !== null && Object.hasOwn(detail.candidates, pr.candidateId) ?
      detail.candidates[pr.candidateId]
    : null;
  return mergeConditions({
    pr,
    candidate,
    changeCount: input.changeCount,
    now: input.now,
    policy: input.policy,
    members: Object.fromEntries(input.members.map(member => [member.id, member])),
    reviews: detail.reviews,
    approvalBases: detail.candidates,
    blocking: { reviews: detail.governance.blockers, threads: detail.governance.threads },
    requests: detail.governance.requests,
    lineageTooLong: detail.governance.lineageTooLong === true,
    branch: detail.governance.branch
  });
}

/**
 * 只差我这一个批准（ADMIN-US-263 AC#5，变更请求页「批准并合并」出现的条件之一）：此刻第一项未满足的条件是审批阶段，而把我对当前合并预览的
 * 一条批准算进去之后全部条件满足（没有等待中的项）。归入与服务端同一份规则（`stageProgress()`），我的批准排在已有审核记录之后。我是否合格
 * （不是作者、在名单内、不在排除名单上）与是否持有审核与合并权由调用方另行判定；服务端在同一事务里先批准再合并，判定以服务端为准。
 *
 * @param input - 详情与团队页的几项（同 {@link detailConditions}）
 * @param me - 我（团队页的成员行：授权代次随批准记下）
 * @param reviewId - 假设的批准的标识（不与已有审核记录重复即可）
 * @returns 是否只差我这一个批准
 */
export function onlyMyApproval(input: DetailConditionInput, me: Member, reviewId: string): boolean {
  const { pr, detail } = input;
  if (firstUnmet(detailConditions(input))?.key !== 'stages') return false;
  const candidate = pr.candidateId !== null ? detail.candidates[pr.candidateId] : undefined;
  if (candidate === undefined) return false;
  const mine: Review = {
    id: reviewId,
    prId: pr.id,
    reviewerId: me.id,
    source: candidate.source,
    candidateId: candidate.id,
    stageId: '',
    decision: 'approve',
    generation: me.generation,
    revision: Number.MAX_SAFE_INTEGER,
    reason: '',
    at: Number.MAX_SAFE_INTEGER
  };
  const after = detailConditions({ ...input, detail: { ...detail, reviews: [...detail.reviews, mine] } });
  return after.every(condition => condition.state === 'met');
}
