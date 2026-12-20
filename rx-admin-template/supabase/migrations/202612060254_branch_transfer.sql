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
--   3. 状态行的插入前触发器：新登记的分支没有带历任所有者时取所有者本人（202612050253 的分支表插入触发器只写名称与所有者，这里
--      不改写它，重跑那份迁移也不会把这一步丢掉）。版本作者由命令写回按并集补上。
--   4. 只读投影 public.admin_tasks 带出这五列：名单与待接收的移交对全体有查看权的成员可读，浏览器用它判定批准入口与「待你接收」。
--      投影自 ADMIN-US-290 阶段 C 起读平台的引用与 PR，只在 202612200290_team_storage.sql 里定义。
-- 存量回填（沿分支头的第一父链取版本作者）随 ADMIN-US-290 阶段 C 删掉：版本在平台的提交表里，阶段 C 从空库重建（D-31、D-42 第 4 项），
-- 没有要回填的分支。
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

-- 3. 新登记的分支：历任所有者取所有者本人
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

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
