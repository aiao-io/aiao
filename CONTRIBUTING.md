# Contributing to AiaoRX

Thank you for taking the time to contribute. This guide covers the workflow required to change code, documentation, packages, and examples in this repository.

Chinese readers can use the [简体中文贡献指南](CONTRIBUTING.zh-CN.md).

## Before you start

Read these documents first.

- [AI agent guide](AGENTS.md) for repository rules and engineering constraints
- [Requirements index](requirements/README.md) for stories, epics, plans, and delivery status
- [README](README.md) for package boundaries, examples, and common commands
- [English support plan](requirements/english-support-plan.md) for localization changes

## Engineering requirements

- Use TDD. Add a failing test before implementing behavior.
- Keep Angular, React, and Vue behavior and public APIs symmetric.
- Use strict TypeScript, avoid `any`, and leave lint with zero warnings.
- Keep functions focused and avoid unnecessary nesting.
- Maintain the repository coverage gates. Core packages require at least 90 percent coverage and other packages require at least 80 percent.
- Document new public exports with TSDoc. Write comments and TSDoc in `packages` in Chinese. Keep identifiers, code examples, and TSDoc tags in their original form. Put English usage notes in the package README.
- Run repository tasks through Nx with the `pnpm nx` prefix.

## Requirements and scope

Before starting a feature, identify the affected story, epic, package, application, or plan. Public package changes and their framework consumers belong in one reviewable scope. Candidate domain work follows the governance documented in `requirements/domain-research/README.md`.

Keep the change focused. Include implementation, tests, documentation, and migration notes required by the behavior change. Avoid unrelated formatting or configuration changes.

## Environment setup

Use Node.js 26 or newer and the pnpm version pinned in the root manifest. On Windows, keep the LF line endings specified in `.gitattributes` so that the wa-sqlite checksum matches during installation. [Tool versions](package.json)

```sh
pnpm install
```

The recommended editor extensions are listed in [.vscode/extensions.json](.vscode/extensions.json).

## Development

Choose an example application when you need a browser entry point.

```sh
pnpm nx serve dev-rx-angular
pnpm nx serve dev-rx-react
pnpm nx serve dev-rx-vue
```

Other useful targets include the Admin templates, the Board and P2P demos, the HTTP and Supabase examples, the Electron and Tauri hosts, and the documentation site.

```sh
pnpm nx serve rx-admin-template-angular
pnpm nx serve rx-admin-template-react
pnpm nx serve rx-admin-template-vue
pnpm nx serve website
```

Inspect available projects and targets with Nx.

```sh
pnpm nx show projects
pnpm nx show project <project-name>
```

## Testing

Run the smallest affected target during development.

```sh
pnpm nx test rx --watch
pnpm nx run rx:lint
pnpm nx run rx:typecheck
```

Run coverage for a package when the change affects its public behavior.

```sh
pnpm nx test rx --coverage
```

Install the Playwright browser dependencies before running browser or E2E targets.

```sh
pnpm exec playwright install --with-deps --only-shell
```

Before opening a pull request, run the repository gate.

```sh
pnpm test-all
```

The full gate runs affected lint, typecheck, test, memory, browser, build, lazy-backend, and E2E targets. If a task fails, inspect the failed task first and rerun the individual Nx target before changing application code.

## Git workflow

All changes are merged into `main` through a pull request. Use a feature branch, keep commits focused, and use Conventional Commits.

```sh
git config user.name "Your Name"
git config user.email "you@example.com"
pnpm commit
```

Pull requests use squash merge. Delete the feature branch after merging.

Changes to a candidate domain and its `packages/*` public packages are reviewed and merged together according to the domain governance rules.

## Pull requests

A pull request should include the following information.

- What changed and why.
- The affected packages, applications, or stories.
- Tests and Nx targets that were run.
- Coverage or API baseline effects when applicable.
- Migration notes for breaking changes.
- Evidence that Angular, React, and Vue remain symmetric for framework-related work.

Use the repository pull request template. Keep issue references in the `Related Stories` or issue section of the description and do not use a story ID as a GitHub issue number.

## Releasing

GitHub Actions normally publishes the packages (`.github/workflows/publish.yml`). It gets its credentials through npm trusted publishing, so the repository holds no npm token. The owner decides what to release and when; see the [release plan](requirements/release-plan.md). Before the first use, do the [first-time setup](#first-time-setup-for-automatic-publishing).

Once the version is bumped and merged into `main`:

```sh
git fetch origin main && git tag -a v0.1.0 -m v0.1.0 origin/main
git push origin v0.1.0
git switch --detach v0.1.0
node scripts/release-downstream-gate.mjs --report          # downstream check; writes its result to this commit
gh workflow run publish.yml --ref v0.1.0                   # rehearsal: checks, full CI, packing, plan; publishes nothing
gh workflow run publish.yml --ref v0.1.0 -f dry-run=false  # release; starts publishing once you approve it on the run page
```

The workflow only runs on `v*` tags. It takes these steps, and if one fails, it stops and tells you why and what to do next:

1. Check that the tag matches the package version, that the remote tag points to this commit, and that the commit is on `main`. Then check that the [downstream check](#downstream-repositories-go-first) passed and that the `npm` environment has its rules; a rehearsal only warns about these two.
2. Run the full CI, and at the same time rebuild every package without the cache, pack each one in dependency order, and list the packages to publish and the ones already published.
3. Wait for a reviewer of the `npm` environment to approve, then publish the files packed in the previous step one by one. The version decides the dist-tag: a candidate goes to `next`, a stable version to `latest`.
4. Wait until the registry shows every package, and check that the published content matches the packed files.

- **After a failure**, fix the cause and click **Re-run failed jobs** on the page of that run. It continues with the same files and skips published packages. Do not start a new run or click Re-run all jobs: newly packed files may differ from the published ones, and the workflow then stops. If you started a new run by mistake, go back to the original run and continue there. If you clicked Re-run all jobs, the original files can no longer be used, and you need a new version number. The files are kept for 30 days.
- **Why the downstream check runs on your machine**: it reads private repositories, and the Actions logs of this repository are public. `--report` writes the result as a commit status (`release / downstream`) that holds only the version and whether it passed.
- **The status does not stop deliberate forgery**: anyone with write access can set it. It guards against forgetting the check. Who can publish is decided by three rules of the `npm` environment: its reviewers, only `v*` tags can deploy, and administrators cannot skip the review. Repository administrators can still change these rules.

### First-time setup for automatic publishing

The owner does this once.

1. Create the `npm` environment on GitHub, name its reviewers, and allow only `v*` tags to deploy. Use Settings → Environments, or these commands:

   ```sh
   gh api --method PUT repos/aiao-io/aiao/environments/npm --input - <<JSON
   {
     "reviewers": [{ "type": "User", "id": $(gh api user --jq .id) }],
     "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
   }
   JSON
   gh api --method POST repos/aiao-io/aiao/environments/npm/deployment-branch-policies -f name='v*' -f type=tag
   ```

   Then open [Settings → Environments → npm](https://github.com/aiao-io/aiao/settings/environments), clear "Allow administrators to bypass configured protection rules", and save. GitHub turns it on by default, and any administrator can then release without the reviewer's approval.

   GitHub creates a missing environment by itself, without any rules, so the workflow checks these three rules first and stops if they are incomplete.

2. Run a rehearsal and get it green.
3. Right before the first real release, register every public package from an interactive terminal:

   ```sh
   npm install -g npm@^11.15.0    # npm trust needs this version; skip it if yours is newer
   npm login                      # the account needs 2FA
   pnpm release:trust --dry-run   # list the commands only
   pnpm release:trust             # register one by one; at the first 2FA prompt, tick the option to skip it for 5 minutes
   ```

   **A registration expires unless a publish succeeds within 2 days**, so do not do this early. If it is interrupted, run the same command again; registered packages are skipped. An expired registration still looks normal in the list, and publishing then fails for lack of credentials; recreate it with `pnpm release:trust --recreate <package…>`.

   A package can hold several registrations at once, and each of them can obtain publish credentials. If the script finds one that differs from the above, it stops and prints the command that deletes it.

A new package cannot be registered until it exists on npm, so the workflow stops when it finds one and publishes nothing. Publish **every package** of that version, usually a release candidate, by hand as below. Use the workflow again for later versions, and run `pnpm release:trust` right before that release to register the new package. Renaming `publish.yml`, the `npm` environment, or the repository means registering every package again (`pnpm release:trust --recreate --all`).

### Publishing by hand

Use this when the workflow or GitHub is unavailable, when the version contains a package that is not on npm yet, or for the local Verdaccio. Run it in a system terminal or your editor's integrated terminal:

```sh
npm login                     # a login lasts about 2 hours, so log in right before releasing
pnpm run publish --dry-run    # list what this release would publish, publish nothing
pnpm run publish              # release; pnpm publish:sequential is the same command
pnpm run publish --tag=next   # publish a release candidate, x.y.z-rc.N
```

This rebuilds the packages, so do not finish a half-published version by hand when the workflow started it, or the other way round.

`pnpm run publish` (`scripts/publish-sequential.mjs`) runs these steps. If one fails, it stops and tells you why and what to do next:

1. Check the dist-tag: a candidate only goes to `next`, a stable version only to `latest`. Then confirm that the npm login is valid and the terminal is interactive, which 2FA needs.
2. Query the registry and list the packages to publish and the ones already published.
3. Confirm that the current commit is the one the remote tag `v<version>` points to, then run the release preflight (`scripts/release-preflight.mjs`; `pnpm run release:preflight` runs it alone).
4. Publish each package in dependency order. At the first 2FA prompt, press Enter, confirm in the browser, and tick the option to skip 2FA for 5 minutes; it asks again after that.
5. Wait until the registry shows every package. npm takes several minutes to process a package after accepting it, and the release is done only once this step passes.

After a failure, follow the printed next step and rerun; published packages are skipped. Each run is recorded in `tmp/publish/<time>.log`.

The preflight requires a clean working tree. It runs the migration release manifest gate, the package composition gate, the [downstream check](#downstream-repositories-go-first), a full package build that skips the Nx cache, and `pnpm test-packages`, then checks that the commit, working tree, version, release project config, and release artifacts did not change while it ran. Any failure or change stops the release before anything is written to a registry. These steps set `CI=true` themselves, so test time limits match CI and you do not need to add it; the publish command runs without it because web 2FA needs an interactive session.

- Use `pnpm run publish`, not `pnpm publish`. The latter is pnpm's built-in publish command and skips the preflight.
- `--dry-run` only lists the packages to publish and to skip. It does not run the preflight or write to a registry; after a release, use it to see which packages are not visible yet.
- `--registry=<url>` points the release at another registry, such as the local Verdaccio below. The preflight rules stay the same; the npm login and terminal are not checked.
- `pnpm publish-local` is for the local Verdaccio only and does not run the preflight.
- The preflight only guards this entry. Running `npm publish`, `pnpm -r publish`, or `nx release publish` directly bypasses it, and the repository cannot stop that. `nx release publish` also cannot complete npm 2FA, so it always fails against npm.

### Downstream repositories go first

Before a stable release, every maintained repository in aiao-io that uses the platform packages must have upgraded to a release candidate and passed its own CI. `scripts/release-downstream-gate.mjs` checks this, and there is no option to skip it: run it with `--report` before using the workflow; when you publish by hand, the preflight runs it for you.

1. Set the version to `x.y.z-rc.N`, push the tag `vx.y.z-rc.N`, and publish it; it goes to `next`. For a candidate the check only scans: a repository that uses a platform package but is not listed stops the release. In the reference SQL, write the release as `x.y.z`. Leave the version numbers in the installation instructions until you set the stable version.
2. Downstream repositories that use the collaboration package (aiao-media) need the tarball built from the same candidate: check out the candidate tag, run `pnpm nx run rx-collaboration:pack`, and put the file from `dist/tarball/` into their `vendor/`. Do not pass `--allow-unreleased`. See [the package README](packages/rx-collaboration/README.md#装进别的仓库) (in Chinese).
3. In each downstream repository, open a pull request from the branch `chore/aiao-rx-x.y.z` to the default branch, install that candidate, and let its CI pass. A repository without a lockfile must pin the exact candidate version, without a range, an alias, or an override.
4. Run `main.yml`, `admin-deploy-acceptance.yml` and `admin-benchmark.yml` (with `job` set to `collaboration`) by hand on the candidate tag.
5. Set the version to `x.y.z`, push the tag `vx.y.z`, and publish. The check stops the release if a pull request is missing or in conflict, if any check on the pull request failed, was skipped, was cancelled or has not finished (including workflows the list does not name and CodeQL alerts), if a lockfile holds another platform version, if a pinned commit does not match, or if anything but version numbers and documentation changed since the candidate. In that last case, publish another candidate and have the downstream repositories run again.

Run `node scripts/release-downstream-gate.mjs` on its own to see what is still missing. The check only reads GitHub, through your local `gh` login, which must be able to see every aiao-io repository. A failed read counts as a failed check.

Public repositories are listed in [`requirements/downstream-repositories.json`](requirements/downstream-repositories.json). This repository is public, so private ones go in a JSON file outside it, with the same `consumers` and `excluded` arrays, and `AIAO_PRIVATE_DOWNSTREAM_LIST` holds its path; write two empty arrays if there are none. A repository may be excluded only because it is no longer maintained (`unmaintained`) or because just a name matches (`name-match-only`), with a `note` that explains it.

## Local package publishing

The workspace provides a local Verdaccio registry for testing package output. It serves `@aiao/*` from its own storage only and never proxies that scope to npm, so publish the packages to it before installing them from it.

```sh
pnpm nx local-registry
pnpm nx run-many --targets=build
pnpm publish-local
```

Install a local package from the registry in another project.

```sh
pnpm add @aiao/rx --registry http://localhost:4873
```

The registry is stopped with `Ctrl+C`. Restore any project-level registry configuration after testing.

## Troubleshooting

### Dependency installation

```sh
pnpm store prune
pnpm install
```

Keep the existing lockfile unless dependency maintenance is part of the change. Do not delete `pnpm-lock.yaml` as a general recovery step.

### Test or build failures

- Check the first failed Nx task and its full log.
- Rerun the individual target with `pnpm nx run <project>:<target>`.
- Treat EPIPE, worker crashes, and `The service was stopped` as possible concurrency failures and rerun serially before changing code.
- Use `pnpm nx reset` when the workspace cache is stale.

```sh
pnpm nx reset
pnpm nx graph
pnpm nx show project <project-name>
```

## Getting help

- Read the [documentation](https://docs.aiao.io/en/).
- Search [existing issues](https://github.com/aiao-io/aiao/issues).
- Use the [bug report](https://github.com/aiao-io/aiao/issues/new?template=bug_report.yml), [feature request](https://github.com/aiao-io/aiao/issues/new?template=feature_request.yml), or [question form](https://github.com/aiao-io/aiao/issues/new?template=question.yml).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
