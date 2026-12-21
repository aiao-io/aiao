-- ============================================
-- 存储切到 rx_team：Admin 的附表与读平台存储的只读投影（ADMIN-US-290 阶段 C，AC#5、AC#11、AC#12；构建计划 §3、§9、§10.1）
-- ============================================
-- 阶段 C 起共享数据、提交、引用、数据 PR、候选、审核与工作台的规则和 schema 都存在平台的 rx_team（团队 SQL 06、07）：
--   - admin_private 的 commits、commit_changes、refs、prs、candidates、reviews、policies、schemas、record_keys 与 public.shared_records
--     这几张表不再建（建它们的迁移已删或改写，安装集核对的 teamStorageOnly 守着；阶段 C 起 public.shared_records 与 public.admin_shared
--     是平台存储上同名、同列的只读视图，阶段 E2 收尾删掉）；阶段 C 之前装的库安装步骤以起点 pre-team-storage 拒绝，从空库重建
--     （D-31、D-42 第 4 项，构建计划 C16）；
--   - Admin 在平台上缺的那几列放在这里的五张附表里（只放平台没有的数据，构建计划 C9）：
--       pull_meta       PR 的 Admin 修订号（Admin 的编号：建 PR 与新送审为 0，每次送审、改状态、生成预览、开关自动合并、合并、接替改指
--                       与推送各加一）、Admin 的当前预览与订阅者；每个 rx_team.pulls 行恰好一行（安装集核对的 pullMetaComplete）
--       candidate_meta  预览的 Admin 形状：冲突选择、冲突、检查、变更与覆盖标注，seq 是生成的先后
--       review_meta     审核的 Admin 标识（UUIDv7）、审核时的来源头、Admin 的审核修订号与阶段
--       schema_meta     数据模式版本的 Admin 描述（清单原文），只由初始化与部署登记以迁移所有者写
--       catalog_item_ids 商品记录标识的跨工作台唯一性（202612130282 的目录触发器维护）：主键冲突的 23505 在 admin_private，平台不把它当
--                       成可重试，Admin 的扩展交给命令入口重试，最后一次重试换成「已被别的工作台占用」（构建计划 C15）
--   - 读平台存储的只读投影与读取函数改读 rx_team 与附表，每个只在这个文件里定义一次（构建计划 §9；之前的定义随它们的迁移一起删掉）。
--     可见范围仍是 can_read() 的成员资格。阶段 C 到阶段 E2 之间它们的列与签名与客户端读取契约的金样逐项相同（协作包
--     view-contract.integration.spec.ts）；阶段 E2 收尾删掉上移的那些（见下），留下的只读 Admin 的表与平台的公开读取。
--   - 平台存储上 Admin 读取路径要走的索引（名字以 admin_ 开头）：PR 按来源分支，主干记录按记录标识，候选按所属变更请求（阶段 E2 之前另有 PR 按写入顺序、
--     按作者翻页的两个，随变更请求窗口 admin_pr_page 删掉）。
-- 锁：附表的外键对平台的行取 KEY SHARE，与平台命令的 FOR NO KEY UPDATE 不冲突；附表只由命令入口的事务按平台的锁顺序写（构建计划 §6）。
-- 授权（最小权限，构建计划 §3.6）：附表开着行级安全，只授专用角色 admin_collaboration 并只对它建 admin_collaboration_service 策略
-- （202611180001 重跑时在同一个事务里授回）；catalog_item_ids 只由定义者权限的触发器写，谁都不授。投影由迁移所有者拥有、security_barrier，
-- 只授登录账号 SELECT；读取函数是定义者权限、search_path 为空，只授登录账号执行。新建的投影在这里挂上拒写触发器（202612120279），
-- 末尾再跑一次读取路径的邮箱验证核对（202612130280：读 rx_team 的客户端读取路径都要经 can_read() 或核对邮箱验证）。
-- 阶段 E2（读取，D-49）：浏览器的读取不再读上移的视图与函数（admin_prs、admin_candidates、admin_reviews、admin_commits、admin_shared、
-- shared_records，admin_commit_lineage、admin_commit_history、admin_commit_changes、admin_commit_change_counts、admin_commit_exchange、
-- admin_commit_path_page，admin_shared_records、admin_review_inbox、admin_pr_page），阶段 E2 收尾（AC#15）它们在下面的第 0 节删掉，
-- 不再建：变更请求、候选、审核、收件箱、回执与提交下发改读平台命令入口的 GET 与下载函数，版本历史读平台的 rx_team_commit_* 读取函数。
-- 留在这里的 Admin 读取只读 Admin 的表与平台的公开读取：
--   - admin_workspaces、admin_tasks 与 admin_task_page 的共享头与分支头读平台的引用视图 public.rx_team_refs，不再直读 rx_team.refs；
--     admin_workspaces 不再带数据模式版本、规则版本与阶段、保留批准与根提交（客户端读平台命令入口的 GET workbench 与读取函数
--     rx_team_commit_root()），admin_tasks 不再带 in_archive（名下有已合并的变更请求，客户端向平台取），两个视图都不再读 rx_team 的任何表；
--   - admin_branch_overview 的领先、落后与最近推送读平台的 rx_team_commit_history 与 rx_team_commits，不再交回名下最近的变更请求（客户端向平台取）；
--   - 新增三个 Admin 附表的只读投影 admin_pull_meta、admin_candidate_meta、admin_review_meta，客户端在平台 GET 之外读它们、按标识拼起来
--     （admin_candidate_meta 另带平台候选的几列：读旧候选的 GET 要重算改动、Admin 的候选上会对不上指纹，改读平台的公开投影
--     public.rx_team_candidates，不直读 rx_team.candidates）。
-- 全部语句幂等，可重复执行。
BEGIN;

-- 0. 阶段 E2 收尾删掉的上移视图与函数（AC#15）：旧发布装出来的库里还有它们，这个文件在每次部署里重跑，先删后建其余的；之后的迁移不再引用它们。
-- 视图删掉时挂在上面的拒写触发器一并删掉；没有对象依赖它们，有依赖时 DROP 失败、整个文件回滚。

DROP VIEW IF EXISTS public.admin_shared, public.admin_prs, public.admin_candidates, public.admin_reviews, public.admin_commits,
  public.shared_records;
DROP FUNCTION IF EXISTS public.admin_shared_records(text, text, text[]);
DROP FUNCTION IF EXISTS public.admin_commit_lineage(text, text, text);
DROP FUNCTION IF EXISTS public.admin_commit_history(text, text, text, text, integer);
DROP FUNCTION IF EXISTS public.admin_commit_changes(text, text, text[], text[]);
DROP FUNCTION IF EXISTS public.admin_commit_change_counts(text, text, text[]);
DROP FUNCTION IF EXISTS public.admin_commit_exchange(text, text, text, text[], integer);
DROP FUNCTION IF EXISTS public.admin_commit_path_page(text, text, text, text, integer);
DROP FUNCTION IF EXISTS public.admin_review_inbox(text, text);
DROP FUNCTION IF EXISTS public.admin_pr_page(text, text, bigint, integer, text);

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

-- 变更请求按来源分支读（平台命令入口的 GET pull-page 按来源引用筛：名下进行中的工作、分支的变更请求）。变更请求按写入顺序与按作者翻页的两个
-- 索引随 admin_pr_page 删掉（阶段 E2，平台的 pull-page 按更新时间翻页，走平台自己的索引）
DROP INDEX IF EXISTS rx_team.admin_pulls_order;
DROP INDEX IF EXISTS rx_team.admin_pulls_author;
CREATE INDEX IF NOT EXISTS admin_pulls_source ON rx_team.pulls (team_id, app_id, source_ref, seq);
-- 主干记录按记录标识查（平台的 rx_team_records 按实体 ID 读，也是 Admin 服务端按记录标识查；Admin 的记录标识在工作台里跨实体唯一，就是平台的 entity_id；不建唯一索引：那里的 23505 平台按可重试处理）
CREATE INDEX IF NOT EXISTS admin_records_id ON rx_team.records (team_id, app_id, entity_id);
-- 阶段 E2：候选按所属变更请求读（admin_candidate_meta 的 pr_id），Admin 当前预览反查变更请求（admin_pull_meta 按预览标识读）
CREATE INDEX IF NOT EXISTS admin_candidates_pull ON rx_team.candidates (team_id, app_id, pull_id);
CREATE INDEX IF NOT EXISTS pull_meta_candidate ON admin_private.pull_meta (team_id, app_id, candidate_id);

-- 3. 只读投影（以所有者身份读，可见范围写在条件里，security_barrier 防止调用方的筛选先于条件求值）

-- 工作区行：治理行 × 主干头（平台的引用视图）× 版本行与配额。只列调用者自己是可读成员的工作区（直接读成员行，核对邮箱验证）。
-- 数据模式版本、规则版本与阶段、保留批准与根提交不在这里（阶段 E2，D-49）：客户端读平台的 GET workbench 与 rx_team_commit_root()。
-- 去掉了列，旧定义的库上 CREATE OR REPLACE 做不了，先删再建（同一个事务里，授权与拒写触发器在文件末尾补上）。
DROP VIEW IF EXISTS public.admin_workspaces;
CREATE OR REPLACE VIEW public.admin_workspaces WITH (security_barrier = true) AS
  SELECT w.team_id, w.app_id, w.name, r.head, v.revision, v.audit_count, v.mainline_versions, v.storage_bytes,
    w.quota_versions, w.quota_storage
  FROM admin_private.memberships m
  JOIN admin_private.workspaces w ON w.team_id = m.team_id AND w.app_id = m.app_id
  JOIN public.rx_team_refs r ON r.team_id = w.team_id AND r.app_id = w.app_id AND r.ref = 'shared'
  JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
  WHERE m.user_id = auth.uid()::text AND m.can_read AND admin_private.caller_verified();

-- 数据模式版本：Admin 的描述
CREATE OR REPLACE VIEW public.admin_schemas WITH (security_barrier = true) AS
  SELECT s.team_id, s.app_id, s.version, s.manifest, s.created_at
  FROM admin_private.schema_meta s
  WHERE admin_private.can_read(s.team_id, s.app_id);

-- 分支：Admin 的分支登记与状态行 × 平台的引用 tasks/<分支>（头）。「名下有已合并的变更请求」不在这里（阶段 E2，D-49）：客户端经平台命令入口
-- 的 GET pull-page 按来源引用取，`in_archive` 列随之去掉（客户端本来就不读，按归档、被接替与已合并的变更请求自己判定）。同样先删再建。
DROP VIEW IF EXISTS public.admin_tasks;
CREATE OR REPLACE VIEW public.admin_tasks WITH (security_barrier = true) AS
  SELECT t.team_id, t.app_id, t.id, st.name, st.owner_id, t.base, t.origin_task_id, r.head, t.seq,
    t.succeeded_from, t.origin_base, n.id AS succeeded_by,
    st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
    st.changed_by AS state_changed_by,
    st.deleted_at IS NOT NULL AS deleted,
    st.past_owners, st.version_authors, st.transfer_to, st.transfer_by, st.transfer_at
  FROM admin_private.tasks t
  JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
  JOIN public.rx_team_refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
  LEFT JOIN admin_private.tasks n ON n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id
  WHERE admin_private.can_read(t.team_id, t.app_id);

-- 阶段 E2 的 Admin 附表只读投影（D-49 第 2 项）：变更请求、候选与审核的平台部分经平台命令入口的 GET 读（TeamPullClient），Admin 自己的附属数据
-- 经这三个只读投影读，在客户端按标识拼起来。只列 Admin 附表的列，可见范围同其余投影（can_read() 的成员资格）。
-- PR 的订阅者与 Admin 的当前预览（修订号是 Admin 编号，只在服务端用，客户端改用平台的修订号，不放进投影）
CREATE OR REPLACE VIEW public.admin_pull_meta WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.pull_id AS id, m.candidate_id, m.subscribers
  FROM admin_private.pull_meta m
  WHERE admin_private.can_read(m.team_id, m.app_id);

-- 预览：Admin 形状的冲突选择、冲突、检查、变更与覆盖标注，连同它在平台候选表里的几列（所属的变更请求、基准、来源、目标、版本、批准归属、生成者与时间）。
-- 命令入口的 GET 读旧候选要按候选绑定的历史重算改动、Admin 的候选上重算的指纹对不上时整条拒绝（candidate_inconsistent，
-- repository.integration.spec 的随机历史复现），所以平台的这几列在这里随附表一起交出、不重算：读平台的公开投影 public.rx_team_candidates
-- （团队 SQL 07，只有候选的归属列），不再直读 rx_team.candidates；批准归属是自己时为空
CREATE OR REPLACE VIEW public.admin_candidate_meta WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.candidate_id AS id, c.pull_id AS pr_id, c.base, c.source, c.target, c.schema_version,
    c.policy_revision AS policy_version, m.resolutions, m.conflicts, m.checks, c.created_by AS actor_id,
    (extract(epoch FROM c.created_at) * 1000)::bigint AS at, m.changes, m.seq, m.overrides,
    nullif(c.approval_base, c.candidate_id) AS approval_base_id
  FROM admin_private.candidate_meta m
  JOIN public.rx_team_candidates c ON c.team_id = m.team_id AND c.app_id = m.app_id AND c.candidate_id = m.candidate_id
  WHERE admin_private.can_read(m.team_id, m.app_id);

-- 审核的 Admin 标识、审核时的来源头、Admin 的审核修订号与阶段；seq 是平台的接受顺序，与平台的审核记录一一对应
CREATE OR REPLACE VIEW public.admin_review_meta WITH (security_barrier = true) AS
  SELECT m.team_id, m.app_id, m.pull_id AS pr_id, m.seq, m.id, m.source, m.revision, m.stage_id
  FROM admin_private.review_meta m
  WHERE admin_private.can_read(m.team_id, m.app_id);

REVOKE ALL ON public.admin_workspaces, public.admin_schemas, public.admin_tasks, public.admin_pull_meta,
  public.admin_candidate_meta, public.admin_review_meta FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_workspaces, public.admin_schemas, public.admin_tasks, public.admin_pull_meta,
  public.admin_candidate_meta, public.admin_review_meta TO authenticated;

-- 4. 读取函数（一条语句、一份快照，返回 JSON 以免受 PostgREST 行数上限截断）：不可读的工作区返回 NULL；只读、不加锁。
-- 版本在主干上的位置：根是 0，主干第一父链上的合并版本是平台的主干序号（rx_team.trunk_commits.mainline_seq）；双父合并带进主干的侧枝
-- 版本归到它的合并版本（merge_seq，压缩进主干的分支版本 squashed 不算侧枝，照旧是分支上的版本）。Admin 的工作台只做压缩合并（D-25
-- 第 5 项），侧枝只在平台的双父合并里出现，按写入顺序排在它的合并版本前面（父先于子）。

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

REVOKE ALL ON FUNCTION public.admin_branch_overview(text, text, text[]),
  public.admin_task_page(text, text, text, bigint, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_branch_overview(text, text, text[]),
  public.admin_task_page(text, text, text, bigint, integer)
  TO authenticated;

-- 5. 读取路径的登记：这里新建的投影挂上拒写触发器（202612120279 的遍历只看得到执行到那里时已有的视图），再按 202612130280 的规则核对
-- 客户端读取路径的邮箱验证（读 rx_team 的都要经 can_read() 或核对邮箱验证），有遗漏时整个文件回滚

SELECT admin_private.guard_projection(v)
FROM pg_catalog.unnest(ARRAY['public.admin_workspaces', 'public.admin_schemas', 'public.admin_tasks', 'public.admin_pull_meta',
  'public.admin_candidate_meta', 'public.admin_review_meta']::regclass[]) AS v;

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
