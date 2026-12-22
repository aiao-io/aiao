/**
 * @fileoverview 平台的结果与回执里 Admin 的那一份（ADMIN-US-290 阶段 E2，构建计划 T13、§4.4）：Admin 的扩展在 `afterCommand` 里交回
 * `{ admin, fingerprint }`，平台把它随结果与回执一起存下、重发时原样带回。
 */
import type { TeamWithExtension } from '@aiao/rx-plugin-team';
import { demand } from '../model.js';
import type { TeamCommandType } from './families.js';

/** 是不是一个对象（不是数组）。 */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 从平台的结果或回执里取出 Admin 的结果，形状同 Admin 命令入口交回的那一份。经 Admin 的命令入口执行过的命令一定带着它；没有说明这份回执
 * 不是 Admin 的扩展写的，按内部错误报出，不拿平台自己的结果凑。
 *
 * @param type - 哪一种命令（报错时写进详情）
 * @param value - 平台的结果，或按幂等键查到的回执
 * @returns Admin 的结果
 * @throws CollaborationError `internal`「回执缺少 Admin 结果」
 *
 * @example
 * ```ts
 * adminResultOf('pr', { pullId: 'pr-1', extension: { admin: { prId: 'pr-1', head: 'c1' }, fingerprint: '…' } }); // { prId, head }
 * ```
 */
export function adminResultOf(type: TeamCommandType, value: TeamWithExtension<object>): Record<string, unknown> {
  const admin: unknown = value.extension?.['admin'];
  demand(isRecord(admin), 'internal', '回执缺少 Admin 结果', { type });
  return admin;
}
