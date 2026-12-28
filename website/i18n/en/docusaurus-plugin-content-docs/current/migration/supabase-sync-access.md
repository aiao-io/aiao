# Supabase change-log sync for signed-in users only

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet (0.0.29 and earlier included), upgrade it as described in [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md): the full set of commands there is the command of step 2 below with the rename script in front. Run the SQL of step 3, which registers branch owners, after the rename, with the `rx_*` table names.

This page describes the US-225 permission migration of the old protocol: the unbucketed `rxdb_change` log, general pull, push, branch registration and Realtime notifications. For the current bucketed sync, see the [Supabase adapter guide](../adapters/supabase.md#syncing-by-authorized-buckets). Once bucketed entities are deployed with the new SQL, anon can read the `public` bucket it is allowed to read through the read-only bucket RPCs, and authenticated can read the buckets returned by `rxdb_caller_buckets()`.

The reference SQL of `@aiao/rx-adapter-supabase` tightens access to the change log. In older versions:

- The production permission script kept `GRANT SELECT ON public.rxdb_change TO anon, authenticated`, and the log table itself had no RLS. The anon key ships with the frontend, so anyone who has it could read the whole log, including `beforeData` / `afterData` of every row.
- The adapter subscribed to `postgres_changes` of the log table, and every change was sent to all subscribers together with its `patch`.
- `rxdb_enable_sync_for_branch` was granted to anon / authenticated, and clients could write `rxdb_branch` directly. A push to a non-main branch only writes the log and does not go through the RLS of the business tables. Anyone could write changes into someone else's branch, and the branch owner applied them all on the next pull.
- `rxdb_existing_ids` had row-level security turned off and was open to anon, so it could tell whether a primary key exists in another tenant.

## Changes

| Area                       | Before                                                                   | Now                                                                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| anon                       | Can pull, push, register branches, call the probe and read the log table | Can only connect (`rxdb_server_version` / `rxdb_backend_id` / `rxdb_check_rls`) and read and write directly under the RLS of the business tables                                                                                                       |
| Reading the unbucketed log | anon and authenticated                                                   | authenticated only                                                                                                                                                                                                                                     |
| Read-only bucket RPCs      | Not available                                                            | anon reads `public`, authenticated reads its caller buckets                                                                                                                                                                                            |
| Non-main branches          | Anyone can write                                                         | The first signed-in user to register or push a branch claims it. After that only the owner can write                                                                                                                                                   |
| Realtime notifications     | `postgres_changes` of the log table, with the full row                   | The old unbucketed log is broadcast to `rxdb:changes`, and bucketed logs to `rxdb:changes:bucket:<bucket>`, with metadata only. The channel of the old log is open to authenticated only, and bucket channels are open according to the caller buckets |
| Remote events              | `data` is `{ id, ...patch }`                                             | `data` is only `{ id }`                                                                                                                                                                                                                                |

The old unbucketed log is still readable by every signed-in user, with full row content. Entities that you do not turn into bucketed entities keep writing this kind of log after the upgrade. Change-log sync only suits data that every signed-in user may see. For bucketed entities, `rxdb_caller_buckets()` and the RLS of the business tables decide who can read the log and receive notifications, and a filter can only narrow the range within the buckets you are allowed to read. Deployments with open sign-up or anonymous sign-in should still check how much data they expose, see [Where change-log sync applies](../adapters/supabase.md#where-change-log-sync-applies).

## Upgrade

First make the app sync as a signed-in user, then update the server SQL, and upgrade the client last.

### 1. Use a signed-in client in the app

With only `supabaseUrl` + `supabaseKey`, the client that the adapter creates has no session, and after the SQL upgrade both pull and push fail with `42501`. Pass the client your app has already signed in to the adapter:

```ts
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(url, anonKey);
// … the app signs in here; a public demo without a sign-in flow can call await supabase.auth.signInAnonymously()

rxdb.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: supabase }));
```

Anonymous sign-in must be enabled in the project first. For hosted projects, turn on Anonymous Sign-Ins under Authentication → Sign In / Providers. For self-hosted stacks, set `GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=true`.

### 2. Update the server SQL

Run the four files in order in one transaction. If any step fails, the whole batch rolls back and the database stays in its state from before the upgrade. The batch can be run repeatedly. Since 0.0.30 these files create objects with the new `rx_*` names. If the database still has the old `rxdb_*` names, add `-f docker/sql/production/rx-rename-upgrade.sql` in front, otherwise both sets of objects exist side by side (see [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md)):

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f docker/sql/production/rx-change-grants.sql
```

- The incremental script adds what bucketed sync needs: `rxdb_change.bucket`, the cursor index, `rxdb_sync_entity` and the branch owner table `rxdb_branch_owner`. It also removes `rxdb_change` from the `supabase_realtime` publication. It does not clean up the log: at the time of the upgrade no entity is registered as bucketed yet, so every existing log is an old unbucketed log.
- 02 adds the branch claim function `rxdb_claim_branch` and the notification trigger `rxdb_change_broadcast`. Branch registration now checks the owner.
- 04 makes a push check the branch owner before it writes a non-main log.
- 02 resets `rx_caller_buckets()`, and 04 resets `rx_caller_grants()` and `rx_caller_can_edit()`, to the platform default. If you have overridden them, add a `-f` line that reloads your overrides, after 04 and before the production permission script.
- The production permission script revokes the protocol entry points from anon and direct writes to the branch table from clients, and creates the receive policy on `realtime.messages`. This script must run last.

When you run the batch again, the three functions above are reset to the platform default again (`rx_caller_buckets()` returns only `public` and `user:<auth.uid()>`). Deployments that grant access by tenant have overridden `rx_caller_buckets()` (see [Configure caller buckets](../adapters/supabase.md#configure-caller-buckets)). Until the override is back, clients treat the tenant buckets as revoked and clear their local data for those buckets, then pull all of it again afterwards. No error is reported in between. Put your overrides into the same transaction, before the production permission script, and this window does not exist:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-caller-buckets.sql \
  -f path/to/your-caller-can-edit.sql \
  -f docker/sql/production/rx-change-grants.sql
```

The four files only change Aiao's own tables, functions, triggers and notification policies. The permissions of the business tables stay as they are. Do not rerun the whole `01-rx-system-tables.sql`: it ends with `GRANT ALL ON ALL TABLES IN SCHEMA public` for development and test databases, which also opens the business tables in public to `anon` / `authenticated`. The production permission script only revokes privileges on Aiao's own objects, so the loosened business table permissions are not taken back.

`ON_ERROR_STOP` only makes psql stop at an error. It does not undo statements that were already committed, so add `--single-transaction`. In the Supabase SQL Editor, put `BEGIN;`, the full contents of the four files and `COMMIT;` in **one execution**. Do not commit them separately.

The notification trigger calls `realtime.send`, so the database needs the `realtime` schema created by Supabase Realtime. When `realtime.messages` is missing, the production permission script fails and the whole batch rolls back.

### 3. Register owners for existing branches

A non-main branch that has logs or a registration but no owner refuses every write with `rxdb: branch <id> has no owner`. List these branches first. A push also sends ancestor branches that were never registered on their own. They only appear in the log and not in `rxdb_branch`, so check both places:

```sql
SELECT branch."branchId"
FROM (
  SELECT id AS "branchId" FROM public.rxdb_branch
  UNION
  SELECT "branchId" FROM public.rxdb_change
) AS branch
WHERE branch."branchId" <> 'main'
  AND NOT EXISTS (
    SELECT 1 FROM public.rxdb_branch_owner AS owner WHERE owner."branchId" = branch."branchId"
  );
```

Find out which user each branch still in use belongs to, then register the owner by branch id as an administrator:

```sql
INSERT INTO public.rxdb_branch_owner ("branchId", "ownerId")
VALUES ('feature-checkout', '00000000-0000-0000-0000-000000000000')  -- replace with the auth.users.id of the user of this branch
ON CONFLICT ("branchId") DO NOTHING;
```

After that, only this user can register and push the branch. Old branches that are no longer used need nothing.

### 4. Upgrade the client

New clients subscribe to the private channel of the unbucketed log or of each bucket they are allowed to read. While not signed in (the token is the anon key), they do not subscribe. Call `rxdb.connect('supabase')` once more after signing in to start. After the SQL upgrade, old clients no longer receive Realtime notifications (the log table is no longer in the publication). As long as no entity has been turned into a bucketed entity (see the next section), pull and push are not affected, and you can upgrade the clients at your own pace.

New clients need the bucket functions of the new SQL, so they must be upgraded after step 2. If the client is upgraded first, a pull fails with `Could not find the function public.rxdb_entity_sync_info`.

If your own code reads the `data` field of remote events, change it to pull by `id`: notifications no longer carry row content.

## Turning an entity into a bucketed entity

Add the generated column `rxdb_bucket` to the business table as described in [Declare the bucket on the business table](../adapters/supabase.md#declare-the-bucket-on-the-business-table), then register it with `rxdb_enable_sync_for_table`. Before that:

- **Upgrade every client to the new version first.** Bucketed logs carry metadata only, and RLS lets them through by caller buckets. The general pull of an old client reads the log table directly, so it receives bucketed logs without row content. It also cannot pull everything that its update check counts, so it always shows that updates are available. New clients use snapshots and increments per bucket for bucketed entities, and their general pull and count only look at the unbucketed log.
- **Registration deletes all old unbucketed logs of this entity.** Those logs carry full row content, and until registration authenticated can read them under the old rule. After registration, clients rebuild their snapshot from the business table under the caller's identity, and only the RLS of the business table decides who sees the content.
