BEGIN;
-- 接替留痕（ADMIN-US-257 步骤三，契约 C09 接替、C03 修订第 ④ 项）：
--   1. 合并预览表 admin_private.candidates 加一列覆盖标注 overrides（jsonb，非空，缺省空数组）：生成预览时按来源分支的原起点算出、
--      插入时写定（预览只追加，专用角色对它只有 SELECT、INSERT，表级授权覆盖新列）。存量预览没有标注，取空数组。
--   2. 只读投影 public.admin_candidates 在末尾追加这一列（CREATE OR REPLACE VIEW 只能在末尾加列，保留原有授权），可见范围仍只有 can_read；
--      只在投影还没有这一列时执行，202611170004 的投影语句同样改为只在投影不存在时创建。
--   3. 新表 admin_private.task_comparisons：每次接替一行，记接替分支、被接替分支、改指的变更请求、两个起点、覆盖了主干的更新的处数、
--      「与更新前相比」三类不一致的总数（counts）与明细（marks，每类至多 500 处）、操作者与时间。只追加：专用角色授 SELECT、INSERT，
--      开启行级安全并只建 admin_collaboration_service 策略（202611180001 的循环只覆盖它列出的表，重跑它时的授回写在那里）。
--   4. 只读投影 public.admin_task_comparisons：带 can_read 条件，写法同 admin_tasks；只给登录用户读。
-- 全部语句幂等，可重复执行。

-- 1. 合并预览的覆盖标注
ALTER TABLE admin_private.candidates ADD COLUMN IF NOT EXISTS overrides jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2. 投影末尾追加
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.admin_candidates'::regclass AND attname = 'overrides' AND NOT attisdropped) THEN
    CREATE OR REPLACE VIEW public.admin_candidates WITH (security_barrier = true) AS
      SELECT c.team_id, c.app_id, c.id, c.pr_id, c.base, c.source, c.target, c.schema_version, c.policy_version,
        c.resolutions, c.conflicts, c.checks, c.actor_id, c.at, c.changes, c.seq, c.overrides
      FROM admin_private.candidates c
      WHERE admin_private.can_read(c.team_id, c.app_id);
  END IF;
END $$;

-- 3. 接替比对表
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

-- 4. 只读投影
CREATE OR REPLACE VIEW public.admin_task_comparisons WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.task_id, c.from_id, c.pr_id, c.previous_base, c.base, c.overrides, c.counts, c.marks,
    c.actor_id, c.at, c.seq
  FROM admin_private.task_comparisons c
  WHERE admin_private.can_read(c.team_id, c.app_id);
REVOKE ALL ON public.admin_task_comparisons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_task_comparisons TO authenticated;

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
