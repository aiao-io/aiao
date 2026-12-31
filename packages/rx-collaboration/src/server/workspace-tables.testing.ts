/**
 * 一个团队在 Admin 里的全部行所在的表，按外键从叶到根排：清理测试或演练建的团队时，照这个次序按 `team_id` 逐表删除。
 *
 * 归档表也指向治理行，要先于它删除；讨论与通知指向平台的变更请求，要在删工作区之前删掉。共享数据、提交、引用、变更请求、候选、审核与工作台在
 * 平台的 `rx_team`（ADMIN-US-290 阶段 C），Admin 在平台上缺的列在附表里：删工作区行时 `team_cleanup()` 一并删掉这个分区的附表与平台存储，
 * 最后一个工作区删掉时再删成员、邀请与团队行。
 */
export const workspaceTables: readonly string[] = Object.freeze([
  'public.admin_changes',
  'public.admin_audit',
  'admin_private.audit_archive',
  'public.admin_workspace_versions',
  'admin_private.comments',
  'admin_private.notifications',
  'admin_private.threads',
  // 接替比对（ADMIN-US-257，202612070257）指向治理行
  'admin_private.task_comparisons',
  'admin_private.tasks',
  'admin_private.operations',
  // 成员的分支用量（ADMIN-US-290 阶段 M）
  'admin_private.member_usage',
  'admin_private.workspaces'
]);
