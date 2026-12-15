BEGIN;
-- 团队分支的「查看改动」（ADMIN-US-254 AC#1，技术笔记「查看改动」）：只读云端，沿分支头到分支起点按页取这条分支自己的版本链。
--   1. 新增读取函数 public.admin_commit_path_page(p_team_id, p_app_id, p_from, p_until, p_limit)：从 p_from 沿第一父往回走，到 p_until
--      （不含）或走满 p_limit 个版本为止，返回这一段的版本链（与 admin_commit_path() 同样的四个键，按离 p_from 的远近排序）。每页 1～100 个
--      版本，超出范围报 22023，单次响应只与页大小有关；调用方以这一页最后一个版本的第一父为下一页的 p_from 接着读。admin_commit_path()
--      沿第一父链走完全程、没有上限，长期推送的分支会让单次响应无界增长（ADMIN-US-230 现状一节），查看改动因此改按页读。
--   2. 与其余读取函数一样只对可读成员开放（不可读返回 NULL），SECURITY DEFINER、只读、不加锁；只授权给 authenticated。
-- 全部语句幂等，可重复执行。

-- 1. 按页读的版本链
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
    SELECT c.id, c.first_parent AS parent_id, c.kind, c.candidate_id, 1 AS depth FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = p_from AND c.id IS DISTINCT FROM p_until
    UNION ALL
    SELECT c.id, c.first_parent, c.kind, c.candidate_id, chain.depth + 1 FROM chain
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.parent_id
    WHERE chain.depth < p_limit AND c.id IS DISTINCT FROM p_until
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', chain.id, 'parent_id', chain.parent_id, 'kind', chain.kind,
      'candidate_id', chain.candidate_id) ORDER BY chain.depth), '[]'::jsonb)
  INTO v_page
  FROM chain;
  RETURN v_page;
END;
$$;

-- 2. 授权：只给登录用户
REVOKE ALL ON FUNCTION public.admin_commit_path_page(text, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_commit_path_page(text, text, text, text, integer) TO authenticated;

-- PostgREST 重新加载结构缓存，新函数立即可查
NOTIFY pgrst, 'reload schema';
COMMIT;
