/**
 * @fileoverview 合并候选的计算（US-322）：找共同起点、推出三方内容、三方合并、结果增量、按清单检查与摘要指纹。
 * 生成候选与合并（重算核对）用的是同一个函数。
 *
 * @remarks
 * 主干只经合并推进，所以主干的第一父链就是分区的根加上一个个合并提交；主干内容（`rx_team.records`）是主干头的内容。
 * - **共同起点 B**：从来源头沿第一父往回走，碰到的第一个主干第一父链上的提交（分区的根也是）。先碰到已经随别的合并进了主干、
 *   却不在第一父链上的提交（继续在合并过的任务分支上提交）时，找不到可信的共同起点，拒绝而不猜（Admin 协作契约 C04）。
 * - **三方内容**只推导任一侧改到的记录：目标 T 读主干内容；B 是 T 倒着撤掉 B 之后各个合并提交的单元；来源 S 是 B 加上
 *   B 之后各个任务提交的单元。成本与两侧的改动有关，与共享数据的量和历史长度无关。
 */
import { demandCommit, TeamCommitError, type TeamCommitPartition } from '../commit-protocol.js';
import { checkTeamRecords, teamRecordLookupOf, teamSystemFieldsOf, type TeamRecordLookup } from '../pull-checks.js';
import {
  teamCandidateRecordLimit,
  type TeamCandidate,
  type TeamCandidateSummary,
  type TeamCheckFinding,
  type TeamConflict,
  type TeamRecordKey,
  type TeamResolution,
  type TeamSchemaManifest
} from '../pull-protocol.js';
import {
  applyTeamUnits,
  canonicalJson,
  mergeTeamRecords,
  revertTeamUnits,
  teamDeltaOf,
  teamDigestOf,
  teamRecordKeyText,
  teamSummaryOf,
  teamTouchedKeys,
  type TeamRecord,
  type TeamRecordDelta
} from '../pull-records.js';
import type { TeamChainCommit, TeamPullStore, TeamStoredWorkbench } from './pull-store.js';

/** 来源分支从共同起点往后至多走多少个提交。 */
const chainLimit = 10_000;

/**
 * 一次候选计算的结果。
 *
 * @public
 */
export interface TeamCandidateComputation {
  readonly base: string;
  /** 共同起点之后到来源头的任务提交，父先于子：合并时记作带进主干的侧枝 */
  readonly sideCommitIds: readonly string[];
  readonly sourceAuthors: readonly string[];
  readonly conflicts: readonly TeamConflict[];
  readonly delta: TeamRecordDelta;
  readonly digest: string;
  readonly summary: TeamCandidateSummary;
  readonly findings: readonly TeamCheckFinding[];
  /** 目标头里改到的记录（合并时据它改主干内容） */
  readonly targetContent: ReadonlyMap<string, TeamRecord>;
  /** 任务分支上改到的记录（文本键），按第一次写下的先后：合并提交的单元按它排（ADMIN-US-290 P5） */
  readonly order: readonly string[];
}

/**
 * 增量改动的记录数：新增、修改与删除合计。
 *
 * @param delta - 合并结果相对主干头的增量
 * @returns 记录数
 */
export const teamDeltaSize = (delta: TeamRecordDelta): number =>
  delta.inserts.length + delta.updates.length + delta.deletes.length;

/** 来源与目标两个头。 */
export interface TeamCandidateHeads {
  readonly source: string;
  readonly target: string;
}

/** 生成一个候选要的现场（生成候选、一步送审、一键合并与审核中推送共用，US-339）。 */
export interface TeamCandidateDraft {
  readonly pullId: string;
  readonly workbench: TeamStoredWorkbench;
  readonly heads: TeamCandidateHeads;
  readonly resolutions: readonly TeamResolution[];
  readonly computed: TeamCandidateComputation;
  /** 生成者 */
  readonly createdBy: string;
  /** 生成时刻（毫秒） */
  readonly now: number;
  /** 之前的当前候选；第一次生成为 `undefined` */
  readonly previous: TeamCandidate | undefined;
}

/**
 * 保留已有批准（Admin 协作契约 C04 修订 ②）：新旧候选的 schema 版本、规则版本、共同起点、来源头与冲突选择都相同、只有主干头
 * 不同，两份都没有冲突且检查通过，且相对各自主干头的修改逐项相同（摘要指纹相同）时，沿用旧候选的批准归属；否则是自己。
 * 冲突选择按规范化的 JSON 逐字段比较、不看对象的键序：旧候选从 PostgreSQL 读回时 jsonb 已经把键重新排过序。
 */
function approvalBaseOf(
  workbench: TeamStoredWorkbench,
  previous: TeamCandidate | undefined,
  next: Omit<TeamCandidate, 'approvalBase'>
): string {
  if (!workbench.policy.keepApprovals || previous === undefined) return next.candidateId;
  const clean = (candidate: Pick<TeamCandidate, 'conflicts' | 'findings'>) =>
    candidate.conflicts.length === 0 && candidate.findings.length === 0;
  const carried =
    previous.schemaVersion === next.schemaVersion &&
    previous.policyRevision === next.policyRevision &&
    previous.base === next.base &&
    previous.source === next.source &&
    previous.target !== next.target &&
    canonicalJson(previous.resolutions) === canonicalJson(next.resolutions) &&
    clean(previous) &&
    clean(next) &&
    previous.digest === next.digest;
  return carried ? previous.approvalBase : next.candidateId;
}

/**
 * 由一次候选计算组装候选：绑定共同起点、两个头、冲突选择、结果与检查、schema 版本与规则版本；批准归属按「保留已有批准」推出。
 * 纯函数，不碰存储。
 *
 * @param draft - 见 {@link TeamCandidateDraft}
 * @returns 候选（新的候选标识）
 */
export function teamCandidateOf(draft: TeamCandidateDraft): TeamCandidate {
  const { computed, heads, workbench } = draft;
  const next: Omit<TeamCandidate, 'approvalBase'> = {
    candidateId: crypto.randomUUID(),
    pullId: draft.pullId,
    base: computed.base,
    source: heads.source,
    target: heads.target,
    resolutions: draft.resolutions,
    conflicts: computed.conflicts,
    summary: computed.summary,
    digest: computed.digest,
    findings: computed.findings,
    schemaVersion: workbench.schema.version,
    policyRevision: workbench.policyRevision,
    sourceAuthors: computed.sourceAuthors,
    createdBy: draft.createdBy,
    createdAt: new Date(draft.now).toISOString()
  };
  return { ...next, approvalBase: approvalBaseOf(workbench, draft.previous, next) };
}

/** 合并结果的视图：改到的记录取合并结果，其余取主干内容。 */
function resultLookup(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  touched: ReadonlySet<string>,
  result: ReadonlyMap<string, TeamRecord>
): TeamRecordLookup {
  const merged = teamRecordLookupOf(result.values());
  return {
    byField: async (entity, field, values, type) => {
      const stored = await store.findRecords(partition, entity, field, values, type);
      const untouched = stored.filter(record => !touched.has(teamRecordKeyText(record)));
      return [...untouched, ...(await merged.byField(entity, field, values, type))];
    },
    get: async keys => {
      const outside = keys.filter(key => !touched.has(teamRecordKeyText(key)));
      const stored = outside.length > 0 ? await store.readRecords(partition, outside) : [];
      return [...stored, ...(await merged.get(keys))];
    }
  };
}

/** 文本键还原成记录位置。 */
function keyOfText(text: string): TeamRecordKey {
  const [namespace, entity, entityId] = JSON.parse(text) as [string, string, string];
  return { namespace, entity, entityId };
}

/**
 * 共同起点之后的各个合并，与两侧改到的记录在主干头上的内容（文本键）。来源改到的记录不必等合并读回来，同时读：PostgreSQL 的存储合成一条
 * 语句；只有主干改到的随后另读。
 */
async function trunkSince(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  seq: number,
  taskKeys: ReadonlySet<string>
) {
  const [merges, own] = await Promise.all([
    store.readMainlineAfter(partition, seq),
    store.readRecords(partition, [...taskKeys].map(keyOfText))
  ]);
  const others = [...teamTouchedKeys(merges.flatMap(merge => merge.units))].filter(key => !taskKeys.has(key));
  const rest = others.length === 0 ? [] : await store.readRecords(partition, others.map(keyOfText));
  return { merges, content: new Map([...own, ...rest].map(record => [teamRecordKeyText(record), record])) };
}

/**
 * 从来源头走到主干，交出共同起点与它之后的任务提交。`written` 是这个事务刚写下、手上还有的最后几个提交（父先于子，末一个是来源头）：
 * 只从存储读它们之前的那一段，一次推送一万条变更时不必把刚写下的几兆字节再读回来。
 */
async function taskChainOf(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  source: string,
  written: readonly TeamChainCommit[]
) {
  const from = written.length === 0 ? source : written[0].parentIds[0];
  const stored = await store.readTaskChain(partition, from, chainLimit - written.length);
  const chain = stored.kind === 'mainline' ? { ...stored, commits: [...stored.commits, ...written] } : stored;
  if (chain.kind === 'merged')
    throw new TeamCommitError('ancestry', '来源分支含有已经合并过的提交，请从主干头开一条新的任务分支', {
      problem: 'already_merged',
      commitId: chain.commitId
    });
  if (chain.kind === 'too_long')
    throw new TeamCommitError('limit', '来源分支离主干太远', { problem: 'task_too_long', limit: chainLimit });
  if (chain.commits.length === 0)
    throw new TeamCommitError('state', '来源分支没有主干之外的提交', { problem: 'nothing_to_merge' });
  return chain;
}

/**
 * 算一个候选：共同起点、三方合并、结果增量、检查与摘要指纹。
 *
 * @param store - 事务里的存储
 * @param partition - 分区
 * @param workbench - 工作台（清单与主干名）
 * @param heads - 来源头与主干头
 * @param resolutions - 冲突选择
 * @param written - 这个事务刚写下的来源提交，见 {@link taskChainOf}；没有写过为空
 * @returns 见 {@link TeamCandidateComputation}
 * @throws {@link TeamCommitError} `ancestry`（已经合并过的提交、历史不一致）、`limit`（来源离主干太远 `task_too_long`；
 *   改动的记录超过 {@link teamCandidateRecordLimit} 条 `too_many_records`，US-339）、`state`（没有要合并的提交）、
 *   `invalid`（冲突选择不合规或指向的位置不是冲突）
 *
 * @public
 */
export async function computeTeamCandidate(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  heads: TeamCandidateHeads,
  resolutions: readonly TeamResolution[],
  written: readonly TeamChainCommit[] = []
): Promise<TeamCandidateComputation> {
  const chain = await taskChainOf(store, partition, heads.source, written);
  const taskUnits = chain.commits.flatMap(commit => commit.units);
  const taskKeys = new Set(teamTouchedKeys(taskUnits));
  const { merges, content: target } = await trunkSince(store, partition, chain.seq, taskKeys);
  const trunkHead = merges.at(-1)?.commitId ?? chain.base;
  if (trunkHead !== heads.target)
    throw new TeamCommitError('ancestry', '主干的合并记录与主干头不一致', { problem: 'trunk_inconsistent' });
  const targetUnits = merges.flatMap(merge => merge.units);
  const keys = [...new Set([...taskKeys, ...teamTouchedKeys(targetUnits)])];
  const base = new Map(target);
  revertTeamUnits(base, targetUnits);
  const source = new Map(base);
  applyTeamUnits(source, taskUnits);
  const system = teamSystemFieldsOf(workbench.schema);
  const merged = mergeTeamRecords({ base, source, target, keys, resolutions, system });
  const delta = teamDeltaOf(target, merged.result, keys);
  // 记录数上限（US-339）：改动的记录数在三方合并之后就知道，超限当场拒绝，不再跑检查、不写候选
  const count = teamDeltaSize(delta);
  demandCommit(
    count <= teamCandidateRecordLimit,
    'limit',
    `候选改动 ${count} 条记录，超过上限 ${teamCandidateRecordLimit} 条`,
    { problem: 'too_many_records', count, limit: teamCandidateRecordLimit }
  );
  const lookup = resultLookup(store, partition, new Set(keys), merged.result);
  const changed = [...delta.inserts, ...delta.updates.map(update => update.after)];
  const findings = await checkTeamRecords(workbench.schema, changed, delta.deletes, lookup);
  const authors = chain.commits.flatMap(commit => (commit.authorId === null ? [] : [commit.authorId]));
  return {
    base: chain.base,
    sideCommitIds: chain.commits.map(commit => commit.commitId),
    sourceAuthors: [...new Set(authors)].sort(),
    conflicts: merged.conflicts,
    delta,
    digest: await teamDigestOf(delta),
    summary: teamSummaryOf(delta),
    findings,
    targetContent: target,
    order: [...new Set(taskUnits.map(unit => teamRecordKeyText(unit)))]
  };
}

/** 候选的历史与存储对不上：不猜、不交回别的内容。 */
const inconsistent = (candidate: TeamCandidate, reason: string) =>
  new TeamCommitError('ancestry', '候选的历史与存储对不上，无法重算它的结果', {
    problem: 'candidate_inconsistent',
    candidateId: candidate.candidateId,
    reason
  });

/**
 * 重算一个已经生成的候选的结果增量（US-342，按标识读候选，含旧候选）：候选不可变，由它绑定的 B / S / T 与冲突选择重算的结果唯一。
 *
 * - 来源：从 S 沿第一父走到 B（{@link TeamPullStore.readChainTo}，不看途经的提交此刻是否已经随合并进了主干，PR 合并之后照样读得到）；
 * - 目标 T：主干内容撤掉 T 之后各个合并提交的单元；B 是 T 再撤掉 B 到 T 之间的合并；S 是 B 加上任务提交；
 * - 按候选的冲突选择与生成时 schema 的系统字段三方合并，增量与生成时的摘要指纹必须相同。
 *
 * 成本与两侧的改动、以及 T 之后主干改到的记录有关，与共享数据的量无关。
 *
 * @param store - 事务里的存储
 * @param partition - 分区
 * @param schema - 候选生成时的 schema 清单（`candidate.schemaVersion` 那一版）
 * @param candidate - 候选
 * @returns 结果相对 T 的增量
 * @throws {@link TeamCommitError} `ancestry`（`candidate_inconsistent`：走不到 B、T 不在 B 之后的主干上，或重算的摘要指纹与生成时
 *   不同）、`ancestry`（`unit_not_applicable`）
 */
export async function teamCandidateDeltaOf(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  schema: TeamSchemaManifest,
  candidate: TeamCandidate
): Promise<TeamRecordDelta> {
  const chain = await store.readChainTo(partition, candidate.source, candidate.base, chainLimit);
  if (chain === null) throw inconsistent(candidate, 'source_chain');
  const taskUnits = chain.commits.flatMap(commit => commit.units);
  const taskKeys = new Set(teamTouchedKeys(taskUnits));
  const { merges, content: target } = await trunkSince(store, partition, chain.seq, taskKeys);
  const end =
    candidate.target === candidate.base ? 0 : merges.findIndex(merge => merge.commitId === candidate.target) + 1;
  if (end === 0 && candidate.target !== candidate.base) throw inconsistent(candidate, 'target_not_on_trunk');
  const targetUnits = merges.slice(0, end).flatMap(merge => merge.units);
  const laterUnits = merges.slice(end).flatMap(merge => merge.units);
  const keys = [...new Set([...taskKeys, ...teamTouchedKeys(targetUnits)])];
  revertTeamUnits(target, laterUnits);
  const base = new Map(target);
  revertTeamUnits(base, targetUnits);
  const source = new Map(base);
  applyTeamUnits(source, taskUnits);
  const system = teamSystemFieldsOf(schema);
  const merged = mergeTeamRecords({ base, source, target, keys, resolutions: candidate.resolutions, system });
  const delta = teamDeltaOf(target, merged.result, keys);
  if ((await teamDigestOf(delta)) !== candidate.digest) throw inconsistent(candidate, 'digest');
  return delta;
}

/**
 * 按标识读一个 PR 的候选并重算它的结果增量：只读查询（`readTeamCandidate()`，US-342）与扩展钩子的 `readCandidateDelta`
 * （US-334，Admin ADMIN-US-290 E2 的平台后续 P-E3）共用。当前候选、旧候选与同一个事务里刚写下的候选都可以；不加锁、不写。
 *
 * @param store - 事务里的存储
 * @param partition - 分区
 * @param pullId - PR
 * @param candidateId - 候选（属于这个 PR）
 * @returns 候选与它的结果相对目标头的增量（至多 {@link teamCandidateRecordLimit} 条：超过的在生成候选时就被拒了）
 * @throws {@link TeamCommitError} `not_found`（PR 不存在，或候选不存在、不属于这个 PR）、`ancestry`（`candidate_inconsistent`，见
 *   {@link teamCandidateDeltaOf}；生成时的 schema 版本不在登记历史里时 `details.reason` 为 `schema`）
 */
export async function teamCandidateWithDelta(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  pullId: string,
  candidateId: string
): Promise<{ readonly candidate: TeamCandidate; readonly delta: TeamRecordDelta }> {
  demandCommit(await store.readPull(partition, pullId, false), 'not_found', '数据 PR 不存在', { pullId });
  const [candidate] = await store.readCandidates(partition, [candidateId]);
  demandCommit(candidate?.pullId === pullId, 'not_found', '候选不存在', { candidateId });
  const schema = await store.readSchemaVersion(partition, candidate.schemaVersion);
  demandCommit(schema, 'ancestry', '候选生成时的 schema 版本不在登记历史里', {
    problem: 'candidate_inconsistent',
    candidateId,
    reason: 'schema'
  });
  return { candidate, delta: await teamCandidateDeltaOf(store, partition, schema, candidate) };
}
