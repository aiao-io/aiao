# Sync strategies

Aiao supports flexible synchronization between local and remote data. Configure the `sync` option to get anything from fully offline to real-time sync.

```ts
import { AiaoRx, SyncType } from '@aiao/rx';

const rx = new AiaoRx({
  dbName: 'demo',
  entities: [...],
  sync: {
    type: SyncType.None,          // Strategy type
    local: { adapter: 'wa-sqlite' }, // Local storage (optional)
    // remote: { adapter: 'xxx' } // Remote storage (optional)
  }
});
```

## Strategy types

| Strategy     | Data flow | Use case                |
| :----------- | :-------- | :---------------------- |
| `None`       | One-way   | Offline apps            |
| `Full`       | Two-way   | Complete offline access |
| `Filter`     | Two-way   | Conditional filtering   |
| `QueryCache` | On demand | Caching huge datasets   |

:::tip Recommended setup
For apps that need offline access, use `SyncType.Full` for two-way data sync.
:::

## Full sync quick start

`SyncType.Full` is the most common strategy, for apps that need complete offline access.

### Basic setup

Push/pull sync is not in core; install two plugins:

```bash
pnpm add @aiao/rx-plugin-history @aiao/rx-plugin-sync
```

`@aiao/rx-plugin-sync` declares `inject: ['plugin:history']` — the history plugin is a hard prerequisite for it to become active: finishing a round trip must invalidate undo boundaries and settle pending-pull counts, and those states live on the history side. Without the history plugin the sync plugin does not install, so the `rx.syncManager` slot does not exist.

```ts
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';

const rx = new AiaoRx({
  dbName: 'my-app',
  entities: [Todo, User],
  sync: {
    type: SyncType.Full,
    local: { adapter: 'wa-sqlite' },
    remote: { adapter: 'supabase' }
  }
});

// Register adapters
rx.adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db, { vfs: 'IDBBatchAtomicVFS' }));
rx.adapter(
  'supabase',
  db =>
    new AiaoRxAdapterSupabase(db, {
      supabaseUrl: 'YOUR_SUPABASE_URL',
      supabaseKey: 'YOUR_SUPABASE_KEY'
    })
);

// Register plugins. Order does not matter: the host sorts them topologically by `inject`, so the history plugin always finishes first
rx.use(aiaoRxPluginHistory);
rx.use(aiaoRxPluginSync);

await rx.connect('wa-sqlite');
```

Pass the **plugin factory function itself** to `use()` — do not call it (`rx.use(aiaoRxPluginSync)`, not `rx.use(aiaoRxPluginSync())`).

### Running sync

Sync entry points live on `rx.syncManager`, assembled by the sync plugin within the connection epoch — **available only after `await connect()`**.

```ts
const sync = rx.syncManager;

// Two-way sync for a single repository
const result = await sync.syncRepository('public', 'Todo');
console.log(`Pulled: ${result.pullResult.pulled}, pushed: ${result.pushResult.pushed}`);

// Batch-sync all repositories
const bulkResult = await sync.bulkSync();
console.log(`Synced ${bulkResult.results.length} repositories`);

// Pull remote data only
await sync.syncRepository('public', 'Todo', { direction: 'pull' });

// Push local changes only
await sync.syncRepository('public', 'Todo', { direction: 'push' });
```

:::warning Migrating from `versionManager`
Sync methods used to live on `rx.versionManager`; they have all moved to `rx.syncManager`. `versionManager` still exists but only keeps history and branch APIs. See [History and sync split](../migration/history-sync-plugins.md) for a comparison table.
:::

### Push order

Foreign keys and unique values decide the push order; the order of `config.entities` does not matter. Deletes go child first, creates and updates go parent first, and a unique value is released before another row takes it. When the two disagree, foreign keys win. This also holds for tables that reference themselves (folders inside folders), for tables that reference each other, and when a push is split into several requests.

Entities synced by bucket (business tables with `rx_bucket`) and by filter (`SyncType.Filter`) use the same order.

- When a child row moves to another parent and the old parent is deleted, the old parent is deleted only after the child has moved, so a `CASCADE` foreign key does not take the moved row with it. With `SET_NULL` or `SET_DEFAULT` the delete does not wait. If the remote rejects the move, the old parent is kept too. Both count as rejected (the old parent has `reason` `dependency`, and `dependsOn` names the row that did not move), and both are restored locally.
- The remote gives the same answer for a row the caller cannot see, so the push cannot tell where a rejected row is now. It keeps every deleted parent the row has been under, including one it only passed through locally. Delete the parent again if it is not needed, but not while the child row has not gone back to it (see the limitations below).
- When rows hand over a unique value in an order that one push step cannot express, the push is split along the local change log. Each extra part adds one to three requests per repository involved. Changes in one local transaction are never split, but the whole transaction can be pushed apart from the changes around it. If the release, the reuse and the changes that link them are all in the same transaction and cannot be ordered, the remote reports a unique conflict (`code` `23505`), the push fails and the local changes are kept.
- When a push stops between requests, accepted changes stay marked as pushed and the next push sends only the rest.
- When a rejected row was edited again during the push, the rejection is reported and the local row is left alone. The next push sends the change again together with the later edits. If it is rejected again, the later edits to other fields are reverted too. New rows rejected because they reference that row wait for the next push with it. When the push is split into parts and a later part of the same row was accepted, the part rejected earlier is not sent again, and edits made after that are pushed as usual.
- If another client deleted the parent and you push without pulling first, the child row is rejected with `dependency` and goes back to what the remote has: a new row is removed locally, a moved row returns to its old parent. If you pull before you push, the row is not rejected: the parent stays, and the push creates it on the remote again, see [Conflict resolution](#conflict-resolution). Only the final parent counts: a new row that was under the missing parent for a while and then moved elsewhere is pushed as usual, unless the push has to be split into parts (see the limitations below).
- If you edited a row that someone else deleted and push without pulling first, the edit is rejected with `gone` and the row is removed locally too. If you pull first, the later action decides whether the row stays, see [Conflict resolution](#conflict-resolution).
- When a push is rejected and the local row is brought back in line with the remote, the whole row goes back to the remote values on `main`, whether you pushed from `main` or from a child branch. This also holds when a child branch edited, deleted or recreated the row.
- A child branch that contains the rejected change (it was forked after the change was made) goes back too, even if you are not on it, and so do the branches forked from it. What the child branch wrote itself stays, pushed or not, unless it was rejected this time: fields it edited, and rows it deleted or created again. The other fields go back to the remote values. If someone else has deleted the row on the remote, it is deleted on every branch, except on a child branch that created it again. Changes the parent branch made after the fork do not touch the rows of the child branch.
- When the rejected change created a row, the row is deleted on `main`. A child branch that never touched it loses it as well; what you wrote is then only in the change log, see [Rejected pushes](../plugins/rx-plugin-sync/README.md#rejected-pushes) for how to query it. A child branch that edited the row, or put rows under it, keeps the complete row. Merging that branch back into `main` brings the whole row along, together with the parents it needs, and the next push sends it again. If the row was rejected because someone else had deleted its parent (`reason` is `dependency`), the child branch loses the row too, unless the child branch had moved it somewhere else.
- If other rows reference the field that goes back (the foreign key references a column other than `id` and has `onUpdate: CASCADE` or `SET_NULL`), the foreign keys of those rows change with it, on child branches too. If the remote has already accepted a new foreign key for such a row, the row keeps what the remote has. These rows were not rejected themselves and are not in `lastRejections`.
- A branch held by a [writable checkout](../plugins/rx-plugin-working-tree/README.md#writable-checkouts) does not go back and still shows the rejected value. If you do not want that value, edit it again on that branch.
- When deleting a child row is rejected but deleting its parent is accepted, a `CASCADE` foreign key deletes the child on the remote too. The push still reports the child as rejected, does not restore it locally, and finishes with it: the pending count goes to zero.
- A change that has a receipt, accepted or rejected, can no longer be undone and is not counted as pending.
- A rejected change stays in the local change log but is not pushed again. The step that goes back to the remote values is logged as well, and so is each row whose foreign key changed with it, all with `remoteId` `0`. These entries are not pushed, do not count as pending, cannot be undone and do not appear in the operation history. After you switch to another branch and back, you still see what the remote has. Merging and previewing a merge do not treat this step as a change.

Known limitations:

- The order only covers repositories pushed together. If sync is off for the child table, or `includeRelated: false` pushes the parent table alone, the push does not see the child's move and a `CASCADE` foreign key deletes the child row with the old parent.
- Two new rows of one table that reference each other are both rejected with `dependency` and removed locally. Create and push them first, then add the references.
- Undoing a later edit on a child branch brings back the rejected value of the parent branch there. The pending count is zero and `main` is not affected. Edit that field once more on the child branch.
- `0.0.32` and earlier do not log the step that goes back, and upgrading does not add it afterwards. A row that was rejected in one of those versions shows the rejected state again after you switch to another branch and back. The pending count is zero, and pushing or pulling again does not restore the row. If you never used branches, you are not affected. To fix a row, change it once more and push. It does not matter whether that push is accepted or rejected again; from then on the row matches the remote, however often you switch. Fix edited and deleted rows before you switch away. Only when all of them are done, switch away to look for created rows:
  - An edited row has the rejected value again: edit every field that the rejected change edited; one of them is not enough. Set each field to a different value and save, set it to the value you want and save, then push. Saving the same value again does not count as a change.
  - A deleted row is gone again: before you switch away, change any field of the row to a different value, save and push. If the push is accepted, you can change the field back afterwards. If you already switched and the row is gone, create it again with its old id and push.
  - A created row is back: delete it again and push. Do not delete it in a table synced by bucket. The remote does not have the row and cannot tell which bucket it belongs to, so every later push of that table fails (see the limitation for tables synced by bucket below). Push your other changes and pull into a new database instead.
  - In three cases you cannot switch back once you switch away, and every attempt fails with a unique conflict or a foreign key error: you gave the same unique value to another row after the rejection; the parent the rejected row needs is gone; or a delete was rejected and you put rows under the restored row afterwards. If an edit or a delete was rejected, fix the row as described above before you switch away and this does not happen. If a new row was rejected, do not switch away; push your other changes and pull into a new database.
  - If you already cannot switch back, push your other changes first, then pull into a new database. Changes made on `main` can be pushed from another branch.
  - The [upgrade notes](../migration/v1.md#0033) show how to find these rows.
- Suppose a rejected new row is kept only on a child branch, and someone else has deleted its parent (before or after your push) or has used the same unique value. Once you have pulled that, you cannot switch to the child branch any more: every attempt fails with a foreign key error or a unique conflict. `main` still pushes and pulls as usual. To avoid this, move or rename the row on the child branch right after the rejection. If you are already stuck, create the parent again on `main` with its old id, or rename the row that holds the unique value, then merge the child branch back and push.
- Four kinds of rejected rows cannot go back. The push still finishes, and the row stays as it is, possibly with the rejected value, until someone else or you change it again. Each branch is judged on its own: if a row cannot go back on one branch, it still goes back on the others, and switching between them works. The four kinds are: its parent on the remote does not exist locally, which includes a parent someone else just created and you have not pulled; another local row holds the unique value it has on the remote (if someone else already changed that row and you just have not pulled it, both rows follow the remote instead, unless that row has unpushed changes or was changed on another branch); it would have to be removed locally while other rows are still under it (for example, you rename a folder you can no longer see); or its old code would have to be restored while other rows still reference the new code through a foreign key without `onUpdate: CASCADE` or `SET_NULL`. To avoid the first case, pull before you push (`sync()` does it in that order). If a row is already left behind, pulling and pushing again does not help: pull, edit the rejected field once more, and push, and the whole row goes back. When a rejected move did not go back, do not delete the old parent yet: on the remote the child is still under it, and a `CASCADE` foreign key deletes it too. The third kind also covers a new parent that took over the code another parent gave up, when both are rejected and rows with a `CASCADE` foreign key are under it: both parents stay as they are and no child is lost. To match the remote again, push your other changes and pull into a new database. If the fourth kind is left on a child branch, merging that branch back fails with a foreign key error: move the rows under it to another parent on the child branch first, then merge.
- Suppose a foreign key references a field such as a code instead of `id`. You change the code of a parent row and, before the push has finished, put a row under it (a new row or a row moved there). If the change of the code is rejected, the parent and that row both go back to the old code locally. The next push still sends the row with the rejected code, and it is rejected too: a new row disappears locally, and a moved row goes back to where it was. To avoid this, push the new code first and put rows under the parent only after it was accepted. If you already did, move the row to another parent and save, then move it back and save, before the next push.
- Suppose parents and children are in the same table and reference each other by code, and several rows take over each other's codes. If these changes are rejected together, every push may stop with `AiaoRxUniqueHandoverError`; the local changes are kept. Set the rows named in the error to temporary codes that are not used anywhere, save, and push. They go back to the remote values, and you can then set the codes you want.
- Suppose the parent branch created a row that is not pushed yet, a child branch already put rows under it (new rows or rows moved there), and creating the parent row is rejected. The parent row is deleted on `main`, it stays on the child branch together with the rows under it, and every pull of the child branch on other devices fails with a foreign key error. Once you merge the child branch back into `main` and the push is accepted, other devices can pull it again. To avoid this, move those rows to another parent, on the child branch, before you push. If the child branch only edited the new row and put nothing under it, other devices can pull the child branch but do not see the row there. They see it on `main` once you merge the child branch back and the push is accepted.
- Suppose a push was rejected, the local row went back to the remote values, and you fork a child branch before any other change on `main` is accepted. Other devices can switch to that child branch, but do not see there what they pushed on `main` themselves earlier, and pulling again does not bring it back. `main` is not affected.
- Suppose you put a row under a parent on a child branch, but on `main` you delete that parent and push first. The child branch can then be pushed, but every pull of it on other devices fails with a foreign key error. The same happens when the child branch and `main` each create a row with the same unique value; the error is then a unique conflict. On the child branch, move or delete that row (rename or delete it for a unique conflict) and push. Other devices can then pull. `0.0.31` does the same, except when the child branch was changed first and `main` was changed later but pushed first: then the change on the child branch was missed, so there was no error.
- Suppose you create a row on `main`, fork a child branch before you push, and then delete the row on `main` and push. The child branch still shows the row, but other devices do not see it on that branch. The push reports success and the pending count is zero. Do not delete a row on `main` while a child branch still needs it. `0.0.31` does the same.
- Suppose several fields are covered by one of the `checks` (for example, the start is not later than the end). The parent branch changed them, the change is rejected, and a child branch edited one of these fields. Pushing while you are on the child branch fails with a constraint error every time and the local changes are kept. Switch back to `main` and push to finish; after that, switching to the child branch fails with the same constraint error. To use what is on the child branch, set these fields on `main` to values that fit together with it and push, then merge the child branch.
- A unique index with `normalized` ignores case, but a rejected push only recognizes values that are exactly the same. If the remote name and the name of another local row differ only in case, every push fails with a unique conflict and the local changes are kept. Rename that row and push again.
- When renaming a row is rejected but its old name was already given to a new row, every push stops with `23505` and the local changes are kept. Rename the new row and push again. The same happens when rows that take over or swap names were also moved under a new parent that is rejected: give one of them a name that nothing uses.
- Suppose you create a row under a parent that someone else deleted, move it elsewhere, and the same push also hands over a unique value and has to be split into parts. The row is rejected with `dependency`, together with the new rows under it. The remote does not have them, they are removed locally, and `rejections` lists them. Create them again. If the row already existed on the remote and you deleted it and created it again with its old id, it stays, but the values written when it was created again go back to the remote ones.
- Suppose the foreign key is `SET_NULL` or `SET_DEFAULT`, and the unique index treats nulls as equal or its condition reads that column. If you move or rename a child and then delete its old parent while a row outside that parent has the same name, the push stops with `23505` every time and the local changes are kept: the remote deletes the parent first, clears the child's foreign key, and the child then has the same name as the other row. Push the child table alone with `pushRepository(namespace, entity, { includeRelated: false })`, then call `push()`. For a table that references itself, push that table alone. If the child is in another table and its new parent has not been pushed yet, pushing the child table alone reports a rejection and changes nothing locally: undo the delete, push, and delete the parent again.
- If someone else also moved a row and you have not pulled their move, and you move the row too and delete the parent it is under on the remote, the row is deleted as well. Pull before you delete the parent to avoid this.
- If a move reached the remote but its response was lost, undoing the move and then deleting the target parent deletes the row as well.
- If a create reached the remote but its response was lost, deleting the row locally before the next push sends nothing, and the remote row stays.
- If a create reached the remote but its response was lost, and you then rename the row, create a new row with the old name and move the first row under it, the push stops with `23505` and the local changes are kept. Pull once and push again.
- When two tables reference each other, or a parent and a child of one table are deleted together and both created again with their old ids, and the push holds more changes than one batch (`batchSize`, 1000 by default), a new row that takes over a unique value can land in an earlier batch than the row that releases it. The push stops with `23505` and nothing is lost. Raise `batchSize` for that push.
- When a child's change is rejected, its old parent is kept. If the old parent's name was already given to a new parent, the push stops with `23505` every time and the local changes are kept. Rename the new parent as the error suggests and push again.
- Suppose the remote rejects moving a child (no permission to edit it, for example), the parent it is under was deleted together with an outer parent in another transaction and created again with its old id, and the outer parent's name went to a new row. The outer parent is still deleted first, and a `CASCADE` foreign key deletes the child on the remote.
- Suppose a push is split into parts, an earlier change of a row is rejected and a later one accepted, the connection drops while the rejected row is read back, and the remote stops rejecting the row in the meantime. The next push sends the earlier change again, and the remote stays on the intermediate state. Edit the row again to fix it.
- With Supabase server scripts older than 0.1.0: for tables synced by bucket, the remote uses the existing row to tell which bucket a delete belongs to. If the row is already gone when the delete arrives, the remote refuses the whole request with `23502` (the error says `has no bucket`). Later changes of that table are not pushed either; the local changes are kept. [After the upgrade](../migration/supabase-server-change-log.md) push once more: the delete counts as pushed and writes no log entry. This happens when:
  - someone else already deleted the row;
  - your own delete succeeded on the remote but the response was lost, for example because the network dropped or the page was closed;
  - deleting a child row is not allowed but deleting its parent succeeded, and you switched branches or lost the network after the response arrived and before the push finished.
- When a push is stuck because the row to delete is already gone on the remote, and you cannot upgrade the server yet: if the push has just failed and since then you have not pulled, refreshed or reopened the app, and no other change was pushed, undo the delete and push again. If it was your own delete, the row then exists only locally: edit any field of it and push, and it is removed locally. Do not delete it again. In all other cases undo has no effect (it reports success but changes nothing). Ask someone who can write to the table to add the row back on the remote with its old id, then push again.
- For tables synced by bucket, suppose you edit or delete a row on a child branch, but on `main` you delete it and push first. Pushing the child branch then also fails with `23502`, and later changes of that table on the child branch are not pushed. `main` is not affected. Editing the row again, deleting it on the child branch and merging into `main` do not help. Switch to `main`, create the row again with its old id and push, then switch back to the child branch and push. After that you can delete the row on `main` again. `0.0.31` does the same, except when the child branch was changed first and `main` was changed later but pushed first: then the change on the child branch was missed, so there was no error.
- For tables synced by bucket, a row created on a child branch cannot be pushed. Every push fails with `23502`, and other changes of that table on the child branch are not pushed either. Merge the branch into `main` and push; after that the child branch can be pushed again. If you do not need the row, delete it on the child branch and push. Editing or deleting rows that `main` pushed and did not delete is not affected. `0.0.31` does the same.
- With Supabase server scripts older than 0.1.0: for tables synced by bucket, do not bring back a row you just deleted with `restoreEntity()` or its old id before you push. If a row that was never pushed is deleted and restored, or a pushed row is deleted, restored and deleted again, every push fails with `23502`. In the first case delete the row once more, in the second undo the last delete; then push. Or [upgrade the server](../migration/supabase-server-change-log.md) and push once more. Rows brought back with undo are not affected.
- On PostgreSQL 18 with a `RESTRICT` foreign key, deleting a parent that still has child rows (the child's delete was rejected, or someone just added one) fails the whole push, and every later push stops there. PostgreSQL 18 reports `23001`, and the reference SQL only treats `23503` as a per-row rejection. Version 17 and earlier are not affected.
- If you undo, in this tab, a change that another tab is pushing and has not received the result for, the remote accepts the change while this device reverts it. It is not pushed again, it does not count as pending, and a pull does not restore agreement. This does not happen within one tab, where the undo is blocked. How to fix it depends on what you undid:
  - An edited field: change the same field to another value and save, change it to the value you want and save, then push.
  - A created row: create the row again with its old id and push, and both sides have it. If you do not want it, delete it after that and push.
  - A deleted row: if you want it gone, delete it again on this device and push. If you want to keep it, then create it with its old id and push. For a table synced by bucket, do not delete it: the remote has no such row, cannot tell which bucket it belongs to, and every later push of that table fails, as described in the limitation about tables synced by bucket above. Ask someone who can write to the table to add the row back on the remote with its old id.
- When two tabs of one database push at the same time and one of them stops halfway, it can set rows the other tab already pushed back to an intermediate state. Edit those rows again.
- For tables with an expression unique index or an exclusion constraint, the push cannot tell which value a row holds, so it may split into more requests than needed. If a rejected row has to go back to a value that conflicts with such a constraint, or references its parent through a multi-column foreign key and that parent no longer exists locally, every push fails. Change the row that holds the value, or restore the parent, and push again.
- When you delete a referenced row and the referencing side is cleared as a result (`onDelete: SET_NULL`), the delete and the cleared column are pushed in two requests, the delete first. The foreign key on the remote already clears the column during the first request, but the log only records it with the second one. If a client pulls between the two requests, does not have the deleted row yet, and gets both its creation and its deletion in the same round (for example, a new client that pulls from scratch), its local foreign key rejects the pull. That pull fails and writes nothing; the next one succeeds.

Redoing in this tab while another tab is pushing is safe: if the redone change did not make it into that round, it still counts as pending and the next push sends it. The push position of that table does not move in this round.

When you redo while offline QueryCache changes are being replayed, a change that missed the batch is sent in the same replay, and the push position then moves as usual.

If a row has already been replayed and you then redo another change to it, or edit or delete it again while the replay is running, the two changes are compared by their own times. By default the later one wins, so it does not lose to the version this device just wrote to the remote. In the following cases the time on the remote is used and the usual conflict rules apply, so another client's change is not simply overwritten:

- Another client changed the row in the meantime, or you edited it online. If another client deleted it, an edit does not create it again; it is deleted locally as well.
- The version this device wrote to the remote already contained another client's change to the same field. If the change to send is a delete, another client's change to any field counts, and so does a field that the remote recalculates on every write.
- The remote adapter did not return `updatedAt` after the write, or did not return a field that is edited for the first time now. If the change to send is a delete, any missing field counts, so return the whole row after a write if you can.

A custom conflict resolver is still called.

- Known limitation: the record of which changes were sent, and what each row was written as, lives only in the memory of the page that ran the replay. After a reload, or when another tab runs the replay, that record is gone and the time of the replay is used. A redone change, or an edit made during the replay, can then be judged older than the remote: both sides go back to the last value sent and the row appears in `conflicts`. Edit the row again to fix it.
- Known limitation: if the previous replay did not finish (for example the network dropped) and the page has changed since, the changes it sent are judged again, and a sent create is created again if another client deleted it in the meantime.
- Known limitation: when a replay stops partway because one change failed, some of the changes already sent can still be undone, but that only reverts this device. The remote does not change and no error is reported. If you undo a create or a delete, the next online query reverses the undo. If you undo an edit, this device keeps the old value while the remote has the new one, and querying again does not fix it. To go back, edit, delete or create the row again instead of using undo. If you already undid an edit, change that field to another value and save, then change it to the value you want and save. `0.0.32` does the same.
- Known limitation: if a create reached the remote but its response was lost, and you delete the row on this device before you are back online, the delete is not sent, and the row shows up again with the next online query. Delete it once more. `0.0.32` does the same.

### Conflict resolution

When two devices change the same row, a pull merges the changes field by field instead of keeping one side's row (since `0.0.33`):

- **Different fields:** both changes stay.
- **The same field:** the later edit wins. Each field is decided on its own, so one row can end up with some of your fields and some of theirs. Changing a field and changing it back counts as an edit.
- **One side deletes, the other edits:** the later action wins. If the edit wins, the row stays. If the remote no longer has it, the push creates it there again. Other fields that the other side edited before the delete are kept too.
- **One side deletes a parent, the other puts rows under it:** the parent stays, whoever acted first, and the new rows are under it. See [Parents and children](#parents-and-children).
- **Both sides delete the row:** the row is gone. If your delete is the later one, it is still pushed, except for tables synced by bucket.

"Later" refers to the time of the edit (the `createdAt` of the change), not the time of the push:

- The Supabase adapter stores the edit time unchanged in the remote `rx_change.createdAt` and keeps the push time separately in `updatedAt`. A device that pushes after a long time offline does not override someone else's later edit.
- When the edit times are equal, the alphabetical order of the two `clientId`s decides, so every device reaches the same result on its own.
- The two times come from different device clocks. Starting with the 0.1.0 Supabase server scripts, ordinary edit times ahead of the server clock are capped at the current server time.

Keep in mind:

- **Pull before you push.** Merging happens only during a pull; `sync()` pulls first and then pushes. A `push()` without a pull does not compare times. The pushed fields are written to the remote as they are. When you delete a parent, the foreign key decides what happens to the rows someone else just put under it (`CASCADE` deletes them). Editing a row that someone else deleted is rejected.
- **Devices that are not upgraded still keep one side's whole row.** The pulling device does the merge, so every device merges by field only after all of them run `0.0.33`.
- **Offline replay of `SyncType.QueryCache` does not merge by field.** It still compares each change as a whole.
- **When `CONFLICT_DETECTED` is sent:** only in the cases below, and `conflictsResolved` counts the same cases. Edits to different fields are not conflicts, and no event is sent when a parent stays because of new rows under it. The event is sent after the pulled data is written locally. If a pull writes in several transactions, each one sends at most one event.
  - Both sides edited the same field, or one side deleted a row the other edited.
  - [The merged row cannot be written](#when-the-merged-row-cannot-be-written), so the whole row goes to one side or is left as it is.
  - A parent cannot stay, its foreign key is `CASCADE`, and the new rows under it are deleted with it. See [Parents and children](#parents-and-children).

#### Parents and children

Take folders and files as an example:

- You deleted a folder and someone else put a new file in it: after the pull the folder is back and your delete is dropped.
- Someone else deleted a folder and you put a new file in it that is not pushed yet: after the pull the folder stays, including a new name or other edits they made before the delete. The push first creates the folder on the remote again and then pushes the file. Files that were already in the folder and that they deleted with it stay deleted.
- "Put in" covers new rows and rows moved in from elsewhere. If the folder's own parents were deleted too, they all stay, level by level.
- Rows of tables that exist only on this device (`SyncType.None`) do not count as new content. The folder is deleted, and the foreign key decides what happens to these rows. The exception is a foreign key that forbids the delete and cannot be null: the row has nowhere else to go, so the folder stays and is created on the remote again. A folder in a table synced by bucket then stays on this device only, and the pull reports a failure.

In one case the folder cannot stay: its unique value (a name, for example) already belongs to another row. The folder then counts as deleted, and the `onDelete` of the foreign key decides what happens to the rows put into it:

| Foreign key             | Rows put into the folder                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CASCADE`               | Deleted too. This includes rows someone else put there, and that delete is pushed to the remote. Only rows you moved in and have not pushed go back to where they were; they are deleted if that place no longer exists |
| `SET_NULL`              | Kept, with the foreign key cleared                                                                                                                                                                                      |
| `RESTRICT`, `NO_ACTION` | Rows you moved in go back to where they were. For rows you created, the foreign key is cleared if it can be null; otherwise they are deleted                                                                            |

When `CASCADE` deletes the rows put into the folder, `CONFLICT_DETECTED` is sent, so the app can tell the user. The folder and every row deleted with it have one entry each in `conflicts`. `removedWith` is the entity key of the folder; other conflicts do not have this property:

```ts
import { CONFLICT_DETECTED_EVENT } from '@aiao/rx';

rx.addEventListener(CONFLICT_DETECTED_EVENT, ({ conflicts }) => {
  // The folder has an entry too; its removedWith is its own entityKey
  const lost = conflicts.filter(({ entityKey, removedWith }) => removedWith && removedWith !== entityKey);
  if (lost.length > 0) showHint(`${lost.length} record(s) were deleted together with their folder`);
});
```

- In these entries, one of `local` and `remote` is the delete of the folder and the other is the change that put the row there. They do not always belong to the row in `entityKey`. To find out which row was deleted, read `entityKey`.
- Rows that go back to where they were, or whose foreign key is cleared, are not lost, so nothing is sent for them. Nothing is sent either when a row you created is deleted under `RESTRICT` because its foreign key cannot be null.
- Tables synced by bucket use one transaction per table, so the same folder can appear in two events. Remove duplicates by `entityKey`.

To keep the folder and its rows, do not create a new folder with the same name right after you delete it.

#### When the merged row cannot be written

After merging, the row is checked against the `checks`, unique constraints and foreign keys declared on the entity. For example, you move the start date later and someone else moves the end date earlier: each change is fine on its own, but together the start is after the end. If the check fails, the whole row goes to one side:

- **Both sides edited the row, and it cannot be written with your changes:** the whole remote row is used, and all your unpushed changes to this row are dropped, including fields that did not conflict.
- **You deleted it and someone else edited it later:** it stays deleted, and your delete is pushed as usual.
- **Someone else deleted it and you edited it later:** it is deleted here too, and your changes are dropped. If only fields that they edited before the delete collide with a unique value, those fields are left out and the row stays.

In one more case the remote row cannot be written either: you freed its place on the remote and then gave that place to another row. For example, you move row A from the old folder to the new folder and create a new "b" in the old folder. Someone else renames A to "b", and the new folder already has a "b". A has the same name as another row in either folder, so it is left as it is:

- A stays where you put it, with its old name. The other data is pulled as usual, and A has an entry in `CONFLICT_DETECTED`.
- Pushing A fails with a unique conflict every time, until you rename A or the row that holds the name. The other changes of that table in the same push wait with it. The local changes are kept.
- The new name from the other side is kept aside. Once the row that holds the name has moved out of the way, the next pull writes it. If you rename A yourself, your name is used. After the push, both sides are the same.

Known limitations:

- For tables synced by bucket, if someone else also deletes the new folder and A goes back to the old one, A still collides with the row you created there, and the pull of this table fails with a unique conflict. Rename the row you created and pull again. The same happens when a row you did not change gets a value from someone else that one of your unpushed rows already holds; for tables not synced by bucket, the other tables of the same pull then stop too.
- If merging leaves two rows that have, in effect, swapped names on the remote, every push fails with `23505` and the local changes are kept. For example, you move A from the old folder to the new one and B from the new folder to the old one, while someone else renames one of them to the name of the other. Set one of the rows to a temporary name that is not used anywhere, push, then change it back and push again.

Known limitation: a check constraint that exists only on the server and is not declared on the entity is not seen by the merge. If the merged row violates it, every push fails with `23514` and this device cannot push any change to that table; the local changes are kept. To avoid this, declare the same constraint in the [`checks`](../model-definition/constraints.md) of the entity. If you are already stuck, change the fields involved to values the server accepts and push again.

#### Rows created on the remote again

A row that someone else deleted on the remote, and that stays because of your changes, is created there again by your push:

- **The author changes.** If the entity has `createdBy` and `updatedBy`, both are set to the signed-in user who brings the row back, and other devices take this over when they pull. Without a signed-in user they do not change. If only the author may edit the rows of a table, the original author can no longer edit this row. The author does not change when the row was still on the remote and only your own delete was dropped.
- **The working tree gets one more change.** In a database with commits enabled, a parent that stays has a change that contains only these two fields. They are read-only, so `discard()` cannot set them back.
- **The remote may refuse it**, for example because you are not allowed to create folders, or because of a constraint that exists only on the server. The row then counts as rejected and is deleted locally, and new rows under it are rejected with `dependency` afterwards. The other changes in the same push go through.
- **Its times in the change log are not real.** The create added to the local log has a `createdAt` of January 1, 1970. If a foreign key points to the table, 5000 years are added to the `createdAt` of this row's entries in the remote `rx_change`, so that devices that are not upgraded do not delete the row again. If you read the log yourself, order it by `id`.

#### Pulling on a child branch

A pull on a child branch also merges the unpushed changes of its parent branch that the child can see, that is, the changes made before the child was created. The rules above apply, and the result is the same as pulling on the parent branch (since `0.0.33`; before, the unpushed changes of the parent always won). For example, someone else deletes a folder. You put a file in it on `main`, do not push, create `work`, switch to it and pull: the folder and the file both stay and can be pushed.

Rows that have to be created again are recorded on the branch where the change was made, so nothing that exists only on the child ends up on the parent. A custom resolver also receives these changes.

Known limitations:

- If you put a file in the folder on `main` after the child branch was created, the child does not see the file, so a pull on the child does not keep the folder for it. Switch back to `main`, pull and push first, then switch to the child branch.
- If the folder was deleted on the child branch, a file in it was edited on `main` and not pushed, and someone else deleted the folder, then after pulling and pushing on the child that edit on `main` is still rejected with `dependency`. The same steps avoid it.

#### Custom resolvers

If you pass a `conflictResolver`, changes are no longer merged by field. Every row that both sides changed is handed to it as a whole, even when the fields are different. `conflict.local` is this device's last unpushed change to the row, and `conflict.remote` is what this pull received for it. Two results can be used:

- `KEEP_LOCAL`: all unpushed changes on this device stay. Fields that only the other side edited are still written; `0.0.32` and earlier skipped them. A row you deleted and they edited stays deleted. A row they deleted and you edited stays, and is created on the remote again.
- `KEEP_REMOTE`: the whole remote row is used, and all your unpushed changes to this row are dropped, including fields the other side did not touch.

If a resolver returns `MERGE` or `DEFER`, the pull throws, sends a pending-conflict event, and writes nothing from that batch.

The resolver is not asked in these cases, which work as they do by default: both sides deleted the row; a parent stays because of new rows under it; the merged row cannot be written and goes to one side.

```ts
import { LWWConflictResolver, type Conflict, type ConflictResolution, type ConflictResolver } from '@aiao/rx';

// Settings-like data follows the remote; for everything else the later side wins the whole row
class SettingsFollowRemote implements ConflictResolver {
  readonly #lww = new LWWConflictResolver();

  async resolve(conflict: Conflict): Promise<ConflictResolution> {
    if (conflict.entityKey.startsWith('public:Settings:')) return { type: 'KEEP_REMOTE' };
    return this.#lww.resolve(conflict);
  }
}

const result = await rx.syncManager.syncRepository('public', 'Todo', {
  pull: {
    conflictResolver: new SettingsFollowRemote()
  }
});
```

`LWWConflictResolver` compares whole rows: the side with the later change wins the entire row. Passing it is not the same as passing nothing. To merge by field, do not pass a `conflictResolver`.

### Remote reset

The pull cursor is an auto-increment id into the remote change log, only valid within one remote database. After the remote is rebuilt — or its change log cleared and re-counted — an old cursor would skip past all ids in the new database. To catch this, remote adapters provide an identity value (`backendId()`); the sync plugin stores it with the cursor in the same `AiaoRxSync` record and compares before every exchange with the remote:

- On a mismatch, `pull` / `push` / `sync`, each per-repository entry point, `bulkSync`, `syncBranches`, and the pending-pull count all throw `RemoteBackendMismatchError`; the same error is written to `rx.syncState`'s `lastError`, and local data is untouched;
- A rebuild mid-sync also stops the run: every pulled page and every push receipt is compared again before being committed. On a mismatch the run stops; neither the cursor nor the push watermark advances, and the batch already sent to the new database is pushed again from the old watermark next time. Pages committed before the mismatch still count as progress — the error thrown then is `AiaoRxPartialSyncError`, with `RemoteBackendMismatchError` as its `cause`;
- When the remote can check the identity inside the request (Supabase negotiated the bucket exchange and the push check), `pullRepository()`, `pull()` without a repository filter, and `pushRepository()` do not ask the remote on entry: if every local sync record is bound to the same identity, that identity is the expected one, and the first remote round trip (the bucket exchange, the push) compares it inside the request — a push to a remote with another identity is rolled back as a whole, nothing is written. When the first round trip is something else, the identity is checked right before it; when no record is bound yet, or records are bound to different identities, the entry asks the remote first as before. An entry that makes no remote round trip at all (a push with nothing to push) does not ask for the identity;
- When switching to a remote branch that only has metadata, materialization freezes the remote identity together with the cutoff id, compared before resuming the pull and after every page. On a mismatch the switch fails with `BranchNotMaterializedError` (`reason` = `source_failed`, `cause` = `RemoteBackendMismatchError`); retrying after a rebind freezes against the new remote;
- No automatic rebind: pointing the remote address at another project raises the same error. Once you confirm the new remote is the one to sync with, call `rx.syncManager.rebindRemoteBackend()` — pull cursors not belonging to the new remote are cleared and the next pull fetches everything from scratch; the push watermark is untouched, so local changes already pushed to the old remote are not re-pushed.

```ts
import { AiaoRxPartialSyncError } from '@aiao/rx';
import { RemoteBackendMismatchError } from '@aiao/rx-plugin-sync';

try {
  await rx.syncManager.sync();
} catch (error) {
  const cause = error instanceof AiaoRxPartialSyncError ? error.cause : error;
  if (!(cause instanceof RemoteBackendMismatchError)) throw error;
  if (await confirm('The remote was rebuilt. Re-pull everything from the new remote?')) {
    await rx.syncManager.rebindRemoteBackend();
    await rx.syncManager.pull({ fetchAll: true });
  }
}
```

For Supabase server setup, see [remote identity migration](../migration/supabase-remote-backend.md). To upgrade an existing deployment, run the one command in [Upgrade the Supabase server](../migration/supabase-server-change-log.md).

### Listening to sync events

```ts
import { SYNC_COMPLETE_EVENT, SYNC_ERROR_EVENT } from '@aiao/rx';

// Sync completed
rx.addEventListener(SYNC_COMPLETE_EVENT, event => {
  console.log(`${event.direction} sync completed:`, event.result);
});

// Sync failed
rx.addEventListener(SYNC_ERROR_EVENT, event => {
  console.error(`${event.direction} sync failed:`, event.error);
});

// Conflict detected
rx.addEventListener('CONFLICT_DETECTED', event => {
  console.log('Auto-resolved conflicts:', event.resolved, 'pending conflicts:', event.deferred);
});
```

## Filter sync quick start

`SyncType.Filter` is for conditionally filtered sync — for example, syncing only the last 30 days of data.

### Basic setup

```ts
import { Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { subDays } from 'date-fns';

@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false },
    { name: 'updatedAt', type: PropertyType.date }
  ],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'wa-sqlite' },
    remote: {
      adapter: 'supabase',
      // Dynamic filter: only sync the last 30 days
      filter: () => ({
        combinator: 'and',
        rules: [{ field: 'updatedAt', operator: '>=', value: subDays(new Date(), 30) }]
      })
    }
  }
})
export class Todo extends EntityBase {}
```

:::info The filter function
`filter` is a function returning a `RuleGroup`; it **runs again on every pull**. This means:

- Rolling time windows update automatically ("last 30 days" moves with time)
- The filter can adapt to runtime state dynamically
  :::

### Running sync

```ts
const sync = rx.syncManager;

// Pull: fetch only remote data matching the filter
await sync.syncRepository('public', 'Todo', { direction: 'pull' });

// Push: local changes push without restrictions
await sync.syncRepository('public', 'Todo', { direction: 'push' });

// Two-way sync (pull is restricted, push is not)
await sync.syncRepository('public', 'Todo');
```

### Cleaning up expired data

With a rolling time window, local data may stop matching the filter and become "expired". Clean it up with `cleanupExpired`:

```ts
const sync = rx.syncManager;

// Delete local data that no longer matches the filter
const result = await sync.cleanupExpired('public', 'Todo');
console.log(`Cleaned up ${result.removed} expired records`);

// Preview mode: only return what would be deleted, without deleting
const preview = await sync.cleanupExpired('public', 'Todo', { dryRun: true });
console.log(`Would clean up ${preview.removed} records:`, preview.removedIds);
```

When a record is deleted on the server, devices that still have it delete it too, whether or not it matched the filter at that point. With Supabase this needs the server scripts from 0.1.0. Earlier scripts only report deletions of records that still matched.

When others change a record after it stopped matching, devices do not learn about it and keep the old copy:

- The record is renamed or moved to another parent, and another record then takes its old name, or its old parent is deleted. Every pull fails from then on.
- The user edits the record on that device so that it matches again. Columns that others changed keep their old values until those columns are changed again.

Calling `cleanupExpired` before each pull avoids most of these cases. Records with changes that were not pushed are never removed.

Devices that were offline for a while and new devices can still run into the first case: all these steps arrive in one pull, before the record that stopped matching can be cleaned up. If `cleanupExpired` removes nothing and pulls still fail, pull the table once without the filter, clean up, then sync as usual:

```ts
// An empty filter downloads every record of this table that the user can read, once
await sync.pullRepository('public', 'Todo', {
  filter: { combinator: 'and', rules: [] },
  fetchAll: true,
  includeRelated: false
});
await sync.cleanupExpired('public', 'Todo');
```

If the parent table also syncs by filter, pull both tables once this way, the parent first. Then clean up both, the child first. If a client of 0.0.31 or earlier still fails, add `limit: 1` to this pull and try again.

### Complex filters

```ts
// Combined conditions: last 30 days AND not archived
sync: {
  type: SyncType.Filter,
  local: { adapter: 'wa-sqlite' },
  remote: {
    adapter: 'supabase',
    filter: () => ({
      combinator: 'and',
      rules: [
        { field: 'updatedAt', operator: '>=', value: subDays(new Date(), 30) },
        { field: 'archived', operator: '=', value: false }
      ]
    })
  }
}
```

### Filter vs Full

| Aspect        | Full sync                        | Filter sync                             |
| ------------- | -------------------------------- | --------------------------------------- |
| Pull scope    | All data                         | Only matching data                      |
| Push scope    | All data                         | All data (unrestricted)                 |
| Local storage | Complete dataset                 | A subset                                |
| Use case      | Small datasets, complete offline | Large datasets, only recent data needed |

## QueryCache quick start

`SyncType.QueryCache` is for datasets **far larger than local storage can hold**, where repeated queries should still hit locally. Its fundamental difference from Full / Filter: **the remote is the single source of truth, and local storage is only a cache**.

### Basic setup

```ts
import { AiaoRx, SyncType } from '@aiao/rx';

const rx = new AiaoRx({
  dbName: 'catalog',
  entities: [Product],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: 'wa-sqlite' },
    remote: { adapter: 'supabase' }
  }
});

const repo = rx.entityManager.getRepository(Product);

// The exact same call surface as other strategies: Promise / entity instances / limit / offset / orderBy
const rows = await repo.find({
  where: { combinator: 'and', rules: [{ field: 'categoryId', operator: '=', value: 'c-1' }] },
  limit: 20,
  offset: 0
});
```

### What happens on one find

1. `fetchMetadata(where)` fetches all `{ id, updatedAt }` for the rows the query hits, from the remote;
2. At the same time, the local projection for this `where` is read to get the rows already stored locally;
3. The two sides are compared and split into four kinds: **missing** (not local), **stale** (local `updatedAt` is older), **fresh**, **orphans** (local but no longer remote);
4. Orphans are deleted locally; missing + stale are fetched via `findByIds` and written locally;
5. The result is read from the local row repository with the full query options; `limit` / `offset` / `orderBy` are pushed down into SQL.

### Behavior differences from other strategies

| Behavior                | Full / Filter                                        | QueryCache                                                                                                                                                                                                                                                  |
| :---------------------- | :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source of truth         | Local (offline writes allowed)                       | Remote (writes allowed locally while offline, replayed when back online)                                                                                                                                                                                    |
| Write path              | Write locally, push with sync                        | Write remote first, update the local cache only after success; on a remote business error (401, validation, ...) the local side is untouched; when the network is unreachable, the write lands locally and queues, then replays over REST verbs once online |
| Local changelog         | Recorded (enables undo/redo and conflict resolution) | **Not recorded** while the remote is reachable; offline queuing uses a separate outbound queue (reusing `rx_change`, replayed by `@aiao/rx-plugin-sync`)                                                                                                    |
| Remote deletions        | Delivered through the change stream                  | Cleared locally as orphans during sync                                                                                                                                                                                                                      |
| Local data completeness | Complete dataset / subset                            | Only the union of the `where`s queried so far                                                                                                                                                                                                               |

:::warning Sync granularity is `where`, not `limit`
`fetchMetadata` operates on the whole `where`: `limit: 20` does not make sync process only 20 rows.
Narrow the result set with `where`; narrowing with `limit` causes fetch amplification. Watch the degree of amplification with `onSyncStats`.
:::

### Sync memory (`syncStaleTime`)

Since sync granularity is the whole `where`, paging only changes `limit` / `offset` — the second page of the same `where` should not re-validate against the remote. `sync.local.syncStaleTime` (milliseconds, default `1000`) is that "just synced" memory window: repeated reads of the same `where` inside the window read the local projection directly, so one paging interaction causes exactly one sync.

```ts
sync: {
  type: SyncType.QueryCache,
  local: { adapter: 'wa-sqlite', syncStaleTime: 5000 },
  remote: { adapter: 'supabase' }
}
```

The window only **defers** re-validation, never cancels it: the memory goes stale immediately when the window expires, when this entity gets a write, or when the adapter reconnects. Set `0` to disable the memory entirely and go back to "validate against the remote on every read".

### Cache-first and offline fallback

```ts
const rows = await repo.find({
  where,
  // Hand out the local cache first; remote validation runs in the background and lands locally (stale-while-revalidate)
  localCacheFirst: true,
  // On network failure, degrade to reading the local cache; without local data, throw NetworkOfflineError
  offlineFallback: true,
  onSyncStats: stats => {
    // remoteCount is the total remote rows hit by the where — use it to judge fetch amplification
    console.log(stats.remoteCount, stats.pulledCount, stats.durationMs);
  }
});
```

`localCacheFirst` can also be set as a default in `sync.local.localCacheFirst`; a per-call value wins.

`offlineFallback` **swallows only network failures** (connection failures, DNS, timeouts). Business errors — 401, unique key conflicts, field validation failures, anything with an HTTP status code — propagate unchanged and are never silently replaced with a stale cache.

### Adapter capability requirements

Both adapters must implement the QueryCache-required methods: local `getMetadataByIds` / `upsertMany` / `deleteByIds`, remote `fetchMetadata` / `findByIds`. They are `abstract` when extending the adapter base classes, so the compiler guarantees them; a custom adapter object missing any of them makes repository construction throw `AiaoRxQueryCacheCapabilityError`, listing the missing method names.

### Column contract for remote rows

**Every row returned by `findByIds` must carry every non-nullable column of the local table, with a non-null value** — including `createdAt` / `updatedAt` declared by `EntityBase`. This contract holds for all QueryCache remotes (HTTP, Supabase, self-built services), because it comes from the **landing path**, not from a protocol.

"Carried" is judged by **value**, not just by key: `{ createdAt: null }` is rejected exactly like omitting `createdAt`. A nullable remote column, or a join that comes up empty, produces exactly that first shape from `select('*')`. Both end up hitting the same `NOT NULL` — `null` binds into the parameter as-is, while `undefined` makes the INSERT omit the column entirely — so the contract treats them the same, only splitting the message into two columns: "column missing" tells the remote to send the column; "key present but value empty" tells you to check why the remote returned `null`.

The reason is that `upsertMany` is raw SQL that bypasses the repository:

```ts
// The entity declares a default — but it is a **repository-layer** thing
{ name: 'createdAt', type: PropertyType.date, default: () => new Date() }
```

A function-form `default` contributes nothing to `CREATE TABLE`; on the local table `createdAt` is plain `NOT NULL`. QueryCache's pulled rows land without going through the repository, so a remote omitting this column → INSERT omits the column → the database rejects it.

Columns that may be omitted — the part that holds **for both local backends**:

- Nullable columns (`nullable: true`);
- Columns with a **literal** `default` — it becomes the `DEFAULT` clause of the DDL. **Except `binary`**: table creation explicitly skips defaults of this type, so the column stays bare `NOT NULL`;
- `integer` primary keys (SQLite's `AUTOINCREMENT` / PostgreSQL's `serial` both generate them).

Foreign key columns of relations (`ONE_TO_ONE` / `MANY_TO_ONE`) are physical columns on the local table and must also be carried, but the exemption rules differ from ordinary columns: nullable ones may be omitted; a literal `default` **only works for `MANY_TO_ONE`** — the DDL's `DEFAULT` clause is inside the `kind === MANY_TO_ONE` branch, so a one-to-one column is created with only `NOT NULL`, and letting it pass would make "validated rows" get rejected by the database at INSERT time.

#### Two backend-dependent cases

The test computes "which columns does the **local backend's table-creation DDL** make NOT NULL with no default available", and the two backends' creation rules disagree in two cases:

| Case                                                                          | SQLite family (wa-sqlite / sqlite-wasm / sqliteai / desktop)                      | PGlite                                                                             |
| :---------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| `uuid` (and `string` / `bigint`) primary key                                  | **May be omitted**: table creation sends `DEFAULT (lower(hex(randomblob(16))))`   | **Must be carried**: table creation sends only `"id" uuid PRIMARY KEY`, no default |
| Relation column with `onDelete` / `onUpdate` `SET NULL` and `nullable: false` | **May be omitted**: the DDL downgrades the column to nullable, no `NOT NULL` sent | **Must be carried**: the DDL only looks at `nullable` and sends `NOT NULL`         |

The first row is a **genuine DDL difference**: SQLite can stuff a random default into a non-integer primary key, while PostgreSQL has no equivalent spelling. **Remotes for PGlite must supply primary key values themselves**; if you want one remote implementation that works with both backends, follow the PGlite column — it is the stricter side.

The second row is different — it is a **known PGlite table-creation defect, not a designed backend difference**. On the same table, `NOT NULL` contradicts `ON DELETE SET NULL`: deleting the parent row makes PostgreSQL set the column to null, which the column's `NOT NULL` forbids, so deleting the parent is guaranteed to fail. The SQLite side downgrades such columns to nullable precisely to avoid this. The contract's job is to **truthfully reflect the current DDL of this backend**, not to correct it, so today the column still gets `NOT NULL` and the contract still requires it — but this cell will become "may be omitted" once PGlite table creation is fixed, relaxing in the lenient direction without breaking existing remote implementations.

#### Three ways to spell a key

Everything else must be supplied. Validation and the landing path **share the same spelling table** (each package's `queryCacheForeignKeyColumns`), so "spellings validation accepts" and "spellings the landing path understands" match character for character:

- **Property name / relation name**: `nickName`, `owner`;
- **Physical column name**: `nick_name`, `owner_id` (what a remote gets back from `select('*')`);
- Relation columns additionally accept the **foreign key alias**: `ownerId`.

All three spellings are fully equivalent for the same foreign key column; the landing path always translates them to the physical column name `owner_id`.

:::warning One column, one spelling
Using two spellings for the same column in one row (`ownerId` and `owner_id`, or `nickName` and `nick_name`) is rejected **consistently by both backends** — never silently pick one: when the two values differ, which one lands depends on key enumeration order, with no signal at all — SQLite does not even error on duplicate column names; it keeps the first and drops the second, leaving a "successfully written" wrong value in the database. Send each column exactly once per remote row.
:::

#### Uniform column set within a batch: SQLite family only

On the SQLite family side, rows within one batch must also have a **uniform column set**. A heterogeneous batch (row 1 carries `tag`, row 2 does not) is rejected: it generates one INSERT per batch, and rows missing a key would bind as `NULL`, **silently nulling out** nullable columns. The PGlite side **has no such requirement** — it groups the batch by column set, one INSERT per group, so missing keys never appear in the column list at all.

When the contract fails, **both backends** throw `AiaoRxQueryCacheRowContractError` **before** landing anything (same-named class per package, `name` and message skeleton identical character for character), naming the entity, the missing columns, and the cause — and **not a single row of the batch is written**; no transaction is even opened.

:::warning Missing columns are not patched with defaults
Filling in `new Date()` produces the **moment this machine pulled the row**, not the moment the record was created: two devices pulling the same row would get different `createdAt`, and the difference only surfaces in cross-device comparison. A missing column is a problem in the backend or the protocol implementation — patching it here would dress it up as success.
:::

## Instance-level overrides (`syncOverrides`)

The same entity class can follow different strategies in different `AiaoRx` instances. The typical case is a domain module shared between frontend and backend: the browser goes through HTTP per the decorator-declared QueryCache, while the Node backend is the authoritative database and needs the same class purely locally.

```ts
import { AiaoRx, SyncType } from '@aiao/rx';
import { Recipe } from '@modules/recipes-domain'; // Decorator declares QueryCache + http

const server = new AiaoRx({
  dbName: 'recipes-server',
  entities: [Recipe],
  sync: { type: SyncType.None, local: { adapter: 'pglite' } },
  syncOverrides: [{ entity: Recipe, sync: { type: SyncType.None, local: { adapter: 'pglite' } } }]
});
```

**Priority**: instance override > entity decorator `sync` > library-level `sync`.

**Whole replacement, not deep merge**: an override entry's `sync` is the entity's complete configuration in this instance — nothing of the decorator's `remote`, adapter names, or cache options (like `syncStaleTime`) survives.

**This instance only**: an override neither rewrites the entity class's metadata nor freezes the object the caller passed in — a snapshot is taken at construction, and later mutations of the passed entry do not affect a running or reconnected instance. Another instance registering the same class follows its own configuration as usual.

**The effective configuration is read-only**: the overridden entity's `repository.sync` and `rx.entitySync.resolve(Entity)` return this instance's frozen snapshot; assigning to it at runtime throws `TypeError`. To change strategy, rebuild the instance with new `syncOverrides` — do not mutate configuration objects at runtime.

**Adapters are not switched**: adapters are registered only from the library-level `sync`. Every side an override declares must have a same-named adapter registered at the library level; an override with a missing side or a different name is rejected at construction, leaving no adapter stream that would never emit.

**The effective configuration drives validation**: an override whose `remote` is not registered at the library level fails at construction with `invalid-sync`; fail-fast errors such as a missing plugin for QueryCache or an adapter that does not support the mode fire according to the effective, overridden configuration; an entity overridden to purely local needs neither a remote adapter nor entry into the outbound replay and cache-refresh pipelines.

Invalid entries throw `AiaoRxSyncOverrideError` before entity bindings are established and before any database write; discriminate by `reason`:

| `reason`        | Meaning                                                                                                                                                                                                                                                                                                                  |
| :-------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unregistered`  | The target is not in this instance's `entities` (including auto-generated relation junction entities)                                                                                                                                                                                                                    |
| `system-entity` | The target is a system table injected by Aiao or a plugin                                                                                                                                                                                                                                                                |
| `duplicate`     | Multiple overrides for the same entity                                                                                                                                                                                                                                                                                   |
| `invalid-entry` | `syncOverrides` is not an array, the array has holes (sparse), an entry is not an object, or `entity` is not an entity class                                                                                                                                                                                             |
| `invalid-sync`  | `sync` is `null`, missing, or has a wrong `type`, or adapter option shapes are wrong; Full / Filter / QueryCache missing a side; Filter's `remote.filter` missing or not a function (the return value is checked only at pull time); an override-declared side has no same-named adapter registered at the library level |

:::tip Plugin authors
Always read an entity's strategy through `rx.entitySync.resolve(Entity)` / `resolveType(Entity)`; do not read `getEntityMetadata(Entity).sync` directly — the latter is the decorator's raw value and does not see instance overrides.
:::

## Relation queries and sync

**Core rule**: foreign keys may point from local to anywhere, never from remote to local.

### Query routing rules

The query engine picks the query path automatically, based on **the tables the query conditions touch** and **where each table is stored**:

| Query conditions                  | Primary table location | Related table location | Query path |
| --------------------------------- | ---------------------- | ---------------------- | ---------- |
| Primary table properties only     | Local                  | -                      | Local      |
| Primary table properties only     | Remote                 | -                      | Remote     |
| Primary table properties only     | Synced                 | -                      | Local      |
| Includes related table properties | Local                  | Local                  | Local      |
| Includes related table properties | Local                  | Remote                 | Remote     |
| Includes related table properties | Local                  | Synced                 | Local      |
| Includes related table properties | Remote                 | Local                  | ❌         |
| Includes related table properties | Remote                 | Remote                 | Remote     |
| Includes related table properties | Remote                 | Synced                 | Remote     |
| Includes related table properties | Synced                 | Local                  | Local      |
| Includes related table properties | Synced                 | Remote                 | Remote     |
| Includes related table properties | Synced                 | Synced                 | Local      |

**Rule summary**:

1. **Primary table properties only**: prefer local (synced tables go local)
2. **Includes related table properties**: any table remote → query remote
3. **Remote primary + local related**: not feasible (violates the foreign key rule)

```ts
// Example: Article (synced) relates to Author (remote)

// Primary table properties only → local query
repository.find({ where: { title: 'Hello' } });

// Includes related table properties → remote query
repository.find({
  where: { author: { name: 'Alice' } },
  relations: ['author']
});
```

---

### Primary table: local-only

#### One-to-many (primary 1 ← related N, foreign key on the related side)

| Related table strategy | Feasible | Why                                           |
| ---------------------- | -------- | --------------------------------------------- |
| Local-only             | ✅       | Foreign key is local; can reference local     |
| Remote-only            | ❌       | Foreign key is remote; cannot reference local |
| Full sync              | ❌       | Foreign key is remote; cannot reference local |
| Filtered sync          | ❌       | Foreign key is remote; cannot reference local |
| Query cache            | ❌       | Foreign key is remote; cannot reference local |

**Example**: local `User` ← remote `Article` **not feasible** (the remote cannot store the local user id).

#### Many-to-one (related N → primary 1, foreign key on the related side)

The current entity is the related side; the primary table's strategy:

| Primary table strategy | Feasible | Why                                        |
| ---------------------- | -------- | ------------------------------------------ |
| Local-only             | ✅       | Foreign key is local; can reference local  |
| Remote-only            | ✅       | Foreign key is local; can reference remote |
| Full sync              | ✅       | Foreign key is local; can reference remote |
| Filtered sync          | ✅       | Foreign key is local; can reference remote |
| Query cache            | ✅       | Foreign key is local; can reference remote |

**Example**: local `Article` → remote `User` **feasible** (local can store the remote user id).

#### One-to-one (foreign key on either side)

| Related table strategy | Foreign key location | Feasible | Why                                           |
| ---------------------- | -------------------- | -------- | --------------------------------------------- |
| Local-only             | Either               | ✅       | Both local                                    |
| Remote-only            | Local                | ✅       | Foreign key is local; can reference remote    |
| Remote-only            | Remote               | ❌       | Foreign key is remote; cannot reference local |
| Full sync              | Local                | ✅       | Foreign key is local; can reference remote    |
| Full sync              | Remote               | ❌       | Foreign key is remote; cannot reference local |
| Filtered sync          | Local                | ✅       | Foreign key is local; can reference remote    |
| Filtered sync          | Remote               | ❌       | Foreign key is remote; cannot reference local |
| Query cache            | Local                | ✅       | Foreign key is local; can reference remote    |
| Query cache            | Remote               | ❌       | Foreign key is remote; cannot reference local |

#### Many-to-many (junction table stores both ids)

| Related table strategy | Junction table location | Feasible | Why                                        |
| ---------------------- | ----------------------- | -------- | ------------------------------------------ |
| Local-only             | Local                   | ✅       | Both local                                 |
| Remote-only            | Local                   | ✅       | Junction is local; can reference both      |
| Remote-only            | Remote                  | ❌       | Junction is remote; cannot reference local |
| Full sync              | Local                   | ✅       | Junction is local; can reference both      |
| Full sync              | Remote                  | ❌       | Junction is remote; cannot reference local |
| Filtered sync          | Local                   | ✅       | Junction is local; can reference both      |
| Filtered sync          | Remote                  | ❌       | Junction is remote; cannot reference local |
| Query cache            | Local                   | ✅       | Junction is local; can reference both      |
| Query cache            | Remote                  | ❌       | Junction is remote; cannot reference local |

---

### Primary table: remote-only

```ts
{ type: SyncType.None, remote: { adapter: 'supabase' } }
```

Queries remote data; no local storage; cannot establish local relations.

---

### Primary table: full sync

```ts
{
  type: SyncType.Full,
  local: { adapter: 'wa-sqlite' },
  remote: { adapter: 'supabase' }
}
```

#### One-to-many (primary 1 ← related N, foreign key on the related side)

| Related table strategy | Feasible | Why                                             |
| ---------------------- | -------- | ----------------------------------------------- |
| Local-only             | ✅       | Foreign key is local; can reference local       |
| Remote-only            | ❌       | Foreign key is remote; cannot reference local   |
| Full sync              | ✅       | Foreign key is local; can reference synced data |
| Filtered sync          | ✅       | Foreign key is local; can reference synced data |
| Query cache            | ✅       | Foreign key is local; can reference cached data |

#### Many-to-one (related N → primary 1, foreign key on the related side)

The current entity is the related side; the primary table's strategy:

| Related table strategy | Feasible | Why                                             |
| ---------------------- | -------- | ----------------------------------------------- |
| Local-only             | ✅       | Foreign key is local; can reference local       |
| Remote-only            | ✅       | Foreign key is local; can reference remote      |
| Full sync              | ✅       | Foreign key is local; can reference synced data |
| Filtered sync          | ✅       | Foreign key is local; can reference synced data |
| Query cache            | ✅       | Foreign key is local; can reference cached data |

#### One-to-one (foreign key on either side)

| Related table strategy | Foreign key location | Feasible | Why                                             |
| ---------------------- | -------------------- | -------- | ----------------------------------------------- |
| Local-only             | Either               | ✅       | Both local                                      |
| Remote-only            | Local                | ✅       | Foreign key is local; can reference remote      |
| Remote-only            | Remote               | ❌       | Foreign key is remote; cannot reference local   |
| Full sync              | Either               | ✅       | Both synced to local                            |
| Filtered sync          | Local                | ✅       | Foreign key is local; can reference synced data |
| Filtered sync          | Remote               | ❌       | Foreign key is remote; cannot reference local   |
| Query cache            | Local                | ✅       | Foreign key is local; can reference cached data |
| Query cache            | Remote               | ❌       | Foreign key is remote; cannot reference local   |

#### Many-to-many (junction table stores both ids)

| Related table strategy | Junction table location | Feasible | Why                                                |
| ---------------------- | ----------------------- | -------- | -------------------------------------------------- |
| Local-only             | Local                   | ✅       | Both local                                         |
| Remote-only            | Local                   | ✅       | Junction is local; can reference both              |
| Remote-only            | Remote                  | ❌       | Junction is remote; cannot reference local         |
| Full sync              | Local                   | ✅       | Junction is local; can reference both              |
| Full sync              | Remote                  | ✅       | Both synced; can relate remotely                   |
| Filtered sync          | Local                   | ✅       | Junction is local; can reference both              |
| Filtered sync          | Remote                  | ⚠️       | Ensure the related data is synced                  |
| Query cache            | Local                   | ✅       | Junction is local; can reference both              |
| Query cache            | Remote                  | ❌       | Cache is unpredictable; consistency not guaranteed |

---

### Primary table: filtered sync

```ts
{
  type: SyncType.Filter,
  local: { adapter: 'wa-sqlite' },
  remote: {
    adapter: 'supabase',
    filter: () => ({
      combinator: 'and',
      rules: [{ field: 'updatedAt', operator: '>=', value: new Date(Date.now() - 30 * 86400000) }]
    })
  }
}
```

Same as full sync, with two notes:

- If the related table is also filtered sync, make sure the filter preserves data completeness
- With the junction table remote, make sure both related sides satisfy the sync conditions

---

### Primary table: query cache

```ts
{
  type: SyncType.QueryCache,
  local: { adapter: 'wa-sqlite' },
  remote: { adapter: 'supabase' }
}
```

Same as full sync, but with more restrictions:

- A remote junction table is not recommended (cached data is unstable)
- Related tables should be local-only or also query cache (so related data is available)
