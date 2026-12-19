BEGIN;
-- 协作命令入口（Supabase Edge Function 或 Node 服务）专用的数据库角色（ADMIN-US-220）：只授予命令事务用到的表与列的权限、
-- 各表上只对它生效的行级策略，以及向协作私有频道广播的定义者函数。它不是超级用户，不能绕过行级安全，不能建表、改表或改行级策略，
-- 没有 auth、storage、realtime 等其他 schema 的权限，读不到初始化密钥（workspaces.bootstrap_key），也不能新建工作区——
-- 初始化与迁移仍以迁移所有者（Supabase 的 postgres 角色）执行。
-- 迁移只建 NOLOGIN、无口令的角色：口令与登录权由部署步骤设置（ALTER ROLE admin_collaboration WITH LOGIN PASSWORD …，
-- 见协作包 README 的「只部署 Supabase」），口令只出现在那一步与函数环境的 ADMIN_DATABASE_URL 里，不写进任何迁移。
-- 全部语句幂等：可在已执行过前五个迁移的库上重复执行，结果不变；每次先收回该角色的表权限再按下文授予，权限不会累积。

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_collaboration') THEN
    CREATE ROLE admin_collaboration NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA admin_private FROM admin_collaboration;
REVOKE ALL ON public.shared_records, public.admin_shared, public.admin_audit, public.admin_changes,
  public.admin_workspace_versions FROM admin_collaboration;
-- schema 的使用权同样先收回再授予：202611160001 重跑时会先收回再授予 authenticated 的使用权，ACL 里的顺序随之变化；
-- 这里收回再授予，重跑后的 ACL 与第一次执行逐项相同（ADMIN-US-217 AC#1 的结构导出比对发现）
REVOKE ALL ON SCHEMA admin_private FROM admin_collaboration;
GRANT USAGE ON SCHEMA admin_private TO admin_collaboration;

-- 治理行：命令只读名称、初始化归属与两个版本号，只改两个版本号（行锁 FOR SHARE / FOR UPDATE 要求对至少一列有 UPDATE 权限）；
-- 初始化密钥不授予，新建工作区只由初始化以迁移所有者执行
GRANT SELECT (team_id, app_id, name, initial_admin_id, schema_version, policy_version),
  UPDATE (schema_version, policy_version) ON admin_private.workspaces TO admin_collaboration;
-- 引用、PR、讨论、评论与通知：命令读取、新增并按差异改写
GRANT SELECT, INSERT, UPDATE ON admin_private.refs, admin_private.prs, admin_private.threads,
  admin_private.comments, admin_private.notifications TO admin_collaboration;
-- 成员（ADMIN-US-290 阶段 M）：成员与邀请只经平台的 rx_team_* RPC 写，命令只读成员的兼容视图（引擎锁成员行经定义者函数
-- admin_private.lock_members()，202612190290）；成员的分支用量按条件累加，读取、新增与改写用量两列，不删除
GRANT SELECT ON admin_private.memberships TO admin_collaboration;
GRANT SELECT, INSERT, UPDATE ON admin_private.member_usage TO admin_collaboration;
-- 只追加的表：策略、数据模式、任务元数据、候选、审核、提交与字段级变更，不能改写也不能删除
GRANT SELECT, INSERT ON admin_private.policies, admin_private.schemas, admin_private.tasks, admin_private.candidates,
  admin_private.reviews, admin_private.commits, admin_private.commit_changes TO admin_collaboration;
-- 回执：过期清理要删除并先对待删的行加锁（FOR UPDATE SKIP LOCKED 要求 UPDATE 权限），因此只多授予 at 一列的 UPDATE
GRANT SELECT, INSERT, DELETE, UPDATE (at) ON admin_private.operations TO admin_collaboration;
-- 共享记录的键索引与共享记录：只有合并事务与数据模式登记改写它们
GRANT SELECT, INSERT, DELETE ON admin_private.record_keys TO admin_collaboration;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shared_records TO admin_collaboration;
-- 公开投影的写入：共享头与版本行只改对应列，审计与逐记录变更日志只追加
GRANT SELECT, UPDATE (head) ON public.admin_shared TO admin_collaboration;
GRANT SELECT, UPDATE (revision, audit_count) ON public.admin_workspace_versions TO admin_collaboration;
GRANT INSERT ON public.admin_audit, public.admin_changes TO admin_collaboration;
-- 之后的迁移在 admin_private 里建、授予专用角色的表：上面的 REVOKE ALL ON ALL TABLES 也收回了它们的权限。按名称顺序重跑全部迁移时
-- 在这同一个事务里授回（与建表的迁移逐项相同），命令入口在重跑期间不失去权限；第一次执行时这些表还不存在，跳过。
-- 之后的迁移再建这样的表时在这里补一段（service-role.integration.spec.ts 单独重跑本文件后比对专用角色的全部表与列权限）。
DO $$ BEGIN
  -- 分支的可变状态（ADMIN-US-253，202612050253_branch_states）
  IF to_regclass('admin_private.task_states') IS NOT NULL THEN
    GRANT SELECT, INSERT, UPDATE (name, owner_id, archived_at, deleted_at, revision, changed_at, changed_by)
      ON admin_private.task_states TO admin_collaboration;
  END IF;
  -- 配额覆盖值与用量（ADMIN-US-248，202612070248_quota）：工作区行两列的列级 SELECT，版本行用量两列的 UPDATE
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'admin_private' AND table_name = 'workspaces' AND column_name = 'quota_versions'
  ) THEN
    GRANT SELECT (quota_versions, quota_storage) ON admin_private.workspaces TO admin_collaboration;
    GRANT UPDATE (mainline_versions, storage_bytes) ON public.admin_workspace_versions TO admin_collaboration;
  END IF;
  -- 分支移交与审核资格名单（ADMIN-US-254，202612060254_branch_transfer）：状态行上新加的五列
  IF EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('admin_private.task_states') AND attname = 'past_owners' AND NOT attisdropped) THEN
    GRANT UPDATE (past_owners, version_authors, transfer_to, transfer_by, transfer_at)
      ON admin_private.task_states TO admin_collaboration;
  END IF;
  -- 接替比对（ADMIN-US-257 步骤三，202612070257_succession_trace）：只追加
  IF to_regclass('admin_private.task_comparisons') IS NOT NULL THEN
    GRANT SELECT, INSERT ON admin_private.task_comparisons TO admin_collaboration;
  END IF;
END $$;

-- 行级策略：这些表都开着 RLS，原有策略只给 authenticated 读；专用角色不能绕过 RLS，需要自己的策略才能读写行。
-- 策略只对它生效（TO admin_collaboration），不改变 anon / authenticated 的可见范围；能做什么仍由上面的表与列权限决定。
-- 成员的兼容视图不在里面（视图不能建策略，它以所有者身份读平台的成员表）。
DO $$
DECLARE
  target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'admin_private.workspaces', 'admin_private.member_usage', 'admin_private.policies', 'admin_private.schemas',
    'admin_private.tasks', 'admin_private.refs', 'admin_private.prs', 'admin_private.candidates',
    'admin_private.reviews', 'admin_private.threads', 'admin_private.comments', 'admin_private.notifications',
    'admin_private.operations', 'admin_private.commits', 'admin_private.commit_changes',
    'admin_private.record_keys', 'public.shared_records', 'public.admin_shared', 'public.admin_audit',
    'public.admin_changes', 'public.admin_workspace_versions'
  ]::regclass[] LOOP
    EXECUTE format('DROP POLICY IF EXISTS admin_collaboration_service ON %s', target);
    EXECUTE format(
      'CREATE POLICY admin_collaboration_service ON %s TO admin_collaboration USING (true) WITH CHECK (true)', target
    );
  END LOOP;
END $$;

-- 广播：realtime schema 的使用权只属于 Supabase 内置角色，迁移所有者也不能转授，专用角色因此经这个定义者函数广播。
-- 它以所有者身份调用 realtime.send()，只接受协作私有频道 collab:<团队>:<应用> 与 changed / revoked 两类事件，其余一律报错；
-- 发出的仍是私有频道上的 Broadcast 消息，与命令事务同一个事务，回滚则不发。
CREATE OR REPLACE FUNCTION admin_private.broadcast(payload jsonb, event text, topic text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF topic IS NULL OR topic !~ '^collab:[^:]+:[^:]+$' OR event IS NULL OR event NOT IN ('changed', 'revoked') THEN
    RAISE EXCEPTION 'admin_private.broadcast only sends collaboration invalidations' USING ERRCODE = '42501';
  END IF;
  PERFORM realtime.send(payload, event, topic, true);
END $$;
REVOKE ALL ON FUNCTION admin_private.broadcast(jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_private.broadcast(jsonb, text, text) TO admin_collaboration;
COMMIT;
