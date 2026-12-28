# Supabase member permissions

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet, upgrade it with the full set of commands in [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md), which already includes the server changes on this page. For renamed or newly installed databases, read `rxdb_` on this page as `rx_`. A database that only has the grant functions is renamed first as well, see the paragraph on databases that only run `rx-identity-grants-only.sql` on that page.

US-234 adds two functions on the remote that tell which member permissions the caller has on each scope: `rxdb_caller_grants()` returns one row per scope, and `rxdb_caller_scopes(p_permission)` lists the scope keys that have a given permission. The write policies of business tables and the check for remote change history can both read the same grants through them, so one tenant can tell admins (who can edit) from staff (who can only read). For usage see [Configure member permissions in the Supabase adapter guide](../adapters/supabase.md#configure-member-permissions).

The platform default does not change what anyone can do: anon has no scope, and a signed-in user has `read + edit` only on their own `user:<auth.uid()>`. The sync log, read access (`rxdb_caller_buckets()`) and existing write policies stay the same, and existing clients keep syncing without an upgrade.

## Changes

| Object                                       | Change                                                                                                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rxdb_caller_grants()` (04)                  | New function that returns `scope text, permissions text[]`. Deployers override it with `CREATE OR REPLACE`, based on their own member table                    |
| `rxdb_caller_scopes(p_permission text)` (04) | New function that reads `rxdb_caller_grants()` and returns an array of the scope keys that have this permission. Inside RLS it is evaluated once per statement |
| Production permission script                 | Both functions are revoked from `PUBLIC` and granted to `anon`, `authenticated` and `service_role`. An anon call gets an empty result                          |

## Upgrade

### 1. Update the server SQL

Run 04 and the production permission script in one transaction. If any step fails, the whole batch rolls back. Every run of 04 resets `rxdb_caller_can_edit` to the platform default (the check for remote change history, see [Checking against your own permission model](../adapters/supabase.md#checking-against-your-own-permission-model)). Deployments that override it put their override before the production permission script:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-caller-can-edit.sql \
  -f docker/sql/production/rx-change-grants.sql
```

This step alone is enough: the platform default grants match the existing write policies and the history check, and nobody gains or loses a permission. In the Supabase SQL Editor, put `BEGIN;`, the full contents of the files and `COMMIT;` in **one execution**.

### 2. Tell admins from staff by member permissions (optional)

To tell admins from staff within one tenant, do three things in order, in one transaction:

1. Add a permission column to the member table (limit the values to your own permission set, read-only by default), and override `rxdb_caller_grants()` so that each member row adds `tenant:<tenant id>` with its permissions.
2. Change the write policies of the business tables from "is a member" to "has `edit` on this scope": `= ANY((SELECT public.rxdb_caller_scopes('edit'))::text[])`.
3. Change your `rxdb_caller_can_edit` override to check `edit` as well, so staff cannot see the remote change history.

For an example, the column privileges of the member table and the RPC that changes permissions, see [Configure member permissions](../adapters/supabase.md#configure-member-permissions). Do not reverse the order. If the write policies check `edit` before the override is installed, `rxdb_caller_scopes('edit')` only contains the caller's own user scope, and every write in the tenant is rejected until the override is in place (access is never loosened).

When you add the permission column, every existing member gets the default permission. Give `edit` to the members who could edit before, in the same transaction. Otherwise all their pushes are rejected after the upgrade:

```sql
UPDATE app.tenant_members SET permissions = ARRAY['read', 'edit', 'manage']::text[]
WHERE (user_id, tenant_id) IN (SELECT user_id, tenant_id FROM app.tenant_admins);  -- replace with your own way to identify admins
```

A downgrade takes effect immediately: changes that a downgraded member has not pushed yet are rejected when pushed (`42501`, reported as rejected in the receipt), and the local data is aligned to the remote.

### 3. Client

No upgrade is needed. A UI that shows or hides write entry points by permission calls `supabase.rpc('rxdb_caller_grants')` when it connects, on every pull and after a membership change. The result only decides whether to show an entry point. Whether a write is allowed is decided by the server's RLS.

You can also leave the check to the engine: declare the scope and the required permission on the entity ([Scoped member permissions](/model-definition/permissions.md#scoped-member-permissions)). The Supabase adapter then reads `rxdb_caller_grants()` when it connects and at the start of every sync round, unauthorized writes are rejected locally on the spot, and the UI can subscribe to `rxdb.grants.snapshot$`. Release such a client only after step 1 is installed. When the server has no `rxdb_caller_grants()`, connecting fails with `SupabaseConfigError` (`The server has no public.rxdb_caller_grants() …`). Deploy step 1 and connect again. Clients in which no entity declares a scope do not read this function and are not affected.

From then on, every rerun of 04 (for another upgrade, for example) resets `rxdb_caller_grants()` and `rxdb_caller_can_edit` to the platform default. As in step 1, put your overrides into the same transaction, before the production permission script.

## Identity and grants only: the minimal installation

When no entity of an instance syncs through Supabase (all entities are stored locally only, and shared data is changed by the app through its own server commands, for example only through reviewed merges), the adapter connects to Supabase only for the identity check and the grant snapshot (US-238). Connecting only calls `rxdb_caller_grants()`. It runs no RLS self-check, subscribes to no change channel and asks for no buckets, and calling a sync entry point by mistake fails with `SupabaseConfigError`. Such a project does not need 01–04 or the production permission script. Install only the grant functions, and put your own override in the same transaction, after the file:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/production/rx-identity-grants-only.sql \
  -f path/to/your-caller-grants.sql
```

| Object                                                                                 | Minimal installation                                                                         | Full installation                |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------- |
| `rxdb_caller_grants()`                                                                 | Required: the file installs the platform default, override it based on your own member table | 04 installs the platform default |
| `rxdb_caller_scopes(p_permission text)`                                                | Installed by the file; the write policies of business tables check permissions through it    | 04                               |
| Execute privileges of the two functions                                                | The file revokes them from `PUBLIC` and grants them to anon and authenticated                | Production permission script     |
| Log table `rxdb_change`, branch table `rxdb_branch`, remote identity `rxdb_backend`    | Not needed                                                                                   | 01                               |
| Pull, push and direct-write entry points (`rxdb_pull_changes`, `rxdb_mutations` …)     | Not needed: shared data has no direct-write path                                             | 02, 04                           |
| Buckets `rxdb_caller_buckets()` and the `realtime.messages` policy for change channels | Not needed                                                                                   | 02, production permission script |
| RLS self-check `rxdb_check_rls(jsonb)`                                                 | Not needed: there are no tables to check                                                     | 04                               |

The two functions in the file are identical to those in 04 (checked by `identity-grants-only.spec.ts` in `rx-adapter-supabase`). If you later sync through Supabase, run 01–04 and the production permission script as in a full installation: 04 rebuilds them as the same platform default, and your override goes into the same transaction before the production permission script, as in step 1.

### Grants from your own member table

The function runs as the caller (`SECURITY INVOKER`), so the member table must let callers read their own rows and nobody else's. Each team is one scope key, `team:<team id>`:

```sql
CREATE TABLE IF NOT EXISTS public.team_members (
  team_id text NOT NULL,
  user_id uuid NOT NULL,
  -- limit the values to your own permission set; read-only by default
  permissions text[] NOT NULL DEFAULT ARRAY['read']::text[],
  PRIMARY KEY (team_id, user_id)
);
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS team_members_read_own ON public.team_members;
CREATE POLICY team_members_read_own ON public.team_members
  FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.team_members FROM anon, authenticated;
GRANT SELECT ON public.team_members TO authenticated;

CREATE OR REPLACE FUNCTION public.rxdb_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
  WHERE auth.uid() IS NOT NULL
  UNION ALL
  SELECT 'team:' || member.team_id, member.permissions
  FROM public.team_members AS member
  WHERE member.user_id = auth.uid()
  ORDER BY 1
$$;
```

Members and permissions are changed only through the app's own server commands (for example `SECURITY DEFINER` RPCs that invite members or change permissions). Clients have no write privilege on the member table. `CREATE OR REPLACE` keeps the existing execute privileges of the function, so there is no need to grant them again.

### Client

The instance still configures the Supabase remote (the source of the grant snapshot), and each entity declares that it is stored locally only. An entity that inherits the instance-level `SyncType.None` with both sides is treated as full sync (the default that leaves the decision to the entity), so write local-only explicitly on the entity or in `syncOverrides`:

```ts
// One local database per team: every row belongs to team:<teamId>, so the entity needs no team column (one scope for the whole database, US-039)
@Entity({
  name: 'TeamNote',
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } },
  access: { scope: 'database' },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class TeamNote extends EntityBase {}

const rxdb = new AiaoRx({
  dbName,
  identity: { scope: new URL(supabaseUrl).origin, subject: userId },
  access: { scope: `team:${teamId}` },
  entities: [TeamNote],
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
```

`identity.scope` must be exactly the project origin that the adapter reports. A trailing slash or a path segment makes it a different identity, and the connection is refused.

The example above uses one database per team, so the entity takes the database scope (`access: { scope: 'database' }`) and the scope key comes from `access.scope` of the instance. It is the same string as `'team:' || member.team_id` in [Grants from your own member table](#grants-from-your-own-member-table). See [One scope for the whole database](/model-definition/permissions.md#database-scope).

An entity syncs through Supabase when its effective configuration has a remote and its sync type pulls from the remote (`Full`, `Filter`, `QueryCache` or remote-only). An entity that configures both sides with `SyncType.None` does not count. If an instance has one such entity, the adapter connects as in a full installation (self-check, change channels and buckets), and the server must be deployed as a full installation too.

To check it again: `pnpm nx run rx-adapter-supabase:test-identity-grants-only-stack` starts a disposable stack with only this file installed, confirms that the database has no change-log sync objects, runs the identity-and-grants-only cases against the real stack, and deletes the stack at the end.

## Verify

Call `rxdb_caller_grants()` as a signed-in user. It should return your own `user:<auth.uid()>` with `{read,edit}`. With an override it also returns the scopes and permissions of your tenants:

```sql
SELECT pg_catalog.set_config('request.jwt.claims', '{"sub":"<user id>","role":"authenticated"}', true);
SELECT * FROM public.rxdb_caller_grants();
SELECT public.rxdb_caller_scopes('edit');
```

When you run this as the database owner in the SQL Editor without setting `request.jwt.claims`, `auth.uid()` is null and both functions return an empty result. For a staff identity, creating a row of its tenant through REST should fail with `42501`, and updates and deletes should affect zero rows.
