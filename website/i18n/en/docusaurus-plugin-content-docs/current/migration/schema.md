# Schema migrations

When an entity's structure changes (new fields, renames, data backfills), run a one-time data change before the database connects using Aiao's **migration script** mechanism.

## Migration mechanism

Migration scripts are declared in the `migrations` array of the `AiaoRx` configuration; each migration implements `MigrationType`:

```typescript
import type { MigrationExecutor, MigrationType } from '@aiao/rx';

interface MigrationType {
  name: string; // unique name; migrations run sorted by name
  up(executor: MigrationExecutor): Promise<void>; // forward migration
  down(): Promise<void>; // rollback (reserved)
}
```

Execution rules:

1. Migrations run automatically during `connect()`. When an existing database is opened, they run **before** missing columns and tables are added automatically: fields and entities added in this version, and in versions the user skipped, do not have a column or table yet. To use them in a migration, call `executor.ensureSchema()` first; see [Adding a field to an entity](#adding-a-field-to-an-entity). A brand-new database is created directly with the current structure; its migrations are only recorded as executed, and `up()` does not run.
2. They run sorted lexicographically by `name` — use `0001-`, `0002-` prefixes to guarantee the order.
3. Executed migrations are recorded in the built-in `rx_migration` table and **never run twice**.
4. Migrations that have not run yet run one after another. The column comparison, the adding of missing columns and tables, and the constraint check that follow share the same transaction. If any step throws, everything rolls back, `connect()` fails, and the database stays as it was before the upgrade; fix the problem and reconnect, and the batch runs again from its start.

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

```typescript
import { AiaoRx } from '@aiao/rx';

const db = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  migrations: [
    {
      name: '0001-backfill-todo-completed',
      async up(executor) {
        // Fill missing completed values with false. Holding the executor is what puts you "inside the migration transaction"
        await executor.query(`UPDATE ${executor.tableRef(Todo)} SET "completed" = false WHERE "completed" IS NULL`);
      },
      async down() {
        // Reserved: implement rollback here if needed
      }
    }
  ]
});

await db.connect('sqlite');
```

This assumes the `todo` table and its `completed` column have existed since the first version. For tables and columns added later, add them first, as the next section does.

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

## Adding a field to an entity

Adding a field to an existing entity usually needs no migration. When `connect()` opens an existing database, it compares the tables with the entities and adds these missing columns automatically, together with their indexes, value checks, and foreign key constraints:

- **Nullable fields**, including encrypted ones: existing rows are empty.
- **Fields with a constant default**: existing rows get the default.
- **Nullable many-to-one and one-to-one relations**: the foreign key column is added, and existing rows are empty.

If the application syncs, add the column to the remote table before you release the new version: changes to the new column are pushed to the remote.

### Backfilling while adding the column

Columns are added automatically after the migrations. To backfill a new field, or to write the first rows of a new entity, call `ensureSchema` in the migration first. It adds the missing columns and tables of those entities right away. The code is the same for the SQLite family and PGlite:

```typescript
{
  name: '0002-backfill-note-level',
  async up(executor) {
    await executor.ensureSchema([Note]);
    await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal' WHERE "level" IS NULL`);
  },
  async down() {}
}
```

Values backfilled this way go into the change log and sync to the remote. They are recorded only on the branch the database is on; if the application uses branches, see [Backfilling a new column after connecting](#backfilling-a-new-column-after-connecting).

### Columns that cannot be added automatically

For these columns, either the platform will not decide for you what existing rows should contain, or the database cannot add them:

- Required without a constant default, including required relations and required encrypted fields.
- With the current time as the default, nullable or not.
- Unique with a default: existing rows would all get the same value.
- Relations with a default, and columns that belong to a composite foreign key (`foreignKeys`).
- Primary keys.

When `connect()` finds one, it throws `AiaoRxColumnDriftError`. The error lists every affected entity and column at once, with SQL you can put into a migration, and the database stays as it was before the upgrade. Either [add the column by hand in a migration](#adding-a-column-by-hand-in-a-migration), or make the field nullable or give it a constant default.

The reverse also matters. When you remove a field from an entity, the old column is still in the table. If it is nullable or has a default, nothing changes. If it is required without a default, every later insert would fail, so `connect()` reports it with the same error, and you [drop it in a migration](#renaming-or-dropping-a-column-in-a-migration).

The comparison only looks at whether a column exists, not at its type or whether it allows NULL. Full-text search fields have an index of their own: after you add `searchable` to a field, the search plugin throws `SearchSchemaMismatchError`; see the [search plugin](../plugins/rx-plugin-search/README.md).

## Adding a column by hand in a migration

A column that cannot be added automatically has to be added in a migration and then backfilled. In the example, `level` is required and has no default. Check whether the table and the column are there first: some users skipped the version that introduced this entity, so their database has no table yet, and some databases were created on a version that already has the column.

SQLite family:

```typescript
{
  name: '0003-add-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // the physical table name in double quotes, for example "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    const columns = rows.map(([name]) => name);
    if (columns.length > 0 && !columns.includes('level')) {
      await executor.query(`ALTER TABLE ${table} ADD COLUMN "level" TEXT`);
    }
    await executor.ensureSchema([Note]); // creates the table if it is missing, and rebuilds the triggers
    await executor.query(`UPDATE ${table} SET "level" = 'normal' WHERE "level" IS NULL`);
  },
  async down() {}
}
```

PGlite:

```typescript
{
  name: '0003-add-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // "app"."note"
    await executor.query(`ALTER TABLE IF EXISTS ${table} ADD COLUMN IF NOT EXISTS "level" TEXT`);
    await executor.ensureSchema([Note]);
    await executor.query(`UPDATE ${table} SET "level" = 'normal' WHERE "level" IS NULL`);
  },
  async down() {}
}
```

A column added by hand allows NULL in existing databases but is required in new ones. If the field is left out, saving fails in a new database but stores NULL in an existing one, so check required fields in the application before saving.

After the migrations finish, the connection rebuilds the change triggers for the new structure. From then on, changes to the new column go into the change log, so they sync and can be undone. Versions 0.0.31 and earlier do not rebuild them: changes to the new column are written to the table but not to the change log, and no error is reported. A database whose column was added by hand under one of those versions is rebuilt the first time it is opened after the upgrade.

The rebuild does not cover three cases:

- **Values backfilled without calling `ensureSchema` first do not go into the change log.** The remote and other devices never receive them. An application that stays on one device but uses branches loses them too: for rows created after a branch was made, the backfilled value is empty after you switch away and back.
- **Missed changes are not added later.** Set the column to a different value and save, then set it back and save. The next push includes it. Saving the same value again does not count as a change.
- **Do not open the same database with an old version again.** The old version can still read and write, and the values in the new column stay. But when it opens the database, switches branches, or pulls a change (or, on the SQLite family, writes in bulk), it rewrites the triggers for the old structure. After that, changes to the new column do not go into the change log, and switching back and forth between branches loses the new column's values. Once the old version is closed, the new version rebuilds the triggers the next time it opens the database. There is one exception: an old tab stays open and rewrites the triggers after the new version has opened. Reopening the new version then does not rebuild them; they are restored when the new version itself switches branches or pulls a change (on the SQLite family, a bulk write also works). So make old tabs exit first when you release; see the old bundle gate in [Release order](#release-order).

## Backfilling a new column after connecting

A backfill in a migration is recorded only on the branch the database is on; on every other branch the new column is still empty. If the application uses branches, wait for `connect()` to finish, then switch to every branch and backfill each one. For example, after adding a nullable `heading` to `Note`, fill it from the existing `title`:

```typescript
import { firstValueFrom } from 'rxjs';

const { versionManager } = db;
const current = await versionManager.getCurrentBranch();
for (const { id, local } of await versionManager.listBranches()) {
  if (!local) continue; // a branch that exists only on the remote
  await versionManager.switchBranch(id);
  const notes = await firstValueFrom(Note.findAll({ where: { combinator: 'and', rules: [] } }));
  for (const note of notes) {
    if (note.heading !== null) continue; // already filled
    note.heading = note.title;
    await note.save();
  }
}
await versionManager.switchBranch(current.id);
```

This switches between branches, so run it before the application shows any data. If it is interrupted, run it again the next time the database is opened. An application without the history plugin has no branches and no `versionManager`; it only needs the inner part of the loop.

If the migration already filled in the same value, saving that value again does not count as a change and does not go into the change log. Set a different value and save, then set it back and save, again once on every branch.

## Renaming or dropping a column in a migration

**Renaming a column in place only suits a database that has no branches and does not sync.** Changes already in the change log still use the old column name:

- With branches, rows created after a branch was made get no value for the new column when you switch away and back. If the column is required, you cannot switch back; if it is nullable, the value becomes empty.
- With sync, changes that have not been pushed yet are still pushed under the old column name.

In both cases, do not rename the column. Take three steps instead:

1. Add a nullable new field to the entity and keep the old one; the column is added when connecting. If the old field is required, set both fields when you create a row.
2. [Backfill the new column after connecting](#backfilling-a-new-column-after-connecting), once on every branch.
3. The old column can stay for good. Before you drop it, make sure no user will upgrade directly from a version older than step 1: the column would be added and the old one dropped in a single connection, and the old values would be gone before they could be copied. Drop the old column on the remote later still, because old changes that have not been pushed yet carry it.

Both a rename and a drop require dropping the change triggers first. While migrations run, the triggers generated for the old structure are still on the table; the connection rebuilds them only after all migrations have finished. They reference the renamed or dropped column, which blocks two things:

- **PGlite**: after a rename or a drop, any later write to that table during the same `connect()` fails, whether it is in the same migration or in a later one.
- **SQLite family**: the `ALTER TABLE … DROP COLUMN` statement itself fails.

The SQLite family has three triggers per table, named `<physical table>_insert`, `<physical table>_update`, and `<physical table>_delete`:

```typescript
{
  name: '0003-drop-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (!rows.some(([name]) => name === 'title')) return; // the table does not exist yet, or the column is already gone
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    await executor.query(`ALTER TABLE ${table} DROP COLUMN "title"`);
  },
  async down() {}
}
```

PGlite has one per table, named `<table>_change_trigger`:

```typescript
{
  name: '0003-drop-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app"."note"
    await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
    await executor.query(`ALTER TABLE IF EXISTS ${table} DROP COLUMN IF EXISTS "title"`);
  },
  async down() {}
}
```

To rename the column in place, replace the `DROP COLUMN` statement with `RENAME COLUMN "title" TO "heading"` and leave the rest as it is. PGlite has no `IF EXISTS` for renaming a column, so check whether the column is there first, as the SQLite example does.

**A trigger is named after the table as it was called when the trigger was created.** If a migration renamed the table and the database has not been opened with 0.0.32 or later since, the triggers still carry the old table name. Run `DROP TRIGGER IF EXISTS` for both the old and the new name. If you only drop the new name, the upgrade fails, and so does every retry.

Once the triggers are dropped, writes to that table during the same migration run do not go into the change log. After changing the table, call `executor.ensureSchema([Note])`: it rebuilds the triggers for the new structure, and later writes are recorded as usual. Put a rename before `ensureSchema`; otherwise it adds an empty new column first, and the rename fails.

> Upgrading one version at a time does not reveal the trigger problem: every time the database is opened, the triggers are rebuilt for the structure at that point. Users who skip versions run all migrations in one `connect()`, and only they hit it. Before a release, create a database with the oldest version still in use and open it directly with the new version. If you use branches, also switch away and back, and check that the values are still there.

## Naming and ordering advice

- Use zero-padded numeric prefixes (`0001-`, `0002-`) so lexicographic order equals execution order.
- Never rename a published `name` — a rename counts as a new migration and runs again.
- Change only this database in `up()`, and only through `executor`. After a failure everything rolls back and runs again, so keep out anything that cannot be rolled back, such as network requests.

## Notes

1. While migrations run, the database only has the tables and columns left by the old version. To read or write a new entity or a new field, add its table and columns first with `executor.ensureSchema([X])`. The first rows of a new entity can then be written in the same migration.
2. Migration records persist in the local database; uninstalling or wiping the database resets migration history.
3. For complex structural changes (field renames, table splits), the recommended approach is: add fields → backfill → retire old fields gradually, across several releases. The steps are in [Renaming or dropping a column in a migration](#renaming-or-dropping-a-column-in-a-migration).

## See also

- [Switching adapters and migrating data](./adapters.md)
- [v0 → 1.0 upgrade](./v1.md)
