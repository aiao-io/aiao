BEGIN;
-- 首次载入的进度（ADMIN-US-239 步骤一）：下发接口 admin_commit_exchange() 的结果新增 remaining——从已知版本之后到分支头还要下发的
-- 版本数（含本页），即第一父链上的版本加上合并带进来的侧枝版本，与逐页实际下发的版本数之和一致。客户端按「已载入 + 本页的 remaining」
-- 每页重算总数，载入途中主干前进时总数随之变大。numbered 已经列出全部待下发的版本，more 本来就拿它的行数与本页比，新字段不增加扫描量。
-- 剩余版本数会透露工作台的规模：照旧只对可读成员返回（末尾的 can_read() 判定，不可读返回 NULL）。
-- 签名与返回类型不变，CREATE OR REPLACE 幂等，可整套重跑；收回与授予语句照 202611180002 重申一遍。

CREATE OR REPLACE FUNCTION public.admin_commit_exchange(
  p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE
  branch AS (
    SELECT r.head FROM admin_private.refs r
    WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = p_ref
  ),
  known AS (
    SELECT c.id, c.parent_ids FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = ANY (coalesce(p_known, '{}'::text[]))
    UNION
    SELECT c.id, c.parent_ids FROM known k
    CROSS JOIN LATERAL unnest(k.parent_ids) AS parent(id)
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
  ),
  mainline AS (
    SELECT c.id, c.parent_ids, 0 AS depth FROM admin_private.commits c
    JOIN branch ON c.id = branch.head
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id)
    UNION ALL
    SELECT c.id, c.parent_ids, m.depth + 1 FROM mainline m
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = m.parent_ids[1]
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id)
  ),
  side AS (
    SELECT m.depth AS owner, c.id, c.parent_ids, 1 AS step FROM mainline m
    CROSS JOIN LATERAL unnest(m.parent_ids[2:]) AS parent(id)
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id)
      AND NOT EXISTS (SELECT 1 FROM mainline x WHERE x.id = c.id)
    UNION
    SELECT s.owner, c.id, c.parent_ids, s.step + 1 FROM side s
    CROSS JOIN LATERAL unnest(s.parent_ids) AS parent(id)
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id)
      AND NOT EXISTS (SELECT 1 FROM mainline x WHERE x.id = c.id)
  ),
  -- 侧枝提交归到最早把它带进来的主线提交（离头最远，depth 最大）；组内按到那个合并提交的最长距离由远到近，父因此先于子
  side_group AS (
    SELECT id, max(owner) AS owner FROM side GROUP BY id
  ),
  ordered AS (
    SELECT s.id, g.owner AS grp, max(s.step) AS rank FROM side s
    JOIN side_group g ON g.id = s.id AND g.owner = s.owner
    GROUP BY s.id, g.owner
    UNION ALL
    SELECT id, depth, 0 FROM mainline
  ),
  numbered AS (
    SELECT id, row_number() OVER (ORDER BY grp DESC, rank DESC) AS position,
      count(*) OVER (ORDER BY grp DESC) AS through_group
    FROM ordered
  ),
  page AS (
    SELECT id, position FROM numbered
    WHERE through_group <= greatest(greatest(1, least(p_limit, 100)), (SELECT min(through_group) FROM numbered))
  )
  SELECT jsonb_build_object(
    'head', (SELECT head FROM branch),
    'more', (SELECT count(*) FROM numbered) > (SELECT count(*) FROM page),
    -- 从已知版本之后到分支头还要下发的版本数（含本页）：第一父链上的版本加上合并带进来的侧枝版本（ADMIN-US-239）
    'remaining', (SELECT count(*) FROM numbered),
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

-- PostgREST 重新加载结构缓存
NOTIFY pgrst, 'reload schema';
COMMIT;
