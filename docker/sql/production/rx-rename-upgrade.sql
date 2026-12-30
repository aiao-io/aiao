-- ============================================
-- AiaoRX 服务端改名升级：rxdb_* → rx_*（0.0.30）
-- ============================================
-- 用途:
--   0.0.30 把参考 SQL 的表、序列、索引、约束、触发器、策略、函数、事务级 GUC 与 Realtime 频道从 rxdb 改成了 rx
--   （对照表见 website/docs/migration/persisted-identifiers.md）。已部署 0.0.29 及更早的参考 SQL、或改名之前的 main 版参考 SQL
--   的库，用本脚本把旧名对象原地改名。ALTER … RENAME 保留 OID：数据、序列当前值、ACL、属主、RLS（含 FORCE）、
--   publication 成员、策略与触发器对函数的引用都不变。服务端不留旧名兼容别名：先升级服务端，再升级客户端。
--
-- 执行: 本脚本必须与下面这些文件在**同一个事务**里按顺序执行（psql --single-transaction）；任一步失败整批回滚，
--   库停在升级前的旧名状态。plpgsql 函数体是文本，改名不改写函数体，所以之后必须重放新版 02、04：
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
--     -f docker/sql/production/rx-rename-upgrade.sql \
--     -f docker/sql/production/rx-sync-access-upgrade.sql \
--     -f docker/sql/02-rx-sync-functions.sql \
--     -f docker/sql/04-rx-utils-functions.sql \
--     -f path/to/your-overrides.sql \
--     -f path/to/entity-tables.sql \
--     -f docker/sql/production/rx-change-log-rebuild.sql \
--     -f docker/sql/production/rx-change-grants.sql
--
--   - rx-sync-access-upgrade.sql 给从 0.0.28 升上来的库补齐 01 之后新增的系统对象；更新的库上它什么都不做，一律带上。
--   - your-overrides.sql 是部署方自己覆盖过的扩展点（rx_caller_buckets、rx_caller_grants、rx_caller_can_edit 等），
--     **先把文件里的旧名改成新名**，放在 04 之后、重做日志之前。没有覆盖就不要这一行。
--   - entity-tables.sql 由 @aiao/supabase-sql 的 entityTablesSql() 照应用的实体生成，补上缺的列与没登记的表。
--   - rx-change-log-rebuild.sql 照业务表把旧日志重做一次；要人看过才能继续的，列全再报错，见它的文件头。
--   - 只部署了最小安装集（rx-identity-grants-only.sql）的库：本脚本 → rx-identity-grants-only.sql → 自己的
--     rx_caller_grants 覆盖，同一个事务。
--   - Supabase SQL Editor：把 BEGIN;、这几份文件的完整内容与 COMMIT; 放在同一次执行里，不要分开提交。
--
-- 步骤（本脚本）:
--   0. 前置与幂等：必须在事务里执行；按目录探测、不看版本号：public 下没有 rxdb_* 表与函数即空操作（已升级或新库）；
--      旧名与新名并存（例如在旧库上先跑了新版 01 或 02）一律报错，不择一，交给运维核对。lock_timeout 5 秒，
--      对旧名系统表取 ACCESS EXCLUSIVE，取不到整批回滚，稍后重试。
--   1. 改名：6 张系统表；它们的约束、索引与自有序列；**任何表上**名为 rxdb_* / update_rxdb_* 的触发器（每张已登记
--      业务表上的 rxdb_sync_trigger、rxdb_timestamp_trigger，按 pg_trigger 枚举）；任何表上名为 rxdb_* 的策略
--      （含 realtime.messages 上的 rxdb_changes_receive，频道字面量由随后的生产权限脚本改成 rx:changes）。
--   2. 函数：public 下全部 rxdb_* 函数按签名改名；之后把**所有**函数体里对本次改名对象、旧 GUC（rxdb.sync_enabled 等）
--      与旧频道（rxdb:changes）的引用改写成新名再重建（pg_get_functiondef → 替换 → CREATE OR REPLACE，ACL 与属主不变）。
--      平台函数随后被新版 02、04 重放覆盖；产品与部署方自己的函数（例如函数体里查 public.rxdb_change 的）就此跟上新名。
--   3. 留存覆盖：文档列为扩展点的 rx_caller_buckets()、rx_caller_grants()、rx_caller_can_edit(text, text, jsonb)
--      若在本库存在，记下改名并改写后的定义。新版 02、04 的 CREATE OR REPLACE 会把它们恢复成平台默认；
--      提交时定义与改名前不一致即拒绝提交（见第 4 步），覆盖不会被静默冲掉。
--   4. 提交时核对（事务提交前由延迟约束触发器执行，失败则整批回滚）：
--      - 旧名对象不得残留或被重建（例如按旧名写的覆盖文件又建了 rxdb_caller_buckets）；
--      - 任何函数体不得再引用本次改名的旧名、旧 GUC 或旧频道；任何策略表达式不得再引用旧频道（生产权限脚本已执行）；
--      - 有日志表的完整安装必须已重放 04（rx_server_protocol() 存在）；
--      - 第 3 步记下的扩展点定义与提交时一致；确认某个扩展点本来就是平台默认（较早版本的默认）、可以换成新默认时，
--        在同一事务里 SET LOCAL rx.rename_upgrade_accept = 'rx_caller_can_edit'（逗号分隔函数名）。
--
-- 不改:
--   - 用户表上的生成列 rxdb_bucket：被 RLS、视图、日志快照 JSON 引用。新版 02 两个列名都认，登记表记实际列名。
--   - 咨询锁、产品自己的对象名、非 public schema 下的同名函数。
--   - 客户端本地库的系统表由客户端首次打开时自己升级，与本脚本无关。
--
-- 回归: scripts/supabase-rename-upgrade.spec.mjs（PGlite 上造旧名库真跑本脚本与整批升级）；
--       rx-adapter-supabase 的 SQL 回归 rename-upgrade（Supabase 真栈）。
-- 产品库: aiao-media 仓库（github.com/aiao-io/aiao-media，已迁出本仓）的 030-rx-rename-upgrade.sql 内含本文件 >>> 与 <<< 之间的整段，两处逐字节相同（aiao-media 的打包测试断言）。
-- ============================================

-- >>> rx-rename-upgrade segment
-- 同一事务的标记：下面的 DO 块核对它。不在事务里执行时，这一句单独提交、标记随之消失，DO 块据此拒绝执行
SELECT pg_catalog.set_config('rx.rename_upgrade_batch', 'on', true);
SET LOCAL lock_timeout = '5s';

-- 改写一段 SQL 文本里对本次改名对象、旧 GUC 与旧频道的引用。名字里字母、数字与下划线以外的字符先转义成字面量
-- （PostgreSQL 18 起非空约束也有名字，如 rxdb_change_entityId_not_null，大小写混排）
CREATE OR REPLACE FUNCTION pg_temp.rx_rename_upgrade_rewrite(p_text text)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $rx_rewrite$
DECLARE
  v_text text := p_text;
  v_name record;
BEGIN
  FOR v_name IN SELECT old_name, new_name FROM pg_temp.rx_rename_upgrade_names LOOP
    v_text := pg_catalog.regexp_replace(
      v_text, '\m' || pg_catalog.regexp_replace(v_name.old_name, '([^A-Za-z0-9_])', '\\\1', 'g') || '\M', v_name.new_name, 'g'
    );
  END LOOP;
  v_text := pg_catalog.regexp_replace(
    v_text, '\mrxdb\.(sync_enabled|captured_deletes|insert_changes|transaction_id|branch_id)\M', 'rx.\1', 'g'
  );
  RETURN pg_catalog.regexp_replace(v_text, '\mrxdb:changes', 'rx:changes', 'g');
END
$rx_rewrite$;

-- 一段文本是否还引用本次改名对象、旧 GUC 或旧频道。先用 LIKE 筛掉绝大多数不含 rxdb 的函数体，改写只跑在剩下的上
CREATE OR REPLACE FUNCTION pg_temp.rx_rename_upgrade_references_legacy(p_text text)
RETURNS boolean
LANGUAGE sql
STABLE
AS $rx_references$
  SELECT COALESCE(p_text LIKE '%rxdb%' AND pg_temp.rx_rename_upgrade_rewrite(p_text) IS DISTINCT FROM p_text, false)
$rx_references$;

-- 比较函数定义时忽略注释与空白：只看定义本身变没变
CREATE OR REPLACE FUNCTION pg_temp.rx_rename_upgrade_normalize(p_definition text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $rx_normalize$
  SELECT pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(p_definition, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))
$rx_normalize$;

-- 提交时核对（第 4 步）。问题逐条列进 DETAIL，一次说全
CREATE OR REPLACE FUNCTION pg_temp.rx_rename_upgrade_verify()
RETURNS trigger
LANGUAGE plpgsql
AS $rx_verify$
DECLARE
  v_problems text[] := '{}';
  v_list text;
  v_accepted text[] := pg_catalog.string_to_array(
    pg_catalog.replace(COALESCE(pg_catalog.current_setting('rx.rename_upgrade_accept', true), ''), ' ', ''), ','
  );
  v_point record;
  v_current text;
BEGIN
  SELECT pg_catalog.string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text)
  INTO v_list
  FROM pg_catalog.pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'rxdb\_%';
  IF v_list IS NOT NULL THEN
    v_problems := v_problems || ('old-named functions exist again after the rename (rewrite your overrides to rx_* names): ' || v_list);
  END IF;

  SELECT pg_catalog.string_agg(pg_catalog.format('%s on %s', t.tgname, t.tgrelid::regclass), ', ' ORDER BY 1)
  INTO v_list
  FROM pg_catalog.pg_trigger AS t
  WHERE NOT t.tgisinternal AND (t.tgname LIKE 'rxdb\_%' OR t.tgname LIKE 'update\_rxdb\_%');
  IF v_list IS NOT NULL THEN
    v_problems := v_problems || ('old-named triggers exist again after the rename: ' || v_list);
  END IF;

  SELECT pg_catalog.string_agg(names.old_name, ', ' ORDER BY names.old_name)
  INTO v_list
  FROM pg_temp.rx_rename_upgrade_names AS names
  WHERE names.kind = 'table' AND pg_catalog.to_regclass(pg_catalog.format('public.%I', names.old_name)) IS NOT NULL;
  IF v_list IS NOT NULL THEN
    v_problems := v_problems || ('old-named tables exist again after the rename: ' || v_list);
  END IF;

  SELECT pg_catalog.string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text)
  INTO v_list
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
    AND pg_temp.rx_rename_upgrade_references_legacy(p.prosrc);
  IF v_list IS NOT NULL THEN
    v_problems := v_problems || ('function bodies still use the old rxdb names (replay the new 02/04 after the rename): ' || v_list);
  END IF;

  -- 策略表达式按 OID 引用表与函数，改名后照常生效（反解出的文本里可能还带旧名的列别名，无害）；
  -- 只有频道名是字面量，要由生产权限脚本改写
  SELECT pg_catalog.string_agg(pg_catalog.format('%s on %s', pol.polname, pol.polrelid::regclass), ', ' ORDER BY 1)
  INTO v_list
  FROM pg_catalog.pg_policy AS pol
  WHERE COALESCE(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), '') LIKE '%rxdb:changes%'
     OR COALESCE(pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid), '') LIKE '%rxdb:changes%';
  IF v_list IS NOT NULL THEN
    v_problems := v_problems || ('policies still use the old rxdb channel (run production/rx-change-grants.sql last): ' || v_list);
  END IF;

  IF pg_catalog.to_regclass('public.rx_change') IS NOT NULL
     AND pg_catalog.to_regprocedure('public.rx_server_protocol()') IS NULL THEN
    v_problems := v_problems || 'public.rx_server_protocol() is missing: the new 04-rx-utils-functions.sql was not replayed'::text;
  END IF;

  FOR v_point IN SELECT signature, definition FROM pg_temp.rx_rename_upgrade_extension_points ORDER BY signature LOOP
    v_current := pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.' || v_point.signature));
    CONTINUE WHEN pg_temp.rx_rename_upgrade_normalize(v_current) IS NOT DISTINCT FROM pg_temp.rx_rename_upgrade_normalize(v_point.definition)
      OR pg_catalog.split_part(v_point.signature, '(', 1) = ANY(v_accepted);
    v_problems := v_problems || pg_catalog.format(
      E'public.%s changed during the upgrade (the new 02/04 reset it to the platform default). Load your override with the new names after 04, or accept the new default with SET LOCAL rx.rename_upgrade_accept = %L. Its definition before the upgrade:\n%s',
      v_point.signature, pg_catalog.split_part(v_point.signature, '(', 1), v_point.definition
    );
  END LOOP;

  IF pg_catalog.cardinality(v_problems) > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'object_not_in_prerequisite_state',
      MESSAGE = 'rx-rename-upgrade: the upgrade batch is incomplete, the whole transaction is rolled back',
      DETAIL = pg_catalog.array_to_string(v_problems, E'\n'),
      HINT = 'Run in one transaction: rx-rename-upgrade.sql, rx-sync-access-upgrade.sql, 02, 04, your overrides with rx_* names, '
        || 'rx-change-grants.sql. See website/docs/migration/persisted-identifiers.md';
  END IF;
  RETURN NULL;
END
$rx_verify$;

DO $rx_rename_upgrade$
DECLARE
  -- 改名前参考 SQL 的系统表：0.0.28 只有前两张，其余是之后的 main 加的
  c_tables constant text[] := ARRAY[
    'rxdb_change', 'rxdb_branch', 'rxdb_branch_owner', 'rxdb_sync_entity', 'rxdb_backend', 'rxdb_change_history'
  ];
  -- 文档列为扩展点、部署方按自己的成员模型覆盖的函数（新名）
  c_extension_points constant text[] := ARRAY[
    'rx_caller_buckets()', 'rx_caller_grants()', 'rx_caller_can_edit(text, text, jsonb)'
  ];
  v_tables text[];
  v_table_oids oid[];
  v_function_count integer;
  v_conflicts text;
  v_item record;
  v_new_name text;
  v_check_function_bodies text;
BEGIN
  IF pg_catalog.current_setting('rx.rename_upgrade_batch', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION USING
      ERRCODE = 'invalid_transaction_state',
      MESSAGE = 'rx-rename-upgrade: run this script inside one transaction together with the files that follow it',
      HINT = 'psql --single-transaction, or BEGIN; … COMMIT; in one SQL Editor run. See the header of rx-rename-upgrade.sql';
  END IF;

  -- 0. 探测：按目录看旧名在不在，不看版本号
  SELECT pg_catalog.array_agg(legacy.name ORDER BY legacy.position)
  INTO v_tables
  FROM pg_catalog.unnest(c_tables) WITH ORDINALITY AS legacy(name, position)
  WHERE pg_catalog.to_regclass(pg_catalog.format('public.%I', legacy.name)) IS NOT NULL;

  SELECT pg_catalog.count(*)::integer
  INTO v_function_count
  FROM pg_catalog.pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'rxdb\_%' AND p.prokind IN ('f', 'p');

  IF v_tables IS NULL AND v_function_count = 0 THEN
    RAISE NOTICE 'rx-rename-upgrade: public has no rxdb_* tables or functions, nothing to rename';
    RETURN;
  END IF;

  -- 旧名与新名并存：不择一。新名对象多半是在旧库上误跑了新版 01 / 02 留下的，由运维核对后删掉再重试
  SELECT pg_catalog.string_agg(conflict.name, ', ' ORDER BY conflict.name)
  INTO v_conflicts
  FROM (
    SELECT pg_catalog.format('table public.%I', pg_catalog.replace(legacy.name, 'rxdb_', 'rx_')) AS name
    FROM pg_catalog.unnest(COALESCE(v_tables, '{}'::text[])) AS legacy(name)
    WHERE pg_catalog.to_regclass(pg_catalog.format('public.%I', pg_catalog.replace(legacy.name, 'rxdb_', 'rx_'))) IS NOT NULL
    UNION ALL
    SELECT pg_catalog.format('function public.%I(%s)', 'rx_' || pg_catalog.substr(p.proname, 6), pg_catalog.pg_get_function_identity_arguments(p.oid))
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'rxdb\_%' AND p.prokind IN ('f', 'p')
      AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc AS renamed
        WHERE renamed.pronamespace = p.pronamespace
          AND renamed.proname = 'rx_' || pg_catalog.substr(p.proname, 6)
          AND renamed.proargtypes = p.proargtypes
      )
    UNION ALL
    SELECT pg_catalog.format('trigger %I on %s', pg_catalog.replace(t.tgname, 'rxdb_', 'rx_'), t.tgrelid::regclass)
    FROM pg_catalog.pg_trigger AS t
    WHERE NOT t.tgisinternal AND t.tgparentid = 0 AND (t.tgname LIKE 'rxdb\_%' OR t.tgname LIKE 'update\_rxdb\_%')
      AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger AS renamed
        WHERE renamed.tgrelid = t.tgrelid AND renamed.tgname = pg_catalog.replace(t.tgname, 'rxdb_', 'rx_')
      )
  ) AS conflict;

  IF v_conflicts IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'duplicate_object',
      MESSAGE = 'rx-rename-upgrade: old rxdb_* objects and their new rx_* names exist side by side',
      DETAIL = 'Already present under the new name: ' || v_conflicts,
      HINT = 'The new reference SQL was probably run on the old database before this upgrade. Check which side holds the data, '
        || 'drop the other one, then run the upgrade again. Nothing was changed.';
  END IF;

  -- 取不到锁就等 lock_timeout，超时整批回滚、稍后重试；拿到之后日志不再有并发写入
  IF v_tables IS NOT NULL THEN
    EXECUTE (
      SELECT 'LOCK TABLE ' || pg_catalog.string_agg(pg_catalog.format('public.%I', legacy.name), ', ') || ' IN ACCESS EXCLUSIVE MODE'
      FROM pg_catalog.unnest(v_tables) AS legacy(name)
    );
  END IF;

  CREATE TEMP TABLE rx_rename_upgrade_names (kind text NOT NULL, old_name text NOT NULL, new_name text NOT NULL) ON COMMIT DROP;
  CREATE TEMP TABLE rx_rename_upgrade_extension_points (signature text PRIMARY KEY, definition text NOT NULL) ON COMMIT DROP;

  -- 1. 表；随后是它们的约束、索引与自有序列（表改名不会带上这些派生名）
  FOR v_item IN SELECT legacy.name FROM pg_catalog.unnest(COALESCE(v_tables, '{}'::text[])) AS legacy(name) LOOP
    v_new_name := pg_catalog.replace(v_item.name, 'rxdb_', 'rx_');
    EXECUTE pg_catalog.format('ALTER TABLE public.%I RENAME TO %I', v_item.name, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names VALUES ('table', v_item.name, v_new_name);
  END LOOP;

  SELECT pg_catalog.array_agg(pg_catalog.to_regclass(pg_catalog.format('public.%I', names.new_name))::oid)
  INTO v_table_oids
  FROM pg_temp.rx_rename_upgrade_names AS names
  WHERE names.kind = 'table';

  -- 主键与唯一约束改名时连带它的索引一起改名，所以先改约束、再改剩下的索引
  FOR v_item IN
    SELECT c.conrelid::regclass AS relation, c.conname::text AS name
    FROM pg_catalog.pg_constraint AS c
    WHERE c.conrelid = ANY(COALESCE(v_table_oids, '{}'::oid[])) AND c.conname LIKE '%rxdb\_%'
  LOOP
    v_new_name := pg_catalog.replace(v_item.name, 'rxdb_', 'rx_');
    EXECUTE pg_catalog.format('ALTER TABLE %s RENAME CONSTRAINT %I TO %I', v_item.relation, v_item.name, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names VALUES ('constraint', v_item.name, v_new_name);
  END LOOP;

  FOR v_item IN
    SELECT i.indexrelid::regclass AS relation, c.relname::text AS name
    FROM pg_catalog.pg_index AS i
    JOIN pg_catalog.pg_class AS c ON c.oid = i.indexrelid
    WHERE i.indrelid = ANY(COALESCE(v_table_oids, '{}'::oid[])) AND c.relname LIKE '%rxdb\_%'
  LOOP
    v_new_name := pg_catalog.replace(v_item.name, 'rxdb_', 'rx_');
    EXECUTE pg_catalog.format('ALTER INDEX %s RENAME TO %I', v_item.relation, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names VALUES ('index', v_item.name, v_new_name);
  END LOOP;

  FOR v_item IN
    SELECT s.oid::regclass AS relation, s.relname::text AS name
    FROM pg_catalog.pg_class AS s
    JOIN pg_catalog.pg_depend AS d
      ON d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = s.oid
     AND d.refclassid = 'pg_catalog.pg_class'::regclass AND d.deptype IN ('a', 'i')
    WHERE s.relkind = 'S' AND d.refobjid = ANY(COALESCE(v_table_oids, '{}'::oid[])) AND s.relname LIKE '%rxdb\_%'
  LOOP
    v_new_name := pg_catalog.replace(v_item.name, 'rxdb_', 'rx_');
    EXECUTE pg_catalog.format('ALTER SEQUENCE %s RENAME TO %I', v_item.relation, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names VALUES ('sequence', v_item.name, v_new_name);
  END LOOP;

  -- 触发器：系统表上的，以及每张登记过同步的业务表上的 rxdb_sync_trigger / rxdb_timestamp_trigger，不论在哪个 schema。
  -- 分区表的触发器在每个分区上各有一份克隆（tgparentid 非 0）：克隆不能单独改名，改父表上的那一个时一起改名
  -- （PostgreSQL 15 起）。更早的版本克隆留着旧名，第二轮逐个改
  FOR v_item IN
    SELECT t.tgrelid::regclass AS relation, t.tgname::text AS name
    FROM pg_catalog.pg_trigger AS t
    WHERE NOT t.tgisinternal AND t.tgparentid = 0 AND (t.tgname LIKE 'rxdb\_%' OR t.tgname LIKE 'update\_rxdb\_%')
  LOOP
    v_new_name := pg_catalog.replace(v_item.name, 'rxdb_', 'rx_');
    EXECUTE pg_catalog.format('ALTER TRIGGER %I ON %s RENAME TO %I', v_item.name, v_item.relation, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names
    SELECT 'trigger', v_item.name, v_new_name
    WHERE NOT EXISTS (SELECT 1 FROM pg_temp.rx_rename_upgrade_names WHERE kind = 'trigger' AND old_name = v_item.name);
  END LOOP;
  FOR v_item IN
    SELECT t.tgrelid::regclass AS relation, t.tgname::text AS name
    FROM pg_catalog.pg_trigger AS t
    WHERE NOT t.tgisinternal AND t.tgparentid <> 0 AND (t.tgname LIKE 'rxdb\_%' OR t.tgname LIKE 'update\_rxdb\_%')
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TRIGGER %I ON %s RENAME TO %I', v_item.name, v_item.relation, pg_catalog.replace(v_item.name, 'rxdb_', 'rx_')
    );
  END LOOP;

  -- 策略：系统表上的读取策略与 realtime.messages 上的接收策略。策略表达式按 OID 引用函数，函数改名后照常生效；
  -- 接收策略里的频道字面量是文本，由同一事务里随后执行的生产权限脚本 ALTER POLICY 成 rx:changes
  FOR v_item IN
    SELECT p.polrelid::regclass AS relation, p.polname::text AS name
    FROM pg_catalog.pg_policy AS p
    WHERE p.polname LIKE 'rxdb\_%'
  LOOP
    v_new_name := pg_catalog.replace(v_item.name, 'rxdb_', 'rx_');
    EXECUTE pg_catalog.format('ALTER POLICY %I ON %s RENAME TO %I', v_item.name, v_item.relation, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names VALUES ('policy', v_item.name, v_new_name);
  END LOOP;

  -- 2. 函数改名，按签名逐个（重载各改各的）
  FOR v_item IN
    SELECT p.oid::regprocedure AS routine, p.proname::text AS name
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'rxdb\_%' AND p.prokind IN ('f', 'p')
  LOOP
    v_new_name := 'rx_' || pg_catalog.substr(v_item.name, 6);
    EXECUTE pg_catalog.format('ALTER ROUTINE %s RENAME TO %I', v_item.routine, v_new_name);
    INSERT INTO pg_temp.rx_rename_upgrade_names
    SELECT 'function', v_item.name, v_new_name
    WHERE NOT EXISTS (SELECT 1 FROM pg_temp.rx_rename_upgrade_names WHERE kind = 'function' AND old_name = v_item.name);
  END LOOP;

  -- 函数体是文本：把所有还引用旧名的函数按 pg_get_functiondef 改写后重建。重建时不校验函数体，
  -- 与 pg_dump 恢复同一做法：被改写的函数可能引用本批稍后才由 02 / 04 建出的对象
  v_check_function_bodies := pg_catalog.current_setting('check_function_bodies');
  PERFORM pg_catalog.set_config('check_function_bodies', 'off', true);
  FOR v_item IN
    SELECT p.oid
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
    WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
      AND p.prokind IN ('f', 'p') AND l.lanname IN ('sql', 'plpgsql')
      AND pg_temp.rx_rename_upgrade_references_legacy(p.prosrc)
  LOOP
    EXECUTE pg_temp.rx_rename_upgrade_rewrite(pg_catalog.pg_get_functiondef(v_item.oid));
  END LOOP;
  PERFORM pg_catalog.set_config('check_function_bodies', v_check_function_bodies, true);

  -- 3. 扩展点：记下改名（并改写）后的定义，提交时与当时的定义比对
  INSERT INTO pg_temp.rx_rename_upgrade_extension_points (signature, definition)
  SELECT point.signature, pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.' || point.signature))
  FROM pg_catalog.unnest(c_extension_points) AS point(signature)
  WHERE EXISTS (
    SELECT 1 FROM pg_temp.rx_rename_upgrade_names AS names
    WHERE names.kind = 'function' AND names.new_name = pg_catalog.split_part(point.signature, '(', 1)
  )
    AND pg_catalog.to_regprocedure('public.' || point.signature) IS NOT NULL;

  -- 4. 提交时核对：延迟约束触发器在 COMMIT 时执行 pg_temp.rx_rename_upgrade_verify()
  CREATE TEMP TABLE rx_rename_upgrade_pending (id integer) ON COMMIT DROP;
  CREATE CONSTRAINT TRIGGER rx_rename_upgrade_verify
    AFTER INSERT ON pg_temp.rx_rename_upgrade_pending
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION pg_temp.rx_rename_upgrade_verify();
  INSERT INTO pg_temp.rx_rename_upgrade_pending VALUES (1);

  RAISE NOTICE 'rx-rename-upgrade: renamed % objects; the rest of the batch must follow in this transaction',
    (SELECT pg_catalog.count(*) FROM pg_temp.rx_rename_upgrade_names);
END
$rx_rename_upgrade$;

NOTIFY pgrst, 'reload schema';
-- <<< rx-rename-upgrade segment

-- ============================================
-- 回退（不提供脚本，要点如下）
-- ============================================
-- 整批执行失败时自动回滚，库停在旧名状态，不需要回退。已提交之后要回到 0.0.29：
--   1. 先把客户端回退到 0.0.29 的构建（新客户端只认 rx_*，旧客户端只认 rxdb_*，两边必须同时回退）；
--   2. 对称改名：同样的对象清单（6 表及其约束、索引、序列，rx_* / update_rx_* 触发器，rx_* 策略，public.rx_* 函数）
--      按 rx_ → rxdb_ 逐个 ALTER … RENAME，之后重放 0.0.29 版的 02、04 与生产权限脚本（git show v0.0.29:docker/sql/…，该 tag 上是旧文件名）；
--   3. 新版独有的对象（rx_server_protocol() 等）留着无害，也可以 DROP；业务表上的 rxdb_bucket 列本来就没动；
--   4. 改名后新客户端写进日志的行是同一种格式（变更编码没变），旧客户端照常拉取。
