-- ============================================
-- 团队库的授权快照来源（ADMIN-US-224）
-- ============================================
-- 平台的 Supabase 适配器在团队库连接与刷新授权时读 public.rxdb_caller_grants()（平台 US-029）：一个作用域一行，
-- 作用域键是团队库的库级作用域 team:<团队 ID>:app:<应用 ID>（平台 US-039，协作包的 teamAccessScope()），
-- 权限是成员表里的六项。团队库的本机写判定与三端实体列表的显隐都按它。
--
-- 与领域引擎的 authorize() 同口径（AC#7）：成员启用、带 read（即 can_read）、邮箱已验证才交出这一行，权限原样交出；
-- 引擎放行某项权限 ⇔ 这一行的权限里有它。以定义者身份读私有的成员表，只交出调用者自己的成员行。
--
-- 另交出调用者自己的个人分区 user:<用户 ID>（read 与 edit，ADMIN-US-285）：用户端的购物车直写在个人分区，平台的写策略按它判定。
-- 函数只有这一处定义，全量重跑到任何一个文件都交出个人分区。
-- 邮箱验证读 auth.users.email_confirmed_at：这一列由 GoTrue 维护，裸的 Postgres 镜像里没有。函数用 plpgsql，
-- 函数体在调用时才解析，没有 GoTrue 的库上也能执行本迁移。可重复执行。
BEGIN;
CREATE OR REPLACE FUNCTION public.rxdb_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  -- 邮箱未验证的账号什么都不交出（ADMIN-US-280、ADMIN-US-285 AC#10）
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'team:' || m.team_id || ':app:' || m.app_id AS scope, m.permissions
      FROM admin_private.memberships m
      WHERE m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      -- 调用者自己的个人分区（ADMIN-US-285）：用户端的购物车直写在这里，写策略经 rxdb_caller_scopes('edit') 读它
      SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION public.rxdb_caller_grants() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rxdb_caller_grants() TO authenticated;
COMMIT;
