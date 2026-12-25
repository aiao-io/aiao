-- ============================================
-- 安装集加入平台的日志同步 SQL（ADMIN-US-281）：分区函数的覆盖与登记同步的辅助步骤
-- ============================================
-- Admin 的库按安装清单先装平台的日志同步 SQL（docker/sql 的 01、02、04 与生产权限脚本），再装全部产品迁移
-- （协作包 src/server/install.ts）。库里只有 Admin 一个部署方，所以按平台的扩展方式覆盖三个函数，各只有一处定义：
-- - 授权函数 rx_caller_grants()：在 202611290001 里（ADMIN-US-224 生成团队 × 应用的作用域，ADMIN-US-290 阶段 A 紧随其后的
--   202611290001_team_grants.sql 另加团队的作用域）；
-- - 分区函数 rx_caller_buckets()：在本迁移里。平台的分区日志、快照与私有频道都按它判定调用者能读哪些分区；
-- - 变更历史的编辑判定 rx_caller_can_edit()：在 202612130286 里（订单副本的变更历史不对用户开放）。
--
-- 平台 SQL 重跑之后三个函数都回到平台默认（02 换回分区函数，04 换回授权函数与编辑判定）。这一段不是只少权限：成员失去工作台的
-- 授权与分区，但平台默认的授权函数不核对邮箱验证，邮箱未验证的账号拿到自己个人分区的读写（能写购物车）；平台默认的编辑判定把
-- 订单副本的变更历史交给用户，看得到处理订单的成员。所以安装步骤升级时在平台 SQL 的同一个事务里按原样重建这三个函数
-- （install.ts），提交之后不会出现平台默认的版本，之后再全量重跑产品迁移；手工只跑平台 SQL 的部署方要紧接着重跑产品迁移。
--
-- 分区键就是作用域键 team:<团队 ID>:app:<应用 ID>，与授权函数同口径（成员启用、带 read、邮箱已验证）。授权函数另给的团队作用域
-- team:<团队>（ADMIN-US-290 阶段 A，平台的团队读取与团队私有频道认它）不是日志同步的分区，不列进来：分区只取团队 × 应用的键。
-- 必须用 plpgsql 并让访客先返回：授权函数不给访客执行权，写成 SQL 函数时访客调用分区函数会直接得到权限错误，
-- 分区日志的读策略随之对访客报错，访客连 public 分区也读不到。可重复执行。
BEGIN;

CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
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

-- ============================================
-- 登记同步的辅助步骤（ADMIN-US-281 AC#8、AC#14）
-- ============================================
-- 平台的 rx_enable_sync_for_table() 每次调用都更新登记表的时间，对分区表还会把这个实体已有的日志整批 UPDATE 一遍
-- （日志表的更新触发器随之改写每一行的时间戳）。产品迁移每次发布都全量重跑，直接调用它的话每次发布都会重写一遍
-- 全部历史日志。所以产品迁移给一张表登记同步一律经 ensure_sync_registration()：
-- - 没有登记过：照常登记；
-- - 登记表里的映射（表名）、分区列与表上的两个同步触发器都与预期一致：什么都不做；
-- - 登记过而有偏差：失败并逐项指出偏差，不自动重新登记。确认之后由部署方显式执行 repair_sync_registration()。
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

-- 显式的修复步骤：按平台的登记函数重新登记（会更新登记时间、按分区实体整理已有日志）。只由部署方在确认偏差之后手工执行。
CREATE OR REPLACE FUNCTION admin_private.repair_sync_registration(p_table text, p_entity text)
RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.rx_enable_sync_for_table(p_table, 'public', p_entity);
END
$$;
REVOKE ALL ON FUNCTION admin_private.repair_sync_registration(text, text) FROM PUBLIC;

-- ============================================
-- 日志只在主干上（安全评审：任何登录账号都能经平台的推送入口往非主干分支的日志里写 public 分区）
-- ============================================
-- 平台对非主干分支的日志只核对分区可读，而分区函数把 public 交给每个会话：任何登录账号（含邮箱未验证的）都能经推送入口往
-- public 分区追加日志、触发广播，绕过购物车的写入频率上限去占全库的日志锁。Admin 的日志同步实体（公开商品、订单、购物车、订单副本）
-- 都只在主干上，所以产品在日志表上挂一个拒绝非主干分支的触发器；平台 SQL 不改。
CREATE OR REPLACE FUNCTION admin_private.reject_branch_log()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'log branches other than main are not used by this deployment' USING ERRCODE = '42501';
END
$$;
REVOKE ALL ON FUNCTION admin_private.reject_branch_log() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER admin_reject_branch_log BEFORE INSERT OR UPDATE ON public.rx_change
  FOR EACH ROW WHEN (NEW."branchId" IS DISTINCT FROM 'main') EXECUTE FUNCTION admin_private.reject_branch_log();

-- 推送入口写下的日志只收调用者自己的购物车（安全评审复核）：平台的推送对「删除一条不存在的行」照样记日志，实体与分区取自客户端，
-- 任何登录账号都能借它往 public、别的工作台或别人的个人分区写一条删除，让拉取主干的客户端删掉还在的商品或订单。推送期间
-- （rx_mutations 在事务内设置 rx.sync_enabled）写下的日志，Admin 只认一种：public 命名空间的 CartItem、调用者自己的 user: 分区。
-- 数据库自己的触发器与命令写下的日志不经推送，不受影响。
-- 推送写下的删除计入购物车的写入次数（与增改共用每分钟的上限）：
-- - 真的删掉了一行：购物车表上的删除触发器（202612130285 的 count_cart_delete）在业务写里数过、超限时按记录拒绝，这里按事务级设置
--   admin.cart_counted_deletes 跳过，不再数一次；
-- - 删的行已经不在（空删除）：不改任何数据，平台照样当成功并在推送的最后一步记日志，这一步已经没法按记录拒绝，只能整批失败。
--   这里照样计数，但只有窗里的次数超过「每分钟上限加行数上限」才拒绝：合法的客户端一批里最多只有行数上限那么多条已经不在
--   服务端的行，按记录计数的增删改又在每分钟上限处就被拒，碰不到这条线；只有反复推空删除刷日志才会走到。
CREATE OR REPLACE FUNCTION admin_private.guard_pushed_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_limit integer;
  v_writes integer;
BEGIN
  IF pg_catalog.current_setting('rx.sync_enabled', true) IS NULL
    OR pg_catalog.current_setting('rx.sync_enabled', true) NOT IN ('true', 'false') THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL OR NEW.namespace IS DISTINCT FROM 'public' OR NEW.entity IS DISTINCT FROM 'CartItem'
    OR NEW.bucket IS DISTINCT FROM 'user:' || auth.uid()::text THEN
    RAISE EXCEPTION 'pushed changes may only touch the caller''s own cart' USING ERRCODE = '42501';
  END IF;
  IF NEW.type = 'DELETE' AND pg_catalog.to_regprocedure('admin_private.tally_cart_write(uuid)') IS NOT NULL
    AND pg_catalog.strpos(
      COALESCE(pg_catalog.current_setting('admin.cart_counted_deletes', true), ''), ',' || NEW."entityId" || ','
    ) = 0 THEN
    EXECUTE 'SELECT max_writes_per_minute + max_rows FROM admin_private.cart_limits WHERE singleton' INTO v_limit;
    v_writes := admin_private.tally_cart_write(auth.uid());
    IF v_writes > v_limit THEN
      RAISE EXCEPTION 'cart deletes of missing rows are limited to % per minute', v_limit
        USING ERRCODE = '42501', DETAIL = 'cart-rate';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION admin_private.guard_pushed_log() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER admin_guard_pushed_log BEFORE INSERT ON public.rx_change
  FOR EACH ROW EXECUTE FUNCTION admin_private.guard_pushed_log();

COMMIT;
