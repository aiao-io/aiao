BEGIN;
-- 只读投影结构上只读（ADMIN-US-279，D-36 第 7 项，契约 C14「授权与分区」）：
-- public 里的 admin_* 视图以属主身份读 admin_private 的表，其中大半按 PostgreSQL 的规则可以直接更新，原先挡住写入的只有各迁移里对视图的
-- REVOKE。一次误授权（整库 GRANT、给已有的库补装平台的系统表脚本、排障时的手工授权）之后，任何登录账号都能经 PostgREST 改成员、邀请、
-- 审核与通知。这里给协作包的每个 admin_* 视图挂一个 INSTEAD OF 行级触发器，插入、更新、删除一律以权限错误（42501）拒绝，不再依赖表权限。
--   1. admin_private.reject_projection_write()：只抛权限错误的触发器函数，原因写明投影只读，DETAIL 带上操作与视图名。
--   2. admin_private.own_projections()：协作包自己的 admin_* 视图的名单，新加一个视图就登记进来。装进已有业务的库时，宿主也可能有
--      admin_ 开头的视图，名字的样子不能说明是谁的（ADMIN-US-291）。
--   3. admin_private.guard_projection(regclass)：给一个视图挂上拒写触发器 reject_write（CREATE OR REPLACE TRIGGER，重复执行不变）。
--      之后新建 admin_* 视图的迁移要在同一个迁移里调用它：每次发布由流水线第 1 步按文件名全量重跑迁移（本地开发的准备脚本与全栈用例
--      起栈时同样全量重跑），下面的遍历只看得到执行到这里时已有的视图，文件名排在后面的迁移新建的视图要到下一次全量重跑才被补上；
--      先删后建的视图会丢掉触发器（CREATE OR REPLACE VIEW 不会）。
--      迁移核对（deploy/scripts/migration-check.mjs）发现哪个视图没有恰好一个拒写触发器时失败并指出视图名。
--   4. admin_private.unguarded_projections()：列出没有恰好一个生效的拒写触发器的视图，迁移核对与集成用例都读它。名单里的都核对；一个库只装
--      Admin 时，名单之外的 admin_* 视图也报出（漏了登记或来历不明），宿主模式不看它们。
--   5. 名单里已有的视图逐个挂上触发器。同前缀的三张表（admin_changes、admin_audit、admin_workspace_versions）不是视图，不挂：它们开着
--      行级安全且只有读策略，表权限放开之后写入照样被拦下。
--   6. 宿主模式：早先的本文件给 public 里全部 admin_* 视图都挂了触发器，宿主自己的视图从此不能写；把那些视图上的摘掉。挂触发器只要
--      TRIGGER 权限，摘掉要是视图的所有者：有一个摘不掉就一个都不动，报错列出每个视图与它的所有者要执行的语句。
-- 引擎以专用角色直接写 admin_private 的表，不经投影，不受影响；读取函数、投影的读取与私有频道的授权都不变。
-- 误授权之后的恢复办法是重跑产品迁移：各迁移对视图与产品表的 REVOKE 把表权限收回（部署手册）。
-- 全部语句幂等，可重复执行。

-- 1. 拒写触发器函数
CREATE OR REPLACE FUNCTION admin_private.reject_projection_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'admin projections are read-only'
    USING ERRCODE = '42501',
      DETAIL = pg_catalog.format('%s on %I.%I is rejected', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME),
      HINT = 'Change shared data through the collaboration command endpoint';
END $$;
REVOKE ALL ON FUNCTION admin_private.reject_projection_write() FROM PUBLIC, anon, authenticated;

-- 2. 协作包自己的投影，按名字排：恰好是全部迁移建出的 public.admin_* 视图（tests/host-objects-migrations.spec.ts 核对）
CREATE OR REPLACE FUNCTION admin_private.own_projections() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT ARRAY[
    'admin_audit_events', 'admin_candidates', 'admin_comments', 'admin_commits', 'admin_invitations', 'admin_members',
    'admin_notifications', 'admin_prs', 'admin_receipts', 'admin_reviews', 'admin_schemas', 'admin_task_comparisons',
    'admin_tasks', 'admin_threads', 'admin_workspaces'
  ]
$$;
REVOKE ALL ON FUNCTION admin_private.own_projections() FROM PUBLIC, anon, authenticated;

-- 3. 给一个投影挂上拒写触发器
CREATE OR REPLACE FUNCTION admin_private.guard_projection(p_view regclass) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.oid = p_view AND c.relkind = 'v' AND c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'admin\_%'
  ) THEN
    RAISE EXCEPTION '% is not a public admin_* view', p_view USING ERRCODE = '42809';
  END IF;
  EXECUTE pg_catalog.format(
    'CREATE OR REPLACE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON %s '
    'FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write()',
    p_view
  );
END $$;
REVOKE ALL ON FUNCTION admin_private.guard_projection(regclass) FROM PUBLIC, anon, authenticated;

-- 4. 核对：哪些 admin_* 视图没有恰好一个生效的拒写触发器（INSTEAD OF、按行、插入更新删除都拦，函数是上面那一个；tgtype 93 即
--    ROW 1 + INSERT 4 + DELETE 8 + UPDATE 16 + INSTEAD 64，被 DISABLE 的不算）。迁移核对与集成用例读它，返回空才算通过。
CREATE OR REPLACE FUNCTION admin_private.unguarded_projections() RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.relname::text FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
    AND (c.relname::text = ANY (admin_private.own_projections())
      OR (c.relname LIKE 'admin\_%' AND NOT admin_private.installed_in_host_mode()))
    AND (
      SELECT count(*) FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid = c.oid AND NOT t.tgisinternal AND t.tgenabled <> 'D' AND t.tgtype = 93
        AND t.tgfoid = 'admin_private.reject_projection_write()'::pg_catalog.regprocedure
    ) <> 1
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION admin_private.unguarded_projections() FROM PUBLIC, anon, authenticated;

-- 5. 名单里现有的视图
DO $$
DECLARE
  v_view regclass;
BEGIN
  FOR v_view IN
    SELECT c.oid::regclass FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
      AND c.relname::text = ANY (admin_private.own_projections())
    ORDER BY c.relname
  LOOP
    PERFORM admin_private.guard_projection(v_view);
  END LOOP;
END $$;

-- 6. 宿主模式：摘掉早先挂在宿主视图上的拒写触发器。只认调用上面那个函数的，宿主自己的触发器不动；public.rx_team_refs 不以 admin_ 开头，
--    202612200290_team_storage.sql 特意挂的那一个不在此列
DO $$
DECLARE
  v_owned text[];
  v_foreign text;
  v_statement text;
BEGIN
  SELECT pg_catalog.array_agg(g.statement ORDER BY g.view) FILTER (WHERE g.owned),
      pg_catalog.string_agg(pg_catalog.format('%s (owner %s): %s;', g.view, g.owner, g.statement), ' ' ORDER BY g.view)
        FILTER (WHERE NOT g.owned)
    INTO v_owned, v_foreign
  FROM (
    SELECT n.view, pg_catalog.format('DROP TRIGGER reject_write ON %s', n.view) AS statement,
      pg_catalog.pg_get_userbyid(c.relowner) AS owner, pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE') AS owned
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_trigger t ON t.tgrelid = c.oid
      CROSS JOIN LATERAL (SELECT pg_catalog.format('public.%I', c.relname) AS view) AS n
    WHERE admin_private.installed_in_host_mode()
      AND c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' AND c.relname LIKE 'admin\_%'
      AND c.relname::text <> ALL (admin_private.own_projections())
      AND t.tgname = 'reject_write' AND t.tgfoid = 'admin_private.reject_projection_write()'::pg_catalog.regprocedure
  ) AS g;
  IF v_foreign IS NOT NULL THEN
    RAISE EXCEPTION 'an earlier install put the reject_write trigger on views of the host application, and only their owners can drop it: %', v_foreign
      USING ERRCODE = '42501', HINT = 'Run each DROP TRIGGER statement as the owner of that view, then install again';
  END IF;
  FOREACH v_statement IN ARRAY coalesce(v_owned, ARRAY[]::text[]) LOOP
    EXECUTE v_statement;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
