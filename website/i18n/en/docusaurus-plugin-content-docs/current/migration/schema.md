# Schema migrations

When an entity's structure changes (new fields, renames, data backfills), run a one-time data change before the database connects using Aiao's **migration script** mechanism.

## Migration mechanism

Migration scripts are declared in the `migrations` array of the `AiaoRx` configuration; each migration implements `MigrationType`:

```typescript
import type { MigrationType, TransactionExecutor } from '@aiao/rx';

interface MigrationType {
  name: string; // unique name; migrations run sorted by name
  up(executor: TransactionExecutor): Promise<void>; // forward migration
  down(): Promise<void>; // rollback (reserved)
}
```

Execution rules:

1. Migrations run automatically during `connect()`. When an existing database is opened, they run **before** the tables of new entities are created. A brand-new database is created with the current structure directly; its migrations are only recorded as executed, and `up()` does not run.
2. They run sorted lexicographically by `name` — use `0001-`, `0002-` prefixes to guarantee the order.
3. Executed migrations are recorded in the built-in `rx_migration` table and **never run twice**.
4. The pending migrations, the column comparison, the creation of missing tables and the rebuild of the change triggers share one transaction. If any step throws, everything rolls back, `connect()` fails, and the database stays as it was before the upgrade. Fix the problem and connect again; it starts from the first migration that has not been executed.

> **Why `up()` receives `executor`**: `up()` is the only user code that can run inside the migration transaction body. All data writes in a migration must go through `executor.getRepository(X)` or `executor.query()` — calling `entity.save()` directly falls back onto the adapter queue and hangs forever (the queue's only slot is occupied by the transaction this migration runs in). The parameter may be omitted (TS allows fewer parameters); migrations that write no data need not care about it.

## Built-in system migrations

The SQLite-family adapters and PGlite automatically upgrade the system tables Aiao maintains itself, before application migrations, business repositories, and the new change triggers are enabled. Applications do not need to write migration scripts for `rx_change`.

- System migrations first take an exclusive upgrade lock on the backend to exclude old write transactions in flight; if the lock cannot be acquired, `connect()` aborts.
- DDL, legacy data compatibility handling, trigger rebuilding, and the system version watermark commit in the same transaction. Any step failing rolls the whole thing back; fix the problem and reconnect to retry.
- `__rx_system_schema__:` and `__rx_change_codec__:` are reserved migration name prefixes; application migrations must not use them.
- When the current client finds the database's system schema or change codec above the version it supports, it refuses to connect outright — it does not guess formats or continue reading and writing.

## Migration exclusivity and failure recovery

System migrations run inside **one backend-exclusive transaction** (`BEGIN EXCLUSIVE` on SQLite; table locks + `tx` on PGlite):

- If the lock cannot be acquired, `AiaoRxSystemMigrationLockError` is thrown and `connect()` aborts; business triggers do not start — this excludes **write transactions currently executing on the same backend**.
- DDL, legacy data compatibility handling, trigger rebuilding, and the system version watermark commit in the same transaction; any step failing rolls the whole thing back, and after a crash the database remains at its pre-transaction state — no half-migrated schema is left behind.
- Migrations therefore have **no intermediate state needing manual cleanup**: fix the problem and reconnect to retry; no manual edits to any system table.

> Aiao does **not** provide a cross-tab / worker / process writer lease or epoch fencing. Exclusivity only extends to SQLite / PGlite's own locks: it can block transactions that are writing at the same time, but it cannot block an old client that "connected earlier, hung for a long time, and recovers later". That kind of cross-realm exclusion must be handled by the release system (see the next section).

## Release order

Releases must go through three gates:

1. **Bridge release**: first publish a release that does not change the system schema / change codec, and get every running instance onto it — it is the anchor for migration releases, ensuring that "when the migration happens, every online client is already new code".
2. **Migration release**: only after the bridge release covers all running instances may you publish a release that bumps the system schema or change codec; before publishing, run the SQLite multi-process and PGlite worker/tab migration suites.
3. **Old bundle gate**: prevent offline bundles below the minimum bridge version from writing again, using forced updates, cache invalidation, a server-side version gate, or a new database namespace. Old bundles must not be allowed to connect to a migrated database.

Repository releases declare the release kind (`normal` / `bridge` / `migration`), the bridge tag, the minimum bridge version, and the old-bundle strategy in `requirements/migration-release.json`, validated by `pnpm nx run @aiao/source:migration-release-gate`. A migration release missing any item fails closed; the bridge tag must also really exist, be an ancestor of the release commit, and contain the system migration implementation.

A deployment rollback must not point an old bundle at an upgraded database; restore the pre-upgrade backup, or switch to a new database namespace. The runtime has **no** mechanism to recognize and reject an offline old bundle — the third gate is the only line of defense.

System migrations are one-way upgrades. An upgraded database is not promised to be reopenable by older clients; before publishing a new client, stop older versions from writing and make sure all running instances upgrade together. When an application version must be rolled back, restore the pre-upgrade database backup; do not let old clients connect to an upgraded database directly.

## Declaring migrations

Add a required `priority` to `Todo`: add the column first, then backfill the existing rows.

```typescript
import { AiaoRx } from '@aiao/rx';

const db = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  migrations: [
    {
      name: '0001-add-todo-priority',
      async up(executor) {
        // 1. The table in an existing database does not have this column yet
        await executor.query(`ALTER TABLE ${executor.tableRef(Todo)} ADD COLUMN "priority" TEXT`);

        // 2. Holding the executor is what puts you "inside the migration transaction"
        const todoRepo = executor.getRepository(Todo);
        const todos = await todoRepo.find({ where: { combinator: 'and', rules: [] } });
        for (const todo of todos) await todoRepo.update(todo, { priority: 'normal' });
      },
      async down() {
        // Reserved: implement rollback here if needed
      }
    }
  ]
});

await db.connect('sqlite');
```

## When a table's columns do not match its entity

When an existing database is opened, the columns of every business table are compared after the application migrations have run. `connect()` fails with `AiaoRxColumnDriftError` in two cases:

- The entity declares a column that the table does not have.
- The table has a column that the entity does not declare, and that column is NOT NULL without a default. Every insert would fail because of it.

The error lists every entity and column at once, and each column in `drifts` carries statements you can put straight into a migration. By the time it is thrown, everything the migrations wrote has been rolled back and the old data is untouched. Add the migration and connect again. Only the presence of a column is compared, not its type or nullability.

```typescript
import { AiaoRxColumnDriftError } from '@aiao/rx';

try {
  await db.connect('sqlite');
} catch (error) {
  if (!(error instanceof AiaoRxColumnDriftError)) throw error;
  for (const { entity, missing, extra } of error.drifts) {
    console.error(
      entity,
      [...missing, ...extra].flatMap(({ statements }) => statements)
    );
  }
}
```

## Adding a column by hand in a migration

When you add a field to an existing entity, the table in an existing database does not have that column yet. Add it in a migration:

```typescript
{
  name: '0002-add-note-level',
  async up(executor) {
    await executor.query(`ALTER TABLE ${executor.tableRef(Note)} ADD COLUMN "level" TEXT`);
  },
  async down() {}
}
```

The added column must allow NULL or have a constant default. For a required field, backfill it in the same migration. After the migrations finish, the connection rebuilds the change triggers for the new structure. From then on, changes to the new column go into the change log, so they sync and can be undone. Versions 0.0.31 and earlier do not rebuild them: changes to the new column are written to the table but not to the change log, and no error is reported. A database whose column was added by hand under one of those versions is rebuilt the first time it is opened after the upgrade.

The rebuild does not cover three cases:

- **Values backfilled inside a migration do not go into the change log and do not sync.** If the remote and other devices need those values, wait for `connect()` to finish, then backfill row by row with `save()`.
- **Changes missed before the upgrade are not added later.** Set the column to a different value and save, then set it back and save. The next push includes it. Saving the same value again does not count as a change.
- **Do not open the same database with an old version after the upgrade.** When an old version switches branches (or, on the SQLite family, writes in bulk), it rewrites the triggers for the old structure. Reopening the new version does not restore them. They are restored the next time the new version switches branches (on the SQLite family, a bulk write also works). For tabs that are still on the old version, see the old bundle gate in [Release order](#release-order).

## Naming and ordering advice

- Use zero-padded numeric prefixes (`0001-`, `0002-`) so lexicographic order equals execution order.
- Never rename a published `name` — a rename counts as a new migration and runs again.
- Change only this database in `up()`, and only through `executor`. After a failure everything rolls back and runs again, so keep out anything that cannot be rolled back, such as network requests.

## Notes

1. While migrations run, an existing database still has its **old structure**: the columns of new fields and the tables of new entities do not exist yet. Add the column before you read or write a new field through a repository, and write the first rows of a new entity after `connect()` finishes.
2. Migration records persist in the local database; uninstalling or wiping the database resets migration history.
3. For complex structural changes (field renames, table splits), the recommended approach is: add fields → backfill → retire old fields gradually, across multiple migrations.

## See also

- [Switching adapters and migrating data](./adapters.md)
- [v0 → 1.0 upgrade](./v1.md)
