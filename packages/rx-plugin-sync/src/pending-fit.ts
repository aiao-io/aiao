/**
 * @packageDocumentation
 * 合起来的行写不写得进本地、推上去远端收不收：不行的退一步。
 *
 * @remarks
 * 两边的改动单看都成立，合起来不一定：一边把开始日期改晚，另一边把结束日期改早；一边改了名，另一边新建了同名的；
 * 几列的外键各改了一列，指着一个不存在的父行。写不进本地的话整个事务回滚，之后每次拉取都停在同一个地方。
 *
 * | 合成了什么 | 不行时 |
 * | --- | --- |
 * | 本机删了、别人后来改过，补回来 | 删除照旧，推上去 |
 * | 两边的改动都留着 | 整行照远端，本机的作废；照远端的样子又撞上别的行，就原样不动 |
 * | 别人删了、本机后来改过，留着并重新建到远端 | 别人删之前改的那几个字段不要；还不行就照着删掉 |
 * | 早先这样留下的、还没推，唯一值这时给了别人的行 | 照着删掉 |
 * | 不行的是别人写来的值：本机没推的一行占着它 | 本机后改的，原样不动；不然由数据库报错 |
 *
 * 原样不动没有两全的办法：那一行留在用户放的位置、用原来的值，要等用户自己改掉，推送在那之前也会被退回；别的照常拉下来。
 * 别人改的值没有写进来，先放着，等得下了再写，见 `pending-held.ts`。
 *
 * 一行退了一步，别的行可能跟着行了、也可能跟着不行，所以一种一种地退，每退一次重新看一遍，看到没有为止。
 */
import {
  getAiaoRxChangeKey,
  getEntityMetadata,
  type EntityType,
  type RemoteChange,
  type SwitchVersionActions
} from '@aiao/rx';
import { recreateAbove } from './pending-above.js';
import { recreateRow } from './pending-authors.js';
import { holdUnwritten } from './pending-held.js';
import { loadRowLogs, loggedRow, OwnChanges } from './pending-log.js';
import {
  asWritten,
  BOOKKEEPING,
  lastEditsOver,
  leaveAlone,
  mergeRow,
  overrule,
  restatedAt,
  stateOf,
  withoutEdits,
  type MergedRow,
  type PendingRewrite,
  type Row,
  type RowMerge
} from './pending-merge.js';
import { ParentRows } from './pending-parents.js';
import { removalOf } from './pending-release.js';
import {
  passesChecks,
  PulledRows,
  rivalFieldsOf,
  withoutId,
  type PlannedRow,
  type StoredRows
} from './pending-rows.js';
import { rowKeyOf, type PendingScope } from './pending-scope.js';
import { createEmptyActions, setAction, type ConflictActionEntry } from './pull-conflict-utils.js';

/** 合成了哪一种；`settled` 是整行归了一边，不用再看 */
type Shape = 'restored' | 'mixed' | 'kept' | 'yielded' | 'settled';

const shapeOf = ({ entry, pending, merged, outcome }: RowMerge): Shape => {
  if (outcome) return outcome === 'yielded' ? 'yielded' : 'settled';
  if (pending[pending.length - 1].type === 'DELETE') return merged.entry?.type === 'INSERT' ? 'restored' : 'settled';
  if (merged.superseded.length === pending.length) return 'settled';
  return entry.type === 'DELETE' ? 'kept' : 'mixed';
};

/** 拿什么去看一个实体的行 */
interface Fitting {
  readonly EntityClass: EntityType;
  /** 写了哪些字段就可能与别的行撞上 */
  readonly rivalFields: ReadonlySet<string>;
  /** 这一批落库之后的行 */
  readonly rows: PulledRows;
  /** 库里现在的行 */
  readonly stored: StoredRows;
  readonly parents: ParentRows;
}

/** 看一行；写得下去是 `undefined`，写不下去是退一步的结果 */
type Fit = (fitting: Fitting, merge: RowMerge) => Promise<RowMerge | undefined>;

/** 整行照远端 */
const giveIn = (merge: RowMerge): Promise<RowMerge> => overrule(merge, 'remote');

const patchOf = ({ entry }: MergedRow): Row => ({ ...entry?.change.patch });

const hasSome = (fields: ReadonlySet<string>, wanted: ReadonlySet<string>): boolean =>
  [...fields].some(field => wanted.has(field));

const fitRestored: Fit = async ({ EntityClass, rows, parents }, merge) => {
  const { entry, merged } = merge;
  const row = (await rows.byId(EntityClass, entry.entityId))!;
  const returning = await parents.returning(EntityClass, row, { ...entry.change.patch });
  if (!returning || (await rows.clashes(EntityClass, returning))) return overrule(merge, 'local');
  if (returning === row) return undefined;
  const change = { patch: withoutId(returning), inversePatch: null } as ConflictActionEntry['change'];
  return { ...merge, merged: { ...merged, entry: { ...entry, type: 'INSERT', change } } };
};

/** 合起来的行里，还是本机没推的值的字段 */
function keptFields(pending: RowMerge['pending'], merged: MergedRow): ReadonlySet<string> {
  const { touched } = stateOf(pending.filter(change => !merged.superseded.includes(change)));
  const written = patchOf(merged);
  return new Set([...touched.keys()].filter(field => !BOOKKEEPING.has(field) && !Object.hasOwn(written, field)));
}

const fitMixed: Fit = async ({ EntityClass, rivalFields, rows, parents }, merge) => {
  const { entry, pending, merged } = merge;
  const kept = keptFields(pending, merged);
  const row = kept.size > 0 ? await rows.byId(EntityClass, entry.entityId) : undefined;
  if (!row) return undefined;
  const holds =
    passesChecks(EntityClass, row) &&
    !(hasSome(kept, rivalFields) && (await rows.clashes(EntityClass, row))) &&
    (await parents.stands(EntityClass, row, kept));
  if (holds) return undefined;
  const yielded = await giveIn(merge);
  // 几条分支上都有没推的，先退的只是最靠下的那一条：祖先分支上的还要再看
  return yielded.merged.superseded.length === pending.length ? { ...yielded, outcome: 'yielded' } : yielded;
};

/** 整行照了远端，那个位置却也有别的行占着：多半是本机腾出来之后又放进去的。放哪边都不行，原样不动 */
const fitYielded: Fit = async ({ EntityClass, rows, stored }, merge) => {
  const { entityId } = merge.entry;
  const row = await rows.byId(EntityClass, entityId);
  const before = await stored.byId(EntityClass, entityId);
  if (!row || !before || !(await rows.clashes(EntityClass, row))) return undefined;
  // 原来的位置也给了别人写来的行：怎么都写不下去，由数据库报错
  return (await rows.clashes(EntityClass, before)) ?
      undefined
    : { ...merge, merged: leaveAlone(), outcome: 'untouched' };
};

const fitKept: Fit = async ({ EntityClass, rows, parents }, merge) => {
  // 本地可能也没有它了：父行删掉时跟着没了，日志里看不到
  const row = await rows.byId(EntityClass, merge.entry.entityId);
  if (!row || !passesChecks(EntityClass, row)) return giveIn(merge);
  const misplaced = await parents.misplaced(EntityClass, row);
  if (misplaced.size === 0) return undefined;
  const isWritten = hasSome(misplaced, new Set(Object.keys(patchOf(merge.merged))));
  return isWritten && merge.request ? mergeRow(withoutEdits(merge.request, misplaced), merge.verdicts) : giveIn(merge);
};

const fitArrived: Fit = async ({ EntityClass, rivalFields, rows, parents }, merge) => {
  const { entry, merged } = merge;
  const written = new Set(Object.keys(patchOf(merged)));
  const row = merged.ownWins && written.size > 0 ? await rows.byId(EntityClass, entry.entityId) : undefined;
  if (!row) return undefined;
  const holds =
    !(hasSome(written, rivalFields) && (await rows.clashes(EntityClass, row))) &&
    (await parents.admits(EntityClass, row, written));
  return holds ? undefined : { ...merge, merged: leaveAlone() };
};

/** 先后有讲究：补回来的行让着本机现有的行，本机没推的让着别人写来的；都让过了还不行，才轮到最后一种 */
const FITS: readonly (readonly [shape: Shape, fit: Fit])[] = [
  ['restored', fitRestored],
  ['mixed', fitMixed],
  ['kept', fitKept],
  ['mixed', fitArrived],
  ['yielded', fitYielded]
];

/** 写不下去的行里最先要退的那一种，各自退成什么 */
async function misfitsOf(fitting: Fitting, merges: ReadonlyMap<string, RowMerge>): Promise<Map<string, RowMerge>> {
  const misfits = new Map<string, RowMerge>();
  for (const [shape, fit] of FITS) {
    for (const [key, merge] of merges) {
      const fitted = shapeOf(merge) === shape ? await fit(fitting, merge) : undefined;
      if (fitted) misfits.set(key, fitted);
    }
    if (misfits.size > 0) break;
  }
  return misfits;
}

/** 没推的改动里留下的，照改写之后的样子 */
const keptChanges = ({ pending, merged }: RowMerge): PendingRewrite[] =>
  pending
    .filter(change => !merged.superseded.includes(change))
    .map(change => merged.rewrites.find(rewrite => rewrite.change === change) ?? asWritten(change));

/**
 * 别人删掉的行，本机后来又改过：在远端重新建，本机的改动跟在后面
 *
 * @remarks
 * 新建的是改动之前的样子，是补记的：别的设备看得出这一行以前有过，见 `pull-returned-rows.ts`。改动照抄一份，
 * 时间不变，别处也改过、也重新建过时，照样逐个字段比谁后改。原来的那几条作废：它们排在新建的前面，改不到任何一行。
 */
async function recreate(
  scope: PendingScope,
  { EntityClass, rows }: Pick<Fitting, 'EntityClass' | 'rows'>,
  merge: RowMerge
): Promise<MergedRow> {
  const { entry, pending, merged } = merge;
  // 没推的里面本来就有新建的，不用再建
  if (pending.some(({ type }) => type !== 'UPDATE')) return merged;
  // 整数主键在远端可能是字符串，照本机日志里的写法记
  const id = pending[0].entityId;
  const row = (await rows.byId(EntityClass, entry.entityId))!;
  const kept = keptChanges(merge);
  const now = await loggedRow(scope, EntityClass, row, patchOf(merged));
  const before = kept.reduceRight<Row>((values, { inversePatch }) => ({ ...values, ...inversePatch }), now);
  // 祖先分支上留下的，重新建在祖先分支上
  const branchId = kept[0].change.branchId ?? scope.branchId;
  const later = await recreateRow(scope, { EntityClass, row, branchId }, id, before, kept);
  return { ...merged, rewrites: [], superseded: [...pending, ...later] };
}

/** 这一批里有没有写到会与别的行撞上的字段 */
const writesRivals = (rivalFields: ReadonlySet<string>, planned: Iterable<PlannedRow>): boolean =>
  rivalFields.size > 0 &&
  [...planned].some(
    ({ type, patch }) => type === 'INSERT' || (type === 'UPDATE' && hasSome(new Set(Object.keys(patch)), rivalFields))
  );

/**
 * 本机早先重新建回来、还没推的行：当作刚又被别人删了一次，和别的一起看留不留得住
 *
 * @remarks
 * 远端没有它们，唯一值随时会给了别的行。那一行拉下来时这一行要让开，不然两行撞在一起，之后每次拉取都停在这里。
 * 没有撞上的什么都不改。
 */
async function recreatedBefore(
  scope: PendingScope,
  { EntityClass, pulled }: FitRequest,
  rows: PulledRows
): Promise<ReadonlyMap<string, RowMerge>> {
  const planned = rows.plannedFor(EntityClass);
  if (!writesRivals(rivalFieldsOf(EntityClass), planned.values())) return new Map();
  const waiting = [...(await new OwnChanges(scope).recreatedRows(EntityClass))].filter(([id]) => !planned.has(id));
  await scope.stored.load(
    EntityClass,
    waiting.map(([, [{ entityId }]]) => entityId)
  );
  const merges = new Map<string, RowMerge>();
  for (const [, pending] of waiting) {
    const [{ entityId }] = pending;
    const row = await scope.stored.byId(EntityClass, entityId);
    if (!row) continue;
    const key = getAiaoRxChangeKey(pending[0]);
    const change = removalOf(withoutId(row));
    const remote = { ...pulled[pulled.length - 1], type: 'DELETE', entityId, ...change, createdAt: restatedAt() };
    const entry: ConflictActionEntry = { key, entityId, type: 'DELETE', change, remote: remote as RemoteChange };
    merges.set(key, { entry, pending, merged: { ...leaveAlone(), conflict: false } });
  }
  return merges;
}

/** 有没有什么会让合起来的行写不下去 */
const isConstrained = (scope: PendingScope, EntityClass: EntityType): boolean =>
  getEntityMetadata(EntityClass).checks.length > 0 ||
  rivalFieldsOf(EntityClass).size > 0 ||
  scope.pointersOf(EntityClass).length > 0;

/** 记下别人删掉的行删之前改过什么：行要是因为里面有东西留下，见 `pending-parents.ts`，得带上 */
async function rememberLastEdits(scope: PendingScope, { EntityClass, entries, merges }: FitRequest): Promise<void> {
  for (const { key, entityId, type, lastEdits } of entries) {
    const pending = type === 'DELETE' ? merges.get(key)?.pending : undefined;
    if (pending) scope.deletedPending.set(rowKeyOf(EntityClass, entityId), pending);
    if (!lastEdits) continue;
    const request = merges.get(key)?.request;
    const edits = request ? await lastEditsOver(request) : { ...lastEdits.patch };
    scope.lastEdits.set(rowKeyOf(EntityClass, entityId), edits);
  }
}

/** {@link fitMerges} 的入参 */
export interface FitRequest {
  /** 这些行的实体 */
  readonly EntityClass: EntityType;
  /** 远端对这个实体的改动，每行一条 */
  readonly entries: readonly ConflictActionEntry[];
  /** 两边都改过的行，按变更键 */
  readonly merges: ReadonlyMap<string, RowMerge>;
  /** 同一个事务里别的要写的 */
  readonly batches: readonly SwitchVersionActions[];
  /** 这一批拉下来的变更 */
  readonly pulled: readonly RemoteChange[];
}

/**
 * 一个实体里合起来的行，写不下去的退一步，见模块说明
 *
 * @param scope - 见 {@link PendingScope}
 * @param request - 见 {@link FitRequest}
 * @returns 原来的键都在，另加本机早先重新建的那些；要重新建到远端的，已经记进日志
 */
export async function fitMerges(scope: PendingScope, request: FitRequest): Promise<ReadonlyMap<string, RowMerge>> {
  const fitted = new Map(await fitRows(scope, request));
  for (const [key, merge] of fitted)
    fitted.set(key, await recreateAbove(scope, request.EntityClass, merge, keptChanges(merge)));
  return fitted;
}

/** 写不下去的退一步，留下来的重新建 */
async function fitRows(scope: PendingScope, request: FitRequest): Promise<ReadonlyMap<string, RowMerge>> {
  const { EntityClass, merges, batches } = request;
  // 整行照了别人的不算：本机没有留下什么
  for (const [key, { entry, pending, merged }] of merges)
    if (merged.superseded.length < pending.length) scope.contested.set(key, { EntityClass, id: entry.entityId });
  await rememberLastEdits(scope, request);
  const rowsAfter = (decided: ReadonlyMap<string, RowMerge>): PulledRows => {
    const written = createEmptyActions();
    for (const { merged } of decided.values()) if (merged.entry) setAction(written, merged.entry);
    return new PulledRows(scope.stored, [...batches, written]);
  };
  const fitted = new Map([...merges, ...(await recreatedBefore(scope, request, rowsAfter(merges)))]);
  const constrained = isConstrained(scope, EntityClass);
  const watched = [...fitted.values()].filter(merge => {
    const shape = shapeOf(merge);
    return shape === 'kept' || (constrained && shape !== 'settled');
  });
  if (watched.length === 0) return merges;
  await scope.stored.load(
    EntityClass,
    watched.map(({ entry }) => entry.entityId)
  );
  const own = new OwnChanges(scope);
  const rivalFields = rivalFieldsOf(EntityClass);
  let rows: PulledRows;
  let misfits: ReadonlyMap<string, RowMerge>;
  do {
    rows = rowsAfter(fitted);
    const parents = new ParentRows({ scope, rows, own });
    const after = await Promise.all(watched.map(({ entry }) => rows.byId(EntityClass, entry.entityId)));
    const present = after.filter(row => row !== undefined);
    await rows.loadRivals(EntityClass, present);
    await parents.load(EntityClass, present);
    misfits = await misfitsOf({ EntityClass, rivalFields, rows, stored: scope.stored, parents }, fitted);
    for (const [key, merge] of misfits) fitted.set(key, merge);
  } while (misfits.size > 0);
  const recreated = [...fitted].filter(([, merge]) => shapeOf(merge) === 'kept');
  await loadRowLogs(
    scope,
    recreated.map(([, { entry }]) => ({ EntityClass, id: entry.entityId }))
  );
  for (const [key, merge] of recreated) {
    fitted.set(key, { ...merge, merged: await recreate(scope, { EntityClass, rows }, merge) });
  }
  for (const merge of fitted.values()) await holdUnwritten(scope, EntityClass, merge);
  return fitted;
}
