# Pushing Supabase foreign-key cycles

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet, upgrade it with the full set of commands in [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md), which already includes the server changes on this page. For renamed or newly installed databases, read `rxdb_` on this page as `rx_`.

US-038 makes entities that hold foreign keys to each other push and pull, for example the two-way one-to-one `User.idCard` ↔ `IdCard.owner` in shop. The client breaks the cycle at a nullable foreign key and puts the rows that reference each other into the same `rxdb_mutations` call. The new parameter `p_deferred_columns` tells the server which foreign key columns to write as null first and fill in later in the same transaction. For usage see <a href="/docs/collaboration/sync#外键成环">foreign-key cycles</a> (in Chinese). For how the server runs it see the [Supabase adapter guide](../adapters/supabase.md#three-passes-for-foreign-key-cycles).

**Who needs to upgrade**: deployments whose model has entities in a foreign-key cycle and that push to Supabase. Before the upgrade such a model cannot push or pull at all: the dependency graph reports `Circular dependency detected` for every repository. Models without a cycle do not need this upgrade, because the client does not send the parameter. Upgrading does not affect them either.

**Order**: upgrade the server first, then the client. Old clients keep pushing to a new server as usual (the parameter is optional). When a new client connects to an old server, pushes without a cycle go through as usual. A batch that needs columns written as null first and filled in later fails with `SupabaseConfigError`. The local rows and the pending changes are kept as they are, so upgrade the server and retry.

## Changes

| Object                                 | Change                                                                                                                                                                                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rxdb_mutations` (04)                  | Gains a seventh parameter, `p_deferred_columns jsonb DEFAULT '[]'`. The old six-parameter signature is dropped: with two overloads side by side, PostgREST cannot pick a unique one by named arguments. Without this parameter, the behavior is exactly the same as before |
| `rxdb_mutations_deferred_columns` (04) | New internal function: validates the deferred columns before anything is written, and rejects the whole call with `RX003` if they are not valid                                                                                                                            |
| `rxdb_mutations_apply_groups` (04)     | New internal function: the part of `rxdb_mutations` step 3 that runs the business writes in payload order, moved out. It leaves out the deferred columns when writing INSERT / UPDATE                                                                                      |
| `rxdb_mutations_fill_deferred` (04)    | New internal function: fills in the deferred columns before the DELETEs run. An entity whose fill-in fails is recorded as rejected with the fill-in error, the whole round rolls back, and it runs again without that entity                                               |
| `production/rx-change-grants.sql`      | The grant list uses the seven-parameter signature and includes the three new internal functions: revoked from `PUBLIC` and `anon`, granted only to `authenticated` and `service_role`                                                                                      |

All three internal functions are `SECURITY INVOKER` and run as the caller. Calling them directly gives no extra privileges.

## Upgrade

### 1. Update the server SQL

Run 04 and the production permission script in one transaction. 04 drops the old signature and creates the new one, and the production permission script grants the new signature. There must be no gap between them. The batch can be run repeatedly.

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f docker/sql/04-rx-utils-functions.sql \
  -f docker/sql/production/rx-change-grants.sql
```

In the Supabase SQL Editor, put `BEGIN;`, the full contents of the two files and `COMMIT;` in **one execution**. Do not rerun the whole `01-rx-system-tables.sql` for this: its database-wide grants loosen the permissions of the business tables, see [Supabase change-log sync for signed-in users only](/migration/supabase-sync-access.md#2-update-the-server-sql).

Then make PostgREST reload its schema. Otherwise it still looks for the function by the old signature:

```sql
NOTIFY pgrst, 'reload schema';
```

### 2. Reload your own override

Every run of 04 resets `rxdb_caller_can_edit` to the platform default (see [Remote change history](/migration/supabase-change-history.md#2-override-the-edit-permission-check)). Deployments that override it reload their override after step 1 and run the production permission script once more:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
  -f path/to/your-caller-can-edit.sql \
  -f docker/sql/production/rx-change-grants.sql
```

### 3. Add an UPDATE policy to the tables in the cycle

The fill-in is an ordinary `UPDATE` run as the caller. The table in the cycle that carries the foreign key where the cycle is broken (`"user"` in shop) must allow the creator of a row to update that row. Otherwise the fill-in fails with `42501` and the whole pair is rejected. If a table only has an INSERT policy, add an UPDATE policy that follows the [recommended business-table RLS policies](/adapters/supabase.md#recommended-business-table-rls-policies).

### 4. Check `onDelete` of the entities

The local delete action must match the remote foreign key, otherwise the two sides end up with different results. A one-to-one relation defaults to `onDelete: CASCADE`, even when it is nullable. The remote of shop has `user_idCardId_fkey ON DELETE SET NULL` (deleting the ID card keeps the user) and `id_card_ownerId_fkey ON DELETE CASCADE` (deleting the user deletes the ID card too), so `User.idCard` must state it explicitly:

```ts
import { Entity, EntityBase, OnDeleteAction, PropertyType, RelationKind } from '@aiao/rx';

@Entity({
  name: 'User',
  namespace: 'shop',
  tableName: 'user',
  properties: [{ name: 'name', type: PropertyType.string }],
  relations: [
    {
      name: 'idCard',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'IdCard',
      mappedProperty: 'owner',
      nullable: true,
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
export class User extends EntityBase {}
```

### 5. Upgrade the client

Upgrade `@aiao/rx`, `@aiao/rx-plugin-sync` and `@aiao/rx-adapter-supabase`. The Supabase adapter declares `supportsDeferredForeignKeys`. A push sends `p_deferred_columns` only for a batch that needs columns written as null first and filled in later.

## Verify

There is only one signature, the new one:

```sql
SELECT pg_get_function_identity_arguments(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'rxdb_mutations';
-- p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb, p_receipts boolean, p_deferred_columns jsonb
```

The current 04 script adds one more parameter at the end, `p_backend_id uuid` (see [Supabase remote identity and remote resets](/migration/supabase-remote-backend.md)), and `production/rx-change-grants.sql` grants that signature.

Two rows mean the old signature is still there, and PostgREST reports `PGRST203` (it cannot pick a unique function). Run step 1 again.

Then, as a signed-in identity, create a pair of rows that reference each other in one local transaction (`entityManager.saveMany([user, card])`) and push. `rejected` and `failed` in the push result should both be 0, and the two remote rows reference each other.
