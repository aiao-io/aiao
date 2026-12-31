# @aiao/rx-plugin-working-tree

`@aiao/rx-plugin-working-tree` adds **a local working tree and commit history** to `@aiao/rx`: "uncommitted changes" and "commit history" become first-class concepts in the database — user edits land in the working tree instead of directly mutating the main data; `status()` / `diff()` view the summary and per-unit changes; `commit()` turns them into one snapshot; `discard()` resets the working tree and the business tables to HEAD together; `listCommits()` reads the current branch's commit history; `restore()` brings the business tables back to the data of a historical version and records the difference as uncommitted changes.

A database without this package installed costs **zero** — the thirteen system tables, write capture, and commit graph encoding all ship with the package; core keeps only the mount/unmount ports and two handoff gates.

## Capabilities

| Capability                 | Description                                                                                                                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write capture              | User edits land in the working tree instead of directly mutating the main data; the database's own bookkeeping writes (`rx_change` etc.) are not captured                                                                                                                                                        |
| `status()`                 | Uncommitted summary of the current branch: entry count, the three captured revisions, origin breakdown                                                                                                                                                                                                           |
| `diff()`                   | Per-unit uncommitted changes; `entity` / `transaction` granularity, with a paging cursor                                                                                                                                                                                                                         |
| `commit()`                 | Commit **all** uncommitted units in the working tree as one snapshot; a CAS failure returns instead of throwing                                                                                                                                                                                                  |
| `discard()`                | Reset the whole working tree back to HEAD, and the business tables with it, row by row (see [Discard and restore write back to business tables](#discard-and-restore-write-back-to-business-tables))                                                                                                             |
| `listCommits()`            | The commit history reachable from HEAD along the parent chain on the current branch                                                                                                                                                                                                                              |
| `restore()`                | Bring the business tables back to the data of a reachable historical commit and write the difference from HEAD into the working tree as **new uncommitted changes**; does not move HEAD, does not delete history                                                                                                 |
| `restoreSession()`         | The current branch's unfinished restore session                                                                                                                                                                                                                                                                  |
| `commits$`                 | Emits `{ commitId, branchId }` once whenever `commit()` **actually wrote a new commit**, for recording/replay and other subscribers to correlate commits                                                                                                                                                         |
| `switchBranch()`           | Switching branches can require "the current branch must be clean" and "the activation generation must match"; lives on `@aiao/rx-plugin-history`'s `db.versionManager`                                                                                                                                           |
| `checkouts`                | Read-only checkouts: without switching branches or touching the working tree, open the complete data of another branch or a reachable commit on the current branch read-only (see [Read-only checkouts](#read-only-checkouts))                                                                                   |
| `createBranchFromCommit()` | Create a branch from a commit in the history of the current branch (or of the branch named by `sourceBranchId`): HEAD is that commit, the working tree is empty, no switch; `checkBranchFromCommit()` asks first whether it can be created (see [Create a branch from a commit](#create-a-branch-from-a-commit)) |
| `importCommits()`          | Write a series of commits sent by the server into the current branch as they are, and fast-forward the branch head to the last one; supports merge commits with several parents (see [Import and export remote commits](#import-and-export-remote-commits))                                                      |
| `exportCommits()`          | List the commits after a given commit on the current branch as the same exchange records the import takes, for uploading                                                                                                                                                                                         |

## Six things to know first

These six are not a collection of caveats — they are **six places where people make wrong decisions**. They come before the usage because three of them are irreversible once data has been written.

### 1. Commit capability is a **database-level** explicit switch, not per-entity or per-branch

`db.workingTree.enable()` once, and the whole database runs with working-tree semantics from then on — all entities, all branches. There is no "only `Article` goes through the working tree" and no "enable it only on the `feature` branch".

Enabling leaves a capability watermark row in `rx_migration`, and **clients without this plugin refuse to connect to the database from then on** (see "The unclaimed capability guard" below). So this is not a switch you can "turn on to try": once the database is enabled, every client that accesses it must install `@aiao/rx-plugin-working-tree` — including other people's, older versions, and the ones you cannot control. v1 has **no `disable()`**.

### 2. The working tree ≠ the draft cache; they are different layers and do not replace each other

|                 | Working tree (this package)                                                     | Draft cache (`@aiao/rx-plugin-workspace`)                  |
| --------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Content         | Changes **already written to the database** but not yet committed as a snapshot | The editor's **not-yet-saved** buffer                      |
| Storage         | System tables in the main database, participating in transactions               | The plugin's own IndexedDB, **never in the main database** |
| Query semantics | `find()` reads the working-tree values                                          | Queries cannot see it                                      |
| Loss impact     | The user's saved work is gone                                                   | The user's unsaved input is gone                           |
| Lifecycle       | Until `commit()` or `discard()`                                                 | Until the user saves or discards                           |

These two layers **cannot be merged into one**: merging would invert query semantics (unsaved buffers appear in query results), could not express modified / deleted, and could not cross transaction boundaries. So "the user clicked save but has not committed" lives in the working tree, and "the user has not clicked save yet" lives in the draft cache — neither is optional.

That is also why this package's public names carry **no `Workspace*` prefix** — that prefix already belongs to the draft cache, and a same-prefix-different-meaning is easier to be fooled by than an identical name.

### 3. `restore()` is "bring old data back to the business tables and record the difference in the working tree", not checkout

`restore()` reads a historical commit, brings the business tables back to the data as of the moment that commit finished, and writes the difference from HEAD into the current working tree as **new uncommitted changes**. Afterwards:

- Lists and forms already read the data of that commit;
- **Not one byte** of `HEAD` moved;
- **Not one entry** of history was deleted;
- The working tree is **dirty**, dirty on ordinary entries, same table and shape as hand-written changes;
- The next step is `commit()` (turn this restore into a new commit; the data of the new HEAD is exactly that data) or `discard()` (the business tables go back to HEAD, as if the restore never happened).

**There is no detached HEAD and no `checkout()`**: `listCommits()` returns **data, not switchable positions**. To just look at another branch or a historical commit, use [read-only checkouts](#read-only-checkouts): they materialize the target's data into a read-only snapshot, and neither HEAD nor the working tree moves.

The restore target must be on the current branch HEAD's reachable parent chain; anything unreachable is `{ ok: false, reason: 'unreachable_target' }`, not an exception.

### 4. History keeps sensitive old values **as they are** — deleting is not erasing

Commit history is an immutable record. Once a field value was written into some commit, it stays in that commit's `ChangeSet` forever:

- Changing it later, clearing it, or even deleting the whole row does **not** touch the copy in history;
- `discard()` throws away the working tree, not history;
- `restore()` does not delete history either (see the previous item).

So: **do not write things that must leave no trace into a database with commit capability enabled** — passwords, plaintext tokens, one-time codes, personal data the user asked to "delete". Once committed, v1 has no public API to remove it from history (there is no entry point that writes history besides `commit()`, and no entry point that rewrites history — which is the other side of item 6 below).

In compliance scenarios, read this item as "this database is not suitable for storing fields that need right-to-erasure directly", not as "remember to clean up before committing".

### 5. Encryption boundary: the at-rest contract continues, but encryption is not access control

On backends that support field encryption, encrypted fields in commits, ChangeSets, working-tree entries, and restore sessions are still persisted as **versioned envelopes** — the persistence path **never** decrypts and then writes plaintext into the new system tables. Errors, summaries, and benchmark reports never contain encrypted-field plaintext either.

The boundary:

- Encryption protects **the bytes at rest**. After unlocking, reads return plaintext business values as usual — the working tree and history included;
- The "history keeps sensitive old values" risk does **not disappear because encryption is on** — encryption only guarantees that someone holding the database file cannot read it out; it does not guarantee that a legitimate user cannot read the old values;
- **At-rest encryption is not a substitute for item 4's warning, and item 4 is not a substitute for encryption.** Each handles one thing.

### 6. No history rewriting: no amend / rebase / squash / force push

For commits already written into history, v1 **provides no rewriting entry point**. No `amend`, no `rebase`, no `squash`, no "edit the commit message".

- Commits lost to CAS failures, and nodes left behind by deleted branches, still have their rows in the database — no ref points to them any more — "history ≠ the whole `rx_commit` table";
- When the commit graph is corrupted, the guard puts the branch into `corrupted_read_only` and leaves diagnostics, **without moving HEAD and without deleting records** (FR-022): auto-falling back to an earlier commit would keep the UI running, at the cost of swapping the user's data without their knowledge;
- v1 also provides **no auto-baseline** (auto-merging remote changes into HEAD after a sync) — that would fabricate an implicit history of "who committed what on the user's behalf, at what moment".

### Also: remote sync produces uncommitted changes with `origin = 'remote_sync'`

This one surprises people often, so it gets its own callout: **changes pulled by remote sync enter the working tree just like the user's own edits**, and do not enter history automatically.

- They count into `status().byOrigin` as `remote_sync` and are **not exempt**: `clean` becomes `false` and `entryCount` grows;
- The next `commit()` commits them along — `commit()` commits **all** uncommitted units in the working tree; there is no subset;
- The author is **this `commit()`'s `authorId`**, not the remote author. v1 deliberately does not forge the remote author's identity;
- So "the working tree suddenly became dirty after a sync" is **normal behavior**, not a defect. To tell who wrote what, read each `diff()` entry's `origin`;
- When a push is rejected, the step that brings the local row back to the remote values also counts as `remote_sync`. If a child branch goes back too, you see these entries when you switch to it, even if you were not on it during the push;
- When the remote deletes a row, the child rows that local foreign keys set to null or delete along with it are included, each with its own entry. The exception is a deletion you first pulled on another branch before switching here: the child rows are then missing from the working tree.

If your UI has an "uncommitted changes" indicator, remember that background sync can light it up.

### Also: data outside version control

By default every business entity is version-controlled. There are only four exception classes; their changes never enter `status()` / `diff()` / `commit()`, and `restore()` never brings them back:

- `SyncType.QueryCache` entities: caches rebuildable from the remote;
- The `remoteId` and audit times (`createdAt` / `updatedAt`) on entity rows: sync and bookkeeping fields that do not express user intent;
- Derived index columns that plugins register on business tables;
- Entities with the change log off (`@Entity({ log: false })`), such as the storage plugin's file metadata: they write no change log, so branches, history, and undo could never see them anyway.

Entities with the change log off may be written in the same transaction as versioned entities; mixing QueryCache entities with the rest in one transaction is rejected (`mixed_versioned_cache_transaction`).

## Capability boundary: writes that bypass the adapter cannot be stopped

Write capture only covers **the write paths that go through the adapter and the adapter's public bulk write methods**. The following **cannot be stopped, and v1 does not promise to stop them**:

- Another process opening the same SQLite file directly and writing;
- Another PGlite instance pointed at the same data;
- Hand-written SQL in DevTools;
- Any external database handle that bypasses `@aiao/rx`.

Such writes do not enter the working tree, do not enter history, are not visible to `status()`, and will make the relationship between the working tree and the main data **silently drift**.

So a database with commit capability enabled has one hard constraint: **business tables may only be written through Aiao**.

That sentence is not a disclaimer footnote — **not pretending to stop something beats not stopping it**. A gate that claims to stop writes but does not makes people treat "no error" as "not bypassed", and the time it is actually bypassed also raises no error.

## Installation

```bash npm2yarn
npm install @aiao/rx-plugin-working-tree
# framework bindings (pick the one you need)
npm install @aiao/rx-plugin-working-tree-angular
npm install @aiao/rx-plugin-working-tree-react
npm install @aiao/rx-plugin-working-tree-vue
```

Peer dependencies: `@aiao/rx`, `rxjs`; the framework bindings additionally need the matching `@aiao/rx-angular` / `@aiao/rx-react` / `@aiao/rx-vue`.

:::info `switchBranch()` also needs the history plugin

The `db.versionManager` used by "Preconditions for switching branches" below is **not mounted by this package**, and it is not in core either — `@aiao/rx-plugin-history` mounts it inside the connection epoch (see [Branch management](../../collaboration/branch.md) and [History and sync extraction](../../migration/history-sync-plugins.md)).

Using only the working tree and commits (`status()` / `diff()` / `commit()` / `discard()` / `listCommits()` / `restore()`) does **not** need it;
to use the two preconditions of `switchBranch()`, install it and `use()` it together:

```bash npm2yarn
npm install @aiao/rx-plugin-history
```

Without it, `db.versionManager` is `undefined` — core provides no fallback.
:::

## Register the plugin

```typescript
import { AiaoRx } from '@aiao/rx';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';

const db = new AiaoRx(config);
db.use(aiaoRxPluginWorkingTree); // ← must run before connect()
await db.connect('sqlite-wasm');

await db.workingTree.enable(); // a migration on an existing database, an idempotent confirmation on a new one
```

To use the two `switchBranch()` preconditions, `use()` the history plugin together — it mounts `db.versionManager`, and this package only adds preconditions on top:

```typescript
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';

db.use(aiaoRxPluginWorkingTree);
db.use(aiaoRxPluginHistory);
```

:::warning
**`use()` must come before `connect()`.** This plugin declares `system` (`AiaoRxSystemContribution`),
so the host must read its entities, initial rows, and migrations before creating tables; a `use()` after `connect()` has already missed table creation,
and core throws on the spot instead of silently skipping.
:::

`db.workingTree` is a **non-optional** member, augmented through `declare module '@aiao/rx'`: this entry only exists when the package is installed; without it, `db.workingTree` is a compile error rather than a runtime `undefined`. When the capability is not enabled it still exists, but every method rejects with `commit_capability_disabled`.

## Enable the capability

`enable()` is **idempotent**: on an existing database it flips the capability bit and adds a root node for every local branch (in one transaction); on a new database it is a confirmation. From then on, this process captures writes into the working tree starting with the next write; the enabling write itself belongs to HEAD, not to the working tree.

```typescript
await db.workingTree.enable();
console.log(await db.workingTree.isEnabled()); // true
```

Calling the other members while disabled throws `WorkingTreeCapabilityDisabledError` (`code: 'commit_capability_disabled'`) — this is "not enabled yet", and the way out is `enable()`; it is a different thing from "enabled but the version does not match" (`UnsupportedAiaoRxSystemVersionError`, the way out is upgrading the client or running a migration).

## Status and changes

### `status()`

Zero arguments — the summary asks "what does the current branch look like now", and the current branch is uniquely determined by the active branch.

```typescript
const status = await db.workingTree.status();
console.log(status.entryCount, status.clean, status.byOrigin);
```

Returns `WorkingTreeStatus`:

| Field                 | Type                         | Description                                                                    |
| --------------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| `branchId`            | `string`                     | The current active branch id                                                   |
| `entryCount`          | `number`                     | Number of uncommitted entries                                                  |
| `clean`               | `boolean`                    | No uncommitted entries                                                         |
| `restoring`           | `boolean`                    | There is an unfinished restore session and the captured revision still matches |
| `conflicted`          | `boolean`                    | There is an unfinished restore session, but the captured revision has diverged |
| `byOrigin`            | `WorkingTreeOriginBreakdown` | Entries broken down by origin; `remote_sync` is **not exempt**                 |
| `activationRevision`  | `number`                     | One of the captured revisions: the branch activation revision                  |
| `headRevision`        | `number`                     | One of the captured revisions: the HEAD advance revision                       |
| `workingTreeRevision` | `number`                     | One of the captured revisions: the working tree revision                       |

All three revision fields are indispensable: they are exactly the three revisions that `commit()` / `discard()` require the caller to capture. Missing one, the caller can never construct a commit that cannot hit `CommitConflict`.

### `status$`: a status stream that follows writes

`status()` is a one-time read. To keep "N changes not pushed" up to date with every write, subscribe to `status$` (US-330):

```typescript
const subscription = db.workingTree.status$.subscribe(status => {
  console.log(status.entryCount, status.byEntity); // byEntity: uncommitted entries per entity
});
```

- It emits once on subscribe. After that it re-reads after every entity write in this database (saves, undo, branch switches, imports, and writes that the gateway forwards from **other tabs on the same database**) and after `commit()` / `discard()` / `restore()` / `importCommits()` / `enable()` called through this entry point. It emits only when the content changed. Several triggers in the same turn are combined into one read.
- It emits a `WorkingTreeLiveStatus`: every field of `status()` plus `byEntity`. The number of uncommitted entries equals `status().entryCount` at the same moment.
- A `commit()` in another tab writes no change log and the gateway does not forward it. This tab catches up on the next write or command.
- On a database without the capability enabled, the stream ends with `WorkingTreeCapabilityDisabledError`. A failed read ends the stream as well. Subscribe again to retry.
- When two connections open the same IndexedDB database, the timing test asserts that a save on one side reaches the other side as a new status within 2 seconds (`packages/rx-adapter-wa-sqlite/src/__tests__/working-tree-status-cross-connection.spec.ts`).

### `branchSummary(baseBranchId)`: a summary of all branches

Reads the head and the number of uncommitted entries of every local branch in one call, plus how many commits each branch is ahead of and behind `baseBranchId` (US-330):

```typescript
const { branches } = await db.workingTree.branchSummary('main');
for (const branch of branches)
  console.log(branch.branchId, branch.headCommitId, branch.entryCount, branch.ahead, branch.behind);
```

- The branch table has no separate name column, so `branchId` is the name. `entryCount` equals `status().entryCount` after switching to that branch.
- Ahead and behind only compare local branches. Comparing with the remote is up to your own protocol.
- Cost: one full read each of the branches, the branch heads and the working tree states. Ahead and behind are computed like git's `paint_down_to_common`, painting down from both heads. The number of commits read is about the number of commits after each branch forked from the base, and does not grow with the length of the shared history. This assumes that a parent commit is not created later than its child. When the clock is set back, a shared commit may be counted as ahead or behind (the same limit git has without generation numbers in its commit graph).

### `diff(options?)`

There is exactly one diff axis: `HEAD ↔ working tree`. There is no `from` / `to` / `ref` argument and no `branchId`.

```typescript
const diff = await db.workingTree.diff({
  granularity: 'transaction', // 'entity' | 'transaction', default 'entity'
  entities: ['Article'], // only look at these entities; an empty array = look at none
  limit: 50, // omit to get everything at once
  cursor: diff.nextCursor // continue paging
});
```

Returns `WorkingTreeDiff`: `branchId`, `baseHeadCommitId` (`null` when the branch has no commits yet), `workingTreeRevision`, `granularity`, `entries` (entity-granularity rows), `transactions` (transaction-granularity groups), `nextCursor` (`null` at the end). The two granularities are mutually exclusive: at entity granularity `transactions` is always an empty array, and vice versa.

`WorkingTreeDiffEntry`'s columns align one-to-one with `CommitChangeSet` — on commit, these units become the change set as-is: `unitId`, `transactionId` (`null` for a single `save()`), `namespace`, `entity`, `entityId`, `operation`, `patch`, `inversePatch`, `origin` (`'local' | 'remote_sync'`).

`patch` / `inversePatch` are in stored form: `bigint` / `binary` columns are wrapped as `{ $rxdbChangeValue: … }`, and encrypted columns are envelope strings. Read the business row when you need the plain value; after a commit, `commitChanges()` returns restored values.

## Commit and discard

### `commit(message, options)`

Commit **all** uncommitted units in the current branch's working tree as one snapshot. Exactly two positional parameters: there is no selection argument and no optional third one. Writing the commit and clearing the working tree happen in one transaction.

```typescript
const status = await db.workingTree.status();

const result = await db.workingTree.commit('Save', {
  expectedBranch: {
    branchId: status.branchId,
    activationRevision: status.activationRevision
  },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision,
  authorId: 'alice',
  operationId: crypto.randomUUID()
});

if (result.ok) {
  console.log('Committed', result.commitId, result.changeSetCount, 'units');
} else {
  // someone else committed first: conflict carries the new revisions; re-read status and retry
  console.warn(result.conflict);
}
```

| Input field (`CommitOptions`, all required) | Description                                                                                                                                                                                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expectedBranch`                            | The active branch **token** at capture time: `{ branchId, activationRevision }` — matching only `branchId` would let the token "match again" after a `main → feature → main` round trip, while the working tree has switched twice in between |
| `expectedHeadRevision`                      | The HEAD advance revision at capture time                                                                                                                                                                                                     |
| `expectedWorkingTreeRevision`               | The working tree revision at capture time                                                                                                                                                                                                     |
| `authorId`                                  | The commit author; lands in the immutable history's `Commit.author`                                                                                                                                                                           |
| `operationId`                               | The caller's operation id; retries of the same logical commit must carry the same value (idempotency key)                                                                                                                                     |

Returns `CommitResult` — the discriminator is `ok`:

- `ok: true`: `commitId` (the new commit id), `changeSetCount` (the number of change units), `headRevision` (the advanced HEAD revision)
- `ok: false`: `conflict` (`CommitConflict`); not one byte of this commit landed

### CAS and `CommitConflict`

The three captured revisions (branch identity, HEAD revision, working tree revision) are the commit's CAS credentials. If any of them mismatches, the commit fails and returns:

```typescript
interface CommitConflict {
  kind: 'working_tree_revision' | 'head_revision' | 'activation_revision';
  expected: number; // the value the caller captured
  actual: number; // the current value read in the transaction
  branchId: string; // the current active branch id
}
```

Failure goes through a **return value, not an exception** — a CAS conflict is the normal exit of concurrent editing, not an error. The way out for all three `kind`s is the same: re-run `status()`, let the user review, and commit again. `conflict` is never stored, and there is no "clear the conflict" API.

### `discard(options)`

Reset the current branch's whole working tree back to the current HEAD. Exactly one required positional parameter (the same `WorkingTreeCredentials`).

```typescript
const status = await db.workingTree.status();

const result = await db.workingTree.discard({
  expectedBranch: {
    branchId: status.branchId,
    activationRevision: status.activationRevision
  },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

if (result.ok) {
  // result.discardedCount: units discarded this time; 0 is a semantic no-op (the working tree was already clean)
} else {
  console.warn(result.conflict);
}
```

After a discard, the business tables equal HEAD row by row: created rows are deleted, changed rows are changed back, and deleted rows are inserted again (many-to-many junction tables and encrypted fields included). The write-back runs in the **same transaction** as deleting the entries and advancing the revision. If any step fails, everything rolls back, and the business tables, the working tree and the revision all stay as they were before the discard. When the working tree is already clean, the call is a real no-op: it issues no write statement and the revision does not grow. For the details and limits of the write-back, see [Discard and restore write back to business tables](#discard-and-restore-write-back-to-business-tables).

Known limitation: suppose a record was pulled on another branch before you enabled commits, and the current branch has not pulled it yet. When the current branch pulls it, the working tree records it as newly created. `discard()` then deletes it on this device, and the next push deletes it on the remote too. To avoid this, on every branch you switch to, pull everything and commit once before you use `discard()`. A commit only covers the current branch and branches created later from its latest state. After that commit, do not use `restore()` to go back to an earlier commit as a whole.

### `listCommits(options?)`

The commit history reachable from HEAD along the complete parent chain on the current branch. Like `status()` / `diff()`, it takes no `branchId`.

```typescript
const page = await db.workingTree.listCommits({
  limit: 20, // max entries from the HEAD end; omit for the whole reachable history
  since: new Date('2026-01-01'), // database time lower bound
  until: new Date('2026-09-01'), // database time upper bound
  entity: 'Article' // only commits that touched this entity
});
```

Returns `CommitLogPage`: `branchId` (always the active branch at read time), `headCommitId` (`null` when nothing has ever been committed), `entries` (**children before parents**: newest first on a linear history), and `shallow` (whether the page is cut at a [shallow boundary](#shallow-import-load-only-recent-history-first)). A database with no commits yet is one page with an empty `entries` — that is a **meaningful emptiness**, not an error.

`CommitLogEntry` is a subset of the `Commit` entity's columns: `commitId`, `parentIds`, `firstParentId` (`null` for the root), `kind` (`'normal' | 'merge' | 'baseline' | 'branch_baseline'`; `merge` is an imported merge commit, the last two are system root nodes, not user commits), `message`, `authorId`, `createdAt`, `changeSetCount`. `operationId` and `contentFingerprint` are deliberately kept out of the history list — the entity is a storage detail, and history immutability does not rely on verbal promises. To exchange commits, use the exchange records with fingerprints from the [export](#import-and-export-remote-commits).

With merge commits, the order is the discovery order of walking back from HEAD level by level (first parent first), corrected into a topological order: a commit is listed only after all of its reachable children, so no ancestor ever comes before its descendants. On a history without merges this is exactly newest first. Once a merge has been seen, `limit` walks the whole reachable graph before cutting. A linear history still stops as soon as `limit` commits are collected.

> History ≠ the whole `rx_commit` table: commits lost to CAS failures and nodes left behind by deleted branches still have their rows, but no ref points to them.

### `commits$`

Emits one `WorkingTreeCommitEvent` (`{ commitId, branchId }`) synchronously whenever `commit()` **actually wrote a new commit**. The emission happens after the transaction committed but before `commit()`'s Promise resolves, so after `await commit()` subscribers have definitely received it, and `listCommits()` inside a callback definitely reads that `commitId`.

```typescript
db.workingTree.commits$.subscribe(({ commitId, branchId }) => console.log(branchId, commitId));
```

- **Does not emit**: `ok: false` (credential conflict / CAS failure), thrown errors, an idempotent replay with the same `operationId` (which also returns `ok: true`), `enable()`'s baseline, `restore()` / `discard()`, commits brought in by `importCommits()` (they come from the server, and upload logic receiving them again would be an echo). Judging only by the return value would count idempotent replays twice.
- The payload only has these two correlation keys; read the landed truth with `commitId` through `listCommits()` for message, author, etc.
- A subscriber that throws does not affect `commit()`'s return value or other subscribers.
- Not gated by the capability gate: you can subscribe on a database without commit capability enabled; it just never emits. The stream never `error`s and never `complete`s.

[`@aiao/rx-plugin-replay`](../rx-plugin-replay/README.md) relies on it to write commit markers on the recording timeline.

## Restore a historical version

### `restore(target, options)`

Bring the business tables back to the data of a reachable historical commit, and write the difference from HEAD into the current working tree as **new uncommitted changes**. **Exactly two required positional parameters**, shaped like `commit()` — if `options` were optional, "read the revisions internally when omitted" would become a legal usage, and internally-read values always equal the current values, so the CAS would always hit.

```typescript
const status = await db.workingTree.status();

const result = await db.workingTree.restore(
  { commitId: 'commit-abc' }, // no entities = every row that differs from HEAD
  {
    expectedBranch: {
      branchId: status.branchId,
      activationRevision: status.activationRevision
    },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  }
);
```

After a restore, the business tables hold the data of the target commit, and the difference from HEAD is recorded as ordinary entries: a row the target has and HEAD does not is an insert, the reverse is a delete, and a row that both have with different values is an update (it carries only the fields whose values differ). The write-back to the business tables, the entries and the session are stored in the **same transaction**, and a failure on the way rolls everything back. When the full difference is empty (the target is HEAD, or rows were changed and changed back between the two commits), the call is a no-op: no session, no revision bump, and not one row written to the business tables.

`target.entities` can name only some of the rows (all three segments `{ namespace, entity, entityId }`): only these rows return to the target's data, and all other rows stay at HEAD. This does not conflict with "`commit()` cannot pick a subset". The direction is the opposite: here you pick **which rows to restore**. Once written, they are part of the whole working tree like hand-written changes, and the next `commit()` commits everything as usual.

Returns `WorkingTreeRestoreResult`, the discriminator is `ok`:

| Exit                                       | Meaning                                                                                                                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok: true`                                 | `restoredCount` (entries written into the working tree, that is, the number of business table rows that differ from HEAD), `sessionId`, `workingTreeRevision`; `0` is a no-op                   |
| `ok: false, reason: 'conflict'`            | One of the three captured revisions mismatched; carries `conflict`, same shape as `commit()`                                                                                                    |
| `ok: false, reason: 'dirty_working_tree'`  | The working tree is not clean — `commit()` or `discard()` first                                                                                                                                 |
| `ok: false, reason: 'incompatible_schema'` | An entity this client does not recognize is on the replay path; carries `incompatible` (first incompatible node, replay direction, entity and version manifest, **no patch contents**)          |
| `ok: false, reason: 'unreachable_target'`  | The target commit is unreachable from the current HEAD                                                                                                                                          |
| `ok: false, reason: 'side_branch_target'`  | The target commit is only on a side branch brought in by a merge commit: it is in the history, but the data of this branch cannot be rolled back to it along the first-parent chain (see below) |

On a branch whose history was imported shallowly there is one more cause, `beyond_shallow_boundary` (see [Shallow import](#shallow-import-load-only-recent-history-first)).

Every rejection goes through a **return value**, not an exception: these are everyday paths a user hits by casually clicking the wrong history entry, not "the database is broken". On rejection, the persisted state is **byte-for-byte unchanged**.

The compatibility precheck runs **before any persistent write** and covers **every** node on the entire replay path — not just the target node: what actually gets read and applied is the inverse patch of every node between HEAD and the target, and if any node in between references an entity this client does not recognize, the materialized result is already wrong even if the target node itself is clean. The target node's own units are not read, so they are not part of the precheck.

**The replay path only follows the first-parent chain.** The ChangeSet of every commit is the delta against its **first parent** (merge commits included), so the business tables at HEAD equal "root + every ChangeSet on the first-parent chain", and going back to the target means undoing along that chain. A side branch brought in by a merge commit never landed on the business tables of this branch directly. Its effect is already folded into the delta of the merge commit, and undoing it would undo it twice. A target on a side branch is therefore rejected separately as `side_branch_target`. To get that data: when the commit has a fork point (it was committed on some branch of this database), create a branch from it with `createBranchFromCommit()`. A commit that was imported and stored only as a side branch has no fork point, and the server has to handle it. The commit view of read-only checkouts follows the same rule (the `reason` of `WorktreeUnavailableError` has the same name).

### Discard and restore write back to business tables

`discard()` and `restore()` both change the working tree first (delete the entries / write the difference entries), then bring the business tables to "HEAD + entries" in the same transaction. This step is a registered trusted write (#13 / #14 in the epic-006 registry of trusted call sites). Four things to know:

- **The write-back enters the change log.** It is an ordinary write on the current branch. Switching branches undoes and replays by the change log, so if you switch away after a discard or restore and switch back, you still read the data after the write-back. The sync plugin pushes it to the remote. It is one step on the undo stack: undoing a discard brings the drafts back, and the changes brought back enter the working tree again. Like any new write, it also clears the redo stack.
- **The write-back itself does not enter the working tree.** The command writes the entries itself and the write-back is not captured again, so `entryCount` and the revision only follow the command.
- **Entries from remote sync are reverted too.** The working tree makes no exception by origin (changes with `origin = 'remote_sync'` are discarded as well). The revert is also pushed to the remote, which overwrites that remote change with the local HEAD value. If you do not want this, `commit()` before you discard.
- **Bookkeeping fields are not written back.** `remoteId` and the audit times (`createdAt` / `updatedAt`) are not under version control. Rows that are changed back keep their current values, and `updatedAt` becomes the moment of the write-back. `createdBy` / `updatedBy` and fields declared read-only cannot be written back by an UPDATE (the same holds for undo and branch switching). Rows that are inserted again are taken from HEAD as a whole.

Writable checkouts take the same path: the write-back lands in that set of shadow tables and is recorded under the branch it holds. No table of the main checkout is touched.

> In 0.0.28 and earlier, `discard()` only cleared the working tree and the business tables kept their values, and `restore()` only wrote entries and left the business tables alone. For the upgrade, see the [migration guide for discard and restore](../../migration/working-tree-discard-restore.md).

### `restoreSession()`

The current branch's unfinished restore session; `null` when there is none. Like `status()` / `listCommits()`, it takes **no `branchId`** — the session always belongs to the current active branch.

```typescript
const session = await db.workingTree.restoreSession();
// { id, branchId, targetCommitId, status } | null
```

The session is **a database row, not an in-memory field**: after cross-tab and refresh, "which commit this restore came from" must still be answerable.

"Does this restore still hold" is not answered by this entry point; that is `status()`'s two bits:

- `restoring: true` — there is an unfinished session and the captured revision still matches;
- `conflicted: true` — there is an unfinished session, but the captured revision has diverged.

A `conflicted` session is **not** an empty session: it still occupies the unique index and still blocks the next restore.

## Preconditions for switching branches

### `db.versionManager.switchBranch(branchId, options?)`

Switching branches lives on `db.versionManager`, not on `db.workingTree` — branches belong to `@aiao/rx-plugin-history`, and the working tree only **adds two optional preconditions** on top.

Therefore every line of this section assumes the history plugin is installed: without `use(aiaoRxPluginHistory)`, `db.versionManager` is `undefined`, and the error is reported on the line reading that slot — unrelated to the preconditions.

```typescript
// unconditional switch: byte-for-byte identical to not having this plugin installed
await db.versionManager.switchBranch('feature');

// the current branch must be clean, otherwise throws WorkingTreeDirtyError
await db.versionManager.switchBranch('feature', { requireClean: true });

// the activation generation must match, otherwise throws StaleActiveBranchError
await db.versionManager.switchBranch('feature', {
  expectedActivationRevision: status.activationRevision
});
```

| Field                        | Description                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `requireClean`               | Omitted / `false` = no opinion; `true` refuses the switch when the current branch is not empty |
| `expectedActivationRevision` | When provided, refuses the switch if the activation generation does not match the database's   |

Both fields are **optional**, and **not passing means not passing**: when no condition is given, this path issues not a single statement — it is not "read then ignore". `requireClean: false` and omitting it are the same thing.

**Rejection goes through an exception, not a return value** — exactly the opposite of `commit()` / `restore()`, because at that moment the branch **did not switch at all**, and there is no result to hand to the caller:

```typescript
import { WorkingTreeDirtyError } from '@aiao/rx-plugin-working-tree';

try {
  await db.versionManager.switchBranch('feature', { requireClean: true });
} catch (error) {
  if (error instanceof WorkingTreeDirtyError) {
    // error.branchId / error.entryCount: "2 uncommitted changes left on main; commit or discard first"
  }
}
```

v1 has **no automatic stash and does not carry a dirty working tree across branches**: the working tree belongs to a branch; after switching, what you see is **that** branch's working tree.

The other precondition is not controlled by `requireClean`: **the target branch's commit graph must be complete**. It is judged and thrown separately, and `requireClean: false` cannot turn it off — otherwise the history subsystem's replay path could switch into a history that cannot be replayed.

## Create a branch from a commit

### `createBranchFromCommit(branchId, commitId, options?)` and `checkBranchFromCommit(commitId, options?)`

Create a branch from a commit in the current branch's history (US-314 phase A), synonymous with git's `git branch <name> <commit>`: the new branch's HEAD is that commit, sharing the history before it with the original branch; the working tree is empty; switching to it reads the business tables exactly as they were when that `commit()` finished. The current branch does not move by one cell, and its uncommitted changes stay put.

**It only creates, it does not switch** — GitHub Desktop's "Create branch from commit" checks out the new branch after creating it; that step is the caller's next `switchBranch()`:

```typescript
const check = await db.workingTree.checkBranchFromCommit(commitId);
if (!check.ok) {
  // check.reason: 'unreachable_target' | 'beyond_shallow_boundary' | 'fork_point_unknown' | 'history_rewritten'
}

const result = await db.workingTree.createBranchFromCommit('fix/login', commitId);
if (result.ok) {
  await db.versionManager.switchBranch(result.branch.id, { requireClean: true });
}
```

`checkBranchFromCommit()` writes nothing and lets the UI ask once before asking for a name; the database may have changed between the two calls, so `createBranchFromCommit()` re-judges. Rejections go through the **return value**:

| `reason`             | Meaning                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unreachable_target` | The commit is not on the current branch HEAD's reachable parent chain — same name and meaning as `restore()`                                                                   |
| `fork_point_unknown` | The commit has no recorded fork point: commits from before the fork point table existed, or the baseline written when a metadata-only branch first materialized                |
| `history_rewritten`  | There has been an undo or redo after the commit, changing the change log segment the new branch would inherit; switching to it would no longer read the data as of that commit |

On a branch whose history was imported shallowly there is one more cause, `beyond_shallow_boundary`, with the same name and meaning as in `restore()` (see [Shallow import](#shallow-import-load-only-recent-history-first)).

**When the branch the commit was made on has been deleted**: as long as the commit is still in the history of the source branch (the current branch by default), for example because it was imported with `importCommits()`, you can still create a branch from it. The plugin looks through the source branch's change log for the point where the data is identical to that commit, and the new branch forks there. If there is no such point the call is rejected, so you never get a branch whose data does not match the commit:

- If the imported changes were undone, the reason is `history_rewritten`; after a redo the branch can be created again.
- If the commit is reachable only through the side branch of a merge, the reason is `fork_point_unknown`.
- If a commit **imported** after it changed an encrypted column, the reason is also `fork_point_unknown`: importing produces new ciphertext, and without decrypting it there is no way to tell whether the value is the same.

When the capability is not enabled, the commit graph is corrupted, the branch id is unavailable, or a branch with that name already exists locally / remotely, it **throws** — same wording as `createBranch()`.

**Branching from a commit on an inactive branch**: `options.sourceBranchId` names the branch reachability is judged against (default: the active branch). The commit must be reachable from that branch's HEAD along all parent chains, and the corruption guard and shallow boundary are judged on it too; a missing source branch throws. After a pull imports remote commits into the inactive main-line mirror (see [import into an inactive branch](#importcommitstobranchbranchid-commits-options-import-into-an-inactive-branch)), a working branch can be created from its new head without switching there first (US-332):

```typescript
const created = await db.workingTree.createBranchFromCommit('work-2', landedHead, { sourceBranchId: 'main' });
if (created.ok) await db.versionManager.switchBranch(created.branch.id);
```

The fork point is recorded in the same transaction as the commit (`rx_commit_fork_point`): the new branch hangs on the branch the commit belongs to, forking at the change where it stopped; data is folded out of the change log along the lineage. Two points are consistent with how switching branches behaves today — keep them in mind:

- **Writes that do not enter the change log come along**: pulls after the commit, and expiry cleanup writing business tables with triggers off, are not undone by the switch, so the new branch carries them too.
- **Undoing changes before the fork point on the parent branch afterwards** changes the new branch's data along with it, just like any child branch.

## Import and export remote commits

Write the commits sent by the server into a local branch **as they are**: commit id, parent chain, kind, author, message, time and content fingerprint do not change, and the branch head fast-forwards to the last imported commit. The next local `commit()` continues with that commit as its parent (US-319). The export side hands out the same kind of record: one device exports, and once the server has accepted the commits, another device imports them unchanged. The push protocol, the server and the authoritative decision are not part of this plugin. The platform implementation on Supabase is "remote exchange of the commit graph" in [`@aiao/rx-plugin-team`](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md) (US-321: uploads go through a command entry point that does a compare-and-swap on the expected head and checks the parent chain, the author and the content fingerprint; downloads are paged, parents before children, and go straight into `importCommits()` of this section). If you write your own server, you do not have to rewrite the checks and the fingerprint computation, see "Server side: the `./exchange` subpath" below.

### `importCommits(commits, options)`

```typescript
const status = await db.workingTree.status();
const result = await db.workingTree.importCommits(batchFromServer, {
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});
if (!result.ok) console.warn(result.reason);
```

Signature: `importCommits(commits: readonly CommitExchangeRecord[], options: CommitImportOptions): Promise<CommitImportResult>`. `CommitImportOptions` is the three captured revisions, the same set as for `discard()` / `restore()`. The compare-and-swap on HEAD uses `expectedHeadRevision`.

**Shape of the batch** (anything else is `invalid_batch`):

- **Topological order**: each parent of a commit is either already in this database or earlier in the batch.
- **The last commit is the new head**, and every other commit is an ancestor of it (along all parent chains).
- **All parents must be present**: when the second parent of a merge commit (the head of the task branch that was merged) is not stored locally, it must come earlier in the same batch. If it is missing, the whole batch is rejected (`missing_parent`). "Shallow" parents are not accepted: the corruption guard treats a reachable parent chain that points at an unreadable commit as corruption, so accepting a shallow parent would write that corruption yourself.
- Each record follows its kind: `normal` has at most one parent, needs an author and a message, and has at least one unit; `merge` has two or more distinct parents, needs an author and a message, and may have no units (a merge that only records ancestry); `baseline` / `branch_baseline` have no parents, no author and no units.

**How the fast-forward is decided**: walk back from the new head along the **first-parent chain**.

1. The walk reaches the current head: the commits after the current head are applied to the business tables in order, and the branch head fast-forwards to the new head.
2. The walk reaches the root without meeting the current head: accepted only when the current branch is an **empty branch**. That means HEAD is empty (no root yet) or is a system root node (the baseline written when enabling, or the branch baseline written when creating a branch), and the version-controlled business tables of this branch have no rows at all. This is what the first import on a second device looks like: the chain starts from the server's root, and the local baseline is replaced. The root of the chain stands for the empty state, so **the first device must enable the capability on an empty database** (`enableIfEmpty()`). Otherwise the existing data under its baseline is in no commit, and other devices do not get it after an import.
3. Neither: if the new head is already in the history of the current branch (the same batch imported again, or local commits made after an import), the call succeeds and does nothing. Otherwise it is `not_fast_forward`.

**The fast-forward only follows the first-parent chain**: when the current head is an ancestor of the new head only through a **non-first parent**, the result is also `not_fast_forward`. The server has to create the merge commit with this device's current head as the first parent, and its ChangeSet is the delta of the merge result against that first parent (the same as `git diff M^1 M`). When two devices commit concurrently and the server combines them into one merge commit, only the device whose head is on the first-parent side can fast-forward directly. The other device can converge as well without rewriting history: create another branch from the fork point of the two lines with `createBranchFromCommit(newBranchId, forkCommitId)`, `switchBranch()` to it, and import the same batch again (the fork point is on the first-parent chain of the merge commit). Then keep working on the new branch. The conformance suite has a case for this recovery path.

**Pre-image check**: before anything is applied to the business tables, every unit to apply is walked through in memory in first-parent order, and the row as it was before that unit is checked. For `insert` the row must not exist. For `update` / `delete` the row must exist, and every compared column covered by `inversePatch` must equal its value at the moment the unit is applied. "At the moment the unit is applied" means the business tables before the import plus all units earlier in the batch, so the pre-image of a later commit is compared with the row after the earlier commit was applied. If any unit does not match, the whole batch is `precondition_mismatch` and nothing is written. When the server computed the delta from data that differs from this device, applying it would raise no error (an UPDATE / DELETE that matches nothing is silent, and an UPDATE on an old value produces a combination nobody has ever seen), and the two devices would silently diverge from then on. The compared columns are the tracked business columns. The following are not compared:

- bookkeeping fields (`remoteId` / `createdAt` / `updatedAt`) and derived index columns registered by plugins, the same rule by which the capture layer treats them as untracked;
- readonly columns (`createdBy` / `updatedBy` and columns declared read-only): an applied UPDATE does not write them, so they do not converge with the remote on the importing device anyway;
- encrypted columns: the envelope contains a random number and is encrypted again when applied, so it is never equal byte by byte; comparing plaintext needs decryption, and an envelope from another device cannot be decrypted here (such an import throws while applying and rolls back as a whole).

Unknown columns count as a mismatch. Business rows are brought to the same scale as the units by column type before comparing: booleans accept `0` / `1`, times are compared in milliseconds, `bigint` as decimal text, bytes as hex, and JSON columns by deep comparison after parsing. When the server builds a merge commit, `inversePatch` must hold the values of the first parent's data.

**Merge commits** are stored with `kind: 'merge'`. The new commits on the first-parent chain (merge commits included) apply their ChangeSets to the business tables in order. Commits on side branches are only stored as history nodes and do not touch the business tables.

**Idempotency**: identity is decided only by id and content fingerprint. A commit that is already stored with the same fingerprint is skipped (the local time is kept, history is not rewritten). A stored commit with a different fingerprint is `commit_id_conflict`. The time is not part of the fingerprint, and not part of this decision either. Whether a stored commit has landed on the business tables of **this branch** is decided by reachability: when a commit made on another branch is fast-forwarded into the main line by the server, its ChangeSet is still applied on this branch.

Returns `CommitImportResult`. Every rejection is a **return value**, and the persisted state is byte-for-byte unchanged:

| Exit                                         | Meaning                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok: true`                                   | `headCommitId`, `headRevision` (plus one when a fast-forward happened), `importedCount` (new nodes written), `appliedCount` (commits applied to the business tables); both counts at `0` mean a no-op                                                                                                          |
| `ok: false, reason: 'conflict'`              | One of the three captured revisions mismatched, or the CAS on HEAD failed; carries `conflict`                                                                                                                                                                                                                  |
| `ok: false, reason: 'not_main_checkout'`     | Mounted on a writable checkout; only the main checkout syncs                                                                                                                                                                                                                                                   |
| `ok: false, reason: 'dirty_working_tree'`    | The working tree has uncommitted entries or an unfinished restore session: `commit()` or `discard()` first                                                                                                                                                                                                     |
| `ok: false, reason: 'invalid_batch'`         | The batch has the wrong shape; carries `problem` (`empty_batch` / `invalid_commit_id` / `duplicate_commit` / `invalid_kind` / `invalid_parents` / `invalid_message` / `invalid_author` / `invalid_created_at` / `invalid_units` / `invalid_unit` / `not_topological` / `unreachable_from_head`) and `commitId` |
| `ok: false, reason: 'unsupported_entity'`    | Carries `problem`: `unregistered` (this client has not registered the entity), `untracked` (not under version control) or `synced` (pushed by the general sync, see below); also carries `commitId` / `namespace` / `entity`                                                                                   |
| `ok: false, reason: 'fingerprint_mismatch'`  | The fingerprint computed from the content of a commit differs from the one it declares; carries `commitId`                                                                                                                                                                                                     |
| `ok: false, reason: 'commit_id_conflict'`    | This database already has a commit with the same id and different content; carries `commitId`                                                                                                                                                                                                                  |
| `ok: false, reason: 'missing_parent'`        | A parent of a commit is neither in this database nor earlier in the batch; carries `commitId` / `parentId`                                                                                                                                                                                                     |
| `ok: false, reason: 'not_fast_forward'`      | The current head is not on the first-parent chain of the new head, and the current branch is not an empty branch; carries the `headCommitId` at that moment                                                                                                                                                    |
| `ok: false, reason: 'precondition_mismatch'` | The row before a unit to apply does not match the local business row (see "Pre-image check" above); carries `commitId` / `unitId` / `namespace` / `entity` / `entityId` / `operation`, no field values                                                                                                         |

These **throw** instead of returning: the capability is not enabled, the commit graph is corrupted, an encrypted column contains plaintext (`CommitEncryptedAtRestError`, the same gate as for local commits), a patch has a value that cannot be stored in a JSON column, and a failure while applying to the business tables (a storage constraint, an encrypted envelope that cannot be opened). The last kind rolls back in the same transaction and leaves not one byte behind.

**The write to the business tables** is a registered trusted write (#15 in the epic-006 registry of trusted call sites, through the projection rewrite). Three things to know:

- **Imported changes do not enter the working tree**: it is clean before and after. The imported commits are commits already.
- **It writes with triggers on and enters the change log**: switching branches undoes and replays by the log, so if you switch away after an import and switch back, you still read the imported data. Branch comparison, merge preview and branches created from an imported commit read the log as well. The whole import is one step on the undo stack. Undoing it takes the business tables back to before the import, and the reverted changes become uncommitted entries against the new HEAD.
- **Import and the general entity sync cannot be used on the same entities**: to the sync plugin, these change log rows are local changes waiting to be pushed, and they would be pushed back as local edits. The import therefore refuses to write any entity that is pushed through the changelog (sync type `full` / `filter`, reported as `unsupported_entity` / `synced`). Configure entities that are exchanged by import as not synced (`SyncType.None`).

Two more limits:

- **Encrypted columns**: an envelope is bound to the keyring identity (kid) of the database that wrote it, and the same key has two different kids in two databases. Another device cannot open the envelope on import, so applying to the business tables throws and everything rolls back. Exchanging encrypted columns between devices needs a shared keyring first, which is outside the scope of this plugin.
- **Across backends**: units are in the stored form of the device that wrote them (how booleans and dates are written in JSON differs by backend). When they are applied to the business tables, the local adapter converts them by column type.

#### Commits that swap unique values cannot be imported

When several rows in one commit swap, rotate, or pass along a unique value, other devices can still import it, and so can a brand-new device. A commit cannot be imported when it swaps or rotates values on a unique index that a composite foreign key references, and:

- none of the columns can take a temporary value, for example they are all enum or boolean columns, or a CHECK rejects temporary values;
- or the column that could take one is also in another referenced unique index, and the values on that index do not change this time;
- or one of the records in the swap is being deleted;
- or the foreign key references the same table, for example departments that store their parent by code;
- or another record that follows them breaks one of its own constraints, for example a CHECK on the child that rejects the temporary value;
- or the same commit also attaches a child to a value that changed hands, and the commit contains pulled changes or was written by version 0.0.32 or earlier, so it is not clear whether the child should follow its old parent or belong to the record that took over the value.

When the foreign key references the same table, a commit without a swap can fail to import too, for example when a department changes its code and gives the old code to its parent. Avoid it or work around it in the same way as a swap.

PGlite has one more case: the device has records that are not in the commit, for example in a table that is not versioned, and they reference the old values with `onUpdate: RESTRICT`. Clear those references or point them somewhere else, import, then set them back. No detour is needed.

When a commit cannot be imported, `importCommits()` throws `AiaoRxUniqueHandoverError`, writes nothing from the batch, and leaves the database as it was before the import. Until that commit gets in, none of the later ones can either. The device that creates the commit gets no warning.

**To avoid it:** commit twice. Change all the affected rows to temporary values and commit, then change them to the final values and commit again. Saving the temporary values without committing does not help: a commit only holds the last state of each row.

**If such a commit already exists:** importing into an inactive branch does not write business tables, so you can go around it. On a device that already has data, follow these steps. On a brand-new device, skip step 2.

1. Create a temporary branch from the branch you want to import into, and switch to it.
2. On the temporary branch, change all the affected rows to temporary values and commit.
3. Import into the original branch with `importCommitsToBranch()`, then switch back to it. The data has the final values, and you can delete the temporary branch.

If the import failed because it was not clear which parent a child belongs to, check the children after the detour. Every step succeeds, but a child may end up under the record that took over the value, and you have to move it back.

```typescript
const trunk = (await db.versionManager.getCurrentBranch()).id;
await db.versionManager.createBranch('import-detour');
await db.versionManager.switchBranch('import-detour');
// If the device already has data: change the affected rows to temporary values here, save, and commit()

const { branches } = await db.workingTree.branchSummary(trunk);
const { headRevision } = branches.find(branch => branch.branchId === trunk)!;
await db.workingTree.importCommitsToBranch(trunk, batchFromServer, { expectedHeadRevision: headRevision });
await db.versionManager.switchBranch(trunk);
await db.versionManager.removeBranch('import-detour');
```

Earlier versions are affected more widely. Upgrade the importing device to 0.0.33, and these existing commits can be imported without being committed again:

- **0.0.32:** on an index that a composite foreign key references, swaps and rotations cannot be imported. On an index declared with an expression, a generated column, `method` or `dialects`, swaps, rotations and some rename chains cannot be imported.
- **0.0.31:** with an ordinary unique index, swaps and rename chains may also fail to import, and the error is the database's own unique violation.

### Shallow import: load only recent history first

When a database with a long history is opened for the first time, it does not have to download every commit of the main line (US-329). Pass `shallow` to the import:

```typescript
const result = await db.workingTree.importCommits(recentCommits, {
  ...credentials,
  shallow: {
    parentId: boundaryParentId, // the parent missing from the earliest commits of the batch; it is not downloaded
    rows: boundaryRows // the data at that commit: one insert unit per version-controlled row (stored form)
  }
});
```

- **Why `rows` is needed**: the ChangeSet of a commit is the delta against its first parent. When only recent history is imported, the business tables need a starting point. The server sends the data at the commit just outside the boundary together with the batch, and it is applied first only when the fast-forward chain starts at the shallow boundary (the target branch is empty at that moment).
- **`rows` follows the same shape rules as the units of a commit** (an insert only has `patch`, an update has both patches, a delete only has `inversePatch`, and each of the nine columns stays within its value range). If it is not an array or one unit does not fit, the whole batch is `invalid_batch` (`problem` is `invalid_units` / `invalid_unit`, `commitId` is `null`) and not one row is written. Deepening does not apply `rows`, but still checks their shape.
- **Shallow boundary**: commits in the batch whose parent is `parentId` are registered as shallow boundaries (system table `rx_commit_shallow`, primary key is the commit id, local state that is not synced). Walking the commit graph, the corruption guard, `listCommits()` and reachability checks all stop at a boundary commit and do not treat the unreadable parent as corruption. You can then commit, switch branches and import new commits as usual.
- **Any other missing parent still rejects the whole batch** (`missing_parent`). Without `shallow`, the behavior is exactly the same as before.
- **The `shallow` flag of `listCommits()`** is `true` when the page contains a boundary commit, which means earlier history has not been downloaded.
- **Going past the boundary**: when the target of `restore()`, `checkBranchFromCommit()` or `createBranchFromCommit()` is a commit this database does not have, and the history of the current branch is cut at a shallow boundary, the call returns `beyond_shallow_boundary` and writes not one row.
- **Deepening**: importing a batch whose head is exactly the parent of a boundary commit is a deepening. It only writes commit nodes; the branch head, the business tables and the working tree do not move (`appliedCount: 0`). Boundary commits whose parents are now present are removed from the boundary. For commits of this batch whose parents are still not downloaded, pass `shallow: { parentId, rows: [] }` to make them the new boundary. After deepening down to the root, `shallow` of `listCommits()` is `false` again.
- `importCommitsToBranch()` accepts the same `shallow` option.
- How the sending side picks the boundary and computes the data at the boundary is up to your own protocol.

### `importCommitsToBranch(branchId, commits, options)`: import into an inactive branch

To pull the main line you do not have to "switch to the main-line mirror → import → switch back". This method imports remote commits into a branch that is **not currently active**, and neither the active branch nor the business tables move (US-332).

```typescript
const { branches } = await db.workingTree.branchSummary('main');
const trunk = branches.find(branch => branch.branchId === 'main')!;
const result = await db.workingTree.importCommitsToBranch('main', page.commits, {
  expectedHeadRevision: trunk.headRevision
});
```

- **Only the head and the change log of the target branch advance**: the commit nodes are stored as usual. For every new commit on the first-parent chain, its units are written as change log rows under the target branch. The business tables do not move by one row, and the replay brings the data in when you switch to the target branch.
- **No switch during the pull**: saves through the ordinary write entry points land on the active branch, never on the target branch. Live queries do not see imported content that has not reached the business tables yet.
- **The checks are the same as for `importCommits()`** (batch shape, content fingerprint, fast-forward, entities, pre-image). For the pre-image, the row on the target branch is computed from the business tables plus the delta of switching to the target branch.
- **There is only one captured revision**, `expectedHeadRevision` (`headRevision` from `branchSummary()`, or `headRevision` from the result of the last import). The working tree of the target branch must be clean.
- **Rejections are return values**, with one more cause, `branch_checked_out`: the target is the active branch or is held by a writable checkout. Use `importCommits()` for that branch. A missing target branch throws.
- **Undo**: the whole import is one step on the undo stack of the target branch. If you undo it after switching to the target branch, the business tables go back to before the import, as with `importCommits()`, and the reverted changes become working tree entries.
- **Create a branch from the new head afterwards**: `createBranchFromCommit(newBranchId, headCommitId, { sourceBranchId })` checks reachability on the target branch, so you do not have to switch to it first. The import records the fork point of every commit, and after switching to the new branch you read the data after the import (see [Create a branch from a commit](#create-a-branch-from-a-commit)).
- `useWorkingTree()` wraps it under the same name in all three frameworks, and the result goes into `importCommitsToBranchState`. It does not re-read the `status()` of the current branch. If the branch list has been read, it is read again.
- Comparison: `benchmarks/node/working-tree/import-to-branch.bench.ts` (`pnpm nx run benchmarks:bench-import-to-branch`) compares the time of the two approaches with 10,000 records and 100 versions behind, and checks that the working tree of the main-line mirror stays empty during the pull.

### `exportCommits(options?)`

```typescript
const page = await db.workingTree.exportCommits({ afterCommitId: lastAcceptedByServer });
if (page.commits.length > 0) await uploadToServer(page.commits);
```

Signature: `exportCommits(options?: CommitExportOptions): Promise<CommitExportPage>`. It selects the commits reachable from HEAD of the current branch along all parent chains, minus those reachable from `afterCommitId` (git's `after..HEAD`). Merged side branches are included. Without `afterCommitId` it returns the whole reachable history (for the first upload, root node included). `afterCommitId` does not have to be on the current branch, but it must be a commit in this database, otherwise the call throws: exporting from the start would upload the whole history again.

`CommitExportPage` carries `branchId`, `headCommitId`, `headRevision` and `commits`: **parents before children** (the reverse of `listCommits()`). The last one is HEAD, and the page can be used unchanged as an import batch on another device. The corruption guard runs first, so a history that fails the check is never sent out. `commits$` only tells which commit was just made, and `commitChanges()` returns decoded details (`bigint` does not survive JSON, and the fingerprint cannot be computed from them), so use this method for uploads.

### Adding a field when you exchange commits

Values that an application migration writes belong to no commit and are not exported. To backfill a new field during an upgrade, wait for `connect()` to finish, write the values, then commit; see [Backfilling a new column after connecting](../../migration/schema.md#backfilling-a-new-column-after-connecting). Make the new field nullable, or required with a constant default. If it is required without a default, or defaults to the current time, a brand-new device fails to import the history from the start. Once a constant default is released, do not change it, and do not add a default to a nullable field later. Otherwise a brand-new device fails to import with `precondition_mismatch`.

If you have already released a required field without a default, the fix depends on how the existing rows got their values:

- **A migration filled every row with the same value**: give the field that value as its constant default, and leave it required or nullable as it is. Brand-new devices can then import. For a device that failed to import, it depends on the version that created its database: if the field was required in that version, simply import again; if it was already nullable and still had no default, the device needs a new `dbName`, or its old database deleted, before importing again. If the database was created before the field existed, it depends on how the field is declared now: if it is still required, simply import again; if it is nullable now, replace the database as well. Push any unpushed changes before you replace the database.

  There is one case where a database created while the field was required has to be replaced too: you made the field nullable later, and somewhere in the history someone cleared it. The column in the old database still does not accept an empty value, so `importCommits()` throws the database's not-null constraint error and writes nothing from the batch. To keep the database, relax the old column in a migration, see below.

  If you released a nullable version in between and a device imported the history on that version, its old rows are empty. Together with the default, release a migration that fills the empty rows with the same value; rows that users left empty on purpose are filled too. If someone has already changed this field in those rows, or deleted those rows, keep the field nullable and give it no default. If that also happened on an older device, there is no way for a brand-new device to import the history from the start.

- **The values were written and committed after connecting**: make the field nullable and give it no default. Databases created from then on can import. A device that failed to import also needs a new `dbName`, or its old database deleted, before importing again. Here too, push any unpushed changes before you replace the database.
- **A migration gave each row a different value**: if any of those rows was changed or deleted later, there is no way for a brand-new device to import the history from the start.

**If you make a required field nullable, relax the old column in the same release, whether or not an import has failed**; see [Making a required field nullable](../../migration/schema.md#making-a-required-field-nullable). If the field has a constant default, put the default on the column too, as described there. Otherwise, databases created while the field was required still have a column that does not accept an empty value, and those devices cannot import a history in which someone left the field empty. Once the column is relaxed, a database that failed to import because the field was required does not have to be replaced: simply import again.

### Removing a field when you exchange commits

Keep a field that you no longer use declared in the entity for good, and do not drop its column in a migration. Leave a nullable field unused. Keep a required field required and give it a constant default, so that the platform fills it in for new rows.

A commit records the value before each change, and an import checks every one of them. A device whose entity no longer declares the field does not recognise it: if a single commit in the history changed the field, or deleted a row that was written while the field existed, the import fails with `precondition_mismatch`, and trying again gives the same result. Brand-new devices get no data at all, and devices that are a few commits behind cannot catch up.

If you have already released a version without the field, declare it again and release another version. A field that was nullable stays nullable. A field that was required stays required, with a constant default; do not make it nullable at the same time. If the field already had a constant default, declare the same default again, whether the field is nullable or required:

- If the column is still there, importing continues as usual.
- If the column was dropped with `dropColumn`, brand-new devices can import. A device that was behind has lost the old values, so it needs a new `dbName`, or its old database deleted, before importing from the start.
- A device that was first installed while the field was gone never had the column, so the old values were never stored. If it has already imported part of the history, it also needs a new `dbName`, or its old database deleted, before importing from the start.

Push any unpushed changes before you replace the database.

### The exchange record `CommitExchangeRecord`

| Field                | Description                                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commitId`           | Commit id; used unchanged as the local id after import                                                                                                                                                      |
| `parentIds`          | All parents, in order: item 0 is the first parent, and the ChangeSet is the delta against it                                                                                                                |
| `kind`               | `'normal' \| 'merge' \| 'baseline' \| 'branch_baseline'`                                                                                                                                                    |
| `message`            | Stored as it is, not trimmed                                                                                                                                                                                |
| `authorId`           | Required for normal and merge commits; `null` for system root nodes                                                                                                                                         |
| `createdAt`          | `Date`; not part of the fingerprint and not used to decide identity. In JSON it is written as an ISO string and turned back into a `Date` on receipt (for encoding and decoding see the next section)       |
| `contentFingerprint` | 64 lowercase hex characters, rules below                                                                                                                                                                    |
| `units`              | All change units in ascending `sequence`, in **stored form**: `bigint` / `binary` columns are wrapped as `{ $rxdbChangeValue: … }`, encrypted columns are envelope strings, and every value is a JSON value |

Each unit has nine fields: `unitId`, `transactionId` (uuid or `null`), `namespace`, `entity`, `entityId`, `operation` (`insert` only has `patch`, `delete` only has `inversePatch`, `update` has both), `patch`, `inversePatch`, `origin` (`local` / `remote_sync`).

**`binary` values left by 0.0.32 and earlier**: those versions stored bytes as an object such as `{ "0": 9, "1": 0 }`, and saving a `bigint` column failed outright. From 0.0.33 both are stored wrapped as above, and old values are restored on read, so no migration is needed:

- Uncommitted changes: what `diff()` shows and what `commit()` writes is already wrapped, and `discard()` goes back to HEAD as usual.
- Already committed: reading the details, restoring and switching branches in this database all give the original bytes, and devices on 0.0.33 or later can import them. Commits are immutable and `contentFingerprint` covers what was stored at the time, so exporting them again hands them over as they are: **devices on 0.0.32 or earlier still cannot import these commits** and have to upgrade first.
- A `binary` column holding something that is neither the wrapper nor bytes numbered consecutively from `"0"`: the command that reads it throws a `TypeError` naming `namespace.Entity.field`. It is never skipped or cleared.

### Server side: the `./exchange` subpath

The other end of the exchange does three things: it checks the shape of an uploaded batch by the platform rules, computes the content fingerprints again to verify them, and computes the fingerprint of the merge commits it creates. A JavaScript / TypeScript server (Node, or Deno in a Supabase Edge Function) does not have to write its own version of the rules in the next section. The subpath `@aiao/rx-plugin-working-tree/exchange` hands out the same functions the import command uses, so both ends give the same answer to "is this batch accepted" and "what is the fingerprint of this record".

It only loads three pure modules (fingerprints, batch shape check, JSON encoding and decoding). It **does not load** the entity classes, the plugin class or the capture runtime, and at runtime it only depends on the peer `@aiao/rx`. The main entry point is the plugin itself, and importing it evaluates all system entity classes and the capture runtime. Do not import the main entry point on a server. In Deno, write `npm:@aiao/rx-plugin-working-tree/exchange`.

```typescript
import {
  checkCommitExchangeBatch,
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  serializeCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';

/** Accept an upload: parse the JSON first (createdAt goes from ISO string back to Date; invalid input throws CommitExchangeJsonError), then check the shape, then verify each fingerprint. */
function acceptUpload(body: { readonly commits: readonly unknown[] }) {
  const commits = body.commits.map(json => parseCommitExchangeRecord(json));
  const finding = checkCommitExchangeBatch(commits); // { problem, commitId } or undefined
  if (finding) return { status: 422, body: finding };
  const forged = commits.find(commit => computeCommitExchangeRecordFingerprint(commit) !== commit.contentFingerprint);
  if (forged) return { status: 422, body: { problem: 'fingerprint_mismatch', commitId: forged.commitId } };
  return { status: 200, commits };
}

/** Create a merge commit: compute the fingerprint with the same function, and write it back to JSON before sending. */
function mergeCommitJson(merge: Omit<CommitExchangeRecord, 'contentFingerprint'>) {
  const record: CommitExchangeRecord = { ...merge, contentFingerprint: computeCommitExchangeRecordFingerprint(merge) };
  return serializeCommitExchangeRecord(record);
}

const json = mergeCommitJson({
  commitId: mergeId,
  parentIds: [deviceHeadId, taskHeadId], // the first parent is that device's current head: the ChangeSet is the delta of the merge result against it
  kind: 'merge',
  message: 'Merge task',
  authorId: 'server',
  createdAt: new Date(),
  units
});
```

| Export                                                                          | Description                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `computeCommitExchangeRecordFingerprint(record)`                                | Computes a commit fingerprint from an exchange record: `authorId` goes into the `author` slot of the digest, and the message is taken as it is, not trimmed. Use it both to verify uploaded records and to compute the fingerprint of a merge commit. These two mappings are the easiest to get wrong by hand; a mistake raises no error and just makes every check fail |
| `computeChangeUnitFingerprint(unit)` / `computeCommitContentFingerprint(input)` | The unit fingerprint and the commit fingerprint, rules in the next section. The input of the second one follows the columns of the `Commit` entity (`author`). With an exchange record, use the row above                                                                                                                                                                |
| `checkCommitExchangeBatch(commits)`                                             | The first problem in the shape of the batch, `{ problem, commitId }`, or `undefined` when it is valid. `invalid_batch` of `importCommits()` is decided by it, and the values of `problem` are in the exit table above. It only checks the shape: fingerprints, whether a parent exists and whether the same id is the same commit need the server's own storage          |
| `parseCommitExchangeRecord(json)` / `serializeCommitExchangeRecord(record)`     | JSON encoding and decoding: in JSON, `createdAt` is a `toISOString()` string, and all other fields are unchanged. They take JSON values (the result of `JSON.parse` / `request.json()`) and return JSON values (for `JSON.stringify` or a client that serializes by itself)                                                                                              |
| `CommitExchangeJsonError`                                                       | The only failure of encoding and decoding: `problem` (`not_object` / `missing_field` / `unknown_field` / `invalid_field` / `invalid_created_at` / `not_json_value`), `path` (such as `$.units[0].patch.title`) and `commitId`. It only carries enums, positions and ids, never the message, the author or patch values                                                   |
| Types                                                                           | `CommitExchangeRecord`, `CommitExchangeRecordJson`, `CommitChangeUnitContent`, `CommitChangeUnitOperation`, `CommitChangeUnitOrigin`, `CommitKind`, `CommitContentFingerprintInput`, `CommitImportBatchProblem`, `CommitImportBatchFinding`, `CommitExchangeJsonProblem`                                                                                                 |

**Parse first, then check the shape.** `checkCommitExchangeBatch()` needs a `Date`. If you check the result of `JSON.parse` directly, `createdAt` is still a string and the check reports `invalid_created_at`.

**Parsing is strict**. It throws on failure and corrects nothing:

- **Extra fields** are rejected (`unknown_field`): if they were dropped, the sender would believe they had been received. An extra field is often the first sign that the protocol has drifted (`fingerprint` / `baseFingerprint` from the capture phase, or `sequence` of `CommitChangeSet`, sent along by accident), and because none of them is part of the fingerprint, nothing could verify them.
- **Missing fields** are rejected (`missing_field`): there is no default that could fill them. `authorId` filled with `null` becomes a commit without an author, and `transactionId` filled with `null` splits one transaction into several. Both change the fingerprint.
- **`createdAt`** only accepts what `toISOString()` writes (`2026-11-18T03:04:05.678Z`, identical when written again). Dates without a time, without milliseconds or with a time zone offset are rejected. The `Date` constructor accepts them, but reads some of them in the local time zone and moves days that do not exist (`2026-02-30` becomes March 2). The time is not part of the fingerprint, so a mistake let through here is not caught by the fingerprint check.
- **Values in a patch that JSON cannot represent** are rejected (`not_json_value`): `undefined`, `NaN` and infinities, `bigint`, functions, `Date`, `Map`, byte arrays, class instances, circular references and holes in sparse arrays. `JSON.stringify` would drop them or turn them into something else. Containers nested deeper than 1000 levels (the same number as the nesting limit of SQLite's JSON functions) are rejected as well, because deeper recursion in the check and the fingerprint would overflow the stack.

Serializing picks the fields of the exchange format one by one (a unit may be an object that carries the capture-phase fingerprints; those two columns are not sent) and then runs the result through the parsing rules. Whatever `serializeCommitExchangeRecord()` returns, `parseCommitExchangeRecord()` on the other end accepts, and the record that comes back equals the original field by field.

### Canonicalization rules for content fingerprints

JavaScript / TypeScript servers use `./exchange` from the previous section directly. In other languages, **compute the fingerprint yourself** by the rules here and compare. There is only one implementation (`change-unit.ts`, which is what `./exchange` hands out), and the examples in this section are checked word for word by unit tests.

**Digest**: `hex(SHA-256(UTF-8(domain + " " + canonical string)))`, lowercase hex. There are two domain strings: `rxdb.commit.change-unit.v1` for units and `rxdb.commit.content.v1` for commits. `v1` is the version of the algorithm, and a new algorithm always gets a new domain string.

**Atom** `atom(tag, text)` = `tag` + the length of `text` + `:` + `text`. **The length is the number of UTF-16 code units** (`String.prototype.length` in JavaScript), not the number of UTF-8 bytes or code points: `🙂` is written as `s2:🙂`. An empty slot is written as `z`.

**Canonical string of a value** `C(v)`:

| Value             | Canonical string                                                                                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `null`            | `z`                                                                                                                                                                                                 |
| String `s`        | `atom('s', s)`                                                                                                                                                                                      |
| Finite number `n` | `atom('d', String(n))`: the form of ECMAScript `Number.prototype.toString()` (such as `1.5`, `1e+21`); `-0` is written as `0`                                                                       |
| Non-finite number | `z` (does not exist in JSON anyway)                                                                                                                                                                 |
| `true` / `false`  | `b1` / `b0`                                                                                                                                                                                         |
| Array             | `a` + number of elements + `:` + `C` of each element in order                                                                                                                                       |
| Object            | `o` + number of keys + `:` + `atom('k', key) + C(value)` for each key in sorted order (UTF-16 code unit order, the default `sort()` of JavaScript); keys whose value is `undefined` are not counted |

**Canonical string of a unit**: join in order `atom('s', unitId)`, `z` when `transactionId` is `null` and `atom('s', transactionId)` otherwise, `atom('s', namespace)`, `atom('s', entity)`, `atom('s', entityId)`, `atom('s', operation)`, `C(patch)`, `C(inversePatch)`, `atom('s', origin)`.

**Canonical string of a commit**: join in order `atom('s', kind)`, `p` + number of parents + `:` + `atom('s', parent id)` for each, `z` when `message` is `null` and `atom('s', message)` otherwise, `z` when `authorId` is `null` and `atom('s', authorId)` otherwise, `u` + number of units + `:` + `atom('f', unit fingerprint)` for each. `commitId`, `createdAt` and the local idempotency key are **not part of it**. The message and the author are taken as they are.

**Example** (the Chinese sample values are part of the input, and the hashes depend on them): the canonical string of the unit `{ unitId: 'u1', transactionId: null, namespace: 'public', entity: 'Task', entityId: 't1', operation: 'insert', patch: { title: '草稿', done: false, n: 1.5 }, inversePatch: null, origin: 'local' }` is

```text
s2:u1zs6:publics4:Tasks2:t1s6:inserto3:k4:doneb0k1:nd3:1.5k5:titles2:草稿zs5:local
```

The unit fingerprint is `613a8d5cca23db9957f32007b498b1f864ef8d840fd14e0d5e60f95e4a5132a2`. For a commit with this one unit, `kind: 'normal'`, `parentIds: ['p1']`, `message: '新建任务'` and `authorId: 'alice'`, the canonical string is

```text
s6:normalp1:s2:p1s4:新建任务s5:aliceu1:f64:613a8d5cca23db9957f32007b498b1f864ef8d840fd14e0d5e60f95e4a5132a2
```

The commit fingerprint is `b70f7d4cd7d8bf73ee6853947958f79dedf7501be7c6b152777239710bd4bf54`.

## Several tabs sharing the main checkout

When the same database is open in several tabs, they share the **main checkout**. The active branch is a state of the database, so when one tab switches branches, the next write of another tab lands on the new branch (US-325).

**What the platform guarantees:**

- Writes started while a switch is running are not silently lost and do not end up on the wrong branch (US-323): a save that returns success is always on some branch.
- When two connections compete for the write lock, they wait instead of failing (US-241): sqlite-wasm on the main thread with IndexedDB does not report `database is locked`.
- Entity changes are forwarded through the cross-tab gateway, and the live queries and `status$` of the other tab re-read.

**What the platform does not guarantee:**

- **A change of the active branch is not broadcast**: another tab does not know that the branch has changed. Its saves after the switch land on the new branch while its UI still shows the old one. Without coordination, this is a known cost.
- When another tab saves between `status()` and `commit()`, this `commit()` returns a `CommitConflict` (a non-goal of epic-006).

**Recommended coordination: a Web Locks mutex plus a re-read after a broadcast.**

```typescript
const lockName = `branch-switch:${dbName}`;
const channel = new BroadcastChannel(`branch-switch:${dbName}`);

// The side that switches: hold the mutex while switching, broadcast afterwards
await navigator.locks.request(lockName, async () => {
  await db.versionManager.switchBranch(target);
  channel.postMessage({ type: 'switched' });
});

// The side that saves: hold the same lock while saving; on a broadcast, re-read the active branch and do not trust the message content
channel.onmessage = () => void db.versionManager.getCurrentBranch().then(branch => render(branch?.id));
await navigator.locks.request(lockName, () => entity.save());
```

The browser-level case (`apps/dev-rx-angular-e2e/src/multi-tab-main-checkout.spec.ts`, hosted on the page `/multi-tab`) opens the same database in two tabs of one browser context, with sqlite-wasm on the main thread and IndexedDB. Tab A switches between two branches 200 times while tab B keeps saving, and the change log tells which branch each save landed on.

- **With coordination**: zero writes on the wrong branch, zero lost, zero refused, and no storage errors. Tab B reads the branch tab A switched to last without a refresh.
- **Without coordination**: the case records how many saves landed on the wrong branch, were lost or were refused (attachment `uncoordinated.json`). It asserts that no save returned success without being on some branch, and that storage does not report `database is locked`. Writes on the wrong branch are only counted, because that is the limit described above.

To check it again: `pnpm nx e2e dev-rx-angular-e2e -- src/multi-tab-main-checkout.spec.ts`.

## Read-only checkouts

Without switching branches or touching the working tree, open the **complete data** of another branch or a reachable commit on the current branch read-only, and browse it with ordinary queries and entity lists (US-313). `db.workingTree.checkouts` copies the business data into an independent snapshot database, layers the deltas needed to walk from the current branch to the target on top, then opens it read-only with a second Aiao instance.

| View        | Target         | What you see                                                                                                                                                           |
| ----------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branch view | `{ branchId }` | That branch's data right now, including its uncommitted changes — row-for-row identical to "the data read after switching to it"                                       |
| Commit view | `{ commitId }` | The tracked data on the current branch exactly as of when that `commit()` finished; the commit must be on HEAD's reachable parent chain, same criterion as `restore()` |

A snapshot is the data **at build time**, not live; `view.refresh()` rebuilds one against the same target.

### Configure the snapshot database

The snapshot database uses the **same backend** as the main database, each with its own database name. The plugin option `worktrees.adapter` supplies the snapshot instance's adapter factory; the storage location follows the snapshot instance's own `db.config.dbName` (`wt-` plus a hash, one per checkout):

```typescript
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';

db.use(aiaoRxPluginWorkingTree, {
  worktrees: {
    // main-thread IndexedDB: one independent IndexedDB database per checkout, deletable on close
    adapter: snapshot => new AiaoRxAdapterSqlite(snapshot, { vfs: 'idb' }),
    // the snapshot instance only loads plugins the read side needs: entities using TreeRepository need the tree plugin
    plugins: [aiaoRxPluginTree]
  }
});
```

:::warning
**Do not copy the main database's adapter factory verbatim.** If the main database runs in a Worker / SharedWorker and the Worker is named by an outer database name or a constant, a client inside the Worker that has initialized once gets reused directly, and the snapshot instance would silently connect to the main database. Connecting to the wrong database cannot corrupt the main one: the snapshot instance carries a marker migration registered only on snapshot databases, and opening a pre-existing database fails on the spot with `adapter_mismatch`.
:::

Do not put write-side plugins in `plugins` (history / sync / workspace / working-tree / storage / search).

### Open, browse, close

```typescript
const view = await db.workingTree.checkouts.open({ branchId: 'feature/x' }); // or { commitId }

const FeatureTodo = view.entityOf(Todo); // the main instance's entity class → the corresponding class on the snapshot instance
const todos = await firstValueFrom(
  view.rx.entityManager.getRepository(FeatureTodo).findAll({ where: { combinator: 'and', rules: [] } })
);

await view.close(); // disconnect the read-only instance, delete the snapshot database and its registration
```

| Member            | Description                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view.rx`         | The read-only second instance; hand it to each framework's Provider, and existing query hooks and rx-model entity lists work as usual                                             |
| `view.entityOf()` | The corresponding class of the main instance's entity class on the snapshot instance (same namespace, same name); throws `incomplete_entities` when the snapshot does not have it |
| `view.refresh()`  | Rebuild the snapshot against the same target, returning a new view; the old one closes with it                                                                                    |
| `view.close()`    | Disconnect, delete the snapshot database, revoke the registration                                                                                                                 |
| `view.release()`  | Only disconnect and release the lock; the registration and the snapshot database stay: persistent-owned ones for `attach()`, session-owned ones for `prune()`                     |

`checkouts.list()` reads the registry, `checkouts.attach(id)` re-opens a persistent-owned, fully built checkout (without rebuilding the snapshot), and `checkouts.prune()` reclaims ones nobody is using.

### Read-only, without polluting the main instance

- **Three layers of read-only**: core's `readOnly` makes the public write entry points throw `AiaoRxReadOnlyError`; read-only capture hooks block the adapter layer's bulk writes and raw writes; the engine seal (SQLite `PRAGMA query_only`, PGlite read-only transactions) catches writes that reach the adapter directly. Neither the snapshot database nor the main database changes.
- **Entity classes are clones**: one entity class cannot be registered on two instances; the snapshot instance uses classes produced by `cloneEntityClasses()`, so the main instance's entity cache, NEW events, and draft cache cannot touch them. The core system entities share the same class between the two instances — static calls like `AiaoRxBranch.find()` land on the writable main instance.
- **Encryption works as usual**: encrypted fields are copied envelope-for-envelope without decryption; building a snapshot never calls the keyring. The snapshot instance shares the keyring with the main instance (the envelope's AAD binds the database name), so calling `lock()` on the snapshot instance also locks the main database.

### What is in a snapshot

What gets copied are the main instance's business tables; system tables (the snapshot instance has its own set), QueryCache entities, and remote-only entities are not copied, and full-text search is not installed (the search plugin would need to write indexes into the snapshot database). Entities with the change log off (`log: false`) are copied as usual, but deltas do not touch them: inside the snapshot they are the **content as of the moment it was opened**, and do not follow the checked-out branch or commit. The storage file metadata is like this; the files themselves never enter the snapshot, and reading by path returns the current content at read time. The UI should label this "not versioned".

### Lifecycle and reclamation

- Each checkout holds one **exclusive** Web Lock: taken before writing the registry row, returned on close or release. When a tab closes or crashes, the browser returns the lock on its behalf: "nobody holds the lock" means "nobody is using it". One checkout can only be open in one place at a time; `attach()` without the lock gets `in_use`.
- `owner: 'session'` (the default) is session ownership — a tab gone means it should be reclaimed; `owner: 'persistent'` stays in the registry after release, and after a page refresh `attach(id)` opens it as it was.
- `prune()` reclaims session-owned checkouts whose lock is obtainable, plus unfinished ones (`building`). Before deleting, it connects to the snapshot database once with an empty entity set: the marker migration fails on the spot on a pre-existing database that is not a snapshot database, so a misconfigured factory pointing at the main database's storage errors instead of deleting the main database. Startup cleanup: when an existing database connects, the plugin reads the registry once in the bootstrap transaction that already exists, and only runs one `prune()` after connecting if there really are orphans (session-owned or unfinished, and nobody holds the lock). It does not reclaim unconditionally, because another connection's `connect()` first takes the system migration's exclusive lock and fails if it cannot get it — opening an extra transaction after connecting would make a tab that connects at the same moment fail to connect.
- `attach()` validates the entity structure fingerprint: if the application's entity structure changed, it reports `schema_mismatch`; open a new one.

### Supported backends

The first six backends: PGlite, sqlite-wasm, wa-sqlite, sqlite (official), sqliteai, Electron. The snapshot primitives (page reads, import, taking over the keyring, sealing) and database deletion (`dropStorage()`) are provided by the adapter. Backends that cannot delete their own storage under the current configuration answer `false` from `canDropStorage()`, and `open()` refuses with `unsupported_adapter` before building the snapshot: sqlite-wasm's `fs-handle`, wa-sqlite's `AccessHandlePoolVFS`, PGlite in-memory and data directories other than `idb://`, Electron PGlite. Adapters without snapshot primitives, such as Tauri, also report `unsupported_adapter`.

## Writable checkouts

Like GitHub Desktop 3.6's worktrees: read, write, and commit on another branch, while the main checkout's branch, working tree, and business tables do not move by one cell (US-314). A writable checkout is **a set of shadow tables in the same database**: `checkouts.add()` creates it, `mount()` makes the main instance mount it, and from then on reads, writes, capture, and commits all land on the branch it holds.

```typescript
const { checkouts } = db.workingTree;

const worktree = await checkouts.add('feature/x', { name: 'feature-x' }); // register, hold the branch, create tables, seed; created but not mounted
await checkouts.mount(worktree.id); // remount the main instance: entity cache cleared, live queries rerun, undo stack switched to that branch

const todo = new Todo();
todo.title = 'Write in the checkout';
await todo.save();
await db.workingTree.commit('Commit in the checkout', await credentials()); // commits into feature/x's history

await checkouts.mountMain(); // remount the main checkout
await checkouts.remove(worktree.id); // delete that table set, release the branch, delete the registration; uncommitted changes stay on the branch
```

| Method                             | Description                                                                                                                                                                                                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add(branchId, { name?, owner? })` | In one transaction: register, hold the branch, create tables, seed (rows of the main table set copied as-is, then layered with the delta "the branch the main checkout sits on → this branch"); created but not mounted, and this context claims it. No name given → the branch id; taken → `-2`, `-3` appended |
| `mount(id)`                        | Mount the main instance on it; claim it first if not claimed. If an application upgrade changed the entity structure, or a plugin's attached objects on the tables changed, rebuild the whole set against the new structure in this one transaction (see below)                                                 |
| `mountMain()`                      | Remount the main checkout; claiming stays as is                                                                                                                                                                                                                                                                 |
| `release(id)`                      | Give up the claim: remount the main checkout first if mounted on it; tables, hold, and registration stay                                                                                                                                                                                                        |
| `remove(id)`                       | Remount the main checkout first if mounted on it, then delete the tables, release the branch, and delete the registration in one transaction                                                                                                                                                                    |
| `rename(id, name)`                 | Rename (leading/trailing whitespace stripped); an empty name reports `invalid_name`, a name taken by another writable checkout reports `name_taken`, and the main checkout and read-only checkouts cannot be renamed (`not_found`)                                                                              |
| `list()` / `prune()`               | List / reclaim both kinds — read-only and writable — distinguished by the registry row's `mode`; `prune()` also reclaims orphan table sets without a registry row and returns their table set suffix                                                                                                            |

### One branch can be held by only one checkout

Branches the main checkout is currently sitting on, or branches already held by another writable checkout, make `add()` throw `WorktreeBranchHeldError` (git: `already used by worktree`); the main checkout's `switchBranch()` onto a held branch is refused the same way. A held branch cannot be deleted either: `removeBranch()` throws `WorktreeBranchHeldError` (git: `Cannot delete branch … checked out at …`), and when a merge with `deleteSource` hits a held source branch, the merge completes as usual, the source branch stays, and `sourceDeleteError` carries this error. Delete that checkout and everything is released. Read-only checkouts do not hold branches.

### While mounted on a writable checkout

- The current branch is the branch it holds: `status()`, `commit()`, undo / redo, and the parent branch for branch creation all follow it.
- **No sync**: only the main checkout syncs; push-pull sync entry points throw as soon as they are entered, QueryCache auto-push waits until remounting the main checkout, and the pushable count is 0. Commits made on the checkout enter sync once that branch returns to the main checkout or is merged into the main line.
- **Merging**: `mergeBranch()` merges into the branch it holds, lands in that shadow table set and into its working tree, and the main checkout does not move by one cell. Only entities that exist in that table set (versioned entities with the change log on) are merged in; QueryCache-synced entities, which only exist in the main checkout's table set, are not merged — merging them would change the main checkout's tables. `previewMerge()` and `compareBranches()` use the same criterion.
- **QueryCache** has only the main checkout's copy: reads and writes while mounted on a checkout use it too, backfills still do not enter the change log, and the outbound queue still counts by the main checkout's branch.
- **Graph**: edge tables enter that shadow table set just like nodes; neighbor and path queries only look at that table set. When only one of a node and its edges is in the shadow set (for example the node is QueryCache-synced but the edges are not), graph queries refuse outright. Edge entities inherit `log: false` from their nodes.
- **Switching branches**: `switchBranch()` switches within the checkout: release the previously held branch, hold the target branch, change that table set over by deltas, and leave the changes on the original branch (GitHub Desktop's "Leave my changes"); the registry row's `branchId` follows. If the target is held by the main checkout or another checkout, it throws `WorktreeBranchHeldError`; a remote branch that is metadata-only locally reports `branch_not_materialized` (switch to it on the main checkout once first). Each table set has its own activation version: switching branches inside a checkout only advances its own, and the commit credentials the main checkout holds stay valid.
- **Multiple tabs**: each tab mounts its own table set — one can mount the main checkout while another mounts a writable checkout. Entity events carry which table set the write landed on (`tableSetSuffix`, absent for the main table set); after cross-tab forwarding, live queries and full-text search only merge into tabs mounted on the same table set. When one row has a copy in each of two table sets, changing it on one side does not touch the other side's live queries and entity caches.
- **The draft cache** (`@aiao/rx-plugin-workspace`) is partitioned by checkout: drafts created while mounted on a checkout are only visible on that checkout, and remounting lands them on disk first, then switches to the newly mounted table set's drafts (see the draft cache plugin's documentation). Entity objects obtained before a remount (including unsaved drafts) throw `WorktreeTableSetMismatchError` when saved onto another table set: saved as-is, an entity created on the main checkout would land in the checkout's shadow tables.
- **Full-text search** (`@aiao/rx-plugin-search`) has one index per table set: `add()` builds and backfills the checkout's table indexes in the same transaction that creates the tables; searches hit the mounted table set, and existing search handles requery automatically after a remount. If the search plugin was not installed when the checkout was created, the first search after mounting builds them. Deleting a checkout deletes its indexes with it.

When a plugin needs its own attached objects (such as indexes) per shadow table set, declare `worktreeTableSet` (core's `WorktreeTableSetHooks`): `created(executor, tableSet)` runs in `use()` order, inside the same transaction, after `add()` creates and seeds the tables — a throw rolls back the whole transaction; `fingerprint(tableSet)` returns the shape of the attached objects and joins the checkout's fingerprint — when it changes, mounting the checkout rebuilds the whole set and reruns `created`.

### Lifecycle and reclamation

- **Persistent ownership by default** (consistent with git and GitHub Desktop): it survives restarts, the branch stays held until `remove()`, and any context can claim it again with `mount(id)`. `owner: 'session'` ones are reclaimed by `prune()` after the claiming tab ends.
- Claiming uses the checkout's Web Lock: `add()` / `mount()` take it, `release()` / `remove()` return it; while another context holds the claim, `mount()` / `remove()` report `in_use`.
- `prune()` and startup cleanup also reclaim writable checkouts whose **held branch no longer exists**. A writable checkout's tables live in the main database, so no snapshot database is needed to reclaim them.
- **Orphan table sets**: the registry row is gone, but the table set, the hold key on the branch, or its activation state row is still there (a registry row deleted externally, leftovers from an old version) — so the branch can never be deleted. `prune()` deletes the tables, releases the branch, and deletes the activation state row in one transaction per set, and returns its table set suffix (`wt_…`); startup cleanup finds them in the connection epoch's bootstrap transaction and reclaims them after connecting if there are any. Only suffixes that checkouts produce are recognized; hand-built table sets and tables whose names merely look like that are left alone.
- **Structure changes auto-rebuild**: when a checkout is created, the registry row records the table set's fingerprint (the member entities' structure, merged with the plugins' table-set hook fingerprints). Later `mount()` finds a mismatch, and in that mounting transaction: deletes the tables, re-seeds by the "the branch the main checkout sits on → held branch" delta, reruns the plugins' table-set hooks, and records the new fingerprint; the held branch does not change, uncommitted changes come back with the seeding, and what you read matches a switch row-for-row. Any step failing rolls back the whole transaction and throws `WorktreeUnavailableError` (`schema_rebuild_failed`, `cause` is the original error), leaving the checkout as it was.
- Uncommitted changes are not lost when a checkout closes: writes inside the checkout are recorded in that branch's change log, so switching to it reads them back (git loses them when deleting a worktree; this does not).

### Known limitations

- The auto-rebuild cannot layer deltas onto a new structure: a renamed column, or a new required column without a constant default (one that defaults to the current time counts too), fails the whole rebuild (`schema_rebuild_failed`); the checkout stays as it was and cannot be mounted. Until such a required column has been backfilled on every branch, `add()` fails too. Newly encrypted columns are plaintext in old changes and are copied as-is by the rebuild; writes on the main checkout that do not log (pull backfills and the like) blend into the rebuilt copy.
- If a required encrypted field that was added later has a constant default, `add()` and `open()` cannot open a branch that has rows created before the field existed and not present on the main checkout's branch. The error says that an envelope was expected but plaintext was found (`要原样写下信封，拿到的却是明文`). No data is lost. Unlock the database, switch to that branch on the main checkout, fill in the field on those rows and save, then switch back, and the branch opens. If the value you want is the same as the default, save a different value first and then change it back: saving the same value does not count as a change.
- With integer auto-increment primary keys, the two table sets increment independently and may produce identical ids across sets (the sequence is aligned at seeding).
- A remote branch must first be switched to once on the main checkout, materializing its data locally, before you can create a checkout for it or switch to it inside a checkout.
- Checkouts are a local concept with no downgrade guarantee: a database opened by the current version is at system schema 10, and clients at 0.0.29 and earlier are refused at connection (`UnsupportedAiaoRxSystemVersionError`).

PGlite and the SQLite family (wa-sqlite, sqlite-wasm, sqlite, sqliteai, Electron) are all supported, with one shared conformance suite. When an adapter has no table-set create/drop slots (`createWorktreeTableSet` / `dropWorktreeTableSet`), `add()` reports `unsupported_adapter`.

## The unclaimed capability guard

A database that has been `enable()`d leaves a capability watermark row in `rx_migration` (`__rx_capability__:workingTree:1:@aiao/rx-plugin-working-tree`). **When a client without this package opens the database again, core refuses the connection** and reports the package name to install, verbatim:

```
This database enables an AiaoRX capability the current process has not claimed; without the matching plugin, writes would not be governed by that capability, so the connection is refused:
  - workingTree v1 —— install @aiao/rx-plugin-working-tree
```

This guard is the core benefit of extracting this package from core: it replaces the old practice of locking out old clients by raising `RX_SYSTEM_SCHEMA_VERSION`, and it **works for third-party plugins too** — the package name is written into the watermark row by the plugin itself, and core does not need to know it.

## System tables

Thirteen, in creation order:

`CommitCapabilityState`, `WorkingTreeActivationState`, `Commit`, `CommitChangeSet`, `CommitBranchRef`,
`WorkingTreeState`, `WorkingTreeEntry`, `WorkingTreeRestoreSession`, `WorkingTreeMaterializationStage`,
`WorkingTreeMaterializationPage`, `Worktree` (the read-only checkout registry, `rx_worktree`), `CommitForkPoint`
(the commit's fork point, `rx_commit_fork_point`), `CommitShallow` (the known shallow boundaries, `rx_commit_shallow`). None of them writes a change log.
When an existing database connects, core creates the missing contributed tables. No migration is needed.

They enter core's system entity identity set through `registerSystemEntities()`, so `isSystemEntity()` recognizes them — cross-package consumers like `@aiao/rx-adapter-http` will not push them to the remote as integration-side data.

## Framework bindings

The three frameworks' `useWorkingTree()` have the **same name, same fields, same method signatures**; only the state container shape differs (`Signal` / render snapshot / `ComputedRef`). Add or remove a member on any one end and all three frameworks' specs go red.

### Angular

```typescript
import { Component } from '@angular/core';
import { useWorkingTree } from '@aiao/rx-plugin-working-tree-angular';

@Component({
  selector: 'app-commit-bar',
  template: `
    @switch (tree.statusState().phase) {
      @case ('loading') {
        <span>Reading…</span>
      }
      @case ('empty') {
        <span>No uncommitted changes</span>
      }
      @case ('success') {
        <span>{{ tree.statusState().value.entryCount }} uncommitted</span>
      }
    }
    <button [disabled]="tree.commitState().phase === 'loading'" (click)="save()">Commit</button>
  `
})
export class CommitBar {
  readonly tree = useWorkingTree();

  async save(): Promise<void> {
    const status = await this.tree.status();
    const result = await this.tree.commit('Save', {
      expectedBranch: {
        branchId: status.branchId,
        activationRevision: status.activationRevision
      },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision,
      authorId: 'alice',
      operationId: crypto.randomUUID()
    });
    if (!result.ok) console.warn('Someone else committed first; just retry', result.conflict);
  }
}
```

`useWorkingTree()` **must be called inside an Angular injection context** — it gets the database through `useAiaoRx()`, so `provideAiaoRx()` must exist upstream. Each of the twenty-two state cells is packed into its own `Signal`: when the template only reads `statusState`, a phase change from one `diff()` does not make it re-evaluate.

### React

```tsx
import { useWorkingTree } from '@aiao/rx-plugin-working-tree-react';

export function CommitBar() {
  const tree = useWorkingTree();

  const save = async () => {
    const status = await tree.status();
    const result = await tree.commit('Save', {
      expectedBranch: {
        branchId: status.branchId,
        activationRevision: status.activationRevision
      },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision,
      authorId: 'alice',
      operationId: crypto.randomUUID()
    });
    if (!result.ok) console.warn('Someone else committed first; just retry', result.conflict);
  };

  return (
    <div>
      {tree.statusState.phase === 'empty' && <span>No uncommitted changes</span>}
      {tree.statusState.phase === 'success' && <span>{tree.statusState.value.entryCount} uncommitted</span>}
      <button disabled={tree.commitState.phase === 'loading'} onClick={() => void save()}>
        Commit
      </button>
    </div>
  );
}
```

`useWorkingTree()` gets the database through `useAiaoRx()`, so the component tree must have an `AiaoRxProvider`. The twenty-two state fields are **plain read-only values** (`Readonly<WorkingTreeAsyncStates>`) and can be destructured directly; the twenty-two methods have **stable references** and are safe to put into `useEffect` / `useMemo` dependency arrays.

### Vue

```vue
<script lang="ts" setup>
import { useWorkingTree } from '@aiao/rx-plugin-working-tree-vue';

const tree = useWorkingTree();

const save = async (): Promise<void> => {
  const status = await tree.status();
  const result = await tree.commit('Save', {
    expectedBranch: {
      branchId: status.branchId,
      activationRevision: status.activationRevision
    },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'alice',
    operationId: crypto.randomUUID()
  });
  if (!result.ok) console.warn('Someone else committed first; just retry', result.conflict);
};
</script>

<template>
  <span v-if="tree.statusState.value.phase === 'empty'">No uncommitted changes</span>
  <span v-else-if="tree.statusState.value.phase === 'success'">
    {{ tree.statusState.value.value.entryCount }} uncommitted
  </span>
  <button :disabled="tree.commitState.value.phase === 'loading'" @click="save">Commit</button>
</template>
```

`useWorkingTree()` gets the database through `useAiaoRx()`, so `provideAiaoRx()` must exist upstream. Each of the twenty-two state cells is packed into its own `ComputedRef`: when the template only reads `statusState`, a phase change from one `diff()` does not make it re-evaluate.

### The twenty-two async state cells

All three frameworks share one state contract (`WorkingTreeAsyncStates`, defined in the plugin package rather than the three framework packages):

| Field                         | Type                                                | Description                                                                                                                   |
| ----------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `isEnabledState`              | command `<boolean>`                                 | State of `isEnabled()`                                                                                                        |
| `enableState`                 | command `<CommitCapabilityInfo>`                    | State of `enable()`                                                                                                           |
| `enableIfEmptyState`          | command `<WorkingTreeEnableIfEmptyResult>`          | State of `enableIfEmpty()`; **no empty** — `not_empty` is a result                                                            |
| `statusState`                 | query `<WorkingTreeStatus>`                         | State of `status()`; **empty means no uncommitted changes**                                                                   |
| `diffState`                   | query `<WorkingTreeDiff>`                           | State of `diff()`; **empty means no displayable changes**                                                                     |
| `listCommitsState`            | query `<CommitLogPage>`                             | State of `listCommits()`; **empty means no history yet**                                                                      |
| `commitChangesState`          | query `<CommitChangeSetPage>`                       | State of `commitChanges()`; **empty means this commit has no change units** (a baseline node)                                 |
| `commitState`                 | command `<CommitResult>`                            | State of `commit()`; **no empty**                                                                                             |
| `discardState`                | command `<WorkingTreeDiscardResult>`                | State of `discard()`; **no empty**                                                                                            |
| `restoreState`                | command `<WorkingTreeRestoreResult>`                | State of `restore()`; **no empty** — every rejection cause and `restoredCount: 0` are results                                 |
| `restoreSessionState`         | query `<WorkingTreeRestoreSessionInfo \| null>`     | State of `restoreSession()`; **empty means the current branch has no unfinished restore session**, and it carries that `null` |
| `switchBranchState`           | command `<void>`                                    | State of `switchBranch()`; **no empty** — switching to the current branch is a successful no-op                               |
| `checkBranchFromCommitState`  | command `<WorkingTreeBranchFromCommitCheck>`        | State of `checkBranchFromCommit()`; **no empty** — "can be created" and every rejection cause are all results                 |
| `createBranchFromCommitState` | command `<WorkingTreeCreateBranchFromCommitResult>` | State of `createBranchFromCommit()`; **no empty** — "created" and every rejection cause are all results                       |
| `importCommitsState`          | command `<CommitImportResult>`                      | State of `importCommits()`; **no empty** — the ten rejection causes and a no-op are all results                               |
| `exportCommitsState`          | query `<CommitExportPage>`                          | State of `exportCommits()`; **empty means there is no new commit after the given one**, and it carries that page              |
| `createBranchState`           | command `<WorkingTreeBranch>`                       | State of `createBranch()`; **no empty**                                                                                       |
| `removeBranchState`           | command `<void>`                                    | State of `removeBranch()`; **no empty**                                                                                       |
| `compareBranchesState`        | command `<WorkingTreeBranchComparison>`             | State of `compareBranches()`; no difference is also a result, **no empty**                                                    |
| `branchesState`               | query `<readonly WorkingTreeBranch[]>`              | State of `listBranches()`; after it has been read once, it follows the branch commands                                        |
| `importCommitsToBranchState`  | command `<CommitImportResult>`                      | State of `importCommitsToBranch()`; **no empty** — a rejection and a no-op are results                                        |
| `branchSummaryState`          | command `<WorkingTreeBranchSummary>`                | State of `branchSummary()`; **no empty**                                                                                      |

Query states have five phases: `idle → loading → success / empty / error`; command states have four (no `empty`). Three details:

- **`switchBranch()` rejections go through `error`**: `requireClean` hitting a dirty working tree, and a stale activation generation, are exceptions rather than return values — at that moment the branch did not switch at all, and there is no result to hand to the caller.
- **`commit()`'s CAS conflict goes through `success`** (a conflict with `CommitResult.ok === false` is also a successful exit), **not `error`** — a conflict is the normal exit of concurrent editing, not an error.
- **`empty` is a refinement of `success`, and `value` is still there**: in an empty `status()` the three revisions are still readable — no need to query again just to get them.

The error state keeps the `error` (the `Error` instance passed through untouched — `instanceof` and `code` are both there); retrying means calling the corresponding method again.

### Behavior contract (identical across all three)

- **The creation entry point itself issues not a single IO**: all twenty-two state cells start as `idle`; the database is only read when a method is actually called.
- **`statusState` only updates after commands**: it is read again after a command issued through this entry point. To follow every write (writes from other tabs and direct `entity.save()` calls included), use `useWorkingTreeStatus()`, which has the same name in all three frameworks. It subscribes to core's `status$` and returns one query state (an Angular `Signal`, a React render value, a Vue `ComputedRef`): `loading` on subscribe, `empty` for a clean working tree, `success` with uncommitted entries, and `error` when the stream ends with an error. It unsubscribes when the component is destroyed.
- **Branch summary (US-330)**: `branchSummary(baseBranchId)` has the same signature as `db.workingTree.branchSummary()`, and the result goes into `branchSummaryState`.
- When the database is unavailable, it **throws**, instead of returning a default "everything is clean".
- Rejections of `commit()` / `discard()` / `restore()` / `checkBranchFromCommit()` / `createBranchFromCommit()` / `importCommits()` go through return values (`result.ok === false`), not exceptions; `switchBranch()` rejections go through **exceptions**.
- `createBranchFromCommit()` does not switch and does not re-read `status()`: the current branch's working tree has not moved by one cell, and the `switchBranch()` that switches over re-reads.
- After `enable()` / `discard()` / `restore()` / `switchBranch()` succeed, `status()` is re-read once automatically — the summary `switchBranch()` re-reads belongs to **another** branch. `importCommits()` re-reads whether it succeeds or not (HEAD has fast-forwarded, or the credentials on the panel are stale). `exportCommits()` only reads and does not re-read `status()`.
- `switchBranch()` lives on the history plugin (`@aiao/rx-plugin-history`)'s `versionManager`, not on `workingTree`, so the three framework entry points take the whole `AiaoRx`, not just `db.workingTree`.
- **Branch commands (US-106)**: `createBranch(branchId, fromChangeId?)`, `removeBranch(branchId)` and `compareBranches(from, to)` have the same signatures and results as the methods of the same name on `VersionManager`. `listBranches()` reads all local branches. After it has been read once, creating, deleting or switching branches, importing, and creating a branch from a commit through the same entry point all read it again, and `branchesState` follows. If it was never read, nothing is re-read, so switching branches sends no extra query.
- Types and error classes are always imported directly from `@aiao/rx-plugin-working-tree`; the binding packages **do not redefine and do not re-export** them.

### Checkouts: `useWorktrees()`

The three frameworks' `useWorktrees()` share the same name and API; commands have the same signatures as the same-named methods on `db.workingTree.checkouts`, one command per state cell, and within one cell the later request wins:

| Command                                 | State cell                                          | Re-reads the registry after settling                                |
| --------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------- |
| `list()`                                | `listState` (`empty` when there is no registry row) | —                                                                   |
| `open(target, options?)` / `attach(id)` | `openState` / `attachState`                         | Yes; also after the view's `close()` / `release()` / `refresh()`    |
| `prune()`                               | `pruneState`                                        | Yes                                                                 |
| `add(branchId, { name?, owner? })`      | `addState` (the created registry row)               | Yes                                                                 |
| `mount(id)`                             | `mountState`                                        | Yes (writes the mount access time; also the fingerprint on rebuild) |
| `mountMain()` / `release(id)`           | `mountMainState` / `releaseState`                   | No (does not write the registry)                                    |
| `remove(id)`                            | `removeState`                                       | Yes                                                                 |
| `rename(id, name)`                      | `renameState` (the renamed registry row)            | Yes                                                                 |

There is also `mounted`: the table set this instance is currently mounted on (`db.worktreeTableSet$`, which only changes after a remount settles and the entity cache is cleared; after a rebuild it is a new instance with the same suffix) — a render snapshot in React, a `Signal` in Angular, a `ComputedRef` in Vue.

- `mounted.isMain` means mounted on the main checkout; among writable checkouts' registry rows, the one with `tableSetSuffix === mounted.suffix` is the mounted one (registry rows come in read-only and writable kinds, distinguished by `mode`).
- The current branch is the one with `activeKey === mounted.holderKey`. Do not use `activated` any more: it only says which branch the main checkout sits on, and while mounted on a writable checkout, the held branch's `activated` is false.
- After a remount, `useWorkingTree()`'s twenty-two cells **do not re-read on their own** (its state only updates after commands, see above; `useWorkingTreeStatus()` does re-read). Components that must follow the switch subscribe to `mounted` and re-read: React `useEffect(() => …, [worktrees.mounted])`, Angular `effect()` reading `worktrees.mounted()`, Vue `watch(worktrees.mounted, …)`, skipping the first initial value.
- `mounted` takes its initial value from the stream, and throws if the stream has not delivered the current table set when subscribed; Angular unsubscribes at injector destruction, Vue at scope destruction, React at unmount. Vue's `useWorktrees()` must be called in `setup()` or an `effectScope`.

The view obtained from opening a read-only checkout hands `view.rx` to each framework's existing Provider, and the query hooks and rx-model entity lists inside work as usual (on a read-only instance, lists render no write controls):

- React: `<AiaoRxProvider db={view.rx}>…</AiaoRxProvider>`
- Vue: `provideAiaoRx(view.rx)` in a child component; keep the view in a `shallowRef` — an Aiao instance's private fields cannot survive a deep reactive proxy
- Angular: `{ provide: AiaoRx, useValue: view.rx }` in a child component's injector, for example through `NgComponentOutlet`'s `injector`

`useWorktrees()` itself must be called **outside** the nested Provider: the snapshot instance has no working-tree plugin installed. Writable checkouts mount on the main instance, so there is no such nesting.

## Error types

| Error                                 | When                                                                                                                                                                                                                    | Way out                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `WorkingTreeCapabilityDisabledError`  | A managed member is called before the database enabled commit capability (`code: 'commit_capability_disabled'`)                                                                                                         | `db.workingTree.enable()` first                                                  |
| `UnsupportedAiaoRxSystemVersionError` | The database enabled the capability, but the capability version triple does not match this process                                                                                                                      | Upgrade the client or run a migration                                            |
| `CommitValidationError`               | The commit message is empty, or the working tree is clean (`empty_commit`)                                                                                                                                              | Check the arguments and `status()`                                               |
| `CommitGraphCorruptedError`           | The current branch's commit graph is corrupted (FR-051)                                                                                                                                                                 | Diagnostics on the scene                                                         |
| `WorkingTreeEntryCountMismatchError`  | The redundant column disagrees with the actual entry row count — two truths in the database disagree                                                                                                                    | Diagnostics on the scene                                                         |
| `WorkingTreeDirtyError`               | `switchBranch(..., { requireClean: true })` hit a non-empty working tree (`code: 'working_tree_dirty'`, carries `branchId` / `entryCount`)                                                                              | `commit()` or `discard()` first, or do not pass `requireClean`                   |
| `StaleActiveBranchError`              | `expectedActivationRevision` does not match the database's activation generation (`code: 'stale_active_branch'`, carries both tokens `expected` / `actual`)                                                             | Re-read `status()` and switch again                                              |
| `WorktreeUnavailableError`            | A checkout cannot be opened (`reason`: no snapshot database configured, backend unsupported, branch missing, commit unreachable or only on a side branch, a restore in progress, `in_use` and others, seventeen in all) | Handle by `reason`; commit view rejections use the same criterion as `restore()` |
| `WorktreeBranchHeldError` (core)      | Creating a writable checkout or switching branches on the main checkout while another checkout holds the branch (`code: 'worktree_branch_held'`, carries `branchId` / `holderKey`)                                      | Pick another branch, or delete the holding checkout first                        |
| `AiaoRxReadOnlyError` (core)          | Writing on a read-only checkout's instance                                                                                                                                                                              | Write on the main instance                                                       |

## Conformance suite

`@aiao/rx-plugin-working-tree/testing` exports a cross-backend conformance suite (capture + commit + worktree), and the six adapter packages (electron / sqlite / sqlite-wasm / pglite / sqliteai / wa-sqlite) each pull three suites. When adding an adapter, wire up these three to earn the cross-backend guarantee "capture misses nothing, commits are correct, and read-only checkouts match what switching reads".

The read-only checkout suite's context has one more optional item than the other two: `createDatabaseWithPersistentSnapshots` — only the "a persistent-owned checkout reopens as-is after release" case requires the snapshot database on persistent storage. For backends where a snapshot database on persistent storage is expensive (for example, OPFS can only open in a dedicated Worker, one Worker per snapshot database), give `createDatabase` an in-memory-tier snapshot and this item a persistent-tier one; without it, `createDatabase` is used, in which case its snapshot database must land on persistent storage.

## Related documents

- [Data collaboration](../../collaboration/README.md) — the workflow view of branches, sync, and undo/redo
- [Versioning and API stability policy](../../versioning.md)
- API reference: `api/rx-plugin-working-tree` (this package), `api/rx-plugin-working-tree-angular` / `-react` / `-vue` (the binding packages)
