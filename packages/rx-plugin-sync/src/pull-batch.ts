/**
 * @fileoverview 批量拉取实现
 *
 * 将多个实体的 pull 操作合并为单次 HTTP 请求，
 * 替代原来的 bulkSync 逐实体拉取方式。
 *
 * 核心优化：
 * - 一次请求获取所有实体变更（通过 OR 过滤不同实体的水位线）
 * - 按依赖拓扑顺序处理结果（父 → 子）
 * - 支持祖先分支数据拉取
 */

import {
  type AiaoRxAdapterRemoteBase,
  AiaoRxChange,
  AiaoRxError,
  type AiaoRxEvent,
  AiaoRxPartialSyncError,
  AiaoRxSync,
  type Conflict,
  type ConflictResolver,
  declareTrustedWrite,
  type EntityType,
  getEntityMetadata,
  getOrCreateSyncRecord,
  getSyncCapability,
  getSyncType,
  type IRepository,
  isRepositorySyncEnabled,
  isSystemEntity,
  LWWConflictResolver,
  type PullBatchRequest,
  type PullResult,
  type RemoteChange,
  type RepositoryIdentifier,
  repositoryKey,
  resolvePullIneligibility,
  type RuleGroup,
  settleCommitted,
  TrustedWriteIntent
} from '@aiao/rx';
import { getAncestorBranchIds } from './branch-utils.js';
import { AiaoRxChangeRecordTally } from './change-record-tally.js';
import { buildDependencyGraph } from './dependency-graph.js';
import { adoptOldForks, settleInheritedWatermarks } from './fork-watermark.js';
import { entriesOverOwn, ownAmong, OwnChangeLookup, ownChangeReach } from './own-later-changes.js';
import { takesWrittenAlong } from './pending-children.js';
import { dropEchoes } from './pending-echoes.js';
import { fitMerges } from './pending-fit.js';
import { announceConflicts, reportConflicts } from './pending-lost.js';
import { declareRestatements, settleParents } from './pending-parents.js';
import { PendingScope, roundOf } from './pending-scope.js';
import { pullAncestorBranchChanges, pullThrough } from './pull-ancestor-changes.js';
import {
  appendActions,
  countActions,
  createEmptyActions,
  markLocalChangesSuperseded,
  queryPendingLocalChanges,
  resolveConflictsAndBuildActions,
  writesNothing
} from './pull-conflict-utils.js';
import { applyWholePage, type CutPage, leavesOwnBehind, type PageAttempt, rejoinPage } from './pull-cut-page.js';
import { closeCycleReferences } from './pull-cycle.js';
import { deletedParentSource, settleDeletedParents } from './pull-deleted-parents.js';
import { closeDepartures, commonPrefix, findEndangeredRows } from './pull-departures.js';
import { repeatDeletes } from './pull-returned-rows.js';
import { preparePulledChanges } from './pull-round.js';
import { instantiateSyncRecord, settleRemoteBackend } from './remote-backend.js';
import type { ScopedSyncAdapter } from './scoped-sync.js';
import { resolveConfiguredFilter } from './sync-filter.js';
import { assertSyncOnMainCheckout } from './sync-manager.utils.js';
import type { SyncManager } from './SyncManager.js';
import { topologicalSortForPull } from './topological-sort.js';

interface RepoSyncInfo {
  namespace: string;
  entity: string;
  syncId: string;
  repoSync: AiaoRxSync;
  lastPullRemoteChangeId: number;
  syncType: string;
  /** 只拉符合条件的行；有它就不能并进一次批量请求 */
  filter?: RuleGroup;
}

/**
 * 单轮拉取的最大轮数，防止远端水位线不推进时无限循环。
 *
 * 正常情况下每轮都会把 `lastPullRemoteChangeId` 推到本轮最大 id，循环必然收敛；
 * 这个上限只在远端行为异常（返回的变更 id 不推进）时兜底。
 */
const MAX_FETCH_ALL_ROUNDS = 1000;

/**
 * 批量拉取所有实体的变更。
 *
 * @param sm - SyncManager 实例
 * @param options.limit - 每个实体单轮的最大变更数，默认 1000
 * @param options.fetchAll - 为真时循环拉取直到远端排空；默认只拉一轮并用 `hasMore` 告知还有剩余
 * @returns 各轮累加后的拉取结果
 */
export async function pullBatch(
  sm: SyncManager,
  options?: {
    limit?: number;
    fetchAll?: boolean;
    conflictResolver?: ConflictResolver;
    /** 远端登记为分区的仓库（`namespace:entity`），批量跳过，由调用方逐个按区拉取 */
    bucketedRepositories?: ReadonlySet<string>;
    /** 只拉这些仓库（`namespace:entity`）：级联拉取把一个外键环放进同一个本地事务（US-038） */
    onlyRepositories?: ReadonlySet<string>;
    /** 这一次不拉的仓库（`namespace:entity`）：拉取补不齐的外键环与它的下游，由调用方记失败（US-038） */
    excludedRepositories?: ReadonlySet<string>;
    /** 这几个仓库（`namespace:entity`）按条件拉。按条件同步的仓库要在 `onlyRepositories` 里点名才拉 */
    filters?: ReadonlyMap<string, RuleGroup>;
  }
): Promise<PullResult> {
  const scope: PullBatchScope = {
    bucketed: options?.bucketedRepositories ?? new Set<string>(),
    ...(options?.onlyRepositories ? { only: options.onlyRepositories } : {}),
    excluded: options?.excludedRepositories ?? new Set<string>(),
    filters: options?.filters ?? new Map<string, RuleGroup>()
  };
  const total: PullResult = {
    pulled: 0,
    pulledRecords: 0,
    compacted: 0,
    applied: 0,
    hasMore: false,
    conflictsResolved: 0,
    conflictsDeferred: 0,
    persistedProgress: false,
    historyInvalidated: false,
    failures: []
  };

  const accumulate = (result: PullResult): void => {
    total.pulled += result.pulled;
    total.pulledRecords += result.pulledRecords;
    total.compacted += result.compacted;
    total.applied += result.applied;
    total.conflictsResolved += result.conflictsResolved;
    total.conflictsDeferred += result.conflictsDeferred;
    total.hasMore = result.hasMore;
    total.persistedProgress ||= result.persistedProgress;
    total.historyInvalidated ||= result.historyInvalidated;
    total.failures.push(...result.failures);
  };

  const limit = options?.limit ?? 1000;
  const lookups = new Map<string, OwnChangeLookup>();
  const rounds = options?.fetchAll ? MAX_FETCH_ALL_ROUNDS : 1;
  for (let round = 0; round < rounds; round++) {
    let result: PullResult;
    try {
      result = await applyWholePage(attempt =>
        pullBatchOnce(sm, limit * attempt.pages, options?.conflictResolver, scope, lookups, accumulate, attempt)
      );
    } catch (error) {
      // 已经提交的轮次水位线也已推进，裸抛原始错误会让调用方以为什么都没发生：
      // 把已完成部分的统计连同原始错误一起交出去。
      throw toPartialSyncError(error, total);
    }

    if (!result.hasMore) break;
    // 一轮报了 hasMore 却一条都没拉到，说明水位线没推进，再循环也是同一批：
    // 就此收手并如实保留 hasMore，避免空转到轮数上限
    if (result.pulled === 0) break;
  }

  return total;
}

/**
 * 判定「没有任何持久化进度」。
 *
 * 直接读 `persistedProgress` —— 计数不足以判定：`applied === 0` 的轮次也可能已经
 * 回填了 `remoteId`、推进了水位线；`pulled > 0` 又可能是取回来但一条没写成。
 */
const isEmptyProgress = (result: PullResult): boolean => !result.persistedProgress;

/**
 * 把中断错误包装成带部分结果的错误。
 *
 * 已有进度才包装 —— 一条都没应用时包装只会让调用方多剥一层，原始错误更有用。
 *
 * 这里不解嵌套的 `AiaoRxPartialSyncError`：`pullBatchOnce` 把整批的应用与水位线推进
 * 放在**同一个**事务里，要么整轮回滚，要么整轮提交；提交了却没写进持久存储的那一轮，抛之前已经交给 `record`。
 * （曾经有一段「合并内层结果」的分支，靠 `error.result as PullResult` 强转——
 * 本仓任何路径都到不了，真来了外部形状反而算出 NaN，已删。）
 */
function toPartialSyncError(error: unknown, accumulated: PullResult): unknown {
  const normalized = error instanceof Error ? error : new Error(String(error));
  return isEmptyProgress(accumulated) ? normalized : new AiaoRxPartialSyncError<PullResult>(accumulated, normalized);
}

/** 一次批量拉取覆盖哪些仓库（键都是 `namespace:entity`） */
interface PullBatchScope {
  /** 分区仓库：建同步记录，但不在批量里拉 */
  readonly bucketed: ReadonlySet<string>;
  /** 只拉这些；没有就是全部 */
  readonly only?: ReadonlySet<string>;
  /** 不拉这些，连同步记录都不碰 */
  readonly excluded: ReadonlySet<string>;
  /** 按条件拉的仓库与它们的条件 */
  readonly filters: ReadonlyMap<string, RuleGroup>;
}

/**
 * 批量拉取所有实体的变更（单次 HTTP 请求）
 *
 * @param limit - 每个仓库最多几条
 * @param lookups - 同一次拉取的各轮共用：向远端核对过的本机变更，键是分支加仓库
 * @param record - 这一轮提交之后收下它的结果；提交了、没写进持久存储时照样先交给它，再抛错
 * @param attempt - 见 {@link applyWholePage}
 * @returns 与交给 `record` 的是同一份；没有可拉的仓库时不调 `record`。这一页不能单独写时为 `undefined`
 */
async function pullBatchOnce(
  sm: SyncManager,
  limit: number,
  conflictResolverOption: ConflictResolver | undefined,
  scope: PullBatchScope,
  lookups: Map<string, OwnChangeLookup>,
  record: (result: PullResult) => void,
  attempt: PageAttempt
): Promise<PullResult | undefined> {
  const rx = sm.rx;

  const remoteAdapterName = rx.config.sync?.remote?.adapter;
  if (!remoteAdapterName) {
    throw new AiaoRxError('Remote adapter not configured.');
  }

  const { adapter: remoteAdapter } = await sm.getRemoteRepositories();
  const { adapter: localAdapter } = await sm.getLocalRepositories();
  // 批量日志拉取不在请求里核对远端身份：入口推迟的核对在拉之前补上（US-245；调用方通常已补过，这里不再问）
  await settleRemoteBackend(sm);
  await adoptOldForks(sm);
  const branch = await sm.getCurrentBranch();
  const branchId = branch.id;

  // 获取祖先分支列表（包含自身）
  const branchIds = await getAncestorBranchIds(sm, branchId);

  // 1. 收集所有可同步实体的水位线
  const repoSyncRepo = localAdapter.getRepository(AiaoRxSync);
  const allRepos: RepoSyncInfo[] = [];

  // 系统表跟随库级配置会被判成能拉取，它们是不记变更日志的本地簿记表，远端日志里永远没有它们的行（US-236）
  for (const EntityClass of rx.config.entities.filter(Entity => !isSystemEntity(Entity))) {
    const metadata = getEntityMetadata(EntityClass);
    const syncType = getSyncType(metadata, rx.entitySync);

    // 跳过口径从内联的 `none | local` 换成能力矩阵，与单仓/级联路径同源
    if (!getSyncCapability(syncType).pull) continue;

    // filter 同步类型需要逐仓库处理，不参与批量；点了名的除外
    const scopeKey = `${metadata.namespace}:${metadata.name}`;
    if (syncType === 'filter' && !scope.only?.has(scopeKey)) continue;

    if (scope.excluded.has(scopeKey) || (scope.only && !scope.only.has(scopeKey))) continue;

    const repoSync = await getOrCreateSyncRecord(
      repoSyncRepo,
      {
        namespace: metadata.namespace,
        entity: metadata.name,
        branchId,
        syncType
      },
      () => instantiateSyncRecord(sm)
    );

    if (scope.bucketed.has(scopeKey)) continue;

    // 批量是枚举路径 —— 被关掉的仓库跳过而不是让整批失败
    if (!isRepositorySyncEnabled(repoSync)) continue;

    allRepos.push({
      namespace: metadata.namespace,
      entity: metadata.name,
      syncId: repoSync.id,
      repoSync,
      lastPullRemoteChangeId: repoSync.lastPullRemoteChangeId ?? 0,
      syncType,
      filter: scope.filters.get(scopeKey)
    });
  }

  if (allRepos.length === 0) {
    return {
      pulled: 0,
      pulledRecords: 0,
      compacted: 0,
      applied: 0,
      hasMore: false,
      conflictsResolved: 0,
      conflictsDeferred: 0,
      persistedProgress: false,
      historyInvalidated: false,
      failures: []
    };
  }

  const settled = await settleInheritedWatermarks(
    sm,
    remoteAdapter,
    branchId,
    allRepos.map(repo => repo.repoSync)
  );
  for (const [index, repo] of allRepos.entries()) {
    repo.repoSync = settled[index];
    repo.lastPullRemoteChangeId = settled[index].lastPullRemoteChangeId ?? 0;
  }

  // 2. 构建依赖图获取拓扑排序（父→子）
  const entityMetadatas = rx.config.entities.map(e => getEntityMetadata(e));
  const graph = buildDependencyGraph(entityMetadatas);
  const sortedRepos = topologicalSortForPull(graph);

  // 按拓扑顺序排列 allRepos
  const inPullOrder = (repos: readonly RepoSyncInfo[]): RepoSyncInfo[] => {
    const repoMap = new Map(repos.map(r => [`${r.namespace}:${r.entity}`, r]));
    return sortedRepos.map(sr => repoMap.get(`${sr.namespace}:${sr.entity}`)).filter(r => r !== undefined);
  };
  const orderedRepos = inPullOrder(allRepos);

  // 3. 单次请求获取所有变更
  const totalLimit = limit * orderedRepos.length;
  let allRemoteChanges: RemoteChange[];

  const batchRequests: PullBatchRequest[] = orderedRepos.map(r => ({
    namespace: r.namespace,
    entity: r.entity,
    sinceId: r.lastPullRemoteChangeId
  }));

  const pullPage = (repo: RepoSyncInfo, sinceId: number): Promise<RemoteChange[]> =>
    pullAncestorBranchChanges(
      remoteAdapter,
      { namespace: repo.namespace, entity: repo.entity, sinceId, limit, filter: repo.filter },
      branchIds
    );
  // 一次查询按 id 截出来的，各仓库天然截到同一处；批量请求带不了行级条件
  const singleQuery = remoteAdapter.pullChangesBatch !== undefined && orderedRepos.every(repo => !repo.filter);
  if (singleQuery) {
    allRemoteChanges = await remoteAdapter.pullChangesBatch!(batchRequests, totalLimit, branchIds);
  } else {
    // 降级方案：逐实体拉取，避免 MIN(sinceId) 导致水位线差异时的巨量冗余数据。
    // 「逐祖先分支拉 + 按仓库全局排序后截断」的口径与单仓路径共用同一份实现，
    // 见 pullAncestorBranchChanges 的 @remarks
    const perRepo = await Promise.all(orderedRepos.map(repo => pullPage(repo, repo.lastPullRemoteChangeId)));
    allRemoteChanges = commonPrefix(perRepo, limit);
  }
  const through = allRemoteChanges.reduce((last, { id }) => Math.max(last, id), 0);

  // 外键成环（US-038）：一页在环中间截断时，环内引用的另一半既不在本页也不在本地，提交时会撞外键——续拉补齐。
  // 全部在事务之前做完，事务里只有本地工作
  allRemoteChanges = await closeCycleReferences(
    graph,
    allRemoteChanges,
    new Map(orderedRepos.map(repo => [`${repo.namespace}:${repo.entity}`, repo.lastPullRemoteChangeId])),
    {
      fetchAfter: (repository, sinceId) =>
        remoteAdapter.pullChangesBatch ?
          remoteAdapter.pullChangesBatch([{ ...repository, sinceId }], limit, branchIds)
        : pullAncestorBranchChanges(remoteAdapter, { ...repository, sinceId, limit }, branchIds),
      existingIds: (repository, ids) => existingLocalIds(sm, localAdapter, repository, ids)
    }
  );

  // 要删的父行下面还挂着没离开的本地行时，把它们的变更补拉到这条删除为止，放进同一个事务
  const endangered = (changes: readonly RemoteChange[]) =>
    findEndangeredRows(rx.config.entities, EntityClass => localAdapter.getRepository(EntityClass), changes);
  const departures = await closeDepartures(
    graph,
    {
      members: new Map(
        orderedRepos.map(repo => [repositoryKey(repo), { repo, sinceId: repo.lastPullRemoteChangeId }] as const)
      ),
      changes: allRemoteChanges,
      complete: singleQuery
    },
    {
      endangered,
      open: repository => openJoiningRepository(sm, { remoteAdapter, repoSyncRepo, branchId, scope }, repository),
      fetchThrough: (repo, sinceId, throughId) =>
        pullThrough(afterId => pullPage(repo, afterId), { sinceId, throughId, limit })
    }
  );
  allRemoteChanges = departures.changes;

  // 4. 按实体分组
  const changesByEntity = new Map<string, RemoteChange[]>();
  for (const change of allRemoteChanges) {
    const key = `${change.namespace}:${change.entity}`;
    if (!changesByEntity.has(key)) changesByEntity.set(key, []);
    changesByEntity.get(key)!.push(change);
  }
  // 过滤已处理的变更（按实体水位线过滤）
  const newChangesOf = (repo: RepoSyncInfo): RemoteChange[] =>
    (changesByEntity.get(`${repo.namespace}:${repo.entity}`) ?? []).filter(c => c.id > repo.lastPullRemoteChangeId);
  // 是否还有更多数据：使用每个实体的 limit 而非全量。临时带进来的仓库不算，它剩下的由它自己那次拉取管
  const hasMore = orderedRepos.some(repo => newChangesOf(repo).length >= limit);
  const page: CutPage = {
    graph,
    changes: allRemoteChanges,
    through,
    branchIds,
    clientId: rx.context.clientId,
    changeRepo: localAdapter.getRepository(AiaoRxChange),
    endangered: () => endangered(allRemoteChanges)
  };
  if (hasMore && attempt.canGrow && (await leavesOwnBehind(page))) return undefined;

  // 本机对这一页里的行推过、而这一页里没有的变更：别人更早的值不能盖掉它们
  const reach = await ownChangeReach(sm, branchIds);
  const missingOwn = new Map<string, RemoteChange[]>();
  for (const repo of [...orderedRepos, ...departures.joined]) {
    const key = `${repo.namespace}:${repo.entity}`;
    const { namespace, entity } = repo;
    const lookup =
      lookups.get(`${branchId}:${key}`) ??
      new OwnChangeLookup({
        changeRepo: localAdapter.getRepository(AiaoRxChange),
        clientId: rx.context.clientId,
        branchIds,
        readAfter: sinceId => pullAncestorBranchChanges(remoteAdapter, { namespace, entity, sinceId, limit }, branchIds)
      });
    lookups.set(`${branchId}:${key}`, lookup);
    missingOwn.set(key, await lookup.missingFrom(changesByEntity.get(key) ?? []));
  }

  // 外键指向的父行已经删掉、远端把外键置空了的，照着置空（日志里没有这一笔）
  const withoutDeletedParents = await settleDeletedParents(deletedParentSource(sm, localAdapter, remoteAdapter), [
    ...allRemoteChanges,
    ...[...missingOwn.values()].flat()
  ]);
  for (const [key, changes] of changesByEntity) changesByEntity.set(key, changes.map(withoutDeletedParents));
  for (const [key, changes] of missingOwn) missingOwn.set(key, changes.map(withoutDeletedParents));

  // 远端交回了变更：落库之前确认远端还是入口核对过的那一个（fetchAll 跑到这一轮时远端可能已被重建），
  // 对不上就停，这一轮一行不写、水位线不动。什么都没交回时没有要证明出处的数据，不多打这一次远端。
  if (allRemoteChanges.length > 0) await sm.verifyRemoteBackend();

  // 5. 按拓扑顺序处理每个实体的变更
  let totalPulled = 0;
  // 一个事务可能跨几个实体，记录在整轮里一起数
  const pulledRecords = new AiaoRxChangeRecordTally();
  let totalCompacted = 0;
  let totalApplied = 0;
  let conflicts: readonly Conflict[] = [];
  // 恒 0：MERGE / DEFER 在 resolveConflictsAndBuildActions 里整轮抛错回滚，
  // 走不到累加路径（见 conflict.ts 对运行时可应用范围的说明）。
  // 保留这个字段是为了与 pullWithBulkSync 路径的返回结构对齐。
  const totalConflictsDeferred = 0;
  const clientId = rx.context.clientId;
  // 调用方给了就用调用方的：此前这里写死 LWW，同一个自定义策略走 pullRepository 生效、
  // 走 pull() 默认的批量路径静默失效，两条路径对同一份冲突给出不同结果。
  const conflictResolver = conflictResolverOption === undefined ? new LWWConflictResolver() : conflictResolverOption;

  // 整批仓库的应用与水位线推进必须在**一个**事务里。
  //
  // 否则第 k 个仓库失败时，前 k-1 个的数据已落库、`AiaoRxSync` 水位线也已前移：
  // 重试会从新水位线继续，中间那段变更既不重放也不告警，静默消失。
  // 事务内的读写一律经 executor —— 持有它才算在本事务内（C2）。
  //
  // 注意：远端拉取（pullChangesBatch / pullChanges）在事务之前就已完成，
  // 事务里只有本地工作，不会把网络往返圈进事务窗口。
  const transaction = localAdapter.transaction(async executor => {
    // 拉取期间实例可能换挂到了可写检出位：本事务落在那套表上就一行都不写，水位线也不动（US-314 B1.4）
    assertSyncOnMainCheckout(executor.tableSet, 'pull');
    // 仓库必须在事务体**内**经 executor 获取。事务外取到的句柄绑定在适配器上，
    // 其读写会重新排队并排在自己这个事务后面（队列并发度 1）—— 翻转后即永久挂起。
    const changeRepo = executor.getRepository(AiaoRxChange);
    const txRepoSyncRepo = executor.getRepository(AiaoRxSync);
    // 各仓库要落库的改动合成一次写入：父表与子表分两次写的话，删除旧父行会先把还没挪走的子行级联带走，
    // 随后子表的更新落空、不报错。合在一起，由重放次序保证子行先离开、父行再删
    const applyTogether = createEmptyActions();
    const pendingScope = new PendingScope(rx, executor, branchId);

    for (const repo of inPullOrder([...orderedRepos, ...departures.joined])) {
      const filteredChanges = newChangesOf(repo);
      if (filteredChanges.length === 0) {
        // 新分支接过来的进度在这条分支上核对过了：记下拉取时间，下一次不再核对
        if (!repo.repoSync.lastPulledAt && repo.lastPullRemoteChangeId > 0) {
          repo.repoSync = await txRepoSyncRepo.update(repo.repoSync, {
            lastPulledAt: new Date(),
            updatedAt: new Date()
          });
        }
        continue;
      }

      totalPulled += filteredChanges.length;
      pulledRecords.add(filteredChanges);

      const EntityClass = entityClassOf(sm, repo);
      pendingScope.arrivals.set(EntityClass, filteredChanges);
      pendingScope.positions.set(EntityClass, repo.lastPullRemoteChangeId);
      const otherChanges = await preparePulledChanges(changeRepo, filteredChanges, clientId);

      // 压缩并应用他人的变更
      if (otherChanges.length > 0) {
        const missing = missingOwn.get(`${repo.namespace}:${repo.entity}`) ?? [];
        const actionEntries = await entriesOverOwn({
          changeRepo,
          EntityType: EntityClass,
          rows: () => executor.getRepository(EntityClass),
          changes: otherChanges,
          foreign: otherChanges,
          own: [...ownAmong(filteredChanges, otherChanges), ...missing],
          reach,
          lastPushedChangeId: repo.repoSync.lastPushedChangeId ?? null
        });
        totalCompacted += otherChanges.length - actionEntries.filter(entry => !writesNothing(entry)).length;

        await repeatDeletes(pendingScope, EntityClass, otherChanges);
        const pendingLocalChanges = await queryPendingLocalChanges(
          changeRepo,
          repo.namespace,
          repo.entity,
          branchId,
          repo.repoSync.lastPushedChangeId ?? null,
          [...new Set(actionEntries.map(entry => entry.entityId))]
        );

        const resolved = await resolveConflictsAndBuildActions(actionEntries, pendingLocalChanges, {
          changeRepo,
          conflictResolver,
          dispatchEvent: (event: AiaoRxEvent) => rx.dispatchEvent(event),
          repoLabel: `${repo.namespace}:${repo.entity}`,
          localClientId: rx.context.clientId,
          foreignChanges: conflictResolverOption === undefined ? otherChanges : undefined,
          clearable: pendingScope.clearableOf(EntityClass),
          fit: (merges, plain) =>
            fitMerges(pendingScope, {
              EntityClass,
              entries: actionEntries,
              merges,
              batches: [applyTogether, plain],
              pulled: otherChanges
            })
        });
        const { applyActions } = resolved;
        reportConflicts(pendingScope, EntityClass, resolved.conflicts);

        appendActions(applyTogether, applyActions);
      }

      // 更新水位线（reduce 求最大值，避免 Math.max(...arr) 在超大数组上栈溢出）
      const maxRemoteId = filteredChanges.reduce((max, c) => (c.id > max ? c.id : max), filteredChanges[0].id);
      repo.repoSync = await txRepoSyncRepo.update(repo.repoSync, {
        lastPullRemoteChangeId: maxRemoteId,
        lastPulledAt: new Date(),
        updatedAt: new Date()
      });
    }

    const superseded = await settleParents(pendingScope, applyTogether);
    conflicts = [...pendingScope.conflicts.values()];
    const isJoinable = hasMore && attempt.canGrow;
    if (isJoinable && (await takesWrittenAlong(roundOf(pendingScope, applyTogether)))) rejoinPage(attempt);
    const lastRemoteId = [...changesByEntity.values()].flat().reduce((max, { id }) => Math.max(max, id), 0);
    await markLocalChangesSuperseded(changeRepo, superseded, lastRemoteId);
    await dropEchoes(pendingScope, applyTogether);
    totalApplied = countActions(applyTogether);
    if (totalApplied > 0) {
      // disableTriggers=true 确保不生成本地 AiaoRxChange 记录
      // disableTriggers=true 压掉的是变更日志行，不是工作树单元：FR-046 要求拉取
      // 照样落一个 origin='remote_sync' 的单元，所以挂载点 2 从 actions 派生，不看日志。
      declareTrustedWrite(executor, {
        file: 'pull-batch.ts',
        symbol: 'pullBatchOnce',
        intent: TrustedWriteIntent.remote_sync
      });
      attempt.cut = hasMore;
      await executor.mergeChanges(applyTogether, undefined, true);
    }
    declareRestatements(pendingScope);
  });
  const summarize = (): PullResult => ({
    pulled: totalPulled,
    pulledRecords: pulledRecords.count,
    compacted: totalCompacted,
    applied: totalApplied,
    hasMore,
    conflictsResolved: conflicts.length,
    conflictsDeferred: totalConflictsDeferred,
    // 整批在同一个事务里：只要拉到过变更，水位线（以及 remoteId 回填）就已随事务提交，
    // 因此 `totalPulled > 0` 等价于「已有写入落库」，与 applied 是否为 0 无关。
    persistedProgress: totalPulled > 0,
    // 只有真正 merge 进实体表才会让 undo 历史边界失效；全被压缩抵消的批次不算。
    historyInvalidated: totalApplied > 0,
    failures: []
  });
  await settleCommitted(transaction, () => {
    attempt.cut = false;
    record(summarize());
    announceConflicts(rx, conflicts);
  });
  return summarize();
}

/**
 * 打开一个本来不在这一轮里、要跟着一起落库的仓库
 *
 * @returns 拉不了的交回 `undefined`：这一次不许拉的、同步关着的、只在本地的，以及按区同步的（它的变更不在通用日志里）
 */
async function openJoiningRepository(
  sm: SyncManager,
  context: {
    readonly remoteAdapter: AiaoRxAdapterRemoteBase;
    readonly repoSyncRepo: IRepository<typeof AiaoRxSync>;
    readonly branchId: string;
    readonly scope: PullBatchScope;
  },
  repository: RepositoryIdentifier
): Promise<RepoSyncInfo | undefined> {
  const { namespace, entity } = repository;
  const key = repositoryKey(repository);
  if (context.scope.excluded.has(key) || context.scope.bucketed.has(key)) return undefined;
  const EntityClass = entityClassOf(sm, repository);
  if (isSystemEntity(EntityClass)) return undefined;
  const metadata = getEntityMetadata(EntityClass);
  const syncType = getSyncType(metadata, sm.rx.entitySync);
  if ((await resolvePullIneligibility(sm.rx, namespace, entity, syncType)) !== undefined) return undefined;
  const scoped = context.remoteAdapter as unknown as Partial<ScopedSyncAdapter>;
  if ((await scoped.getEntitySyncInfo?.(namespace, entity))?.bucketed) return undefined;
  const opened = await getOrCreateSyncRecord(
    context.repoSyncRepo,
    { namespace, entity, branchId: context.branchId, syncType },
    () => instantiateSyncRecord(sm)
  );
  const [repoSync] = await settleInheritedWatermarks(sm, context.remoteAdapter, context.branchId, [opened]);
  return {
    namespace,
    entity,
    syncId: repoSync.id,
    repoSync,
    lastPullRemoteChangeId: repoSync.lastPullRemoteChangeId ?? 0,
    syncType,
    filter: resolveConfiguredFilter(sm.rx, metadata, syncType)
  };
}

function entityClassOf(sm: SyncManager, repository: RepositoryIdentifier): EntityType {
  const EntityClass = sm.rx.config.entities.find(entity => {
    const metadata = getEntityMetadata(entity);
    return metadata.namespace === repository.namespace && metadata.name === repository.entity;
  });
  if (!EntityClass) throw new AiaoRxError(`Entity not found: ${repository.namespace}:${repository.entity}`);
  return EntityClass;
}

/** 本地已有这些行中的哪些（拉取补齐环内引用用，US-038） */
async function existingLocalIds(
  sm: SyncManager,
  localAdapter: Awaited<ReturnType<SyncManager['getLocalRepositories']>>['adapter'],
  repository: RepositoryIdentifier,
  ids: readonly string[]
): Promise<ReadonlySet<string>> {
  const rows = await localAdapter.getRepository(entityClassOf(sm, repository)).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...ids] }] }
  });
  return new Set(rows.map(row => String((row as { id: unknown }).id)));
}
