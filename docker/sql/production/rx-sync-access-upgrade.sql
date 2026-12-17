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
--      从 0.0.28 升级时，本脚本与改名脚本 rx-rename-upgrade.sql 一起把库补齐到 01 的现状。
-- 只动 AiaoRX 自己的对象。升级时不要重跑整份 01：它末尾给开发与测试库用的
--   `GRANT ALL ON ALL TABLES IN SCHEMA public` 会连同 public 下业务表的权限一起放宽，
--   而生产权限脚本只收回 AiaoRX 自己的对象。
-- 执行: 与 02、04、生产权限脚本按顺序放进同一个事务（psql --single-transaction），任一步失败整批回滚；
--   完整命令见 website/docs/migration/supabase-sync-access.md。幂等，可重复执行。
-- 回归: rx-adapter-supabase 的 SQL 回归 sync-access-upgrade 与 sync-access-upgrade-atomic。
-- ============================================

ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "bucket" varchar;

CREATE INDEX IF NOT EXISTS idx_rx_change_bucket_cursor
ON public.rx_change(namespace, entity, "bucket", id);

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

-- 远端变更历史（US-229）：与 01 同一份定义。开 RLS 并 FORCE、不建策略，只经 02 的同步触发器与 04 的
-- rx_insert_changes 写入，读取只经 rx_entity_history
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
