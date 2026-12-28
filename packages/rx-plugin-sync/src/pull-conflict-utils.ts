import {
  AiaoRxChange,
  type AiaoRxChangeRuleGroup,
  type AiaoRxEntityId,
  AiaoRxError,
  type AiaoRxEvent,
  type Conflict,
  ConflictDetectedEvent,
  ConflictPendingEvent,
  type ConflictResolver,
  getAiaoRxChangeKey,
  type IRepository,
  type RemoteChange,
  type RepositoryIdentifier,
  type SwitchVersionActions,
  type SwitchVersionChange
} from '@aiao/rx';
import { isBelow, layersOf, type OwnChangeReach } from './pending-branches.js';
import {
  asContender,
  isSettledDelete,
  keepLocal,
  mergeRow,
  type PendingRewrite,
  type RowMerge,
  settledByRemote,
  takeRemote
} from './pending-merge.js';
import { beyondPushedRules, type PushedUpTo } from './push-watermark.js';

export type ActionType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface ConflictActionEntry {
  key: string;
  entityId: AiaoRxEntityId;
  type: ActionType;
  change: SwitchVersionChange;
  remote: RemoteChange;
  /**
   * 判远端赢时，本机没推的值作废，那些字段要还原成的值；没有时照写 `change`
   *
   * @remarks
   * 本机后来推过的字段不在 `change` 里，因为库里本来就是那个值；没推的改动盖在上面之后就不是了。
   */
  readonly whenRemoteWins?: SwitchVersionChange;
  /** 别人删掉的行：删之前别人改过什么，合成一条。本机后来推过的字段不在里面；没有改过的不给 */
  readonly lastEdits?: SwitchVersionChange;
}

/** 别人改的字段本机后来全改过：没有要写的 */
export const writesNothing = ({ type, change }: ConflictActionEntry): boolean =>
  type === 'UPDATE' && Object.keys(change.patch ?? {}).length === 0;

/** 判远端赢时要写的：只还原别人改的、和作废的那几条改过的字段，其余的库里本来就对 */
const remoteWins = (entry: ConflictActionEntry, superseded: readonly AiaoRxChange[]): ConflictActionEntry => {
  const { whenRemoteWins, remote } = entry;
  if (!whenRemoteWins) return entry;
  const patches = [remote.patch, ...superseded.map(({ patch }) => patch)];
  const fields = new Set(patches.flatMap(patch => Object.keys(patch ?? {})));
  const patch = Object.fromEntries(Object.entries(whenRemoteWins.patch ?? {}).filter(([field]) => fields.has(field)));
  return { ...entry, change: { ...whenRemoteWins, patch } };
};

export function createEmptyActions(): SwitchVersionActions {
  return {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map()
  };
}

export function countActions(actions: SwitchVersionActions): number {
  return actions.inserts.size + actions.updates.size + actions.deletes.size;
}

/** 把一个仓库的改动并进整批：键带命名空间与实体名，不同仓库不会撞上 */
export function appendActions(target: SwitchVersionActions, source: SwitchVersionActions): void {
  source.deletes.forEach((change, key) => target.deletes.set(key, change));
  source.updates.forEach((change, key) => target.updates.set(key, change));
  source.inserts.forEach((change, key) => target.inserts.set(key, change));
}

export function setAction(actions: SwitchVersionActions, entry: ConflictActionEntry): void {
  if (entry.type === 'INSERT') {
    actions.inserts.set(entry.key, entry.change);
    return;
  }

  if (entry.type === 'UPDATE') {
    actions.updates.set(entry.key, entry.change);
    return;
  }

  actions.deletes.set(entry.key, entry.change);
}

export function createConflictActionEntries(
  otherChanges: RemoteChange[],
  actions: SwitchVersionActions
): ConflictActionEntry[] {
  const latestRemoteByKey = new Map<string, RemoteChange>();

  for (const remoteChange of otherChanges) {
    const key = getAiaoRxChangeKey(remoteChange);
    const existing = latestRemoteByKey.get(key);
    if (!existing || remoteChange.id > existing.id) {
      latestRemoteByKey.set(key, remoteChange);
    }
  }

  const entries: ConflictActionEntry[] = [];

  const collect = (map: Map<string, SwitchVersionChange>, type: ActionType) => {
    for (const [key, change] of map) {
      const latestRemote = latestRemoteByKey.get(key);
      if (!latestRemote) {
        continue;
      }

      entries.push({
        key,
        entityId: latestRemote.entityId,
        type,
        change,
        remote: {
          ...latestRemote,
          type,
          patch: change.patch ?? null,
          inversePatch: change.inversePatch ?? null
        }
      });
    }
  };

  collect(actions.inserts, 'INSERT');
  collect(actions.updates, 'UPDATE');
  collect(actions.deletes, 'DELETE');

  return entries;
}

/**
 * 几条分支上，一个实体还没推的变更
 *
 * @param pushedUpTo - 这几条分支各推到了哪个本地 id
 * @param narrowed - 再加上的条件
 * @param limit - 最多要几条；不给就全要
 * @returns 按本地 id 递增
 */
export async function findPendingChanges(
  changeRepo: IRepository<typeof AiaoRxChange>,
  { namespace, entity }: RepositoryIdentifier,
  pushedUpTo: PushedUpTo,
  narrowed: AiaoRxChangeRuleGroup['rules'] = [],
  limit?: number
): Promise<AiaoRxChange[]> {
  const rules: AiaoRxChangeRuleGroup['rules'] = [
    { field: 'namespace', operator: '=', value: namespace },
    { field: 'entity', operator: '=', value: entity },
    { field: 'branchId', operator: 'in', value: [...pushedUpTo.keys()] },
    { field: 'remoteId', operator: '=', value: null },
    // 被拒变更（rejectedAt 非空）的 remoteId 也一直是 null，但它永远不会再被推送，
    // 必须和 remoteId = null 一起排除，否则会被当成待推的本地变更，和远端变更
    // 撞上同一个 entityId 时误判出一次本不存在的冲突
    { field: 'rejectedAt', operator: '=', value: null },
    { field: 'revertChangeId', operator: '=', value: null },
    ...narrowed,
    ...beyondPushedRules(pushedUpTo)
  ];
  return (await changeRepo.find({
    where: {
      combinator: 'and',
      rules
    },
    orderBy: [{ field: 'id', sort: 'asc' }],
    ...(limit === undefined ? {} : { limit })
  })) as AiaoRxChange[];
}

export async function markLocalChangesSuperseded(
  changeRepo: IRepository<typeof AiaoRxChange>,
  localChanges: AiaoRxChange[],
  remoteId: number
): Promise<void> {
  const now = new Date();
  // 作废就是撤销，而且不能重做：值已经还原。不打这个标记，切分支、合并会把它再放一遍
  for (const localChange of localChanges) {
    await changeRepo.update(localChange, {
      remoteId,
      revertChangeId: localChange.id,
      revertChangedAt: now,
      redoInvalidatedAt: now,
      updatedAt: now
    });
  }
}

export interface ResolveConflictsContext {
  changeRepo: IRepository<typeof AiaoRxChange>;
  conflictResolver: ConflictResolver;
  dispatchEvent: (event: AiaoRxEvent) => void;
  repoLabel: string;
  deferLocalChangeSupersession?: boolean;
  /**
   * 当前客户端 id，用于给冲突的本地侧打戳。
   *
   * @remarks
   * `AiaoRxChange` 表没有 clientId 列，直接把本地行交给解决器时 `conflict.local.clientId`
   * 恒为 `undefined`，LWW 的 tie-breaker 永不触发、永远退回 KEEP_LOCAL —— 两个副本各自
   * 保留自己，永久分叉。本地未同步的 change 按定义就是本客户端产生的，
   * 在这里打戳与加列等价，且不需要持久化格式变更。
   */
  localClientId?: string;
  /**
   * 逐个字段合并时给出：这一批里别人的改动。不给就整行交给 `conflictResolver`
   */
  readonly foreignChanges?: readonly RemoteChange[];
  /** 删父行时数据库会置空的外键属性，见 `pending-merge.ts` 的 `asContender`；不给就当作没有 */
  readonly clearable?: ReadonlySet<string>;
  /** 按分区拉取的表，见 {@link isSettledDelete} */
  readonly isPartitioned?: boolean;
  /** 见 {@link OwnChangeReach}；没推的改动都在当前分支上时可以不给 */
  readonly reach?: OwnChangeReach;
  /**
   * 合起来的行写不写得进本地、推上去远端收不收，不行的退一步；不给就不看
   *
   * @param merges - 两边都改过的行，按变更键
   * @param plain - 只有远端改过的
   */
  readonly fit?: (
    merges: ReadonlyMap<string, RowMerge>,
    plain: SwitchVersionActions
  ) => Promise<ReadonlyMap<string, RowMerge>>;
}

export interface LocalChangeSupersession {
  localChanges: AiaoRxChange[];
  remoteId: number;
}

export interface ResolveConflictsResult {
  applyActions: SwitchVersionActions;
  conflictsResolved: number;
  localChangeSupersessions: LocalChangeSupersession[];
  /** 没推的改动里要改写的，见 `pending-merge.ts`。推迟标记时由调用方写，要在安排父行之前：那里读的是改写之后的 */
  pendingRewrites: PendingRewrite[];
}

/** 把 {@link ResolveConflictsResult.pendingRewrites} 写回本地变更表 */
export async function rewritePendingChanges(
  changeRepo: IRepository<typeof AiaoRxChange>,
  rewrites: readonly PendingRewrite[]
): Promise<void> {
  for (const { change, patch, inversePatch } of rewrites)
    await changeRepo.update(change, { patch, inversePatch, updatedAt: new Date() } as Partial<AiaoRxChange>);
}

/**
 * 给冲突的本地侧补上当前 clientId，供 LWW 的 tie-breaker 使用。
 *
 * @remarks
 * 不能就地赋值：本地行是被 Proxy 跟踪的实体，写入会把它标脏并试图持久化一个不存在的列。
 * 复制时保留原型，避免 DEFER 消费者从 `ConflictPendingEvent` 拿到的对象丢掉实体方法。
 */
const withLocalClientId = (change: AiaoRxChange, clientId: string | undefined): AiaoRxChange => {
  if (!clientId) return change;
  return Object.assign(Object.create(Object.getPrototypeOf(change) as object) as AiaoRxChange, change, { clientId });
};

/** 两边都改过、还没定的一行 */
type Contested = Pick<RowMerge, 'entry' | 'pending'>;

const conflictOf = ({ entry, pending }: Contested, localClientId: string | undefined): Conflict => ({
  entityKey: entry.key,
  local: withLocalClientId(pending[pending.length - 1], localClientId),
  remote: entry.remote
});

/** 逐个字段定 */
async function mergeByField(
  contested: readonly Contested[],
  foreignChanges: readonly RemoteChange[],
  { localClientId, clearable = new Set(), isPartitioned, reach }: ResolveConflictsContext
): Promise<RowMerge[]> {
  if (contested.length === 0) return [];
  const foreignByKey = Map.groupBy(foreignChanges, change => getAiaoRxChangeKey(change));
  const merges: RowMerge[] = [];
  for (const { entry, pending } of contested) {
    const contenders = pending.map(change => withLocalClientId(asContender(change, clearable), localClientId));
    const foreign = (foreignByKey.get(entry.key) ?? []).map(change => asContender(change, clearable));
    merges.push(await mergeRow({ entry, pending, contenders, foreign, isPartitioned, reach }));
  }
  return merges;
}

/** 整行交给裁决器定 */
async function mergeByResolver(
  contested: readonly Contested[],
  { conflictResolver, dispatchEvent, repoLabel, localClientId }: ResolveConflictsContext
): Promise<RowMerge[]> {
  if (contested.length === 0) return [];
  const conflicts = contested.map(each => conflictOf(each, localClientId));
  const resolutions =
    conflictResolver.resolveAll ?
      await conflictResolver.resolveAll(conflicts)
    : await Promise.all(conflicts.map(conflict => conflictResolver.resolve(conflict)));
  const deferred = conflicts.filter((_, index) => !['KEEP_LOCAL', 'KEEP_REMOTE'].includes(resolutions[index].type));
  if (deferred.length > 0) {
    dispatchEvent(new ConflictDetectedEvent(conflicts, 0, deferred.length));
    dispatchEvent(new ConflictPendingEvent(deferred));
    throw new AiaoRxError(
      `Unsupported conflict resolution returned during pull for ${repoLabel}. ` +
        `Only KEEP_LOCAL and KEEP_REMOTE can be applied automatically at runtime.`
    );
  }
  return contested.map(({ entry, pending }, index) => {
    const keepsRemote = resolutions[index].type === 'KEEP_REMOTE';
    return {
      entry,
      pending,
      merged: keepsRemote ? takeRemote(remoteWins(entry, pending), pending) : keepLocal(entry, pending)
    };
  });
}

/**
 * 没推的改动里，要和远端这一条比的；见 `pending-branches.ts`
 *
 * @param foreign - 这一行里别人的改动；没有时就是压缩之后的那一条
 * @returns 祖先分支上的，只和那条分支上看得到的比
 */
const concernedBy = (
  foreign: readonly RemoteChange[],
  pending: readonly AiaoRxChange[],
  reach: OwnChangeReach = new Map()
): AiaoRxChange[] =>
  pending.filter(change => foreign.some(({ branchId }) => !isBelow(reach, branchId, change.branchId ?? '')));

export async function resolveConflictsAndBuildActions(
  actionEntries: ConflictActionEntry[],
  pendingLocalChanges: Map<string, AiaoRxChange[]>,
  context: ResolveConflictsContext
): Promise<ResolveConflictsResult> {
  const applyActions = createEmptyActions();
  const localChangeSupersessions: LocalChangeSupersession[] = [];
  const supersede = ({ remote }: ConflictActionEntry, localChanges: readonly AiaoRxChange[]): void => {
    if (localChanges.length > 0)
      localChangeSupersessions.push({ localChanges: [...localChanges], remoteId: remote.id });
  };

  const contested: Contested[] = [];
  const foreignByKey = Map.groupBy(context.foreignChanges ?? [], change => getAiaoRxChangeKey(change));
  for (const entry of actionEntries) {
    const own = concernedBy(
      foreignByKey.get(entry.key) ?? [entry.remote],
      pendingLocalChanges.get(entry.key) ?? [],
      context.reach
    );
    const settled = layersOf(own).flatMap(layer => settledByRemote(entry, layer));
    supersede(entry, settled);
    const pending = own.filter(change => !settled.includes(change));
    if (pending.length === 0) {
      if (!writesNothing(entry)) setAction(applyActions, entry);
    } else if (
      entry.type === 'DELETE' &&
      pending[pending.length - 1].type === 'DELETE' &&
      layersOf(pending).length === 1
    ) {
      // 两边都删了：已经一致，不用裁决
      if (isSettledDelete(entry, pending, context.isPartitioned)) supersede(entry, pending);
    } else contested.push({ entry, pending });
  }

  const { foreignChanges, localClientId, changeRepo, dispatchEvent } = context;
  const decided =
    foreignChanges ? await mergeByField(contested, foreignChanges, context) : await mergeByResolver(contested, context);
  const merges = new Map(decided.map(merge => [merge.entry.key, merge]));
  const fitted = [...((await context.fit?.(merges, applyActions)) ?? merges).values()];

  for (const { entry, merged } of fitted) {
    if (merged.entry && !writesNothing(merged.entry)) setAction(applyActions, merged.entry);
    supersede(entry, merged.superseded);
  }
  const pendingRewrites = fitted.flatMap(({ merged }) => merged.rewrites);
  const conflicts = fitted.filter(({ merged }) => merged.conflict).map(merge => conflictOf(merge, localClientId));
  if (conflicts.length > 0) dispatchEvent(new ConflictDetectedEvent(conflicts, conflicts.length, 0));
  if (!context.deferLocalChangeSupersession) {
    for (const { localChanges, remoteId } of localChangeSupersessions)
      await markLocalChangesSuperseded(changeRepo, localChanges, remoteId);
    await rewritePendingChanges(changeRepo, pendingRewrites);
  }

  return { applyActions, conflictsResolved: conflicts.length, localChangeSupersessions, pendingRewrites };
}
