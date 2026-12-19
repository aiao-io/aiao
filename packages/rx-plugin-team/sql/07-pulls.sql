-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 7/7：仅经 PR 写入——工作台、主干内容、数据 PR、候选、审核与审计（US-322）
-- ============================================
-- 一个分区（团队 × 应用）登记了工作台（schema 清单与合并规则）之后，清单里的实体就是「仅经 PR」：
--   - 主干（工作台的 trunk 引用）只经合并命令推进：上传（06 的命令入口）推进主干一律拒绝，只在主干还不存在时收一个空的根；
--   - 主干内容（rx_team.records，主干头上每条记录的字段）、主干上的提交（rx_team.trunk_commits）、PR、候选、审核与审计
--     只由命令入口（@aiao/rx-plugin-team/server 的 TypeScript 引擎，角色 rx_team_commands）在合并等命令的事务里写；
--   - 客户端（authenticated / anon）对本文件的表没有任何权限，也没有任何直写共享数据的函数：推送、直写 RPC 与离线重放都碰不到它们。
--     PR 的读取经命令入口（它按成员资格裁决、在一个事务里推导审核聚合与入口），合并的共享提交经 06 的 rx_team_commit_page() 下载。
-- 候选与审核只追加：命令入口的角色对它们只有 SELECT 与 INSERT，改不了已经生成的候选（Admin 协作契约 C04 的不可变）。
-- 锁顺序（Admin D-09 第 2 条）：团队行 FOR NO KEY UPDATE（rx_team.pull_lock）→ 成员行 FOR SHARE（rx_team.pull_members）→ PR 行
-- FOR NO KEY UPDATE → 引用（06 的事务级咨询锁）。成员与邀请命令（03、04）同样先锁团队行，与批准、合并按同一把锁裁决。团队行不用 FOR UPDATE：
-- 上传写提交（以及本文件写工作台）时外键对团队行取 KEY SHARE，FOR UPDATE 与它冲突——上传持着来源引用的咨询锁去写提交、合并持着团队行
-- 去锁来源引用，两边就互相等待成死锁；FOR NO KEY UPDATE 之间照样互斥，与 KEY SHARE 不冲突。PR 行同理（US-334）：应用的扩展在上传的
-- 事务里插入外键指向 PR 的行（如「新版本」通知）时对 PR 行取 KEY SHARE，合并持着 PR 行去锁来源引用，用 FOR UPDATE 就会死锁。
-- 部署：以迁移所有者在 01～06 之后执行。全部语句幂等，可重复执行。
BEGIN;

-- 工作台：一个分区一行。schema 是当前的清单（版本号在 schema_version），policy 是合并规则（审批阶段与保留已有批准的开关），
-- policy_revision 是规则版本：每次修改加一，候选绑定它，变了候选与批准一起过期。
CREATE TABLE IF NOT EXISTS rx_team.workbenches (
  team_id text NOT NULL REFERENCES rx_team.teams (team_id),
  app_id text NOT NULL,
  trunk text NOT NULL,
  schema jsonb NOT NULL,
  schema_version integer GENERATED ALWAYS AS ((schema ->> 'version')::integer) STORED,
  policy jsonb NOT NULL,
  policy_revision integer NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, app_id),
  CONSTRAINT workbenches_app_safe CHECK (app_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  CONSTRAINT workbenches_trunk_safe CHECK (trunk ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$'),
  CONSTRAINT workbenches_policy_revision CHECK (policy_revision >= 1)
);

-- schema 版本的历史：每次登记一行，只追加。
CREATE TABLE IF NOT EXISTS rx_team.schema_versions (
  team_id text NOT NULL,
  app_id text NOT NULL,
  version integer NOT NULL,
  schema jsonb NOT NULL,
  registered_by text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, app_id, version),
  FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches (team_id, app_id)
);

-- 主干内容：主干头上每条记录的字段（变更单元补丁的落库形态，原样存）。只由合并命令按合并提交的单元改写，
-- 唯一与引用检查经 fields 上的索引查同字段同值的记录。
CREATE TABLE IF NOT EXISTS rx_team.records (
  team_id text NOT NULL,
  app_id text NOT NULL,
  namespace text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  fields jsonb NOT NULL,
  PRIMARY KEY (team_id, app_id, namespace, entity, entity_id),
  FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches (team_id, app_id),
  CONSTRAINT records_fields_object CHECK (jsonb_typeof(fields) = 'object')
);
CREATE INDEX IF NOT EXISTS records_fields ON rx_team.records USING gin (fields jsonb_path_ops);

-- 主干上的提交：mainline_seq 不为空的是主干第一父链上的合并提交（分区的根不登记，序号记作 0），为空的是随合并带进主干的
-- 任务提交（侧枝）。候选从来源头往回走，碰到第一父链上的提交即共同起点；先碰到侧枝说明来源分支在合并过的提交上继续提交，
-- 找不到可信的共同起点。
CREATE TABLE IF NOT EXISTS rx_team.trunk_commits (
  team_id text NOT NULL,
  app_id text NOT NULL,
  commit_id text NOT NULL,
  mainline_seq bigint,
  PRIMARY KEY (team_id, app_id, commit_id),
  FOREIGN KEY (team_id, app_id, commit_id) REFERENCES rx_team.commits (team_id, app_id, commit_id),
  CONSTRAINT trunk_commits_seq_positive CHECK (mainline_seq IS NULL OR mainline_seq >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS trunk_commits_mainline ON rx_team.trunk_commits (team_id, app_id, mainline_seq)
  WHERE mainline_seq IS NOT NULL;

-- 数据 PR：来源引用（任务分支）合进主干。revision 是 PR 修订号（生成候选、关闭、重开、合并各加一）；
-- 同一条来源引用同时至多一个打开着的 PR。
CREATE TABLE IF NOT EXISTS rx_team.pulls (
  team_id text NOT NULL,
  app_id text NOT NULL,
  pull_id text NOT NULL,
  source_ref text NOT NULL,
  title text NOT NULL,
  author_id text NOT NULL,
  state text NOT NULL,
  revision bigint NOT NULL,
  candidate_id text,
  merge_commit_id text,
  merged_by text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, pull_id),
  FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches (team_id, app_id),
  CONSTRAINT pulls_state CHECK (state IN ('open', 'closed', 'merged')),
  CONSTRAINT pulls_merged CHECK ((state = 'merged') = (merge_commit_id IS NOT NULL AND merged_by IS NOT NULL)),
  CONSTRAINT pulls_revision_positive CHECK (revision >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS pulls_open_source ON rx_team.pulls (team_id, app_id, source_ref) WHERE state = 'open';

-- 合并候选：服务端生成、不可变（命令入口的角色只有 SELECT 与 INSERT）。绑定共同起点 B、来源头 S、目标头 T、冲突选择、
-- 结果摘要与摘要指纹、检查发现、schema 版本与规则版本；approval_base 是批准归属（保留已有批准时沿用旧候选的）。
CREATE TABLE IF NOT EXISTS rx_team.candidates (
  team_id text NOT NULL,
  app_id text NOT NULL,
  candidate_id text NOT NULL,
  pull_id text NOT NULL,
  base text NOT NULL,
  source text NOT NULL,
  target text NOT NULL,
  resolutions jsonb NOT NULL,
  conflicts jsonb NOT NULL,
  summary jsonb NOT NULL,
  digest text NOT NULL,
  findings jsonb NOT NULL,
  schema_version integer NOT NULL,
  policy_revision integer NOT NULL,
  approval_base text NOT NULL,
  source_authors text[] NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (team_id, app_id, candidate_id),
  FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls (team_id, app_id, pull_id),
  CONSTRAINT candidates_digest CHECK (digest ~ '^[0-9a-f]{64}$')
);

-- 审核记录：服务端按接受顺序编号（seq），只追加。generation 是审核者当时的权限代次，代次变了批准就不再计数。
CREATE TABLE IF NOT EXISTS rx_team.reviews (
  team_id text NOT NULL,
  app_id text NOT NULL,
  pull_id text NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  reviewer_id text NOT NULL,
  verdict text NOT NULL,
  candidate_id text,
  generation integer NOT NULL,
  dismissed_reviewer_id text,
  reason text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (team_id, app_id, pull_id, seq),
  FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls (team_id, app_id, pull_id),
  CONSTRAINT reviews_verdict CHECK (verdict IN ('approve', 'request_changes', 'dismiss')),
  CONSTRAINT reviews_shape CHECK (
    (verdict = 'approve' AND candidate_id IS NOT NULL AND dismissed_reviewer_id IS NULL)
    OR (verdict = 'request_changes' AND dismissed_reviewer_id IS NULL)
    OR (verdict = 'dismiss' AND candidate_id IS NULL AND dismissed_reviewer_id IS NOT NULL AND btrim(reason) <> '')
  )
);

-- 审计：合并（规则快照、计入的批准与阶段、来源作者、真实合并人）、规则与 schema 的变更、撤销阻塞意见。只追加。
CREATE TABLE IF NOT EXISTS rx_team.audit (
  team_id text NOT NULL,
  app_id text NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  kind text NOT NULL,
  pull_id text,
  candidate_id text,
  commit_id text,
  actor_id text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, app_id, seq),
  CONSTRAINT audit_kind CHECK (kind IN ('merge', 'policy', 'schema', 'dismiss'))
);

-- PR 命令的幂等回执：同一分区里同一调用者以同一操作 ID 在保留期（30 天）内重发时原样返回 receipt；request_fingerprint 拒绝他换参数
-- 复用同一 ID。操作 ID 按调用者区分（主键带 actor_id）：合并的操作 ID 由 PR 与候选决定、团队里谁都推得出，别的成员先用它发了别的命令
-- 也只是他自己的回执，挡不住合并人。
CREATE TABLE IF NOT EXISTS rx_team.pull_operations (
  team_id text NOT NULL,
  app_id text NOT NULL,
  operation_id text NOT NULL,
  actor_id text NOT NULL,
  request_fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (team_id, app_id, actor_id, operation_id)
);
-- 早先装的表主键不带调用者：换成带调用者的主键（已经换过时什么都不做，重跑不改任何东西）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'rx_team.pull_operations'::regclass AND contype = 'p'
        AND pg_get_constraintdef(oid) = 'PRIMARY KEY (team_id, app_id, actor_id, operation_id)') THEN
    ALTER TABLE rx_team.pull_operations DROP CONSTRAINT pull_operations_pkey;
    ALTER TABLE rx_team.pull_operations ADD CONSTRAINT pull_operations_pkey
      PRIMARY KEY (team_id, app_id, actor_id, operation_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS pull_operations_age ON rx_team.pull_operations (team_id, app_id, created_at);

-- 客户端没有任何权限；命令入口的角色只拿到最小权限：候选、审核、审计、schema 历史与主干提交只读只追加，
-- 工作台与 PR 可改，主干内容与回执可写可删。
REVOKE ALL ON rx_team.workbenches, rx_team.schema_versions, rx_team.records, rx_team.trunk_commits, rx_team.pulls,
  rx_team.candidates, rx_team.reviews, rx_team.audit, rx_team.pull_operations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON rx_team.schema_versions, rx_team.trunk_commits, rx_team.candidates, rx_team.reviews, rx_team.audit
  TO rx_team_commands;
GRANT SELECT, INSERT, UPDATE ON rx_team.workbenches, rx_team.pulls TO rx_team_commands;
GRANT SELECT, INSERT, UPDATE, DELETE ON rx_team.records, rx_team.pull_operations TO rx_team_commands;
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['workbenches', 'schema_versions', 'records', 'trunk_commits', 'pulls', 'candidates',
    'reviews', 'audit', 'pull_operations'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE rx_team.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE pg_catalog.format('DROP POLICY IF EXISTS %I ON rx_team.%I', v_table || '_commands', v_table);
    EXECUTE pg_catalog.format('CREATE POLICY %I ON rx_team.%I TO rx_team_commands USING (true) WITH CHECK (true)',
      v_table || '_commands', v_table);
  END LOOP;
END $$;

-- 锁住团队行到事务结束（锁顺序的第一把，FOR NO KEY UPDATE）：成员命令也先锁它，撤权与批准、合并因此按同一把锁串行；
-- 不挡上传写提交时外键取的 KEY SHARE。团队不存在时为 false。
CREATE OR REPLACE FUNCTION rx_team.pull_lock(p_team_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  RETURN FOUND;
END
$$;

-- 一批用户在团队里的有效成员状态：启用、带 read、邮箱已验证（与授权快照同口径），以 FOR SHARE 锁住成员行到事务结束。
CREATE OR REPLACE FUNCTION rx_team.pull_members(p_team_id text, p_user_ids text[])
RETURNS TABLE (user_id text, permissions text[], generation integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
    SELECT m.user_id, m.permissions, m.generation
    FROM rx_team.members m
    WHERE m.team_id = p_team_id AND m.user_id = ANY (p_user_ids) AND m.can_read
      AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text = m.user_id AND u.email_confirmed_at IS NOT NULL)
    ORDER BY m.user_id
    FOR SHARE OF m;
END
$$;

-- 命令提交时通知团队频道：团队修订号加一，在同一个事务里发 changed（kinds 如 pulls、refs、workbench，ids 是 PR 标识或引用名）。
-- 回滚则不发。调用方已经锁住团队行（rx_team.pull_lock）。
CREATE OR REPLACE FUNCTION rx_team.pull_event(p_team_id text, p_kinds text[], p_ids text[])
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_revision bigint;
BEGIN
  UPDATE rx_team.teams t SET revision = t.revision + 1 WHERE t.team_id = p_team_id RETURNING t.revision INTO v_revision;
  IF v_revision IS NULL THEN
    RAISE EXCEPTION 'unknown team' USING ERRCODE = '22023';
  END IF;
  PERFORM rx_team.send(p_team_id, 'changed',
    jsonb_build_object('revision', v_revision, 'kinds', to_jsonb(p_kinds), 'ids', to_jsonb(p_ids)));
END
$$;

REVOKE ALL ON FUNCTION rx_team.pull_lock(text), rx_team.pull_members(text, text[]),
  rx_team.pull_event(text, text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rx_team.pull_lock(text), rx_team.pull_members(text, text[]),
  rx_team.pull_event(text, text[], text[]) TO rx_team_commands;

NOTIFY pgrst, 'reload schema';
COMMIT;
