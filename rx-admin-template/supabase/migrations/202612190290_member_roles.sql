-- Generated from rolePresets (packages/collaboration/src/roles.ts) for ADMIN-US-290 phase M (M14). Do not edit by hand:
-- change rolePresets or packages/collaboration/src/server/sql-templates.ts and run pnpm nx run admin-collaboration:generate-sql.
-- ============================================
-- Role of a permission set (roleOf() in roles.ts)
-- ============================================
-- Set equality with each of the five role presets in order; custom when none matches. The member and invitation triggers
-- (202612190290_team_member_events.sql) record the role in the audit snapshot with it. Owner only. Idempotent.
BEGIN;

CREATE OR REPLACE FUNCTION admin_private.role_of(p_permissions text[])
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_permissions @> ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[] AND p_permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[] THEN 'admin'
    WHEN p_permissions @> ARRAY['read', 'edit', 'comment', 'review', 'merge']::text[] AND p_permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge']::text[] THEN 'merger'
    WHEN p_permissions @> ARRAY['read', 'edit', 'comment']::text[] AND p_permissions <@ ARRAY['read', 'edit', 'comment']::text[] THEN 'editor'
    WHEN p_permissions @> ARRAY['read', 'comment', 'review']::text[] AND p_permissions <@ ARRAY['read', 'comment', 'review']::text[] THEN 'reviewer'
    WHEN p_permissions @> ARRAY['read']::text[] AND p_permissions <@ ARRAY['read']::text[] THEN 'viewer'
    ELSE 'custom'
  END
$$;
REVOKE ALL ON FUNCTION admin_private.role_of(text[]) FROM PUBLIC, anon, authenticated;
COMMIT;
