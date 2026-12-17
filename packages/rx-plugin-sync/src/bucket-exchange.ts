import {
  AiaoRxError,
  MAIN_BRANCH_ID,
  repositoryKey,
  type AiaoRxAdapterRemoteBase,
  type BucketReadPage,
  type BucketReadRequest,
  type BucketReadResult,
  type RepositoryIdentifier
} from '@aiao/rx';
import type { BucketScope } from './bucketed-scope-cleanup.js';
import { bindScopedIdentity, RemoteBackendMismatchError, settleRemoteBackend } from './remote-backend.js';
import { AiaoRxSyncBucketProgress } from './scoped-sync.entity.js';
import { filterFingerprint, type ScopedEntitySyncInfo, type ScopedSyncIdentitySource } from './scoped-sync.js';
import type { SyncManager } from './SyncManager.js';

interface BatchReader extends ScopedSyncIdentitySource {
  readonly bucketExchangeScope: 'public' | 'user';
  readBucketPages(backendId: string, requests: readonly BucketReadRequest[], limit: number): Promise<BucketReadResult>;
  /**
   * 实时订阅这一批有了结局（订阅上或失败）时完成，不会失败（US-246）
   *
   * @remarks
   * 批读等它再发：订阅就绪之后的读取覆盖了订阅之前的全部变更。等哪一批、最多等多久由适配器决定；
   * 适配器不订阅变更时可以不实现。
   */
  realtimeSettled?(): Promise<void>;
}

export interface PrefetchedBucket {
  readonly request: BucketReadRequest;
  readonly page: BucketReadPage;
  readonly buckets: string[];
}

export type PullSyncInfo = Pick<ScopedEntitySyncInfo, 'bucketed' | 'bucketScope'> & { first?: PrefetchedBucket };

/** 本机进度键与拉取范围绑定，配置变化后不会复用旧游标。 */
export function progressId(scope: BucketScope): string {
  return JSON.stringify([
    'progress',
    scope.namespace,
    scope.entity,
    scope.branchId,
    scope.bucket,
    scope.filterFingerprint
  ]);
}

/**
 * 远端协商出了单分区批读：`pull()` 与 `pullRepository()` 的第一次远端往返是批读，远端身份在请求里核对（US-245）
 *
 * @param adapter - 远端适配器
 * @returns 能批读为 `true`
 */
export function exchangesBuckets(adapter: AiaoRxAdapterRemoteBase): boolean {
  const reader = adapter as unknown as Partial<BatchReader>;
  return !!reader.bucketExchangeScope && typeof reader.readBucketPages === 'function' && !!reader.syncIdentity;
}

/** 批读的前提：远端协商出了单分区批读、已核对过远端身份、一次请求装得下 */
function exchangeable(sm: SyncManager, reader: Partial<BatchReader>, repoCount: number, limit: number): boolean {
  return (
    !!reader.bucketExchangeScope &&
    typeof reader.readBucketPages === 'function' &&
    !!reader.syncIdentity &&
    !!sm.remoteBackendId &&
    limit <= 1000 &&
    repoCount <= 16
  );
}

/** 一次批读的范围：远端身份与每个仓库从本机进度起读的请求 */
export interface ExchangeScope {
  readonly backend: string;
  readonly requests: BucketReadRequest[];
}

/**
 * 按本机进度给每个仓库一个批读的范围（主干、单分区、无过滤）
 *
 * @returns 能批读时的范围；远端没协商出批读、不在主干、某个仓库的快照没拉完或进度属于别的远端时为 `undefined`
 *
 * @remarks
 * 拉取的首页（{@link prefetchBuckets}）与条件推送（US-247）共用：两处读的是同一份进度，请求才对得上，
 * 推送时带回的那一段才能交给紧接着的拉取。
 */
export async function exchangeScope(
  sm: SyncManager,
  adapter: AiaoRxAdapterRemoteBase,
  repos: readonly RepositoryIdentifier[],
  limit: number
): Promise<ExchangeScope | undefined> {
  const reader = adapter as unknown as Partial<BatchReader>;
  const bucketScope = reader.bucketExchangeScope;
  const backend = sm.remoteBackendId;
  if (!exchangeable(sm, reader, repos.length, limit) || !bucketScope || !reader.syncIdentity || !backend) return;
  if ((await sm.getCurrentBranch()).id !== MAIN_BRANCH_ID) return;
  const bucket = bucketScope === 'public' ? 'public' : `user:${(await reader.syncIdentity()).subject}`;
  const { adapter: local } = await sm.getLocalRepositories();
  const repository = local.getRepository(AiaoRxSyncBucketProgress);
  const requests: BucketReadRequest[] = [];
  for (const repo of repos) {
    const id = progressId({
      ...repo,
      branchId: MAIN_BRANCH_ID,
      bucket,
      filterFingerprint: filterFingerprint(undefined, bucketScope)
    });
    const [progress] = await repository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
    });
    if (progress && (!progress.snapshotComplete || progress.remoteBackendId !== backend)) return;
    requests.push({ ...repo, bucket, cursor: progress?.cursor ?? null });
  }
  return { backend, requests };
}

/**
 * 同一认证上下文、同一主干下预取各仓首页。只有协商通过的整仓单分区库启用。
 *
 * @remarks
 * 批读在请求里带着 {@link SyncManager.remoteBackendId} 核对远端身份，读到了就算这一次入口核对过（US-245）；
 * 条件不满足、没有批读时，入口推迟的核对在返回之前补上，调用方接着走的别的远端往返已在核对之后。
 *
 * 批读先等适配器的实时订阅这一批有了结局（{@link BatchReader.realtimeSettled}，有上限），再读本机进度、发出请求（US-246）：
 * 订阅就绪之后的读取覆盖了订阅之前的全部变更。`onRead` 在请求发出之前调用，整库拉取借它把这一刻交给
 * {@link SyncManager.markCoveringRead}。
 *
 * @param onRead - 批读即将发出时调用；条件不满足、不批读时不调
 */
export async function prefetchBuckets(
  sm: SyncManager,
  adapter: AiaoRxAdapterRemoteBase,
  repos: readonly RepositoryIdentifier[],
  limit: number,
  onRead?: () => void
): Promise<Map<string, PullSyncInfo> | undefined> {
  const pages = await exchangeFirstPages(sm, adapter, repos, limit, onRead);
  if (!pages) await settleRemoteBackend(sm);
  return pages;
}

async function exchangeFirstPages(
  sm: SyncManager,
  adapter: AiaoRxAdapterRemoteBase,
  repos: readonly RepositoryIdentifier[],
  limit: number,
  onRead: (() => void) | undefined
): Promise<Map<string, PullSyncInfo> | undefined> {
  const reader = adapter as unknown as Partial<BatchReader>;
  const bucketScope = reader.bucketExchangeScope;
  if (!exchangeable(sm, reader, repos.length, limit)) return;
  if ((await sm.getCurrentBranch()).id !== MAIN_BRANCH_ID) return;
  // 先等订阅，再读本机进度：等的期间别的标签页可能推进了进度
  await reader.realtimeSettled?.();
  const scope = await exchangeScope(sm, adapter, repos, limit);
  if (!scope || !bucketScope || !reader.readBucketPages) return;
  const { backend, requests } = scope;
  // 推送的请求里刚带回的同一段（US-044）：直接用，不再请求
  const stashed = sm.takeStashedRead(requests);
  if (!stashed) onRead?.();
  const result = stashed ?? (await reader.readBucketPages(backend, requests, limit));
  await bindScopedIdentity(sm);
  if (result.mismatch || result.backendId !== backend) {
    const error = new RemoteBackendMismatchError(result.backendId, [backend]);
    sm.rx.syncState.reportError(error);
    throw error;
  }
  if (result.pages.length !== requests.length) throw new AiaoRxError('Incomplete bucket exchange');
  sm.confirmRemoteBackend(backend);
  return new Map(
    requests.map((request, index) => [
      repositoryKey(request),
      {
        bucketed: true,
        bucketScope,
        first: { request, page: result.pages[index], buckets: result.buckets }
      }
    ])
  );
}
