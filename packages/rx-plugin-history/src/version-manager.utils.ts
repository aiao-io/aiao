/**
 * @fileoverview 版本管理器的纯函数工具集
 *
 * 从 {@link VersionManager} 抽出的无状态辅助函数，供变更事件处理流程复用。
 *
 * @remarks
 * 同步侧那两个（`hasSyncedData` / `partialResultOf`）随 US-025 阶段 D 去了
 * `@aiao/rx-plugin-sync` 的 `sync-manager.utils.ts`：它们的形参是
 * `SyncRepositoryResult`，留在这里会让历史包反向依赖同步包。
 */

import { ENTITY_LOCAL_CREATE_EVENT, LOCAL_ONLY_REMOTE_ID } from '@aiao/rx';

const getPositiveSafeInteger = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

/**
 * 从变更事件里提取数字 id。
 *
 * @param change - 变更事件，优先取 `change.id`，缺失时回退到 `change.patch.id`
 * @returns 正整数 id，无法提取时返回 null
 */
export const getAiaoRxChangeEventId = (change: { id: unknown; patch?: unknown }): number | null => {
  const eventId = getPositiveSafeInteger(change.id);
  if (eventId !== null) return eventId;
  if (typeof change.patch !== 'object' || change.patch === null || !('id' in change.patch)) return null;
  return getPositiveSafeInteger(change.patch.id);
};

/**
 * 取变更元事件记在哪条分支上。
 *
 * @param change - 变更元事件；两个后端派它时 `patch` 都是整行变更
 * @returns 分支 id，`patch` 里没有字符串 `branchId` 时返回 null
 */
export const getAiaoRxChangeEventBranchId = (change: { patch?: unknown }): string | null => {
  if (typeof change.patch !== 'object' || change.patch === null || !('branchId' in change.patch)) return null;
  return typeof change.patch.branchId === 'string' ? change.patch.branchId : null;
};

/**
 * 一条变更元事件是不是推送被拒之后退回远端的那一步：它不是用户的改动。
 *
 * @param change - 事件里的一条负载
 *
 * @internal
 */
export const isPutBackEvent = ({ patch }: { patch?: unknown }): boolean =>
  typeof patch === 'object' && patch !== null && 'remoteId' in patch && patch.remoteId === LOCAL_ONLY_REMOTE_ID;

const hasRemoteId = (patch: unknown): boolean =>
  typeof patch === 'object' &&
  patch !== null &&
  'remoteId' in patch &&
  patch.remoteId !== null &&
  patch.remoteId !== undefined;

/**
 * 一条本地实体事件会不会改变待推数：是变更元事件，且不是新建一行自带远端 id 的变更。
 *
 * @param eventType - 事件类型
 * @param change - 事件里的一条负载
 * @returns 会改变时为 `true`
 *
 * @remarks
 * 拉取写进来的变更新建时就带着远端 id，从来不待推；大批拉取时不为它们一遍遍重算。
 * 更新成带远端 id 的是推送回执，要重算。
 */
export const isPushableCountAffected = (
  eventType: string,
  change: { namespace: string; entity: string; patch?: unknown }
): boolean => {
  if (change.namespace !== 'rx' || change.entity !== 'AiaoRxChange') return false;
  return eventType !== ENTITY_LOCAL_CREATE_EVENT || !hasRemoteId(change.patch);
};

/**
 * 取一组变更里最早的 `recordAt` 时间。
 *
 * @param changes - 变更数组
 * @returns 最早的有效 `recordAt`，没有有效记录时返回 null
 */
export const getEarliestRecordAt = (changes: readonly { recordAt?: unknown }[]): Date | null => {
  let earliest: Date | null = null;
  for (const change of changes) {
    if (!(change.recordAt instanceof Date) || !Number.isFinite(change.recordAt.getTime())) continue;
    if (earliest === null || change.recordAt.getTime() < earliest.getTime()) {
      earliest = change.recordAt;
    }
  }
  return earliest;
};
