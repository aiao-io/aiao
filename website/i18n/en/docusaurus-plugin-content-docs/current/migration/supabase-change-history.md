# Supabase remote change history

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet, upgrade it with the full set of commands in [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md), which already includes the server changes on this page. For renamed or newly installed databases, read `rxdb_` on this page as `rx_`.

US-229 adds a history table on the remote, `rxdb_change_history`, which records but never syncs. Every write that takes effect on a business table registered for sync records one complete before/after snapshot, the actor and the write path. It is read only through `rxdb_entity_history`, only by members who can currently edit the row, and the content is masked by column privileges. For usage see <a href="/docs/adapters/supabase#远端变更历史">remote change history in the Supabase adapter guide</a> (in Chinese).

The rules of the sync log `rxdb_change` do not change: bucketed logs still carry no row content, and unbucketed logs are the same as before. Existing clients keep syncing without an upgrade. To read history, upgrade to an `@aiao/rx-adapter-supabase` that has `getEntityHistory`.

## Changes

| Object                                                       | Change                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rxdb_change_history` and its sequence                       | New table with RLS enabled and `FORCE`d, and no policies. The production permission script revokes every privilege of the client roles                                                                                                                                                                            |
| `rxdb_log_change_trigger` (02)                               | For direct writes to business tables, records one history entry with source `trigger` at the place where it writes the log                                                                                                                                                                                        |
| `rxdb_insert_changes` / `rxdb_mutations` (04)                | Every source log of a push that lands on main records one entry with source `push`. When a push deletes a parent row, the child rows removed by the foreign key are recorded as `cascade`. Rejected or rolled back writes are not recorded. Non-main branches only write the log, so they are not recorded either |
| `rxdb_entity_history` (04)                                   | New read RPC, granted only to `authenticated`                                                                                                                                                                                                                                                                     |
| `rxdb_caller_can_edit` / `rxdb_caller_can_edit_default` (04) | New check functions. Deployers override the first one. Neither is granted to the client roles                                                                                                                                                                                                                     |
| `rxdb_batch_upsert` (04)                                     | Only writes the non-generated columns of a business table. `rxdb_bucket` of a bucketed table is a generated column, so pushing a bucketed entity created locally used to fail with `428C9 cannot insert a non-DEFAULT value into column "rxdb_bucket"`. It is now written normally                                |

History starts at the moment of the upgrade. Earlier writes have no history, and it is not backfilled from `rxdb_change`: bucketed logs never carried row content, so there is nothing to backfill from.

## Upgrade

### 1. Update the server SQL

This is the same command as in [Supabase change-log sync for signed-in users only](/migration/supabase-sync-access.md#2-update-the-server-sql): four files run in order in one transaction. If any step fails, the whole batch rolls back. The batch can be run repeatedly.

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f docker/sql/production/rx-change-grants.sql
```

- The incremental script creates the history table and its indexes and enables RLS (`CREATE TABLE IF NOT EXISTS`, so existing tables and data are untouched).
- 02 makes the direct-write trigger record history.
- 04 makes pushes record history, installs the read RPC and the check functions, and fixes the generated columns in `rxdb_batch_upsert`.
- The production permission script revokes the clients' privileges on the history table and its sequence. The read RPC is granted only to `authenticated`, and the check, masking and write functions are granted to no client role. This script must run last.

Do not rerun the whole `01-rx-system-tables.sql` for this either: its database-wide grants loosen the permissions of the business tables, see [Supabase change-log sync for signed-in users only](/migration/supabase-sync-access.md#2-update-the-server-sql). In the Supabase SQL Editor, put `BEGIN;`, the full contents of the four files and `COMMIT;` in **one execution**.

### 2. Override the edit-permission check

The platform default works as follows. For unbucketed entities, it checks whether the caller's role has the `UPDATE` privilege on the business table. For bucketed entities, it only accepts the caller's own `user:<auth.uid()>` bucket, so by default nobody can see the history of the public bucket or of other buckets. Deployments that grant access by tenant, team or another model override `public.rxdb_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)` with `CREATE OR REPLACE`, using the same rule as the UPDATE policy of the business table. For an example see <a href="/docs/adapters/supabase#按自己的权限模型判定">checking against your own permission model</a> (in Chinese).

Every run of 04 in step 1 resets `rxdb_caller_can_edit` to the platform default. In the same way, 02 resets `rxdb_caller_buckets()` to the platform default (only `public` and `user:<auth.uid()>`). So after each run of step 1, reload both of your overrides and run the production permission script once more:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f path/to/your-caller-buckets.sql \
  -f path/to/your-caller-can-edit.sql \
  -f docker/sql/production/rx-change-grants.sql
```

The override of `rxdb_caller_buckets()` reaches further: sync pulls, business table RLS and Realtime channels all use it to decide access. Until the override is back, clients treat the tenant buckets as revoked and clear their local data for those buckets. Once it is back they pull all of it again. No error is reported in between. Deployments that grant access by tenant should put both overrides into the transaction of step 1, before the production permission script, so this window does not exist.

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
