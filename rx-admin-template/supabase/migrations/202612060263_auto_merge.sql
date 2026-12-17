BEGIN;
-- 通过后自动合并（ADMIN-US-263 交付阶段第 3 步，契约 C05 修订第 ⑤ 项）：状态记在变更请求行上。
--   1. admin_private.prs 加三列：开启者 auto_merge_by、开启时他的授权代次 auto_merge_generation、开启时的来源分支头 auto_merge_source。
--      三列同空同非空（检查约束）；没有开启时都为空。最后一个批准到位时服务端按这三列复核开启者仍持有合并权、授权代次未变、来源头未变，
--      才以开启者的身份合并；来源有新版本、撤回、关闭与合并时清空。
--   2. 授权不变：专用角色 admin_collaboration 对 prs 本来就有表级 SELECT、INSERT、UPDATE（202611180001_service_role.sql），新列随之可写；
--      anon、authenticated 仍只经只读投影读。
--   3. 只读投影 public.admin_prs 在末尾追加这三列（界面据此显示自动合并已开启与开启者，并提前看出开启者已失去合并权），已有列的名字、类型与
--      顺序不变，CREATE OR REPLACE VIEW 保留原有授权；可见范围仍只有 can_read。202611170004 的投影语句改为只在投影不存在时创建，按名称顺序
--      重跑全部迁移时不把这里追加的列删掉。
-- 全部语句幂等，可重复执行。

-- 1. 三列与同空约束
ALTER TABLE admin_private.prs ADD COLUMN IF NOT EXISTS auto_merge_by text;
ALTER TABLE admin_private.prs ADD COLUMN IF NOT EXISTS auto_merge_generation integer;
ALTER TABLE admin_private.prs ADD COLUMN IF NOT EXISTS auto_merge_source text;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'prs_auto_merge_complete' AND conrelid = 'admin_private.prs'::regclass
  ) THEN
    ALTER TABLE admin_private.prs ADD CONSTRAINT prs_auto_merge_complete CHECK (
      (auto_merge_by IS NULL) = (auto_merge_generation IS NULL) AND (auto_merge_by IS NULL) = (auto_merge_source IS NULL)
    );
  END IF;
END $$;

-- 3. 投影：末尾追加三列
CREATE OR REPLACE VIEW public.admin_prs WITH (security_barrier = true) AS
  SELECT p.team_id, p.app_id, p.id, p.task_id, p.author_id, p.title, p.description, p.target, p.status, p.revision,
    p.candidate_id, p.subscribers, p.seq, p.auto_merge_by, p.auto_merge_generation, p.auto_merge_source
  FROM admin_private.prs p
  WHERE admin_private.can_read(p.team_id, p.app_id);

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
