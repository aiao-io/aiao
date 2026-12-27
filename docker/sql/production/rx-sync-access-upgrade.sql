-- ============================================
-- AiaoRX 生产增量迁移：日志同步只对已登录身份开放（US-225）
-- ============================================
-- 用途: 已部署旧版参考 SQL 的生产库，补上 01-rx-system-tables.sql 本次新增的系统对象：
--   1. rx_change 的 bucket 列与按区游标索引；
--   2. 分区同步实体登记表 rx_sync_entity；
--   3. 分支所有者表 rx_branch_owner（开 RLS、不建策略，只经 02 的 rx_claim_branch 写入）；
--   4. 把 rx_change 移出 supabase_realtime 发布（变更通知改由 02 的 rx_change_broadcast 发送）；
--   5. 远端变更历史表 rx_change_history（US-229，开 RLS 并 FORCE、不建策略）；
--   6. 远端身份表 rx_backend（单行，02 的 rx_backend_id() 读它）。0.0.28 的参考 SQL 还没有它：
--      从 0.0.28 升级时，本脚本与改名脚本 rx-rename-upgrade.sql 一起把库补齐到 01 的现状；
--   7. 推送日志由服务端按落库的行写（US-250）：rx_change 的 columnTimes 列，rx_change_pending、rx_push_receipt、
--      rx_push_client 三张表（开 RLS、不建策略，只经 02 / 04 的函数读写）。
-- 只动 AiaoRX 自己的对象。升级时不要重跑整份 01：它末尾给开发与测试库用的
--   `GRANT ALL ON ALL TABLES IN SCHEMA public` 会连同 public 下业务表的权限一起放宽，
--   而生产权限脚本只收回 AiaoRX 自己的对象。
-- 执行: 本脚本 → 02 → 04 → 自己的覆盖与补齐脚本 → rx-change-log-rebuild.sql（重做日志）→ 生产权限脚本，
--   按顺序放进同一个事务（psql --single-transaction），任一步失败整批回滚；
--   完整命令见 website/docs/migration/supabase-server-change-log.md。幂等，可重复执行。
-- 回归: rx-adapter-supabase 的 SQL 回归 sync-access-upgrade 与 sync-access-upgrade-atomic。
-- ============================================

-- 要动的表先一次锁齐：public 里自己的表，和别处登记了同步的表。边做边锁的话，正在推送、拉取的请求手里拿着一张、等着另一张，
-- 跟升级互相等死，数据库退掉的多半是升级，整批白做。锁齐之后直到提交，读写这些表的请求都等着。
--
-- 一轮凑不齐就全部放开，让正在用的先走完，再来一轮，一轮比一轮久。头两轮不到一秒，谁都不会被退掉；再往后，跟升级互相等着的
-- 请求等满一秒会被数据库当成死锁（40P01）退掉，推送由客户端自动再推一遍。满一分钟还凑不齐，是有人一直占着，停下来
CREATE OR REPLACE FUNCTION pg_temp.rx_upgrade_lock(p_statement text, p_until timestamptz)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  LOOP
    -- 每次等一秒多：数据库要等满一秒，才会把挡路的自动清理停掉。自己被认成死锁也只是这一次没拿到，已经拿着的不放
    PERFORM set_config('lock_timeout', LEAST(1500, GREATEST(1, 1000 * extract(epoch FROM p_until - clock_timestamp())))::integer::text, true);
    BEGIN
      EXECUTE p_statement;
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF clock_timestamp() >= p_until THEN
        RAISE;
      END IF;
    END;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.rx_upgrade_lock_all()
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_deadline CONSTANT timestamptz := clock_timestamp() + interval '1 minute';
  v_lock_timeout CONSTANT text := current_setting('lock_timeout');
  v_patience interval := '0.2 s';
  v_until timestamptz;
BEGIN
  LOOP
    v_patience := v_patience * 2;
    v_until := LEAST(clock_timestamp() + v_patience, v_deadline);
    BEGIN
      -- 跟推送的次序一样：先业务表，再是日志与历史
      PERFORM pg_temp.rx_upgrade_lock(format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE', wanted.name), v_until)
      FROM (
        SELECT format('%s.%I', rel.relnamespace::regnamespace, rel.relname) AS name FROM pg_class AS rel
        WHERE rel.relkind IN ('r', 'p') AND NOT rel.relispartition AND pg_has_role(rel.relowner, 'USAGE') AND (
          rel.relnamespace = 'public'::regnamespace
          OR rel.oid IN (SELECT tgrelid FROM pg_trigger WHERE tgfoid = to_regprocedure('public.rx_log_change_trigger()'))
        )
        ORDER BY rel.relname IN ('rx_change', 'rx_change_history'), rel.oid DESC
      ) AS wanted;
      -- Supabase 上改哪条策略都会独占 auth.users 等几张表。生产权限脚本要改策略，所以也在这里先拿到
      IF current_setting('supautils.policy_grants', true) <> '' THEN
        PERFORM pg_temp.rx_upgrade_lock('DROP POLICY IF EXISTS rx_upgrade ON public.rx_change', v_until);
      END IF;
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF clock_timestamp() >= v_deadline THEN
        RAISE EXCEPTION USING
          ERRCODE = 'lock_not_available',
          MESSAGE = 'rx: other sessions kept using the tables for a whole minute, nothing was changed',
          HINT = 'Stop the writers and long-running queries (see pg_stat_activity), then run the same command again.';
      END IF;
    END;
    PERFORM pg_sleep(0.05 + 0.2 * random());
  END LOOP;
  PERFORM set_config('lock_timeout', v_lock_timeout, true);
END;
$$;

DO $$ BEGIN PERFORM pg_temp.rx_upgrade_lock_all(); END $$;
DROP FUNCTION pg_temp.rx_upgrade_lock_all(), pg_temp.rx_upgrade_lock(text, timestamptz);

-- 这条命令里登记分区的表（自己的覆盖脚本、补齐脚本），没写分区的旧日志先不删：重做脚本要用，用完移去留底
SELECT set_config('rx.keep_change_log', 'on', true);

-- 重做过日志、函数却是旧版：升级之后又换回旧版用过一阵，没跑退回脚本。那段时间的日志也要重做：存档改名留底，重做脚本就会再做一遍
DO $$
BEGIN
  IF pg_catalog.to_regclass('public.rx_change_before_rebuild') IS NOT NULL AND pg_catalog.strpos((
    SELECT prosrc FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('public.rx_log_change_trigger()')
  ), 'rx:change-writer=1') = 0 THEN
    EXECUTE pg_catalog.format(
      'ALTER TABLE public.rx_change_before_rebuild RENAME TO %I',
      'rx_change_before_rebuild_' || pg_catalog.to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS')
    );
    RAISE NOTICE 'rx: scripts of an earlier version have been run since the change log was rebuilt, it is rebuilt once more';
  END IF;
END $$;

ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "bucket" varchar;

CREATE INDEX IF NOT EXISTS idx_rx_change_bucket_cursor
ON public.rx_change(namespace, entity, "bucket", id);

-- 从最近的往回找一条记录的日志（见 01），代替原来只按记录编号建的那个
CREATE INDEX IF NOT EXISTS idx_rx_change_record ON public.rx_change("entityId", (id + 0));
DROP INDEX IF EXISTS public.idx_rx_change_entity_id;

CREATE TABLE IF NOT EXISTS public.rx_sync_entity (
  namespace varchar NOT NULL,
  entity varchar NOT NULL,
  "tableName" varchar NOT NULL,
  "bucketColumn" varchar,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace, entity)
);

CREATE INDEX IF NOT EXISTS idx_rx_sync_entity_bucket
ON public.rx_sync_entity(namespace, entity, "bucketColumn");

CREATE TABLE IF NOT EXISTS public.rx_branch_owner (
  "branchId" varchar PRIMARY KEY,
  "ownerId" uuid NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);

ALTER TABLE public.rx_branch_owner ENABLE ROW LEVEL SECURITY;

-- 远端身份（与 01 同一份定义）：已有这张表的库什么都不做，身份值不变，客户端的游标照常有效；
-- 没有它的库（0.0.28）在这里生成第一个身份值，客户端升级后第一次同步时绑定它
CREATE TABLE IF NOT EXISTS public.rx_backend (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);

INSERT INTO public.rx_backend DEFAULT VALUES
ON CONFLICT (singleton) DO NOTHING;

-- 远端变更历史（US-229）：与 01 同一份定义。开 RLS 并 FORCE、不建策略，只经 02 的同步触发器与 rx_write_changes 写入，
-- 读取只经 rx_entity_history
CREATE TABLE IF NOT EXISTS public.rx_change_history (
  id bigserial PRIMARY KEY,
  "changeId" integer,
  namespace varchar NOT NULL,
  entity varchar NOT NULL,
  "entityId" varchar NOT NULL,
  bucket varchar,
  type varchar NOT NULL CHECK (type IN ('INSERT', 'UPDATE', 'DELETE')),
  patch jsonb,
  "inversePatch" jsonb,
  "beforeData" jsonb,
  "afterData" jsonb,
  actor uuid,
  role varchar,
  source varchar NOT NULL CHECK (source IN ('trigger', 'push', 'cascade')),
  "clientId" varchar,
  "localId" integer,
  "branchId" varchar NOT NULL DEFAULT 'main',
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rx_change_history_entity
ON public.rx_change_history(namespace, entity, "entityId", id);

ALTER TABLE public.rx_change_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rx_change_history FORCE ROW LEVEL SECURITY;

-- 这里不清理日志：升级时没有任何实体登记为分区实体，已有日志全是未分区旧日志，仍按旧口径对 authenticated 可读。
-- 实体改成分区实体（业务表加 rx_bucket 后调 rx_enable_sync_for_table）时，由登记函数删掉它全部的
-- 未分区历史日志，客户端之后从业务表重建快照。在这里按登记表删会在重跑本脚本时删掉分区实体的日志，
-- 让还没拉到最新变更的客户端永久错过它们。

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'rx_change'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.rx_change;
  END IF;
END $$;

-- 每一列最后一次改的时间（US-250），含义见 01
ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "columnTimes" jsonb;

-- 以下三张表与 01 同一份定义
-- ============================================
-- rx_change_pending 表（推送里收集到的行变化，US-250）
-- ============================================
-- 推送期间同步触发器把每一步行变化记在这里（见 02 的 rx_log_change_trigger），业务写全部做完之后由 rx_write_changes
-- 合成日志与历史并删掉，所以别的事务永远看不到它的行。收集与业务写在同一个子事务里：写入回滚，收集到的跟着回滚。
-- 不写 WAL（UNLOGGED）：行活不过一个事务，崩溃后清空正好；也因此不会被发布到逻辑复制的订阅方。
-- 只经 SECURITY DEFINER 函数读写；开 RLS 且不建任何策略，客户端即便拿到表权限，也读写不了任何一行。
CREATE UNLOGGED TABLE IF NOT EXISTS public.rx_change_pending (
  "txId" xid8 NOT NULL DEFAULT pg_catalog.pg_current_xact_id(),
  seq bigserial NOT NULL,
  "tableId" oid NOT NULL,
  namespace varchar NOT NULL,
  entity varchar NOT NULL,
  "entityId" varchar NOT NULL,
  "beforeData" jsonb,
  "afterData" jsonb,
  actor uuid,
  role varchar,
  -- 推送方自己要写的行，先是设备改它的次序；排好先后以后是排第几
  rank integer NOT NULL DEFAULT 0,
  -- 引用的记录排在它后面才写：这几列先写成 later，排到 "laterRank" 再补上真的
  later jsonb,
  "laterRank" integer,
  -- 原来引用的记录排在它前面就没了：排到 "emptiedRank" 先补一条，把这几列改成 emptied
  emptied jsonb,
  "emptiedRank" integer,
  -- 只进日志、不进历史的行：不是谁改了数据，是升级脚本重做日志时替设备补的
  correction boolean NOT NULL DEFAULT false,
  -- 以下由 rx_compare_pushed_rows 填在推送方自己要写的行上；数据库顺带改的行都是空的
  op varchar,
  requested jsonb,
  wanted jsonb,
  texts text[],
  times jsonb,
  -- 推送的设备接着拉，会被早先的日志盖回旧值的那几列；要删的行会被带回来的，是空数组。没有就是空的
  stale text[],
  -- 要写的行会被早先的日志删掉
  missing boolean,
  "clientId" varchar,
  "localId" integer,
  "transactionId" uuid,
  "createdAt" timestamptz,
  PRIMARY KEY ("txId", seq)
);

ALTER TABLE public.rx_change_pending ENABLE ROW LEVEL SECURITY;

-- ============================================
-- rx_push_receipt 表（推送回执，US-250）
-- ============================================
-- 收下的每条源变更一行，按推送的账号分开记：设备没等到答复重推时靠它认出来，不写第二遍。
-- fingerprint 由哪条记录、哪个分支、什么时候改的算出来（见 04 的 rx_change_fingerprint）；changeId 是答复过的日志号。
-- type 与 entityId 照源变更记，部署方按账号统计推送（例如给删除限流）用得到。
-- 清空日志表等于重建远端，回执跟着清空（见 02 的 rx_rotate_backend_id）。
CREATE TABLE IF NOT EXISTS public.rx_push_receipt (
  "ownerId" varchar NOT NULL,
  "localId" integer NOT NULL,
  fingerprint uuid NOT NULL,
  "changeId" integer NOT NULL,
  type varchar NOT NULL CHECK (type IN ('INSERT', 'UPDATE', 'DELETE')),
  "entityId" varchar NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("ownerId", "localId", fingerprint)
);

ALTER TABLE public.rx_push_receipt ENABLE ROW LEVEL SECURITY;

-- ============================================
-- rx_push_client 表（客户端编号归属，US-250）
-- ============================================
-- 客户端编号按账号分开记：归第一个用它推送的账号，日志里的 clientId 只写推送账号自己名下的。清空日志表时留着。
CREATE TABLE IF NOT EXISTS public.rx_push_client (
  "clientId" varchar PRIMARY KEY,
  "ownerId" varchar NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);

ALTER TABLE public.rx_push_client ENABLE ROW LEVEL SECURITY;
