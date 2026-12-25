/**
 * @packageDocumentation
 * 别人的变更落库时，不盖掉本机在它之后的改动。
 *
 * @remarks
 * 拉取跳过自己推的变更：它们的值本机早就有。可别人更早的变更这时才拉到，照样写进来就盖住了本机后推的值——
 * 远端日志放完是本机的值，本机却停在别人的旧值上，而且水位已经越过去，再拉也不会改回来。
 *
 * 所以落库之前，把本机后来的改动叠在别人更早的变更上面。算「本机后来的」有两种：
 *
 * - 推上去的，远端 id 比别人那条大；
 * - 祖先分支上还没推的：从当前分支推送会带上它们，推完就排在远端日志的末尾。
 *   当前分支上还没推的不在这里，它们照旧走冲突裁决。
 *
 * 冲突裁决看到的仍是别人那条变更本身，叠上去的值只用来写库。
 */
import {
  AiaoRxBranch,
  compactChanges,
  getAiaoRxChangeEntityIdQueryValues,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type IAiaoRxChange,
  type IRepository,
  type RemoteChange
} from '@aiao/rx';
import { localIdCandidates } from './bucketed-scope-cleanup.js';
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
 * 拿来叠会写进当前分支没有的值，外键也可能指向当前分支没有的行。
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

const INTEGER_ID = /^-?\d+$/;

/** 这些行在本地变更表里可能存成的样子：字符串、数字与 bigint 各有各的写法 */
function storedEntityIds(changes: readonly RemoteChange[]): string[] {
  const candidates = changes.flatMap(({ entityId }): AiaoRxEntityId[] => {
    const ids = localIdCandidates(entityId);
    return typeof entityId === 'string' && INTEGER_ID.test(entityId) ? [...ids, BigInt(entityId)] : ids;
  });
  return getAiaoRxChangeEntityIdQueryValues([...new Set(candidates)]);
}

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
          { field: 'entityId', operator: 'in', value: storedEntityIds(foreign) }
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
        { field: 'entityId', operator: 'in', value: storedEntityIds(changes) }
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
  return pending.filter(({ id, branchId }) => id <= (reach.get(branchId ?? '') ?? 0));
}

/** 把后来的修改叠在一条变更上；删除之后的修改在远端也不起作用，不叠 */
const overlay = (change: RemoteChange, later: readonly LaterChange[]): RemoteChange =>
  change.type === 'DELETE' || later.length === 0 ?
    change
  : { ...change, patch: Object.assign({}, change.patch, ...later.map(({ patch }) => patch)) };

/** {@link entriesOverOwn} 的入参 */
export interface OwnOverlayRequest {
  /** 事务里的本地变更表 */
  readonly changeRepo: IRepository<typeof AiaoRxChange>;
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
export type OwnOverlayEntry = ConflictActionEntry & { readonly foreign: boolean };

/**
 * 把一批变更压成每行一条改动：写库的叠上本机后来的，给冲突裁决看的是别人那条本身
 *
 * @param request - 见 {@link OwnOverlayRequest}
 * @returns 每行一条；本机后来删掉或重建过的行，更早的变更不落，也不在结果里
 */
export async function entriesOverOwn(request: OwnOverlayRequest): Promise<OwnOverlayEntry[]> {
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
  const stands = (change: RemoteChange): boolean => laterThan(change).every(({ type }) => type === 'UPDATE');

  const written = changes.filter(stands).map(change => overlay(change, laterThan(change)));
  const shown = foreign.filter(stands);
  const seen = new Map(
    createConflictActionEntries(shown, compactChanges(shown, createEmptyActions())).map(({ key, remote }) => [
      key,
      remote
    ])
  );
  return createConflictActionEntries(written, compactChanges(written, createEmptyActions())).map(entry => ({
    ...entry,
    remote: seen.get(entry.key) ?? entry.remote,
    foreign: seen.has(entry.key)
  }));
}
