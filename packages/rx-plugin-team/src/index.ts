/**
 * `@aiao/rx-plugin-team`：团队成员、邀请与协作实时（US-239，epic-017 决策 2 的插件包）。
 *
 * - {@link TeamMembersClient}：成员与邀请命令（六项权限的授予与撤回、退出、邀请的创建 / 重发 / 撤销 / 预览 / 接受 / 拒绝）；
 * - {@link TeamChannel}：团队私有频道 `rx:team:<团队>` 的框架无关订阅接口（变更通知、撤权事件、在线成员）；
 * - {@link aiaoRxPluginTeam}：插件，收到撤权事件时重读授权快照；
 * - 参考 SQL 随包发布在 `sql/`，服务端用的部分在 `@aiao/rx-plugin-team/server`。
 *
 * Angular / React / Vue 绑定见 `@aiao/rx-plugin-team-{angular,react,vue}` 的 `useTeamChannel`。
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
