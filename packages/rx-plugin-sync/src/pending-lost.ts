/**
 * @packageDocumentation
 * 拉取的事务里定下来的冲突，攒在一起报给应用，见 `ConflictDetectedEvent`。
 *
 * @remarks
 * 除了两边改到一处的，还有一种没有谁赢：一边删了父行、另一边往里放了东西，父行的唯一值又已经给了别的行。父行照删，
 * 级联的外键把里面的一起带走，见 `pending-release.ts`。放东西的人不知道它没了，所以父行与被带走的每一行都报，
 * 写明是跟着哪个父行没的。外键置空的、不许这样删的，东西还在，或者照外键的意思办，不报。
 *
 * 一行只报一次：父行自己也有两边的改动要裁决时，在原来那一条上写明。
 *
 * 事务提交之后才发：整页回滚、连后面的一起重来时，前一次的不算。在事务里发不行，PGlite 的事务不替事件压着，当场就送到了。
 */
import {
  ConflictDetectedEvent,
  type AiaoRx,
  type AiaoRxChange,
  type Conflict,
  type EntityType,
  type RemoteChange
} from '@aiao/rx';
import { isPlacedHere, rowsBelow, type ChildRow, type LeavingRow } from './pending-children.js';
import type { RemovedRow } from './pending-log.js';
import { isRestated } from './pending-merge.js';
import { idOf, type PlannedRow } from './pending-rows.js';
import { rowKeyOf, type EntityRow, type PendingScope, type Round } from './pending-scope.js';
import { withLocalClientId } from './pull-conflict-utils.js';

/** 留不住、回不来的一行 */
export interface LostRow extends EntityRow {
  /** 变更键，见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 被本机删掉的才有：它没推的改动，最后一条是删除 */
  readonly pending?: RemovedRow['pending'];
}

/** 别人删掉、留不住的一行 */
export interface LostParent extends LeavingRow {
  /** 是谁连累的，见 `ParentRows.lostAlong` */
  readonly along: readonly LostRow[];
}

/** 一个留不住的父行，与级联在里面、本机还没推的行 */
interface Carried {
  readonly parent: LostParent;
  readonly rows: readonly ChildRow[];
}

/** 记下几条冲突，提交之后报 */
export function reportConflicts(scope: PendingScope, EntityClass: EntityType, conflicts: readonly Conflict[]): void {
  for (const conflict of conflicts) scope.conflicts.set(rowKeyOf(EntityClass, conflict.remote.entityId), conflict);
}

/** 把一个事务里定下来的冲突报给应用；提交之后才调 */
export function announceConflicts(rx: AiaoRx, conflicts: readonly Conflict[]): void {
  if (conflicts.length > 0) rx.dispatchEvent(new ConflictDetectedEvent([...conflicts], conflicts.length, 0));
}

/** 记下没了的一行；已经记过的只补上跟着谁没的 */
function reportLost(scope: PendingScope, rowKey: string, lost: Conflict): void {
  scope.conflicts.set(rowKey, { ...lost, ...scope.conflicts.get(rowKey) });
}

const lastOf = (changes: readonly AiaoRxChange[]): AiaoRxChange => changes[changes.length - 1];

/** 别人对这一行的改动；这一批要写、要删的，不是刚拉到的，就是合并时定下来的 */
const remoteOf = (scope: PendingScope, EntityClass: EntityType, id: unknown): RemoteChange | Conflict['remote'] =>
  scope.conflicts.get(rowKeyOf(EntityClass, id))?.remote ??
  scope.arrivals.get(EntityClass)!.findLast(({ entityId }) => String(entityId) === String(id))!;

/** 这些父行里级联着的、本机还没推的行，一层层往里都在 */
export const carriedUnder = (round: Round, parents: readonly LostParent[]): Promise<Carried[]> =>
  Promise.all(
    parents.map(async parent => {
      const below = await rowsBelow(round, [parent]);
      return { parent, rows: [...below.values()].filter(({ pending }) => pending.length > 0) };
    })
  );

/**
 * 别人删掉的父行留不住：它、连累它的上级，与跟着没了的每一行各记一条
 *
 * @param scope - 见 {@link PendingScope}
 * @param carried - 见 {@link carriedUnder}；里面没有本机没推的，照常跟着别人删，不记
 * @param dropped - 真的跟着不要的，按变更键；挪回原处的不在里面
 */
export function reportCarried(
  scope: PendingScope,
  { parent, rows }: Carried,
  dropped: ReadonlyMap<string, ChildRow>
): void {
  if (rows.length === 0) return;
  const localOf = ({ pending }: ChildRow): AiaoRxChange =>
    withLocalClientId(lastOf(pending), scope.rx.context.clientId);
  const removedWith = parent.along[parent.along.length - 1].key;
  const local = localOf(rows.find(isPlacedHere) ?? rows[0]);
  for (const { EntityClass, key, row } of parent.along) {
    const remote = remoteOf(scope, EntityClass, idOf(row));
    reportLost(scope, rowKeyOf(EntityClass, idOf(row)), { entityKey: key, local, remote, removedWith });
  }
  const remote = remoteOf(scope, parent.EntityClass, idOf(parent.row));
  for (const child of rows.filter(({ key }) => dropped.has(key)))
    reportLost(scope, rowKeyOf(child.EntityClass, idOf(child.row)), {
      entityKey: child.key,
      local: localOf(child),
      remote,
      removedWith
    });
}

/**
 * 被本机删掉的父行回不来，别人放在里面的一行跟着不要：它、父行与连累父行的上级各记一条
 *
 * @param scope - 见 {@link PendingScope}
 * @param EntityClass - 别人放的这一行的实体
 * @param child - 别人放的这一行
 * @param along - 从父行往上，见 `ParentRows.lostAlong`
 */
export function reportDropped(
  scope: PendingScope,
  EntityClass: EntityType,
  { key, id }: PlannedRow,
  along: readonly LostRow[]
): void {
  const removedWith = along[along.length - 1].key;
  const remote = remoteOf(scope, EntityClass, id);
  const removals = along.map(({ pending }) => lastOf(pending!));
  // 父行自己也是跟着上级刚定下不要的，它的删除是补记的，说得清楚的是上级的那一条
  const removal = removals.find(change => !isRestated(change)) ?? removals[removals.length - 1];
  const local = withLocalClientId(removal, scope.rx.context.clientId);
  for (const { EntityClass: Parent, key: entityKey, row } of along)
    reportLost(scope, rowKeyOf(Parent, idOf(row)), { entityKey, local, remote, removedWith });
  reportLost(scope, rowKeyOf(EntityClass, id), { entityKey: key, local, remote, removedWith });
}
