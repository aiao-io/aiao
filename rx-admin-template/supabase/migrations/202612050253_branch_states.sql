BEGIN;
-- 分支的可变状态（ADMIN-US-253 步骤二，契约 C09「状态与转换」、D-20：分支表只追加不变）：改名、归档、恢复与删除不改写分支表，另起一张
-- 按分支一行的状态表。
--   1. admin_private.task_states：当前名称、当前所有者、归档时间、删除时间（毫秒，软删除）、状态修订号、最后一次变化的时间与操作者。
--      分支表里的名称与所有者此后只表示登记时的值；分支表的列与授权都不动（专用角色对它仍只有 SELECT、INSERT）。
--      外键指向分支表、ON DELETE CASCADE：命令路径从不删分支（专用角色没有 DELETE），只有迁移所有者清理整个工作台（测试夹具）时连带删除。
--   2. 授权：专用角色 admin_collaboration 授 SELECT、INSERT 与这几列的 UPDATE，不授 DELETE；anon、authenticated 没有任何权限。先收回再授予，
--      重跑后 ACL 与第一次执行逐项相同（ADMIN-US-217 AC#1 的结构导出比对）；202611180001 的循环只覆盖它列出的表，行级安全与
--      admin_collaboration_service 策略在这里建。
--   3. 存量回填：每条已有分支一行（名称与所有者取自分支表，其余为初始值），ON CONFLICT DO NOTHING。
--   4. 分支表的插入后触发器：每条新登记的分支在同一事务里得到初始状态行。放在数据库而不放在写回层，是因为函数回滚到上一版之后旧引擎
--      照样会建分支（task、fork、首次推送登记与接替登记），状态行也不能缺。SECURITY INVOKER：以插入者（专用角色）的权限写状态表。
--   5. 只读投影 public.admin_tasks 改写：名称与所有者改从状态行取（内连接：每条分支都有状态行，由回填与触发器保证，不靠视图兜底），
--      在末尾追加归档时间、删除时间、状态修订号、最后一次变化的时间与操作者，以及两个现算的布尔列——deleted（已删除）与 in_archive
--      （进「已归档」分区：我归档的、名下有已合并变更请求的、已被接替的）。已有列的名字、类型与顺序不变（含 202612040256 追加的接替三列），
--      CREATE OR REPLACE VIEW 保留原有授权；可见范围仍只有 can_read。已删除的行照常返回：历史与审计按标识读名称时要用，列表查询自己过滤。
-- 全部语句幂等，可重复执行；202611170004 与 202612040256 的投影语句只在需要时执行，按名称顺序重跑全部迁移时不把这里追加的列删掉。

-- 1. 状态表
CREATE TABLE IF NOT EXISTS admin_private.task_states (
  team_id text NOT NULL,
  app_id text NOT NULL,
  task_id text NOT NULL,
  name text NOT NULL,
  owner_id text NOT NULL,
  archived_at bigint,
  deleted_at bigint,
  revision integer NOT NULL DEFAULT 0,
  changed_at bigint,
  changed_by text,
  PRIMARY KEY (team_id, app_id, task_id),
  FOREIGN KEY (team_id, app_id, task_id) REFERENCES admin_private.tasks(team_id, app_id, id) ON DELETE CASCADE,
  CONSTRAINT task_states_revision CHECK (revision >= 0),
  CONSTRAINT task_states_changed CHECK ((changed_at IS NULL) = (changed_by IS NULL))
);
-- 按当前所有者计数与翻页（退出时的遗留计数、我的分支）
CREATE INDEX IF NOT EXISTS task_states_owner ON admin_private.task_states (team_id, app_id, owner_id);

-- 2. 授权与行级安全
REVOKE ALL ON admin_private.task_states FROM PUBLIC, anon, authenticated, admin_collaboration;
GRANT SELECT, INSERT, UPDATE (name, owner_id, archived_at, deleted_at, revision, changed_at, changed_by)
  ON admin_private.task_states TO admin_collaboration;
ALTER TABLE admin_private.task_states ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admin_collaboration_service ON admin_private.task_states;
CREATE POLICY admin_collaboration_service ON admin_private.task_states TO admin_collaboration
  USING (true) WITH CHECK (true);

-- 3. 存量回填
INSERT INTO admin_private.task_states (team_id, app_id, task_id, name, owner_id)
  SELECT t.team_id, t.app_id, t.id, t.name, t.owner_id FROM admin_private.tasks t
  ON CONFLICT (team_id, app_id, task_id) DO NOTHING;

-- 4. 新登记的分支在同一事务里得到初始状态行
CREATE OR REPLACE FUNCTION admin_private.task_state_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  INSERT INTO admin_private.task_states (team_id, app_id, task_id, name, owner_id)
    VALUES (NEW.team_id, NEW.app_id, NEW.id, NEW.name, NEW.owner_id)
    ON CONFLICT (team_id, app_id, task_id) DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION admin_private.task_state_on_insert() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER task_state_on_insert AFTER INSERT ON admin_private.tasks
  FOR EACH ROW EXECUTE FUNCTION admin_private.task_state_on_insert();

-- 5. 投影：名称与所有者取自状态行，末尾追加可变状态与两个现算列（in_archive 的已合并按 prs_task 判，已被接替按唯一部分索引判）
--    只在投影还没有 in_archive 时执行：分支移交（202612060254）在这之后又追加了列，按名称顺序重跑时这里不能把那些列删掉
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.admin_tasks'::regclass AND attname = 'in_archive' AND NOT attisdropped) THEN
    CREATE OR REPLACE VIEW public.admin_tasks WITH (security_barrier = true) AS
      SELECT t.team_id, t.app_id, t.id, st.name, st.owner_id, t.base, t.origin_task_id, r.head, t.seq,
        t.succeeded_from, t.origin_base, n.id AS succeeded_by,
        st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
        st.changed_by AS state_changed_by,
        st.deleted_at IS NOT NULL AS deleted,
        (st.archived_at IS NOT NULL OR n.id IS NOT NULL OR EXISTS (
          SELECT 1 FROM admin_private.prs p
          WHERE p.team_id = t.team_id AND p.app_id = t.app_id AND p.task_id = t.id AND p.status = 'merged'
        )) AS in_archive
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
