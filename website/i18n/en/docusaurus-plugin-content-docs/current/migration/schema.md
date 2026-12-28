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

1. Migrations run automatically during `connect()`. When an existing database is opened, they run **before** missing columns and tables are added automatically: fields and entities added in this version, and in versions the user skipped, do not have a column or table yet. To use them in a migration, first add the column with `executor.addColumn()` or create the table with `executor.ensureSchema()`; see [Backfilling while adding the column](#backfilling-while-adding-the-column). A brand-new database is created directly with the current structure; its migrations are only recorded as executed, and `up()` does not run.
2. They run sorted lexicographically by `name` — use `0001-`, `0002-` prefixes to guarantee the order.
3. Executed migrations are recorded in the built-in `rx_migration` table and **never run twice**.
4. Migrations that have not run yet run one after another. The column comparison, the adding of missing columns and tables, and the constraint check that follow share the same transaction. If any step throws, everything rolls back, `connect()` fails, and the database stays as it was before the upgrade; fix the problem and reconnect, and the batch runs again from its start.

> **Why `up()` receives `executor`**: `up()` is the only user code that can run inside the migration transaction body. All data writes in a migration must go through `executor.getRepository(X)` or `executor.query()` — calling `entity.save()` directly falls back onto the adapter queue and hangs forever (the queue's only slot is occupied by the transaction this migration runs in). The parameter may be omitted (TS allows fewer parameters); migrations that write no data need not care about it.
>
> For tables that already exist, write SQL with `executor.query()`. `getRepository(X)` reads and writes the fields the entity has **now**. When a user upgrades across several versions at once, columns added later are not there yet, so repository calls in an old migration fail.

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

This assumes the `todo` table and its `completed` column have existed since the first version. A column added later has to be added first, as in [Backfilling while adding the column](#backfilling-while-adding-the-column).

## When a table's columns do not match its entity

When an existing database is opened, the columns of every business table are compared after the application migrations have run. `connect()` fails with `AiaoRxColumnDriftError` in two cases:

- The entity declares a column that the table does not have, and the platform [cannot add it](#columns-that-cannot-be-added-automatically).
- The table has a column that the entity does not declare, and that column is NOT NULL without a default. Every insert would fail because of it.

The error lists every entity and column at once. In `drifts`, `missing` holds the columns that are not there, and most of them carry statements you can put into a migration. Before you use them, read the points under [Writing `ALTER TABLE` by hand](#writing-alter-table-by-hand). `missing` also lists the columns that the platform can add by itself. Those have no `reason` and need nothing from you; write a migration only for the ones that have a `reason`. `extra` holds the leftover old columns. Drop them in a migration with `executor.dropColumn()`, see [Renaming or dropping a column in a migration](#renaming-or-dropping-a-column-in-a-migration). By the time it is thrown, everything the migrations wrote has been rolled back and the old data is untouched. Add the migration and connect again. Only the presence of a column is compared, not its type or nullability. If you change a field from required to nullable, the column in existing databases still does not accept an empty value. Connecting reports nothing and the problems appear later, see [Making a required field nullable](#making-a-required-field-nullable).

**If a table is both missing a column and has an extra one, a field may have been renamed.** Doing what the error says adds an empty column and drops the old one, and the old values are gone. Use `RENAME COLUMN` for a rename, see [Renaming or dropping a column in a migration](#renaming-or-dropping-a-column-in-a-migration).

Three kinds of column cannot be handled this way, and the error says why:

- **Unique columns**: the field or relation is unique itself, or belongs to a unique index. Add it with `executor.addColumn()`, and Aiao creates the unique index. In some users' databases a renamed old field may still hold the name that the index needs, so no single statement is right on every device.
- **Primary keys**: changing the column name of a primary key looks like a missing column. An empty column would lose the identity of every row, so set `columnName` back to the old name, or create a new entity.
- **Old columns that cannot be dropped**: these carry `blockedBy`, which says what is using the column. If a foreign key of another table references it, keep the field in the entity. On the SQLite family, if a composite foreign key (`foreignKeys`) of this table uses the column, keep the field, or rebuild the whole table; for a column that was created together with a value check (boolean, enum, JSON, and array fields), keep the field and give it a default, or rebuild the whole table. If a generated column uses the column, or on PGlite a view, drop that first, or change it so that it no longer uses the column. Triggers of your own (and views on the SQLite family) have to be dropped in the migration first and created again afterwards, see [Dropping a column](#dropping-a-column).

```typescript
import { AiaoRxColumnDriftError } from '@aiao/rx';

try {
  await db.connect('sqlite');
} catch (error) {
  if (!(error instanceof AiaoRxColumnDriftError)) throw error;
  for (const { entity, missing, extra } of error.drifts) {
    for (const { column, reason, statements } of missing) if (reason) console.error(entity, column, reason, statements);
    for (const { column, blockedBy } of extra) console.error(entity, column, blockedBy ?? 'drop it with dropColumn');
  }
}
```

## Adding a field to an entity

Adding a field to an existing entity usually needs no migration. When `connect()` opens an existing database, it compares the tables with the entities and adds these missing columns automatically, together with their plain indexes, foreign key constraints, and the value checks that come with the type (boolean, enum, JSON):

- **Nullable fields**, including encrypted ones: existing rows are empty.
- **Fields with a constant default**: existing rows get the default. If a nullable field is encrypted or binary, or its default is a function or the current time, the default is not written to existing rows. They stay empty, and rows created later get the default as usual.
- **Nullable many-to-one and one-to-one relations**: the foreign key column is added, and existing rows are empty.

If you change the default later, only rows created after that get the new one. Existing rows keep their value, also after switching branches, restoring a deleted row, or opening a checkout. In two cases, do not change the default once the field is released:

- **The application syncs**: a device installed after the change pulls the old records written before the field existed and gives them the new default, unlike a device that was upgraded from the old version.
- **The field is required and unique (or used in a unique index), and its column was added with `addColumn` in a migration**: the default is not on the column, so an old record without the field gets the default that the entity declares now. The same goes for a column whose type in the migration differs from the one the entity declares.

Do not remove the option of an enum field that used to be its default either. After that, when you switch away and back, a nullable field of an old row becomes empty, and a required one becomes the current default.

**To the database, a field whose name or `columnName` changed is a new field**, even if only the letter case changed. If the old column is nullable or has a default, and the new field can be added automatically, the database opens without a migration, but the new field does not have the old values; they stay in the old column. Otherwise `connect()` reports an error. To keep the old values, see [Renaming or dropping a column in a migration](#renaming-or-dropping-a-column-in-a-migration). Column names in the SQLite family are not case-sensitive, so a change of case adds no column there, but the field reads as empty. It also needs a migration that renames the column.

If the application syncs, two more things matter:

- Add the column to the remote table before you release the new version: changes to the new column are pushed to the remote.
- A device still on the old version drops the values of a new field when it pulls them, and does not pull them again after the upgrade. To restore them, use the new version to set the field of that row to a different value and save, then set it back and save.

For entities that use [QueryCache](../plugins/rx-plugin-querycache/README.md), rows cached earlier have an empty new field until the `updatedAt` of that row changes on the server.

### Backfilling while adding the column

Columns are added automatically after the migrations. To backfill a new field, add its column with `addColumn` in the migration first. The code is the same for the SQLite family and PGlite. Import `PropertyType` from `@aiao/rx`:

```typescript
{
  name: '0002-backfill-note-level',
  async up(executor) {
    // false: the table does not exist yet, or it already has this column
    if (!(await executor.addColumn(Note, { name: 'level', type: PropertyType.string }))) return;
    await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
  },
  async down() {}
}
```

- **The column is defined in the migration, not taken from the entity as it is now.** If a later version changes or removes the field, this migration still runs, so users who skip versions are not blocked. `name` is the column name in the database. For an enum field also pass `enum`, and for an encrypted field `encrypted: true`.
- **After an entity is retired**, old migrations that add columns to it still run; keep the entity class that they use. `ensureSchema` only accepts entities that are still in use, so remove the `ensureSchema` call for that entity from the old migration, together with what it writes to it. If a migration fills only the empty rows, as shown below, change it back to check what `addColumn` returns, and skip the `UPDATE` when it returns `false`.
- **If you rename a table, go back and change the old migrations.** `addColumn`, `ensureSchema`, and `tableRef` all use the table name that the entity has now. When a user upgrades directly from an older version, an old migration runs before the rename and does not find the old table. At the start of that old migration, rename the old table to its current name, and keep the later migration that renames it. In both places, rename the table only if the old one is still there. Do not write it as "if the new one is missing": the old rows would stay in the old table, which nothing reads. If you do not change the old migration, this is what happens:
  - With `addColumn` or `dropColumn`, `connect()` fails if the column is still missing, or still there, at the end. The error names the migration and the column.
  - With hand-written statements that use `tableRef`, the check finds no table and the migration skips its work. **No error is reported**, and the new field is empty.
  - If the renamed table is one that a foreign key references, `ensureSchema` (and, on the SQLite family, `addColumn` for a foreign key column) creates an empty table under the new name first. The later rename collides with it, and `connect()` fails with an error that names the migration that created the table.
- Release this migration in the same version as the new field. If the field was released earlier, existing rows already have an empty column and `addColumn` returns `false`; backfill [after connecting](#backfilling-a-new-column-after-connecting) instead.
- The added column always allows NULL, and existing rows are empty: no default is filled in for you. The unique and plain indexes declared on the entity are created after all migrations have run.
- Values backfilled this way go into the change log and sync to the remote. They are recorded only on the branch the database is on; if the application uses branches, see [Backfilling a new column after connecting](#backfilling-a-new-column-after-connecting).
- If the application exchanges commits with `exportCommits()` and `importCommits()` from the [working tree plugin](../plugins/rx-plugin-working-tree/README.md), do not backfill in a migration: the values belong to no commit and are not carried along with one. Backfill and commit [after connecting](#backfilling-a-new-column-after-connecting) instead. In such an application, make a new field nullable, or required with a constant default. Otherwise a brand-new device fails to import the history from the start. If you have already released it another way, see [Adding a field when you exchange commits](../plugins/rx-plugin-working-tree/README.md#adding-a-field-when-you-exchange-commits).
- What a migration writes does not go into the undo history, so users cannot undo it. There are two exceptions:
  - An old tab that was already open before the upgrade can still undo these values. Make old tabs exit first when you release; see [Release order](#release-order).
  - If the device clock was ahead during the upgrade and was corrected later, these values can also be undone until the clock reaches the time of the upgrade.

Create the table of a new entity with `executor.ensureSchema([X])`. It only creates tables that do not exist yet and adds no columns to existing ones. Write the first rows of a new entity [after connecting](#backfilling-a-new-column-after-connecting) if you can. The table is created from the entity as it is now, so if you later add a required field, users who upgrade directly from an old version would run this migration without a value for that field, and it would fail. If you later add a nullable field, the migration usually still runs. There are two exceptions:

- An encrypted field with a default: the database is not unlocked yet while connecting, so the value cannot be written.
- A unique field with a default, or a field used in a normalized unique index: if the migration writes more than one row, the second row violates the unique index. Go back to that migration and give this field a different value in each row.

A nullable field still needs care when you backfill it. The table has the field from the start, so `addColumn` in the later migration returns `false`. Written as above, the backfill is skipped, and the rows that the earlier migration wrote stay empty. To give them a value too, ignore the return value here and fill only the empty rows:

```typescript
await executor.addColumn(Tag, { name: 'slug', type: PropertyType.string });
await executor.query(`UPDATE ${executor.tableRef(Tag)} SET "slug" = 'inbox' WHERE "slug" IS NULL`);
```

Write it this way only if an earlier migration created the table with `ensureSchema`. Any other table may not exist yet, and the statement would fail. If you retire the entity later, come back and change this too.

### Columns that cannot be added automatically

For these columns, either the platform will not decide for you what existing rows should contain, or the database cannot add them:

| Column                                                                                               | What to do                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Required, without a constant default                                                                 | [Add the column in a migration](#adding-a-column-in-a-migration) and backfill it, or make the field nullable or give it a constant default |
| Required and encrypted                                                                               | Add the column in a migration and backfill it after connecting and unlocking, or make the field nullable; a default does not help          |
| Required, with the current time as the default                                                       | Add the column in a migration and backfill it, or make the field nullable and leave existing rows empty                                    |
| Unique with a constant default, including fields used in a unique index                              | Add the column in a migration and give every row a different value, or remove the default and make the field nullable                      |
| Used in a `normalized` unique index                                                                  | Add the column in a migration and give every row a different value; a normalized index treats empty values as equal                        |
| Required relations, relations with a default, and columns of a composite foreign key (`foreignKeys`) | Add the column in a migration and backfill it, see [Foreign key columns](#foreign-key-columns)                                             |
| Primary keys                                                                                         | Cannot be added. If only the column name changed, set `columnName` back; otherwise create a new entity                                     |

"Make the field nullable" in this table applies only if you have not yet released a version in which the field is required. If you have, see [Making a required field nullable](#making-a-required-field-nullable).

The two unique cases do not depend on how many rows the database has: the same application gets the same result on every device.

When `connect()` finds one of these, it throws `AiaoRxColumnDriftError`. The error lists every affected entity and column at once, and says how to handle each one, and the database stays as it was before the upgrade.

Three other cases throw a different error:

- **The field declares its own `check`, or the entity gained a check, a conditional unique index, a range exclusion, or an advanced index.** These are storage constraints, and the platform does not add them on top of existing data: `connect()` throws `AiaoRxConstraintDriftError`. Add them in a migration, see [Existing tables and constraint drift](../model-definition/constraints.md#existing-tables-and-constraint-drift).
- **Full-text search fields.** If the entity already has a search index and you add `searchable` to another field, the search plugin throws `SearchSchemaMismatchError`; see the [search plugin](../plugins/rx-plugin-search/README.md#schema-drift-handling). The first `searchable` field of an entity is not affected, and its index is created automatically.
- **A new entity has a composite foreign key (`foreignKeys`) that references columns of an existing table.** Those columns need a unique index. If the referenced entity declared that index only later, the platform adds it to the existing table, unless the existing rows contain duplicate values. If the entity does not declare one, or its declaration uses `normalized`, `method`, or `dialects`, the platform does not create one for you either. In all these cases `connect()` throws an `AiaoRxError` that names the foreign key and the columns. For duplicates, fix the values in a migration, before `ensureSchema` creates the new entity's table and before `addColumn` adds a relation column that points to it. If the index is not declared, declare a unique index on the referenced entity made up of exactly those columns.

  When you change or add columns in an existing unique index, change its name as well. If the entity that references it is still in use, keep declaring the old index too. If you keep the name, the index uses a column added in this upgrade, and a foreign key relies on the old index, it cannot be replaced and `connect()` fails. Version 0.0.31 does not touch the indexes of existing tables and opens such a database, so if your app has made this kind of change before, users who skip versions will get this error: change the name before you release. If the index only switches to columns that already exist and no new foreign key needs it, the platform neither changes the index in existing databases nor reports an error, so drop and recreate it in a migration yourself.

  Do not rename a referenced column out of the way and add a new one under the old name: the foreign key follows the old column, so rows written later cannot be referenced. Change the values in the original column instead.

  Migrations that you release after the index exists must not write duplicate values, not even temporarily. Migrations released before that are not a problem for users who upgrade one version at a time, because they have already run. For users who skip versions, the index is created early if `ensureSchema` or `addColumn` creates the new entity's table along the way, and the old migrations can then fail on it too.

  Versions up to 0.0.32 do not check for this index on the SQLite family: the database opens, but afterwards neither the new table nor the existing one can be written. If you have already released such a version, the platform adds the index after the upgrade, once the migrations have run. A migration that changes the referenced columns, or writes to either table, must first create the index under its declared name and columns with `CREATE UNIQUE INDEX IF NOT EXISTS`. If the database has an index with the same name but different columns, drop it with `DROP INDEX IF EXISTS` first. The platform cannot add an index that the entity does not declare, or one whose name belongs to an old index that another foreign key relies on. The database then opens without an error, so declare the index or change its name as described above, and do not drop an index that a foreign key relies on. A database whose existing rows contain duplicates cannot get the index either and stays unwritable: in a migration, check the new entity's table first, remove it with `DROP TABLE` if it exists and is empty, then fix the duplicate values. The table and the index are created once the migrations have run. Do not drop the table if it has rows: that is a newly installed device, which does not have this problem.

The reverse also matters. When you remove a field from an entity, the old column is still in the table. If it is nullable or has a default, the application reads and writes as before. The exception is an application that exchanges commits with `exportCommits()` / `importCommits()`: it has to [keep the field declared](../plugins/rx-plugin-working-tree/README.md#removing-a-field-when-you-exchange-commits). If it is required without a default, every later insert would fail, so `connect()` reports it with `AiaoRxColumnDriftError`, and you [drop it in a migration](#renaming-or-dropping-a-column-in-a-migration).

## Adding a column in a migration

A column that cannot be added automatically has to be added in a migration and then backfilled. In the example, `level` is required and has no default:

```typescript
{
  name: '0003-add-note-level',
  async up(executor) {
    if (!(await executor.addColumn(Note, { name: 'level', type: PropertyType.string }))) return;
    await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
  },
  async down() {}
}
```

A column added this way allows NULL in existing databases but is required in new ones. If the field is left out, saving fails in a new database but stores NULL in an existing one, so check required fields in the application before saving.

`addColumn` leaves existing rows empty; the migration has to backfill them. This also holds for a field with a constant default, and the value to backfill is that default: when an old record from before the field existed is replayed (switching branches, pulling, restoring a deleted row), the platform fills in the default, the same as on a newly installed device. Rows you leave empty get the default after you switch away and back; values you backfilled are still there.

Unique fields and fields used in a unique index are the exception: the default is not put on the column, because several old records would all get it and collide. A nullable one stays empty on replay.

This applies only to columns added with `addColumn`. In a newly installed database, the column has the default from the start, so pulling two old records from before the field existed still makes them collide; if the field is required, this happens on upgraded devices too. So make a unique field nullable, and do not give it a constant default.

### Foreign key columns

Add the foreign key column of a relation with `addColumn` too. For `type`, pass the type of the primary key it references:

```typescript
await executor.addColumn(Note, { name: 'folderId', type: PropertyType.uuid });
```

The foreign key constraint, its cascades, and the unique index of a one-to-one relation follow the relation as the entity declares it now, the same as in a new database. You do not have to create the referenced table first: it is there by the time all migrations have run. If a migration needs to write to it, call `executor.ensureSchema([Folder])` first.

PGlite creates the foreign key constraint only after all migrations have run. Until then, deleting a referenced row does not cascade, so clear or delete the rows that reference it yourself first.

**When all migrations have run, every value in this column must exist on the other side.** If one does not, `connect()` fails with an error that names the entity, the column, and the number of rows, and the database stays as it was before the upgrade. If a plain field later became a relation, think of users who skip versions: the values that the old migration filled in are checked too. In a later migration, create the referenced rows, or set the values that have no match to NULL.

**If you rename a foreign key column**, change the old migration that adds it to use the new column name, and let the migration that renames it check that the old column is still there. Otherwise, databases of users who skip versions do not get this foreign key constraint.

For a column that belongs to a composite foreign key, `addColumn` adds only the column. Existing databases do not get the foreign key constraint and accept references to rows that do not exist, so check them in the application.

### Writing `ALTER TABLE` by hand

To add a column, prefer `addColumn`: it takes care of everything below. The statements in `AiaoRxColumnDriftError` do not depend on the device that reported the error, so you can copy them into a migration that runs on every device. Whether you copy them or write your own, keep these points in mind:

- **Check whether the table and the column are there first**, as the examples in [Renaming a column in place](#renaming-a-column-in-place) do. Some users skipped the version that introduced this entity, so their database has no table yet, and some databases were created on a version that already has the column. Without the check, those databases fail to open, and testing with your own old database does not show it.
- **If the foreign key references another entity**, call `executor.ensureSchema([Folder])` first, whether or not that entity is new in this version. Some users skipped the version that added it, so their database has no table for it yet. If the table is already there, the call does nothing. In the error, such a column carries `requiresTable`.
- **After changing the table, call `executor.ensureSchema([Note])` before you write to it.** A backfill goes into the change log only after the triggers have been rebuilt for the new structure.
- **On PGlite, run `SET CONSTRAINTS ALL IMMEDIATE` before you change a table, and `SET CONSTRAINTS ALL DEFERRED` afterwards to restore it.** Without it, the table cannot be changed if an earlier migration wrote a foreign key. The statements in the error already include both.
- **On PGlite, a column whose default is the current time takes two statements**: add the column without a default, then set the default. A single `ADD COLUMN … DEFAULT now()` fills every existing row with the time of the upgrade. The SQLite family needs only the first statement, because it does not accept this default when adding a column. The platform fills it in when you save an entity; rows inserted with raw SQL have to set the column themselves.
- **Do not add unique fields by hand.** The error gives no statements for them either. If the table is renamed later, databases of users who skip versions end up without the unique index, and no error is reported. The same goes for adding back a column that was dropped.

On PGlite, to add a column whose default is the current time:

```typescript
await executor.query('SET CONSTRAINTS ALL IMMEDIATE');
await executor.query(`ALTER TABLE ${table} ADD COLUMN "seenAt" timestamptz`);
await executor.query(`ALTER TABLE ${table} ALTER COLUMN "seenAt" SET DEFAULT CURRENT_TIMESTAMP`);
await executor.query('SET CONSTRAINTS ALL DEFERRED');
await executor.ensureSchema([Note]);
```

### What the rebuild does not cover

After the migrations finish, the connection rebuilds the change triggers for the new structure. From then on, changes to the new column go into the change log, so they sync and can be undone. Versions 0.0.31 and earlier do not rebuild them: changes to the new column are written to the table but not to the change log, and no error is reported. A database whose column was added by hand under one of those versions is rebuilt the first time it is opened after the upgrade.

The rebuild does not cover three cases:

- **Values backfilled right after a hand-written `ALTER TABLE` do not go into the change log.** The remote and other devices never receive them. An application that stays on one device but uses branches loses them too: for rows created after a branch was made, the backfilled value is empty after you switch away and back. `addColumn` does not have this problem, because it rebuilds the triggers as soon as it has added the column. After a hand-written `ALTER TABLE`, call `executor.ensureSchema([Note])` before you backfill.
- **Missed changes are not added later.** Set the column to a different value and save, then set it back and save. The next push includes it. Saving the same value again does not count as a change.
- **Do not open the same database with an old version again.** If the new column is nullable or has a default, the old version can still read and write, and the values in the new column stay. If the column is required without a default in the table, as in a database created by the new version, the old version cannot even insert rows. When the old version opens the database, switches branches, or pulls a change (or, on the SQLite family, writes in bulk), it rewrites the triggers for the old structure. After that, changes to the new column do not go into the change log, and switching back and forth between branches loses the new column's values. Once the old version is closed, the new version rebuilds the triggers the next time it opens the database. There is one exception: an old tab stays open and rewrites the triggers after the new version has opened. Reopening the new version then does not rebuild them; they are restored when the new version itself switches branches or pulls a change (on the SQLite family, a bulk write also works). So make old tabs exit first when you release; see the old bundle gate in [Release order](#release-order).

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

This switches between branches, so run it before the application shows any data. If it is interrupted, run it again the next time the database is opened. If a [writable checkout](../plugins/rx-plugin-working-tree/README.md) holds a branch, `switchBranch()` throws `WorktreeBranchHeldError`. For a nullable field, backfill inside that checkout. For a required field, close the checkout with `checkouts.remove(id)` first (uncommitted changes stay on the branch), backfill, then open it again. An application without the history plugin has no branches and no `versionManager`; it only needs the inner part of the loop.

If the migration already filled in the same value, saving that value again does not count as a change and does not go into the change log. Set a different value and save, then set it back and save, again once on every branch.

## Renaming or dropping a column in a migration

**Renaming a column in place only suits a database that has no branches and does not sync.** Changes already in the change log still use the old column name:

- With branches, rows created after a branch was made get no value for the new column when you switch away and back. If the column is required, you cannot switch back; if it is nullable, the value becomes empty.
- With sync, changes that have not been pushed yet are still pushed under the old column name.

In both cases, do not rename the column. Take three steps instead:

1. Add a nullable new field to the entity and keep the old one; the column is added when connecting. If the old field is required, set both fields when you create a row.
2. [Backfill the new column after connecting](#backfilling-a-new-column-after-connecting), once on every branch.
3. The old column can stay for good. Before you drop it, make sure no user will upgrade directly from a version older than step 1: the column would be added and the old one dropped in a single connection, and the old values would be gone before they could be copied. Drop the old column on the remote later still, because old changes that have not been pushed yet carry it.

### Dropping a column

After you remove a field from the entity, drop the old column with `dropColumn`. It works the same on the SQLite family and PGlite:

```typescript
{
  name: '0003-drop-note-title',
  async up(executor) {
    await executor.dropColumn(Note, 'title');
  },
  async down() {}
}
```

- The second argument is the column name in the database: the `columnName` if the field sets one, or the foreign key column of a relation. If the column is not there, or the table has not been created yet, nothing happens and the call returns `false`. The same goes for a user who skips versions and gets the table only in this upgrade, when a later version declares a field with the same name again: that column belongs to the new field and is not dropped.
- **If the application exchanges commits with `exportCommits()` / `importCommits()`, do not drop the column**, and keep the field declared in the entity. Otherwise brand-new devices can never import the history, see [Removing a field when you exchange commits](../plugins/rx-plugin-working-tree/README.md#removing-a-field-when-you-exchange-commits).
- **Do not write `DROP COLUMN` by hand, and do not copy a `DROP INDEX` from one database into a migration.** The indexes and triggers that use the column can differ from device to device. `dropColumn` looks them up on each device, removes the indexes that use the column and the platform's own triggers together with it, and rebuilds the change triggers for the new structure, so later writes go into the change log as usual.
- If the entity still declares one of the removed indexes under the same name, it is created again from the current declaration after all migrations have run, so uniqueness is not lost. For example, the unique index `pair` used to cover `title` and `legacy` and now covers only `title`. If the remaining columns already hold duplicate values, the index cannot be created: `connect()` fails with an error that names the entity, the index, and the number of duplicate groups, the whole upgrade is rolled back, and the old column is still there. Fix the duplicates in the same migration, then drop the column.
- Among the indexes that use the column, those declared with `where`, `expression`, `method`, or `dialects` are not created again for you. If the entity still declares such an index, create it yourself in the same migration after dropping the column. Otherwise `connect()` throws `AiaoRxConstraintDriftError` and the whole upgrade is rolled back.
- **Drop your own triggers first, and create them again after dropping the column**; on the SQLite family, views too. See [Triggers of your own](#triggers-of-your-own) below.
- **On PGlite, a composite foreign key (`foreignKeys`) of this table that uses the column is dropped together with it.** If the entity still declares the foreign key, the platform does not create it again for you: in the same migration, when `dropColumn` returns `true`, create a unique index on the referenced columns right away and then add the foreign key with `ALTER TABLE … ADD CONSTRAINT`. Do not add it when the call returns `false`: the table does not exist yet, or this upgrade has just created it with the foreign key, and adding it again fails. If the foreign key is still missing at the end, `connect()` fails with an error that shows the statement to write, and the whole upgrade is rolled back.
- **If the column cannot be dropped, `connect()` fails and the whole upgrade is rolled back.** The error names what is using the column when it is a foreign key of another table, or a trigger or view of your own that was not dropped first. A column that a generated column uses cannot be dropped either. The SQLite family also cannot drop a column that a composite foreign key uses, or one that was created together with a value check (boolean, enum, JSON, and array fields). See [When a table's columns do not match its entity](#when-a-tables-columns-do-not-match-its-entity) for what to do.
- The table is looked up by the name the entity has now. If a later migration renames the table to that name, the old table cannot be found here when a user upgrades directly from an older version: `connect()` fails with an error that names this migration, and the whole upgrade is rolled back. Aiao does not drop the column afterwards for you, because the statements in this migration that copy the old values were skipped as well, and the values would be lost. To fix it, rename the old table to its current name at the start of this older migration, as described under [Backfilling while adding the column](#backfilling-while-adding-the-column).
- If you retire the entity later, keep the entity class that the migration uses.

### Triggers of your own

If a trigger you wrote is on this table, or its statements mention this table or this column, `dropColumn` does not drop the column and fails with an error that names the trigger, whether or not it uses the column. On the SQLite family the same goes for views that mention them. In the same migration, drop them first, and create them again for the new structure after dropping the column:

```typescript
{
  name: '0004-drop-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (rows.length === 0) return; // the table does not exist yet
    await executor.query('DROP TRIGGER IF EXISTS "note_audit"');
    await executor.dropColumn(Note, 'title');
    await executor.query(`
      CREATE TRIGGER "note_audit" AFTER DELETE ON "app$note"
      BEGIN INSERT INTO "audit" ("note_id") VALUES (OLD."id"); END
    `);
  },
  async down() {}
}
```

On the SQLite family, dropping a view also removes the `INSTEAD OF` triggers on it, so create those again too.

On PGlite, dropping a trigger needs the table name: `DROP TRIGGER IF EXISTS "note_audit" ON "app"."note"`. For how to check that the table exists, see [Renaming a column in place](#renaming-a-column-in-place). If the trigger's function uses the column, change it in the same migration with `CREATE OR REPLACE FUNCTION`: `connect()` does not check a trigger that you create again, and with the old function every write that fires it fails.

Leave the platform's own triggers alone, including those of the search plugin.

Two cases cannot be seen, so check them yourself: functions that the trigger's function calls, and a trigger on another table that builds the table name, for example with `TG_TABLE_NAME`.

**Adding a column affects triggers too, and `connect()` reports no error.** A trigger that copies whole rows with `*`, for example `INSERT INTO archive SELECT * …`, no longer lines up once the table has one more column, and every write that fires it fails. List the columns by name to avoid this.

### Renaming a column in place

There is no method for a rename. Write it by hand, and drop the change triggers first. While migrations run, the triggers generated for the old structure are still on the table; the connection rebuilds them only after all migrations have finished. If you leave them in place on PGlite, any later write to that table during the same `connect()` fails after the rename, whether it is in the same migration or in a later one. On the SQLite family, later writes go into the change log under the old field name.

The SQLite family has three triggers per table, named `<physical table>_insert`, `<physical table>_update`, and `<physical table>_delete`:

```typescript
{
  name: '0003-rename-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (!rows.some(([name]) => name === 'title')) return; // no table yet, already renamed, or the table was renamed later
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "title" TO "heading"`);
  },
  async down() {}
}
```

PGlite has one per table, named `<table>_change_trigger`:

```typescript
{
  name: '0003-rename-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app"."note"
    const { rows } = await executor.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'app' AND table_name = 'note' AND column_name = 'title'`
    );
    if (rows.length === 0) return; // no table yet, already renamed, or the table was renamed later
    await executor.query('SET CONSTRAINTS ALL IMMEDIATE'); // needed if an earlier migration wrote to this table
    await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "title" TO "heading"`);
    await executor.query('SET CONSTRAINTS ALL DEFERRED'); // later migrations can again write a child row before its parent
  },
  async down() {}
}
```

**Before a rename, check for the new column too.** If `ensureSchema` created the table during this same upgrade, the new column is there from the start, the rename hits a duplicate name, and `connect()` fails. If both columns are there, copy the old values into the new column, then drop the old column with `dropColumn`.

**If the column has an index**, the old index of a unique field still carries the old field name, and an index with the new name is created after the migrations have run. Having both does no harm. If you later add a field or relation that takes the old name again, Aiao moves the old index or foreign key constraint out of the way when it adds the column, so the renamed field stays unique and keeps its foreign key. `connect()` reports an error in two cases:

- The name cannot be freed: it belongs to a unique index of another table, the index holding it is a unique index with a condition or built on an expression, or, on PGlite, a foreign key of another table relies on the old index. The error names the index.
- The columns that the old index covers are now covered only by a normalized unique index (`normalized`, which ignores case and treats empty values as equal), that index has not been created yet, and the existing rows hold values it counts as duplicates. The error names the entity, the index, and the number of duplicate groups. Fix the duplicates in a migration first, or give the new field a different name. PGlite has one more case: the columns are now covered only by the field's own `unique`, which ignores trailing spaces, and the existing rows hold values that differ only in trailing spaces.

If you want to remove the old index yourself, it is named `idx_<physical table>_<field>` on the SQLite family, for example `"idx_app$note_title"`, and `idx_<namespace>_<table>_<field>` on PGlite, for example `"app"."idx_app_note_title"`.

**A trigger is named after the table as it was called when the trigger was created.** If a migration renamed the table and the database has not been opened with 0.0.32 or later since, the triggers still carry the old table name. Run `DROP TRIGGER IF EXISTS` for both the old and the new name. If you only drop the new name and a later migration writes to the table, PGlite reports an error and the upgrade fails, and so does every retry. The SQLite family reports no error, but records those changes under the old entity and field names, and they cannot be pushed. `dropColumn` is not affected: it finds the triggers by what they do.

Once the triggers are dropped, writes to that table during the same migration run do not go into the change log. After changing the table, call `executor.ensureSchema([Note])`: it rebuilds the triggers for the new structure, and later writes are recorded as usual.

### Changing the type of a field

Treat it as adding a new field. Give the new type a new field name, make it nullable, keep the old field, and convert the values once on each branch [after connecting](#backfilling-a-new-column-after-connecting). Step 3 at the [start of this section](#renaming-or-dropping-a-column-in-a-migration) covers when the old column can be dropped. Do not reuse the old field name, and changing only `columnName` is not enough: the change log stores values of the old type under the field name, and writes them into the new column when you switch branches or restore a deleted row. PGlite then reports an error and cannot switch; the SQLite family reads back values of the old type.

### Making a required field nullable

If you make a field nullable (`nullable: true`) after releasing it as required, add a migration in the same release that relaxes the column in existing databases. The platform does not change the constraint on an existing column: in a database created while the field was required, the column never accepts an empty value. `connect()` reports nothing, and the problems appear later:

- On those devices, creating a row without the field, or clearing the field, makes `save()` fail with the database's not-null constraint error.
- If the application syncs, once another device leaves the field empty or clears it, every `pull()` and `sync()` on those devices fails. **Nothing from that pull is written, including other entities**, so the device can no longer pull anything. Calling `push()` on its own still sends the local changes.

If you have already released the nullable version and some devices are stuck, release another version with this migration. After the upgrade, those devices carry on pulling. Changes that have not been pushed are kept, and the migration itself is not recorded in the change log.

PGlite can relax it directly:

```typescript
{
  name: '0004-relax-note-level',
  async up(executor) {
    // Settle pending foreign key checks first: rows written by earlier migrations would block ALTER TABLE
    await executor.query('SET CONSTRAINTS ALL IMMEDIATE');
    await executor.query(`ALTER TABLE IF EXISTS ${executor.tableRef(Note)} ALTER COLUMN "level" DROP NOT NULL`);
    await executor.query('SET CONSTRAINTS ALL DEFERRED');
  },
  async down() {}
}
```

SQLite 3.53 and later (the versions bundled with `rx-adapter-wa-sqlite`, `rx-adapter-sqlite-wasm`, `rx-adapter-sqlite` and the Mini Program adapter are recent enough; on Electron, check with `SELECT sqlite_version()` first):

```typescript
{
  name: '0004-relax-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (rows.length === 0) return; // no table yet
    await executor.query(`ALTER TABLE ${table} ALTER COLUMN "level" DROP NOT NULL`);
  },
  async down() {}
}
```

Earlier SQLite versions do not have this statement (`rx-adapter-sqliteai` bundles 3.50.4, `rx-adapter-tauri` 3.48.0). Replace the column with a new one instead:

```typescript
{
  name: '0004-relax-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query(
      `SELECT type, dflt_value FROM pragma_table_info(?) WHERE name = 'level' AND "notnull" = 1`,
      [table.slice(1, -1)]
    );
    if (rows.length === 0) return; // no table yet, or the column is already nullable
    const [type, value] = rows[0];
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    const byDefault = value === null ? '' : ` DEFAULT ${value}`;
    await executor.query(`ALTER TABLE ${table} ADD COLUMN "level_next" ${type}${byDefault}`);
    await executor.query(`UPDATE ${table} SET "level_next" = "level"`);
    await executor.dropColumn(Note, 'level');
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "level_next" TO "level"`);
    await executor.ensureSchema([Note]);
  },
  async down() {}
}
```

When you replace the column, watch out for the following:

- **Boolean, enum, JSON and array columns** cannot be replaced. `DROP COLUMN` reports an error, the whole upgrade is rolled back and the old data is untouched. An application that syncs should call `push()` to send the local changes, then switch to a new `dbName` and pull again.
- **Foreign key columns of a relation**: end the `ADD COLUMN` statement with the relation's reference, `REFERENCES "app$todo"("id")`, including `onDelete` and `onUpdate` if you declared them. If you leave it out, no error is reported, but the foreign key constraint is gone.
- **Tables that were renamed at some point**: watch out for the old table name when you drop the triggers, see [Renaming a column in place](#renaming-a-column-in-place).
- **Tables with triggers or views of your own**: drop them at the start, and create them again only after `RENAME COLUMN`, see [Triggers of your own](#triggers-of-your-own).

In all three cases, the column on the remote has to accept empty values before you release the client. Devices still running the old version also get stuck once they pull an empty value, and recover when they upgrade to the version with the migration.

If the field also gets a constant default that the old column does not have, put the default on the column too. Otherwise, replaying records from before the field existed gives a different result than on a newly installed device. For the default `normal`, on PGlite also run `ALTER TABLE … ALTER COLUMN "level" SET DEFAULT 'normal'` after relaxing the column. SQLite cannot add a default to an existing column, so replace the column even on 3.53 and later, set `byDefault` to `" DEFAULT 'normal'"`, and change `"notnull" = 1` in the query to `dflt_value IS NULL`: a column added with `addColumn` is already nullable and does not have this default either.

If devices that have not been upgraded must not get stuck, leave the field as it is and add a new nullable field instead. This only works before the nullable version is released:

1. Keep the old field required and give it a constant default, so that the application no longer has to fill it in.
2. Make the new field nullable. The column is added when connecting. Copy the old values over once on each branch [after connecting](#backfilling-a-new-column-after-connecting). From then on, the application reads and writes only the new field.

Devices that have not been upgraded can pull rows in which the new field is empty or was cleared; there, the old field shows the default. Step 3 at the [start of this section](#renaming-or-dropping-a-column-in-a-migration) covers when the old column can be dropped.

### Full-text search fields

If the column you drop or rename belongs to a full-text search field, the index and the installation records of the search plugin need attention too. Before you change the table, delete them together with the triggers; the statements are in the [search plugin](../plugins/rx-plugin-search/README.md#schema-drift-handling) documentation. The index is rebuilt for the new fields when you connect. If you leave them in place:

- Dropping: `dropColumn` removes the search triggers that use the column, but the old index and the installation records stay.
- Renaming: on PGlite, every write to the table fails after the rename.
- If the entity still has `searchable` fields, both backends throw `SearchSchemaMismatchError` when you connect.

### Try it before a release

Upgrading one version at a time does not reveal the trigger problem: every time the database is opened, the triggers are rebuilt for the structure at that point. Users who skip versions run all migrations in one `connect()`, and only they hit it. Before a release, create a database with the oldest version still in use and open it directly with the new version. If you use branches, also switch away and back, and check that the values are still there.

## Naming and ordering advice

- Use zero-padded numeric prefixes (`0001-`, `0002-`) so lexicographic order equals execution order.
- Never rename a published `name` — a rename counts as a new migration and runs again.
- Change only this database in `up()`, and only through `executor`. After a failure everything rolls back and runs again, so keep out anything that cannot be rolled back, such as network requests.

## Notes

1. While migrations run, the database only has the tables and columns left by the old version. To write a new field, add its column first with `executor.addColumn()`. To write a new entity, create its table first with `executor.ensureSchema([X])`.
2. Migration records persist in the local database; uninstalling or wiping the database resets migration history.
3. For complex structural changes (field renames, table splits), the recommended approach is: add fields → backfill → retire old fields gradually, across several releases. The steps are in [Renaming or dropping a column in a migration](#renaming-or-dropping-a-column-in-a-migration).
4. Do not just make a required field nullable once it has been released. The column in existing databases still does not accept an empty value; relax it with a migration in the same release, see [Making a required field nullable](#making-a-required-field-nullable).

## See also

- [Switching adapters and migrating data](./adapters.md)
- [v0 → 1.0 upgrade](./v1.md)
