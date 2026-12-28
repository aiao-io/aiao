/**
 * @packageDocumentation
 * 拉取的事务里，从父行沿外键往下找：这一批落库之后，里面还有什么。
 */
import {
  getAiaoRxEntityIdentityKey,
  repositoryKey,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type EntityType
} from '@aiao/rx';
import { chunk } from '@aiao/utils';
import { REFERENCE_QUERY_CHUNK, referencingWhere, type ReferencingReader } from './bucket-cleanup-references.js';
import { isBelow, layersOf } from './pending-branches.js';
import { stateOf, type Row } from './pending-merge.js';
import { asStored, idOf } from './pending-rows.js';
import {
  hasAll,
  hasAny,
  isCascading,
  pointerTo,
  targetOf,
  type EntityRow,
  type Pointer,
  type Round
} from './pending-scope.js';
import { repositoryOf } from './pull-deleted-parents.js';

/** 父行里面的一行，是落库之后的样子 */
export interface ChildRow extends EntityRow {
  /** 变更键，见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 靠哪条外键在里面 */
  readonly pointer: Pointer;
  /** 只留在本机，远端没有它，见 `PendingScope.isPrivate` */
  readonly isPrivate: boolean;
  /** 这一行没推的改动，祖先分支的在前，同一条分支按本地 id 递增 */
  readonly pending: readonly AiaoRxChange[];
}

/** 要删的一行，是库里现在的样子 */
export interface LeavingRow extends EntityRow {
  /** 变更键，见 `getAiaoRxChangeKey` */
  readonly key: string;
}

/** 一行的变更键，见 `getAiaoRxChangeKey` */
export const changeKeyOf = ({ EntityClass, row }: EntityRow): string =>
  `${repositoryKey(repositoryOf(EntityClass))}:${getAiaoRxEntityIdentityKey(idOf(row))}`;

/** 是本机没推的改动把它放在这里的：新建的，或者动过外键的；只留在本机的不管新旧都是，它可以连变更日志都没有 */
export const isPlacedHere = ({ isPrivate, pending, pointer }: ChildRow): boolean =>
  isPrivate || pending.some(({ patch }) => hasAny(patch, pointer));

/**
 * 放在这里的一行，是在哪条分支上放的；几条分支上都放过的，算最靠上的
 *
 * @remarks
 * 祖先分支后来自己又删掉了它的不算：推送时那条分支不会带上它。只留在本机的、看不出来的，算在当前分支上。
 */
export function placedOn({ scope, own }: Round, { EntityClass, row, pointer, pending }: ChildRow): string {
  const { lookup } = pointer;
  const here = lookup.keyOf(targetOf(pointer, row));
  const isHere = (patch: Row): boolean =>
    !hasAll(patch, pointer) || lookup.keyOf(targetOf(pointer, asStored(EntityClass, patch))) === here;
  const placing = pending.find(
    change => hasAny(change.patch, pointer) && isHere(change.patch as Row) && !own.isRemovedLater(change)
  );
  return placing?.branchId ?? scope.branchId;
}

/**
 * 祖先分支上靠这条外键放进来的东西各在谁里面：值的键 → 在哪条分支上放的，几条分支都有的算最靠上的
 *
 * @remarks
 * 照那条分支自己的样子算：下级分支上又挪走、删掉了的，当前分支看不到它在里面，祖先分支推送时还是会带上它。
 */
export async function placedAbove({ scope, own }: Round, pointer: Pointer): Promise<ReadonlyMap<string, string>> {
  const { Child, lookup } = pointer;
  const placed = new Map<string, string>();
  if (scope.reach.size === 1 || scope.isPrivate(Child)) return placed;
  for (const pending of (await own.inherited(Child)).values()) {
    const target: Row = {};
    for (const layer of layersOf(pending)) {
      const { touched, removed } = stateOf(layer);
      if (removed || own.isRemovedLater(layer[0])) break;
      const patch = Object.fromEntries([...touched].map(([field, change]) => [field, (change.patch as Row)[field]]));
      if (!hasAny(patch, pointer)) continue;
      Object.assign(target, targetOf(pointer, asStored(Child, patch)));
      const key = lookup.keyOf(target);
      const branchId = layer[0].branchId!;
      if (key !== undefined && !isBelow(scope.reach, branchId, placed.get(key) ?? branchId)) placed.set(key, branchId);
    }
  }
  return placed;
}

/** 这一批要删、库里还在的行 */
export async function leavingRows({ scope, rows }: Round, EntityClass: EntityType): Promise<LeavingRow[]> {
  const leaving = [...rows.plannedFor(EntityClass).values()].filter(({ type }) => type === 'DELETE');
  await scope.stored.load(
    EntityClass,
    leaving.map(({ id }) => id)
  );
  const found = await Promise.all(leaving.map(({ id }) => scope.stored.byId(EntityClass, id)));
  return leaving.flatMap(({ key }, index) => {
    const row = found[index];
    return row ? [{ EntityClass, key, row }] : [];
  });
}

/** 这一批里写了这条外键、可能指着这些值的行：刚挪进来、刚来的，库里还看不出来 */
function arrivingIn({ rows }: Round, pointer: Pointer, values: ReadonlySet<string>): AiaoRxEntityId[] {
  const { Child, lookup } = pointer;
  const isElsewhere = (patch: Row): boolean =>
    hasAll(patch, pointer) && !values.has(lookup.keyOf(targetOf(pointer, asStored(Child, patch))) ?? '');
  return [...rows.plannedFor(Child).values()]
    .filter(({ type, patch }) => type !== 'DELETE' && hasAny(patch, pointer) && !isElsewhere(patch))
    .map(({ id }) => id);
}

/** 这一批写过的行里，有没有哪一行靠这条外键在要删的父行里面 */
async function isWrittenInside({ scope, rows }: Round, pointer: Pointer): Promise<boolean> {
  const { Child, Parent, lookup } = pointer;
  const written = [...rows.plannedFor(Child).values()].filter(({ type }) => type !== 'DELETE').map(({ id }) => id);
  await scope.stored.load(Child, written);
  const after = await Promise.all(written.map(id => rows.byId(Child, id)));
  const targets = after.filter(row => row !== undefined).map(row => targetOf(pointer, row));
  await scope.stored.loadHolders(Parent, lookup, targets);
  const found = await Promise.all(targets.map(target => rows.holding(Parent, lookup, target)));
  return found.some(({ staying, leaving }) => staying.length === 0 && leaving.length > 0);
}

/**
 * 要删的父行会不会把这一页刚写的行一起带走
 *
 * @param round - 照这一页落库之后的样子
 *
 * @remarks
 * 远端删父行时连里面的一起删，每一行都另有一条删除。一行最后的一条不是删除，父行在远端就又重新建过，那一条还在后面：
 * 单独写这一页，这一行在本地跟着父行没了，后面拉到的也不会把它带回来。
 */
export async function takesWrittenAlong(round: Round): Promise<boolean> {
  const { scope, rows } = round;
  for (const Parent of scope.rx.config.entities) {
    if (![...rows.plannedFor(Parent).values()].some(({ type }) => type === 'DELETE')) continue;
    for (const pointer of scope.pointersTo(Parent).filter(isCascading))
      if (await isWrittenInside(round, pointer)) return true;
  }
  return false;
}

/** 这一批落库之后靠这条外键在这些父行里面的行。父行要删、值又给了别的行的，里面的算那一行的，见 `pending-heirs.ts` */
async function rowsInside(round: Round, pointer: Pointer, parents: readonly Row[]): Promise<Row[]> {
  const { scope, rows } = round;
  const { Child, Parent, lookup } = pointer;
  const ids = new Set(parents.map(parent => String(idOf(parent))));
  const values = new Set(parents.map(lookup.keyOf).filter(key => key !== undefined));
  const isInside = async (child: Row): Promise<boolean> => {
    const target = targetOf(pointer, child);
    if (!values.has(lookup.keyOf(target) ?? '')) return false;
    const { staying } = await rows.holding(Parent, lookup, target);
    return staying.every(parent => ids.has(String(idOf(parent))));
  };
  const found = arrivingIn(round, pointer, values);
  for (const some of chunk([...parents], REFERENCE_QUERY_CHUNK)) {
    await scope.stored.loadHolders(Parent, lookup, some);
    found.push(...(await scope.stored.find(Child, referencingWhere(pointer, some))).map(idOf));
  }
  await scope.stored.load(Child, found);
  const inside: Row[] = [];
  for (const id of new Map(found.map(each => [String(each), each])).values()) {
    const after = await rows.byId(Child, id);
    if (after && (await isInside(after))) inside.push(after);
  }
  return inside;
}

/**
 * 引用着 `Parent` 的行，照这一批落库之后的样子：这一批里就要离开、要删的不算
 *
 * @param round - 照什么时候的样子读
 * @param Parent - 被引用的实体
 */
export const referencesAfter =
  (round: Round, Parent: EntityType): ReferencingReader =>
  (foreignKey, parents) =>
    rowsInside(round, pointerTo(Parent, foreignKey), parents as readonly Row[]);

/** 靠这条外键在这些父行里面的行，和它们没推的改动 */
export async function childrenBy(round: Round, pointer: Pointer, parents: readonly Row[]): Promise<ChildRow[]> {
  const EntityClass = pointer.Child;
  const rows = await rowsInside(round, pointer, parents);
  const pending = await round.own.of(EntityClass, rows.map(idOf));
  return rows.map(row => ({
    EntityClass,
    row,
    key: changeKeyOf({ EntityClass, row }),
    pointer,
    isPrivate: round.scope.isPrivate(EntityClass),
    pending: pending.get(String(idOf(row))) ?? []
  }));
}

/** 这些父行下面一层；`isWanted` 挑外键 */
export async function childrenUnder(
  round: Round,
  parents: readonly EntityRow[],
  isWanted: (pointer: Pointer) => boolean = () => true
): Promise<ChildRow[]> {
  const children: ChildRow[] = [];
  for (const [Parent, group] of Map.groupBy(parents, ({ EntityClass }) => EntityClass)) {
    const rows = group.map(({ row }) => row);
    for (const pointer of round.scope.pointersTo(Parent).filter(isWanted))
      children.push(...(await childrenBy(round, pointer, rows)));
  }
  return children;
}

/**
 * 从几行出发一层层往下，每行只算一次；几条外键都指过来的，算先碰到的那一条
 *
 * @param round - 照什么时候的样子找
 * @param parents - 从哪几行出发，自己不在结果里
 * @param follows - 跟着往下找的；不给就是数据库会一起删掉的
 */
export async function rowsBelow(
  round: Round,
  parents: readonly EntityRow[],
  follows: (child: ChildRow) => boolean = ({ pointer }) => isCascading(pointer)
): Promise<ReadonlyMap<string, ChildRow>> {
  const below = new Map<string, ChildRow>();
  let level = parents;
  while (level.length > 0) {
    const fresh = (await childrenUnder(round, level)).filter(child => follows(child) && !below.has(child.key));
    for (const child of fresh) below.set(child.key, child);
    level = fresh;
  }
  return below;
}
