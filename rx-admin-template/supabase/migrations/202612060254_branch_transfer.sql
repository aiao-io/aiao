BEGIN;
-- 分支移交与审核资格名单（ADMIN-US-254 步骤二，契约 C09「移交」、C05 修订第 ① 项）：都写在分支状态行（202612050253）上。
--   1. admin_private.task_states 加五列：
--      - 历任所有者 past_owners、版本作者 version_authors：两份只增不减的名单（text[]，非空，缺省空数组）。命令写回取库里现有名单与
--        新名单的并集，不按状态修订号比较交换：上传追加版本作者时修订号不变，改名、归档用的修订号因此不受推送影响；
--      - 待接收的移交：接收方 transfer_to、发起人 transfer_by、发起时间 transfer_at（毫秒），三列同为空或同不为空（检查约束）。
--        发起、答复与撤回按状态修订号比较交换写回，修订号加一；作废不另写一次变化（接收方失去编辑权、分支已合并、删除或被接替时
--        由服务端与浏览器按此刻的状态判定，`src/transfer.ts`）。
--   2. 授权：专用角色 admin_collaboration 照旧只有 SELECT、INSERT 与可变列的 UPDATE，不授 DELETE；先收回再授予，重跑后 ACL 与第一次
--      执行逐项相同（202612050253 重跑时只授它自己的那几列，按名称顺序这里在它之后重新授予）。
--   3. 存量回填（只回填两份名单都还是空的行）：历任所有者取分支表的登记所有者与状态行的当前所有者（本故事之前所有者不能变化，两者
--      相同）；版本作者沿分支头到起点的第一父链取各版本的作者。回填不沿接替关系（原因见故事的技术笔记：本故事之前原分支与接替分支的
--      所有者与全部版本作者都是同一人）。
--   4. 状态行的插入前触发器：新登记的分支没有带历任所有者时取所有者本人（202612050253 的分支表插入触发器只写名称与所有者，这里
--      不改写它，重跑那份迁移也不会把这一步丢掉）。版本作者由命令写回按并集补上。
--   5. 只读投影 public.admin_tasks 在末尾追加这五列（CREATE OR REPLACE VIEW 只能在末尾加列，保留原有授权），可见范围仍只有 can_read：
--      名单与待接收的移交对全体有查看权的成员可读，浏览器用它判定批准入口与「待你接收」。只在投影还没有这几列时执行，按名称顺序
--      重跑时不删之后追加的列；202612050253 的投影语句同样改为只在投影还没有 in_archive 时执行。
-- 全部语句幂等，可重复执行。

-- 1. 五列与检查约束
ALTER TABLE admin_private.task_states ADD COLUMN IF NOT EXISTS past_owners text[] NOT NULL DEFAULT '{}';
ALTER TABLE admin_private.task_states ADD COLUMN IF NOT EXISTS version_authors text[] NOT NULL DEFAULT '{}';
ALTER TABLE admin_private.task_states ADD COLUMN IF NOT EXISTS transfer_to text;
ALTER TABLE admin_private.task_states ADD COLUMN IF NOT EXISTS transfer_by text;
ALTER TABLE admin_private.task_states ADD COLUMN IF NOT EXISTS transfer_at bigint;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'admin_private.task_states'::regclass AND conname = 'task_states_transfer') THEN
    ALTER TABLE admin_private.task_states ADD CONSTRAINT task_states_transfer CHECK (
      (transfer_to IS NULL) = (transfer_by IS NULL) AND (transfer_to IS NULL) = (transfer_at IS NULL)
    );
  END IF;
END $$;

-- 2. 授权
REVOKE ALL ON admin_private.task_states FROM PUBLIC, anon, authenticated, admin_collaboration;
GRANT SELECT, INSERT, UPDATE (name, owner_id, archived_at, deleted_at, revision, changed_at, changed_by, past_owners,
  version_authors, transfer_to, transfer_by, transfer_at)
  ON admin_private.task_states TO admin_collaboration;

-- 3. 存量回填
WITH RECURSIVE walk AS (
  SELECT t.team_id, t.app_id, t.id AS task_id, t.base, r.head AS commit_id
  FROM admin_private.tasks t
  JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
  JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
  WHERE s.past_owners = '{}' AND s.version_authors = '{}' AND r.head <> t.base
  UNION ALL
  SELECT w.team_id, w.app_id, w.task_id, w.base, c.first_parent
  FROM walk w
  JOIN admin_private.commits c ON c.team_id = w.team_id AND c.app_id = w.app_id AND c.id = w.commit_id
  WHERE c.first_parent IS NOT NULL AND c.first_parent <> w.base
),
authors AS (
  SELECT w.team_id, w.app_id, w.task_id, array_agg(DISTINCT c.author_id ORDER BY c.author_id) AS ids
  FROM walk w
  JOIN admin_private.commits c ON c.team_id = w.team_id AND c.app_id = w.app_id AND c.id = w.commit_id
  WHERE c.author_id IS NOT NULL
  GROUP BY w.team_id, w.app_id, w.task_id
)
UPDATE admin_private.task_states AS s
SET past_owners = ARRAY(SELECT DISTINCT unnest(ARRAY[t.owner_id, s.owner_id]) ORDER BY 1),
  version_authors = coalesce(a.ids, '{}')
FROM admin_private.tasks t
LEFT JOIN authors a ON a.team_id = t.team_id AND a.app_id = t.app_id AND a.task_id = t.id
WHERE t.team_id = s.team_id AND t.app_id = s.app_id AND t.id = s.task_id
  AND s.past_owners = '{}' AND s.version_authors = '{}';

-- 4. 新登记的分支：历任所有者取所有者本人
CREATE OR REPLACE FUNCTION admin_private.task_state_past_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF cardinality(NEW.past_owners) = 0 THEN
    NEW.past_owners := ARRAY[NEW.owner_id];
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admin_private.task_state_past_owner() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER task_state_past_owner BEFORE INSERT ON admin_private.task_states
  FOR EACH ROW EXECUTE FUNCTION admin_private.task_state_past_owner();

-- 5. 投影末尾追加五列
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.admin_tasks'::regclass AND attname = 'past_owners' AND NOT attisdropped) THEN
    CREATE OR REPLACE VIEW public.admin_tasks WITH (security_barrier = true) AS
      SELECT t.team_id, t.app_id, t.id, st.name, st.owner_id, t.base, t.origin_task_id, r.head, t.seq,
        t.succeeded_from, t.origin_base, n.id AS succeeded_by,
        st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
        st.changed_by AS state_changed_by,
        st.deleted_at IS NOT NULL AS deleted,
        (st.archived_at IS NOT NULL OR n.id IS NOT NULL OR EXISTS (
          SELECT 1 FROM admin_private.prs p
          WHERE p.team_id = t.team_id AND p.app_id = t.app_id AND p.task_id = t.id AND p.status = 'merged'
        )) AS in_archive,
        st.past_owners, st.version_authors, st.transfer_to, st.transfer_by, st.transfer_at
      FROM admin_private.tasks t
      JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
      JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
      LEFT JOIN admin_private.tasks n ON n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id
      WHERE admin_private.can_read(t.team_id, t.app_id);
  END IF;
END $$;

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
