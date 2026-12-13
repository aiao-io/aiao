BEGIN;
CREATE SCHEMA IF NOT EXISTS admin_private;
REVOKE ALL ON SCHEMA admin_private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS admin_private.workspaces (
  team_id text NOT NULL, app_id text NOT NULL, state jsonb NOT NULL,
  PRIMARY KEY (team_id, app_id), CHECK (jsonb_typeof(state) = 'object')
);
CREATE TABLE IF NOT EXISTS admin_private.memberships (
  team_id text NOT NULL, app_id text NOT NULL, user_id text NOT NULL, can_read boolean NOT NULL,
  PRIMARY KEY(team_id, app_id, user_id),
  FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE TABLE IF NOT EXISTS public.admin_shared (
  team_id text NOT NULL, app_id text NOT NULL, head text, records jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY(team_id, app_id), FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE TABLE IF NOT EXISTS public.admin_audit (
  team_id text NOT NULL, app_id text NOT NULL, id text NOT NULL, actor_id text NOT NULL,
  action text NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY(team_id, app_id, id), FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE TABLE IF NOT EXISTS public.admin_changes (
  team_id text NOT NULL, app_id text NOT NULL, merge_id text NOT NULL, record_id text NOT NULL,
  before_data jsonb, after_data jsonb,
  PRIMARY KEY(team_id, app_id, merge_id, record_id),
  FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE TABLE IF NOT EXISTS public.admin_workspace_versions (
  team_id text NOT NULL, app_id text NOT NULL, revision bigint NOT NULL,
  PRIMARY KEY(team_id, app_id), FOREIGN KEY(team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id)
);
CREATE OR REPLACE FUNCTION admin_private.can_read(wanted_team text, wanted_app text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team
    AND m.app_id = wanted_app AND m.user_id = auth.uid()::text AND m.can_read)
$$;
REVOKE ALL ON FUNCTION admin_private.can_read(text, text) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA admin_private TO authenticated;
GRANT EXECUTE ON FUNCTION admin_private.can_read(text, text) TO authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA admin_private FROM PUBLIC, anon, authenticated;
ALTER TABLE admin_private.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_private.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_workspace_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_shared ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_shared, public.admin_audit, public.admin_changes, public.admin_workspace_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_shared, public.admin_audit, public.admin_changes, public.admin_workspace_versions TO authenticated;
DROP POLICY IF EXISTS admin_shared_read ON public.admin_shared;
CREATE POLICY admin_shared_read ON public.admin_shared FOR SELECT TO authenticated
  USING (admin_private.can_read(team_id, app_id));
-- 热表 admin_audit 的直读策略 admin_audit_read 自 ADMIN-US-259 起在 202612100259_audit_hot_read_policy.sql 里定义（成员资格之外排除订阅与标记通知已读）：
-- 这里再建一遍只判成员资格的旧写法，整套重跑每次都会先回到它、倒序重跑则停在它。干净的库在那条迁移之前，表开着行级安全而没有策略，登录成员读不到任何行。
DROP POLICY IF EXISTS admin_changes_read ON public.admin_changes;
CREATE POLICY admin_changes_read ON public.admin_changes FOR SELECT TO authenticated
  USING (admin_private.can_read(team_id, app_id));
DROP POLICY IF EXISTS admin_workspace_versions_read ON public.admin_workspace_versions;
CREATE POLICY admin_workspace_versions_read ON public.admin_workspace_versions FOR SELECT TO authenticated
  USING (admin_private.can_read(team_id, app_id));
COMMIT;
