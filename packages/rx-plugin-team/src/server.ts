/**
 * `@aiao/rx-plugin-team/server`：服务端用的部分，Node 与 Edge Function（Deno）都能导入，不导入任何 `node:` 模块与数据库驱动；
 * 前端产物不引入它。
 *
 * - {@link teamMigrationFiles}：随包发布的参考 SQL（包内 `sql/`），按顺序装；
 * - {@link teamEventStatement}：服务端命令在自己的事务里向团队频道发业务事件的语句（经 `public.rx_team_broadcast()`，只授给 service_role）；
 * - 提交交换（US-321，epic-017 决策 1）：领域引擎 {@link parseTeamCommitUpload} / {@link uploadTeamCommits}、fetch 风格的命令入口
 *   {@link teamCommitHandler} / {@link teamCommitHandlerFromEnv}（Edge Function 与 Node 共用）、Node 适配
 *   {@link teamCommitNodeListener} 与 PostgreSQL 存储 {@link pgCommitDatabase}。验签用 `@aiao/supabase-jwt`，错误上报用
 *   `@aiao/error-reporting`；
 * - 数据 PR（US-322）：同一个命令入口上的工作台、PR、候选、审核与合并接口，领域引擎（{@link registerTeamSchema}、
 *   {@link generateTeamCandidate}、{@link reviewTeamPull}、{@link mergeTeamPull} 等）、三方字段级合并 {@link mergeTeamRecords}、
 *   schema 清单驱动的检查 {@link checkTeamRecords} 与审核聚合 {@link aggregateTeamReviews}。
 *
 * @packageDocumentation
 */

export {
  TeamCommitError,
  teamCommitBatchLimit,
  teamCommitBodyLimit,
  teamCommitReceiptRetentionMs,
  type TeamCommitErrorBody,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamCommitUploadBody
} from './commit-protocol.js';
export { assertTeamSchema, checkTeamRecords, type TeamRecordLookup } from './pull-checks.js';
export {
  mergeTeamRecords,
  type TeamChangeUnit,
  type TeamMergeInput,
  type TeamMergeOutput,
  type TeamRecord
} from './pull-records.js';
export {
  aggregateTeamReviews,
  teamExcluded,
  type TeamMemberState,
  type TeamReviewAggregate,
  type TeamReviewAggregateInput
} from './pull-rules.js';
export {
  parseTeamCommitUpload,
  uploadTeamCommits,
  type TeamCommitUploadCommand,
  type TeamCommitUploadOptions
} from './server/commit-engine.js';
export {
  teamCommitHandler,
  teamCommitHandlerFromEnv,
  teamCommitTokenVariables,
  type TeamCommitEnvOptions,
  type TeamCommitHandlerOptions,
  type TeamCommitRequestHandler,
  type TeamCommitVerifier
} from './server/commit-handler.js';
export type {
  TeamCommitDatabase,
  TeamCommitRefState,
  TeamCommitStore,
  TeamCommitStoredCommit,
  TeamCommitStoredReceipt
} from './server/commit-store.js';
export {
  teamCommitNodeListener,
  type TeamCommitNodeRequest,
  type TeamCommitNodeResponse
} from './server/node-listener.js';
export {
  type PgCommitDatabaseOptions,
  type TeamSqlPool,
  type TeamSqlPoolClient,
  type TeamSqlResult
} from './server/pg-commit-store.js';
export { pgCommitDatabase } from './server/pg-pull-store.js';
export {
  createTeamPull,
  generateTeamCandidate,
  listTeamPulls,
  mergeTeamPull,
  readTeamPull,
  readTeamWorkbench,
  registerTeamSchema,
  reviewTeamPull,
  setTeamMergePolicy,
  setTeamPullState,
  type TeamPullContext
} from './server/pull-engine.js';
export {
  parseTeamCandidateCommand,
  parseTeamMergeCommand,
  parseTeamMergePolicy,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullStateCommand,
  parseTeamReviewCommand,
  parseTeamSchemaCommand,
  type TeamCandidateCommand,
  type TeamMergeCommand,
  type TeamPolicyCommand,
  type TeamPullCreateCommand,
  type TeamPullStateCommand,
  type TeamReviewCommand,
  type TeamSchemaCommand
} from './server/pull-parse.js';
export type {
  TeamAuditEntry,
  TeamChainCommit,
  TeamMainlineMerge,
  TeamPullDatabase,
  TeamPullStore,
  TeamPullStoredReceipt,
  TeamStoredWorkbench,
  TeamTaskChain
} from './server/pull-store.js';

/** 随包发布的参考 SQL，相对包根，按顺序装（每个文件自带事务、可重复执行）。 */
export const teamMigrationFiles = Object.freeze([
  'sql/01-teams.sql',
  'sql/02-grants.sql',
  'sql/03-invitations.sql',
  'sql/04-members.sql',
  'sql/05-realtime.sql',
  'sql/06-commits.sql',
  'sql/07-pulls.sql'
] as const);

/** 服务端发的团队事件：`changed` 带类别与标识，`revoked` 带被撤权的成员。载荷只有修订号、类别与标识，不含业务内容。 */
export type TeamServerEvent =
  | { teamId: string; event: 'changed'; revision: number; kinds: readonly string[]; ids: readonly string[] }
  | { teamId: string; event: 'revoked'; revision: number; userIds: readonly string[] };

/** 一条参数化语句（`pg` 的 `client.query(text, values)` 形状）。 */
export interface TeamStatement {
  text: string;
  values: unknown[];
}

const teamIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 服务端命令向团队频道发业务事件的语句：放进命令自己的事务执行，提交才发、回滚不发。
 *
 * @param event - 事件
 * @returns 调用 `public.rx_team_broadcast(团队, 事件, 载荷)` 的参数化语句
 * @throws Error 团队标识不合规，或修订号不是正整数
 *
 * @example
 * ```ts
 * await client.query('BEGIN');
 * // … 命令的写入 …
 * const { text, values } = teamEventStatement({ teamId: 'acme', event: 'changed', revision: 7, kinds: ['orders'], ids: ['o-1'] });
 * await client.query(text, values);
 * await client.query('COMMIT');
 * ```
 */
export function teamEventStatement(event: TeamServerEvent): TeamStatement {
  if (!teamIdPattern.test(event.teamId)) throw new Error(`Invalid team id: ${event.teamId}`);
  if (!Number.isSafeInteger(event.revision) || event.revision < 1)
    throw new Error('revision must be a positive integer');
  const payload =
    event.event === 'changed' ?
      { revision: event.revision, kinds: [...event.kinds], ids: [...event.ids] }
    : { revision: event.revision, userIds: [...event.userIds] };
  return {
    text: 'SELECT public.rx_team_broadcast($1, $2, $3::jsonb)',
    values: [event.teamId, event.event, JSON.stringify(payload)]
  };
}
