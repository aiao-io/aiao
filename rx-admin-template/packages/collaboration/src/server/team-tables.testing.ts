/**
 * 集成用例以迁移所有者直接读存储时的写法（ADMIN-US-290 阶段 C）：变更请求、预览、审核、版本与主干记录搬进了 `rx_team`，Admin 只留附表。
 * 这里的子查询与公开投影（迁移 `202612200290_team_storage.sql`）同一组列与写法，只是不按成员资格过滤：用例原来读 `admin_private.prs`
 * 等表的地方换成 `${teamTables.prs}`，列名不变。只给用例用，命令路径不读它们。
 */
export const teamTables = {
  /** 变更请求：平台的 PR × `pull_meta`（Admin 编号的修订号、当前预览与订阅者） */
  prs: `(SELECT p.team_id, p.app_id, p.pull_id AS id, substr(p.source_ref, 7) AS task_id, p.author_id, p.title,
      p.description, 'shared'::text AS target,
      CASE WHEN p.state = 'open' AND p.draft THEN 'draft' WHEN p.state = 'open' THEN 'review' ELSE p.state END AS status,
      m.revision, m.candidate_id, m.subscribers, p.seq, p.auto_merge_by, p.auto_merge_generation, p.auto_merge_source
    FROM rx_team.pulls p
    JOIN admin_private.pull_meta m ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.pull_id = p.pull_id)`,
  /** 合并预览：平台的候选 × `candidate_meta`（Admin 形状的选择、冲突、检查、变更与覆盖标注） */
  candidates: `(SELECT c.team_id, c.app_id, c.candidate_id AS id, c.pull_id AS pr_id, c.base, c.source, c.target,
      c.schema_version, c.policy_revision AS policy_version, m.resolutions, m.conflicts, m.checks, c.created_by AS actor_id,
      (extract(epoch FROM c.created_at) * 1000)::bigint AS at, m.changes, m.seq, m.overrides,
      nullif(c.approval_base, c.candidate_id) AS approval_base_id
    FROM rx_team.candidates c
    JOIN admin_private.candidate_meta m ON m.team_id = c.team_id AND m.app_id = c.app_id
      AND m.candidate_id = c.candidate_id)`,
  /** 审核记录：平台的审核 × `review_meta`（Admin 的标识、审核时的来源头、修订号与阶段） */
  reviews: `(SELECT r.team_id, r.app_id, m.id, r.pull_id AS pr_id, r.reviewer_id, m.source, r.candidate_id, m.stage_id,
      r.verdict AS decision, r.generation, m.revision, r.reason, (extract(epoch FROM r.created_at) * 1000)::bigint AS at,
      r.dismissed_reviewer_id, r.seq
    FROM rx_team.reviews r
    JOIN admin_private.review_meta m ON m.team_id = r.team_id AND m.app_id = r.app_id AND m.pull_id = r.pull_id
      AND m.seq = r.seq)`,
  /** 版本：平台的提交，主干上的另带候选引用与主干序号 */
  commits: `(SELECT c.team_id, c.app_id, c.commit_id AS id, c.parent_ids, c.first_parent, c.kind, c.author_id, c.message,
      c.created_at, c.content_fingerprint, c.seq, t.candidate_id, t.mainline_seq
    FROM rx_team.commits c
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id)`,
  /** 引用：平台的引用表（列与原来的 `admin_private.refs` 相同） */
  refs: 'rx_team.refs',
  /** 主干记录：平台的记录（Admin 的记录标识就是平台的 `entity_id`） */
  shared: `(SELECT team_id, app_id, entity_id AS record_id, entity, fields FROM rx_team.records)`
} as const;
