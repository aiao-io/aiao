BEGIN;
-- 配额用量的存量回填与工作区投影（ADMIN-US-248，契约 C10）：原在 202612070248_quota.sql 的末尾；那一份改由 @aiao/supabase-sql 的配额模板
-- 生成（US-915，限额覆盖值、用量与成员份额三组列及专用角色的列级授权）之后，Admin 独有的两段拆到紧随其后的本文件，语句不变：
--   1. 存量回填（只动还是 0 的行，可重复执行）：主干版本数沿共享头的第一父链数到根（不含根）；存储与成员的分支用量按已有版本的变更行近似回填
--      （变更行整行 JSON 的字节数；之后的写入按引擎的口径累加）。
--   2. 只读投影 public.admin_workspaces 在末尾追加 mainline_versions、storage_bytes、quota_versions、quota_storage；202611180002 的投影语句改为
--      只在投影不存在时创建，按名称顺序重跑全部迁移时不把这里追加的列删掉。
-- 全部语句幂等，可重复执行。

-- 1. 存量回填
WITH RECURSIVE chain AS (
  SELECT r.team_id, r.app_id, c.id, c.parent_ids, 0 AS depth
  FROM admin_private.refs r
  JOIN admin_private.commits c ON c.team_id = r.team_id AND c.app_id = r.app_id AND c.id = r.head
  WHERE r.ref = 'shared'
  UNION ALL
  SELECT p.team_id, p.app_id, p.id, p.parent_ids, chain.depth + 1
  FROM chain
  JOIN admin_private.commits p ON p.team_id = chain.team_id AND p.app_id = chain.app_id AND p.id = chain.parent_ids[1]
), counted AS (
  SELECT team_id, app_id, max(depth) AS versions FROM chain GROUP BY team_id, app_id
)
UPDATE public.admin_workspace_versions v SET mainline_versions = counted.versions
FROM counted
WHERE v.team_id = counted.team_id AND v.app_id = counted.app_id AND v.mainline_versions = 0 AND counted.versions > 0;
WITH sized AS (
  SELECT cc.team_id, cc.app_id, sum(octet_length(to_jsonb(cc)::text))::bigint AS bytes
  FROM admin_private.commit_changes cc GROUP BY cc.team_id, cc.app_id
)
UPDATE public.admin_workspace_versions v SET storage_bytes = sized.bytes
FROM sized
WHERE v.team_id = sized.team_id AND v.app_id = sized.app_id AND v.storage_bytes = 0;
WITH authored AS (
  SELECT c.team_id, c.app_id, c.author_id, count(DISTINCT c.id)::bigint AS versions,
    coalesce(sum(octet_length(to_jsonb(cc)::text)), 0)::bigint AS bytes
  FROM admin_private.commits c
  LEFT JOIN admin_private.commit_changes cc ON cc.team_id = c.team_id AND cc.app_id = c.app_id AND cc.commit_id = c.id
  WHERE c.kind = 'normal' AND c.candidate_id IS NULL AND c.author_id IS NOT NULL
  GROUP BY c.team_id, c.app_id, c.author_id
)
UPDATE admin_private.memberships m SET branch_versions = authored.versions, branch_bytes = authored.bytes
FROM authored
WHERE m.team_id = authored.team_id AND m.app_id = authored.app_id AND m.user_id = authored.author_id
  AND m.branch_versions = 0 AND m.branch_bytes = 0;

-- 2. 投影：末尾追加用量与配额覆盖值
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.admin_workspaces'::regclass AND attname = 'policy_keep_approvals' AND NOT attisdropped) THEN
    CREATE OR REPLACE VIEW public.admin_workspaces WITH (security_barrier = true) AS
      SELECT w.team_id, w.app_id, w.name, w.schema_version, w.policy_version, p.stages AS policy_stages, r.head,
        v.revision, v.audit_count,
        (SELECT c.id FROM admin_private.commits c
          WHERE c.team_id = w.team_id AND c.app_id = w.app_id AND c.kind = 'baseline') AS root,
        v.mainline_versions, v.storage_bytes, w.quota_versions, w.quota_storage
      FROM admin_private.memberships m
      JOIN admin_private.workspaces w ON w.team_id = m.team_id AND w.app_id = m.app_id
      JOIN admin_private.policies p ON p.team_id = w.team_id AND p.app_id = w.app_id AND p.version = w.policy_version
      JOIN admin_private.refs r ON r.team_id = w.team_id AND r.app_id = w.app_id AND r.ref = 'shared'
      JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
      WHERE m.user_id = auth.uid()::text AND m.can_read AND admin_private.caller_verified();
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
