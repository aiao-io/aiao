/**
 * @packageDocumentation
 * QueryCache 的出站重放 —— 把离线期间攒下的本地改动按 REST 动词推回远端。
 *
 * @remarks
 * 这是 local-first 闭环的后半段。前半段是 `@aiao/rx-plugin-querycache` 的
 * `query-cache-primary.ts`：远端不可达时，写经**实体仓储**落本地，触发器随之在
 * `rx_change` 里排出一条正常的出站行。本模块负责把那批行送回去。
 *
 * **为什么不复用 `pushRepository`**：那条路的提交出口是 `remoteAdapter.mergeChanges()`，
 * 而 QueryCache 的远端契约是纯 REST（`create` / `update` / `delete` / `findByIds` /
 * `fetchMetadata`），根本没有 changelog 端点 —— `AiaoRxAdapterHttp.mergeChanges()` 直接抛
 * `HttpChangelogUnsupportedError`。能力矩阵里 `querycache` 的 `push` 保持 `false`、
 * `offlineWrite` 取 `true`，正是为了让调度侧能把这两件事分开派发
 * （见 `sync-type-utils.ts` 的 `SYNC_CAPABILITY_MATRIX`）。
 *
 * 共用的是**队列与水位线**：出站行就是触发器已经在写的 `rx_change`，水位线就是
 * `AiaoRxSync.lastPushedChangeId`（`syncType` 的联合类型里本来就有 `'querycache'`）。
 * 不同的只有提交动作。
 *
 * **为什么在 sync 插件里**（US-025 阶段 D）：正因为共用那条水位线，它是 changelog 的
 * 第二个消费者，与 push / pull 是同一类东西。按本次拆分的规则「搬走的是消费者，不是
 * 原语」，`rx_change` / `AiaoRxSync` 两张表与它们的解析函数留在核心，读它们的这三个
 * 入口随本包走。核心侧只剩 `QueryCacheOutboxProvider` 那一个接口 —— `Repository` 建
 * QueryCache 会话时要问一次「谁还占着 id」，由 {@link pendingQueryCacheWriteIds} 应答。
 *
 * **分支一律按主表集读**（US-314 B2.1）：QueryCache 同步的实体只在主表集、不进可写检出位的影子表集，
 * 它的出站行记在主检出位持有的分支名下。实例挂在可写检出位上时「当前分支」是检出位的分支，照它读出的待推集合
 * 是空的，QueryCache 的对账就会把离线新建的行当孤儿删掉。
 */

import {
  type AiaoRx,
  type AiaoRxAdapterLocalBase,
  AiaoRxChange,
  type AiaoRxChangeRuleGroup,
  AiaoRxError,
  AiaoRxSync,
  buildOfflineWriteRepositoryRules,
  compactChanges,
  type ConflictResolver,
  type EntityMetadata,
  type EntityType,
  findCurrentSyncRecord,
  getAiaoRxChangeKey,
  getCurrentBranch,
  getEntityMetadata,
  getLocalSystemRepositories,
  getOrCreateSyncRecord,
  getSyncType,
  type IRepository,
  isDurabilityLostError,
  isNetworkError,
  isRepositorySyncEnabled,
  LWWConflictResolver,
  type QueryCacheEntity,
  type QueryCacheRemoteAdapter,
  settleCommitted,
  type SwitchVersionActions,
  type SwitchVersionChange,
  SYNC_DISABLED_REASON,
  WorktreeTableSet
} from '@aiao/rx';
import type { PushInFlightSession } from '@aiao/rx-plugin-history';
import { firstValueFrom, type Observable } from 'rxjs';
import { BOOKKEEPING, isSameValue } from './own-later-changes.js';
import { maxChangeIdOf } from './push-repository.js';
import { queryCacheEntityIdentifier } from './query-cache-entity-identifier.js';

/** 压缩后每条净操作的类型 */
type OutboxKind = 'INSERT' | 'UPDATE' | 'DELETE';

/** 远端写动词，与 {@link QueryCacheRemoteAdapter} 上的可选方法名一一对应 */
type RemoteWriteVerb = 'create' | 'update' | 'delete';

/** 本模块用到的本地适配器切面：系统表仓储 + 两条不入队的裸 SQL 出口 */
interface OutboxLocalAdapter extends Pick<AiaoRxAdapterLocalBase, 'assertStorageWritable' | 'transaction'> {
  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(EntityType: T): RT;
  upsertMany<T>(entityName: string, data: T[]): Observable<void>;
  deleteByIds(entityName: string, ids: string[]): Observable<void>;
}

/**
 * 一次重放失败。
 *
 * @remarks
 * 出现在 {@link QueryCacheOutboxResult.failures} 里：一轮重放**不因单行失败而中止**，
 * 失败的行留在队列里等下一轮，成功的行照常推进水位线。
 */
export interface QueryCacheOutboxFailure {
  /** 失败的实体 id；整批性失败（例如元数据探测失败、重放之后的本地写没做成）时为 `null` */
  entityId: string | null;
  /** 失败原因，原样透传，不包装 */
  error: Error;
}

/**
 * 一轮出站重放的结果，{@link flushQueryCacheOutbox} 的返回值。
 *
 * @remarks
 * 四个净操作计数（`replayed` / `discarded` / `noop` 与 `failures.length`）互斥且穷尽：
 * 压缩之后的每一个净操作恰好落进其中一类。`originalCount - compacted` 是净操作总数。
 * `failures` 里 `entityId` 为 `null` 的不是净操作，不计入。
 */
export interface QueryCacheOutboxResult {
  /** 本轮处理的仓库 */
  repository: { namespace: string; entity: string };
  /** 读到的原始变更行数 */
  originalCount: number;
  /** 被本地压缩抵消掉的原始变更行数 */
  compacted: number;
  /** 真的发出去并成功的净操作数 */
  replayed: number;
  /** LWW 判负、本地改动被丢弃的净操作数 */
  discarded: number;
  /** 远端状态已经满足意图、一个请求都没发的净操作数 */
  noop: number;
  /**
   * 水位线推进到的 change id；本轮没有推进时为 `null`
   *
   * @remarks
   * 补发途中被别的标签页重做复活的改动在同一轮里接着补发，发完才推进。接着补发的那一步失败时，水位线停在没结算的那条之前。
   */
  watermark: number | null;
  /**
   * 冲突判定中远端胜出的实体 id —— 也就是离线期间的本地改动被丢掉的那批。
   *
   * @remarks
   * 只收解决器明确判 `KEEP_REMOTE` 的。「远端这行已经不在了」不算冲突：那种情况没有
   * 竞争写可比，本地意图是被收敛掉而不是被判负（见 `MISSING_REMOTE`）。
   */
  conflicts: string[];
  /**
   * 本轮的失败。
   *
   * @remarks
   * 重放失败时水位线只推到最早一条没结算的变更之前。`entityId` 为 `null` 的另有两种，出在重放之后的本地写上，
   * 这时 `watermark` 不为 `null`，水位线已经推进，之前的变更不要再推一次：
   *
   * - `DURABILITY_LOST`：本地写提交了，没写进持久存储；
   * - `AggregateError`：判负的行没能在本地缓存里换成远端的内容，水位线也退不回去，两个错误都在里面。
   *   本地缓存可能还是旧的；`conflicts` 里的行不会再判一遍，只在这一次交回。
   */
  failures: QueryCacheOutboxFailure[];
  /** 整轮被跳过时的原因（例如同步开关被关掉） */
  skipped?: string;
}

/** 压缩后的一条净操作，连同它的原始变更行 */
interface OutboxEntry {
  /** `${namespace}:${entity}:${entityId}`，冲突判定的键 */
  key: string;
  entityId: string;
  kind: OutboxKind;
  action: SwitchVersionChange;
  /**
   * 该实体最后一条原始变更行。
   *
   * @remarks
   * 冲突的本地侧取**最后一条**而非压缩结果：LWW 比的是 `createdAt`，而压缩结果是一个
   * 合成对象、没有时间戳。取最后一条与拉取路径的 `resolveConflictsAndBuildActions` 一致。
   */
  lastChange: AiaoRxChange;
  /** 压进本条的全部原始变更 */
  changes: readonly AiaoRxChange[];
  /**
   * 这些变更开始之前各列的值。
   *
   * @remarks
   * 不能用 `action.inversePatch`：先改后删压成的删除只带删除前一刻的值，前面改过的列在那里是本地的中间值，远端从没有过。
   */
  base: Readonly<Record<string, unknown>>;
  /**
   * 该实体**最早**一条原始变更行的 id。
   *
   * @remarks
   * 部分推进水位线时的下界依据：本条净操作没结算掉，它名下最早的那一行就一步都不能被
   * 水位线越过（越过 = 永远查不出来 = 静默丢写）。
   */
  minChangeId: number;
}

/** 一条净操作的处置方式 */
type Disposition =
  | { kind: 'replay'; verb: RemoteWriteVerb }
  | { kind: 'discard'; repair: 'restore' | 'drop' }
  | { kind: 'noop' }
  /** 要再读一次整行才判得了，却没读成 */
  | { kind: 'unread'; error: unknown }
  | { kind: 'unresolved'; resolution: string };

/**
 * 远端已经没有这一行时的处置。
 *
 * @remarks
 * `fetchMetadata` 的契约里只有存活行的 `{ id, updatedAt }`，删除**不带时间戳**，
 * 所以这一格 LWW 无从比较，只能按语义定死：
 *
 * - `INSERT`：远端没有正是预期，照常创建。
 * - `UPDATE`：远端把这行删了。收敛到「两边都没有」，而不是把它重新创建出来 ——
 *   后者会让一次已经生效的删除自己复活，且删它的人永远不会知道。
 * - `DELETE`：意图已经达成，一个请求都不必发。
 */
const MISSING_REMOTE: Readonly<Record<OutboxKind, Disposition>> = {
  INSERT: { kind: 'replay', verb: 'create' },
  UPDATE: { kind: 'discard', repair: 'drop' },
  DELETE: { kind: 'noop' }
};

/**
 * 远端有这一行、且 LWW 判本地胜出时该用的动词。
 *
 * @remarks
 * `INSERT` 落在 `update` 上不是笔误：远端已经有同 id 的行了，再发一次 `create` 只会撞
 * 唯一键。用 `update` 把远端收敛到本地这份状态，才是「本地胜出」的实际含义。
 */
const PRESENT_REMOTE_VERB: Readonly<Record<OutboxKind, RemoteWriteVerb>> = {
  INSERT: 'update',
  UPDATE: 'update',
  DELETE: 'delete'
};

/**
 * 重放相位。
 *
 * @remarks
 * DELETE 必须整体先于 INSERT/UPDATE，否则「删掉旧行 + 新建复用同一 id 的行」这种批次会在中途把刚建好的行删掉。
 */
const REPLAY_PHASES: readonly ReadonlySet<OutboxKind>[] = [
  new Set<OutboxKind>(['DELETE']),
  new Set<OutboxKind>(['INSERT', 'UPDATE'])
];

/**
 * 正在进行中的 flush，按 `AiaoRx` 实例 + 仓库分组。
 *
 * @remarks
 * 恢复连接往往连着来好几个信号（`navigator` 的 `online` 事件、退避探测的第一次成功、
 * 用户手动重试），每个都起一轮 flush 会让同一批变更被并发重放两次 —— 第二轮读到的还是
 * 第一轮尚未推进的水位线。用 `WeakMap` 挂在 `AiaoRx` 实例上，多实例互不串门，
 * 实例回收时这张表跟着走。
 */
const inflight = new WeakMap<AiaoRx, Map<string, Promise<QueryCacheOutboxResult>>>();

/** 一个仓库的补发留下的回执。REST 没有逐条回执、`rx_change` 上也没有地方记，只能记在内存里 */
interface OutboxReceipts {
  /** 已经发到远端、水位线还没越过的变更，见 {@link sentKey}：不重判、不重发。整批跑完就清空 */
  readonly sent: Set<string>;
  /**
   * 补发写过的远端行：冲突判定的键 → 最后写成的那一版
   *
   * @remarks
   * 整批跑完也留着：重做沿用原来的时间，补发途中的新写也可能早于这一行写到远端的时刻，下一轮都会被自己刚写的时间判输。
   * 每行一份，随实例回收。
   */
  readonly written: Map<string, WrittenVersion>;
}

/** 补发把一行写成了什么样，见 {@link writtenAtOf} */
interface WrittenVersion {
  /** 写完时远端的 `updatedAt`（毫秒） */
  readonly updatedAt: number;
  /** 写它的那条本地改动是什么时候做的 */
  readonly authoredAt: Date;
  /** 哪些列的值是本机写的：这一次写的，加上以前写过、之后没变过的 */
  readonly columns: ReadonlySet<string>;
  /** 写完时远端是什么样：回执里的，回执没交回的取这一次发出去的 */
  readonly row: RowFields;
}

/**
 * 一条变更的身份，用来认它是不是发过的那条
 *
 * @remarks
 * 不能只看编号：同一个实例清掉本地库再连上，新库的编号又从 1 编起，新改动会被当成发过的跳过去，再也不发。
 * 断开再连、库还在的，三样都没变，照样认得出；撤销之后重做也一样。
 */
const sentKey = ({ id, entityId, createdAt }: AiaoRxChange): string =>
  `${id}:${createdAt.getTime()}:${String(entityId)}`;

/** 按 `AiaoRx` 实例 + 分支 + 仓库分组 */
const receiptsByRx = new WeakMap<AiaoRx, Map<string, OutboxReceipts>>();

/**
 * 把某个 QueryCache 仓库积压的离线改动重放回远端。
 *
 * @param rx - AiaoRx 实例，用来取分支、本地/远端适配器与实体配置
 * @param namespace - 实体命名空间
 * @param entity - 实体名
 * @param options - 可选的冲突解决器；默认 {@link LWWConflictResolver}
 * @returns 本轮的重放结果
 * @throws {@link AiaoRxError} 该仓库不存在，或它的 `syncType` 不是 `'querycache'`
 *
 * @remarks
 * 同一仓库上的并发调用会复用同一个在飞的 Promise（见 {@link inflight}）。
 *
 * **重放失败即整轮中止，水位线只推到最早一条没结算的变更之前**：REST 没有批级原子性，也没有
 * per-change 的确认回执。排在那一条之后、已经成功发出去的几条还留在队里：本实例记得它们、下一轮不重发，
 * 换一个实例（刷新页面、别的标签页）会再发一次。用一个哨兵值去写 `AiaoRxChange.remoteId` 能消除重发，但那个字段的语义是
 * 「本地变更对应的远端 changelog 行」，REST 路径根本没有这个 id，写进去会让
 * `pull-conflict-utils` 与待推计数读到一个不存在的引用。
 *
 * **别的标签页途中重做**：重做沿用原来的编号，这一轮没读到它、水位线却可能越过它。所以推进水位线的事务里发现这样的改动
 * 就不推进，在同一轮里接着认领、判定、补发，发完再推进。远端行还是本机补发写的那一版时，交给解决器的远端时间取写它的那条
 * 本地改动自己的时间，不取补发的时刻；别人改过或删掉了照原来的冲突规则。没跑完的那一轮发过什么、把哪一行写成了哪一版，
 * 都记在本实例里，下一次补发接着用；换一个实例（刷新页面、别的标签页）读不到这份记录。
 *
 * **重放完有两笔本地写：先推水位线，再修判负行的本地缓存**。做不成时看水位线停在哪里：
 *
 * - 没有推进，或者缓存没有提交、水位线随之退回：错误抛出，下一轮重新判定；
 * - 已经推进、退不回去，或者提交了、没写进持久存储（`DURABILITY_LOST`）：不抛出，列进
 *   {@link QueryCacheOutboxResult.failures}，计数与冲突照样交回。这些行不会再判一遍，抛出去冲突就再也没人知道了。
 *
 * @example
 * ```ts
 * const result = await flushQueryCacheOutbox(rx, 'public', 'Recipe');
 * if (result.failures.length === 0) {
 *   console.log(`replayed ${result.replayed}, watermark → ${result.watermark}`);
 * }
 * ```
 */
export function flushQueryCacheOutbox(
  rx: AiaoRx,
  namespace: string,
  entity: string,
  options?: { conflictResolver?: ConflictResolver }
): Promise<QueryCacheOutboxResult> {
  const byRepository = inflight.get(rx) ?? new Map<string, Promise<QueryCacheOutboxResult>>();
  inflight.set(rx, byRepository);

  const key = `${namespace}:${entity}`;
  const running = byRepository.get(key);
  if (running) {
    return running;
  }

  const started = runOutboxFlush(rx, namespace, entity, options?.conflictResolver ?? new LWWConflictResolver()).finally(
    () => {
      byRepository.delete(key);
    }
  );
  byRepository.set(key, started);
  return started;
}

/** 一轮重放的对象：哪个仓库、哪条分支、推到了哪儿 */
interface OutboxTarget {
  readonly namespace: string;
  readonly entity: string;
  readonly metadata: EntityMetadata;
  readonly branchId: string;
  readonly repoSync: AiaoRxSync;
  readonly repoSyncRepo: IRepository<typeof AiaoRxSync>;
  readonly changeRepo: IRepository<typeof AiaoRxChange>;
  readonly localAdapter: OutboxLocalAdapter;
}

/** 一轮的空结果基线 */
const emptyResult = (namespace: string, entity: string): QueryCacheOutboxResult => ({
  repository: { namespace, entity },
  originalCount: 0,
  compacted: 0,
  replayed: 0,
  discarded: 0,
  noop: 0,
  watermark: null,
  conflicts: [],
  failures: []
});

async function runOutboxFlush(
  rx: AiaoRx,
  namespace: string,
  entity: string,
  conflictResolver: ConflictResolver
): Promise<QueryCacheOutboxResult> {
  const metadata = queryCacheMetadataOf(rx, namespace, entity);
  // 开头就取：补发途中断开，`versionManager` 会跟着历史插件一起拿走
  const { syncBridge } = rx.versionManager;

  const branch = await getCurrentBranch(rx, WorktreeTableSet.MAIN);
  const { adapter } = await getLocalSystemRepositories(rx);
  const localAdapter = adapter as unknown as OutboxLocalAdapter;
  const repoSyncRepo = localAdapter.getRepository(AiaoRxSync);

  const repoSync = await getOrCreateSyncRecord(
    repoSyncRepo,
    { namespace, entity, branchId: branch.id, syncType: 'querycache' },
    () => rx.entityManager.instantiate(AiaoRxSync)
  );

  if (!isRepositorySyncEnabled(repoSync)) {
    return { ...emptyResult(namespace, entity), skipped: SYNC_DISABLED_REASON };
  }

  const changeRepo = localAdapter.getRepository(AiaoRxChange);
  const selected = await queryOutboxChanges(changeRepo, namespace, entity, branch.id, repoSync.lastPushedChangeId);
  if (selected.length === 0) {
    return emptyResult(namespace, entity);
  }

  const inFlight = syncBridge.pushInFlight.session();
  try {
    const branchId = branch.id;
    const target = { namespace, entity, metadata, branchId, repoSync, repoSyncRepo, changeRepo, localAdapter };
    const pending = await claimOutboxChanges(target, selected, inFlight);
    return pending.length === 0 ?
        emptyResult(namespace, entity)
      : await replayOutbox(rx, target, pending, inFlight, conflictResolver);
  } finally {
    // 先放开再重查：反过来查到的还是补发途中的样子
    inFlight.release();
    syncBridge.refreshPushProgress();
  }
}

/**
 * 认领选出的这批变更，再按同一口径复查，往远端发的只是复查的结果。
 *
 * @returns 认领之后还在队里的；认领之前选出、随后被撤销的不在其中
 *
 * @remarks
 * 撤销与重做按「水位线 + 在飞认领」判断一条变更推没推，而水位线到重放结束才写。先认领再复查，与 `pushRepository` 同一个次序：
 * 认领之前已经提交的撤销，复查读得到它的标记；之后才开始的，写事务里看得到认领，自己中止。
 */
async function claimOutboxChanges(
  { namespace, entity, branchId, repoSync, changeRepo }: OutboxTarget,
  selected: readonly AiaoRxChange[],
  inFlight: PushInFlightSession
): Promise<AiaoRxChange[]> {
  const claimedChangeId = maxChangeIdOf(selected);
  inFlight.claim(`${namespace}:${entity}`, claimedChangeId);
  return queryOutboxChanges(changeRepo, namespace, entity, branchId, repoSync.lastPushedChangeId, claimedChangeId);
}

/** 重放认领好的一批变更（非空），再推进水位线、修判负行的本地缓存 */
async function replayOutbox(
  rx: AiaoRx,
  target: OutboxTarget,
  claimed: AiaoRxChange[],
  inFlight: PushInFlightSession,
  conflictResolver: ConflictResolver
): Promise<QueryCacheOutboxResult> {
  const { namespace, entity, metadata, branchId, repoSync, repoSyncRepo, changeRepo, localAdapter } = target;
  // `update()` 会改 `repoSync`，这一轮开始时的水位线与推送时间要先取。这一轮才建的记录上它们是 undefined，写回去要写成 null
  const previous = {
    lastPushedChangeId: repoSync.lastPushedChangeId ?? null,
    lastPushedAt: repoSync.lastPushedAt ?? null
  };
  // 复活的改动只可能在已经写下的变更里；这之后新写的留给下一轮，一轮才不会被持续的写入拖住
  const horizon = await latestChangeId(changeRepo);
  const receiptsKey = `${branchId}:${namespace}:${entity}`;
  const byRepository = receiptsByRx.get(rx) ?? new Map<string, OutboxReceipts>();
  receiptsByRx.set(rx, byRepository);
  const receipts = byRepository.get(receiptsKey) ?? {
    sent: new Set<string>(),
    written: new Map<string, WrittenVersion>()
  };
  byRepository.set(receiptsKey, receipts);

  const run: RunState = {
    ...emptyResult(namespace, entity),
    restoreIds: new Set<string>(),
    dropIds: new Set<string>(),
    entries: [],
    settled: new Set<OutboxEntry>()
  };
  const read = new Set<number>();
  const pending: AiaoRxChange[] = [];
  const snapshot: ReplaySnapshot = { namespace, entity, branchId, since: previous.lastPushedChangeId, read };

  // 远端资源与本地缓存表按 QueryCache 的实体标识定位（非 public 为 `namespace:entity`），与在线读写是同一个；
  // 本地系统表（`rx_change` / `AiaoRxSync`）的条件仍按独立的 namespace / entity 两列查，不用它。
  const identifier = queryCacheEntityIdentifier(namespace, entity);
  let remote: Promise<QueryCacheRemoteAdapter> | undefined;
  // 一轮只打开一次；整批被本地压缩抵消时一次都不打开
  const openRemote = () => (remote ??= connectRemote(rx, localAdapter));
  const context = { rx, metadata, identifier, openRemote, conflictResolver, run, receipts };

  let batch = claimed;
  for (;;) {
    for (const change of batch) read.add(change.id);
    pending.push(...batch);
    await replayBatch(batch, context);

    // 远端行在推进水位线之前取：取不到就整轮停下，水位线不动
    const restoreRows = await fetchRestoreRows(context);
    const repair = () =>
      repairLocalCache(localAdapter, identifier, restoreRows, [...run.dropIds], { changeRepo, ...snapshot });

    // 整批没推完时，已经结算掉的那一段也让水位线跟上去。不跟的话，下一轮会把这些
    // 已经推上去的行重新判定一次 —— 那时远端的 `updatedAt` 是我们自己写的，LWW 判本地输，
    // 一次成功的推送就被报成冲突。
    const completed = run.failures.length === 0;
    pending.sort((left, right) => left.id - right.id);
    const watermark = completed ? maxChangeIdOf(pending) : settledWatermark(pending, run.entries, run.settled);
    if (watermark === undefined) {
      await repair();
      return toResult(run);
    }

    // 整批被本地压缩抵消（本地新建又删掉，远端从没见过）时水位线照样要推进：这些行的 `remoteId` 永远是 null，
    // 不推进的话每一轮都会把它们重新查出来，还会一直算作「待推」。
    // 没推完、或者没有任何数据发出去，就不写 `lastPushedAt`：那是纯展示字段，不该记成一次推送
    let landed = false;
    let revived: AiaoRxChange[] = [];
    const now = new Date();
    const advancing = advanceUnlessRevived(target, snapshot, watermark, completed ? horizon : watermark, {
      ...(completed && run.entries.length > 0 && { lastPushedAt: now }),
      updatedAt: now
    });
    const again = () => completed && revived.length > 0;
    // 先推水位线、再修缓存：反过来的话，修复没落盘之后水位线就写不进去了，推上去的行下一轮要重新判定
    await settleCommitted(
      advancing.then(unread => void ([landed, revived] = [unread.length === 0, unread])),
      async () => {
        if (!again()) await repair();
      }
    ).catch(async (error: unknown) => {
      // 水位线过去了、修复却没有提交：退回去，下一轮重新判定
      const settled =
        isDurabilityLostError(error) ? (error as Error)
        : landed ? await restoreWatermark(repoSyncRepo, repoSync, previous, error)
        : undefined;
      if (!settled) throw error;
      // 水位线停在推进后的位置，这些行不会再判一遍：抛出去，判负的那些就再也没人知道了
      run.failures.push({ entityId: null, error: settled });
    });

    if (!again()) {
      if (revived.length === 0 && run.failures.length === 0) receipts.sent.clear();
      // 复活的改动还没读到时水位线没动；写水位线没落盘也走到这里，那时它已经提交
      return { ...toResult(run), watermark: revived.length > 0 ? null : watermark };
    }
    // 与开头同一个次序：先认领，再按同一口径读，读到的才发
    inFlight.claim(`${namespace}:${entity}`, maxChangeIdOf(revived));
    batch = await queryUnreadChanges(changeRepo, snapshot, horizon);
  }
}

/** 库里最新的变更号（含撤销掉的） */
async function latestChangeId(changeRepo: IRepository<typeof AiaoRxChange>): Promise<number> {
  const [latest] = await changeRepo.find({
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  return latest?.id ?? 0;
}

/** 发第一个远端请求之前的检查，通过了才交出远端适配器 */
async function connectRemote(rx: AiaoRx, localAdapter: OutboxLocalAdapter): Promise<QueryCacheRemoteAdapter> {
  // 重放完要推进水位线：本地还写不进去就不发，否则每次重试都把同一批重放一遍
  await localAdapter.assertStorageWritable?.();

  // 取适配器走 `remoteAdapter$` 而不是 `getRemoteSystemRepositories()`：后者除了给适配器，
  // 还会**急切**地建一对 changelog 仓储（`AiaoRxBranch` / `AiaoRxChange`），而这正是 QueryCache
  // 的远端明确不实现的东西 —— `AiaoRxAdapterHttp.getRepository()` 无条件抛。绕这一道会让
  // 整轮回推在发出第一个请求之前就死掉，本模块开头写明的「不复用 changelog 那条路」
  // 也就名存实亡。
  const remote = await firstValueFrom(rx.remoteAdapter$);
  // 声明了身份的实例：离线时在某个身份下排进队里的写，不能在换了主人的会话下被重放出去（US-035）。
  // 对不上就在第一个远端请求之前整轮停下，队里的变更与水位线都留在原处，等原来的身份回来再推。
  // 只在整轮开头核对一次：逐条核对抛出时，已经结算的那一段水位来不及落库，下一轮会把它们重放一遍；
  // 而且身份不匹配不是网络问题，不进 `run.failures`，也不上报可达性。
  await rx.assertCallerIdentity(remote);
  return remote as unknown as QueryCacheRemoteAdapter;
}

/** 判定并重放读到的这一批；前面已经失败时只记账，不再发请求 */
async function replayBatch(batch: readonly AiaoRxChange[], context: ReplayContext): Promise<void> {
  const { run, receipts } = context;
  const unsent = batch.filter(change => !receipts.sent.has(sentKey(change)));
  const entries = buildOutboxEntries(unsent);
  run.originalCount += unsent.length;
  run.compacted += unsent.length - entries.length;
  run.entries.push(...entries);
  if (entries.length === 0 || run.failures.length > 0) return;

  const remoteAdapter = await context.openRemote();
  const remoteTimes = await probeRemoteMetadata(remoteAdapter, entries, context);
  if (remoteTimes) {
    const ownRows = await readOwnRows(remoteAdapter, entries, remoteTimes, context);
    await replayPhases(entries, { ...context, remoteTimes, ownRows });
  }
}

/**
 * 推进水位线；读队列之后有改动被重做复活时不推进
 *
 * @param upTo - 复查到这个变更号为止
 * @returns 复活了、还没读到的改动；空数组表示推进了
 *
 * @remarks
 * 与 `push-repository.ts` 的 `advanceWatermark` 同一个道理：别的标签页的重做拦不住，复查要和写水位线在同一个事务里。
 */
function advanceUnlessRevived(
  { repoSync, localAdapter }: OutboxTarget,
  snapshot: ReplaySnapshot,
  lastPushedChangeId: number,
  upTo: number,
  stamps: Partial<Pick<AiaoRxSync, 'lastPushedAt' | 'updatedAt'>>
): Promise<AiaoRxChange[]> {
  return localAdapter.transaction(async executor => {
    const changeRepo = executor.getRepository(AiaoRxChange);
    const unread = await queryUnreadChanges(changeRepo, snapshot, upTo);
    if (unread.length === 0) {
      await executor.getRepository(AiaoRxSync).update(repoSync, { lastPushedChangeId, ...stamps });
    }
    return unread;
  });
}

/**
 * 修复本地缓存没有提交时，把水位线退回这一轮开始时的值。
 *
 * @param previous - 推进之前的水位线与推送时间
 * @param cause - 修复的错误
 * @returns 退回了是 `undefined`；没有提交、水位线停在推进后的位置时，是带着两个错误的 `AggregateError`，
 *   `cause` 是修复的错误：只看得到其中一个，就查不出缓存为什么一直是旧的
 * @throws AggregateError 退回提交了、没写进持久存储：同样带着两个错误，但下一轮会重新判定，由调用方照抛
 */
async function restoreWatermark(
  repoSyncRepo: IRepository<typeof AiaoRxSync>,
  repoSync: AiaoRxSync,
  previous: Pick<AiaoRxSync, 'lastPushedChangeId' | 'lastPushedAt'>,
  cause: unknown
): Promise<AggregateError | undefined> {
  const failure = await repoSyncRepo.update(repoSync, { ...previous, updatedAt: new Date() }).then(
    () => undefined,
    (error: unknown) => ({ error })
  );
  if (!failure) return undefined;
  const both = new AggregateError(
    [cause, failure.error],
    'flushQueryCacheOutbox: restoring the watermark failed after the local cache repair failed',
    { cause }
  );
  if (isDurabilityLostError(failure.error)) throw both;
  return both;
}

/**
 * 累计中的一轮状态：计数 + 待修复的本地缓存 id
 *
 * @remarks
 * 刻意 `Omit` 掉 `conflicts`：那个字段是 `restoreIds` 的对外投影（见 {@link toResult}），
 * 留着会变成同一份事实的第二个可写副本，两边迟早对不上。
 */
interface RunState extends Omit<QueryCacheOutboxResult, 'conflicts'> {
  /** LWW 判负、需要用远端行覆盖本地缓存的 id */
  restoreIds: Set<string>;
  /** 远端已消失、需要从本地缓存清掉的 id */
  dropIds: Set<string>;
  /** 本轮压缩出的全部净操作 */
  entries: OutboxEntry[];
  /**
   * 本轮已经结算掉的净操作（重放成功 / 判负丢弃 / 无事可做）。
   *
   * @remarks
   * 失败轮次里靠它算出水位线还能往前挪多少。挪不动的那些必须原样留着 —— 见
   * {@link settledWatermark}。
   */
  settled: Set<OutboxEntry>;
}

/** 把累计状态收敛成对外结果，丢掉只在本轮内部用的修复清单 */
const toResult = (run: RunState): QueryCacheOutboxResult => ({
  repository: run.repository,
  originalCount: run.originalCount,
  compacted: run.compacted,
  replayed: run.replayed,
  discarded: run.discarded,
  noop: run.noop,
  watermark: run.watermark,
  // 判负的那批就是要用远端行覆盖回来的那批：解决器说 KEEP_REMOTE 才会进 restoreIds
  conflicts: [...run.restoreIds],
  failures: run.failures
});

/**
 * 数一遍所有 QueryCache 仓库在当前分支上还没推回远端的变更行。
 *
 * @param rx - AiaoRx 实例
 * @returns 待重放的变更行数；没有这类仓库时为 0
 *
 * @remarks
 * 口径与 {@link flushQueryCacheOutbox} 的取行条件一致（同分支、未推送、未回滚、
 * 水位线之后），只是一次把所有 `offlineWrite && !push` 的仓库并成一个 OR 组来数，
 * 不必逐仓库往返。
 *
 * 与 `HistoryManager.pushableCount$` **不重叠**：那一侧按 `capability.push` 取仓库，
 * 这一侧取它的补集，因此 {@link SyncStateHub} 把两个数直接相加是安全的。
 */
export async function countQueryCacheOutbox(rx: AiaoRx): Promise<number> {
  const branch = await getCurrentBranch(rx, WorktreeTableSet.MAIN);
  const { adapter } = await getLocalSystemRepositories(rx);
  const localAdapter = adapter as unknown as OutboxLocalAdapter;

  const repoSyncs = await localAdapter.getRepository(AiaoRxSync).find({
    where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branch.id }] }
  });

  const repoRules = buildOfflineWriteRepositoryRules(rx.config.entities, rx.entitySync, repoSyncs);
  if (repoRules.length === 0) {
    return 0;
  }

  // 变更行走 `entityManager` 而不是本文件其他地方用的 `localAdapter.getRepository`：
  // 这一条与 `updatePushableCount` 数的是同一批行、用的是同一套 repoRules 类型，
  // 换一个入口就得给规则加一层断言 —— 那是把两个计数口径的同源关系藏进 cast 里。
  return firstValueFrom(
    rx.entityManager.getRepository(AiaoRxChange).count({
      where: {
        combinator: 'and',
        rules: [
          { field: 'branchId', operator: '=', value: branch.id },
          { field: 'revertChangeId', operator: '=', value: null },
          { field: 'remoteId', operator: '=', value: null },
          // 被拒变更（rejectedAt 非空）的 remoteId 也一直是 null，但它永远不会再被推送，
          // 必须和 remoteId = null 一起排除，否则会被当成积压计进出站队列
          { field: 'rejectedAt', operator: '=', value: null },
          { combinator: 'or', rules: repoRules }
        ]
      }
    })
  );
}

/**
 * 取出某个 QueryCache 仓库当前**被出站队列占着**的实体 id。
 *
 * @param rx - AiaoRx 实例
 * @param namespace - 命名空间
 * @param entity - 实体名
 * @returns 队列里还没推回远端的那些实体 id；队列为空时是空集
 *
 * @remarks
 * 取行条件与 {@link flushQueryCacheOutbox} 逐字同源（同分支、`remoteId = null`、
 * `revertChangeId = null`、水位线之后），因为「谁归队列管」和「谁会被重放」必须是
 * 同一个集合 —— 两边各写一份过滤条件，漂移的那一刻就是数据被误删的那一刻。
 *
 * **不**看 `AiaoRxSync.enabled`：仓库关掉同步时队列永远不会 flush，那些行于是永远留在本地。
 * 它们仍然是只有本地有的用户数据，按「远端没返回 = 孤儿」删掉就再也找不回来了。
 *
 * 没有 `AiaoRxSync` 记录时按「没有水位线」读全量，不新建记录：这是一次纯读，
 * 给一个还没同步过的仓库建记录会凭空多出一条水位线为 0 的同步状态。
 */
export async function pendingQueryCacheWriteIds(
  rx: AiaoRx,
  namespace: string,
  entity: string
): Promise<ReadonlySet<string>> {
  const branch = await getCurrentBranch(rx, WorktreeTableSet.MAIN);
  const { adapter } = await getLocalSystemRepositories(rx);
  const localAdapter = adapter as unknown as OutboxLocalAdapter;

  const repoSync = await findCurrentSyncRecord(rx, namespace, entity, WorktreeTableSet.MAIN);
  const pending = await queryOutboxChanges(
    localAdapter.getRepository(AiaoRxChange),
    namespace,
    entity,
    branch.id,
    repoSync?.lastPushedChangeId ?? null
  );

  return new Set(pending.map(change => String(change.entityId)));
}

/**
 * 确认这个仓库确实走 QueryCache，并返回实体元数据。
 *
 * @throws {@link AiaoRxError} 实体未注册，或它的 syncType 不是 `'querycache'`
 *
 * @remarks
 * 拦在最前面而不是让它安静地返回空结果：喂错仓库时，这里的每一步（读 `rx_change`、
 * 推进 `AiaoRxSync` 水位线）都会动到那个仓库**真正的**推送状态 —— 一次 Full 同步仓库的
 * 水位线被 REST 路径推过去，等于把它没推的变更全部标成已推。
 */
function queryCacheMetadataOf(rx: AiaoRx, namespace: string, entity: string): EntityMetadata {
  const EntityType = rx.config.entities.find(candidate => {
    const meta = getEntityMetadata(candidate);
    return meta.namespace === namespace && meta.name === entity;
  });
  if (!EntityType) {
    throw new AiaoRxError(`Entity not found for QueryCache outbox flush: ${namespace}/${entity}`);
  }

  const metadata = getEntityMetadata(EntityType);
  const syncType = getSyncType(metadata, rx.entitySync);
  if (syncType !== 'querycache') {
    throw new AiaoRxError(
      `flushQueryCacheOutbox only handles syncType 'querycache'; ${namespace}/${entity} is '${syncType}'. ` +
        `Repositories with a changelog endpoint push through syncManager.push().`
    );
  }
  return metadata;
}

/**
 * 查该仓库在当前分支上尚未推送的变更行。
 *
 * @remarks
 * 规则形状与 `push-repository.ts` 的 `queryUnpushedChanges` 一致，只是不追祖先分支 ——
 * QueryCache 没有分支语义（它的远端是 REST 资源，不认 branchId），跨分支收集只会把
 * 别的分支的改动推到同一个远端资源上。
 *
 * 水位线为 `null` 时**不加** `id` 条件：`id > null` 在 SQL 里恒为 NULL，会把整批筛空，
 * 于是「从未推送过」的仓库永远推不出第一批。
 *
 * @param upTo - 只查到这个变更号为止；认领之后的复查用它，不把认领之后才写的带进这一轮
 */
async function queryOutboxChanges(
  changeRepo: IRepository<typeof AiaoRxChange>,
  namespace: string,
  entity: string,
  branchId: string,
  lastPushedChangeId: number | null,
  upTo?: number
): Promise<AiaoRxChange[]> {
  const rules: AiaoRxChangeRuleGroup['rules'] = [
    { field: 'namespace', operator: '=', value: namespace },
    { field: 'entity', operator: '=', value: entity },
    { field: 'branchId', operator: '=', value: branchId },
    { field: 'remoteId', operator: '=', value: null },
    // 被拒变更（rejectedAt 非空）的 remoteId 也一直是 null，但它永远不会再被推送，
    // 必须和 remoteId = null 一起排除，否则会被当成待推行重放到远端
    { field: 'rejectedAt', operator: '=', value: null },
    { field: 'revertChangeId', operator: '=', value: null }
  ];

  if (lastPushedChangeId !== null) {
    rules.push({ field: 'id', operator: '>', value: lastPushedChangeId });
  }
  if (upTo !== undefined) {
    rules.push({ field: 'id', operator: '<=', value: upTo });
  }

  return changeRepo.find({
    where: { combinator: 'and', rules },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
}

/**
 * 把原始变更行压成每个实体一条净操作。
 *
 * @remarks
 * 同一行在离线期间可能被改了很多次，中间态既没人看见过，逐条重放还会把那串往返全部压在
 * 恢复连接的那一瞬间。压缩规则（含「本地新建后删除完全抵消」）复用 `compactChanges`。
 */
function buildOutboxEntries(pending: AiaoRxChange[]): OutboxEntry[] {
  const changesByKey = new Map<string, AiaoRxChange[]>();
  for (const change of pending) {
    const key = getAiaoRxChangeKey(change);
    const group = changesByKey.get(key) ?? [];
    group.push(change);
    changesByKey.set(key, group);
  }

  const actions = compactChanges(pending);
  const entries: OutboxEntry[] = [];

  const collect = (map: SwitchVersionActions['inserts'], kind: OutboxKind): void => {
    for (const [key, action] of map) {
      const group = changesByKey.get(key);
      if (!group?.length) {
        throw new AiaoRxError(`Missing source changes for compacted QueryCache action: ${key}`);
      }
      const lastChange = group[group.length - 1];
      const minChangeId = group.reduce((min, change) => (change.id < min ? change.id : min), group[0].id);
      // 同一列取最早的那次
      const base = Object.assign({}, ...group.map(({ inversePatch }) => inversePatch).reverse());
      entries.push({
        key,
        entityId: String(lastChange.entityId),
        kind,
        action,
        lastChange,
        changes: group,
        base,
        minChangeId
      });
    }
  };

  collect(actions.deletes, 'DELETE');
  collect(actions.updates, 'UPDATE');
  collect(actions.inserts, 'INSERT');

  return entries;
}

/**
 * 元数据探测每次请求最多带多少个 id。
 *
 * @remarks
 * 与 HTTP / supabase 适配器的 `idChunkSize` 同一个数。core 不认识任何具体适配器，
 * 拿不到它们的配置，只能自己持一份同口径的常量。
 *
 * 为什么必须切：离线攒下的待推行没有上限，一次几千个 id 塞进 `id in (...)` 会把请求
 * 撑到网关 413 / URL 长度上限之外。适配器侧只有 `findByIds` 分了块
 * （`findByIdsInChunks`），`fetchMetadata` 分的是**响应**的页，请求里那串 id 原样透传。
 */
const METADATA_PROBE_CHUNK_SIZE = 100;

/** 按固定尺寸切分 id 列表 */
function chunkIds(ids: readonly string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  return chunks;
}

/**
 * 拉一次涉及实体的远端元数据，作为冲突判定的远端侧。
 *
 * @returns `id → updatedAt` 映射；探测失败时返回 `null`，调用方据此跳过整轮重放
 *
 * @remarks
 * 分块**串行**，首块出错即停 —— 与 `findByIdsInChunks` 同款理由：远端已经出问题时继续
 * 打后面几块只是加压，而结果反正是整轮跳过。半张表也绝不能拿去判冲突：缺席的 id 会被
 * {@link decide} 当成「远端没有这一行」，UPDATE 于是降级成 INSERT，DELETE 直接丢弃。
 */
async function probeRemoteMetadata(
  remoteAdapter: QueryCacheRemoteAdapter,
  entries: OutboxEntry[],
  context: ReplayContext
): Promise<Map<string, string> | null> {
  const { identifier, rx } = context;
  const ids = entries.map(entry => entry.entityId);
  const found = new Map<string, string>();
  for (const batch of chunkIds(ids, METADATA_PROBE_CHUNK_SIZE)) {
    try {
      const metadata = await firstValueFrom(
        remoteAdapter.fetchMetadata(identifier, {
          combinator: 'and',
          rules: [{ field: 'id', operator: 'in', value: batch }]
        })
      );
      for (const row of metadata) found.set(row.id, row.updatedAt);
    } catch (error) {
      failRequest(context, null, error);
      return null;
    }
  }
  rx.reachability.report(null);
  return found;
}

interface ReplayContext {
  rx: AiaoRx;
  metadata: EntityMetadata;
  /** 远端资源的实体标识，见 {@link queryCacheEntityIdentifier} */
  identifier: string;
  /** 第一次要发请求时才打开远端，见 {@link connectRemote} */
  openRemote: () => Promise<QueryCacheRemoteAdapter>;
  conflictResolver: ConflictResolver;
  run: RunState;
  receipts: OutboxReceipts;
}

/** 一次远端请求没成：上报可达性，记进这一轮的失败；整批性的请求 `entityId` 是 `null` */
function failRequest({ rx, run }: ReplayContext, entityId: string | null, error: unknown): void {
  rx.reachability.report(error);
  run.failures.push({ entityId, error: error instanceof Error ? error : new Error(String(error)) });
}

/** 一行的内容，键名见 {@link fieldsOf} */
type RowFields = Readonly<Record<string, unknown>>;

/** 再读一次整行的结果：行 id → 内容，没读到的行不在里面 */
type OwnRowsRead = { readonly rows: ReadonlyMap<string, RowFields> } | { readonly error: unknown };

/** 判定一批净操作时，这一批共用的远端状态 */
interface BatchContext extends ReplayContext {
  /** 行 id → 探测到的远端 `updatedAt` */
  remoteTimes: ReadonlyMap<string, string>;
  /** 见 {@link readOwnRows} */
  ownRows: OwnRowsRead;
}

/**
 * 看时间还是本机写的那些行，再读一次整行
 *
 * @returns 读不成时交回错误而不抛出：排在这些行前面的改动用不着它，照常发；轮到用它的那一行才算失败
 *
 * @remarks
 * 一批只读一次，发第一条之前就读。一行一读，补发过的行再改多少行就多等多少个来回；边发边读，本机刚删掉的上级会让远端把
 * 下级的外键一起置空，读到的就像别人改过。读完到写出去之间别人又改了，这里看不出来，与探测时间之后的那一段一样：
 * REST 没有带条件的写。
 */
async function readOwnRows(
  remoteAdapter: QueryCacheRemoteAdapter,
  entries: readonly OutboxEntry[],
  remoteTimes: ReadonlyMap<string, string>,
  context: ReplayContext
): Promise<OwnRowsRead> {
  const { identifier, metadata } = context;
  const own = entries.filter(entry => ownVersionOf(entry, remoteTimes.get(entry.entityId), context));
  if (own.length === 0) return { rows: new Map() };
  const ids = own.map(({ entityId }) => entityId);
  try {
    const found = await firstValueFrom(remoteAdapter.findByIds<QueryCacheEntity>(identifier, ids));
    const rows = found.map(row => fieldsOf(metadata, row));
    return { rows: new Map(rows.map(row => [String(row['id']), row])) };
  } catch (error) {
    return { error };
  }
}

/** 按 DELETE → INSERT/UPDATE 的相位顺序判定并重放；任一失败即整轮中止 */
async function replayPhases(entries: OutboxEntry[], context: BatchContext): Promise<void> {
  for (const kinds of REPLAY_PHASES) {
    for (const entry of entries.filter(candidate => kinds.has(candidate.kind))) {
      if (context.run.failures.length > 0) return;
      const before = context.run.failures.length;
      await settleEntry(entry, context);
      // 本条自己没添失败才算结算掉。结算过的净操作绝不能在下一轮再被判定一次：
      // 那时远端的 `updatedAt` 已经是**我们自己**这一次写进去的时刻，LWW 一比就判本地输，
      // 于是一次成功的推送被报成冲突，本地缓存还要被「修复」回远端行。
      if (context.run.failures.length === before) context.run.settled.add(entry);
    }
  }
}

/**
 * 失败轮次里水位线还能推到哪。
 *
 * @param pending - 本轮取出的变更行，按 id 升序
 * @param entries - 它们压缩出的全部净操作
 * @returns 可安全写回的 `lastPushedChangeId`；最早那条就没结算时为 `undefined`，水位线不动
 *
 * @remarks
 * 取「最早那条**没结算**的变更行」前面的那一条：到它为止的行全都已经有了归宿，再查出来
 * 只会被重判一次；它之后的行一条都不能被越过。不取「没结算的那条 id 减一」：两者之间可能夹着
 * 撤销掉的变更，越过了它，重做就再也推不上去，而这一轮根本没有把它后面的东西推出去。
 *
 * 残留的一段：同一批里 A、B 两个实体的变更行交错（A₁ B₁ A₂），B 没结算而 A 结算了，
 * 下界被 B₁ 钉住，A₂ 留在队里。本实例靠 {@link OutboxReceipts} 不重发它；换一个实例照样要重判一次。
 * 彻底消掉它需要持久的逐行已推标记，而 `AiaoRxChange.remoteId` 记的是这条变更在远端 changelog 里的编号
 * （推送回执、自推回填、远端盖过时写给本机的行），REST 路径没有这个编号。加一个属于出站的标记是一次
 * schema 变更，不在这里做。
 */
function settledWatermark(
  pending: readonly AiaoRxChange[],
  entries: readonly OutboxEntry[],
  settled: ReadonlySet<OutboxEntry>
): number | undefined {
  const lowestUnsettled = entries
    .filter(entry => !settled.has(entry))
    .reduce((lowest, { minChangeId }) => Math.min(lowest, minChangeId), Infinity);
  return pending.findLast(({ id }) => id < lowestUnsettled)?.id;
}

/** 判定单条净操作的去向并执行 */
async function settleEntry(entry: OutboxEntry, context: BatchContext): Promise<void> {
  const disposition = await decide(entry, context);
  const { run } = context;

  if (disposition.kind === 'noop') {
    run.noop += 1;
    return;
  }

  if (disposition.kind === 'discard') {
    run.discarded += 1;
    (disposition.repair === 'restore' ? run.restoreIds : run.dropIds).add(entry.entityId);
    return;
  }

  if (disposition.kind === 'unread') {
    failRequest(context, entry.entityId, disposition.error);
    return;
  }

  if (disposition.kind === 'unresolved') {
    run.failures.push({
      entityId: entry.entityId,
      error: new AiaoRxError(
        `Unsupported conflict resolution '${disposition.resolution}' during QueryCache outbox replay for ` +
          `${entry.key}. Only KEEP_LOCAL and KEEP_REMOTE can be applied over REST verbs.`
      )
    });
    return;
  }

  await replayEntry(entry, disposition.verb, context);
}

/**
 * 决定一条净操作的去向。
 *
 * @param entry - 压缩后的净操作
 * @param context - 冲突解决器、远端各行的时间与本机写过的远端版本
 *
 * @remarks
 * 只要远端有这一行就一律过一遍解决器 —— 包括远端更旧、以及远端还是本机写的那一版（见 {@link writtenAtOf}）的情况。
 * 这里不自己先比一次时间戳再决定要不要问：那会让「谁赢」由两处代码共同决定，自定义解决器只能在本模块已经认定
 * 有冲突的子集上生效。
 */
async function decide(entry: OutboxEntry, context: BatchContext): Promise<Disposition> {
  const remoteUpdatedAt = context.remoteTimes.get(entry.entityId);
  if (remoteUpdatedAt === undefined) {
    return MISSING_REMOTE[entry.kind];
  }

  let writtenAt = new Date(remoteUpdatedAt);
  const own = ownVersionOf(entry, remoteUpdatedAt, context);
  if (own) {
    const { ownRows, metadata } = context;
    if ('error' in ownRows) return { kind: 'unread', error: ownRows.error };
    writtenAt = writtenAtOf(entry, own, ownRows.rows.get(entry.entityId), metadata);
  }
  const resolution = await context.conflictResolver.resolve({
    entityKey: entry.key,
    local: entry.lastChange,
    remote: synthesizeRemoteChange(entry, writtenAt)
  });

  if (resolution.type === 'KEEP_LOCAL') {
    return { kind: 'replay', verb: PRESENT_REMOTE_VERB[entry.kind] };
  }
  if (resolution.type === 'KEEP_REMOTE') {
    return { kind: 'discard', repair: 'restore' };
  }
  return { kind: 'unresolved', resolution: resolution.type };
}

/** 同一列的两个值是不是同一个；外键不在 `propertyMap` 里，没有自己的类型 */
const isSameColumn = ({ propertyMap }: EntityMetadata, column: string, left: unknown, right: unknown): boolean =>
  isSameValue(propertyMap.get(column)?.type, left, right);

/**
 * 看时间，远端还是本机补发写的那一版，而这条改动要动的列在那一版里都没有别人的改动：交回那一版
 *
 * @remarks
 * 版本对得上还不够。别的客户端可能赶在探测之后、本机写之前改了别的列，它的改动就混在本机写出的那一版里。所以这条改动
 * 要动的每一列，都得是本机写的，或者写完时远端的值正是这条改动从它改起的值；不是的话照远端的时间判，不盖掉别人的。
 * 回执里没有的列不知道是什么值，同样照远端的时间判。
 */
function ownVersionOf(
  entry: OutboxEntry,
  remoteUpdatedAt: string | undefined,
  { receipts, metadata }: ReplayContext
): WrittenVersion | undefined {
  const own = receipts.written.get(entry.key);
  if (remoteUpdatedAt === undefined || own?.updatedAt !== new Date(remoteUpdatedAt).getTime()) return undefined;
  const isSeen = (column: string) =>
    own.columns.has(column) ||
    (Object.hasOwn(own.row, column) && isSameColumn(metadata, column, entry.base[column], own.row[column]));
  return columnsOf(entry).every(isSeen) ? own : undefined;
}

/**
 * 时间上还是本机写的那一版时，远端的内容究竟是什么时候定下的，供冲突判定比先后。
 *
 * @param row - 再读到的整行；没读到这一行时为 `undefined`
 * @returns 内容也没变，取写它的那条本地改动自己的时间；变了或没读到，取远端的时间
 *
 * @remarks
 * 本机写的那一版，`updatedAt` 是补发的时刻，不是用户改的时刻：拿它去比，重做回来的、补发途中新写的改动都会输给自己。
 *
 * 只对时间不够：远端的时间有的只记到秒，记到毫秒的也可能撞上，别的客户端在同一刻里后写的那一版，时间一模一样。
 * 探测之后别人又写了一版的，这次读到的时间更晚，就按更晚的比。
 */
function writtenAtOf(
  entry: OutboxEntry,
  own: WrittenVersion,
  row: RowFields | undefined,
  metadata: EntityMetadata
): Date {
  if (row && isStillOwn(entry, own, row, metadata)) return own.authoredAt;
  const readAt = new Date(row?.['updatedAt'] as string).getTime();
  return new Date(readAt > own.updatedAt ? readAt : own.updatedAt);
}

/**
 * 再读到的整行，在这条改动要动的列上是不是本机写的那一版
 *
 * @remarks
 * 只比要动的列：修改只发改过的列，别的列变没变都盖不掉别人的，例如远端自己重算的评论数。要发的是删除时，
 * 动的是整行，每一列都比。有的远端不交回值为空的列，没带就按空值比。改的人不同，也是别人写过的；
 * 只有一边带着改的人，比不了，不算。
 */
function isStillOwn(
  entry: OutboxEntry,
  { row: own }: WrittenVersion,
  row: RowFields,
  metadata: EntityMetadata
): boolean {
  const isSame = (column: string) => isSameColumn(metadata, column, own[column], row[column]);
  const isWriterKnown = [own, row].every(version => Object.hasOwn(version, 'updatedBy'));
  return [...columnsOf(entry), 'updatedAt'].every(isSame) && (!isWriterKnown || isSame('updatedBy'));
}

/** 远端回的一行，键名统一成变更日志里的字段名：远端可以用物理列名，外键还可以用关系名 */
function fieldsOf(metadata: EntityMetadata, row: object): Record<string, unknown> {
  const names = new Map([...metadata.propertyMap].map(([name, { columnName }]) => [columnName, name]));
  for (const [index, { name }] of metadata.foreignKeyRelations.entries()) {
    names.set(name, metadata.foreignKeyNames[index]);
    names.set(metadata.foreignKeyColumnNames[index], metadata.foreignKeyNames[index]);
  }
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [metadata.propertyMap.has(key) ? key : (names.get(key) ?? key), value])
  );
}

/** 这条净操作动了哪些列；删除动的是整行。簿记字段不算：远端写自己的值，总和本机的不一样 */
function columnsOf({ kind, action }: OutboxEntry): string[] {
  const columns = Object.keys((kind === 'DELETE' ? action.inversePatch : action.patch) ?? {});
  return columns.filter(column => !BOOKKEEPING.has(column));
}

/**
 * 用远端元数据合成一条 `IAiaoRxChange`，充当冲突的远端侧。
 *
 * @remarks
 * `Conflict` 两侧都要 `IAiaoRxChange`，而 REST 远端只给得出 `{ id, updatedAt }`。
 * `createdAt` 取 {@link writtenAtOf}：远端这一版的内容是什么时候定下的，正是 LWW 要比的量。
 * `clientId` 留空：REST 不带写方身份，缺它意味着时间戳打平时 LWW 退回本地优先，
 * 这是解决器已文档化的既有约定（`LWWConflictResolver.resolve`）。
 * `id` 取 0：REST 没有远端变更 id，而本模块不走 `markLocalChangesSuperseded`，没人读它。
 */
function synthesizeRemoteChange(entry: OutboxEntry, timestamp: Date): AiaoRxChange {
  return {
    id: 0,
    namespace: entry.lastChange.namespace,
    entity: entry.lastChange.entity,
    entityId: entry.lastChange.entityId,
    branchId: entry.lastChange.branchId,
    type: entry.kind,
    patch: null,
    inversePatch: null,
    createdAt: timestamp,
    updatedAt: timestamp
  } as AiaoRxChange;
}

/** 发一次远端写，并把结果上报给可达性监视器 */
async function replayEntry(entry: OutboxEntry, verb: RemoteWriteVerb, context: ReplayContext): Promise<void> {
  const { identifier, run, rx } = context;

  const write = remoteWrite(await context.openRemote(), identifier, entry, verb);
  if (!write) {
    run.failures.push({
      entityId: entry.entityId,
      error: new AiaoRxError(`Remote adapter does not support ${verb} operation for ${identifier}`)
    });
    return;
  }

  try {
    const row = await firstValueFrom(write);
    rx.reachability.report(null);
    run.replayed += 1;
    for (const change of entry.changes) context.receipts.sent.add(sentKey(change));
    recordWritten(context, entry, row);
  } catch (error) {
    failRequest(context, entry.entityId, error);
  }
}

/**
 * 记下这次写完远端行是哪一版；删除与不回行的适配器没有版本可记
 *
 * @remarks
 * 以前写过、这次没写的列，回执里的值没变就还算本机的：远端新建时会自己填上本地为空的列，或改写成规范的写法，
 * 只记最近一次写的列，再补发一次就认不出它们了，跟着的删除会被判输。
 */
function recordWritten({ receipts: { written }, metadata }: ReplayContext, entry: OutboxEntry, receipt: unknown): void {
  const remote = receipt ? fieldsOf(metadata, receipt) : undefined;
  if (remote?.['updatedAt'] === undefined) {
    written.delete(entry.key);
    return;
  }
  const previous = written.get(entry.key);
  const isUnchanged = (column: string) =>
    Object.hasOwn(remote, column) && isSameColumn(metadata, column, previous?.row[column], remote[column]);
  const sent = columnsOf(entry);
  written.set(entry.key, {
    updatedAt: new Date(remote['updatedAt'] as string).getTime(),
    authoredAt: entry.lastChange.createdAt,
    columns: new Set([...sent, ...[...(previous?.columns ?? [])].filter(isUnchanged)]),
    row: { ...Object.fromEntries(sent.map(column => [column, entry.action.patch?.[column]])), ...remote }
  });
}

/**
 * 取该动词对应的远端写流。
 *
 * @returns 远端适配器没实现这个动词时返回 `null`
 *
 * @remarks
 * HTTP 适配器的写动词是按 handler 有无条件挂载的，漏配一个就少一个方法。缺动词不是网络
 * 问题，不能按不可达处理 —— 那样这条改动会一直排在队里、每轮重试都注定失败。
 */
function remoteWrite(
  remoteAdapter: QueryCacheRemoteAdapter,
  identifier: string,
  entry: OutboxEntry,
  verb: RemoteWriteVerb
): Observable<unknown> | null {
  if (verb === 'delete') {
    return remoteAdapter.delete ? remoteAdapter.delete(identifier, [entry.entityId]) : null;
  }
  const patch = entry.action.patch ?? {};
  if (verb === 'create') {
    // `id` 必须现补：触发器建 patch 时明确跳过它（`trigger_sql.ts` 的
    // `if (jsName === 'id') continue`），行的身份记在变更行自己的 `entityId` 列上。
    // 不补就是把一条**没有身份的新行**发给远端，远端只能自己造一个 id ——
    // 本地那份从此对不上远端，成了远端从不认识的孤儿行，下一轮元数据拉取把它当孤儿清掉。
    // 水位线照常推进，用户看着推上去了，其实丢了。
    const body = { id: entry.entityId, ...patch };
    return remoteAdapter.create ? remoteAdapter.create(identifier, body) : null;
  }
  return remoteAdapter.update ? remoteAdapter.update(identifier, entry.entityId, patch) : null;
}

/** 这一轮读队列时看到了什么 */
interface ReplaySnapshot {
  /** 本地系统表的条件按独立的 namespace / entity 两列查，不用远端那个实体标识 */
  namespace: string;
  entity: string;
  branchId: string;
  /** 这一轮开始时的水位线 */
  since: number | null;
  /** 读到的变更行 id */
  read: ReadonlySet<number>;
}

/**
 * 现在排在队里、这一轮却没读到的变更：读队列之后新写的，或者被重做复活的
 *
 * @remarks
 * 查询条件复用 {@link queryOutboxChanges}，与「谁还排在出站队列里」同一个口径，不开第二份判据。
 * 不能只找编号更大的：重做沿用原来的编号。
 */
async function queryUnreadChanges(
  changeRepo: IRepository<typeof AiaoRxChange>,
  { namespace, entity, branchId, since, read }: ReplaySnapshot,
  upTo?: number
): Promise<AiaoRxChange[]> {
  const queued = await queryOutboxChanges(changeRepo, namespace, entity, branchId, since, upTo);
  return queued.filter(({ id }) => !read.has(id));
}

/** 取判负那些行的远端版本，供 {@link repairLocalCache} 覆盖本地缓存；一条都没判负就不发请求 */
const fetchRestoreRows = async ({ identifier, openRemote, run }: ReplayContext): Promise<QueryCacheEntity[]> => {
  if (run.restoreIds.size === 0) return [];
  const remoteAdapter = await openRemote();
  return firstValueFrom(remoteAdapter.findByIds<QueryCacheEntity>(identifier, [...run.restoreIds]));
};

/**
 * 把 LWW 判负的那些行在本地缓存里对齐远端。
 *
 * @remarks
 * **必须走 `localAdapter` 的裸 SQL 出口**（`upsertMany` / `deleteByIds`，触发器已被
 * `withTriggersDisabled` 抑制），不能走实体仓储。接受远端是「把远端投影抄到本地」，
 * 不是一次用户改动；走实体仓储会让触发器再排一条出站行，下一轮把远端刚赢下的值又覆盖
 * 回去 —— 一个自我供给的循环，而且每绕一圈都以远端的那次改动被丢弃告终。
 *
 * 修复失败不改判定：远端侧已经是权威状态了，这里只是本地投影没跟上。下一次读只补得回远端 `updatedAt` 较新的行、
 * 清得掉远端已经没有的行；自定义解决器在本地较新时判远端胜的行，读多少次都算新鲜，只能靠下一轮重放再修
 * （见 {@link restoreWatermark}）。
 *
 * **落盘前重新核对一遍「谁被新写盖过」（RV-055）**：真正的竞争窗口就是
 * {@link fetchRestoreRows} 在网络上滞留的这段时间，核对必须放在它之后、紧贴着 `upsertMany` /
 * `deleteByIds` 之前 —— 早一步核对看到的还是旧状态，等于没核对。命中的 id 从本次要
 * 写的集合里摘掉，留给下一轮：那时它会带着「本地此刻的真实状态」重新跟远端的最新值
 * 比一次，而不是被这一轮的旧判决悄悄盖掉。
 */
async function repairLocalCache(
  localAdapter: OutboxLocalAdapter,
  identifier: string,
  rows: readonly QueryCacheEntity[],
  dropIds: readonly string[],
  { changeRepo, ...snapshot }: ReplaySnapshot & { changeRepo: IRepository<typeof AiaoRxChange> }
): Promise<void> {
  if (rows.length === 0 && dropIds.length === 0) {
    return;
  }

  const unread = await queryUnreadChanges(changeRepo, snapshot);
  const superseded = new Set(unread.map(change => String(change.entityId)));

  const freshRows = rows.filter(row => !superseded.has(row.id));
  if (freshRows.length > 0) {
    await firstValueFrom(localAdapter.upsertMany(identifier, freshRows));
  }

  const freshDropIds = dropIds.filter(id => !superseded.has(id));
  if (freshDropIds.length > 0) {
    await firstValueFrom(localAdapter.deleteByIds(identifier, freshDropIds));
  }
}

/** 重导出，方便调用方按同一口径判断 flush 失败是不是网络原因 */
export { isNetworkError };
