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
import { bindScopedIdentity, RemoteBackendMismatchError } from './remote-backend.js';
import { AiaoRxSyncBucketProgress } from './scoped-sync.entity.js';
import { filterFingerprint, type ScopedEntitySyncInfo, type ScopedSyncIdentitySource } from './scoped-sync.js';
import type { SyncManager } from './SyncManager.js';

interface BatchReader extends ScopedSyncIdentitySource {
  readonly bucketExchangeScope: 'public' | 'user';
  readBucketPages(backendId: string, requests: readonly BucketReadRequest[], limit: number): Promise<BucketReadResult>;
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

/** 同一认证上下文、同一主干下预取各仓首页。只有协商通过的整仓单分区库启用。 */
export async function prefetchBuckets(
  sm: SyncManager,
  adapter: AiaoRxAdapterRemoteBase,
  repos: readonly RepositoryIdentifier[],
  limit: number
): Promise<Map<string, PullSyncInfo> | undefined> {
  const reader = adapter as unknown as Partial<BatchReader>;
  const bucketScope = reader.bucketExchangeScope;
  const backend = sm.remoteBackendId;
  if (!bucketScope || !reader.readBucketPages || !reader.syncIdentity || !backend || limit > 1000 || repos.length > 16)
    return;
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
  const result = await reader.readBucketPages(backend, requests, limit);
  await bindScopedIdentity(sm);
  if (result.mismatch || result.backendId !== backend) {
    const error = new RemoteBackendMismatchError(result.backendId, [backend]);
    sm.rx.syncState.reportError(error);
    throw error;
  }
  if (result.pages.length !== requests.length) throw new AiaoRxError('Incomplete bucket exchange');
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
