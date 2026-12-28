/**
 * @packageDocumentation
 * 拉取的事务里，读、补记本机没推的改动。
 */
import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  changePositionOf,
  encodeAiaoRxChangeEntityId,
  encodeAiaoRxChangePatch,
  getAiaoRxChangeKey,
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
import { BranchReach } from '@aiao/rx-plugin-history';
import { chunk } from '@aiao/utils';
import { REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { storedEntityIds } from './entity-id-candidates.js';
import { cancelsOut, restatedAt, stateOf, type Row } from './pending-merge.js';
import { asStored, idOf, isById, type RowLookup } from './pending-rows.js';
import { findPendingChanges, type ActionType } from './pull-conflict-utils.js';
import { repositoryOf } from './pull-deleted-parents.js';

/** 一次拉取的事务 */
export interface PullTransaction {
  readonly rx: AiaoRx;
  readonly executor: TransactionExecutor;
  /** 拉到哪条分支上 */
  readonly branchId: string;
  /** 补记过变更：提交之前要说清楚，见 `pending-parents.ts` 的 `declareRestatements` */
  restated: boolean;
  /** 这条分支看得到哪些变更；要用时才读 */
  reach?: Promise<BranchReach>;
}

/** 被本机删掉、还没推的一行 */
export interface RemovedRow {
  /** 变更键，见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 删之前的整行，带编号 */
  readonly row: Row;
  /** 这一行没推的改动，按本地 id 递增 */
  readonly pending: readonly AiaoRxChange[];
}

/** 几行没推的改动：行编号 → 按本地 id 递增 */
export type PendingByRow = ReadonlyMap<string, readonly AiaoRxChange[]>;

const IS_DELETE = { field: 'type', operator: '=', value: 'DELETE' } as const;

const isFilled = ({ length }: readonly unknown[]): boolean => length > 0;

/**
 * 本机没推的改动
 *
 * @remarks
 * 同样的话只问一次库。变更日志改写、作废、补记过之后，换一个新的。
 */
export class OwnChanges {
  readonly #transaction: PullTransaction;
  /** 仓库 → 推到了哪个本地 id */
  #pushed: Promise<ReadonlyMap<string, number | null>> | undefined;
  readonly #exists = new Map<EntityType, Promise<boolean>>();
  readonly #hasRemoved = new Map<EntityType, Promise<boolean>>();
  /** 实体 → 行编号 → 被本机删掉、还没推的这一行；查过、没有的是 `undefined` */
  readonly #removed = new Map<EntityType, Map<string, RemovedRow | undefined>>();
  /** 实体与找法 → 值 → 被本机删掉、还没推的那一行 */
  readonly #removedByValue = new Map<string, Promise<ReadonlyMap<string, RemovedRow>>>();

  /** @param transaction - 见 {@link PullTransaction} */
  constructor(transaction: PullTransaction) {
    this.#transaction = transaction;
  }

  /** 本机删没删过这个实体的行、还没推；多半一条都没有，外键指着它的就不用逐行看 */
  hasRemoved(EntityClass: EntityType): Promise<boolean> {
    const known = this.#hasRemoved.get(EntityClass) ?? this.#find(EntityClass, [IS_DELETE], 1).then(isFilled);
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
    const inserts = await this.#find(EntityClass, [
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
    const exists = this.#exists.get(EntityClass) ?? this.#find(EntityClass, [], 1).then(isFilled);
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
    return Map.groupBy(changes, ({ entityId }) => String(entityId));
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
    const deletes = await this.#find(EntityClass, [IS_DELETE]);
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

  async #find(
    EntityClass: EntityType,
    narrowed: AiaoRxChangeRuleGroup['rules'],
    limit?: number
  ): Promise<AiaoRxChange[]> {
    const { executor, branchId } = this.#transaction;
    const repository = repositoryOf(EntityClass);
    // 推送整个抵消掉的新建加删除不留回执，靠水位才看得出已经处理过
    this.#pushed ??= this.#findPushed();
    const pushed = (await this.#pushed).get(repositoryKey(repository)) ?? null;
    return findPendingChanges(executor.getRepository(AiaoRxChange), repository, branchId, pushed, narrowed, limit);
  }

  async #findPushed(): Promise<ReadonlyMap<string, number | null>> {
    const { executor, branchId } = this.#transaction;
    const records = await executor.getRepository(AiaoRxSync).find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branchId }] }
    });
    return new Map(records.map(record => [repositoryKey(record), record.lastPushedChangeId]));
  }
}

const removedRowOf = (EntityClass: EntityType, pending: readonly AiaoRxChange[]): RemovedRow[] => {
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
  /** 记在 `localId` 里的；不给就照 {@link positionOf} 算 */
  readonly localId?: number;
}

const readReach = async ({ executor, branchId }: PullTransaction): Promise<BranchReach> => {
  const branches = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [] },
    limit: Number.MAX_SAFE_INTEGER
  });
  const byId = new Map(branches.map(branch => [branch.id, branch]));
  return new BranchReach(byId.get(branchId)!, byId);
};

/** 日志里最后一次说这一行有了或没了的那一条；被拒的删除没有生效，不算 */
async function lastAppearance(
  transaction: PullTransaction,
  { EntityClass, id }: Restatement
): Promise<AiaoRxChange | undefined> {
  transaction.reach ??= readReach(transaction);
  const reach = await transaction.reach;
  const { namespace, entity } = repositoryOf(EntityClass);
  const changes = await transaction.executor.getRepository(AiaoRxChange).find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: 'in', value: [...reach.lineage] },
        { field: 'namespace', operator: '=', value: namespace },
        { field: 'entity', operator: '=', value: entity },
        { field: 'entityId', operator: 'in', value: storedEntityIds([id]) },
        { field: 'type', operator: 'in', value: ['INSERT', 'DELETE'] },
        { field: 'revertChangeId', operator: '=', value: null },
        { field: 'rejectedAt', operator: '=', value: null }
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
  return changes.findLast(change => reach.sees(change));
}

/**
 * 补记的一条算在日志的哪个位置上，见 `changePositionOf`
 *
 * @remarks
 * 拉取不进日志，日志说的有没有这一行可能与实际相反：自己删掉、别人用原来的编号重建过的，日志里还是没有。
 * 这时补记的正好把它说对，算在说错的那一条上：看得到那一条的分支，也看得到这一条。
 */
async function positionOf(transaction: PullTransaction, restatement: Restatement): Promise<number> {
  const { type, copied } = restatement;
  if (copied) return changePositionOf(copied);
  if (type === 'UPDATE') return RESTATED_LOCAL_ID;
  const last = await lastAppearance(transaction, restatement);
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
  const { rx, executor, branchId } = transaction;
  const change = Object.assign(rx.entityManager.instantiate(AiaoRxChange), {
    ...repositoryOf(EntityClass),
    ...executor.tableSet.eventTagOf(getEntityMetadata(EntityClass)),
    branchId,
    type,
    entityId: encodeAiaoRxChangeEntityId(id),
    patch,
    inversePatch,
    localId: restatement.localId ?? (await positionOf(transaction, restatement)),
    transactionId: copied?.transactionId ?? null,
    createdAt: copied?.createdAt ?? restatedAt(),
    updatedAt: new Date()
  });
  await executor.getRepository(AiaoRxChange).create(change);
  transaction.restated = true;
}
