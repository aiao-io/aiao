/**
 * @packageDocumentation
 * 别人的变更落库时，不盖掉本机在它之后的改动。
 *
 * @remarks
 * 拉取跳过自己推的变更：它们的值本机早就有。可别人更早的变更这时才拉到，照样写进来就盖住了本机后推的值——
 * 远端日志放完是本机的值，本机却停在别人的旧值上，而且水位已经越过去，再拉也不会改回来。
 *
 * 所以落库之前，把本机后来也改过的字段从别人更早的变更里去掉；去完是空的就不写。算「本机后来的」有两种：
 *
 * - 推上去的，远端 id 比别人那条大；
 * - 祖先分支上还没推的：从当前分支推送会带上它们，推完就排在远端日志的末尾。
 *   当前分支上还没推的不在这里，它们照旧走冲突裁决。
 *
 * 去掉而不是把本机的值再写一遍：库里可能已经比它新（之后又改过、父行删掉时外键被置空），再写一遍会把旧值写回来；
 * 工作树条目记的也就是实际写的那几个字段。只有不得不整行写时才带上它：本地没有这一行；重建的行带着不同的只读字段，
 * 按修改写不进去；或者裁决判远端赢、要把没推的改动还原掉。
 *
 * 冲突裁决看到的仍是别人那条变更本身。
 */
import {
  AiaoRxBranch,
  compactChanges,
  getAiaoRxChangeKey,
  getEntityMetadata,
  PropertyType,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type EntityPropertyMetadata,
  type EntityType,
  type IAiaoRxChange,
  type IRepository,
  type RemoteChange,
  type SwitchVersionChange
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { localIdCandidates, storedEntityIds } from './entity-id-candidates.js';
import { cancelsOut } from './pending-merge.js';
import {
  createConflictActionEntries,
  createEmptyActions,
  type ActionType,
  type ConflictActionEntry
} from './pull-conflict-utils.js';
import { selectForeignChanges } from './pull-round.js';
import type { SyncManager } from './SyncManager.js';

/**
 * 每条分支上，本机的变更到哪个本地 id 为止已经在当前分支的数据里
 *
 * @remarks
 * 当前分支上的全在；祖先分支上的只到分叉点。分出来之后在祖先分支上改的不在当前分支的数据里，
 * 拿来挡，当前分支就收不到别人的值。
 */
export type OwnChangeReach = ReadonlyMap<string, number>;

/**
 * 算出 {@link OwnChangeReach}
 *
 * @param sm - 同步管理器
 * @param branchIds - 当前分支及其全部祖先，见 `getAncestorBranchIds`
 * @returns 每条分支的截止本地 id
 *
 * @remarks
 * 分叉点总是父分支自己的一条变更；没有分叉点，是停在父分支自己的分叉点上：父分支的变更一条都不算，
 * 再往上那条的截止点由父分支的分叉点给出，不受影响。
 */
export async function ownChangeReach(sm: SyncManager, branchIds: readonly string[]): Promise<OwnChangeReach> {
  const [current, ...ancestors] = branchIds;
  const reach = new Map([[current, Infinity]]);
  if (ancestors.length === 0) return reach;
  const { adapter } = await sm.getLocalRepositories();
  const branches = await adapter.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...branchIds] }] }
  });
  const forkPoints = new Map(branches.map(branch => [branch.id, branch.fromChangeId ?? 0]));
  for (const [index, ancestor] of ancestors.entries()) reach.set(ancestor, forkPoints.get(branchIds[index]) ?? 0);
  return reach;
}

/** 一行的身份；远端的行 id 一律是字符串，本地变更表里整数主键是数字，这里当成同一行 */
const rowKey = ({ namespace, entity, entityId }: Pick<IAiaoRxChange, 'namespace' | 'entity' | 'entityId'>): string =>
  `${namespace}:${entity}:${String(entityId)}`;

const entityIdsOf = (rows: readonly Pick<RemoteChange, 'entityId'>[]): AiaoRxEntityId[] =>
  rows.map(({ entityId }) => entityId);

/** {@link OwnChangeLookup} 的入参 */
export interface OwnChangeLookupOptions {
  /** 本地变更表，不在事务里 */
  readonly changeRepo: IRepository<typeof AiaoRxChange>;
  /** 本客户端 id */
  readonly clientId: string | undefined;
  /** 当前分支及其全部祖先 */
  readonly branchIds: readonly string[];
  /** 读这个仓库在某个远端 id 之后的下一页，按 id 递增；**不带**行级过滤条件 */
  readonly readAfter: (sinceId: number) => Promise<RemoteChange[]>;
}

/**
 * 在远端日志里找本机推过、而这一页里没有的变更；一个仓库一次拉取用一个
 *
 * @remarks
 * 一页里没有的有两种：落在后面几页的；按条件同步时不满足条件、远端按条件交不出来的。所以读的时候不带条件。
 *
 * 本地回执只用来找，不直接当真：换绑远端之后，变更行上还留着旧库的 id；被远端取代的变更，记的是取代它的那条的 id。
 * 所以按回执去远端读出来，确实是本机推的才算。读过的区间记下来，同一次拉取的后面几页不再重读。
 */
export class OwnChangeLookup {
  readonly #options: OwnChangeLookupOptions;
  /** 读过的区间里本机推的变更 */
  readonly #own = new Map<number, RemoteChange>();
  /** 读过的区间：`(after, through]` */
  readonly #read: { readonly after: number; readonly through: number }[] = [];

  constructor(options: OwnChangeLookupOptions) {
    this.#options = options;
  }

  /**
   * 本机对这一页里别人改过的行推过、而这一页里没有的变更
   *
   * @param page - 同一个仓库的一页远端变更
   * @returns 远端日志里的那几条；没有这样的回执时为空，也不请求远端
   */
  async missingFrom(page: readonly RemoteChange[]): Promise<RemoteChange[]> {
    const { changeRepo, clientId, branchIds } = this.#options;
    const foreign = await selectForeignChanges(changeRepo, [...page], clientId);
    if (foreign.length === 0) return [];
    const receipts = await changeRepo.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'namespace', operator: '=', value: foreign[0].namespace },
          { field: 'entity', operator: '=', value: foreign[0].entity },
          { field: 'branchId', operator: 'in', value: [...branchIds] },
          { field: 'remoteId', operator: '>', value: foreign.reduce((min, { id }) => Math.min(min, id), Infinity) },
          { field: 'entityId', operator: 'in', value: storedEntityIds(entityIdsOf(foreign)) }
        ]
      }
    });
    const inPage = new Set(page.map(({ id }) => id));
    const missing = new Set(receipts.flatMap(({ remoteId }) => (remoteId == null ? [] : [remoteId])));
    const wanted = [...missing].filter(id => !inPage.has(id)).sort((a, b) => a - b);
    for (const id of wanted) await this.#readThrough(id, wanted[wanted.length - 1]);
    return wanted.flatMap(id => this.#own.get(id) ?? []);
  }

  /** 这个 id 所在的区间还没读过就读一页 */
  async #readThrough(id: number, lastWanted: number): Promise<void> {
    if (this.#read.some(({ after, through }) => id > after && id <= through)) return;
    const { changeRepo, clientId, readAfter } = this.#options;
    const page = await readAfter(id - 1);
    const foreign = await selectForeignChanges(changeRepo, page, clientId);
    for (const change of ownAmong(page, foreign)) this.#own.set(change.id, change);
    // 日志到头了：只记到这次要找的最后一个，之后新推的还要读
    this.#read.push({ after: id - 1, through: page.at(-1)?.id ?? lastWanted });
  }
}

/**
 * 一批变更里除去别人的，剩下本机推的
 *
 * @param changes - 一批远端变更
 * @param foreign - 其中别人的，见 `selectForeignChanges`
 * @returns 本机推的，顺序与 `changes` 一致
 */
export function ownAmong(changes: readonly RemoteChange[], foreign: readonly RemoteChange[]): RemoteChange[] {
  const foreignIds = new Set(foreign.map(change => change.id));
  return changes.filter(change => !foreignIds.has(change.id));
}

/**
 * 本机推的这条变更在不在当前分支的数据里
 *
 * @param change - 本机推的变更
 * @param reach - 见 {@link OwnChangeReach}
 * @returns 没有 `localId` 的对不上分叉点，只有当前分支上推的算在
 */
export const isWithinReach = (change: RemoteChange, reach: OwnChangeReach): boolean =>
  (change.localId ?? Infinity) <= (reach.get(change.branchId ?? '') ?? 0);

/** 本机后来的一次改动 */
interface LaterChange {
  /** 在远端日志里的位置；还没推的排在最后 */
  readonly position: number;
  readonly type: ActionType;
  readonly patch: IAiaoRxChange['patch'];
}

/**
 * 推送真的会带上的那些
 *
 * @param pending - 还没推的变更，按本地 id 递增
 *
 * @remarks
 * 推送按分支各自压缩（见 push-repository.ts 的 `compactPushEntriesByBranch`），没推过的新建又删掉就整个抵消，
 * 远端永远收不到。拿它们当「后来的」去挡，别人用同一个 id 建的行就再也落不下来。抵消之后同一个 id 又有改动的，从那之后算起。
 */
function pushable(pending: readonly AiaoRxChange[]): AiaoRxChange[] {
  const byRow = Map.groupBy(pending, change => `${change.branchId}:${getAiaoRxChangeKey(change)}`);
  return [...byRow.values()].flatMap(changes => {
    let kept: AiaoRxChange[] = [];
    for (const change of changes) {
      kept.push(change);
      if (change.type === 'DELETE' && cancelsOut(kept)) kept = [];
    }
    return kept;
  });
}

/** 祖先分支上、已经在当前分支数据里、还没推的变更，按本地 id 递增 */
async function findAncestorPending(
  changeRepo: IRepository<typeof AiaoRxChange>,
  changes: readonly RemoteChange[],
  reach: OwnChangeReach,
  lastPushedChangeId: number | null
): Promise<AiaoRxChange[]> {
  const ancestors = [...reach].filter(([, through]) => through > 0 && through < Infinity);
  if (ancestors.length === 0 || changes.length === 0) return [];
  // 与推送挑「还没推的」同一个口径，见 push-repository.ts 的 queryUnpushedChanges
  const pending = await changeRepo.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: changes[0].namespace },
        { field: 'entity', operator: '=', value: changes[0].entity },
        { field: 'branchId', operator: 'in', value: ancestors.map(([branchId]) => branchId) },
        { field: 'remoteId', operator: '=', value: null },
        { field: 'rejectedAt', operator: '=', value: null },
        { field: 'revertChangeId', operator: '=', value: null },
        { field: 'id', operator: '>', value: lastPushedChangeId ?? 0 },
        { field: 'entityId', operator: 'in', value: storedEntityIds(entityIdsOf(changes)) }
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
  // 先抵消再按分叉点截：分出来之后才删的，推送时一样和分出来之前的新建抵消
  return pushable(pending)
    .filter(({ id, branchId }) => id <= (reach.get(branchId ?? '') ?? 0))
    .sort((left, right) => left.id - right.id);
}

type Patch = Record<string, unknown> | null | undefined;

const omit = (patch: Patch, fields: ReadonlySet<string>): Record<string, unknown> | null =>
  patch ? Object.fromEntries(Object.entries(patch).filter(([field]) => !fields.has(field))) : null;

/** 去掉本机后来也改过的字段；逆补丁一起去，工作树条目放弃时才不会把它们退回别人改之前的值 */
const withoutLater = (change: RemoteChange, later: readonly LaterChange[]): RemoteChange => {
  if (change.type === 'DELETE' || later.length === 0) return change;
  const fields = new Set(later.flatMap(({ patch }) => Object.keys(patch ?? {})));
  return {
    ...change,
    patch: omit(change.patch, fields),
    inversePatch: omit(change.inversePatch, fields)
  } as RemoteChange;
};

/** 写成修改：旧值也只留写到的字段。删掉又重建的压成一条，逆补丁是删除之前的整行，本机后来改过的字段还在里面 */
const asUpdate = ({ patch, inversePatch }: SwitchVersionChange): SwitchVersionChange => {
  const written = Object.entries(inversePatch ?? {}).filter(([field]) => Object.hasOwn(patch ?? {}, field));
  return { patch, inversePatch: inversePatch && (Object.fromEntries(written) as typeof inversePatch) };
};

/** 带上本机后来的完整值；删除之后的修改在远端也不起作用，不带 */
const withLater = (change: RemoteChange, later: readonly LaterChange[]): RemoteChange =>
  change.type === 'DELETE' || later.length === 0 ?
    change
  : { ...change, patch: Object.assign({}, change.patch, ...later.map(({ patch }) => patch)) };

/** {@link entriesOverOwn} 的入参 */
export interface OwnLaterRequest {
  /** 事务里的本地变更表 */
  readonly changeRepo: IRepository<typeof AiaoRxChange>;
  /** 这个仓库的实体 */
  readonly EntityType: EntityType;
  /** 事务里这个实体的本地仓库；用到才取 */
  readonly rows: () => Pick<IRepository<EntityType>, 'find'>;
  /** 同一个仓库里要落库的变更 */
  readonly changes: readonly RemoteChange[];
  /** 其中给冲突裁决看的 */
  readonly foreign: readonly RemoteChange[];
  /** 本机推的变更 */
  readonly own: readonly RemoteChange[];
  /** 见 {@link OwnChangeReach} */
  readonly reach: OwnChangeReach;
  /** 当前分支这个仓库推到了哪个本地 id */
  readonly lastPushedChangeId: number | null;
}

/** 一行要写的改动；`foreign` 为假是只有本机自己推的 */
export type OwnLaterEntry = ConflictActionEntry & { readonly foreign: boolean };

const compact = (changes: readonly RemoteChange[]): ConflictActionEntry[] =>
  createConflictActionEntries([...changes], compactChanges([...changes], createEmptyActions()));

/** 删掉过的行，删除之外的那几条，按变更键：压成一条之后只剩删除，看不出删之前改过什么 */
function editsOfRemoved(changes: readonly RemoteChange[]): ReadonlyMap<string, readonly RemoteChange[]> {
  const removed = new Set(changes.filter(({ type }) => type === 'DELETE').map(change => getAiaoRxChangeKey(change)));
  const isEdit = (change: RemoteChange): boolean => change.type !== 'DELETE' && removed.has(getAiaoRxChangeKey(change));
  return Map.groupBy(removed.size > 0 ? changes.filter(isEdit) : [], change => getAiaoRxChangeKey(change));
}

/** 一行先后几条改动合成一条；没有改过什么的为 `undefined` */
function folded(changes: readonly RemoteChange[]): SwitchVersionChange | undefined {
  const patch: Record<string, unknown> = Object.assign({}, ...changes.map(change => change.patch));
  if (Object.keys(patch).length === 0) return undefined;
  const inversePatch: Record<string, unknown> = Object.assign(
    {},
    ...changes.map(change => change.inversePatch).reverse()
  );
  return { patch, inversePatch } as SwitchVersionChange;
}

/** 簿记字段不拿来比：它们记的是谁在什么时候写，重建之后、远端自己填过之后总不一样 */
export const BOOKKEEPING: ReadonlySet<string> = new Set(['id', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy']);

/** 远端的 decimal 常写成文本；空文本和不是数字的原样留着 */
const readNumber = (value: unknown): unknown => {
  if (typeof value !== 'string' || value.trim() === '') return value;
  const number = Number(value);
  return Number.isNaN(number) ? value : number;
};

/** SQLite 没有布尔，存的是 0 / 1；别的数字不是布尔 */
const readBoolean = (value: unknown): unknown => {
  if (value === 1) return true;
  return value === 0 ? false : value;
};

const readTime = (value: unknown): unknown => {
  const time = new Date(value as string).getTime();
  return Number.isNaN(time) ? value : time;
};

/**
 * 远端可能把 json 列写成一段文本；不是 json 的文本原样留着
 *
 * @remarks
 * 读到不能再读为止：SQLite 里存着文本 `"5"` 的列，本地读出来已经是数字 5。
 * 读成数字就写不回原样的，也原样留着：`1.10` 与 `1.1`、超出精度的两个长编号，读成数字就分不出了。
 */
const readJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'number' && String(parsed) !== value ? value : readJson(parsed);
  } catch {
    return value;
  }
};

/** 整数超出安全范围时一边是 `bigint`、一边是文本 */
const readInteger = (value: unknown): unknown =>
  typeof value === 'number' || typeof value === 'bigint' ? String(value) : value;

/** 列的类型；外键没有自己的类型，是 `undefined` */
type ColumnType = EntityPropertyMetadata['type'] | undefined;

/** 按列的类型换算成拿来比的样子；认不出的写法原样留着，比出来就是不同 */
const comparable = (type: ColumnType, value: unknown): unknown => {
  if (value == null) return null;
  switch (type) {
    // 外键记的是对方的 id：整数主键本地是数字，远端可能是文本
    case undefined:
    case PropertyType.bigint:
      return readInteger(value);
    case PropertyType.number:
    case PropertyType.integer:
      return readNumber(value);
    case PropertyType.boolean:
      return readBoolean(value);
    case PropertyType.date:
      return readTime(value);
    case PropertyType.json:
    case PropertyType.keyValue:
    case PropertyType.stringArray:
    case PropertyType.numberArray:
      return readJson(value);
    default:
      return value;
  }
};

const isContainer = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !ArrayBuffer.isView(value);

/** 换算之后比。json 里面不再按类型换算：布尔与数字是两个值；日期一边可能已经是 `Date` */
const isSameContent = (left: unknown, right: unknown): boolean => {
  if (left == null || right == null) return left == null && right == null;
  if (left instanceof Date || right instanceof Date) return readTime(left) === readTime(right);
  if (!isContainer(left) || !isContainer(right)) return isEqual(left, right);
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const fields = Object.keys(left);
  return (
    fields.length === Object.keys(right).length &&
    fields.every(
      field => Object.hasOwn(right, field) && isSameContent(Reflect.get(left, field), Reflect.get(right, field))
    )
  );
};

/**
 * 同一列的两个值是不是同一个
 *
 * @param type - 列的类型；外键没有自己的类型，传 `undefined`
 *
 * @remarks
 * 本地读出来的、远端交回来的写法常常不同：日期、数字、bigint 可能是文本，布尔可能是 0 / 1，json 类的列可能是一段文本。
 * 两边都先按列的类型换算，哪边是本地、哪边是远端都一样，两份都是远端的也能比。不看类型就换算不行：
 * 普通文本列里 `7` 与 `7.0` 是两个值。
 */
export const isSameValue = (type: ColumnType, left: unknown, right: unknown): boolean =>
  isSameContent(comparable(type, left), comparable(type, right));

/** 本地有的那几行，按行编号；一行都不问时不读库 */
async function localRows(
  { rows }: Pick<OwnLaterRequest, 'rows'>,
  ids: readonly AiaoRxEntityId[]
): Promise<ReadonlyMap<string, object>> {
  if (ids.length === 0) return new Map();
  const value = ids.flatMap(localIdCandidates);
  const found = await rows().find({ where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value }] } });
  return new Map(found.map(row => [String(Reflect.get(row, 'id')), row]));
}

/**
 * 别处建了又删、压缩时整个抵消的行里，本地还有的，按行编号
 *
 * @remarks
 * 抵消的前提是本地从来没有过它。本机要是也推过同一个编号的新建（多对多的关联行，编号是算出来的），
 * 或者之前就有这一行，删除还是要落，不然远端没有了、本机一直留着。
 */
async function outlivedRows(
  request: Pick<OwnLaterRequest, 'rows'>,
  changes: readonly RemoteChange[]
): Promise<ReadonlySet<string>> {
  const compacted = new Set(compact(changes).map(({ key }) => key));
  const cancelled = changes.filter(change => !compacted.has(getAiaoRxChangeKey(change)));
  return new Set((await localRows(request, [...new Set(entityIdsOf(cancelled))])).keys());
}

/** 这些新建里，哪些写成对本地那一行的修改也不丢东西：本地已经有这一行，只读字段也都一样 */
async function writableAsUpdate(
  { EntityType, rows }: Pick<OwnLaterRequest, 'EntityType' | 'rows'>,
  inserts: readonly ConflictActionEntry[]
): Promise<ReadonlySet<string>> {
  const local = await localRows({ rows }, entityIdsOf(inserts));
  const readonlyFields = [...getEntityMetadata(EntityType).propertyMap].filter(
    ([field, property]) => property.readonly === true && !BOOKKEEPING.has(field)
  );
  const fits = ({ entityId, change: { patch } }: ConflictActionEntry): boolean => {
    const row = local.get(String(entityId));
    if (!row) return false;
    const written = readonlyFields.filter(([field]) => Object.hasOwn(patch ?? {}, field));
    return written.every(([field, { type }]) => isSameValue(type, Reflect.get(row, field), Reflect.get(patch!, field)));
  };
  return new Set(inserts.filter(fits).map(({ key }) => key));
}

/**
 * 把一批变更压成每行一条改动：不写本机后来也改过的字段，给冲突裁决看的是别人那条本身
 *
 * @param request - 见 {@link OwnLaterRequest}
 * @returns 每行一条；本机后来删掉或重建过的行，更早的变更不落，也不在结果里。
 * 没有要写的也在结果里（见 `writesNothing`）：本机还有没推的改动时，照样要裁决
 */
export async function entriesOverOwn(request: OwnLaterRequest): Promise<OwnLaterEntry[]> {
  const { changeRepo, changes, foreign, own, reach, lastPushedChangeId } = request;
  const byRow = new Map<string, LaterChange[]>();
  const add = (change: IAiaoRxChange, position: number): void => {
    const later = byRow.get(rowKey(change)) ?? [];
    byRow.set(rowKey(change), [...later, { position, type: change.type, patch: change.patch }]);
  };
  const pushed = own.filter(change => isWithinReach(change, reach)).sort((a, b) => a.id - b.id);
  for (const change of pushed) add(change, change.id);
  for (const change of await findAncestorPending(changeRepo, changes, reach, lastPushedChangeId)) add(change, Infinity);

  const laterThan = (change: RemoteChange): LaterChange[] =>
    (byRow.get(rowKey(change)) ?? []).filter(({ position }) => position > change.id);
  const isLast = (change: RemoteChange): boolean => laterThan(change).every(({ type }) => type === 'UPDATE');
  const outlived = await outlivedRows(request, changes.filter(isLast));
  const stands = (change: RemoteChange): boolean =>
    isLast(change) && (change.type === 'DELETE' || !outlived.has(String(change.entityId)));

  const standing = changes.filter(stands);
  const seen = new Map(compact(foreign.filter(stands)).map(({ key, remote }) => [key, remote]));
  const reduced = new Map(
    compact(standing.map(change => withoutLater(change, laterThan(change)))).map(e => [e.key, e])
  );
  const touched = new Set(standing.filter(change => laterThan(change).length > 0).map(getAiaoRxChangeKey));

  const edits = editsOfRemoved(foreign);
  const lastEditsOf = (key: string): SwitchVersionChange | undefined =>
    folded((edits.get(key) ?? []).filter(isLast).map(change => withoutLater(change, laterThan(change))));

  const complete = compact(standing.map(change => withLater(change, laterThan(change))));
  const existing = await writableAsUpdate(
    request,
    complete.filter(({ key, type }) => type === 'INSERT' && touched.has(key))
  );
  return complete.map(entry => {
    const { key, type, change } = entry;
    const shown = { ...entry, remote: seen.get(key) ?? entry.remote, foreign: seen.has(key) };
    if (type === 'DELETE') return { ...shown, lastEdits: lastEditsOf(key) };
    const isUpdate = type === 'UPDATE' || existing.has(key);
    if (!touched.has(key) || !isUpdate) return shown;
    return { ...shown, type: 'UPDATE', change: asUpdate(reduced.get(key)!.change), whenRemoteWins: asUpdate(change) };
  });
}
