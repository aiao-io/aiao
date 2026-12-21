/**
 * @fileoverview 新预览要读历史才算得出的东西，由平台的数据在 `afterCommand` 里算（ADMIN-US-290 阶段 E2，构建计划 T25）：
 * - {@link overridesOf}：接替过的分支「覆盖了主干的更新」的标注（ADMIN-US-257 步骤三）；
 * - {@link reopenedThreadsOf}：已解决、锚定到记录的必须处理讨论，在新预览里锚定的记录变了就重新打开；
 * - {@link reportsOf}：一键合并被拒时的冲突与检查详情（冲突、检查在哪：记录、实体与记录显示名）。
 *
 * 取代阶段 C 在调平台之前跑 Admin 自己的预览引擎（`governance.ts` 的 `generatePreview()`、`content.ts` 与 `merge-inputs.ts`）的做法：
 * 输入换成平台候选事件里的增量、共同起点与来源头，加上平台的只读读取（主干的合并记录与记录内容），结果与那条引擎逐项相同。
 *
 * 主干内容的时间点由「主干头的记录按之后的合并倒回去」得出（同 `team-extension.ts` 的版本链核对）：平台只存主干的当前内容与合并的变更。
 */
import type { TeamCandidate, TeamConflict, TeamRecordKey } from '@aiao/rx-plugin-team';
import type {
  TeamChainCommit,
  TeamCommitPartition,
  TeamHookReads,
  TeamMainlineMerge,
  TeamRecordDelta
} from '@aiao/rx-plugin-team/server';
import { applyChanges, revertChanges } from '../changes.js';
import type { ChangeSet, Check, DataRow, Records, SchemaManifest, Thread } from '../model.js';
import { overridesOf as markOverrides, type MainStep, type OverrideMark } from '../overrides.js';
import { canonical, rowAt } from '../records.js';
import { schemaModel, systemFieldOf } from '../schema.js';
import { adminRecordsOf, recordIndexOf } from './team-keys.js';

/** 一份候选或候选预览绑定的三个提交：共同起点、来源头与主干头。 */
export type CandidateHeads = Pick<TeamCandidate, 'base' | 'source' | 'target'>;

/** 沿来源分支往回走到主干时至多的步数（平台读任务链的同一个上限）。 */
const chainLimit = 10_000;
/** 冲突与检查的详情里最多列出的处数：总数另给。 */
const listedIssues = 100;

/** 平台读法与分区：下面各个函数共用。 */
export interface TeamHistoryReads {
  readonly reads: TeamHookReads;
  readonly partition: TeamCommitPartition;
}

/** 记录位置去重（同一条记录在几个单元里出现只留一个）。 */
function distinctKeys(keys: Iterable<TeamRecordKey>): TeamRecordKey[] {
  const found = new Map<string, TeamRecordKey>();
  for (const { namespace, entity, entityId } of keys)
    found.set(JSON.stringify([namespace, entity, entityId]), { namespace, entity, entityId });
  return [...found.values()];
}

/** 一批变更单元里只留落在这些记录标识上的（平台存下的单元都经过 Admin 的解析与核对，取值只有 JSON 标量）。 */
function onlyIds(units: readonly TeamChainCommit['units'][number][], ids: ReadonlySet<string>): ChangeSet[] {
  return units.filter(unit => ids.has(unit.entityId)) as unknown as ChangeSet[];
}

/** 主干此刻的内容里这些记录按序号之后的合并倒回去，得到它们在 `merges` 之前那一刻的取值。 */
async function trunkRows(
  { reads, partition }: TeamHistoryReads,
  keys: readonly TeamRecordKey[],
  afterwards: readonly TeamMainlineMerge[]
): Promise<Records> {
  const rows = adminRecordsOf(await reads.readRecords(partition, keys));
  const ids = new Set(keys.map(key => key.entityId));
  return revertChanges(
    rows,
    afterwards.flatMap(merge => onlyIds(merge.units, ids))
  );
}

/** 主干上某个提交的序号；不在主干的第一父链上为 `null`（主干的根为 0）。 */
async function seqOf(history: TeamHistoryReads, commitId: string): Promise<number | null> {
  const chain = await history.reads.readTaskChain(history.partition, commitId, 0);
  return chain.kind === 'mainline' && chain.base === commitId ? chain.seq : null;
}

/** 共同起点之后到来源头的任务提交（父先于子）与共同起点的主干序号。 */
interface SourceChain {
  readonly seq: number;
  readonly commits: readonly TeamChainCommit[];
}

/**
 * 候选的来源一侧：共同起点之后到来源头的任务提交。一键合并在同一条命令里生成候选随即压缩合并，附表在合并之后才写：这时来源头已随合并进了
 * 主干、却不在第一父链上（平台读任务链得到 `merged`，停在来源头本身），改为沿第一父逐个读回共同起点。
 */
async function taskChainOf(history: TeamHistoryReads, heads: CandidateHeads): Promise<SourceChain> {
  const chain = await history.reads.readTaskChain(history.partition, heads.source, chainLimit);
  if (chain.kind === 'mainline' && chain.base === heads.base) return chain;
  if (chain.kind === 'merged' && chain.commitId === heads.source) return squashedChainOf(history, heads);
  throw new Error(`the source ${heads.source} no longer reaches its base ${heads.base}`);
}

/** 已压缩进主干的来源：从来源头沿第一父读到共同起点（至多 {@link chainLimit} 步），共同起点必须在主干的第一父链上。 */
async function squashedChainOf(history: TeamHistoryReads, heads: CandidateHeads): Promise<SourceChain> {
  const seq = await seqOf(history, heads.base);
  if (seq === null) throw new Error(`the base ${heads.base} is not on the trunk`);
  const commits: TeamChainCommit[] = [];
  for (let id = heads.source; id !== heads.base;) {
    const [record] = await history.reads.readCommitRecords(history.partition, [id]);
    if (record === undefined || record.parentIds.length === 0 || commits.length === chainLimit)
      throw new Error(`the source ${heads.source} no longer reaches its base ${heads.base}`);
    commits.unshift({
      commitId: record.commitId,
      parentIds: record.parentIds,
      authorId: record.authorId,
      units: record.units
    });
    id = record.parentIds[0];
  }
  return { seq, commits };
}

/** 新预览的历史所要的分支：这条分支登记的起点与原起点（接替过的分支两者不同）。 */
export interface HistoryBranch {
  readonly base: string;
  readonly originBase: string | null;
}

/**
 * 「覆盖了主干的更新」（ADMIN-US-257 AC#2、AC#3、AC#5）：分支净变更里的某个字段，主干在「原起点 → 分支起点」那一段也改过。三处内容
 * 都只取分支改到的记录：分支起点的内容是主干此刻的内容倒回起点之后的合并，原起点再倒回那一段的合并，分支头是起点加上任务提交。原起点
 * 为空、等于起点，或不在主干的第一父链上（早于起点才成立）时没有标注。
 *
 * @param history - 平台读法与分区
 * @param candidate - 新预览（平台的候选）
 * @param branch - 来源分支登记的起点与原起点
 * @param schema - 预览生成时的数据模式（系统字段不算覆盖）
 * @returns 各处覆盖，按记录标识与字段排序
 */
export async function overridesOfCandidate(
  history: TeamHistoryReads,
  candidate: TeamCandidate,
  branch: HistoryBranch,
  schema: SchemaManifest
): Promise<OverrideMark[]> {
  const { reads, partition } = history;
  if (branch.originBase === null || branch.originBase === branch.base) return [];
  const originSeq = await seqOf(history, branch.originBase);
  const chain = await taskChainOf(history, candidate);
  if (originSeq === null || originSeq > chain.seq) return [];
  const units = chain.commits.flatMap(commit => commit.units);
  const keys = distinctKeys(units);
  const ids = new Set(keys.map(key => key.entityId));
  const merges = await reads.readMainlineAfter(partition, originSeq);
  const inSegment = merges.filter(merge => merge.seq <= chain.seq);
  const base = await trunkRows(
    history,
    keys,
    merges.filter(merge => merge.seq > chain.seq)
  );
  const origin = revertChanges(
    structuredClone(base),
    inSegment.flatMap(merge => onlyIds(merge.units, ids))
  );
  const head = applyChanges(structuredClone(base), onlyIds(units, ids));
  const commits = await reads.readCommitRecords(
    partition,
    inSegment.map(merge => merge.commitId)
  );
  const steps: MainStep[] = inSegment.map(merge => {
    const commit = commits.find(item => item.commitId === merge.commitId);
    if (commit === undefined) throw new Error(`the trunk version ${merge.commitId} was not found`);
    return {
      id: merge.commitId,
      message: commit.message,
      authorId: commit.authorId,
      changes: onlyIds(merge.units, ids)
    };
  });
  return markOverrides({ origin, base, head, steps, system: systemFieldOf(schema) });
}

/** 分支此刻在三处的内容：共同起点 B、来源头 S（B 加任务提交）与候选生成时的主干头 T。 */
interface Sides {
  readonly base: Records;
  readonly source: Records;
  readonly target: Records;
}

/** 候选的三处内容里这些记录的取值（只读这些记录与主干上之后的合并）。 */
async function sidesOf(
  history: TeamHistoryReads,
  candidate: CandidateHeads,
  keys: readonly TeamRecordKey[]
): Promise<Sides> {
  const chain = await taskChainOf(history, candidate);
  const ids = new Set(keys.map(key => key.entityId));
  const merges = await history.reads.readMainlineAfter(history.partition, chain.seq);
  const upToTarget =
    candidate.target === candidate.base ? 0 : merges.findIndex(m => m.commitId === candidate.target) + 1;
  if (upToTarget === 0 && candidate.target !== candidate.base)
    throw new Error(`the target ${candidate.target} is not on the trunk`);
  const rows = adminRecordsOf(await history.reads.readRecords(history.partition, keys));
  const target = revertChanges(
    rows,
    merges.slice(upToTarget).flatMap(merge => onlyIds(merge.units, ids))
  );
  const base = revertChanges(
    structuredClone(target),
    merges.slice(0, upToTarget).flatMap(merge => onlyIds(merge.units, ids))
  );
  const source = applyChanges(
    structuredClone(base),
    onlyIds(
      chain.commits.flatMap(commit => commit.units),
      ids
    )
  );
  return { base, source, target };
}

/** 一条旧预览在 Admin 里存下的内容（`candidate_meta` 的变更）与平台的候选。 */
export interface EarlierPreview {
  readonly candidate: TeamCandidate;
  readonly changes: readonly ChangeSet[];
}

/** 变更涉及的记录位置。 */
const keysOfChanges = (changes: readonly ChangeSet[]): TeamRecordKey[] =>
  changes.map(({ namespace, entity, entityId }) => ({ namespace, entity, entityId }));

/** 新预览结果增量里的记录位置。 */
const keysOfDelta = (delta: TeamRecordDelta): TeamRecordKey[] => [
  ...delta.inserts,
  ...delta.updates.map(update => update.after),
  ...delta.deletes
];

/** 新预览里这条记录的最终取值：增量里改过的取增量的结果，没改的取主干头那一刻的内容。 */
function resultRow(delta: TeamRecordDelta, recordId: string, target: Records): DataRow | undefined {
  const written = [...delta.inserts, ...delta.updates.map(update => update.after)].find(
    record => record.entityId === recordId
  );
  if (written !== undefined) return adminRecordsOf([written])[recordId];
  return delta.deletes.some(record => record.entityId === recordId) ? undefined : rowAt(target, recordId);
}

/**
 * 重新打开锚定记录在新预览里变了的已解决必须处理讨论（ADMIN-US-262），按 Admin 讨论的先后返回它们的标识。比较的是讨论解决时对应的那份
 * 预览里的取值与新预览里的取值；记录在两份预览里都没被改、之间主干也没动它时取值必然相同，不必读（也无从知道它在哪个实体）。
 *
 * @param history - 平台读法与分区
 * @param made - 新预览：平台的候选与它的结果增量
 * @param threads - 这条变更请求的讨论
 * @param earlier - 讨论解决时对应的预览（按标识；不在里面的讨论跳过）
 * @returns 要重新打开的讨论标识
 */
export async function reopenedThreadsOf(
  history: TeamHistoryReads,
  made: { readonly candidate: TeamCandidate; readonly delta: TeamRecordDelta },
  threads: readonly Thread[],
  earlier: ReadonlyMap<string, EarlierPreview>
): Promise<string[]> {
  const previewIdOf = (thread: Thread) => thread.resolvedCandidateId ?? thread.candidateId!;
  // 解决时对应的预览已不在（没有存下的变更）的讨论没有可比的取值，同 `governance.ts` 的 `reopenTargets()` 跳过
  const anchored = threads.filter(
    thread =>
      thread.required &&
      thread.resolved &&
      thread.candidateId !== null &&
      thread.recordId !== null &&
      earlier.has(previewIdOf(thread))
  );
  if (anchored.length === 0) return [];
  const previews = anchored.map(thread => earlier.get(previewIdOf(thread))!);
  const seqs = new Map<string, number>();
  for (const { candidate } of [...previews, { candidate: made.candidate }]) {
    if (seqs.has(candidate.target)) continue;
    const seq = await seqOf(history, candidate.target);
    if (seq === null)
      throw new Error(`the target ${candidate.target} of candidate ${candidate.candidateId} is not on the trunk`);
    seqs.set(candidate.target, seq);
  }
  const merges = await history.reads.readMainlineAfter(history.partition, Math.min(...seqs.values()));
  const index = recordIndexOf([
    ...keysOfDelta(made.delta),
    ...previews.flatMap(preview => keysOfChanges(preview.changes)),
    ...merges.flatMap(merge => merge.units)
  ]);
  const wanted = anchored.flatMap(thread => {
    const place = index.locate(thread.recordId!);
    return place === null ? [] : [{ ...place, entityId: thread.recordId! }];
  });
  const rowsAt = new Map<string, Records>();
  const trunkAt = async (target: string) => {
    const known = rowsAt.get(target);
    if (known !== undefined) return known;
    const after = merges.filter(merge => merge.seq > seqs.get(target)!);
    const rows = await trunkRows(history, distinctKeys(wanted), after);
    rowsAt.set(target, rows);
    return rows;
  };
  const reopened: string[] = [];
  for (const thread of anchored) {
    const recordId = thread.recordId!;
    if (index.locate(recordId) === null) continue;
    const preview = earlier.get(previewIdOf(thread))!;
    const old = applyChanges(
      structuredClone(await trunkAt(preview.candidate.target)),
      preview.changes.filter(change => change.entityId === recordId)
    );
    const now = resultRow(made.delta, recordId, await trunkAt(made.candidate.target));
    const before = thread.field ? rowAt(old, recordId)?.fields[thread.field] : rowAt(old, recordId);
    const after = thread.field ? now?.fields[thread.field] : now;
    if (canonical(before) !== canonical(after)) reopened.push(thread.id);
  }
  return reopened;
}

/** 冲突与检查在哪（ADMIN-US-262 AC#11）：记录、实体与记录显示名（实体标题字段在来源、主干、起点里第一处有这条记录的取值；取不到为 null）。 */
function locate(schema: SchemaManifest, sides: Sides, recordId: string) {
  const row = [sides.source, sides.target, sides.base]
    .map(rows => rowAt(rows, recordId))
    .find(value => value !== undefined);
  const titleField = row ? schemaModel(schema).entity(row.entity)?.title : undefined;
  const title = row && titleField !== undefined ? row.fields[titleField] : undefined;
  return { entity: row?.entity ?? null, title: typeof title === 'string' ? title : null };
}

/** 一键合并被拒时的详情（`team-errors.ts` 的 `conflictReport`、`checkReport`）：总数与至多 100 处的位置。 */
export interface RefusalReports {
  readonly conflictReport?: Readonly<Record<string, unknown>>;
  readonly checkReport?: Readonly<Record<string, unknown>>;
}

/**
 * 一键合并被拒时的冲突与检查详情（`governance.ts` 的 `mergeIntoMain()` 的写法）：有冲突写冲突、检查不通过写检查，各自总数与至多 100 处的位置。
 * 两样都没有时不读任何记录。
 *
 * @param history - 平台读法与分区
 * @param candidate - 预览绑定的三个提交与没有被选择覆盖的冲突（平台的候选，或候选预览）
 * @param checks - 预览的 Admin 检查
 * @param places - 检查涉及的记录所在的位置（实体）
 * @param schema - 预览生成时的数据模式
 * @returns 冲突与检查的详情
 */
export async function reportsOf(
  history: TeamHistoryReads,
  candidate: CandidateHeads & { readonly conflicts: readonly TeamConflict[] },
  checks: readonly Check[],
  places: ReadonlyMap<string, TeamRecordKey>,
  schema: SchemaManifest
): Promise<RefusalReports> {
  const conflicts: readonly TeamConflict[] = candidate.conflicts.slice(0, listedIssues);
  const listed = checks.slice(0, listedIssues);
  if (conflicts.length === 0 && listed.length === 0) return {};
  // 部署注入的检查可以指向任何记录标识；不在改动与跨记录读到的记录里的，没有位置可读，实体与显示名为 null（同 `governance.ts` 的 `locate()`）
  const placed = listed.flatMap(check => places.get(check.recordId) ?? []);
  const keys = distinctKeys([...conflicts, ...placed]);
  const sides = await sidesOf(history, candidate, keys);
  return {
    ...(candidate.conflicts.length === 0 ?
      {}
    : {
        conflictReport: {
          conflictCount: candidate.conflicts.length,
          conflicts: conflicts.map(({ entityId, field }) => ({
            recordId: entityId,
            field,
            ...locate(schema, sides, entityId)
          }))
        }
      }),
    ...(checks.length === 0 ?
      {}
    : {
        checkReport: {
          checkCount: checks.length,
          checks: listed.map(check => ({ ...check, ...locate(schema, sides, check.recordId) }))
        }
      })
  };
}
