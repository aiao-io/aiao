'use client';

/**
 * rx-plugin-team-react - React 集成层
 *
 * 提供 `useTeamChannel` 与 `useTeamCommitSync`，把 `@aiao/rx-plugin-team` 的团队私有频道（加入状态、在线成员、变更通知与撤权事件）
 * 与提交交换（进行中的推送或拉取、上一次的结果与错误）接到 React 渲染。
 *
 * @packageDocumentation
 */

export { useTeamChannel, type TeamChannelResource, type TeamChannelSource } from './use-team-channel.js';
export { useTeamCommitSync, type TeamCommitSyncResource, type TeamCommitSyncSource } from './use-team-commit-sync.js';
