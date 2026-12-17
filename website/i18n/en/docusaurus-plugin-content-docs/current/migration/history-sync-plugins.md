# History and sync package split

History / undo-redo / branches moved from `@aiao/rx` into `@aiao/rx-plugin-history`, and push/pull sync moved into `@aiao/rx-plugin-sync`. **This is a breaking change**: core no longer auto-creates `versionManager`, and the sync methods moved to a new mount point.

Applications that only use local storage and never touch history or sync are unaffected and can upgrade as-is.

## First decide which packages you need

| Capability in use                                            | Packages needed                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| Local reads and writes only                                  | No plugin                                                      |
| Undo/redo / history queries / branches (`rx.versionManager`) | `@aiao/rx-plugin-history`                                      |
| Push/pull sync (`syncRepository` / `push` / `pull`, etc.)    | `+ @aiao/rx-plugin-sync`                                       |
| `SyncType.QueryCache` entities                               | `+ @aiao/rx-plugin-querycache` (all three together, see below) |

The sync plugin declares `inject: ['plugin:history']`: the history plugin is a hard prerequisite before it can become active. **Installing sync requires installing history too.** With only sync installed, the host does not install it and warns once; the `rx.syncManager` slot therefore does not exist.

## 1. Install and register

```bash
pnpm add @aiao/rx-plugin-history @aiao/rx-plugin-sync
```

```diff
 import { AiaoRx, SyncType } from '@aiao/rx';
+import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
+import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

 const rx = new AiaoRx({ dbName: 'my-app', entities: [Todo] , sync: { … } });
 rx.adapter('wa-sqlite', /* … */).adapter('supabase', /* … */);
+// Order is irrelevant: the host sorts by `inject` topology, history is always installed first
+rx.use(aiaoRxPluginHistory);
+rx.use(aiaoRxPluginSync);

 await rx.connect('wa-sqlite');
```

`use()` takes the **plugin factory function itself**; do not call it (`rx.use(aiaoRxPluginSync)`, not `rx.use(aiaoRxPluginSync())`).

## 2. Sync methods move to a new mount point

Sync as a whole moved from `rx.versionManager` to `rx.syncManager`:

```diff
-await rx.versionManager.syncRepository('public', 'Todo');
-await rx.versionManager.push();
-await rx.versionManager.pull();
+await rx.syncManager.syncRepository('public', 'Todo');
+await rx.syncManager.push();
+await rx.syncManager.pull();
```

### Members that moved to `rx.syncManager`

| Method                                                    | Purpose                                       |
| --------------------------------------------------------- | --------------------------------------------- |
| `pull` / `push` / `sync`                                  | Whole-database push and pull                  |
| `pullRepository` / `pushRepository` / `syncRepository`    | Per-repository push and pull                  |
| `bulkSync`                                                | Batch sync in dependency order                |
| `syncBranches`                                            | Branch table sync                             |
| `cleanupExpired`                                          | Remove rows that no longer satisfy the filter |
| `checkRepositoryUpdates`                                  | Probe whether the remote has new changes      |
| `getRepositorySyncStatus` / `getAllRepositorySyncStatus`  | Sync status queries                           |
| `refreshPullableCount`                                    | Recompute the pending pull count              |
| `getRepositoryDependencyGraph` / `getRepositorySyncOrder` | Repository dependency order                   |

### Members that stay on `rx.versionManager`

| Method                                           | Purpose                           |
| ------------------------------------------------ | --------------------------------- |
| `createBranch` / `removeBranch` / `switchBranch` | Create / remove / switch branches |
| `mergeBranch`                                    | Merge branches                    |
| `history()`                                      | History scope API                 |
| `restoreEntity`                                  | Restore an entity from history    |
| `resetSessionState`                              | Reset session state               |

`getLocalRepositories` / `getRemoteRepositories` / `getCurrentBranch` exist on **both sides**; call them through whichever manager you already hold — no need to change mount points for them.

## 3. When the slots are available

Both slots are mounted by the plugins with `Object.defineProperty` inside the connection epoch and removed on disconnect:

```ts
const rx = new AiaoRx({ … });
rx.use(aiaoRxPluginHistory);
rx.use(aiaoRxPluginSync);

rx.versionManager; // ❌ undefined — not connected yet

await rx.connect('wa-sqlite');

rx.versionManager; // ✅
rx.syncManager; // ✅

await rx.disconnectAll();

rx.syncManager; // ❌ slot removed
```

Without the plugins installed, reading either slot yields `undefined`, **not** a do-nothing shell — core does not provide fallbacks.

## 4. Symptoms of a missing package

| Symptom                                                                       | Cause                                                                                |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Type does not exist at the import (`Property 'versionManager' …`)             | `@aiao/rx-plugin-history` is not installed                                           |
| Type exists, runtime `undefined`                                              | The package is installed but not `use()`d, or `await connect()` has not happened yet |
| `rx.syncManager` is always `undefined`, one dependency warning in the console | Sync is installed but history is not                                                 |
| `versionManager.syncRepository is not a function`                             | Sync methods moved to `syncManager` (see the table above)                            |

## QueryCache applications need all three packages

Entities that declare `SyncType.QueryCache` check two slots at `connect()`: the read engine comes from the querycache plugin, and **the offline write outbound queue comes from the sync plugin**. Such applications therefore need all three packages — history + sync + querycache; missing any one throws `AiaoRxMissingPluginError` from `connect()`. See [Query-cache read engine split](./querycache-plugin.md).

## See also

- [Sync strategy](../collaboration/sync.md): the full `syncManager` usage
- [Branch management](../collaboration/branch.md): the `versionManager` branch APIs
- [Query-cache read engine split](./querycache-plugin.md)
- [Plugin lifecycle migration](./plugin-scope.md): the `install(scope)` contract and epoch revocation
- [Versioning and API stability](../versioning.md)
