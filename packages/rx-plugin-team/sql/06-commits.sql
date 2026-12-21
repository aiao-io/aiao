-- ============================================
-- @aiao/rx-plugin-team 参考 SQL 6/6：提交图的服务端一半（US-321）
-- ============================================
-- 提交、提交变更与引用三张表存 working-tree 的交换记录，按分区（团队 × 应用）隔离；另有一张幂等回执表。
--   - 写入只经命令入口（@aiao/rx-plugin-team/server 的 TypeScript 引擎）：它以专用角色 rx_team_commands 连库，校验父链、作者与
--     内容指纹之后在一个事务里写提交、按预期头推进引用、通知团队频道（US-343）、记回执。客户端（authenticated）对四张表没有任何权限；
--   - 读取只经只读投影：public.rx_team_refs（引用与头）与 public.rx_team_commit_page()（某个已知提交之后的提交，按页、父先于子，
--     形状就是 importCommits() 收的批次；返回一个 jsonb，不受 PostgREST max-rows 截断）。两者都只对该团队的可读成员给出内容
--     （按 rx_caller_scopes('read') 判定，与授权快照、团队频道同口径），其余调用者读到空。
-- 提交只追加：第一父由外键守住「父先于子写入」；每个分区至多一个根（没有父的提交），所有分支因此共享同一段祖先。
-- 部署：以迁移所有者在 01～05 之后执行；命令入口的登录角色加入 rx_team_commands（见 README「部署命令入口」）。
-- 全部语句幂等，可重复执行。
BEGIN;

-- 命令入口的数据库角色：不能登录，部署方建一个登录角色并授予它。只拿到写提交需要的最小权限。
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rx_team_commands') THEN
    CREATE ROLE rx_team_commands NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA rx_team TO rx_team_commands;

-- 提交：交换记录去掉单元。时间取自记录（客户端上传的），不由数据库填；uploaded_by / uploaded_at 是服务端的元数据，不下发。
-- 种类与父个数、作者的对应与平台导入的批次形状一致（import-batch.ts 的 KIND_RULES）；合并提交只由服务端写（US-322）。
CREATE TABLE IF NOT EXISTS rx_team.commits (
  team_id text NOT NULL REFERENCES rx_team.teams (team_id),
  app_id text NOT NULL,
  commit_id text NOT NULL,
  parent_ids text[] NOT NULL,
  first_parent text GENERATED ALWAYS AS (parent_ids[1]) STORED,
  kind text NOT NULL,
  message text NOT NULL,
  author_id text,
  created_at timestamptz NOT NULL,
  content_fingerprint text NOT NULL,
  uploaded_by text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, app_id, commit_id),
  FOREIGN KEY (team_id, app_id, first_parent) REFERENCES rx_team.commits (team_id, app_id, commit_id),
  CONSTRAINT commits_app_safe CHECK (app_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  CONSTRAINT commits_id_present CHECK (length(commit_id) BETWEEN 1 AND 128),
  CONSTRAINT commits_shape CHECK (
    (kind = 'normal' AND cardinality(parent_ids) <= 1 AND author_id IS NOT NULL)
    OR (kind = 'merge' AND cardinality(parent_ids) >= 2 AND author_id IS NOT NULL)
    OR (kind IN ('baseline', 'branch_baseline') AND cardinality(parent_ids) = 0 AND author_id IS NULL)
  ),
  CONSTRAINT commits_message_present CHECK (btrim(message) <> ''),
  CONSTRAINT commits_fingerprint CHECK (content_fingerprint ~ '^[0-9a-f]{64}$')
);
-- 每个分区至多一个根：第一台设备上传的根就是这个分区的根，其余设备先导入它再提交
CREATE UNIQUE INDEX IF NOT EXISTS commits_root ON rx_team.commits (team_id, app_id) WHERE cardinality(parent_ids) = 0;

-- 提交变更：一个单元一行，按 sequence 排列，九列就是交换记录单元的九列（补丁是落库形态，原样存）。
CREATE TABLE IF NOT EXISTS rx_team.commit_changes (
  team_id text NOT NULL,
  app_id text NOT NULL,
  commit_id text NOT NULL,
  sequence integer NOT NULL,
  unit_id text NOT NULL,
  transaction_id text,
  namespace text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  operation text NOT NULL,
  patch jsonb,
  inverse_patch jsonb,
  origin text NOT NULL,
  PRIMARY KEY (team_id, app_id, commit_id, sequence),
  FOREIGN KEY (team_id, app_id, commit_id) REFERENCES rx_team.commits (team_id, app_id, commit_id),
  CONSTRAINT commit_changes_origin CHECK (origin IN ('local', 'remote_sync')),
  CONSTRAINT commit_changes_patches CHECK (
    (operation = 'insert' AND patch IS NOT NULL AND inverse_patch IS NULL)
    OR (operation = 'update' AND patch IS NOT NULL AND inverse_patch IS NOT NULL)
    OR (operation = 'delete' AND patch IS NULL AND inverse_patch IS NOT NULL)
  )
);

-- 引用：分区里的一条分支指向它的头；只经命令入口按预期头比较交换推进，revision 每推进一次加一。
CREATE TABLE IF NOT EXISTS rx_team.refs (
  team_id text NOT NULL,
  app_id text NOT NULL,
  ref text NOT NULL,
  head text NOT NULL,
  revision bigint NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, app_id, ref),
  FOREIGN KEY (team_id, app_id, head) REFERENCES rx_team.commits (team_id, app_id, commit_id),
  CONSTRAINT refs_name_safe CHECK (ref ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$'),
  CONSTRAINT refs_revision_positive CHECK (revision >= 1)
);

-- 压缩合并过的来源引用（US-336）：squashed_by 是把它作为来源压缩合并进主干的数据 PR（由 07 的合并命令写），带着它的引用是终态，
-- 不再收上传、不能再作 PR 的来源；继续改就从主干开新分支。没被压缩合并过的引用为 NULL。
ALTER TABLE rx_team.refs ADD COLUMN IF NOT EXISTS squashed_by text;

-- 幂等回执：同一分区里同一操作 ID 在保留期内重发时原样返回 receipt；request_fingerprint 拒绝换参数复用同一 ID。
-- 过期的回执由写事务分批清理（created_at 上的索引），过期之后同一 ID 按新请求处理，提交仍按提交 ID 去重。
CREATE TABLE IF NOT EXISTS rx_team.commit_operations (
  team_id text NOT NULL,
  app_id text NOT NULL,
  operation_id text NOT NULL,
  actor_id text NOT NULL,
  request_fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (team_id, app_id, operation_id)
);
CREATE INDEX IF NOT EXISTS commit_operations_age ON rx_team.commit_operations (team_id, app_id, created_at);

-- 客户端没有任何权限；命令入口的角色只拿到最小权限：提交与变更只读只追加，引用可推进，回执可写可清理。
REVOKE ALL ON rx_team.commits, rx_team.commit_changes, rx_team.refs, rx_team.commit_operations
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON rx_team.commits, rx_team.commit_changes TO rx_team_commands;
GRANT SELECT, INSERT, UPDATE ON rx_team.refs TO rx_team_commands;
GRANT SELECT, INSERT, UPDATE, DELETE ON rx_team.commit_operations TO rx_team_commands;
ALTER TABLE rx_team.commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE rx_team.commit_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE rx_team.refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE rx_team.commit_operations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS commits_commands ON rx_team.commits;
CREATE POLICY commits_commands ON rx_team.commits TO rx_team_commands USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS commit_changes_commands ON rx_team.commit_changes;
CREATE POLICY commit_changes_commands ON rx_team.commit_changes TO rx_team_commands USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS refs_commands ON rx_team.refs;
CREATE POLICY refs_commands ON rx_team.refs TO rx_team_commands USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS commit_operations_commands ON rx_team.commit_operations;
CREATE POLICY commit_operations_commands ON rx_team.commit_operations TO rx_team_commands USING (true) WITH CHECK (true);

-- 命令入口问「这个用户能不能往这个团队上传」：团队的有效成员、带 read 与 edit、邮箱已验证（与授权快照同口径）。
-- 命中时以 FOR SHARE 锁住成员行到事务结束：撤权的成员命令（先锁团队行、再锁成员行）等这次上传提交之后再改。上传不显式锁团队行，
-- 但写提交时 commits.team_id 的外键对团队行取 KEY SHARE；成员、邀请与 PR 命令锁团队行用 FOR NO KEY UPDATE（04、07），与 KEY SHARE
-- 不冲突，两边不会互等。用户标识不是 uuid 时直接为 false（auth.users.id 是 uuid）。
CREATE OR REPLACE FUNCTION rx_team.commit_writer(p_team_id text, p_user_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_user_id IS NULL OR p_user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id AND m.can_read AND 'edit' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id::uuid AND u.email_confirmed_at IS NOT NULL)
  FOR SHARE OF m;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION rx_team.commit_writer(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rx_team.commit_writer(text, text) TO rx_team_commands;

-- 上传之后通知团队频道（US-343）：在上传的事务里发 changed，类别 refs、标识是引用名，随事务提交才发、回滚不发。
-- 不带团队修订号、不读也不锁团队行（修订号加一要锁它）：上传照旧不与成员命令、合并在团队行上串行，客户端收到时按「去读一下」处理。
CREATE OR REPLACE FUNCTION rx_team.commit_event(p_team_id text, p_ref text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM rx_team.send(p_team_id, 'changed',
    jsonb_build_object('kinds', jsonb_build_array('refs'), 'ids', jsonb_build_array(p_ref)));
END
$$;
REVOKE ALL ON FUNCTION rx_team.commit_event(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rx_team.commit_event(text, text) TO rx_team_commands;

-- 命令入口的角色也能经服务端的广播入口（05 的 public.rx_team_broadcast()，即 teamEventStatement 的语句）发应用自己的类别（US-343）：
-- 载荷的规则照旧（修订号、类别与标识），客户端角色照旧没有执行权。
GRANT EXECUTE ON FUNCTION public.rx_team_broadcast(text, text, jsonb) TO rx_team_commands;

-- 只读投影：可读成员看得到团队里各分区的引用与头（视图以所有者身份读私有表，可见范围写在条件里，
-- security_barrier 防止调用方的筛选先于条件求值）。
CREATE OR REPLACE VIEW public.rx_team_refs WITH (security_barrier = true) AS
  SELECT r.team_id, r.app_id, r.ref, r.head, r.revision, r.updated_by, r.updated_at
  FROM rx_team.refs r
  WHERE ('team:' || r.team_id) = ANY ((SELECT public.rx_caller_scopes('read'))::text[]);
REVOKE ALL ON public.rx_team_refs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.rx_team_refs TO authenticated;
-- 只读视图结构上只读：单表的简单视图按 PostgreSQL 的规则可自动更新，且以所有者身份写 rx_team 的表（绕过行级安全）；只有上面的 REVOKE
-- 挡着写入，一次整库的误授权（GRANT ALL ON ALL TABLES IN SCHEMA public）就会放开它。INSTEAD OF 触发器把插入、更新、删除一律以权限错误
-- （42501）拒绝，不再取决于表权限；本文件的 rx_team_refs 与 07 的 rx_team_candidates 共用这个函数。引擎以专用角色直接写表，不经视图。
CREATE OR REPLACE FUNCTION rx_team.reject_view_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'rx_team projections are read-only'
    USING ERRCODE = '42501',
      DETAIL = pg_catalog.format('%s on %I.%I is rejected', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME);
END
$$;
REVOKE ALL ON FUNCTION rx_team.reject_view_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS reject_write ON public.rx_team_refs;
CREATE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON public.rx_team_refs
  FOR EACH ROW EXECUTE FUNCTION rx_team.reject_view_write();

-- 一批提交的交换记录（createdAt 按 toISOString() 的写法，单元按 sequence），按 p_ids 的顺序；下载的两条路（下面的任务分支与 07 的主干）
-- 共用。只给下载函数用，客户端没有执行权。
CREATE OR REPLACE FUNCTION rx_team.commit_records(p_team_id text, p_app_id text, p_ids text[])
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'commitId', c.commit_id, 'parentIds', to_jsonb(c.parent_ids), 'kind', c.kind, 'message', c.message,
      'authorId', c.author_id,
      'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'contentFingerprint', c.content_fingerprint,
      'units', coalesce((
        SELECT jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'transactionId', x.transaction_id,
            'namespace', x.namespace, 'entity', x.entity, 'entityId', x.entity_id, 'operation', x.operation,
            'patch', x.patch, 'inversePatch', x.inverse_patch, 'origin', x.origin) ORDER BY x.sequence)
        FROM rx_team.commit_changes x
        WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = c.commit_id), '[]'::jsonb))
    ORDER BY i.position), '[]'::jsonb)
  FROM unnest(p_ids) WITH ORDINALITY AS i(commit_id, position)
  JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = i.commit_id
$$;
REVOKE ALL ON FUNCTION rx_team.commit_records(text, text, text[]) FROM PUBLIC, anon, authenticated;

-- 下载：分支 p_ref 上、已知提交 p_after 之后到头为止的提交，一页至多 p_limit 个（1～100），父先于子，交换记录的形状
-- （createdAt 按 toISOString() 的写法，单元按 sequence），可以原样交给 importCommits()。p_after 为空时从根开始。
--   - p_ref 是这个分区登记的工作台的主干（07，US-336）时转给 rx_team.trunk_page()：按主干序号取，成本与主干之外的历史无关，
--     页里的压缩合并另列在 squashes；以下几条说的是任务分支（以及没登记工作台的分区）；
--   - 分支的第一父链从头往回走到 p_after 为止；p_after 不在这条链上（也不是头）时报 ancestry：客户端拿着别的分支或别处的提交来问；
--   - 合并提交（US-322 由服务端写）的非第一父那一侧：p_after 及其祖先之外、第一父链之外的提交随把它带进来的那个合并提交下发，
--     排在它前面；侧枝归到最早把它带进来的合并提交，组内按到合并提交的最长距离由远到近，父因此先于子。
--     只有本页要走的那段第一父链上有合并提交时才展开 p_after 的祖先，没有合并时成本只与这一段的长度有关；
--   - 只在第一父链上的提交处分页：合并提交与它的侧枝不拆开，一组本身超过上限时这一页就是这一组。下一页以这一页的最后一个提交
--     （第一父链上的提交）为 p_after。
-- 结果 { head, more, remaining, commits }：head 是分支此刻的头（分支不存在时为 null），more 表示这一页之后还有，remaining 是从 p_after
-- 之后到头还要下发的提交数（含本页）。不是该团队的可读成员时返回 NULL，不说明分支在不在。只读、不加锁。
CREATE OR REPLACE FUNCTION public.rx_team_commit_page(
  p_team_id text, p_app_id text, p_ref text, p_after text DEFAULT NULL, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_head text;
  v_page jsonb;
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  SELECT r.head INTO v_head FROM rx_team.refs r
  WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = p_ref;
  IF v_head IS NULL THEN
    RETURN jsonb_build_object('head', NULL, 'more', false, 'remaining', 0, 'commits', '[]'::jsonb);
  END IF;
  IF EXISTS (SELECT 1 FROM rx_team.workbenches w
      WHERE w.team_id = p_team_id AND w.app_id = p_app_id AND w.trunk = p_ref) THEN
    RETURN rx_team.trunk_page(p_team_id, p_app_id, v_head, p_after, p_limit);
  END IF;
  WITH RECURSIVE
  mainline AS (
    SELECT c.commit_id, c.parent_ids, 0 AS depth FROM rx_team.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = v_head AND c.commit_id IS DISTINCT FROM p_after
    UNION ALL
    SELECT c.commit_id, c.parent_ids, m.depth + 1 FROM mainline m
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = m.parent_ids[1]
    WHERE c.commit_id IS DISTINCT FROM p_after
  ),
  known AS (
    SELECT c.commit_id, c.parent_ids FROM rx_team.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_after
    UNION
    SELECT c.commit_id, c.parent_ids FROM known k
    CROSS JOIN LATERAL unnest(k.parent_ids) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
  ),
  side AS (
    SELECT m.depth AS owner, c.commit_id, c.parent_ids, 1 AS step FROM mainline m
    CROSS JOIN LATERAL unnest(m.parent_ids[2:]) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.commit_id = c.commit_id)
      AND NOT EXISTS (SELECT 1 FROM mainline x WHERE x.commit_id = c.commit_id)
    UNION
    SELECT s.owner, c.commit_id, c.parent_ids, s.step + 1 FROM side s
    CROSS JOIN LATERAL unnest(s.parent_ids) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.commit_id = c.commit_id)
      AND NOT EXISTS (SELECT 1 FROM mainline x WHERE x.commit_id = c.commit_id)
  ),
  side_group AS (
    SELECT s.commit_id, max(s.owner) AS owner FROM side s GROUP BY s.commit_id
  ),
  ordered AS (
    SELECT s.commit_id, g.owner AS grp, max(s.step) AS rank FROM side s
    JOIN side_group g ON g.commit_id = s.commit_id AND g.owner = s.owner
    GROUP BY s.commit_id, g.owner
    UNION ALL
    SELECT m.commit_id, m.depth, 0 FROM mainline m
  ),
  numbered AS (
    SELECT o.commit_id, c.seq,
      row_number() OVER (ORDER BY o.grp DESC, o.rank DESC, c.seq) AS position,
      count(*) OVER (ORDER BY o.grp DESC) AS through_group
    FROM ordered o
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = o.commit_id
  ),
  page AS (
    SELECT n.commit_id, n.position FROM numbered n
    WHERE n.through_group <= greatest(greatest(1, least(p_limit, 100)), (SELECT min(x.through_group) FROM numbered x))
  )
  SELECT jsonb_build_object(
    'head', v_head,
    'found', p_after IS NULL OR v_head = p_after OR EXISTS (SELECT 1 FROM mainline m WHERE m.parent_ids[1] = p_after),
    'more', (SELECT count(*) FROM numbered) > (SELECT count(*) FROM page),
    'remaining', (SELECT count(*) FROM numbered),
    'commits', rx_team.commit_records(p_team_id, p_app_id,
      ARRAY(SELECT page.commit_id FROM page ORDER BY page.position)))
  INTO v_page;
  IF NOT (v_page ->> 'found')::boolean THEN
    RAISE EXCEPTION 'ancestry' USING ERRCODE = 'P0001', DETAIL = 'p_after is not on the first-parent chain of this branch';
  END IF;
  RETURN v_page - 'found';
END
$$;
REVOKE ALL ON FUNCTION public.rx_team_commit_page(text, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_team_commit_page(text, text, text, text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
