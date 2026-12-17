/**
 * @fileoverview 超限拆分（US-324）：工作树的净变更超过单个提交的上限时，按序拆成几个连续提交。
 *
 * @remarks
 * 调用方只给上限（条数，可选的估算字节数），**不挑子集**——epic-006 裁决过「无选择性提交」，平台按依赖把整棵工作树排好，
 * 再按上限切段，最后一个提交之后工作树为空。
 *
 * 外键决定引用何时可以建立或移除。唯一键转让时，先提交释放旧值的修改或删除，再提交接手该值的行。
 * 没有依赖的条目仍按新建、修改、删除分组。若没有可以先写的条目，拒绝拆分以免写出不成立的中间提交。
 *
 * **中断可续。** 每一段是独立的一个事务：拆到第 k 段中断，前 k-1 段已落库，剩余条目仍在工作树里，
 * 调用方重读状态拿到新凭据后再拆，接着拆完。每段的操作 id 由调用方的操作 id 加本段第一条条目的 id 派生，
 * 已提交的条目已离开工作树，重拆时不会撞上已有的段。
 */

import type { EntityMetadata } from '@aiao/rx';
import {
  AiaoRxError,
  decodeAiaoRxChangeEntityId,
  decodeAiaoRxChangePatch,
  deterministicStringify,
  RelationKind
} from '@aiao/rx';
import type { CommitChangeUnitContent } from '../commit/change-unit.js';
import type { WorkingTreeEntry } from './working-tree-entry.entity.js';

/**
 * 单个提交的上限
 *
 * @public
 */
export interface WorkingTreeCommitLimit {
  /** 每个提交最多多少条变更单元；正整数 */
  readonly maxEntries: number;

  /**
   * 每个提交变更单元的估算字节数上限（UTF-8 编码的 JSON）；可选
   *
   * @remarks
   * 只是估算：真实的请求体还取决于使用方的交换编码。单条变更单元本身就超过它时整次拒绝。
   */
  readonly maxBytes?: number;
}

/**
 * 拆分出的一个提交
 *
 * @public
 */
export interface WorkingTreeCommitBatch {
  /** 这个提交的 id */
  readonly commitId: string;

  /** 这个提交里的变更单元数 */
  readonly changeSetCount: number;
}

/** 按命名空间与实体名取元数据；本库没注册时为 `undefined` */
export type WorkingTreeEntityMetadataSource = (namespace: string, entity: string) => EntityMetadata | undefined;

/**
 * 校验上限
 *
 * @throws {@link AiaoRxError} 条数不是正整数，或字节数给了却不是正数
 */
export const assertCommitLimit = (limit: WorkingTreeCommitLimit): void => {
  if (!Number.isSafeInteger(limit.maxEntries) || limit.maxEntries < 1) {
    throw new AiaoRxError(`拆分提交的条数上限必须是正整数，收到 ${String(limit.maxEntries)}`);
  }
  if (limit.maxBytes !== undefined && !(limit.maxBytes > 0)) {
    throw new AiaoRxError(`拆分提交的字节上限必须是正数，收到 ${String(limit.maxBytes)}`);
  }
};

type RowValues = Readonly<Record<string, unknown>>;
type Operation = WorkingTreeEntry['operation'];

const operationOrder = ['insert', 'update', 'delete'] as const;

export interface BatchRow {
  readonly entry: WorkingTreeEntry;
  readonly before: RowValues | null;
  readonly after: RowValues | null;
}

const tupleOf = (fields: readonly string[], row: RowValues | null): unknown[] | undefined => {
  if (!row) return undefined;
  const values = fields.map(field => row[field]);
  return values.some(value => value == null) ? undefined : values;
};

interface ReferenceTarget {
  readonly entity: string;
  readonly namespace: string;
  readonly fields: readonly string[];
}

const entityKey = (target: Pick<ReferenceTarget, 'namespace' | 'entity'>): string =>
  `${target.namespace}:${target.entity}`;

const referenceKey = (target: ReferenceTarget, values: readonly unknown[]): string =>
  deterministicStringify([target.namespace, target.entity, target.fields, values]);

type Reference = ReferenceTarget & { readonly sourceFields: readonly string[] };

const referencesOf = (metadata: EntityMetadata): Reference[] => [
  ...metadata.foreignKeyRelations.map(relation => ({
    namespace: relation.mappedNamespace ?? metadata.namespace,
    entity: relation.mappedEntity,
    sourceFields: [`${relation.name}Id`],
    fields: ['id']
  })),
  ...metadata.foreignKeys.map(key => ({
    namespace: key.mappedNamespace,
    entity: key.mappedEntity,
    sourceFields: key.properties,
    fields: key.mappedProperties
  }))
];

const referenceKeysOf = (references: readonly Reference[], row: RowValues | null): string[] =>
  references.flatMap(reference => {
    const value = tupleOf(reference.sourceFields, row);
    return value ? [referenceKey(reference, value)] : [];
  });

const targetFieldsOf = (references: Iterable<readonly Reference[]>): Map<string, Map<string, ReferenceTarget>> => {
  const targets = new Map<string, Map<string, ReferenceTarget>>();
  for (const relations of references) {
    for (const relation of relations) {
      const group = targets.get(entityKey(relation)) ?? new Map<string, ReferenceTarget>();
      group.set(JSON.stringify(relation.fields), relation);
      targets.set(entityKey(relation), group);
    }
  }
  return targets;
};

interface UniqueKey {
  readonly fields: readonly string[];
  readonly normalized: boolean;
  readonly condition?: string;
}

const uniqueKeysOf = (metadata: EntityMetadata): UniqueKey[] => [
  ...[...metadata.propertyMap.values()]
    .filter(property => property.unique)
    .map(property => ({ fields: [property.name], normalized: false })),
  ...metadata.foreignKeyRelations
    .filter(relation => relation.kind === RelationKind.ONE_TO_ONE || ('unique' in relation && relation.unique))
    .map(relation => ({ fields: [`${relation.name}Id`], normalized: false })),
  ...[...metadata.indexMap.values()]
    .filter(index => index.unique)
    .map(index => ({
      fields: index.properties?.length ? index.properties : [index.name],
      normalized: index.normalized === true,
      condition: index.where && index.name
    }))
];

const uniqueValueOf = (row: RowValues | null, key: UniqueKey): string | undefined => {
  if (!row || key.fields.some(field => !Object.hasOwn(row, field))) return undefined;
  const values = key.fields.map(field => row[field]);
  if (!key.normalized && values.some(value => value == null)) return undefined;
  return deterministicStringify(key.normalized ? values.map(value => String(value ?? '').toLowerCase()) : values);
};

export interface ConditionalUniqueMembership {
  readonly before: ReadonlySet<string>;
  readonly after: ReadonlySet<string>;
}

const keyTransitions = (row: BatchRow, keys: readonly UniqueKey[], membership?: ConditionalUniqueMembership) =>
  keys.flatMap(key => {
    const before =
      key.condition === undefined || membership?.before.has(key.condition) ? uniqueValueOf(row.before, key) : undefined;
    const after =
      key.condition === undefined || membership?.after.has(key.condition) ? uniqueValueOf(row.after, key) : undefined;
    if (before === after) return [];
    const identity = [row.entry.namespace, row.entry.entity, key.fields, key.normalized, key.condition];
    return [
      {
        released: before === undefined ? undefined : JSON.stringify([...identity, before]),
        claimed: after === undefined ? undefined : JSON.stringify([...identity, after])
      }
    ];
  });

interface DependencyNode {
  readonly entry: WorkingTreeEntry;
  readonly dependents: Set<DependencyNode>;
  readonly previousBatch: Set<WorkingTreeEntry>;
  remaining: number;
}

const addPrerequisite = (
  node: DependencyNode | undefined,
  prerequisite: DependencyNode | undefined,
  separate = false
): void => {
  if (!node || !prerequisite || node === prerequisite) return;
  if (separate) node.previousBatch.add(prerequisite.entry);
  if (prerequisite.dependents.has(node)) return;
  prerequisite.dependents.add(node);
  node.remaining++;
};

export const batchRowOf = (
  entry: WorkingTreeEntry,
  metadata: EntityMetadata,
  metadataOf: WorkingTreeEntityMetadataSource,
  current: RowValues | undefined
): BatchRow => {
  const id = decodeAiaoRxChangeEntityId(entry.entityId);
  const rowOf = (patch: RowValues | null): RowValues | null => {
    const decoded = decodeAiaoRxChangePatch(metadata, patch, (entity, namespace) => metadataOf(namespace, entity));
    return decoded === null ? null : { ...current, ...decoded, id };
  };
  return { entry, before: rowOf(entry.inversePatch), after: rowOf(entry.patch) };
};

const indexTargets = (
  row: BatchRow,
  node: DependencyNode,
  targets: Iterable<ReferenceTarget>,
  added: Map<string, DependencyNode>,
  removed: Map<string, DependencyNode>
): void => {
  for (const target of targets) {
    const before = tupleOf(target.fields, row.before);
    const after = tupleOf(target.fields, row.after);
    const oldKey = before && referenceKey(target, before);
    const newKey = after && referenceKey(target, after);
    if (oldKey === newKey) continue;
    if (oldKey) removed.set(oldKey, node);
    if (newKey) added.set(newKey, node);
  }
};

const orderNodes = (nodes: readonly DependencyNode[]): WorkingTreeEntry[] => {
  const ready: Record<Operation, DependencyNode[]> = { insert: [], update: [], delete: [] };
  const next: Record<Operation, number> = { insert: 0, update: 0, delete: 0 };
  for (const node of nodes) if (node.remaining === 0) ready[node.entry.operation].push(node);
  const ordered: WorkingTreeEntry[] = [];
  for (;;) {
    const operation = operationOrder.find(key => next[key] < ready[key].length);
    if (!operation) break;
    const node = ready[operation][next[operation]++];
    ordered.push(node.entry);
    for (const dependent of node.dependents) {
      if (--dependent.remaining === 0) ready[dependent.entry.operation].push(dependent);
    }
  }
  if (ordered.length !== nodes.length) {
    throw new AiaoRxError('工作树存在循环引用或唯一键循环转让，无法拆成依赖顺序有效的提交');
  }
  return ordered;
};

/**
 * 按外键和唯一键的行级依赖排列工作树条目。
 *
 * @param entries - 当前分支的工作树
 * @param metadataOf - 按命名空间与实体名取元数据
 * @param currentOf - 需要补齐复合键或索引条件时已读出的当前行
 * @param memberships - 改动前后落入的各个条件唯一索引
 * @returns 依赖排在接手其数据的条目前的顺序
 * @throws {@link AiaoRxError} 条目的依赖成环
 */
export const planCommitBatches = (
  entries: readonly WorkingTreeEntry[],
  metadataOf: WorkingTreeEntityMetadataSource,
  currentOf: (entry: WorkingTreeEntry) => RowValues | undefined = () => undefined,
  memberships?: ReadonlyMap<WorkingTreeEntry, ConditionalUniqueMembership>
) => {
  const nodes: DependencyNode[] = entries.map(entry => ({
    entry,
    dependents: new Set(),
    previousBatch: new Set(),
    remaining: 0
  }));
  const referencesByMetadata = new Map<EntityMetadata, Reference[]>();
  const known = nodes.flatMap(node => {
    const { entry } = node;
    const metadata = metadataOf(entry.namespace, entry.entity);
    if (!metadata) return [];
    const references = referencesByMetadata.get(metadata) ?? referencesOf(metadata);
    referencesByMetadata.set(metadata, references);
    return [{ node, metadata, references, row: batchRowOf(entry, metadata, metadataOf, currentOf(entry)) }];
  });
  const targets = targetFieldsOf(referencesByMetadata.values());
  const added = new Map<string, DependencyNode>();
  const removed = new Map<string, DependencyNode>();
  for (const { node, row } of known) {
    indexTargets(row, node, targets.get(entityKey(row.entry))?.values() ?? [], added, removed);
  }
  const releases = new Map<string, DependencyNode>();
  const claims: [string, DependencyNode][] = [];
  const keysByMetadata = new Map<EntityMetadata, UniqueKey[]>();
  for (const { node, metadata, references, row } of known) {
    for (const key of referenceKeysOf(references, row.after)) {
      const parent = added.get(key);
      addPrerequisite(node, parent, parent?.entry.operation === 'update' && node.entry.operation === 'insert');
    }
    for (const key of referenceKeysOf(references, row.before)) {
      const parent = removed.get(key);
      addPrerequisite(parent, node, parent?.entry.operation === 'delete' && node.entry.operation === 'update');
    }
    const uniqueKeys = keysByMetadata.get(metadata) ?? uniqueKeysOf(metadata);
    keysByMetadata.set(metadata, uniqueKeys);
    for (const { released, claimed } of keyTransitions(row, uniqueKeys, memberships?.get(row.entry))) {
      if (released !== undefined) releases.set(released, node);
      if (claimed !== undefined) claims.push([claimed, node]);
    }
  }
  for (const [key, node] of claims) {
    const release = releases.get(key);
    addPrerequisite(node, release, release?.entry.operation === 'update' && node.entry.operation === 'insert');
  }
  return {
    ordered: orderNodes(nodes),
    previousBatch: new Map(nodes.map(node => [node.entry, node.previousBatch]))
  };
};

/** 用于测试行级依赖的次序。 */
export const orderEntriesForCommitBatches = (
  entries: readonly WorkingTreeEntry[],
  metadataOf: WorkingTreeEntityMetadataSource
): WorkingTreeEntry[] => planCommitBatches(entries, metadataOf).ordered;

/** 变更单元的估算字节数：UTF-8 编码的 JSON */
export const estimateChangeUnitBytes = (unit: CommitChangeUnitContent): number =>
  new TextEncoder().encode(JSON.stringify(unit)).length;

/** 已按依赖与上限拆好的连续提交。 */
export type CommitBatchPlan = readonly (readonly WorkingTreeEntry[])[];

/**
 * 从排好序的工作树切出全部连续批次。任一条目超限时在写入第一批之前拒绝。
 *
 * @param ordered - 排好依赖顺序的条目
 * @param limit - 单个提交的上限
 * @param unitOf - 条目对应的变更单元（估算字节用）
 * @param previousBatch - 必须在本批之前已经提交的条目
 * @returns 要写入的各批
 */
export const splitCommitBatches = (
  ordered: readonly WorkingTreeEntry[],
  limit: WorkingTreeCommitLimit,
  unitOf: (entry: WorkingTreeEntry) => CommitChangeUnitContent,
  previousBatch?: ReadonlyMap<WorkingTreeEntry, ReadonlySet<WorkingTreeEntry>>
): CommitBatchPlan => {
  const batches: WorkingTreeEntry[][] = [];
  const included = new Set<WorkingTreeEntry>();
  const byteLimit = limit.maxBytes;
  let batch: WorkingTreeEntry[] = [];
  let bytes = 0;
  for (const entry of ordered) {
    const size = byteLimit === undefined ? 0 : estimateChangeUnitBytes(unitOf(entry));
    if (byteLimit !== undefined && size > byteLimit) {
      throw new AiaoRxError(
        `变更单元 ${entry.namespace}:${entry.entity}#${entry.entityId} 自己就超过了单个提交的字节上限 ${byteLimit}，无法拆分`
      );
    }
    const needsEarlierBatch = [...(previousBatch?.get(entry) ?? [])].some(dependency => included.has(dependency));
    if (
      needsEarlierBatch ||
      batch.length === limit.maxEntries ||
      (byteLimit !== undefined && bytes + size > byteLimit)
    ) {
      batches.push(batch);
      batch = [];
      included.clear();
      bytes = 0;
    }
    batch.push(entry);
    included.add(entry);
    bytes += size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
};
