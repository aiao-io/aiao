BEGIN;
-- 版本历史每行的「改了几条记录」（ADMIN-US-258 步骤一）：新增只读读取函数 admin_commit_change_counts()，入参是工作区与一批版本标识，
-- 返回 { 版本标识: 改动的记录数 }——在 admin_private.commit_changes 上按版本数不同的记录（同一条记录在一个版本里改几次计 1）。
-- 没有改动的版本（例如共享分支根）不出现在结果里，按 0 呈现；不认识的标识同样不出现。改动本身不下发到浏览器。
-- 一次最多数前 100 个标识（多出的忽略，客户端按每批 50 个分批），按主键前缀 (team_id, app_id, commit_id) 查，成本只与这批版本的
-- 改动条数有关。写法同 admin_commit_exchange()：STABLE、SECURITY DEFINER、只对可读成员返回（末尾的 can_read() 判定，不可读返回
-- NULL）、只授权给 authenticated。CREATE OR REPLACE 幂等，可整套重跑。

CREATE OR REPLACE FUNCTION public.admin_commit_change_counts(
  p_team_id text, p_app_id text, p_commit_ids text[]
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
    SELECT coalesce(jsonb_object_agg(counted.commit_id, counted.records), '{}'::jsonb)
    FROM (
      SELECT x.commit_id, count(DISTINCT x.entity_id) AS records
      FROM admin_private.commit_changes x
      WHERE x.team_id = p_team_id AND x.app_id = p_app_id
        AND x.commit_id = ANY (coalesce(p_commit_ids[1:100], '{}'::text[]))
      GROUP BY x.commit_id
    ) counted
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;

REVOKE ALL ON FUNCTION public.admin_commit_change_counts(text, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_commit_change_counts(text, text, text[]) TO authenticated;

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
