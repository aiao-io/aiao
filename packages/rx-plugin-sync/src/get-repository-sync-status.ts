/**
 * @fileoverview 获取仓库同步状态
 *
 * 提供查询单个仓库同步状态的功能，包含 syncType、pushableCount、pullableCount 以及最后同步时间戳等信息。
 */

import {
  type AiaoRx,
  AiaoRxChange,
  type AiaoRxChangeRuleGroup,
  AiaoRxSync,
  type AiaoRxSyncRuleGroup,
  countAiaoRxChangeRecords,
  type EntityMetadata,
  getEntityMetadata,
  getSyncCapability,
  getSyncType,
  isRepositorySyncEnabled,
  type RepositoryIdentifier
} from '@aiao/rx';
import { checkRepositoryUpdates } from './check-repository-updates.js';
import type { SyncManager } from './SyncManager.js';
// 唯一定义收敛到 `VersionManager.interface.ts`。
export type { RepositoryIdentifier };

/**
 * 同步类型的取值
 */
export type SyncTypeValue = 'full' | 'filter' | 'querycache' | 'remote' | 'local' | 'none';

/**
 * 仓库同步状态
 */
export interface RepositorySyncStatus {
  /**
   * 仓库标识
   */
  repository: RepositoryIdentifier;

  /**
   * 分支 ID
   */
  branchId: string;

  /**
   * 同步类型
   */
  syncType: SyncTypeValue;

  /**
   * 是否启用同步
   */
  enabled: boolean;

  /**
   * 最后一次推送的 changeId
   */
  lastPushedChangeId: number | null;

  /**
   * 最后一次推送时间戳
   */
  lastPushedAt: Date | null;

  /**
   * 最后一次拉取时间戳
   */
  lastPulledAt: Date | null;

  /**
   * 最后一次拉取到的远端 changeId
   */
  lastPullRemoteChangeId: number | null;

  /**
   * 待推送的记录数：一个事务一条，不在事务里的变更各一条（与操作历史同口径）
   */
  pushableCount: number;

  /**
   * 可供拉取的记录数：一个事务一条，不在事务里的变更各一条（US-226）
   *
   * @remarks
   * 远端声明了按记录计数（Supabase 的 `rx_server_protocol()` 里有 `pullRecordCount`）时按记录数；旧服务端照旧按行数。
   */
  pullableCount: number;
}

/**
 * 计算仓库的待推送记录数
 *
 * 逻辑：
 * - 统计 AiaoRxChange 记录，满足以下条件：
 *   1. 属于该实体（entity 字段匹配）
 *   2. 属于当前分支
 *   3. 不是远端产生的（remoteId 为 null）
 *   4. 未被撤销（revertChangeId 为 null）
 *   5. 比 lastPushedChangeId 新（如果存在）
 * - 同一事务的变更算一条记录（{@link countAiaoRxChangeRecords}）
 *
 * @param sm - 调用方持有的同步管理器实例
 * @param namespace - 实体命名空间
 * @param entity - 实体名称
 * @param branchId - 当前分支 ID
 * @param lastPushedChangeId - 最后一次推送的 changeId（若未推送则为 null）
 * @returns 待推送的记录数
 */
async function calculatePushableCount(
  sm: SyncManager,
  namespace: string,
  entity: string,
  branchId: string,
  lastPushedChangeId: number | null
): Promise<number> {
  const { adapter: localAdapter } = await sm.getLocalRepositories();
  const changeRepo = localAdapter.getRepository(AiaoRxChange);

  // 构建查询规则
  const rules: AiaoRxChangeRuleGroup['rules'] = [
    { field: 'namespace', operator: '=', value: namespace },
    { field: 'entity', operator: '=', value: entity },
    { field: 'branchId', operator: '=', value: branchId },
    { field: 'remoteId', operator: '=', value: null },
    // 被拒变更（rejectedAt 非空）的 remoteId 也一直是 null，但它永远不会再被推送，
    // 必须和 remoteId = null 一起排除，否则会被当成待推变更计进 pushableCount
    { field: 'rejectedAt', operator: '=', value: null },
    { field: 'revertChangeId', operator: '=', value: null }
  ];

  // 如果存在 lastPushedChangeId，则添加过滤条件
  if (lastPushedChangeId !== null) {
    rules.push({ field: 'id', operator: '>', value: lastPushedChangeId });
  }

  return countAiaoRxChangeRecords(options => changeRepo.count(options), { combinator: 'and', rules });
}

/**
 * 计算仓库可拉取变更的数量
 *
 * 使用 checkRepositoryUpdates() 查询远端变更计数，避免下载实际数据。
 *
 * @param rx - AiaoRx 实例
 * @param namespace - 实体命名空间
 * @param entity - 实体名称
 * @returns 可拉取的变更数量
 */
async function calculatePullableCount(rx: AiaoRx, namespace: string, entity: string): Promise<number> {
  const result = await checkRepositoryUpdates(rx, namespace, entity);
  return result.pendingCount;
}

/**
 * 获取单个仓库的同步状态
 *
 * @param rx - AiaoRx 实例
 * @param namespace - 实体命名空间
 * @param entity - 实体名称
 * @returns 仓库同步状态
 *
 * @example
 * ```typescript
 * const status = await getRepositorySyncStatus(rx, 'public', 'Todo');
 * console.log(`Sync type: ${status.syncType}`);
 * console.log(`Pushable: ${status.pushableCount}, Pullable: ${status.pullableCount}`);
 * ```
 */
export async function getRepositorySyncStatus(
  rx: AiaoRx,
  namespace: string,
  entity: string
): Promise<RepositorySyncStatus> {
  // 1. 查找实体类并获取元数据
  const EntityClass = rx.config.entities.find(e => {
    const meta = getEntityMetadata(e);
    return meta.namespace === namespace && meta.name === entity;
  });

  if (!EntityClass) {
    throw new Error(`Entity not found: ${namespace}.${entity}`);
  }

  return repositorySyncStatusOf(rx, getEntityMetadata(EntityClass), () =>
    calculatePullableCount(rx, namespace, entity)
  );
}

/**
 * 按实体元数据算一个仓库的同步状态
 *
 * @param rx - AiaoRx 实例
 * @param metadata - 仓库的实体元数据
 * @param pullableCount - 数这个仓库的待拉数；只在仓库能拉取时调用
 * @returns 仓库同步状态
 *
 * @remarks
 * 单仓查询交进来的是逐仓的 `checkRepositoryUpdates`；整库查询交进来的是一轮数清的结果（US-236）。
 *
 * @internal
 */
export async function repositorySyncStatusOf(
  rx: AiaoRx,
  metadata: EntityMetadata,
  pullableCount: () => Promise<number>
): Promise<RepositorySyncStatus> {
  const namespace = metadata.namespace;
  const entity = metadata.name;
  const syncType = getSyncType(metadata, rx.entitySync);
  const syncCapability = getSyncCapability(syncType);

  // 2. 获取当前分支
  // 槽位只解析这一次：`rx.syncManager` 由插件作用域挂着，断连即被删除，
  // 一次查询里反复重解析等于给自己留三个 `undefined` 的窗口。
  const sm = rx.syncManager;
  const branch = await sm.getCurrentBranch();
  const branchId = branch.id;

  // 3. 查询 AiaoRxSync 记录
  const { adapter: localAdapter } = await sm.getLocalRepositories();
  const repoSyncRepo = localAdapter.getRepository(AiaoRxSync);
  const repoSyncId = `${namespace}:${entity}:${branchId}`;

  const repoSyncWhere: AiaoRxSyncRuleGroup = {
    combinator: 'and',
    rules: [{ field: 'id', operator: '=', value: repoSyncId }]
  };

  const repoSyncResults = await repoSyncRepo.find({ where: repoSyncWhere, limit: 1 });

  const repoSync = repoSyncResults.length > 0 ? repoSyncResults[0] : null;

  // 4. 计算 pushableCount 和 pullableCount
  let pushableCount = 0;
  let pullable = 0;

  // 推拉能力取开头那一次解析的结果：中间隔着几个 await，重新解析可能与返回的 syncType 不一致
  if (syncCapability.push) {
    pushableCount = await calculatePushableCount(sm, namespace, entity, branchId, repoSync?.lastPushedChangeId ?? null);
  }

  if (syncCapability.pull) {
    pullable = await pullableCount();
  }

  // 5. 构建并返回状态
  return {
    repository: { namespace, entity },
    branchId,
    syncType,
    // 口径与调度侧同源 —— 两个方向都不可同步的（`none` / `local`）恒为
    // 关闭；有能力时才由 `AiaoRxSync.enabled` 说了算（记录还没懒创建 ⇒ 启用）
    enabled: syncCapability.pull || syncCapability.push ? isRepositorySyncEnabled(repoSync) : false,
    lastPushedChangeId: repoSync?.lastPushedChangeId ?? null,
    lastPushedAt: repoSync?.lastPushedAt ?? null,
    lastPulledAt: repoSync?.lastPulledAt ?? null,
    lastPullRemoteChangeId: repoSync?.lastPullRemoteChangeId ?? null,
    pushableCount,
    pullableCount: pullable
  };
}
