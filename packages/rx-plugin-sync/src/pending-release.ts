/**
 * @packageDocumentation
 * 父行没有了、也留不住或者回不来时，另一边放在里面的东西怎么办。
 *
 * @remarks
 * 里面有新东西，父行本来要留着，见 `pending-parents.ts`；它的唯一值已经给了别的行，就没有办法。
 * 里面的东西照外键自己的办法：
 *
 * - 置空的：东西留着，外键改成空的。
 * - 级联的：跟着不要，一层层往里都一样；只有本机从别处挪进来的挪回去，远端它一直在那里。
 * - 不许这样删的：本机放的，从别处挪进来的挪回去；新建的把外键改成空的，空不了就不要了，它没有地方可去。
 *   别人放的不管，照旧由外键去判：父行的删除推上去，远端一样不收。
 *
 * 不管它们的话，数据库照样把业务行置空、删掉，或者整批都不让写；没推的改动却还指着没有了的父行：推上去整批退回，
 * 这张表从此推不上去。每一行都写明，不靠数据库顺手做：顺手做的不出事件，界面和工作树都不知道。
 *
 * 跟着不要的要说给应用听，见 `pending-lost.ts`。
 *
 * 只留在本机的东西不管新旧都算本机放的，可它从来不推，留不住父行，见 {@link leavesWithParent}。
 */
import {
  AiaoRxChange,
  getEntityMetadata,
  OnDeleteAction,
  type EntityType,
  type SwitchVersionActions,
  type SwitchVersionChange
} from '@aiao/rx';
import {
  changeKeyOf,
  childrenUnder,
  isPlacedHere,
  leavingRows,
  rowsBelow,
  type ChildRow,
  type LeavingRow
} from './pending-children.js';
import { loggedRow, restate } from './pending-log.js';
import { carriedUnder, reportCarried, type LostParent } from './pending-lost.js';
import { dropFields, pick, stateOf, type PendingRewrite, type Row } from './pending-merge.js';
import { asStored, passesChecks, withoutId, type PlannedRow } from './pending-rows.js';
import {
  hasAny,
  isCascading,
  roundOf,
  targetOf,
  type EntityRow,
  type PendingScope,
  type Pointer,
  type Round
} from './pending-scope.js';
import { rewritePendingChanges } from './pull-conflict-utils.js';

/** 删掉一行；旧值要给：父行先删的话，它已经被数据库级联删掉，事件里的旧值就没有别处可取 */
export const removalOf = (before: Row): SwitchVersionChange =>
  ({ patch: null, inversePatch: before }) as SwitchVersionChange;

/** 外键空哪一列；几列的空一列就没有指着谁，留着前面的：租户那样的列多半在前面。一列都不能空的为 `undefined` */
function emptiedField({ Child, properties }: Pointer): string | undefined {
  const { propertyMap, foreignKeyRelationMap } = getEntityMetadata(Child);
  return properties.findLast(field => {
    const declared = foreignKeyRelationMap.get(field) ?? propertyMap.get(field);
    return declared !== undefined && 'nullable' in declared && declared.nullable === true;
  });
}

/** 父行没有了，里面的一行怎么办：跟着不要、外键改成空的，或者由外键去判 */
type Fate = 'dropped' | 'emptied' | 'judged';

function fateOf(child: ChildRow): Fate {
  if (isCascading(child.pointer)) return 'dropped';
  if (!isPlacedHere(child)) return 'judged';
  if (emptiedField(child.pointer) !== undefined) return 'emptied';
  return child.isPrivate || stateOf(child.pending).created ? 'dropped' : 'judged';
}

/** 父行没有了、照外键的意思也不会空着的：先看挪不挪得回去 */
const mayMoveBack = ({ pointer }: ChildRow): boolean => pointer.onDelete !== OnDeleteAction.SET_NULL;

/**
 * 本机从别处挪进来、还没推的一行，挪回去是什么样
 *
 * @param dropped - 跟着父行不要的行：原处要是也在里面，挪回去一样留不下
 * @returns 本来就在这里的、本机新建的、原处也没有了的为 `undefined`
 */
async function movedBack(
  { rows }: Round,
  child: ChildRow,
  dropped: ReadonlyMap<string, ChildRow>
): Promise<Row | undefined> {
  const { EntityClass, row, pointer, pending } = child;
  if (!isPlacedHere(child)) return undefined;
  const { before, created } = stateOf(pending);
  if (created) return undefined;
  const back = { ...row, ...asStored(EntityClass, pick(before, pointer.properties)) };
  const target = targetOf(pointer, back);
  // 原来不在谁里面
  if (pointer.lookup.keyOf(target) === undefined) return back;
  const { staying } = await rows.holding(pointer.Parent, pointer.lookup, target);
  const stays = staying.some(parent => !dropped.has(changeKeyOf({ EntityClass: pointer.Parent, row: parent })));
  return stays ? back : undefined;
}

/** 这一批里再写这一行的几个字段；这一批才新建的，改新建的那一份 */
export function writeFields(
  planned: SwitchVersionActions,
  { key, row }: Pick<ChildRow, 'key' | 'row'>,
  patch: Row
): void {
  const created = planned.inserts.get(key);
  if (created) {
    planned.inserts.set(key, { ...created, patch: { ...created.patch, ...patch } } as SwitchVersionChange);
    return;
  }
  const change = planned.updates.get(key);
  planned.updates.set(key, {
    patch: { ...change?.patch, ...patch },
    inversePatch: { ...pick(row, Object.keys(patch)), ...change?.inversePatch }
  } as SwitchVersionChange);
}

const rewrite = ({ scope }: Round, rewrites: readonly PendingRewrite[]): Promise<void> =>
  rewritePendingChanges(scope.executor.getRepository(AiaoRxChange), rewrites);

/**
 * 把一行挪回去：没推的改动只去掉外键，别的照推；这样写不下去的，整行照远端
 *
 * @param back - 见 {@link movedBack}
 * @returns 作废的改动
 */
async function sendBack(
  round: Round,
  planned: SwitchVersionActions,
  child: ChildRow,
  back: Row
): Promise<readonly AiaoRxChange[]> {
  const { EntityClass, pointer, pending } = child;
  const { before } = stateOf(pending);
  if (!passesChecks(EntityClass, back) || (await round.rows.clashes(EntityClass, back))) {
    writeFields(planned, child, before);
    return pending;
  }
  const { rewrites, superseded } = dropFields(pending, new Set(pointer.properties));
  writeFields(planned, child, pick(before, pointer.properties));
  await rewrite(round, rewrites);
  return superseded;
}

/**
 * 没推的改动里，这个字段现在的值都换成空的
 *
 * @returns 几列的外键，本机动的可能只是别的列，那就补在最后动过这条外键的那一条里；只留在本机的可能一条都没有
 */
function emptiedIn({ row, pointer, pending }: ChildRow, field: string): PendingRewrite[] {
  const isHere = (values: object | null | undefined): boolean =>
    String(Reflect.get(values ?? {}, field)) === String(row[field]);
  const emptied = (values: object | null | undefined): Row | null =>
    isHere(values) ? { ...values, [field]: null } : ((values as Row | undefined) ?? null);
  if (pending.some(({ patch }) => isHere(patch)))
    return pending
      .filter(({ patch, inversePatch }) => isHere(patch) || isHere(inversePatch))
      .map(change => ({ change, patch: emptied(change.patch), inversePatch: emptied(change.inversePatch) }));
  const change = pending.findLast(({ patch }) => hasAny(patch, pointer));
  if (!change) return [];
  return [
    {
      change,
      patch: { ...change.patch, [field]: null },
      inversePatch: { ...change.inversePatch, [field]: row[field] }
    }
  ];
}

/** 本机放进来的一行，外键改成空的，没推的改动也跟着改 */
async function clearPlaced(round: Round, planned: SwitchVersionActions, child: ChildRow): Promise<void> {
  const { row, pointer } = child;
  const field = emptiedField(pointer)!;
  // 几列的外键，数据库删父行时会全部置空：别的列照原样写回去
  writeFields(planned, child, { ...pick(row, pointer.properties), [field]: null });
  await rewrite(round, emptiedIn(child, field));
}

/** 跟着不要的一行：写明删除，交回它没推的改动 */
function drop(planned: SwitchVersionActions, { key, row, pending }: ChildRow): readonly AiaoRxChange[] {
  // 这一批才新建的，本地本来就没有
  if (planned.inserts.delete(key)) return pending;
  planned.updates.delete(key);
  planned.deletes.set(key, removalOf(withoutId(row)));
  return pending;
}

/** 父行没有了，里面的行各自怎么办 */
interface Release {
  /** 跟着不要的，一层层往里都在 */
  readonly dropped: ReadonlyMap<string, ChildRow>;
  /** 外键改成空的；一行可以有几条 */
  readonly emptied: readonly ChildRow[];
  /** 可能挪得回去的 */
  readonly movable: ReadonlyMap<string, ChildRow>;
}

async function releaseUnder(round: Round, leaving: readonly EntityRow[]): Promise<Release> {
  const dropped = await rowsBelow(round, leaving, child => fateOf(child) === 'dropped');
  const inside = await childrenUnder(round, [...leaving, ...dropped.values()]);
  const others = inside.filter(({ key }) => !dropped.has(key));
  return {
    dropped,
    emptied: others.filter(child => fateOf(child) === 'emptied'),
    movable: new Map([...others.filter(mayMoveBack).map(child => [child.key, child] as const), ...dropped])
  };
}

/**
 * 父行留不住，本机放在里面、还没推的东西照外键自己的办法处理，见模块说明
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改；留不住的父行已经在要删的里面
 * @param leaving - 留不住的父行
 * @returns 跟着不要的改动：要作废，不再推
 */
export async function releaseChildren(
  scope: PendingScope,
  planned: SwitchVersionActions,
  leaving: readonly LostParent[]
): Promise<AiaoRxChange[]> {
  if (leaving.length === 0) return [];
  // 趁本机放的还没有挪回去
  const carried = await carriedUnder(roundOf(scope, planned), leaving);
  const superseded: AiaoRxChange[] = [];
  let round: Round;
  let release: Release;
  let moved: number;
  do {
    moved = 0;
    round = roundOf(scope, planned);
    release = await releaseUnder(round, leaving);
    for (const child of release.movable.values()) {
      const back = await movedBack(round, child, release.dropped);
      if (!back) continue;
      superseded.push(...(await sendBack(round, planned, child, back)));
      moved++;
    }
  } while (moved > 0);

  for (const child of release.dropped.values()) superseded.push(...drop(planned, child));
  for (const child of release.emptied) await clearPlaced(round, planned, child);
  for (const each of carried) reportCarried(scope, each, release.dropped);
  return superseded;
}

/**
 * 只留在本机的东西靠这条外键在里面，父行是不是照删不误
 *
 * @remarks
 * 从来不推的东西，别处不知道有它，不算「放进去的新东西」：替它把父行重新建到远端，这个父行就谁也删不掉了。
 * 只有非在里面不可、又不许这样删的，没有别处可去，也不能替用户扔掉只有这里才有的东西，父行只好留着。
 * 按分区拉取的连这也不留：还被引用着的行，清理时本来就只在本地留下。
 */
export const leavesWithParent = (scope: PendingScope, pointer: Pointer): boolean =>
  scope.isPrivate(pointer.Child) &&
  (scope.isPartitioned || isCascading(pointer) || emptiedField(pointer) !== undefined);

/**
 * 父行照删，里面只留在本机的东西照外键自己的办法：跟着不要，或者把外键改成空的
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改；要删的已经都定下来了
 * @returns 跟着不要的改动：作废了，切分支才不会又去建它
 */
export async function releasePrivate(scope: PendingScope, planned: SwitchVersionActions): Promise<AiaoRxChange[]> {
  // 按分区拉取的，删不删还没有定
  if (planned.deletes.size === 0 || scope.isPartitioned) return [];
  const round = roundOf(scope, planned);
  const leaves = (pointer: Pointer): boolean => leavesWithParent(scope, pointer);
  const leaving: LeavingRow[] = [];
  for (const Parent of scope.rx.config.entities)
    if (scope.pointersTo(Parent).some(leaves)) leaving.push(...(await leavingRows(round, Parent)));
  const dropped = await rowsBelow(round, leaving, ({ pointer }) => isCascading(pointer) && leaves(pointer));
  const inside = await childrenUnder(round, [...leaving, ...dropped.values()], leaves);
  const superseded = [...dropped.values()].flatMap(child => drop(planned, child));
  for (const child of inside.filter(({ key }) => !dropped.has(key))) await clearPlaced(round, planned, child);
  return superseded;
}

/** 别人放进来的一行，外键能置空：改成不在谁里面 */
export function clearPulled(
  planned: SwitchVersionActions,
  { key, type }: PlannedRow,
  { properties: [property] }: Pointer
): void {
  const changes = type === 'INSERT' ? planned.inserts : planned.updates;
  const change = changes.get(key)!;
  changes.set(key, { ...change, patch: { ...change.patch, [property]: null } } as SwitchVersionChange);
}

/**
 * 父行被本机删了、又回不来，别人放在里面的一行，外键是级联的：跟着不要
 *
 * @param round - 照什么时候的样子判
 * @param planned - 这个事务要写的，跟着改
 * @param EntityClass - 这一行的实体
 * @param child - 要写的这一行
 *
 * @remarks
 * 写了也留不住：父行的删除推上去，远端一样把它级联删掉。删除照着补记下来，再拉到指着它的行才认得出它不在了。
 * 本来就有、被别人挪进来的也一样，不挪回去：推送把「等子行先离开」的删除排在最后，新建的那一行就先用掉了还没让出来的唯一值。
 */
export async function dropPulled(
  { scope, rows }: Round,
  planned: SwitchVersionActions,
  EntityClass: EntityType,
  { key, id, type, patch }: PlannedRow
): Promise<void> {
  scope.dropped.add(key);
  planned.inserts.delete(key);
  planned.updates.delete(key);
  let before = withoutId(patch);
  if (type === 'UPDATE') {
    const row = await rows.byId(EntityClass, id);
    if (!row) return;
    before = await loggedRow(scope, EntityClass, row, patch);
    planned.deletes.set(key, removalOf(before));
  }
  await restate(scope, { EntityClass, id, type: 'DELETE', patch: null, inversePatch: before });
}
