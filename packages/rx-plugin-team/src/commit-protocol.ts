/**
 * @fileoverview 提交交换的线上协议（US-321）：客户端与命令入口共用的形状、错误码与上限。纯模块，没有运行时依赖。
 *
 * @remarks
 * 提交本身走 working-tree 的交换记录（`CommitExchangeRecord`），JSON 形态由 `@aiao/rx-plugin-working-tree/exchange` 编解码；
 * 这里只定交换记录之外的那一层：分区、引用名、上传请求与回执、错误。
 */
import type { CommitExchangeRecordJson } from '@aiao/rx-plugin-working-tree/exchange';

/**
 * 提交图的一个分区：团队 × 应用。不同分区的提交、引用与回执互不可见。
 *
 * @public
 */
export interface TeamCommitPartition {
  /** 团队标识（`rx_team.teams`），读写权限按 `team:<团队>` 作用域判定 */
  readonly teamId: string;
  /** 应用标识：同一个团队里的几个应用各有一张提交图 */
  readonly appId: string;
}

/**
 * 一次上传至多携带的提交数。
 *
 * @public
 */
export const teamCommitBatchLimit = 100;

/**
 * 一个上传请求体的字节上限（4 MiB）。
 *
 * @remarks
 * 客户端据此把待上传的提交分批；单个提交的 JSON 本身超过它时无法上传（`limit`）。取值同 Admin 协作包：
 * 一次提交改一万条中等宽度的记录约 2.3 MiB。
 *
 * @public
 */
export const teamCommitBodyLimit = 4 * 1024 * 1024;

/**
 * 一页下载至多携带的提交数（`rx_team_commit_page()` 的 `p_limit` 上限）。
 *
 * @public
 */
export const teamCommitPageLimit = 100;

/**
 * 幂等回执的保留期：30 天。期内同一操作 ID 重发返回原回执；过期之后按新请求处理，提交仍按提交 ID 去重。
 *
 * @public
 */
export const teamCommitReceiptRetentionMs = 30 * 86_400_000;

/** 团队与应用标识：字母、数字、下划线与连字符，1～64 位（与 `rx_team.teams` 的约束一致）。 */
const partitionKeyPattern = /^[A-Za-z0-9_-]{1,64}$/;
/** 引用名：字母或数字开头，其后可有 `_ . / -`，至多 128 位（与 `rx_team.refs` 的约束一致）。 */
const refPattern = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/;
/** 操作 ID：至多 128 位的字母、数字与 `_ . : -`。 */
const operationIdPattern = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * 分区标识合不合规。
 *
 * @param partition - 分区
 * @returns 团队与应用标识都合规时为 `true`
 *
 * @public
 */
export const isTeamCommitPartition = (partition: TeamCommitPartition): boolean =>
  partitionKeyPattern.test(partition.teamId) && partitionKeyPattern.test(partition.appId);

/**
 * 引用名合不合规。
 *
 * @param ref - 引用名，如 `main`、`tasks/42`
 * @returns 合规时为 `true`
 *
 * @public
 */
export const isTeamCommitRef = (ref: string): boolean => refPattern.test(ref);

/**
 * 操作 ID 合不合规。
 *
 * @param operationId - 操作 ID
 * @returns 合规时为 `true`
 *
 * @public
 */
export const isTeamCommitOperationId = (operationId: string): boolean => operationIdPattern.test(operationId);

/**
 * 一个 JSON 值：有限的数、字符串、布尔、`null`，以及由它们组成的数组与对象；没有 `undefined`、函数与别的对象。
 *
 * @public
 */
export type TeamJsonValue = null | boolean | number | string | readonly TeamJsonValue[] | TeamJsonObject;

/**
 * 一个 JSON 对象（见 {@link TeamJsonValue}）。
 *
 * @public
 */
export interface TeamJsonObject {
  readonly [key: string]: TeamJsonValue;
}

/**
 * 上传与每条 PR、工作台命令的请求体里 `meta` 的上限：规范化 JSON（键排序）至多 16 KiB（US-334，ADMIN-US-290 P-E2）。
 *
 * @public
 */
export const teamExtensionMetaLimit = 16_384;

/**
 * 命令入口的扩展在 `afterCommand` 里交回的 `output` 的上限：规范化 JSON 至多 64 KiB，它随回执保存（US-334）。
 *
 * @public
 */
export const teamExtensionOutputLimit = 65_536;

/**
 * 上传请求体（`POST /teams/:teamId/apps/:appId/commits`）。
 *
 * @public
 */
export interface TeamCommitUploadBody {
  /** 幂等键：同一个 ID 在保留期内重发返回原回执，换了内容被拒 */
  readonly operationId: string;
  /** 目标引用 */
  readonly ref: string;
  /** 客户端认为的远端头；引用还不存在时为 `null` */
  readonly expectedHead: string | null;
  /** 一批提交，父先于子，最后一个是新头 */
  readonly commits: readonly CommitExchangeRecordJson[];
  /**
   * 交给命令入口的扩展的不透明字段（US-334，至多 {@link teamExtensionMetaLimit} 字节）：平台不解释它，计入请求指纹；
   * 命令入口没装扩展时带它被拒（`invalid`，`field: meta`）
   */
  readonly meta?: TeamJsonObject;
}

/**
 * 命令的结果加上扩展在 `afterCommand` 里交回的 `output`（US-334）：没有 `output` 时不出现 `extension` 键，与不装扩展时逐字节相同。
 *
 * @public
 */
export type TeamWithExtension<T> = T & { readonly extension?: TeamJsonObject };

/**
 * 上传成功的回执；同一操作 ID 重发时原样返回。
 *
 * @public
 */
export interface TeamCommitReceipt {
  /** 推进的引用 */
  readonly ref: string;
  /** 引用的新头 */
  readonly head: string;
  /** 引用的新修订号：每推进一次加一 */
  readonly revision: number;
  /** 这次新写入的提交数；服务端已有的提交不算 */
  readonly created: number;
}

/**
 * 命令入口的错误码（提交交换与数据 PR 共用）：
 * - `unauthenticated`：没有令牌或令牌无效（401）；
 * - `forbidden`：不是该团队带所需权限的有效成员、新提交的作者不是调用者，或要推进受保护的主干（403）；
 * - `invalid`：请求或批次形状不对、内容指纹与内容不符、上传了合并提交（400，`details.problem` 指明哪一种）；
 * - `limit`：请求体或批次超过上限（413）；
 * - `not_found`：接口不存在（404）；
 * - `diverged`：预期头与引用的当前头不符（409，`details.head` 是当前头）；
 * - `ancestry`：父链接不上服务端已有的提交，或分区里已经有别的根（409）；
 * - `conflict`：同一个提交 ID 已经存了另一份内容（409）；
 * - `idempotency`：同一个操作 ID 已经绑定了别的请求或别的调用者（409）；
 * - `stale`：数据 PR 的候选已经不是当前的，或请求针对的候选、主干头与来源头已经变了（409，US-322）；
 * - `state`：数据 PR 或工作台的状态不允许这个操作（409，`details.problem` 指明哪一种，US-322）；
 * - `blocked`：合并或批准的条件没满足（409，`details.reasons` 列出阻塞原因，US-322）；
 * - `empty`：合并的候选相对主干没有改动，没有可合并的内容（409，US-339）；这个 PR 可以关闭；
 * - `unavailable`：暂时不可用，按原请求（同一个操作 ID）重试（503）；
 * - `internal`：其余服务端错误（500），不带细节。
 *
 * @public
 */
export type TeamCommitErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid'
  | 'limit'
  | 'not_found'
  | 'diverged'
  | 'ancestry'
  | 'conflict'
  | 'idempotency'
  | 'stale'
  | 'state'
  | 'blocked'
  | 'empty'
  | 'unavailable'
  | 'internal';

/**
 * 全部错误码，供解析响应时核对。
 *
 * @public
 */
export const teamCommitErrorCodes: readonly TeamCommitErrorCode[] = Object.freeze([
  'unauthenticated',
  'forbidden',
  'invalid',
  'limit',
  'not_found',
  'diverged',
  'ancestry',
  'conflict',
  'idempotency',
  'stale',
  'state',
  'blocked',
  'empty',
  'unavailable',
  'internal'
] as const);

/**
 * 错误响应体：错误码、说明与细节。细节只带枚举、位置与 ID，不带提交内容（消息、作者、补丁）。
 *
 * @public
 */
export interface TeamCommitErrorBody {
  readonly error: TeamCommitErrorCode;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/**
 * 提交交换的错误：命令入口与客户端共用，{@link TeamCommitError.code} 是固定的错误码。
 *
 * @public
 */
export class TeamCommitError extends Error {
  /**
   * @param code - 错误码
   * @param message - 说明（不含提交内容）
   * @param details - 细节：`problem`、`commitId`、`head` 等
   */
  constructor(
    readonly code: TeamCommitErrorCode,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {}
  ) {
    super(message);
    this.name = 'TeamCommitError';
  }
}

/**
 * 条件不成立时抛 {@link TeamCommitError}。
 *
 * @param condition - 条件
 * @param code - 错误码
 * @param message - 说明
 * @param details - 细节
 */
export function demandCommit(
  condition: unknown,
  code: TeamCommitErrorCode,
  message: string,
  details: Readonly<Record<string, unknown>> = {}
): asserts condition {
  if (!condition) throw new TeamCommitError(code, message, details);
}
