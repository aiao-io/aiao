/**
 * @fileoverview 命令入口一侧的平台拒绝（ADMIN-US-290 阶段 C，构建计划 C8、§8、T10）：扩展怎么用 Admin 的错误码拒绝，平台的暂时不可用按
 * SQLSTATE 换成哪种原因。平台拒绝换成 Admin 错误的封闭表浏览器也用，在 `team-commands/errors.ts`，这里原样交出。
 */
import {
  teamExtensionError,
  type TeamCommitError,
  type TeamExtensionErrorCode,
  type TeamJsonObject
} from '@aiao/rx-plugin-team/server';
import { CollaborationError } from '../model.js';
import {
  extensionAdminCodes,
  refusalErrorOf,
  type ExtensionAdminCode,
  type TeamRefusalFacts
} from '../team-commands/errors.js';
import { unavailable, type UnavailableReason } from './availability.js';

export {
  adminMessages,
  extensionAdminCodes,
  teamProblemTable,
  type ExtensionAdminCode,
  type TeamErrorReach,
  type TeamProblemRule,
  type TeamRefusalFacts
} from '../team-commands/errors.js';
export {
  teamCommandTypes as liftedCommandTypes,
  type TeamCommandType as LiftedCommandType
} from '../team-commands/families.js';

/**
 * 平台 `unavailable` 带的 SQLSTATE 换成 Admin 的暂时不可用原因（与 `availability.ts` 同口径）；认不得的按内部错误抛出。
 *
 * @param sqlstate - 平台错误详情里的 `sqlstate`
 * @returns Admin 的暂时不可用原因（HTTP 层据此回 503 加 Retry-After）
 */
export function teamUnavailableReason(sqlstate: unknown): UnavailableReason {
  if (sqlstate === '40001' || sqlstate === '40P01' || sqlstate === '23505') return 'conflict';
  if (sqlstate === '57014' || sqlstate === '55P03' || sqlstate === '25P03') return 'timeout';
  if (sqlstate === '53300') return 'pool';
  if (typeof sqlstate === 'string' && (sqlstate.startsWith('08') || sqlstate.startsWith('57P'))) return 'connection';
  throw new Error(`unavailable without a known SQLSTATE: ${String(sqlstate)}`);
}

/** Admin 错误码在平台上的错误码：平台保留的与平台没有的经相近的码交出。 */
const platformCodes: Readonly<Record<ExtensionAdminCode, TeamExtensionErrorCode>> = {
  forbidden: 'forbidden',
  invalid: 'invalid',
  not_found: 'not_found',
  exists: 'state',
  state: 'state',
  stale: 'stale',
  empty: 'empty',
  conflict: 'conflict',
  checks: 'blocked',
  limit: 'limit',
  ancestry: 'ancestry',
  diverged: 'conflict',
  idempotency: 'conflict',
  review: 'blocked',
  thread: 'blocked',
  approval: 'blocked',
  stage: 'blocked',
  candidate: 'state'
};

/**
 * 扩展的拒绝（Admin 的规则在平台的锁之下拒绝）：`problem` 是 `ext:` 加 Admin 错误码，说明与详情就是 Admin 的，换回来原样。
 *
 * @param code - Admin 错误码
 * @param message - Admin 的说明（词条）
 * @param details - Admin 的详情
 * @returns 平台的错误（扩展抛出它）
 *
 * @example
 * ```ts
 * throw adminRefusal('diverged', '此分支已分叉，请另存为新分支', { remoteHead: head });
 * ```
 */
export function adminRefusal(code: ExtensionAdminCode, message: string, details: TeamJsonObject = {}): TeamCommitError {
  return teamExtensionError(platformCodes[code], `ext:${code}`, message, details);
}

const isAdminCode = (code: string): code is ExtensionAdminCode =>
  (extensionAdminCodes as readonly string[]).includes(code);

/**
 * Admin 规则的拒绝换成扩展的拒绝（`ext:<Admin 错误码>`，说明与详情原样）；别的错误原样抛出。
 *
 * @param error - 规则抛出的错误
 * @throws TeamCommitError 换好的拒绝，见 {@link adminRefusal}
 * @throws Error 规则用了扩展不能带的错误码
 */
export function refusalOf(error: unknown): never {
  if (!(error instanceof CollaborationError)) throw error;
  if (!isAdminCode(error.code))
    throw new Error(`Admin rule refused with ${error.code}, which an extension cannot carry`);
  throw adminRefusal(error.code, error.message, error.details as TeamJsonObject);
}

/**
 * 在平台的钩子里跑一段 Admin 规则，拒绝换成扩展的拒绝（{@link refusalOf}）。
 *
 * @param rule - 同步的规则
 * @returns 规则的结果
 */
export function guarded<T>(rule: () => T): T {
  try {
    return rule();
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * 平台的拒绝换成 Admin 错误（构建计划 §8）：暂时不可用按 SQLSTATE 给出原因与建议的等待，其余按共用的封闭表（{@link refusalErrorOf}）。
 *
 * @param error - 平台的错误
 * @param facts - 要按状态才写得出的详情（见 {@link TeamRefusalFacts}）
 * @returns Admin 错误
 * @throws Error 表里没有的 `problem`、认不得的 `ext:` 名字、走不到的一项真的走到了，或缺了这一行要的详情
 */
export function adminErrorOf(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  if (error.code === 'unavailable' && typeof error.details['problem'] !== 'string')
    return unavailable(teamUnavailableReason(error.details['sqlstate']));
  return refusalErrorOf(error, facts);
}
