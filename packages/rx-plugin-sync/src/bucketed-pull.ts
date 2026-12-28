import {
  AiaoRxChange,
  AiaoRxError,
  AiaoRxSync,
  declareTrustedWrite,
  getAiaoRxChangeKey,
  isDurabilityLostError,
  isEntityMatchWhere,
  LWWConflictResolver,
  MAIN_BRANCH_ID,
  repositoryKey,
  TrustedWriteIntent,
  type AiaoRxAdapterLocalBase,
  type AiaoRxAdapterRemoteBase,
  type Conflict,
  type EntityType,
  type IRepository,
  type PullRepositoryOptions,
  type PullRepositoryResult,
  type RemoteChange,
  type RuleGroup
} from '@aiao/rx';
import { getAncestorBranchIds } from './branch-utils.js';
import type { AiaoRxBucketCleanupBlockedError } from './bucket-cleanup-blocked-error.js';
import { prefetchBuckets, progressId, type PrefetchedBucket, type PullSyncInfo } from './bucket-exchange.js';
import { departuresOf, remainingRows, settleDepartures } from './bucketed-departures.js';
import { insertMissing } from './bucketed-missing-rows.js';
import {
  entityIdentityKey,
  findBucketRows,
  planRowCleanup,
  removeBucketScope,
  removeMappingsElsewhere,
  scopedEntityKey,
  type BucketScope
} from './bucketed-scope-cleanup.js';
import { AiaoRxChangeRecordTally } from './change-record-tally.js';
import { commitAndRecord, isStorageNotWritableError } from './committed-transaction.js';
import { withActualTime } from './log-time.js';
import { entriesOverOwn, isWithinReach, ownAmong, ownChangeReach, type OwnChangeReach } from './own-later-changes.js';
import { referencesAfter } from './pending-children.js';
import { dropEchoes } from './pending-echoes.js';
import { fitMerges } from './pending-fit.js';
import { announceConflicts, reportConflicts } from './pending-lost.js';
import { declareRestatements, settleParents } from './pending-parents.js';
import { PendingScope, roundOf } from './pending-scope.js';
import { pullLineagePage } from './pull-ancestor-changes.js';
import {
  countActions,
  markLocalChangesSuperseded,
  queryPendingLocalChanges,
  resolveConflictsAndBuildActions,
  rewritePendingChanges
} from './pull-conflict-utils.js';
import { applyWholePage, type PageAttempt } from './pull-cut-page.js';
import { repeatDeletes } from './pull-returned-rows.js';
import { selectForeignChanges } from './pull-round.js';
import { bindScopedIdentity, RemoteBackendMismatchError, settleRemoteBackend } from './remote-backend.js';
import { AiaoRxSyncBucketProgress, AiaoRxSyncBucketRow } from './scoped-sync.entity.js';
import { entityBuckets, filterFingerprint, type ScopedEntitySyncInfo, type ScopedSyncAdapter } from './scoped-sync.js';
import { assertSyncOnMainCheckout } from './sync-manager.utils.js';
import type { SyncManager } from './SyncManager.js';

type BucketedRemoteAdapter = AiaoRxAdapterRemoteBase & ScopedSyncAdapter;

interface ScopedChange extends RemoteChange {
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  snapshotComplete?: boolean;
  bucket?: string | null;
}

/**
 * 一个分区这一轮拉到了哪：每提交一批就记进来
 *
 * @remarks
 * 拉取中途失败时，之前已提交的那些照样算数：撤销边界只认已提交的改写，丢掉它们就会让用户撤销到同步之前。
 */
interface BucketScopeTally {
  pulled: number;
  /** 按记录计的条数：快照行各算一条，增量日志按事务去重（US-226）；一个仓库的各分区共用一份，事务跨区也只算一条 */
  readonly records: AiaoRxChangeRecordTally;
  compacted: number;
  /** 提交了的本地业务行改写，含清理删掉的行 */
  applied: number;
  conflictsResolved: number;
  hasMore: boolean;
  /** 离开分区、却还被本地别的行引用而留下的行，每批一条 */
  blocked: AiaoRxBucketCleanupBlockedError[];
  /** 当前规则下这个分区的快照已经拉完并落库：它按旧规则同步的作用域可以退役 */
  snapshotComplete: boolean;
}

/** 一批落库之后交回的东西 */
interface ScopedBatchResult {
  progress: AiaoRxSyncBucketProgress;
  applied: number;
  /** 压缩掉的条数；快照不计 */
  compacted: number;
  conflicts: readonly Conflict[];
  blocked: AiaoRxBucketCleanupBlockedError | undefined;
}

/** 写完的一页 */
interface ScopedPage {
  /** 后面还有 */
  readonly hasMore: boolean;
  readonly progress: AiaoRxSyncBucketProgress;
}

const emptyTally = (records: AiaoRxChangeRecordTally): BucketScopeTally => ({
  pulled: 0,
  records,
  compacted: 0,
  applied: 0,
  conflictsResolved: 0,
  hasMore: false,
  blocked: [],
  snapshotComplete: false
});

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/** 清理不再拉取的作用域要用的上下文 */
interface RetiredScopeContext {
  readonly localAdapter: AiaoRxAdapterLocalBase;
  readonly entities: readonly EntityType[];
  readonly EntityType: EntityType;
  readonly repoSync: AiaoRxSync;
  readonly repository: { namespace: string; entity: string };
  readonly branchId: string;
}

type PullFailure = PullRepositoryResult['failures'][number];

/** 调用方没给裁决器：逐个字段合并 */
const FIELD_BY_FIELD = new LWWConflictResolver();

export async function pullBucketedRepositoryIfSupported(
  sm: SyncManager,
  remoteAdapter: AiaoRxAdapterRemoteBase,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  namespace: string,
  entity: string,
  branchId: string,
  options: PullRepositoryOptions,
  filter: RuleGroup | undefined,
  syncInfo?: PullSyncInfo
): Promise<PullRepositoryResult | null> {
  if (!isBucketedRemoteAdapter(remoteAdapter)) {
    // 交回通用日志拉取：入口推迟的远端身份核对在那次往返之前补上（US-245）
    await settleRemoteBackend(sm);
    return null;
  }

  // `pull()` 一轮问一次全部仓库的登记信息，带着答案来的不再重问（US-236）
  if (!syncInfo && !filter && branchId === MAIN_BRANCH_ID) {
    const repo = { namespace, entity };
    syncInfo = (await prefetchBuckets(sm, remoteAdapter, [repo], options.limit ?? 1000))?.get(repositoryKey(repo));
  }
  // 批读首页在请求里核对过远端身份；带过滤条件、不在主干或没有批读时，在下一次远端往返之前补上（US-245）
  if (!syncInfo?.first) await settleRemoteBackend(sm);
  const { bucketed, bucketScope } = syncInfo ?? (await remoteAdapter.getEntitySyncInfo(namespace, entity));
  if (syncInfo?.first && (filter || branchId !== MAIN_BRANCH_ID))
    throw new AiaoRxError('Bucket exchange scope changed');
  if (!bucketed) return null;

  const branchIds = await getAncestorBranchIds(sm, branchId);
  return pullBucketedRepository(
    sm,
    remoteAdapter,
    localAdapter,
    EntityType,
    repoSync,
    namespace,
    entity,
    branchIds,
    options,
    filter,
    bucketScope,
    syncInfo?.first
  );
}

function isBucketedRemoteAdapter(adapter: AiaoRxAdapterRemoteBase): adapter is BucketedRemoteAdapter {
  const candidate = adapter as unknown as Partial<ScopedSyncAdapter>;
  return (
    typeof candidate.getCallerBuckets === 'function' &&
    typeof candidate.getEntitySyncInfo === 'function' &&
    typeof candidate.getBucketSnapshotPoint === 'function' &&
    typeof candidate.getBucketChangeCount === 'function' &&
    typeof candidate.pullBucketSnapshot === 'function' &&
    typeof candidate.pullBucketChanges === 'function'
  );
}

async function pullBucketedRepository(
  sm: SyncManager,
  remoteAdapter: BucketedRemoteAdapter,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  namespace: string,
  entity: string,
  branchIds: readonly string[],
  options: PullRepositoryOptions,
  filter: RuleGroup | undefined,
  bucketScope: ScopedEntitySyncInfo['bucketScope'],
  first?: PrefetchedBucket
): Promise<PullRepositoryResult> {
  const branchId = branchIds[0];
  const fingerprint = filterFingerprint(filter, bucketScope);
  if (first?.page.kind === 'error') throw new AiaoRxError(`Bucket exchange failed for ${entity}: ${first.page.code}`);
  if (first) await bindScopedIdentity(sm);
  const granted = first?.buckets ?? (await sm.readableBuckets(remoteAdapter));
  const readable = first?.page.kind === 'revoked' ? granted.filter(bucket => bucket !== first.request.bucket) : granted;
  const buckets = entityBuckets(readable, bucketScope).sort();
  const progressRepository = localAdapter.getRepository(AiaoRxSyncBucketProgress);
  const existingProgress = await findRepositoryProgress(progressRepository, namespace, entity, branchId);

  const repository = { namespace, entity };
  const totals = emptyTally(new AiaoRxChangeRecordTally());
  const failures: PullFailure[] = [];
  const covered = new Set<string>();
  const conflictResolver = options.conflictResolver ?? FIELD_BY_FIELD;
  const retired: RetiredScopeContext = {
    localAdapter,
    entities: sm.rx.config.entities,
    EntityType,
    repoSync,
    repository,
    branchId
  };

  // 撤销的分区逐个清：一个作用域清不干净只记它的失败，不挡仍有授权的分区
  const revoked = existingProgress.filter(progress => !readable.includes(progress.bucket));
  // 入口已核对身份，快照和增量各在落库前复核。授权查询若导致删除，也必须在删除前复核。
  if (revoked.length) await sm.verifyRemoteBackend();
  for (const progress of revoked) {
    await removeRetiredScope(retired, progress, totals, failures);
  }

  // 一个分区失败不挡其他分区；失败之前已提交的那些照样计入
  for (const bucket of buckets) {
    const scope: BucketScope = { namespace, entity, branchId, bucket, filterFingerprint: fingerprint };
    const tally = emptyTally(totals.records);
    const failure = await pullBucketScope(
      tally,
      sm,
      remoteAdapter,
      localAdapter,
      EntityType,
      repoSync,
      scope,
      branchIds,
      options,
      filter,
      conflictResolver,
      first
    ).then(() => undefined, toError);
    totals.pulled += tally.pulled;
    totals.compacted += tally.compacted;
    totals.applied += tally.applied;
    totals.conflictsResolved += tally.conflictsResolved;
    totals.hasMore ||= tally.hasMore || failure !== undefined;
    failures.push(...tally.blocked.map(error => ({ repository, error })));
    if (failure) failures.push({ repository, error: failure });
    if (tally.snapshotComplete) covered.add(bucket);
  }

  // 换了同步规则：一个分区按新规则的快照拉完并落库，才退役它按旧规则同步的作用域。只拉了一页、或拉到一半失败时
  // 新规则还没覆盖旧范围，这时退役会把仍然匹配、只是还没轮到的行从本机删掉
  const complete = covered.size === buckets.length && !failures.length;
  const outdated = existingProgress.filter(
    progress =>
      progress.bucket !== '' &&
      readable.includes(progress.bucket) &&
      progress.filterFingerprint !== fingerprint &&
      (covered.has(progress.bucket) || (complete && !buckets.includes(progress.bucket)))
  );
  if (outdated.length) await sm.verifyRemoteBackend();
  for (const progress of outdated) {
    await removeRetiredScope(retired, progress, totals, failures);
  }

  // 每次都记下拉取时间，进度总有落库
  const now = new Date();
  try {
    await localAdapter.transaction(async executor => {
      const repository = executor.getRepository(AiaoRxSync);
      await repository.update(repoSync, {
        lastPulledAt: now,
        updatedAt: now
      });
    });
  } catch (error) {
    // 写不进持久存储、前面又有提交了的：抛出去就把已提交的那些一起丢了，只记成失败
    const lost = [error, ...failures.map(failure => failure.error)].some(isDurabilityLostError);
    const refusedAfterCommit = isStorageNotWritableError(error) && totals.applied > 0;
    if (!lost && !refusedAfterCommit) throw error;
    failures.push({ repository, error: toError(error) });
  }

  return {
    repository,
    pulled: totals.pulled,
    pulledRecords: totals.records.count,
    compacted: totals.compacted,
    applied: totals.applied,
    hasMore: totals.hasMore,
    conflictsResolved: totals.conflictsResolved,
    conflictsDeferred: 0,
    persistedProgress: true,
    historyInvalidated: totals.applied > 0,
    failures
  };
}

/**
 * 清掉一个不再拉取的作用域（分区被撤销，或换了同步规则），从本机删掉的行计进 `totals`
 *
 * @remarks
 * 还被本地别的行引用的行留下，连同作用域的进度行：下一次拉取再清。留下的原因与清理时的其他错误都只记进
 * `failures`，不往外抛——这一步排在拉取之前，抛出去会让同一实体仍有授权的分区这一轮全都拉不了。
 * 有行留下时，同一事务里删掉的其他行照样算数。
 */
async function removeRetiredScope(
  context: RetiredScopeContext,
  progress: AiaoRxSyncBucketProgress,
  totals: BucketScopeTally,
  failures: PullFailure[]
): Promise<void> {
  const { namespace, entity } = context.repository;
  const scope: BucketScope = {
    namespace,
    entity,
    branchId: context.branchId,
    bucket: progress.bucket,
    filterFingerprint: progress.filterFingerprint
  };
  try {
    await removeBucketScope(
      context.localAdapter,
      context.entities,
      context.EntityType,
      context.repoSync,
      scope,
      progress,
      ({ removed, blocked }) => {
        totals.applied += removed;
        if (blocked) failures.push({ repository: context.repository, error: blocked });
      }
    );
  } catch (error) {
    failures.push({ repository: context.repository, error: toError(error) });
  }
}

/** 记下提交了的一批 */
function recordBatch(
  tally: BucketScopeTally,
  result: ScopedBatchResult,
  changes: readonly RemoteChange[],
  isSnapshot: boolean
): void {
  tally.pulled += changes.length;
  if (isSnapshot) tally.records.addStandalone(changes.length);
  else tally.records.add(changes);
  tally.applied += result.applied;
  tally.compacted += result.compacted;
  tally.conflictsResolved += result.conflicts.length;
  if (result.blocked) tally.blocked.push(result.blocked);
  tally.snapshotComplete = result.progress.snapshotComplete;
}

/**
 * 拉一个分区：先补快照、再拉增量，每提交一批就记进 `tally`
 *
 * @throws 拉取或落库的错误原样抛出；之前已提交的批次已经记在 `tally` 里
 */
async function pullBucketScope(
  tally: BucketScopeTally,
  sm: SyncManager,
  remoteAdapter: BucketedRemoteAdapter,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  branchIds: readonly string[],
  options: PullRepositoryOptions,
  filter: RuleGroup | undefined,
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>,
  first?: PrefetchedBucket
): Promise<void> {
  const progressRepository = localAdapter.getRepository(AiaoRxSyncBucketProgress);
  let progress = await findProgress(progressRepository, scope);
  if (
    first &&
    (scope.bucket !== first.request.bucket ||
      (progress?.cursor ?? null) !== first.request.cursor ||
      (progress && (!progress.snapshotComplete || progress.remoteBackendId !== sm.remoteBackendId)))
  ) {
    throw new AiaoRxError('Bucket progress changed during exchange');
  }
  const snapshot = first?.page.kind === 'snapshot' ? first.page : undefined;
  const reach = await ownChangeReach(sm, branchIds);
  const entities = sm.rx.config.entities;
  /** 作用域作废：按它同步来的行连同进度清掉，快照要从头拉；删掉的行照样计入 */
  const resetScope = async (
    current: AiaoRxSyncBucketProgress
  ): Promise<AiaoRxBucketCleanupBlockedError | undefined> => {
    tally.snapshotComplete = false;
    const removal = await removeBucketScope(
      localAdapter,
      entities,
      EntityType,
      repoSync,
      scope,
      current,
      ({ removed }) => (tally.applied += removed)
    );
    return removal.blocked;
  };

  if (progress && progress.remoteBackendId !== sm.remoteBackendId) {
    // 旧远端同步来的行还被引用着就不能从头拉：进度行留着，这个分区这一轮记为失败，下一轮再清
    const retained = await resetScope(progress);
    if (retained) throw retained;
    progress = undefined;
  }

  // 远端身份的核对与通用拉取同一口径：入口核对一次（pullBucketedRepository），之后每次远端往返之后、
  // 落库之前再核对一次。前后两次都是同一个远端，夹在中间的那次往返才算数；上一次往返之后的核对
  // 就是下一次往返之前的核对，落库只动本地，不必在它前后再问一遍
  if (!progress) {
    const snapshotPoint =
      snapshot?.point ??
      (await remoteAdapter.getBucketSnapshotPoint(scope.namespace, scope.entity, scope.bucket, branchIds));
    if (!snapshot) await sm.verifyRemoteBackend();
    progress = await localAdapter.transaction(async executor => {
      const repository = executor.getRepository(AiaoRxSyncBucketProgress);
      const current = await findProgress(repository, scope);
      if (current && snapshot) throw new AiaoRxError('Bucket snapshot already started');
      if (current) return current;
      const created = Object.assign(sm.rx.entityManager.instantiate(AiaoRxSyncBucketProgress), {
        id: progressId(scope),
        namespace: scope.namespace,
        entity: scope.entity,
        branchId: scope.branchId,
        bucket: scope.bucket,
        filterFingerprint: scope.filterFingerprint,
        snapshotPoint,
        snapshotAfterId: null,
        cursor: 0,
        snapshotComplete: false,
        snapshotRunId: `${progressId(scope)}:${snapshotPoint}`,
        remoteBackendId: sm.remoteBackendId,
        lastPulledAt: null,
        createdAt: new Date(),
        updatedAt: new Date()
      });
      await repository.create(created);
      return created;
    });
  }
  tally.snapshotComplete = progress.snapshotComplete;

  const pageSize = options.limit ?? 1000;
  let latest = progress;
  /** 上一次没写成的，内存里的进度已经往前走了，从库里重读 */
  const progressFor = async (attempt: PageAttempt): Promise<AiaoRxSyncBucketProgress> => {
    if (attempt.pages === 1) return latest;
    const stored = await findProgress(progressRepository, scope);
    if (!stored) throw new AiaoRxError('Stale bucket page');
    return stored;
  };

  /** 拉一页快照、写一次；`read` 是已经拉好的首页 */
  const applySnapshot = async (attempt: PageAttempt, read?: typeof snapshot): Promise<ScopedPage> => {
    const limit = pageSize * attempt.pages;
    const current = await progressFor(attempt);
    const { namespace, entity, bucket } = scope;
    const rows =
      read?.rows ??
      (await remoteAdapter.pullBucketSnapshot(namespace, entity, bucket, filter, current.snapshotAfterId, limit));
    if (!read) await sm.verifyRemoteBackend();
    const hasMore = read?.hasMore ?? rows.length >= limit;
    const written = await applyScopedSnapshot(
      tally,
      sm,
      localAdapter,
      EntityType,
      repoSync,
      scope,
      current,
      rows,
      reach,
      filter,
      conflictResolver,
      hasMore ? attempt : undefined
    );
    return { hasMore, progress: written };
  };
  /** 写完一页快照；截在了中间的连后面的一起写 */
  const pullSnapshotPage = async (read?: typeof snapshot): Promise<boolean> => {
    const page = await applyWholePage(attempt => applySnapshot(attempt, attempt.pages === 1 ? read : undefined));
    latest = page.progress;
    return page.hasMore;
  };

  if (snapshot) {
    const hasMore = await pullSnapshotPage(snapshot);
    if (!hasMore || !options.fetchAll) {
      tally.hasMore = hasMore;
      return;
    }
  }
  let prefetched = first?.page.kind === 'changes' ? first.page : undefined;
  while (!latest.snapshotComplete) {
    try {
      const hasMore = await pullSnapshotPage();
      // 与增量同口径：没要 fetchAll 就只拉这一页、以 hasMore 告知。进度已随这一页落库，下一次从这页最后一个 id 接着拉
      if (hasMore && !options.fetchAll) {
        tally.hasMore = true;
        return;
      }
    } catch (error) {
      if (error instanceof RemoteBackendMismatchError) await resetScope(latest);
      throw error;
    }
  }

  /** 拉一页增量、写一次 */
  const applyChanges = async (attempt: PageAttempt): Promise<ScopedPage> => {
    const read = prefetched;
    prefetched = undefined;
    const limit = pageSize * attempt.pages;
    const current = await progressFor(attempt);
    const rows =
      read?.rows ?? (await pullScopedAncestorChanges(remoteAdapter, current.cursor, limit, scope, branchIds, filter));
    const hasMore = read?.hasMore ?? rows.length >= limit;
    if (rows.length === 0) return { hasMore, progress: current };
    if (!read) await sm.verifyRemoteBackend();
    const written = await applyScopedChanges(
      tally,
      sm,
      remoteAdapter,
      localAdapter,
      EntityType,
      repoSync,
      scope,
      current,
      rows,
      reach,
      filter,
      conflictResolver,
      hasMore ? attempt : undefined
    );
    return { hasMore, progress: written };
  };
  try {
    do {
      const page = await applyWholePage(applyChanges);
      tally.hasMore = page.hasMore;
      latest = page.progress;
    } while (tally.hasMore && options.fetchAll);
  } catch (error) {
    if (error instanceof RemoteBackendMismatchError) await resetScope(latest);
    throw error;
  }
}

/** 拉一个分区在游标之后的下一页增量：血缘上每条分支各读，共用一个游标（{@link pullLineagePage}） */
function pullScopedAncestorChanges(
  remoteAdapter: BucketedRemoteAdapter,
  sinceId: number,
  limit: number,
  scope: BucketScope,
  branchIds: readonly string[],
  filter: RuleGroup | undefined
): Promise<RemoteChange[]> {
  return pullLineagePage(
    (branchId, afterId) =>
      remoteAdapter.pullBucketChanges(afterId, limit, scope.namespace, scope.entity, scope.bucket, filter, branchId),
    sinceId,
    limit,
    branchIds
  );
}

async function applyScopedSnapshot(
  tally: BucketScopeTally,
  sm: SyncManager,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  progress: AiaoRxSyncBucketProgress,
  rows: readonly Record<string, unknown>[],
  reach: OwnChangeReach,
  filter: RuleGroup | undefined,
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>,
  cutShort: PageAttempt | undefined
): Promise<AiaoRxSyncBucketProgress> {
  // 后面没有了，这份快照就拉完了
  const snapshotComplete = !cutShort;
  const changes = rows.map(row => snapshotRowToChange(scope, row, progress.snapshotPoint));
  const lastRow = changes.at(-1);
  // 快照里没有离开的行，不会要先问远端
  const applied = await applyScopedBatch(
    tally,
    sm,
    localAdapter,
    EntityType,
    repoSync,
    scope,
    progress,
    changes,
    filter,
    {
      snapshotComplete,
      snapshotAfterId: lastRow ? String(lastRow.entityId) : progress.snapshotAfterId,
      cleanupStaleSnapshotRows: snapshotComplete,
      isSnapshot: true,
      reach,
      cutShort
    },
    conflictResolver
  );
  return applied!;
}

async function applyScopedChanges(
  tally: BucketScopeTally,
  sm: SyncManager,
  remoteAdapter: BucketedRemoteAdapter,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  progress: AiaoRxSyncBucketProgress,
  changes: RemoteChange[],
  reach: OwnChangeReach,
  filter: RuleGroup | undefined,
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>,
  cutShort: PageAttempt | undefined
): Promise<AiaoRxSyncBucketProgress> {
  const apply = (remaining?: ReadonlySet<string>): Promise<AiaoRxSyncBucketProgress | undefined> =>
    applyScopedBatch(
      tally,
      sm,
      localAdapter,
      EntityType,
      repoSync,
      scope,
      progress,
      changes,
      filter,
      {
        snapshotComplete: true,
        snapshotAfterId: progress.snapshotAfterId,
        isSnapshot: false,
        reach,
        remaining,
        cutShort
      },
      conflictResolver
    );
  const applied = await apply();
  if (applied) return applied;
  // 本机的改动要看离开的行是删了还是挪走了：在事务外问远端，再从头落这一页
  const departed = departuresOf(normalizeScopedChanges(changes, filter));
  const remaining = await remainingRows(remoteAdapter, scope, departed);
  await sm.verifyRemoteBackend();
  return (await apply(remaining))!;
}

/**
 * 落库一批，提交之后记进 `tally`
 *
 * @returns 落库之后的进度；什么都没写、要先问远端离开的行还在不在时为 `undefined`
 */
async function applyScopedBatch(
  tally: BucketScopeTally,
  sm: SyncManager,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  progress: AiaoRxSyncBucketProgress,
  changes: RemoteChange[],
  filter: RuleGroup | undefined,
  state: {
    snapshotComplete: boolean;
    snapshotAfterId: string | null;
    cleanupStaleSnapshotRows?: boolean;
    isSnapshot: boolean;
    reach: OwnChangeReach;
    /** 离开的行里远端别处还有的，见 `bucketed-departures.ts`；还没问过不给 */
    remaining?: ReadonlySet<string>;
    /** 后面还有时给：写不下去，可能只是截在了中间 */
    cutShort?: PageAttempt;
  },
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>
): Promise<AiaoRxSyncBucketProgress | undefined> {
  const normalizedChanges = normalizeScopedChanges(changes, filter);
  const applied = await commitAndRecord<ScopedBatchResult | undefined>(
    localAdapter,
    async executor => {
      // 拉取期间实例可能换挂到了可写检出位：本事务落在那套表上就一行都不写，游标也不动（US-314 B1.4）
      assertSyncOnMainCheckout(executor.tableSet, 'pullRepository');
      const changeRepository = executor.getRepository(AiaoRxChange);
      const progressRepository = executor.getRepository(AiaoRxSyncBucketProgress);
      const rowRepository = executor.getRepository(AiaoRxSyncBucketRow);
      // 另一标签页可能在远端读取期间推进同一分区，不能用旧页覆盖较新的本地行。
      const current = await findProgress(progressRepository, scope);
      if (
        !current ||
        current.cursor !== progress.cursor ||
        current.snapshotRunId !== progress.snapshotRunId ||
        current.snapshotAfterId !== progress.snapshotAfterId ||
        current.snapshotComplete !== progress.snapshotComplete ||
        current.remoteBackendId !== progress.remoteBackendId
      )
        throw new AiaoRxError('Stale bucket page');

      const findPending = () =>
        queryPendingLocalChanges(
          changeRepository,
          scope.namespace,
          scope.entity,
          scope.branchId,
          repoSync.lastPushedChangeId,
          normalizedChanges.map(change => change.entityId)
        );
      let pending = await findPending();
      const pendingScope = new PendingScope(sm.rx, executor, scope.branchId, true);
      pendingScope.arrivals.set(EntityType, normalizedChanges);
      const { reach } = state;
      const foreign = await selectForeignChanges(changeRepository, normalizedChanges, sm.rx.context.clientId);
      const mine = ownAmong(normalizedChanges, foreign).filter(change => isWithinReach(change, reach));
      const departures = await settleDepartures(pendingScope, {
        departed: departuresOf(normalizedChanges),
        pending,
        own: mine,
        remaining: state.remaining
      });
      if (!departures) return undefined;
      if ((await repeatDeletes(pendingScope, EntityType, foreign)) > 0) pending = await findPending();
      const upserts = normalizedChanges.filter(change => change.type !== 'DELETE');
      const incoming = [...upserts, ...departures.deleted];
      const entries = await entriesOverOwn({
        changeRepo: changeRepository,
        EntityType,
        rows: () => executor.getRepository(EntityType),
        // 自己推的也写：行离开过这个分区再回来时，本地已经没有它了
        changes: incoming,
        foreign: ownAmong(incoming, mine),
        // 分区日志交回的是整行现在的样子，本机推过的值已经在里面，没有更早的值可挡；缺的只有还没推的
        own: [],
        reach,
        lastPushedChangeId: repoSync.lastPushedChangeId ?? null
      });
      // 只有自己推的、本机后来又改过：本机已经是更新的值，没有冲突要裁决
      const actionEntries = entries.filter(({ foreign, key }) => foreign || !pending.has(key));
      const resolved = await resolveConflictsAndBuildActions(actionEntries, pending, {
        changeRepo: changeRepository,
        conflictResolver:
          state.isSnapshot ? { resolve: async () => ({ type: 'KEEP_LOCAL' as const }) } : conflictResolver,
        dispatchEvent: event => sm.rx.dispatchEvent(event),
        repoLabel: `${scope.namespace}:${scope.entity}:${scope.bucket}`,
        deferLocalChangeSupersession: true,
        localClientId: sm.rx.context.clientId,
        foreignChanges:
          state.isSnapshot || conflictResolver !== FIELD_BY_FIELD ? undefined : ownAmong(normalizedChanges, mine),
        clearable: pendingScope.clearableOf(EntityType),
        isPartitioned: true,
        fit: (merges, plain) =>
          fitMerges(pendingScope, {
            EntityClass: EntityType,
            entries: actionEntries,
            merges,
            batches: [plain],
            pulled: changes
          })
      });
      const { applyActions } = resolved;
      reportConflicts(pendingScope, EntityType, resolved.conflicts);
      await insertMissing(pendingScope, EntityType, applyActions, actionEntries);
      await rewritePendingChanges(changeRepository, resolved.pendingRewrites);
      const superseded = await settleParents(pendingScope, applyActions);
      // 让掉的先作废：下面按还有没有待推变更来定离开的行删不删
      await markLocalChangesSuperseded(changeRepository, superseded, changes.at(-1)?.id ?? progress.cursor);
      for (const { localChanges, remoteId } of resolved.localChangeSupersessions)
        await markLocalChangesSuperseded(changeRepository, localChanges, remoteId);

      // 离开这个作用域的行与它们在这里的映射（没有映射的为 undefined）：先定下删哪些、留哪些，再动映射
      const leaving = new Map<string, AiaoRxSyncBucketRow | undefined>();
      const snapshotRunId = progress.snapshotRunId;
      for (const [entityId, change] of latestChangesByEntityId([...upserts, ...departures.leaving])) {
        const rowId = rowIdentity(scope, entityId);
        const row = await findBucketRow(rowRepository, rowId);
        if (change.type === 'DELETE') {
          leaving.set(entityId, row);
          continue;
        }

        if (row) {
          if (state.isSnapshot) await rowRepository.update(row, { snapshotRunId });
        } else {
          const mapping = Object.assign(sm.rx.entityManager.instantiate(AiaoRxSyncBucketRow), {
            id: rowId,
            namespace: scope.namespace,
            entity: scope.entity,
            branchId: scope.branchId,
            bucket: scope.bucket,
            filterFingerprint: scope.filterFingerprint,
            entityId,
            snapshotRunId: state.isSnapshot ? snapshotRunId : null
          });
          await rowRepository.create(mapping);
          // 旧分区说它离开时，本机还有没推的改动，那里的映射没有动；留着的话，这一行以后就删不掉了
          if (pending.has(scopedEntityKey(scope, entityId)))
            await removeMappingsElsewhere(rowRepository, scope, entityId);
        }
      }

      if (state.cleanupStaleSnapshotRows) {
        const stale = await findBucketRows(rowRepository, scope);
        for (const row of stale.filter(row => row.snapshotRunId !== snapshotRunId)) leaving.set(row.entityId, row);
      }

      // 一个分区的 DELETE 只说明行离开了这个分区：直接删会把刚换进另一个已授权分区的行一起删掉
      for (const change of departures.deleted) applyActions.deletes.delete(getAiaoRxChangeKey(change));
      // 还被本地别的行引用的行留在本机、映射也留着，等这个分区下一次整体清理；其余照常删
      const cleanup = await planRowCleanup(
        executor,
        sm.rx.config.entities,
        EntityType,
        scope,
        leaving.keys(),
        repoSync.lastPushedChangeId,
        referencesAfter(roundOf(pendingScope, applyActions), EntityType)
      );
      for (const [entityId, row] of leaving) {
        if (row && !cleanup.retained.has(entityId)) await rowRepository.remove(row);
      }
      for (const entityId of cleanup.deletable) {
        const key = scopedEntityKey(scope, entityId);
        applyActions.inserts.delete(key);
        applyActions.updates.delete(key);
        applyActions.deletes.set(key, { patch: null, inversePatch: null });
      }

      let applied = 0;
      await dropEchoes(pendingScope, applyActions);
      const actionCount = countActions(applyActions);
      if (actionCount > 0) {
        declareTrustedWrite(executor, {
          file: 'bucketed-pull.ts',
          symbol: 'applyScopedBatch',
          intent: TrustedWriteIntent.remote_sync
        });
        if (state.cutShort) state.cutShort.cut = true;
        await executor.mergeChanges(applyActions, undefined, true);
        applied = actionCount;
      }
      declareRestatements(pendingScope);

      const lastChange = changes.at(-1);
      const nextCursor =
        state.isSnapshot ?
          state.snapshotComplete ?
            progress.snapshotPoint
          : progress.cursor
        : lastChange ? lastChange.id
        : progress.cursor;
      const nextProgress = await progressRepository.update(progress, {
        cursor: Math.max(progress.cursor, nextCursor),
        snapshotAfterId: state.snapshotAfterId,
        snapshotComplete: progress.snapshotComplete || state.snapshotComplete,
        lastPulledAt: new Date(),
        updatedAt: new Date()
      });
      return {
        progress: nextProgress,
        applied,
        compacted: state.isSnapshot ? 0 : Math.max(0, upserts.length + departures.leaving.length - actionCount),
        conflicts: [...pendingScope.conflicts.values()],
        blocked: cleanup.blocked
      };
    },
    result => {
      if (state.cutShort) state.cutShort.cut = false;
      if (!result) return;
      recordBatch(tally, result, changes, state.isSnapshot);
      announceConflicts(sm.rx, result.conflicts);
    }
  );
  return applied?.progress;
}

/** 改成按行级条件看到的样子：不再满足条件的当作离开；时间换回真正的，见 {@link withActualTime} */
function normalizeScopedChanges(changes: RemoteChange[], filter: RuleGroup | undefined): RemoteChange[] {
  return changes.map(withActualTime).flatMap(change => {
    const scoped = change as ScopedChange;
    const before = scoped.beforeData ?? null;
    const after = scoped.afterData ?? null;
    if (change.type === 'DELETE' || after === null) return [change];
    if (!filter || isEntityMatchWhere(after, filter)) return [change];
    if (before && isEntityMatchWhere(before, filter)) {
      return [{ ...change, type: 'DELETE', patch: null, inversePatch: null }];
    }
    return [];
  });
}

function snapshotRowToChange(scope: BucketScope, row: Record<string, unknown>, id: number): RemoteChange {
  const entityId = row['id'];
  if (typeof entityId !== 'string' && typeof entityId !== 'number' && typeof entityId !== 'bigint') {
    throw new AiaoRxError(`Bucket snapshot row ${scope.namespace}:${scope.entity} has an invalid id.`);
  }
  const now = new Date();
  return {
    id,
    namespace: scope.namespace,
    entity: scope.entity,
    entityId,
    branchId: scope.branchId,
    type: 'INSERT',
    patch: row,
    inversePatch: null,
    createdAt: now,
    updatedAt: now,
    afterData: row
  } as RemoteChange;
}

function latestChangesByEntityId(changes: RemoteChange[]): Map<string, RemoteChange> {
  const result = new Map<string, RemoteChange>();
  for (const change of changes) result.set(entityIdentityKey(change.entityId), change);
  return result;
}

async function findProgress(
  repository: IRepository<typeof AiaoRxSyncBucketProgress>,
  scope: BucketScope
): Promise<AiaoRxSyncBucketProgress | undefined> {
  return (
    await repository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: progressId(scope) }] }
    })
  )[0];
}

async function findRepositoryProgress(
  repository: IRepository<typeof AiaoRxSyncBucketProgress>,
  namespace: string,
  entity: string,
  branchId: string
): Promise<AiaoRxSyncBucketProgress[]> {
  return repository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: namespace },
        { field: 'entity', operator: '=', value: entity },
        { field: 'branchId', operator: '=', value: branchId }
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
}

async function findBucketRow(
  repository: IRepository<typeof AiaoRxSyncBucketRow>,
  rowId: string
): Promise<AiaoRxSyncBucketRow | undefined> {
  return (
    await repository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: rowId }] }
    })
  )[0];
}

function rowIdentity(scope: BucketScope, entityId: string): string {
  return JSON.stringify([
    'row',
    scope.namespace,
    scope.entity,
    scope.branchId,
    scope.bucket,
    scope.filterFingerprint,
    entityId
  ]);
}
