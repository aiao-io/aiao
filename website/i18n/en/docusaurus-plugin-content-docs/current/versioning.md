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

**From `0.1.0` on, all of these are exact versions.** For example, `@aiao/rx-plugin-history@0.1.0` declares `"@aiao/rx": "0.1.0"` (peer) and `"@aiao/utils": "0.1.0"` (regular dependency). Each package accepts only the same release of the others, so a project without a lockfile does not end up with a mix. Earlier releases use `^<version>`. `^0.0.33` already allowed only `0.0.33`. The release candidate `0.1.0-rc.1` uses `^0.1.0-rc.1`, which also accepts later candidates and `0.1.x`, so a mix may go unreported.

**Write the same exact version for every `@aiao/*` package you use, and upgrade them all in one command:**

```bash npm2yarn
npm install --save-exact @aiao/rx@0.1.0 @aiao/rx-adapter-wa-sqlite@0.1.0 @aiao/rx-plugin-history@0.1.0
```

Keep `--save-exact`. Without it, `package.json` gets `^0.1.0`, and a later install can pick another version.

When core and a plugin have different versions, the package manager reports it but does not always stop:

| Package manager | When                                               | Result                                                                                                                                                                                             |
| --------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm             | First install, or you upgraded only the plugin     | Fails with `ERESOLVE`                                                                                                                                                                              |
| npm             | You upgraded only core in a project already set up | One warning, `ERESOLVE overriding peer dependency`, and the install finishes. `npm ls @aiao/rx` then marks it as `invalid`                                                                         |
| pnpm            | Any time                                           | By default only the warning `Issues with peer dependencies found`, and the install finishes. With `strictPeerDependencies: true` in `pnpm-workspace.yaml` it fails with `ERR_PNPM_PEER_DEP_ISSUES` |

This is how npm 11, npm 12, and pnpm 12 behave. With pnpm you can add `pnpm peers check` to CI: it exits with a non-zero status when versions differ. If you see any of these, set every `@aiao/*` package to the same version.

If you pinned an `@aiao/*` package with `overrides`, change it when you upgrade, or remove it. The packages that come along are now at the same exact version, so you no longer need to pin them.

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
