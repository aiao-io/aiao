/**
 * @packageDocumentation
 * 别人的变更落库时，不盖掉本机在它之后推上去的变更。
 *
 * @remarks
 * 拉取跳过自己推的变更：它们的值本机早就有。可别人更早的变更这时才拉到，照样写进来就盖住了本机后推的值——
 * 远端日志放完是本机的值，本机却停在别人的旧值上，而且水位已经越过去，再拉也不会改回来。
 *
 * 所以落库之前，把自己后推的叠在别人更早的变更上面，结果与按远端 id 顺序放完整条日志相同。
 */
import {
  AiaoRxBranch,
  getAiaoRxChangeEntityIdQueryValues,
  getAiaoRxChangeKey,
  type AiaoRxChange,
  type IRepository,
  type RemoteChange
} from '@aiao/rx';
import { selectForeignChanges } from './pull-round.js';
import type { SyncManager } from './SyncManager.js';

/**
 * 每条分支上，本机推的变更到哪个本地 id 为止已经在当前分支的数据里
 *
 * @remarks
 * 当前分支上推的全在；祖先分支上的只到分叉点。分出来之后在祖先分支上推的不在当前分支的数据里，
 * 拿来叠会写进当前分支没有的值，外键也可能指向当前分支没有的行。
 */
export type OwnChangeReach = ReadonlyMap<string, number>;

/**
 * 算出 {@link OwnChangeReach}
 *
 * @param sm - 同步管理器
 * @param branchIds - 当前分支及其全部祖先，见 `getAncestorBranchIds`
 * @returns 每条分支的截止本地 id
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
  let through = Infinity;
  for (const [index, ancestor] of ancestors.entries()) {
    through = Math.min(through, forkPoints.get(branchIds[index]) ?? 0);
    reach.set(ancestor, through);
  }
  return reach;
}

/** {@link findOwnAhead} 的入参 */
export interface OwnAheadRequest {
  /** 本地变更表 */
  readonly changeRepo: IRepository<typeof AiaoRxChange>;
  /** 本客户端 id */
  readonly clientId: string | undefined;
  /** 当前分支及其全部祖先 */
  readonly branchIds: readonly string[];
  /** 读这个仓库在某个远端 id 之后的下一页，按 id 递增；与拉这一页时同一个口径 */
  readonly readAfter: (sinceId: number) => Promise<RemoteChange[]>;
}

/**
 * 找出这一页之后、本机对同一批行推过的变更
 *
 * @param request - 见 {@link OwnAheadRequest}
 * @param page - 同一个仓库的一页远端变更，按 id 递增
 * @returns 远端日志里的那几条，按 id 递增；没有时为空
 *
 * @remarks
 * 本地回执只用来找，不直接当真：换绑远端之后，变更行上还留着旧库的 id；被远端取代的变更，记的是取代它的那条的 id。
 * 所以按回执去远端读出来，确实是本机推的才算。没有回执落在这一页之后时不请求远端。
 */
export async function findOwnAhead(request: OwnAheadRequest, page: readonly RemoteChange[]): Promise<RemoteChange[]> {
  const { changeRepo, clientId, branchIds, readAfter } = request;
  const foreign = await selectForeignChanges(changeRepo, [...page], clientId);
  if (foreign.length === 0) return [];
  const { namespace, entity } = foreign[0];
  const receipts = await changeRepo.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: namespace },
        { field: 'entity', operator: '=', value: entity },
        { field: 'branchId', operator: 'in', value: [...branchIds] },
        { field: 'remoteId', operator: '>', value: page[page.length - 1].id },
        {
          field: 'entityId',
          operator: 'in',
          value: getAiaoRxChangeEntityIdQueryValues([...new Set(foreign.map(change => change.entityId))])
        }
      ]
    }
  });
  const wanted = new Set(receipts.flatMap(receipt => (receipt.remoteId == null ? [] : [receipt.remoteId])));
  const found = await readChanges(readAfter, wanted);
  return ownAmong(found, await selectForeignChanges(changeRepo, found, clientId));
}

/** 从远端读出指定 id 的变更；远端没有的不在结果里 */
async function readChanges(
  readAfter: OwnAheadRequest['readAfter'],
  wanted: ReadonlySet<number>
): Promise<RemoteChange[]> {
  const found: RemoteChange[] = [];
  let left = [...wanted].sort((a, b) => a - b);
  while (left.length > 0) {
    const page = await readAfter(left[0] - 1);
    found.push(...page.filter(change => wanted.has(change.id)));
    const readTo = page.at(-1)?.id ?? Infinity;
    left = left.filter(id => id > readTo);
  }
  return found;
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

/** 本机对同一行后推的变更 */
type LaterOwnChanges = (change: RemoteChange) => RemoteChange[];

/** 按行归好自己推的变更，只留当前分支数据里已经有的 */
function laterOwnChanges(own: readonly RemoteChange[], reach: OwnChangeReach): LaterOwnChanges {
  const byRow = new Map<string, RemoteChange[]>();
  for (const change of own) {
    // 没有 localId 的对不上分叉点，只有当前分支上推的能算
    if ((change.localId ?? Infinity) > (reach.get(change.branchId ?? '') ?? 0)) continue;
    const key = getAiaoRxChangeKey(change);
    byRow.set(key, [...(byRow.get(key) ?? []), change]);
  }
  return change => (byRow.get(getAiaoRxChangeKey(change)) ?? []).filter(({ id }) => id > change.id);
}

/** 把后推的修改叠在一条变更上；删除之后的修改在远端也不起作用，不叠 */
const overlay = (change: RemoteChange, later: readonly RemoteChange[]): RemoteChange =>
  change.type === 'DELETE' || later.length === 0 ?
    change
  : { ...change, patch: Object.assign({}, change.patch, ...later.map(({ patch }) => patch)) };

/**
 * 把本机后推的修改叠在更早的变更上，一条都不少
 *
 * @param changes - 要落库的变更
 * @param own - 本机推的变更
 * @param reach - 见 {@link OwnChangeReach}
 * @returns 顺序与条数同 `changes`；要改的是副本，不动入参
 */
export function overlayOwnUpdates(
  changes: readonly RemoteChange[],
  own: readonly RemoteChange[],
  reach: OwnChangeReach
): RemoteChange[] {
  const laterThan = laterOwnChanges(own, reach);
  return changes.map(change =>
    overlay(
      change,
      laterThan(change).filter(({ type }) => type === 'UPDATE')
    )
  );
}

/**
 * 别人的变更按「本机后推的都已经放完」来落库
 *
 * @param foreign - 别人的变更
 * @param own - 本机推的变更
 * @param reach - 见 {@link OwnChangeReach}
 * @returns 要落库的变更：本机后来删掉或重建过的行，更早的变更不再落；后来修改过的，叠上本机的值
 */
export function keepOwnLater(
  foreign: readonly RemoteChange[],
  own: readonly RemoteChange[],
  reach: OwnChangeReach
): RemoteChange[] {
  const laterThan = laterOwnChanges(own, reach);
  const standing = foreign.filter(change => laterThan(change).every(({ type }) => type === 'UPDATE'));
  return overlayOwnUpdates(standing, own, reach);
}
