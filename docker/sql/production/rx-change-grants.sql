-- ============================================
-- AiaoRX 生产权限：日志同步协议按身份与分区开放（US-218 阶段 C、US-225、US-033）
-- ============================================
-- 用途:
--   1. 撤销客户端角色（anon / authenticated）对变更日志表与远端身份表的直接写权限，日志只能经
--      rx_mutations → rx_finish_push 与同步触发器（均为 SECURITY DEFINER）写入。推送里收集到的行变化、推送回执与
--      客户端编号归属三张表（US-250），客户端不读不写。
--   2. anon 只能读取分区日志中 caller buckets 默认公开的 public 区，不能调用拉取、推送、分支登记与存在性探针；
--      只保留连接时调用的 rx_server_version / rx_server_protocol / rx_backend_id / rx_check_rls。anon 仍可按业务表
--      自己的 GRANT 与 RLS 直接读写。推送对「被 RLS 拒绝」与「已不存在」分别报错，本身就是存在性信号，
--      所以推送与探针一并收回。authenticated 可读取自己被授权的分区以及未分区旧日志。
--   3. 分支表与分支所有者表只经 SECURITY DEFINER 函数写入（rx_enable_sync_for_branch / rx_claim_branch）。
--      分支表、远端身份表与日志表一样开着 RLS、只有读取策略，客户端即便重新拿到写权限也写不进去。
--   4. 实时变更通知：未分区旧日志使用私有频道 rx:changes，分区日志使用带 bucket 的私有频道；旧日志只对 authenticated 开放，分区频道按 rx_caller_buckets() 开放接收，客户端不能往里发消息。
--   5. 远端变更历史 rx_change_history（US-229）：客户端不能直接读写，只经 rx_entity_history（authenticated）读取。
--   6. 成员权限 rx_caller_grants / rx_caller_scopes（US-234）：anon 与 authenticated 都能读自己的授权（anon 为空）。
-- 适用边界: 带 rx_bucket 的日志按 rx_caller_buckets() 做 RLS，未分区旧日志仍对 authenticated 可读。
--       anon 默认只能读取 public 区。应用通过 SECURITY DEFINER 的 rx_caller_buckets() 扩展租户授权，
--       见 requirements/epics/epic-015-identity-scoped-sync.md。
-- 依赖: 必须在 docker/sql/01～04 全部执行之后执行；Supabase 的默认权限会在建表、建函数时授给 anon，
--       01～04 里重建过的函数（DROP 后 CREATE）要再执行一次本脚本才会收回。
--       本脚本只收回 AiaoRX 自己的对象，收不回 01 / 03 整库授权对业务表的放宽；生产库从旧版本升级时
--       不重跑 01，改用增量脚本 rx-sync-access-upgrade.sql，与 02、04、本脚本在同一个事务里执行。
-- 加载: init-db.sh 与 CI 的 .github/actions/supabase 都会在 01～04 之后自动加载（开发默认与生产一致，
--       零散收尾项第 13 条）；生产部署时手工执行亦可。幂等，可重复执行。
-- 测试前提: Supabase 测试以 authenticated 身份运行（见 packages/rx-adapter-supabase/src/__tests__/test-utils.ts）；
--       对 rx_change 的直写与清理经 service_role 身份。
-- ============================================

-- 1. 变更日志：按 caller buckets 做分区 RLS（rx_pull_changes 是 SECURITY INVOKER，以调用方身份读）
REVOKE ALL ON public.rx_change FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rx_change FROM authenticated;
GRANT SELECT ON public.rx_change TO authenticated;
REVOKE ALL ON SEQUENCE public.rx_change_id_seq FROM PUBLIC, anon;
REVOKE USAGE, UPDATE ON SEQUENCE public.rx_change_id_seq FROM authenticated;

-- 远端身份同样只读：客户端能改它，就能让所有客户端误判远端已重置而停止同步。
-- 读经 rx_backend_id()，轮换只经 TRUNCATE rx_change 的触发器（均为 SECURITY DEFINER）。
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.rx_backend FROM anon, authenticated;
GRANT SELECT ON public.rx_backend TO anon, authenticated;

-- 分区日志对 anon 只开放其 caller buckets（默认只有 public），authenticated 还可读旧的未分区日志。
-- 判定放进标量子查询，每条语句只求值一次：直接写函数调用时 PostgreSQL 对每一行都再调一次（STABLE 不保证只算一次），
-- 部署方覆盖的 rx_caller_buckets() 往往要查成员表，拉 1000 行就查 1000 遍。`::text[]` 不能省，否则 ANY 按子查询逐行比较
ALTER TABLE public.rx_change ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.rx_change TO anon;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'rx_change' AND policyname = 'rx_change_read_by_bucket'
  ) THEN
    ALTER POLICY rx_change_read_by_bucket ON public.rx_change
      TO anon, authenticated
      USING (
        (bucket IS NULL AND (SELECT auth.role()) = 'authenticated')
        OR (bucket IS NOT NULL AND bucket = ANY((SELECT public.rx_caller_buckets())::text[]))
      );
  ELSE
    CREATE POLICY rx_change_read_by_bucket ON public.rx_change
      FOR SELECT
      TO anon, authenticated
      USING (
        (bucket IS NULL AND (SELECT auth.role()) = 'authenticated')
        OR (bucket IS NOT NULL AND bucket = ANY((SELECT public.rx_caller_buckets())::text[]))
      );
  END IF;
END $$;

-- 实体注册表只经快照 RPC 读取，避免把部署元数据当作业务表暴露。
REVOKE ALL ON public.rx_sync_entity FROM PUBLIC, anon, authenticated;

-- 远端变更历史（US-229）：客户端角色不能直接读写，只经 rx_entity_history 按编辑权限与列权限读取。
-- RLS 开着并 FORCE、不建策略：即便整库 GRANT 把表权限放了回来，也读写不了任何一行
REVOKE ALL ON public.rx_change_history FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.rx_change_history_id_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE public.rx_change_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rx_change_history FORCE ROW LEVEL SECURITY;

-- 推送里收集到的行变化、推送回执、客户端编号归属（US-250）：只由 SECURITY DEFINER 函数读写（表上还开着 RLS 且没有策略，见 01）
REVOKE ALL ON public.rx_change_pending, public.rx_push_receipt, public.rx_push_client FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.rx_change_pending_seq_seq FROM PUBLIC, anon, authenticated;

-- 2. 分支：authenticated 可读；登记与改写只经 rx_enable_sync_for_branch（校验所有者）
REVOKE ALL ON public.rx_branch FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rx_branch FROM authenticated;
GRANT SELECT ON public.rx_branch TO authenticated;

-- 分支所有者：客户端不读不写（表上还开着 RLS 且没有策略，见 01）
REVOKE ALL ON public.rx_branch_owner FROM PUBLIC, anon, authenticated;

-- 分支表与远端身份表也以 RLS 为边界，只建读取策略。Supabase 上整库 GRANT 很常见（01 / 03 自己就这么做），
-- 只靠上面收回写权限不牢靠：没有写策略，客户端即便重新拿到写权限也改不了一行。写入只经 SECURITY DEFINER
-- 函数与触发器，属主不受 RLS 约束。适配器 connect() 的 RLS 自检默认也检查 rx_branch
DO $$
DECLARE
  v_table text;
  v_roles text;
BEGIN
  FOR v_table, v_roles IN VALUES ('rx_branch', 'authenticated'), ('rx_backend', 'anon, authenticated')
  LOOP
    EXECUTE pg_catalog.format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = v_table AND policyname = v_table || '_read'
    ) THEN
      EXECUTE pg_catalog.format('ALTER POLICY %I ON public.%I TO %s USING (true)', v_table || '_read', v_table, v_roles);
    ELSE
      EXECUTE pg_catalog.format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO %s USING (true)', v_table || '_read', v_table, v_roles
      );
    END IF;
  END LOOP;
END $$;

-- 3. 日志协议的函数：收回 PUBLIC 与 anon，显式授给 authenticated 与 service_role。
-- PostgreSQL 建函数时默认授 EXECUTE 给 PUBLIC，Supabase 的默认权限还会授给 anon，两处都要收。
-- 签名写死：函数改了签名而这里没跟上，类型转换直接报错，不会静默漏收
DO $$
DECLARE
  v_function regprocedure;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'public.rx_pull_changes(integer, integer, text, text, text, jsonb)',
    'public.rx_caller_buckets()',
    'public.rx_caller_grants()',
    'public.rx_caller_scopes(text)',
    'public.rx_entity_sync_info(text, text)',
    'public.rx_sync_exchange(uuid, jsonb, integer)',
    'public.rx_entity_sync_infos(jsonb)',
    'public.rx_bucket_snapshot_point(text, text, text, text[])',
    'public.rx_pending_change_counts(jsonb, text[])',
    'public.rx_pull_bucket_changes(integer, integer, text, text, text, text, jsonb)',
    'public.rx_pull_bucket_snapshot(text, text, text, jsonb, text, integer)',
    'public.rx_jsonb_matches_rule(jsonb, jsonb)',
    'public.rx_jsonb_matches_filter(jsonb, jsonb)',
    'public.rx_selectable_columns(text, text)',
    'public.rx_assert_snapshot_filter_columns(jsonb, text[])',
    'public.rx_selectable_row_expression(text[])',
    'public.rx_enable_sync_for_branch(jsonb)',
    'public.rx_mutations(jsonb, jsonb, jsonb, boolean, jsonb, boolean, jsonb, uuid)',
    'public.rx_mutations_reconcile(uuid, jsonb, integer, boolean, jsonb, jsonb, jsonb, jsonb, jsonb)',
    'public.rx_assert_push_integrity(jsonb, jsonb, jsonb, boolean, jsonb)',
    'public.rx_mutations_deferred_columns(jsonb)',
    'public.rx_mutations_apply_groups(jsonb, jsonb, text[], boolean, boolean, jsonb)',
    'public.rx_mutations_fill_deferred(jsonb, jsonb, boolean)',
    'public.rx_mutations_apply_group(text, text, text, jsonb, boolean)',
    'public.rx_mutations_depends_on(text, text, text, jsonb)',
    'public.rx_mutations_replay_group(text, text, text, jsonb, boolean)',
    'public.rx_known_changes(jsonb)',
    'public.rx_unsent_groups(jsonb, jsonb, jsonb)',
    'public.rx_branch_snapshots(jsonb)',
    'public.rx_removed_in_push(regclass, text[])',
    'public.rx_finish_push(jsonb, jsonb, jsonb, jsonb, boolean)',
    'public.rx_synced_entity(oid)',
    'public.rx_known_row(jsonb, jsonb, text, text, text)',
    'public.rx_is_follow_up_change(integer)',
    'public.rx_batch_upsert(text, text, jsonb)',
    'public.rx_execute_batch_update(text, text, jsonb, boolean)',
    'public.rx_batch_update_rows(text, text, jsonb)',
    'public.rx_batch_update(text, text, jsonb)',
    'public.rx_batch_delete(text, text, text[])',
    'public.rx_id_array_type(text, text)',
    'public.rx_existing_ids(text, text, text[])',
    'public.rx_entity_history(text, text, text, bigint, integer)'
  ]::regprocedure[]
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_function);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_function);
  END LOOP;
END $$;

-- 分区只读协议同时服务 anon 的公开区与 authenticated 的授权区。
GRANT EXECUTE ON FUNCTION public.rx_caller_buckets() TO anon, authenticated;
-- 成员权限（US-234）：调用者读自己在各作用域上的权限，anon 得到空结果；业务表 RLS 以调用者身份调 rx_caller_scopes
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_caller_scopes(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_entity_sync_info(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_bucket_snapshot_point(text, text, text, text[]) TO anon, authenticated;
-- 批量登记信息与批量待拉数（US-236）：同步状态统计一轮各调一次；待拉数以调用者身份按日志表 RLS 数
GRANT EXECUTE ON FUNCTION public.rx_sync_exchange(uuid, jsonb, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_entity_sync_infos(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pending_change_counts(jsonb, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pull_bucket_changes(integer, integer, text, text, text, text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pull_bucket_snapshot(text, text, text, jsonb, text, integer) TO anon, authenticated;
-- 快照 RPC 在调用者权限下执行，需允许它使用纯 JSON filter helper；helper 不访问业务表。
GRANT EXECUTE ON FUNCTION public.rx_jsonb_matches_rule(jsonb, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_jsonb_matches_filter(jsonb, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_selectable_columns(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_assert_snapshot_filter_columns(jsonb, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_selectable_row_expression(text[]) TO anon, authenticated;
-- 分区拉取与推到分支以调用者身份换时间的写法
GRANT EXECUTE ON FUNCTION public.rx_time_columns(oid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mark_utc(jsonb, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_utc_time(jsonb) TO anon, authenticated;

-- 部署时调用的建表辅助函数不对 anon 开放
REVOKE ALL ON FUNCTION public.rx_enable_sync_for_table(text, text, text) FROM PUBLIC, anon;

-- 只由 SECURITY DEFINER 函数与触发器内部调用，不授给任何客户端角色
REVOKE ALL ON FUNCTION public.rx_claim_branch(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_change_broadcast() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_strip_bucket_change_payload() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_record_change_history(
  integer, text, text, text, text, text, jsonb, jsonb, jsonb, jsonb, text
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_caller_can_edit(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_caller_can_edit_default(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_jsonb_pick(jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_kept_change_logs() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_merge_pending_changes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_walk_needs(integer, integer[], integer[], boolean[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_order_by_needs(integer, integer[], integer[], integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_index_columns(oid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_unique_values(oid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_excluded_rows() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_order_pending_changes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_compare_pushed_rows(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_write_changes(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_edit_time(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_wanted_row(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_hidden_columns(oid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_old_values_differ(regclass, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_text_numbers(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_log_row_change(oid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_push_requests(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_insert_branch_changes(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_push_owner() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_change_fingerprint(text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_change_fingerprint(jsonb) FROM PUBLIC, anon, authenticated;

-- 4. 实时变更通知：Realtime 在加入私有频道时以登录用户身份试读 realtime.messages，有 SELECT 策略才放行。
-- 只建 SELECT 策略、不建 INSERT 策略：广播只由日志插入触发器经 realtime.send 写入，客户端发不了伪造通知。
-- 未分区旧日志继续使用统一频道；分区日志使用带 bucket 的频道，策略只放行 caller buckets 对应的频道。同样每条语句只判一次。
-- 不用 DROP POLICY 重建：在 Supabase 上对 auth / realtime 表做 DROP 类 DDL 可能和 GoTrue 迁移互锁
-- （见 01-rx-system-tables.sql 的触发器一节），已存在时改用 ALTER POLICY 刷新条件
DO $$
DECLARE
  v_policy text := $policy$
    extension = 'broadcast'
    AND (
      topic = 'rx:changes'
      OR (
        topic LIKE 'rx:changes:bucket:%'
        AND pg_catalog.substr(topic, pg_catalog.char_length('rx:changes:bucket:') + 1)
          = ANY((SELECT public.rx_caller_buckets())::text[])
      )
    )
  $policy$;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'realtime' AND tablename = 'messages' AND policyname = 'rx_changes_receive'
  ) THEN
    EXECUTE pg_catalog.format(
      'ALTER POLICY rx_changes_receive ON realtime.messages TO authenticated USING (%s)',
      v_policy
    );
  ELSE
    EXECUTE pg_catalog.format(
      'CREATE POLICY rx_changes_receive ON realtime.messages FOR SELECT TO authenticated USING (%s)',
      v_policy
    );
  END IF;
END $$;

-- 5. 从旧版升级的库要把升级之前的日志照业务表重做一次（US-250），新设备首次同步才跟数据库一致。
-- rx_change_before_rebuild 在就是重做过（新库由 01 建好空的）；补齐脚本留着 rx.completed_tables，是它改了表、后面却没跟着重做；
-- 有分区的表还有没写分区的日志，是升级途中才声明的分区，那些日志要等重做时移走。
-- 没重做也照常推拉，只提醒。要重跑整条命令：单独补跑重做那一份，不知道补齐脚本改过什么
DO $$
BEGIN
  IF pg_catalog.to_regclass('public.rx_change_before_rebuild') IS NULL
    OR COALESCE(NULLIF(pg_catalog.current_setting('rx.completed_tables', true), ''), '[]') <> '[]'
    OR EXISTS (
      SELECT FROM public.rx_sync_entity AS listed
      JOIN pg_catalog.pg_attribute AS held ON held.attrelid = pg_catalog.to_regclass(pg_catalog.format('%I.%I', listed.namespace, listed."tableName"))
        AND held.attname IN ('rx_bucket', 'rxdb_bucket') AND NOT held.attisdropped
      JOIN public.rx_change AS log ON log.namespace = listed.namespace AND log.entity = listed.entity AND log.bucket IS NULL
    ) THEN
    RAISE WARNING 'rx: the change log written before this upgrade has not been rebuilt yet'
      USING HINT = 'run the whole upgrade again, with every script in one transaction: the script of entityTablesSql() before production/rx-change-log-rebuild.sql';
  END IF;
END
$$;

-- 换下来的旧日志（更早的几份名字带时间）客户端都碰不到。01 又跑过一遍的库，它的整库授权也落在这几张表上
DO $$
DECLARE
  v_table text;
BEGIN
  FOR v_table IN
    SELECT relname FROM pg_catalog.pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname ~ '^rx_change_before_rebuild(_[0-9]+)?$'
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', v_table);
  END LOOP;
END
$$;
