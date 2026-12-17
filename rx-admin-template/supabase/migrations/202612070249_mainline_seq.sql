BEGIN;
-- 主干位置序号与按序号增量下发（ADMIN-US-248 AC#2、AC#3，技术笔记「主干位置序号与增量下发」）：
--   1. 版本表 admin_private.commits 加三列，都可空：
--      - mainline_seq：只有主干第一父链上的版本有值，根为 0，每次合并加一（commits.seq 是全表写入序，分支版本也占号，不能代替主干位置）；
--        非空部分上建唯一索引 commits_mainline_seq。
--      - merged_seq、side_rank：升级前写入的双父合并版本带入的分支版本（侧枝版本）各归到最早把它带进主干的那个合并版本——merged_seq 是那个
--        合并版本的 mainline_seq，side_rank 是它到那个合并版本的最长距离（下发时组内由远到近，父先于子），与 202612030239 的下发函数按同一
--        规则归组。ADMIN-US-275 之后的压缩合并版本只有一个父，不再产生侧枝版本，这两列只由回填写入。
--   2. 回填函数 admin_private.backfill_mainline(团队, 应用)：从共享头沿第一父链编号（只写还没有序号的版本），再按序号从小到大为每个双父合并
--      版本归组它的侧枝版本（只写还没有归组的版本）；已有值不动，重复执行不产生变更。存量工作区在这里各执行一次；E2E 夹具把压缩合并改写成
--      升级前的形状之后同样调用它（`server/legacy-shape-fixture.ts`）。
--   3. 触发器 refs_number_mainline：共享引用建立时把根编为 0；共享头前进时把新头编为旧头的序号加一。合并事务本来就持有共享引用的排他锁
--      （固定锁顺序），触发器在同一个事务里写，不需要新锁；新头的第一父不是旧头、或旧头没有序号时报错回滚（共享头只能沿主干向前走）；
--      新头已经带着比旧头大的序号时不改（迁移所有者批量写下的规模种子）。
--      触发器函数以迁移所有者的身份执行（SECURITY DEFINER）：专用角色对版本表只有 SELECT、INSERT，不放开 UPDATE。
--   4. 下发函数 admin_commit_exchange() 改为按序号读：已知集合只沿没有序号的版本（分支上的版本）往回展开、遇到带序号的版本即停，主干部分由
--      已知的最大序号代表；读主干时按「序号大于已知的最大序号」取一页，侧枝版本按 merged_seq 随它的合并版本一起下发；读分支时从分支头沿
--      第一父链走到带序号的版本（分支起点）为止，再接上起点以下、已知序号以上的主干版本。签名与返回形状 { head, more, remaining, commits } 不变，
--      remaining 改为序号相减加上侧枝与分支部分的个数。读取量只与这一页、分支长度和升级前的侧枝版本有关，不随主干历史长度增长。
--   5. 分支概览 admin_branch_overview() 的 behind 改为主干头与分支起点的序号相减（仍封顶 101，口径不变；分支起点都在主干第一父链上，登记、
--      另存与接替都核对过）。
-- 回滚：列可以留着，下发函数与分支概览换回 202612030239、202612040253 的写法并删掉触发器即可（deploy/migrations.json）。全部语句幂等，可重复执行。

-- 1. 列与索引
ALTER TABLE admin_private.commits ADD COLUMN IF NOT EXISTS mainline_seq bigint;
ALTER TABLE admin_private.commits ADD COLUMN IF NOT EXISTS merged_seq bigint;
ALTER TABLE admin_private.commits ADD COLUMN IF NOT EXISTS side_rank integer;
CREATE UNIQUE INDEX IF NOT EXISTS commits_mainline_seq ON admin_private.commits (team_id, app_id, mainline_seq)
  WHERE mainline_seq IS NOT NULL;
CREATE INDEX IF NOT EXISTS commits_merged_seq ON admin_private.commits (team_id, app_id, merged_seq, side_rank)
  WHERE merged_seq IS NOT NULL;

-- 2. 回填
CREATE OR REPLACE FUNCTION admin_private.backfill_mainline(p_team_id text, p_app_id text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  merge_commit record;
BEGIN
  WITH RECURSIVE chain AS (
    SELECT c.id, c.first_parent, 0 AS depth FROM admin_private.refs r
    JOIN admin_private.commits c ON c.team_id = r.team_id AND c.app_id = r.app_id AND c.id = r.head
    WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = 'shared'
    UNION ALL
    SELECT c.id, c.first_parent, chain.depth + 1 FROM chain
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.first_parent
  ), numbered AS (
    SELECT id, max(depth) OVER () - depth AS seq FROM chain
  )
  UPDATE admin_private.commits c SET mainline_seq = numbered.seq FROM numbered
  WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = numbered.id AND c.mainline_seq IS NULL;
  FOR merge_commit IN
    SELECT c.mainline_seq, c.merge_parent FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.merge_parent IS NOT NULL AND c.mainline_seq IS NOT NULL
    ORDER BY c.mainline_seq
  LOOP
    WITH RECURSIVE side AS (
      SELECT c.id, c.parent_ids, 1 AS step FROM admin_private.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = merge_commit.merge_parent
        AND c.mainline_seq IS NULL AND c.merged_seq IS NULL
      UNION
      SELECT c.id, c.parent_ids, side.step + 1 FROM side
      CROSS JOIN LATERAL unnest(side.parent_ids) AS parent(id)
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
      WHERE c.mainline_seq IS NULL AND c.merged_seq IS NULL
    ), ranked AS (
      SELECT id, max(step) AS side_rank FROM side GROUP BY id
    )
    UPDATE admin_private.commits c SET merged_seq = merge_commit.mainline_seq, side_rank = ranked.side_rank FROM ranked
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = ranked.id;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION admin_private.backfill_mainline(text, text) FROM PUBLIC;

DO $$
DECLARE
  workspace record;
BEGIN
  FOR workspace IN SELECT team_id, app_id FROM admin_private.workspaces LOOP
    PERFORM admin_private.backfill_mainline(workspace.team_id, workspace.app_id);
  END LOOP;
END $$;

-- 3. 共享头前进时编号
CREATE OR REPLACE FUNCTION admin_private.number_mainline()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE admin_private.commits SET mainline_seq = 0
    WHERE team_id = NEW.team_id AND app_id = NEW.app_id AND id = NEW.head AND mainline_seq IS NULL;
    RETURN NULL;
  END IF;
  IF NEW.head IS NOT DISTINCT FROM OLD.head THEN
    RETURN NULL;
  END IF;
  SELECT c.mainline_seq INTO previous FROM admin_private.commits c
  WHERE c.team_id = NEW.team_id AND c.app_id = NEW.app_id AND c.id = OLD.head;
  IF previous IS NULL THEN
    RAISE EXCEPTION 'The shared head % of %/% has no mainline position', OLD.head, NEW.team_id, NEW.app_id;
  END IF;
  UPDATE admin_private.commits SET mainline_seq = previous + 1
  WHERE team_id = NEW.team_id AND app_id = NEW.app_id AND id = NEW.head AND first_parent = OLD.head
    AND mainline_seq IS NULL;
  -- 新头已经带序号且在旧头之后：批量写入的规模种子（基准与集成用例经迁移所有者连接一次写下整段主干并编好序号）
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM admin_private.commits c
    WHERE c.team_id = NEW.team_id AND c.app_id = NEW.app_id AND c.id = NEW.head AND c.mainline_seq > previous
  ) THEN
    RAISE EXCEPTION 'The new shared head % of %/% does not extend the main line from %', NEW.head, NEW.team_id,
      NEW.app_id, OLD.head;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION admin_private.number_mainline() FROM PUBLIC;
CREATE OR REPLACE TRIGGER refs_number_mainline AFTER INSERT OR UPDATE OF head ON admin_private.refs
  FOR EACH ROW WHEN (NEW.ref = 'shared') EXECUTE FUNCTION admin_private.number_mainline();

-- 4. 按序号增量下发
CREATE OR REPLACE FUNCTION public.admin_commit_exchange(
  p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE
  branch AS (
    SELECT r.head FROM admin_private.refs r
    WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = p_ref
  ),
  -- 已知集合只沿没有序号的版本（分支上的版本）往回展开，遇到带序号的版本即停：它以下的主干由已知的最大序号代表
  known AS (
    SELECT c.id, c.parent_ids, c.mainline_seq FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = ANY (coalesce(p_known, '{}'::text[]))
    UNION
    SELECT c.id, c.parent_ids, c.mainline_seq FROM known k
    CROSS JOIN LATERAL unnest(k.parent_ids) AS parent(id)
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
    WHERE k.mainline_seq IS NULL
  ),
  frontier AS (
    SELECT coalesce(max(mainline_seq), -1) AS seq FROM known
  ),
  -- 分支部分：从分支头沿第一父链走到带序号的版本、已知版本或已随已知主干下发过的侧枝版本为止（读主干时分支头本身带序号，这部分为空）
  walk AS (
    SELECT c.id, c.first_parent, c.mainline_seq, c.merged_seq, 0 AS depth FROM admin_private.commits c
    JOIN branch ON c.id = branch.head
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id
    UNION ALL
    SELECT c.id, c.first_parent, c.mainline_seq, c.merged_seq, w.depth + 1 FROM walk w
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = w.first_parent
    CROSS JOIN frontier
    WHERE w.mainline_seq IS NULL AND (w.merged_seq IS NULL OR w.merged_seq > frontier.seq)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = w.id)
  ),
  tip AS (
    SELECT w.id, w.depth FROM walk w CROSS JOIN frontier
    WHERE w.mainline_seq IS NULL AND (w.merged_seq IS NULL OR w.merged_seq > frontier.seq)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = w.id)
  ),
  -- 主干部分的上界：读主干时是分支头的序号，读分支时是分支起点的序号；分支部分停在已知版本上时没有主干部分
  top AS (
    SELECT coalesce(max(mainline_seq), -1) AS seq FROM walk
  ),
  page_size AS (
    SELECT greatest(1, least(p_limit, 100)) AS n
  ),
  -- 两个边界写成标量子查询：作为索引条件按序号区间扫描 commits_mainline_seq，只读这一页
  main_page AS (
    SELECT c.id, c.mainline_seq AS grp FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id
      AND c.mainline_seq > (SELECT seq FROM frontier) AND c.mainline_seq <= (SELECT seq FROM top)
    ORDER BY c.mainline_seq
    LIMIT (SELECT n FROM page_size)
  ),
  -- 一页的候选：主干版本各成一组（侧枝版本由远到近排在它的合并版本前面），分支部分排在全部主干版本之后、由旧到新
  grouped AS (
    SELECT c.id, c.merged_seq AS grp, c.side_rank AS rank, c.seq AS tie FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.merged_seq IN (SELECT grp FROM main_page)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id)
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
  -- 从已知版本之后到分支头还要下发的版本数（含本页）：主干部分的序号差、随它们下发的侧枝版本与分支部分（ADMIN-US-239 的 remaining）
  pending AS (
    SELECT greatest(top.seq - frontier.seq, 0)
      + (SELECT count(*) FROM admin_private.commits c
         WHERE c.team_id = p_team_id AND c.app_id = p_app_id
           AND c.merged_seq > (SELECT seq FROM frontier) AND c.merged_seq <= (SELECT seq FROM top)
           AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id))
      + (SELECT count(*) FROM tip) AS total
    FROM frontier, top
  )
  SELECT jsonb_build_object(
    'head', (SELECT head FROM branch),
    'more', (SELECT total FROM pending) > (SELECT count(*) FROM page),
    'remaining', (SELECT total FROM pending),
    'commits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
          'commitId', c.id, 'parentIds', to_jsonb(c.parent_ids), 'kind', c.kind, 'message', c.message,
          'authorId', c.author_id,
          'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'contentFingerprint', c.content_fingerprint,
          'units', coalesce((
            SELECT jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'transactionId', x.transaction_id,
                'namespace', x.namespace, 'entity', x.entity, 'entityId', x.entity_id, 'operation', x.operation,
                'patch', x.patch, 'inversePatch', x.inverse_patch, 'origin', x.origin) ORDER BY x.sequence)
            FROM admin_private.commit_changes x
            WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = c.id), '[]'::jsonb))
        ORDER BY page.position)
      FROM page
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = page.id), '[]'::jsonb))
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

REVOKE ALL ON FUNCTION public.admin_commit_exchange(text, text, text, text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_commit_exchange(text, text, text, text[], integer) TO authenticated;

-- 5. 分支概览的落后数按序号相减
CREATE OR REPLACE FUNCTION public.admin_branch_overview(
  p_team_id text, p_app_id text, p_task_ids text[]
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    SELECT coalesce(jsonb_object_agg(t.id, jsonb_build_object(
      'ahead', (
        WITH RECURSIVE walk AS (
          SELECT c.id, c.first_parent, 1 AS depth FROM admin_private.commits c
          WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = r.head AND c.id IS DISTINCT FROM t.base
          UNION ALL
          SELECT c.id, c.first_parent, walk.depth + 1 FROM walk
          JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = walk.first_parent
          WHERE walk.depth < 101 AND c.id IS DISTINCT FROM t.base
        )
        SELECT count(*) FROM walk
      ),
      'behind', (
        SELECT least(head.mainline_seq - base.mainline_seq, 101) FROM admin_private.commits head, admin_private.commits base
        WHERE head.team_id = p_team_id AND head.app_id = p_app_id AND head.id = shared.head
          AND base.team_id = p_team_id AND base.app_id = p_app_id AND base.id = t.base
      ),
      'pushedAt', (
        SELECT to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM admin_private.commits c
        WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = r.head AND r.head IS DISTINCT FROM t.base
      ),
      'request', (
        SELECT jsonb_build_object('id', p.id, 'title', p.title, 'status', p.status) FROM admin_private.prs p
        WHERE p.team_id = p_team_id AND p.app_id = p_app_id AND p.task_id = t.id
        ORDER BY p.seq DESC LIMIT 1
      )
    )), '{}'::jsonb)
    FROM admin_private.tasks t
    JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
    CROSS JOIN (
      SELECT s.head FROM admin_private.refs s WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.ref = 'shared'
    ) shared
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id
      AND t.id = ANY (coalesce(p_task_ids[1:50], '{}'::text[]))
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

REVOKE ALL ON FUNCTION public.admin_branch_overview(text, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_branch_overview(text, text, text[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
