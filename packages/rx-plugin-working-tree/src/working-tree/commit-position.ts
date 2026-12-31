/**
 * @fileoverview 在一条分支的变更日志上找一个提交的位置：从 tip 往回退，退到数据与那次提交逐字段相同为止（US-314）。
 *
 * @remarks
 * 提交落库时记下的分叉点指着它当时所在的分支。那条分支后来删掉了，提交却可能已经导入到别的分支上——分叉点指空，
 * 而数据还在：导入把每个提交的单元逐个写进了接收分支的变更日志。这里就在接收分支上把那一点找回来。
 *
 * **位置由数据核对出来，不靠数条数。** 两边从同一个起点（分支此刻的数据）往回退：
 *
 * - 目标那一边：先撤掉工作树条目回到 HEAD，再沿第一父链逐个撤掉提交，得到目标提交的数据；
 * - 日志那一边：沿谱系从新到旧逐条撤掉没回滚的变更——切分支折叠的正是这同一批行。
 *
 * 退到两边每一行都相同的那一条，就是能拿来建分支的位置。导入进来的变更被撤销过、日志里再也拼不出那份数据时一处都对不上，
 * 交回「找不到」；宁可拒绝，不交出一个数据对不上的位置。
 *
 * 簿记字段与只读字段不参与比较（口径与导入前像核对同一份，{@link preImageFieldOf}）。
 *
 * **加密列只认信封逐字相同。** 跳过它不行：「只改了密文」的那条变更两侧就看着一样，找到的位置会带着别的提交的密文。
 * 比明文也不行：本插件不解密。在这条分支上直接改的，变更日志与提交记的是同一份信封，对得上；导入进来的提交落业务表时
 * 重新加密过，两份信封不同——目标之后有这样的提交改过加密列，就判不出那一格是不是同一个值，按 `undecidable` 拒绝。
 */

import type { AiaoRxChange, AiaoRxEntityId, EntityMetadata, TransactionExecutor } from '@aiao/rx';
import { AiaoRxChange as AiaoRxChangeEntity, changePositionOf, getAiaoRxChangeKey } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { resolveFirstParentReplayPath } from '../commit/commit-ancestry.js';
import { decodeCommitChangeSetUnits } from '../commit/commit-codec.js';
import {
  branchTipOf,
  lineageSegmentsOf,
  placedRules,
  type LineagePosition,
  type LineageSegment
} from '../commit/commit-fork-point.js';
import { readBranchEntries } from './capture-runtime.js';
import { comparablePreImageValue, preImageFieldOf } from './import-precondition.js';
import { decodeWorkingTreeEntryUnit, toProjectionChange } from './projection-actions.js';
import { readReplayPathChangeSets } from './restore-precheck.js';
import type { VersionedDomain } from './versioned-domain.js';
import type { WorkingTreePatchCodecContext } from './working-tree-patch-codec.js';

/** 比较两边数据要用到的那两份清单。 */
export interface CommitPositionScope {
  /** 版本化域：不进版本控制的实体与字段不参与比较 */
  readonly domain: VersionedDomain;
  /** 元数据解析上下文 */
  readonly codec: WorkingTreePatchCodecContext;
}

/** 从哪条分支上找哪个提交。 */
export interface CommitPositionQuery {
  /** 在这条分支的谱系上找 */
  readonly branchId: string;
  /** 这条分支的 HEAD */
  readonly headCommitId: string | null;
  /** 要找的提交；调用方已经判过它从 HEAD 可达 */
  readonly commitId: string;
}

/** {@link locateCommitPosition} 的结论。 */
export type CommitPosition =
  | {
      /** 判别位：找到了 */
      readonly kind: 'found';
      /** 数据与那次提交相同的位置 */
      readonly position: LineagePosition;
    }
  | {
      /**
       * 判别位：找不到。
       *
       * - `never_applied`：提交只经合并侧枝可达（或路径上有认不出的实体），它的数据从没单独落在这条分支上；
       * - `undecidable`：目标之后改过加密列，而密文对不上，判不出是不是同一个值（见文件头）；
       * - `rewritten`：落过，但撤销 / 重做之后日志里拼不出那份数据了。
       */
      readonly kind: 'never_applied' | 'undecidable' | 'rewritten';
    };

/** 一行在某一点上的样子。 */
interface RowImage {
  /** 这一行在不在 */
  readonly exists: boolean;
  /** `values` 是不是整行；不是整行时，没列出的字段与起点上相同 */
  readonly whole: boolean;
  /** 参与比较的字段 → 归一之后的值 */
  readonly values: ReadonlyMap<string, unknown>;
}

/** 一行从起点退到此刻：起点上的样子（只含退过的字段）与此刻的样子。 */
interface RowTrace {
  readonly tip: RowImage;
  readonly at: RowImage;
}

/** 退过的行；键是 `getAiaoRxChangeKey`。 */
type RowTraces = Map<string, RowTrace>;

/** 退一步要读的那几列。 */
type UndoableChange = Pick<AiaoRxChange, 'type' | 'namespace' | 'entity' | 'patch' | 'inversePatch'> & {
  readonly entityId: AiaoRxEntityId;
};

/** 加密列的值：包一层，与一个恰好长得像信封的明文分开，也好认出「碰过加密列」。 */
class SealedValue {
  constructor(readonly envelope: unknown) {}
}

const ABSENT: RowImage = { exists: false, whole: true, values: new Map() };

/** 一页读多少条变更。 */
const CHANGES_PER_PAGE = 500;

/** 一个字段归一之后的值；不参与比较时交回 `undefined`。 */
const comparableOf = (
  scope: CommitPositionScope,
  metadata: EntityMetadata | undefined,
  field: string,
  value: unknown
): unknown => {
  if (!metadata) return value ?? null;
  const verdict = preImageFieldOf(scope.domain, scope.codec, metadata, field);
  if (verdict.kind === 'compare') return comparablePreImageValue(verdict.type, value, 'unit');
  if (verdict.kind === 'unknown') return value ?? null;
  return verdict.because === 'encrypted' ? new SealedValue(value) : undefined;
};

/** 一份补丁里参与比较的那些字段。 */
const comparableValuesOf = (
  scope: CommitPositionScope,
  change: UndoableChange,
  patch: Readonly<Record<string, unknown>> | null | undefined
): Map<string, unknown> => {
  const metadata = scope.codec.resolveTargetMetadata(change.entity, change.namespace);
  const pairs = Object.entries(patch ?? {}).map(
    ([field, value]) => [field, comparableOf(scope, metadata, field, value)] as const
  );
  return new Map(pairs.filter(([, value]) => value !== undefined));
};

/**
 * 把一条变更从一行上撤掉。
 *
 * @remarks
 * 撤销插入，这一行就不在；撤销删除，回到删除前的整行；撤销修改，补上改之前的值。起点上的值只在这一行一路都是「修改」时
 * 才要补——新的先到，已经有的不动；碰到过插入或删除，起点上的样子当时就已经齐了。
 */
const undoOnRow = (scope: CommitPositionScope, trace: RowTrace | undefined, change: UndoableChange): RowTrace => {
  const after = (): RowImage => ({
    exists: true,
    whole: false,
    values: comparableValuesOf(scope, change, change.patch)
  });
  const before = comparableValuesOf(scope, change, change.inversePatch);
  if (change.type === 'INSERT') return { tip: trace?.tip ?? after(), at: ABSENT };
  if (change.type === 'DELETE') return { tip: trace?.tip ?? ABSENT, at: { exists: true, whole: true, values: before } };
  if (!trace) return { tip: after(), at: { exists: true, whole: false, values: before } };
  const at = { ...trace.at, values: new Map([...trace.at.values, ...before]) };
  if (trace.at.whole) return { tip: trace.tip, at };
  return { tip: { ...trace.tip, values: new Map([...after().values, ...trace.tip.values]) }, at };
};

/** 退一条变更；不进版本控制的实体不留痕迹。交回碰到的那一行的键。 */
const undoChange = (scope: CommitPositionScope, traces: RowTraces, change: UndoableChange): string => {
  const key = getAiaoRxChangeKey(change as AiaoRxChange);
  if (scope.domain.classifyEntity(change.entity, change.namespace) === 'tracked') {
    traces.set(key, undoOnRow(scope, traces.get(key), change));
  }
  return key;
};

/** 一个字段此刻的值；这一边没退到过它，就与起点上相同，起点上的值由退到过它的另一边给出。 */
const valueAt = (own: RowTrace | undefined, other: RowTrace | undefined, field: string): unknown => {
  if (own?.at.values.has(field)) return own.at.values.get(field);
  if (own?.at.whole) return null;
  return other?.tip.values.get(field) ?? null;
};

/** 两边退到的这一行是不是同一个样子；一边没碰过它，就拿起点上的样子去比。 */
const isSameRow = (left: RowTrace | undefined, right: RowTrace | undefined): boolean => {
  const leftExists = left?.at.exists ?? right?.tip.exists;
  const rightExists = right?.at.exists ?? left?.tip.exists;
  if (leftExists !== rightExists) return false;
  if (!leftExists) return true;
  const fields = new Set([...(left?.at.values.keys() ?? []), ...(right?.at.values.keys() ?? [])]);
  return [...fields].every(field => isEqual(valueAt(left, right, field), valueAt(right, left, field)));
};

/** 退过的行里有没有碰过加密列。 */
const touchesSealedValue = (traces: RowTraces): boolean =>
  [...traces.values()].some(trace => [...trace.at.values.values()].some(value => value instanceof SealedValue));

/**
 * 从分支此刻的数据退到目标提交：撤掉工作树条目，再沿第一父链撤掉提交。
 *
 * @returns 退过的行；目标不在第一父链上、或路径上有本进程认不出的实体时为 `undefined`
 */
const traceBackToCommit = async (
  executor: TransactionExecutor,
  scope: CommitPositionScope,
  query: CommitPositionQuery
): Promise<RowTraces | undefined> => {
  const resolved = await resolveFirstParentReplayPath(executor, query.headCommitId, query.commitId);
  if (resolved.kind !== 'path') return undefined;
  const replay = await readReplayPathChangeSets(executor, scope.codec, resolved.path);
  if (!replay.ok) return undefined;

  const entries = await readBranchEntries(executor, query.branchId);
  const units = [
    ...entries.map(entry => decodeWorkingTreeEntryUnit(scope.codec, entry)),
    ...replay.changeSets.flatMap(rows => decodeCommitChangeSetUnits(scope.codec, rows).toReversed())
  ];
  const traces: RowTraces = new Map();
  for (const change of units.map(toProjectionChange)) undoChange(scope, traces, change);
  return traces;
};

/** 一条分支上拉取补记的、有位置的变更，从新到旧；没有位置的一直都是这样，没有改过什么，不用退 */
const placedNewestFirst = async (
  executor: TransactionExecutor,
  { branchId, upTo }: LineageSegment
): Promise<AiaoRxChange[]> => {
  const placed = await executor.getRepository(AiaoRxChangeEntity).find({
    where: {
      combinator: 'and',
      rules: [...placedRules(branchId, upTo), { field: 'revertChangeId', operator: '=', value: null }]
    }
  });
  return placed.sort((a, b) => changePositionOf(b) - changePositionOf(a) || b.id - a.id);
};

/** 一条分支上按自己的编号排的变更，从新到旧；分页读 */
async function* writtenNewestFirst(
  executor: TransactionExecutor,
  segment: LineageSegment
): AsyncGenerator<AiaoRxChange> {
  const changes = executor.getRepository(AiaoRxChangeEntity);
  let upTo = segment.upTo;
  while (upTo > 0) {
    const page = await changes.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'branchId', operator: '=', value: segment.branchId },
          { field: 'localId', operator: '=', value: null },
          { field: 'id', operator: '<=', value: upTo },
          { field: 'revertChangeId', operator: '=', value: null }
        ]
      },
      orderBy: [{ field: 'id', sort: 'desc' }],
      limit: CHANGES_PER_PAGE
    });
    yield* page;
    upTo = page.length < CHANGES_PER_PAGE ? 0 : page[page.length - 1].id - 1;
  }
}

/**
 * 一条分支谱系上没回滚的变更，从 tip 往根、从新到旧；找到位置就不再往前读。
 *
 * @remarks
 * 拉取补记的按它算在的位置插进去，与切分支、建分支同一份口径，见 `changePositionOf`；同一个位置上补记的在后。
 */
async function* lineageChangesNewestFirst(
  executor: TransactionExecutor,
  segments: readonly LineageSegment[]
): AsyncGenerator<{ readonly branchId: string; readonly change: AiaoRxChange }> {
  for (const segment of segments) {
    const { branchId } = segment;
    const placed = await placedNewestFirst(executor, segment);
    for await (const change of writtenNewestFirst(executor, segment)) {
      while (placed.length > 0 && changePositionOf(placed[0]) >= change.id) yield { branchId, change: placed.shift()! };
      yield { branchId, change };
    }
    for (const change of placed) yield { branchId, change };
  }
}

/**
 * 在一条分支的谱系上找一个提交的位置。
 *
 * @param executor - 当前事务执行器；只读
 * @param scope - 见 {@link CommitPositionScope}
 * @param query - 见 {@link CommitPositionQuery}
 * @returns 见 {@link CommitPosition}
 *
 * @remarks
 * 有几处数据都相同时取最新的那一处：从 tip 往回退，先遇到它。它不会早于那个提交自己的最后一条变更，
 * 所以不会把一次写入切成两半。
 *
 * 每退一条只重比它碰到的那一行，代价是「tip 到那个位置之间的变更数」加「HEAD 到目标的提交单元数」，与整段历史无关；
 * 找不到时才会读完整条谱系。
 */
export const locateCommitPosition = async (
  executor: TransactionExecutor,
  scope: CommitPositionScope,
  query: CommitPositionQuery
): Promise<CommitPosition> => {
  const target = await traceBackToCommit(executor, scope, query);
  if (!target) return { kind: 'never_applied' };

  const { changeId } = await branchTipOf(executor, query.branchId);
  const segments = await lineageSegmentsOf(executor, query.branchId, changeId);
  const traces: RowTraces = new Map();
  const differing = new Set([...target.keys()].filter(key => !isSameRow(undefined, target.get(key))));
  /** 上一条在哪里：同一个位置上的几条要么都算、要么都不算，停不在它们中间 */
  let passed = '';
  for await (const { branchId, change } of lineageChangesNewestFirst(executor, segments)) {
    const position = { branchId, changeId: changePositionOf(change) };
    const place = `${branchId} ${position.changeId}`;
    if (differing.size === 0 && place !== passed) return { kind: 'found', position };
    passed = place;
    const key = undoChange(scope, traces, change);
    if (isSameRow(traces.get(key), target.get(key))) differing.delete(key);
    else differing.add(key);
  }
  if (differing.size > 0) return { kind: touchesSealedValue(target) ? 'undecidable' : 'rewritten' };
  // 一路退到了谱系的起点：停在最靠根的那一段自己的分叉点上
  return { kind: 'found', position: { branchId: segments.at(-1)?.branchId ?? query.branchId, changeId: null } };
};
