# Discard and restore write back to business tables

In versions after 0.0.28, `workingTree.discard()` and `workingTree.restore()` change the business tables too. After a discard, the business tables match HEAD row by row. After a restore, the business tables hold the data of the selected commit, and the difference from HEAD is recorded as uncommitted changes. **This is a breaking change in semantics**: the signatures, return values and error codes of the facade methods and of `useWorkingTree()` in all three frameworks stay the same. What changes is the content of the business tables after the call.

No system table changes, so the upgrade runs no data migration. But an **unfinished restore session** left by 0.0.28 must be dealt with before upgrading, see "Existing databases" below.

## What changed

|                                               | 0.0.28 and earlier                                                        | Now                                                                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Business tables after `discard()`             | Keep the values from before the discard; only the working tree is cleared | Equal HEAD row by row: created rows are deleted, changed rows are changed back, deleted rows are inserted again (many-to-many junction tables and encrypted fields included) |
| Business tables after `restore()`             | Untouched, still HEAD's data                                              | Equal the data of the selected commit                                                                                                                                        |
| Entries `restore()` writes                    | The target commit's **own** change units, copied as they are              | The difference HEAD → target: insert / update / delete decided from both ends; an update carries only the fields whose values differ                                         |
| `restore()` when the full difference is empty | A no-op only when the target is HEAD                                      | Also a no-op when rows were changed and changed back, or created and deleted, between the two commits: no session, no revision bump, not one row written                     |
| `target.entities` of `restore()`              | Filters the target commit's own units                                     | Filters the rows to restore: a named row is restored whenever the two ends differ, other rows stay at HEAD                                                                   |
| Compatibility precheck of `restore()`         | The replay path plus the target node                                      | The replay path; the target node's own units are no longer read and no longer take part in the precheck                                                                      |
| Change log, undo stack and sync               | Not involved                                                              | The write-back is an ordinary local write: it enters the change log, is one step on the undo stack, and is pushed by sync                                                    |
| `discardWorkingTree()`                        | `discardWorkingTree(executor, options)`                                   | `discardWorkingTree(executor, context, options)`, the same shape as `restoreWorkingTree()`                                                                                   |

Unchanged: the arguments and result shapes of `discard(options)` / `restore(target, options)`; the CAS on the three captured revisions; the revision rules (a discard and a restore each add 1, and a discard on a clean working tree is still a no-op that issues no write statement); the lifecycle of a restore session; HEAD and history, not one byte of which moves.

`restoreToCommit()` of [`@aiao/rx-plugin-replay`](/plugins/rx-plugin-replay/README.md) fetches fresh credentials and calls `workingTree.restore()`, so it follows the new semantics as well: click a commit marker, and the business tables become the data of that commit.

## Who has to change code

### 1. You use `discard()` to clear the uncommitted marks and keep the data

The business tables now go back to HEAD. To keep the current data and only stop seeing "uncommitted changes", use `commit()`:

```diff
-await db.workingTree.discard(credentials);
+await db.workingTree.commit('Accept the current data', { ...credentials, authorId, operationId: crypto.randomUUID() });
```

### 2. You write the target's data into the business tables after `restore()`, or HEAD's data after `discard()`

This is the detour 0.0.28 required. Delete it: the command has already written the data in the same transaction. Writing it again only adds a batch of uncommitted changes (after `restore()`) or a batch of new drafts (after `discard()`).

### 3. You rely on `restore()` bringing back only the rows the target commit changed

It now brings back the **whole** data as of the moment that commit finished: when you restore to `HEAD~2`, rows changed by `HEAD~1` also return to their values at that time. To touch only a few rows, name them with `target.entities`:

```typescript
await db.workingTree.restore(
  { commitId, entities: [{ namespace: 'public', entity: 'Task', entityId: task.id }] },
  credentials
);
```

### 4. You call `discardWorkingTree()` directly

Most callers go through the facade `db.workingTree.discard(options)` and are not affected. If you wrapped your own facade, or call the command body directly in tests,
add the second argument. It is the same write context that `commitWorkingTree()` / `restoreWorkingTree()` take (the entity manager plus the decoding context),
so pass the same object as you do for those two commands:

```diff
 await adapter.transaction(executor =>
-  discardWorkingTree(executor, credentials)
+  discardWorkingTree(executor, context, credentials)
 );
```

```typescript
const context: Parameters<typeof discardWorkingTree>[1] = {
  entityManager: db.entityManager,
  codec: {
    resolveTargetMetadata: (entity, namespace) => db.schemaManager.getEntityMetadata(entity, namespace),
    resolveEntityMetadata: (entity, namespace) => db.schemaManager.getEntityMetadata(entity, namespace),
    isEncryptedAtRest: adapter.isEncryptedAtRest?.bind(adapter)
  }
};
```

The context decodes the `bigint` / `binary` columns in the entries: the write-back needs their original values, not the `$rxdbChangeValue` envelope.

### 5. You subscribe to the change log or the undo stack

A discard and a restore each produce a batch of change log rows (in one transaction), so the undo stack gains one step. Undoing a discard brings the drafts back, and the changes brought back enter the working tree again. Like any new write, it also clears the redo stack. If your UI warns that a discard cannot be undone, you can change that text.

## Existing databases

### Unfinished restore sessions: discard them on the old version before upgrading

`restore()` in 0.0.28 only writes entries. Those entries are the target commit's own change units, their `inversePatch` is not the value at HEAD, and the business tables were never changed. If you call `discard()` on such a session after the upgrade, the new version writes these `inversePatch` values back to the business tables, and the result is not HEAD.

Before upgrading, on the old version, call `discard()` once on every branch whose `status()` reports `restoring` or `conflicted`. The 0.0.28 discard only deletes the entries and the session, and at that point the business tables are still at HEAD, which is what you want. `status()` only reports the current branch, so switch to each branch and check. If you still need the restore, run `restore()` again after the upgrade.

### Leftovers of 0.0.28 discards are not cleaned up

`discard()` in 0.0.28 does not change the business tables: edits discarded back then are still in the business tables while the working tree is clean. The new version only writes back rows covered by working tree entries. These leftovers have no entries, so the new version does not touch them. If your product relies on "business tables equal HEAD", change these rows back (or delete them) as ordinary edits after the upgrade, then `commit()`.

## Limits of the write-back

- **Entries from remote sync are reverted too.** The working tree makes no exception by origin, so changes with `origin = 'remote_sync'` are discarded as well. The revert is a local write and is pushed to the remote, which overwrites that remote change with the local HEAD value. If you do not want this, `commit()` before you discard.
- **Bookkeeping fields are not written back.** `remoteId` and the audit times (`createdAt` / `updatedAt`) are not under version control. Rows that are changed back keep their current values, and `updatedAt` becomes the moment of the write-back.
- **`createdBy` / `updatedBy` cannot be written back by an UPDATE.** They are read-only columns, and the adapter's UPDATE path filters them out (undo and branch switching use the same path and have the same limit). For a row edited by several people, `updatedBy` after a discard is still the subject of the last write. Rows that are inserted again are taken from HEAD as a whole and are not affected.
- **Writable checkouts take the same path.** The write-back lands in that set of shadow tables and is recorded under the branch it holds. No table of the main checkout is touched.
- **Unknown entities make the whole call fail.** When the working tree has an entry for an entity this client has not registered, `discard()` throws `UnknownWorkingTreePatchEntityError` and does not write one byte. Without metadata that table cannot be written, and reverting only part of the data while reporting success would leave the business tables and `status()` in disagreement.

## Related

- [Working tree plugin · Discard and restore write back to business tables](/plugins/rx-plugin-working-tree/README.md)
- [Versioning and API stability policy](/versioning.md): the process for breaking changes
