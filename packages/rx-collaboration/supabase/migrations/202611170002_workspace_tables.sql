BEGIN;
-- 工作区整行 JSONB 拆表（ADMIN-US-218 切片 D）：治理行只剩名称与初始化归属，任务、讨论、评论、通知、回执各自成表，命令只读写它涉及的行。
-- 成员与邀请自 ADMIN-US-290 阶段 M 起在平台的 rx_team.members / rx_team.invitations（成员表是 202611160001 的兼容视图），这里只有成员的
-- 分支用量。共享数据、提交、引用、PR、候选、审核与工作台的规则和 schema 自阶段 C 起在 rx_team（团队 SQL 06、07，构建计划 §3.1）：这里的
-- Admin 表直接以外键指向它们（任务的起点指向 rx_team.commits，讨论与通知指向 rx_team.pulls 与 rx_team.candidates），Admin 在平台上缺的
-- 那几列另在附表里（202612200290_team_storage.sql）。安装清单先装团队 SQL，再装产品迁移，被引用的表此时都已在。
-- 锁顺序随平台（构建计划 §6）：团队行 FOR NO KEY UPDATE → 用到的成员行 FOR SHARE → PR 行 FOR NO KEY UPDATE → 引用（事务级咨询锁）
-- → Admin 的行 → 版本行（每个写事务的最后一步）。外键对被引用的行取 KEY SHARE，与平台的 FOR NO KEY UPDATE 不冲突。
-- 全部语句幂等：可在已执行过 202611160001 的库上重复执行，也不改写它会重建的对象（成员视图与 can_read() 保持原名原义）。
-- 阶段 C 从零重建（D-31、D-42 第 4 项）：阶段 C 之前装的库安装步骤以起点 pre-team-storage 拒绝，不在这里改表。

-- 治理行：命令只读它，从不改写（数据模式版本与规则版本在平台的工作台行上：rx_team.workbenches 的 schema_version 与 policy_revision）。
-- 修订号不在这里（见 admin_workspace_versions）。
ALTER TABLE admin_private.workspaces ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT '';
ALTER TABLE admin_private.workspaces ADD COLUMN IF NOT EXISTS bootstrap_key text NOT NULL DEFAULT '';
ALTER TABLE admin_private.workspaces ADD COLUMN IF NOT EXISTS initial_admin_id text NOT NULL DEFAULT '';
-- 产品尚未部署，旧的整行状态不迁移，直接删除
ALTER TABLE admin_private.workspaces DROP COLUMN IF EXISTS state;

-- 成员的分支用量（ADMIN-US-248 的成员份额，ADMIN-US-290 阶段 M）：成员表变成兼容视图（202611160001）之后，按工作区的计数单独成表，
-- 一名成员在一个工作区一行；用量两列由 202612070248 的配额模板加上，引擎按条件累加（INSERT … ON CONFLICT DO UPDATE … WHERE）。
CREATE TABLE IF NOT EXISTS admin_private.member_usage (
  team_id text NOT NULL,
  app_id text NOT NULL,
  user_id text NOT NULL,
  PRIMARY KEY (team_id, app_id, user_id),
  FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);

-- 任务的不可变元数据（名称、所有者、共同起点、另存来源）；任务头在平台的引用 rx_team.refs（tasks/<任务 ID>）。
CREATE TABLE IF NOT EXISTS admin_private.tasks (
  team_id text NOT NULL,
  app_id text NOT NULL,
  id text NOT NULL,
  name text NOT NULL,
  owner_id text NOT NULL,
  base text,
  origin_task_id text,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, id),
  FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id),
  FOREIGN KEY (team_id, app_id, base) REFERENCES rx_team.commits(team_id, app_id, commit_id),
  FOREIGN KEY (team_id, app_id, origin_task_id) REFERENCES admin_private.tasks(team_id, app_id, id)
);

-- 讨论线程与字段定位；评论单独成行，按 seq 保持顺序。线程挂在平台的 PR 上，锚定与解决时的候选是平台的候选。
CREATE TABLE IF NOT EXISTS admin_private.threads (
  team_id text NOT NULL,
  app_id text NOT NULL,
  id text NOT NULL,
  pr_id text NOT NULL,
  candidate_id text,
  record_id text,
  field text,
  required boolean NOT NULL,
  resolved boolean NOT NULL,
  resolved_candidate_id text,
  revision integer NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, id),
  FOREIGN KEY (team_id, app_id, pr_id) REFERENCES rx_team.pulls(team_id, app_id, pull_id),
  FOREIGN KEY (team_id, app_id, candidate_id) REFERENCES rx_team.candidates(team_id, app_id, candidate_id),
  FOREIGN KEY (team_id, app_id, resolved_candidate_id) REFERENCES rx_team.candidates(team_id, app_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS threads_pr ON admin_private.threads (team_id, app_id, pr_id, seq);
CREATE TABLE IF NOT EXISTS admin_private.comments (
  team_id text NOT NULL,
  app_id text NOT NULL,
  id text NOT NULL,
  thread_id text NOT NULL,
  author_id text NOT NULL,
  body text NOT NULL,
  deleted boolean NOT NULL,
  revision integer NOT NULL,
  at bigint NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, id),
  FOREIGN KEY (team_id, app_id, thread_id) REFERENCES admin_private.threads(team_id, app_id, id)
);
CREATE INDEX IF NOT EXISTS comments_thread ON admin_private.comments (team_id, app_id, thread_id, seq);

-- 站内通知：只追加，加已读标记；按接收者分页读取。变更请求类的通知指向平台的 PR 与候选。
CREATE TABLE IF NOT EXISTS admin_private.notifications (
  team_id text NOT NULL,
  app_id text NOT NULL,
  id text NOT NULL,
  user_id text NOT NULL,
  pr_id text NOT NULL,
  thread_id text,
  candidate_id text,
  read boolean NOT NULL,
  at bigint NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, id),
  FOREIGN KEY (team_id, app_id, pr_id) REFERENCES rx_team.pulls(team_id, app_id, pull_id),
  FOREIGN KEY (team_id, app_id, candidate_id) REFERENCES rx_team.candidates(team_id, app_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS notifications_user ON admin_private.notifications (team_id, app_id, user_id, seq);

-- 幂等回执：保留 30 天，按 at 有界清理；同一操作 ID 在保留期内重试返回原结果。
CREATE TABLE IF NOT EXISTS admin_private.operations (
  team_id text NOT NULL,
  app_id text NOT NULL,
  operation_id text NOT NULL,
  actor_id text NOT NULL,
  fingerprint text NOT NULL,
  result jsonb NOT NULL,
  at bigint NOT NULL,
  PRIMARY KEY (team_id, app_id, operation_id),
  FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE INDEX IF NOT EXISTS operations_age ON admin_private.operations (team_id, app_id, at);

-- 审计成为唯一的审计存储（只追加，不删除）：seq 给出写入顺序，pr_id / thread_id 供按 PR、按线程分页。
ALTER TABLE public.admin_audit ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY;
-- 标识列由数据库自己取号，写入的角色不用有序列的权限。Supabase 的默认权限会把新序列授给这两个角色，宿主收掉默认权限的库又没有：写死才处处一样
REVOKE ALL ON SEQUENCE public.admin_audit_seq_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE public.admin_audit ADD COLUMN IF NOT EXISTS pr_id text;
ALTER TABLE public.admin_audit ADD COLUMN IF NOT EXISTS thread_id text;
CREATE INDEX IF NOT EXISTS admin_audit_order ON public.admin_audit (team_id, app_id, seq);
CREATE INDEX IF NOT EXISTS admin_audit_pr ON public.admin_audit (team_id, app_id, pr_id, seq) WHERE pr_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_audit_thread ON public.admin_audit (team_id, app_id, thread_id, seq)
  WHERE thread_id IS NOT NULL;

-- 版本行：全局修订号与审计条数，每个写事务在提交前的最后一步加一；版本变化的通知自 202611170004 起由命令事务经
-- Realtime Broadcast（realtime.send()）下发，版本行不再经 Postgres Changes 发布。
-- 写事务之间只在这最后一步排队（持锁时间只覆盖提交本身），其余步骤按各自涉及的行并行。
ALTER TABLE public.admin_workspace_versions ADD COLUMN IF NOT EXISTS audit_count bigint NOT NULL DEFAULT 0;

REVOKE ALL ON admin_private.tasks, admin_private.threads, admin_private.comments,
  admin_private.notifications, admin_private.operations, admin_private.member_usage
  FROM PUBLIC, anon, authenticated;
ALTER TABLE admin_private.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.member_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.operations ENABLE ROW LEVEL SECURITY;
COMMIT;
