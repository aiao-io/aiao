# Upgrade the Supabase server to 0.1.0

Since 0.1.0 the server writes the sync log from the rows that are actually stored. What another device pulls is what the database holds: columns changed by a trigger, column defaults, and child records whose foreign key was set to null when their parent was deleted are all in the log.

A database that is already in use needs one upgrade. One command does all of it and leaves nothing to fix by hand: missing columns, tables that were never registered for sync, and log entries from before the upgrade that no longer match the business tables are all completed by the scripts.

> The server scripts ship with 0.1.0. The 0.1.0 client has no changes for them and syncs like 0.0.33. The matching client changes come in a later version. They are listed in the [last section](#a-later-client-planned), and all of that is planned.
>
> If you only go to 0.0.32 or 0.0.33 for now, you do not need this page. Follow the steps for that version in [v0 → 1.0 upgrade](/migration/v1.md#version-specific-breaking-changes).

## Who needs to upgrade

| Your database                                                                           | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runs the reference SQL (01, 02 and 04 in `docker/sql/`) and is in use                   | Upgrade once as described here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Newly installed                                                                         | Skip the commands on this page. Run the new `01-rx-system-tables.sql`, 02, 04 and `production/rx-change-grants.sql` in this order                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Only uses identity and grants (`production/rx-identity-grants-only.sql`)                | Nothing. Such a deployment has no sync log                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Shared by several apps                                                                  | Upgrade once. Put the [completion script](#generate-the-completion-script) of every app into the command. For an app you leave out, unregistered tables and missing columns are only reported as a notice, the upgrade does not stop for them. To add it later, put its script into the command and run it again. When apps declare the same column with different types, you get a notice and the upgrade goes on: a missing column is created as the script that runs first declares it, a text column becomes `jsonb` if any script declares JSON, and the default of the script that runs first is used |
| Does not use `@aiao/rx-adapter-supabase`, or all entities are stored on the device only | Nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Order

1. **We recommend upgrading the database first, then releasing the version of your app that uses the 0.1.0 client.** For databases on 0.0.30 to 0.0.33 the order does not matter: the 0.1.0 client keeps syncing with them like 0.0.33, without the improvements on this page. A database on 0.0.29 or earlier, where the tables are still named `rxdb_*`, must be upgraded first, because new clients cannot connect to it. See [the rename migration](/migration/persisted-identifiers.md#supabase-servers-upgrade-the-server-first).
2. After the upgrade, clients from 0.0.31 to 0.1.0 keep pushing and pulling. You do not need to change your code, and there is no rush to replace them. A few things look different, see [Current clients with the new scripts](#current-clients-with-the-new-scripts). Earlier clients have not been tested. Upgrade them to 0.0.31 or later first.
3. A later version (planned) will refuse to sync with a database that has not been upgraded. Changes that were not pushed stay on the device and are pushed once the database is upgraded. Upgrade the database of every app before you release that version.

## What changes

- **The log follows the stored rows.** If no row changed, there is no log entry. Columns that signed-in users may not read do not go into the log and are only kept in the [remote change history](../adapters/supabase.md#remote-change-history). The exception is a table where they may not read any column: such a table is only delivered through the log.
- **Several edits to one record in one push become one log entry and one history entry.** The time each column was last edited is stored in `columnTimes` of the log.
- **Log entries are put in order.** For inserts and updates the parent comes before the child, for deletes the child comes before the parent, and the record that gives up a unique value or a time slot (range exclusion) comes before the one that takes it. Devices pull page by page, and they can store what they have after any entry. The order follows the constraints in the database, see [The log follows the stored rows](../adapters/supabase.md#the-log-follows-the-stored-rows).
- **Writes that the database did not keep are reported as rejected.** When a trigger drops an insert, changes an update back, or blocks a delete, the push result has `reason` `denied`, and the device aligns as described in [Rejected pushes](../plugins/rx-plugin-sync/README.md#rejected-pushes).
- **Times in the log are written the way clients write them**: UTC, milliseconds, with `Z`. Logs from direct table writes used to be in the database format, and SQLite devices that pulled them could not find the records by time. `date` and `time` columns are an exception, see [The log follows the stored rows](../adapters/supabase.md#the-log-follows-the-stored-rows).
- **More checks run before a push.** A mismatch rejects the whole batch with `RX002`, and the error names the table and the column: the table is not registered for sync, a value is given for a column that the table does not have (null values do not count), a new id is an uppercase uuid, the entity of the source change is not the one registered for the table, or the type of the source change is not insert, update or delete.
- **For new records, columns that the entity does not declare get their database default.** They used to be empty. For a declared property without a value, devices send null, and it stays empty as before. If you want a default, declare it on the entity.
- **Repeated pushes are recognized by receipts.** Every accepted source change leaves one row in `rx_push_receipt`, kept separately for each account that pushes.

## Before the upgrade

1. **Take a backup, restore it to a copy, and run the upgrade there first.** Note how long it takes, and deal with the cases where it [stops](#when-the-upgrade-stops) in advance.
2. **Use a direct or session-mode connection string**, not the transaction-mode pooler (port 6543 on Supabase). The command contains a session-level `SET`.
3. **Connect as the account that owns the tables.** On hosted Supabase that is `postgres`. Any other account fails with `must be owner of …` and the whole batch rolls back.
4. **Pick a quiet time, stop background jobs, and ask users to stop editing.** Changes that were not pushed stay on the devices and are pushed after the upgrade.
5. **Check your override script.** If you have replaced functions such as `rx_caller_buckets`, `rx_caller_grants`, `rx_caller_can_edit` or `rx_change_broadcast`, put all of them into the command: 02 and 04 reset them to the platform defaults. The script must not contain `BEGIN` or `COMMIT`. Otherwise the transaction is committed early and a later error can no longer undo it. `08-default-grants.sql` from `@aiao/rx-plugin-team` counts as an override too. Remove its own `BEGIN` and `COMMIT` lines before you put it in. Every later upgrade, and going back, runs this script again, so write it in a way that can be repeated: add columns with `ADD COLUMN IF NOT EXISTS`, and put `DROP POLICY IF EXISTS` before you create a policy. Put changes that are made only once, such as dropping a view first and creating it again at the end, into a separate script and add it to this one run only.
6. **Leave enough disk space.** The replaced log is kept in `rx_change_before_rebuild`, which is as large as the original log. Do not delete this table: the scripts use it to see that the log has already been rebuilt, and [going back](#go-back-to-the-previous-version) needs it too.

## Generate the completion script

The tables of an older database do not always match the entities of your app. Some were never registered for sync, some lack columns, some store JSON as text. `entityTablesSql()` in `@aiao/supabase-sql` reads your entity definitions and writes a SQL file that completes them.

```bash
pnpm add -D @aiao/supabase-sql
```

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { getEntityMetadata, SyncType } from '@aiao/rx';
import { entityTablesSql } from '@aiao/supabase-sql';
import { Project, Tag, Todo } from '../src/entities';

await mkdir('supabase/upgrade', { recursive: true });
await writeFile(
  'supabase/upgrade/entity-tables.sql',
  entityTablesSql({
    // All entities of the app, including those that do not sync
    entities: [Project, Tag, Todo].map(getEntityMetadata),
    // The same as in new AiaoRx()
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } },
    header: ['Generated by @aiao/supabase-sql, do not edit']
  })
);
```

Entity classes use decorators, so run this script with a tool that compiles them, such as `tsx`. Review and commit the generated SQL together with your migrations. It only handles entities that sync, does the following, and changes nothing when it runs again:

- Registers tables that were never registered.
- Adds missing columns. They are nullable and get the default that your app declares. Foreign key columns also get a foreign key that follows the declared relation.
- Fills the added columns with values that only exist in the old log. This does not fire triggers on the business tables, does not change update times, and does not write log entries.
- Sets the declared default on columns that your app requires, but that allow null in the table and have no default. Rows that are already empty are filled when the log is rebuilt.
- Changes columns that your app declares as JSON but the table stores as text to `jsonb`.

If your instance uses `syncOverrides`, pass it here too, with each entity class replaced by `getEntityMetadata(EntityClass)`. If you use a plugin that adds entities of its own (such as graph edge tables), call `rx.init()` first and pass `rx.config.entities.map(getEntityMetadata)`. The options and the checks at generation time are described in the [`@aiao/supabase-sql` README](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md#照实体定义补齐旧库) (in Chinese).

## The upgrade command

The scripts are in [`docker/sql/`](https://github.com/aiao-io/aiao/tree/main/docker/sql) of the repository. Take the files from the tag of the release you upgrade to, and run this in the repository root:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f path/to/entity-tables.sql \
  -f docker/sql/production/rx-change-log-rebuild.sql \
  -f docker/sql/production/rx-change-grants.sql
```

| Step | File                                    | What it does                                                                                                                                               |
| ---- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `production/rx-sync-access-upgrade.sql` | Locks all tables it needs at once, then adds the new system tables and columns                                                                             |
| 2    | `02-rx-sync-functions.sql`              | The sync trigger and the functions that write and pull the log                                                                                             |
| 3    | `04-rx-utils-functions.sql`             | Pushes, receipts and the history API                                                                                                                       |
| 4    | `your-overrides.sql`                    | The functions you have replaced. Remove the line if you have none                                                                                          |
| 5    | `entity-tables.sql`                     | The completion script from the previous section. One line for each app that shares the database                                                            |
| 6    | `production/rx-change-log-rebuild.sql`  | Rebuilds the log from before the upgrade once, from the business tables                                                                                    |
| 7    | `production/rx-change-grants.sql`       | Production permissions. A script of yours that restricts the log tables further goes after it, because it grants signed-in users read access to them again |

- **One transaction.** If any step fails, everything rolls back and the database is as it was before.
- **Keep the order.** 02 and 04 belong together. If you rerun only an old copy of one of them, pushes stop with `RX006`, the error names the outdated file, and nothing is written. Writes made directly to the tables are still logged. Run the whole command again to recover. If the old file was 02, the log is rebuilt once more.
- **It can be repeated.** Running it on an upgraded database changes nothing, except in the next two cases. It compares the whole log with the business tables, which takes a few seconds for every 100,000 log entries. Pushes and pulls wait during that time.
- **If you forgot the completion script, or another app joins later**, add the script to the command and run the whole command again. When it changes tables that have rows, the log is rebuilt once more. Without a completion script, the rebuild prints `rx: tables and columns were taken as they are, this command had no script of entityTablesSql()`.
- **If you changed the tables yourself after the upgrade**, run the whole command again as well: when you registered a table, added or renamed a column, or changed data with triggers disabled. Registering a table does not send devices the rows it already had, the second run does. A column you added is empty, while the values devices wrote earlier are still in the old log: the script lists them and asks [whether to fill them in](#columns-that-were-added-later). All of these rebuild the log once more.
- **When the log is rebuilt once more**, every device downloads the tables without buckets again. For tables with buckets, two kinds of rows are sent again: rows that an earlier upgrade added to the log, and rows that were in the table before it was registered and have not been changed since. You are also asked again about [tables that limit who can read them](#tables-that-limit-who-can-read-them), even if you confirmed them before, so add the confirmation.
- **If every deployment runs this command**, your backend should write the columns that your app requires in the same `INSERT` that creates the record. If it inserts them empty and fills them in afterwards, a device may pull just the first of the two entries and cannot store it. The script detects this and rebuilds the log, and does so again on the next deployment. If every deployment also runs a seed script, take a new table that syncs by authorized buckets: when the seed script saves the rows that were there before registration once more, even without changing them, the log is rebuilt once for each such table.
- **Keep `SET statement_timeout = 0`.** Rebuilding the log is a single statement, `postgres` on hosted Supabase has a limit of two minutes by default, and a setting inside the script would come too late.
- **Do not rerun the whole `01-rx-system-tables.sql`.** It ends with `GRANT ALL ON ALL TABLES IN SCHEMA public` for development and test databases, which also loosens the permissions of your business tables.
- **If you forget the rebuild script**, the permission script prints the warning `rx: the change log written before this upgrade has not been rebuilt yet`. Pushes and pulls keep working, but run the whole command again right away. Until then the server does not recognize a change that was pushed before the upgrade and is pushed again because the reply was lost, and that change overwrites later edits by others.
- If you can only use the Supabase SQL Editor, put `BEGIN;`, `SET statement_timeout = 0;`, the full contents of the files above in this order, and `COMMIT;` into **one execution**. Do not commit them separately. When the upgrade stops and you need a `SET rx.change_log_…;` line, put it after `BEGIN;` in the same execution. Running it on its own has no effect. Use psql for databases with a large log.

### Upgrade from 0.0.29 and earlier

If the tables are still named `rxdb_*`, put the rename script in front. The rest stays the same:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f docker/sql/production/rx-rename-upgrade.sql \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f path/to/entity-tables.sql \
  -f docker/sql/production/rx-change-log-rebuild.sql \
  -f docker/sql/production/rx-change-grants.sql
```

Change the old `rxdb_*` names in your override script to `rx_*` first. Before it commits, the rename script checks `rx_caller_buckets`, `rx_caller_grants` and `rx_caller_can_edit`: if one of them differs from its definition before the upgrade, the whole batch is rolled back and the error prints the old definition. See [Overridden extension points](/migration/persisted-identifiers.md#overridden-extension-points) for what to do. What else the rename touches is described in [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md).

### Read the output

The screen shows dozens of lines such as `NOTICE: … already exists, skipping` and `… does not exist, skipping`. Ignore them. Only the lines that start with `rx:` matter (`rx-rename-upgrade:` for the rename script):

```text
NOTICE:  rx: added public.todos.note as varchar, 2 of 3 rows filled from the change log
NOTICE:  rx: changed public.todos.extra from text to jsonb
NOTICE:  rx: public.todos.done now has the default 'false'::boolean
NOTICE:  rx: public.todos."projectId" now references public.projects (id) ON DELETE SET NULL
NOTICE:  rx: registered public.tags as Tag
NOTICE:  rx: filled done of public.todos with the declared default, 3 rows
```

Then check two things:

```sql
-- changeWriter and pushLog are both 1: 02 and 04 are both the new version
SELECT public.rx_server_protocol();
-- This table exists: the log has been rebuilt
SELECT to_regclass('public.rx_change_before_rebuild');
```

If a client still reports `Could not find the function …` after the upgrade, run `NOTIFY pgrst, 'reload schema';` once so that PostgREST reads the functions again.

### When the upgrade stops

When something needs a decision, the script lists everything at once and fails. psql exits with code 3, and nothing in the database has changed. Deal with the lines, then run the whole command again.

| Line in the error                                                                                                                                | Reason                                                                                                             | What to do                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public.invoices (Invoice): no such table`                                                                                                       | Your app syncs this table, the server does not have it                                                             | Create the table and decide who can read and write it. The script does not do that for you                                                        |
| `public.todos: authenticated has privileges on single columns only, add these columns and grant them first: note varchar`                        | Signed-in users have column-level privileges on this table, and the script cannot know if they should get new ones | Add the columns with the listed types (`ADD COLUMN IF NOT EXISTS`) and grant them in your override script                                         |
| `public.todos.kind: required by the application, 2 of 3 rows have no value, for example id …`                                                    | Your app requires this column and declares no default, but some rows are empty. Devices cannot store such rows     | Declare a default on the entity and generate the completion script again, or fill the column yourself, or delete the rows if you do not need them |
| `public.notes: its read policies do not open every row to every signed-in user, the change log does`                                             | The log of an unbucketed table can be read by every signed-in user, but this table limits who can read it          | See [below](#tables-that-limit-who-can-read-them)                                                                                                 |
| `public.todos.color: the table is empty or at the default in 2 rows where devices last wrote something else, for example id …`                   | Devices pushed this column before the table had it. It was added later                                             | See [below](#columns-that-were-added-later)                                                                                                       |
| `public.todos.code: cannot be filled from the change log, duplicate key value violates unique constraint …`                                      | You named this column, but a constraint on the table does not accept the values                                    | Correct the rows they collide with, or do not name this column                                                                                    |
| `public.notes.size: named in rx.change_log_fill, but the change log values of 1 rows do not fit the column, for example id …`                    | For some rows of the column you named, the value in the log does not fit, for example text for an integer column   | Keep the name and add the confirmation below. Values that fit are filled in, the other rows stay empty                                            |
| `public.todos.kind: cannot be filled with the declared default, new row for relation … violates check constraint …`                              | Empty rows would get the declared default, but a constraint on the table does not accept it                        | Change the default on the entity and generate the completion script again, or fill the column yourself                                            |
| `public.todos.colour: named in rx.change_log_fill, but there is nothing to fill`                                                                 | The name of the column is wrong, or it has nothing to fill                                                         | Correct the name, or leave it out                                                                                                                 |
| `public.old_notes: registered as public."Note" like public.notes, only the rows of public.notes go into the rebuilt change log`                  | Two tables are registered as the same entity                                                                       | Check the registration. If the second table is the right one, confirm                                                                             |
| `public."Draft": the change log has this entity, no table is registered for it`                                                                  | Without the completion script: the log has an entity whose table is not registered                                 | Use the completion script. If your app no longer needs the entity, confirm                                                                        |
| `public.todos.size: the change log has values for it, the table has no such column`, `public.todos.meta: devices write JSON, the column is text` | Without the completion script: a column is missing, or JSON is stored as text                                      | Use the completion script. If your app no longer needs the column, confirm                                                                        |

The first three come from the completion script, which checks a few more things, see its [README](https://github.com/aiao-io/aiao/blob/main/packages/supabase-sql/README.md#什么情况会停下来) (in Chinese). The others come from the rebuild script. When you have read every line and the database is right as it is, add this in front of the first `-f` and run the whole command again:

```bash
  -c "SET rx.change_log_confirmed = 'on'" \
```

Three kinds of lines cannot be confirmed and have to be corrected first: required columns that are empty (both scripts report them), values that a constraint on the table does not accept, and named columns that have nothing to fill.

#### Tables that limit who can read them

The log of a table without [authorized buckets](../adapters/supabase.md#syncing-by-authorized-buckets) can be read by every signed-in user, and the rebuild writes every row of this table into it. Before you confirm, check that the log table has the same restriction:

```sql
SELECT polname, pg_get_expr(polqual, polrelid)
FROM pg_policy
WHERE polrelid = 'public.rx_change'::regclass AND polcmd IN ('r', '*') AND NOT polpermissive;
```

- Confirm only if an `AS RESTRICTIVE` read policy covers this table. The line in the error also names these policies: `except for what these policies on rx_change hold back: …`.
- If there is none, do not confirm. [Declare a bucket](../adapters/supabase.md#declare-the-bucket-on-the-business-table) for the table, or add the same restriction to the log table first. If you declare a bucket, put the bucket column, the policy and the registration into the override script of this command, as part of the upgrade. Do not declare it on the old database beforehand: registering the table with the old version deletes its earlier log, and values that exist only there can no longer be filled in.
- If every signed-in user may read the table anyway and the policy is just not written as `true`, you can confirm.

#### Columns that were added later

Devices pushed a new property while the table did not have the column yet, so the value only exists in the log and on the devices. The column was added later and is empty or at its default. You decide which one to keep:

- To keep the values the devices wrote, name the columns in front of the first `-f`, copied from the error. The script only fills the rows it listed. It does not fire triggers on the business tables and does not change update times:

  ```bash
    -c "SET rx.change_log_fill = 'public.todos.color, public.todos.size'" \
  ```

- If the database is right, confirm as shown above. You can use both lines together: the named columns get the values from the devices, everything else stays as it is in the database. Later runs do not ask about these columns again.

Columns whose default is different every time (`gen_random_uuid()`, sequences, identity columns) are not listed and stay as they are in the database. The script cannot tell whether such a value is the default or was written by someone.

The filled values are what the devices pushed at that time. They did not go through your policies or triggers. Check columns that control access (roles, ownership, visibility) before you name them.

## How long it takes

- From start to commit, reads and writes on the tables in `public` wait. On Supabase, sign-in, token refresh and file uploads wait too. A small database takes a second or two, and every 10,000 old log entries take about three to four seconds. Machine speed and table width can change this several times over, so go by what you measured on the copy.
- A push that is running at that moment is pushed again by the client. A pull may fail once (`42P13`), and requests that wait too long time out by their own limit (eight seconds by default on Supabase). The next sync catches up, and nothing is lost.
- If someone keeps using the tables (an open transaction, a long query, a running backup), the upgrade stops after a full minute: `rx: other sessions kept using the tables for a whole minute, nothing was changed`. End that session and run the command again.
- When you upgrade from 0.0.29 and earlier or go back to the previous version, the first script does not lock the tables up front. If it meets a running push it may fail with `deadlock detected` or `lock timeout`. Nothing has changed in this case either. Run it again.

## What each device sees

- Users do not sign in again and do not clear local data. The remote identity stays the same, so devices do not stop and wait for the app to confirm.
- Tables without buckets are downloaded in full once, on the first pull after the upgrade, and the undo history is cleared once. Changes that were not pushed are kept and compared by edit time.
- Tables that sync by authorized buckets are not downloaded again. Devices only get two kinds of rows: rows that did not match the database, and rows that were in the table before it was registered and never had a log entry. If a column was added to such a table earlier, the rows that existed at that time count as not matching, because the added values were never logged.
- Pull before you push after the upgrade. `sync()` does this anyway. An app that only calls `push()` should pull once first.

## Current clients with the new scripts

Clients from 0.0.31 to 0.1.0 need no code changes. These things are different:

| Case                                                            | After the upgrade                                                                                                                                                          |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The database changed a value that a device pushed               | The changed value comes back to the device that pushed it, on its next pull. Differences only in creation and update times do not count                                    |
| A trigger dropped an insert or changed an update back           | It is reported as rejected with `reason` `denied`. The local record is replaced by the one in the database, or deleted if there is none. It used to be reported as applied |
| A table is not registered, or the server does not have a column | The whole batch is rejected (`RX002`): this table and the tables that reference it are not pushed. The changes stay on the device and are pushed once this is fixed        |
| A new record has an uppercase uuid                              | The whole batch is rejected as well. Delete the record on the device and create it again. Updates and deletes of existing records are not affected                         |
| The database has a column that the entity does not declare      | The database fills in its default for new records. The column used to be empty                                                                                             |
| A record was edited several times while offline                 | The history has one entry, with the state before and after. It used to have one entry per edit                                                                             |
| Sync by filter: a deleted record had stopped matching earlier   | Devices receive the deletion, without content. They used to miss it, kept the record, and could then fail to pull from that point on                                       |
| `sync()` in 0.0.31 meets a rejected batch                       | It does not throw. The reason is in `pushResult.failures` of the return value, or in `failures` when you call `push()` on its own                                          |

An app with its own `conflictResolver` meets one more kind of [conflict](../collaboration/sync.md#conflict-resolution): the database changed a record that the device has just pushed, and the user edited it again in the meantime. Choosing the remote version drops that later edit. Compare by edit time instead.

## Known limitations

- **Devices that were offline before the upgrade.** If two records swapped a unique value in the meantime, or a child gave its unique value to its parent, such a device may fail to pull after it comes back, and its local data has to be cleared and downloaded again. Call `push()` on its own before you clear it: when the pull fails, `sync()` does not push, and changes that were not pushed would be lost. This is the same before the upgrade. Devices that are up to date and new devices are not affected.
- **Records created with an uppercase uuid.** If a device still has an update or delete for one of them that was not pushed at the time of the upgrade, it ends up with an extra old copy, and its local data has to be cleared and downloaded again. In tables that sync by authorized buckets, the device that created such a record also does not receive later edits and deletes by others. Clear its local data as well.
- **Devices that lost the reply to a push and were restarted afterwards.** Values that the database filled in, and later edits of the same column by others, only arrive when that column is changed again.
- **Devices that are on a branch other than main.** On the first sync after the upgrade, records changed on the branch first show the values from main. Switching branches once fixes it. The changes on the branch are not lost.
- **Devices that sync by filter and had not caught up at the time of the upgrade** do not learn that a record no longer matches the filter, and keep the old copy.
- **Sync by filter: a record was renamed or moved to another parent after it stopped matching.** Devices do not learn about it. If another record then takes its old name, or its old parent is deleted, those devices fail to pull. See [Cleaning up expired data](../collaboration/sync.md#cleaning-up-expired-data) for what to do. This is the same before the upgrade.
- **Tables that sync by authorized buckets: rows that existed before the table was registered and were later deleted with triggers disabled.** The database has no trace of them. Devices that have them keep them until their local data is cleared and downloaded again.
- **Data changed with the sync trigger disabled.** For tables without buckets, run the whole command again and the changes are added to the log. In tables that sync by authorized buckets the log has no content, so the script compares with the [remote change history](../adapters/supabase.md#remote-change-history). There are four cases it cannot detect: the history of that row has been cleaned up; the upgrade added the last log entry of that row, and the row has not been changed normally since; the remote was reset with `TRUNCATE rx_change` after the upgrade, and the row has not been changed normally since; the table was registered after the upgrade, and a row imported with the trigger disabled was changed normally before you ran this command. Do not disable the sync trigger when you import data. If you did, run the whole command right after the import.
- **Databases whose old log or history was cleaned up.** Devices may have written values while the server did not have the column yet, and the script may no longer find them. The added column is empty then, and the devices keep the values they wrote.
- **Columns of type `date` or `time`.** The log writes them as the database does (`2026-01-01`, `10:00:00`). If a `PropertyType.date` property is backed by a `date` column, other SQLite devices receive that format and an equality query with a full timestamp does not find the record. Change the column to `timestamptz`.
- **Partitioned tables in PostgreSQL** (`PARTITION BY`). If the partitions contain the same `id` more than once, the rebuild rolls back as a whole. Resolve the duplicates first.

## Go back to the previous version

If something goes wrong after the upgrade, you can go back to the previous version for a while. Take three scripts from the tag of the previous version, add the downgrade script of the new version, and run them in one transaction:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f path/to/previous/docker/sql/02-rx-sync-functions.sql \
  -f path/to/previous/docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f docker/sql/production/rx-change-log-downgrade.sql \
  -f path/to/previous/docker/sql/production/rx-change-grants.sql
```

- If you upgraded from 0.0.29 or earlier, take the scripts from any version between 0.0.30 and 0.0.33. The scripts of 0.0.29 do not work, because the tables have been renamed.
- No log entry is deleted, business data stays as it is, and devices continue from where they were.
- Do not leave out the downgrade script. The previous version does not recognize changes that were pushed before the upgrade, so without it a device that pushes such a change again writes it a second time. If you did leave it out, the next upgrade rebuilds the log on its own.
- One kind of push is not recognized after you go back: it was made after the upgrade, did not change anything, and its reply was lost. When the device pushes it again, it overwrites later edits by others.
- `rx_change_before_rebuild` is kept under a new name, with the time of the downgrade at the end. Do not delete this copy either: the next upgrade takes values from it.
- Pushes and the log behave as in the previous version again, so this is only meant for a short time. To upgrade again, run the [upgrade command](#the-upgrade-command). The log is rebuilt once more.
- Clients up to 0.1.0 keep syncing after you go back. Do not go back once you have released an app with a later client that checks the server version (planned). As planned, that client refuses to sync with the old scripts.

## A later client (planned)

The following is not part of 0.1.0. It comes in a later version, which has not been decided yet:

- When it connects, it reads `changeWriter` and `pushLog` from `rx_server_protocol()`. If one is missing, it refuses to sync and names the outdated script. Changes that were not pushed stay on the device.
- The device that pushed gets values changed by the database in the same sync.
- A device that was offline during the upgrade and whose old data cannot store the new log handles this on its own. Local data does not have to be cleared.
- When an insert reached the server but the reply was lost, and the user then deletes the record on the device, the delete is pushed, so the record also disappears from the server and from other devices.

## See also

- [Supabase adapter · Production deployment](../adapters/supabase.md#production-deployment)
- [Supabase push receipts migration](/migration/supabase-push-receipts.md)
- [Requirement US-250](https://github.com/aiao-io/aiao/blob/main/requirements/stories/adapter/US-250-server-written-change-log.md) (in Chinese)
