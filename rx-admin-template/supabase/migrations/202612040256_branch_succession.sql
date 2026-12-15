-- ============================================
-- 更新分支的接替关系（ADMIN-US-256 步骤一，契约 C09）
-- ============================================
-- 更新分支不改写已推送的分支：服务端新建一条接替分支，从新起点继续，原分支停在「已被接替」。
--   1. 分支表加两列，都可空，已有的分支取空（没有接替关系、原起点未知）：
--      - 接替自 succeeded_from：被接替分支的标识（同工作区的分支）；
--      - 原起点 origin_base：分支最早的起点版本（同工作区的版本），首次登记时由客户端声明，接替时从被接替分支带过去。
--      一条分支要么是另存出来的（origin_task_id），要么是接替出来的（succeeded_from），不会两者都有：来源链按两者之一往上走。
--   2. 每条分支最多被接替一次：(team_id, app_id, succeeded_from) 上的唯一部分索引。命令路径先锁被接替分支的引用行，
--      并发的两次接替在锁上排队，后到的读到「已被接替」以 state 拒绝；这条索引是锁之外的兜底（撞上时 23505，命令整体重试）。
--   3. 只读投影 public.admin_tasks 在末尾追加三列：接替自、原起点与被谁接替（succeeded_by，按接替自反查现算，不存列——
--      存列的话接替要改原分支的行，而服务角色对分支表只有 SELECT 与 INSERT）。可见范围不变（can_read 成员资格），
--      已有列的名字、类型与顺序不变，CREATE OR REPLACE VIEW 保留原有授权。
-- 全部语句幂等，可重复执行；202611170004 只在投影不存在时建出最初的样子，按名称顺序重跑时不把这里追加的列删掉；这里的投影语句同样只在
-- 投影还没有接替三列时执行，不删 202612050253 之后追加的列。
BEGIN;

-- 1. 接替自与原起点
ALTER TABLE admin_private.tasks ADD COLUMN IF NOT EXISTS succeeded_from text;
ALTER TABLE admin_private.tasks ADD COLUMN IF NOT EXISTS origin_base text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.tasks'::regclass AND conname = 'tasks_succeeded_from_fkey') THEN
    ALTER TABLE admin_private.tasks ADD CONSTRAINT tasks_succeeded_from_fkey
      FOREIGN KEY (team_id, app_id, succeeded_from) REFERENCES admin_private.tasks(team_id, app_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.tasks'::regclass AND conname = 'tasks_origin_base_fkey') THEN
    ALTER TABLE admin_private.tasks ADD CONSTRAINT tasks_origin_base_fkey
      FOREIGN KEY (team_id, app_id, origin_base) REFERENCES admin_private.commits(team_id, app_id, id);
  END IF;
  -- 另存与接替只占其一；接替分支不接替它自己
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.tasks'::regclass AND conname = 'tasks_succession_check') THEN
    ALTER TABLE admin_private.tasks ADD CONSTRAINT tasks_succession_check
      CHECK (succeeded_from IS NULL OR (origin_task_id IS NULL AND succeeded_from <> id));
  END IF;
END $$;

-- 2. 每条分支最多被接替一次（也是接替自外键的索引）
CREATE UNIQUE INDEX IF NOT EXISTS tasks_succeeded_once ON admin_private.tasks (team_id, app_id, succeeded_from)
  WHERE succeeded_from IS NOT NULL;

-- 3. 投影带出新列（只追加在末尾）；唯一部分索引保证左连接对每条分支至多一行。只在投影还没有这三列时执行：分支的可变状态
--    （202612050253）在这之后又改写投影、追加了列，按名称顺序重跑时这里不能把那些列删掉（CREATE OR REPLACE VIEW 不能删列）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.admin_tasks'::regclass AND attname = 'succeeded_by' AND NOT attisdropped) THEN
    CREATE OR REPLACE VIEW public.admin_tasks WITH (security_barrier = true) AS
      SELECT t.team_id, t.app_id, t.id, t.name, t.owner_id, t.base, t.origin_task_id, r.head, t.seq,
        t.succeeded_from, t.origin_base, s.id AS succeeded_by
      FROM admin_private.tasks t
      JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
      LEFT JOIN admin_private.tasks s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.succeeded_from = t.id
      WHERE admin_private.can_read(t.team_id, t.app_id);
  END IF;
END $$;

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
