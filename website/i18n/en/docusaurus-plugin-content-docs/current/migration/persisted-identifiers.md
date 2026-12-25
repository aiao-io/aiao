# Persisted and cross-process identifier rename (rxdb → rx)

After the [package rename](/migration/package-rename.md), 0.0.30 also renames `rxdb` to `rx` in everything written to databases, disks and cross-process protocols: system tables, the tables and functions of the Supabase reference SQL, triggers, transaction-level settings, Realtime channels, desktop data directories and temporary file suffixes. Local databases are upgraded automatically the first time a new client opens them. Supabase servers need one rename script run by an operator, **before the clients are upgraded**. A few values that take part in encoding, content addressing or derived ids keep the old spelling on purpose, see [Frozen names](#frozen-names).

## What changed

| Object                               | Before                                                                                           | After                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| System tables and derived names      | `rxdb_change`, `rxdb_branch`, `rxdb_migration` …; indexes `idx_rxdb_*`, triggers `update_rxdb_*` | `rx_change`, `rx_branch`, `rx_migration` …; `idx_rx_*`, `update_rx_*`                   |
| SQLite physical names                | `rxdb$rxdb_change`                                                                               | `rx$rx_change`                                                                          |
| PGlite schema                        | `"rxdb"."rxdb_change"`                                                                           | `"rx"."rx_change"`                                                                      |
| System entity names                  | `'RxDBChange'`, `'RxDBBranch'`, `'RxDBSync'`, `'RxDBMigration'` …                                | `'AiaoRxChange'`, `'AiaoRxBranch'`, `'AiaoRxSync'`, `'AiaoRxMigration'` …               |
| Migration table row prefixes         | `__rxdb_system_schema__:`, `__rxdb_change_codec__:`, `__rxdb_capability__:` …                    | `__rx_system_schema__:`, `__rx_change_codec__:`, `__rx_capability__:` …                 |
| Supabase tables, functions, policies | `public.rxdb_*` (6 tables, every RPC, triggers, policies such as `rxdb_changes_receive`)         | `public.rx_*`                                                                           |
| Transaction-level settings (GUC)     | `rxdb.sync_enabled`, `rxdb.captured_deletes`, `rxdb.insert_changes`, `rxdb.transaction_id`       | `rx.sync_enabled` …                                                                     |
| Realtime channels, error prefixes    | `rxdb:changes`, `rxdb:changes:bucket:<bucket>`; `rxdb: …`                                        | `rx:changes`, `rx:changes:bucket:<bucket>`; `rx: …`                                     |
| Desktop directories and suffixes     | `rxdb-data`, `rxdb-files`, `rxdb-pglite`; `.rxdb-tmp`, `.rxdb-lock`                              | `rx-data`, `rx-files`, `rx-pglite`; `.rx-tmp`, `.rx-lock`                               |
| Mini-program database files          | default directory `rxdb-wa-sqlite`, file name prefix `rxdb-`, suffix `.rxdb-reserve`             | `rx-wa-sqlite`, `rx-`, `.rx-reserve`                                                    |
| Restore markers and Tauri command    | `rxdb$restore_in_progress`, IndexedDB database `rxdb-pglite-restore`; `rxdb_desktop_request`     | `rx$restore_in_progress`, `rx-pglite-restore`; `rx_desktop_request`                     |
| Backup archives                      | `format: 'rxdb-backup'`, version section key `rxdb`                                              | Written as `rx-backup` and `rx`; both are read                                          |
| Reference SQL file names             | `01-rxdb-system-tables.sql`, `production/rxdb-change-grants.sql` …                               | `01-rx-system-tables.sql`, `production/rx-change-grants.sql` … (see `docker/README.md`) |

Your own `dbName`, `dataDir`, entities and business tables are not touched. Databases in the browser stay where they are; for database files on the desktop and in mini-programs, see the [next section](#local-databases-upgrade-when-opened).

## Local databases upgrade when opened

When a new client opens an old database, the adapter renames the old system objects in place **before** it reads the migration table, then runs the usual system schema migration. No operator action and no application change is needed.

- **It looks at the catalog, not at version numbers**: old names present and new names absent means upgrade; only new names, or neither (a new or already upgraded database), means nothing to do. Databases at system schema 7, 8 and 9 take the same path. If both sets of names exist and the old one holds data, it fails without touching anything instead of picking one.
- **It is atomic**: renames, trigger rebuilds and migration row rewrites share one transaction. A failure rolls everything back, the database stays complete under the old names, and the next open retries. If another tab or process holds the database, the upgrade cannot get the lock and fails with `AiaoRxSystemMigrationLockError`; close the other window and reopen.
- **The system schema becomes 10**: an old client (0.0.28 or 0.0.29) opening the upgraded database gets `UnsupportedRxDBSystemVersionError` (the database is at 10, they only know up to 7 or 9). It does not rebuild the database as a new one, and business data is unaffected. For this the upgrade leaves a tombstone table under the old migration table name that holds only version watermarks; do not delete it. The few empty old-named tables that an old client creates before it is refused are removed the next time a new client opens the database. Upgrade every tab, window and device that shares the database together.
- **Encrypted databases** rename their keyring table in the same transaction as the system tables and unlock with the same passphrase. If both keyring tables exist, opening fails instead of starting a new keyring.
- **The Tauri host** (crate `aiao-rx-tauri`) renames `rxdb-data` and `rxdb-files` before opening any database. If the old and the new directory both exist and the old one is not empty, it refuses to start and reports it for a person to sort out, without moving any directory. A regular file at an old name does not count as an old directory and is left alone.
- **On Electron, your own main process decides the directory**: `@aiao/rx-adapter-electron` neither reads nor renames it. An app that shipped with the `rxdb-data`, `rxdb-files` or `rxdb-pglite` of the old example can keep the old directory name. To switch to the new name, rename the directory yourself before opening any database, following the same rules as above; see [`desktop-legacy-directories.ts`](https://github.com/aiao-io/aiao/blob/main/apps/dev-rx-electron/src-electron/desktop-legacy-directories.ts) in the example app. If you change only the name in the code and not the directory on disk, the app opens an empty database: the old data seems to be gone, and there is no error.
- **Mini-programs** (`@aiao/rx-adapter-miniprogram`) upgrade file by file when a database is opened: copy to the new name, read back and compare, then delete the old file. An interrupted upgrade continues the next time. If both copies exist and an interrupted upgrade is not the reason, it fails so that a person can sort it out.
- **Full-text search**: the function name hard-coded in the FTS triggers is fixed by the drift detection of the search plugin, which rebuilds them. All other triggers on business tables are rebuilt in the upgrade transaction.

The upgrade is one-way. To keep a way back to an older release (0.0.29 or 0.0.28), **export a backup with that older release before upgrading**.

## One database per identity: the identity digest changed too

[A local database per identity](/adapters/supabase.md#create-a-local-database-per-identity) recognises its owner by an identity digest. 0.0.29 computed it with the domain string `'rxdb-identity'`; since 0.0.30 it is `'rx-identity'`, so the same identity gets a different digest. The digest is stored in two places: the identity binding inside the database, and the database name computed from the identity. The former is handled for you after the upgrade; **the latter is up to your app**.

**Who is affected**: apps that did any of the following on 0.0.29. Apps that started with 0.0.30 or later are not affected, and neither are 0.0.28 and earlier, which had none of these features.

| On 0.0.29                                                                                                                             | Binding in the database | Database name             |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------- |
| Declared `identity`                                                                                                                   | Rewritten for you       | See the two rows below    |
| Did not declare `identity`, but synced with Supabase (the sync plugin binds the session identity of the first sync into the database) | Rewritten for you       | Unchanged                 |
| Computed the database name from the identity with `getRxDBIdentityDatabaseName()`, `scopedDatabaseName()` and the like                | —                       | Your app has to handle it |

### The binding in the database: rewritten for you

Releases after 0.0.31 recognise the 0.0.29 digest. When the original owner opens the database (or, without a declared `identity`, when the original session first syncs), the check passes as usual and the binding is rewritten to the current digest in one transaction. A failure rolls everything back and is retried next time. Opening or syncing with another identity is still refused, and the binding stays as it is. Archives exported by 0.0.29 are checked by the same rule: the original owner can restore them, others cannot.

0.0.30 and 0.0.31 do not recognise the old digest: the original owner gets `AiaoRxIdentityMismatchError` when opening the old database, or `IdentityMismatchError` when syncing a database without a declared `identity`. The business data is untouched. Upgrade to a later release, and do not delete the database because of this error.

### The database name: look for the old database first

For the same identity, `getAiaoRxIdentityDatabaseName()` returns a different name than 0.0.29 did. It only computes a name and does not know whether the device has an old database. `getLegacyAiaoRxIdentityDatabaseName()` returns the name 0.0.29 used. Check for the old database before you create the instance, and keep using the old name when it is there:

```ts
import {
  cloneEntityClasses,
  getAiaoRxIdentityDatabaseName,
  getLegacyAiaoRxIdentityDatabaseName,
  type AiaoRxIdentity,
  type LocalAiaoRxAdapter
} from '@aiao/rx';

// Probe only, never connect: createDatabase is your own function that builds the instance and registers adapters
async function existsOnDevice(dbName: string, identity: AiaoRxIdentity): Promise<boolean> {
  const probe = createDatabase(dbName, identity, cloneEntityClasses(entities));
  const adapter = (await probe.getAdapter('wa-sqlite')) as LocalAiaoRxAdapter;
  if (!adapter.inspectStorage) throw new Error('This backend cannot tell whether the database exists');
  return (await adapter.inspectStorage()) !== 'missing';
}

async function resolveDatabaseName(identity: AiaoRxIdentity): Promise<string> {
  const name = getAiaoRxIdentityDatabaseName('todo', identity);
  const legacyName = getLegacyAiaoRxIdentityDatabaseName('todo', identity);
  if (!(await existsOnDevice(legacyName, identity))) return name;
  // Both exist: the new one may hold unpushed changes, so open it first and push them.
  // newDatabaseSettled reads a marker that your app stores; see below
  if ((await existsOnDevice(name, identity)) && !newDatabaseSettled(identity)) return name;
  return legacyName;
}
```

- **You can keep using the old name indefinitely**: the 16 characters in the name only tell databases apart, and ownership is checked against the binding in the database. Keep this check until you are sure that no device still holds an old database.
- **The base name must be exactly the one you used then**. `scopedDatabaseName(base, identity)` trimmed `base`, so pass the trimmed value here. With `SupabaseSession`, the identity is `session.snapshot.identity`.
- **`inspectStorage()` neither creates nor changes a database**. When the backend does not provide it (for example when an Electron or Tauri host owns the files) or it throws for the current storage location, your app has to find out in its own way whether the old database exists, for example by looking at the files in the host. Do not probe by connecting once: that creates an empty database.
- **If you already ran 0.0.30 or 0.0.31 and the database under the new name holds data too**, the device has two databases, and the platform does not merge them. Open the new name first and push its pending changes, have your app store a marker that the new database is settled (`newDatabaseSettled` in the example), then switch to the old name. Without the marker, the new database is still there and is opened first every time, so the old one is never reached. Delete neither until both have nothing left to push. An app without a remote has to read the data from one and write it to the other itself, and stores the marker after that.
- **<a href="/docs/collaboration/sync#从此设备移除此账户数据">Removing an account's data from the device</a>** (in Chinese): `removeAiaoRxIdentityData()` only deletes the databases you list. List the database under the old name as well, otherwise it stays on the device.

**If you do nothing**: the app opens an empty database under the new name. Data that was pushed is pulled again from the remote. Changes in the old database that were never pushed do not show up; they seem lost but are still in the database under the old name. In an app without a remote, all data seems to be gone. The old database is never opened, moved or deleted automatically.

## Supabase servers: upgrade the server first

The server keeps no compatibility aliases for the old names. When a new client connects, it first calls `rx_server_protocol()`. If the server does not have it yet but still has the pre-rename `rxdb_server_version()`, connecting fails right away with

```text
SupabaseConfigError: The Supabase server still runs the reference SQL of 0.0.29 or earlier … run docker/sql/production/rx-rename-upgrade.sql …
```

instead of a `PGRST202` on every request. An old client connected to a renamed server finds none of the RPC functions and cannot subscribe to change notifications: sync stops, local data is unaffected, and upgrading the client resumes it. The order is therefore:

1. **Back up** the database (`pg_dump` or a Supabase backup).
2. **Pause writes**: stop background jobs that write to the log and ask users to pause editing. Online clients report an error and stop syncing after the upgrade; their local writes are kept and pushed as usual once the client is upgraded.
3. Run the rename script, the catch-up script, the new 02 and 04, your overrides and the production permission script **in one transaction**:

   ```bash
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f docker/sql/production/rx-rename-upgrade.sql \
     -f docker/sql/production/rx-sync-access-upgrade.sql \
     -f docker/sql/02-rx-sync-functions.sql \
     -f docker/sql/04-rx-utils-functions.sql \
     -f path/to/your-overrides.sql \
     -f docker/sql/production/rx-change-grants.sql
   ```

4. **Upgrade the clients**.

What the rename script does:

| Step                          | Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preconditions and idempotence | It looks at the catalog: when `public` has no `rxdb_*` tables or functions (a new or already upgraded database), it does nothing, so the whole batch can be run again. When old and new names exist side by side (for example because the new 01 was run on the old database first), it fails without touching any object. `lock_timeout` is 5 seconds; if it cannot lock the old-named system tables, the whole batch rolls back and you retry later                            |
| Renaming                      | The 6 system tables with their constraints, indexes and sequences; `rxdb_sync_trigger` and `rxdb_timestamp_trigger` on **every business table registered for sync**; policies named `rxdb_*` (including the receive policy on `realtime.messages`). `ALTER … RENAME` keeps object identity: data, current sequence values, the remote identity, privileges, owners, RLS (including FORCE) and publication membership stay the same, and the pull cursors of clients remain valid |
| Functions                     | `public.rxdb_*` functions are renamed one by one by signature. Then references to old names, old transaction settings and old channels are rewritten in the bodies of **all** functions. Platform functions are then replaced when the new 02 and 04 are replayed; your own functions (for example one that queries `public.rxdb_change`) follow the new names from here on                                                                                                      |
| Check before commit           | On commit it checks that the batch is complete: no old-named object was recreated, no function body uses an old name, the receive policy uses the new channel (the production permission script was run), the new 04 was replayed, and no extension point was reset to its default. If any of this fails, the whole batch rolls back and every reason is listed                                                                                                                  |

What the other files do: `rx-sync-access-upgrade.sql` adds the system objects introduced after 0.0.28 to databases coming from that release (the bucket column, the registration table, branch owners, the remote identity, the change history) and does nothing on newer databases. The new 02 and 04 rebuild all platform functions. The production permission script tightens privileges and switches the Realtime receive policy to the `rx:changes` channel; it must run last. With the Supabase SQL Editor, put `BEGIN;`, the full content of these files and `COMMIT;` into **one run**. The `NOTIFY pgrst` at the end of the rename script refreshes the PostgREST schema cache; if functions are still reported as missing, run `NOTIFY pgrst, 'reload schema';` once more.

After upgrading a database that comes from 0.0.28, also register owners for the non-main branches still in use, as described in the [change-log sync migration](/migration/supabase-sync-access.md#3-register-owners-for-existing-branches), using the `rx_*` table names.

### Overridden extension points

If your deployment overrides `rx_caller_buckets()`, `rx_caller_grants()` or `rx_caller_can_edit()`, the new 02 and 04 reset them to the platform default. First **change `rxdb_` to `rx_`** in your override files, then load them after 04 and before the production permission script.

The rename script remembers the definitions these three functions had before the rename. If they differ on commit (because they were reset to the default), it refuses to commit, and the error includes the earlier definition so that you can add it to your override file. If an override file still uses the old names, it creates an `rxdb_*` function again after the rename, which is refused as well. When you are sure that a function was only the platform default of an earlier version and can take the new default, add this in the same transaction:

```sql
SET LOCAL rx.rename_upgrade_accept = 'rx_caller_can_edit';
```

If you rewrote other platform functions (such as `rx_enable_sync_for_branch`), reload your own versions after 04 as well; these functions are not checked.

### The `rxdb_bucket` column keeps its name

Business tables that already sync by authorized buckets keep the generated column `rxdb_bucket` under its original name: RLS, views and log snapshots refer to it. The new 02 recognises both column names, `rx_sync_entity."bucketColumn"` records the actual column name of each table, and the sync triggers and the pull by bucket read it from there. New bucketed tables use `rx_bucket`. If one table has both columns, registering it and writing to it both fail.

### Databases with only the grant functions

For a database that only ran `rx-identity-grants-only.sql` (identity and grants only): run the rename script, the new `rx-identity-grants-only.sql` and your own `rx_caller_grants()` override in one transaction. The write policies of business tables refer to `rx_caller_scopes` by object identity and keep working after the rename.

### Product databases

- **aiao-media**: adds the migration `030-rx-rename-upgrade.sql`, and the installer page offers `upgrade-rx-rename.sql` (schema 29 → 30). Older databases first follow the order on the installer page up to 29 (those upgrade packages still run under the old names), then run it; release the new version of the app only after the database is at 30.
- **The Admin template** has not shipped yet. It is deployed with the new names directly, and there is no rename migration for it.

## Rolling back

- **A failure while running**: the whole batch is one transaction and rolls back on its own. The database stays under the old names; fix the problem and run it again.
- **Going back to 0.0.29 after committing**: first roll the clients back to a 0.0.29 build, then rename back symmetrically (the same list of objects, `rx_` → `rxdb_`), and finally replay the 0.0.29 versions of 02, 04 and the production permission script. The format of log rows did not change, so changes written before and after the rollback can all be pulled. There is no ready-made rollback script; rehearse on a copy of the database first.
- **Local databases**: the rename is one-way. To go back to an older release, restore the backup you exported before upgrading in that older release.

## Frozen names

The values below take part in change encoding, content addressing, identity digests or derived ids. Renaming them would make existing data unreadable, break fingerprints or change ids, so they keep their spelling on purpose. Do not replace them in your own code:

| Value                                       | Purpose                                                                                                                                                                                      |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__rxdb_change_id__:`                       | Encoding prefix of `entityId` in local change rows, written by the triggers and decoded when the adapter reads them                                                                          |
| `$rxdbChangeValue`                          | Envelope key for bigint and binary values in `patch` / `inversePatch`; the persisted form is part of the commit content fingerprint                                                          |
| `rxdb.commit.*.v1`, `rxdb.working-tree.*`   | Hash domains of commits and materializations; the `v1` in the domain string doubles as the algorithm version, and the server recomputes them too. Two fixed operation ids also use this form |
| `RXDBBAK`                                   | Magic number at the start of a backup archive                                                                                                                                                |
| `rxdb-junction:v1:`                         | Namespace for the deterministic ids of many-to-many junction rows; the ids are already stored in local databases and server tables                                                           |
| `'rxdb-identity'`, `'rx-identity'`          | Domain strings of the identity digest; the former is only used to recognise 0.0.29 bindings and database names, see [above](#one-database-per-identity-the-identity-digest-changed-too)      |
| The `rxdb_bucket` column of business tables | See [above](#the-rxdb_bucket-column-keeps-its-name): existing column names are recognised permanently                                                                                        |

## Backup compatibility

- Archives exported by 0.0.29 and earlier (`format: 'rxdb-backup'`, version section key `rxdb`) still restore. The result is a database under the old names, which is upgraded automatically by the rules in [Local databases](#local-databases-upgrade-when-opened) the first time it is opened. Archives at system schema 7 up to the current version are accepted.
- New archives are written as `rx-backup` and `rx`, and clients older than 0.0.30 cannot read them. To restore on an old client, export with an old client.

## Checks for developers

- `pnpm audit:persisted-identifiers`: the state and code anchor of every persisted value in the ledger `requirements/persisted-identifiers.json` (frozen values must still be in their original file).
- `pnpm audit:legacy-names`: old names may appear only where the ledger registers them (frozen values, migration modules, historical records).
- For the full list and its levels, see [`requirements/persisted-identifiers.json`](https://github.com/aiao-io/aiao/blob/main/requirements/persisted-identifiers.json) in the repository.
