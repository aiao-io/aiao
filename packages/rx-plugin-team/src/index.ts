/**
 * `@aiao/rx-plugin-team`：团队成员、邀请与协作实时（US-239，epic-017 决策 2 的插件包）。
 *
 * - {@link TeamMembersClient}：成员与邀请命令（六项权限的授予与撤回、退出、邀请的创建 / 重发 / 撤销 / 预览 / 接受 / 拒绝）；
 * - {@link TeamChannel}：团队私有频道 `rx:team:<团队>` 的框架无关订阅接口（变更通知、撤权事件、在线成员）；
 * - {@link TeamCommitClient} / {@link TeamCommitSync}：提交图的远端交换（US-321）——上传经命令入口按预期头比较交换，
 *   下载经只读函数按页、父先于子，与工作树的 `exportCommits()` / `importCommits()` 直接对接；
 * - {@link aiaoRxPluginTeam}：插件，收到撤权事件时重读授权快照，`commitSync()` 把本库的工作树接到服务端的提交图；
 * - 参考 SQL 随包发布在 `sql/`，服务端用的部分（领域引擎与命令入口）在 `@aiao/rx-plugin-team/server`。
 *
 * Angular / React / Vue 绑定见 `@aiao/rx-plugin-team-{angular,react,vue}` 的 `useTeamChannel` 与 `useTeamCommitSync`。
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
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamCommitReceipt
} from './commit-protocol.js';
export {
  TeamCommitSync,
  type TeamCommitPullOptions,
  type TeamCommitPullResult,
  type TeamCommitPushOptions,
  type TeamCommitPushResult,
  type TeamCommitSyncOptions,
  type TeamCommitSyncState,
  type TeamCommitSyncStatus,
  type TeamCommitTransport,
  type TeamCommitWorkingTree
} from './commit-sync.js';
export {
  TeamCommitClient,
  type TeamCommitClientOptions,
  type TeamCommitDownloadRequest,
  type TeamCommitHead,
  type TeamCommitPage,
  type TeamCommitUploadRequest,
  type TeamCommitUploadResult
} from './commits.js';
export { TeamCommandError, TeamMembersClient, type TeamErrorCode, type TeamInvitationIssued } from './members.js';
export { AiaoRxPluginTeam, aiaoRxPluginTeam, type AiaoRxPluginTeamOptions } from './plugin.js';
export {
  teamPermissions,
  type TeamChangeEvent,
  type TeamChannelState,
  type TeamChannelStatus,
  type TeamInvitationPreview,
  type TeamMember,
  type TeamPermission,
  type TeamPresence,
  type TeamRevokeEvent,
  type TeamSession,
  type TeamViewContext
} from './types.js';
