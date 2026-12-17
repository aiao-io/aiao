BEGIN;
-- 分支页每行的概览（ADMIN-US-253 步骤一，契约 C07 计量第 5 条、C09）：新增只读读取函数 admin_branch_overview()，入参是工作区（即工作台）与
-- 一批分支标识，返回 { 分支标识: { ahead, behind, pushedAt, request } }：
--   - ahead：云端分支头沿第一父链回到分支起点经过的版本数（不含起点）；
--   - behind：云端主干头沿第一父链回到分支起点经过的版本数（不含起点）；
--   - pushedAt：云端分支头版本的时间（版本在作者设备上存成时写下的 created_at，toISOString() 的写法）；分支头等于起点时为 null；
--   - request：名下最近一条变更请求（按 seq）的标识、标题与状态；没有时为 null。
-- 两个计数各自最多数到 101（界面超过 100 时显示「100+」），一次最多看前 50 个标识（多出的忽略，客户端按每批 50 个分批），成本只与这批分支
-- 的条数和封顶值有关，与分支和主干的历史长度无关。只返回这个工作区里的分支：别的工作区的标识、不认识的标识都不在结果里，读不到也猜不到。
-- 已删除的分支照常返回（按标识读名称与计数的地方自己过滤）。写法同 admin_commit_change_counts()：STABLE、SECURITY DEFINER、search_path 为空、
-- 只对可读成员返回（末尾的 can_read() 判定，不可读返回 NULL）、只授权给 authenticated。CREATE OR REPLACE 幂等，可整套重跑。
-- 本迁移只含读取函数，不依赖分支状态行（202612050253）与接替关系（202612040256）的列。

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
        WITH RECURSIVE walk AS (
          SELECT c.id, c.first_parent, 1 AS depth FROM admin_private.commits c
          WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = shared.head AND c.id IS DISTINCT FROM t.base
          UNION ALL
          SELECT c.id, c.first_parent, walk.depth + 1 FROM walk
          JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = walk.first_parent
          WHERE walk.depth < 101 AND c.id IS DISTINCT FROM t.base
        )
        SELECT count(*) FROM walk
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

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
