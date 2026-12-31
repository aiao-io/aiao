# Desktop adapter split: `rxdb-adapter-desktop` → `-electron` / `-tauri`

`@aiao/rxdb-adapter-desktop` was split into two packages by runtime in 0.0.26, and the [package rename](/migration/package-rename.md) in 0.0.30 gave them their current names:

| Runtime  | 0.0.25                       | 0.0.26 to 0.0.29              | Since 0.0.30                |
| -------- | ---------------------------- | ----------------------------- | --------------------------- |
| Electron | `@aiao/rxdb-adapter-desktop` | `@aiao/rxdb-adapter-electron` | `@aiao/rx-adapter-electron` |
| Tauri    | `@aiao/rxdb-adapter-desktop` | `@aiao/rxdb-adapter-tauri`    | `@aiao/rx-adapter-tauri`    |

This guide is for apps that still use `@aiao/rxdb-adapter-desktop`, whose only version on npm is `0.0.25`. If you already use `@aiao/rxdb-adapter-electron` or `@aiao/rxdb-adapter-tauri`, you only need the [package rename](/migration/package-rename.md).

The old package will not be retracted and will **not be marked `deprecated`**: it stays on the registry and may keep receiving updates, so installing it prints no deprecation warning. Existing installs keep working, and this guide drives the migration. Under the [versioning and API stability policy](/versioning.md), breaking changes are allowed in minor versions during 0.x.

**You do not have to move any data yourself.** A database is still a single SQLite file, the rule that derives the logical database name (`${dbName}.sqlite3`) has not changed, and every 0.0.25 error code still exists. Besides the import paths, symbol names and adapter registration name covered below, going straight from 0.0.25 to a current version needs attention in four places:

- **The preload global key**: `__aiaoRxdbDesktopHost__` became `__aiaoRxDesktopHost__`. The key is written in your own preload script, so change it there too; otherwise connecting fails with `host_unavailable`.
- **Your main process decides the database directory**: the adapter package neither reads nor renames it. The 0.0.25 example used `rxdb-data`, the current example uses `rx-data`. An app that shipped with the old example can simply keep the old directory name. To switch to the new name, rename the directory yourself before opening any database, see [Persisted and cross-process identifier rename](/migration/persisted-identifiers.md#local-databases-upgrade-when-opened). If you change only the string in the code and not the directory, the app opens an empty database without any error.
- **The wire protocol version**: it went from `1` to `2` (since 0.0.28). The main process and the renderer must come from the same package version and ship together.
- **System tables inside the database**: a new client upgrades them the first time it opens the database, and there is no way back. A 0.0.25 database is at system schema 3, while this upgrade has only been tested with databases from 0.0.28 and later (schema 7 and up). Before upgrading, quit the app and copy the database file together with the `-wal` and `-shm` files of the same name.

## Why split

The privileged sides of the two runtimes are different things: the host on the Electron side is written with `node:sqlite`, and the host on the Tauri side is Rust. In a single package, a Tauri app downloads a Node host it never uses, an Electron app downloads the Tauri transport, and the release cadence of each side holds the other back.

The shared layer (the wire protocol, the renderer client, the storage configuration union and the error types) moved down into `@aiao/rx-adapter-sqlite-core/desktop-host`, and both new packages re-export it unchanged. Apart from the symbols listed in [section 3](#3-removed-and-renamed-symbols), named imports therefore only need the new package name. Only when you write your own host or transport is there a reason to import that subpath directly.

## 1. Swap the package

```bash
# Electron
pnpm remove @aiao/rxdb-adapter-desktop
pnpm add @aiao/rx-adapter-electron

# Tauri
pnpm remove @aiao/rxdb-adapter-desktop
pnpm add @aiao/rx-adapter-tauri
```

Other packages such as `@aiao/rxdb` move to `@aiao/rx*` at the same time, and public identifiers such as `RxDB` become `AiaoRx`, see [package rename](/migration/package-rename.md).

The existing entry points are split the same way; only the package names changed:

| Purpose                             | Old                               | New                              |
| ----------------------------------- | --------------------------------- | -------------------------------- |
| Renderer / WebView                  | `@aiao/rxdb-adapter-desktop`      | `@aiao/rx-adapter-electron`      |
| Electron main process / its workers | `@aiao/rxdb-adapter-desktop/host` | `@aiao/rx-adapter-electron/host` |
| Tauri WebView                       | `@aiao/rxdb-adapter-desktop`      | `@aiao/rx-adapter-tauri`         |

`@aiao/rx-adapter-tauri` has **no** `./host` subpath: that side is Rust, ships with the application binary, and is not distributed through npm. `@aiao/rx-adapter-electron` also gained `./pglite` and `./pglite-host` for PGlite; apps that only use SQLite can ignore them, see [Electron adapter](/adapters/electron.md).

## 2. The adapter registration name goes from one to two

The old package registered as `'desktop'` (the constant `DESKTOP_ADAPTER_NAME`) with the adapter class `RxDBAdapterDesktop`. Now each runtime has its own pair:

```ts
// Electron
import { ELECTRON_ADAPTER_NAME, AiaoRxAdapterElectron } from '@aiao/rx-adapter-electron';
// ELECTRON_ADAPTER_NAME === 'sqlite-electron'

// Tauri
import { AiaoRxAdapterTauri, TAURI_ADAPTER_NAME } from '@aiao/rx-adapter-tauri';
// TAURI_ADAPTER_NAME === 'sqlite-tauri'
```

The new names follow the repository's existing `<engine>-<runtime>` convention (like `wa-sqlite-miniprogram`). Keeping `'desktop'` was not an option: `AiaoRxAdapters` is a type table keyed by registration name, and two adapter classes sharing one key would overwrite each other.

Three places must change together — registration, `sync.local.adapter`, and `connect`:

```ts
const rx = new AiaoRx({
  dbName: 'demo',
  entities: [],
  sync: { type: SyncType.None, local: { adapter: ELECTRON_ADAPTER_NAME } }
});

rx.adapter(ELECTRON_ADAPTER_NAME, async database => new AiaoRxAdapterElectron(database));
rx.init();
await rx.connect(ELECTRON_ADAPTER_NAME);
```

Wherever the constant was used, changing the import is enough. **Places that hardcode the string `'desktop'` need a manual search**: in TypeScript the compiler flags them (`'desktop'` is no longer a valid key of `AiaoRxAdapters`), but strings in JSON configs, environment variables, or templates are invisible to the compiler.

## 3. Removed and renamed symbols

Main entry (renderer / WebView):

| Old                                               | New                                            | Notes                                                                                 |
| ------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| `DESKTOP_ADAPTER_NAME`                            | `ELECTRON_ADAPTER_NAME` / `TAURI_ADAPTER_NAME` | The value changed too, see the previous section                                       |
| `RxDBAdapterDesktop`                              | `AiaoRxAdapterElectron` / `AiaoRxAdapterTauri` | One class split into two, each bound to one runtime                                   |
| `RxDBAdapterDesktopError`                         | `AiaoRxAdapterDesktopError`                    | Renamed with the brand; still the same class                                          |
| `RxDBAdapterDesktopErrorCode`                     | `AiaoRxAdapterDesktopErrorCode`                | Renamed with the brand; all old values remain and new ones were added                 |
| `assertSupportedDesktopStorage(runtime, storage)` | `assertDesktopSqliteStorage(storage)`          | One parameter fewer; the return type is an assertion signature that narrows the input |
| `DesktopRuntime`                                  | Removed                                        | The runtime is now determined by which package you import                             |
| `SupportedDesktopStorage<TRuntime>`               | Removed                                        | Same reason: the generic parameter has no values left                                 |

All other exports **keep their names**. The `Desktop*` prefix on shared symbols is **deliberately kept**: they are the layer shared by both runtimes, and renaming them to `Electron*` would be inaccurate.

`./host` entry (Electron only):

| Old                                              | New                                                |
| ------------------------------------------------ | -------------------------------------------------- |
| `createDesktopSqliteHost`                        | `createElectronSqliteHost`                         |
| `DesktopSqliteHost` / `DesktopSqliteHostOptions` | `ElectronSqliteHost` / `ElectronSqliteHostOptions` |
| `RxDBAdapterDesktopError`                        | `AiaoRxAdapterDesktopError`                        |
| `RxDBAdapterDesktopErrorCode`                    | `AiaoRxAdapterDesktopErrorCode`                    |
| `assertSupportedDesktopStorage`                  | `assertDesktopSqliteStorage`                       |
| `DesktopRuntime`                                 | Removed                                            |

All other exports keep their names, including `NodeSqliteEngine`, the protocol constants and the protocol types.

## 4. Tauri users: the host is a Rust crate, not distributed through npm

0.0.25 had neither a transport nor a host for Tauri, so you had to write both yourself. Now both halves exist:

- The WebView side is in `@aiao/rx-adapter-tauri`: `createTauriHostTransport` connects `invoke` / `listen` to the protocol. The `transport` option of `AiaoRxAdapterTauri` is **required**: Tauri has no preload layer, so there is no global key the adapter could read by itself.
- The `rusqlite` host that actually opens the database (the `rx_desktop_request` command, the engine, the session table) is the crate `aiao-rx-tauri` in the repository. It is not published to crates.io yet; reference it as a git dependency as shown in [Tauri adapter](/adapters/tauri.md).

**Upgrade the JS package and the Rust host together.** The renderer sends a side-effect-free `handshake` **before** `open` to verify the protocol version, so a version mismatch does not leave an empty database file on disk. An old host that does not recognize this request replies `protocol_violation: unknown request kind handshake`; the adapter rethrows it to the caller and does **not** fall back to a direct `open`, because the whole point of a version number is to forbid downgrades. Electron users usually never see this: both sides come from the same package version, unless your app bundles an older main-process build.

## 5. One-shot replacement

The changes are mechanical. Run a bulk replacement first, then let the type checker find the rest:

```bash
# Electron side. Use perl, not sed: `\b` and `-i` behave differently between GNU and BSD sed.
rg -l '@aiao/rxdb-adapter-desktop|DESKTOP_ADAPTER_NAME|DesktopSqliteHost|RxDBAdapterDesktop|assertSupportedDesktopStorage|__aiaoRxdbDesktopHost__' src/ \
  | xargs perl -pi \
    -e 's#\@aiao/rxdb-adapter-desktop/host#\@aiao/rx-adapter-electron/host#g;' \
    -e 's#\@aiao/rxdb-adapter-desktop#\@aiao/rx-adapter-electron#g;' \
    -e 's#\bDESKTOP_ADAPTER_NAME\b#ELECTRON_ADAPTER_NAME#g;' \
    -e 's#\bRxDBAdapterDesktop\b#AiaoRxAdapterElectron#g;' \
    -e 's#\bRxDBAdapterDesktopError(Code)?\b#AiaoRxAdapterDesktopError$1#g;' \
    -e 's#\bcreateDesktopSqliteHost\b#createElectronSqliteHost#g;' \
    -e 's#\bDesktopSqliteHost(Options)?\b#ElectronSqliteHost$1#g;' \
    -e 's#\bassertSupportedDesktopStorage\b#assertDesktopSqliteStorage#g;' \
    -e 's#\b__aiaoRxdbDesktopHost__\b#__aiaoRxDesktopHost__#g;'

# The compiler finds the rest: 'desktop' strings, the assertDesktopSqliteStorage parameter count, renames in other packages
pnpm tsc --noEmit
```

`RxDBAdapterDesktopError` must not become `AiaoRxAdapterElectronError`; it was only renamed with the brand, so it has a line of its own. The word boundary in `\bRxDBAdapterDesktop\b` already shields it (the `E` that follows is also a word character, so no boundary forms), but widening the pattern would hit it.

## See also

- [Versioning and API stability](/versioning.md): deprecation cycles and the public API surface
- [Compatibility matrix](/compatibility.md): Node / Electron / framework version mapping
- [Switching adapters and migrating data](/migration/adapters.md): read this when you are changing the storage backend, not just the package name
