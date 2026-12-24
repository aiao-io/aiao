BEGIN;
-- 接替留痕（ADMIN-US-257 步骤三，契约 C09 接替、C03 修订第 ④ 项）：
--   1. 合并预览的覆盖标注 overrides（jsonb 数组）：生成预览时按来源分支的原起点算出、写定。自 ADMIN-US-290 阶段 C 起预览在平台的
--      rx_team.candidates，标注是它的 Admin 一侧 admin_private.candidate_meta 的一列，只读投影 public.admin_candidates 带出它，
--      都在 202612200290_team_storage.sql 里定义。
--   2. 新表 admin_private.task_comparisons：每次接替一行，记接替分支、被接替分支、改指的变更请求、两个起点、覆盖了主干的更新的处数、
--      「与更新前相比」三类不一致的总数（counts）与明细（marks，每类至多 500 处）、操作者与时间。只追加：专用角色授 SELECT、INSERT，
--      开启行级安全并只建 admin_collaboration_service 策略（202611180001 的循环只覆盖它列出的表，重跑它时的授回写在那里）。
--   3. 只读投影 public.admin_task_comparisons：带读取判定，写法同 admin_tasks；只给登录用户读。
-- 全部语句幂等，可重复执行。

-- 2. 接替比对表
CREATE TABLE IF NOT EXISTS admin_private.task_comparisons (
  team_id text NOT NULL,
  app_id text NOT NULL,
  task_id text NOT NULL,
  from_id text NOT NULL,
  pr_id text,
  previous_base text NOT NULL,
  base text NOT NULL,
  overrides integer NOT NULL CHECK (overrides >= 0),
  counts jsonb NOT NULL,
  marks jsonb NOT NULL,
  actor_id text NOT NULL,
  at bigint NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, task_id),
  FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE INDEX IF NOT EXISTS task_comparisons_pr ON admin_private.task_comparisons (team_id, app_id, pr_id)
  WHERE pr_id IS NOT NULL;
ALTER TABLE admin_private.task_comparisons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin_private.task_comparisons FROM PUBLIC, anon, authenticated, admin_collaboration;
GRANT SELECT, INSERT ON admin_private.task_comparisons TO admin_collaboration;
DROP POLICY IF EXISTS admin_collaboration_service ON admin_private.task_comparisons;
CREATE POLICY admin_collaboration_service ON admin_private.task_comparisons TO admin_collaboration
  USING (true) WITH CHECK (true);

-- 3. 只读投影
CREATE OR REPLACE VIEW public.admin_task_comparisons WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.task_id, c.from_id, c.pr_id, c.previous_base, c.base, c.overrides, c.counts, c.marks,
    c.actor_id, c.at, c.seq
  FROM admin_private.task_comparisons c
  WHERE CASE WHEN ('team:' || c.team_id || ':app:' || c.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    THEN (SELECT admin_private.caller_verified()) ELSE false END;
REVOKE ALL ON public.admin_task_comparisons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_task_comparisons TO authenticated;

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
