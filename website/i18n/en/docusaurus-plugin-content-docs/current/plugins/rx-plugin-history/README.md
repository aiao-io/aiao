# @aiao/rx-plugin-history

> Implements: [US-025 core plugin extraction](https://github.com/aiao-io/aiao/blob/main/requirements/stories/core/US-025-core-plugin-extraction.md)

History, undo/redo, and branches. Install it and `rx.versionManager` exists.

Core `@aiao/rx` keeps the **primitives**: three system tables (`AiaoRxBranch` / `AiaoRxChange` / `AiaoRxSync`), change encoding, the conflict model, sync eligibility checks, and `getCurrentBranch()`. These are not exclusive to the history subsystem — change log triggers write `branchId` directly, `AiaoRxChange.branch` generates a real `REFERENCES rx$rx_branch(id)` foreign key, and the whole reactive incremental pipeline runs on `rx_change`. What moved into this package are the **consumers**: reading history, undo/redo, and creating / switching / merging / removing branches.

Push-pull sync scheduling is **not here** — it lives in [@aiao/rx-plugin-sync](../rx-plugin-sync/README.md): `rx.syncManager.push()` / `.pull()` / `.sync()`. That plugin declares `inject: ['plugin:history']`, and the dependency is one-directional — this package does not know about the sync package.

## Installation

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-history
```

## Usage

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';

const rx = new AiaoRx({
  dbName: 'notes',
  entities: [Note],
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});

// Pass the factory function itself, do not call it; must run before connect() — connect() calls init() internally
rx.use(aiaoRxPluginHistory).adapter('wa-sqlite' /* … */);

await rx.connect('wa-sqlite');

// Undo and redo
await rx.versionManager.history().undo();
await rx.versionManager.history(Note).redo(2);

// Branches: make changes on feature-a, switch back to main, then merge feature-a into the current branch
await rx.versionManager.createBranch('feature-a');
await rx.versionManager.switchBranch('feature-a');
// …changes on feature-a…
await rx.versionManager.switchBranch('main');
await rx.versionManager.mergeBranch('feature-a');
```

When `use()` runs matters: called before `init()`, the plugin is installed during `init()`; called after, it installs immediately — and `connect()` calls `init()` internally. Write it after `connect()` and the first batch of changes has already missed the history subscription.

## Main capabilities

| Group    | Entry points                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| History  | `history(scope?)` → `histories$` / `undoHistories$` / `redoHistories$` / `count$` / `undoBarrier$` / `redoBarrier$` / `undo()` / `redo()` |
| Branches | `createBranch()` / `switchBranch()` / `mergeBranch()` / `removeBranch()`                                                                  |
| Compare  | `compareBranches()` / `previewMerge()`: compare two branches and preview a merge (with overwrite annotations) without switching branches  |
| Counts   | `pushableCount$` / `pullableCount$`                                                                                                       |
| Restore  | `restoreEntity()`                                                                                                                         |

`history()` resolves its scope from the argument: no argument = the whole database, an entity class = that repository, an instance = that row. Undoing a cross-scope transaction throws `AiaoRxCrossScopeTransactionError` instead of undoing half of it — half a transaction is much harder to debug than a failure.

**Undo / redo stop at a child branch's fork point.** Changes on the current branch that are no later than a child branch's fork point have been inherited by that child branch: undoing or redoing them would make the reverse patches the child recorded stale, so switching back to the current branch would read wrong values, and comparisons and merge previews would be distorted too. Therefore they do not enter `undoHistories$`, and `undo()` / `redo()` do nothing when they reach that step; `undoBarrier$` / `redoBarrier$` give the reason (`{ reason: 'inherited_by_branch', branchIds }`) for the UI to explain why the button is disabled. Changes made before creating a branch cannot be undone once the branch exists — the same reason git does not rewrite the history a branch is based on; the restriction lifts after you delete the child branches that inherited them. To change it back, just make the change again.

**Redo stops at a step that a push has already passed.** Redo keeps the change's original number, and a push only looks at changes after the position it last reached. Suppose you edit A, create B and delete it again, undo only A (undo for a single record), and push. Creating and deleting B cancel each other out, so there is nothing to send, but the position still moves past A. Redoing A now would leave the change on this device only, and it would not count as pending. So `redo()` does nothing, and `redoBarrier$` gives `{ reason: 'passed_by_push' }`. To change it back, make the change again.

- When a push has accepted or rejected changes, the redo history of this tab is cleared, and no reason is given. This is what an ordinary push does.
- Redo is also blocked while a push of this tab is waiting for its result, and the reason appears after you try to redo once. If the push fails, the restriction lifts.
- A push of another tab that is waiting for its result does not block redo: the redo completes, the change still counts as pending, and the next push sends it.
- When a change is rejected, nothing you undid before that can be redone, whichever table or row was rejected.
- When another tab did the push: if a change was rejected, the redo history of this tab is cleared too. Otherwise the reason appears after you try to redo once in this tab.
- Replaying offline QueryCache changes can pass a change as well. The reason appears when the replay ends, and the redo history is not cleared.
- `redoBarrier$` has two reasons. Check `reason` before you read `branchIds`.

When the instance is mounted on a writable checkout (the working-tree plugin's `checkouts.mount()`), the current branch is the branch that table set holds: `mergeBranch()` merges into it and lands in that table set, and only entities that exist in that table set are merged; `previewMerge()` and `compareBranches()` use the same criterion (only list members of that table set: entities outside the shadow table set do not move when switching branches in a checkout); the pushable count is 0 (only the main checkout syncs). A branch held by a writable checkout cannot be removed with `removeBranch()` — it throws `WorktreeBranchHeldError`.

## Without the plugin

`rx.versionManager` **does not exist** (it reads `undefined`); core does not provide a do-nothing shell. This is a visible contract for downstream consumers, not a degraded path:

- **DevTools**: `DevToolsAiaoRx.versionManager` is an optional member; the connector honestly reports "branch capability unavailable" instead of pretending there are "no branches".
- **Sync state hub**: `SyncStateHub` stays in core, but the pushable count is wired by this plugin through `bindPushableCount()`. Without the plugin, that reading is simply unmaintained — which is the truth. The pullable count belongs to `@aiao/rx-plugin-sync`: it picks up the `requestPullableRefresh()` calls that remote adapters emit.
- **Types**: `versionManager` is declared by this package's `declare module '@aiao/rx'`. Modules that only consume it without installing it (framework components, shared UI) should write `import type {} from '@aiao/rx-plugin-history';` — it pulls the type declarations into the compilation unit and is fully erased at emit time, so it creates no runtime dependency.

## Connection epochs

The plugin declares `lifecycle: 'scoped'`; all three host mutations are registered on the scope received by `install(scope)` and released in reverse order on `disconnectAll()` — the host never calls `destroy()`: the `VersionManager` instance itself (with its `destroy()`), the `rx.versionManager` slot, and the `syncState.bindPushableCount()` subscription. A new `connect()` installs a brand-new manager instead of reviving the previous epoch's — the event bus the latter points to has been torn down.

This package declares **no `inject`**, so it finishes installing during `init()`; `@aiao/rx-plugin-sync` declares `inject: ['plugin:history']` and waits for this package — that slot only exists after `await connect()`.

The plugin declares **no `inject`**: `VersionManager.init()` only attaches listeners and subscriptions and issues not a single adapter read or write. Declaring `adapter:local` would push installation behind the bootstrap chain, but the branch stream must be subscribed before the first `rx_change` event arrives.

## Migration

To upgrade from the version where `versionManager` hung directly on core, see [History and sync extraction](../../migration/history-sync-plugins.md).
