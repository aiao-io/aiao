/**
 * @fileoverview 审核中推送（US-339，Admin ADMIN-US-262 / D-19）：打开了「审核中推送当场重算」的命令入口上，上传推进一个打开着、
 * 不是草稿的 PR 的来源引用时，在上传的同一个事务里不带冲突选择重算候选。上传与提交引擎共用，不导入 PR 引擎。
 *
 * @remarks
 * 锁：上传照旧不锁团队行（US-321 的锁设计），重算按 PR 行与引用的锁裁决。全局的锁顺序是团队行 → 成员行 → PR 行 → 引用（按名字
 * 排序）；上传拿的是它的子序列——调用者的成员行（`canWrite`）→ PR 行 → 来源引用与主干引用（按名字排序），与合并（团队行 → 成员行
 * → PR 行 → 来源与主干引用）同一个次序，两边不会互相等待成死锁：先拿到 PR 行的一方做完，另一方再看它写下的结果（合并在后即
 * `stale`，上传在后即不再重算一个已合并的 PR）。锁住主干引用让重算读到的主干头与主干内容在这个事务里不变。
 *
 * PR 先不加锁地按来源引用找一次（锁住之后再核对它仍打开着、仍以这条引用为来源、不是草稿）：找的那一刻还没有、之后才建出的 PR
 * 不重算，它的候选照旧随推送过期（审核者可以刷新）。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { demandCommit, type TeamCommitPartition } from '../commit-protocol.js';
import type { TeamCandidate, TeamPull, TeamReview } from '../pull-protocol.js';
import type { TeamCommitRefState } from './commit-store.js';
import type { TeamPushRegeneration } from './extension.js';
import { computeTeamCandidate, teamCandidateOf } from './pull-candidate.js';
import type { TeamPullStore, TeamStoredWorkbench } from './pull-store.js';

/** 上传在引用锁之下拿到的现场：目标引用的当前状态，以及要重算的 PR（没有为 `null`）。 */
export interface TeamPushLocks {
  readonly current: TeamCommitRefState | null;
  readonly pull: TeamPull | null;
}

/** 正在审核的 PR：打开着、以这条引用为来源、不是草稿。 */
const reviewing = (pull: TeamPull | null, ref: string): pull is TeamPull =>
  pull !== null && pull.state === 'open' && pull.sourceRef === ref && pull.draft !== true;

/**
 * 上传加锁（打开了审核中推送时）：来源引用上有正在审核的 PR 就先锁 PR 行，再按名字排序锁来源引用与主干引用；没有就只锁目标引用
 * （与不打开时相同）。
 *
 * @param store - 事务里的存储
 * @param partition - 分区
 * @param ref - 上传的目标引用
 * @returns 见 {@link TeamPushLocks}
 */
export async function lockPush(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  ref: string
): Promise<TeamPushLocks> {
  const probe = await store.openPullOf(partition, ref);
  if (!reviewing(probe, ref)) return { current: await store.lockRef(partition, ref), pull: null };
  const pull = await store.readPull(partition, probe.pullId, true);
  const trunk = await store.readTrunk(partition);
  demandCommit(trunk, 'state', '这个分区还没有登记工作台', { problem: 'no_workbench' });
  const states = new Map<string, TeamCommitRefState | null>();
  for (const name of [...new Set([ref, trunk])].sort()) states.set(name, await store.lockRef(partition, name));
  return { current: states.get(ref) ?? null, pull: reviewing(pull, ref) ? pull : null };
}

/** 一名审核者在这个 PR 上最新的结论（批准或要求修改），按接受的先后。 */
function latestConclusions(reviews: readonly TeamReview[]): TeamReview[] {
  const latest = new Map<string, TeamReview>();
  for (const review of reviews) if (review.verdict !== 'dismiss') latest.set(review.reviewerId, review);
  return [...latest.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * 已批准的审核者：最新结论是批准、且批准的是之前的当前候选（开了「保留已有批准」时也算批准归属与它相同的旧候选）。
 */
async function approversOf(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  previous: TeamCandidate
): Promise<string[]> {
  const approvals = latestConclusions(await store.readReviews(partition, pull.pullId)).flatMap(review =>
    review.verdict === 'approve' && review.candidateId !== null ?
      [{ reviewerId: review.reviewerId, candidateId: review.candidateId }]
    : []
  );
  const ids = [...new Set(approvals.map(approval => approval.candidateId))];
  const kept = workbench.policy.keepApprovals && ids.length > 0 ? await store.readCandidates(partition, ids) : [];
  const bases = new Map(kept.map(candidate => [candidate.candidateId, candidate.approvalBase]));
  const bound = (candidateId: string) =>
    candidateId === previous.candidateId || bases.get(candidateId) === previous.approvalBase;
  return approvals.filter(approval => bound(approval.candidateId)).map(approval => approval.reviewerId);
}

/** 一次审核中推送的重算要的现场。 */
export interface TeamPushInput {
  /** 上传者：新候选的生成者 */
  readonly userId: string;
  /** 锁住的、正在审核的 PR */
  readonly pull: TeamPull;
  /** 上传之后的来源头 */
  readonly head: string;
  /** 这次上传新写入的提交，父先于子；一个都没有新写（全都已经存在）时为空 */
  readonly written: readonly CommitExchangeRecord[];
  /** 当前时刻（毫秒） */
  readonly now: number;
}

/**
 * 在上传的事务里重算候选（引用已推进）：不带冲突选择（有冲突也生成，冲突留给作者），旧批准随新候选不再计数（来源头变了，「保留
 * 已有批准」也不沿用），关掉开启着的自动合并，PR 修订号加一。计算失败（如改动超过记录数上限）整笔上传回滚。
 *
 * @param store - 事务里的存储
 * @param partition - 分区
 * @param input - 见 {@link TeamPushInput}
 * @returns 交给扩展的 {@link TeamPushRegeneration}
 * @throws {@link TeamCommitError} 候选计算的错误（`limit`、`ancestry` 等）
 */
export async function regenerateOnPush(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  input: TeamPushInput
): Promise<TeamPushRegeneration> {
  const { pull, now } = input;
  const workbench = await store.readWorkbench(partition);
  demandCommit(workbench, 'state', '这个分区还没有登记工作台', { problem: 'no_workbench' });
  const target = await store.readHead(partition, workbench.trunk);
  demandCommit(target, 'state', '主干不存在', { problem: 'no_trunk' });
  const heads = { source: input.head, target };
  const computed = await computeTeamCandidate(store, partition, workbench, heads, [], input.written);
  const [previous] = pull.candidateId === null ? [] : await store.readCandidates(partition, [pull.candidateId]);
  const createdBy = input.userId;
  const candidate = teamCandidateOf({
    pullId: pull.pullId,
    workbench,
    heads,
    resolutions: [],
    computed,
    createdBy,
    now,
    previous
  });
  await store.insertCandidate(partition, candidate);
  const next: TeamPull = {
    ...pull,
    candidateId: candidate.candidateId,
    revision: pull.revision + 1,
    autoMerge: null,
    updatedAt: candidate.createdAt
  };
  await store.updatePull(partition, next);
  const approvedBy = previous === undefined ? [] : await approversOf(store, partition, workbench, pull, previous);
  const { delta, sideCommitIds } = computed;
  return {
    before: pull,
    pull: next,
    previous: previous ?? null,
    candidate,
    approvedBy,
    autoMerge: pull.autoMerge,
    delta,
    sideCommitIds
  };
}
