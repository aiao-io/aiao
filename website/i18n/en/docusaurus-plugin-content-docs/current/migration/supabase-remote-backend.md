# Supabase remote identity and remote resets

> Since 0.0.30 the server objects are named `rx_*` (tables, functions, triggers and Realtime channels). This page uses the `rxdb_*` names from before the rename. If your database has not been renamed yet, upgrade it with the full set of commands in [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md): the `rx-sync-access-upgrade.sql` in that set also creates the remote identity table, so you do not need to run step 1 below by hand. For renamed or newly installed databases, read `rxdb_` on this page as `rx_`.

When `@aiao/rx-adapter-supabase` pulls remote changes, it uses the auto-increment `id` of `rxdb_change` as the cursor. That `id` is only monotonic within one database: after the database is torn down and rebuilt, or after the change log is wiped with `TRUNCATE ... RESTART IDENTITY`, `id` counting restarts from the beginning, and an existing client's cursor skips past all of the new database's `id`s:

- Pulls silently return 0 rows, with no error in `SyncState`;
- Pushes proceed as usual, and local changes are written into a database that lacks their history.

## The fix

The remote gains an identity value that the client stores together with its cursor:

- The reference SQL adds a single-row table `public.rxdb_backend` and a reader function `rxdb_backend_id()`. When the database is rebuilt, this table is rebuilt with it and generates a new value; when `rxdb_change` is `TRUNCATE`d, the trigger `rxdb_change_rotate_backend_id` also rotates in a new value.
- The local `AiaoRxSync` gains a nullable column `remoteBackendId` (system schema 9, added automatically at connect). On the first data exchange with a remote, existing sync records bind to the remote's current identity; records created afterwards carry it from creation.
- `@aiao/rx-plugin-sync` compares before every data exchange with the remote. As soon as any record is bound to a different identity, sync stops and local data is untouched: pull, push, pending-count, and other entry points throw `RemoteBackendMismatchError`; the error is also written into `lastError` of `rxdb.syncState`, readable through `useSyncState()` in all three frameworks.
- A rebuild mid-sync also stops it: each pulled round, and each push receipt, is compared again before being written to the database, so neither the cursor nor the push watermark advances. Rounds already written before that point count as progress; what is thrown is `AiaoRxPartialSyncError` with `RemoteBackendMismatchError` as its `cause`. Branch materialization freezes the remote identity together with the cutoff id, so a first materialization (no local sync records yet) also recognizes a rebuild after the freeze.

The plugin never rebinds automatically. When the remote address is changed to a different project, the same error is reported; auto-rebinding then would pull someone else's data into the local database, and push local pending changes over there.

## Recovery

After confirming the new remote really is the one to sync with, rebind explicitly and pull from scratch:

```ts
import { AiaoRxPartialSyncError } from '@aiao/rx';
import { RemoteBackendMismatchError } from '@aiao/rx-plugin-sync';

try {
  await rxdb.syncManager.sync();
} catch (error) {
  // On a mid-sync rebuild, rounds already written count as progress; the remote identity error hangs on AiaoRxPartialSyncError's cause
  const cause = error instanceof AiaoRxPartialSyncError ? error.cause : error;
  if (!(cause instanceof RemoteBackendMismatchError)) throw error;
  // cause.boundBackendIds: the old identity the local cursor belongs to; cause.backendId: the remote's current identity
  if (await confirmRemoteReset(cause)) {
    await rxdb.syncManager.rebindRemoteBackend();
    await rxdb.syncManager.pull({ fetchAll: true });
  }
}
```

`rebindRemoteBackend()` clears every pull cursor that does not belong to the new remote and rebinds to the new identity, in one transaction:

- The next pull fetches everything from the beginning;
- The push watermark does not move: local changes not yet pushed go out as usual; changes already pushed to the old remote are not re-pushed. Putting that data back onto the new remote is recovery, not sync — use backup and restore;
- After a successful rebind, the remote identity error in `lastError` is cleared with it.

With the working tree plugin installed, pulling again does not record rows you already had as inserts: rows whose values are unchanged leave no entry, rows whose values changed are recorded as updates, and `discard()` deletes neither. Rows that are new on the remote are still inserts.

- **Exception:** if a row was pulled on another branch, never committed, and that branch has since been deleted, the row is treated as one you already had, and `discard()` keeps it. Delete it yourself if you do not want it.
- **0.0.32 and earlier:** in a database that has switched branches since commits were enabled, rows you already had are recorded as inserts. `discard()` then deletes them locally, and the next push deletes them on the remote. If you rebound with one of these versions, finish pulling and commit once before using `discard()`. You still need to do this after upgrading. After that commit, do not use `restore()` to go back to a commit from before the rebind: it deletes the rows you already had locally, and the next push deletes them on the remote. Upgrading does not change this.

## Upgrading

Update the server-side SQL first, then upgrade the client. A new client against old SQL reports `Could not find the function public.rxdb_backend_id` from the sync entry points.

Run the following three steps in order; each is safe to repeat:

1. Create the identity table. This fragment comes from `docker/sql/01-rx-system-tables.sql`; there is no need to rerun the whole 01:

   ```sql
   CREATE TABLE IF NOT EXISTS public.rxdb_backend (
     singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
     id uuid NOT NULL DEFAULT gen_random_uuid(),
     "createdAt" timestamptz(3) NOT NULL DEFAULT now()
   );

   INSERT INTO public.rxdb_backend DEFAULT VALUES
   ON CONFLICT (singleton) DO NOTHING;
   ```

2. Rerun the new `docker/sql/02-rx-sync-functions.sql`, which installs `rxdb_backend_id()` and the rotation trigger. The functions in 02 reference this table, so complete step 1 first:

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/02-rx-sync-functions.sql
   ```

3. Rerun `docker/sql/production/rx-change-grants.sql` to revoke `anon` / `authenticated` write access to `rxdb_backend`. If a client could modify this row, it could make every client believe the remote was reset and stop syncing:

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docker/sql/production/rx-change-grants.sql
   ```

Afterwards, confirm with the following query — one uuid is enough:

```sql
SELECT public.rxdb_backend_id();
```

### Local database

System schema goes from 8 to 9; the column is added automatically at connect, and old rows have an empty `remoteBackendId`. After the upgrade, older clients refuse to open this database; multiple tabs and windows on the same database must upgrade together.

### Custom remote adapters

`AiaoRxAdapterRemoteBase` gains the abstract method `backendId(): Promise<string>`. The returned value must change after the remote is rebuilt or the change log is wiped and re-counted; do not substitute things that stay the same across a rebuild, like the connection address or the project name. Adapters that do not support change-log sync throw an unsupported error directly instead of returning a placeholder; `AiaoRxAdapterHttp` throws `HttpChangelogUnsupportedError`.

## Resetting the remote on purpose

- Tear down and rebuild, or `TRUNCATE public.rxdb_change`: the identity rotates automatically, existing clients stop, and the app waits for a rebind;
- Only `DELETE` the log without resetting the sequence: `id` keeps incrementing, cursors remain valid, and the identity does not change;
- Manual `ALTER SEQUENCE ... RESTART`: not recognizable. If you really must do this, rotate the identity at the same time:

  ```sql
  UPDATE public.rxdb_backend SET id = gen_random_uuid(), "createdAt" = now() WHERE singleton;
  ```

## Resets that happened before the upgrade

On the first sync after the client upgrade, existing sync records bind to the remote's current identity. If the remote was already rebuilt before the upgrade, that rebuild is not recognizable, and the cursor skips past the new database's `id`s as before; calling `rebindRemoteBackend()` afterwards also does not clear cursors, because the records already belong to the current identity. When you suspect a client's cursor is still on the old database, first confirm its local changes are all pushed, then delete its local database and re-sync from scratch. In 0.0.31 and earlier, reload the page after deleting the database and before connecting again; later versions can reconnect in the same page. If your app sets its own `clientId`, change it to an unused one before reconnecting; see [clientId conflicts](../adapters/supabase.md#clientid-conflicts).

## Checking the identity inside the request

The new `docker/sql/04-rx-utils-functions.sql` gives `rx_mutations` an optional parameter `p_backend_id`: when it is given, the function compares it with `rx_backend_id()` on entry and again after writing the log; on a mismatch it raises `RX005` and the whole transaction rolls back — no business row, log entry, change history or realtime notification is left — with the remote's current identity in `DETAIL`. `rx_server_protocol()` now declares `pushBackendCheck: 1`.

Upgrading the server: run the new 04 and the production grants script in one transaction, `psql --single-transaction -f docker/sql/04-rx-utils-functions.sql -f docker/sql/production/rx-change-grants.sql`. The new 04 drops the seven-parameter `rx_mutations` for the eight-parameter one, and the grants script grants the new signature; 04 restores the platform default `rx_caller_can_edit`, so deployments that override it reload their override before the production grants script. Older clients do not pass the parameter and keep pushing with the same response shape.

After upgrading the client, the adapter finds `pushBackendCheck` when it connects, and the sync plugin sends every `pushRepository()` batch with the identity the local sync records are bound to, so it no longer asks the remote separately before committing the receipts; when the bucket exchange (`bucketExchange`) is negotiated, `pullRepository()` and `pull()` without a repository filter are checked by the exchange inside the request in the same way. When every local sync record is bound to the same identity, these three entries do not ask the remote on entry; when records are not bound yet, or bound to different identities, they ask first as before. A mismatch still raises `RemoteBackendMismatchError`. A receipt proves the batch belonged to this remote when it was written: if the remote is rebuilt after the last batch but before the receipts are committed, the batch is still recorded and is not re-pushed after a rebind — the same as a rebuild between two syncs. Against an un-upgraded server, or when the protocol probe got no answer at connect, the client keeps checking separately. If the server rolls back to the old SQL after the client connected, a push carrying `p_backend_id` fails with `SupabaseConfigError`, and reconnecting falls back to the old protocol.

Custom remote adapters: `AiaoRxAdapterRemoteBase.supportsExpectedBackendId` defaults to `false`. An implementation that answers `true` has the remote compare `RemoteMergeOptions.expectedBackendId` in the same transaction as the write and returns the identity the remote read in `RemoteMergeResult.backendId`; on a different identity nothing may be written and `results` is empty.

## Reads that come back with the write, and conditional writes

The new `docker/sql/04-rx-utils-functions.sql` adds `rx_mutations_reconcile`: a write and the reconcile read after it happen in one transaction (US-044), optionally as a conditional write against the cursor (US-247). When another client has written to the log after the local cursor, a conditional write writes nothing and returns the page read from the cursor. `rx_server_protocol()` now declares `mutationsReconcile: 1`.

Upgrading the server: as in the previous section, run the new 04 and the production grants script in one transaction. The new function is granted to `authenticated` only. The signature and response of `rx_mutations` do not change, and older clients keep pushing as before.

After upgrading the client, `pushRepository(…, { conditional: true })` uses the new function when the server declares `mutationsReconcile`: one request usually completes the write, and the `pullRepository()` right after it commits the page that came back. Against an un-upgraded server the capability is not negotiated, and a conditional push falls back to the old pull-then-push with the same result. Pushes without `conditional` are unchanged.

A server-side command in your product that clears the same bucket (for example, checkout clearing the cart) joins the conditional write by taking the same bucket lock before writing business rows and the log: `pg_advisory_xact_lock(hashtext('rx_bucket'), hashtext(<bucket>))`.

Custom remote adapters: `AiaoRxAdapterRemoteBase.supportsMergeReconcile` defaults to `false`; the sync plugin never sends it a read, and conditional pushes use the old pull-then-push. An implementation that answers `true` reads one page per `RemoteMergeOptions.reconcile` in the same transaction as the write and returns it in `RemoteMergeResult.reconcile` (the same shape as the bucket exchange); when `reconcile.conditional` is true and another client has written after the cursor, nothing is written, `results` is empty and `conflict` is `true`.
