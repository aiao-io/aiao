# Versioning and API stability

This page defines the versioning conventions, public API surface, deprecation cycle, and breaking-change review process for the Aiao packages. It is also the public face of [`requirements/versioning-policy.md`](https://github.com/aiao-io/aiao/blob/main/requirements/versioning-policy.md) in the repository.

## semver conventions

Aiao follows [semver 2.0](https://semver.org/): `major.minor.patch`.

### The 0.0.x phase (current)

**Any `0.0.x` release may be incompatible with the one before it. Pin exact versions.** The public API, types, and stored data can all change. Both `0.0.30` and `0.0.31` contain breaking changes.

```bash npm2yarn
npm install --save-exact @aiao/rx
```

Write an exact version such as `"0.0.31"`. Do not write `~0.0.31` or `latest`: both can resolve to a later release the next time you install. Before you upgrade, read the breaking changes and known issues for that version in the [CHANGELOG](https://github.com/aiao-io/aiao/blob/main/CHANGELOG.md), then follow the [migration guide](/migration/README.md).

See the [compatibility matrix](/compatibility.md#published-versions) for the current version and the packages on npm.

### Before and after 1.0

The public API is not frozen during `0.x`, so a minor version may contain breaking changes too. A 1.0 release marks the start of stable maintenance. From then on:

- **Patch** (`z` in `x.y.z`): backward-compatible bug fixes.
- **Minor** (`y`): backward-compatible new features.
- **Major** (`x`): breaking changes, which only ship with major versions.

### Unified versioning

All published `@aiao/*` packages form a **fixed release group** and share one version number. Upgrade them together; do not mix versions.

### Dependencies between the packages

The core package `@aiao/rx` is always a peer dependency of the other packages: your project installs it, and there is one copy of it. The other `@aiao/*` packages are peers in some places and regular dependencies in others; regular dependencies are installed for you.

In the repository all of these are written as `workspace:^`. Packing rewrites them to `^<the version being released>`. For example, `@aiao/rx-plugin-history@0.0.33` declares `"@aiao/rx": "^0.0.33"` (peer) and `"@aiao/utils": "^0.0.33"` (regular dependency).

How much `^` allows depends on the version number:

| Range         | Allows                                                                               | Does not allow                                      |
| ------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `^0.0.33`     | only `0.0.33`                                                                        | `0.0.34`, `0.1.0`                                   |
| `^0.1.0-rc.1` | `0.1.0-rc.1`, later candidates of it (`0.1.0-rc.2`), and every final `0.1.x` release | `0.1.1-rc.1`, `0.2.0-rc.1`, `0.2.0`                 |
| `^0.1.0`      | every final `0.1.x` release                                                          | any release candidate such as `0.1.0-rc.1`; `0.2.0` |

A `0.0.x` package therefore accepts only its own version. Packages from `0.1.x` and release candidates accept later versions.

**Pin every `@aiao/*` package you use to the same exact version, and change them all together when you upgrade.** Do not rely on the package manager to notice a mix:

- **A plugin newer than core** (or in a different range): npm stops with `ERESOLVE`. pnpm prints one warning by default and finishes the install. To make pnpm stop too, set `strictPeerDependencies: true` in `pnpm-workspace.yaml`; it then fails with `ERR_PNPM_PEER_DEP_ISSUES`.
- **When core is a release candidate, pnpm can miss a mix.** During an install it checks peers as if the `-rc.N` of core were not there. Core `0.1.0-rc.1` with a plugin at `0.1.0-rc.2` or `0.1.0` is outside the range in the table above, yet pnpm prints no warning, and the install finishes even with `strictPeerDependencies: true`. npm still stops with `ERESOLVE`.
- **Core newer than a plugin but still in range** (for example core `0.1.1` with a plugin at `0.1.0`): neither npm nor pnpm says anything.

This is how npm 11 and pnpm 12 behave. `pnpm peers check` finds the two release candidate cases above, but not core `0.1.1` or `0.1.1-rc.1` with a plugin at `0.1.0`. To be sure nothing is mixed, compare the version numbers as in step 2 below.

**Packages that are not in your `package.json` are not pinned.** If you pin only `@aiao/rx` and a plugin, the `@aiao/utils` they bring in is still resolved through `^`. With `0.1.x` and release candidates, it can move to a later version whenever dependencies are resolved again. To avoid that:

1. Commit the lockfile. With a lockfile, a reinstall does not change versions.
2. After an upgrade, check which versions were installed. They should all be the same: `pnpm list "@aiao/*" --depth Infinity` or `npm ls --all`.
3. To hold the version, set it with `overrides`. npm reads it from `package.json`, pnpm from `pnpm-workspace.yaml`:

```yaml
# pnpm-workspace.yaml
overrides:
  '@aiao/utils': 0.0.33
```

When you upgrade, change the version in `overrides` too.

## The public API surface

"Public API" = the symbols exported from each package's `src/index.ts` (and its declared subpath entries) that are not marked `@internal`.

**Not** public API — changeable at any time without counting as breaking:

- Internal implementations not exported from the package entry
- Symbols marked `@internal` / `@alpha` / `@experimental`
- Internal file structure of `dist`, bundle artifact layout
- Test fixture packages (e.g. `@aiao/rx-test`)

Framework-related public APIs must stay **symmetric across Angular / React / Vue**: a missing framework counts as unfinished, not as "not provided on that framework".

## Deprecation cycle

1. Symbols planned for removal are first marked `@deprecated`, with the alternative given in the TSDoc.
2. A deprecated symbol stays for at least **one minor version** (one major-version cycle after 1.0) before removal.
3. Removal happens in a breaking version and is recorded in the [migration guide](/migration/v1.md).

During `0.0.x`, some renames and changes skip this cycle, such as the package-wide rename in `0.0.30`. The CHANGELOG is authoritative.

Example (a real export from `@aiao/rx`):

```typescript
/**
 * @deprecated Kept only to avoid breaking the export surface: it is not in {@link AiaoRxEventMap},
 * and nothing in the repository dispatches it, so subscribing never receives anything.
 * Use {@link REMOTE_ENTITY_INVALIDATED_EVENT} to observe remote changes.
 */
export const REMOTE_CHANGES_PENDING_EVENT = 'REMOTE_CHANGES_PENDING' as const;
```

## Breaking-change review process

The public API surface is guarded by **API baseline snapshots**, with **main entries and subpath entries treated equally**:

1. Each public package records its exported symbol surface in `requirements/api-baseline/<pkg>.json`, one record for the main entry
   (`@aiao/rx-plugin-graph`) and one per subpath entry (`@aiao/rx-plugin-graph/sqlite`).
2. CI compares against the baseline on every change with `scripts/audit/api-surface.mjs --check`.
3. An undeclared surface change → **check fails**. A missing export on a subpath, or an entire subpath entry disappearing, counts as breaking, under the same grading as the main entry.
4. For a genuinely intended change: update the baseline snapshot, mark whether the PR is breaking, and add migration notes where needed.

:::note Every subpath entry in `exports` is in the baseline

The only exception is asset entries with no export surface — see the next paragraph.

`api-surface.mjs` also has an asset-entry whitelist (`ASSET_SUBPATHS`): such entries (wasm / CSS / worker scripts) have no export surface to scan, so they can only be skipped explicitly, with their contents guarded by supply-chain audits instead. The whitelist holds three kinds: the stylesheets of the packages,
`@aiao/rx-adapter-miniprogram`'s `./alipay-random-worker.js`, and `@aiao/rx-adapter-wa-sqlite`'s `./wa-sqlite-async.wasm` and `./wa-sqlite.wasm`. It is checked in both directions:
an entry registered for a path that no longer exists in the package, or a registered package that has left the scan scope, also fails the gate.

:::

Public types additionally have compile-time contract tests (e.g. `@aiao/rx`'s `public-type-compatibility` test and each package's `public-contract` consumers) that prevent accidental breakage from both the type and runtime dimensions.

## How a version level is decided

- Commits follow [Conventional Commits](https://www.conventionalcommits.org/zh-hans/): `fix:` → patch, `feat:` → minor, `feat!:` / `BREAKING CHANGE:` → major.
- Maintainers start a release by hand on a version tag, and GitHub Actions publishes it after approval; the version number is specified explicitly during 0.x (Nx downgrades `feat:` to patch while major is 0).
- A breaking diff in the API baseline fails the PR check; breaking changes must be declared truthfully in the changelog with a migration page, regardless of whether the commit is marked breaking.

Versions that touch the system schema or the change codec must also pass the migration release manifest and gate:
`pnpm nx run @aiao/source:migration-release-gate` (runs on every PR CI). The gate fails when a migration version lacks its published bridge tag or the old-bundle isolation strategy.

## Experimental tier

The following capabilities are outside the 1.0 compatibility commitment; breaking changes only need a changelog and migration-guide note:

- `@aiao/rx-adapter-miniprogram` as a whole (WeChat / Douyin / Alipay logic layers; Douyin and Alipay Android not verified on real devices; no crash-recovery guarantee)
- `@aiao/rx-taro` as a whole (Taro 4.3 vite build plugin; only Taro 4.3.x is committed to; the `./vite` Alipay assembly covers only part of the build prerequisites)
- `@aiao/rx-adapter-http`'s `changeFeed` SSE change notifications (off by default)
- `@aiao/rx-plugin-search` full-text search on `wa-sqlite` and miniprograms (`unverified`; currently throws `SearchUnsupportedAdapterError` directly)
- `@aiao/rx-plugin-querycache`'s `QueryCacheEngine` direct instantiation (`@experimental`)

Everything else public enters the 1.0 freeze scope. See `requirements/versioning-policy.md` in the repository for the maintainer-viewed full list.

## References

- [Migration guide](/migration/README.md)
- [Compatibility matrix](/compatibility.md)
