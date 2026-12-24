BEGIN;
-- 审计日志的服务端筛选（ADMIN-US-259 步骤二）：审计页按类别（客户端展开成动作名清单）与操作者筛选，筛选在服务端执行，分页不漏不重、
-- 每页读的行数有界；订阅与标记通知已读没有追责价值，自 ADMIN-US-259 步骤一起不再写审计，升级前写下的这两类存量行在读取函数与只读投影里
-- 都不出现。热表 public.admin_audit 的行级策略（admin_audit_read）这里没有改：这一版里登录成员直接读热表仍读得到热表里的这些存量行。
-- 那条策略原在 202611160001 里先删后建，每次部署都重跑：在这里改的话，倒序重跑全部迁移时会被改回；后来的 202612100259_audit_hot_read_policy.sql
-- 把它的创建语句移走并改成同样排除这两类存量行（ADMIN-US-259 技术笔记「步骤三的实现取舍」）。
--   1. 两张表（热表 public.admin_audit 与归档表 admin_private.audit_archive）各加四个索引：按动作 (team_id, app_id, action, seq)、
--      按操作者 (team_id, app_id, actor_id, seq)、按操作者加动作 (team_id, app_id, actor_id, action, seq)，以及不带筛选时沿用的
--      (team_id, app_id, seq)。按操作者与不带筛选的两个是部分索引 WHERE action NOT IN ('subscribe', 'read_notice')：存量的订阅与已读
--      不在索引里，逆序扫描读的行数只与页大小有关，与升级前写下了多少这两类无关。
--   2. 只读投影 public.admin_audit_events 两支各自排除这两种动作（列不变，CREATE OR REPLACE 保留授权，再收回、授予一遍）。
--   3. 审计分页的读取函数 public.admin_audit_page() 增加动作名数组 p_actions 与操作者 p_actor_id 两个带缺省值的参数。CREATE OR REPLACE
--      不能改参数表，先删六参数的旧签名再建新的：两个重载并存时 PostgREST 按参数名调用无法裁决（PGRST203）。旧前端按参数名只传前六个，
--      新参数有缺省值，照常解析到新签名。
--   4. 存量评论类事件的正文清除（ADMIN-US-259 步骤三，AC#9）：自步骤三起审计详情按命令的白名单收录，发起讨论、回复与编辑评论不再收
--      评论正文；升级前写下的这三种事件，两张表里详情的 details.body 一个键删去，其余不动。评论正文是作者可以删除的内容，删除之后
--      （server/discussion.ts 把 comment.body 置空）不应还留在全员可读的审计里。这是对存量审计内容唯一的一次改写，删去的正文不能恢复
--      （deploy/migrations.json 记为不可回滚）；评论本身仍在讨论表里，作者删除过的除外。之后审计仍只追加。
-- 投影与读取函数原在 202611180003_audit_archive.sql 定义，已移到这里：那里再建一遍的话，按名称顺序或倒序重跑全部迁移会建回旧签名与旧投影。
-- 全部语句幂等，可重复执行；按名称顺序与倒序重跑全部迁移，结果相同（第 4 步只改还带正文的行，重跑时一行不动）。建索引在同一事务里锁住
-- 两张表的写入，5 万条审计的规模上很快。

-- 1. 筛选索引：热表
CREATE INDEX IF NOT EXISTS admin_audit_action ON public.admin_audit (team_id, app_id, action, seq);
CREATE INDEX IF NOT EXISTS admin_audit_actor ON public.admin_audit (team_id, app_id, actor_id, seq)
  WHERE action NOT IN ('subscribe', 'read_notice');
CREATE INDEX IF NOT EXISTS admin_audit_actor_action ON public.admin_audit (team_id, app_id, actor_id, action, seq);
CREATE INDEX IF NOT EXISTS admin_audit_visible ON public.admin_audit (team_id, app_id, seq)
  WHERE action NOT IN ('subscribe', 'read_notice');
-- 归档表：同样四个
CREATE INDEX IF NOT EXISTS audit_archive_action ON admin_private.audit_archive (team_id, app_id, action, seq);
CREATE INDEX IF NOT EXISTS audit_archive_actor ON admin_private.audit_archive (team_id, app_id, actor_id, seq)
  WHERE action NOT IN ('subscribe', 'read_notice');
CREATE INDEX IF NOT EXISTS audit_archive_actor_action ON admin_private.audit_archive (team_id, app_id, actor_id, action, seq);
CREATE INDEX IF NOT EXISTS audit_archive_visible ON admin_private.audit_archive (team_id, app_id, seq)
  WHERE action NOT IN ('subscribe', 'read_notice');

-- 2. 只读投影：热表与归档表合在一起，两支各自排除订阅与已读，成员资格写在外面这一层；security_barrier 保证调用方的筛选不会先于
-- 这些条件求值。外面这一层不能省：直接由 UNION ALL 组成的视图，PostgreSQL 会把调用方的筛选放进两支、排在判定之前，security_barrier 不起作用，
-- 非成员用一个会报错的筛选（例如以反斜杠结尾的 LIKE）就能试出别人的审计内容。一个事件同一时刻只在其中一张表里（归档在同一条语句里删除再插入），按 seq 排序、按 seq 游标翻页与归档前完全相同。
CREATE OR REPLACE VIEW public.admin_audit_events WITH (security_barrier = true) AS
  SELECT e.team_id, e.app_id, e.id, e.actor_id, e.action, e.details, e.created_at, e.seq, e.pr_id, e.thread_id
  FROM (
    SELECT a.team_id, a.app_id, a.id, a.actor_id, a.action, a.details, a.created_at, a.seq, a.pr_id, a.thread_id
    FROM public.admin_audit a
    WHERE a.action NOT IN ('subscribe', 'read_notice')
    UNION ALL
    SELECT r.team_id, r.app_id, r.id, r.actor_id, r.action, r.details, r.created_at, r.seq, r.pr_id, r.thread_id
    FROM admin_private.audit_archive r
    WHERE r.action NOT IN ('subscribe', 'read_notice')
  ) e
  WHERE CASE WHEN ('team:' || e.team_id || ':app:' || e.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    THEN (SELECT admin_private.caller_verified()) ELSE false END;
-- 授权：Supabase 给 public 下新建的视图默认授予 anon / authenticated 全部权限，这里收回，只给登录用户读；协作专用角色不读审计
REVOKE ALL ON public.admin_audit_events FROM PUBLIC, anon, authenticated, admin_collaboration;
GRANT SELECT ON public.admin_audit_events TO authenticated;

-- 3. 审计分页的读取函数：投影是 security_barrier 视图，外层的排序与上限推不进 UNION ALL 的两支，所以两张表各自按 seq 倒序、带上限地取
-- （索引逆序扫描），再合并取前 p_limit 条。p_before 是游标事件的 seq（不含，为空时从最新的读起）。筛选两组，不同用：
--   - p_pr_id / p_thread_id：按写入时登记的归属筛选，各走自己的部分索引（两项都给时按 PR 的索引取、再按线程筛）；
--   - p_actions / p_actor_id：按动作名（1～32 个，不含空值）与操作者筛选。给了动作时对去重后的每个动作各自带上限地逆序取、再合并取前一页
--     （LATERAL），读的行数只与页大小和所选动作数有关；同时给了操作者时每个动作走按操作者加动作的索引，不先按动作取再筛操作者
--     （那样读的行数随该动作的总量增长）。只给操作者、或不带筛选时走排除订阅与已读的部分索引。
-- 任何分支都不返回订阅与标记通知已读。返回按 seq 倒序的 [{ id, seq, details }]；工作区不可读时返回 NULL（先判定成员资格，入参不合法也一样，
-- 与其余读取函数一致）；入参不合法时报 22023。
DROP FUNCTION IF EXISTS public.admin_audit_page(text, text, bigint, integer, text, text);
CREATE OR REPLACE FUNCTION public.admin_audit_page(
  p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text DEFAULT NULL, p_thread_id text DEFAULT NULL,
  p_actions text[] DEFAULT NULL, p_actor_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_before bigint := coalesce(p_before, 9223372036854775807);
  v_page jsonb;
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 101 THEN
    RAISE EXCEPTION 'admin_audit_page reads 1 to 101 events per page' USING ERRCODE = '22023';
  END IF;
  -- 动作名数组：一维、1～32 个、不含空值（多维数组 unnest 后同样逐个检查，不依赖求值顺序）
  IF p_actions IS NOT NULL AND (cardinality(p_actions) NOT BETWEEN 1 AND 32 OR array_ndims(p_actions) <> 1
      OR EXISTS (SELECT 1 FROM unnest(p_actions) AS x(action) WHERE x.action IS NULL)) THEN
    RAISE EXCEPTION 'admin_audit_page filters by 1 to 32 non-null actions' USING ERRCODE = '22023';
  END IF;
  IF (p_pr_id IS NOT NULL OR p_thread_id IS NOT NULL) AND (p_actions IS NOT NULL OR p_actor_id IS NOT NULL) THEN
    RAISE EXCEPTION 'admin_audit_page filters by change request or thread, or by actions and actor, not both'
      USING ERRCODE = '22023';
  END IF;
  IF p_pr_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.pr_id = p_pr_id AND a.seq < v_before
            AND (p_thread_id IS NULL OR a.thread_id = p_thread_id) AND a.action NOT IN ('subscribe', 'read_notice')
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.pr_id = p_pr_id AND r.seq < v_before
            AND (p_thread_id IS NULL OR r.thread_id = p_thread_id) AND r.action NOT IN ('subscribe', 'read_notice')
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_thread_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.thread_id = p_thread_id AND a.seq < v_before
            AND a.action NOT IN ('subscribe', 'read_notice')
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.thread_id = p_thread_id AND r.seq < v_before
            AND r.action NOT IN ('subscribe', 'read_notice')
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_actions IS NOT NULL AND p_actor_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details
      FROM (SELECT DISTINCT x.action FROM unnest(p_actions) AS x(action) WHERE x.action NOT IN ('subscribe', 'read_notice')) s
      CROSS JOIN LATERAL (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.actor_id = p_actor_id AND a.action = s.action
            AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.actor_id = p_actor_id AND r.action = s.action
            AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u
      ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_actions IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details
      FROM (SELECT DISTINCT x.action FROM unnest(p_actions) AS x(action) WHERE x.action NOT IN ('subscribe', 'read_notice')) s
      CROSS JOIN LATERAL (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.action = s.action AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.action = s.action AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u
      ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_actor_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.actor_id = p_actor_id
            AND a.action NOT IN ('subscribe', 'read_notice') AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.actor_id = p_actor_id
            AND r.action NOT IN ('subscribe', 'read_notice') AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.action NOT IN ('subscribe', 'read_notice')
            AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.action NOT IN ('subscribe', 'read_notice')
            AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  END IF;
  RETURN v_page;
END $$;
-- 授权与上一版相同：只给登录用户执行；匿名、PUBLIC 与协作专用角色都不能调用
REVOKE ALL ON FUNCTION public.admin_audit_page(text, text, bigint, integer, text, text, text[], text)
  FROM PUBLIC, anon, authenticated, admin_collaboration;
GRANT EXECUTE ON FUNCTION public.admin_audit_page(text, text, bigint, integer, text, text, text[], text) TO authenticated;

-- 4. 存量评论类事件的正文清除：details 列是整条审计事件，命令字段在它的 details 里。只删 body 一个键，只动还带它的行（重跑时一行不动），
-- 两张表各一条语句；每次部署都会重跑，也清掉步骤一、二上线之后到这一步之前写下的正文。不走索引：这三种动作在两张表里逐行判断键是否存在，
-- 5 万条审计的规模上很快
UPDATE public.admin_audit SET details = details #- '{details,body}'
  WHERE action IN ('thread', 'reply', 'edit_comment') AND (details -> 'details') ? 'body';
UPDATE admin_private.audit_archive SET details = details #- '{details,body}'
  WHERE action IN ('thread', 'reply', 'edit_comment') AND (details -> 'details') ? 'body';

-- PostgREST 重新加载结构缓存：旧签名撤下、新签名立即可调
NOTIFY pgrst, 'reload schema';
COMMIT;
