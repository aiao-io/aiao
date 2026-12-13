-- ============================================
-- RxDB 只接身份与授权的最小安装集（US-238）
-- ============================================
-- 用途:
--   RxDB 实例里没有实体经 Supabase 同步（实体全部只存本地，共享数据由应用经自己的服务端命令改变）时，
--   Supabase 适配器只为身份核对（US-035）与授权快照（US-029）连上：连接时只调 rxdb_caller_grants()，
--   不做 RLS 自检、不订阅变更频道、不问分区。这样的项目只需要本文件，不需要 01～04 与 rxdb-change-grants.sql：
--   没有 rxdb_change、rxdb_branch、rxdb_mutations、caller buckets 与变更频道的策略。
-- 内容:
--   1. rxdb_caller_grants()：平台默认，与 04 逐字相同（anon 没有作用域，登录用户只在自己的 user:<auth.uid()>
--      上有 read + edit）。部署方按自己的成员表 CREATE OR REPLACE 覆盖（签名与返回列不变），覆盖放在本文件之后、
--      同一个事务里；写法见 website/docs/migration/supabase-member-permissions.md。
--   2. rxdb_caller_scopes(text)：写策略经它读同一份授权，`= ANY((SELECT public.rxdb_caller_scopes('edit'))::text[])`。
--      业务表的写策略不用它时也装上：它不读任何表，只读 rxdb_caller_grants()。
--   3. 执行权限：收回 PUBLIC 与 anon 的默认授权，再显式授给 anon、authenticated 与 service_role，与生产权限脚本同口径。
-- 以后改为经 Supabase 同步：按完整安装执行 01～04 与 rxdb-change-grants.sql。04 会把这两个函数重建成同一份平台默认，
--   覆盖过 rxdb_caller_grants() 的部署要把自己的覆盖放进同一个事务、生产权限脚本之前。
-- 加载: psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -f docker/sql/production/rxdb-identity-grants-only.sql
--       幂等，可重复执行。函数体与 04 的一致性由 rxdb-adapter-supabase 的 identity-grants-only.spec.ts 检查。
-- ============================================

-- 1. 调用者在各作用域上的成员权限
CREATE OR REPLACE FUNCTION public.rxdb_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
  WHERE auth.uid() IS NOT NULL
$$;

-- 2. 调用者带有某项权限的全部作用域键，按键排序
CREATE OR REPLACE FUNCTION public.rxdb_caller_scopes(p_permission text)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(pg_catalog.array_agg(caller.scope ORDER BY caller.scope), ARRAY[]::text[])
  FROM public.rxdb_caller_grants() AS caller
  WHERE p_permission = ANY(caller.permissions)
$$;

-- 3. 执行权限：PostgreSQL 建函数时默认授 EXECUTE 给 PUBLIC，Supabase 的默认权限还会授给 anon，两处都收回再显式授予。
-- anon 调 rxdb_caller_grants() 得到空结果；业务表 RLS 以调用者身份调 rxdb_caller_scopes
REVOKE ALL ON FUNCTION public.rxdb_caller_grants() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rxdb_caller_scopes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rxdb_caller_grants() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rxdb_caller_scopes(text) TO anon, authenticated, service_role;
