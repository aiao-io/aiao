/**
 * @fileoverview 合并要搬的那一批变更：源分支自己写的，和目标上已经退掉、得整行带过去的行。
 *
 * @remarks
 * 推送被拒之后，退回远端的那一步也记在变更日志里（远端号是 `LOCAL_ONLY_REMOTE_ID`），每条分支各记各的。那不是用户写的，
 * 合并不搬：搬过去就成了目标分支上的一次新改动，把别人后来的值盖回旧值，还会推上去。
 *
 * 没被远端收下的新行，目标上已经退掉，源分支却接着写过它、或者往它下面放过东西。只搬源分支的那几条，修改没有行可落，
 * 引用它的行外键不成立。所以这样的行整行带过去新建，下一次推送再推一次。别人删掉的、用户自己删掉的不带。
 */
import {
  type AiaoRxBranch,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type EntityMetadata,
  getAiaoRxChangeEntityIdQueryValues,
  getAiaoRxChangeKey,
  getAiaoRxEntityIdentityKey,
  LOCAL_ONLY_REMOTE_ID,
  type MergeStrategy,
  parseAiaoRxChangeKey
} from '@aiao/rx';
import { BranchReach } from './branch-reach.js';
import { RowLog } from './row-log.js';
import {
  type BranchChangeReader,
  get_switch_version_actions,
  type SwitchBranchActionReaders
} from './switch-branch-actions.js';
import type { ChangeInTableSet } from './table-set-scope.js';

type Patch = Readonly<Record<string, unknown>>;

/** 合并与合并预览要读的 */
export interface MergeReaders extends SwitchBranchActionReaders {
  /** 按实体名查元数据，认外键用；没有注册的实体为 `undefined` */
  readonly findMetadata: (entity: string, namespace: string) => EntityMetadata | undefined;
}

/** 合并要搬的 */
export interface MergeSource {
  /** 整行带过去的新行，写成新建；彼此引用，要一次写完 */
  readonly restored: AiaoRxChange[];
  /** 源分支自己的变更，按变更号升序 */
  readonly changes: AiaoRxChange[];
}

/**
 * 读源分支分叉以来的有效变更：自有、未回滚、`id > fromChangeId`，按 id 升序。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param sourceBranch - 源分支行
 * @param inTableSet - 只留落在目标那套表里的变更，缺省全留；见 `table_set_scope`
 * @returns 源分支上用户写下、还算数的变更
 *
 * @remarks
 * 挂在可写检出位上合并时，源分支里不进影子表集的实体（QueryCache 同步的实体）落不进这套表：照写会改主检出位的表、
 * 记在主检出位的分支名下（US-314 B2.1），所以在这里一并滤掉，`merged` 也只数真正落下的。
 *
 * 退回远端的那一步不算；它退掉的那几条被拒的变更也不算，两边一起去掉才是没改过。没退掉的被拒变更还显示在源分支上，照搬。
 */
const find_source_changes = async (
  changeRepository: BranchChangeReader,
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
  const undoneAt = new Map(changes.filter(isUndoing).map(change => [getAiaoRxChangeKey(change), change.id]));
  return changes.filter(
    change =>
      !isUndoing(change) &&
      (change.rejectedAt == null || change.id > (undoneAt.get(getAiaoRxChangeKey(change)) ?? 0)) &&
      inTableSet(change.namespace, change.entity)
  );
};

/** 推送被拒之后，退回远端的那一步 */
const isUndoing = ({ remoteId }: AiaoRxChange): boolean => remoteId === LOCAL_ONLY_REMOTE_ID;

/** 一次写入引用了哪几行，键见 `getAiaoRxChangeKey`；几列一起的外键里没有主键的认不出 */
const referencesOf = (key: string, patch: Patch | null, { findMetadata }: MergeReaders): string[] => {
  const [namespace, entity] = parseAiaoRxChangeKey(key);
  const metadata = findMetadata(entity, namespace);
  if (!metadata || !patch) return [];
  const single = [...metadata.foreignKeyRelationMap].map(([field, relation]) => ({ ...relation, field }));
  const composite = metadata.foreignKeys.flatMap(foreignKey => {
    const field = foreignKey.properties[foreignKey.mappedProperties.indexOf('id')];
    return field === undefined ? [] : [{ ...foreignKey, field }];
  });
  return [...single, ...composite].flatMap(({ field, mappedEntity, mappedNamespace }) => {
    const id = patch[field] as AiaoRxEntityId | null | undefined;
    if (id == null) return [];
    return [`${mappedNamespace || namespace}:${mappedEntity}:${getAiaoRxEntityIdentityKey(id)}`];
  });
};

/** 目标上已经退掉、源分支上却还在的新行：键 → 整行带过去的那一条，值是源分支动它之前的 */
const find_dropped_rows = async (
  { branchRepository, changeRepository }: SwitchBranchActionReaders,
  sourceBranchId: string,
  targetBranchId: string
): Promise<ReadonlyMap<string, AiaoRxChange>> => {
  const undoing = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'remoteId', operator: '=', value: LOCAL_ONLY_REMOTE_ID },
        { field: 'type', operator: '=', value: 'DELETE' }
      ]
    }
  });
  const dropped = new Map(undoing.filter(isUndoing).map(change => [getAiaoRxChangeKey(change), change.entityId]));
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
  const rows = new Map<string, AiaoRxChange>();
  for (const [key, sameRow] of Map.groupBy(changes, getAiaoRxChangeKey)) {
    if (!dropped.has(key)) continue;
    const log = new RowLog(sameRow);
    const { isPresent, last } = log.on(target);
    const { created, values } = log.on(atFork);
    const isDropped = !isPresent && last !== undefined && isUndoing(last) && created?.rejectedAt != null;
    if (isDropped) rows.set(key, { ...created, patch: values, inversePatch: null } as AiaoRxChange);
  }
  return rows;
};

/** {@link read_merge_source} 的入参 */
export interface MergeSourceOptions {
  readonly sourceBranch: AiaoRxBranch;
  readonly targetBranchId: string;
  /** 逐条合并途中的每一步都要写得进去，压缩合并只看最后的样子 */
  readonly strategy: MergeStrategy;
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
  { sourceBranch, targetBranchId, strategy, inTableSet }: MergeSourceOptions
): Promise<MergeSource> => {
  const changes = await find_source_changes(readers.changeRepository, sourceBranch, inTableSet);
  if (changes.length === 0) return { restored: [], changes };
  const dropped = await find_dropped_rows(readers, sourceBranch.id, targetBranchId);
  if (dropped.size === 0) return { restored: [], changes };

  const { updates, inserts } = get_switch_version_actions(changes, true);
  const written =
    strategy === 'normal' ?
      changes.map(change => ({ key: getAiaoRxChangeKey(change), patch: change.patch }))
    : [...updates, ...inserts].map(([key, { patch }]) => ({ key, patch }));
  const needed = new Set([
    ...updates.keys(),
    ...written.flatMap(({ key, patch }) => referencesOf(key, patch as Patch | null, readers))
  ]);
  const restored: AiaoRxChange[] = [];
  // Set 一边遍历一边追加，上级的上级也找全
  for (const key of needed) {
    const row = dropped.get(key);
    if (!row || !inTableSet(row.namespace, row.entity)) continue;
    restored.push(row);
    for (const parent of referencesOf(key, row.patch as Patch, readers)) needed.add(parent);
  }
  return { restored, changes };
};
