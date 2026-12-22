-- ============================================
-- US-334 真栈用例的测试应用（只装在一次性栈里，不随包发布）：命令入口的扩展在平台的同一个事务、同一条连接上读写这些表。
-- ============================================
-- - branches：分支登记（所有者、前任所有者、归档）；用户标识存成文本，不设外键到 rx_team.members（设计 I6）；
-- - notices：通知，外键指向 rx_team.pulls（上传的 afterCommand 插入它，与合并同一个 PR 并发，验 PR 行的 FOR NO KEY UPDATE）；
-- - threads：必需线程，外键指向 rx_team.pulls（合并阻塞读它，应用命令 resolve_thread 改它）；
-- - audit：每次 afterCommand 一行（命令名、操作 ID、调用者、细节）；
-- - flags：开关，让扩展按用例出错；
-- - catalog（唯一索引 catalog_item_unique，mapError 映射成 transient）与 tags（唯一约束，没映射）；
-- - publish() 抛 ZA999（mapError 映射成 conflict），odd() 抛没登记的 ZA998；
-- - fail_receipt：平台记回执时操作 ID 以 fail-receipt- 开头即抛 ZA997，验平台的写失败时扩展的写一并回滚。
-- 以迁移所有者在 01～07 之后执行，可重复执行。
BEGIN;

CREATE SCHEMA IF NOT EXISTS rx_team_ext_test;
GRANT USAGE ON SCHEMA rx_team_ext_test TO rx_team_commands;

CREATE TABLE IF NOT EXISTS rx_team_ext_test.branches (
  team_id text NOT NULL,
  app_id text NOT NULL,
  ref text NOT NULL,
  owner text NOT NULL,
  past_owners text[] NOT NULL DEFAULT '{}',
  archived boolean NOT NULL DEFAULT false,
  PRIMARY KEY (team_id, app_id, ref)
);

CREATE TABLE IF NOT EXISTS rx_team_ext_test.notices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  team_id text NOT NULL,
  app_id text NOT NULL,
  pull_id text,
  ref text,
  command text NOT NULL,
  operation_id text NOT NULL,
  FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls (team_id, app_id, pull_id)
);

CREATE TABLE IF NOT EXISTS rx_team_ext_test.threads (
  team_id text NOT NULL,
  app_id text NOT NULL,
  thread_id text NOT NULL,
  pull_id text NOT NULL,
  resolved boolean NOT NULL DEFAULT false,
  PRIMARY KEY (team_id, app_id, thread_id),
  FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls (team_id, app_id, pull_id)
);

CREATE TABLE IF NOT EXISTS rx_team_ext_test.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  team_id text NOT NULL,
  app_id text NOT NULL,
  command text NOT NULL,
  operation_id text NOT NULL,
  actor text NOT NULL,
  detail text
);

CREATE TABLE IF NOT EXISTS rx_team_ext_test.flags (
  team_id text NOT NULL,
  app_id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (team_id, app_id, name)
);

CREATE TABLE IF NOT EXISTS rx_team_ext_test.catalog (team_id text NOT NULL, app_id text NOT NULL, item text NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS catalog_item_unique ON rx_team_ext_test.catalog (team_id, app_id, item);

CREATE TABLE IF NOT EXISTS rx_team_ext_test.tags (
  team_id text NOT NULL,
  app_id text NOT NULL,
  tag text NOT NULL,
  CONSTRAINT tags_unique UNIQUE (team_id, app_id, tag)
);

CREATE OR REPLACE FUNCTION rx_team_ext_test.publish(p_team_id text, p_app_id text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'catalog item % in % is taken', p_app_id, p_team_id USING ERRCODE = 'ZA999', DETAIL = 'id-taken';
END
$$;

CREATE OR REPLACE FUNCTION rx_team_ext_test.odd()
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'unregistered failure' USING ERRCODE = 'ZA998';
END
$$;

CREATE OR REPLACE FUNCTION rx_team_ext_test.retry()
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'could not serialize access' USING ERRCODE = '40001';
END
$$;

CREATE OR REPLACE FUNCTION rx_team_ext_test.fail_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.operation_id LIKE 'fail-receipt-%' THEN
    RAISE EXCEPTION 'receipt write failed' USING ERRCODE = 'ZA997';
  END IF;
  RETURN NEW;
END
$$;

-- 注入某一步写入失败：用例按需在平台的表上临时挂 `WHEN (...)` 触发器，用完就删（ADMIN-US-290 E2 的平台后续 P-E5）
CREATE OR REPLACE FUNCTION rx_team_ext_test.fail_step()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'injected failure on %', TG_TABLE_NAME USING ERRCODE = 'ZA996';
END
$$;

DROP TRIGGER IF EXISTS ext_test_fail_receipt ON rx_team.pull_operations;
CREATE TRIGGER ext_test_fail_receipt BEFORE INSERT ON rx_team.pull_operations
  FOR EACH ROW EXECUTE FUNCTION rx_team_ext_test.fail_receipt();
DROP TRIGGER IF EXISTS ext_test_fail_receipt ON rx_team.commit_operations;
CREATE TRIGGER ext_test_fail_receipt BEFORE INSERT ON rx_team.commit_operations
  FOR EACH ROW EXECUTE FUNCTION rx_team_ext_test.fail_receipt();

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA rx_team_ext_test TO rx_team_commands;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA rx_team_ext_test TO rx_team_commands;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rx_team_ext_test TO rx_team_commands;

COMMIT;
