/**
 * @fileoverview 按条件同步的仓库：从生效的同步配置里取出过滤条件
 */

import {
  type AiaoRx,
  AiaoRxError,
  type EntityMetadata,
  getSyncConfig,
  type RepositorySyncType,
  type RuleGroup,
  type SyncOptions
} from '@aiao/rx';

/**
 * 验证 RuleGroup 结构是否有效
 */
function isValidRuleGroup(rg: unknown): rg is RuleGroup {
  if (!rg || typeof rg !== 'object') return false;
  const obj = rg as Record<string, unknown>;
  return (obj['combinator'] === 'and' || obj['combinator'] === 'or') && Array.isArray(obj['rules']);
}

/**
 * 实体配置的同步规则：`SyncType.Filter` 的 `remote.filter()` 的结果，其他同步类型没有规则
 *
 * @param rx - AiaoRx 实例
 * @param metadata - 实体元数据
 * @param syncType - 实体生效的同步类型
 * @returns 同步规则；不是 filter 同步或没配 filter 函数时为 `undefined`
 * @throws {@link AiaoRxError} filter 函数抛错，或返回的不是合法的 RuleGroup
 *
 * @remarks
 * 取生效配置而不是装饰器原值：实例覆盖可能换掉了 filter。`pull()` 与按区状态查询都用它，
 * 两处才会落在同一个规则指纹的分区进度上。
 *
 * @internal
 */
export function resolveConfiguredFilter(
  rx: AiaoRx,
  metadata: EntityMetadata,
  syncType: RepositorySyncType
): RuleGroup | undefined {
  if (syncType !== 'filter') return undefined;
  const syncConfig = getSyncConfig(metadata, rx.entitySync) as {
    type: string;
    remote?: { filter?: () => RuleGroup };
  };
  const filterFn = syncConfig?.remote?.filter;
  if (!filterFn) return undefined;

  const repoKey = `${metadata.namespace}:${metadata.name}`;
  let filter: RuleGroup;
  try {
    filter = filterFn();
  } catch (error) {
    throw new AiaoRxError(
      `Filter function failed for ${repoKey}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (filter && !isValidRuleGroup(filter)) {
    throw new AiaoRxError(
      `Invalid RuleGroup returned by filter function for ${repoKey}: ` +
        `RuleGroup must have 'combinator' ('and' | 'or') and 'rules' array properties.`
    );
  }
  return filter;
}

/**
 * 解析级联节点自己的 filter
 *
 * @param repoKey - 仓库键（`namespace:entity`），用于错误消息
 * @param repoSync - 该仓库的**生效**同步配置（`getSyncConfig(metadata, rx.entitySync)`）；
 *   不能传装饰器原值 `metadata.sync`：实例覆盖可能换掉了 filter，也可能把 Full 覆盖成 Filter
 * @param repoSyncType - 该仓库的有效同步类型
 * @param inheritedFilter - 调用方显式传入的 filter
 * @returns 该仓库实际生效的 filter
 * @throws {AiaoRxError} filter 函数抛错或返回非法 RuleGroup 时
 *
 * @remarks
 * fail-closed：filter 表达的是租户/用户数据边界，抛错或返回非法值一律终止本次同步。
 * 此前这里只 console.warn 再把 filter 置为 undefined —— 后续请求会拉取**全部**远端行，
 * 把一个配置错误变成过量数据落地。与单仓路径保持同一口径。
 *
 * @internal
 */
export function resolveCascadeFilter(
  repoKey: string,
  repoSync: SyncOptions | undefined,
  repoSyncType: RepositorySyncType,
  inheritedFilter: RuleGroup | undefined
): RuleGroup | undefined {
  // T040: Full 同步类型不使用 filter（防止父实体 filter 传播）
  if (repoSyncType === 'full') return undefined;
  if (repoSyncType !== 'filter') return inheritedFilter;

  const filterFn = (repoSync as { remote?: { filter?: () => RuleGroup } } | undefined)?.remote?.filter;
  if (!filterFn) return inheritedFilter;

  let extractedFilter: RuleGroup;
  try {
    extractedFilter = filterFn();
  } catch (error) {
    throw new AiaoRxError(
      `Filter function failed for ${repoKey}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  if (!isValidRuleGroup(extractedFilter)) {
    throw new AiaoRxError(
      `Invalid RuleGroup returned by filter function for ${repoKey}: ` +
        `RuleGroup must have 'combinator' ('and' | 'or') and 'rules' array properties.`
    );
  }

  return extractedFilter;
}
