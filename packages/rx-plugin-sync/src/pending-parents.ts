/**
 * @packageDocumentation
 * 一边删了父行、另一边往里面放了东西：父行留着，东西也在里面。
 *
 * @remarks
 * - 别人放的，父行被本机删了、还没推：父行补回来，本机的删除作废。
 * - 本机放的、还没推，父行被别人删了：父行不删，重新建到远端。
 *
 * 留下的行带上别人删之前改过的：那些改动和删除一起拉到，日志里不会再交来第二次。
 *
 * 不补、不留的话，外键检查失败、整个事务回滚，水位不动，之后每次拉取都停在同一个地方；同步先拉后推，
 * 那条删除也永远推不上去。可空或级联的外键不报错，但放进去的东西推上去没有父行，会被远端退回。
 *
 * 留不住、也回不来的只有一种：它的唯一值已经给了别的行。那就照着删，里面的东西照外键自己的办法，置空或者跟着不要：
 * 别人放的在这里处理，本机放的见 `pending-release.ts`。
 */
import {
  declareTrustedWrite,
  OnDeleteAction,
  repositoryKey,
  TrustedWriteIntent,
  type AiaoRxChange,
  type EntityType,
  type SwitchVersionActions,
  type SwitchVersionChange
} from '@aiao/rx';
import { recreateRow, writeAuthors } from './pending-authors.js';
import {
  childrenBy,
  isPlacedHere,
  leavingRows,
  rowsBelow,
  type ChildRow,
  type LeavingRow
} from './pending-children.js';
import { writeInherited } from './pending-heirs.js';
import { settleHeld } from './pending-held.js';
import { loggedRow, OwnChanges, restate, type RemovedRow } from './pending-log.js';
import { reportDropped, type LostParent, type LostRow } from './pending-lost.js';
import { BOOKKEEPING, pick, type Row } from './pending-merge.js';
import { clearPulled, dropPulled, leavesWithParent, releaseChildren, releasePrivate } from './pending-release.js';
import { asStored, idOf, passesChecks, rivalFieldsOf, withoutId, type PlannedRow } from './pending-rows.js';
import {
  hasAll,
  hasAny,
  isCascading,
  isClearable,
  roundOf,
  rowKeyOf,
  targetOf,
  type PendingScope,
  type Pointer,
  type Round
} from './pending-scope.js';
import { repositoryOf } from './pull-deleted-parents.js';
import { emptyReturned } from './pull-emptied-parents.js';

const hasAnyOf = (fields: ReadonlySet<string>, { properties }: Pointer): boolean =>
  properties.some(property => fields.has(property));

/** 外键指着的行在哪 */
type ParentState =
  /** 没有指着谁，或者落库之后在本地 */
  | { readonly at: 'present' }
  /** 这一批要删 */
  | { readonly at: 'leaving'; readonly row: Row }
  /** 被本机删了、还没推 */
  | { readonly at: 'removed'; readonly removed: RemovedRow }
  /** 这里没有 */
  | { readonly at: 'unknown' };

/** 别人删掉、留下来的一行 */
interface StayingRow {
  /** 留下来的样子，带编号 */
  readonly row: Row;
  /** 其中别人删之前改过、这时才写进来的字段，照日志的写法 */
  readonly edits: Row;
}

/** 一批落库之后，外键指着的父行在不在、留不留得住、回不回得来 */
export class ParentRows {
  readonly #round: Round;
  /** 判过回不回得来的父行 */
  readonly #returning = new Map<string, boolean>();
  /** 判过留不留得住的父行 */
  readonly #staying = new Map<string, StayingRow | undefined>();

  /** @param round - 照什么时候的样子判 */
  constructor(round: Round) {
    this.#round = round;
  }

  /** 这些行的外键指着的行一次读进来，之后逐行判就不再查库 */
  async load(EntityClass: EntityType, rows: readonly Row[]): Promise<void> {
    const { scope, own } = this.#round;
    for (const pointer of scope.pointersOf(EntityClass)) {
      const targets = rows.map(row => targetOf(pointer, row));
      await scope.stored.loadHolders(pointer.Parent, pointer.lookup, targets);
      await own.loadRemoved(pointer.Parent, pointer.lookup, targets);
    }
  }

  /**
   * 被本机删掉的一行补回来的样子
   *
   * @param row - 整行，带编号
   * @param arrived - 其中别人刚写的
   * @returns 父行回不来的外键照数据库的办法置空；置不了空、或者过不了检查规则，这一行就回不来，为 `undefined`
   */
  async returning(EntityClass: EntityType, row: Row, arrived: Row = {}): Promise<Row | undefined> {
    let result = row;
    for (const pointer of this.#round.scope.pointersOf(EntityClass)) {
      const parent = await this.#locateThere(pointer, result);
      if (parent.at === 'present') continue;
      if (parent.at === 'removed' && (await this.canReturn(pointer.Parent, parent.removed))) continue;
      // 这里从来没有过这个父行，指着它的值又是别人刚写的：像别的拉下来的行一样，由外键去判
      if (parent.at === 'unknown' && hasAny(arrived, pointer)) continue;
      if (!isClearable(pointer)) return undefined;
      result = { ...result, [pointer.properties[0]]: null };
    }
    return passesChecks(EntityClass, result) ? result : undefined;
  }

  /** 被本机删掉的父行回不回得来：不是刚定下不要的，不与别的行撞唯一约束，它自己的父行也在或者回得来 */
  async canReturn(EntityClass: EntityType, { key, row }: RemovedRow): Promise<boolean> {
    if (this.#round.scope.dropped.has(key)) return false;
    const known = this.#returning.get(key);
    if (known !== undefined) return known;
    // 几行互相指着时，还没判完的先当作可以
    this.#returning.set(key, true);
    const returning = await this.returning(EntityClass, row);
    const verdict = returning !== undefined && !(await this.#round.rows.clashes(EntityClass, returning));
    this.#returning.set(key, verdict);
    return verdict;
  }

  /**
   * 别人删掉的一行留下来是什么样：别人删之前改过的也带上，写不下去的那几个字段除外
   *
   * @param row - 库里现在的样子
   * @returns 留不住的为 `undefined`：与这一批新来的行撞唯一约束，或者它自己的父行不在、也留不住
   */
  async staying(EntityClass: EntityType, row: Row): Promise<StayingRow | undefined> {
    const key = rowKeyOf(EntityClass, idOf(row));
    if (this.#staying.has(key)) return this.#staying.get(key);
    // 几行互相指着时，还没判完的先当作可以
    this.#staying.set(key, { row, edits: {} });
    const staying = await this.#stay(EntityClass, row, await this.#lastEditsOf(EntityClass, row));
    this.#staying.set(key, staying);
    return staying;
  }

  /** 留在本地的一行，写不下去的是哪些字段：外键指着的行不在，也留不住、回不来；值给了别的行 */
  async misplaced(EntityClass: EntityType, row: Row): Promise<ReadonlySet<string>> {
    const dangling = await this.#dangling(EntityClass, row);
    const taken = (await this.#round.rows.clashes(EntityClass, row)) ? rivalFieldsOf(EntityClass) : [];
    return new Set([...dangling.flatMap(({ properties }) => properties), ...taken]);
  }

  /**
   * 留在本地的一行，外键指着的行落库之后都在；要删的留得住、被本机删掉的回得来也算
   *
   * @param fields - 只看用到这些字段的外键；不给就全看
   */
  async stands(EntityClass: EntityType, row: Row, fields?: ReadonlySet<string>): Promise<boolean> {
    return (await this.#dangling(EntityClass, row, fields)).length === 0;
  }

  /**
   * 别人写来的外键写不写得下去：父行被本机删了、又回不来，外键又不许这样删的写不下去
   *
   * @param fields - 别人写来的字段
   */
  async admits(EntityClass: EntityType, row: Row, fields: ReadonlySet<string>): Promise<boolean> {
    for (const pointer of this.#round.scope.pointersOf(EntityClass)) {
      if (isClearable(pointer) || isCascading(pointer) || !hasAnyOf(fields, pointer)) continue;
      const parent = await this.#locate(pointer, row);
      if (parent.at === 'removed' && !(await this.canReturn(pointer.Parent, parent.removed))) return false;
    }
    return true;
  }

  /**
   * 留不住、回不来的一行，是谁连累的
   *
   * @returns 从它自己往上，每一个都留不住；唯一值给了别的行的那一个在最后
   */
  async lostAlong(start: LostRow): Promise<readonly LostRow[]> {
    const along = new Map<string, LostRow>();
    let lost: LostRow | undefined = start;
    while (lost && !along.has(lost.key)) {
      along.set(lost.key, lost);
      lost = await this.#lostAbove(lost);
    }
    return [...along.values()];
  }

  /** 连累这一行的父行；唯一值给了别的行的，怪不到父行。被本机删掉的往上只看被本机删掉的，别人删掉的只看别人删掉的 */
  async #lostAbove({ EntityClass, row, pending }: LostRow): Promise<LostRow | undefined> {
    const { scope, rows } = this.#round;
    if (await rows.clashes(EntityClass, row)) return undefined;
    for (const pointer of scope.pointersOf(EntityClass)) {
      const { Parent } = pointer;
      const parent = pending ? await this.#locateThere(pointer, row) : await this.#locate(pointer, row);
      if (parent.at !== (pending ? 'removed' : 'leaving') || (await this.#holds(pointer, parent))) continue;
      if (parent.at === 'removed') return { EntityClass: Parent, ...parent.removed };
      return { EntityClass: Parent, key: rows.plannedFor(Parent).get(String(idOf(parent.row)))!.key, row: parent.row };
    }
    return undefined;
  }

  /** 别人删之前改过的；里面的东西靠它的值指过来的不带，换了就没有谁指着它了 */
  async #lastEditsOf(EntityClass: EntityType, row: Row): Promise<Row> {
    const { scope } = this.#round;
    let edits = scope.lastEdits.get(rowKeyOf(EntityClass, idOf(row))) ?? {};
    for (const pointer of scope.pointersTo(EntityClass)) {
      const others = Object.keys(edits).filter(field => !pointer.mappedProperties.includes(field));
      if (others.length === Object.keys(edits).length) continue;
      if ((await childrenBy(this.#round, pointer, [row])).length > 0) edits = pick(edits, others);
    }
    return edits;
  }

  async #stay(EntityClass: EntityType, before: Row, edits: Row): Promise<StayingRow | undefined> {
    const fields = Object.keys(edits);
    if (fields.length > 0 && fields.every(field => BOOKKEEPING.has(field))) return this.#stay(EntityClass, before, {});
    const row = { ...before, ...asStored(EntityClass, edits) };
    const misplaced = await this.misplaced(EntityClass, row);
    if (fields.length === 0) return misplaced.size === 0 ? { row, edits } : undefined;
    if (misplaced.size === 0 && passesChecks(EntityClass, row)) return { row, edits };
    const fitting = fields.filter(field => !misplaced.has(field));
    // 看不出是哪几个字段不行的，一个都不带
    return this.#stay(EntityClass, before, fitting.length < fields.length ? pick(edits, fitting) : {});
  }

  async #dangling(EntityClass: EntityType, row: Row, fields?: ReadonlySet<string>): Promise<Pointer[]> {
    const dangling: Pointer[] = [];
    for (const pointer of this.#round.scope.pointersOf(EntityClass)) {
      if (fields && !hasAnyOf(fields, pointer)) continue;
      if (!(await this.#holds(pointer, await this.#locate(pointer, row)))) dangling.push(pointer);
    }
    return dangling;
  }

  async #holds(pointer: Pointer, parent: ParentState): Promise<boolean> {
    if (parent.at === 'leaving') return (await this.staying(pointer.Parent, parent.row)) !== undefined;
    if (parent.at === 'removed') return this.canReturn(pointer.Parent, parent.removed);
    return parent.at === 'present';
  }

  async #locate(pointer: Pointer, child: Row): Promise<ParentState> {
    const { Parent, lookup } = pointer;
    const target = targetOf(pointer, child);
    if (lookup.keyOf(target) === undefined) return { at: 'present' };
    const { staying, leaving } = await this.#round.rows.holding(Parent, lookup, target);
    if (staying.length > 0) return { at: 'present' };
    if (leaving.length > 0) return { at: 'leaving', row: leaving[0] };
    const removed = await this.#round.own.removedHolding(Parent, lookup, target);
    return removed ? { at: 'removed', removed } : { at: 'unknown' };
  }

  /**
   * 远端还有的一行，指着的行在哪
   *
   * @remarks
   * 被本机删掉的先算，它的值已经给了别的行也一样：删除推上去，远端照样把里面的一起删掉、置空，或者因为里面有东西不收。
   */
  async #locateThere(pointer: Pointer, child: Row): Promise<ParentState> {
    const { Parent, lookup } = pointer;
    const removed = await this.#round.own.removedHolding(Parent, lookup, targetOf(pointer, child));
    return removed ? { at: 'removed', removed } : this.#locate(pointer, child);
  }
}

/** 变更键里的仓库键 */
const repositoryKeyIn = (key: string): string => key.slice(0, key.indexOf(':', key.indexOf(':') + 1));

/** 这些键所在的实体的外键里，指着的实体有行被本机删掉、还没推的；多半一条都没有，拉下来的行就不用逐行看 */
async function pointersAtRemoved(scope: PendingScope, own: OwnChanges, keys: readonly string[]): Promise<Pointer[]> {
  const repositories = new Set(keys.map(repositoryKeyIn));
  const pointers: Pointer[] = [];
  for (const Child of scope.rx.config.entities) {
    if (!repositories.has(repositoryKey(repositoryOf(Child)))) continue;
    for (const pointer of scope.pointersOf(Child)) if (await own.hasRemoved(pointer.Parent)) pointers.push(pointer);
  }
  return pointers;
}

/** 要写的行里，这条外键指着的父行被本机删掉、还没推，这一批也没有把它写回来的 */
async function orphansOf(
  { scope, rows, own }: Round,
  pointer: Pointer,
  keys: ReadonlySet<string>
): Promise<{ readonly child: PlannedRow; readonly removed: RemovedRow }[]> {
  const { Child, Parent, lookup } = pointer;
  const pointing = [...rows.plannedFor(Child).values()].filter(
    ({ key, type, patch }) => type !== 'DELETE' && keys.has(key) && hasAny(patch, pointer)
  );
  await scope.stored.load(
    Child,
    pointing.filter(({ patch }) => !hasAll(patch, pointer)).map(({ id }) => id)
  );
  const targets = new Map<PlannedRow, Row>();
  for (const child of pointing) {
    const row = hasAll(child.patch, pointer) ? asStored(Child, child.patch) : await rows.byId(Child, child.id);
    targets.set(child, targetOf(pointer, row ?? {}));
  }
  await own.loadRemoved(Parent, lookup, [...targets.values()]);
  const orphans: { child: PlannedRow; removed: RemovedRow }[] = [];
  for (const [child, target] of targets) {
    const removed = await own.removedHolding(Parent, lookup, target);
    if (removed && !(await rows.byId(Parent, idOf(removed.row)))) orphans.push({ child, removed });
  }
  return orphans;
}

/**
 * 拉下来的行指着的父行被本机删了、还没推：父行补回来，它自己的父行也一样，一层层往上
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的；补回来的父行加在里面
 * @returns 补回来的行没推的改动：要作废，不再推
 *
 * @remarks
 * 有的回不来：本机后来又建了一行，占着它的唯一值。别人放在里面的怎么办，见 `pending-release.ts`。
 */
export async function restoreParents(scope: PendingScope, planned: SwitchVersionActions): Promise<AiaoRxChange[]> {
  let own = new OwnChanges(scope);
  const superseded: AiaoRxChange[] = [];
  const written = (): string[] => [...planned.inserts.keys(), ...planned.updates.keys()];
  let keys = written();
  while (keys.length > 0) {
    const pointers = await pointersAtRemoved(scope, own, keys);
    if (pointers.length === 0) break;
    const round = roundOf(scope, planned, own);
    const { restored, dropped } = await restoreOnce(round, planned, pointers, new Set(keys));
    superseded.push(...restored.flatMap(({ pending }) => pending));
    keys = restored.map(({ key }) => key);
    if (dropped === 0) continue;
    // 不要的那几行补记了删除，指着它们的也要再看
    own = new OwnChanges(scope);
    keys = written();
  }
  return superseded;
}

/** 补一层；也交回跟着不要的有几行 */
async function restoreOnce(
  round: Round,
  planned: SwitchVersionActions,
  pointers: readonly Pointer[],
  keys: ReadonlySet<string>
): Promise<{ readonly restored: readonly RemovedRow[]; readonly dropped: number }> {
  const parents = new ParentRows(round);
  const restored = new Map<RemovedRow, Row>();
  const dropped = new Map<PlannedRow, { readonly Child: EntityType; readonly parent: LostRow }>();
  for (const pointer of pointers) {
    for (const { child, removed } of await orphansOf(round, pointer, keys)) {
      const row =
        (await parents.canReturn(pointer.Parent, removed)) && (await parents.returning(pointer.Parent, removed.row));
      if (row) restored.set(removed, row);
      else if (isClearable(pointer)) clearPulled(planned, child, pointer);
      else if (isCascading(pointer))
        dropped.set(child, { Child: pointer.Child, parent: { EntityClass: pointer.Parent, ...removed } });
    }
  }
  for (const [{ key }, row] of restored)
    planned.inserts.set(key, { patch: withoutId(row), inversePatch: null } as SwitchVersionChange);
  for (const [child, { Child, parent }] of dropped) {
    reportDropped(round.scope, Child, child, await parents.lostAlong(parent));
    await dropPulled(round, planned, Child, child);
  }
  return { restored: [...restored.keys()], dropped: dropped.size };
}

/** 这一批要删的父行里，本机有没推的东西放在里面的 */
async function occupiedParents(round: Round): Promise<LeavingRow[]> {
  const { scope, rows, own } = round;
  const occupied = new Map<string, LeavingRow>();
  for (const Parent of scope.rx.config.entities) {
    if (![...rows.plannedFor(Parent).values()].some(({ type }) => type === 'DELETE')) continue;
    for (const pointer of scope.pointersTo(Parent)) {
      if (leavesWithParent(scope, pointer)) continue;
      // 多半是这样：本机没有没推的，要删的行一行都不用看
      if (!scope.isPrivate(pointer.Child) && !(await own.exists(pointer.Child))) continue;
      for (const leaving of await occupiedOf(round, pointer)) occupied.set(leaving.key, leaving);
    }
    for (const leaving of await occupiedDeeper(round, Parent)) occupied.set(leaving.key, leaving);
  }
  return [...occupied.values()];
}

/** 要删的父行里，本机有没推的东西靠这条外键放在里面的 */
async function occupiedOf(round: Round, pointer: Pointer): Promise<LeavingRow[]> {
  const { Parent, lookup } = pointer;
  const leaving = await leavingRows(round, Parent);
  const children = await childrenBy(
    round,
    pointer,
    leaving.map(({ row }) => row)
  );
  const values = new Set(children.filter(isPlacedHere).map(({ row }) => lookup.keyOf(targetOf(pointer, row))));
  return leaving.filter(({ row }) => values.has(lookup.keyOf(row)));
}

/** 级联着的外键隔着一层或几层指过来的实体里，本机有没有没推的 */
async function hasOwnDeeper({ scope, own }: Round, Parent: EntityType): Promise<boolean> {
  const childrenOf = (EntityClass: EntityType): EntityType[] =>
    scope
      .pointersTo(EntityClass)
      .filter(isCascading)
      .map(({ Child }) => Child);
  const deeper = new Set(childrenOf(Parent).flatMap(childrenOf));
  // 往里找到的接着排在后面
  for (const EntityClass of deeper) {
    if (!scope.isPrivate(EntityClass) && (await own.exists(EntityClass))) return true;
    for (const Child of childrenOf(EntityClass)) deeper.add(Child);
  }
  return false;
}

/**
 * 要删的父行里，本机没推的东西放在更里面一层的：中间那一行是本来就有的，没有写明要删，数据库会级联着一起删掉
 *
 * @remarks
 * 远端删父行时中间的也一起删了，可它们的删除不一定在这一批里：按分区拉取的表各自落库，不分区的也会截在另一页。
 * 不往里看，本机没推的就悄悄没了。
 */
async function occupiedDeeper(round: Round, Parent: EntityType): Promise<LeavingRow[]> {
  if (!(await hasOwnDeeper(round, Parent))) return [];
  const leaving = await leavingRows(round, Parent);
  const below = [...(await rowsBelow(round, leaving)).values()];
  const outerOf = ({ pointer, row }: ChildRow): LeavingRow | ChildRow | undefined => {
    const { lookup } = pointer;
    const value = lookup.keyOf(targetOf(pointer, row));
    const isOuter = (each: LeavingRow): boolean =>
      each.EntityClass === pointer.Parent && lookup.keyOf(each.row) === value;
    return leaving.find(isOuter) ?? below.find(isOuter);
  };
  const occupied = new Set<LeavingRow>();
  for (const placed of below.filter(child => !child.isPrivate && isPlacedHere(child))) {
    let outer = outerOf(placed);
    while (outer && 'pointer' in outer) outer = outerOf(outer);
    if (outer) occupied.add(outer);
  }
  return [...occupied];
}

/** 别人删掉的一行留下，重新建到远端 */
async function keepParent(
  scope: PendingScope,
  planned: SwitchVersionActions,
  { EntityClass, key, row: before }: LeavingRow,
  { row, edits }: StayingRow
): Promise<void> {
  planned.deletes.delete(key);
  const fields = Object.keys(edits);
  if (fields.length > 0)
    planned.updates.set(key, { patch: edits, inversePatch: pick(before, fields) } as SwitchVersionChange);
  await recreateRow(scope, { EntityClass, row }, idOf(row), await loggedRow(scope, EntityClass, row, edits));
}

/**
 * 别人删掉的父行，本机有没推的东西放在里面：父行留下，重新建到远端，它自己的父行也一样，一层层往上
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的；留下的父行从要删的里面去掉
 * @returns 父行留不住、跟着不要的改动：要作废，不再推
 */
async function keepParents(scope: PendingScope, planned: SwitchVersionActions): Promise<AiaoRxChange[]> {
  while (planned.deletes.size > 0) {
    const round = roundOf(scope, planned);
    const parents = new ParentRows(round);
    const leaving: LostParent[] = [];
    let kept = 0;
    for (const parent of await occupiedParents(round)) {
      const { EntityClass, row } = parent;
      const staying = await parents.staying(EntityClass, row);
      if (!staying) {
        leaving.push({ ...parent, along: await parents.lostAlong(parent) });
        continue;
      }
      await keepParent(scope, planned, parent, staying);
      kept++;
      // 换上的值可能正是别的行要用的：别的行照换过之后的样子重新看
      const rivalFields = rivalFieldsOf(EntityClass);
      if (Object.keys(staying.edits).some(field => rivalFields.has(field))) break;
    }
    if (kept === 0) return releaseChildren(scope, planned, leaving);
  }
  return [];
}

/** 这一批要删的行里，有没有本机放了没推的东西在里面的 */
export const hasOccupiedParents = async (scope: PendingScope, planned: SwitchVersionActions): Promise<boolean> =>
  (await occupiedParents(roundOf(scope, planned))).length > 0;

/**
 * 重新建的父行下面，本机还显示着的别的子行：在远端也放回去
 *
 * @remarks
 * 远端删父行时顺手把它们的外键置空了，日志里没有这一笔，别的设备也看不到它们回来。只放回本机没动过外键的；
 * 补记的时间赢不过真正改过的，别人要是已经把它挪到别处，下一次拉取照别人的来。
 */
async function returnChildren(scope: PendingScope, planned: SwitchVersionActions): Promise<void> {
  if (scope.recreated.length === 0) return;
  const round = roundOf(scope, planned);
  for (const [Parent, recreated] of Map.groupBy(scope.recreated, ({ EntityClass }) => EntityClass)) {
    // 后来又定下不要的，不在里面
    const after = await Promise.all(recreated.map(({ row }) => round.rows.byId(Parent, idOf(row))));
    const parents = after.filter(row => row !== undefined);
    for (const pointer of scope.pointersTo(Parent).filter(({ onDelete }) => onDelete === OnDeleteAction.SET_NULL)) {
      const children = await childrenBy(round, pointer, parents);
      for (const { row } of children.filter(child => !isPlacedHere(child))) await putBack(scope, pointer, row);
    }
  }
}

async function putBack(scope: PendingScope, { Child, properties }: Pointer, child: Row): Promise<void> {
  await restate(scope, {
    EntityClass: Child,
    id: idOf(child),
    type: 'UPDATE',
    patch: Object.fromEntries(properties.map(property => [property, child[property]])),
    inversePatch: Object.fromEntries(properties.map(property => [property, null]))
  });
}

/**
 * 一批落库之前，把外键指着的父行安排好：该补的补回来，该留的留下
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改
 * @returns 补回来的行、跟着父行不要的行没推的改动：要作废，不再推
 *
 * @remarks
 * 先补再留：补回来的行指着的父行要是正好在这一批里删，远端已经把它置空了，它不算「放在里面的新东西」。
 */
export async function settleParents(scope: PendingScope, planned: SwitchVersionActions): Promise<AiaoRxChange[]> {
  await emptyReturned(scope, planned);
  const restored = await restoreParents(scope, planned);
  const released = await keepParents(scope, planned);
  const left = await releasePrivate(scope, planned);
  await returnChildren(scope, planned);
  await writeInherited(scope, planned);
  await settleHeld(scope, planned);
  await writeAuthors(scope, planned);
  return [...restored, ...released, ...left];
}

/**
 * 说清楚这个事务里补记的变更不是本机刚改的
 *
 * @param scope - 见 {@link PendingScope}
 *
 * @remarks
 * 补记时业务行一列都没动：父行一直都在，子行也还在它里面，再删一次的本来就没有。启用提交能力的库照事务里新写的变更记工作树，
 * 不说清楚就把父行记成新建的，放弃改动会把它删掉。写在最后一次 `mergeChanges` 之后：写在前面会先被它取走。
 */
export function declareRestatements({ executor, recreated, restated }: PendingScope): void {
  if (recreated.length === 0 && !restated) return;
  declareTrustedWrite(executor, {
    file: 'pending-parents.ts',
    symbol: 'declareRestatements',
    intent: TrustedWriteIntent.change_log_restatement
  });
}
