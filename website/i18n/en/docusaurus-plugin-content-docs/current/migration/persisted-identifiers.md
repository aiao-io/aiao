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
| Desktop directories and suffixes     | `rxdb-data`, `rxdb-files`, `rxdb-pglite`; `.rxdb-tmp`, `.rxdb-reserve`, `.rxdb-lock`             | `rx-data`, `rx-files`, `rx-pglite`; `.rx-tmp`, `.rx-reserve`, `.rx-lock`                |
| Restore markers and Tauri command    | `rxdb$restore_in_progress`, IndexedDB database `rxdb-pglite-restore`; `rxdb_desktop_request`     | `rx$restore_in_progress`, `rx-pglite-restore`; `rx_desktop_request`                     |
| Backup archives                      | `format: 'rxdb-backup'`, version section key `rxdb`                                              | Written as `rx-backup` and `rx`; both are read                                          |
| Reference SQL file names             | `01-rxdb-system-tables.sql`, `production/rxdb-change-grants.sql` …                               | `01-rx-system-tables.sql`, `production/rx-change-grants.sql` … (see `docker/README.md`) |

Your own `dbName`, `dataDir`, entities and business tables are not touched. Database files stay where they are: their location only depends on `dbName`.

## Local databases upgrade when opened

When a new client opens an old database, the adapter renames the old system objects in place **before** it reads the migration table, then runs the usual system schema migration. No operator action and no application change is needed.

- It looks at the catalog, not at version numbers: old names present and new names absent means upgrade; only new names, or neither, means nothing to do. Databases at system schema 7, 8 and 9 take the same path. If both sets of names exist and the old one holds data, it fails without touching anything.
- It is atomic: renames, trigger rebuilds and migration row rewrites share one transaction. A failure rolls everything back and the next open retries. If another tab or process holds the database, it fails with `AiaoRxSystemMigrationLockError`; close the other window and reopen.
- The system schema becomes 10. A 0.0.28 or 0.0.29 client opening the upgraded database gets `UnsupportedRxDBSystemVersionError` instead of treating it as a new database. The upgrade leaves a tombstone migration table under the old name for exactly this; do not delete it. Empty old-named tables that the old client creates before it is refused are removed the next time a new client opens the database. Upgrade every tab, window and device that shares the database together.
- Encrypted databases rename their keyring table in the same transaction and unlock with the same passphrase. If both keyring tables exist, opening fails instead of starting a new keyring.
- Desktop hosts (Electron, Tauri) rename old directories such as `rxdb-data` and `rxdb-files` before opening any database, and refuse to start without moving anything when both the old and the new directory exist. A regular file at an old name does not count as an old directory and is left alone.

The upgrade is one-way. To keep a way back to an older release (0.0.29 or 0.0.28), **export a backup with that older release before upgrading**.

## One database per identity: the identity digest changed too

A database remembers its owner by an identity digest. 0.0.29 computed it with the domain string `'rxdb-identity'`; since 0.0.30 it is `'rx-identity'`, so the same identity gets a different digest. The digest is stored in two places: the identity binding inside the database, and the database name computed from the identity. The binding is handled for you after the upgrade; **the name is not**.

You are affected if, on 0.0.29, you declared `identity`, synced with Supabase (the sync plugin binds the first session even without `identity`), or named databases with `getRxDBIdentityDatabaseName()` or `scopedDatabaseName()`. Releases before 0.0.29 had none of these.

**The binding.** Releases after 0.0.31 recognise the 0.0.29 digest. When the owner opens the database (or, without a declared `identity`, when the original session first syncs), the binding is rewritten to the current digest in one transaction. A failure rolls back and is retried next time. Any other identity is still refused. 0.0.30 and 0.0.31 refuse the owner with `AiaoRxIdentityMismatchError` (or `IdentityMismatchError` when syncing); business data is untouched, so upgrade instead of deleting the database.

**The name.** `getAiaoRxIdentityDatabaseName()` returns a different name than 0.0.29 did and cannot know whether an old database exists. Check for it before you create the instance, and keep using the old name when it is there:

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

- The old name can be used indefinitely; ownership is checked against the binding, not the name.
- Pass exactly the base name you used then. `scopedDatabaseName()` trims it, so pass the trimmed one. With `SupabaseSession`, the identity is `session.snapshot.identity`.
- Where `inspectStorage()` is missing or throws (for example when an Electron or Tauri host owns the files), find out another way. Do not probe by connecting: that creates an empty database.
- If 0.0.30 or 0.0.31 already created a database under the new name, the device has two. They are not merged. Open the new one and push its pending changes, store a marker that it is settled (`newDatabaseSettled` in the example), then switch to the old name. Without the marker the new database is opened first every time and the old one is never reached. Delete neither until both have nothing left to push. An app without a remote has to copy the data from one to the other itself, and stores the marker after that.
- `removeAiaoRxIdentityData()` only removes the databases you list, so list the old name as well.

If you do nothing, the app opens an empty database under the new name. Pushed data is pulled again; changes that were never pushed seem lost but are still in the old database, which is never opened, moved or deleted automatically.

## Supabase servers: upgrade the server first

The server keeps no compatibility aliases for the old names. On `connect()` a new client first calls `rx_server_protocol()`. When it is missing and the pre-rename `rxdb_server_version()` exists, connecting fails with a `SupabaseConfigError` that points to `docker/sql/production/rx-rename-upgrade.sql`, instead of a `PGRST202` on every request. Old clients connected to a renamed server cannot find any function and stop syncing; their local data is kept and upgrading them resumes sync.

1. Back up the database.
2. Pause writes: stop background jobs that write to the log and ask users to pause editing.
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

4. Upgrade the clients.

The rename script is idempotent: on a database without `rxdb_*` tables or functions it does nothing, and it refuses to run when old and new names exist side by side. It renames the 6 system tables with their constraints, indexes and sequences, the `rxdb_sync_trigger` and `rxdb_timestamp_trigger` triggers on **every registered business table**, the `rxdb_*` policies (including the Realtime receive policy) and every `public.rxdb_*` function, then rewrites every function body that still refers to an old name. `ALTER … RENAME` keeps object identity, so data, sequence values, the backend identity, privileges, owners, RLS and publication membership stay as they are and pull cursors remain valid. Before the transaction commits it checks that the batch is complete (no old-named object was recreated, no function body uses an old name, the permission script switched the receive policy to the `rx:changes` channel, the new 04 was replayed, no extension point was reset) and rolls everything back with a list of problems otherwise. `rx-sync-access-upgrade.sql` adds the system objects introduced after 0.0.28 and does nothing on newer databases. With the Supabase SQL Editor, put `BEGIN;`, the full content of these files and `COMMIT;` into **one run**. Databases coming from 0.0.28 then register owners for their non-main branches as described in the sync access migration, using the `rx_*` table names.

If you override `rx_caller_buckets()`, `rx_caller_grants()` or `rx_caller_can_edit()`, the new 02 and 04 reset them to the platform default. Rename `rxdb_` to `rx_` in your override files and load them after 04 and before the permission script. The script remembers their definitions and refuses to commit when one of them changed, showing the definition it had before. If a function only held an older platform default, accept the new one with `SET LOCAL rx.rename_upgrade_accept = 'rx_caller_can_edit';` in the same transaction. Other platform functions you rewrote (such as `rx_enable_sync_for_branch`) must be reloaded after 04 as well; they are not checked.

Bucketed business tables keep their generated `rxdb_bucket` column: RLS, views and log snapshots refer to it. The new 02 recognises both `rx_bucket` and `rxdb_bucket` and reads the actual column name from `rx_sync_entity."bucketColumn"`. New bucketed tables use `rx_bucket`.

Databases that only run `rx-identity-grants-only.sql` execute the rename script, the new `rx-identity-grants-only.sql` and their `rx_caller_grants()` override in one transaction.

The aiao-media product adds migration `030-rx-rename-upgrade.sql` (installer download `upgrade-rx-rename.sql`, schema 29 → 30); older databases first follow the installer's upgrade order to 29. The Admin template has not shipped and deploys with the new names directly.

## Rolling back

A failed run rolls back on its own and leaves the old names in place. To go back to 0.0.29 after committing, roll the clients back first, rename the same objects back from `rx_` to `rxdb_`, then replay the 0.0.29 versions of 02, 04 and the permission script. The log row format did not change. There is no ready-made rollback script; rehearse on a copy first. Local databases cannot be renamed back: restore the backup exported with 0.0.28.

## Frozen names

These values take part in encoding, content addressing or derived ids, so they keep their spelling on purpose: the change-id prefix `__rxdb_change_id__:`, the value envelope key `$rxdbChangeValue`, the hash domains `rxdb.commit.*.v1` and `rxdb.working-tree.*`, the backup archive magic `RXDBBAK`, the many-to-many junction id namespace `rxdb-junction:v1:`, the identity digest domains `'rxdb-identity'` (0.0.29, recognised only) and `'rx-identity'`, and existing `rxdb_bucket` columns.

## Backups

Archives exported by 0.0.29 and earlier (`format: 'rxdb-backup'`, section key `rxdb`) still restore; the restored database is upgraded the first time it is opened. Archives at system schema 7 up to the current version are accepted. New archives are written as `rx-backup` / `rx` and cannot be read by clients older than 0.0.30.

## Checks for developers

- `pnpm audit:persisted-identifiers`: the state and code anchor of every persisted value in `requirements/persisted-identifiers.json` (frozen values must still be in their original file).
- `pnpm audit:legacy-names`: the old name may appear only where the ledger registers it (frozen values, migration modules, historical records).
