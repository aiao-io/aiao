-- ============================================
-- 通知的类别与详情（ADMIN-US-245）
-- ============================================
-- 原与邀请状态约束、邀请预览同在 202612020245_invitation_preview_decline.sql；那一份改由 @aiao/supabase-sql 的邀请模板生成
-- （US-915）之后，Admin 独有的通知部分拆到紧随其后的本文件，语句不变：
--   通知表放开变更请求列的非空、加类别列 kind 与详情列 details（ADMIN-US-233 的通知扩展里 ADMIN-US-245 要用的那一部分）：
--   邀请被拒绝的通知没有变更请求，只在详情里带邀请标识。已有的通知行取默认类别 change-request 与空详情；
--   变更请求类的通知仍必须带变更请求，由条件检查约束保证。
-- 全部语句幂等，可重复执行。
BEGIN;

-- 通知：变更请求列可空，类别与详情两列；类别不加枚举约束，由产生它的故事登记（协作包 model.ts 的 noticeKinds）
ALTER TABLE admin_private.notifications ALTER COLUMN pr_id DROP NOT NULL;
ALTER TABLE admin_private.notifications ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'change-request';
ALTER TABLE admin_private.notifications ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;
-- 变更请求类的通知必须带变更请求（原来由非空约束保证，放开之后由这条条件检查接替；其余类别不受影响）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.notifications'::regclass AND conname = 'notifications_change_request_check') THEN
    ALTER TABLE admin_private.notifications
      ADD CONSTRAINT notifications_change_request_check CHECK (kind <> 'change-request' OR pr_id IS NOT NULL);
  END IF;
END $$;
-- 投影带出新列（只追加在末尾，已有列的名字、类型与顺序不变）
CREATE OR REPLACE VIEW public.admin_notifications WITH (security_barrier = true) AS
  SELECT n.team_id, n.app_id, n.id, n.user_id, n.pr_id, n.thread_id, n.candidate_id, n.read, n.at, n.seq,
    n.kind, n.details
  FROM admin_private.notifications n
  WHERE n.user_id = auth.uid()::text
    AND CASE WHEN ('team:' || n.team_id || ':app:' || n.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
      THEN (SELECT admin_private.caller_verified()) ELSE false END;

-- PostgREST 重新加载结构缓存，通知投影的新列立即可用
NOTIFY pgrst, 'reload schema';
COMMIT;
