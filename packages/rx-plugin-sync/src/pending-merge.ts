/**
 * @packageDocumentation
 * 一行两边都改过时，把远端的改动垫到本机没推的改动下面。
 *
 * @remarks
 * 拉取之后，本机的行要等于「远端日志放到这里的样子，再加上本机没推的改动」。推送只送改过的字段，
 * 所以两边改的不是同一个字段时，远端最后两样都有；本机也必须两样都有，否则水位越过去就再也对不上。
 *
 * - 判本机赢：远端动过、本机没动过的字段照写。
 * - 判远端赢：本机没推的改动作废，它们动过的字段还原成原来的值；已经被本机删掉的行补回来。
 * - 不指定裁决器：逐个字段定。只有一边改过的两边都留；两边都改过的，后改的赢。改过又改回原来的样子也是改过。
 *   不是谁动手改的赢不过谁：补记的，见 {@link restatedAt}；删父行时数据库顺手置空外键的，见 {@link asContender}。
 *
 * 没推的改动里记着旧值。远端的值垫下去之后，旧值要跟着换，之后再还原才还原到远端现在的值。
 *
 * 在子分支上拉取时，祖先分支上没推的也在内。一条分支一条分支地合，祖先在前：上一条合出来的，就是下一条面前的远端。
 * 祖先分支上的结局因此和在那条分支上拉取一样，下级分支后来又改过也救不回、连累不了它，见 `pending-branches.ts`。
 *
 * 这里只看一行的变更，不读库。合起来的行写不写得下去见 `pending-fit.ts`，外键指着的父行见 `pending-parents.ts`。
 */
import { compactChanges, LWWConflictResolver, type AiaoRxChange, type RemoteChange } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { retimed } from './log-time.js';
import { isBelow, layersOf, type OwnChangeReach } from './pending-branches.js';
import type { ConflictActionEntry } from './pull-conflict-utils.js';

/** 一行的几个字段，或者整行 */
export type Row = Record<string, unknown>;

/** 没推的一条改动，改写成什么 */
export interface PendingRewrite {
  readonly change: AiaoRxChange;
  readonly patch: Row | null;
  readonly inversePatch: Row | null;
}

/** 原样照抄 */
export const asWritten = (change: AiaoRxChange): PendingRewrite => ({
  change,
  patch: change.patch as Row | null,
  inversePatch: change.inversePatch as Row | null
});

/** 一行合并的结果 */
export interface MergedRow {
  /** 要写进业务表的；没有要写的不给 */
  readonly entry?: ConflictActionEntry;
  /** 没推的改动里要改写的 */
  readonly rewrites: readonly PendingRewrite[];
  /** 没推的改动里作废的 */
  readonly superseded: readonly AiaoRxChange[];
  /** 两边动过同一样东西 */
  readonly conflict: boolean;
  /** 整行比也是本机赢：别人写来的写不下去时，这一行可以原样不动，见 `pending-fit.ts` */
  readonly ownWins: boolean;
}

/** 两边都改过的一行，与合起来的结果 */
export interface RowMerge {
  /** 远端对这一行的改动 */
  readonly entry: ConflictActionEntry;
  /** 这一行没推的改动，祖先分支的在前，同一条分支按本地 id 递增；至少一条 */
  readonly pending: readonly AiaoRxChange[];
  readonly merged: MergedRow;
  /** 退过一步的分支，各自改判给了谁，见 {@link overrule} */
  readonly verdicts?: Verdicts;
  /** 照什么逐个字段合的；整行交给裁决器定的没有 */
  readonly request?: FieldMergeRequest;
  /** 写不下去退过一步：`yielded` 是整行照了远端，还要看那样写不写得下；`untouched` 是那样也不行，原样不动，不用再看 */
  readonly outcome?: 'yielded' | 'untouched';
}

/** 不逐个字段定，整行归谁 */
type Verdict = 'remote' | 'local';
type Verdicts = ReadonlyMap<AiaoRxChange['branchId'], Verdict>;

/** 每次写都会动的字段：它们撞上不算两边改了同一样东西 */
export const BOOKKEEPING: ReadonlySet<string> = new Set(['createdAt', 'createdBy', 'updatedAt', 'updatedBy']);

const RESTATED_TIME = 0;

/**
 * 补记的变更用的时间：没有人改过，只是说这一行、这一列现在是这样，见 `pending-parents.ts`
 *
 * @remarks
 * 裁决比的是谁后改，补记的不能赢过任何人真正改过的；撤销列表只列这次连接之后的改动，补记的也不在里面。
 */
export const restatedAt = (): Date => new Date(RESTATED_TIME);

/** 这条变更是补记的，见 {@link restatedAt} */
export const isRestated = ({ createdAt }: Pick<AiaoRxChange, 'createdAt'>): boolean =>
  createdAt.getTime() === RESTATED_TIME;

/** 删父行时数据库顺手把外键置空、记下的一条。动手改的每一处都带着更新时间，数据库自己写的没有 */
const isClearing = ({ type, patch }: RemoteChange, clearable: ReadonlySet<string>): boolean => {
  const fields = Object.entries(patch ?? {});
  return (
    type === 'UPDATE' && fields.length > 0 && fields.every(([field, value]) => value === null && clearable.has(field))
  );
};

/**
 * 一条改动拿去比谁后改时的样子：删父行时数据库顺手置空外键的，当作补记的
 *
 * @param change - 本机的或者别人的
 * @param clearable - 删父行时数据库会置空的外键属性
 * @returns 照抄的一份；不用变的原样交回
 *
 * @remarks
 * 没有人改过这一行。照删父行的时间去比，别人早先删掉的行会因为它回来，别人早先挪去别处的会被它移出来。
 */
export const asContender = <T extends RemoteChange>(change: T, clearable: ReadonlySet<string>): T =>
  isClearing(change, clearable) ? retimed(change, restatedAt()) : change;

const lww = new LWWConflictResolver();

const omit = (row: object | null | undefined, fields: ReadonlySet<string>): Row =>
  Object.fromEntries(Object.entries(row ?? {}).filter(([field]) => !fields.has(field)));

/** 只取这几个字段 */
export const pick = (row: object | null | undefined, fields: readonly string[]): Row =>
  Object.fromEntries(Object.entries(row ?? {}).filter(([field]) => fields.includes(field)));

/** 日期在日志里是字符串，在分区日志交回的整行里是 `Date` */
const isTimestamp = (value: unknown): value is string | Date =>
  value instanceof Date || (typeof value === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:/.test(value));

/** 两份日志里的值是不是同一个；日期的写法可能不同 */
const isSame = (left: unknown, right: unknown): boolean =>
  isTimestamp(left) && isTimestamp(right) ?
    new Date(left).getTime() === new Date(right).getTime()
  : isEqual(left ?? null, right ?? null);

/** 没推的改动合起来是什么 */
export interface PendingState {
  /** 动过的字段，与最后动它的那条 */
  readonly touched: ReadonlyMap<string, AiaoRxChange>;
  /** 动过的字段原来的值；删掉过的是整行 */
  readonly before: Row;
  /** 本机现在没有这一行 */
  readonly removed: boolean;
  /** 里面有新建：整行都是本机的 */
  readonly created: boolean;
}

/** 把一行没推的改动（按本地 id 递增）合起来看 */
export function stateOf(pending: readonly AiaoRxChange[]): PendingState {
  const touched = new Map<string, AiaoRxChange>();
  for (const change of pending) {
    if (change.type === 'DELETE') touched.clear();
    for (const field of Object.keys(change.type === 'DELETE' ? {} : (change.patch ?? {}))) touched.set(field, change);
  }
  return {
    touched,
    before: pending.reduceRight<Row>((row, { inversePatch }) => ({ ...row, ...inversePatch }), {}),
    removed: pending[pending.length - 1].type === 'DELETE',
    created: pending.some(({ type }) => type === 'INSERT')
  };
}

/** 这些变更推送时整个抵消：没推过的新建又删掉了，远端永远收不到 */
export const cancelsOut = (changes: readonly AiaoRxChange[]): boolean => {
  const { inserts, updates, deletes } = compactChanges([...changes]);
  return inserts.size + updates.size + deletes.size === 0;
};

/**
 * 没推的改动里，远端交来这一行就不用再推的：补记的重新建，远端已经又有这一行了；推送时整个抵消的
 *
 * @param entry - 远端对这一行的改动
 * @param pending - 这一行没推的改动，按本地 id 递增
 */
export const settledByRemote = (entry: ConflictActionEntry, pending: readonly AiaoRxChange[]): AiaoRxChange[] => {
  const [first] = pending;
  if (entry.type !== 'DELETE' && first.type === 'INSERT' && isRestated(first)) return [first];
  return cancelsOut(pending) ? [...pending] : [];
};

/**
 * 两边都删了，本机的不用再推；本机删得更晚的照推
 *
 * @param entry - 别人的删除
 * @param pending - 这一行没推的改动，按本地 id 递增；最后一条是删除
 * @param isPartitioned - 按分区拉取的表：删得更晚也不推
 *
 * @remarks
 * 第三台设备可能在两次删除之间改过这一行、还没推。它只看得见推上去的那次删除，不推的话，它的改动就比删除还晚，
 * 把最后又被删掉的一行带回来。
 *
 * 按分区拉取的顾不上这一层：远端已经没有这一行，认不出它是哪个分区的，整批都不收，这台设备从此推不上去。
 */
export const isSettledDelete = (
  { remote }: ConflictActionEntry,
  pending: readonly AiaoRxChange[],
  isPartitioned = false
): boolean => isPartitioned || pending[pending.length - 1].createdAt.getTime() <= remote.createdAt.getTime();

/** 远端的值垫下去：去掉输掉的字段，剩下的旧值换成远端的 */
function rebase(
  pending: readonly AiaoRxChange[],
  remotePatch: object | null | undefined,
  lost: ReadonlySet<string>
): Pick<MergedRow, 'rewrites' | 'superseded'> {
  let under: Row = { ...remotePatch };
  const rewrites: PendingRewrite[] = [];
  const superseded: AiaoRxChange[] = [];
  for (const change of pending) {
    if (change.type !== 'UPDATE') {
      // 整行的旧值：新建的没有旧行时不添，添了推送会以为远端有过这一行
      if (Object.keys(under).length > 0 && change.inversePatch)
        rewrites.push({
          change,
          patch: change.patch as Row | null,
          inversePatch: { ...change.inversePatch, ...under }
        });
      under = {};
      continue;
    }
    const patch = omit(change.patch, lost);
    const fields = Object.keys(patch);
    if (lost.size > 0 && fields.every(field => BOOKKEEPING.has(field))) {
      superseded.push(change);
      continue;
    }
    const inversePatch = { ...omit(change.inversePatch, lost), ...pick(under, fields) };
    under = omit(under, new Set(fields));
    if (!isEqual(patch, change.patch) || !isEqual(inversePatch, change.inversePatch))
      rewrites.push({ change, patch, inversePatch });
  }
  return { rewrites, superseded };
}

/** 没推的改动里去掉这几个字段；去掉之后没有别的可推的，作废 */
export const dropFields = (
  pending: readonly AiaoRxChange[],
  fields: ReadonlySet<string>
): Pick<MergedRow, 'rewrites' | 'superseded'> => rebase(pending, undefined, fields);

/** 整行照远端 */
export function takeRemote(entry: ConflictActionEntry, pending: readonly AiaoRxChange[]): MergedRow {
  const result = { rewrites: [], superseded: pending, conflict: true, ownWins: false };
  if (entry.type === 'DELETE') return { ...result, entry };
  const { before, removed, touched } = stateOf(pending);
  const patch = { ...before, ...entry.change.patch };
  const mine = Object.fromEntries([...touched].map(([field, change]) => [field, (change.patch as Row)[field]]));
  const inversePatch = removed ? null : { ...entry.change.inversePatch, ...mine };
  const change = { patch, inversePatch } as ConflictActionEntry['change'];
  return { ...result, entry: { ...entry, type: removed ? 'INSERT' : entry.type, change } };
}

/** 这一行原样不动：一个字段都不写，本机没推的照推 */
export const leaveAlone = (): MergedRow => ({ rewrites: [], superseded: [], conflict: true, ownWins: true });

/** 本机没推的都留着；远端动过、本机没动过的字段照写 */
export function keepLocal(entry: ConflictActionEntry, pending: readonly AiaoRxChange[]): MergedRow {
  if (entry.type === 'DELETE') return leaveAlone();
  const { touched, removed } = stateOf(pending);
  const { rewrites } = rebase(pending, entry.change.patch, new Set());
  const written = removed ? {} : omit(entry.change.patch, new Set(touched.keys()));
  return { ...leaveAlone(), entry: asWrite(entry, written), rewrites };
}

/** 只剩簿记字段时不写：看得见的一样没变，写下去反而会清空撤销历史 */
const asWrite = (entry: ConflictActionEntry, patch: Row): ConflictActionEntry | undefined => {
  const fields = Object.keys(patch);
  if (fields.every(field => BOOKKEEPING.has(field))) return undefined;
  const inversePatch = pick(entry.change.inversePatch, fields);
  return { ...entry, type: 'UPDATE', change: { patch, inversePatch } as ConflictActionEntry['change'] };
};

/** 时间最晚的那一条：后推上去的不一定后改 */
const latestOf = <T extends Pick<AiaoRxChange, 'createdAt'>>(changes: readonly T[]): T =>
  changes.reduce((latest, change) => (change.createdAt.getTime() < latest.createdAt.getTime() ? latest : change));

/** 别人的改动里，把这个字段写成现在这样的那一条；补记的只是照抄，有别的就不算它 */
function setterOf(foreign: readonly RemoteChange[], field: string): RemoteChange | undefined {
  const setters = foreign.filter(({ patch }) => Object.hasOwn(patch ?? {}, field));
  return setters.findLast(change => !isRestated(change)) ?? setters.at(-1);
}

/** {@link mergeFields} 的入参 */
export interface FieldMergeRequest {
  readonly entry: ConflictActionEntry;
  /** 这一行没推的改动，祖先分支的在前，同一条分支按本地 id 递增 */
  readonly pending: readonly AiaoRxChange[];
  /** 同样的改动拿去比谁后改时的样子，与 `pending` 一一对应：打上本客户端 id，见 {@link asContender} */
  readonly contenders: readonly AiaoRxChange[];
  /** 这一行里别人的改动，按远端 id 递增，见 {@link asContender} */
  readonly foreign: readonly RemoteChange[];
  /** 按分区拉取的表，见 {@link isSettledDelete} */
  readonly isPartitioned?: boolean;
  /** 见 {@link OwnChangeReach}；没推的改动都在当前分支上时可以不给 */
  readonly reach?: OwnChangeReach;
}

/** 本机的一条与别人的一条比谁后改，别人赢不赢 */
type Contest = (local: AiaoRxChange, remote: RemoteChange) => Promise<boolean>;

const contestOf =
  ({ entry }: FieldMergeRequest): Contest =>
  async (local, remote) =>
    (await lww.resolve({ entityKey: entry.key, local, remote })).type === 'KEEP_REMOTE';

/** 别人里最后改的那一条；这一批里没有别人的，就是压缩之后的那一条 */
const latestForeign = ({ entry, foreign }: FieldMergeRequest): RemoteChange =>
  foreign.length > 0 ? latestOf(foreign) : entry.remote;

/** 逐个字段定：只有一边改过的都留，两边都改过的后改的赢。删除、新建对的是整行，按整行比 */
export async function mergeFields(request: FieldMergeRequest): Promise<MergedRow> {
  const { entry, pending } = request;
  const remoteWins = contestOf(request);
  if (entry.type === 'DELETE') return mergeDeletion(request, remoteWins);
  const { removed, created } = stateOf(pending);
  if (!removed && !created) return mergeTouched(request, remoteWins);
  return (await remoteWinsRow(request, removed, remoteWins)) ? takeRemote(entry, pending) : keepLocal(entry, pending);
}

/** 只看一条分支上没推的；下级分支上别人改的，动不了它 */
function layerRequest(
  request: FieldMergeRequest,
  entry: ConflictActionEntry,
  pending: readonly AiaoRxChange[]
): FieldMergeRequest {
  const { foreign, reach = new Map() } = request;
  const [{ branchId }] = pending;
  return {
    ...request,
    entry,
    pending,
    contenders: request.contenders.filter(change => change.branchId === branchId),
    foreign: foreign.filter(change => !isBelow(reach, change.branchId, branchId ?? ''))
  };
}

/** 合一条分支上没推的 */
async function mergeLayer(request: FieldMergeRequest, verdict: Verdict | undefined): Promise<MergedRow> {
  const { entry, pending, isPartitioned } = request;
  if (verdict) return verdict === 'remote' ? takeRemote(entry, pending) : keepLocal(entry, pending);
  if (entry.type !== 'DELETE' || pending[pending.length - 1].type !== 'DELETE') return mergeFields(request);
  // 两边都删了：已经一致，再往下也没有要写的
  const superseded = isSettledDelete(entry, pending, isPartitioned) ? pending : [];
  return { rewrites: [], superseded, conflict: false, ownWins: false };
}

/** 一条分支上没推的，与合出来的结果 */
interface MergedLayer {
  readonly pending: readonly AiaoRxChange[];
  readonly merged: MergedRow;
}

/** 一条分支一条分支地合，祖先在前；没有要写的了，再往下的原样不动 */
async function mergeLayers(request: FieldMergeRequest, verdicts: Verdicts): Promise<MergedLayer[]> {
  const layers: MergedLayer[] = [];
  let entry: ConflictActionEntry | undefined = request.entry;
  for (const pending of layersOf(request.pending)) {
    if (!entry) break;
    const merged = await mergeLayer(layerRequest(request, entry, pending), verdicts.get(pending[0].branchId));
    layers.push({ pending, merged });
    entry = merged.entry;
  }
  return layers;
}

/**
 * 逐个字段合一行，见 {@link mergeFields}
 *
 * @param request - 见 {@link FieldMergeRequest}
 * @param verdicts - 已经退过一步的分支
 */
export async function mergeRow(request: FieldMergeRequest, verdicts: Verdicts = new Map()): Promise<RowMerge> {
  const { entry, pending } = request;
  const layers = (await mergeLayers(request, verdicts)).map(({ merged }) => merged);
  const merged: MergedRow = {
    entry: layers.at(-1)!.entry,
    rewrites: layers.flatMap(({ rewrites }) => rewrites),
    superseded: layers.flatMap(({ superseded }) => superseded),
    conflict: layers.some(({ conflict }) => conflict),
    ownWins: layers.every(({ ownWins }) => ownWins)
  };
  return { entry, pending, merged, request, verdicts };
}

/**
 * 合起来的写不下去：整行归一边。几条分支上都有没推的，先退最靠下的那一条，祖先分支上的不受它连累
 *
 * @param merge - 合出来的结果
 * @param verdict - 归谁
 */
export async function overrule(merge: RowMerge, verdict: Verdict): Promise<RowMerge> {
  const { entry, pending, request, verdicts = new Map() } = merge;
  if (!request)
    return { ...merge, merged: verdict === 'remote' ? takeRemote(entry, pending) : keepLocal(entry, pending) };
  const layers = await mergeLayers(request, verdicts);
  // 归本机的，正是已经让掉了的那一条：删除输给了别人的改动，行却补不回来
  const target =
    verdict === 'local' ?
      layers.at(-1)
    : layers.findLast(layer => layer.merged.superseded.length < layer.pending.length);
  if (!target) return { ...merge, merged: takeRemote(entry, pending) };
  return mergeRow(request, new Map([...verdicts, [target.pending[0].branchId, verdict]]));
}

/** 别人删掉的一行，删之前改过的字段里去掉这几个 */
export function withoutEdits({ entry, ...request }: FieldMergeRequest, fields: ReadonlySet<string>): FieldMergeRequest {
  const patch = omit(entry.lastEdits?.patch, fields);
  const inversePatch = omit(entry.lastEdits?.inversePatch, fields);
  return { ...request, entry: { ...entry, lastEdits: { patch, inversePatch } as ConflictActionEntry['lastEdits'] } };
}

/** 别人删之前的改动当作只是改，与本机没推的一个字段一个字段地定 */
const mergeLastEdits = (request: FieldMergeRequest, change: ConflictActionEntry['change']): Promise<MergedRow> =>
  mergeTouched({ ...request, entry: { ...request.entry, type: 'UPDATE', change } }, contestOf(request));

/**
 * 别人删掉的一行，本机的改动输给了删除，这一行却要因为里面有东西留下：别人删之前改过的，哪些要带上
 *
 * @param request - 见 {@link FieldMergeRequest}
 * @returns 本机也改过的字段，后改的赢
 */
export async function lastEditsOver(request: FieldMergeRequest): Promise<Row> {
  const { lastEdits } = request.entry;
  return lastEdits ? { ...(await mergeLastEdits(request, lastEdits)).entry?.change.patch } : {};
}

/** 这一条真的改过这个字段：补记的不算，整行交回来、值没有变的也不算 */
const isEditOf = (change: RemoteChange, field: string): boolean => {
  const { type, patch, inversePatch } = change as { type: string; patch: Row | null; inversePatch: Row | null };
  const isKnown = Object.hasOwn(patch ?? {}, field) && Object.hasOwn(inversePatch ?? {}, field);
  return type === 'UPDATE' && isKnown && !isRestated(change) && !isSame(patch![field], inversePatch![field]);
};

/** 两边都只是改：一个字段一个字段地定 */
async function mergeTouched(request: FieldMergeRequest, remoteWins: Contest): Promise<MergedRow> {
  const { entry, pending, contenders, foreign } = request;
  const { touched, before } = stateOf(contenders);
  const patch = (entry.change.patch ?? {}) as Row;
  const both = Object.keys(patch).filter(field => {
    const own = touched.get(field);
    if (!own) return false;
    // 本机补记的，别人写成什么都听别人的，写的就是原来的值也一样
    return isRestated(own) || !isSame(patch[field], before[field]) || foreign.some(change => isEditOf(change, field));
  });
  const lost = new Set<string>();
  for (const field of both) {
    if (await remoteWins(touched.get(field)!, setterOf(foreign, field) ?? entry.remote)) lost.add(field);
  }
  const kept = new Set([...touched.keys()].filter(field => !lost.has(field)));
  return {
    entry: asWrite(entry, omit(patch, kept)),
    ...rebase(pending, patch, lost),
    conflict: both.some(field => !BOOKKEEPING.has(field) && !isRestated(touched.get(field)!)),
    ownWins: !(await remoteWins(latestOf(contenders), latestForeign(request)))
  };
}

/** 别人删了，本机还有。本机后改的留下；别人删之前改过的也并进来，不会再交来第二次 */
async function mergeDeletion(request: FieldMergeRequest, remoteWins: Contest): Promise<MergedRow> {
  const { entry, pending, contenders } = request;
  if (await remoteWins(latestOf(contenders), entry.remote)) return takeRemote(entry, pending);
  if (!entry.lastEdits || stateOf(pending).created) return leaveAlone();
  const merged = await mergeLastEdits(request, entry.lastEdits);
  // 本机的一个字段都没留下：没有什么要为它留着这一行
  if (merged.superseded.length === pending.length) return takeRemote(entry, pending);
  return { ...merged, conflict: true, ownWins: true };
}

/** 本机删过或新建过，别人没删：整行归不归别人。比的是两边最后改的那一条 */
async function remoteWinsRow(request: FieldMergeRequest, removed: boolean, remoteWins: Contest): Promise<boolean> {
  const { contenders, foreign } = request;
  const deletedAt = foreign.findLastIndex(({ type }) => type === 'DELETE');
  const edits = foreign.slice(deletedAt + 1);
  // 别人也删过，之后只为了留住里面的新东西又补记了新建：删除两边早就一致，现在听补记的
  if (removed && deletedAt >= 0 && edits.length > 0 && edits.every(isRestated)) return true;
  return remoteWins(latestOf(contenders), latestForeign({ ...request, foreign: edits }));
}
