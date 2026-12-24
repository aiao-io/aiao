# Deterministic ids for many-to-many junction rows

Before US-228, many-to-many links could not be pushed to Supabase. The junction entity carries `id` and timestamp columns, while the remote junction table had a composite primary key of two columns and no `id`. The push failed with `42703` and the link stayed pending. The `id` of a junction row was also random, so two clients linking the same pair each created a row.

Now:

| Change                                   | Description                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Junction row id                          | Derived from the ids of the two ends (uuid v5, `junctionEntityId`). It does not depend on which end or which client makes the link. Unlinking and linking again gives the same id                                                                                                                                                  |
| A pair already stored but not loaded     | Calling `add()` again and saving no longer reports a primary key conflict: when a local adapter (the SQLite family and PGlite) inserts a junction row and finds a row with the same id, it keeps the existing one. New junction rows always go through the bulk write (`EntityManager.create` does the same for junction entities) |
| Sync configuration of the junction table | Follows the two ends: if either end is local-only or not synced, so is the junction table. `syncOverrides` cannot override a junction table directly                                                                                                                                                                               |
| Remote junction table                    | Built to a contract: a unique `id uuid`, timestamp columns, the foreign keys of the two ends as the primary key with `ON DELETE CASCADE`, and registered for sync. See <a href="/docs/adapters/supabase#多对多中间表">junction tables in the Supabase adapter guide</a> (in Chinese)                                               |

## Upgrade order

1. **Migrate the remote junction tables** (before registering them for sync). Add the columns and a unique constraint on `id`. The primary key stays on the foreign keys of the two ends (PostgREST uses it to recognize a many-to-many relation):

   ```sql
   ALTER TABLE shop."Category_OrderItem"
     ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid(),
     ADD COLUMN IF NOT EXISTS "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS "createdBy" varchar,
     ADD COLUMN IF NOT EXISTS "updatedBy" varchar;
   ALTER TABLE shop."Category_OrderItem" ADD CONSTRAINT "Category_OrderItem_id_key" UNIQUE (id);
   ```

   `docker/sql/03-business-tables.sql` in the repository does exactly this for the two junction tables of shop, and can be run repeatedly.

2. **Change the ids of existing rows to derived ids**. Clients could not push junction rows before, so every existing remote row was written by the server. Change them once, and a client that links the same pair later pushes the same id:

   ```sql
   UPDATE shop."Category_OrderItem"
   SET id = extensions.uuid_generate_v5(
     '9fb02b21-84d4-40f2-8847-bb5c3878b0e0',
     'rxdb-junction:v1:shop.Category_OrderItem|categoriesId=' || "categoriesId" || '|orderItemsId=' || "orderItemsId"
   );
   ```

   The foreign keys are joined in property name order, and uuids are lowercase (`uuid::text` already is). For junction tables whose ends have text primary keys, escape each value first: `replace(replace("categoriesId", '%', '%25'), '|', '%7C')`, the same rule as `junctionEntityId` on the client. uuids and numbers contain no `%` or `|` and need no escaping. If you skip this step, a client that links the same pair again hits a primary key conflict (`23505`). This kind of error cannot be classified, so the whole pushed batch fails.

3. **Register for sync**: `SELECT public.rx_enable_sync_for_table('Category_OrderItem', 'shop', 'Category_OrderItem');`. Changing `id` after registration is recorded as an update that changed the row id, which is why step 2 comes first.

4. **Upgrade the client**. Rows that were linked locally before the upgrade and never got pushed still have random ids, and are pushed with those ids after the upgrade. If the remote already has the same pair, they hit a primary key conflict and the whole batch fails. For these links, unlink and link again (which gives them derived ids), or clear the local database and sync again.

## Direct writes on the server

When the server writes junction rows itself, compute `id` with the same formula (see <a href="/docs/adapters/supabase#多对多中间表">junction tables in the Supabase adapter guide</a>, in Chinese). A direct write without `id` takes `gen_random_uuid()`, which only suits pairs that clients will never link again.
