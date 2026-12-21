/**
 * `@aiao/rx-plugin-team`：团队成员、邀请与协作实时（US-239，epic-017 决策 2 的插件包）。
 *
 * - {@link TeamMembersClient}：成员与邀请命令（六项权限的授予与撤回、退出、邀请的创建 / 重发 / 撤销 / 预览 / 接受 / 拒绝），
 *   以及给 manage 成员的邀请列表（US-341）；
 * - {@link TeamChannel}：团队私有频道 `rx:team:<团队>` 的框架无关订阅接口（变更通知、撤权事件、在线成员）；
 * - {@link TeamCommitClient} / {@link TeamCommitSync}：提交图的远端交换（US-321）——上传经命令入口按预期头比较交换，
 *   下载经只读函数按页、父先于子，与工作树的 `exportCommits()` / `importCommits()` 直接对接；
 * - {@link TeamPullClient} / {@link TeamPullSession}：仅经 PR 写入（US-322）——工作台（schema 清单与合并规则）、数据 PR、
 *   不可变的合并候选、审核与原子合并，全部经命令入口；{@link teamSchemaOf} 由实体声明生成 schema 清单；合并规则可以设为
 *   压缩合并（US-336，{@link TeamMergeMethod}），主干只写单父版本，拉主干时 `TeamCommitSync` 带 `landing` 落地；
 * - 只读查询（US-342）：{@link TeamCommitClient.receipt} 与 {@link TeamPullClient.receipt} 按操作 ID 查自己的回执（确认待确认
 *   请求不必重发），{@link TeamPullClient.listPage} 分页筛选的 PR 列表，{@link TeamPullClient.inbox} 与 {@link TeamReviewInbox}
 *   审核收件箱，{@link TeamPullClient.candidate} 候选的结果增量与旧候选，{@link TeamPullClient.audit} 给 manage 成员的审计页；
 * - 版本历史（Admin ADMIN-US-290 阶段 E2 的平台后续）：{@link TeamCommitClient.commits}、{@link TeamCommitClient.history}、
 *   {@link TeamCommitClient.lineage}、{@link TeamCommitClient.root}、{@link TeamCommitClient.changes}、{@link TeamCommitClient.changeCounts} 与
 *   {@link TeamCommitClient.records} 经只读函数按标识、沿第一父链分页读提交与改动，读工作台主干此刻的记录；
 * - {@link aiaoRxPluginTeam}：插件，收到撤权事件时重读授权快照，`commitSync()` 把本库的工作树接到服务端的提交图，
 *   `prOnly` 声明仅经 PR 的实体（推送到主干在发出之前就被拒），`pull()` 给出数据 PR 的会话，`inbox()` 给出审核收件箱；
 * - 参考 SQL 随包发布在 `sql/`，服务端用的部分（领域引擎与命令入口）在 `@aiao/rx-plugin-team/server`。
 *
 * Angular / React / Vue 绑定见 `@aiao/rx-plugin-team-{angular,react,vue}` 的 `useTeamChannel`、`useTeamCommitSync`、`useTeamPull`
 * 与 `useTeamReviewInbox`。
 *
 * @packageDocumentation
 */
export {
  TeamChannel,
  parseTeamChange,
  parseTeamRevocation,
  teamChannelTopic,
  teamPresenceOf,
  teamScope,
  type TeamChannelOptions
} from './channel.js';
export {
  TeamCommitError,
  isTeamCommitPartition,
  isTeamCommitRef,
  teamCommitBatchLimit,
  teamCommitBodyLimit,
  teamCommitPageLimit,
  teamCommitReceiptRetentionMs,
  teamExtensionMetaLimit,
  teamExtensionOutputLimit,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamJsonObject,
  type TeamJsonValue,
  type TeamWithExtension
} from './commit-protocol.js';
export {
  TeamCommitSync,
  teamCommitLandingOf,
  type TeamCommitCheckout,
  type TeamCommitLanding,
  type TeamCommitLandingOptions,
  type TeamCommitMergedBranch,
  type TeamCommitPullOptions,
  type TeamCommitPullResult,
  type TeamCommitPushOptions,
  type TeamCommitPushResult,
  type TeamCommitSyncOptions,
  type TeamCommitSyncState,
  type TeamCommitSyncStatus,
  type TeamCommitTrackedBranch,
  type TeamCommitTransport,
  type TeamCommitWorkingTree
} from './commit-sync.js';
export {
  TeamCommitClient,
  type TeamCommitChange,
  type TeamCommitClientOptions,
  type TeamCommitDownloadRequest,
  type TeamCommitHead,
  type TeamCommitHistoryPage,
  type TeamCommitHistoryRequest,
  type TeamCommitMeta,
  type TeamCommitPage,
  type TeamCommitUploadRequest,
  type TeamCommitUploadResult,
  type TeamRecordsPage,
  type TeamRecordsRequest
} from './commits.js';
export { TeamCommandError, TeamMembersClient, type TeamErrorCode, type TeamInvitationIssued } from './members.js';
export {
  AiaoRxPluginTeam,
  aiaoRxPluginTeam,
  type AiaoRxPluginTeamOptions,
  type TeamPrOnlyOptions,
  type TeamWriteMode
} from './plugin.js';
export {
  isTeamPullId,
  teamApprovalStagesOf,
  teamCandidateRecordLimit,
  teamDefaultMergePolicy,
  teamMergeMethodOf,
  teamProtectionOf,
  teamSystemFields,
  type TeamApprovalStage,
  type TeamApproveMergeResult,
  type TeamAutoMerge,
  type TeamAutoMergeLapse,
  type TeamCandidate,
  type TeamCandidateSummary,
  type TeamCheckFinding,
  type TeamConflict,
  type TeamConflictLocation,
  type TeamExtensionBlocker,
  type TeamMergeBlocker,
  type TeamMergeBranchResult,
  type TeamMergeMethod,
  type TeamMergePolicy,
  type TeamMergeReceipt,
  type TeamProtection,
  type TeamPull,
  type TeamPullEntries,
  type TeamPullState,
  type TeamPullView,
  type TeamRecordKey,
  type TeamResolution,
  type TeamResolvedApprovalStage,
  type TeamReview,
  type TeamReviewResult,
  type TeamReviewVerdict,
  type TeamSchemaEntity,
  type TeamSchemaField,
  type TeamSchemaManifest,
  type TeamSquashMerge,
  type TeamStageProgress,
  type TeamSubmitResult,
  type TeamWorkbench
} from './pull-protocol.js';
export {
  TeamPullClient,
  TeamPullSession,
  teamSchemaOf,
  type TeamPullClientOptions,
  type TeamPullCommandOptions,
  type TeamPullEditRequest,
  type TeamPullRaiseRequest,
  type TeamPullSessionOptions,
  type TeamPullSessionState,
  type TeamPullSessionStatus
} from './pulls.js';
export {
  teamAuditKinds,
  teamAuditPageLimit,
  teamCandidateChangePageLimit,
  teamPullPageLimit,
  type TeamAuditKind,
  type TeamAuditPage,
  type TeamAuditQuery,
  type TeamAuditRecord,
  type TeamCandidateChange,
  type TeamCandidateChangePage,
  type TeamCandidateChangeQuery,
  type TeamPullListItem,
  type TeamPullPage,
  type TeamPullPageQuery
} from './read-protocol.js';
export {
  TeamReviewInbox,
  type TeamReviewInboxOptions,
  type TeamReviewInboxState,
  type TeamReviewInboxStatus
} from './review-inbox.js';
export {
  teamPermissions,
  type TeamChangeEvent,
  type TeamChannelState,
  type TeamChannelStatus,
  type TeamInvitation,
  type TeamInvitationPreview,
  type TeamInvitationState,
  type TeamMember,
  type TeamPermission,
  type TeamPresence,
  type TeamRevokeEvent,
  type TeamSession,
  type TeamViewContext
} from './types.js';
