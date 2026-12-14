BEGIN;

-- 策略修订保存开关。旧策略读取默认关闭。
ALTER TABLE admin_private.policies
  ADD COLUMN IF NOT EXISTS keep_approvals boolean NOT NULL DEFAULT false;

-- 新候选保存服务端选出的批准基准。空值表示该候选自身。
ALTER TABLE admin_private.candidates
  ADD COLUMN IF NOT EXISTS approval_base_id text;

CREATE OR REPLACE VIEW public.admin_workspaces WITH (security_barrier = true) AS
  SELECT w.team_id, w.app_id, w.name, w.schema_version, w.policy_version, p.stages AS policy_stages, r.head,
    v.revision, v.audit_count,
    (SELECT c.id FROM admin_private.commits c
      WHERE c.team_id = w.team_id AND c.app_id = w.app_id AND c.kind = 'baseline') AS root,
    v.mainline_versions, v.storage_bytes, w.quota_versions, w.quota_storage, p.keep_approvals AS policy_keep_approvals
  FROM admin_private.memberships m
  JOIN admin_private.workspaces w ON w.team_id = m.team_id AND w.app_id = m.app_id
  JOIN admin_private.policies p ON p.team_id = w.team_id AND p.app_id = w.app_id AND p.version = w.policy_version
  JOIN admin_private.refs r ON r.team_id = w.team_id AND r.app_id = w.app_id AND r.ref = 'shared'
  JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
  WHERE m.user_id = auth.uid()::text AND m.can_read AND admin_private.caller_verified();

CREATE OR REPLACE VIEW public.admin_candidates WITH (security_barrier = true) AS
  SELECT c.team_id, c.app_id, c.id, c.pr_id, c.base, c.source, c.target, c.schema_version, c.policy_version,
    c.resolutions, c.conflicts, c.checks, c.actor_id, c.at, c.changes, c.seq, c.overrides, c.approval_base_id
  FROM admin_private.candidates c
  WHERE admin_private.can_read(c.team_id, c.app_id);

NOTIFY pgrst, 'reload schema';
COMMIT;
