/**
 * @fileoverview 新预览要读历史的部分（ADMIN-US-290 阶段 E2，构建计划 X9、T20）：接替过的分支「覆盖了主干的更新」的标注（ADMIN-US-257），与
 * 锚定的记录在新结果里变了而重新打开的必须处理讨论。
 *
 * {@link previewHistoryOf} 在平台的 `afterCommand` 里算：版本、主干内容与候选的增量都从 `TeamHookReads` 读，在命令的同一个事务里，不必像
 * 阶段 C 的命令入口那样在调平台之前另算一遍（`lifted-commands.ts` 的 `prepareHistory()` 与 `oneStepPreview()`）。两边的规则相同，
 * `team-history.spec.ts` 在同一段历史上逐项比对。只读分支改到的记录与锚定的记录，成本与原起点（或讨论解决时的预览）以来的主干版本数和
 * 改动量有关，与共享记录总数无关。
 *
 * {@link traceOf} 是引擎那一侧的读法（生成合并预览与接替登记共用），从 `merge-inputs.ts` 移来。
 */
import type { TeamCandidate, TeamRecordKey } from '@aiao/rx-plugin-team';
import type { TeamCommitPartition, TeamHookReads, TeamRecord, TeamRecordDelta } from '@aiao/rx-plugin-team/server';
import { applyChanges, revertChanges } from '../changes.js';
import type { ChangeSet, CommitMeta, Records, SchemaManifest, Thread } from '../model.js';
import { overridesOf, type MainStep, type OverrideMark } from '../overrides.js';
import { canonical, rowAt } from '../records.js';
import { systemFieldOf } from '../schema.js';
import type { MergeInputs } from './plan.js';
import type { CommitStore } from './store.js';
import type { TeamTaskRow } from './team-app-store.js';
import type { TeamCandidateMade } from './team-events.js';
import { adminRecordsOf } from './team-keys.js';

/** 主干上一个版本的标识。 */
type TrunkLink = { readonly id: string };

/**
 * 由新到旧反向应用共享分支上各合并提交的变更（就地修改）。
 *
 * @param rows - 较新时刻的内容
 * @param links - 要撤掉的合并提交，从新到旧
 * @param changes - 各提交的变更，以提交标识为键
 * @returns `rows`
 */
export function revert(rows: Records, links: readonly TrunkLink[], changes: ReadonlyMap<string, ChangeSet[]>): Records {
  for (const link of links) revertChanges(rows, changes.get(link.id) ?? []);
  return rows;
}

/** 主干上的一段版本（从新到旧）连同它们的变更，写成由旧到新的 {@link MainStep}。 */
function mainSteps(
  links: readonly TrunkLink[],
  changes: ReadonlyMap<string, ChangeSet[]>,
  metas: ReadonlyMap<string, Pick<CommitMeta, 'message' | 'authorId'>>
): MainStep[] {
  return links.toReversed().map(link => {
    const meta = metas.get(link.id);
    // 第一父链上的版本一定在提交表里，读不到说明存储已损坏，按内部错误处理
    if (!meta) throw new Error(`The trunk version ${link.id} was not found`);
    return { id: link.id, message: meta.message, authorId: meta.authorId, changes: changes.get(link.id) ?? [] };
  });
}

/**
 * 覆盖标注的输入（ADMIN-US-257 步骤三，生成合并预览与接替登记共用）：沿主干第一父链从起点走到原起点，取这一段各版本对改动过记录的变更，由新到旧反向应用到起点时的
 * 内容上得出原起点时的内容。只读这一段与这些记录，成本与两个起点之间的版本数和改动量有关。原起点不在这条链上时为 null（不标注）。
 *
 * @param store - 提交的存储
 * @param base - 分支的起点
 * @param origin - 分支的原起点
 * @param atBase - 改动过的记录在起点时的内容
 * @param touched - 改动过的记录
 * @returns 原起点时的内容与那一段各版本的变更
 */
export async function traceOf(
  store: CommitStore,
  base: string,
  origin: string,
  atBase: Records,
  touched: readonly string[]
): Promise<MergeInputs['trace']> {
  const segment = await store.path(base, origin);
  if (!segment.reached) return null;
  const ids = segment.links.map(link => link.id);
  const changes = touched.length ? await store.changes(ids, touched) : new Map<string, ChangeSet[]>();
  const originRows = revert(structuredClone(atBase), segment.links, changes);
  return { origin: originRows, steps: mainSteps(segment.links, changes, await store.commits(ids)) };
}

// ———————————————————————————————————————— 平台的钩子里 ————————————————————————————————————————

/**
 * 历史部分用到的钩子读法。`readCandidateDelta` 是平台的后续 P-E3（一个候选的结果相对它绑定的主干头的增量，确定的重算）；平台的
 * `TeamHookReads` 带上它之后，钩子的 `reads` 就满足这里要的。
 */
export type HistoryReads = Pick<
  TeamHookReads,
  'readCandidates' | 'readCommitRecords' | 'readMainlineAfter' | 'readRecords' | 'readTaskChain'
> & {
  readCandidateDelta(partition: TeamCommitPartition, pullId: string, candidateId: string): Promise<TeamRecordDelta>;
};

/** {@link previewHistoryOf} 读的范围：钩子的上下文就满足它。 */
export interface HistoryScope {
  readonly reads: HistoryReads;
  readonly partition: TeamCommitPartition;
}

/** 新预览的来源：来源分支的登记行、变更请求上的全部讨论与工作台当前的清单。 */
export interface HistorySource {
  readonly task: Pick<TeamTaskRow, 'base' | 'originBase'>;
  /** 按创建顺序 */
  readonly threads: readonly Thread[];
  readonly schema: SchemaManifest;
}

/** 新预览的历史部分。 */
export interface PreviewHistory {
  /** 「覆盖了主干的更新」（`candidate_meta.overrides`）；分支没有更新过时为空 */
  readonly overrides: readonly OverrideMark[];
  /** 因锚定的记录在新结果里变了而要重新打开的讨论，按讨论的创建顺序 */
  readonly reopenedThreads: readonly string[];
}

/** 已解决、锚定到某份预览里某条记录的必须处理讨论：新预览可能让它重新打开。 */
type AnchoredThread = Thread & { readonly candidateId: string; readonly recordId: string };
const isAnchored = <T extends Pick<Thread, 'required' | 'resolved' | 'candidateId' | 'recordId'>>(
  thread: T
): thread is T & { readonly candidateId: string; readonly recordId: string } =>
  thread.required && thread.resolved && thread.candidateId !== null && thread.recordId !== null;

/**
 * 新预览要不要读历史（见 {@link previewHistoryOf}）：来源分支接替过（原起点不是起点），或这条变更请求有已解决、锚定到记录的必须处理讨论。
 * 扩展与阶段 C 的命令入口用同一份判断决定要不要先算。
 *
 * @param task - 来源分支
 * @param threads - 这条变更请求上的讨论
 * @returns 要不要读历史
 */
export function needsHistory(
  task: Pick<TeamTaskRow, 'base' | 'originBase'>,
  threads: readonly Pick<Thread, 'required' | 'resolved' | 'candidateId' | 'recordId'>[]
): boolean {
  if (task.originBase !== null && task.originBase !== task.base) return true;
  return threads.some(isAnchored);
}

/**
 * 一批变更单元（或记录）的位置，去重。
 *
 * @param units - 带记录位置的东西
 * @returns 记录位置，按第一次出现的先后
 */
export function touchedKeys(units: readonly TeamRecordKey[]): TeamRecordKey[] {
  const keys = new Map(units.map(unit => [JSON.stringify([unit.namespace, unit.entity, unit.entityId]), unit]));
  return [...keys.values()].map(({ namespace, entity, entityId }) => ({ namespace, entity, entityId }));
}

/**
 * 主干第一父链上一个版本的序号（分区的根为 0）。
 *
 * @param reads - 平台的读取
 * @param partition - 分区
 * @param commitId - 版本
 * @returns 序号；它不在主干的第一父链上为 `null`
 */
export async function trunkSeqOf(
  reads: Pick<TeamHookReads, 'readTaskChain'>,
  partition: TeamCommitPartition,
  commitId: string
): Promise<number | null> {
  const chain = await reads.readTaskChain(partition, commitId, 0);
  return chain.kind === 'mainline' && chain.base === commitId ? chain.seq : null;
}

/** 预览绑定的主干版本的序号：它一定在主干上，不在说明存储已损坏。 */
async function boundSeq({ reads, partition }: HistoryScope, commitId: string): Promise<number> {
  const seq = await trunkSeqOf(reads, partition, commitId);
  if (seq === null) throw new Error(`The trunk version ${commitId} bound by a preview is not on the trunk`);
  return seq;
}

/** 平台存下的单元都经过 Admin 的解析与核对，取值只有 JSON 标量。 */
const changeSetsOf = (units: readonly TeamRecordKey[]) => units as unknown as readonly ChangeSet[];

/** 几条记录在主干上的来龙去脉：某个序号之后各版本对它们的变更，与其间任一版本时的内容。 */
interface TrunkRecords {
  /** 某个序号之后的版本，从新到旧 */
  after(seq: number): (TrunkLink & { readonly seq: number })[];
  readonly changes: ReadonlyMap<string, ChangeSet[]>;
  /** 主干在这个序号时的内容（新的一份）：主干头的内容按之后的版本倒回去 */
  at(seq: number): Records;
}

/**
 * 读几条记录在主干序号 `since` 之后的来龙去脉。
 *
 * @param scope - 读的范围
 * @param since - 最早要问到的主干序号
 * @param units - 说明这些记录在哪个实体里的单元或记录；只看标识在 `ids` 里的
 * @param ids - 要看的记录标识
 */
async function trunkRecords(
  { reads, partition }: HistoryScope,
  since: number,
  units: readonly TeamRecordKey[],
  ids: ReadonlySet<string>
): Promise<TrunkRecords> {
  const wanted = <T extends TeamRecordKey>(items: readonly T[]) => items.filter(item => ids.has(item.entityId));
  const merges = await reads.readMainlineAfter(partition, since);
  const changes = new Map(merges.map(merge => [merge.commitId, [...changeSetsOf(wanted(merge.units))]]));
  const keys = touchedKeys([...wanted(units), ...[...changes.values()].flat()]);
  const rows = adminRecordsOf(await reads.readRecords(partition, keys));
  const after = (seq: number) =>
    merges
      .filter(merge => merge.seq > seq)
      .map(merge => ({ id: merge.commitId, seq: merge.seq }))
      .reverse();
  return { after, changes, at: seq => revert(structuredClone(rows), after(seq), changes) };
}

/** 分支自起点以来的单元，由旧到新。 */
async function branchChanges({ reads, partition }: HistoryScope, commitIds: readonly string[]): Promise<ChangeSet[]> {
  const stored = new Map((await reads.readCommitRecords(partition, commitIds)).map(item => [item.commitId, item]));
  return commitIds.flatMap(id => {
    const record = stored.get(id);
    if (record === undefined) throw new Error(`The branch version ${id} was not found`);
    return changeSetsOf(record.units);
  });
}

/**
 * 「覆盖了主干的更新」：分支在起点之后改到的记录，在原起点、起点与分支头三处的内容，加上主干在「原起点 → 起点」之间的版本。原起点不在起点往回
 * 的主干上时不标注（同 {@link traceOf}）。起点与分支的版本取自候选本身，一键合并之后主干已前进、来源分支已压缩进主干，照样算得出。
 */
async function overrideMarks(
  scope: HistoryScope,
  { task, schema }: HistorySource,
  { candidate, sideCommitIds }: TeamCandidateMade
): Promise<OverrideMark[]> {
  if (task.originBase === null || task.originBase === task.base) return [];
  const base = await boundSeq(scope, candidate.base);
  const origin = await trunkSeqOf(scope.reads, scope.partition, task.originBase);
  if (origin === null || origin > base) return [];
  const branch = await branchChanges(scope, sideCommitIds);
  const trunk = await trunkRecords(scope, origin, branch, new Set(branch.map(change => change.entityId)));
  const segment = trunk.after(origin).filter(link => link.seq <= base);
  const stored = await scope.reads.readCommitRecords(
    scope.partition,
    segment.map(link => link.id)
  );
  const atBase = trunk.at(base);
  return overridesOf({
    origin: trunk.at(origin),
    base: atBase,
    head: applyChanges(structuredClone(atBase), branch),
    steps: mainSteps(segment, trunk.changes, new Map(stored.map(record => [record.commitId, record]))),
    system: systemFieldOf(schema)
  });
}

/** 增量改到的记录：删除的取删除前的，其余取改后的。 */
const deltaRecords = (delta: TeamRecordDelta): TeamRecord[] => [
  ...delta.deletes,
  ...delta.updates.map(update => update.after),
  ...delta.inserts
];

/** 候选的结果里这几条记录的内容：绑定的主干版本时的内容（就地修改）加上候选的增量。 */
function resultRows(target: Records, delta: TeamRecordDelta, ids: ReadonlySet<string>): Records {
  for (const record of delta.deletes) if (ids.has(record.entityId)) delete target[record.entityId];
  const written = [...delta.updates.map(update => update.after), ...delta.inserts];
  return Object.assign(target, adminRecordsOf(written.filter(record => ids.has(record.entityId))));
}

/** 讨论锚定处的取值：给了字段时是那个字段，否则是整条记录；没有为 `undefined`。 */
function anchoredValue(rows: Records, thread: AnchoredThread) {
  const row = rowAt(rows, thread.recordId);
  return thread.field === null ? row : row?.fields[thread.field];
}

/** 锚定同一份预览的讨论里，锚定处的取值在新结果里变了的。 */
async function changedThreads(
  scope: HistoryScope,
  made: TeamCandidateMade,
  previous: TeamCandidate,
  threads: readonly AnchoredThread[]
): Promise<string[]> {
  const ids = new Set(threads.map(thread => thread.recordId));
  const delta = await scope.reads.readCandidateDelta(scope.partition, made.pullId, previous.candidateId);
  const then = await boundSeq(scope, previous.target);
  const now = await boundSeq(scope, made.candidate.target);
  const units = [...deltaRecords(delta), ...deltaRecords(made.delta)];
  // 两份预览的增量与其间的主干版本都没碰到的记录不在其中：两边都没有取值，算没有变
  const trunk = await trunkRecords(scope, Math.min(then, now), units, ids);
  const before = resultRows(trunk.at(then), delta, ids);
  const after = resultRows(trunk.at(now), made.delta, ids);
  return threads
    .filter(thread => canonical(anchoredValue(before, thread)) !== canonical(anchoredValue(after, thread)))
    .map(thread => thread.id);
}

/**
 * 要重新打开的讨论：已解决的必须处理讨论，锚定的记录（或字段）在新结果里的取值，与讨论解决时对应的那份预览（没有记下时是锚定的那份）里的不同。
 */
async function reopenedThreads(scope: HistoryScope, source: HistorySource, made: TeamCandidateMade): Promise<string[]> {
  const anchored = source.threads.filter(isAnchored);
  if (!anchored.length) return [];
  const byPreview = Map.groupBy(anchored, thread => thread.resolvedCandidateId ?? thread.candidateId);
  const stored = await scope.reads.readCandidates(scope.partition, [...byPreview.keys()]);
  const previews = new Map(stored.map(candidate => [candidate.candidateId, candidate]));
  const changed = new Set<string>();
  for (const [candidateId, threads] of byPreview) {
    const previous = previews.get(candidateId);
    if (previous === undefined) throw new Error(`The preview ${candidateId} anchored on ${made.pullId} was not found`);
    for (const id of await changedThreads(scope, made, previous, threads)) changed.add(id);
  }
  return anchored.map(thread => thread.id).filter(id => changed.has(id));
}

/**
 * 一份新预览的历史部分（见文件说明）：在 `afterCommand` 里，候选已经写下之后算。分支没有更新过、也没有锚定的讨论时什么都不读
 * （{@link needsHistory} 为假）。只读、什么都不写：标注由调用方写进 `candidate_meta`，讨论由命令的收尾重新打开。
 *
 * @param scope - 平台的读取与分区
 * @param source - 来源分支、变更请求上的讨论与清单
 * @param made - 这条命令里生成的候选（`team-events.ts` 的 `candidatesOf()`）
 * @returns 覆盖标注与要重新打开的讨论
 * @throws Error 绑定的主干版本、分支的版本或锚定的预览读不到（内部错误）
 */
export async function previewHistoryOf(
  scope: HistoryScope,
  source: HistorySource,
  made: TeamCandidateMade
): Promise<PreviewHistory> {
  return {
    overrides: await overrideMarks(scope, source, made),
    reopenedThreads: await reopenedThreads(scope, source, made)
  };
}
