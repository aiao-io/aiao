-- ============================================
-- 读策略与授权函数同口径（ADMIN-US-280）
-- ============================================
-- 授权函数 rx_caller_grants() 与引擎的 authorize() 都要求成员启用、带 read、邮箱已验证；读取一侧原来只看成员行，邮箱未验证的
-- 成员调用授权函数得到空，经 REST 却读得到主干记录。读取判定因此并进同一个口径，判定只有一个答案：
-- - admin_private.can_read()（主干记录、各只读投影与读取函数的判定）、can_manage()（邀请记录；阶段 E1 之前另有私有频道的
--   can_read_topic()，实时改用平台的团队频道之后删掉），
--   都追加 admin_private.caller_verified()；视图与行级策略用整表写法 caller_can_read() / caller_can_manage() 加 caller_verified()，每条语句只判一次；
-- - 直接读成员行来放行读取的 public.admin_workspaces 视图（三处定义）与审核收件箱 public.admin_review_inbox() 同样追加；
-- - public.admin_members 等经 can_read() 判定，随之收紧；邀请预览 admin_invitation_preview() 与授权函数本来就核对邮箱验证。
--
-- 迁移按文件逐个提交，每次发布都全量重跑：加固后的定义直接写在定义它们的旧迁移里（202611160001、202611170004、202611180002、
-- 202612070248、202612080265、202612090264），重跑到任何一个文件、或在任何一个文件之后中止，判定都是加固后的版本。
-- 本迁移只做核对：admin_private.unverified_read_paths() 列出读成员行却没有核对邮箱验证的函数与视图，迁移在有遗漏时失败，
-- 迁移核对也读它。新增直接读成员行来放行读取的函数或视图，要么经 can_read() / can_manage() 判定（视图与策略用整表写法），要么调用 caller_verified()。
-- caller_can_read() / caller_can_manage() 只看成员资格：用了它们而没有 caller_verified() 的函数、视图与行级策略同样列出。
-- 触发器函数不算读取路径：客户端调不到它们（只能由触发器调用），例如挂在平台成员表与邀请表上写审计与通知的触发器（ADMIN-US-290）。
-- 阶段 M 起成员与邀请在平台的 rx_team.members / rx_team.invitations，阶段 C 起共享数据、提交、引用、变更请求、预览、审核与工作台也在
-- rx_team（ADMIN-US-290，构建计划 §9）：Admin 建的、客户端（anon 或 authenticated）能执行或能读的函数与视图直接读 rx_team 的任何对象时
-- 同样要核对邮箱验证；经授权快照的 rx_caller_scopes() 判定也算（团队的两种作用域只交给邮箱已验证的调用者）。读 rx_team 的读取路径大多建在本文件
-- 之后（202612200290_team_storage.sql），那个文件末尾再跑一次同样的核对。
-- 平台自己的 public.rx_team_* 函数不在核对之内（由平台的参考 SQL 负责；202612020245 加上准入重写的 rx_team_invitation_preview() 列在名单里，
-- 但同样不核对，它自己核对邮箱，定义由安装集核对比对），只给专用角色或迁移所有者的（成员的兼容视图、遮掩邮箱、
-- 名下进行中的工作等内部函数）客户端调不到，同样不算。
-- 宿主模式（ADMIN-US-291）只核对协作包自己的对象，按 admin_private.own_read_paths() 与 own_projections() 两份名单认：宿主自己的函数、视图与
-- 策略怎么读平台的表由宿主负责，它们也可能放在 admin_private 里，模式不能说明是谁的。认的是名字、不看参数：宿主不要用协作包的函数名建重载。
-- 宿主换掉的 host_admits_caller() 是协作包建的，单独核对，也另给一条说明。它的规则与别的函数相反：读成员视图，或调用 can_read()、
-- caller_verified() 这些判定，它们又会回头问它，结果谁都不放行；直接读 rx_team.members 才对，它只答准不准入，不交出数据。
-- 可重复执行。
BEGIN;

-- 协作包自己的函数、admin_* 投影之外的视图，与客户端的行级策略，按名字排：恰好是宿主模式装的迁移（不含示例业务）建出的那些
-- （tests/host-objects-migrations.spec.ts 核对）。admin_collaboration_service 只对命令服务的专用角色生效，不是客户端的读取路径，不列。
-- 最后一项分成两段写：上一版的核对按函数正文里有没有成员视图的全名认读取路径，又不认得这个函数，写成一段会让装过这一版的库再也装不回上一版
CREATE OR REPLACE FUNCTION admin_private.own_read_paths()
RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT ARRAY[
    'function admin_private.add_member', 'function admin_private.admitted_by_host', 'function admin_private.archive_audit',
    'function admin_private.broadcast', 'function admin_private.caller_can_manage', 'function admin_private.caller_can_read',
    'function admin_private.caller_verified', 'function admin_private.can_manage', 'function admin_private.can_read',
    'function admin_private.guard_projection', 'function admin_private.host_admits_caller',
    'function admin_private.host_owned_team', 'function admin_private.installed_in_host_mode',
    'function admin_private.invitation_decline_usable', 'function admin_private.invitation_events',
    'function admin_private.invitation_order', 'function admin_private.invitation_preview_admitted',
    'function admin_private.mask_email', 'function admin_private.member_email',
    'function admin_private.member_events', 'function admin_private.member_leave_verified',
    'function admin_private.own_projections', 'function admin_private.own_read_paths', 'function admin_private.owned_work',
    'function admin_private.publish_team_event', 'function admin_private.reject_projection_write',
    'function admin_private.require_admitted', 'function admin_private.role_of',
    'function admin_private.task_state_on_insert', 'function admin_private.task_state_past_owner',
    'function admin_private.team_cleanup', 'function admin_private.team_managers', 'function admin_private.team_operation',
    'function admin_private.team_workspaces', 'function admin_private.unguarded_projections',
    'function admin_private.unverified_read_paths', 'function public.admin_audit_page',
    'function public.admin_branch_overview', 'function public.admin_commit_change_counts',
    'function public.admin_commit_changes', 'function public.admin_commit_history', 'function public.admin_commit_lineage',
    'function public.admin_commit_path_page', 'function public.admin_invitation_preview',
    'function public.admin_notice_page', 'function public.admin_pr_page', 'function public.admin_review_inbox',
    'function public.admin_shared_records', 'function public.admin_task_page', 'function public.rx_caller_grants',
    'function public.rx_team_invitation_preview',
    'policy public.admin_audit.admin_audit_read', 'policy public.admin_changes.admin_changes_read',
    'policy public.admin_workspace_versions.admin_workspace_versions_read', 'view admin_private.' || 'memberships'
  ]
$$;
REVOKE ALL ON FUNCTION admin_private.own_read_paths() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION admin_private.unverified_read_paths()
RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH definitions AS (
    SELECT 'function ' || n.nspname || '.' || p.proname AS name, pg_catalog.pg_get_functiondef(p.oid) AS body,
      pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
        OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS reachable
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'admin_private') AND p.prokind = 'f'
      AND p.prorettype <> 'pg_catalog.trigger'::pg_catalog.regtype
      AND p.proname NOT IN ('caller_verified', 'unverified_read_paths', 'own_read_paths')
    UNION ALL
    SELECT 'view ' || n.nspname || '.' || c.relname, pg_catalog.pg_get_viewdef(c.oid),
      pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') OR pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT')
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname IN ('public', 'admin_private')
    UNION ALL
    -- 行级策略只核对整表写法是否成对
    SELECT 'policy ' || p.schemaname || '.' || p.tablename || '.' || p.policyname, pg_catalog.concat_ws(' ', p.qual, p.with_check), false
    FROM pg_catalog.pg_policies p WHERE p.schemaname IN ('public', 'admin_private')
  )
  SELECT d.name FROM definitions d
  WHERE (NOT admin_private.installed_in_host_mode() OR d.name = ANY (admin_private.own_read_paths())
      OR d.name IN (SELECT 'view public.' || v FROM pg_catalog.unnest(admin_private.own_projections()) AS v))
    AND CASE WHEN d.name = 'function admin_private.host_admits_caller' THEN
      -- 准入函数：只看它问不问回头问它的那些，注释里提到的不算
      pg_catalog.regexp_replace(pg_catalog.regexp_replace(d.body, '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')
        ~ 'admin_private\.memberships\M|admin_private\.(caller_verified|can_read|can_manage|caller_can_read|caller_can_manage)\s*\(|\mrx_caller_(grants|scopes)\s*\('
    ELSE (
      -- 判定函数自己必须调用 caller_verified()
      d.name IN ('function admin_private.can_read', 'function admin_private.can_manage')
      AND d.body NOT LIKE '%caller_verified()%'
    ) OR (
      -- 整表写法必须成对：只看成员资格的一半不能单独放行
      d.name NOT IN ('function admin_private.caller_can_read', 'function admin_private.caller_can_manage')
      AND (d.body LIKE '%caller_can_read()%' OR d.body LIKE '%caller_can_manage()%')
      AND d.body NOT LIKE '%caller_verified()%'
    ) OR (
      -- 其余直接读成员行的函数与视图：经判定函数、调用 caller_verified() 或自己核对邮箱验证
      d.name NOT IN ('function admin_private.can_read', 'function admin_private.can_manage',
        'function admin_private.caller_can_read', 'function admin_private.caller_can_manage')
      AND d.body LIKE '%admin_private.memberships%'
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
    ) OR (
      -- 客户端调得到、直接读 rx_team 的 Admin 函数与视图（ADMIN-US-290 阶段 M 的成员表与邀请表，阶段 C 起的全部平台存储）：同样要核对
      -- 邮箱验证，或经授权快照判定
      d.reachable AND pg_catalog.left(d.name, 24) <> 'function public.rx_team_'
      AND d.body LIKE '%rx_team.%'
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
      AND d.body NOT LIKE '%rx_caller_scopes(%'
    ) END
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION admin_private.unverified_read_paths() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_admission constant text := 'function admin_private.host_admits_caller';
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path
    WHERE path <> v_admission INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = '函数经 admin_private.can_read() 判定，视图与策略经 admin_private.caller_can_read() 加 caller_verified()，或在条件里调用 admin_private.caller_verified()（ADMIN-US-280）';
  END IF;
  IF v_admission IN (SELECT admin_private.unverified_read_paths()) THEN
    RAISE EXCEPTION 'the admission function admin_private.host_admits_caller must not read admin_private.memberships or the membership checks built on it'
      USING ERRCODE = '55000', HINT = '准入函数要看成员就读 rx_team.members。不要调用 caller_verified()、can_read()、can_manage() 或 rx_caller_grants()：它们会回头问准入函数，结果谁都不放行（ADMIN-US-291）';
  END IF;
END $$;

COMMIT;
