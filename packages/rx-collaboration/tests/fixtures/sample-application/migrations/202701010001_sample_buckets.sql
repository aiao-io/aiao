-- ============================================
-- 示例应用：分区函数，与登记日志的两个辅助函数
-- ============================================
-- 协作包自己的用例拿它当「带自己迁移的应用」。安装在协作包的全部迁移之后按文件名执行这个目录，每次安装都从头执行一遍，所以每个文件都能重复执行。
-- 每个文件恰好一个事务，COMMIT 之前跑一次读取权限的核对：有函数或视图读了成员数据却不看邮箱验证，这个文件就整个回滚。
BEGIN;

-- 平台的分区函数只给公开分区与本人的分区。这里再加上调用者能读的工作台，按工作台分区的表才读得到
CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- 访客没有授权函数的执行权，先返回
  IF auth.uid() IS NULL THEN
    RETURN ARRAY['public']::text[];
  END IF;
  RETURN ARRAY['public', 'user:' || auth.uid()::text]::text[] || ARRAY(
    SELECT g.scope FROM public.rx_caller_grants() AS g
    WHERE g.scope LIKE 'team:%:app:%' AND 'read' = ANY(g.permissions) ORDER BY 1
  );
END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_buckets() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rx_caller_buckets() TO anon, authenticated;

-- 迁移每次安装都重跑，所以经它登记日志：没登记过才登记，一致时什么都不做，有偏差就停下并写明是哪一项
CREATE OR REPLACE FUNCTION admin_private.ensure_sync_registration(p_table text, p_entity text)
RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_relation regclass := pg_catalog.to_regclass(pg_catalog.format('public.%I', p_table));
  v_table text;
  v_bucket text;
  v_expected_bucket text;
  v_has_updated_at boolean;
  v_args bytea;
  v_problems text[] := ARRAY[]::text[];
BEGIN
  IF v_relation IS NULL THEN
    RAISE EXCEPTION 'sync registration: table public.% does not exist', p_table USING ERRCODE = '42P01';
  END IF;
  SELECT 'rx_bucket' FROM pg_catalog.pg_attribute
    WHERE attrelid = v_relation AND attname = 'rx_bucket' AND attnum > 0 AND NOT attisdropped
    INTO v_expected_bucket;
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = v_relation AND attname = 'updatedAt' AND attnum > 0 AND NOT attisdropped
  ) INTO v_has_updated_at;
  SELECT e."tableName", e."bucketColumn" FROM public.rx_sync_entity e
    WHERE e.namespace = 'public' AND e.entity = p_entity
    INTO v_table, v_bucket;
  IF NOT FOUND THEN
    PERFORM public.rx_enable_sync_for_table(p_table, 'public', p_entity);
    RETURN 'registered';
  END IF;
  IF v_table IS DISTINCT FROM p_table THEN
    v_problems := v_problems || pg_catalog.format('映射：实体 %s 登记的表是 %s，预期 %s', p_entity, v_table, p_table);
  END IF;
  IF v_bucket IS DISTINCT FROM v_expected_bucket THEN
    v_problems := v_problems || pg_catalog.format(
      '分区列：登记为 %s，表上%s', COALESCE(v_bucket, '无'),
      CASE WHEN v_expected_bucket IS NULL THEN '没有 rx_bucket' ELSE '有 rx_bucket' END
    );
  END IF;
  -- 日志触发器：AFTER INSERT OR UPDATE OR DELETE，逐行，参数是（命名空间，实体名）
  v_args := pg_catalog.convert_to('public', 'UTF8') || '\x00'::bytea || pg_catalog.convert_to(p_entity, 'UTF8') || '\x00'::bytea;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = v_relation AND t.tgname = 'rx_sync_trigger' AND NOT t.tgisinternal
      AND t.tgfoid = 'public.rx_log_change_trigger()'::regprocedure AND t.tgenabled <> 'D'
      AND t.tgtype = 29 AND t.tgargs = v_args
  ) THEN
    v_problems := v_problems || pg_catalog.format('触发器：public.%s 上没有生效的 rx_sync_trigger（或参数不是 public、%s）', p_table, p_entity);
  END IF;
  -- 时间戳触发器：表有 updatedAt 时 BEFORE UPDATE 逐行
  IF v_has_updated_at AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = v_relation AND t.tgname = 'rx_timestamp_trigger' AND NOT t.tgisinternal
      AND t.tgfoid = 'public.rx_update_timestamp_trigger()'::regprocedure AND t.tgenabled <> 'D' AND t.tgtype = 19
  ) THEN
    v_problems := v_problems || pg_catalog.format('触发器：public.%s 上没有生效的 rx_timestamp_trigger', p_table);
  END IF;
  IF pg_catalog.cardinality(v_problems) > 0 THEN
    RAISE EXCEPTION 'sync registration of % deviates: %', p_entity, pg_catalog.array_to_string(v_problems, '; ')
      USING ERRCODE = '55000',
        HINT = pg_catalog.format('确认偏差之后执行 SELECT admin_private.repair_sync_registration(%L, %L)', p_table, p_entity);
  END IF;
  RETURN 'unchanged';
END
$$;
REVOKE ALL ON FUNCTION admin_private.ensure_sync_registration(text, text) FROM PUBLIC;

-- 确认偏差之后由部署方手工执行：照平台的登记函数重新登记
CREATE OR REPLACE FUNCTION admin_private.repair_sync_registration(p_table text, p_entity text)
RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.rx_enable_sync_for_table(p_table, 'public', p_entity);
END
$$;
REVOKE ALL ON FUNCTION admin_private.repair_sync_registration(text, text) FROM PUBLIC;

DO $$
DECLARE
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = 'Decide in a function with admin_private.can_read(), in a view or policy with admin_private.caller_can_read() plus admin_private.caller_verified(), or call admin_private.caller_verified() in the condition';
  END IF;
END $$;

COMMIT;
