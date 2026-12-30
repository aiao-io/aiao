/**
 * @fileoverview 合并要搬的那一批变更：源分支自己写的，和目标上已经退掉、得整行带过去的行。
 *
 * @remarks
 * 推送被拒之后，退回远端的那一步也记在变更日志里（远端号是 `LOCAL_ONLY_REMOTE_ID`），每条分支各记各的。那不是用户写的，
 * 合并不搬：搬过去就成了目标分支上的一次新改动，把别人后来的值盖回旧值，还会推上去。它盖掉的改动也不搬，源分支上已经
 * 看不到它们了；跟着上级退回去的外键例外，那次挪动照搬，写成上级现在的号，见 `withPutBack`。
 *
 * 没被远端收下的新行，目标上已经退掉，源分支却接着写过它、或者往它下面放过东西。只搬源分支的那几条，修改没有行可落，
 * 引用它的行外键不成立。所以这样的行整行带过去新建，下一次推送再推一次。别人删掉的、用户自己删掉的、
 * 源分支上也已经没有的不带。带不过去的行怎么办，见 `merge-placement.ts`。
 */
import {
  type AiaoRxBranch,
  type AiaoRxChange,
  changePositionOf,
  ENTITY_BOOKKEEPING_FIELDS,
  type EntityMetadata,
  getAiaoRxChangeEntityIdQueryValues,
  getAiaoRxChangeKey,
  LOCAL_ONLY_REMOTE_ID
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { BranchReach } from './branch-reach.js';
import { forkPointOf } from './find-switch-branch-step.js';
import { type MergeReaders, type MergeSource, place_rows } from './merge-placement.js';
import { RowLog } from './row-log.js';
import type { BranchReaders } from './switch-branch-actions.js';
import type { FindSwitchMetadata } from './switch-net-references.js';
import type { ChangeInTableSet } from './table-set-scope.js';
import { undone_refusals } from './undone-refusals.js';

type Patch = Readonly<Record<string, unknown>>;

/** 推送被拒之后，退回远端的那一步 */
const isPutBack = ({ remoteId }: AiaoRxChange): boolean => remoteId === LOCAL_ONLY_REMOTE_ID;

const without = (patch: Patch | null, fields: ReadonlySet<string>): Patch | null =>
  patch && Object.fromEntries(Object.entries(patch).filter(([field]) => !fields.has(field)));

/** 一条改动之后，这一行上退回时写的值 */
interface PutBack {
  readonly patch: Patch;
  /** 这一行自己后来被拒的改动写过的字段：退回时写的是远端的值。别的是跟着上级退回去的外键 */
  readonly refused: ReadonlySet<string>;
}

/** 几列一起的外键动了一列，别的列也跟着动，搬的时候不能拆开 */
const composite_with = (moved: readonly string[], metadata: EntityMetadata | undefined): string[] =>
  (metadata?.foreignKeys ?? []).flatMap(({ properties }) =>
    properties.some(field => moved.includes(field)) ? properties : []
  );

/**
 * 一条没被拒的改动里，后来退回时写成了别的值的字段换掉；什么都不剩的不搬
 *
 * @remarks
 * - 这一行自己后来被拒，退回时写的是远端的值，不是用户的：修改不再写它。
 * - 上级改号被拒、退回原号，外键跟着上级退了回去：用户往那个上级下面挪的这一次还算数，要搬的是上级现在的号。
 *   推没推过都一样，子分支上的挪动远端收下了也只记日志，业务表里还在原处。
 * - 新建的一律换成退回后的值，整行少一列就建不出来。
 */
const withPutBack = (change: AiaoRxChange, putBack: PutBack, metadata: EntityMetadata | undefined): AiaoRxChange[] => {
  const patch = change.patch as Patch;
  const isReplaced = (field: string): boolean => Object.hasOwn(putBack.patch, field);
  const isDropped = (field: string): boolean => change.type !== 'INSERT' && putBack.refused.has(field);
  const replaced = Object.keys(patch).filter(
    field => isReplaced(field) && !isEqual(patch[field], putBack.patch[field])
  );
  if (replaced.length === 0) return [change];
  const moved = replaced.filter(field => !isDropped(field));
  const values = [...moved, ...composite_with(moved, metadata)]
    .filter(field => isReplaced(field) && !isDropped(field))
    .map(field => [field, putBack.patch[field]]);
  const dropped = new Set(replaced.filter(isDropped));
  const rest = without({ ...patch, ...Object.fromEntries(values) }, dropped)!;
  if (dropped.size > 0 && Object.keys(rest).every(field => ENTITY_BOOKKEEPING_FIELDS.includes(field))) return [];
  return [
    { ...change, patch: rest, inversePatch: without(change.inversePatch as Patch | null, dropped) } as AiaoRxChange
  ];
};

const fieldsOf = ({ patch, inversePatch }: AiaoRxChange): string[] => Object.keys({ ...patch, ...inversePatch });

/** 一行的变更里，在源分支上还算数的 */
const standing_changes = (sameRow: readonly AiaoRxChange[], findMetadata: FindSwitchMetadata): AiaoRxChange[] => {
  // 退回时删掉了这一行，之前写的就都没了
  const kept = sameRow.slice(sameRow.findLastIndex(change => isPutBack(change) && change.type === 'DELETE') + 1);
  const putBacks = kept.filter(isPutBack);
  return kept.flatMap(change => {
    if (isPutBack(change)) return [];
    const later = putBacks.filter(({ id }) => id > change.id);
    if (later.length === 0) return [change];
    if (change.rejectedAt != null || change.type === 'DELETE') return [];
    const refused = kept.filter(({ id, rejectedAt }) => id > change.id && rejectedAt != null);
    const putBack = {
      patch: Object.assign({}, ...later.map(({ patch }) => patch)) as Patch,
      refused: new Set(refused.flatMap(fieldsOf))
    };
    return withPutBack(change, putBack, findMetadata(change.entity, change.namespace));
  });
};

/**
 * 读源分支分叉以来的有效变更：自有、未回滚、`id > fromChangeId`，按 id 升序。
 *
 * @param readers - 见 {@link MergeReaders}
 * @param sourceBranch - 源分支行
 * @param inTableSet - 只留落在目标那套表里的变更，缺省全留；见 `table_set_scope`
 * @returns 源分支上用户写下、还算数的变更
 *
 * @remarks
 * 挂在可写检出位上合并时，源分支里不进影子表集的实体（QueryCache 同步的实体）落不进这套表：照写会改主检出位的表、
 * 记在主检出位的分支名下（US-314 B2.1），所以在这里一并滤掉，`merged` 也只数真正落下的。
 *
 * 退回远端的那一步不算，它盖掉的见 {@link standing_changes}。没退掉的被拒变更还显示在源分支上，照搬；没有生效的删除不搬，
 * 见 `undone-refusals.ts`。
 */
const find_source_changes = async (
  { changeRepository, findMetadata }: MergeReaders,
  sourceBranch: AiaoRxBranch,
  inTableSet: ChangeInTableSet
): Promise<AiaoRxChange[]> => {
  const changes = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: sourceBranch.id },
        { field: 'revertChangeId', operator: '=', value: null },
        ...(sourceBranch.fromChangeId != null ?
          [{ field: 'id' as const, operator: '>' as const, value: sourceBranch.fromChangeId }]
        : [])
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
  // 拉取补记的算在原来的位置上：分叉之前就有的，不是源分支自己写的
  const own = changes.filter(change => changePositionOf(change) > forkPointOf(sourceBranch));
  const undone = undone_refusals(own);
  const effective = own.filter(change => !undone.has(change));
  return [...Map.groupBy(effective, getAiaoRxChangeKey).values()]
    .flatMap(sameRow => standing_changes(sameRow, findMetadata))
    .filter(({ namespace, entity }) => inTableSet(namespace, entity))
    .sort((a, b) => a.id - b.id);
};

/** 一行在源分支上退回时改写过的列：引用的上级改号被拒，外键跟着上级退了回去，源分支上留着的是这个值 */
const put_back_values = (sameRow: readonly AiaoRxChange[], sourceBranchId: string): Patch => {
  const putBacks = sameRow.filter(
    change => change.branchId === sourceBranchId && change.type === 'UPDATE' && isPutBack(change)
  );
  return Object.assign({}, ...putBacks.map(({ patch }) => patch)) as Patch;
};

/**
 * 目标上被拒之后退掉的行：键 → 要用到时整行带过去的那一条，值是源分支动它之前的；不能带的为 `null`
 *
 * @remarks
 * 退掉的是哪一次新建，看目标上的：上次合并带过去的那一次远端收下了，后来又被别人删掉，就不是没被收下的新行。
 */
const find_dropped_rows = async (
  { branchRepository, changeRepository }: BranchReaders,
  sourceBranchId: string,
  targetBranchId: string
): Promise<ReadonlyMap<string, AiaoRxChange | null>> => {
  const putBacks = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'remoteId', operator: '=', value: LOCAL_ONLY_REMOTE_ID },
        { field: 'type', operator: '=', value: 'DELETE' }
      ]
    }
  });
  const dropped = new Map(putBacks.filter(isPutBack).map(change => [getAiaoRxChangeKey(change), change.entityId]));
  if (dropped.size === 0) return new Map();

  const branches = await branchRepository.find({
    where: { combinator: 'and', rules: [] },
    limit: Number.MAX_SAFE_INTEGER
  });
  const byId = new Map(branches.map(branch => [branch.id, branch]));
  const source = new BranchReach(byId.get(sourceBranchId)!, byId);
  const target = new BranchReach(byId.get(targetBranchId)!, byId);
  const atFork = {
    sees: (change: AiaoRxChange): boolean => change.branchId !== sourceBranchId && source.sees(change)
  };
  const changes = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'entityId', operator: 'in', value: getAiaoRxChangeEntityIdQueryValues([...dropped.values()]) },
        { field: 'revertChangeId', operator: '=', value: null }
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
  const rows = new Map<string, AiaoRxChange | null>();
  for (const [key, sameRow] of Map.groupBy(changes, getAiaoRxChangeKey)) {
    if (!dropped.has(key)) continue;
    const log = new RowLog(sameRow);
    const onTarget = log.changesOn(target);
    const last = onTarget.at(-1);
    if (!last || !isPutBack(last) || last.type !== 'DELETE') continue;
    const inserted = onTarget.findLast(({ type }) => type === 'INSERT');
    const { created, values } = log.on(atFork);
    const isCarriable = inserted?.rejectedAt != null && created !== undefined && log.on(source).isPresent;
    const patch = { ...values, ...put_back_values(log.changesOn(source), sourceBranchId) };
    rows.set(key, isCarriable ? ({ ...created, patch, inversePatch: null } as AiaoRxChange) : null);
  }
  return rows;
};

/** {@link read_merge_source} 的入参 */
export interface MergeSourceOptions {
  readonly sourceBranch: AiaoRxBranch;
  readonly targetBranchId: string;
  /** 只留落在目标那套表里的，见 `table_set_scope` */
  readonly inTableSet: ChangeInTableSet;
}

/**
 * 读合并要搬的那一批变更
 *
 * @param readers - 见 {@link MergeReaders}
 * @param options - 见 {@link MergeSourceOptions}
 *
 * @remarks
 * 合并与合并预览取的必须是同一批：预览多算或少算一条，`merged` 就对不上真实合并。
 *
 * @internal
 */
export const read_merge_source = async (
  readers: MergeReaders,
  { sourceBranch, targetBranchId, inTableSet }: MergeSourceOptions
): Promise<MergeSource> => {
  const changes = await find_source_changes(readers, sourceBranch, inTableSet);
  const asIs: MergeSource = { restored: [], changes, left: { changes: [], fields: new Map() } };
  if (changes.length === 0) return asIs;
  const dropped = await find_dropped_rows(readers, sourceBranch.id, targetBranchId);
  return dropped.size === 0 ? asIs : place_rows(readers, changes, dropped, inTableSet);
};
