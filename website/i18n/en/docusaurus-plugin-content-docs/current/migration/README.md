# Migration guides

Start with the packages and adapters your application uses. Check the framework and runtime versions before upgrading. [Compatibility matrix](/compatibility.md)

Each row links to the full procedure. Function names below are the `rx_*` names used since 0.0.30. Some of the linked Supabase pages still use the `rxdb_*` names from before the [identifier rename](/migration/persisted-identifiers.md).

## Application upgrades

| When to use the guide                     | What to review                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Upgrading from v0 to 1.0                  | Breaking changes and upgrade order. [v1 upgrade](/migration/v1.md)                                            |
| Upgrading or switching framework bindings | Providers, hooks, and composables for Angular, React, and Vue. [Framework bindings](/migration/frameworks.md) |
| Moving data to another storage backend    | Data export, import, and adapter registration. [Adapter migration](/migration/adapters.md)                    |
| Changing the structure of an entity       | How to migrate existing rows. [Schema migrations](/migration/schema.md)                                       |
| Choosing a package version                | Release policy and API stability commitments. [Versioning](/versioning.md)                                    |

## Plugin and package changes

| Change                           | Action                                                                                                                                                                                                                                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package names                    | Upgrade `@aiao/rxdb` dependencies to `@aiao/rx` and rename `RxDB` identifiers to `AiaoRx`. [Package rename](/migration/package-rename.md)                                                                                                                                  |
| Persisted identifiers            | System tables, Supabase SQL, channels, backup keys and desktop directories use `rx` instead of `rxdb`. Local databases upgrade when opened; run `rx-rename-upgrade.sql` on Supabase before upgrading clients. [Persisted identifiers](/migration/persisted-identifiers.md) |
| Desktop storage                  | Replace `@aiao/rxdb-adapter-desktop` with the Electron or Tauri package for the host. [Desktop split](/migration/desktop-split.md)                                                                                                                                         |
| Working tree and commit history  | Register `@aiao/rx-plugin-working-tree` before connecting. [Working tree split](/migration/working-tree-split.md)                                                                                                                                                          |
| Working tree discard and restore | `discard()` and `restore()` now change the business tables too. Discard unfinished restore sessions on the old version before upgrading. [Discard and restore](/migration/working-tree-discard-restore.md)                                                                 |
| Tree entities and queries        | Import `TreeRepository` from `@aiao/rx-plugin-tree` and the bindings from the matching framework package. [Tree split](/migration/tree-split.md)                                                                                                                           |
| Installing or upgrading a plugin | Check its setup order and required entities. [Plugin upgrades](/migration/plugins.md)                                                                                                                                                                                      |
| Plugin cleanup                   | Register cleanup in the scope passed to `install(scope)`. [Plugin lifecycle](/migration/plugin-scope.md)                                                                                                                                                                   |
| History and synchronization      | Use `@aiao/rx-plugin-history` for history and branches, and `@aiao/rx-plugin-sync` for push and pull. Sync methods now live on `syncManager`. [History and sync split](/migration/history-sync-plugins.md)                                                                 |
| Query cache                      | Applications using `SyncType.QueryCache` need the history, sync, and query-cache plugins. [Query-cache split](/migration/querycache-plugin.md)                                                                                                                             |

## Remote adapters

| Change                       | Action                                                                                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Supabase network errors      | Use `isNetworkError` to identify offline failures reported as `NetworkOfflineError`. [Network errors](/migration/supabase-network-errors.md)                                                                                                           |
| Supabase update pushes       | Apply the updated SQL before upgrading the client. The `rx_mutations` function accepts `p_updates` for ordinary updates. [Update pushes](/migration/supabase-update-push.md)                                                                           |
| Supabase change log ordering | Reapply the `02` SQL script so log IDs follow commit order during pulls. [Change log order](/migration/supabase-change-log-order.md)                                                                                                                   |
| Supabase backend identity    | Apply the SQL before upgrading. Handle `RemoteBackendMismatchError` when a backend is rebuilt. Custom remote adapters implement `backendId()`. [Backend identity](/migration/supabase-remote-backend.md)                                               |
| Supabase sync access         | Use an authenticated client before applying the updated SQL. Register owners for existing branches. [Sync access](/migration/supabase-sync-access.md)                                                                                                  |
| Supabase change history      | Apply the sync access migration and reload your `rx_caller_can_edit` override. [Change history](/migration/supabase-change-history.md)                                                                                                                 |
| Supabase member permissions  | Apply the updated `04` SQL, your `rx_caller_can_edit` override and the permission script in one transaction. [Member permissions](/migration/supabase-member-permissions.md)                                                                           |
| Supabase pull counts         | One transaction counts as one record. Apply the updated `02` and `04` SQL; client and server can be upgraded in either order. Code that builds `PullResult` adds the required `pulledRecords`. [Pull counts](/migration/supabase-pull-record-count.md) |
| Supabase sync status batch   | Apply the updated `02` SQL, your `rx_caller_buckets` override and the permission script in one transaction, then upgrade the client. [Sync status batch](/migration/supabase-sync-status-batch.md)                                                     |
| Many-to-many junction IDs    | Add ID and timestamp columns, change existing IDs to derived ones, and register the junction table for sync, in this order. Then upgrade the client. [Junction IDs](/migration/many-to-many-junction-id.md)                                            |
| Supabase foreign-key cycles  | Apply the updated `04` SQL and permission script in one transaction. Reload your `rx_caller_can_edit` override before upgrading. [Foreign-key cycles](/migration/supabase-fk-cycle-push.md)                                                            |
| Supabase push receipts       | Apply the SQL before upgrading. Custom adapters must return per-change `results` from `mergeChanges`. [Push receipts](/migration/supabase-push-receipts.md)                                                                                            |
| HTTP pagination              | Rename `ctx.cursor` to `ctx.pageToken` and `nextCursor` to `nextPageToken`. [HTTP page tokens](/migration/http-page-token.md)                                                                                                                          |

## Other public API changes

| Change                   | Action                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RemoteSyncOptions`      | Pass the conflict resolver through `PullOptions.conflictResolver`. [Remote sync options](/migration/remote-sync-options.md)                                         |
| Cross-realm writer lease | Coordinate exclusive access across browser contexts or processes in your deployment. [Writer lease removal](/migration/writer-lease-removal.md)                     |
| `RxDBBranch`             | Migrate callers of the four tree queries and `RxDBBranchTreeRuleGroup`. [Branch queries](/migration/branch-detree.md)                                               |
| Generator defaults       | Function-valued defaults now fail during generation. Review defaults using `bigint`, `Uint8Array`, or `Date`. [Generator defaults](/migration/generator-default.md) |
| Model action columns     | Pass `canDelete` as the third argument to `actionsColumn` and the view label as the fourth. [Action columns](/migration/actions-column-can-delete.md)               |
| SQL helper functions     | Pass a `WorktreeTableSet`. Use `WorktreeTableSet.MAIN` for code that works only with the main checkout. [Table set parameter](/migration/table-set-parameter.md)    |
