-- ============================================
-- 读策略与授权函数同口径（ADMIN-US-280）
-- ============================================
-- 授权函数 rx_caller_grants() 与引擎的 authorize() 都要求成员启用、带 read、邮箱已验证；读取一侧原来只看成员行，邮箱未验证的
-- 成员调用授权函数得到空，经 REST 却读得到主干记录。读取判定因此并进同一个口径，判定只有一个答案：
-- - admin_private.can_read()（主干记录、各只读投影与读取函数的判定）、can_manage()（邀请记录）、can_read_topic()（私有频道），
--   都追加 admin_private.caller_verified()；
-- - 直接读成员行来放行读取的 public.admin_workspaces 视图（三处定义）与审核收件箱 public.admin_review_inbox() 同样追加；
-- - public.admin_members 等经 can_read() 判定，随之收紧；邀请预览 admin_invitation_preview() 与授权函数本来就核对邮箱验证。
--
-- 迁移按文件逐个提交，每次发布都全量重跑：加固后的定义直接写在定义它们的旧迁移里（202611160001、202611170004、202611180002、
-- 202612070248、202612080265、202612090264），重跑到任何一个文件、或在任何一个文件之后中止，判定都是加固后的版本。
-- 本迁移只做核对：admin_private.unverified_read_paths() 列出读成员行却没有核对邮箱验证的函数与视图，迁移在有遗漏时失败，
-- 迁移核对也读它。新增直接读成员行来放行读取的函数或视图，要么经 can_read() / can_manage() 判定，要么调用 caller_verified()。
-- 触发器函数不算读取路径：客户端调不到它们（只能由触发器调用），例如成员表镜像到 rx_team.members 的触发器（ADMIN-US-290 阶段 A）。
-- 可重复执行。
BEGIN;

CREATE OR REPLACE FUNCTION admin_private.unverified_read_paths()
RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH definitions AS (
    SELECT 'function ' || n.nspname || '.' || p.proname AS name, pg_catalog.pg_get_functiondef(p.oid) AS body
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'admin_private') AND p.prokind = 'f'
      AND p.prorettype <> 'pg_catalog.trigger'::pg_catalog.regtype
      AND p.proname NOT IN ('caller_verified', 'unverified_read_paths')
    UNION ALL
    SELECT 'view ' || n.nspname || '.' || c.relname, pg_catalog.pg_get_viewdef(c.oid)
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname IN ('public', 'admin_private')
  )
  SELECT d.name FROM definitions d
  WHERE (
      -- 三个判定函数自己必须调用 caller_verified()
      d.name IN ('function admin_private.can_read', 'function admin_private.can_manage', 'function admin_private.can_read_topic')
      AND d.body NOT LIKE '%caller_verified()%'
    ) OR (
      -- 其余直接读成员行的函数与视图：经判定函数、调用 caller_verified() 或自己核对邮箱验证
      d.name NOT IN ('function admin_private.can_read', 'function admin_private.can_manage', 'function admin_private.can_read_topic')
      AND d.body LIKE '%admin_private.memberships%'
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
    )
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION admin_private.unverified_read_paths() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = '经 admin_private.can_read() 判定，或在条件里调用 admin_private.caller_verified()（ADMIN-US-280）';
  END IF;
END $$;

COMMIT;
