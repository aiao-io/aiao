# Renaming @aiao/rxdb packages to @aiao/rx

Version `0.0.30` is the first release under the new names (`0.0.29` is the last release under the old ones). Update the dependencies listed below when upgrading.

| Old package                                                | New package                                              |
| ---------------------------------------------------------- | -------------------------------------------------------- |
| `@aiao/rxdb`                                               | `@aiao/rx`                                               |
| `@aiao/rxdb-{angular,react,vue}`                           | `@aiao/rx-{angular,react,vue}`                           |
| `@aiao/rxdb-adapter-*`                                     | `@aiao/rx-adapter-*`                                     |
| `@aiao/rxdb-plugin-*`                                      | `@aiao/rx-plugin-*`                                      |
| `@aiao/rxdb-{model,admin,i18n}` and `-angular/-react/-vue` | `@aiao/rx-{model,admin,i18n}` and `-angular/-react/-vue` |
| `@aiao/rxdb-{client-generator,devtools,taro,test}`         | `@aiao/rx-{client-generator,devtools,taro,test}`         |

The private projects in this repository were renamed too and are not published to npm: the Admin templates `@aiao/rxdb-admin-template-*` became `@aiao/rx-admin-template-*`, the DevTools extension `rxdb-devtools-extension` became `rx-devtools-extension`, and the internal module `@modules/rxdb-devtools-panel` became `@modules/rx-devtools-panel`. Only scripts or CI that reference the old project names or directories need the same rename after you clone the repository. If you use `@aiao/rxdb-adapter-desktop`, follow the [desktop adapter split](/migration/desktop-split.md) to choose the Electron or Tauri package.

## Public identifier renames

In the names of public classes, functions, types and exports, `RxDB` becomes `AiaoRx` (`aiaoRx` in lower camel case), and the instance property `rxdb` becomes `rx`. Signatures and behavior are unchanged; only the names differ.

| Old                                                                          | New                                                                |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `RxDB`, `RxDBOptions`, `RxDBError`, `RxDBBranch`                             | `AiaoRx`, `AiaoRxOptions`, `AiaoRxError`, `AiaoRxBranch`           |
| `provideRxDB`, `injectRxDB`, `useRxDB`, `RxDBProvider`                       | `provideAiaoRx`, `injectAiaoRx`, `useAiaoRx`, `AiaoRxProvider`     |
| `IRxDBAdapter`, `RxDBAdapterPGlite`, `RxDBAdapterSqliteBase`                 | `IAiaoRxAdapter`, `AiaoRxAdapterPGlite`, `AiaoRxAdapterSqliteBase` |
| `rxDBPluginHistory`, `rxDBPluginSync`                                        | `aiaoRxPluginHistory`, `aiaoRxPluginSync`                          |
| `handle_rxdb_change` (exported by `@aiao/rx-adapter-sqlite-core`)            | `handle_rx_change`                                                 |
| The instance property `rxdb` on adapters and options, e.g. `adapter.rxdb`    | `rx`, e.g. `adapter.rx`                                            |
| Angular selectors `rxdb-entity-detail`, `[rxdbChangeDetector]`               | `rx-entity-detail`, `[rxChangeDetector]`                           |
| Directive selectors `*rxdbAdminPage`, `[rxdbAdminRemount]`, `[rxdbTreeItem]` | `*rxAdminPage`, `[rxAdminRemount]`, `[rxTreeItem]`                 |

A case-sensitive replace over your own sources is enough: `RxDB`→`AiaoRx`, `rxDB`→`aiaoRx`, then rename variables and properties that hold the instance from `rxdb` to `rx`.

## Names inside the database changed too

The names stored in your database and used on the wire moved from `rxdb` to `rx`. **A local database is upgraded automatically the first time the new version calls `connect()`**; your application code needs no migration for it. Self-hosted servers need one upgrade script: see [identifier rename](/migration/persisted-identifiers.md).

| Object                                  | Old                                                                                                                 | New                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| System tables and physical names        | `rxdb_change`, `rxdb_branch`, `rxdb_migration` and so on, SQLite physical names `rxdb$rxdb_*`, PGlite schema `rxdb` | `rx_*`, `rx$rx_*`, schema `rx`                                                |
| Entity-name strings                     | `'RxDBChange'`, `'RxDBBranch'`, `'RxDBSync'`, `'RxDBMigration'`, `'RxDBGrantState'`                                 | `'AiaoRxChange'` and so on                                                    |
| Migration-table row names               | `__rxdb_system_schema__:` and so on                                                                                 | `__rx_system_schema__:` and so on                                             |
| Server tables, functions and channels   | `rxdb_mutations`, `rxdb_change`, `rxdb:changes` and so on                                                           | `rx_*`, `rx:changes` and so on (run the upgrade script)                       |
| Desktop directories and temporary files | `rxdb-data`, `rxdb-files`, `.rxdb-tmp` and so on                                                                    | `rx-data`, `rx-files`, `.rx-tmp` and so on (directories: see below the table) |
| Backup archives                         | format `rxdb-backup`, manifest key `rxdb`                                                                           | `rx-backup`, `rx`; the new version still reads old archives                   |

**Directories of desktop apps**: the Tauri host renames the old directories on first start. On Electron, your own main process decides the directory and the adapter does not rename it: keep the old name, or rename the directory on disk yourself before opening any database. If you change only the name in the code, the app opens an empty database without any error, see [identifier rename](/migration/persisted-identifiers.md#local-databases-upgrade-when-opened).

**Deliberately unchanged**, because they feed hashes, content addressing or the stored encoding and renaming them would break existing data: the `__rxdb_change_id__:` prefix of change rows, the value-envelope key `$rxdbChangeValue`, the commit fingerprint domains `rxdb.commit.*` and `rxdb.working-tree.*`, and the `RXDBBAK` magic at the start of a backup archive.

Your own `dbName`, `dataDir` (for example `idb://rxdb-${dbName}`) and business table names come from your code. The library neither reads nor changes them: **keep the existing values in an existing app**, because changing them points the app at an empty database.

## Upgrade steps

1. Update `package.json` using the table above. Use versions of the renamed packages from the same release.
2. Update imports, configuration paths, and package subpaths, then rename the public identifiers and Angular selectors as listed in the previous section.
3. Reinstall dependencies, then run type checks and tests. Do not apply a raw string replacement to database files, system tables, backup manifests or cross-process commands, and do not change your own database paths, `dbName` or `dataDir`; the library migrates its own names, see [persisted identifiers](/migration/persisted-identifiers.md).
4. Back up the database first (export it with the old version: the old version cannot read backups written by the new one), then upgrade every client that shares it. This release upgrades the system schema from 7 to 10. An older client that opens an upgraded database is refused by version instead of creating a second set of empty system tables, and there is no downgrade path.
5. If you run your own Supabase or Postgres server, run the upgrade script before upgrading clients: see [persisted identifiers](/migration/persisted-identifiers.md).
