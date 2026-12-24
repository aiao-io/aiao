-- ============================================
-- 团队的作用域、平台成员与邀请命令的执行权与工作区删除时的团队清理（ADMIN-US-290 阶段 A、阶段 M，D-42 第 3 项）
-- ============================================
-- 安装清单在平台的日志同步 SQL 之后、产品迁移之前装平台的团队 SQL 01～07（协作包 src/server/install.ts），不装平台默认的
-- 授权函数 08：rx_caller_grants() 由 Admin 独占，在 rx_team.members 上同时给出两种作用域键——
--   - team:<团队>：平台的读取函数（rx_team_refs、rx_team_commit_page()、rx_team_members()、rx_team_invitations()）与团队私有频道认它；
--   - team:<团队>:app:<应用>：订单、购物车与日志同步分区认它（D-25 第 1 项保留工作区维度）。
--
-- 一、成员与邀请只经平台的成员与邀请命令写（阶段 M）。团队 SQL 03、04 的六个命令 rx_team_invite、rx_team_invitation_revoke、
--   rx_team_invitation_accept、rx_team_invitation_decline、rx_team_set_permissions、rx_team_leave 由客户端直接调用（经 PostgREST），
--   这里再写一遍它们的执行权：登录账号能执行，访客与 PUBLIC 不能（与 03、04 相同；平台改了某个命令的参数名或类型时，这里按旧签名找
--   不到函数，迁移失败、整个文件回滚，Admin 跟着平台改）。Admin 的规则在 RPC 自己的事务里成立：
--   - 成员规则写在团队行上（初始化时经 rx_team.set_member_rules()，协作包 repository.ts）：最后一名管理员要持有六项权限，邀请只能授予
--     五个角色预设；
--   - 平台没有的三条与审计、通知、修订号、广播由 202612190290_team_member_events.sql 挂在 rx_team.members / rx_team.invitations 上的
--     触发器承担。
--   安装期间没有绕过这些守卫的窗口：首次安装时团队 SQL 03、04 先于产品迁移开放命令，但还没有团队（团队只由初始化建出，初始化在全部
--   迁移之后），每个命令都要调用者是团队成员；重跑团队 SQL 不删 Admin 的触发器（03 是 CREATE TABLE IF NOT EXISTS，04 只删它自己的
--   触发器）；产品迁移失败时之前的触发器随回滚留下。客户端能执行的 rx_team_* 函数恰好是允许名单（install.ts 的 teamClientGuardSql
--   在每个团队 SQL 文件的事务里核对，安装集核对也报）。
--
-- 二、工作区删除时清理团队（M15）：工作区对团队行有外键（202611160001 的 workspaces_team_fk），团队行由初始化经 rx_team.ensure_team()
--   先建。删掉一个团队的最后一个工作区时，team_cleanup() 先锁团队行（与成员命令同一把锁），再删这个团队的邀请、成员与团队行：成员
--   的 team:<团队> 作用域随之消失，不会留下读得到成员邮箱的团队。
--   ADMIN-US-290 阶段 C 起工作区对平台的工作台也有外键（workspaces_workbench_fk），这个分区的共享数据、提交、引用、PR、候选、审核与
--   工作台都在 rx_team：删掉任何一个工作区时 team_cleanup() 先删它在 Admin 附表里的行（202612200290_team_storage.sql），再删这个分区的
--   平台存储（子表在前）。删工作区的一方（夹具、用例与演练；部署不删工作区，D-25）先删工作区自己的 Admin 行（分支、讨论、通知、审计等，
--   它们对工作区有外键），再删工作区行。
--
-- 三、团队 × 应用的作用域与读取判定 can_read() / can_manage() 按工作区读成员的兼容视图 admin_private.memberships
--   （202611160001：团队成员 × 团队的工作区），授权函数的 team:<团队> 读 rx_team.members。
--
-- 协作专用角色 admin_collaboration 是 NOINHERIT（202611180001）：加入平台命令入口的角色 rx_team_commands（团队 SQL 06 建）时要
-- 显式 WITH INHERIT TRUE（PostgreSQL 16 起按成员资格记继承），阶段 C 起命令入口以它写 rx_team 的表。继承连带 rx_team_commands 的全部
-- 执行权，含团队 SQL 06 授予的事件函数 rx_team_broadcast() 与 rx_team.commit_event()，阶段 A 接受、不收回：继承来的权限不能逐个
-- 函数收回，要收回只能改平台角色的授权（每次重跑 06 又授回去）；阶段 C 起平台的上传在自己的事务里调 commit_event()；专用角色本来
-- 就经 admin_private.broadcast() 与 rx_team.pull_event() 发同一类通知（ADMIN-US-290 技术笔记「平台第二批的授权」）。
--
-- 授权快照只在本文件里定义（ADMIN-US-290 阶段 C）：原先由 @aiao/supabase-sql 的授权模板生成、紧排在本文件之前的那一份
-- （202611290001_rx_caller_grants.sql，只给团队 × 应用的作用域）删掉，全量重跑时授权函数不再有少了 team:<团队> 的空窗。
-- 可重复执行。
BEGIN;

GRANT rx_team_commands TO admin_collaboration WITH INHERIT TRUE;

-- 阶段 M 开放的平台成员与邀请命令（见文件开头第一节）
REVOKE EXECUTE ON FUNCTION public.rx_team_invite(text, text, text, text[], bigint, integer),
  public.rx_team_invitation_revoke(text, text, integer),
  public.rx_team_invitation_accept(text, text, text),
  public.rx_team_invitation_decline(text, text, text),
  public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_team_invite(text, text, text, text[], bigint, integer),
  public.rx_team_invitation_revoke(text, text, integer),
  public.rx_team_invitation_accept(text, text, text),
  public.rx_team_invitation_decline(text, text, text),
  public.rx_team_set_permissions(text, text, text[], integer),
  public.rx_team_leave(text) TO authenticated;

-- 工作区删除时清理团队（见文件开头第二节）：只管删除。先删这个分区在 Admin 附表里的行与平台存储（子表在前）；还有别的工作区，或者
-- 同一条语句删掉的别的工作区还没清完时到此为止；最后一个清完时再锁团队行，删邀请、成员与团队行。
CREATE OR REPLACE FUNCTION admin_private.team_cleanup()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM admin_private.review_meta x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM admin_private.candidate_meta x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM admin_private.pull_meta x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM admin_private.schema_meta x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.records x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.trunk_commits x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.reviews x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.candidates x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.pulls x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.audit x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.pull_operations x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.schema_versions x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.workbenches x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.refs x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.commit_operations x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.commit_changes x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  DELETE FROM rx_team.commits x WHERE x.team_id = OLD.team_id AND x.app_id = OLD.app_id;
  -- 一条语句删掉团队的几个工作区时，行触发器在它们都删掉之后才逐个执行：别的分区还有提交，就留给那一个工作区的触发器删团队
  IF EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = OLD.team_id)
    OR EXISTS (SELECT 1 FROM rx_team.commits c WHERE c.team_id = OLD.team_id) THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = OLD.team_id FOR UPDATE;
  DELETE FROM rx_team.invitations i WHERE i.team_id = OLD.team_id;
  DELETE FROM rx_team.members m WHERE m.team_id = OLD.team_id;
  DELETE FROM rx_team.teams t WHERE t.team_id = OLD.team_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION admin_private.team_cleanup() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS workspaces_team_cleanup ON admin_private.workspaces;
CREATE TRIGGER workspaces_team_cleanup
  AFTER DELETE ON admin_private.workspaces
  FOR EACH ROW EXECUTE FUNCTION admin_private.team_cleanup();

-- Admin 独占的授权快照：团队的作用域读 rx_team.members，团队 × 应用的作用域读成员的兼容视图，两段都要邮箱已验证、宿主应用放行
-- （admin_private.admitted_by_host()，202611160001）。个人分区与访客的执行权按安装方式分（decisions.md D-58）：
-- - 一个库只装 Admin：邮箱未验证的账号什么都得不到，访客不能执行。用户端的购物车靠它拦住没有验证邮箱的写入（ADMIN-US-285）。
-- - 宿主模式（装进已有业务的库）：照平台默认，登录就有自己的个人分区；访客能执行、得到空。宿主自己的同步与行级权限也读这个函数，
--   rx_caller_scopes() 是调用者权限，收回访客的执行权会让访客的查询报错。
-- 安装方式读 admin_private 模式的注释：协作包 src/server/install.ts 的 hostInstallMarker，宿主模式的安装在执行任何团队 SQL 之前写上。
CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE
  v_admitted boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    -- 宿主的 admin_private.host_admits_caller() 经 admitted_by_host() 调用。宿主靠正文里的这个名字认出是协作包的版本，不要删
    v_admitted := admin_private.admitted_by_host();
  ELSIF pg_catalog.obj_description(pg_catalog.to_regnamespace('admin_private')::oid, 'pg_namespace')
    IS DISTINCT FROM 'aiao admin collaboration: installed in host mode' THEN
    -- 一个库只装 Admin：邮箱未验证的账号连个人分区也不交出
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'team:' || t.team_id AS scope, t.permissions
      FROM rx_team.members t
      WHERE v_admitted AND t.user_id = auth.uid()::text AND t.can_read
      UNION ALL
      SELECT 'team:' || m.team_id || ':app:' || m.app_id, m.permissions
      FROM admin_private.memberships m
      WHERE v_admitted AND m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      -- 调用者自己的个人分区
      SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO authenticated;
-- 宿主模式：访客的执行权照平台默认（见上面的说明）
DO $$
BEGIN
  IF pg_catalog.obj_description(pg_catalog.to_regnamespace('admin_private')::oid, 'pg_namespace')
    = 'aiao admin collaboration: installed in host mode' THEN
    GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO anon;
  END IF;
END $$;

COMMIT;
