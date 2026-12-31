-- ============================================
-- Supabase 系统表初始化脚本
-- ============================================
-- 用途: 创建 AiaoRX 系统所需的表
-- 使用: ./init-db.sh 或在 Supabase SQL Editor 中执行
-- 表名使用 entity tableName（snake_case）
-- ============================================

-- ============================================
-- rx_change 表（变更记录）
-- ============================================
CREATE TABLE IF NOT EXISTS public.rx_change (
  id serial PRIMARY KEY,
  namespace varchar NOT NULL DEFAULT 'public',
  entity varchar NOT NULL,
  "bucket" varchar,
  "entityId" varchar NOT NULL,
  "branchId" varchar DEFAULT 'main',
  type varchar NOT NULL CHECK (type IN ('INSERT', 'UPDATE', 'DELETE')),
  patch jsonb,
  "inversePatch" jsonb,
  "beforeData" jsonb,
  "afterData" jsonb,
  "snapshotComplete" boolean NOT NULL DEFAULT false,
  "transactionId" uuid,
  "localId" integer,
  "clientId" varchar,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "columnTimes" jsonb
);

ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "bucket" varchar;
ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "beforeData" jsonb;
ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "afterData" jsonb;
ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "snapshotComplete" boolean NOT NULL DEFAULT false;
-- 每一列最后一次改的时间（US-250）：{列名: ISO 时间}。一次推送里同一条记录的几次修改合成一条日志，createdAt 是最后一次的；
-- 有列比它早时才写这一项。整项为空、或没列出来的列，都是 createdAt 那一刻改的
ALTER TABLE public.rx_change ADD COLUMN IF NOT EXISTS "columnTimes" jsonb;

UPDATE public.rx_change
SET
  "beforeData" = CASE
    WHEN type = 'DELETE' THEN COALESCE(patch, "inversePatch")
    WHEN type = 'UPDATE' THEN "inversePatch"
    ELSE NULL
  END,
  "afterData" = CASE
    WHEN type = 'INSERT' THEN patch
    WHEN type = 'UPDATE' THEN patch
    ELSE NULL
  END,
  "snapshotComplete" = CASE
    WHEN type = 'INSERT' THEN patch IS NOT NULL
    WHEN type = 'DELETE' THEN COALESCE(patch, "inversePatch") IS NOT NULL
    ELSE false
  END
WHERE NOT "snapshotComplete"
  AND "bucket" IS NULL;

-- 分区日志只保存授权元数据。旧库里已经存在的分区正文不能继续留在日志表中，
-- 否则业务表权限收紧后仍能从日志历史读到敏感列。
UPDATE public.rx_change
SET
  patch = NULL,
  "inversePatch" = NULL,
  "beforeData" = NULL,
  "afterData" = NULL,
  "snapshotComplete" = false
WHERE "bucket" IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rx_change_entity ON public.rx_change(entity);
-- 从最近的往回找一条记录的日志。写成 id + 0，查询也这样写：只有这个索引对得上，规划器不会改用主键，把整张日志倒着翻一遍
CREATE INDEX IF NOT EXISTS idx_rx_change_record ON public.rx_change("entityId", (id + 0));
CREATE INDEX IF NOT EXISTS idx_rx_change_created_at ON public.rx_change("createdAt");
CREATE INDEX IF NOT EXISTS idx_rx_change_branch_id ON public.rx_change("branchId");
CREATE INDEX IF NOT EXISTS idx_rx_change_type ON public.rx_change(type);
CREATE INDEX IF NOT EXISTS idx_rx_change_scope_cursor
ON public.rx_change(namespace, entity, "branchId", id);
CREATE INDEX IF NOT EXISTS idx_rx_change_bucket_cursor
ON public.rx_change(namespace, entity, bucket, id);
WITH duplicate_changes AS (
  SELECT
    id,
    pg_catalog.row_number() OVER (
      PARTITION BY "clientId", "localId"
      ORDER BY id
    ) AS duplicate_order
  FROM public.rx_change
  WHERE "clientId" IS NOT NULL AND "localId" IS NOT NULL
)
DELETE FROM public.rx_change AS change
USING duplicate_changes AS duplicate
WHERE change.id = duplicate.id AND duplicate.duplicate_order > 1;

DROP INDEX IF EXISTS public.idx_rx_change_local_id_client_id;
CREATE UNIQUE INDEX idx_rx_change_local_id_client_id
ON public.rx_change("clientId", "localId")
WHERE "clientId" IS NOT NULL AND "localId" IS NOT NULL;

-- ============================================
-- rx_branch 表（分支管理）
-- ============================================
CREATE TABLE IF NOT EXISTS public.rx_branch (
  id varchar PRIMARY KEY,
  activated boolean DEFAULT false,
  "fromChangeId" integer,
  "lastPushedChangeId" integer,
  "lastPushedAt" timestamptz(3),
  "lastPulledAt" timestamptz(3),
  "parentId" varchar,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now()
);

-- ============================================
-- 插入默认 main 分支
-- ============================================
INSERT INTO public.rx_branch (id, activated)
VALUES ('main', true)
ON CONFLICT (id) DO NOTHING;

-- ============================================
-- rx_branch_owner 表（非 main 分支的所有者，US-225）
-- ============================================
-- 第一个登记或推送某个非 main 分支的已登录用户认领它，之后只有所有者能登记、改写它，或往它推送日志。
-- 单独成表、不给 rx_branch 加列：一次推送会顺带上行从未登记过的祖先分支，认领它们时不能在
-- rx_branch 里造缺父分支的占位行（客户端 syncBranches 会把它当成拓扑错误）。
-- 只经 rx_claim_branch（SECURITY DEFINER，见 02）写入；开 RLS 且不建任何策略，
-- 客户端即便经下文的整库授权拿到表权限，也读写不了任何一行。
CREATE TABLE IF NOT EXISTS public.rx_branch_owner (
  "branchId" varchar PRIMARY KEY,
  "ownerId" uuid NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);

ALTER TABLE public.rx_branch_owner ENABLE ROW LEVEL SECURITY;

-- ============================================
-- rx_sync_entity 表（同步实体注册）
-- ============================================
-- rx_enable_sync_for_table 记录实体名到业务表名的映射，并在 bucketColumn 记下分区列的实际列名
-- （rx_bucket；0.0.30 改名之前建的分区表上是 rxdb_bucket，两个名字都认），不分区时为 NULL。
-- 按区快照需要这个映射，因为实体名不一定等于 PostgreSQL 表名。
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

-- ============================================
-- rx_backend 表（远端身份，单行）
-- ============================================
-- 拉取游标是 rx_change.id，只在同一个库里单调：库重建或变更日志被清空重新计数后，
-- 旧客户端的游标会越过新库的全部 id，拉取静默拉空。客户端经 rx_backend_id() 读这里的 id，
-- 与游标存在一起，每次同步前比对，对不上就停止同步。
-- 库重建时本表跟着重建、生成新 id；TRUNCATE rx_change 时由触发器换新 id（见 02）。
CREATE TABLE IF NOT EXISTS public.rx_backend (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);

INSERT INTO public.rx_backend DEFAULT VALUES
ON CONFLICT (singleton) DO NOTHING;

-- ============================================
-- rx_change_history 表（远端变更历史，US-229）
-- ============================================
-- 每次生效的业务写入一条：完整的前后快照、操作者与来源。与同步日志 rx_change 分开存放：同步日志按区开放读取，
-- 分区日志不带正文；历史只经读取 RPC rx_entity_history 按「调用者当前能否编辑这一行」与列权限开放。
-- 只经 SECURITY DEFINER 的写入点落库：直写时的同步触发器（source = trigger），推送的 rx_write_changes
-- （push；数据库随推送改到的其他行为 cascade）。开 RLS 并 FORCE、不建任何策略：客户端即便经下文的整库授权拿到表权限，
-- 也读写不了任何一行；属主（BYPASSRLS）的 SECURITY DEFINER 函数照常写入。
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

-- rx_change_before_rebuild 表：旧库升级时，重做日志的脚本把换下来的旧日志存在这里，并靠它认出已经重做过。
-- 新库没有旧日志要重做，先建好空的
DO $$
BEGIN
  IF pg_catalog.to_regclass('public.rx_change_before_rebuild') IS NULL AND NOT EXISTS (SELECT 1 FROM public.rx_change) THEN
    CREATE TABLE public.rx_change_before_rebuild (LIKE public.rx_change);
    ALTER TABLE public.rx_change_before_rebuild ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;

-- ============================================
-- 自动更新 updatedAt 触发器
-- ============================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW."updatedAt" = now();
  RETURN NEW;
END;
$$ language 'plpgsql';

-- 幂等重建触发器必须用 `CREATE OR REPLACE TRIGGER`（PG 14+），不能用
-- `DROP TRIGGER IF EXISTS` + `CREATE TRIGGER`：
--
-- 在 Supabase 的库里，`DROP TRIGGER IF EXISTS x ON t` 会对**全库**的
-- auth.* / realtime.* 表加 AccessExclusiveLock（实测 19 张：16 张 auth 表 +
-- realtime.messages/subscription + 目标表），而且触发器根本不存在、只打一行
-- NOTICE 跳过时也照加不误。本脚本跑在 `docker compose up -d` 之后，此刻 GoTrue
-- 正在并发跑它那 69 个建表迁移（auth.users / auth.sessions / auth.refresh_tokens
-- …），两边的加锁顺序一反就是 `ERROR: deadlock detected` —— CI 的
-- `e2e (supabase remote)` 间歇性挂在这一行，runner 越慢命中率越高。
--
-- `CREATE OR REPLACE TRIGGER` 同样幂等，但只锁目标表（ShareRowExclusiveLock），
-- 实测对 auth.*/realtime.* 零加锁，物理上不可能和 GoTrue 迁移互锁。
CREATE OR REPLACE TRIGGER update_rx_change_updated_at
BEFORE UPDATE ON public.rx_change
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE OR REPLACE TRIGGER update_rx_branch_updated_at
BEFORE UPDATE ON public.rx_branch
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================
-- 日志表不进 Supabase Realtime 发布（US-225）
-- ============================================
-- 变更通知改由日志插入触发器经 realtime.send 发只带元数据的广播（见 02 的 rx_change_broadcast）。
-- 日志表留在 supabase_realtime 发布里，订阅 postgres_changes 的客户端仍会收到带 patch 的完整行，
-- 所以旧版本加进去的 rx_change 在这里移出。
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

-- ============================================
-- 禁用 RLS 并授权（仅测试环境）
-- ============================================
-- 下面的整库授权作用于 public 下此刻已有的全部表，包括业务表。已有业务表的生产库不要重跑本文件：
-- 生产权限脚本只收回 AiaoRX 自己的对象，放宽的业务表权限收不回来。升级走增量脚本
-- （如 production/rx-sync-access-upgrade.sql），见 website/docs/migration/。
ALTER TABLE IF EXISTS public.rx_change DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.rx_branch DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.rx_backend DISABLE ROW LEVEL SECURITY;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
