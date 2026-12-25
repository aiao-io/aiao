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
import {
  entityIdentityKey,
  findBucketRows,
  localIdCandidates,
  planRowCleanup,
  removeBucketScope,
  scopedEntityKey,
  type BucketScope
} from './bucketed-scope-cleanup.js';
import { AiaoRxChangeRecordTally } from './change-record-tally.js';
import { commitAndRecord, isStorageNotWritableError } from './committed-transaction.js';
import {
  entriesOverOwn,
  isWithinReach,
  ownAmong,
  OwnChangeLookup,
  ownChangeReach,
  type OwnChangeReach
} from './own-later-changes.js';
import { pullLineagePage } from './pull-ancestor-changes.js';
import {
  countActions,
  markLocalChangesSuperseded,
  queryPendingLocalChanges,
  resolveConflictsAndBuildActions
} from './pull-conflict-utils.js';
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
  conflictsResolved: number;
  blocked: AiaoRxBucketCleanupBlockedError | undefined;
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
  const conflictResolver = options.conflictResolver ?? new LWWConflictResolver();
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
function recordBatch(tally: BucketScopeTally, result: ScopedBatchResult): void {
  tally.applied += result.applied;
  tally.compacted += result.compacted;
  tally.conflictsResolved += result.conflictsResolved;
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

  if (snapshot) {
    tally.pulled += snapshot.rows.length;
    tally.records.addStandalone(snapshot.rows.length);
    progress = await applyScopedSnapshot(
      tally,
      sm,
      localAdapter,
      EntityType,
      repoSync,
      scope,
      progress,
      snapshot.rows,
      reach,
      !snapshot.hasMore,
      filter,
      conflictResolver
    );
    if (!snapshot.hasMore || !options.fetchAll) {
      tally.hasMore = snapshot.hasMore;
      return;
    }
  }
  let prefetched = first?.page.kind === 'changes' ? first.page : undefined;
  while (!progress.snapshotComplete) {
    try {
      const rows = await remoteAdapter.pullBucketSnapshot(
        scope.namespace,
        scope.entity,
        scope.bucket,
        filter,
        progress.snapshotAfterId,
        options.limit ?? 1000
      );
      await sm.verifyRemoteBackend();
      tally.pulled += rows.length;
      tally.records.addStandalone(rows.length);
      const snapshotComplete = rows.length < (options.limit ?? 1000);
      progress = await applyScopedSnapshot(
        tally,
        sm,
        localAdapter,
        EntityType,
        repoSync,
        scope,
        progress,
        rows,
        reach,
        snapshotComplete,
        filter,
        conflictResolver
      );
      // 与增量同口径：没要 fetchAll 就只拉这一页、以 hasMore 告知。进度已随这一页落库，下一次从这页最后一个 id 接着拉
      if (!snapshotComplete && !options.fetchAll) {
        tally.hasMore = true;
        return;
      }
    } catch (error) {
      if (error instanceof RemoteBackendMismatchError) await resetScope(progress);
      throw error;
    }
  }

  const ownLookup = new OwnChangeLookup({
    changeRepo: localAdapter.getRepository(AiaoRxChange),
    clientId: sm.rx.context.clientId,
    branchIds,
    readAfter: sinceId =>
      pullScopedAncestorChanges(remoteAdapter, sinceId, options.limit ?? 1000, scope, branchIds, undefined)
  });
  let cursor = progress.cursor;
  try {
    do {
      const changes =
        prefetched?.rows ??
        (await pullScopedAncestorChanges(remoteAdapter, cursor, options.limit ?? 1000, scope, branchIds, filter));
      tally.pulled += changes.length;
      tally.records.add(changes);
      tally.hasMore = prefetched?.hasMore ?? changes.length >= (options.limit ?? 1000);
      if (changes.length === 0) break;

      // 本机对这一页里的行推过、而这一页里没有的变更：别人更早的值不能盖掉它们
      const missingOwn = await ownLookup.missingFrom(changes);
      if (!prefetched || missingOwn.length > 0) await sm.verifyRemoteBackend();
      prefetched = undefined;
      progress = await applyScopedChanges(
        tally,
        sm,
        localAdapter,
        EntityType,
        repoSync,
        scope,
        progress,
        changes,
        { missing: missingOwn, reach },
        filter,
        conflictResolver
      );
      cursor = progress.cursor;
    } while (tally.hasMore && options.fetchAll);
  } catch (error) {
    if (error instanceof RemoteBackendMismatchError) await resetScope(progress);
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
  rows: Record<string, unknown>[],
  reach: OwnChangeReach,
  snapshotComplete: boolean,
  filter: RuleGroup | undefined,
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>
): Promise<AiaoRxSyncBucketProgress> {
  const changes = rows.map(row => snapshotRowToChange(scope, row, progress.snapshotPoint));
  const lastRow = changes.at(-1);
  return applyScopedBatch(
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
      own: { missing: [], reach }
    },
    conflictResolver
  );
}

async function applyScopedChanges(
  tally: BucketScopeTally,
  sm: SyncManager,
  localAdapter: AiaoRxAdapterLocalBase,
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  progress: AiaoRxSyncBucketProgress,
  changes: RemoteChange[],
  own: OwnOfPage,
  filter: RuleGroup | undefined,
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>
): Promise<AiaoRxSyncBucketProgress> {
  return applyScopedBatch(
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
      own
    },
    conflictResolver
  );
}

/** 落一批变更时，本机自己推过的那些 */
interface OwnOfPage {
  /** 本机推过、这一批里没有的，见 {@link OwnChangeLookup} */
  readonly missing: readonly RemoteChange[];
  readonly reach: OwnChangeReach;
}

/**
 * 落库一批，提交之后记进 `tally`
 *
 * @returns 落库之后的进度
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
    own: OwnOfPage;
  },
  conflictResolver: NonNullable<PullRepositoryOptions['conflictResolver']>
): Promise<AiaoRxSyncBucketProgress> {
  const normalizedChanges = normalizeScopedChanges(changes, filter);
  const applied = await commitAndRecord<ScopedBatchResult>(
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

      const pending = await queryPendingLocalChanges(
        changeRepository,
        scope.namespace,
        scope.entity,
        scope.branchId,
        repoSync.lastPushedChangeId,
        normalizedChanges.flatMap(change => localIdCandidates(change.entityId))
      );
      const safeChanges = normalizedChanges.filter(
        change => change.type !== 'DELETE' || !pending.has(getAiaoRxChangeKey(change))
      );
      // 一个分区的 DELETE 只说明行离开了这个分区：只删映射，本地行删不删由下面的
      // planRowCleanup 按全部分区的映射、待推变更与本地引用决定。直接删会把刚换进另一个已授权分区的行一起删掉
      const upserts = safeChanges.filter(change => change.type !== 'DELETE');
      const { missing, reach } = state.own;
      const mine = ownAmong(upserts, await selectForeignChanges(changeRepository, upserts, sm.rx.context.clientId));
      const entries = await entriesOverOwn({
        changeRepo: changeRepository,
        // 自己推的也写：行离开过这个分区再回来时，本地已经没有它了
        changes: upserts,
        foreign: ownAmong(
          upserts,
          mine.filter(change => isWithinReach(change, reach))
        ),
        // 分区日志里的 DELETE 与 INSERT 只说明行进出分区，不是删除与重建
        own: missing.filter(change => change.type === 'UPDATE'),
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
        localClientId: sm.rx.context.clientId
      });

      // 离开这个作用域的行与它们在这里的映射（没有映射的为 undefined）：先定下删哪些、留哪些，再动映射
      const leaving = new Map<string, AiaoRxSyncBucketRow | undefined>();
      const snapshotRunId = progress.snapshotRunId;
      for (const [entityId, change] of latestChangesByEntityId(safeChanges)) {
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
        }
      }

      if (state.cleanupStaleSnapshotRows) {
        const stale = await findBucketRows(rowRepository, scope);
        for (const row of stale.filter(row => row.snapshotRunId !== snapshotRunId)) leaving.set(row.entityId, row);
      }

      // 还被本地别的行引用的行留在本机、映射也留着，等这个分区下一次整体清理；其余照常删
      const cleanup = await planRowCleanup(
        executor,
        sm.rx.config.entities,
        EntityType,
        scope,
        leaving.keys(),
        repoSync.lastPushedChangeId
      );
      for (const [entityId, row] of leaving) {
        if (row && !cleanup.retained.has(entityId)) await rowRepository.remove(row);
      }
      for (const entityId of cleanup.deletable) {
        const key = scopedEntityKey(scope, entityId);
        resolved.applyActions.inserts.delete(key);
        resolved.applyActions.updates.delete(key);
        resolved.applyActions.deletes.set(key, { patch: null, inversePatch: null });
      }

      let applied = 0;
      const actionCount = countActions(resolved.applyActions);
      if (actionCount > 0) {
        declareTrustedWrite(executor, {
          file: 'bucketed-pull.ts',
          symbol: 'applyScopedBatch',
          intent: TrustedWriteIntent.remote_sync
        });
        await executor.mergeChanges(resolved.applyActions, undefined, true);
        for (const supersession of resolved.localChangeSupersessions) {
          await markLocalChangesSuperseded(changeRepository, supersession.localChanges, supersession.remoteId);
        }
        applied = actionCount;
      }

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
        compacted: state.isSnapshot ? 0 : Math.max(0, safeChanges.length - actionCount),
        conflictsResolved: resolved.conflictsResolved,
        blocked: cleanup.blocked
      };
    },
    result => recordBatch(tally, result)
  );
  return applied.progress;
}

function normalizeScopedChanges(changes: RemoteChange[], filter: RuleGroup | undefined): RemoteChange[] {
  return changes.flatMap(change => {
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
