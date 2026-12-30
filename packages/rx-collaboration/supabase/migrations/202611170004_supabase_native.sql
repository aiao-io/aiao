BEGIN;
-- Supabase 原生读取与实时（ADMIN-US-219）：客户端经 PostgREST 读取 public 下的只读投影，命令事务经 realtime.send()
-- 向私有频道 collab:<团队>:<应用> 广播失效通知，在线状态改由同一频道的 Realtime Presence 承载。
-- 前提：Supabase Realtime 已初始化 realtime schema（realtime.messages、realtime.topic()、realtime.send()）。
-- 全部语句幂等：可在已执行过前四个迁移的库上重复执行，也可在它们之前或之后单独重跑，结果不变。

-- 私有频道名以冒号分隔团队与应用：标识含冒号会让两个工作区的频道名相同，因此一律禁止。
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.workspaces'::regclass AND conname = 'workspaces_topic_safe') THEN
    ALTER TABLE admin_private.workspaces
      ADD CONSTRAINT workspaces_topic_safe CHECK (strpos(team_id, ':') = 0 AND strpos(app_id, ':') = 0);
  END IF;
END $$;

-- 在线状态不写库（Realtime Presence）；版本通知由 Broadcast 承载，版本行不经 Postgres Changes 发布。
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'admin_workspace_versions') THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.admin_workspace_versions;
  END IF;
END $$;

-- 团队页分页（本人任务按创建顺序倒序取一页；PR 的分页索引在 rx_team.pulls 上，见 202612200290_team_storage.sql）
CREATE INDEX IF NOT EXISTS tasks_owner ON admin_private.tasks (team_id, app_id, owner_id, seq);

-- 当前用户能否管理成员：邀请只对管理者可见。与 can_read() 同样以定义者身份读成员表。
CREATE OR REPLACE FUNCTION admin_private.can_manage(wanted_team text, wanted_app text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team
    AND m.app_id = wanted_app AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions))
    AND admin_private.caller_verified()
$$;
REVOKE ALL ON FUNCTION admin_private.can_manage(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_private.can_manage(text, text) TO authenticated;
-- 它的整表写法：用法同 caller_can_read()（202611160001），同样只看成员资格；加上核对之后的条件与 can_manage() 相同
CREATE OR REPLACE FUNCTION admin_private.caller_can_manage()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(pg_catalog.array_agg('team:' || m.team_id || ':app:' || m.app_id), ARRAY[]::text[])
  FROM admin_private.memberships m
  WHERE m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
$$;
REVOKE ALL ON FUNCTION admin_private.caller_can_manage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_private.caller_can_manage() TO authenticated;

-- 只读投影：视图以所有者身份读私有表，可见范围写在视图条件里（等价于 RLS：caller_can_read() 判成员资格、caller_verified() 核对调用者，每条语句至多各一次，通知与回执另限本人，
-- 邀请另限管理者）；security_barrier 保证调用方的筛选条件不会先于这些条件求值而泄露行。
-- 不暴露的列：邀请令牌摘要、请求指纹、初始化密钥、提交内容指纹。
-- 读平台存储的投影与读取函数（工作区行、共享头与共享记录、提交、分支、变更请求、候选、审核与数据模式）自 ADMIN-US-290 阶段 C 起
-- 只在 202612200290_team_storage.sql 里定义一次：它们读 rx_team 的表与 Admin 的附表，附表在那个文件里建。
CREATE OR REPLACE VIEW public.admin_members WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.user_id, m.email, m.permissions, m.generation, m.seq
  FROM admin_private.memberships m
  WHERE m.active
    AND ('team:' || m.team_id || ':app:' || m.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
      AND (SELECT admin_private.caller_verified());
-- 邀请记录（ADMIN-US-290 阶段 M）：邀请在平台的 rx_team.invitations（按团队，令牌只存摘要、不交出），这里按团队接上它的工作区，
-- 列与原来相同；只有这个工作区的成员管理者读得到。邀请列表按 seq 分页读（`reader.ts`），不受 PostgREST 单次行数上限影响。
CREATE OR REPLACE VIEW public.admin_invitations WITH (security_barrier = true) AS
  SELECT w.team_id, w.app_id, i.id, i.email, i.permissions, i.inviter_id, i.version, i.expires_at, i.state,
    i.accepted_by, i.seq
  FROM rx_team.invitations i
  JOIN admin_private.workspaces w ON w.team_id = i.team_id
  WHERE ('team:' || w.team_id || ':app:' || w.app_id) = ANY ((SELECT admin_private.caller_can_manage())::text[])
    AND (SELECT admin_private.caller_verified());
CREATE OR REPLACE VIEW public.admin_threads WITH (security_barrier = true) AS
  SELECT t.team_id, t.app_id, t.id, t.pr_id, t.candidate_id, t.record_id, t.field, t.required, t.resolved,
    t.resolved_candidate_id, t.revision, t.seq
  FROM admin_private.threads t
  WHERE ('team:' || t.team_id || ':app:' || t.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    AND (SELECT admin_private.caller_verified());
CREATE OR REPLACE VIEW public.admin_comments WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.id, c.thread_id, t.pr_id, c.author_id, c.body, c.deleted, c.revision, c.at, c.seq
  FROM admin_private.comments c
  JOIN admin_private.threads t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.id = c.thread_id
  WHERE ('team:' || c.team_id || ':app:' || c.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
    AND (SELECT admin_private.caller_verified());
-- 通知投影的类别与详情两列由 202612020245 追加：这里只在投影还不存在时建出最初的样子，按名称顺序重跑时不把追加的列写回去
-- （CREATE OR REPLACE VIEW 不能删列）
DO $$ BEGIN
  IF to_regclass('public.admin_notifications') IS NULL THEN
    CREATE VIEW public.admin_notifications WITH (security_barrier = true) AS
      SELECT n.team_id, n.app_id, n.id, n.user_id, n.pr_id, n.thread_id, n.candidate_id, n.read, n.at, n.seq
      FROM admin_private.notifications n
      WHERE n.user_id = auth.uid()::text
        AND ('team:' || n.team_id || ':app:' || n.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
          AND (SELECT admin_private.caller_verified());
  END IF;
END $$;
-- 回执：只读本人的、保留期内的（30 天，与 model.ts 的 receiptRetentionMs 一致），不含请求指纹
CREATE OR REPLACE VIEW public.admin_receipts WITH (security_barrier = true) AS
  SELECT o.team_id, o.app_id, o.operation_id, o.result
  FROM admin_private.operations o
  WHERE o.actor_id = auth.uid()::text AND o.at > (extract(epoch FROM now()) * 1000)::bigint - 2592000000
    AND ('team:' || o.team_id || ':app:' || o.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])
      AND (SELECT admin_private.caller_verified());
-- 授权：Supabase 给 public 下新建的视图与函数默认授予 anon / authenticated 全部权限，这里收回，只给登录用户读。
REVOKE ALL ON public.admin_members, public.admin_invitations, public.admin_threads, public.admin_comments,
  public.admin_notifications, public.admin_receipts
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_members, public.admin_invitations, public.admin_threads, public.admin_comments,
  public.admin_notifications, public.admin_receipts
  TO authenticated;

-- 实时改用平台的团队私有频道 rx:team:<团队>（ADMIN-US-290 阶段 E1）：频道的授权在平台的团队 SQL 05 里（按授权快照判定），
-- 阶段 E1 之前的私有频道 collab:<团队>:<应用> 的两条策略与它的判定函数 can_read_topic() 删掉。
-- 先查有没有，有才删：Supabase 上改策略的语句会独占 realtime.messages 与 auth.users，策略不存在也一样。这个文件每次发布都重跑，每次推送又都
-- 用到这两张表，碰上了就是死锁。
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
      AND policyname IN ('admin_collaboration_read', 'admin_collaboration_presence')) THEN
    DROP POLICY IF EXISTS admin_collaboration_read ON realtime.messages;
    DROP POLICY IF EXISTS admin_collaboration_presence ON realtime.messages;
  END IF;
END $$;
DROP FUNCTION IF EXISTS admin_private.can_read_topic(text);

-- PostgREST 重新加载结构缓存，新视图与函数立即可查
NOTIFY pgrst, 'reload schema';
COMMIT;
