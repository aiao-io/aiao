-- ============================================
-- 存储切到 rx_team：Admin 的附表与读平台存储的只读投影（ADMIN-US-290 阶段 C，AC#5、AC#11、AC#12；构建计划 §3、§9、§10.1）
-- ============================================
-- 阶段 C 起共享数据、提交、引用、数据 PR、候选、审核与工作台的规则和 schema 都存在平台的 rx_team（团队 SQL 06、07）：
--   - admin_private 的 commits、commit_changes、refs、prs、candidates、reviews、policies、schemas、record_keys 与 public.shared_records
--     这几张表不再建（建它们的迁移已删或改写，安装集核对的 teamStorageOnly 守着；public.shared_records 换成同名、同列的只读视图，客户端
--     读取契约不变）；阶段 C 之前装的库安装步骤以起点 pre-team-storage 拒绝，从空库重建（D-31、D-42 第 4 项，构建计划 C16）；
--   - Admin 在平台上缺的那几列放在这里的五张附表里（只放平台没有的数据，构建计划 C9）：
--       pull_meta       PR 的 Admin 修订号（Admin 的编号：建 PR 与新送审为 0，每次送审、改状态、生成预览、开关自动合并、合并、接替改指
--                       与推送各加一）、Admin 的当前预览与订阅者；每个 rx_team.pulls 行恰好一行（安装集核对的 pullMetaComplete）
--       candidate_meta  预览的 Admin 形状：冲突选择、冲突、检查、变更与覆盖标注，seq 是生成的先后
--       review_meta     审核的 Admin 标识（UUIDv7）、审核时的来源头、Admin 的审核修订号与阶段
--       schema_meta     数据模式版本的 Admin 描述（清单原文），只由初始化与部署登记以迁移所有者写
--       catalog_item_ids 商品记录标识的跨工作台唯一性（202612130282 的目录触发器维护）：主键冲突的 23505 在 admin_private，平台不把它当
--                       成可重试，Admin 的扩展交给命令入口重试，最后一次重试换成「已被别的工作台占用」（构建计划 C15）
--   - 读平台存储的只读投影与读取函数改读 rx_team 与附表，每个只在这个文件里定义一次（构建计划 §9；之前的定义随它们的迁移一起删掉）。
--     列的名字、类型与先后不变（admin_prs 的 revision 仍是 integer、各处的 at 仍是毫秒 bigint），可见范围仍是 can_read() 的成员资格，
--     与客户端读取契约的金样逐项相同（协作包 view-contract.integration.spec.ts）。public.admin_shared 从表换成共享引用上的视图，不再写第二份头。
--   - 平台存储上 Admin 读取路径要走的四个索引（名字以 admin_ 开头）：PR 按写入顺序、按作者、按来源分支翻页，主干记录按记录标识查。
-- 锁：附表的外键对平台的行取 KEY SHARE，与平台命令的 FOR NO KEY UPDATE 不冲突；附表只由命令入口的事务按平台的锁顺序写（构建计划 §6）。
-- 授权（最小权限，构建计划 §3.6）：附表开着行级安全，只授专用角色 admin_collaboration 并只对它建 admin_collaboration_service 策略
-- （202611180001 重跑时在同一个事务里授回）；catalog_item_ids 只由定义者权限的触发器写，谁都不授。投影由迁移所有者拥有、security_barrier，
-- 只授登录账号 SELECT；读取函数是定义者权限、search_path 为空，只授登录账号执行。新建的投影在这里挂上拒写触发器（202612120279），
-- 末尾再跑一次读取路径的邮箱验证核对（202612130280：读 rx_team 的客户端读取路径都要经 can_read() 或核对邮箱验证）。
-- 阶段 E2（读取，D-49）：浏览器的读取不再读这里的上移视图与函数（admin_prs、admin_candidates、admin_reviews、admin_commits、admin_shared、
-- shared_records，admin_commit_* 与 admin_shared_records、admin_review_inbox、admin_pr_page；阶段 E2 收尾删掉），变更请求、候选、审核、收件箱、回执与提交下发改读
-- 平台命令入口的 GET 与下载函数，版本历史读平台的 rx_team_commit_* 读取函数。留在这里的 Admin 读取只读 Admin 的表与平台的公开读取：
--   - admin_workspaces、admin_tasks 与 admin_task_page 的共享头与分支头读平台的引用视图 public.rx_team_refs，不再直读 rx_team.refs；
--   - admin_branch_overview 的领先、落后与最近推送读平台的 rx_team_commit_history 与 rx_team_commits，不再交回名下最近的变更请求（客户端向平台取）；
--   - 新增三个 Admin 附表的只读投影 admin_pull_meta、admin_candidate_meta、admin_review_meta，客户端在平台 GET 之外读它们、按标识拼起来
--     （admin_candidate_meta 另带平台候选表里的几列：平台没有候选到变更请求的公开读取，读旧候选的 GET 要重算改动、Admin 的候选上会对不上指纹）。
-- 全部语句幂等，可重复执行。
BEGIN;

-- 1. 附表

CREATE TABLE IF NOT EXISTS admin_private.pull_meta (
  team_id text NOT NULL,
  app_id text NOT NULL,
  pull_id text NOT NULL,
  revision integer NOT NULL,
  candidate_id text,
  subscribers text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (team_id, app_id, pull_id),
  FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls(team_id, app_id, pull_id),
  FOREIGN KEY (team_id, app_id, candidate_id) REFERENCES rx_team.candidates(team_id, app_id, candidate_id),
  CONSTRAINT pull_meta_revision CHECK (revision >= 0)
);

CREATE TABLE IF NOT EXISTS admin_private.candidate_meta (
  team_id text NOT NULL,
  app_id text NOT NULL,
  candidate_id text NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  resolutions jsonb NOT NULL,
  conflicts jsonb NOT NULL,
  checks jsonb NOT NULL,
  changes jsonb NOT NULL,
  overrides jsonb NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (team_id, app_id, candidate_id),
  FOREIGN KEY (team_id, app_id, candidate_id) REFERENCES rx_team.candidates(team_id, app_id, candidate_id),
  CONSTRAINT candidate_meta_arrays CHECK (
    jsonb_typeof(resolutions) = 'array' AND jsonb_typeof(conflicts) = 'array' AND jsonb_typeof(checks) = 'array'
    AND jsonb_typeof(changes) = 'array' AND jsonb_typeof(overrides) = 'array'
  )
);

CREATE TABLE IF NOT EXISTS admin_private.review_meta (
  team_id text NOT NULL,
  app_id text NOT NULL,
  pull_id text NOT NULL,
  seq bigint NOT NULL,
  id text NOT NULL,
  source text,
  revision integer NOT NULL,
  stage_id text NOT NULL,
  PRIMARY KEY (team_id, app_id, pull_id, seq),
  FOREIGN KEY (team_id, app_id, pull_id, seq) REFERENCES rx_team.reviews(team_id, app_id, pull_id, seq),
  CONSTRAINT review_meta_id UNIQUE (team_id, app_id, id),
  CONSTRAINT review_meta_revision CHECK (revision >= 0)
);

CREATE TABLE IF NOT EXISTS admin_private.schema_meta (
  team_id text NOT NULL,
  app_id text NOT NULL,
  version integer NOT NULL,
  manifest jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, app_id, version),
  FOREIGN KEY (team_id, app_id, version) REFERENCES rx_team.schema_versions(team_id, app_id, version),
  CONSTRAINT schema_meta_manifest CHECK (jsonb_typeof(manifest) = 'object')
);

-- 删工作区时一并删掉它认领的标识（发布触发器在主干记录删掉时也会释放，删工作区的顺序里工作区行先删）
CREATE TABLE IF NOT EXISTS admin_private.catalog_item_ids (
  entity_id text PRIMARY KEY,
  team_id text NOT NULL,
  app_id text NOT NULL,
  FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id) ON DELETE CASCADE
);

REVOKE ALL ON admin_private.pull_meta, admin_private.candidate_meta, admin_private.review_meta, admin_private.schema_meta,
  admin_private.catalog_item_ids FROM PUBLIC, anon, authenticated, admin_collaboration;
GRANT SELECT, INSERT, UPDATE (revision, candidate_id, subscribers) ON admin_private.pull_meta TO admin_collaboration;
GRANT SELECT, INSERT ON admin_private.candidate_meta, admin_private.review_meta TO admin_collaboration;
GRANT SELECT ON admin_private.schema_meta TO admin_collaboration;
DO $$
DECLARE
  v_table regclass;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['admin_private.pull_meta', 'admin_private.candidate_meta', 'admin_private.review_meta',
    'admin_private.schema_meta', 'admin_private.catalog_item_ids']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', v_table);
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['admin_private.pull_meta', 'admin_private.candidate_meta', 'admin_private.review_meta',
    'admin_private.schema_meta']::regclass[] LOOP
    EXECUTE pg_catalog.format('DROP POLICY IF EXISTS admin_collaboration_service ON %s', v_table);
    EXECUTE pg_catalog.format(
      'CREATE POLICY admin_collaboration_service ON %s TO admin_collaboration USING (true) WITH CHECK (true)', v_table
    );
  END LOOP;
END $$;

-- 2. 平台存储上 Admin 读取路径的索引

-- 变更请求页与团队页按写入顺序（平台的 seq）倒序翻页，「我发起的」按作者，分支概览、分支投影与名下工作按来源分支
CREATE INDEX IF NOT EXISTS admin_pulls_order ON rx_team.pulls (team_id, app_id, seq);
CREATE INDEX IF NOT EXISTS admin_pulls_author ON rx_team.pulls (team_id, app_id, author_id, seq);
CREATE INDEX IF NOT EXISTS admin_pulls_source ON rx_team.pulls (team_id, app_id, source_ref, seq);
-- 主干记录按记录标识查（Admin 的记录标识在工作台里跨实体唯一，就是平台的 entity_id；不建唯一索引：那里的 23505 平台按可重试处理）
CREATE INDEX IF NOT EXISTS admin_records_id ON rx_team.records (team_id, app_id, entity_id);
-- 阶段 E2：候选按所属变更请求读（admin_candidate_meta 的 pr_id），Admin 当前预览反查变更请求（admin_pull_meta 按预览标识读）
CREATE INDEX IF NOT EXISTS admin_candidates_pull ON rx_team.candidates (team_id, app_id, pull_id);
CREATE INDEX IF NOT EXISTS pull_meta_candidate ON admin_private.pull_meta (team_id, app_id, candidate_id);

-- 3. 只读投影（以所有者身份读，可见范围写在条件里，security_barrier 防止调用方的筛选先于条件求值）

-- 共享头：主干引用 shared 的头，只给这个工作台的可读成员
CREATE OR REPLACE VIEW public.admin_shared WITH (security_barrier = true) AS
  SELECT r.team_id, r.app_id, r.head
  FROM rx_team.refs r
  JOIN admin_private.workspaces w ON w.team_id = r.team_id AND w.app_id = r.app_id
  WHERE r.ref = 'shared' AND admin_private.can_read(r.team_id, r.app_id);

-- 工作区行：治理行 × 平台的工作台（数据模式版本、规则版本、审批阶段与保留批准）× 主干头 × 根 × 版本行与配额。只列调用者自己是可读成员的
-- 工作区（直接读成员行，核对邮箱验证）
CREATE OR REPLACE VIEW public.admin_workspaces WITH (security_barrier = true) AS
  SELECT w.team_id, w.app_id, w.name, b.schema_version, b.policy_revision AS policy_version,
    b.policy -> 'stages' AS policy_stages, r.head, v.revision, v.audit_count,
    (SELECT c.commit_id FROM rx_team.commits c
      WHERE c.team_id = w.team_id AND c.app_id = w.app_id AND cardinality(c.parent_ids) = 0) AS root,
    v.mainline_versions, v.storage_bytes, w.quota_versions, w.quota_storage,
    coalesce((b.policy ->> 'keepApprovals')::boolean, false) AS policy_keep_approvals
  FROM admin_private.memberships m
  JOIN admin_private.workspaces w ON w.team_id = m.team_id AND w.app_id = m.app_id
  JOIN rx_team.workbenches b ON b.team_id = w.team_id AND b.app_id = w.app_id
  JOIN public.rx_team_refs r ON r.team_id = w.team_id AND r.app_id = w.app_id AND r.ref = b.trunk
  JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
  WHERE m.user_id = auth.uid()::text AND m.can_read AND admin_private.caller_verified();

-- 数据模式版本：Admin 的描述
CREATE OR REPLACE VIEW public.admin_schemas WITH (security_barrier = true) AS
  SELECT s.team_id, s.app_id, s.version, s.manifest, s.created_at
  FROM admin_private.schema_meta s
  WHERE admin_private.can_read(s.team_id, s.app_id);

-- 数据 PR：平台的 PR × Admin 的修订号、当前预览与订阅者。状态按 Admin 的四种：打开着的草稿 draft、打开着的 review、closed、merged
CREATE OR REPLACE VIEW public.admin_prs WITH (security_barrier = true) AS
  SELECT p.team_id, p.app_id, p.pull_id AS id, substr(p.source_ref, 7) AS task_id, p.author_id, p.title, p.description,
    'shared'::text AS target,
    CASE WHEN p.state = 'open' AND p.draft THEN 'draft' WHEN p.state = 'open' THEN 'review' ELSE p.state END AS status,
    m.revision, m.candidate_id, m.subscribers, p.seq, p.auto_merge_by, p.auto_merge_generation, p.auto_merge_source
  FROM rx_team.pulls p
  JOIN admin_private.pull_meta m ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.pull_id = p.pull_id
  WHERE admin_private.can_read(p.team_id, p.app_id);

-- 合并预览：平台的候选 × Admin 形状的选择、冲突、检查、变更与覆盖标注；批准归属是自己时为空
CREATE OR REPLACE VIEW public.admin_candidates WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.candidate_id AS id, c.pull_id AS pr_id, c.base, c.source, c.target, c.schema_version,
    c.policy_revision AS policy_version, m.resolutions, m.conflicts, m.checks, c.created_by AS actor_id,
    (extract(epoch FROM c.created_at) * 1000)::bigint AS at, m.changes, m.seq, m.overrides,
    nullif(c.approval_base, c.candidate_id) AS approval_base_id
  FROM rx_team.candidates c
  JOIN admin_private.candidate_meta m ON m.team_id = c.team_id AND m.app_id = c.app_id AND m.candidate_id = c.candidate_id
  WHERE admin_private.can_read(c.team_id, c.app_id);

-- 审核记录：平台的审核（按平台的接受顺序 seq）× Admin 的标识、审核时的来源头、修订号与阶段
CREATE OR REPLACE VIEW public.admin_reviews WITH (security_barrier = true) AS
  SELECT r.team_id, r.app_id, m.id, r.pull_id AS pr_id, r.reviewer_id, m.source, r.candidate_id, m.stage_id,
    r.verdict AS decision, r.generation, m.revision, r.reason, (extract(epoch FROM r.created_at) * 1000)::bigint AS at,
    r.dismissed_reviewer_id, r.seq
  FROM rx_team.reviews r
  JOIN admin_private.review_meta m ON m.team_id = r.team_id AND m.app_id = r.app_id AND m.pull_id = r.pull_id
    AND m.seq = r.seq
  WHERE admin_private.can_read(r.team_id, r.app_id);

-- 分支：Admin 的分支登记与状态行 × 平台的引用 tasks/<分支>（头）。in_archive 的「名下有已合并的变更请求」读平台的 PR
CREATE OR REPLACE VIEW public.admin_tasks WITH (security_barrier = true) AS
  SELECT t.team_id, t.app_id, t.id, st.name, st.owner_id, t.base, t.origin_task_id, r.head, t.seq,
    t.succeeded_from, t.origin_base, n.id AS succeeded_by,
    st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
    st.changed_by AS state_changed_by,
    st.deleted_at IS NOT NULL AS deleted,
    (st.archived_at IS NOT NULL OR n.id IS NOT NULL OR EXISTS (
      SELECT 1 FROM rx_team.pulls p
      WHERE p.team_id = t.team_id AND p.app_id = t.app_id AND p.source_ref = 'tasks/' || t.id AND p.state = 'merged'
    )) AS in_archive,
    st.past_owners, st.version_authors, st.transfer_to, st.transfer_by, st.transfer_at
  FROM admin_private.tasks t
  JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
  JOIN public.rx_team_refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
  LEFT JOIN admin_private.tasks n ON n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id
  WHERE admin_private.can_read(t.team_id, t.app_id);

-- 提交元数据：交换记录去掉单元与内容指纹；主干上的压缩合并版本带它依据的候选（平台的 trunk_commits.candidate_id）；
-- created_at 按 toISOString() 的写法（UTC、毫秒）
CREATE OR REPLACE VIEW public.admin_commits WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.commit_id AS id, c.parent_ids, c.kind, c.author_id, c.message, t.candidate_id,
    to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, c.seq
  FROM rx_team.commits c
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
  WHERE admin_private.can_read(c.team_id, c.app_id);

-- 阶段 E2 的 Admin 附表只读投影（D-49 第 2 项）：变更请求、候选与审核的平台部分经平台命令入口的 GET 读（TeamPullClient），Admin 自己的附属数据
-- 经这三个只读投影读，在客户端按标识拼起来。只列 Admin 附表的列，可见范围同其余投影（can_read() 的成员资格）。
-- PR 的订阅者与 Admin 的当前预览（修订号是 Admin 编号，只在服务端用，客户端改用平台的修订号，不放进投影）
CREATE OR REPLACE VIEW public.admin_pull_meta WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.pull_id AS id, m.candidate_id, m.subscribers
  FROM admin_private.pull_meta m
  WHERE admin_private.can_read(m.team_id, m.app_id);

-- 预览：Admin 形状的冲突选择、冲突、检查、变更与覆盖标注，连同它在平台候选表里的几列（所属的变更请求、基准、来源、目标、版本、批准归属、生成者与时间）。
-- 平台没有候选到变更请求的公开读取，命令入口的 GET 读旧候选要按候选绑定的历史重算改动、Admin 的候选上重算的指纹对不上时整条拒绝
-- （candidate_inconsistent，repository.integration.spec 的随机历史复现），所以平台的这几列在这里随附表一起交出、不重算；批准归属是自己时为空
CREATE OR REPLACE VIEW public.admin_candidate_meta WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.candidate_id AS id, c.pull_id AS pr_id, c.base, c.source, c.target, c.schema_version,
    c.policy_revision AS policy_version, m.resolutions, m.conflicts, m.checks, c.created_by AS actor_id,
    (extract(epoch FROM c.created_at) * 1000)::bigint AS at, m.changes, m.seq, m.overrides,
    nullif(c.approval_base, c.candidate_id) AS approval_base_id
  FROM admin_private.candidate_meta m
  JOIN rx_team.candidates c ON c.team_id = m.team_id AND c.app_id = m.app_id AND c.candidate_id = m.candidate_id
  WHERE admin_private.can_read(m.team_id, m.app_id);

-- 审核的 Admin 标识、审核时的来源头、Admin 的审核修订号与阶段；seq 是平台的接受顺序，与平台的审核记录一一对应
CREATE OR REPLACE VIEW public.admin_review_meta WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.pull_id AS pr_id, m.seq, m.id, m.source, m.revision, m.stage_id
  FROM admin_private.review_meta m
  WHERE admin_private.can_read(m.team_id, m.app_id);

-- 主干记录：客户端读取契约里的 public.shared_records（原来是开着行级安全、只有读策略的表）改成平台主干记录上的只读视图，列与写法
-- 不变（Admin 的记录标识就是平台的 entity_id），只列调用者可读的工作台；阶段 E2 客户端改读平台之后删掉。名字不以 admin_ 开头，
-- 拒写触发器在下面单独挂。
CREATE OR REPLACE VIEW public.shared_records WITH (security_barrier = true) AS
  SELECT r.team_id, r.app_id, r.entity_id AS record_id, r.entity, r.fields
  FROM rx_team.records r
  JOIN admin_private.workspaces w ON w.team_id = r.team_id AND w.app_id = r.app_id
  WHERE admin_private.can_read(r.team_id, r.app_id);

REVOKE ALL ON public.admin_shared, public.admin_workspaces, public.admin_schemas, public.admin_prs, public.admin_candidates,
  public.admin_reviews, public.admin_tasks, public.admin_commits, public.shared_records, public.admin_pull_meta,
  public.admin_candidate_meta, public.admin_review_meta FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_shared, public.admin_workspaces, public.admin_schemas, public.admin_prs, public.admin_candidates,
  public.admin_reviews, public.admin_tasks, public.admin_commits, public.shared_records, public.admin_pull_meta,
  public.admin_candidate_meta, public.admin_review_meta TO authenticated;

-- 4. 读取函数（一条语句、一份快照，返回 JSON 以免受 PostgREST 行数上限截断）：不可读的工作区返回 NULL；只读、不加锁。
-- 版本在主干上的位置：根是 0，主干第一父链上的合并版本是平台的主干序号（rx_team.trunk_commits.mainline_seq）；双父合并带进主干的侧枝
-- 版本归到它的合并版本（merge_seq，压缩进主干的分支版本 squashed 不算侧枝，照旧是分支上的版本）。Admin 的工作台只做压缩合并（D-25
-- 第 5 项），侧枝只在平台的双父合并里出现，按写入顺序排在它的合并版本前面（父先于子）。

-- 共享记录连同共享头：同一条语句读出，客户端据头判断记录与它手里的版本是否一致（记录标识即平台的 entity_id）
CREATE OR REPLACE FUNCTION public.admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'head', (SELECT r.head FROM rx_team.refs r
      WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = 'shared'),
    'records', (SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', s.entity_id, 'entity', s.entity,
        'fields', s.fields) ORDER BY s.entity_id), '[]'::jsonb)
      FROM rx_team.records s
      WHERE s.team_id = p_team_id AND s.app_id = p_app_id
        AND (p_record_ids IS NULL OR s.entity_id = ANY (p_record_ids))))
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 任务提交的血缘：沿第一父走到第一个主干上的提交（根，或带候选的压缩合并版本，或双父合并版本）为止，含它
CREATE OR REPLACE FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    WITH RECURSIVE chain AS (
      SELECT c.commit_id AS id, c.first_parent AS parent_id, c.kind, t.candidate_id FROM rx_team.commits c
      LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_id
      UNION
      SELECT c.commit_id, c.first_parent, c.kind, t.candidate_id FROM chain
      JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = chain.parent_id
      LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
      WHERE chain.kind = 'normal' AND chain.candidate_id IS NULL
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'parent_id', parent_id, 'kind', kind,
        'candidate_id', candidate_id)), '[]'::jsonb)
    FROM chain
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 沿第一父链的一段版本历史（至多 101 个，到 p_until 为止，不含它）
CREATE OR REPLACE FUNCTION public.admin_commit_history(
  p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    WITH RECURSIVE chain AS (
      SELECT c.commit_id AS id, c.first_parent, 1 AS depth FROM rx_team.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_from AND p_limit >= 1
        AND c.commit_id IS DISTINCT FROM p_until
      UNION ALL
      SELECT c.commit_id, c.first_parent, chain.depth + 1 FROM chain
      JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = chain.first_parent
      WHERE chain.depth < least(p_limit, 101) AND c.commit_id IS DISTINCT FROM p_until
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.commit_id, 'parent_ids', to_jsonb(c.parent_ids), 'kind', c.kind,
        'author_id', c.author_id, 'message', c.message, 'candidate_id', t.candidate_id,
        'created_at', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY chain.depth),
      '[]'::jsonb)
    FROM chain
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = chain.id
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 一批版本的字段级变更（可按记录标识筛）
CREATE OR REPLACE FUNCTION public.admin_commit_changes(
  p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[] DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    SELECT coalesce(jsonb_agg(jsonb_build_object('commit_id', x.commit_id, 'sequence', x.sequence,
        'unit_id', x.unit_id, 'transaction_id', x.transaction_id, 'namespace', x.namespace, 'entity', x.entity,
        'entity_id', x.entity_id, 'operation', x.operation, 'patch', x.patch, 'inverse_patch', x.inverse_patch,
        'origin', x.origin) ORDER BY x.commit_id, x.sequence), '[]'::jsonb)
    FROM rx_team.commit_changes x
    WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = ANY (p_commit_ids)
      AND (p_record_ids IS NULL OR x.entity_id = ANY (p_record_ids))
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 版本历史每行的「改了几条记录」（ADMIN-US-258）：一次至多数前 100 个标识，没有改动的版本不出现（按 0 呈现）
CREATE OR REPLACE FUNCTION public.admin_commit_change_counts(
  p_team_id text, p_app_id text, p_commit_ids text[]
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    SELECT coalesce(jsonb_object_agg(counted.commit_id, counted.records), '{}'::jsonb)
    FROM (
      SELECT x.commit_id, count(DISTINCT x.entity_id) AS records
      FROM rx_team.commit_changes x
      WHERE x.team_id = p_team_id AND x.app_id = p_app_id
        AND x.commit_id = ANY (coalesce(p_commit_ids[1:100], '{}'::text[]))
      GROUP BY x.commit_id
    ) counted
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 下发接口（ADMIN-US-221、ADMIN-US-248 的按主干位置增量下发）：客户端已知的提交（p_known，连同它们的祖先）之后、到分支 p_ref
-- （'shared' 或 'tasks/<任务 ID>'）的头为止的交换记录，形状就是平台 importCommits() 收的批次（与平台的 rx_team.commit_records() 同一份）：
-- 父先于子，最后一个是这一页的头。已知集合只沿不在主干上的版本往回展开、遇到主干上的版本即停，它以下的主干由已知的最大位置代表；读主干时
-- 按「位置大于已知的最大位置」取一页，侧枝随它的合并版本一起下发；读分支时从分支头沿第一父链走到主干上的版本（分支起点）为止，再接上
-- 起点以下、已知位置以上的主干版本。每页至多 p_limit 个提交（1～100），只在主干版本处断开。结果 { head, more, remaining, commits }：
-- head 是分支此刻的头（分支不存在时为 null），more 表示这一页之后还有，remaining 是从已知之后到头还要下发的提交数（含本页）。
CREATE OR REPLACE FUNCTION public.admin_commit_exchange(
  p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE
  branch AS (
    SELECT r.head FROM rx_team.refs r
    WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = p_ref
  ),
  known AS (
    SELECT c.commit_id AS id, c.parent_ids,
      CASE WHEN cardinality(c.parent_ids) = 0 THEN 0 ELSE t.mainline_seq END AS mainline_seq
    FROM rx_team.commits c
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = ANY (coalesce(p_known, '{}'::text[]))
    UNION
    SELECT c.commit_id, c.parent_ids, CASE WHEN cardinality(c.parent_ids) = 0 THEN 0 ELSE t.mainline_seq END
    FROM known k
    CROSS JOIN LATERAL unnest(k.parent_ids) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE k.mainline_seq IS NULL
  ),
  frontier AS (
    SELECT coalesce(max(mainline_seq), -1) AS seq FROM known
  ),
  -- 分支部分：从分支头沿第一父链走到主干上的版本、已知版本或已随已知主干下发过的侧枝版本为止（读主干时分支头本身在主干上，这部分为空）
  walk AS (
    SELECT c.commit_id AS id, c.first_parent,
      CASE WHEN cardinality(c.parent_ids) = 0 THEN 0 ELSE t.mainline_seq END AS mainline_seq,
      CASE WHEN t.mainline_seq IS NULL AND NOT t.squashed THEN t.merge_seq END AS merged_seq,
      0 AS depth
    FROM rx_team.commits c
    JOIN branch ON c.commit_id = branch.head
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id
    UNION ALL
    SELECT c.commit_id, c.first_parent,
      CASE WHEN cardinality(c.parent_ids) = 0 THEN 0 ELSE t.mainline_seq END,
      CASE WHEN t.mainline_seq IS NULL AND NOT t.squashed THEN t.merge_seq END,
      w.depth + 1
    FROM walk w
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = w.first_parent
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    CROSS JOIN frontier
    WHERE w.mainline_seq IS NULL AND (w.merged_seq IS NULL OR w.merged_seq > frontier.seq)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = w.id)
  ),
  tip AS (
    SELECT w.id, w.depth FROM walk w CROSS JOIN frontier
    WHERE w.mainline_seq IS NULL AND (w.merged_seq IS NULL OR w.merged_seq > frontier.seq)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = w.id)
  ),
  -- 主干部分的上界：读主干时是分支头的位置，读分支时是分支起点的位置；分支部分停在已知版本上时没有主干部分
  top AS (
    SELECT coalesce(max(mainline_seq), -1) AS seq FROM walk
  ),
  page_size AS (
    SELECT greatest(1, least(p_limit, 100)) AS n
  ),
  -- 主干部分的一页：根（位置 0）与位置在区间里的合并版本，按位置取；合并版本按主干序号的区间走 trunk_commits_mainline，只读这一页
  main_page AS (
    SELECT x.id, x.grp FROM (
      SELECT c.commit_id AS id, 0::bigint AS grp FROM rx_team.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND cardinality(c.parent_ids) = 0
        AND (SELECT seq FROM frontier) < 0 AND (SELECT seq FROM top) >= 0
      UNION ALL
      (SELECT t.commit_id, t.mainline_seq FROM rx_team.trunk_commits t
        WHERE t.team_id = p_team_id AND t.app_id = p_app_id
          AND t.mainline_seq > (SELECT seq FROM frontier) AND t.mainline_seq <= (SELECT seq FROM top)
        ORDER BY t.mainline_seq
        LIMIT (SELECT n FROM page_size))
    ) x
    ORDER BY x.grp
    LIMIT (SELECT n FROM page_size)
  ),
  -- 一页的候选：主干版本各成一组（侧枝按写入顺序排在它的合并版本前面），分支部分排在全部主干版本之后、由旧到新
  grouped AS (
    SELECT t.commit_id AS id, t.merge_seq AS grp, 1 AS rank, c.seq AS tie
    FROM rx_team.trunk_commits t
    JOIN rx_team.commits c ON c.team_id = t.team_id AND c.app_id = t.app_id AND c.commit_id = t.commit_id
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id AND t.mainline_seq IS NULL AND NOT t.squashed
      AND t.merge_seq IN (SELECT grp FROM main_page)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = t.commit_id)
    UNION ALL
    SELECT id, grp, 0, 0 FROM main_page
    UNION ALL
    SELECT tip.id, top.seq + 1 + (SELECT max(depth) FROM tip) - tip.depth, 0, 0 FROM tip, top
  ),
  numbered AS (
    SELECT id, row_number() OVER (ORDER BY grp, rank DESC, tie) AS position,
      count(*) OVER (ORDER BY grp) AS through_group
    FROM grouped
  ),
  page AS (
    SELECT id, position FROM numbered
    WHERE through_group <= greatest((SELECT n FROM page_size), (SELECT min(through_group) FROM numbered))
  ),
  -- 从已知版本之后到分支头还要下发的版本数（含本页）：主干部分的位置差、随它们下发的侧枝与分支部分
  pending AS (
    SELECT greatest(top.seq - frontier.seq, 0)
      + (SELECT count(*) FROM rx_team.trunk_commits t
         WHERE t.team_id = p_team_id AND t.app_id = p_app_id AND t.mainline_seq IS NULL AND NOT t.squashed
           AND t.merge_seq > (SELECT seq FROM frontier) AND t.merge_seq <= (SELECT seq FROM top)
           AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = t.commit_id))
      + (SELECT count(*) FROM tip) AS total
    FROM frontier, top
  )
  SELECT jsonb_build_object(
    'head', (SELECT head FROM branch),
    'more', (SELECT total FROM pending) > (SELECT count(*) FROM page),
    'remaining', (SELECT total FROM pending),
    'commits', rx_team.commit_records(p_team_id, p_app_id, ARRAY(SELECT page.id FROM page ORDER BY page.position)))
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 分支自己的版本链按页读（ADMIN-US-254）：从 p_from 沿第一父链走到 p_until（不含）或走满 p_limit 个版本（1～100）为止
CREATE OR REPLACE FUNCTION public.admin_commit_path_page(
  p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_page jsonb;
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'admin_commit_path_page reads 1 to 100 versions per page' USING ERRCODE = '22023';
  END IF;
  WITH RECURSIVE chain AS (
    SELECT c.commit_id AS id, c.first_parent AS parent_id, c.kind, t.candidate_id, 1 AS depth FROM rx_team.commits c
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_from AND c.commit_id IS DISTINCT FROM p_until
    UNION ALL
    SELECT c.commit_id, c.first_parent, c.kind, t.candidate_id, chain.depth + 1 FROM chain
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = chain.parent_id
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE chain.depth < p_limit AND c.commit_id IS DISTINCT FROM p_until
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', chain.id, 'parent_id', chain.parent_id, 'kind', chain.kind,
      'candidate_id', chain.candidate_id) ORDER BY chain.depth), '[]'::jsonb)
  INTO v_page
  FROM chain;
  RETURN v_page;
END;
$$;

-- 分支页每行的概览（ADMIN-US-253）：ahead 是分支头沿第一父链回到起点经过的版本数（封顶 101），behind 是主干头沿第一父链回到起点经过的
-- 版本数（封顶 101），pushedAt 是分支头版本的时间（等于起点时为 null）。一次至多看前 50 个标识。阶段 E2 起只读 Admin 的分支登记与平台的公开
-- 读取（引用视图 rx_team_refs、版本历史函数 rx_team_commit_history 与 rx_team_commits，D-49 第 1 项），不再读 rx_team 的表；名下最近的变更请求
-- （原来的 request）在客户端经平台命令入口的 GET 取。历史函数一次至多走 100 个版本，超过一页即封顶 101。
CREATE OR REPLACE FUNCTION public.admin_branch_overview(
  p_team_id text, p_app_id text, p_task_ids text[]
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_shared text;
  v_task record;
  v_ahead jsonb;
  v_behind jsonb;
  v_result jsonb := '{}'::jsonb;
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  SELECT s.head INTO v_shared FROM public.rx_team_refs s
  WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.ref = 'shared';
  IF v_shared IS NULL THEN
    RETURN v_result;
  END IF;
  FOR v_task IN
    SELECT t.id, t.base, r.head FROM admin_private.tasks t
    JOIN public.rx_team_refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id AND t.id = ANY (coalesce(p_task_ids[1:50], '{}'::text[]))
  LOOP
    v_ahead := public.rx_team_commit_history(p_team_id, p_app_id, v_task.head, v_task.base, 100);
    v_behind := public.rx_team_commit_history(p_team_id, p_app_id, v_shared, v_task.base, 100);
    v_result := v_result || jsonb_build_object(v_task.id, jsonb_build_object(
      'ahead', CASE WHEN (v_ahead ->> 'more')::boolean THEN 101 ELSE jsonb_array_length(v_ahead -> 'commits') END,
      'behind', CASE WHEN (v_behind ->> 'more')::boolean THEN 101 ELSE jsonb_array_length(v_behind -> 'commits') END,
      'pushedAt', CASE WHEN v_task.head IS DISTINCT FROM v_task.base
        THEN public.rx_team_commits(p_team_id, p_app_id, ARRAY[v_task.head]) -> 0 ->> 'createdAt' END
    ));
  END LOOP;
  RETURN v_result;
END
$$;

-- 审核收件箱（ADMIN-US-255）：等调用者审核的变更请求（审核中、不是自己发起的；免审批时有合并权的成员，需要审核时按审核资格与阶段名单，
-- 并且调用者还没有对 Admin 的当前预览批准、或要求修改之后来源有了新版本）。直接读成员行，核对邮箱验证
CREATE OR REPLACE FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT jsonb_agg(p.pull_id ORDER BY p.seq)
    FROM rx_team.pulls p
    JOIN admin_private.pull_meta pm ON pm.team_id = p.team_id AND pm.app_id = p.app_id AND pm.pull_id = p.pull_id
    JOIN admin_private.memberships m
      ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.user_id = auth.uid()::text AND m.can_read
        AND admin_private.caller_verified()
    JOIN rx_team.workbenches w ON w.team_id = p.team_id AND w.app_id = p.app_id
    JOIN admin_private.task_states s
      ON s.team_id = p.team_id AND s.app_id = p.app_id AND 'tasks/' || s.task_id = p.source_ref
    LEFT JOIN rx_team.refs r ON r.team_id = p.team_id AND r.app_id = p.app_id AND r.ref = p.source_ref
    LEFT JOIN rx_team.candidates c ON c.team_id = p.team_id AND c.app_id = p.app_id AND c.candidate_id = pm.candidate_id
    LEFT JOIN admin_private.candidate_meta cm
      ON cm.team_id = c.team_id AND cm.app_id = c.app_id AND cm.candidate_id = c.candidate_id
    LEFT JOIN LATERAL (
      SELECT v.verdict AS decision, v.candidate_id, vm.source FROM rx_team.reviews v
      JOIN admin_private.review_meta vm
        ON vm.team_id = v.team_id AND vm.app_id = v.app_id AND vm.pull_id = v.pull_id AND vm.seq = v.seq
      WHERE v.team_id = p.team_id AND v.app_id = p.app_id AND v.pull_id = p.pull_id
        AND v.reviewer_id = m.user_id AND v.verdict <> 'dismiss'
      ORDER BY v.seq DESC LIMIT 1
    ) latest ON true
    WHERE p.team_id = p_team_id AND p.app_id = p_app_id AND p.state = 'open' AND NOT p.draft AND p.author_id <> m.user_id
      AND (
        (
          jsonb_array_length(w.policy -> 'stages') = 0 AND 'merge' = ANY (m.permissions)
        ) OR (
          jsonb_array_length(w.policy -> 'stages') > 0 AND 'review' = ANY (m.permissions)
          AND s.owner_id <> m.user_id
          AND NOT (m.user_id = ANY (s.past_owners))
          AND NOT (m.user_id = ANY (s.version_authors))
          AND NOT (c.created_by IS NOT DISTINCT FROM m.user_id AND cm.resolutions @> '[{"choice": "custom"}]'::jsonb)
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(w.policy -> 'stages') stage
            WHERE jsonb_array_length(stage -> 'reviewers') = 0 OR (stage -> 'reviewers') ? m.user_id
          )
          AND (
            latest.decision IS NULL
            OR (latest.decision = 'approve' AND latest.candidate_id IS DISTINCT FROM pm.candidate_id)
            OR (latest.decision = 'request_changes' AND latest.source IS DISTINCT FROM r.head)
          )
        )
      )
  ), '[]'::jsonb)
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

-- 团队页与变更请求页的变更请求窗口（ADMIN-US-248、ADMIN-US-265）：按平台的 seq 倒序、带上限地走 admin_pulls_order（可选的 p_author_id
-- 走 admin_pulls_author），行的紧凑写法同之前（空的列不写，目标恒为 shared 不写，说明为空串、订阅名单正好只有作者时不写）
CREATE OR REPLACE FUNCTION public.admin_pr_page(
  p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'admin_pr_page reads 1 to 500 change requests per page' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', p.pull_id, 'task_id', substr(p.source_ref, 7), 'author_id', p.author_id, 'title', p.title,
      'description', nullif(p.description, ''),
      'status', CASE WHEN p.state = 'open' AND p.draft THEN 'draft' WHEN p.state = 'open' THEN 'review' ELSE p.state END,
      'revision', m.revision, 'candidate_id', m.candidate_id,
      'subscribers', CASE WHEN m.subscribers = ARRAY[p.author_id] THEN NULL ELSE to_jsonb(m.subscribers) END,
      'auto_merge_by', p.auto_merge_by, 'auto_merge_generation', p.auto_merge_generation,
      'auto_merge_source', p.auto_merge_source, 'seq', p.seq
    )) ORDER BY p.seq DESC), '[]'::jsonb)
    FROM (
      (SELECT x.* FROM rx_team.pulls x
        WHERE p_author_id IS NULL AND x.team_id = p_team_id AND x.app_id = p_app_id
          AND x.seq < coalesce(p_before, 9223372036854775807)
        ORDER BY x.seq DESC LIMIT p_limit)
      UNION ALL
      (SELECT x.* FROM rx_team.pulls x
        WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.author_id = p_author_id
          AND x.seq < coalesce(p_before, 9223372036854775807)
        ORDER BY x.seq DESC LIMIT p_limit)
    ) p
    JOIN admin_private.pull_meta m ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.pull_id = p.pull_id
  );
END $$;

-- 团队页本人的分支窗口（ADMIN-US-248）：当前所有者是 p_owner_id 的分支，两路各自带上限地取再合并（登记所有者也是他的，走 tasks_owner；
-- 移交来的，走 task_states_moved），头取自平台的引用
CREATE OR REPLACE FUNCTION public.admin_task_page(
  p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_before bigint := coalesce(p_before, 9223372036854775807);
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_owner_id IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'admin_task_page reads 1 to 500 branches of one owner per page' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', t.id, 'name', st.name, 'base', t.base, 'origin_task_id', t.origin_task_id, 'head', r.head, 'seq', t.seq,
      'succeeded_from', t.succeeded_from, 'origin_base', t.origin_base, 'succeeded_by', n.id,
      'archived_at', st.archived_at, 'deleted_at', st.deleted_at, 'state_revision', st.revision,
      'state_changed_at', st.changed_at, 'state_changed_by', st.changed_by,
      'past_owners', CASE WHEN st.past_owners = ARRAY[st.owner_id] THEN NULL ELSE to_jsonb(st.past_owners) END,
      'version_authors', CASE WHEN st.version_authors = ARRAY[st.owner_id] THEN NULL ELSE to_jsonb(st.version_authors) END,
      'transfer_to', st.transfer_to, 'transfer_by', st.transfer_by, 'transfer_at', st.transfer_at
    )) ORDER BY t.seq DESC), '[]'::jsonb)
    FROM (
      SELECT u.id FROM (
        (SELECT x.id, x.seq FROM admin_private.tasks x
          JOIN admin_private.task_states s ON s.team_id = x.team_id AND s.app_id = x.app_id AND s.task_id = x.id
          WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.owner_id = p_owner_id AND s.owner_id = p_owner_id
            AND x.seq < v_before
          ORDER BY x.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT x.id, x.seq FROM admin_private.task_states s
          JOIN admin_private.tasks x ON x.team_id = s.team_id AND x.app_id = s.app_id AND x.id = s.task_id
          WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.owner_id = p_owner_id
            AND cardinality(s.past_owners) > 1 AND x.owner_id <> p_owner_id AND x.seq < v_before
          ORDER BY x.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) w
    JOIN admin_private.tasks t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.id = w.id
    JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
    JOIN public.rx_team_refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
    LEFT JOIN admin_private.tasks n ON n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id
  );
END $$;

REVOKE ALL ON FUNCTION public.admin_shared_records(text, text, text[]),
  public.admin_commit_lineage(text, text, text),
  public.admin_commit_history(text, text, text, text, integer),
  public.admin_commit_changes(text, text, text[], text[]),
  public.admin_commit_change_counts(text, text, text[]),
  public.admin_commit_exchange(text, text, text, text[], integer),
  public.admin_commit_path_page(text, text, text, text, integer),
  public.admin_branch_overview(text, text, text[]),
  public.admin_review_inbox(text, text),
  public.admin_pr_page(text, text, bigint, integer, text),
  public.admin_task_page(text, text, text, bigint, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_shared_records(text, text, text[]),
  public.admin_commit_lineage(text, text, text),
  public.admin_commit_history(text, text, text, text, integer),
  public.admin_commit_changes(text, text, text[], text[]),
  public.admin_commit_change_counts(text, text, text[]),
  public.admin_commit_exchange(text, text, text, text[], integer),
  public.admin_commit_path_page(text, text, text, text, integer),
  public.admin_branch_overview(text, text, text[]),
  public.admin_review_inbox(text, text),
  public.admin_pr_page(text, text, bigint, integer, text),
  public.admin_task_page(text, text, text, bigint, integer)
  TO authenticated;

-- 5. 读取路径的登记：这里新建的投影挂上拒写触发器（202612120279 的遍历只看得到执行到那里时已有的视图），再按 202612130280 的规则核对
-- 客户端读取路径的邮箱验证（读 rx_team 的都要经 can_read() 或核对邮箱验证），有遗漏时整个文件回滚

SELECT admin_private.guard_projection(v)
FROM pg_catalog.unnest(ARRAY['public.admin_shared', 'public.admin_workspaces', 'public.admin_schemas', 'public.admin_prs',
  'public.admin_candidates', 'public.admin_reviews', 'public.admin_tasks', 'public.admin_commits', 'public.admin_pull_meta',
  'public.admin_candidate_meta', 'public.admin_review_meta']::regclass[]) AS v;
CREATE OR REPLACE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON public.shared_records
  FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();

DO $$
DECLARE
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = '经 admin_private.can_read() 判定，或在条件里调用 admin_private.caller_verified()（ADMIN-US-280）';
  END IF;
END $$;

-- PostgREST 重新加载结构缓存，新视图与函数立即可查
NOTIFY pgrst, 'reload schema';
COMMIT;
