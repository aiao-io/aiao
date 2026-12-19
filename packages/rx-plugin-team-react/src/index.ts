'use client';

/**
 * rx-plugin-team-react - React 集成层
 *
 * 提供 `useTeamChannel`、`useTeamCommitSync`、`useTeamPull` 与 `useTeamReviewInbox`，把 `@aiao/rx-plugin-team` 的团队私有频道（加入状态、在线成员、变更通知与撤权事件）
 * 与提交交换（进行中的推送或拉取、上一次的结果与错误）、数据 PR 会话（调用者的入口、阻塞原因、合并回执与错误，US-322）、审核收件箱（能批准、尚未批准的 PR，US-342）接到 React 渲染。
 *
 * @packageDocumentation
 */

export { useTeamChannel, type TeamChannelResource, type TeamChannelSource } from './use-team-channel.js';
export { useTeamCommitSync, type TeamCommitSyncResource, type TeamCommitSyncSource } from './use-team-commit-sync.js';
export { useTeamPull, type TeamPullResource, type TeamPullSource } from './use-team-pull.js';
export {
  useTeamReviewInbox,
  type TeamReviewInboxResource,
  type TeamReviewInboxSource
} from './use-team-review-inbox.js';
