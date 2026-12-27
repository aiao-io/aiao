import {
  AiaoRxChange,
  AiaoRxSync,
  declareTrustedWrite,
  getAiaoRxEntityIdentityKey,
  parseAiaoRxEntityIdentityKey,
  repositoryKey,
  TrustedWriteIntent,
  type AiaoRxAdapterLocalBase,
  type AiaoRxEntityId,
  type EntityType,
  type IRepository,
  type TransactionExecutor
} from '@aiao/rx';
import { AiaoRxBucketCleanupBlockedError } from './bucket-cleanup-blocked-error.js';
import {
  blockingForeignKeysTo,
  findBlockingReferences,
  type CleanupCandidate,
  type ReferencingReader
} from './bucket-cleanup-references.js';
import { commitAndRecord } from './committed-transaction.js';
import { localIdCandidates } from './entity-id-candidates.js';
import { createEmptyActions, queryPendingLocalChanges } from './pull-conflict-utils.js';
import { AiaoRxSyncBucketProgress, AiaoRxSyncBucketRow } from './scoped-sync.entity.js';
import { assertSyncOnMainCheckout } from './sync-manager.utils.js';

export interface BucketScope {
  namespace: string;
  entity: string;
  branchId: string;
  bucket: string;
  filterFingerprint: string;
}

/** 清掉一个作用域的结果 */
export interface BucketScopeRemoval {
  /** 从本机删掉的业务行数：事务提交了，本地数据就真的改了，撤销边界要跟着作废 */
  readonly removed: number;
  /** 还被本地别的行引用、这次删不掉的行；全部清掉时为 `undefined` */
  readonly blocked: AiaoRxBucketCleanupBlockedError | undefined;
}

/**
 * 在自己的事务里清掉一个分区作用域，见 {@link removeBucketScopeInTransaction}
 *
 * @param record - 提交之后收下结果；提交了、没写进持久存储时照样先交给它，再抛错
 */
export async function removeBucketScope(
  localAdapter: AiaoRxAdapterLocalBase,
  entities: readonly EntityType[],
  EntityType: EntityType,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  progress: AiaoRxSyncBucketProgress,
  record: (removal: BucketScopeRemoval) => void
): Promise<BucketScopeRemoval> {
  return commitAndRecord(
    localAdapter,
    executor => removeBucketScopeInTransaction(executor, entities, EntityType, repoSync, scope, progress),
    record
  );
}

/**
 * 删掉一个分区作用域：映射行、只由它同步来且没有待推变更的本地行，以及它的进度行
 *
 * @param executor - 所在事务
 * @param entities - 本实例的全部实体：找出还引用着要删的行的那些
 * @param EntityType - 作用域的实体；本实例已经不认识它时为 `undefined`，只删映射与进度
 * @param repoSync - 仓库的同步记录：推送水位决定哪些本地变更还没推
 * @param scope - 要删的作用域
 * @param progress - 它的进度行
 * @returns 删掉了几行本地业务行，以及还被本地别的行引用、这次删不掉的行
 *
 * @remarks
 * 删不掉的行连同它们在这个作用域的映射与进度行一起留着：进度行还在，下一次拉取会再清一次，
 * 引用它们的行没了就删得掉（见 {@link AiaoRxBucketCleanupBlockedError}）。有行留下不代表这一事务一行都没删。
 */
export async function removeBucketScopeInTransaction(
  executor: TransactionExecutor,
  entities: readonly EntityType[],
  EntityType: EntityType | undefined,
  repoSync: AiaoRxSync,
  scope: BucketScope,
  progress: AiaoRxSyncBucketProgress
): Promise<BucketScopeRemoval> {
  // 要删业务行：同步跑到一半换挂到可写检出位时，本事务落在那套表上就一行都不动（US-314 B1.4）
  assertSyncOnMainCheckout(executor.tableSet, 'removeBucketScope');
  const rowRepository = executor.getRepository(AiaoRxSyncBucketRow);
  const rows = await findBucketRows(rowRepository, scope);
  const plan =
    EntityType ?
      await planRowCleanup(
        executor,
        entities,
        EntityType,
        scope,
        rows.map(row => row.entityId),
        repoSync.lastPushedChangeId
      )
    : EMPTY_CLEANUP_PLAN;
  for (const row of rows.filter(row => !plan.retained.has(row.entityId))) await rowRepository.remove(row);

  const actions = createEmptyActions();
  for (const entityId of plan.deletable) {
    actions.deletes.set(scopedEntityKey(scope, entityId), { patch: null, inversePatch: null });
  }
  if (actions.deletes.size > 0) {
    declareTrustedWrite(executor, {
      file: 'bucketed-scope-cleanup.ts',
      symbol: 'removeBucketScopeInTransaction',
      intent: TrustedWriteIntent.remote_sync
    });
    await executor.mergeChanges(actions, undefined, true);
  }
  if (!plan.blocked) await executor.getRepository(AiaoRxSyncBucketProgress).remove(progress);
  return { removed: plan.deletable.length, blocked: plan.blocked };
}

/** 一次清理要删、要留的本地行 */
export interface RowCleanupPlan {
  /** 可以删的行：映射表里存的实体身份 */
  readonly deletable: readonly string[];
  /** 还被本地别的行引用、这次留下的行 */
  readonly retained: ReadonlySet<string>;
  /** 留下的原因；没有留下的行时为 `undefined` */
  readonly blocked: AiaoRxBucketCleanupBlockedError | undefined;
}

const EMPTY_CLEANUP_PLAN: RowCleanupPlan = { deletable: [], retained: new Set(), blocked: undefined };

/**
 * 离开一个作用域的行里，哪些从本机删掉、哪些留下
 *
 * @param executor - 清理所在的事务
 * @param entities - 本实例的全部实体
 * @param EntityType - 作用域的实体
 * @param scope - 行要离开的作用域；它自己的映射不算「还有别的分区在同步这行」
 * @param entityIds - 离开的行（映射表里存的实体身份）
 * @param lastPushedChangeId - 推送水位：之后的本地变更还没推
 * @param references - 引用方从哪读；不给就是库里现在的样子
 * @returns 只由这个作用域同步来、没有待推变更的行里，没被引用的删、被引用的留
 *
 * @remarks
 * 被引用的行不删：外键是 `RESTRICT` / `NO ACTION` 时，删它会让整个事务回滚，
 * 别的行、进度连同同一实体的其他分区都跟着推进不了。
 */
export async function planRowCleanup(
  executor: TransactionExecutor,
  entities: readonly EntityType[],
  EntityType: EntityType,
  scope: BucketScope,
  entityIds: Iterable<string>,
  lastPushedChangeId: number | null,
  references?: ReferencingReader
): Promise<RowCleanupPlan> {
  const candidates = await findRowsWithoutMappings(
    executor.getRepository(AiaoRxSyncBucketRow),
    executor.getRepository(EntityType),
    executor.getRepository(AiaoRxChange),
    scope,
    entityIds,
    lastPushedChangeId
  );
  const target = { namespace: scope.namespace, entity: scope.entity };
  const blocking = await findBlockingReferences(
    executor,
    target,
    blockingForeignKeysTo(entities, target),
    candidates,
    references
  );
  if (blocking.size === 0) {
    return { deletable: candidates.map(candidate => candidate.entityId), retained: new Set(), blocked: undefined };
  }
  const retained = new Set(blocking.keys());
  const referencedBy = [...new Map([...blocking.values()].flat().map(repo => [repositoryKey(repo), repo])).values()];
  return {
    deletable: candidates.map(candidate => candidate.entityId).filter(entityId => !retained.has(entityId)),
    retained,
    blocked: new AiaoRxBucketCleanupBlockedError(
      target,
      scope.bucket,
      candidates
        .filter(candidate => retained.has(candidate.entityId))
        .map(candidate => Reflect.get(candidate.entity, 'id') as AiaoRxEntityId),
      referencedBy
    )
  };
}

/**
 * 离开作用域、且再没有别的分区在同步、也没有待推变更的本地行
 *
 * @remarks
 * `scope` 自己的映射不算：调用方此时还没删它们，删不删取决于这里的结果与引用检查。
 */
export async function findRowsWithoutMappings(
  rowRepository: IRepository<typeof AiaoRxSyncBucketRow>,
  entityRepository: IRepository<EntityType>,
  changeRepository: IRepository<typeof AiaoRxChange>,
  scope: BucketScope,
  entityIds: Iterable<string>,
  lastPushedChangeId: number | null
): Promise<CleanupCandidate[]> {
  const result: CleanupCandidate[] = [];
  const ids = [...new Set(entityIds)];
  if (ids.length === 0) return result;
  const pending = await queryPendingLocalChanges(
    changeRepository,
    scope.namespace,
    scope.entity,
    scope.branchId,
    lastPushedChangeId,
    ids.map(entityId => localIdCandidatesFromStoredIdentity(entityId)[0])
  );
  for (const entityId of ids) {
    const remaining = (await findRowsByEntityId(rowRepository, scope, entityId)).filter(row => !isInScope(row, scope));
    if (remaining.length > 0 || pending.has(scopedEntityKey(scope, entityId))) continue;
    const entity = await findLocalEntity(entityRepository, entityId);
    if (entity) result.push({ entityId, entity });
  }
  return result;
}

/** 映射行属于这个作用域（同一分区、同一规则指纹） */
function isInScope(row: AiaoRxSyncBucketRow, scope: BucketScope): boolean {
  return row.bucket === scope.bucket && row.filterFingerprint === scope.filterFingerprint;
}

async function findLocalEntity(
  repository: IRepository<EntityType>,
  entityIdentity: string
): Promise<InstanceType<EntityType> | null> {
  for (const candidate of localIdCandidatesFromStoredIdentity(entityIdentity)) {
    const rows = await repository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: candidate }] }
    });
    if (rows[0]) return rows[0];
  }
  return null;
}

export function localIdCandidatesFromStoredIdentity(entityIdentity: string): AiaoRxEntityId[] {
  const parsed = entityIdentity.startsWith('rxid1:') ? parseAiaoRxEntityIdentityKey(entityIdentity) : entityIdentity;
  return localIdCandidates(parsed);
}

export function scopedEntityKey(scope: BucketScope, entityIdentity: string): string {
  return `${scope.namespace}:${scope.entity}:${entityIdentity}`;
}

export async function findBucketRows(
  repository: IRepository<typeof AiaoRxSyncBucketRow>,
  scope: BucketScope
): Promise<AiaoRxSyncBucketRow[]> {
  return repository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: scope.namespace },
        { field: 'entity', operator: '=', value: scope.entity },
        { field: 'branchId', operator: '=', value: scope.branchId },
        { field: 'bucket', operator: '=', value: scope.bucket },
        { field: 'filterFingerprint', operator: '=', value: scope.filterFingerprint }
      ]
    },
    orderBy: [{ field: 'entityId', sort: 'asc' }]
  });
}

async function findRowsByEntityId(
  repository: IRepository<typeof AiaoRxSyncBucketRow>,
  scope: BucketScope,
  entityId: string
): Promise<AiaoRxSyncBucketRow[]> {
  return repository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'namespace', operator: '=', value: scope.namespace },
        { field: 'entity', operator: '=', value: scope.entity },
        { field: 'branchId', operator: '=', value: scope.branchId },
        { field: 'entityId', operator: '=', value: entityId }
      ]
    }
  });
}

/**
 * 删掉一行在别的分区里的映射：它现在在这个分区里，一行只在一个分区里
 *
 * @param rowRepository - 映射表
 * @param scope - 这一行现在所在的作用域
 * @param entityId - 映射表里存的实体身份
 */
export async function removeMappingsElsewhere(
  rowRepository: IRepository<typeof AiaoRxSyncBucketRow>,
  scope: BucketScope,
  entityId: string
): Promise<void> {
  for (const row of await findRowsByEntityId(rowRepository, scope, entityId))
    if (row.bucket !== scope.bucket) await rowRepository.remove(row);
}

export function entityIdentityKey(entityId: AiaoRxEntityId): string {
  return getAiaoRxEntityIdentityKey(entityId);
}
