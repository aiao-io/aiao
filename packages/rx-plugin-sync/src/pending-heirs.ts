/**
 * @packageDocumentation
 * 父行删了，又有别的行接着占它的值：外键不指着编号的，里面的东西照旧有父行。
 *
 * @remarks
 * 外键指着编码之类的值时，把父行删掉、再照原样建一个，里面的东西指着的就是新的那一行：旧的不用留，里面的也不用跟着不要，
 * 见 `pending-children.ts`。
 *
 * 可是本地数据库先删旧的、再写新的，一删就照外键把里面的一起删掉、置空。所以删完照原来的样子再写一遍：
 *
 * - 级联的：这一批落库之后还该在的都写。远端跟着删掉的，日志里另有一条删除，不在这一批里也会随后就到。
 * - 置空的：只写本机放进来的。别的在远端也空了，日志里没有这一笔。
 */
import { OnDeleteAction, type SwitchVersionActions, type SwitchVersionChange } from '@aiao/rx';
import { childrenBy, childrenUnder, isPlacedHere, leavingRows, rowsBelow, type ChildRow } from './pending-children.js';
import { loggedRow } from './pending-log.js';
import { pick, type Row } from './pending-merge.js';
import { writeFields } from './pending-release.js';
import { isCascading, roundOf, type PendingScope, type Pointer, type Round } from './pending-scope.js';

/** 指着的值能从一行换到另一行；编号不会 */
const changesHands = ({ mappedProperties }: Pointer): boolean => !mappedProperties.includes('id');

const isSetNull = ({ onDelete }: Pointer): boolean => onDelete === OnDeleteAction.SET_NULL;

/** 库里靠这条外键在要删的父行里面的行里，指着的值落库之后已经是别的行的 */
async function inheritedBy(round: Round, pointer: Pointer): Promise<ChildRow[]> {
  const { Parent, lookup } = pointer;
  const heirs: Row[] = [];
  for (const { row } of await leavingRows(round, Parent))
    heirs.push(...(await round.rows.holding(Parent, lookup, row)).staying);
  return childrenBy(round, pointer, heirs);
}

/** 整行再写一遍，这一批里原来要写的并在里面 */
async function insertAgain(
  scope: PendingScope,
  planned: SwitchVersionActions,
  { EntityClass, key, row }: ChildRow
): Promise<void> {
  const arrived = planned.updates.get(key)?.patch as Row | undefined;
  const patch = await loggedRow(scope, EntityClass, row, arrived);
  planned.updates.delete(key);
  planned.inserts.set(key, { patch, inversePatch: null } as SwitchVersionChange);
}

/**
 * 父行的值给了别的行的，里面的东西在父行删掉之后再写一遍，见模块说明
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改；要删的已经都定下来了
 */
export async function writeInherited(scope: PendingScope, planned: SwitchVersionActions): Promise<void> {
  if (planned.deletes.size === 0) return;
  const round = roundOf(scope, planned);
  const taken: ChildRow[] = [];
  const emptied: ChildRow[] = [];
  for (const pointer of scope.rx.config.entities.flatMap(Child => scope.pointersOf(Child)).filter(changesHands)) {
    if (isCascading(pointer)) taken.push(...(await inheritedBy(round, pointer)));
    if (isSetNull(pointer)) emptied.push(...(await inheritedBy(round, pointer)).filter(isPlacedHere));
  }
  const again = new Map([...taken.map(child => [child.key, child] as const), ...(await rowsBelow(round, taken))]);
  emptied.push(...(await childrenUnder(round, [...again.values()], isSetNull)));
  // 这一批才新建的，本来就写在父行删掉之后
  const isStored = ({ key }: ChildRow): boolean => !planned.inserts.has(key);
  for (const child of [...again.values()].filter(isStored)) await insertAgain(scope, planned, child);
  for (const child of emptied.filter(isStored)) writeFields(planned, child, pick(child.row, child.pointer.properties));
}
