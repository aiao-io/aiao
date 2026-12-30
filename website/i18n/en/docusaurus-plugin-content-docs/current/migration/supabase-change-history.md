# Supabase remote change history

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet, upgrade it with the command in [Upgrade from 0.0.29 and earlier](/migration/supabase-server-change-log.md#upgrade-from-0029-and-earlier), which already includes the server changes on this page. For renamed or newly installed databases, read `rxdb_` on this page as `rx_`.

US-229 adds a history table on the remote, `rxdb_change_history`, which records but never syncs. Every write that takes effect on a business table registered for sync records one complete before/after snapshot, the actor and the write path. It is read only through `rxdb_entity_history`, only by members who can currently edit the row, and the content is masked by column privileges. For usage see [Remote change history in the Supabase adapter guide](../adapters/supabase.md#remote-change-history).

US-229 does not change the rules of the sync log `rxdb_change`: bucketed logs still carry no row content, and unbucketed logs are the same as before. Since 0.1.0 the server writes the log itself from the stored rows, see [What changes](/migration/supabase-server-change-log.md#what-changes). Existing clients keep syncing without an upgrade. To read history, upgrade to an `@aiao/rx-adapter-supabase` that has `getEntityHistory`.

## Changes

| Object                                                       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rxdb_change_history` and its sequence                       | New table with RLS enabled and `FORCE`d, and no policies. The production permission script revokes every privilege of the client roles                                                                                                                                                                                                                                                                                                                                          |
| `rxdb_log_change_trigger` (02)                               | For direct writes to business tables, records one history entry with source `trigger` at the place where it writes the log                                                                                                                                                                                                                                                                                                                                                      |
| `rxdb_mutations` (04)                                        | Writes of a push that land on main are recorded as `push`. When a push deletes a parent row, the child rows removed by the foreign key are recorded as `cascade`. Rejected or rolled back writes are not recorded. Non-main branches only write the log, so they are not recorded either. Since 0.1.0 a record that is changed several times in one push gets one entry, and child rows set to null and rows that a trigger changes along the way are recorded as `cascade` too |
| `rxdb_entity_history` (04)                                   | New read RPC, granted only to `authenticated`                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `rxdb_caller_can_edit` / `rxdb_caller_can_edit_default` (04) | New check functions. Deployers override the first one. Neither is granted to the client roles                                                                                                                                                                                                                                                                                                                                                                                   |
| `rxdb_batch_upsert` (04)                                     | Only writes the non-generated columns of a business table. `rxdb_bucket` of a bucketed table is a generated column, so pushing a bucketed entity created locally used to fail with `428C9 cannot insert a non-DEFAULT value into column "rxdb_bucket"`. It is now written normally                                                                                                                                                                                              |

History starts at the moment of the upgrade. Earlier writes have no history, and it is not backfilled from `rxdb_change`: bucketed logs never carried row content, so there is nothing to backfill from.

## Upgrade

### 1. Update the server SQL

Run the one command in [Upgrade the Supabase server to 0.1.0](/migration/supabase-server-change-log.md#the-upgrade-command). These steps concern the history:

- `production/rx-sync-access-upgrade.sql` creates the history table and its indexes and enables RLS. Existing tables and data are untouched.
- 02 records history for direct writes and for pushes.
- 04 installs the read RPC and the check functions, and fixes the generated columns in `rxdb_batch_upsert`.
- The production permission script revokes the clients' privileges on the history table and its sequence. The read RPC is granted only to `authenticated`, and the check, masking and write functions are granted to no client role. This script must run last.

### 2. Override the edit-permission check

The platform default works as follows. For unbucketed entities, it checks whether the caller's role has the `UPDATE` privilege on the business table. For bucketed entities, it only accepts the caller's own `user:<auth.uid()>` bucket, so by default nobody can see the history of the public bucket or of other buckets. Deployments that grant access by tenant, team or another model override `public.rxdb_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)` with `CREATE OR REPLACE`, using the same rule as the UPDATE policy of the business table. For an example see [Checking against your own permission model](../adapters/supabase.md#checking-against-your-own-permission-model).

Every run of 04 in the upgrade command resets `rxdb_caller_can_edit` to the platform default. In the same way, 02 resets `rxdb_caller_buckets()` to the platform default (only `public` and `user:<auth.uid()>`). Pass both of your overrides in the `your-overrides.sql` line of the command, before the production permission script.

Leaving out the override of `rxdb_caller_buckets()` reaches further: sync pulls, business table RLS and Realtime channels all use it to decide access. Until the override is back, clients treat the tenant buckets as revoked and clear their local data for those buckets. Once it is back they pull all of it again. No error is reported in between.

Until the override is loaded, history is still recorded, and reads follow the platform default. For bucketed entities, only the caller's own `user:<auth.uid()>` bucket is readable and other members read zero entries. Unbucketed entities are open to every identity with the table-level `UPDATE` privilege. If a business table uses RLS to limit editing by row (for example, only rows you created), the default check is wider than RLS, so load the override before you open the read entry point. The row content of such tables is already in the unbucketed log that signed-in users can read. What history adds is the actor and the source.

### 3. Upgrade the client

`getEntityHistory` is a new method and changes no existing interface. Add the history entry point to your UI after the upgrade, and only show it to identities that can edit the row. The server does not return entries that fail the check, and an anon call gets a `SupabaseDataError`.

## Verify

As a signed-in identity that can edit a row, change that row and read its history. You should see the change you just made, and `actor` is the `auth.uid()` of this identity:

```sql
SELECT id, type, source, actor, "createdAt"
FROM public.rxdb_entity_history('public', 'CatalogItem', '<row id>');
```

When you run this as the database owner in the SQL Editor there is no JWT, and the read RPC always returns zero rows. Verify through a signed-in client, or set `request.jwt.claims` in the session. A direct `SELECT` on `public.rxdb_change_history` as anon or authenticated should fail with `42501 permission denied for table rxdb_change_history`.
