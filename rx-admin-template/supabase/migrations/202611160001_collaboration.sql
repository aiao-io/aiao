BEGIN;
CREATE SCHEMA IF NOT EXISTS admin_private;
REVOKE ALL ON SCHEMA admin_private FROM PUBLIC, anon, authenticated;
-- 是不是宿主模式装的（装进已有业务的库）。读 admin_private 模式的注释：协作包 src/server/install.ts 的 hostInstallMarker，宿主模式的安装在执行
-- 任何团队 SQL 之前写上。宿主模式的库里，public、rx_team 与 admin_private 都可能有宿主自己的对象，按名字的样子或整个模式去改、去核对的地方先问它
CREATE OR REPLACE FUNCTION admin_private.installed_in_host_mode()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT pg_catalog.obj_description(pg_catalog.to_regnamespace('admin_private')::oid, 'pg_namespace')
    IS NOT DISTINCT FROM 'aiao admin collaboration: installed in host mode'
$$;
REVOKE ALL ON FUNCTION admin_private.installed_in_host_mode() FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS admin_private.workspaces (
  team_id text NOT NULL, app_id text NOT NULL, state jsonb NOT NULL,
  PRIMARY KEY (team_id, app_id), CHECK (jsonb_typeof(state) = 'object')
);
-- 工作区属于一个平台团队（ADMIN-US-290 阶段 M，M15）：团队行由初始化经 rx_team.ensure_team() 先建；删团队的最后一个工作区时
-- 202611290001_team_grants.sql 的 team_cleanup() 删掉团队的邀请、成员与团队行。安装清单先装团队 SQL（rx_team.teams 已在），再装本文件。
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.workspaces'::regclass AND conname = 'workspaces_team_fk') THEN
    ALTER TABLE admin_private.workspaces
      ADD CONSTRAINT workspaces_team_fk FOREIGN KEY (team_id) REFERENCES rx_team.teams(team_id);
  END IF;
END $$;
-- 工作区是平台工作台的 Admin 一侧（ADMIN-US-290 阶段 C，构建计划 §3.2）：共享数据、提交、引用、PR、候选、审核与工作台的规则和 schema
-- 存在 rx_team（团队 SQL 06、07），工作区行只留 Admin 自己的列（名称、初始化归属、配额覆盖值）。初始化在同一个事务里先经平台建出
-- 工作台（rx_team.workbenches，主干 shared），再写工作区行；删工作区时 team_cleanup() 删掉这个分区的平台存储。
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.workspaces'::regclass AND conname = 'workspaces_workbench_fk') THEN
    ALTER TABLE admin_private.workspaces
      ADD CONSTRAINT workspaces_workbench_fk FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches(team_id, app_id);
  END IF;
END $$;
-- 宿主自己的团队（ADMIN-US-291）：宿主模式装的库里，没有工作区的团队。平台的命令与预览怎么做就怎么做：202612190290 的五个触发器与下面的
-- invitation_preview_admitted() 都先问它。一个库只装 Admin 时恒为 false
CREATE OR REPLACE FUNCTION admin_private.host_owned_team(p_team_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT admin_private.installed_in_host_mode()
    AND NOT EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = p_team_id)
$$;
REVOKE ALL ON FUNCTION admin_private.host_owned_team(text) FROM PUBLIC, anon, authenticated;
-- 成员表是兼容视图（ADMIN-US-290 阶段 M，D-42 第 3 项）：成员与邀请只经平台的 rx_team_* RPC 写进 rx_team.members，成员资格按团队
-- 算——团队成员是这个团队每个工作区的成员（部署里一个团队只有一个工作区，D-25 第 1 项）。列与原来的成员表相同，读成员行的判定、
-- 只读投影、授权函数与引擎照旧按它读，只读，不写。分支用量另在 admin_private.member_usage（202611170002）。
-- 定义在读取判定 can_read() 之前：那是语言为 SQL 的函数，建出时就要解析它读的成员表。
CREATE OR REPLACE VIEW admin_private.memberships WITH (security_barrier = true) AS
  SELECT w.team_id, w.app_id, m.user_id, m.email, m.permissions, m.generation, m.active, m.can_read, m.seq
  FROM rx_team.members m
  JOIN admin_private.workspaces w ON w.team_id = m.team_id;
-- 共享头自 ADMIN-US-290 阶段 C 起是平台的引用（rx_team.refs），这里不再建表。
CREATE TABLE IF NOT EXISTS public.admin_audit (
  team_id text NOT NULL, app_id text NOT NULL, id text NOT NULL, actor_id text NOT NULL,
  action text NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY(team_id, app_id, id), FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE TABLE IF NOT EXISTS public.admin_changes (
  team_id text NOT NULL, app_id text NOT NULL, merge_id text NOT NULL, record_id text NOT NULL,
  before_data jsonb, after_data jsonb,
  PRIMARY KEY(team_id, app_id, merge_id, record_id),
  FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE TABLE IF NOT EXISTS public.admin_workspace_versions (
  team_id text NOT NULL, app_id text NOT NULL, revision bigint NOT NULL,
  PRIMARY KEY(team_id, app_id), FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
-- 读取判定与授权函数 rx_caller_grants()、引擎的 authorize() 同口径（ADMIN-US-280）：成员启用、带 read、邮箱已验证。
-- 邮箱验证读 GoTrue 维护的 auth.users.email_confirmed_at，用 plpgsql：函数体在调用时才解析，没有认证服务的临时库也能执行本迁移。
-- 读取判定的加固版本是每一处的唯一定义：本文件与之后定义或改写读取判定的迁移（202611170004 的 can_manage、
-- admin_workspaces 的三处定义、202612080265 的审核收件箱）都直接写成加固后的版本，全量重跑到任何一个文件都不会换回只看成员行的版本；
-- 202612130280 在末尾核对这一点。
-- 宿主应用的准入（装进别的应用时的扩展点）：账号除了是成员，还要宿主应用放行才算数，例如账号没有停用、令牌属于本应用。默认全部放行；
-- 宿主以同一个所有者 CREATE OR REPLACE 换成自己的判断，读 auth.uid() 与 auth.jwt()。函数已经在时不改它，重跑安装不会换掉宿主的版本。
-- 读取判定（caller_verified()）、授权函数 rx_caller_grants() 的团队两段、平台的成员与邀请命令（202612190290 的事件触发器）、两个邀请预览
-- （202612020245）都经过它；
-- 个人分区不经过。命令服务以专用角色连库、没有 auth.uid()，准入由它的令牌校验负责（协作包 RuntimeOptions 的 verifier）。
-- 只经 admitted_by_host() 调用它，只有答 true 才放行：
-- - 答 false 或 NULL（例如宿主的账号表里没有这一行）不放行：读取函数写的是 IF NOT can_read(...)，判定得到 NULL 时不会停下。
-- - 抛错也不放行，错误只写进数据库日志。错误若交给读的人，报没报错就说出了「有没有问到宿主」，而问不问到取决于规划器怎么排扫描与联接，
--   也就取决于别人的数据；宿主自己读 rx_caller_grants() 的行级权限也会跟着报错。取消语句（含超时）照常报出。
DO $$
BEGIN
  IF pg_catalog.to_regprocedure('admin_private.host_admits_caller()') IS NULL THEN
    CREATE FUNCTION admin_private.host_admits_caller()
    RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS 'SELECT true';
    REVOKE ALL ON FUNCTION admin_private.host_admits_caller() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
-- 宿主删掉再建它时，新函数默认人人能执行：每次安装都收回。宿主另外授给登录账号的（自己的策略也调用它）不动
REVOKE ALL ON FUNCTION admin_private.host_admits_caller() FROM PUBLIC;
-- - 绕回来又问到自己（调用了 can_read()，或读了 public.admin_* 视图）也不放行。不管它的话，会一层层嵌套到栈用完，最里面那层算作不放行；宿主写成
--   「没有被拦下的都放行」时，它到上一层就成了放行，最后放不放行只看栈有多深。所以问宿主只经下面的 ask_host()，它执行期间带着一项设置，
--   admitted_by_host() 一进来就看到它，便是又问到了自己：以 assert_failure 抛出，由最外面那一层接住。宿主函数里的 EXCEPTION WHEN OTHERS
--   接不住这一种。仍可能放行的有两种：宿主（或它调用的函数）指名接住 assert_failure、plpgsql_error，或在别的语言里接住一切错误，这里就看不见；
--   经过的函数标成 IMMUTABLE，数据库会记住算过的答案。宿主自己的策略直接调用 host_admits_caller() 时不经过这里，绕没绕回来也就认不出。
-- 用函数自己的 SET，不用 set_config()：并行查询里不能改设置，函数自己的 SET 可以，也会带进并行进程。不能靠自己起名的设置（建这样的函数要超级
-- 用户），所以借用只有 VACUUM 才读的一项，VACUUM 不能在函数里执行，改了它没有别的作用。也不能在调用栈（PG_CONTEXT）里找文字：那里有调用方
-- 写得进去的内容（pg_graphql 的字段别名、绑定的参数），写进去就能让错误交到他手里。这项设置只有直接连库的会话自己改得了；那样的会话用
-- EXPLAIN ANALYZE 本来就看得出筛掉了几行，经接口来的请求改不了它。
CREATE OR REPLACE FUNCTION admin_private.ask_host()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' SET vacuum_multixact_freeze_table_age = 280012 AS $$
  SELECT admin_private.host_admits_caller()
$$;
REVOKE ALL ON FUNCTION admin_private.ask_host() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION admin_private.admitted_by_host()
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_admitted pg_catalog.bool;
BEGIN
  -- 与 ask_host() 的 SET 是同一个数
  IF pg_catalog.current_setting('vacuum_multixact_freeze_table_age') = '280012' THEN
    RAISE EXCEPTION 'it leads back to itself, read rx_team.members instead of the collaboration checks and views'
      USING ERRCODE = 'assert_failure';
  END IF;
  BEGIN
    v_admitted := admin_private.ask_host();
  EXCEPTION WHEN OTHERS OR assert_failure THEN
    RAISE LOG 'admin_private.host_admits_caller failed, the caller is not admitted: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN coalesce(v_admitted, false);
END
$$;
REVOKE ALL ON FUNCTION admin_private.admitted_by_host() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION admin_private.caller_verified()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- 宿主的 admin_private.host_admits_caller() 经 admitted_by_host() 调用。宿主靠正文里的这个名字认出是协作包的版本，不要删
  RETURN EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL)
    AND admin_private.admitted_by_host();
END
$$;
REVOKE ALL ON FUNCTION admin_private.caller_verified() FROM PUBLIC, anon;
-- 两个邀请预览（202612020245）共用的准入：受邀人还不是成员，只核对他的邮箱与宿主应用的放行；宿主自己的团队照平台的规则，不看准入。
-- 先核对调用者、再看团队：不放行的账号不论问的是哪个团队，做的事都一样多，用时看不出团队在不在、有没有工作区
CREATE OR REPLACE FUNCTION admin_private.invitation_preview_admitted(p_team_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT admin_private.caller_verified() OR admin_private.host_owned_team(p_team_id)
$$;
REVOKE ALL ON FUNCTION admin_private.invitation_preview_admitted(text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION admin_private.can_read(wanted_team text, wanted_app text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team
    AND m.app_id = wanted_app AND m.user_id = auth.uid()::text AND m.can_read)
    AND admin_private.caller_verified()
$$;
REVOKE ALL ON FUNCTION admin_private.can_read(text, text) FROM PUBLIC, anon;
-- 同一个判定的整表写法（ADMIN-US-280），只读投影与行级策略用它；can_read() 留给只判一个工作区的读取函数，逐行调用它就要逐行问宿主。
-- 两半都放在与行无关的子查询里，一条语句各算至多一次，调用方按索引排序与筛选不受影响：
--   工作区：('team:' || x.team_id || ':app:' || x.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
--   调用者：(SELECT admin_private.caller_verified())
-- caller_can_read() 交出调用者是成员的全部工作区，写成 team:<团队>:app:<应用>。它只看成员资格，不核对邮箱、不问宿主，不能单独用来放行。
-- 问宿主几次尽量不取决于调用方的筛选命中了什么：抛错已由 admitted_by_host() 挡住，宿主很慢时仍能从用时看出来。
-- 调用方的 text 比较会先于工作区这个条件求值，所以两半怎么连接，视图与策略不同：
-- - 视图写「工作区 AND 调用者」。与行无关的条件在视图里排在整个执行计划的最前面，每次读恰好问一次，与命中什么无关。不能写成下面的 CASE：
--   联接的视图里工作区在一张表上、筛选可能在另一张表上，另一侧筛空时整个扫描被跳过，问没问宿主又取决于筛选。
-- - 行级策略写「CASE WHEN 工作区 THEN 调用者 ELSE false END」。策略的条件总在逐行的过滤里，AND 的先后由规划器定；CASE 保证先看工作区，
--   别人的行到不了宿主。
-- 几个投影或产品表由一条语句联接起来时（PostgREST 的资源嵌入），先扫描哪一个由规划器定，其中一个筛空时另一个可能不再读：这时问宿主
-- 几次仍随数据变，写法管不到，所以宿主的函数要快。
-- 条件与 can_read() 相同，改一处要同时改另一处。团队与工作区的标识都不含冒号（建表时的条件检查），拼出的键不会混淆。
CREATE OR REPLACE FUNCTION admin_private.caller_can_read()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(pg_catalog.array_agg('team:' || m.team_id || ':app:' || m.app_id), ARRAY[]::text[])
  FROM admin_private.memberships m WHERE m.user_id = auth.uid()::text AND m.can_read
$$;
REVOKE ALL ON FUNCTION admin_private.caller_can_read() FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA admin_private TO authenticated;
-- 视图条件里直接调用它（admin_workspaces），调用者要有执行权；它只回答调用者自己的邮箱是否已验证、宿主是否放行
GRANT EXECUTE ON FUNCTION admin_private.caller_verified() TO authenticated;
GRANT EXECUTE ON FUNCTION admin_private.can_read(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION admin_private.caller_can_read() TO authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA admin_private FROM PUBLIC, anon, authenticated;
ALTER TABLE admin_private.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_workspace_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit, public.admin_changes, public.admin_workspace_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_audit, public.admin_changes, public.admin_workspace_versions TO authenticated;
-- 热表 admin_audit 的直读策略 admin_audit_read 自 ADMIN-US-259 起在 202612100259_audit_hot_read_policy.sql 里定义（成员资格之外排除订阅与标记通知已读）：
-- 这里再建一遍只判成员资格的旧写法，整套重跑每次都会先回到它、倒序重跑则停在它。干净的库在那条迁移之前，表开着行级安全而没有策略，登录成员读不到任何行。
DROP POLICY IF EXISTS admin_changes_read ON public.admin_changes;
CREATE POLICY admin_changes_read ON public.admin_changes FOR SELECT TO authenticated
  USING (CASE WHEN ('team:' || team_id || ':app:' || app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    THEN (SELECT admin_private.caller_verified()) ELSE false END);
DROP POLICY IF EXISTS admin_workspace_versions_read ON public.admin_workspace_versions;
CREATE POLICY admin_workspace_versions_read ON public.admin_workspace_versions FOR SELECT TO authenticated
  USING (CASE WHEN ('team:' || team_id || ':app:' || app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    THEN (SELECT admin_private.caller_verified()) ELSE false END);
COMMIT;
