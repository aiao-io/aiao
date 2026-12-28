/**
 * @packageDocumentation
 * 别人改过、这时写不下去、先放着的字段：等得下了再写。
 *
 * @remarks
 * 一行合起来写不下去、照远端的样子也写不下去，就原样不动，见 `pending-fit.ts`。别人改的那几个字段没有写，拉取的水位却越了过去，
 * 日志里不会再交来第二次；不记下来，之后本机的推上去了，两端也对不齐。
 *
 * 记在变更日志里，写成作废了的一条：不推、不能撤销也不能重做，切换与合并分支都看不见它。{@link HELD_LOCAL_ID} 认得出它。
 * 之后每次拉取再看一遍：
 *
 * - 写得下去了，照写，这一条去掉；
 * - 这个字段后来本机又改过，或者别人又改过，听后来的，这一条里去掉它；
 * - 还写不下去，接着放着。
 *
 * 每条分支各放各的：各有各的拉取进度，别人的改动会各自再交来一次。只有新分出来的分支接着父分支的进度拉，交不到第二次，
 * 分出来时就把父分支放着的一起抄过去，见 {@link inheritHeld}。
 */
import {
  AiaoRxChange,
  getAiaoRxChangeKey,
  repositoryKey,
  type AiaoRx,
  type AiaoRxChangeRuleGroup,
  type AiaoRxEntityId,
  type EntityType,
  type IRepository,
  type RemoteChange,
  type RepositoryIdentifier,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { storedEntityIds } from './entity-id-candidates.js';
import { loggedFieldsOf, restate, type PullTransaction } from './pending-log.js';
import { BOOKKEEPING, pick, stateOf, type Row, type RowMerge } from './pending-merge.js';
import { ParentRows } from './pending-parents.js';
import { writeFields } from './pending-release.js';
import { asStored, passesChecks } from './pending-rows.js';
import { roundOf, type PendingScope, type Round } from './pending-scope.js';
import { markLocalChangesSuperseded } from './pull-conflict-utils.js';
import { repositoryOf } from './pull-deleted-parents.js';

/** 放着的一条在 `AiaoRxChange.localId` 里的值；别的变更不是空的、就是从 0 起的位置 */
const HELD_LOCAL_ID = -1;

/** 一行里这时写不下去、先放着的 */
export interface HeldEdits {
  readonly EntityClass: EntityType;
  readonly id: AiaoRxEntityId;
  /** 别人写的值，照日志的写法 */
  readonly patch: Row;
  /** 库里现在的值 */
  readonly inversePatch: Row;
  /** 别人的改动 */
  readonly remote: RemoteChange;
}

/** 与库里现在不一样的字段；加密列比不出来，当作不一样 */
const differing = (EntityClass: EntityType, row: Row, patch: Row): string[] => {
  const written = asStored(EntityClass, patch);
  return Object.keys(patch).filter(field => !isEqual(written[field] ?? null, row[field] ?? null));
};

/**
 * 一行定下来之后，别人写的有没有没写进去、本机也没有改的：有就先放着
 *
 * @param scope - 见 {@link PendingScope}
 * @param EntityClass - 这一行的实体
 * @param merge - 定下来的样子
 */
export async function holdUnwritten(
  scope: PendingScope,
  EntityClass: EntityType,
  { entry, pending, merged }: RowMerge
): Promise<void> {
  const { touched, removed } = stateOf(pending);
  if (entry.type === 'DELETE' || removed || merged.superseded.length === pending.length) return;
  const patch: Row = { ...entry.change.patch };
  const isSettled = (field: string): boolean =>
    touched.has(field) || BOOKKEEPING.has(field) || Object.hasOwn(merged.entry?.change.patch ?? {}, field);
  // 按区拉取交回的是整行，带着本机没有的分区列
  const left = loggedFieldsOf(EntityClass).filter(field => Object.hasOwn(patch, field) && !isSettled(field));
  const row = left.length > 0 ? await scope.stored.byId(EntityClass, entry.entityId) : undefined;
  if (!row) return;
  const held = differing(EntityClass, row, pick(patch, left));
  if (held.length === 0) return;
  scope.held.set(entry.key, {
    EntityClass,
    // 整数主键在远端可能是字符串，照本机日志里的写法记
    id: pending[0].entityId,
    patch: pick(patch, held),
    inversePatch: pick(row, held),
    remote: entry.remote
  });
}

/** 一条分支上放着的，先放的在前 */
const findHeld = (
  changeRepo: IRepository<typeof AiaoRxChange>,
  branchId: string,
  narrowed: AiaoRxChangeRuleGroup['rules'] = [],
  limit?: number
): Promise<AiaoRxChange[]> =>
  changeRepo.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branchId },
        { field: 'localId', operator: '=', value: HELD_LOCAL_ID },
        ...narrowed
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }],
    ...(limit === undefined ? {} : { limit })
  });

/** 一张表里有没有放着的：有的话，这一次没有拉到别人的改动也要再看一遍 */
export const hasHeld = async (
  changeRepo: IRepository<typeof AiaoRxChange>,
  branchId: string,
  { namespace, entity }: RepositoryIdentifier
): Promise<boolean> => {
  const narrowed: AiaoRxChangeRuleGroup['rules'] = [
    { field: 'namespace', operator: '=', value: namespace },
    { field: 'entity', operator: '=', value: entity }
  ];
  return (await findHeld(changeRepo, branchId, narrowed, 1)).length > 0;
};

/** 放着之后，本机在这条分支上又改过这一行的 */
const ownSince = (
  { executor, branchId }: Pick<PullTransaction, 'executor' | 'branchId'>,
  held: AiaoRxChange
): Promise<AiaoRxChange[]> =>
  executor.getRepository(AiaoRxChange).find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branchId },
        { field: 'namespace', operator: '=', value: held.namespace },
        { field: 'entity', operator: '=', value: held.entity },
        { field: 'entityId', operator: 'in', value: storedEntityIds([held.entityId]) },
        { field: 'id', operator: '>', value: held.id },
        { field: 'revertChangeId', operator: '=', value: null }
      ]
    }
  });

const fieldsOf = (changes: readonly Pick<AiaoRxChange, 'patch'>[]): ReadonlySet<string> =>
  new Set(changes.flatMap(({ patch }) => Object.keys(patch ?? {})));

/** 放着之后，这一行有哪些字段听后来的：本机又改过的，别人又改过的 */
async function changedSince(
  scope: PendingScope,
  EntityClass: EntityType,
  held: AiaoRxChange
): Promise<ReadonlySet<string>> {
  const { rx, arrivals } = scope;
  const own = await ownSince(scope, held);
  // 自己推上去的，本机日志里有；整行交回来的那一份不能算
  const foreign = (arrivals.get(EntityClass) ?? []).filter(
    ({ entityId, clientId }) => String(entityId) === String(held.entityId) && clientId !== rx.context.clientId
  );
  return fieldsOf([...own, ...foreign]);
}

/** 这一行写上这些值，站不站得住 */
const fits = async (round: Round, EntityClass: EntityType, row: Row, fields: readonly string[]): Promise<boolean> =>
  passesChecks(EntityClass, row) &&
  !(await round.rows.clashes(EntityClass, row)) &&
  (await new ParentRows(round).stands(EntityClass, row, new Set(fields)));

const entityOf = ({ config }: AiaoRx, held: AiaoRxChange): EntityType | undefined =>
  config.entities.find(entity => repositoryKey(repositoryOf(entity)) === repositoryKey(held));

/** 再看一遍放着的一条 */
async function retry(scope: PendingScope, planned: SwitchVersionActions, held: AiaoRxChange): Promise<void> {
  const changeRepo = scope.executor.getRepository(AiaoRxChange);
  const EntityClass = entityOf(scope.rx, held);
  const round = roundOf(scope, planned);
  const row = EntityClass && (await round.rows.byId(EntityClass, held.entityId));
  if (!row) {
    await changeRepo.remove(held);
    return;
  }
  const since = await changedSince(scope, EntityClass, held);
  const left = Object.keys(held.patch ?? {}).filter(field => !since.has(field));
  const patch = pick(held.patch, left);
  const fields = differing(EntityClass, row, patch);
  const after = { ...row, ...asStored(EntityClass, patch) };
  if (fields.length > 0 && !(await fits(round, EntityClass, after, fields))) {
    if (left.length < Object.keys(held.patch ?? {}).length)
      await changeRepo.update(held, { patch, inversePatch: pick(held.inversePatch, left), updatedAt: new Date() });
    return;
  }
  if (fields.length > 0) {
    const key = round.rows.plannedFor(EntityClass).get(String(held.entityId))?.key ?? getAiaoRxChangeKey(held);
    writeFields(planned, { key, row }, pick(patch, fields));
  }
  await changeRepo.remove(held);
}

/**
 * 从前放着的再看一遍，写得下去的写；这一次放着的记下来
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改；父行都安排好了
 */
export async function settleHeld(scope: PendingScope, planned: SwitchVersionActions): Promise<void> {
  const changeRepo = scope.executor.getRepository(AiaoRxChange);
  for (const held of await findHeld(changeRepo, scope.branchId)) await retry(scope, planned, held);
  for (const { remote, ...held } of scope.held.values()) await hold(scope, held, remote.id);
}

/** 记下放着的一条，见模块说明 */
async function hold(transaction: PullTransaction, held: Omit<HeldEdits, 'remote'>, remoteId: number): Promise<void> {
  const changeRepo = transaction.executor.getRepository(AiaoRxChange);
  await restate(transaction, { ...held, type: 'UPDATE', localId: HELD_LOCAL_ID });
  // 编号由库排，写完再读回来；读到的只有刚写的这一条，从前的都作废了
  const written = await findHeld(changeRepo, transaction.branchId, [
    { field: 'revertChangeId', operator: '=', value: null }
  ]);
  await markLocalChangesSuperseded(changeRepo, written, remoteId);
}

/**
 * 分支分出来时，父分支放着的抄一份给它
 *
 * @param rx - 数据库实例
 * @param executor - 建分支的事务
 * @param parentId - 接着哪条分支的进度拉
 * @param branchId - 刚分出来的分支
 *
 * @remarks
 * 父分支上本机后来又改过的字段不抄：新分支的日志里看不出那次改动排在它后面。
 */
export async function inheritHeld(
  rx: AiaoRx,
  executor: TransactionExecutor,
  parentId: string,
  branchId: string
): Promise<void> {
  const transaction: PullTransaction = {
    rx,
    executor,
    branchId,
    reach: new Map([[branchId, Infinity]]),
    restated: false
  };
  for (const held of await findHeld(executor.getRepository(AiaoRxChange), parentId)) {
    const EntityClass = entityOf(rx, held);
    const since = fieldsOf(await ownSince({ executor, branchId: parentId }, held));
    const left = Object.keys(held.patch ?? {}).filter(field => !since.has(field));
    if (!EntityClass || left.length === 0) continue;
    const { entityId: id, patch, inversePatch } = held;
    await hold(
      transaction,
      { EntityClass, id, patch: pick(patch, left), inversePatch: pick(inversePatch, left) },
      held.remoteId!
    );
  }
}
