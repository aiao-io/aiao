/**
 * @fileoverview 仓库级别的推送操作
 *
 * 在仓库（实体类型）级别提供细粒度的推送控制，
 * 支持通过依赖图分析的级联同步。
 */

import {
  type AiaoRx,
  type AiaoRxAdapterRemoteBase,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxChangeRuleGroup,
  AiaoRxDependencyFailedError,
  type AiaoRxEntityId,
  AiaoRxError,
  AiaoRxPartialSyncError,
  AiaoRxSync,
  assertSingleActiveBranch,
  declareTrustedWrite,
  type EntityType,
  getAiaoRxChangeEntityIdQueryValues,
  getAiaoRxChangeKey,
  getEntityMetadata,
  getEntityStatus,
  getOrCreateSyncRecord,
  getSyncType,
  IRepository,
  isDurabilityLostError,
  type PushRepositoryResult,
  type RemoteChangeRejection,
  type RemoteChangeResult,
  type RemoteEntityRef,
  type RemoteMergeOptions,
  type RemoteMergeResult,
  repositoryKey,
  RepositorySyncBeginEvent,
  RepositorySyncCompleteEvent,
  RepositorySyncErrorEvent,
  resolvePushIneligibility,
  type SwitchVersionActions,
  type SyncFailure,
  type SyncRejection,
  type TransactionExecutor,
  TrustedWriteIntent,
  tryGetEntityStatus
} from '@aiao/rx';
import type { PushInFlightSession } from '@aiao/rx-plugin-history';
import { firstValueFrom } from 'rxjs';
import { getAncestorBranchIds } from './branch-utils.js';
import { REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { exchangeScope } from './bucket-exchange.js';
import { findBlockingDependency } from './cascade-blocking.js';
import {
  buildDependencyGraph,
  collectConnectedRepositories,
  type DependencyCycle,
  type DependencyGraph,
  type RepositoryIdentifier
} from './dependency-graph.js';
import { AiaoRxForeignKeyCycleError } from './foreign-key-cycle-error.js';
import { planCycleBatches } from './push-cycle.js';
import { type CompactedActionKind, type CompactedPushEntry, entryIdOf } from './push-entries.js';
import { type Row, rowsToRead } from './push-unique-values.js';
import { arrangePushSteps, type PushStep, type PushTable, uniqueValuesOf } from './push-write-order.js';
import { dropBlocked } from './rejected-alignment-blocked.js';
import {
  addAlignment,
  type ChangeVisibility,
  rebaseRefused,
  type RefusedChange,
  type RejectedRow,
  visibilityOf
} from './rejected-alignment.js';
import { RejectedLocalRows, rowKeyOf, type RowRef, rowRefOf } from './rejected-local-rows.js';
import { instantiateSyncRecord, settleRemoteBackend, stopOnRemoteBackendMismatch } from './remote-backend.js';
import { assertSyncOnMainCheckout } from './sync-manager.utils.js';
import type { SyncManager } from './SyncManager.js';
import { dependencyEdgeForAction, type SortActionKind, topologicalSortForAction } from './topological-sort.js';
/**
 * 推送仓库选项
 */
export interface PushRepositoryOptions {
  /**
   * 每批次推送的最大变更数量
   * @default 1000
   */
  batchSize?: number;

  /**
   * 是否包含相关实体（级联同步）
   *
   * 当为 true 时：
   * - 连同目标所在的连通分量一起推：它引用的父实体、引用它的子实体，以及沿外键能连到的其余实体
   * - 跨仓顺序只由外键决定：删除子先父后，新建与修改父先子后
   * - 示例：推送 Post 时会先推它引用的 User，推送 User 时会一并推引用它的 Post
   *
   * 当为 false 时：
   * - 仅同步指定仓库
   * - 可能会导致远端数据不完整
   *
   * @default true
   */
  includeRelated?: boolean;

  /**
   * 条件推送（US-247）：只在远端没有别的客户端改过这个仓库之后才写，推前拉取与推后对账都并进写入的请求
   *
   * @remarks
   * 与核心 `PushRepositoryOptions.conditional` 同义：结果与先拉取这个仓库、再推送相同，只是往返更少；
   * 写成时紧接着的 `pullRepository()` 直接用写入请求带回的那一段。条件不满足时照旧先拉后推。
   *
   * @default false
   */
  conditional?: boolean;
}

// `PushRepositoryResult` 此前在本文件和 `VersionManager.interface.ts`
// 各有一份完全相同的定义，改一处漏一处。唯一定义收敛到对外导出的那一份，这里只做转发
// （与 `pull-repository.ts` 的 `PullRepositoryResult` 同一处理）。
export type { PushRepositoryResult };

/**
 * 默认推送仓库选项
 */
const DEFAULT_PUSH_REPOSITORY_OPTIONS: Required<PushRepositoryOptions> = {
  batchSize: 1000,
  includeRelated: true,
  conditional: false
};

/**
 * 条件推送的写入请求里，每个范围带回的那一页最多几行（US-247）
 *
 * @remarks
 * 读取发生在写入事务持有日志追加锁的期间，别的写入在排队，页要小。超出的部分由紧接着的拉取照常续页。
 */
const RECONCILE_PAGE_LIMIT = 100;

/**
 * 条件推送这一次没有写（US-247）
 *
 * - `remote`：远端在本机游标之后有别的客户端的改动，写入请求带回的那一段已暂存（{@link SyncManager.stashRead}）
 * - `ineligible`：此刻做不了条件写入（远端不支持、不能批读、快照没拉完、要级联推送），调用方先拉取再照常推送
 *
 * @internal
 */
export type ConditionalPushConflict = 'remote' | 'ineligible';

/**
 * 推送一个仓库的结果；条件推送没写成时带 `conflict`（{@link SyncManager.pushRepository} 自己处理，不交给调用方）
 *
 * @internal
 */
export type PushRepositoryOutcome = PushRepositoryResult & { readonly conflict?: ConditionalPushConflict };

/** 条件推送这一次一行没写：没有回执、水位不动，交给 {@link SyncManager.pushRepository} 先拉再推 */
const unwritten = (repository: RepositoryIdentifier, conflict: ConditionalPushConflict): PushRepositoryOutcome => ({
  repository,
  success: true,
  pushed: 0,
  rejected: 0,
  failed: 0,
  compacted: 0,
  originalCount: 0,
  failures: [],
  conflict
});

function assertBatchSize(batchSize: number): void {
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0) {
    throw new RangeError('batchSize must be a positive safe integer');
  }
}

/**
 * 从异常里取出推送侧的部分进度。
 *
 * 与 `partialRepositoryProgressOf`（pull 侧）对称：按 `PushRepositoryResult` 独有的
 * `pushed` + `originalCount` 两个数值字段判形，`PullRepositoryResult` /
 * `SyncRepositoryResult` 都没有它们，不会误判。
 *
 * @param error - 任意异常
 * @returns 携带的推送结果；异常不是 `AiaoRxPartialSyncError` 或负载形状不符时返回 `undefined`
 */
export function partialPushProgressOf(error: Error): PushRepositoryResult | undefined {
  if (!(error instanceof AiaoRxPartialSyncError)) return undefined;
  const result: unknown = error.result;
  if (!result || typeof result !== 'object') return undefined;
  const candidate = result as Partial<PushRepositoryResult>;
  return typeof candidate.pushed === 'number' && typeof candidate.originalCount === 'number' ?
      (candidate as PushRepositoryResult)
    : undefined;
}

/**
 * 推送失败的唯一出口：一律抛，不 resolve 出 `success: false`。
 *
 * @remarks
 * 此前级联路径抛错、单仓路径 resolve 出 `success: false`，两种形状并存。
 * `bulkSync` 只看「有没有抛」来判定成败，于是单仓路径的失败被记成成功，
 * `BulkSyncResult.failed` 恒为 0 —— 推送失败在聚合层完全消失。
 *
 * 抛什么则按有没有真的发出去东西分：
 *
 * - `pushed === 0`：一条都没到远端，包一层只会让调用方多剥一层，直接抛原始错误
 *   （与 `pull.ts` / `pull-batch.ts` 的既有约定一致）；
 * - `pushed > 0`：这些条目已经落在远端且**不会**因为本次抛错而回滚，
 *   正是 {@link AiaoRxPartialSyncError} 的语义，进度挂在 `result` 上交出去。
 *
 * @param result - 失败的推送结果，`success` 必须为 `false`
 * @throws 恒抛
 * @internal
 */
function throwPushFailure(result: PushRepositoryResult): never {
  const { error } = result;
  // `success: false` 必然带 error（提交失败、远端失败、依赖阻断三条路径都会写）。
  // 真出现缺失只可能是内部状态坏了，不能静默当成功。
  if (!error) {
    throw new AiaoRxError(`Internal error: repository ${repositoryKey(result.repository)} failed without an error`);
  }

  if (result.pushed === 0) throw error;
  throw new AiaoRxPartialSyncError<PushRepositoryResult>(result, error);
}

/**
 * 为单个仓库推送变更
 *
 * @param sm - SyncManager 实例
 * @param namespace - 实体命名空间
 * @param entity - 实体名称
 * @param options - 推送选项
 * @param rejectionSink - 被拒清单收集器。传入时本次调用只往里追加、不上报，由调用方在整次操作结束时
 *   统一上报（`push()` / `bulkSync` 一轮多仓）；不传时本次调用结束即自行上报。
 * @returns 推送结果
 *
 * @remarks
 * `reportRejections` 是整体替换语义：一轮操作里多次 `pushRepository` 各自上报会互相覆盖，
 * 只剩最后一个仓库的清单，所以上报边界必须由整次操作的发起者持有。
 * 无论成功、部分失败还是抛错，已落库的被拒都会交出去（追加进收集器或自行上报）。
 *
 * @example
 * ```ts
 * // 在不进行级联的情况下推送 Todo 仓库
 * const result = await pushRepository(sm, 'public', 'Todo', {
 *   includeRelated: false
 * });
 *
 * // 推送 Todo 所在的连通分量：它引用的 User 先推，引用它的 Comment 后推
 * const result = await pushRepository(sm, 'public', 'Todo', {
 *   includeRelated: true
 * });
 * ```
 */
export async function pushRepository(
  sm: SyncManager,
  namespace: string,
  entity: string,
  options?: PushRepositoryOptions,
  rejectionSink?: SyncRejection[]
): Promise<PushRepositoryOutcome> {
  const opts = resolvePushRepositoryOptions(options);
  const rx = sm.rx;

  // 触发开始事件
  rx.dispatchEvent(new RepositorySyncBeginEvent('push', namespace, entity, opts.includeRelated));

  // 本轮 push 认领的「在飞」区间；undo 据此把还在往返途中的变更当成已推。
  // 从哪条路径提前返回都会经下面那个 finally，认领不会泄漏。
  const inFlight = sm.pushInFlight.session();
  // 本次调用已落库的被拒；先于完成/错误事件交出去，监听者看到事件时清单已是最新
  const rejections: SyncRejection[] = [];
  const settleRejections = (): void => {
    if (!rejectionSink) reportPushRejections(sm, rejections);
    else for (const rejection of rejections) rejectionSink.push(rejection);
  };

  try {
    assertBatchSize(opts.batchSize);
    let result: PushRepositoryOutcome;
    try {
      result = await _pushRepositoryImpl(sm, namespace, entity, opts, inFlight, rejections);
    } finally {
      settleRejections();
    }

    // 触发完成事件
    rx.dispatchEvent(
      new RepositorySyncCompleteEvent('push', namespace, entity, {
        pushed: result.pushed,
        compacted: result.compacted,
        failed: result.failed
      })
    );

    return result;
  } catch (error) {
    // 触发错误事件
    rx.dispatchEvent(new RepositorySyncErrorEvent('push', namespace, entity, error as Error));
    throw error;
  } finally {
    inFlight.release();
  }
}

/**
 * pushRepository 的内部实现
 */
async function _pushRepositoryImpl(
  sm: SyncManager,
  namespace: string,
  entity: string,
  opts: Required<PushRepositoryOptions>,
  inFlight: PushInFlightSession,
  rejections: SyncRejection[]
): Promise<PushRepositoryOutcome> {
  // 验证仓库是否存在
  const EntityType = sm.rx.config.entities.find(e => {
    const meta = getEntityMetadata(e);
    return meta.namespace === namespace && meta.name === entity;
  });

  if (!EntityType) {
    throw new AiaoRxError(`Entity not found: ${namespace}:${entity}`);
  }

  const metadata = getEntityMetadata(EntityType);

  // 检查同步类型（支持全局配置回退）。资格判定与级联路径共用 `resolvePushIneligibility`，
  // 避免两条路径各写一份而漂移。
  // 同一处叠加 `AiaoRxSync.enabled`（此前推送路径从不读它）
  const ineligible = await resolvePushIneligibility(sm.rx, namespace, entity, getSyncType(metadata, sm.rx.entitySync));

  if (ineligible) {
    throw new AiaoRxError(`Cannot push repository ${namespace}:${entity}: ${ineligible}.`);
  }

  // 处理级联推送；条件推送只推这一个仓库，要级联时照常先拉后推
  if (opts.includeRelated) {
    if (opts.conditional) return unwritten({ namespace, entity }, 'ineligible');
    return await pushWithCascade(sm, namespace, entity, opts, inFlight, rejections);
  }

  // 单仓库推送
  return await pushSingleRepository(sm, namespace, entity, opts, inFlight, rejections);
}

/**
 * 级联推送：推目标所在的连通分量
 *
 * @remarks
 * 取整个连通分量（{@link collectConnectedRepositories}），不是只收子仓：子仓的新建要等父仓的新建先到远端；
 * 带进来的父仓若有待推删除，它的其他子仓又得先删。顺序与落库见 {@link runCascade}。
 *
 * @internal
 */
async function pushWithCascade(
  sm: SyncManager,
  namespace: string,
  entity: string,
  options: Required<PushRepositoryOptions>,
  inFlight: PushInFlightSession,
  rejections: SyncRejection[]
): Promise<PushRepositoryResult> {
  const graph = buildDependencyGraph(sm.rx.config.entities.map(e => getEntityMetadata(e)));
  const targetKey = `${namespace}:${entity}`;
  if (!graph.has(targetKey)) {
    throw new AiaoRxError(`Repository ${namespace}:${entity} not found in dependency graph`);
  }

  const results = await runCascade(
    sm,
    graph,
    collectConnectedRepositories(graph, [targetKey]),
    options,
    inFlight,
    rejections
  );

  // 返回目标仓库结果，并附带相关仓库的结果
  const targetResult = results.find(result => repositoryKey(result.repository) === targetKey);
  if (!targetResult) {
    throw new AiaoRxError(`Internal error: target repository result not found`);
  }

  targetResult.relatedResults = results.filter(r => r !== targetResult);
  // 目标仓的 `failures` 是整次级联的聚合（含目标仓自身）；
  // `relatedResults` 里每一项的 `failures` 只覆盖它自己那一次子调用
  targetResult.failures = cascadeFailures(results);

  // 如果目标失败，则抛出。关联仓失败但目标仓推送成功时不抛：
  // 已经发到远端的变更不会因为抛错而回滚，调用方重试只会重复推送；
  // 失败清单通过 `failures` 交出去。
  if (!targetResult.success) throwPushFailure(targetResult);

  return targetResult;
}

/**
 * 一次推完一组仓库：一张依赖图、一份排好的次序、回执同一个本地事务落库
 *
 * @param sm - SyncManager 实例
 * @param repositories - 点名推送的仓库，调用方已确认它们有推送资格
 * @param options - 推送选项；`includeRelated`（默认 `true`）时连同它们所在的连通分量一起推
 * @param rejectionSink - 被拒清单收集器，只追加、不上报，语义同 {@link pushRepository} 的同名参数
 * @returns 每个仓库一条结果：点名的在前（按点名顺序），带进来的关联仓在后（按父先子后）
 *
 * @remarks
 * 整库推送（`push()` / `bulkSync` 的 `'push'`）走这里，而不是逐仓各起一次级联：逐仓级联的顺序取决于
 * `config.entities` 的书写顺序，子仓声明在前时它那次级联里没有父仓，子行先到远端撞外键，被当成终态拒绝、
 * 本地行随之删除；级联顺带推上去的仓库也不进汇总。合成一次级联后，跨仓顺序只由依赖图决定，
 * 每个仓库只规划、只认领、只提交一次。
 *
 * 推送失败不抛：失败落在各自那条结果的 `error` 上，由调用方逐仓收口。
 *
 * @internal
 */
export async function pushRepositories(
  sm: SyncManager,
  repositories: readonly RepositoryIdentifier[],
  options: PushRepositoryOptions | undefined,
  rejectionSink: SyncRejection[]
): Promise<PushRepositoryResult[]> {
  if (repositories.length === 0) return [];

  const opts = resolvePushRepositoryOptions(options);
  assertBatchSize(opts.batchSize);
  const graph = buildDependencyGraph(sm.rx.config.entities.map(e => getEntityMetadata(e)));
  const requested = repositories.map(repositoryKey);
  const repoKeys = opts.includeRelated ? collectConnectedRepositories(graph, requested) : new Set(requested);

  const inFlight = sm.pushInFlight.session();
  try {
    const results = await runCascade(sm, graph, repoKeys, opts, inFlight, rejectionSink);
    const rank = (result: PushRepositoryResult): number => {
      const index = requested.indexOf(repositoryKey(result.repository));
      return index === -1 ? requested.length : index;
    };
    // 稳定排序：点名的按点名顺序在前，关联仓保持 INSERT 拓扑序
    return results.sort((left, right) => rank(left) - rank(right));
  } finally {
    inFlight.release();
  }
}

/** 缺省项补齐后的推送选项 */
function resolvePushRepositoryOptions(options: PushRepositoryOptions | undefined): Required<PushRepositoryOptions> {
  return {
    batchSize: options?.batchSize === undefined ? DEFAULT_PUSH_REPOSITORY_OPTIONS.batchSize : options.batchSize,
    includeRelated:
      options?.includeRelated === undefined ? DEFAULT_PUSH_REPOSITORY_OPTIONS.includeRelated : options.includeRelated,
    conditional: options?.conditional ?? DEFAULT_PUSH_REPOSITORY_OPTIONS.conditional
  };
}

/**
 * 一次级联里失败的仓库，按执行顺序；按策略跳过（`skipped` 且 `success`）不算失败
 *
 * @internal
 */
function cascadeFailures(results: readonly PushRepositoryResult[]): SyncFailure[] {
  return results.flatMap(result => (result.error ? [{ repository: result.repository, error: result.error }] : []));
}

/**
 * 按步骤推完一组仓库，全部推完后统一提交
 *
 * @param sm - SyncManager 实例
 * @param graph - 依赖图，排序与依赖闸门都读它
 * @param repoKeys - 本次推送的仓库键（`namespace:entity`）
 * @param options - 推送选项
 * @param inFlight - 本次推送的在飞认领
 * @param rejections - 落库成功后追加被拒清单的收集器
 * @returns 每个仓库一条结果，按 INSERT 拓扑序（父先子后）
 *
 * @remarks
 * 先把全部仓库的待推变更查齐，再一起排次序（{@link arrangePushSteps}）：一行能不能删，要看别的表里有没有行刚从它下面离开。
 * 每一步扫一遍仓库，INSERT 父先、DELETE 子先（{@link topologicalSortForAction}），一个顺序不可能同时满足。
 *
 * 各仓先后查询，途中用户还在改：都只查到同一个变更号为止，不会看到「删文件夹」却没看到它之前的「移走文件」。
 *
 * 每个仓库只查一次、只压缩一次；落库（写 `remoteId` + 推进水位线）在全部推完、或推到一半停下之后统一做
 * （{@link commitPushPlans}）。中途推进水位线会把后面几步的变更整批吞掉。
 *
 * @internal
 */
async function runCascade(
  sm: SyncManager,
  graph: DependencyGraph,
  repoKeys: ReadonlySet<string>,
  options: Required<PushRepositoryOptions>,
  inFlight: PushInFlightSession,
  rejections: SyncRejection[]
): Promise<PushRepositoryResult[]> {
  const run = createCascadeRun(sm, graph, repoKeys, options, inFlight);
  const upTo = await latestLocalChangeId(sm);
  for (const unit of run.unitsFor('DELETE')) await loadUnit(run, unit, upTo);
  const sources = [...run.nodes.values()].flatMap(node => (node.source && !node.result ? [node.source] : []));
  const steps = arrangePushSteps(sources, branchIdsOf(sources));
  for (const unit of run.unitsFor('DELETE')) await planUnit(run, unit, steps);
  // 推到一半停下的仓库也在里面：它已经拿到的回执照样算数
  const insertOrder = run.unitsFor('INSERT').flatMap(unit => unit.nodes);
  const plans = insertOrder.flatMap(node => (node.plan ? [node.plan] : []));
  for (const [index, step] of steps.entries()) {
    keepParentsOfRefused(plans, step);
    for (const unit of run.unitsFor(step.action)) await pushUnit(run, unit, step, index === 0);
  }
  // 停在半路时，后面几步还没轮到：该留下的上级现在就定下来，与下面那一行的退回一起落库
  for (const step of steps) keepParentsOfRefused(plans, step);

  // 各仓库一起提交：被拒对齐的删除要子先父后、恢复要父先子后，逐仓各开一个事务做不到
  const committed = await commitPushPlans(sm, plans, rejections);
  return insertOrder.map(node => settledResult(node, node.plan && committed.get(node.plan)));
}

/** 一个仓库的最终结果：提前定案的保留它的原因，条数按实际落库的算 */
function settledResult(node: CascadeNode, committed: PushRepositoryResult | undefined): PushRepositoryResult {
  if (node.result) {
    return committed ? { ...node.result, rejected: committed.rejected, failed: committed.failed } : node.result;
  }
  if (!committed) throw new AiaoRxError(`Internal error: push result missing for ${repositoryKey(node.repo)}`);
  return committed;
}

/**
 * 这一轮要推的分支，祖先在后
 *
 * @remarks
 * 各仓库逐个查变更，查到一半用户切了分支，后查的带着另一条分支的变更。几条分支同出一根，从根往下接起来，祖先仍在前。
 */
const branchIdsOf = (sources: readonly RepositoryPushSource[]): string[] =>
  [...new Set(sources.flatMap(({ branchIds }) => branchIds.toReversed()))].toReversed();

/**
 * 级联推送中一个仓库的状态
 *
 * `result` 一旦落定就不再往下推：可能是被闸门挡下（跳过 / 依赖失败）、无变更可推、或某一步推失败了。
 * `plan` 一直留到最后统一提交：推到一半停下的，已经拿到的回执也要落库。
 *
 * @internal
 */
interface CascadeNode {
  readonly repo: RepositoryIdentifier;
  source?: RepositoryPushSource;
  plan?: RepositoryPushPlan;
  result?: PushRepositoryResult;
}

/** 排序里一起走的一组：一个仓库，或外键成环的几个（US-038） */
interface CascadeUnit {
  readonly nodes: readonly CascadeNode[];
  readonly cycle?: DependencyCycle;
}

/** 一次级联推送共用的状态 */
interface CascadeRun {
  readonly sm: SyncManager;
  readonly graph: DependencyGraph;
  readonly options: Required<PushRepositoryOptions>;
  readonly inFlight: PushInFlightSession;
  readonly nodes: ReadonlyMap<string, CascadeNode>;
  readonly failedRepos: Map<string, Error>;
  /** 按一种动作的先后排好的各组 */
  readonly unitsFor: (action: SortActionKind) => readonly CascadeUnit[];
}

function createCascadeRun(
  sm: SyncManager,
  graph: DependencyGraph,
  repoKeys: ReadonlySet<string>,
  options: Required<PushRepositoryOptions>,
  inFlight: PushInFlightSession
): CascadeRun {
  const nodes = new Map<string, CascadeNode>([...repoKeys].map(key => [key, { repo: graph.get(key)!.repository }]));
  const unitsFor = (action: SortActionKind): CascadeUnit[] => {
    const units: { nodes: CascadeNode[]; cycle?: DependencyCycle }[] = [];
    for (const repo of topologicalSortForAction(graph, action)) {
      const node = nodes.get(repositoryKey(repo));
      if (!node) continue;
      const cycle = graph.get(repositoryKey(repo))!.cycle;
      // 外键成环的仓库在排序里连续排列，整个环一起走
      if (cycle && units.at(-1)?.cycle === cycle) units.at(-1)!.nodes.push(node);
      else units.push({ nodes: [node], cycle });
    }
    return units;
  };
  return { sm, graph, options, inFlight, nodes, failedRepos: new Map(), unitsFor };
}

/**
 * 过依赖闸门
 *
 * @returns 这一组里还要往下推的仓库；环外的依赖失败时整组都以依赖失败定案，返回空
 *
 * @remarks
 * 阻断边随动作翻转：DELETE 子先父后（被 requiredBy 阻断），INSERT 父先子后（被 dependsOn 阻断）。
 * 理由见 {@link findBlockingDependency} 的 `@remarks`。
 */
function openNodes(run: CascadeRun, unit: CascadeUnit, action: SortActionKind): CascadeNode[] {
  const active = unit.nodes.filter(node => !node.result);
  const memberKeys = new Set(unit.nodes.map(node => repositoryKey(node.repo)));
  const edge = dependencyEdgeForAction(action);
  const blocked = active
    .map(node => findBlockingDependency(run.graph, repositoryKey(node.repo), run.failedRepos, edge))
    .find(block => block !== undefined && !memberKeys.has(repositoryKey(block.dependency)));
  if (!blocked) return active;
  for (const node of active) settleBlocked(node, blocked.dependency, blocked.cause, run.failedRepos);
  return [];
}

/** 环内有一个仓库失败，其余没定案的按依赖失败定案：同一批里可能有它们各自的行 */
function settleCycleFailure(run: CascadeRun, unit: CascadeUnit): void {
  const failed = unit.nodes.find(node => node.result?.error);
  if (!failed) return;
  for (const node of unit.nodes) {
    if (!node.result) settleBlocked(node, failed.repo, failed.result!.error!, run.failedRepos);
  }
}

/** 过资格闸门，查出这一组仓库的待推变更 */
async function loadUnit(run: CascadeRun, unit: CascadeUnit, upTo: number): Promise<void> {
  for (const node of openNodes(run, unit, 'DELETE')) {
    await settleOnError(run, node, async () => {
      // 级联节点必须走和单仓路径同一份资格校验，否则 `remote` / `local` / `none`
      // 的关联仓会被无差别推去远端
      const ineligible = await cascadeNodeIneligibility(run.sm, node.repo);
      if (ineligible) {
        node.result = { ...emptyPushProgress(), repository: node.repo, success: true, skipped: ineligible };
        return;
      }
      const loaded = await loadUnpushedChanges(run.sm, node.repo.namespace, node.repo.entity, run.inFlight, upTo);
      if ('emptyResult' in loaded) node.result = { ...loaded.emptyResult, success: true };
      else node.source = loaded;
    });
  }
  settleCycleFailure(run, unit);
}

/** 排好次序之后，为这一组仓库各建一份推送计划 */
async function planUnit(
  run: CascadeRun,
  unit: CascadeUnit,
  steps: readonly PushStep<RepositoryPushSource>[]
): Promise<void> {
  for (const node of openNodes(run, unit, 'DELETE')) {
    await settleOnError(run, node, async () => {
      const planned = await planRepositoryPush(run.sm, node.source!, steps);
      if ('emptyResult' in planned) node.result = { ...planned.emptyResult, success: true };
      else node.plan = planned;
    });
  }
  settleCycleFailure(run, unit);
  if (unit.cycle?.breakEdges !== null || !unit.nodes.some(node => node.plan && !node.result)) return;
  // 断不开：环上有资格推的仓库都失败（包括这一轮恰好没有变更的成员），下游由依赖闸门挡下
  for (const node of unit.nodes) {
    if (node.result?.skipped !== undefined && node.result.success) continue;
    failCycleNode(node, new AiaoRxForeignKeyCycleError(node.repo, unit.cycle, 'unbreakable'), run.failedRepos);
  }
}

/** 准备阶段抛错：这个仓库以零进度失败定案，并传导给依赖它的仓库 */
async function settleOnError(run: CascadeRun, node: CascadeNode, prepare: () => Promise<void>): Promise<void> {
  try {
    await prepare();
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    const failures = [{ repository: node.repo, error }];
    node.result = { ...emptyPushProgress(), repository: node.repo, success: false, error, failures };
    run.failedRepos.set(repositoryKey(node.repo), error);
  }
}

/**
 * 让一组仓库走一步：先过依赖闸门，再推这一步的条目
 *
 * @remarks
 * 第一步的删除之后，没有东西要推的仓库不过闸门：别的表失败了，已经推完的照常落库。
 */
async function pushUnit(
  run: CascadeRun,
  unit: CascadeUnit,
  step: PushStep<RepositoryPushSource>,
  isFirst: boolean
): Promise<void> {
  const entriesOf = (node: CascadeNode): readonly CompactedPushEntry[] =>
    (node.source && step.entries.get(node.source)) ?? [];
  const isGate = step.action === 'DELETE' && isFirst;
  if (!isGate && unit.nodes.every(node => entriesOf(node).length === 0)) return;
  const active = openNodes(run, unit, step.action);
  if (active.length === 0) return;
  if (unit.cycle) {
    const entries = new Map(active.map(node => [node.plan!, takeSendable(node.plan!, entriesOf(node))]));
    await pushCyclePlans(run, unit.cycle, entries);
  } else {
    const [{ plan }] = active;
    await pushPlanEntries(run.sm, plan!, takeSendable(plan!, entriesOf(active[0])), run.options.batchSize);
  }
  for (const node of active) settleFailedPlan(node, run.failedRepos);
}

/** 条目有没有拿到回执：被接受、被拒，或上级不能删而判成被拒 */
const receiptChecker = (plan: RepositoryPushPlan): ((entry: CompactedPushEntry) => boolean) => {
  const rejected = new Set(plan.rejectedEntries.map(({ entry }) => entry));
  return entry => rejected.has(entry) || plan.remoteIdsByChange.has(entry.sourceChanges[0]);
};

/** 去掉已经有结论的（上级不能删的那几条在推送之前就判成了被拒），和这一次先不发的 */
const unsettledEntries = (
  plan: RepositoryPushPlan,
  entries: readonly CompactedPushEntry[]
): readonly CompactedPushEntry[] => {
  const hasReceipt = receiptChecker(plan);
  return entries.filter(entry => !hasReceipt(entry) && !plan.withheld.has(entry));
};

/**
 * 这一步要发的条目；整行写下时被拒的，同一行后面的修改先不发
 *
 * @remarks
 * 日志切成几段推时，前一段带的是中途的样子：新建的行可能还挂在别人已经删掉的上级下面，后一段才挪走。新建被拒，那次修改也
 * 写不进去，两条都定案就是把这一行从本机删掉。所以整行留到下一次：换手已经推完，几条合成一条新建，带的是最后的上级。
 *
 * 又一次整行写下的和删除不靠远端有没有这一行，照常发。留了一条，同一行后面的都留着，子分支上的也是：远端日志里先后不能颠倒。
 */
const takeSendable = (
  plan: RepositoryPushPlan,
  entries: readonly CompactedPushEntry[]
): readonly CompactedPushEntry[] => {
  const unsettled = unsettledEntries(plan, entries);
  const refused = plan.rejectedEntries.filter(({ entry }) => entry.actionKind === 'inserts');
  if (refused.length === 0) return unsettled;
  const laterOf = laterEntriesOf(plan);
  const branchOf = new Map(
    refused.filter(item => !isSuperseded(plan, item, laterOf)).map(({ entry }) => [entry.key, entry.branchId])
  );
  const withheldRows = new Set([...plan.withheld].map(({ key }) => key));
  for (const entry of unsettled) {
    const isUnwritable = entry.actionKind === 'updates' && branchOf.get(entry.key) === entry.branchId;
    if (isUnwritable || withheldRows.has(entry.key)) plan.withheld.add(entry);
  }
  return unsettled.filter(entry => !plan.withheld.has(entry));
};

/**
 * 该离开的行被远端拒绝、还留在原处：它的上级不发删除，也按被拒处理，两样一起退回本机
 *
 * @param plans - 这一轮的全部计划，推到一半停下的也在内
 * @param step - 要删上级的那一步；不删别的行离开过的上级时什么都不做
 *
 * @remarks
 * 发出去的话，远端按外键把那一行一起删掉，所有设备都没有了。里层留下，外层也得留下。已经不在远端的（`gone`）不会再被
 * 带走，不算。拿不准的都算还在，宁可多留一个上级：新建的可能推过一次、回执丢了，也可能是删掉之后用原来的 id 重建的，
 * 去远端问又分不清「没有」和「看不到」；只在本机中途经过的上级，也看不出远端到过没有。
 */
function keepParentsOfRefused(plans: readonly RepositoryPushPlan[], step: PushStep<RepositoryPushSource>): void {
  const { leaves } = step;
  if (!leaves) return;
  const staying = plans.flatMap(plan =>
    plan.rejectedEntries.filter(({ rejection }) => rejection.reason !== 'gone').map(({ entry }) => entry)
  );
  if (staying.length === 0) return;
  const ownerOf = new Map(
    plans.flatMap(plan =>
      unsettledEntries(plan, step.entries.get(plan.source) ?? []).map(entry => [entry, plan] as const)
    )
  );
  for (const child of staying) {
    for (const parent of leaves.get(child) ?? []) {
      const plan = ownerOf.get(parent);
      if (!plan) continue;
      ownerOf.delete(parent);
      staying.push(parent);
      plan.rejectedEntries.push({ entry: parent, rejection: keptRejection(parent, child) });
    }
  }
}

/** 上级没有发删除的原因，与远端因外键拒绝删除时同一种说法 */
function keptRejection(parent: CompactedPushEntry, child: CompactedPushEntry): RemoteChangeRejection {
  const refOf = (entry: CompactedPushEntry) => {
    const { namespace, entity } = entry.sourceChanges[0];
    return { namespace, entity, entityId: entryIdOf(entry) };
  };
  const [entity, dependsOn] = [refOf(parent), refOf(child)];
  const message =
    `${entity.namespace}.${entity.entity} ${entity.entityId} was not deleted: ` +
    `${dependsOn.namespace}.${dependsOn.entity} ${dependsOn.entityId} may still be under it, its change was rejected`;
  return { code: '23503', reason: 'dependency', message, entity, dependsOn };
}

/** 依赖失败：这个仓库整个不推，并把失败传导给依赖它的仓库 */
function settleBlocked(
  node: CascadeNode,
  dependency: RepositoryIdentifier,
  cause: Error,
  failedRepos: Map<string, Error>
): void {
  const error = new AiaoRxDependencyFailedError(node.repo, dependency, cause);
  node.result = {
    ...blockedPushProgress(node.plan),
    repository: node.repo,
    success: false,
    skipped: `dependency ${repositoryKey(dependency)} failed`,
    error
  };
  failedRepos.set(repositoryKey(node.repo), error);
}

/** 这一步推失败：立刻定案，后面几步不再推，并把失败传导给依赖它的仓库 */
function settleFailedPlan(node: CascadeNode, failedRepos: Map<string, Error>): void {
  const plan = node.plan;
  if (!plan?.error) return;
  // 被拒几条要等落库之后才知道，见 settledResult
  node.result = pushRepositoryResult(plan, plan.pushed, 0, plan.error);
  failedRepos.set(repositoryKey(node.repo), plan.error);
}

/** 环上的一个仓库以环的原因失败：已规划的按计划交出进度，没有计划的计数全为 0 */
function failCycleNode(node: CascadeNode, error: AiaoRxForeignKeyCycleError, failedRepos: Map<string, Error>): void {
  node.result =
    node.plan ?
      pushRepositoryResult(node.plan, node.plan.pushed, 0, error)
    : {
        ...emptyPushProgress(),
        repository: node.repo,
        success: false,
        error,
        failures: [{ repository: node.repo, error }]
      };
  failedRepos.set(repositoryKey(node.repo), error);
}

/**
 * 把环上各仓库这一步的条目合起来推，回执分发回各自的计划（US-038）
 *
 * @param entriesByPlan - 各仓库这一步的条目，按这一步的先后
 *
 * @remarks
 * 环上各仓库的条目合起来切批（{@link planCycleBatches}），互相引用的行放进同一次 `mergeChanges` 并带上延迟外键；
 * 远端不支持延迟外键时整个环以 `remote-unsupported` 失败，不发请求、不动本地。
 * 任一批失败（远端抛错、回执不全）时环上所有计划都记失败，后面的批不再推；前面几批已经拿到的回执照样落库。
 */
async function pushCyclePlans(
  run: CascadeRun,
  cycle: DependencyCycle,
  entriesByPlan: ReadonlyMap<RepositoryPushPlan, readonly CompactedPushEntry[]>
): Promise<void> {
  const { sm, graph, options: runOptions } = run;
  const owners = new Map([...entriesByPlan].flatMap(([plan, entries]) => entries.map(entry => [entry, plan] as const)));
  if (owners.size === 0) return;

  const memberKeys = new Set(cycle.members.map(repositoryKey));
  const cycleEdges = cycle.members.flatMap(member =>
    (graph.get(repositoryKey(member))?.foreignKeys ?? []).filter(edge => memberKeys.has(repositoryKey(edge.to)))
  );
  const batches = planCycleBatches(
    [...owners].map(([entry, plan]) => ({
      entry,
      repository: plan.repository,
      entityId: entryIdOf(entry),
      branchId: entry.branchId,
      values: entry.action.patch as Record<string, unknown> | null
    })),
    cycleEdges,
    cycle.breakEdges ?? [],
    runOptions.batchSize
  );

  const plans = [...entriesByPlan.keys()];
  const { remoteAdapter } = plans[0];
  const deferredNeeded = batches.flatMap(batch => batch.deferredForeignKeys);
  if (deferredNeeded.length > 0 && !remoteAdapter.supportsDeferredForeignKeys) {
    const detail = `needs ${[...new Set(deferredNeeded.map(key => `${key.namespace}.${key.entity}.${key.property}`))].join(', ')}`;
    for (const plan of plans) {
      plan.error = new AiaoRxForeignKeyCycleError(plan.repository, cycle, 'remote-unsupported', detail);
    }
    return;
  }

  for (const batch of batches) {
    const entries = batch.entries.map(item => item.entry);
    try {
      assertSyncOnMainCheckout(sm.rx.worktreeTableSet, 'pushRepository');
      const options = batch.deferredForeignKeys.length > 0 ? { deferredForeignKeys: batch.deferredForeignKeys } : {};
      const classified = await mergePushBatch(sm, plans, batch.branchId, entries, options);
      distributeCycleReceipts(entries, owners, classified);
    } catch (cause) {
      const error = explainUniqueConflict(cause, plans, entries);
      console.error(`Error pushing foreign key cycle [${cycle.members.map(repositoryKey).join(', ')}]:`, error);
      for (const plan of plans) plan.error = error;
      return;
    }
  }
}

/** 一批回执按条目分发回各自的推送计划 */
function distributeCycleReceipts(
  entries: readonly CompactedPushEntry[],
  owners: ReadonlyMap<CompactedPushEntry, RepositoryPushPlan>,
  classified: ClassifiedPushBatch
): void {
  const planOfChange = new Map<AiaoRxChange, RepositoryPushPlan>();
  for (const entry of entries) for (const change of entry.sourceChanges) planOfChange.set(change, owners.get(entry)!);
  const rejectedEntries = new Set(classified.rejected.map(rejected => rejected.entry));
  for (const { change, remoteId } of classified.applied)
    planOfChange.get(change)!.remoteIdsByChange.set(change, remoteId);
  for (const rejected of classified.rejected) owners.get(rejected.entry)!.rejectedEntries.push(rejected);
  const touched = new Set<RepositoryPushPlan>();
  for (const entry of entries) {
    const plan = owners.get(entry)!;
    if (!rejectedEntries.has(entry)) plan.pushed += 1;
    plan.backendUnverified ||= !classified.backendVerified;
    touched.add(plan);
  }
  for (const plan of touched) {
    if (classified.applied.some(({ change }) => planOfChange.get(change) === plan)) plan.invalidateHistory();
  }
}

/**
 * 判定级联节点是否没有推送资格
 *
 * @internal
 */
async function cascadeNodeIneligibility(sm: SyncManager, repo: RepositoryIdentifier): Promise<string | undefined> {
  const EntityType = sm.rx.config.entities.find(e => {
    const meta = getEntityMetadata(e);
    return meta.namespace === repo.namespace && meta.name === repo.entity;
  });

  // 依赖图由 `config.entities` 构建，节点必然能反查回实体类
  if (!EntityType) {
    throw new AiaoRxError(`Internal error: entity not found for cascade node ${repositoryKey(repo)}`);
  }

  // 关联仓被单独关掉时同样跳过 —— 级联不是绕开开关的后门
  return resolvePushIneligibility(
    sm.rx,
    repo.namespace,
    repo.entity,
    getSyncType(getEntityMetadata(EntityType), sm.rx.entitySync)
  );
}

/**
 * 仓库级「零进度」基线：跳过或失败前一条都没推送时用它填充计数字段
 *
 * @internal
 */
function emptyPushProgress(): Omit<PushRepositoryResult, 'repository'> {
  return { pushed: 0, rejected: 0, failed: 0, compacted: 0, originalCount: 0, failures: [] };
}

/**
 * 依赖失败时，把这个节点**已经发给远端**的进度如实交出去。
 *
 * 阻断是逐步判定的：前面的删除可能已经推上去了，
 * 到写入那一步才撞上依赖失败。此前这里无条件铺 {@link emptyPushProgress}，
 * 于是「远端确实收到了几条，结果里记作 0」，调用方从计数上完全看不出发生过部分推送，
 * 回头对账「远端为什么多出几条」时无从查起。
 *
 * `failed` 与 {@link pushRepositoryResult} 同一个算式（`effectiveCount - pushed`），
 * 保证「阻断」和「提交失败」两条路径交出的计数可以直接相加。
 *
 * 规划之前就被阻断时没有 `plan`，各计数本就该是 0。
 *
 * @param plan - 该节点已完成的推送计划；尚未进入规划阶段时为 `undefined`
 * @returns 除 `repository` 外的进度字段
 *
 * @internal
 */
function blockedPushProgress(plan: RepositoryPushPlan | undefined): Omit<PushRepositoryResult, 'repository'> {
  if (!plan) return emptyPushProgress();

  return {
    pushed: plan.pushed,
    // 被拒几条要等落库之后才知道，见 settledResult
    rejected: 0,
    failed: plan.effectiveCount - plan.pushed,
    compacted: plan.compacted,
    originalCount: plan.originalCount,
    failures: []
  };
}

interface CompactedPushBatch {
  actions: SwitchVersionActions;
  sourceChanges: AiaoRxChange[];
}

function createCompactedPushBatch(entries: readonly CompactedPushEntry[]): CompactedPushBatch {
  const actions: SwitchVersionActions = {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map()
  };
  const sourceChanges: AiaoRxChange[] = [];

  for (const entry of entries) {
    actions[entry.actionKind].set(entry.key, entry.action);
    for (const sourceChange of entry.sourceChanges) {
      sourceChanges.push(sourceChange);
    }
  }

  sourceChanges.sort((left, right) => left.id - right.id);
  return {
    actions,
    sourceChanges
  };
}

/**
 * 覆盖检查：远端结果必须与本批源变更的 localId 集合一一对应。
 *
 * @remarks
 * 缺项、重复、或多出未知 localId 都视为契约违反——远端没有按约定覆盖本批全部源变更，
 * 整轮必须失败、水位线不能推进（AC#14、FR-017）。检查先于任何本地写入，
 * 因此失败时本地不会留下任何 `remoteId`。
 */
function assertMergeResultCoversBatch(results: RemoteChangeResult[], sourceChanges: AiaoRxChange[]): void {
  const expectedLocalIds = new Set(sourceChanges.map(change => change.id));
  const seenLocalIds = new Set<number>();

  for (const result of results) {
    if (!expectedLocalIds.has(result.localId)) {
      throw new AiaoRxError(`Remote merge result references unknown local change: ${result.localId}`);
    }
    if (seenLocalIds.has(result.localId)) {
      throw new AiaoRxError(`Remote merge result duplicates local change: ${result.localId}`);
    }
    seenLocalIds.add(result.localId);
  }

  if (seenLocalIds.size !== expectedLocalIds.size) {
    const missing = [...expectedLocalIds].filter(localId => !seenLocalIds.has(localId));
    throw new AiaoRxError(`Remote merge result missing local changes: ${missing.join(', ')}`);
  }
}

/**
 * 被远端拒绝的一个压缩后条目：实体的全部源变更一起标记，共用同一份拒绝原因。
 *
 * @internal
 */
interface RejectedPushEntry {
  readonly entry: CompactedPushEntry;
  readonly rejection: RemoteChangeRejection;
}

/**
 * 一批回执按条目归类后的结果
 *
 * @internal
 */
interface ClassifiedPushBatch {
  readonly applied: Array<{ change: AiaoRxChange; remoteId: number }>;
  readonly rejected: RejectedPushEntry[];
  /** 这一批在写入事务里核对过远端身份（US-245）：回执本身就是它属于这个远端的证明 */
  readonly backendVerified: boolean;
  /** 条件写入没有写（US-247）：远端在本机游标之后有别的客户端的改动 */
  readonly conflict?: boolean;
}

/**
 * 判定一个条目是否被远端拒绝。
 *
 * @remarks
 * 被拒以实体为单位（data-model §7）：同一条目的源变更必须同进同退。一部分 applied、一部分被拒
 * 说明远端把一次合并后的写拆开处理了——本地无论按哪一半落库都会和远端对不上，只能整轮失败。
 * 这一步与覆盖检查一样先于任何本地写入。
 *
 * @returns 被拒时返回拒绝原因，全部 applied 时返回 `undefined`
 */
function entryRejection(
  entry: CompactedPushEntry,
  resultByLocalId: ReadonlyMap<number, RemoteChangeResult>
): RemoteChangeRejection | undefined {
  const statuses = entry.sourceChanges.map(change => {
    const result = resultByLocalId.get(change.id);
    // 覆盖检查已确保本批每条源变更都恰有一项回执
    if (!result) throw new AiaoRxError(`Remote merge result missing local changes: ${change.id}`);
    return result;
  });
  const rejected = statuses.find(
    (result): result is Extract<RemoteChangeResult, { status: 'rejected' }> => result.status === 'rejected'
  );
  if (!rejected) return undefined;
  if (statuses.some(result => result.status === 'applied')) {
    throw new AiaoRxError(`Remote merge result splits entity ${entry.key}: some source changes applied, some rejected`);
  }
  return rejected.rejection;
}

/**
 * 写入回执里的远端身份（US-245）：与预期不同说明远端已换身份、这一批一行未写，停下；相同就是回执属于这个远端的证明
 *
 * @throws {@link RemoteBackendMismatchError} 远端报出的身份不是预期的那个；同时写进 `SyncState.lastError`
 * @throws AiaoRxError 带了预期身份，回执里却没有身份：适配器违约
 */
function assertMergedOnBackend(sm: SyncManager, result: RemoteMergeResult, expected: string): void {
  if (result.backendId === undefined) {
    throw new AiaoRxError('Remote merge result has no backend id although expectedBackendId was passed');
  }
  if (result.backendId !== expected) stopOnRemoteBackendMismatch(sm, result.backendId, expected);
  sm.confirmRemoteBackend(expected);
}

/**
 * 发送之前核对客户端编号还是规划时的那个
 *
 * @remarks
 * 远端按「客户端编号 + 本机变更编号」去重。规划之后本地库重新连过时编号已经换新（`AiaoRx.connect()`），
 * 计划里却还是上一次连接读出来的变更编号：配着新编号发出去，会占掉新库还没写出来的变更编号。
 *
 * @throws AiaoRxError 编号换了：这一轮停下，库还在的话没推完的变更下一轮重新规划
 */
function assertPlannedClientId(sm: SyncManager, plans: readonly RepositoryPushPlan[]): void {
  if (plans.every(plan => plan.source.clientId === sm.rx.context.clientId)) return;
  throw new AiaoRxError('Push stopped: the client id changed after the local changes were read; push again.');
}

/**
 * 把一批条目发给远端，并把回执按条目分类
 *
 * @param plans - 这一批条目所属的计划；同一轮规划，远端适配器是同一个
 */
async function mergePushBatch(
  sm: SyncManager,
  plans: readonly RepositoryPushPlan[],
  branchId: string,
  entries: readonly CompactedPushEntry[],
  options?: RemoteMergeOptions,
  reconcile?: RemoteMergeOptions['reconcile']
): Promise<ClassifiedPushBatch> {
  const { remoteAdapter } = plans[0];
  const batch = createCompactedPushBatch(entries);
  // 适配器能在写入事务里核对远端身份时（US-245），每一批都带上本地同步记录绑定的那个
  const expectedBackendId = remoteAdapter.supportsExpectedBackendId ? (sm.remoteBackendId ?? undefined) : undefined;
  // 这一批不在请求里核对（适配器此刻不支持）：入口推迟的核对在写入之前补上
  if (expectedBackendId === undefined) await settleRemoteBackend(sm);
  // 条件推送带回读取要求写入核对远端身份（US-247）：调用方已按适配器的能力与本地绑定判定过，此刻没有就是绑定在途中被清掉了。
  // 不改成普通推送（那样写入就没经过条件），报错停下
  if (reconcile !== undefined && expectedBackendId === undefined) {
    throw new AiaoRxError('Internal error: a conditional push lost its expected remote backend before writing');
  }
  const withRead = expectedBackendId !== undefined && reconcile !== undefined;
  const mergeOptions =
    expectedBackendId === undefined ? options
    : withRead ? { ...options, expectedBackendId, reconcile }
    : { ...options, expectedBackendId };
  assertPlannedClientId(sm, plans);
  // 只有环内的批与写入核对才带第四个参数（US-038、US-245），其余调用与从前逐字相同
  const mergeResult =
    mergeOptions ?
      await remoteAdapter.mergeChanges(batch.actions, branchId, batch.sourceChanges, mergeOptions)
    : await remoteAdapter.mergeChanges(batch.actions, branchId, batch.sourceChanges);
  if (expectedBackendId !== undefined) assertMergedOnBackend(sm, mergeResult, expectedBackendId);
  // 写入请求里带回的那一段留给紧接着的拉取（没写成时是本该先拉的那一段）
  if (withRead && mergeResult.reconcile) sm.stashRead(reconcile.requests, mergeResult.reconcile);
  if (withRead && mergeResult.conflict) return { applied: [], rejected: [], backendVerified: true, conflict: true };
  assertMergeResultCoversBatch(mergeResult.results, batch.sourceChanges);

  const resultByLocalId = new Map(mergeResult.results.map(result => [result.localId, result]));
  const changeByLocalId = new Map(batch.sourceChanges.map(change => [change.id, change]));
  const classified: ClassifiedPushBatch = {
    applied: [],
    rejected: [],
    backendVerified: expectedBackendId !== undefined
  };
  for (const entry of entries) {
    const rejection = entryRejection(entry, resultByLocalId);
    if (rejection) classified.rejected.push({ entry, rejection });
  }
  // applied 按回执顺序收集：被拒条目整体不会出现 applied（上面已拒绝拆分），这里只需按状态过滤
  for (const result of mergeResult.results) {
    if (result.status !== 'applied') continue;
    const change = changeByLocalId.get(result.localId);
    // 覆盖检查已确保 result.localId ∈ 本批源变更
    if (!change) throw new AiaoRxError(`Remote merge result references unknown local change: ${result.localId}`);
    classified.applied.push({ change, remoteId: result.remoteId });
  }
  return classified;
}

/**
 * 一个仓库查出来的待推变更，还没压缩、没排次序
 *
 * @internal
 */
interface RepositoryPushSource extends PushTable {
  /** 读本地变更之前的客户端编号；发送之前据此识别本地库重新连过，见 {@link assertPlannedClientId} */
  readonly clientId: string | undefined;
  readonly repository: RepositoryIdentifier;
  readonly entityType: EntityType;
  readonly repoSync: AiaoRxSync;
  readonly localAdapter: Awaited<ReturnType<SyncManager['getLocalRepositories']>>['adapter'];
  readonly branchId: string;
  /** 当前分支及其祖先，自身在前 */
  readonly branchIds: readonly string[];
  /** 规划时的 {@link SyncManager.branchSwitchGeneration}；提交时据此识别远端往返期间的分支切换。 */
  readonly branchGeneration: number;
}

/**
 * 一个仓库这一次推送的全部状态：查一次、压缩一次，之后每一步只从排好的步骤里取自己那部分。
 *
 * 拆出这层是分步推送的前提。若让每一步各自调一遍
 * 「查变更 → 压缩 → 推 → 推进水位线」，`originalCount` / `compacted` 会被重复计算，
 * 水位线也会在第一步就提前推进，把后面几步的变更整批吞掉。
 *
 * @internal
 */
interface RepositoryPushPlan {
  readonly source: RepositoryPushSource;
  readonly invalidateHistory: () => void;
  readonly repository: RepositoryIdentifier;
  /** 各步的条目，按推送的先后 */
  readonly entries: readonly CompactedPushEntry[];
  readonly remoteAdapter: AiaoRxAdapterRemoteBase;
  readonly originalCount: number;
  readonly effectiveCount: number;
  readonly compacted: number;
  /** 各步累积被远端接受（applied）的条目数；被拒的不算。 */
  pushed: number;
  /** 各步累积拿到的远端 id，最终一并落库。 */
  readonly remoteIdsByChange: Map<AiaoRxChange, number>;
  /** 各步累积被远端拒绝的条目，最终与远端 id 同一个事务落库。 */
  readonly rejectedEntries: RejectedPushEntry[];
  /** 这一次先不发的条目，见 {@link takeSendable}；没有回执，水位线因此不动，下一次连同被拒的那条一起再推 */
  readonly withheld: Set<CompactedPushEntry>;
  /** 有一批写入没在请求里核对远端身份（US-245）：回执落库之前要单独问 */
  backendUnverified: boolean;
  /** 条件推送的第一批没有写（US-247）：远端在本机游标之后有别的客户端的改动，这一次一行没写 */
  conflict?: boolean;
  error?: Error;
}

/** 本地最新一条变更的编号；一条都没有时为 0，这一轮就什么都不推 */
async function latestLocalChangeId(sm: SyncManager): Promise<number> {
  const { adapter } = await sm.getLocalRepositories();
  const [latest] = await adapter.getRepository(AiaoRxChange).find({
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  return latest?.id ?? 0;
}

/** 这几行在本机已经落库的样子，给排次序时看唯一值；本机没有的行不在结果里 */
async function currentRowsOf(
  localAdapter: RepositoryPushSource['localAdapter'],
  entityType: EntityType,
  ids: readonly AiaoRxEntityId[]
): Promise<ReadonlyMap<string, Row>> {
  const rows = new Map<string, Row>();
  for (let start = 0; start < ids.length; start += REFERENCE_QUERY_CHUNK) {
    const chunk = ids.slice(start, start + REFERENCE_QUERY_CHUNK);
    const found = await localAdapter.getRepository(entityType).find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: chunk }] }
    } as never);
    // 实例上可能还有没保存的改动，那不是日志之后的样子
    for (const row of found) rows.set(String(row.id), getEntityStatus(row).origin as Row);
  }
  return rows;
}

/**
 * 阶段一：查出并认领一个仓库的待推变更，**一条都不推**。
 *
 * @param upTo - 只查到这个变更号为止；几个仓库一起推时各仓用同一个
 * @returns 本就没有未推变更时为 `{ emptyResult }`
 *
 * @internal
 */
async function loadUnpushedChanges(
  sm: SyncManager,
  namespace: string,
  entity: string,
  inFlight: PushInFlightSession,
  upTo?: number
): Promise<RepositoryPushSource | { emptyResult: PushRepositoryResult }> {
  const rx = sm.rx;
  // 先于本地适配器与变更读取：两者之间若重新连过，发送时编号对不上，宁可多拒一轮也不错配
  const { clientId } = rx.context;

  // 验证远端适配器
  const remoteAdapterName = rx.config.sync?.remote?.adapter;
  if (!remoteAdapterName) {
    throw new AiaoRxError('Remote adapter not configured.');
  }

  await sm.getRemoteRepositories(); // 确保远端已配置
  const { adapter: localAdapter } = await sm.getLocalRepositories();

  assertSyncOnMainCheckout(rx.worktreeTableSet, 'pushRepository');
  // 代际先于分支读取：两者之间若插进一次切换，提交时代际对不上，宁可多拒一轮也不错配
  const branchGeneration = sm.branchSwitchGeneration;
  // 获取当前分支
  const branch = await sm.getCurrentBranch();
  assertSyncOnMainCheckout(rx.worktreeTableSet, 'pushRepository', branch);

  // 获取或创建 AiaoRxSync 记录
  const repoSyncRepo = localAdapter.getRepository(AiaoRxSync);

  const EntityType = sm.rx.config.entities.find(e => {
    const meta = getEntityMetadata(e);
    return meta.namespace === namespace && meta.name === entity;
  });
  // 调用方（单仓入口 / 级联资格闸门）已按同一条件确认过实体存在
  if (!EntityType) throw new AiaoRxError(`Entity not found: ${namespace}:${entity}`);
  const metadata = getEntityMetadata(EntityType);
  const syncType = getSyncType(metadata, sm.rx.entitySync);

  const repoSync = await getOrCreateSyncRecord(
    repoSyncRepo,
    {
      namespace,
      entity,
      branchId: branch.id,
      syncType
    },
    () => instantiateSyncRecord(sm)
  );

  const lastPushedChangeId: number | null = repoSync.lastPushedChangeId;

  // 获取祖先分支列表（包含自身），查询所有祖先分支的未推送变更
  const branchIds = await getAncestorBranchIds(sm, branch.id);

  // 查询水位线：单分支（main 或无父分支）就是本分支的；多分支取各祖先分支水位线的最小值，任一缺位即从头查
  let watermark: number | null = lastPushedChangeId;
  for (const ancestorBranchId of branchIds.slice(1)) {
    const ancestorSyncId = `${namespace}:${entity}:${ancestorBranchId}`;
    const ancestorSyncResults = await repoSyncRepo.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: ancestorSyncId }] },
      limit: 1
    });
    const ancestorWatermark = ancestorSyncResults[0]?.lastPushedChangeId ?? null;
    if (ancestorWatermark === null) {
      watermark = null;
      break;
    }
    if (watermark === null || ancestorWatermark < watermark) watermark = ancestorWatermark;
  }

  const changeRepo = localAdapter.getRepository(AiaoRxChange);
  const selected = await queryUnpushedChanges(changeRepo, branchIds, watermark, namespace, [entity], upTo);
  if (selected.length === 0) {
    return { emptyResult: { ...emptyPushProgress(), repository: { namespace, entity } } };
  }

  // 先认领、再按同一口径复查，往远端发的只是复查的结果。认领之前选出、随后被撤销的变更由这次复查剔除：
  // 本地适配器的查询与事务走同一条串行通道，认领之前已经过了认领复核的 undo 写事务排在复查前面，
  // 复查读得到它的撤销标记；认领之后才开始的 undo 在写事务里看得到认领，自己中止
  //（`rx-plugin-history` 的 `undo-redo-apply.ts`）。认领晚于复查，这一拍就重新暴露给 undo。
  const claimedChangeId = maxChangeIdOf(selected);
  inFlight.claim(`${namespace}:${entity}`, claimedChangeId);
  const localChanges = await queryUnpushedChanges(
    changeRepo,
    branchIds,
    watermark,
    namespace,
    [entity],
    claimedChangeId
  );

  if (localChanges.length === 0) {
    return { emptyResult: { ...emptyPushProgress(), repository: { namespace, entity } } };
  }

  return {
    metadata,
    localChanges,
    currentRows: await currentRowsOf(localAdapter, EntityType, rowsToRead(metadata, localChanges)),
    clientId,
    repository: { namespace, entity },
    entityType: EntityType,
    repoSync,
    localAdapter,
    branchId: branch.id,
    branchIds,
    branchGeneration
  };
}

/**
 * 阶段二：从排好的步骤里收齐一个仓库的条目，建它的推送计划。
 *
 * @returns 整批被本地压缩抵消时为 `{ emptyResult }`，该推进的水位线已在此推进
 *
 * @internal
 */
async function planRepositoryPush(
  sm: SyncManager,
  source: RepositoryPushSource,
  steps: readonly PushStep<RepositoryPushSource>[]
): Promise<RepositoryPushPlan | { emptyResult: PushRepositoryResult }> {
  const { repository, localChanges, localAdapter, repoSync } = source;
  const entries = steps.flatMap(step => step.entries.get(source) ?? []);
  const originalCount = localChanges.length;
  const effectiveCount = entries.length;

  // 无有效变更：整批被本地压缩抵消（如 INSERT → DELETE 且服务器从未见过这条数据）。
  //
  // 仍然必须推进水位线：这些变更的 `remoteId` / `revertChangeId` 永远保持 null，
  // 后续任何一次 push 都不可能把它们发出去。不推进的话每次 push 都会重新查出、
  // 重新压缩同一批，历史越长开销越大；`calculatePushableCount` 用的也是这条水位线，
  // 会把它们永远算作「待推送」。成功路径同样是用**全部** localChanges 的最大 id
  // （而非实际推送的那些）推进水位线，这里保持一致。
  //
  // 不写 `lastPushedAt`：没有任何数据真的发到远端，那是纯展示字段，不该被伪造。
  if (effectiveCount === 0) {
    const maxChangeId = maxChangeIdOf(localChanges);
    const repoSyncRepo = localAdapter.getRepository(AiaoRxSync);
    await repoSyncRepo.update(repoSync, { lastPushedChangeId: maxChangeId, updatedAt: new Date() });

    return {
      emptyResult: {
        ...emptyPushProgress(),
        repository,
        compacted: originalCount,
        originalCount
      }
    };
  }

  // 回执要记到本地：本地还写不进去就不发，否则远端收下了、本地记不住，每次重试都重发一遍
  await localAdapter.assertStorageWritable?.();

  // 获取远端适配器
  const { adapter: remoteAdapter } = await sm.getRemoteRepositories();

  return {
    source,
    invalidateHistory: sm.history.captureUndoHistory(source.branchId),
    repository,
    entries,
    remoteAdapter,
    originalCount,
    effectiveCount,
    compacted: originalCount - effectiveCount,
    pushed: 0,
    remoteIdsByChange: new Map<AiaoRxChange, number>(),
    rejectedEntries: [],
    withheld: new Set(),
    backendUnverified: false
  };
}

/**
 * 阶段三：把一个仓库在这一步的条目发给远端，**不落库**。
 *
 * applied 的条目累加进 `plan.pushed`，拿到的远端 id 累加进 `plan.remoteIdsByChange`，
 * 被拒的条目累加进 `plan.rejectedEntries`，都留给 {@link commitPushPlans} 一次性提交。
 *
 * 前一步已失败时直接返回：继续推只会在一个已知不会落库的批次上白跑一趟远端。
 *
 * @internal
 */
async function pushPlanEntries(
  sm: SyncManager,
  plan: RepositoryPushPlan,
  entries: readonly CompactedPushEntry[],
  batchSize: number,
  reconcile?: RemoteMergeOptions['reconcile']
): Promise<void> {
  if (plan.error || entries.length === 0) return;

  const { namespace, entity } = plan.repository;

  for (const [index, { branchId, entries: batchEntries }] of splitPushBatches(entries, batchSize).entries()) {
    try {
      assertSyncOnMainCheckout(sm.rx.worktreeTableSet, 'pushRepository');
      // 条件推送（US-247）：只有第一批带条件；每一批都带回读取，留下的是最后一批写完之后的那一段
      const read = reconcile && { ...reconcile, conditional: reconcile.conditional === true && index === 0 };
      const classified = await mergePushBatch(sm, [plan], branchId, batchEntries, undefined, read);
      if (classified.conflict) {
        plan.conflict = true;
        return;
      }
      plan.backendUnverified ||= !classified.backendVerified;
      for (const { change, remoteId } of classified.applied) {
        plan.remoteIdsByChange.set(change, remoteId);
      }
      for (const rejected of classified.rejected) plan.rejectedEntries.push(rejected);
      plan.pushed += batchEntries.length - classified.rejected.length;
      if (classified.applied.length > 0) plan.invalidateHistory();
    } catch (cause) {
      const error = explainUniqueConflict(cause, [plan], batchEntries);
      console.error(`Error pushing changes to remote for repository [${namespace}/${entity}]:`, error);
      plan.error = error;
      return;
    }
  }
}

/**
 * 远端报唯一冲突、而要用的值正被一行没删成的占着时，说清楚是哪两行、怎么走出来；别的错误原样交回
 *
 * @param plans - 这一批条目所属的计划
 * @param batch - 没写成的这一批
 *
 * @remarks
 * 占着的那一行要么被远端拒绝了删除，要么要等别的行离开、排在后面才删；就在这一批里删的不算，远端会先删它再重试。
 * 这一批一行没写，本机的修改都留着；不改数据、原样再推还是撞在同一处。只在拿得准时才点名：远端报的可能是别的行。
 */
function explainUniqueConflict(
  cause: unknown,
  plans: readonly RepositoryPushPlan[],
  batch: readonly CompactedPushEntry[]
): Error {
  const error = cause instanceof Error ? cause : new Error(String(cause));
  if ((error as { code?: unknown }).code !== '23505') return error;
  const inBatch = new Set(batch);
  const claims = plans.flatMap(plan => {
    const isDeleted = (entry: CompactedPushEntry): boolean =>
      inBatch.has(entry) || plan.remoteIdsByChange.has(entry.sourceChanges[0]);
    const holders = plan.entries.filter(
      entry => entry.actionKind === 'deletes' && entry.branchId === batch[0].branchId && !isDeleted(entry)
    );
    const writes = plan.entries.filter(entry => entry.actionKind !== 'deletes' && inBatch.has(entry));
    if (holders.length === 0 || writes.length === 0) return [];
    const claim = uniqueValuesOf(plan.source, plan.source.branchIds, batch[0].branchId).claimOn(holders, writes);
    return claim ? [{ ...claim, plan }] : [];
  });
  if (claims.length === 0) return error;
  const [{ write, holder, columns, plan }] = claims;
  const explained = new AiaoRxError(
    `${repositoryKey(plan.repository)} ${entryIdOf(write)} needs ${columns.join(', ')} still held on the remote by ` +
      `${entryIdOf(holder)}, whose deletion is not applied there. Nothing was lost locally: ` +
      `give ${entryIdOf(write)} another value and push again. Remote error: ${error.message}`,
    { cause: error }
  );
  // 调用方按 `code` 认唯一冲突，说明换了，代码不变
  return Object.assign(explained, { code: '23505' });
}

/**
 * 一次 `mergeChanges` 的条目：同属一个目标分支。
 *
 * @internal
 */
interface PushBatchSlice {
  readonly branchId: string;
  readonly entries: CompactedPushEntry[];
}

/**
 * 切批：一批只含一个分支的条目（一次 `mergeChanges` 只有一个目标分支），且不超过 `batchSize`。
 *
 * @remarks
 * 依赖条目已按分支成段排列（{@link arrangePushSteps} 一步只含一条分支；单仓合起来推时祖先在前），
 * 因此只需在分支变化处断开。
 *
 * @internal
 */
function splitPushBatches(entries: readonly CompactedPushEntry[], batchSize: number): PushBatchSlice[] {
  const batches: PushBatchSlice[] = [];
  for (const entry of entries) {
    const last = batches.at(-1);
    if (last?.branchId === entry.branchId && last.entries.length < batchSize) {
      last.entries.push(entry);
    } else {
      batches.push({ branchId: entry.branchId, entries: [entry] });
    }
  }
  return batches;
}

/**
 * 阶段四：把一组仓库这一轮的回执落库：远端 id、被拒标记、被拒实体的本地对齐、水位线。
 *
 * @remarks
 * **推到一半停下的仓库也落库**，只有水位线不动：下一轮照旧从原来的水位线查起，拿到过回执的按 `remoteId` / `rejectedAt`
 * 排除，没推的一条不漏。不落的话，本机忘了远端已经写过什么：用户接着改，旧的和新的压在一起再推，会把别人后来的值盖回去，
 * 或者认不出一行已经在远端，先删了它的上级。
 *
 * 各仓库**共用**一个本地事务：被拒新建要在本地删除（子先父后），被拒删除要在本地恢复（父先子后），两个方向相反，逐仓各开
 * 一个事务必然有一个方向先撞上本地外键；挪动退回去、旧上级也留下，更不能只落一半。被拒是回执的一种，不是失败：照样越过
 * 水位线，标记为终态，不再重发（data-model §7）。
 *
 * 被拒的要先读远端的当前行，还要改业务表，可能落不下去（读不到、切了分支、与本机别的改动冲突）。这时整个事务没有提交，
 * 被接受的单独再落一次：它们只写回执，不该跟着作废。被拒的留着待推，下一轮重推、再拿一次回执。
 *
 * 落库成功后把被拒清单追加进 `rejections`，由调用方在整次推送结束时统一上报：
 * `reportRejections` 是整体替换语义，逐仓上报只会留下最后一个仓库的清单。
 *
 * @param sm - SyncManager 实例
 * @param plans - 这一轮的推送计划，按 INSERT 拓扑序（父先子后）
 * @param rejections - 落库成功后追加被拒清单的收集器
 * @returns 每个计划的推送结果
 *
 * @internal
 */
async function commitPushPlans(
  sm: SyncManager,
  plans: readonly RepositoryPushPlan[],
  rejections: SyncRejection[]
): Promise<Map<RepositoryPushPlan, PushRepositoryResult>> {
  const pushedAt = new Date();
  // 停在半路、本地库又重新连过的不落：变更编号只配规划时的客户端编号，库可能已经换新，写进去会落在别的变更上
  const known = plans.filter(plan => isFullyPushed(plan) || plan.source.clientId === sm.rx.context.clientId);
  const refused = known.filter(plan => plan.rejectedEntries.length > 0);
  const accepted = known.filter(plan => plan.pushed > 0);
  const answered = known.filter(plan => plan.pushed > 0 || plan.rejectedEntries.length > 0);
  const settled = new Map<RepositoryPushPlan, readonly RejectedPushEntry[]>();
  const save = await savePushState(answered, () => persistPushReceipts(sm, answered, refused, pushedAt, settled));
  const acceptedSave =
    save.rolledBack && refused.length > 0 ?
      await savePushState(accepted, () => persistPushReceipts(sm, accepted, [], pushedAt, settled))
    : save;

  const results = new Map<RepositoryPushPlan, PushRepositoryResult>();
  for (const plan of plans) {
    // 没落库的被拒不算被拒，算进 failed；远端已 applied 的条数是事实，本地没记下也照报。
    // 都推完了、只是有几条留到下一轮再对齐的，远端确实拒绝了，照报；因此没有发的那几条跟着算作被拒，不进清单
    const isComplete = plan.pushed + plan.rejectedEntries.length + plan.withheld.size === plan.effectiveCount;
    const reported = isComplete ? plan.rejectedEntries : (settled.get(plan) ?? []);
    const entries = save.rolledBack ? [] : reported;
    const withheld = isComplete && !save.rolledBack ? plan.withheld.size : 0;
    for (const rejection of toSyncRejections(entries, pushedAt)) rejections.push(rejection);
    const saves = [...(refused.includes(plan) ? [save] : []), ...(accepted.includes(plan) ? [acceptedSave] : [])];
    const error = plan.error ?? saves.find(({ error }) => error)?.error;
    results.set(plan, pushRepositoryResult(plan, plan.pushed, entries.length + withheld, error));
  }
  return results;
}

/** 每个条目都拿到了回执 */
const isFullyPushed = (plan: RepositoryPushPlan): boolean =>
  plan.pushed + plan.rejectedEntries.length === plan.effectiveCount;

/** 一次本地落库的结局 */
interface SaveOutcome {
  /** 没有提交，内存里的改动已还原；提交了、只是没写进持久存储时为假，回执与水位都已生效，只有刷新才会丢 */
  readonly rolledBack: boolean;
  readonly error?: Error;
}

/** 执行一次落库，失败时还原内存里的变更与同步记录；没有计划要落时什么都不做 */
async function savePushState(plans: readonly RepositoryPushPlan[], save: () => Promise<void>): Promise<SaveOutcome> {
  if (plans.length === 0) return { rolledBack: false };
  const restorers = plans.map(snapshotPushState);
  try {
    await save();
    return { rolledBack: false };
  } catch (cause) {
    const repositories = plans.map(plan => repositoryKey(plan.repository)).join(', ');
    console.error(`Error saving push state for repositories [${repositories}]:`, cause);
    const error = cause instanceof Error ? cause : new Error(String(cause));
    if (isDurabilityLostError(error)) return { rolledBack: false, error };
    for (const restore of restorers) restore();
    return { rolledBack: true, error };
  }
}

/**
 * 按计数组装仓库结果；`failed` 由不变式 `effectiveCount = pushed + failed + rejected` 反推。
 *
 * @internal
 */
function pushRepositoryResult(
  plan: RepositoryPushPlan,
  pushed: number,
  rejected: number,
  error: Error | undefined
): PushRepositoryResult {
  const { repository } = plan;
  const failed = plan.effectiveCount - pushed - rejected;
  return {
    repository,
    // 条目全拿到回执但本地提交失败时 failed 为 0，错误本身就是失败
    success: failed === 0 && error === undefined,
    error,
    pushed,
    rejected,
    failed,
    compacted: plan.compacted,
    originalCount: plan.originalCount,
    failures: error ? [{ repository, error }] : []
  };
}

/**
 * 写下回执：被接受的写 `remoteId`，被拒的标记 `rejectedAt` / `rejection` 并对齐本地，回执都记下了的仓库推进水位线——同一个本地事务。
 *
 * @remarks
 * 被拒实体的远端当前行在**事务外**先取齐（远端往返不能夹在本地事务里）；取不到就不提交，与提交失败同一个出口。
 *
 * 各仓库的对齐并成一次合并，先后由适配器排，见 {@link settleRejections}。
 *
 * @param sm - SyncManager 实例
 * @param plans - 有回执的推送计划，按 INSERT 拓扑序（父先子后）
 * @param refused - 其中要连被拒一起落的；有被拒、却不在里面的只落被接受的那些，水位线不动
 * @param pushedAt - 这一轮落库的时刻
 * @param settled - 收下每个计划实际落库的被拒条目；抛错且没有提交时不算数
 * @throws 没有提交；没写进持久存储时也抛，那时已经提交，见 {@link savePushState}
 *
 * @internal
 */
async function persistPushReceipts(
  sm: SyncManager,
  plans: readonly RepositoryPushPlan[],
  refused: readonly RepositoryPushPlan[],
  pushedAt: Date,
  settled: Map<RepositoryPushPlan, readonly RejectedPushEntry[]>
): Promise<void> {
  const remoteRows = new Map<RepositoryPushPlan, RemoteRows>();
  for (const plan of refused) remoteRows.set(plan, await fetchRejectedRemoteRows(plan));
  const pushable = refused.length > 0 ? await pushableRepositories(sm) : new Set<string>();
  // 回执与水位记的是「这些变更已经在这个远端上」。入口那次核对之后可能隔着整趟拉取与前面的批次，
  // 远端在这期间被重建，这一批就写进了新库：此时记账，这些变更就再也不会推给用户最终认定的那个远端。
  // 远端往返全部结束之后再核对一次，对不上就整轮不落，水位不动，下一次同步按同一水位重推。
  // 每一批都在写入事务里核对过远端身份（US-245）时，回执本身就是证明，不再单独问；上面取当前行的那次读取没有核对，要再问
  if (refused.length > 0 || plans.some(plan => plan.backendUnverified)) await sm.verifyRemoteBackend();

  // 计划里的本地适配器都来自同一个 `sm.getLocalRepositories()`
  await plans[0].source.localAdapter.transaction(async executor => {
    if (refused.length > 0) await assertPlansOnActiveBranch(sm, executor, refused);
    for (const { remoteIdsByChange } of plans) {
      for (const [change, remoteId] of remoteIdsByChange) change.remoteId = remoteId;
      if (remoteIdsByChange.size > 0) await executor.saveMany([...remoteIdsByChange.keys()]);
    }
    const { branchIds } = plans[0].source;
    const localRows = new RejectedLocalRows(executor, sm.rx.config.entities, branchIds, pushable);
    const rejections = await prepareRejections(executor, localRows, remoteRows, plans);
    const prepared = await settleRejections(executor, sm.rx.schemaManager, localRows, rejections, pushedAt);
    // 跟着退回的那几条没有发出去过，从这里起算作被拒
    for (const { plan, entries } of prepared) {
      for (const item of entries) if (plan.withheld.delete(item.entry)) plan.rejectedEntries.push(item);
    }
    const recorded = new Map(prepared.map(({ plan, entries }) => [plan, entries]));
    for (const [plan, entries] of recorded) settled.set(plan, entries);
    for (const plan of plans) {
      const isRecorded = plan.rejectedEntries.length === (recorded.get(plan)?.length ?? 0);
      if (isFullyPushed(plan) && isRecorded) await advanceWatermark(executor, plan, pushedAt);
    }
  });
}

/** 有推送资格的仓库；要另开查询，在写回执的事务之外读 */
async function pushableRepositories(sm: SyncManager): Promise<ReadonlySet<string>> {
  const pushable = new Set<string>();
  for (const entity of sm.rx.config.entities) {
    const { namespace, name } = getEntityMetadata(entity);
    const repository = { namespace, entity: name };
    if ((await cascadeNodeIneligibility(sm, repository)) === undefined) pushable.add(repositoryKey(repository));
  }
  return pushable;
}

/**
 * 在事务内标记被拒、对齐本地
 *
 * @remarks
 * 移除与恢复并成一次合并，不能拆成先删后恢复：一行挪进了被拒的新上级，先删上级，`CASCADE` 就把它连同下面没动过的行一起
 * 带走，`RESTRICT` 则让这一轮每次都落不了库。反过来先恢复也不行，要退回的唯一值可能正占在要移除的行上。
 * 放在一次里，适配器会让子行先离开、上级后删，唯一值先让出、后用上。
 *
 * @returns 这一次记下的；没记下的留着待推
 */
async function settleRejections(
  executor: TransactionExecutor,
  schemaManager: AiaoRx['schemaManager'],
  localRows: RejectedLocalRows,
  rejections: RoundRejections,
  pushedAt: Date
): Promise<PreparedRejections[]> {
  let prepared = rejections.keep(new Set());
  if (prepared.every(({ entries }) => entries.length === 0)) return prepared;
  let alignment = await planAlignment(executor, schemaManager, localRows, prepared);
  // 留下几行，别的行又可能因此退不回去，重算一遍；每一遍都会少几行
  while (alignment.waiting.size > 0) {
    prepared = rejections.keep(alignment.waiting);
    alignment = await planAlignment(executor, schemaManager, localRows, prepared);
  }
  for (const { source, inversePatch } of alignment.refused) source.inversePatch = inversePatch;
  await markRejected(
    executor,
    prepared.flatMap(({ entries }) => entries),
    pushedAt
  );
  await alignRejectedEntities(executor, alignment.actions);
  return prepared;
}

/** 这几条被拒要怎么落到本机；还没有写 */
interface RejectionAlignment {
  readonly actions: SwitchVersionActions;
  /** 旧值已经换成远端的值 */
  readonly refused: readonly RefusedChange[];
  /** 要等别的行推完才退得回去的行，见 {@link dropBlocked} */
  readonly waiting: ReadonlySet<string>;
}

async function planAlignment(
  executor: TransactionExecutor,
  schemaManager: AiaoRx['schemaManager'],
  localRows: RejectedLocalRows,
  prepared: readonly PreparedRejections[]
): Promise<RejectionAlignment> {
  const { branchIds } = prepared[0].plan.source;
  const isVisible = await visibilityInside(executor, branchIds);
  const alignments: SwitchVersionActions[] = [];
  const refused: RefusedChange[] = [];
  for (const item of prepared) {
    const rows = rebaseRefused(
      getEntityMetadata(item.plan.source.entityType),
      await readRejectedRows(executor, item),
      (entity, namespace) => schemaManager.getEntityMetadata(entity, namespace)
    );
    refused.push(...rows.flatMap(row => row.refused));
    alignments.push(collectRejectionAlignment(rows, isVisible));
  }
  // 计划按父先子后排：写入照这个次序，移除反过来
  const actions: SwitchVersionActions = {
    deletes: new Map(alignments.toReversed().flatMap(({ deletes }) => [...deletes])),
    updates: new Map(alignments.flatMap(({ updates }) => [...updates])),
    inserts: new Map(alignments.flatMap(({ inserts }) => [...inserts]))
  };
  // 日志切开推时一行可以被拒几次，合成一行：只要有一条是当前分支自己的，就算自己的
  const entries = prepared.flatMap(item => item.entries.map(({ entry }) => entry));
  const rows = [...Map.groupBy(entries, ({ key }) => key)].map(([key, sameRow]) => ({
    key,
    isOwn: sameRow.some(({ branchId }) => branchId === branchIds[0])
  }));
  const settling = new Set(refused.map(({ id }) => id));
  return { actions, refused, waiting: await dropBlocked(localRows, actions, rows, settling) };
}

/** 见 {@link fetchRejectedRemoteRows} */
type RemoteRows = ReadonlyMap<string, Record<string, unknown>>;

/** 这一轮的被拒，哪些落库、哪些留着 */
interface RoundRejections {
  /**
   * 再留下几行，连同牵连到的；以前留下的照旧
   *
   * @param rows - 见 `getAiaoRxChangeKey`
   * @returns 剩下要落库的
   */
  keep(rows: ReadonlySet<string>): PreparedRejections[];
}

/** 一个计划这一轮要落库的被拒，和它们在远端的当前行 */
interface PreparedRejections {
  readonly plan: RepositoryPushPlan;
  readonly remoteRows: RemoteRows;
  readonly entries: readonly RejectedPushEntry[];
  /** 当前分支与它的祖先上，这几行还没推上去的改动 */
  readonly pending: ReadonlyMap<string, readonly AiaoRxChange[]>;
}

/**
 * 这一轮要落库的被拒；其余的先留着待推，下一轮连同后面的改动再推一次、再拿一次回执
 *
 * @remarks
 * 五种要留着：
 *
 * - 同一行还有别的改动待推：远端往返期间用户又改过，或者日志切开推、还没推到后面那段。现在对齐会盖掉那次改动；只标记不对齐，
 *   本机就一直停在远端没有收下的值上，剩下的改动里也看不出这一行在远端原来的位置，它的旧上级再删就会带走它。
 *   同一行后面已经有一条被收下的除外：这一条已经过时，再推就把远端退回旧值。
 * - 退回本机就是删掉那一行，它的表却推到一半停下、或者下面挂着的行还有没推上去的改动：现在删，那几行会被一起带走，或者拦住
 *   这次删除。别的表的请求失败、往返期间又挪进来的，都是这样。
 * - 被拒是因为引用的行不在远端，而那一行这一轮留着：下一轮它推上去了，这一条也推得上去；现在退回就是从本机删掉它。
 * - 删除被拒，上级却删成了，远端按外键把这一行也带走了：已经如愿，再推一次就算接受。记成被拒的话，切换分支时会照「没删过」
 *   放回来，上级却已经没有。
 * - 退回去要用的唯一值或上级，被一行还没推完的改动挡着，见 {@link dropBlocked}：等它推完再一起结清。
 *
 * 后面的改动先不发的那几行（见 {@link takeSendable}），最后的上级还在就留；上级没了，下一次也推不上去，不留，连同没发的改动
 * 一起算被拒，见 {@link readWithheldRows}。上级这一轮要从本机删掉的也是：两边互相等，就一直推不完。
 *
 * 有留着的，水位线就不动。为被拒的挪动留下的上级同一个规矩：它后面还有待推的，只会是用原来的 id 重建，不会把删除再发出去。
 * 要在写回执的事务里、写完回执之后算：那时还待推的才是真的待推，也不会漏掉刚写进来的改动。
 *
 * @internal
 */
async function prepareRejections(
  executor: TransactionExecutor,
  localRows: RejectedLocalRows,
  rowsByPlan: ReadonlyMap<RepositoryPushPlan, RemoteRows>,
  plans: readonly RepositoryPushPlan[]
): Promise<RoundRejections> {
  const prepared: PreparedRejections[] = [];
  const kept = new Set<RejectedPushEntry>();
  const removals: RejectedPushEntry[] = [];
  const unsent = changeIdsOf(plans.flatMap(({ withheld }) => [...withheld]));
  for (const [plan, remoteRows] of rowsByPlan) {
    const others = await otherPendingChanges(executor, plan);
    const isOurs = ({ branchId }: AiaoRxChange): boolean => plan.source.branchIds.includes(branchId!);
    const pending = Map.groupBy(others.filter(isOurs), change => getAiaoRxChangeKey(change));
    const isPending = ({ entry: { key } }: RejectedPushEntry): boolean =>
      (pending.get(key) ?? []).some(({ id }) => !unsent.has(id));
    const isRemoval = ({ entry, rejection }: RejectedPushEntry): boolean =>
      entry.actionKind !== 'deletes' && !remoteRows.has(rejectedRowKey(rejection));
    const laterOf = laterEntriesOf(plan);
    // 先不发的那几条也算有了交代：没有别的要等，被拒的再留着，日志下次还在同一处切开，每次都原样重发
    const isAnswered = plan.pushed + plan.rejectedEntries.length + plan.withheld.size === plan.effectiveCount;
    const isKept = (item: RejectedPushEntry): boolean =>
      (isPending(item) && !isSuperseded(plan, item, laterOf)) || (isRemoval(item) && !isAnswered);
    for (const item of plan.rejectedEntries.filter(isKept)) kept.add(item);
    removals.push(...plan.rejectedEntries.filter(isRemoval));
    prepared.push({ plan, remoteRows, entries: plan.rejectedEntries, pending });
  }
  const rejected = prepared.flatMap(({ entries }) => entries);
  const refusedNow = changeIdsOf(rejected.map(({ entry }) => entry));
  const isAwaited = await awaitingChildren(localRows, removals, rejected, refusedNow.union(unsent));
  const withheld = await readWithheldRows(localRows, plans, refusedNow);
  const removalsOf = Map.groupBy(removals, rejectedRowOf);
  const isLeaving = (row: string): boolean => removalsOf.get(row)?.every(item => !kept.has(item)) ?? false;
  for (const item of cascadedRemovals(localRows, rowsByPlan, plans)) kept.add(item);
  const keep = (rows: ReadonlySet<string>): PreparedRejections[] => {
    for (const item of rejected) if (rows.has(item.entry.key)) kept.add(item);
    // 留下一条，引用它的跟着留；引用它的留下了，它就不能删
    for (let count = -1; count !== kept.size;) {
      count = kept.size;
      keepDependents(rejected, kept);
      for (const item of removals) if (isAwaited(item, kept)) kept.add(item);
      for (const { refused, isLost, parents } of withheld) if (!isLost && !parents.some(isLeaving)) kept.add(refused);
    }
    return prepared.map(({ entries, ...item }) => {
      const lost = withheld.filter(({ plan, refused }) => plan === item.plan && !kept.has(refused));
      return { ...item, entries: [...entries.filter(entry => !kept.has(entry)), ...lost.flatMap(row => row.unsent)] };
    });
  };
  return { keep };
}

const changeIdsOf = (entries: readonly CompactedPushEntry[]): ReadonlySet<number> =>
  new Set(entries.flatMap(({ sourceChanges }) => sourceChanges.map(({ id }) => id)));

/** 被拒的是哪一行，见 {@link rowKeyOf} */
const rejectedRowOf = ({ entry }: RejectedPushEntry): string => rowKeyOf(rowRefOf(entry.key));

/** 新建被拒、后面的改动先不发的一行 */
interface WithheldRow {
  readonly plan: RepositoryPushPlan;
  /** 被拒的新建 */
  readonly refused: RejectedPushEntry;
  /** 同一条分支上没发的改动，照新建的原因算被拒 */
  readonly unsent: readonly RejectedPushEntry[];
  /** 改完之后挂在哪些行下面，见 {@link rowKeyOf} */
  readonly parents: readonly string[];
  /** 改完之后仍挂在让它被拒的上级下面，那个上级也没有要推的改动：再推一次还是被拒 */
  readonly isLost: boolean;
}

async function readWithheldRows(
  localRows: RejectedLocalRows,
  plans: readonly RepositoryPushPlan[],
  refusedNow: ReadonlySet<number>
): Promise<WithheldRow[]> {
  const rows: WithheldRow[] = [];
  for (const plan of plans) {
    for (const refused of plan.rejectedEntries.filter(({ entry }) => entry.actionKind === 'inserts')) {
      const { entry, rejection } = refused;
      const { key, branchId } = entry;
      const unsent = [...plan.withheld].filter(later => later.key === key && later.branchId === branchId);
      if (unsent.length === 0) continue;
      const row = [entry, ...unsent].reduce<Record<string, unknown>>(
        (before, { action: { patch } }) => (patch ? { ...before, ...patch } : {}),
        {}
      );
      const parents = localRows.parentsOf(rowRefOf(key).repository, row);
      const missing = parents.filter(parent => rowKeyOf(parent) === missingRowOf(rejection));
      const isArriving = (await localRows.unpushedAmong(missing, refusedNow)).size > 0;
      rows.push({
        plan,
        refused,
        unsent: unsent.map(later => ({ entry: later, rejection })),
        parents: parents.map(rowKeyOf),
        isLost: missing.length > 0 && !isArriving && !isSent(plans, missing[0])
      });
    }
  }
  return rows;
}

/** 因为哪一行不在远端而被拒，见 {@link rowKeyOf} */
const missingRowOf = ({ dependsOn }: RemoteChangeRejection): string | undefined =>
  dependsOn && 'entityId' in dependsOn ? entityRefKey(dependsOn) : undefined;

/** 这一轮推了它，而且推上去了 */
const isSent = (plans: readonly RepositoryPushPlan[], row: RowRef): boolean =>
  plans.some(({ entries, remoteIdsByChange }) =>
    entries.some(
      ({ key, actionKind, sourceChanges }) =>
        actionKind !== 'deletes' && remoteIdsByChange.has(sourceChanges[0]) && rowKeyOf(rowRefOf(key)) === rowKeyOf(row)
    )
  );

/** 删除被拒、远端却已经没有这一行，而它的上级这一轮删成了；上级也是这样被带走的，一层层往下算 */
function cascadedRemovals(
  localRows: RejectedLocalRows,
  rowsByPlan: ReadonlyMap<RepositoryPushPlan, RemoteRows>,
  plans: readonly RepositoryPushPlan[]
): ReadonlySet<RejectedPushEntry> {
  const removed = new Set(
    plans.flatMap(({ entries, remoteIdsByChange }) =>
      entries
        .filter(({ actionKind, sourceChanges }) => actionKind === 'deletes' && remoteIdsByChange.has(sourceChanges[0]))
        .map(({ key }) => rowKeyOf(rowRefOf(key)))
    )
  );
  const missing = [...rowsByPlan].flatMap(([{ rejectedEntries }, remoteRows]) =>
    rejectedEntries.filter(
      ({ entry, rejection }) => entry.actionKind === 'deletes' && !remoteRows.has(rejectedRowKey(rejection))
    )
  );
  const cascaded = new Set<RejectedPushEntry>();
  for (let count = -1; count !== cascaded.size;) {
    count = cascaded.size;
    for (const item of missing.filter(candidate => !cascaded.has(candidate))) {
      const ref = rowRefOf(item.entry.key);
      const before = item.entry.sourceChanges.at(-1)!.inversePatch ?? {};
      if (!localRows.parentsOf(ref.repository, before).some(parent => removed.has(rowKeyOf(parent)))) continue;
      cascaded.add(item);
      removed.add(rowKeyOf(ref));
    }
  }
  return cascaded;
}

/**
 * 要从本机删掉的行，下面挂着的有没有还要再推的：没推上去的改动，或者这一轮被拒、留到下一次的
 *
 * @param localRows - 写回执的事务里看到的本机的行
 * @param removals - 退回本机就是删掉那一行的
 * @param rejected - 这一轮被拒的全部条目
 * @param answered - 不算没推的改动：被拒的，和先不发的；后者跟着同一行被拒的新建走
 */
async function awaitingChildren(
  localRows: RejectedLocalRows,
  removals: readonly RejectedPushEntry[],
  rejected: readonly RejectedPushEntry[],
  answered: ReadonlySet<number>
): Promise<(item: RejectedPushEntry, kept: ReadonlySet<RejectedPushEntry>) => boolean> {
  const children = await localRows.childrenOf(removals.map(({ entry }) => rowRefOf(entry.key)));
  const unpushed = await localRows.unpushedAmong([...children.values()].flat(), answered);
  const byRow = Map.groupBy(rejected, rejectedRowOf);
  return (item, kept) =>
    (children.get(rejectedRowOf(item)) ?? [])
      .map(rowKeyOf)
      .some(child => unpushed.has(child) || (byRow.get(child) ?? []).some(entry => kept.has(entry)));
}

/** 条目 → 这一轮里排在它后面的、同一行的条目 */
function laterEntriesOf({ entries }: RepositoryPushPlan): (entry: CompactedPushEntry) => readonly CompactedPushEntry[] {
  const byKey = Map.groupBy(entries, ({ key }) => key);
  return entry => {
    const siblings = byKey.get(entry.key)!;
    return siblings.slice(siblings.indexOf(entry) + 1);
  };
}

/** 同一条分支上，这一行后面已经有一条被远端收下 */
function isSuperseded(
  { remoteIdsByChange }: RepositoryPushPlan,
  { entry }: RejectedPushEntry,
  laterOf: ReturnType<typeof laterEntriesOf>
): boolean {
  return laterOf(entry).some(
    ({ branchId, sourceChanges }) =>
      branchId === entry.branchId && sourceChanges.every(change => remoteIdsByChange.has(change))
  );
}

/** 引用的行留着，因为它不在远端而被拒的也留着，一层层往下传；删除被拒说的是还有行引用它，不在此列 */
function keepDependents(rejected: readonly RejectedPushEntry[], kept: Set<RejectedPushEntry>): void {
  const dependents = Map.groupBy(
    rejected.filter(({ entry }) => entry.actionKind !== 'deletes'),
    ({ rejection }) => missingRowOf(rejection)
  );
  // Set 一边遍历一边追加，走到没有新的为止
  for (const { rejection } of kept) for (const item of dependents.get(rejectedRowKey(rejection)) ?? []) kept.add(item);
}

/**
 * 被拒的那些行，除了被拒的这几条之外还有哪些变更没推上去；哪条分支上的都算
 *
 * @remarks
 * 只算这一轮排进了请求、还没送到的，和这一轮开始之后才写的。更早的不会再推：新建又删掉、互相抵消的两条没有条目，
 * 永远拿不到回执，三个字段一直空着。
 */
async function otherPendingChanges(executor: TransactionExecutor, plan: RepositoryPushPlan): Promise<AiaoRxChange[]> {
  const { namespace, entity } = plan.repository;
  const pending = await executor.getRepository(AiaoRxChange).find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: namespace },
        { field: 'entity', operator: '=', value: entity },
        {
          field: 'entityId',
          operator: 'in',
          value: getAiaoRxChangeEntityIdQueryValues(
            plan.rejectedEntries.map(({ rejection }) => rejection.entity.entityId)
          )
        },
        { field: 'revertChangeId', operator: '=', value: null },
        { field: 'remoteId', operator: '=', value: null },
        { field: 'rejectedAt', operator: '=', value: null }
      ]
    } as never
  });
  const [planned, refused] = [changeIdsOf(plan.entries), changeIdsOf(plan.rejectedEntries.map(({ entry }) => entry))];
  const readUpTo = maxPlanChangeId(plan);
  return pending.filter(({ id }) => id > readUpTo || (planned.has(id) && !refused.has(id)));
}

/** 水位线推到这一轮查出来的最后一条变更；只在每个条目都拿到了回执时才能调用 */
async function advanceWatermark(
  executor: TransactionExecutor,
  plan: RepositoryPushPlan,
  pushedAt: Date
): Promise<void> {
  await executor.getRepository(AiaoRxSync).update(plan.source.repoSync, {
    lastPushedChangeId: maxPlanChangeId(plan),
    lastPushedAt: pushedAt,
    updatedAt: pushedAt
  });
}

/**
 * 本轮落库要动的变更：拿到远端 id 的，以及被拒条目、先不发的条目的全部源变更；后者可能跟着上级一起退回。
 *
 * @internal
 */
function pushTouchedChanges(plan: RepositoryPushPlan): AiaoRxChange[] {
  const unaccepted = [...plan.rejectedEntries.map(({ entry }) => entry), ...plan.withheld];
  return [...plan.remoteIdsByChange.keys(), ...unaccepted.flatMap(({ sourceChanges }) => sourceChanges)];
}

/**
 * 本计划全部源变更里最大的 change id，即落库后的水位线。
 *
 * @internal
 */
function maxPlanChangeId(plan: RepositoryPushPlan): number {
  return maxChangeIdOf(plan.source.localChanges);
}

/**
 * 记下落库会改动的内存状态（变更的回执字段、同步记录的水位线），返回把它们还原的函数。
 *
 * @internal
 */
function snapshotPushState(plan: RepositoryPushPlan): () => void {
  const { repoSync } = plan.source;
  const { lastPushedChangeId, lastPushedAt, updatedAt } = repoSync;
  const restorers = pushTouchedChanges(plan).map(change => {
    const { remoteId, rejectedAt, rejection, inversePatch } = change;
    return () => restoreInMemory(change, { remoteId, rejectedAt, rejection, inversePatch });
  });
  return () => {
    for (const restore of restorers) restore();
    restoreInMemory(repoSync, { lastPushedChangeId, lastPushedAt, updatedAt });
  };
}

/**
 * 事务没有提交，把实例退回写之前的样子，连同它用来比差异的基线
 *
 * @remarks
 * 写入一执行基线就跟着走了，不等提交。只退属性的话，被接受的单独再落一次时又写上同样的 `remoteId`，与基线比不出差异，
 * 什么也不写、也不报错：这些改动下一轮会重发，把别人后来的值盖回去。
 */
const restoreInMemory = <T extends object>(entity: T, previous: Partial<T>): void => {
  Object.assign(entity, previous);
  tryGetEntityStatus(entity)?.replace({ ...previous });
};

/**
 * 在事务内标记被拒：条目的全部源变更写 `rejectedAt` / `rejection`。
 *
 * @internal
 */
async function markRejected(
  executor: TransactionExecutor,
  entries: readonly RejectedPushEntry[],
  at: Date
): Promise<void> {
  for (const { entry, rejection } of entries) {
    for (const change of entry.sourceChanges) {
      change.rejectedAt = at;
      change.rejection = rejection;
    }
  }
  if (entries.length > 0) await executor.saveMany(entries.flatMap(({ entry }) => entry.sourceChanges));
}

/**
 * 被拒对齐改写的是**当前 active 分支**的业务投影，提交前必须确认它仍是规划时的那个分支。
 *
 * @remarks
 * 远端往返期间切过分支时，把旧分支的被拒对齐写下去会覆盖另一个分支的投影（切到 feature），
 * 或改写一份被切走又重建过的投影（main→feature→main：分支 id 对得上，激活代际对不上）。
 * 此时一条被拒都不落：内存标记回滚、这些仓库的水位线不动，回到该分支后的下一轮推送会再拿一次回执。
 *
 * active 分支经**本事务**读：走 `sm.getCurrentBranch()` 会排在已持有的事务后面。
 * 激活代际只覆盖本实例内的切换；跨标签页的切换只由持久化的 active 分支兜住，A→B→A 不可见。
 *
 * 远端往返期间实例换挂到了可写检出位（US-314 B1.4）同样整轮失败：换挂不动 active 分支，上面两项都对得上，
 * 但本事务落在检出位那套表上，被拒对齐会把远端值写进检出位的表。
 *
 * 只在有被拒要落时校验：被接受的只写回执与水位线、不碰业务投影，不值得为一次分支切换让正常推送整轮重推。
 *
 * @internal
 */
async function assertPlansOnActiveBranch(
  sm: SyncManager,
  executor: TransactionExecutor,
  plans: readonly RepositoryPushPlan[]
): Promise<void> {
  assertSyncOnMainCheckout(executor.tableSet, 'push');
  const active = await assertSingleActiveBranch(executor);
  const generation = sm.branchSwitchGeneration;
  const stale = plans.find(({ source }) => source.branchId !== active.id || source.branchGeneration !== generation);
  if (stale) {
    throw new AiaoRxError(
      `Branch switched while pushing ${repositoryKey(stale.repository)} from branch ${stale.source.branchId}; ` +
        `rejected receipts are not applied to active branch ${active.id}.`
    );
  }
}

/**
 * 向远端取被拒实体的当前行，按 {@link rejectedRowKey} 索引；远端没有的行不出现在结果里。
 *
 * @remarks
 * 按回执里的实体引用分组查（`namespace:entity` 作为 `findByIds` 的实体名），不假设被拒实体都属于本仓。
 *
 * @internal
 */
async function fetchRejectedRemoteRows(plan: RepositoryPushPlan): Promise<Map<string, Record<string, unknown>>> {
  const rows = new Map<string, Record<string, unknown>>();
  const idsByScope = new Map<string, string[]>();
  for (const { rejection } of plan.rejectedEntries) {
    const scope = `${rejection.entity.namespace}:${rejection.entity.entity}`;
    const ids = idsByScope.get(scope) ?? [];
    ids.push(rejection.entity.entityId);
    idsByScope.set(scope, ids);
  }

  for (const [scope, ids] of idsByScope) {
    const found = await firstValueFrom(plan.remoteAdapter.findByIds<Record<string, unknown>>(scope, ids));
    for (const row of found) rows.set(`${scope}:${String(row['id'])}`, row);
  }
  return rows;
}

/**
 * 被拒实体在 {@link fetchRejectedRemoteRows} 结果里的键：回执的实体引用，`entityId` 已是字符串形式。
 *
 * @internal
 */
const rejectedRowKey = ({ entity }: RemoteChangeRejection): string => entityRefKey(entity);

const entityRefKey = ({ namespace, entity, entityId }: RemoteEntityRef): string => `${namespace}:${entity}:${entityId}`;

/** 在写回执的事务里读分叉点，见 {@link visibilityOf} */
async function visibilityInside(
  executor: TransactionExecutor,
  branchIds: readonly string[]
): Promise<ChangeVisibility> {
  const branches = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...branchIds] }] }
  });
  return visibilityOf(branches, branchIds);
}

/**
 * 这一轮被拒的行：日志切开推时一行可以被拒几次，远端的当前行只有一份，合在一起退
 *
 * @internal
 */
async function readRejectedRows(
  executor: TransactionExecutor,
  { plan, remoteRows, entries, pending }: PreparedRejections
): Promise<RejectedRow[]> {
  if (entries.length === 0) return [];
  const localIds = await localRowIds(executor, plan.source.entityType, entries);
  const accepted = Map.groupBy(await acceptedChanges(executor, plan, entries), change => getAiaoRxChangeKey(change));
  const settling = changeIdsOf(entries.map(({ entry }) => entry));
  return [...Map.groupBy(entries, ({ entry }) => entry.key)].map(([key, items]) => ({
    key,
    refused: items
      .flatMap(({ entry }) => entry.sourceChanges)
      .sort((left, right) => left.id - right.id)
      .map(toRefused),
    standing: [...(accepted.get(key) ?? []), ...(pending.get(key) ?? []).filter(({ id }) => !settling.has(id))],
    remote: remoteRows.get(rejectedRowKey(items[0].rejection)),
    isLocal: localIds.has(items[0].rejection.entity.entityId)
  }));
}

const toRefused = (source: AiaoRxChange): RefusedChange => {
  const { id, branchId, type, patch, inversePatch } = source;
  return { id, branchId, type, patch, inversePatch, source };
};

/** 当前分支与它的祖先上，这几行已经被远端收下的变更；这一轮的回执已经写下，也算在内 */
async function acceptedChanges(
  executor: TransactionExecutor,
  { repository: { namespace, entity }, source }: RepositoryPushPlan,
  entries: readonly RejectedPushEntry[]
): Promise<AiaoRxChange[]> {
  const ids = [...new Set(entries.map(({ rejection }) => rejection.entity.entityId))];
  return executor.getRepository(AiaoRxChange).find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: namespace },
        { field: 'entity', operator: '=', value: entity },
        { field: 'entityId', operator: 'in', value: getAiaoRxChangeEntityIdQueryValues(ids) },
        { field: 'branchId', operator: 'in', value: [...source.branchIds] },
        { field: 'revertChangeId', operator: '=', value: null },
        { field: 'remoteId', operator: '!=', value: null }
      ]
    } as never
  });
}

/**
 * 算出被拒的行在本机的对齐动作，见 {@link addAlignment}
 *
 * @internal
 */
function collectRejectionAlignment(rows: readonly RejectedRow[], isVisible: ChangeVisibility): SwitchVersionActions {
  const actions: SwitchVersionActions = { deletes: new Map(), updates: new Map(), inserts: new Map() };
  for (const row of rows) addAlignment(actions, row, isVisible);
  return actions;
}

/**
 * 被拒的实体里，本地业务表还有哪些行。
 *
 * @remarks
 * 被拒的修改，本地的行不一定还在：在 `main` 上改了没推、分出子分支，子分支又拉到别人的删除，之后才一起推。
 *
 * @internal
 */
async function localRowIds(
  executor: TransactionExecutor,
  EntityType: EntityType,
  rejected: readonly RejectedPushEntry[]
): Promise<ReadonlySet<string>> {
  if (rejected.length === 0) return new Set();
  const ids = rejected.map(({ rejection }) => rejection.entity.entityId);
  const rows = await executor.getRepository(EntityType).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: ids }] }
  } as never);
  return new Set(rows.map(row => String((row as { id: unknown }).id)));
}

/**
 * 把一段对齐动作写进本地业务表。
 *
 * @remarks
 * 走 `executor.mergeChanges(…, true)` 关触发器写入：对齐是「把远端投影抄回本地」，不是一次用户改动，
 * 不能产生 `AiaoRxChange`，否则下一轮会把远端拒绝过的值又推一次。
 * 受信写入声明是一次性的，每次 `mergeChanges` 前都要重新声明。
 *
 * @internal
 */
async function alignRejectedEntities(executor: TransactionExecutor, actions: SwitchVersionActions): Promise<void> {
  if (actions.inserts.size + actions.updates.size + actions.deletes.size === 0) return;

  declareTrustedWrite(executor, {
    file: 'push-repository.ts',
    symbol: 'alignRejectedEntities',
    intent: TrustedWriteIntent.remote_sync
  });
  await executor.mergeChanges(actions, undefined, true);
}

const ACTION_KIND_OP = {
  deletes: 'DELETE',
  updates: 'UPDATE',
  inserts: 'INSERT'
} as const satisfies Record<CompactedActionKind, SyncRejection['op']>;

/**
 * 被拒条目 → 上报给 `SyncStateHub` 的清单项；`op` 取压缩后真正发给远端的那个操作。
 *
 * @internal
 */
function toSyncRejections(rejectedEntries: readonly RejectedPushEntry[], at: Date): SyncRejection[] {
  return rejectedEntries.map(({ entry, rejection }) => ({
    namespace: rejection.entity.namespace,
    entity: rejection.entity.entity,
    entityId: rejection.entity.entityId,
    op: ACTION_KIND_OP[entry.actionKind],
    code: rejection.code,
    reason: rejection.reason,
    message: rejection.message,
    ...(rejection.dependsOn ? { dependsOn: rejection.dependsOn } : {}),
    at,
    changeIds: entry.sourceChanges.map(change => change.id)
  }));
}

/**
 * 整次推送结束后把收集到的被拒清单上报一次；没有被拒就不报（不清掉上一轮的清单）。
 *
 * @param sm - SyncManager 实例
 * @param rejections - 整次操作已落库的被拒清单
 *
 * @internal
 */
export function reportPushRejections(sm: SyncManager, rejections: readonly SyncRejection[]): void {
  if (rejections.length > 0) sm.rx.syncState.reportRejections(rejections);
}

/**
 * 单仓库推送变更（内部实现）
 *
 * 看不到别的表，只按本表的外键排次序；一段里开头的删除与写入合成一趟，最后才删的另起一趟。
 *
 * @internal
 */
async function pushSingleRepository(
  sm: SyncManager,
  namespace: string,
  entity: string,
  options: Required<PushRepositoryOptions>,
  inFlight: PushInFlightSession,
  rejections: SyncRejection[]
): Promise<PushRepositoryOutcome> {
  const source = await loadUnpushedChanges(sm, namespace, entity, inFlight);
  if ('emptyResult' in source) return source.emptyResult;
  const steps = arrangePushSteps([source], source.branchIds);
  const planned = await planRepositoryPush(sm, source, steps);
  if ('emptyResult' in planned) return planned.emptyResult;

  const reconcile = options.conditional ? await conditionalRead(sm, planned) : undefined;
  if (options.conditional && !reconcile) return unwritten(planned.repository, 'ineligible');
  for (const [index, round] of singleRepositoryRounds(steps).entries()) {
    for (const step of round) keepParentsOfRefused([planned], step);
    const entries = takeSendable(
      planned,
      round.flatMap(step => step.entries.get(source) ?? [])
    );
    // 条件只加在第一批上，见 pushPlanEntries
    const read = reconcile && { ...reconcile, conditional: index === 0 };
    await pushPlanEntries(sm, planned, entries, options.batchSize, read);
    if (planned.conflict) break;
  }
  if (planned.conflict) return unwritten(planned.repository, 'remote');
  for (const step of steps) keepParentsOfRefused([planned], step);
  const result = (await commitPushPlans(sm, [planned], rejections)).get(planned);
  if (!result) throw new AiaoRxError(`Internal error: push result missing for ${namespace}:${entity}`);
  // 与级联路径同一个失败出口，见 throwPushFailure 的 @remarks
  if (!result.success) throwPushFailure(result);
  return result;
}

/**
 * 同一段里相邻的「先删」与「写入」合成一趟，请求数与只有一张表时一样；「最后才删」要先看写入的回执，另起一趟
 *
 * @remarks
 * 两段不能合：同一行在两段里可以各有一条，一次请求里每行只能有一条。
 */
function singleRepositoryRounds(
  steps: readonly PushStep<RepositoryPushSource>[]
): (readonly PushStep<RepositoryPushSource>[])[] {
  const rounds: PushStep<RepositoryPushSource>[][] = [];
  for (const step of steps) {
    const last = rounds.at(-1);
    if (last && last[0].part === step.part && !step.leaves && !last.at(-1)!.leaves) last.push(step);
    else rounds.push([step]);
  }
  return rounds;
}

/**
 * 条件推送的读取范围（US-247）：这个仓库按本机进度从游标起读，写入请求带着它做条件写入、带回对账读取
 *
 * @returns 做不了条件写入（远端不支持写入核对或带回读取、不能批读、快照没拉完）时为 `undefined`
 */
async function conditionalRead(sm: SyncManager, plan: RepositoryPushPlan): Promise<RemoteMergeOptions['reconcile']> {
  const remote = plan.remoteAdapter;
  if (!remote.supportsMergeReconcile || !remote.supportsExpectedBackendId) return undefined;
  const scope = await exchangeScope(sm, remote, [plan.repository], RECONCILE_PAGE_LIMIT);
  if (!scope || scope.requests.some(request => request.cursor === null)) return undefined;
  return { requests: scope.requests, limit: RECONCILE_PAGE_LIMIT, conditional: true };
}

/** 一组变更里最大的 change id（调用方保证非空）；用 `reduce`，`Math.max(...)` 在超大数组上会撑破调用栈 */
const maxChangeIdOf = (changes: readonly AiaoRxChange[]): number =>
  changes.reduce((max, change) => (change.id > max ? change.id : max), changes[0].id);

/**
 * 查询指定仓库的未推送变更
 *
 * @param atMostChangeId - 只查不超过它的变更；认领之后的复查只认认领覆盖的区间
 *
 * @internal
 */
async function queryUnpushedChanges(
  changeRepo: IRepository<typeof AiaoRxChange>,
  branchIds: string[],
  lastPushedChangeId: number | null,
  namespace: string,
  entityFilter: string[],
  atMostChangeId?: number
): Promise<AiaoRxChange[]> {
  const baseRules: AiaoRxChangeRuleGroup['rules'] = [
    { field: 'revertChangeId', operator: '=', value: null },
    { field: 'remoteId', operator: '=', value: null },
    // 被拒变更（rejectedAt 非空）的 remoteId 也一直是 null，但它永远不会再被推送，
    // 必须和 remoteId = null 一起排除，否则会被当成待推变更反复捞出来
    { field: 'rejectedAt', operator: '=', value: null },
    // 实体名在不同 namespace 下可以重名，只按 entity 过滤会把别的 namespace 的
    // 变更一起捞出来错推，同时把对方的水位线推进导致后续漏推
    { field: 'namespace', operator: '=', value: namespace }
  ];

  // 分支过滤（支持多分支）
  if (branchIds.length === 1) {
    baseRules.push({ field: 'branchId', operator: '=', value: branchIds[0] });
  } else {
    baseRules.push({ field: 'branchId', operator: 'in', value: branchIds });
  }

  // 添加仓库过滤（实体名）
  if (entityFilter && entityFilter.length > 0) {
    baseRules.push({ field: 'entity', operator: 'in', value: entityFilter });
  }

  // 添加变更 ID 过滤
  if (lastPushedChangeId !== null) {
    baseRules.push({ field: 'id', operator: '>', value: lastPushedChangeId });
  }
  if (atMostChangeId !== undefined) {
    baseRules.push({ field: 'id', operator: '<=', value: atMostChangeId });
  }

  return await changeRepo.find({
    where: {
      combinator: 'and',
      rules: baseRules
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
}
