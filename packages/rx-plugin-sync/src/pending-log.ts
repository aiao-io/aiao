/**
 * @packageDocumentation
 * 拉取的事务里，读、补记本机没推的改动。
 */
import {
  AiaoRxChange,
  AiaoRxSync,
  changePositionOf,
  encodeAiaoRxChangeEntityId,
  encodeAiaoRxChangePatch,
  getAiaoRxChangeKey,
  getAiaoRxEntityIdentityKey,
  getEntityColumnName,
  getEntityMetadata,
  quoteSqlIdentifier,
  repositoryKey,
  RESTATED_LOCAL_ID,
  sqlStringLiteral,
  type AiaoRx,
  type AiaoRxChangeRuleGroup,
  type AiaoRxEntityId,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import { chunk } from '@aiao/utils';
import { REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { storedEntityIds } from './entity-id-candidates.js';
import { isBelow, isSeen, layersOf, seenRules, sortPending, type OwnChangeReach } from './pending-branches.js';
import { cancelsOut, restatedAt, stateOf, type Row } from './pending-merge.js';
import { asStored, idOf, isById, type RowLookup } from './pending-rows.js';
import { findPendingChanges, type ActionType } from './pull-conflict-utils.js';
import { repositoryOf } from './pull-deleted-parents.js';
import type { PushedUpTo } from './push-watermark.js';

/** 一次拉取的事务 */
export interface PullTransaction {
  readonly rx: AiaoRx;
  readonly executor: TransactionExecutor;
  /** 拉到哪条分支上 */
  readonly branchId: string;
  /** 这条分支看得到哪些变更 */
  readonly reach: OwnChangeReach;
  /** 补记过变更：提交之前要说清楚，见 `pending-parents.ts` 的 `declareRestatements` */
  restated: boolean;
  /** 仓库 → 分支 → 推到了哪个本地 id；拉取的事务里不会变，要用时才读 */
  pushed?: Promise<ReadonlyMap<string, PushedUpTo>>;
  /** 就要补记的几行的日志，见 {@link loadRowLogs} */
  rowLogs?: RowLogs;
}

/** 读没推的改动要用到的 */
export type PendingReader = Pick<PullTransaction, 'executor' | 'reach' | 'pushed'>;

/** 被本机删掉、还没推的一行 */
export interface RemovedRow {
  /** 变更键，见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 删之前的整行，带编号 */
  readonly row: Row;
  /** 这一行没推的改动，按本地 id 递增 */
  readonly pending: readonly AiaoRxChange[];
}

/** 几行没推的改动：行编号 → 祖先分支的在前，同一条分支按本地 id 递增 */
export type PendingByRow = ReadonlyMap<string, readonly AiaoRxChange[]>;

const IS_DELETE = { field: 'type', operator: '=', value: 'DELETE' } as const;

const isFilled = ({ length }: readonly unknown[]): boolean => length > 0;

/**
 * 当前分支看得到的、本机没推的改动；祖先分支上的也在里面，见 `pending-branches.ts`
 *
 * @remarks
 * 同样的话只问一次库。变更日志改写、作废、补记过之后，换一个新的。
 */
export class OwnChanges {
  readonly #transaction: PendingReader;
  /** 祖先分支上，当前分支分出来之后又删掉了的行：分支与变更键 */
  readonly #removedLater = new Set<string>();
  readonly #exists = new Map<EntityType, Promise<boolean>>();
  readonly #hasRemoved = new Map<EntityType, Promise<boolean>>();
  /** 实体 → 行编号 → 被本机删掉、还没推的这一行；查过、没有的是 `undefined` */
  readonly #removed = new Map<EntityType, Map<string, RemovedRow | undefined>>();
  /** 实体与找法 → 值 → 被本机删掉、还没推的那一行 */
  readonly #removedByValue = new Map<string, Promise<ReadonlyMap<string, RemovedRow>>>();
  readonly #inherited = new Map<EntityType, Promise<PendingByRow>>();

  /** @param transaction - 见 {@link PullTransaction} */
  constructor(transaction: PendingReader) {
    this.#transaction = transaction;
  }

  /** 本机删没删过这个实体的行、还没推；多半一条都没有，外键指着它的就不用逐行看 */
  hasRemoved(EntityClass: EntityType): Promise<boolean> {
    const known = this.#hasRemoved.get(EntityClass) ?? this.#findSeen(EntityClass, [IS_DELETE], 1).then(isFilled);
    this.#hasRemoved.set(EntityClass, known);
    return known;
  }

  /**
   * 占着这些值、被本机删掉还没推的行一次读进来，之后逐行问 {@link removedHolding} 就不再查库
   *
   * @remarks
   * 按编号找的只读这几行：攒了几千条删除没推时，每一页都把它们全读一遍，拉取会慢好几倍。
   */
  async loadRemoved(EntityClass: EntityType, lookup: RowLookup, rows: readonly Row[]): Promise<void> {
    if (!isById(lookup) || !(await this.hasRemoved(EntityClass))) return;
    const known = this.#removed.get(EntityClass) ?? new Map<string, RemovedRow | undefined>();
    this.#removed.set(EntityClass, known);
    const missing = rows.map(idOf).filter(id => id != null && !known.has(String(id)));
    for (const id of missing) known.set(String(id), undefined);
    for (const removed of await this.#removedAmong(EntityClass, missing)) known.set(String(idOf(removed.row)), removed);
  }

  /** 占着同一个值、被本机删掉还没推的那一行；没有时为 `undefined` */
  async removedHolding(EntityClass: EntityType, lookup: RowLookup, row: Row): Promise<RemovedRow | undefined> {
    const key = lookup.keyOf(row);
    if (key === undefined || !(await this.hasRemoved(EntityClass))) return undefined;
    if (!isById(lookup)) return (await this.#removedValues(EntityClass, lookup)).get(key);
    await this.loadRemoved(EntityClass, lookup, [row]);
    return this.#removed.get(EntityClass)?.get(String(idOf(row)));
  }

  /** 本机重新建回来、还没推的行，各自没推的改动；远端这时没有它们，见 `restatedAt` */
  async recreatedRows(EntityClass: EntityType): Promise<PendingByRow> {
    const inserts = await this.#findSeen(EntityClass, [
      { field: 'type', operator: '=', value: 'INSERT' },
      { field: 'createdAt', operator: '=', value: restatedAt() }
    ]);
    return this.of(
      EntityClass,
      inserts.map(({ entityId }) => entityId)
    );
  }

  /** 一个实体有没有没推的改动 */
  exists(EntityClass: EntityType): Promise<boolean> {
    const exists = this.#exists.get(EntityClass) ?? this.#findSeen(EntityClass, [], 1).then(isFilled);
    this.#exists.set(EntityClass, exists);
    return exists;
  }

  /** 这几行没推的改动；没有的行不在里面 */
  async of(EntityClass: EntityType, ids: readonly AiaoRxEntityId[]): Promise<PendingByRow> {
    const changes: AiaoRxChange[] = [];
    for (const some of chunk([...new Set(ids)], REFERENCE_QUERY_CHUNK))
      changes.push(
        ...(await this.#find(EntityClass, [{ field: 'entityId', operator: 'in', value: storedEntityIds(some) }]))
      );
    return this.#sorted(changes);
  }

  /** 祖先分支上没推的改动，全部的行 */
  inherited(EntityClass: EntityType): Promise<PendingByRow> {
    const [, ...ancestors] = this.#transaction.reach.keys();
    const known =
      this.#inherited.get(EntityClass) ??
      this.#find(EntityClass, [{ field: 'branchId', operator: 'in', value: ancestors }]).then(changes =>
        this.#sorted(changes)
      );
    this.#inherited.set(EntityClass, known);
    return known;
  }

  /**
   * 远端交回的这些行没推的改动
   *
   * @param ids - 远端交回的行 id
   * @returns 键用远端那一侧的写法，与 `getAiaoRxChangeKey(remoteChange)` 相等：整数主键在本地存成数字，
   * 照本地的写法出键，两边就对不上，没推的改动会不经裁决被盖掉
   */
  async against(EntityClass: EntityType, ids: readonly AiaoRxEntityId[]): Promise<Map<string, AiaoRxChange[]>> {
    const pending = await this.of(EntityClass, ids);
    const against = new Map<string, AiaoRxChange[]>();
    for (const [id, entityId] of new Map(ids.map(each => [String(each), each]))) {
      const changes = pending.get(id);
      if (changes)
        against.set(`${repositoryKey(repositoryOf(EntityClass))}:${getAiaoRxEntityIdentityKey(entityId)}`, [
          ...changes
        ]);
    }
    return against;
  }

  /** 这一条所在的祖先分支，在当前分支分出来之后又把这一行删掉了；先用 {@link of} 读过这一行才知道 */
  isRemovedLater(change: AiaoRxChange): boolean {
    return this.#removedLater.has(`${change.branchId}:${getAiaoRxChangeKey(change)}`);
  }

  #sorted(changes: readonly AiaoRxChange[]): PendingByRow {
    const { seen, later } = sortPending(changes, this.#transaction.reach);
    for (const change of later)
      if (change.type === 'DELETE') this.#removedLater.add(`${change.branchId}:${getAiaoRxChangeKey(change)}`);
    return Map.groupBy(seen, ({ entityId }) => String(entityId));
  }

  async #removedAmong(EntityClass: EntityType, ids: readonly AiaoRxEntityId[]): Promise<RemovedRow[]> {
    const pending = await this.of(EntityClass, ids);
    return [...pending.values()].flatMap(changes => removedRowOf(EntityClass, changes));
  }

  /** 指着的不是编号时只能全读：值记在每条删除里面，查询条件写不出来 */
  #removedValues(EntityClass: EntityType, lookup: RowLookup): Promise<ReadonlyMap<string, RemovedRow>> {
    const name = `${repositoryKey(repositoryOf(EntityClass))} ${lookup.name}`;
    const known = this.#removedByValue.get(name) ?? this.#indexRemoved(EntityClass, lookup);
    this.#removedByValue.set(name, known);
    return known;
  }

  async #indexRemoved(EntityClass: EntityType, { keyOf }: RowLookup): Promise<ReadonlyMap<string, RemovedRow>> {
    const deletes = await this.#findSeen(EntityClass, [IS_DELETE]);
    const removed = await this.#removedAmong(
      EntityClass,
      deletes.map(({ entityId }) => entityId)
    );
    const index = new Map<string, RemovedRow>();
    for (const each of removed) {
      const key = keyOf(each.row);
      if (key !== undefined) index.set(key, each);
    }
    return index;
  }

  /** 当前分支看得到的；新建又删掉的也在里面 */
  #findSeen(
    EntityClass: EntityType,
    narrowed: AiaoRxChangeRuleGroup['rules'],
    limit?: number
  ): Promise<AiaoRxChange[]> {
    return this.#find(EntityClass, [...seenRules(this.#transaction.reach), ...narrowed], limit);
  }

  async #find(
    EntityClass: EntityType,
    narrowed: AiaoRxChangeRuleGroup['rules'],
    limit?: number
  ): Promise<AiaoRxChange[]> {
    const { executor, reach } = this.#transaction;
    const repository = repositoryOf(EntityClass);
    // 推送整个抵消掉的新建加删除不留回执，靠水位才看得出已经处理过
    this.#transaction.pushed ??= readPushed(this.#transaction);
    const pushed = (await this.#transaction.pushed).get(repositoryKey(repository));
    const pushedUpTo = new Map([...reach.keys()].map(branchId => [branchId, pushed?.get(branchId) ?? 0]));
    return findPendingChanges(executor.getRepository(AiaoRxChange), repository, pushedUpTo, narrowed, limit);
  }
}

/** 当前分支与祖先分支，各个仓库推到了哪里 */
async function readPushed({ executor, reach }: PendingReader): Promise<ReadonlyMap<string, PushedUpTo>> {
  const records = await executor.getRepository(AiaoRxSync).find({
    where: { combinator: 'and', rules: [{ field: 'branchId', operator: 'in', value: [...reach.keys()] }] }
  });
  const pushed = new Map<string, Map<string, number>>();
  for (const record of records) {
    const branches = pushed.get(repositoryKey(record)) ?? new Map<string, number>();
    pushed.set(repositoryKey(record), branches.set(record.branchId, record.lastPushedChangeId ?? 0));
  }
  return pushed;
}

/** 只看删掉它的那条分支上的：祖先分支上改过的不归它作废 */
const removedRowOf = (EntityClass: EntityType, changes: readonly AiaoRxChange[]): RemovedRow[] => {
  const pending = layersOf(changes).at(-1)!;
  const { before, removed } = stateOf(pending);
  if (!removed || cancelsOut(pending)) return [];
  const [{ entityId }] = pending;
  return [{ key: getAiaoRxChangeKey(pending[0]), row: { ...asStored(EntityClass, before), id: entityId }, pending }];
};

/** 变更日志里记的字段：全部属性与外键，不带编号 */
export const loggedFieldsOf = (EntityClass: EntityType): string[] => {
  const { propertyMap, foreignKeyNames } = getEntityMetadata(EntityClass);
  return [...propertyMap.keys(), ...foreignKeyNames].filter(field => field !== 'id');
};

/**
 * 一行照变更日志的写法：全部属性与外键，不带编号，编号另有一列
 *
 * @param row - 整行，带编号
 * @param arrived - 其中这一批别人刚写的，还没落库
 *
 * @remarks
 * 加密列读出来是明文，日志里存的是密文，照库里的原样取：抄成明文就推到远端去了。
 */
export async function loggedRow(
  { rx, executor }: PullTransaction,
  EntityClass: EntityType,
  row: Row,
  arrived: Row = {}
): Promise<Row> {
  const metadata = getEntityMetadata(EntityClass);
  const values: Row = Object.fromEntries(loggedFieldsOf(EntityClass).map(field => [field, row[field] ?? null]));
  const sealed = [...metadata.encryptedPropertyMap.keys()].filter(field => !Object.hasOwn(arrived, field));
  if (sealed.length > 0) {
    const columnOf = (field: string): string => quoteSqlIdentifier(getEntityColumnName(metadata, field)!);
    const { rows } = await executor.query(
      `SELECT ${sealed.map(columnOf).join(', ')} FROM ${executor.tableRef(EntityClass)} ` +
        `WHERE ${columnOf('id')} = ${sqlStringLiteral(String(row['id']))}`
    );
    for (const [index, field] of sealed.entries()) values[field] = rows[0][index];
  }
  const all = rx.config.entities.map(entity => getEntityMetadata(entity));
  return encodeAiaoRxChangePatch(metadata, values, (name, namespace) =>
    all.find(each => each.name === name && each.namespace === namespace)
  )!;
}

/** 补记的一条 */
export interface Restatement {
  readonly EntityClass: EntityType;
  readonly id: AiaoRxEntityId;
  readonly type: ActionType;
  readonly patch: Row | null;
  readonly inversePatch: Row | null;
  /** 照抄的是哪一条：时间与事务都是它的。不给就是没有人改过，见 `restatedAt` */
  readonly copied?: AiaoRxChange;
  /** 记在哪条分支上。不给就是照抄的那一条的；没有照抄哪一条的，记在当前分支上 */
  readonly branchId?: string | null;
  /** 记在 `localId` 里的；不给就照 {@link positionOf} 算 */
  readonly localId?: number;
}

/** 一行在当前分支与祖先分支上的日志，按本地 id 递增；撤销的、被拒的没有生效，不在里面 */
type RowLog = readonly AiaoRxChange[];

/** 实体 → 行编号 → 日志 */
export type RowLogs = Map<EntityType, Map<string, RowLog>>;

/** 只有一条分支时，补记只问这一行最后是有了还是没了 */
async function readRowLogs(
  { executor, reach }: PullTransaction,
  EntityClass: EntityType,
  ids: readonly AiaoRxEntityId[]
): Promise<Map<string, RowLog>> {
  const { namespace, entity } = repositoryOf(EntityClass);
  const branchIds = [...reach.keys()];
  const narrowed: AiaoRxChangeRuleGroup['rules'] =
    branchIds.length > 1 ? [] : [{ field: 'type', operator: 'in', value: ['INSERT', 'DELETE'] }];
  const found: AiaoRxChange[] = [];
  for (const some of chunk([...new Set(ids)], REFERENCE_QUERY_CHUNK)) {
    const rules: AiaoRxChangeRuleGroup['rules'] = [
      { field: 'branchId', operator: 'in', value: branchIds },
      { field: 'namespace', operator: '=', value: namespace },
      { field: 'entity', operator: '=', value: entity },
      { field: 'entityId', operator: 'in', value: storedEntityIds(some) },
      { field: 'revertChangeId', operator: '=', value: null },
      { field: 'rejectedAt', operator: '=', value: null },
      ...narrowed
    ];
    const changes = executor.getRepository(AiaoRxChange);
    found.push(
      ...(await changes.find({ where: { combinator: 'and', rules }, orderBy: [{ field: 'id', sort: 'asc' }] }))
    );
  }
  const logs = new Map<string, RowLog>(Map.groupBy(found, ({ entityId }) => String(entityId)));
  return new Map(ids.map(id => [String(id), logs.get(String(id)) ?? []]));
}

/** 就要补记的几行，日志一次读进来：{@link restate} 逐行问就不再查库。上一次读进来、没有用到的不留 */
export async function loadRowLogs(
  transaction: PullTransaction,
  rows: readonly { readonly EntityClass: EntityType; readonly id: AiaoRxEntityId }[]
): Promise<void> {
  const logs: RowLogs = new Map();
  for (const [EntityClass, some] of Map.groupBy(rows, row => row.EntityClass)) {
    const ids = some.map(({ id }) => id);
    logs.set(EntityClass, await readRowLogs(transaction, EntityClass, ids));
  }
  transaction.rowLogs = logs;
}

/** 一行的日志；没有用 {@link loadRowLogs} 读进来的，单独读一次 */
export async function rowLogOf(
  transaction: PullTransaction,
  EntityClass: EntityType,
  id: AiaoRxEntityId
): Promise<RowLog> {
  const loaded = transaction.rowLogs?.get(EntityClass)?.get(String(id));
  return loaded ?? (await readRowLogs(transaction, EntityClass, [id])).get(String(id))!;
}

/**
 * 补记的一条算在日志的哪个位置上，见 `changePositionOf`
 *
 * @remarks
 * 拉取不进日志，日志说的有没有这一行可能与实际相反：自己删掉、别人用原来的编号重建过的，日志里还是没有。
 * 这时补记的正好把它说对，算在说错的那一条上：看得到那一条的分支，也看得到这一条。
 */
async function positionOf(
  transaction: PullTransaction,
  { EntityClass, id, type, copied }: Restatement,
  branchId: string
): Promise<number> {
  if (copied) return changePositionOf(copied);
  if (type === 'UPDATE') return RESTATED_LOCAL_ID;
  const { reach } = transaction;
  const log = await rowLogOf(transaction, EntityClass, id);
  const last = log.findLast(
    change => change.type !== 'UPDATE' && isSeen(change, reach) && !isBelow(reach, change.branchId, branchId)
  );
  return last === undefined || last.type === type ? RESTATED_LOCAL_ID : changePositionOf(last);
}

/**
 * 在变更日志里补记一条，等着推：没有人刚改过，只是远端要跟着本机的样子，见 `restatedAt`
 *
 * @remarks
 * 不给编号，由库自己排。撤销会预先留出一段编号、不写行，照着现有最大的往下数会撞上。
 *
 * 业务行没有在这一刻变过，`localId` 写明它算在哪个位置上，切换、对比、合并分支照它算，见 `changePositionOf`。
 */
export async function restate(transaction: PullTransaction, restatement: Restatement): Promise<void> {
  const { EntityClass, id, type, patch, inversePatch, copied } = restatement;
  const { rx, executor } = transaction;
  const branchId = restatement.branchId ?? copied?.branchId ?? transaction.branchId;
  const localId = restatement.localId ?? (await positionOf(transaction, restatement, branchId));
  // 日志就要多一条了
  if (type !== 'UPDATE') transaction.rowLogs?.get(EntityClass)?.delete(String(id));
  const change = Object.assign(rx.entityManager.instantiate(AiaoRxChange), {
    ...repositoryOf(EntityClass),
    ...executor.tableSet.eventTagOf(getEntityMetadata(EntityClass)),
    branchId,
    type,
    entityId: encodeAiaoRxChangeEntityId(id),
    patch,
    inversePatch,
    localId,
    transactionId: copied?.transactionId ?? null,
    createdAt: copied?.createdAt ?? restatedAt(),
    updatedAt: new Date()
  });
  await executor.getRepository(AiaoRxChange).create(change);
  transaction.restated = true;
}
