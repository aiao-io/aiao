/**
 * @fileoverview 超限拆分（US-324）：工作树的净变更超过单个提交的上限时，按序拆成几个连续提交。
 *
 * @remarks
 * 调用方只给上限（条数，可选的估算字节数），**不挑子集**——epic-006 裁决过「无选择性提交」，平台按依赖把整棵工作树排好，
 * 再按上限切段，最后一个提交之后工作树为空。
 *
 * 外键决定引用何时可以建立或移除。唯一键转让时，先提交释放旧值的修改或删除，再提交接手该值的行。
 * 没有依赖的条目仍按新建、修改、删除分组。
 *
 * **成环的放进同一个提交。** 互换唯一值、互相引用的几条，谁先提交都会留下不成立的中间版本，只能一起提交；重放一个提交时
 * 会自己排好先后（见核心 `unique-write-order`）。这一组超过上限，或者放在一起重放会丢行的，在写入第一批之前拒绝。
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

/** 一行占着的唯一值：有没有让出看 `exact`，要的是不是它看 `folded`；理由见核心 `unique-write-order.ts` 的 `OccupiedKey` */
interface UniqueValue {
  readonly exact: string;
  readonly folded: string;
}

/** 逐字转小写，与 PG 的 `lower()` 一致；和核心 `unique-write-order.ts` 的 `foldCase` 是同一口径 */
const foldCase = (text: string): string =>
  Array.from(text, char => String.fromCodePoint(char.toLowerCase().codePointAt(0)!)).join('');

const uniqueValueOf = (row: RowValues | null, key: UniqueKey): UniqueValue | undefined => {
  if (!row || key.fields.some(field => !Object.hasOwn(row, field))) return undefined;
  const values = key.fields.map(field => row[field]);
  if (!key.normalized && values.some(value => value == null)) return undefined;
  const exact = deterministicStringify(key.normalized ? values.map(value => String(value ?? '')) : values);
  return { exact, folded: key.normalized ? foldCase(exact) : exact };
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
    if (before?.exact === after?.exact) return [];
    const identity = [row.entry.namespace, row.entry.entity, key.fields, key.normalized, key.condition];
    return [
      {
        released: before && JSON.stringify([...identity, before.folded]),
        claimed: after && JSON.stringify([...identity, after.folded])
      }
    ];
  });

interface DependencyNode {
  readonly entry: WorkingTreeEntry;
  readonly prerequisites: Set<DependencyNode>;
  readonly dependents: Set<DependencyNode>;
  readonly previousBatch: Set<WorkingTreeEntry>;
  /** 它要接手的唯一值，现在被哪几条占着 */
  readonly claimedFrom: Set<WorkingTreeEntry>;
}

const addPrerequisite = (
  node: DependencyNode | undefined,
  prerequisite: DependencyNode | undefined,
  separate = false
): void => {
  if (!node || !prerequisite || node === prerequisite) return;
  if (separate) node.previousBatch.add(prerequisite.entry);
  prerequisite.dependents.add(node);
  node.prerequisites.add(prerequisite);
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

/** 从一个节点出发，走过的节点按「走完」的先后排列；用显式的栈而不是递归，接力有整批那么长 */
const finishOrder = (
  start: DependencyNode,
  nextOf: (node: DependencyNode) => Iterable<DependencyNode>,
  seen: Set<DependencyNode>
): DependencyNode[] => {
  const finished: DependencyNode[] = [];
  const stack = [{ node: start, next: nextOf(start)[Symbol.iterator]() }];
  seen.add(start);
  while (stack.length > 0) {
    const { node, next } = stack[stack.length - 1];
    const step = next.next();
    if (step.done) {
      finished.push(node);
      stack.pop();
    } else if (!seen.has(step.value)) {
      seen.add(step.value);
      stack.push({ node: step.value, next: nextOf(step.value)[Symbol.iterator]() });
    }
  }
  return finished;
};

/** 只能放进同一个提交的一组条目；绝大多数只有一条 */
interface CommitGroup {
  readonly members: DependencyNode[];
  /** 组外还没排好的先后要求 */
  remaining: number;
}

/** 把互相等着对方的条目归成一组（强连通分量，Kosaraju 算法）；组与组内都保持捕获顺序 */
const groupNodes = (nodes: readonly DependencyNode[]): Map<DependencyNode, CommitGroup> => {
  const seen = new Set<DependencyNode>();
  const finished = nodes.flatMap(node => (seen.has(node) ? [] : finishOrder(node, item => item.dependents, seen)));
  const grouped = new Set<DependencyNode>();
  const groupOf = new Map<DependencyNode, CommitGroup>();
  for (const node of finished.reverse()) {
    if (grouped.has(node)) continue;
    const group: CommitGroup = { members: [], remaining: 0 };
    for (const member of finishOrder(node, item => item.prerequisites, grouped)) groupOf.set(member, group);
  }
  for (const node of nodes) {
    const group = groupOf.get(node)!;
    group.members.push(node);
    for (const prerequisite of node.prerequisites) if (groupOf.get(prerequisite) !== group) group.remaining++;
  }
  return groupOf;
};

const orderNodes = (nodes: readonly DependencyNode[]): DependencyNode[][] => {
  const groupOf = groupNodes(nodes);
  const ready: Record<Operation, CommitGroup[]> = { insert: [], update: [], delete: [] };
  const next: Record<Operation, number> = { insert: 0, update: 0, delete: 0 };
  const enqueue = (group: CommitGroup): void => {
    ready[group.members[0].entry.operation].push(group);
  };
  for (const group of new Set(nodes.map(node => groupOf.get(node)!))) if (group.remaining === 0) enqueue(group);
  const ordered: DependencyNode[][] = [];
  for (;;) {
    const operation = operationOrder.find(key => next[key] < ready[key].length);
    if (!operation) return ordered;
    const group = ready[operation][next[operation]++];
    ordered.push(group.members);
    for (const dependent of group.members.flatMap(node => [...node.dependents])) {
      const waiting = groupOf.get(dependent)!;
      if (waiting !== group && --waiting.remaining === 0) enqueue(waiting);
    }
  }
};

const describeEntry = ({ namespace, entity, entityId }: WorkingTreeEntry): string =>
  `${namespace}:${entity}#${entityId}`;

const describeGroup = (group: readonly WorkingTreeEntry[]): string =>
  group.slice(0, 5).map(describeEntry).join('、') + (group.length > 5 ? ` 等 ${group.length} 条` : '');

/**
 * 把哪几条的唯一值改成临时值，这一组就拆得开：接手被删父行所占值的那几条。
 *
 * 组里别的接手不用动：它们一条等一条，断开这几处就排得出先后。被删的父行自己也是别的被删行的子行时，
 * 上一级要等它，接手上一级的值也就是在等它，一并算上。
 *
 * @param group - 成环的一组
 * @param removals - 组里要等子行先挪走的删除
 */
const claimantsOf = (group: readonly DependencyNode[], removals: readonly DependencyNode[]): DependencyNode[] => {
  const members = new Set(group);
  const waitedOn = new Set(removals);
  // 遍历途中加进来的也会走到
  for (const node of waitedOn) {
    for (const dependent of node.dependents) {
      if (members.has(dependent) && !dependent.claimedFrom.has(node.entry)) waitedOn.add(dependent);
    }
  }
  const released = new Set([...waitedOn].map(node => node.entry));
  return group.filter(({ claimedFrom }) => [...claimedFrom].some(entry => released.has(entry)));
};

/**
 * 一组里既要删父行、又要先把子行挪走的，不能放进同一个提交。
 *
 * 提交会到还没升级的设备上重放。`0.0.31` 及以前先执行删除：那时子行还挂在父行下面，外键级联会把它一起删掉，
 * 后面的修改落空而且不报错。
 */
const assertNoCascadeLoss = (group: readonly DependencyNode[]): void => {
  const entries = new Set(group.map(node => node.entry));
  const removals = group.filter(
    ({ entry, previousBatch }) => entry.operation === 'delete' && [...previousBatch].some(item => entries.has(item))
  );
  if (removals.length === 0) return;
  const [{ entry, previousBatch }] = removals;
  const moved = group.find(node => previousBatch.has(node.entry))!.entry;
  // 要改的不一定是挪走的这一条：它可能只是挪到了接手旧名称的新父行下面。全部列出来，漏改一条就会再被拒
  const claimants = claimantsOf(group, removals).map(node => describeEntry(node.entry));
  const advice =
    claimants.length > 0 ?
      `先把 ${claimants.join('、')} 的唯一值改成临时值提交一次，再改成最终的值`
    : '先只做这两步提交一次，再做别的修改';
  throw new AiaoRxError(
    `无法拆分提交：${describeEntry(moved)} 要先从 ${describeEntry(entry)} 下面挪走，${describeEntry(entry)} 才能删除，` +
      `可它又要等这条删除之后才写得进去。${advice}`
  );
};

/** 切段时要守的约束，由 {@link planCommitBatches} 算出。 */
export interface CommitBatchConstraints {
  /** 每一条必须在自己这一批之前已经提交的条目 */
  readonly previousBatch: ReadonlyMap<WorkingTreeEntry, ReadonlySet<WorkingTreeEntry>>;

  /** 只能放进同一个提交的条目 → 它所在的整组；没有成环的不列 */
  readonly together: ReadonlyMap<WorkingTreeEntry, readonly WorkingTreeEntry[]>;
}

/**
 * 按外键和唯一键的行级依赖排列工作树条目。
 *
 * @param entries - 当前分支的工作树
 * @param metadataOf - 按命名空间与实体名取元数据
 * @param currentOf - 需要补齐复合键或索引条件时已读出的当前行
 * @param memberships - 改动前后落入的各个条件唯一索引
 * @returns 依赖排在接手其数据的条目前的顺序，以及切段时要守的约束
 * @throws {@link AiaoRxError} 成环的几条放进同一个提交会在重放时丢行
 */
export const planCommitBatches = (
  entries: readonly WorkingTreeEntry[],
  metadataOf: WorkingTreeEntityMetadataSource,
  currentOf: (entry: WorkingTreeEntry) => RowValues | undefined = () => undefined,
  memberships?: ReadonlyMap<WorkingTreeEntry, ConditionalUniqueMembership>
): CommitBatchConstraints & { readonly ordered: WorkingTreeEntry[] } => {
  const nodes: DependencyNode[] = entries.map(entry => ({
    entry,
    prerequisites: new Set(),
    dependents: new Set(),
    previousBatch: new Set(),
    claimedFrom: new Set()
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
  // 同一个折叠后的值可以有几条占着：SQLite 里 É 与 é 是两个值
  const releases = new Map<string, DependencyNode[]>();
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
      if (released !== undefined) releases.set(released, [...(releases.get(released) ?? []), node]);
      if (claimed !== undefined) claims.push([claimed, node]);
    }
  }
  for (const [key, node] of claims) {
    for (const release of releases.get(key) ?? []) {
      if (release !== node) node.claimedFrom.add(release.entry);
      addPrerequisite(node, release, release.entry.operation === 'update' && node.entry.operation === 'insert');
    }
  }
  const groups = orderNodes(nodes);
  const cycles = groups.filter(group => group.length > 1);
  for (const cycle of cycles) assertNoCascadeLoss(cycle);
  const together = cycles.map(cycle => cycle.map(node => node.entry));
  return {
    ordered: groups.flat().map(node => node.entry),
    previousBatch: new Map(nodes.map(node => [node.entry, node.previousBatch])),
    together: new Map(together.flatMap(cycle => cycle.map(entry => [entry, cycle] as const)))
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

/** 一组条目的估算字节数，没给字节上限时不算；放不进单个提交时拒绝 */
const groupBytes = (
  group: readonly WorkingTreeEntry[],
  { maxEntries, maxBytes }: WorkingTreeCommitLimit,
  unitOf: (entry: WorkingTreeEntry) => CommitChangeUnitContent
): number => {
  const sizes = maxBytes === undefined ? [] : group.map(entry => estimateChangeUnitBytes(unitOf(entry)));
  const oversized = maxBytes === undefined ? -1 : sizes.findIndex(size => size > maxBytes);
  if (oversized !== -1) {
    throw new AiaoRxError(
      `变更单元 ${describeEntry(group[oversized])} 自己就超过了单个提交的字节上限 ${maxBytes}，无法拆分`
    );
  }
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (group.length > maxEntries || (maxBytes !== undefined && total > maxBytes)) {
    throw new AiaoRxError(
      `${describeGroup(group)} 互相占着对方要的唯一值，或者互相引用，只能放进同一个提交，却超过了单个提交的上限` +
        `（${maxEntries} 条${maxBytes === undefined ? '' : `、${maxBytes} 字节`}）。` +
        '调大上限；互换唯一值的，也可以先把这几条的唯一值都改成临时值提交一次，再改成最终的值'
    );
  }
  return total;
};

/** 已按依赖与上限拆好的连续提交。 */
export type CommitBatchPlan = readonly (readonly WorkingTreeEntry[])[];

/**
 * 从排好序的工作树切出全部连续批次。任一条目、或只能放在一起的一组超限时，在写入第一批之前拒绝。
 *
 * @param ordered - 排好依赖顺序的条目
 * @param limit - 单个提交的上限
 * @param unitOf - 条目对应的变更单元（估算字节用）
 * @param constraints - 哪些条目要在本批之前提交、哪些只能放进同一批
 * @returns 要写入的各批
 */
export const splitCommitBatches = (
  ordered: readonly WorkingTreeEntry[],
  limit: WorkingTreeCommitLimit,
  unitOf: (entry: WorkingTreeEntry) => CommitChangeUnitContent,
  constraints?: CommitBatchConstraints
): CommitBatchPlan => {
  const batches: WorkingTreeEntry[][] = [];
  const included = new Set<WorkingTreeEntry>();
  const { maxEntries, maxBytes } = limit;
  let batch: WorkingTreeEntry[] = [];
  let bytes = 0;
  for (const entry of ordered) {
    const group = constraints?.together.get(entry) ?? [entry];
    // 一组在排好的次序里连在一起，由第一条带着整组走
    if (group[0] !== entry) continue;
    const size = groupBytes(group, limit, unitOf);
    const needsEarlierBatch = group.some(member =>
      [...(constraints?.previousBatch.get(member) ?? [])].some(dependency => included.has(dependency))
    );
    if (
      needsEarlierBatch ||
      batch.length + group.length > maxEntries ||
      (maxBytes !== undefined && bytes + size > maxBytes)
    ) {
      if (batch.length > 0) batches.push(batch);
      batch = [];
      included.clear();
      bytes = 0;
    }
    for (const member of group) {
      batch.push(member);
      included.add(member);
    }
    bytes += size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
};
