/**
 * @fileoverview 阶段 E2 收尾（ADMIN-US-290 AC#15）删掉的上移视图与函数：迁移 `202612200290_team_storage.sql` 只 `DROP ... IF EXISTS` 它们，
 * 集成用例核对全量重跑与逐个重跑之后一个也不在。
 */

/** 删掉的 `public` 视图。 */
export const liftedViews = [
  'admin_shared',
  'admin_prs',
  'admin_candidates',
  'admin_reviews',
  'admin_commits',
  'shared_records'
] as const;

/** 删掉的 `public` 读取函数（函数名；带参数的签名见迁移里的 `DROP FUNCTION`）。 */
export const liftedFunctions = [
  'admin_shared_records',
  'admin_commit_lineage',
  'admin_commit_history',
  'admin_commit_changes',
  'admin_commit_change_counts',
  'admin_commit_exchange',
  'admin_commit_path_page',
  'admin_review_inbox',
  'admin_pr_page'
] as const;
