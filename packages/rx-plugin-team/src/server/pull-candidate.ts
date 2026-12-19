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
import { TeamCommitError, type TeamCommitPartition } from '../commit-protocol.js';
import { checkTeamRecords, teamRecordLookupOf, teamSystemFieldsOf, type TeamRecordLookup } from '../pull-checks.js';
import type { TeamCandidateSummary, TeamCheckFinding, TeamConflict, TeamResolution } from '../pull-protocol.js';
import {
  applyTeamUnits,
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
import type { TeamPullStore, TeamStoredWorkbench } from './pull-store.js';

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
}

/** 来源与目标两个头。 */
export interface TeamCandidateHeads {
  readonly source: string;
  readonly target: string;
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

/** 从来源头走到主干，交出共同起点与它之后的任务提交。 */
async function taskChainOf(store: TeamPullStore, partition: TeamCommitPartition, source: string) {
  const chain = await store.readTaskChain(partition, source, chainLimit);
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
 * @returns 见 {@link TeamCandidateComputation}
 * @throws {@link TeamCommitError} `ancestry`（已经合并过的提交、历史不一致）、`limit`、`state`（没有要合并的提交）、
 *   `invalid`（冲突选择不合规或指向的位置不是冲突）
 *
 * @public
 */
export async function computeTeamCandidate(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  workbench: TeamStoredWorkbench,
  heads: TeamCandidateHeads,
  resolutions: readonly TeamResolution[]
): Promise<TeamCandidateComputation> {
  const chain = await taskChainOf(store, partition, heads.source);
  const merges = await store.readMainlineAfter(partition, chain.seq);
  const trunkHead = merges.at(-1)?.commitId ?? chain.base;
  if (trunkHead !== heads.target)
    throw new TeamCommitError('ancestry', '主干的合并记录与主干头不一致', { problem: 'trunk_inconsistent' });
  const taskUnits = chain.commits.flatMap(commit => commit.units);
  const targetUnits = merges.flatMap(merge => merge.units);
  const keys = [...new Set([...teamTouchedKeys(taskUnits), ...teamTouchedKeys(targetUnits)])];
  const stored = await store.readRecords(
    partition,
    keys.map(text => {
      const [namespace, entity, entityId] = JSON.parse(text) as [string, string, string];
      return { namespace, entity, entityId };
    })
  );
  const target = new Map(stored.map(record => [teamRecordKeyText(record), record]));
  const base = new Map(target);
  revertTeamUnits(base, targetUnits);
  const source = new Map(base);
  applyTeamUnits(source, taskUnits);
  const system = teamSystemFieldsOf(workbench.schema);
  const merged = mergeTeamRecords({ base, source, target, keys, resolutions, system });
  const delta = teamDeltaOf(target, merged.result, keys);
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
    targetContent: target
  };
}
