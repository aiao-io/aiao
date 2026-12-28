/**
 * @fileoverview 仓库级别的拉取（pull）操作
 *
 * 在仓库（实体类型）级别提供细粒度的拉取控制，
 * 支持通过依赖图分析的级联同步。
 */

import {
  type AiaoRx,
  AiaoRxChange,
  AiaoRxDependencyFailedError,
  AiaoRxError,
  type AiaoRxEvent,
  AiaoRxPartialSyncError,
  AiaoRxSync,
  type Conflict,
  declareTrustedWrite,
  type EntityType,
  getEntityMetadata,
  getOrCreateSyncRecord,
  getSyncConfig,
  getSyncType,
  LWWConflictResolver,
  type PullRepositoryOptions,
  type PullRepositoryResult,
  type PullResult,
  RemoteChange,
  type RepositoryIdentifier,
  repositoryKey,
  RepositorySyncBeginEvent,
  RepositorySyncCompleteEvent,
  RepositorySyncErrorEvent,
  resolvePullIneligibility,
  settleCommitted,
  type SyncFailure,
  TrustedWriteIntent
} from '@aiao/rx';
import { getAncestorBranchIds } from './branch-utils.js';
import type { PullSyncInfo } from './bucket-exchange.js';
import { pullBucketedRepositoryIfSupported } from './bucketed-pull.js';
import { findBlockingDependency } from './cascade-blocking.js';
import { AiaoRxChangeRecordTally } from './change-record-tally.js';
import { buildDependencyGraph, type DependencyCycle, type DependencyGraph } from './dependency-graph.js';
import { AiaoRxForeignKeyCycleError } from './foreign-key-cycle-error.js';
import { adoptOldForks, settleInheritedWatermarks } from './fork-watermark.js';
import { entriesOverOwn, ownAmong, OwnChangeLookup, ownChangeReach } from './own-later-changes.js';
import { takesWrittenAlong } from './pending-children.js';
import { dropEchoes } from './pending-echoes.js';
import { fitMerges } from './pending-fit.js';
import { hasHeld } from './pending-held.js';
import { announceConflicts, reportConflicts } from './pending-lost.js';
import { declareRestatements, settleParents } from './pending-parents.js';
import { PendingScope, roundOf } from './pending-scope.js';
import { pullAncestorBranchChanges } from './pull-ancestor-changes.js';
import { pullBatch } from './pull-batch.js';
import {
  countActions,
  markLocalChangesSuperseded,
  queryPendingLocalChanges,
  resolveConflictsAndBuildActions,
  rewritePendingChanges,
  writesNothing
} from './pull-conflict-utils.js';
import { leavesOwnBehind, pageAttempt, rejoinPage, settlePage } from './pull-cut-page.js';
import { cycleMemberPullDetail } from './pull-cycle.js';
import { deletedParentSource, settleDeletedParents } from './pull-deleted-parents.js';
import { findEndangeredRows } from './pull-departures.js';
import { repeatDeletes } from './pull-returned-rows.js';
import { preparePulledChanges } from './pull-round.js';
import { instantiateSyncRecord, settleRemoteBackend } from './remote-backend.js';
import type { ScopedSyncAdapter } from './scoped-sync.js';
import { resolveCascadeFilter, resolveConfiguredFilter } from './sync-filter.js';
import { assertPullLimit, assertSyncOnMainCheckout } from './sync-manager.utils.js';
import type { SyncManager } from './SyncManager.js';
import { topologicalSortForPull } from './topological-sort.js';

// 类型单一来源在 VersionManager.interface.ts（对外导出的那一份）；
// 这里只做转发，避免两份定义各自漂移。
export type { PullRepositoryOptions, PullRepositoryResult };

/**
 * 仓库级「零进度」基线：跳过或失败前一条都没落库时用它填充计数字段
 *
 * 用函数而非共享常量：`failures` 是可变数组，共享同一份引用会让不同仓库的
 * 结果互相串改。
 */
function emptyRepositoryProgress(): Omit<PullRepositoryResult, 'repository'> {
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

/**
 * 从中断错误里取出仓库级的部分进度。
 *
 * 结构化校验而非直接断言类型：`AiaoRxPartialSyncError` 的 `result` 是泛型，
 * 拿一个 `as PullRepositoryResult` 硬转会在别处抛出别的形状时静默出错。
 *
 * @internal
 */
export function partialRepositoryProgressOf(error: Error): PullRepositoryResult | undefined {
  if (!(error instanceof AiaoRxPartialSyncError)) return undefined;
  const result: unknown = error.result;
  if (!result || typeof result !== 'object') return undefined;
  const candidate = result as Partial<PullRepositoryResult>;
  return typeof candidate.applied === 'number' && typeof candidate.persistedProgress === 'boolean' ?
      (candidate as PullRepositoryResult)
    : undefined;
}

/**
 * 默认拉取仓库选项
 */
const DEFAULT_PULL_REPOSITORY_OPTIONS: Required<Omit<PullRepositoryOptions, 'filter' | 'conflictResolver'>> &
  Pick<PullRepositoryOptions, 'filter' | 'conflictResolver'> = {
  limit: 1000,
  fetchAll: false,
  includeRelated: true,
  filter: undefined,
  conflictResolver: undefined
};

/**
 * 这一轮已经问到的远端登记信息里，逐仓拉取要用的那一位（US-236）
 *
 * @internal
 */
export type RemoteSyncInfoHint = PullSyncInfo;

/**
 * 为单个仓库拉取变更
 *
 * @param sm - SyncManager 实例
 * @param namespace - 实体命名空间
 * @param entity - 实体名称
 * @param options - 拉取选项
 * @param syncInfo - 这一轮已经问到的远端登记信息（`pull()` 一轮问一次，US-236）；不给时自己问。只用于这一个仓库，
 *   级联拉取的其他仓库照旧各自判
 * @returns 拉取结果
 *
 * @example
 * ```ts
 * // 在不进行级联的情况下拉取 Todo 仓库
 * const result = await pullRepository(sm, 'public', 'Todo', {
 *   includeRelated: false
 * });
 *
 * // 拉取 Todo 及其所有依赖项（如 User）
 * const result = await pullRepository(sm, 'public', 'Todo', {
 *   includeRelated: true
 * });
 * ```
 */
export async function pullRepository(
  sm: SyncManager,
  namespace: string,
  entity: string,
  options?: PullRepositoryOptions,
  syncInfo?: RemoteSyncInfoHint
): Promise<PullRepositoryResult> {
  assertPullLimit(options?.limit, 'pullRepository');
  const opts = { ...DEFAULT_PULL_REPOSITORY_OPTIONS, ...options };
  const rx = sm.rx;

  // 触发开始事件
  rx.dispatchEvent(new RepositorySyncBeginEvent('pull', namespace, entity, opts.includeRelated));

  try {
    const result = await _pullRepositoryImpl(sm, namespace, entity, opts, syncInfo);

    // 触发完成事件
    rx.dispatchEvent(
      new RepositorySyncCompleteEvent('pull', namespace, entity, {
        pulled: result.pulled,
        compacted: result.compacted,
        conflictsResolved: result.conflictsResolved,
        conflictsDeferred: result.conflictsDeferred
      })
    );

    return result;
  } catch (error) {
    // 触发错误事件
    rx.dispatchEvent(new RepositorySyncErrorEvent('pull', namespace, entity, error as Error));
    throw error;
  }
}

/**
 * pullRepository 的内部实现
 */
async function _pullRepositoryImpl(
  sm: SyncManager,
  namespace: string,
  entity: string,
  opts: typeof DEFAULT_PULL_REPOSITORY_OPTIONS,
  syncInfo: RemoteSyncInfoHint | undefined
): Promise<PullRepositoryResult> {
  // 验证仓库是否存在
  const EntityType = sm.rx.config.entities.find(e => {
    const meta = getEntityMetadata(e);
    return meta.namespace === namespace && meta.name === entity;
  });

  if (!EntityType) {
    throw new AiaoRxError(`Entity not found: ${namespace}:${entity}`);
  }

  const metadata = getEntityMetadata(EntityType);

  // 检查同步类型（支持全局配置回退）。资格判定与级联路径共用 `resolvePullIneligibility`，
  // 避免两条路径各写一份而漂移。
  // 同一处叠加 `AiaoRxSync.enabled` —— 显式点名单个仓库时抛错而非静默跳过，
  // 与 syncType 不合格时的行为一致；批量枚举路径（pullBatch）才是跳过。
  const syncType = getSyncType(metadata, sm.rx.entitySync);
  const ineligible = await resolvePullIneligibility(sm.rx, namespace, entity, syncType);

  if (ineligible) {
    throw new AiaoRxError(`Cannot pull repository ${namespace}:${entity}: ${ineligible}.`);
  }

  // 对于 Filter 同步类型，调用方没给 filter 时从配置中提取 filter 函数并执行
  const effectiveFilter = opts.filter ?? resolveConfiguredFilter(sm.rx, metadata, syncType);

  // 创建带有 filter 的选项
  const optsWithFilter = { ...opts, filter: effectiveFilter };

  // 处理级联拉取：登记信息只答这一个仓库，级联的其他仓库各自判
  if (opts.includeRelated) {
    return await pullWithCascade(sm, namespace, entity, optsWithFilter);
  }

  // 单仓库拉取（传递 filter）
  return await pullSingleRepository(sm, namespace, entity, optsWithFilter, syncInfo);
}

/**
 * 级联拉取（包含依赖）
 *
 * @internal
 */
async function pullWithCascade(
  sm: SyncManager,
  namespace: string,
  entity: string,
  options: typeof DEFAULT_PULL_REPOSITORY_OPTIONS
): Promise<PullRepositoryResult> {
  // 构建依赖图
  const entities = sm.rx.config.entities.map(e => getEntityMetadata(e));
  const graph = buildDependencyGraph(entities);

  // 预构建 entityMap 避免循环内重复查找
  const entityMap = new Map<string, (typeof sm.rx.config.entities)[number]>(
    sm.rx.config.entities.map(e => {
      const m = getEntityMetadata(e);
      return [`${m.namespace}:${m.name}`, e];
    })
  );

  // 获取拓扑排序（顺序：父 -> 子）
  const sortedRepos = topologicalSortForPull(graph);

  // 查找目标仓库及其依赖项
  const targetKey = `${namespace}:${entity}`;
  const dep = graph.get(targetKey);

  if (!dep) {
    throw new AiaoRxError(`Repository ${namespace}:${entity} not found in dependency graph`);
  }

  // 收集所有需要拉取的仓库（目标 + 其依赖）
  const reposToPull = new Set<string>([targetKey]);
  const collectDependencies = (key: string): void => {
    const d = graph.get(key);
    if (!d) return;

    for (const parent of d.dependsOn) {
      const parentKey = `${parent.namespace}:${parent.entity}`;
      if (!reposToPull.has(parentKey)) {
        reposToPull.add(parentKey);
        collectDependencies(parentKey);
      }
    }
  };

  collectDependencies(targetKey);

  // 过滤排序列表，只包含需要拉取的仓库
  const orderedRepos = sortedRepos.filter(repo => {
    const key = `${repo.namespace}:${repo.entity}`;
    return reposToPull.has(key);
  });

  // 按顺序拉取仓库并处理错误
  const results: PullRepositoryResult[] = [];
  const failures: SyncFailure[] = [];
  const failedRepos = new Map<string, Error>();

  for (let index = 0; index < orderedRepos.length;) {
    // 外键成环的仓库在排序里连续排列（US-038）：整个环放进同一个本地事务拉，提交时环内的引用都在
    const cycle = graph.get(repositoryKey(orderedRepos[index]))?.cycle;
    let end = index + 1;
    while (cycle && end < orderedRepos.length && graph.get(repositoryKey(orderedRepos[end]))?.cycle === cycle) end += 1;
    const unit = orderedRepos.slice(index, end);
    const unitResults =
      cycle && unit.length > 1 ?
        await pullCycleUnit(sm, graph, { cycle, members: unit, targetKey }, options, failedRepos)
      : [await pullCascadeNode(sm, graph, entityMap, orderedRepos[index], options, failedRepos)];
    index = end;

    for (const result of unitResults) {
      results.push(result);
      // 按策略跳过（`skipped` 且 `success`）不算失败：既不进失败清单，也不阻断下游
      if (result.error) {
        failedRepos.set(repositoryKey(result.repository), result.error);
        failures.push({ repository: result.repository, error: result.error });
      }
    }
  }

  // 返回目标仓库结果，并附带相关仓库的结果
  const targetResult = results.find(r => r.repository.namespace === namespace && r.repository.entity === entity);
  if (!targetResult) {
    throw new AiaoRxError(`Internal error: target repository result not found`);
  }

  targetResult.relatedResults = results.filter(r => r !== targetResult);
  // 目标仓的 `failures` 是整次级联的聚合（含目标仓自身）；
  // `relatedResults` 里每一项的 `failures` 只覆盖它自己那一次子调用
  targetResult.failures = failures;

  // 级联里依赖仓的落库与实体改写同样是本次 pull 的成果。
  // 目标仓自己 applied=0 不代表整次调用没写过东西 —— 两个信号必须跨全部仓库取并集，
  // 否则调用方（SyncManager）会漏清 undo 历史、或误判「什么都没发生」。
  for (const related of targetResult.relatedResults) {
    targetResult.persistedProgress ||= related.persistedProgress;
    targetResult.historyInvalidated ||= related.historyInvalidated;
  }

  // 目标仓没同步成功就必须 reject —— 此前依赖失败时只把目标仓包成
  // `skipped: 'Dependency failed'` 然后 **resolve**，调用方拿到的是一个成功的
  // Promise，而目标仓一条都没拉。
  //
  // 根因取失败清单里的第一条（最上游那个真错误），而不是目标仓身上那层
  // 「被依赖阻断」的合成错误。只有「一条失败且没有任何落库」时才裸抛：
  // 其余情况必须连同聚合结果（含 relatedResults 与 failures）一起交出去，
  // 否则依赖仓已提交的那部分会随着裸抛一起消失。
  const [rootFailure] = failures;
  if (!targetResult.success && rootFailure) {
    if (!targetResult.persistedProgress && failures.length === 1) throw rootFailure.error;
    throw new AiaoRxPartialSyncError<PullRepositoryResult>(targetResult, rootFailure.error);
  }

  return targetResult;
}

/** 级联拉取里一起拉的一个外键环 */
interface PullCycleUnit {
  readonly cycle: DependencyCycle;
  /** 环上本次要拉的仓库，父先子后 */
  readonly members: readonly RepositoryIdentifier[];
  /** 这次级联的目标仓库：环内的进度记在它身上 */
  readonly targetKey: string;
}

/**
 * 级联拉取里的一个外键环：环上的仓库放进同一个本地事务（US-038）
 *
 * @returns 每个成员一条结果；这一轮的进度记在目标仓库上（目标不在环内时记在第一个成员上），其余成员计数为 0
 *
 * @remarks
 * 逐仓各开一个事务时，先提交的那个仓库引用着另一个仓库还没落库的行，提交时撞外键（本地外键延迟到提交检查）。
 * 这里改走批量拉取、只拉环上的仓库：一轮一个事务，页在环中间截断时续拉补齐（{@link closeCycleReferences}）。
 * 环外的依赖失败时整个环被阻断；环上有按条件或按区同步的成员时以 `pull-unsupported-member` 失败。
 */
async function pullCycleUnit(
  sm: SyncManager,
  graph: DependencyGraph,
  unit: PullCycleUnit,
  options: typeof DEFAULT_PULL_REPOSITORY_OPTIONS,
  failedRepos: ReadonlyMap<string, Error>
): Promise<PullRepositoryResult[]> {
  const memberKeys = new Set(unit.members.map(repositoryKey));
  const blocked = unit.members
    .map(repo => findBlockingDependency(graph, repositoryKey(repo), failedRepos, 'dependsOn'))
    .find(block => block !== undefined && !memberKeys.has(repositoryKey(block.dependency)));
  if (blocked) {
    return unit.members.map(repo => ({
      ...emptyRepositoryProgress(),
      repository: repo,
      success: false,
      skipped: `dependency ${repositoryKey(blocked.dependency)} failed`,
      error: new AiaoRxDependencyFailedError(repo, blocked.dependency, blocked.cause)
    }));
  }

  const unsupported = await findUnsupportedCycleMember(sm, unit.members);
  if (unsupported) {
    return unit.members.map(repo => {
      const error = new AiaoRxForeignKeyCycleError(repo, unit.cycle, 'pull-unsupported-member', unsupported.detail);
      return {
        ...emptyRepositoryProgress(),
        repository: repo,
        success: false,
        error,
        failures: [{ repository: repo, error }]
      };
    });
  }

  const owner = memberKeys.has(unit.targetKey) ? unit.targetKey : repositoryKey(unit.members[0]);
  try {
    const progress = await pullBatch(sm, {
      limit: options.limit,
      fetchAll: options.fetchAll,
      ...(options.conflictResolver ? { conflictResolver: options.conflictResolver } : {}),
      onlyRepositories: memberKeys
    });
    return unit.members.map(repo =>
      repositoryKey(repo) === owner ?
        { ...progress, failures: [], repository: repo, success: true }
      : { ...emptyRepositoryProgress(), repository: repo, success: true }
    );
  } catch (error) {
    // fetchAll 后一轮失败时前几轮已经落库、水位线已推进（`AiaoRxPartialSyncError` 带着这段进度）：与成功时一样记在
    // 目标仓库上。铺成空进度，SyncManager 就判定历史没有失效、不推进撤销边界，撤销会与已落库的远端数据分叉
    const normalized = error instanceof Error ? error : new Error(String(error));
    const cause = normalized instanceof AiaoRxPartialSyncError ? normalized.cause : normalized;
    const committed = partialRepositoryProgressOf(normalized) ?? emptyRepositoryProgress();
    return unit.members.map(repo => ({
      ...(repositoryKey(repo) === owner ? committed : emptyRepositoryProgress()),
      repository: repo,
      success: false,
      error: cause,
      failures: [{ repository: repo, error: cause }]
    }));
  }
}

/**
 * 级联拉取的外键环里第一个让环补不齐的成员与原因（US-038）
 *
 * @param sm - 同步管理器
 * @param members - 环成员
 * @returns 补不齐的成员与原因（见 {@link cycleMemberPullDetail}）；都补得齐时为 `undefined`
 *
 * @remarks
 * 先判本地就能定的（按条件同步、不能拉取、同步关着），再问远端哪些仓库按授权分区同步。
 */
export async function findUnsupportedCycleMember(
  sm: SyncManager,
  members: readonly RepositoryIdentifier[]
): Promise<{ member: RepositoryIdentifier; detail: string } | undefined> {
  for (const member of members) {
    const detail = await cycleMemberPullDetail(sm.rx, member, false);
    if (detail !== undefined) return { member, detail };
  }
  const { adapter: remoteAdapter } = await sm.getRemoteRepositories();
  // 外键环整个走批量日志拉取、不经批读：入口推迟的远端身份核对在问远端之前补上（US-245）
  await settleRemoteBackend(sm);
  const scoped = remoteAdapter as unknown as Partial<ScopedSyncAdapter>;
  if (typeof scoped.getEntitySyncInfo !== 'function') return undefined;
  for (const member of members) {
    if (!(await scoped.getEntitySyncInfo(member.namespace, member.entity)).bucketed) continue;
    const detail = await cycleMemberPullDetail(sm.rx, member, true);
    if (detail !== undefined) return { member, detail };
  }
  return undefined;
}

/**
 * 级联拉取中的单个节点：先过依赖闸门，再过同步资格闸门，最后才真正拉取
 *
 * @internal
 */
async function pullCascadeNode(
  sm: SyncManager,
  graph: DependencyGraph,
  entityMap: ReadonlyMap<string, EntityType>,
  repo: RepositoryIdentifier,
  options: typeof DEFAULT_PULL_REPOSITORY_OPTIONS,
  failedRepos: ReadonlyMap<string, Error>
): Promise<PullRepositoryResult> {
  const repoKey = repositoryKey(repo);

  // pull 只有一趟、且是父先子后，阻断关系恒定沿 `dependsOn`：父拉不下来，
  // 子的外键就没有可指向的行。push 侧删除与写入方向相反，边随动作翻转（见
  // findBlockingDependency 的 @remarks）。
  const blocked = findBlockingDependency(graph, repoKey, failedRepos, 'dependsOn');
  if (blocked) {
    return {
      ...emptyRepositoryProgress(),
      repository: repo,
      success: false,
      skipped: `dependency ${repositoryKey(blocked.dependency)} failed`,
      error: new AiaoRxDependencyFailedError(repo, blocked.dependency, blocked.cause)
    };
  }

  const EntityType = entityMap.get(repoKey);
  // entityMap 与依赖图都由 `config.entities` 构建，节点必然能反查回实体类
  if (!EntityType) {
    throw new AiaoRxError(`Internal error: entity not found for cascade node ${repoKey}`);
  }

  const repoMetadata = getEntityMetadata(EntityType);
  const repoSyncType = getSyncType(repoMetadata, sm.rx.entitySync);

  // 级联节点必须走和单仓路径同一份资格校验，否则 `local` / `none`
  // 的依赖仓会被拿去问远端要数据，绕过它自己声明的同步策略
  // 关联仓被单独关掉时同样跳过 —— 级联不是绕开开关的后门
  const ineligible = await resolvePullIneligibility(sm.rx, repo.namespace, repo.entity, repoSyncType);
  if (ineligible) {
    return { ...emptyRepositoryProgress(), repository: repo, success: true, skipped: ineligible };
  }

  try {
    const result = await pullSingleRepository(sm, repo.namespace, repo.entity, {
      ...options,
      // T039: 为每个实体独立提取 filter
      filter: resolveCascadeFilter(
        repoKey,
        getSyncConfig(repoMetadata, sm.rx.entitySync),
        repoSyncType,
        options.filter
      ),
      includeRelated: false // 防止递归级联
    });
    result.success = true;
    return result;
  } catch (error) {
    // 失败的仓库可能已经提交了前几轮（`AiaoRxPartialSyncError` 带着这段进度），
    // 写死 0 会把已落库的进度抹掉，也把根因藏进「错误里套错误」。
    const normalized = error instanceof Error ? error : new Error(String(error));
    const cause = normalized instanceof AiaoRxPartialSyncError ? normalized.cause : normalized;
    return {
      ...(partialRepositoryProgressOf(normalized) ?? emptyRepositoryProgress()),
      repository: repo,
      success: false,
      error: cause,
      failures: [{ repository: repo, error: cause }]
    };
  }
}

/** 这一页的删除会不会连累还没离开的本地行 */
const endangersLocalRows = async (
  rx: AiaoRx,
  localAdapter: Awaited<ReturnType<SyncManager['getLocalRepositories']>>['adapter'],
  changes: readonly RemoteChange[]
): Promise<boolean> => {
  const rows = await findEndangeredRows(
    rx.config.entities,
    EntityClass => localAdapter.getRepository(EntityClass),
    changes
  );
  return rows.length > 0;
};

/**
 * 用批量拉取走一轮：要离开的子行和父行的删除落在同一个事务里，截在了中间的一页连后面的一起写
 *
 * @param record - 收下这一轮的进度；提交了、没写进持久存储时照样先交给它，再抛错
 */
const pullWithDepartures = async (
  sm: SyncManager,
  repository: RepositoryIdentifier,
  options: typeof DEFAULT_PULL_REPOSITORY_OPTIONS,
  record: (progress: PullResult) => void
): Promise<PullResult> => {
  const key = repositoryKey(repository);
  try {
    const round = await pullBatch(sm, {
      limit: options.limit,
      ...(options.conflictResolver ? { conflictResolver: options.conflictResolver } : {}),
      onlyRepositories: new Set([key]),
      ...(options.filter ? { filters: new Map([[key, options.filter]]) } : {})
    });
    record(round);
    return round;
  } catch (error) {
    if (!(error instanceof AiaoRxPartialSyncError)) throw error;
    record(error.result as PullResult);
    throw error.cause;
  }
};

/**
 * 单仓库拉取（无级联）
 *
 * @internal
 */
async function pullSingleRepository(
  sm: SyncManager,
  namespace: string,
  entity: string,
  options: typeof DEFAULT_PULL_REPOSITORY_OPTIONS,
  syncInfo?: RemoteSyncInfoHint
): Promise<PullRepositoryResult> {
  const rx = sm.rx;

  // 验证远端适配器
  const remoteAdapterName = rx.config.sync?.remote?.adapter;
  if (!remoteAdapterName) {
    throw new AiaoRxError('Remote adapter not configured.');
  }

  const { adapter: remoteAdapter } = await sm.getRemoteRepositories();
  const { adapter: localAdapter } = await sm.getLocalRepositories();
  await adoptOldForks(sm);

  // 获取当前分支。水位线记录仍按当前分支存（`${ns}:${entity}:${branch.id}`），
  // 但拉取范围要覆盖整条祖先链 —— 两者是不同的东西，不能混为一谈。
  const branch = await sm.getCurrentBranch();
  const branchIds = await getAncestorBranchIds(sm, branch.id);

  // 获取或创建 AiaoRxSync 记录
  const repoSyncRepo = localAdapter.getRepository(AiaoRxSync);

  const EntityType = sm.rx.config.entities.find(e => {
    const meta = getEntityMetadata(e);
    return meta.namespace === namespace && meta.name === entity;
  });
  const metadata = getEntityMetadata(EntityType!);
  const syncType = getSyncType(metadata, sm.rx.entitySync);

  const syncRecordKey = { namespace, entity, branchId: branch.id, syncType };
  let repoSync = await getOrCreateSyncRecord(repoSyncRepo, syncRecordKey, () => instantiateSyncRecord(sm));

  const bucketedResult = await pullBucketedRepositoryIfSupported(
    sm,
    remoteAdapter,
    localAdapter,
    EntityType!,
    repoSync,
    namespace,
    entity,
    branch.id,
    options,
    options.filter,
    syncInfo
  );
  if (bucketedResult) return bucketedResult;

  [repoSync] = await settleInheritedWatermarks(sm, remoteAdapter, branch.id, [repoSync]);
  const lastPullRemoteChangeId: number | null = repoSync.lastPullRemoteChangeId;

  // 汇总结果
  let totalPulled = 0;
  // 一个事务可能分在几页里，跨页一起数
  const pulledRecords = new AiaoRxChangeRecordTally();
  let totalCompacted = 0;
  let totalApplied = 0;
  let totalConflictsResolved = 0;
  const totalConflictsDeferred = 0;
  // 每提交一个轮次事务就置位：该轮的 remoteId 回填与水位线推进已经落库，
  // 后续轮次失败时重试必须从新水位线继续，不能对外报「什么都没发生」。
  let persistedProgress = false;
  let hasMore: boolean;
  let lastRemoteChange: RemoteChange | undefined;
  const conflictResolver = options.conflictResolver ?? new LWWConflictResolver();

  const reach = await ownChangeReach(sm, branchIds);
  const ownLookup = new OwnChangeLookup({
    changeRepo: localAdapter.getRepository(AiaoRxChange),
    clientId: rx.context.clientId,
    branchIds,
    readAfter: afterId =>
      pullAncestorBranchChanges(remoteAdapter, { namespace, entity, sinceId: afterId, limit: options.limit }, branchIds)
  });

  const isHolding = await hasHeld(localAdapter.getRepository(AiaoRxChange), branch.id, { namespace, entity });

  // 使用最新值确定起始 ID
  let sinceId = lastPullRemoteChangeId ?? 0;

  /** 见 {@link leavesOwnBehind} */
  const leavesBehind = (changes: readonly RemoteChange[]): Promise<boolean> =>
    leavesOwnBehind({
      graph: buildDependencyGraph(rx.config.entities.map(entity => getEntityMetadata(entity))),
      changes,
      through: changes[changes.length - 1].id,
      branchIds,
      clientId: rx.context.clientId,
      changeRepo: localAdapter.getRepository(AiaoRxChange),
      // 会跟着一起没的，已经先看过了，一行都没有
      endangered: async () => []
    });

  /** 改走批量拉取一轮；交回后面还有没有 */
  const pullTogether = async (): Promise<boolean> => {
    const round = await pullWithDepartures(sm, { namespace, entity }, options, progress => {
      persistedProgress ||= progress.persistedProgress;
      totalPulled += progress.pulled;
      pulledRecords.addStandalone(progress.pulledRecords);
      totalCompacted += progress.compacted;
      totalApplied += progress.applied;
      totalConflictsResolved += progress.conflictsResolved;
    });
    repoSync = await getOrCreateSyncRecord(repoSyncRepo, syncRecordKey, () => instantiateSyncRecord(sm));
    sinceId = repoSync.lastPullRemoteChangeId ?? sinceId;
    return round.hasMore;
  };

  try {
    do {
      // 按仓库和分支过滤拉取变更（支持 filter 条件）
      // 分支范围取整条祖先链，与 pullBatch / pushRepository 同口径：只传当前分支
      // 会让父分支上的变更永远拉不到（分支是 patch 模型，父分支的记录物理上仍归属父分支）。
      // 详见 pullAncestorBranchChanges 的 @remarks。
      const pulledChanges = await pullAncestorBranchChanges(
        remoteAdapter,
        { namespace, entity, sinceId, limit: options.limit, filter: options.filter },
        branchIds
      );

      // 这一页要删的父行下面，本地还挂着别的行：它们可能在这条删除之前就挪走了，只是那个仓库还没拉到。
      // 单独删父行会把它们级联带走，或者被外键挡住；这一轮改走批量拉取，由它把要离开的行带进同一个事务
      // 有先放着没写的，拉不拉得到别人的改动都要再看一遍，批量拉取每次都看
      if (isHolding || (await endangersLocalRows(rx, localAdapter, pulledChanges))) {
        hasMore = await pullTogether();
        continue;
      }

      hasMore = pulledChanges.length >= options.limit;
      if (pulledChanges.length === 0) {
        // 即使没有拉取到变更，也要更新 lastPulledAt 时间戳
        // 这样可以正确记录同步尝试的时间
        await repoSyncRepo.update(repoSync, {
          lastPulledAt: new Date(),
          updatedAt: new Date()
        });
        break;
      }
      // 外键会置空的，上面不算连累：里面有本机推上去的，这一页也不能单独写
      if (hasMore && (await leavesBehind(pulledChanges))) {
        hasMore = await pullTogether();
        continue;
      }

      // 本机对这一页里的行推过、而这一页里没有的变更：别人更早的值不能盖掉它们
      const missing = await ownLookup.missingFrom(pulledChanges);
      // 外键指向的父行已经删掉、远端把外键置空了的，照着置空（日志里没有这一笔）
      const settled = await settleDeletedParents(deletedParentSource(sm, localAdapter, remoteAdapter), [
        ...pulledChanges,
        ...missing
      ]);
      const remoteChanges = pulledChanges.map(settled);
      const missingOwn = missing.map(settled);

      // 入口那次核对之后可能已经隔了好几轮、好几个仓库：远端在这期间被重建，这一轮拉到的就是新库的一段，
      // 游标却按旧库的 id 往前推。落库之前再核对一次，对不上就停，这一轮一行不写、游标不动。
      await sm.verifyRemoteBackend();

      // 记录最后一个远端变更
      lastRemoteChange = remoteChanges[remoteChanges.length - 1];
      sinceId = lastRemoteChange.id;

      // remoteId 回填、实体应用、supersession 标记与水位线推进必须在**一个**事务里。
      //
      // 否则中途失败时前面几步已落库、水位线也可能已前移：重试会从新水位线继续，
      // 中间那段既不重放也不告警，静默消失（对齐 pull-batch.ts 的既有事务化处理）。
      //
      // 注意：远端拉取（上面的 remoteAdapter.pullChanges）在事务之前就已完成，
      // 事务里只有本地写入，不会把网络往返圈进事务窗口。
      let roundApplied = 0;
      let roundCompacted = 0;
      let roundConflicts: readonly Conflict[] = [];
      const attempt = pageAttempt(1);
      const transaction = localAdapter.transaction(async executor => {
        // 拉取期间实例可能换挂到了可写检出位：本事务落在那套表上就一行都不写，游标也不动（US-314 B1.4）
        assertSyncOnMainCheckout(executor.tableSet, 'pullRepository');
        // 仓库必须在事务体**内**经 executor 获取：事务外的 `changeRepo` / `repoSyncRepo`
        // 绑定在适配器上，其读写会重新排队并排在自己这个事务后面（队列并发度 1）。
        const txChangeRepo = executor.getRepository(AiaoRxChange);
        const txRepoSyncRepo = executor.getRepository(AiaoRxSync);
        const otherChanges = await preparePulledChanges(txChangeRepo, remoteChanges, rx.context.clientId);

        // 只对他人的变更执行压缩和应用
        if (otherChanges.length > 0) {
          const actionEntries = await entriesOverOwn({
            changeRepo: txChangeRepo,
            EntityType: EntityType!,
            rows: () => executor.getRepository(EntityType!),
            changes: otherChanges,
            foreign: otherChanges,
            own: [...ownAmong(remoteChanges, otherChanges), ...missingOwn],
            reach,
            lastPushedChangeId: repoSync.lastPushedChangeId ?? null
          });
          roundCompacted = otherChanges.length - actionEntries.filter(entry => !writesNothing(entry)).length;

          const pendingScope = new PendingScope(rx, executor, branch.id);
          pendingScope.arrivals.set(EntityType!, remoteChanges);
          await repeatDeletes(pendingScope, EntityType!, otherChanges);
          const pendingLocalChanges = await queryPendingLocalChanges(
            txChangeRepo,
            namespace,
            entity,
            branch.id,
            repoSync.lastPushedChangeId,
            [...new Set(actionEntries.map(entry => entry.entityId))]
          );
          const resolved = await resolveConflictsAndBuildActions(actionEntries, pendingLocalChanges, {
            changeRepo: txChangeRepo,
            conflictResolver,
            dispatchEvent: (event: AiaoRxEvent) => rx.dispatchEvent(event),
            repoLabel: `${namespace}:${entity}`,
            // 推迟 supersession 标记，改由下面 `mergeChanges` 之后自己写。pull-batch 不传这一项、
            // 走的是解冲突时就地标记——两条路径由此分叉，但分叉是**有意的**：本文件的写全在
            // 一个事务里，把「这条本地变更已被远端取代」写在实体合并之后，失败回滚时二者同进同退。
            //
            // 作废不等于有要写的：两边都删了同一行、本机新建又删掉的，这里一行都不写也要标上，
            // 所以标记在 `applyCount` 那道 `if` 外面。
            deferLocalChangeSupersession: true,
            localClientId: rx.context.clientId,
            foreignChanges: options.conflictResolver ? undefined : otherChanges,
            clearable: pendingScope.clearableOf(EntityType!),
            fit: (merges, plain) =>
              fitMerges(pendingScope, {
                EntityClass: EntityType!,
                entries: actionEntries,
                merges,
                batches: [plain],
                pulled: otherChanges
              })
          });
          const { applyActions, conflicts, localChangeSupersessions, pendingRewrites } = resolved;
          reportConflicts(pendingScope, EntityType!, conflicts);

          await rewritePendingChanges(txChangeRepo, pendingRewrites);
          const superseded = await settleParents(pendingScope, applyActions);
          roundConflicts = [...pendingScope.conflicts.values()];
          if (hasMore && (await takesWrittenAlong(roundOf(pendingScope, applyActions)))) rejoinPage(attempt);
          await markLocalChangesSuperseded(txChangeRepo, superseded, lastRemoteChange!.id);
          await dropEchoes(pendingScope, applyActions);
          const applyCount = countActions(applyActions);
          if (applyCount > 0) {
            // 先将实体变更应用到本地数据库（在更新 AiaoRxSync 之前）
            // disableTriggers=true 确保不生成本地 AiaoRxChange 记录
            // 同 pull-batch：远端来的行进工作树，但不回流成一次可 push 的本地变更。
            declareTrustedWrite(executor, {
              file: 'pull-repository.ts',
              symbol: 'pullSingleRepository',
              intent: TrustedWriteIntent.remote_sync
            });
            attempt.cut = hasMore;
            await executor.mergeChanges(applyActions, undefined, true);
            roundApplied = applyCount;
          }
          declareRestatements(pendingScope);
          for (const supersession of localChangeSupersessions) {
            await markLocalChangesSuperseded(txChangeRepo, supersession.localChanges, supersession.remoteId);
          }
        }

        // 使用直接 SQL 更新 AiaoRxSync（避免实体缓存问题）
        const lastChangeId = lastRemoteChange!.id;
        repoSync = await txRepoSyncRepo.update(repoSync, {
          lastPullRemoteChangeId: lastChangeId,
          lastPulledAt: new Date(),
          updatedAt: new Date()
        });
      });
      const written = settleCommitted(transaction, () => {
        attempt.cut = false;
        persistedProgress = true;
        totalPulled += pulledChanges.length;
        pulledRecords.add(pulledChanges);
        totalCompacted += roundCompacted;
        totalApplied += roundApplied;
        totalConflictsResolved += roundConflicts.length;
        announceConflicts(rx, roundConflicts);
      });
      // 写不下去、可能只是截在了中间：批量拉取会连后面的一起写
      const isWritten = await settlePage(
        attempt,
        written.then(() => true)
      );
      if (!isWritten) hasMore = await pullTogether();
    } while (hasMore && options.fetchAll);
  } catch (error) {
    // 跨多轮 fetchAll 时，前面几轮的事务已经真实提交；直接裸抛会让调用方
    // 以为「什么都没发生」。一条都没落库时包装只会多剥一层，原始错误更有用
    // （对齐 pull-batch.ts 的 isEmptyProgress/toPartialSyncError 约定）。
    if (!persistedProgress) throw error;
    throw new AiaoRxPartialSyncError<PullRepositoryResult>(
      {
        repository: { namespace, entity },
        pulled: totalPulled,
        pulledRecords: pulledRecords.count,
        compacted: totalCompacted,
        applied: totalApplied,
        hasMore: true,
        conflictsResolved: totalConflictsResolved,
        conflictsDeferred: totalConflictsDeferred,
        persistedProgress: true,
        historyInvalidated: totalApplied > 0,
        failures: [
          { repository: { namespace, entity }, error: error instanceof Error ? error : new Error(String(error)) }
        ]
      },
      error instanceof Error ? error : new Error(String(error))
    );
  }

  return {
    repository: { namespace, entity },
    pulled: totalPulled,
    pulledRecords: pulledRecords.count,
    compacted: totalCompacted,
    applied: totalApplied,
    hasMore,
    conflictsResolved: totalConflictsResolved,
    conflictsDeferred: totalConflictsDeferred,
    persistedProgress,
    historyInvalidated: totalApplied > 0,
    failures: []
  };
}
