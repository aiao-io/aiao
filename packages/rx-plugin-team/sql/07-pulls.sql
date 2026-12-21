-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 7/7：仅经 PR 写入——工作台、主干内容、数据 PR、候选、审核与审计（US-322）
-- ============================================
-- 一个分区（团队 × 应用）登记了工作台（schema 清单与合并规则）之后，清单里的实体就是「仅经 PR」：
--   - 主干（工作台的 trunk 引用）只经合并命令推进：上传（06 的命令入口）推进主干一律拒绝，只在主干还不存在时收一个空的根；
--   - 主干内容（rx_team.records，主干头上每条记录的字段）、主干上的提交（rx_team.trunk_commits）、PR、候选、审核与审计
--     只由命令入口（@aiao/rx-plugin-team/server 的 TypeScript 引擎，角色 rx_team_commands）在合并等命令的事务里写；
--   - 客户端（authenticated / anon）对本文件的表没有任何权限，也没有任何直写共享数据的函数：推送、直写 RPC 与离线重放都碰不到它们。
--     PR 的读取经命令入口（它按成员资格裁决、在一个事务里推导审核聚合与入口），合并的共享提交经 06 的 rx_team_commit_page() 下载。
--     只读查询（US-342：按操作 ID 查回执、PR 分页与审核收件箱、候选的结果增量、给 manage 成员的审计页）同样只经命令入口，本文件不为
--     它们新增任何函数与授权，只加列表与审计的索引。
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
-- 任务提交（侧枝；压缩合并时是压进主干版本的分支提交，US-336）。候选从来源头往回走，碰到第一父链上的提交即共同起点；先碰到侧枝
-- 说明来源分支在合并过的提交上继续提交，找不到可信的共同起点。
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
-- 合并的两种形状（US-336）：
--   - 双父合并的侧枝记下把它带进主干的合并的主干序号（merge_seq），主干下载按它与那个合并提交成组下发，不展开祖先；
--   - 压缩合并的单父版本带候选引用（candidate_id），主干下载据它带出 PR、来源引用与合并时的来源头；分支上的提交记作压缩进那个序号
--     （squashed），不在主干的祖先链上、不随主干下发，候选从它们往回走时照样认出「已经合并过」。
ALTER TABLE rx_team.trunk_commits ADD COLUMN IF NOT EXISTS merge_seq bigint;
ALTER TABLE rx_team.trunk_commits ADD COLUMN IF NOT EXISTS squashed boolean NOT NULL DEFAULT false;
ALTER TABLE rx_team.trunk_commits ADD COLUMN IF NOT EXISTS candidate_id text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'rx_team.trunk_commits'::regclass AND conname = 'trunk_commits_shape') THEN
    ALTER TABLE rx_team.trunk_commits ADD CONSTRAINT trunk_commits_shape CHECK (
      (mainline_seq IS NOT NULL AND merge_seq IS NULL AND NOT squashed)
      OR (mainline_seq IS NULL AND candidate_id IS NULL AND (merge_seq IS NOT NULL OR NOT squashed)));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS trunk_commits_side ON rx_team.trunk_commits (team_id, app_id, merge_seq)
  WHERE mainline_seq IS NULL AND NOT squashed;
-- 早先装的库里侧枝还没有 merge_seq：从每个双父合并的第二父沿第一父往回走，穿过的侧枝记下这个合并的序号（侧枝互不相交，
-- 候选拒绝在合并过的提交上继续提交）。都记过之后什么都不做，重跑不改任何东西。
WITH RECURSIVE walk AS (
  SELECT m.team_id, m.app_id, m.mainline_seq AS merge_seq, c.parent_ids[2] AS commit_id
  FROM rx_team.trunk_commits m
  JOIN rx_team.commits c ON c.team_id = m.team_id AND c.app_id = m.app_id AND c.commit_id = m.commit_id
  WHERE m.mainline_seq IS NOT NULL AND cardinality(c.parent_ids) >= 2
    AND EXISTS (SELECT 1 FROM rx_team.trunk_commits s
      WHERE s.team_id = m.team_id AND s.app_id = m.app_id AND s.mainline_seq IS NULL AND s.merge_seq IS NULL)
  UNION
  SELECT w.team_id, w.app_id, w.merge_seq, c.parent_ids[1]
  FROM walk w
  JOIN rx_team.trunk_commits s ON s.team_id = w.team_id AND s.app_id = w.app_id AND s.commit_id = w.commit_id
    AND s.mainline_seq IS NULL
  JOIN rx_team.commits c ON c.team_id = w.team_id AND c.app_id = w.app_id AND c.commit_id = w.commit_id
  WHERE cardinality(c.parent_ids) > 0
),
owner AS (
  SELECT w.team_id, w.app_id, w.commit_id, min(w.merge_seq) AS merge_seq FROM walk w
  GROUP BY w.team_id, w.app_id, w.commit_id
)
UPDATE rx_team.trunk_commits s SET merge_seq = o.merge_seq
FROM owner o
WHERE s.team_id = o.team_id AND s.app_id = o.app_id AND s.commit_id = o.commit_id
  AND s.mainline_seq IS NULL AND s.merge_seq IS NULL;

-- 数据 PR：来源引用（任务分支）合进主干。revision 是 PR 修订号（生成候选、关闭、重开、合并、开关自动合并、改标题与描述、
-- 转草稿或待审核、改指来源与审核中推送重算候选各加一）；同一条来源引用同时至多一个打开着的 PR（草稿也算）。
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
-- 自动合并（US-338）：开启者、他开启时的权限代次、来源头与开启时间，四列同在同缺；只有打开着的 PR 带它（合并与关闭都清掉）。
-- 之后某次批准写入时，命令入口在同一个审核事务里复核开启者与来源头，条件全部满足即以开启者的身份合并。早先装的表照样补上
-- （ADD COLUMN IF NOT EXISTS 与约束检查都幂等，重跑不改任何东西）。
ALTER TABLE rx_team.pulls
  ADD COLUMN IF NOT EXISTS auto_merge_by text,
  ADD COLUMN IF NOT EXISTS auto_merge_generation integer,
  ADD COLUMN IF NOT EXISTS auto_merge_source text,
  ADD COLUMN IF NOT EXISTS auto_merge_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'rx_team.pulls'::regclass AND conname = 'pulls_auto_merge') THEN
    ALTER TABLE rx_team.pulls ADD CONSTRAINT pulls_auto_merge CHECK (
      (auto_merge_by IS NULL) = (auto_merge_generation IS NULL)
      AND (auto_merge_by IS NULL) = (auto_merge_source IS NULL)
      AND (auto_merge_by IS NULL) = (auto_merge_at IS NULL)
      AND (auto_merge_by IS NULL OR state = 'open'));
  END IF;
END $$;
-- 描述与草稿（US-339）：description 为空串即没有描述；draft 是打开着的 PR 的草稿标记（草稿不能审核、不能合并，关闭之后保留、重开
-- 仍是草稿），已合并的 PR 不是草稿。source_ref 可由改指来源的命令改写（PR 标识与审核历史保留）。早先装的表照样补上（幂等）。
ALTER TABLE rx_team.pulls
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS draft boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'rx_team.pulls'::regclass AND conname = 'pulls_draft') THEN
    ALTER TABLE rx_team.pulls ADD CONSTRAINT pulls_draft CHECK (NOT draft OR state <> 'merged');
  END IF;
END $$;

-- PR 列表（US-342）：按更新时间新的在前、同一时刻按 PR 标识（字节序，COLLATE "C"）倒序的键集翻页，可按状态筛（审核收件箱取打开着的）。
CREATE INDEX IF NOT EXISTS pulls_updated ON rx_team.pulls (team_id, app_id, updated_at DESC, pull_id COLLATE "C" DESC);
CREATE INDEX IF NOT EXISTS pulls_state_updated
  ON rx_team.pulls (team_id, app_id, state, updated_at DESC, pull_id COLLATE "C" DESC);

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

-- 审计：合并（规则快照、计入的批准与阶段、来源作者、真实合并人）、规则与 schema 的变更、撤销阻塞意见、改指来源（US-339：新旧来源与
-- 新来源的头）。只追加。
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
  CONSTRAINT audit_kind CHECK (kind IN ('merge', 'policy', 'schema', 'dismiss', 'retarget'))
);
-- 早先装的表的类别约束不含改指来源（US-339）：换成含它的约束（已经换过时什么都不做，重跑不改任何东西）
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'rx_team.audit'::regclass AND conname = 'audit_kind'
        AND pg_get_constraintdef(oid) LIKE '%retarget%') THEN
    ALTER TABLE rx_team.audit DROP CONSTRAINT IF EXISTS audit_kind;
    ALTER TABLE rx_team.audit ADD CONSTRAINT audit_kind
      CHECK (kind IN ('merge', 'policy', 'schema', 'dismiss', 'retarget'));
  END IF;
END $$;
-- 审计页（US-342）：按序号倒序翻页（主键），可按类别、时间范围筛。
CREATE INDEX IF NOT EXISTS audit_kind_seq ON rx_team.audit (team_id, app_id, kind, seq DESC);
CREATE INDEX IF NOT EXISTS audit_time ON rx_team.audit (team_id, app_id, created_at);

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

-- 主干的下载（US-336）：06 的 rx_team_commit_page() 在 p_ref 是工作台的主干时转到这里，形状与权限判定都在那边。主干只经合并推进，
-- 它的第一父链就是分区的根加上一个个合并提交，所以按主干序号取：p_after 之后、到头为止序号更大的合并提交，双父合并另带它的侧枝
-- （merge_seq 是它的序号，按写入顺序排在合并提交前面，父因此先于子）；压缩合并压进去的分支提交不下发。只走两个索引的区间，
-- 不展开任何祖先，成本只与要下发的主干提交有关、与主干之外的历史无关；双父与单父的合并混存时照样成组下发。
-- 分页与任务分支相同：只在合并提交处分页，一组不拆开，一组本身超过上限时这一页就是这一组。页里的压缩合并另列在 squashes
-- （主干上的版本、PR、候选引用、来源引用与合并时的来源头，按页里的顺序），页里没有时不带这一项。
-- p_after 为空时从根开始；不是根、也不是这个头之前的主干合并提交时报 ancestry；主干头不在主干序号上时报 trunk_inconsistent。
CREATE OR REPLACE FUNCTION rx_team.trunk_page(
  p_team_id text, p_app_id text, p_head text, p_after text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_root text;
  v_head_seq bigint;
  v_after_seq bigint;
  v_page jsonb;
  v_squashes jsonb;
BEGIN
  SELECT c.commit_id INTO v_root FROM rx_team.commits c
  WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND cardinality(c.parent_ids) = 0;
  SELECT CASE WHEN p_head = v_root THEN 0 ELSE t.mainline_seq END INTO v_head_seq
  FROM (SELECT 1) AS one
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.commit_id = p_head;
  IF v_head_seq IS NULL THEN
    RAISE EXCEPTION 'trunk_inconsistent' USING ERRCODE = 'P0001', DETAIL = 'the trunk head has no mainline sequence';
  END IF;
  SELECT CASE WHEN p_after IS NULL THEN -1 WHEN p_after = v_root THEN 0 ELSE t.mainline_seq END INTO v_after_seq
  FROM (SELECT 1) AS one
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.commit_id = p_after;
  IF v_after_seq IS NULL OR v_after_seq > v_head_seq THEN
    RAISE EXCEPTION 'ancestry' USING ERRCODE = 'P0001', DETAIL = 'p_after is not on the first-parent chain of this branch';
  END IF;
  WITH
  listed AS (
    SELECT v_root AS commit_id, 0::bigint AS grp, 1 AS ord, 0::bigint AS seq WHERE v_after_seq < 0
    UNION ALL
    SELECT t.commit_id, t.mainline_seq, 1, 0 FROM rx_team.trunk_commits t
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id
      AND t.mainline_seq > v_after_seq AND t.mainline_seq <= v_head_seq
    UNION ALL
    SELECT t.commit_id, t.merge_seq, 0, c.seq FROM rx_team.trunk_commits t
    JOIN rx_team.commits c ON c.team_id = t.team_id AND c.app_id = t.app_id AND c.commit_id = t.commit_id
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id AND t.mainline_seq IS NULL AND NOT t.squashed
      AND t.merge_seq > v_after_seq AND t.merge_seq <= v_head_seq
  ),
  numbered AS (
    SELECT l.commit_id, row_number() OVER (ORDER BY l.grp, l.ord, l.seq) AS position,
      count(*) OVER (ORDER BY l.grp) AS through_group
    FROM listed l
  ),
  page AS (
    SELECT n.commit_id, n.position FROM numbered n
    WHERE n.through_group <= greatest(greatest(1, least(p_limit, 100)), (SELECT min(x.through_group) FROM numbered x))
  )
  SELECT jsonb_build_object(
      'head', p_head,
      'more', (SELECT count(*) FROM numbered) > (SELECT count(*) FROM page),
      'remaining', (SELECT count(*) FROM numbered),
      'commits', rx_team.commit_records(p_team_id, p_app_id,
        ARRAY(SELECT page.commit_id FROM page ORDER BY page.position))),
    (SELECT jsonb_agg(jsonb_build_object('commitId', t.commit_id, 'pullId', d.pull_id, 'candidateId', d.candidate_id,
        'sourceRef', p.source_ref, 'sourceHead', d.source) ORDER BY page.position)
      FROM page
      JOIN rx_team.trunk_commits t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.commit_id = page.commit_id
      JOIN rx_team.candidates d ON d.team_id = t.team_id AND d.app_id = t.app_id AND d.candidate_id = t.candidate_id
      JOIN rx_team.pulls p ON p.team_id = d.team_id AND p.app_id = d.app_id AND p.pull_id = d.pull_id)
  INTO v_page, v_squashes;
  IF v_squashes IS NULL THEN
    RETURN v_page;
  END IF;
  RETURN v_page || jsonb_build_object('squashes', v_squashes);
END
$$;
REVOKE ALL ON FUNCTION rx_team.trunk_page(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;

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

-- 版本历史的读取（Admin ADMIN-US-290 阶段 E2 的平台后续，D-49 第 1 项）：团队的可读成员按标识读提交的元数据、沿第一父链读一段历史、
-- 读分支提交到主干的谱系、读一批提交的字段级变更与改动的记录数、读主干的记录。都只读、不加锁、以所有者身份读私有表；不是该团队的
-- 可读成员时返回 NULL（不说明对象在不在），参数越界报 22023。提交元数据的形状：commitId、parentIds、kind、message、authorId、
-- createdAt（toISOString() 的写法）与 candidateId（主干上压缩合并版本的候选，别的提交为 null），按 p_ids 的顺序。
CREATE OR REPLACE FUNCTION rx_team.commit_meta(p_team_id text, p_app_id text, p_ids text[])
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'commitId', c.commit_id, 'parentIds', to_jsonb(c.parent_ids), 'kind', c.kind, 'message', c.message,
      'authorId', c.author_id,
      'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'candidateId', t.candidate_id)
    ORDER BY i.position), '[]'::jsonb)
  FROM unnest(p_ids) WITH ORDINALITY AS i(commit_id, position)
  JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = i.commit_id
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
$$;
REVOKE ALL ON FUNCTION rx_team.commit_meta(text, text, text[]) FROM PUBLIC, anon, authenticated;

-- 一批提交的元数据（至多 100 个标识），按 p_ids 的顺序；不存在的标识不出现。
CREATE OR REPLACE FUNCTION public.rx_team_commits(p_team_id text, p_app_id text, p_ids text[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  IF p_ids IS NULL OR cardinality(p_ids) > 100 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'rx_team_commits reads 0 to 100 ids';
  END IF;
  RETURN rx_team.commit_meta(p_team_id, p_app_id, p_ids);
END
$$;

-- 沿第一父链的一段历史：从 p_from（含）往回走到 p_until（不含）或根为止，至多 p_limit 个（1～100），由新到旧。结果 { commits, more }：
-- more 表示走满了这一页、后面还有（下一页从最后一个的第一父接着读）。p_from 不存在或等于 p_until 时是空页。成本只与页大小有关。
CREATE OR REPLACE FUNCTION public.rx_team_commit_history(
  p_team_id text, p_app_id text, p_from text, p_until text DEFAULT NULL, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ids text[];
  v_next text;
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'rx_team_commit_history reads 1 to 100 commits per page';
  END IF;
  WITH RECURSIVE chain AS (
    SELECT c.commit_id, c.parent_ids[1] AS first_parent, 1 AS depth FROM rx_team.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_from AND c.commit_id IS DISTINCT FROM p_until
    UNION ALL
    SELECT c.commit_id, c.parent_ids[1], chain.depth + 1 FROM chain
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = chain.first_parent
    WHERE chain.depth < p_limit AND c.commit_id IS DISTINCT FROM p_until
  )
  SELECT array_agg(chain.commit_id ORDER BY chain.depth),
    (array_agg(chain.first_parent ORDER BY chain.depth DESC))[1]
  INTO v_ids, v_next
  FROM chain;
  RETURN jsonb_build_object(
    'commits', rx_team.commit_meta(p_team_id, p_app_id, coalesce(v_ids, '{}'::text[])),
    'more', coalesce(cardinality(v_ids), 0) = p_limit AND v_next IS NOT NULL AND v_next IS DISTINCT FROM p_until
      AND EXISTS (SELECT 1 FROM rx_team.commits c
        WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = v_next));
END
$$;

-- 分支提交的谱系：从 p_commit_id（含）沿第一父链走到第一个主干版本（根、主干上的压缩合并版本或双父合并版本）为止，含它，由新到旧。
-- 提交不存在时是空数组。成本与分支自己的长度有关。
CREATE OR REPLACE FUNCTION public.rx_team_commit_lineage(p_team_id text, p_app_id text, p_commit_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ids text[];
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  WITH RECURSIVE chain AS (
    SELECT c.commit_id, c.parent_ids[1] AS first_parent, c.kind, t.candidate_id, 1 AS depth FROM rx_team.commits c
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_commit_id
    UNION ALL
    SELECT c.commit_id, c.parent_ids[1], c.kind, t.candidate_id, chain.depth + 1 FROM chain
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = chain.first_parent
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE chain.kind = 'normal' AND chain.candidate_id IS NULL
  )
  SELECT array_agg(chain.commit_id ORDER BY chain.depth) INTO v_ids FROM chain;
  RETURN rx_team.commit_meta(p_team_id, p_app_id, coalesce(v_ids, '{}'::text[]));
END
$$;

-- 分区的根提交：第一台设备上传的那个没有父提交的版本（每个分区至多一个，唯一索引 commits_root）。结果是至多一个元素的数组，元素是提交的元数据（形状同
-- rx_team_commits），分区还没有任何提交时是空数组（SQL 的 NULL 留给「不是可读成员」）。
CREATE OR REPLACE FUNCTION public.rx_team_commit_root(p_team_id text, p_app_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_root text;
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  SELECT c.commit_id INTO v_root FROM rx_team.commits c
  WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND cardinality(c.parent_ids) = 0;
  RETURN rx_team.commit_meta(p_team_id, p_app_id, CASE WHEN v_root IS NULL THEN '{}'::text[] ELSE ARRAY[v_root] END);
END
$$;

-- 一批提交（至多 100 个）的字段级变更，可按实体 ID 筛（至多 1000 个）：按 p_commit_ids 的顺序、提交内按写入顺序。单元的形状同交换记录
-- 的单元，另带 commitId。
CREATE OR REPLACE FUNCTION public.rx_team_commit_changes(
  p_team_id text, p_app_id text, p_commit_ids text[], p_entity_ids text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  IF p_commit_ids IS NULL OR cardinality(p_commit_ids) > 100 OR cardinality(p_entity_ids) > 1000 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
      DETAIL = 'rx_team_commit_changes reads 0 to 100 commits and at most 1000 entity ids';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object('commitId', x.commit_id, 'unitId', x.unit_id,
        'transactionId', x.transaction_id, 'namespace', x.namespace, 'entity', x.entity, 'entityId', x.entity_id,
        'operation', x.operation, 'patch', x.patch, 'inversePatch', x.inverse_patch, 'origin', x.origin)
      ORDER BY i.position, x.sequence), '[]'::jsonb)
    FROM unnest(p_commit_ids) WITH ORDINALITY AS i(commit_id, position)
    JOIN rx_team.commit_changes x ON x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = i.commit_id
    WHERE p_entity_ids IS NULL OR x.entity_id = ANY (p_entity_ids));
END
$$;

-- 一批提交（至多 100 个）各改了几条记录（同一记录的多个单元算一条）：{ 提交标识: 条数 }，没有改动的提交不出现。
CREATE OR REPLACE FUNCTION public.rx_team_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  IF p_commit_ids IS NULL OR cardinality(p_commit_ids) > 100 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'rx_team_commit_change_counts reads 0 to 100 commits';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_object_agg(counted.commit_id, counted.records), '{}'::jsonb)
    FROM (
      SELECT x.commit_id, count(DISTINCT (x.namespace, x.entity, x.entity_id)) AS records
      FROM rx_team.commit_changes x
      WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = ANY (p_commit_ids)
      GROUP BY x.commit_id
    ) counted);
END
$$;

-- 工作台主干此刻的记录：{ head, records, more }，head 是主干头（分区没登记工作台时为 null，没有记录）。给了 p_entity_ids（至多 1000 个）
-- 只取这些实体 ID 的记录、不分页；不给时按（命名空间, 实体, 实体 ID）分页，一页至多 p_limit 条（1～1000），p_after 是上一页最后一条的
-- { namespace, entity, entityId }。记录的形状：namespace、entity、entityId、fields。
CREATE OR REPLACE FUNCTION public.rx_team_records(
  p_team_id text, p_app_id text, p_entity_ids text[] DEFAULT NULL, p_after jsonb DEFAULT NULL, p_limit integer DEFAULT 1000)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_head text;
  v_rows jsonb;
  v_count integer;
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 OR cardinality(p_entity_ids) > 1000
    OR (p_after IS NOT NULL AND (p_entity_ids IS NOT NULL OR jsonb_typeof(p_after -> 'namespace') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_after -> 'entity') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_after -> 'entityId') IS DISTINCT FROM 'string')) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
      DETAIL = 'rx_team_records reads at most 1000 entity ids, or pages of 1 to 1000 records after a record key';
  END IF;
  SELECT r.head INTO v_head FROM rx_team.workbenches w
  JOIN rx_team.refs r ON r.team_id = w.team_id AND r.app_id = w.app_id AND r.ref = w.trunk
  WHERE w.team_id = p_team_id AND w.app_id = p_app_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('namespace', page.namespace, 'entity', page.entity,
      'entityId', page.entity_id, 'fields', page.fields) ORDER BY page.namespace, page.entity, page.entity_id), '[]'::jsonb),
    count(*)
  INTO v_rows, v_count
  FROM (
    SELECT s.namespace, s.entity, s.entity_id, s.fields FROM rx_team.records s
    WHERE s.team_id = p_team_id AND s.app_id = p_app_id
      AND (p_entity_ids IS NULL OR s.entity_id = ANY (p_entity_ids))
      AND (p_after IS NULL OR (s.namespace, s.entity, s.entity_id)
        > (p_after ->> 'namespace', p_after ->> 'entity', p_after ->> 'entityId'))
    ORDER BY s.namespace, s.entity, s.entity_id
    LIMIT CASE WHEN p_entity_ids IS NULL THEN p_limit + 1 END
  ) page;
  IF p_entity_ids IS NULL AND v_count > p_limit THEN
    RETURN jsonb_build_object('head', v_head, 'records', v_rows - p_limit, 'more', true);
  END IF;
  RETURN jsonb_build_object('head', v_head, 'records', v_rows, 'more', false);
END
$$;

-- 合并候选的只读投影：可读成员看得到候选的归属（所属的 PR、基准、来源、目标、版本、批准归属、生成者与时间），不含冲突选择、冲突、
-- 检查与改动（读它们经命令入口的 GET）。候选只追加、不改写，所以这些列一经写下不再变。可见范围同 rx_team_refs（授权快照里的读权限）。
CREATE OR REPLACE VIEW public.rx_team_candidates WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.candidate_id, c.pull_id, c.base, c.source, c.target, c.schema_version, c.policy_revision,
    c.approval_base, c.created_by, c.created_at
  FROM rx_team.candidates c
  WHERE ('team:' || c.team_id) = ANY ((SELECT public.rx_caller_scopes('read'))::text[]);
REVOKE ALL ON public.rx_team_candidates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.rx_team_candidates TO authenticated;
-- 同 06 的 rx_team_refs：整库误授权之后只剩拒写触发器挡着，候选只追加的约定不取决于表权限。
DROP TRIGGER IF EXISTS reject_write ON public.rx_team_candidates;
CREATE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON public.rx_team_candidates
  FOR EACH ROW EXECUTE FUNCTION rx_team.reject_view_write();

REVOKE ALL ON FUNCTION public.rx_team_commits(text, text, text[]),
  public.rx_team_commit_history(text, text, text, text, integer),
  public.rx_team_commit_lineage(text, text, text),
  public.rx_team_commit_root(text, text),
  public.rx_team_commit_changes(text, text, text[], text[]),
  public.rx_team_commit_change_counts(text, text, text[]),
  public.rx_team_records(text, text, text[], jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_team_commits(text, text, text[]),
  public.rx_team_commit_history(text, text, text, text, integer),
  public.rx_team_commit_lineage(text, text, text),
  public.rx_team_commit_root(text, text),
  public.rx_team_commit_changes(text, text, text[], text[]),
  public.rx_team_commit_change_counts(text, text, text[]),
  public.rx_team_records(text, text, text[], jsonb, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
