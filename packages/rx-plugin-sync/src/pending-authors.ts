/**
 * @packageDocumentation
 * 重新建到远端的行，作者换成把它建回来的人。
 *
 * @remarks
 * 别人删掉的一行由本机重新建到远端，远端把新建的都记在推的人名下，很多应用按它判谁能改、能删。变更日志和本地的行照着换：
 * 不换的话，每台设备看着都还是原来那个人的，他去改却被远端退回，真正改得动的人看不出来。
 *
 * 作者是只读的，按修改写不进业务表，所以整行再写一遍。没有登录的人时，远端照变更里写的记，谁都不用换。
 */
import {
  getEntityMetadata,
  type AiaoRx,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type EntityType,
  type SwitchVersionActions,
  type SwitchVersionChange
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { isBelow, sortPending } from './pending-branches.js';
import { changeKeyOf } from './pending-children.js';
import { loggedRow, restate, rowLogOf } from './pending-log.js';
import { asWritten, BOOKKEEPING, pick, type PendingRewrite, type Row } from './pending-merge.js';
import { idOf, PulledRows } from './pending-rows.js';
import { rowKeyOf, type EntityRow, type PendingScope, type RecreatedRow } from './pending-scope.js';

const AUTHORS: readonly string[] = ['createdBy', 'updatedBy'];

/** 远端会把本机新建的一行记在谁名下 */
const authorsHere = ({ context: { userId } }: AiaoRx, EntityClass: EntityType): Row => {
  const { propertyMap } = getEntityMetadata(EntityClass);
  if (!userId) return {};
  return Object.fromEntries(AUTHORS.filter(field => propertyMap.has(field)).map(field => [field, userId]));
};

/** 把几条改动退回去之后的样子 */
const undone = (row: Row, changes: readonly AiaoRxChange[]): Row =>
  changes.reduceRight<Row>((values, { inversePatch }) => ({ ...values, ...inversePatch }), row);

/** 重新建在祖先分支上的一行，各条分支上各是什么样 */
interface BranchedRow {
  readonly branchId: string;
  /** 在那条分支上的样子 */
  readonly patch: Row;
  /** 当前分支上不一样的字段；都一样时为空 */
  readonly own: readonly string[];
  /** 那条分支上，当前分支分出来之后改的、还没推的 */
  readonly later: readonly AiaoRxChange[];
}

/** 一行的日志里，那条祖先分支上、当前分支分出来之后改的、还没推的 */
const laterOf = ({ reach }: PendingScope, branchId: string, log: readonly AiaoRxChange[]): readonly AiaoRxChange[] =>
  sortPending(
    log.filter(change => change.branchId === branchId && change.remoteId == null),
    reach
  ).later;

/**
 * 一行重新建在祖先分支上，是什么样
 *
 * @param patch - 在当前分支上的样子，照日志的写法
 * @param copies - 要照抄在新建后面的，`patch` 里已经退回去了
 *
 * @remarks
 * 下级分支上改过的先退回去：不退的话，下级分支的内容就跟着推到祖先分支上了。
 * 那条分支后来自己把它删掉了的，不替它建回来，只建在当前分支上。
 */
async function branchedRow(
  scope: PendingScope,
  { EntityClass, row, branchId }: RecreatedRow,
  id: AiaoRxEntityId,
  patch: Row,
  copies: readonly PendingRewrite[]
): Promise<BranchedRow> {
  const { reach } = scope;
  const own = { branchId: scope.branchId, patch, own: [], later: [] };
  if (branchId === scope.branchId) return own;
  const lost = scope.deletedPending.get(rowKeyOf(EntityClass, idOf(row))) ?? [];
  const log = new Map([...(await rowLogOf(scope, EntityClass, id)), ...lost].map(change => [change.id, change]));
  const changes = [...log.values()].sort((left, right) => left.id - right.id);
  const later = laterOf(scope, branchId, changes);
  if (later.some(({ type }) => type === 'DELETE')) return own;
  const copied = new Set(copies.map(({ change }) => change.id));
  const below = changes.filter(change => isBelow(reach, change.branchId, branchId) && !copied.has(change.id));
  const above = pick(undone(patch, below), Object.keys(patch));
  const differing = Object.keys(patch).filter(field => !isEqual(patch[field], above[field]));
  return {
    branchId,
    patch: above,
    own: differing.every(field => BOOKKEEPING.has(field)) ? [] : differing,
    later: later.filter(({ type }) => type === 'UPDATE')
  };
}

/**
 * 别人删掉的一行，本机留着：在日志里补记一条新建，推上去它就回来了
 *
 * @param scope - 见 {@link PendingScope}
 * @param recreated - 留下来的样子，带编号；建在哪条分支上
 * @param id - 编号照本机日志里的写法
 * @param patch - 新建成什么样，照日志的写法
 * @param copies - 照抄在新建后面的：时间不变，仍在原来的分支上
 * @returns 那条祖先分支上后来的、还没推的改动，已经照抄在新建后面：要作废，不再推
 */
export async function recreateRow(
  scope: PendingScope,
  recreated: RecreatedRow,
  id: AiaoRxEntityId,
  patch: Row,
  copies: readonly PendingRewrite[] = []
): Promise<readonly AiaoRxChange[]> {
  const { EntityClass, row } = recreated;
  const { branchId, patch: values, own, later } = await branchedRow(scope, recreated, id, patch, copies);
  const authored = { ...values, ...authorsHere(scope.rx, EntityClass) };
  await restate(scope, { EntityClass, id, type: 'INSERT', patch: authored, inversePatch: null, branchId });
  if (own.length > 0)
    await restate(scope, { EntityClass, id, type: 'UPDATE', patch: pick(patch, own), inversePatch: pick(values, own) });
  for (const { change, patch, inversePatch } of [...copies, ...later.map(asWritten)])
    await restate(scope, { EntityClass, id, type: 'UPDATE', patch, inversePatch, copied: change });
  scope.recreated.push({ EntityClass, row, branchId });
  return later;
}

/**
 * 下级分支上已经删掉的一行，重新建在祖先分支上：只补记，本地的行、下级分支上的删除都不动
 *
 * @param scope - 见 {@link PendingScope}
 * @param EntityClass - 这一行的实体
 * @param id - 编号照本机日志里的写法
 * @param patch - 在祖先分支上、这几条改动之前的样子，照日志的写法
 * @param copies - 照抄在新建后面的；建在第一条所在的分支上
 * @returns 那条祖先分支上后来的、还没推的改动，已经照抄在新建后面：要作废，不再推
 */
export async function recreateHidden(
  scope: PendingScope,
  EntityClass: EntityType,
  id: AiaoRxEntityId,
  patch: Row,
  copies: readonly PendingRewrite[]
): Promise<readonly AiaoRxChange[]> {
  const branchId = copies[0].change.branchId ?? scope.branchId;
  const later = laterOf(scope, branchId, await rowLogOf(scope, EntityClass, id));
  // 那条分支后来自己也删掉了，不替它建回来
  if (later.some(({ type }) => type === 'DELETE')) return [];
  const authored = { ...patch, ...authorsHere(scope.rx, EntityClass) };
  await restate(scope, { EntityClass, id, type: 'INSERT', patch: authored, inversePatch: null, branchId });
  for (const { change, patch, inversePatch } of [...copies, ...later.map(asWritten)])
    await restate(scope, { EntityClass, id, type: 'UPDATE', patch, inversePatch, copied: change });
  return later;
}

/** 作者要换的一行，与换成谁 */
interface Reauthored extends EntityRow {
  readonly authors: Row;
}

/** 别处重新建过的行，本机对它还有没推的改动：合成的是一条修改，里面带着作者，写不进去 */
async function recreatedElsewhere(scope: PendingScope, rows: PulledRows): Promise<Reauthored[]> {
  const reauthored: Reauthored[] = [];
  for (const EntityClass of scope.rx.config.entities) {
    const written = [...rows.plannedFor(EntityClass).values()].filter(
      ({ type, patch }) => type === 'UPDATE' && Object.hasOwn(patch, 'createdBy')
    );
    await scope.stored.load(
      EntityClass,
      written.map(({ id }) => id)
    );
    for (const { id, patch } of written) reauthored.push({ EntityClass, row: { id }, authors: pick(patch, AUTHORS) });
  }
  return reauthored;
}

/**
 * 重新建过的行，本地的作者也跟着换，见模块说明
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改；别的都已经定下来了
 *
 * @remarks
 * 原来要写的修改留着：唯一值先让出、后接手的次序照它排。
 */
export async function writeAuthors(scope: PendingScope, planned: SwitchVersionActions): Promise<void> {
  const rows = new PulledRows(scope.stored, [planned]);
  const here = scope.recreated.map(each => ({ ...each, authors: authorsHere(scope.rx, each.EntityClass) }));
  for (const { EntityClass, row, authors } of [...here, ...(await recreatedElsewhere(scope, rows))]) {
    const before = await scope.stored.byId(EntityClass, idOf(row));
    const after = await rows.byId(EntityClass, idOf(row));
    if (!before || !after || !Object.hasOwn(authors, 'createdBy') || authors['createdBy'] === before['createdBy'])
      continue;
    const key = changeKeyOf({ EntityClass, row });
    const whole =
      planned.inserts.get(key)?.patch ??
      (await loggedRow(scope, EntityClass, after, planned.updates.get(key)?.patch as Row | undefined));
    planned.inserts.set(key, { patch: { ...whole, ...authors }, inversePatch: null } as SwitchVersionChange);
  }
}
