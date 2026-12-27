/**
 * @packageDocumentation
 * 父行别处删掉、又重新建了回来，在同一次里拉到：远端删它时顺手把里面的都移了出来，日志里没有这一笔。
 *
 * @remarks
 * 分两次拉的，先删父行，数据库自己就把里面的外键置空了；合在一起拉，父行在本地一直都在，里面的也就还在里面。
 * 重新建父行的那台设备会把它们放回去，见 `pending-parents.ts` 的 `returnChildren`；可它不一定有权限改别人的行，
 * 远端不收，别的设备就一直显示在里面。外键指着的不是编号、父行又换了值的，里面的指着的值没有了，整个事务回滚。
 *
 * 所以先照远端移出来，删掉之后又放进去过的留着：
 *
 * - 这一批里有的；
 * - 本机放的，推没推都算；
 * - 里面那张表早就拉到了删除之后的，谁又放进去过已经写在本地、分不出来，一律不动。
 *
 * 只管重新建的：那一条是补记的，看得出这一行以前有过，见 `restatedAt`。按分区拉取时，换了分区再换回来的也是先删除、再新建，
 * 远端从来没有删过它。
 */
import {
  AiaoRxChange,
  AiaoRxSync,
  type AiaoRxChangeRuleGroup,
  type AiaoRxEntityId,
  type EntityType,
  type RemoteChange,
  type SwitchVersionActions
} from '@aiao/rx';
import { chunk } from '@aiao/utils';
import { REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { storedEntityIds } from './entity-id-candidates.js';
import { withActualTime } from './log-time.js';
import { childrenBy, isPlacedHere, type ChildRow } from './pending-children.js';
import { isRestated, type Row } from './pending-merge.js';
import { writeFields } from './pending-release.js';
import { idOf } from './pending-rows.js';
import {
  hasAny,
  isClearable,
  roundOf,
  targetOf,
  type PendingScope,
  type Pointer,
  type Round
} from './pending-scope.js';
import { repositoryOf } from './pull-deleted-parents.js';
import { AiaoRxSyncBucketProgress } from './scoped-sync.entity.js';

/** 删掉、又重新建回来的一行 */
interface ReturnedRow {
  /** 删掉它的是远端日志里的第几条 */
  readonly removedAt: number;
  /** 本地现在的样子、这一批落库之后的样子：外键指着的不是编号的，里面的指着的可能是旧的值 */
  readonly states: readonly Row[];
}

const isReturn = (change: RemoteChange): boolean => change.type === 'INSERT' && isRestated(withActualTime(change));

/**
 * 一批变更里重新建回来的行，各是第几条删掉的；删除不在这一批里的是 `undefined`
 *
 * @param changes - 同一个实体的变更，按远端 id 递增
 */
function returnsIn(changes: readonly RemoteChange[]): Map<AiaoRxEntityId, number | undefined> {
  const removed = new Map<string, number>();
  const returned = new Map<AiaoRxEntityId, number | undefined>();
  for (const change of changes) {
    if (change.type === 'DELETE') removed.set(String(change.entityId), change.id);
    else if (isReturn(change)) returned.set(change.entityId, removed.get(String(change.entityId)));
  }
  return returned;
}

/** 本机对这些行推上去的变更，作废了的不算：那上面记的是取代它的那一条 */
async function pushedChanges(
  { executor }: PendingScope,
  EntityClass: EntityType,
  ids: readonly AiaoRxEntityId[],
  narrowed: AiaoRxChangeRuleGroup['rules'] = []
): Promise<AiaoRxChange[]> {
  const { namespace, entity } = repositoryOf(EntityClass);
  const found: AiaoRxChange[] = [];
  for (const some of chunk([...ids], REFERENCE_QUERY_CHUNK)) {
    const rules: AiaoRxChangeRuleGroup['rules'] = [
      { field: 'namespace', operator: '=', value: namespace },
      { field: 'entity', operator: '=', value: entity },
      { field: 'entityId', operator: 'in', value: storedEntityIds(some) },
      { field: 'remoteId', operator: '>', value: 0 },
      { field: 'revertChangeId', operator: '=', value: null },
      ...narrowed
    ];
    found.push(...(await executor.getRepository(AiaoRxChange).find({ where: { combinator: 'and', rules } })));
  }
  return found;
}

/** 一行最后的一次：行编号 → 远端日志里的第几条 */
const lastOf = (each: readonly (readonly [AiaoRxEntityId, number])[]): ReadonlyMap<string, number> =>
  new Map([...each].sort(([, left], [, right]) => left - right).map(([id, position]) => [String(id), position]));

/**
 * 重新建回来、落库之后还在的行
 *
 * @param returned - 见 {@link returnsIn}
 */
async function returnedRows(
  { scope, rows }: Round,
  EntityClass: EntityType,
  returned: ReadonlyMap<AiaoRxEntityId, number | undefined>
): Promise<ReturnedRow[]> {
  const ids = [...returned.keys()];
  // 本机自己删的，推完就越过去了，这一批里可能没有
  const missing = ids.filter(id => returned.get(id) === undefined);
  const own = await pushedChanges(scope, EntityClass, missing, [{ field: 'type', operator: '=', value: 'DELETE' }]);
  const removals = lastOf(own.map(({ entityId, remoteId }) => [entityId, remoteId!]));
  await scope.stored.load(EntityClass, ids);
  const found: ReturnedRow[] = [];
  for (const id of ids) {
    const removedAt = returned.get(id) ?? removals.get(String(id));
    const after = await rows.byId(EntityClass, id);
    if (removedAt === undefined || !after) continue;
    found.push({ removedAt, states: [(await scope.stored.byId(EntityClass, id)) ?? after, after] });
  }
  return found;
}

/** 这一次之前，一个实体拉到了远端日志的第几条；按分区拉取的，各个分区里最靠后的 */
async function positionOf({ executor, branchId, positions }: PendingScope, EntityClass: EntityType): Promise<number> {
  const known = positions.get(EntityClass);
  if (known !== undefined) return known;
  const { namespace, entity } = repositoryOf(EntityClass);
  const is = <Field extends string>(field: Field, value: string) => ({ field, operator: '=' as const, value });
  const where = {
    combinator: 'and' as const,
    rules: [is('namespace', namespace), is('entity', entity), is('branchId', branchId)]
  };
  const records = await executor.getRepository(AiaoRxSync).find({ where });
  const buckets = await executor.getRepository(AiaoRxSyncBucketProgress).find({ where });
  return Math.max(
    0,
    ...records.map(({ lastPullRemoteChangeId }) => lastPullRemoteChangeId ?? 0),
    // 快照读到的是那时现有的样子，不止到游标为止
    ...buckets.map(({ cursor, snapshotPoint }) => Math.max(cursor, snapshotPoint))
  );
}

/** 这些行最后一次是第几条放进来的：这一批里的，和本机推上去的；都没有的不在里面 */
async function placementsOf(
  scope: PendingScope,
  pointer: Pointer,
  children: readonly ChildRow[]
): Promise<ReadonlyMap<string, number>> {
  const arrived = (scope.arrivals.get(pointer.Child) ?? []).filter(({ patch }) => hasAny(patch, pointer));
  const pushed = await pushedChanges(
    scope,
    pointer.Child,
    children.map(({ row }) => idOf(row))
  );
  return lastOf([
    ...arrived.map(({ entityId, id }) => [entityId, id] as const),
    ...pushed
      .filter(({ patch }) => hasAny(patch, pointer))
      .map(({ entityId, remoteId }) => [entityId, remoteId!] as const)
  ]);
}

/** 靠这条外键还在里面、删掉之后没有谁再放进去过的，移出来 */
async function clearLeft(
  round: Round,
  planned: SwitchVersionActions,
  pointer: Pointer,
  parents: readonly ReturnedRow[]
): Promise<void> {
  const { lookup, properties, Child } = pointer;
  const inside = await childrenBy(
    round,
    pointer,
    parents.flatMap(({ states }) => states)
  );
  const children = inside.filter(child => !isPlacedHere(child));
  if (children.length === 0) return;
  const removals = new Map(
    parents.flatMap(({ removedAt, states }) => states.map(row => [lookup.keyOf(row), removedAt] as const))
  );
  const pulledThrough = await positionOf(round.scope, Child);
  const placements = await placementsOf(round.scope, pointer, children);
  for (const child of children) {
    const removedAt = removals.get(lookup.keyOf(targetOf(pointer, child.row)))!;
    const lastKnown = Math.max(pulledThrough, placements.get(String(idOf(child.row))) ?? 0);
    if (lastKnown < removedAt) writeFields(planned, child, { [properties[0]]: null });
  }
}

/**
 * 重新建回来的父行，远端删它时移出来的子行，在本地也移出来，见模块说明
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改；不进变更日志，远端本来就是这样
 */
export async function emptyReturned(scope: PendingScope, planned: SwitchVersionActions): Promise<void> {
  for (const [Parent, changes] of scope.arrivals) {
    const returned = returnsIn(changes);
    const pointers = scope.pointersTo(Parent).filter(isClearable);
    if (returned.size === 0 || pointers.length === 0) continue;
    const round = roundOf(scope, planned);
    const parents = await returnedRows(round, Parent, returned);
    for (const pointer of pointers) await clearLeft(round, planned, pointer, parents);
  }
}
