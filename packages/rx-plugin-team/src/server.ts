/**
 * `@aiao/rx-plugin-team/server`：服务端用的部分，Node 与 Edge Function（Deno）都能导入，不导入任何 `node:` 模块与数据库驱动；
 * 前端产物不引入它。
 *
 * - {@link teamMigrationFiles}：随包发布的参考 SQL（包内 `sql/`），按顺序装；最后一个 {@link teamDefaultGrantsFile} 是平台默认的
 *   授权函数，应用独占 `rx_caller_grants()` 时不装；
 * - {@link teamEventStatement}：服务端命令在自己的事务里向团队频道发业务事件的语句（经 `public.rx_team_broadcast()`，只授给 service_role）；
 * - 提交交换（US-321，epic-017 决策 1）：领域引擎 {@link parseTeamCommitUpload} / {@link uploadTeamCommits}、fetch 风格的命令入口
 *   {@link teamCommitHandler} / {@link teamCommitHandlerFromEnv}（Edge Function 与 Node 共用）、Node 适配
 *   {@link teamCommitNodeListener}（服务器参数 {@link teamCommitNodeServerOptions}）与 PostgreSQL 存储
 *   {@link pgCommitDatabase}。验签用 `@aiao/supabase-jwt`，错误上报用 `@aiao/error-reporting`；
 * - 数据 PR（US-322）：同一个命令入口上的工作台、PR、候选、审核与合并接口，领域引擎（{@link registerTeamSchema}、
 *   {@link generateTeamCandidate}、{@link reviewTeamPull}、{@link mergeTeamPull} 等）、三方字段级合并 {@link mergeTeamRecords}、
 *   schema 清单驱动的检查 {@link checkTeamRecords} 与审核聚合 {@link aggregateTeamReviews}；命令入口的 `onlyActiveReviewersBlock`
 *   让失去审核权的审核者留下的要求修改不再阻塞；
 * - schema 由部署登记（US-340）：不经成员会话的 {@link deployTeamSchema}（操作者记为部署身份，同编号同内容重跑无变化）与不写库的
 *   预演 {@link previewTeamSchema}；命令入口的 `deployOnlySchema` 关掉成员会话登记；
 * - 事务内扩展点（US-334）：{@link TeamServerExtension} 的钩子在平台的同一个事务、同一把锁之下运行，应用的存储经
 *   {@link pgTeamDatabase} 与平台共用一条连接，应用自己的命令用 {@link pgTeamTransaction} 与 {@link pgTeamStore}；应用自己持有
 *   事务时，平台的命令经 {@link pgTeamBoundDatabase} 在这个事务里逐步执行（每一步一个保存点）；
 * - 组合命令（US-338）：一步送审 {@link submitTeamPull}、一键合并 {@link mergeTeamBranch}、批准并合并
 *   {@link approveAndMergeTeamPull} 与自动合并的开关 {@link setTeamAutoMerge}（最后一个批准在 {@link reviewTeamPull} 的事务里
 *   触发合并），各在一个事务里全有或全无；
 * - 预览生命周期（US-339）：审核者刷新过期的候选（{@link generateTeamCandidate}）、改标题与描述 {@link editTeamPull}、转草稿或待审核
 *   {@link setTeamPullDraft}、改指来源 {@link retargetTeamPull}、关闭而未合并的 PR 上撤销要求修改（{@link reviewTeamPull}），
 *   命令入口的 `regenerateOnPush` 让上传当场重算正在审核的 PR 的候选；候选改动超过 {@link teamCandidateRecordLimit} 条记录以
 *   `limit` 拒绝，没有改动的合并以 `empty` 拒绝；
 * - 一步转到目标状态（Admin ADMIN-US-290 E2 的平台后续 P-E5）：{@link transitionTeamPull} 在一个事务里把 PR 转为待审核、草稿或关闭，
 *   依次执行用得上的重开、改标题与描述、转草稿或待审核、生成候选；已经是目标状态时不写平台的行，仍留回执、仍调 `afterCommand`；
 * - 只读查询（US-342）：按操作 ID 查调用者自己的回执 {@link readTeamCommitReceipt} / {@link readTeamPullReceipt}（不执行任何东西）、
 *   分页筛选的 PR 列表 {@link pageTeamPulls}、审核收件箱 {@link readTeamReviewInbox}、按标识读候选与结果增量
 *   {@link readTeamCandidate}、给 manage 成员的审计页 {@link pageTeamAudit}，以及命令入口解析查询串用的
 *   {@link parseTeamPullPageQuery} / {@link parseTeamAuditQuery} / {@link parseTeamCandidateChangeQuery}。
 *
 * @packageDocumentation
 */

export {
  TeamCommitError,
  teamCommitBatchLimit,
  teamCommitBodyLimit,
  teamCommitReceiptRetentionMs,
  teamExtensionMetaLimit,
  teamExtensionOutputLimit,
  type TeamCommitErrorBody,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamCommitUploadBody,
  type TeamJsonObject,
  type TeamJsonValue,
  type TeamWithExtension
} from './commit-protocol.js';
export { assertTeamSchema, checkTeamRecords, type TeamRecordLookup } from './pull-checks.js';
export { teamCandidateRecordLimit } from './pull-protocol.js';
export {
  mergeTeamRecords,
  type TeamChangeUnit,
  type TeamMergeInput,
  type TeamMergeOutput,
  type TeamRecord,
  type TeamRecordDelta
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
  type TeamCommitUploadOptions,
  type TeamExtendedUploadOptions,
  type TeamPullUploadOptions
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
  TeamExtensionFault,
  teamExtensionError,
  type TeamAnnounce,
  type TeamCommandEffects,
  type TeamCommandEvent,
  type TeamCommandHookContext,
  type TeamCommandName,
  type TeamExtensionErrorCode,
  type TeamHookContext,
  type TeamHookName,
  type TeamHookReads,
  type TeamPullCommandCheck,
  type TeamPullCommandName,
  type TeamPullHookContext,
  type TeamPullOpening,
  type TeamPullStatusView,
  type TeamPushRegeneration,
  type TeamReplayEvent,
  type TeamReplayHookContext,
  type TeamServerExtension,
  type TeamUploadHookContext
} from './server/extension.js';
export {
  teamCommitNodeListener,
  teamCommitNodeServerOptions,
  type TeamCommitNodeRequest,
  type TeamCommitNodeResponse,
  type TeamCommitNodeServerOptions
} from './server/node-listener.js';
export {
  pgTeamTransaction,
  type PgCommitDatabaseOptions,
  type TeamSqlExecutor,
  type TeamSqlPool,
  type TeamSqlPoolClient,
  type TeamSqlResult
} from './server/pg-commit-store.js';
export { pgCommitDatabase, pgTeamBoundDatabase, pgTeamDatabase, pgTeamStore } from './server/pg-pull-store.js';
export {
  approveAndMergeTeamPull,
  createTeamPull,
  deployTeamSchema,
  editTeamPull,
  generateTeamCandidate,
  listTeamPulls,
  mergeTeamBranch,
  mergeTeamPull,
  previewTeamSchema,
  readTeamPull,
  readTeamWorkbench,
  registerTeamSchema,
  retargetTeamPull,
  reviewTeamPull,
  setTeamAutoMerge,
  setTeamMergePolicy,
  setTeamPullDraft,
  setTeamPullState,
  submitTeamPull,
  transitionTeamPull,
  type TeamPullContext,
  type TeamSchemaDeployResult,
  type TeamSchemaDeployment,
  type TeamSchemaPreview
} from './server/pull-engine.js';
export {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamMergeCommand,
  parseTeamMergePolicy,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand,
  parseTeamPullStateCommand,
  parseTeamPullTransitionCommand,
  parseTeamReviewCommand,
  parseTeamSchemaCommand,
  parseTeamSubmitCommand,
  type TeamApproveMergeCommand,
  type TeamAutoMergeCommand,
  type TeamCandidateCommand,
  type TeamMergeCommand,
  type TeamPolicyCommand,
  type TeamPullCreateCommand,
  type TeamPullDraftCommand,
  type TeamPullEditCommand,
  type TeamPullRetargetCommand,
  type TeamPullStateCommand,
  type TeamPullTransitionCommand,
  type TeamReviewCommand,
  type TeamSchemaCommand,
  type TeamSubmitCommand
} from './server/pull-parse.js';
export type {
  TeamAppBinding,
  TeamAppMode,
  TeamAuditEntry,
  TeamAuditFilter,
  TeamChainCommit,
  TeamChainTo,
  TeamMainlineMerge,
  TeamPullCursor,
  TeamPullDatabase,
  TeamPullFilter,
  TeamPullStore,
  TeamPullStoredReceipt,
  TeamSquashRecord,
  TeamStoredWorkbench,
  TeamTaskChain
} from './server/pull-store.js';
export {
  pageTeamAudit,
  pageTeamPulls,
  parseTeamAuditQuery,
  parseTeamCandidateChangeQuery,
  parseTeamPullPageQuery,
  readTeamCandidate,
  readTeamCommitReceipt,
  readTeamPullReceipt,
  readTeamReviewInbox
} from './server/read-engine.js';

/**
 * 平台默认的授权快照 `public.rx_caller_grants()`（作用域键 `team:<团队>`，另有调用者自己的 `user:<uid>`），相对包根；
 * {@link teamMigrationFiles} 的最后一个。
 *
 * **可以不装**（US-335）：应用在 `rx_team.members` 上定义自己的 `rx_caller_grants()`（签名与返回列不变）时跳过本文件，前提是
 * 应用的函数对团队的可读成员给出 `team:<团队>` 这一行——平台的读取函数（`rx_team_refs`、`rx_team_commit_page()`、
 * `rx_team_members()`）与团队私有频道的策略都按 `rx_caller_scopes('read')` 里有没有它判读权。其余文件不创建、不替换、
 * 不授权这个函数，可以反复执行；应用的函数在它们之后装，没装之前调 `rx_caller_scopes()` 报函数不存在。
 */
export const teamDefaultGrantsFile = 'sql/08-default-grants.sql';

/**
 * 随包发布的参考 SQL，相对包根，按顺序装（每个文件自带事务、可重复执行）。
 *
 * `sql/02-members-scopes.sql` 建成员表与 `rx_caller_scopes()`；最后一个 {@link teamDefaultGrantsFile} 是平台默认的
 * `rx_caller_grants()`，应用独占授权函数时不装（不装的前提见该常量）。
 */
export const teamMigrationFiles = Object.freeze([
  'sql/01-teams.sql',
  'sql/02-members-scopes.sql',
  'sql/03-invitations.sql',
  'sql/04-members.sql',
  'sql/05-realtime.sql',
  'sql/06-commits.sql',
  'sql/07-pulls.sql',
  teamDefaultGrantsFile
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
