---
id: admin-workbench-cost
title: 'Integration cost log: Angular Admin app template'
sidebar_label: Integration cost (admin-workbench-cost)
description: Added code, dependencies, and style requirements measured by integrating one real business into the Angular Admin app template (US-528)
---

# Integration cost log: Angular Admin app template

When you build a real business on the Admin app template, how much code do you add, which dependencies come with it, and how do you wire up styles? If you then move to another business, what do you have to write again? This page answers from one actual integration.

The data comes from the public repository [aiao-media](https://github.com/aiao-io/aiao-media). On 2026-12-24 its admin app moved to the
[Angular template](https://github.com/aiao-io/aiao/tree/main/rx-admin-template/apps/angular), and the first business it integrated was the template catalog:
editors change prompt templates in the workbench of the admin app, and users see the new content only after it is pushed, reviewed, and merged.
The workbench is the editing environment that the collaboration package provides: changes stay on your own branch until they are merged. The three framework templates have the same features; React and Vue have not been measured this way.

This page covers the second acceptance criterion (AC#2) of the requirement story [US-528](https://github.com/aiao-io/aiao/blob/main/requirements/stories/domain/US-528-admin-consumer-example.md) (in Chinese).

## Result

| Added lines                  | Written for every business | Written once | Total     |
| ---------------------------- | -------------------------- | ------------ | --------- |
| Entity definitions           | 669                        | 310          | 979       |
| Pages and form configuration | 87                         | 1,155        | 1,242     |
| Shell and sign-in wiring     | 0                          | 2,759        | 2,759     |
| Backend                      | 526                        | 3,000        | 3,526     |
| **Code total**               | **1,282**                  | **7,224**    | **8,506** |
| Tests                        | 2,044                      | 13,771       | 15,815    |

- **For another business**, you write the kind of code in the "every business" column again. The template catalog took 1,282 lines, of which 433 are starter data and the two programs that write the starter data and the existing live data into a database.
- **The one-time wiring** is 7,224 lines. 1,358 of them are identical to the template file with the same name, so you copy them. The backend is the largest part, at 3,000 lines.
- **One dependency is private**: the collaboration package `@aiao/rx-collaboration` is not published to npm, so outside projects cannot install it directly. See [The private package](#the-private-package).
- **Styles** use Tailwind CSS with daisyUI, not the option without a styling pipeline.
- **Integration time was not recorded.** Commit times cannot stand in for it, because other work was going on at the same time.

These numbers show how much was written, not how much was saved. Nobody built the same business another way, so there is nothing to compare against.

## How the lines were counted

- The range runs from `dabfb88` (the last commit before the move) to `a4edccc7` (the main branch on 2026-12-25). Both commits are on the main branch of aiao-media.
- The count is the added lines reported by `git diff --numstat`. It includes blank lines and comments and does not subtract the old code that was removed.
- Each file belongs to one group as a whole. Some shared files also contain other changes or content for another business, from a few lines to more than a hundred
  (for example `workbench-entities.spec.ts` and `95-assertions.sql`). They were not split, so the totals are on the high side.
- The starting point was not an empty project. Before the move, aiao-media already had Supabase, an API, and an older admin app that used `@aiao/rx-admin-angular` for its shell. A project starting from scratch needs those as well.

The commands are in [Recount](#recount), and the line count of every file is in [File list](#file-list).

## Written for every business

| File                                                | Lines | Content                                                                        | When you need it                                       |
| --------------------------------------------------- | ----- | ------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `packages/domain/…/prompt-template.ts`              | 107   | Entity declaration with 16 fields                                              | For every entity                                       |
| `packages/domain/…/template-fields.ts`              | 37    | Allowed values and field display names                                         | When the declaration and the checks share these values |
| `packages/domain/…/record-checks.ts`                | 224   | Checks while editing, on submitting for review, and on merging                 | When an entity declaration cannot express a rule       |
| `packages/domain/…/public-template.ts`              | 95    | Conversion between workbench records and the public catalog format             | When merged content is published to users              |
| `infra/supabase/workbench/40-publish-templates.sql` | 299   | Writes the public catalog in the same transaction as the merge                 | Same as above                                          |
| `apps/admin/…/template-form.ts`                     | 87    | Help text for the fields and the cover options                                 | When you want a dedicated form                         |
| `packages/api-contracts/…/starter-templates.ts`     | 206   | Starter data, 11 templates                                                     | When there is starter data                             |
| `scripts/supabase/build-template-seed.mjs`          | 85    | Writes the starter data into a database where the workbench is not enabled yet | When such a database needs the starter data first      |
| `apps/workbench/src/import-templates.ts`            | 142   | Imports the live templates and the starter data into the workbench             | When existing data has to come along                   |

An entity without a dedicated form uses the form generated from its declaration. So a business with nothing to publish, no special rules, and no existing data needs only entity declarations and their registration.

To register a new entity, change these shared files, a few lines each except for item 5:

1. `ENTITIES` in `workbench-entities.ts`: add the entity, raise `WORKBENCH_SCHEMA_VERSION` in the same file by one, and run `pnpm nx run domain:schema-manifest`
   to regenerate `schema/collaboration-schema.json`. This is the data schema manifest, which the command service uses to register the structure of the entities.
2. The table of checks at the end of `record-checks.ts`: add a line. The tests in aiao-media require one for every entity.
3. `entity-forms.ts`: add a line if the entity has a dedicated form.
4. `workbench-menu.ts`: icon and menu group. Without an entry, the entity gets the generic icon.
5. Content that is published: add a branch to the publishing entry point at the end of `40-publish-templates.sql`; write a migration that widens the two check constraints in `034-workbench-foundation.sql` that limit the kinds of content
   (if the content goes into `media_public_content` as the templates do, also the check on `media_content_drafts.kind` from `005-product-content.sql`);
   then register the new kind in `kinds` of `media_private.workbench`. If the older admin app can also write this content, `50-stop-write.sql` and `95-assertions.sql` need changes too.
6. Existing tests: `workbench-entities.spec.ts`, `record-checks.spec.ts`, `entity-registry.spec.ts`, and `schema-upgrade.test.ts` contain the list of entities or the data schema number,
   and `workbench-menu.spec.ts` and `workbench-shell.spec.mts` contain the menu items, so update them as well.

### Measured on a second business

In the same range, aiao-media integrated a second business, the capability catalog, with 5 entities. Its own files are listed here, without tests, and are not part of the totals above:

| Part                                                 | Files  | Added lines |
| ---------------------------------------------------- | ------ | ----------- |
| Entities, allowed values, checks, and storage format | 8      | 1,645       |
| Forms and list notices                               | 4      | 414         |
| Publishing SQL and on/off commands                   | 4      | 848         |
| **Total**                                            | **16** | **2,907**   |

It also needs provider keys. The table, SQL, and page for those are another 4 files with 593 lines, which the table leaves out.

The shell and sign-in code (`shell/`, `console/`) gained no new files for it. The changes there are menu registrations and a few dozen lines that lead from the old settings page to the new one.
The one-time code was not finished in one go, though. While the template catalog was the only business, the form dialog was `template-form-dialog.ts` with 48 lines.
The second business had to show fields by type, and only then was the dialog rewritten as today's shared `entity-form-dialog.ts` (266 lines).

## Written once

| Part                         | Main content                                                                                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entity definitions           | Entity registration, reading record values, the script that generates the data schema manifest                                                                                                  |
| Pages and form configuration | Entity list page, form dialog, workbench layout, team database factory, interface text                                                                                                          |
| Shell and sign-in wiring     | Menu, access gates, sync widgets, the app's own sign-in page and session, adding members, the `/admin/` subpath, and offline support                                                            |
| Backend                      | SQL for installing and verifying, member sync, closing the write paths of the older admin app, rollback, the Node command service, deployment files (compose, reverse proxy, packaging scripts) |

27 new frontend files have the same path as a file under `src/app` in the template. They hold 1,779 lines: 1,358 are identical to the template, 9 files are unchanged, and 421 lines were rewritten.
The sign-in page changed the most (the template signs in with an email code, while aiao-media uses its own sign-in), followed by the menu.

Another 1,820 lines are data schema manifests generated by a script. Nobody writes them by hand, so they are listed separately. 1,443 of these lines come from the second business; with only the template catalog there were 377.

## Changes not counted

The whole range adds 66,741 lines. The code, tests, and generated manifests counted above come to 26,141. The rest is not counted:

| Not counted                                                                                                                       | Reason                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capability catalog and provider keys, with their tests                                                                            | Another business                                                                                                                                                                                                                                                    |
| Operations pages such as users, credits, and tasks; the old model and provider settings page                                      | The product's own pages, which do not go through the workbench                                                                                                                                                                                                      |
| Migrations `032`, `035`, and `036`, 652 lines                                                                                     | Account, credit, and task functions of the product's admin app. The member sync, the on/off SQL, the install check, the command service's initialize command, and the sign-in gate use the account functions among them, so a copy of the backend needs equivalents |
| Migration `031`, 71 lines                                                                                                         | Who may read change history and notifications when user data syncs. Not part of the admin app, but the install check looks for its two functions                                                                                                                    |
| `product-client*.ts`                                                                                                              | Client for the product's admin API; used by the operations, sign-in, and member pages                                                                                                                                                                               |
| First-time install page, account and profile pages                                                                                | The product's own pages                                                                                                                                                                                                                                             |
| Single sign-on for another way of deploying, including its callback page and sign-in rehearsal page                               | Unrelated to the template catalog                                                                                                                                                                                                                                   |
| User app, API, desktop app, and shared API contracts, with their tests                                                            | Outside the admin app                                                                                                                                                                                                                                               |
| The older admin app's Edge Function `admin-api`, and the config sync of the API                                                   | Not used by the workbench                                                                                                                                                                                                                                           |
| Database migration and platform reference SQL for moving the `@aiao/*` packages from 0.0.30 to 0.0.31                             | Dependency upgrade                                                                                                                                                                                                                                                  |
| Patch for `@aiao/rx-model` 0.0.31, 13 lines                                                                                       | Fixes a problem in the published version; see [Dependency list](#dependency-list)                                                                                                                                                                                   |
| Documentation, CI and repository configuration, lockfiles, and general development, release, and upgrade scripts with their tests | Not written for this business                                                                                                                                                                                                                                       |

## Dependency list

The source is `package.json` in aiao-media at `a4edccc7`. "Added" means the package came in with the move; "existing" means the older admin app already used it; its `@aiao/*` packages moved from 0.0.30 to 0.0.31 at the same time.

### Admin app

| Package                                        | Version             | Purpose                                                                                                                                                      | In the move |
| ---------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `@rx-admin-template/collaboration`             | File package 0.0.31 | Workbench and collaboration UI; **private**, now named `@aiao/rx-collaboration`                                                                              | Added       |
| `@aiao/rx`                                     | 0.0.31              | Entities, metadata, and database                                                                                                                             | Existing    |
| `@aiao/rx-angular`                             | 0.0.31              | Angular bindings and reactive queries                                                                                                                        | Existing    |
| `@aiao/rx-model`, `@aiao/rx-model-angular`     | 0.0.31              | Lists, details, and forms generated from entities. In `@aiao/rx-model` 0.0.31 every row number in an ungrouped list is 0; aiao-media fixes this with a patch | Existing    |
| `@aiao/rx-admin`, `@aiao/rx-admin-angular`     | 0.0.31              | Admin shell, layout, and preferences                                                                                                                         | Existing    |
| `@aiao/rx-i18n`, `@aiao/rx-i18n-angular`       | 0.0.31              | Interface text                                                                                                                                               | Existing    |
| `@aiao/rx-adapter-sqlite-wasm`                 | 0.0.31              | Workbench copy in the browser                                                                                                                                | Existing    |
| `@subframe7536/sqlite-wasm`                    | 1.3.1               | WASM file for the adapter above, declared at the repository root                                                                                             | Existing    |
| `@aiao/rx-adapter-supabase`                    | 0.0.31              | Checks identity and reads permissions; required by the collaboration package                                                                                 | Existing    |
| `@aiao/rx-plugin-history`                      | 0.0.31              | Undo and redo                                                                                                                                                | Existing    |
| `@aiao/rx-plugin-search`                       | 0.0.31              | Full-text search                                                                                                                                             | Added       |
| `@aiao/rx-plugin-team`                         | 0.0.31              | Members, change requests, and merging; required by the collaboration package                                                                                 | Added       |
| `@aiao/rx-plugin-working-tree`                 | 0.0.31              | Local branches and commits; required by the collaboration package                                                                                            | Existing    |
| `@aiao/rx-plugin-sync`                         | 0.0.31              | Sync; required by the collaboration package                                                                                                                  | Existing    |
| `@aiao/rx-plugin-graph`                        | 0.0.31              | Required by `@aiao/rx-angular`                                                                                                                               | Existing    |
| `@aiao/rx-plugin-querycache`                   | 0.0.31              | Left over from the older admin app; the current source does not import it                                                                                    | Existing    |
| `@aiao/utils`                                  | 0.0.31              | Required by `@aiao/rx-angular` and `@aiao/rx-plugin-team`; previously declared only at the repository root                                                   | Existing    |
| `@aiao/error-reporting`                        | 0.0.31              | Error reporting; required by the collaboration package                                                                                                       | Added       |
| `@aiao/supabase-dev`                           | 0.0.31              | Local Supabase tools; required by the collaboration package                                                                                                  | Added       |
| `@aiao/supabase-jwt`                           | 0.0.31              | Token verification; required by the collaboration package                                                                                                    | Added       |
| `@aiao/supabase-sql`                           | 0.0.31              | Supabase SQL templates; required by the collaboration package                                                                                                | Added       |
| `@visactor/vtable`, `@visactor/vtable-editors` | ~1.26.9             | Table engine for lists; required by the collaboration package; previously declared only at the repository root                                               | Existing    |
| `@supabase/supabase-js`                        | ^2.120.1            | Sign-in and backend connection                                                                                                                               | Existing    |
| `@angular/*` (7 packages)                      | 22.3.4              | Framework, including `@angular/cdk`, `forms`, and `router`                                                                                                   | Existing    |
| `@lucide/angular`                              | 1.94.0              | Icons                                                                                                                                                        | Existing    |
| `ngxtension`                                   | ^7.3.1              | Required by `@aiao/rx-angular`                                                                                                                               | Existing    |
| `intl-messageformat`                           | ^12.2.1             | A dependency of `@aiao/rx-i18n`; the source does not import it directly                                                                                      | Existing    |
| `rxjs`                                         | ^7.8.2              | Reactive runtime                                                                                                                                             | Existing    |
| `zone.js`                                      | 0.16.4              | Loaded only by the unit tests; the running app does not use it                                                                                               | Existing    |
| `tailwindcss`, `@tailwindcss/postcss`          | ^4.3.5              | Styles (dev dependency)                                                                                                                                      | Existing    |
| `daisyui`                                      | ^5.8.3              | Styles (dev dependency)                                                                                                                                      | Existing    |
| `@aiao/rx-adapter-pglite`                      | 0.0.31              | In-memory database for tests (dev dependency)                                                                                                                | Existing    |
| `vitest`                                       | 5.1.2               | Tests (dev dependency)                                                                                                                                       | Existing    |

`package.json` lists three more packages that are left out here. `@aiao-media/domain` and `@aiao-media/api-contracts` are workspace packages. They hold the entity declaration, the checks, and the starter data;
the lines of those parts are already counted. They are not outside dependencies. The third is a private package used only by the single sign-on deployment and is unrelated to the template catalog.

### Command service

The command service is a new Node 26 program that handles pushing, reviewing, and merging. Its direct dependencies are the collaboration package and `pg` (^8.23.1, plus `@types/pg` for development),
as well as `@aiao/rx-plugin-working-tree`, `@aiao/rx-plugin-team` (types only), and the two workspace packages mentioned above.
The other `@aiao/*` packages, `@supabase/supabase-js`, `rxjs`, and `@visactor/*` are required by the collaboration package, at the versions in the table above.
The build uses `esbuild` from the repository root (^0.28.2, existing) to produce two single-file bundles: the long-running command service, and the deployment commands for installing and initializing.

Running it also takes a Supabase stack: Auth, PostgREST, Realtime, and PostgreSQL.

### The private package

The collaboration package provides the workbench, change requests, reviews, merging, and the command service. The template cannot run without it. Its source is in this repository under
[`packages/rx-collaboration`](https://github.com/aiao-io/aiao/blob/main/packages/rx-collaboration/README.md), but it is **not published to npm**,
so `npm install` cannot find it. For now the only way is to pack it from source and install the file, as described in its README (in Chinese, section 「装进别的仓库」). No outside reader has verified this route outside the repository.

aiao-media uses the version from before the rename, so the package name there is still `@rx-admin-template/collaboration`. Every other `@aiao/*` package in the table can be installed from npm at 0.0.31.

## Style requirements

The app uses **Tailwind CSS 4 with daisyUI 5**, wired up through PostCSS. Running without a styling pipeline has not been tested.

`.postcssrc.json` registers the plugin:

```json
{ "plugins": { "@tailwindcss/postcss": {} } }
```

`src/styles.css` imports the style entry of each package in order, then enables the daisyUI themes:

```css
@import 'tailwindcss';
@import '@aiao/rx-model-angular/tailwind.css';
@import '@aiao/rx-admin-angular/tailwind.css';
@import '@aiao/rx-admin/admin.css';
@import '@rx-admin-template/collaboration/tailwind.css';

@plugin 'daisyui/index.js' {
  themes:
    light --default,
    dark --prefersdark;
  root: ':is(:host, :root)';
}

@utility page-host {
  @apply bg-base-100 flex h-full flex-col;
}

html,
body,
app-root {
  height: 100%;
}
```

The `tailwind.css` of each package makes Tailwind scan the utility classes its components use. If you leave one out, the components of that package lose their styles. `page-host` is a layout class used by the template pages.
It and the shell take their height as a percentage, so the last rule is needed as well.
The older admin app already had this pipeline, so this integration added only the collaboration package entry and `page-host`. aiao-media also enables 5 more themes and has a few style fixes of its own.

## Recount

You need Git, awk, and bash or zsh. Clone aiao-media and run the commands inside it. Each group lists its files first and ends with the total:

```bash
git clone https://github.com/aiao-io/aiao-media.git
cd aiao-media
```

```bash
added() {
  echo "== $1"; shift
  git diff --numstat --no-renames dabfb88 a4edccc7 -- "$@" | awk '{ print $1, $3; sum += $1 } END { print sum, "total" }'
}

added 'Entity definitions (every business)' \
  packages/domain/src/workbench/{prompt-template,template-fields,public-template,record-checks}.ts \
  packages/api-contracts/src/starter-templates.ts

added 'Entity definitions (once)' \
  packages/domain/src/workbench/{workbench-entities,record-values,index}.ts \
  packages/domain/{package,project,tsconfig,tsconfig.lib}.json \
  scripts/schema-manifest.mjs

added 'Pages and forms (every business)' \
  apps/admin/src/app/entities/template-form.ts

added 'Pages and forms (once)' \
  apps/admin/src/app/entities/{entity-form,entity-forms,entity-registry,workbench-entities,collaboration-labels}.ts \
  apps/admin/src/app/pages/{entity-list-page,entity-form-dialog,entity-shell,space-page,space-database,space-empty-state}.ts \
  apps/admin/src/app/rx/team-database.ts \
  apps/admin/src/app/i18n/{domain-messages,page-messages,workbench-i18n}.ts \
  apps/admin/src/app/{space-pages,space-pages.types}.ts

added 'Shell and sign-in (once)' \
  apps/admin/{app.config,package,project,tsconfig.app}.json \
  apps/admin/proxy.conf.mjs \
  apps/admin/src/index.html \
  apps/admin/src/{main,wasm.d}.ts \
  apps/admin/src/styles.css \
  apps/admin/scripts/build-offline-worker.mjs \
  apps/admin/scripts/offline-worker.js \
  apps/admin/src/app/{app,app.routes,app-config,app-config.types}.ts \
  apps/admin/src/app/shell/{account-menu,auth-gate,base-path-links,offline-shell,package-setup,page-address,pushable-badge,space-access-gate,sync-slot,sync-workbench,workbench-menu,workbench-page-settings,workbench-shell,workbench-unreachable}.ts \
  apps/admin/src/app/console/{add-member,console-account,console-gate,console-pages,console-session,console-tabs,installation,public-page,reconnect,return-address,workbench-gate}.ts \
  apps/admin/src/app/pages/{login-page,no-access-page,add-member-page}.ts \
  apps/admin/src/app/ops/console-access.ts

added 'Backend (every business)' \
  infra/supabase/workbench/40-publish-templates.sql \
  apps/workbench/src/import-templates.ts \
  scripts/supabase/build-template-seed.mjs

added 'Backend (once)' \
  infra/supabase/workbench/{10-host-admission,20-member-guards,30-members,50-stop-write,60-lifecycle,90-apply,95-assertions,name-guard,rollback}.sql \
  infra/supabase/migrations/034-workbench-foundation.sql \
  apps/workbench/src/{acting-admin,cli,commands,editor-client,identity-verifier,install-files,install,main,owner,refusal,service,settings,workspace}.ts \
  apps/workbench/{package,project,tsconfig}.json \
  apps/workbench/scripts/build.mjs \
  deploy/self-hosted/compose.yaml \
  deploy/self-hosted/Caddyfile \
  scripts/release/{prepare-self-hosted,package-admin}.mjs \
  scripts/dev/prepare-workbench.mjs \
  scripts/supabase/supabase-local.mjs

added 'Tests (every business)' \
  packages/domain/src/workbench/{public-template.spec,record-checks.spec,template-samples}.ts \
  packages/api-contracts/src/starter-templates.spec.ts \
  apps/admin/src/app/entities/template-form.spec.ts \
  apps/workbench/test/stack/{template,templates}.mjs \
  scripts/supabase/{workbench-publish.test,build-template-seed.test}.mjs \
  apps/web-e2e/src/{workbench-templates.spec,workbench-user.spec}.mts

added 'Tests (once)' \
  packages/domain/src/workbench/{workbench-entities.spec,record-sample,samples}.ts \
  packages/domain/tsconfig.spec.json \
  scripts/schema-manifest.spec.mjs \
  apps/admin/src/app/{app.spec,app.routes.spec,first-load.spec}.ts \
  apps/admin/src/app/entities/{entity-registry.spec,row-numbers.spec}.ts \
  apps/admin/src/app/i18n/workbench-i18n.spec.ts \
  apps/admin/src/app/pages/{entity-form-dialog.spec,entity-form.integration.spec,entity-list-page.spec,entity-shell.spec,memory-database.testing,space-database.spec,space-page.spec,public-pages.spec,add-member-page.spec}.ts \
  apps/admin/src/app/rx/team-database.spec.ts \
  apps/admin/src/app/shell/{account-menu.spec,auth-gate.spec,base-path-links.spec,offline-shell.spec,page-address.spec,pushable-badge.spec,space-access-gate.spec,workbench-menu.spec,workbench-page-settings.spec,workbench-shell.spec,workbench-unreachable.spec}.ts \
  apps/admin/src/app/console/{add-member.spec,console-account.spec,console-gate.spec,console-session.spec,console-tabs.spec,console.testing,installation.spec,revoked-role.spec}.ts \
  apps/admin/src/test-setup.ts \
  apps/admin/tsconfig.spec.json \
  apps/admin/vitest.config.mts \
  apps/admin/scripts/{build-offline-worker.test,offline-worker.test,offline-worker.testing}.mjs \
  apps/workbench/src/{bundle.test,commands.test,editor-client.test,identity-verifier.test,install.test,service.test,settings.test}.ts \
  apps/workbench/test/{database,rest,stack}.ts \
  apps/workbench/test/stack/{acceptance.test,access,environment,install,lifecycle,members,stack,sync}.mjs \
  apps/workbench/test/stack/desk.ts \
  scripts/supabase/{workbench-fixture,workbench-install.test,workbench-members.test,workbench-name-guard.test,supabase-local.test}.mjs \
  scripts/dev/prepare-workbench.test.mjs \
  scripts/release/{self-hosted-install.test,self-hosted-caddy.test,self-hosted-config.test,package-admin.test}.mjs \
  apps/web-e2e/{workbench.config,admin-offline.config}.ts \
  apps/web-e2e/scripts/{workbench-acceptance,workbench-origin,admin-offline-server}.mjs \
  apps/web-e2e/src/{workbench-fixture,workbench-members.spec,workbench-shell.spec,workbench-a11y.spec}.mts \
  apps/web-e2e/src/admin-offline.spec.ts

added 'Generated manifests' \
  schema/{collaboration-schema,collaboration-schema.lock}.json
```

For the second business, continue in the same terminal:

```bash
added 'Capability catalog' \
  packages/domain/src/workbench/{provider-connection,image-model,media-capability,capability-fields,capability-checks,platform-catalog,platform-records}.ts \
  packages/api-contracts/src/platform-configuration.ts \
  apps/admin/src/app/entities/{connection-form,image-model-form,media-capability-form}.ts \
  apps/admin/src/app/pages/capability-notice.ts \
  infra/supabase/workbench/{42-capability-checks,44-publish-capabilities,65-capability-lifecycle}.sql \
  apps/workbench/src/capabilities.ts
```

To compare with the template, use an empty directory that contains clones of both `aiao` and `aiao-media`. `cb43766a` is the source commit of the collaboration package that aiao-media uses.
Each line shows the total lines, the lines that differ from the template, and the file:

```bash
mkdir template media
git -C aiao archive cb43766a rx-admin-template/apps/angular/src/app | tar -x -C template --strip-components 4
git -C aiao-media archive a4edccc7 apps/admin/src/app | tar -x -C media --strip-components 3
(cd media && find app -name '*.ts' ! -name '*.spec.ts' ! -name app.ts ! -name app.routes.ts) | sort | while read -r file; do
  [ -f "template/$file" ] || continue
  changed=$(git diff --no-index --numstat "template/$file" "media/$file" | cut -f1)
  echo "$(wc -l < "media/$file") ${changed:-0} $file"
done | awk '{ print; lines += $1; own += $2; if ($2 == 0) same++ } END { print NR " files, " lines " lines, " lines - own " identical, " own " own, " same + 0 " files unchanged" }'
```

For dependencies and styles, go back into the `aiao-media` directory and read the files directly. Change the package name to check whether npm has that version of each package:

```bash
cd aiao-media
git show a4edccc7:apps/admin/package.json
git show a4edccc7:apps/workbench/package.json
git show a4edccc7:apps/admin/src/styles.css
npm view @aiao/rx-plugin-team@0.0.31 version
```

The original size of the form dialog, and the size of the manifests with only the template catalog, come from the public `next-1121` branch, because those commits were merged into the main branch as one:

```bash
git show 0651891^:apps/admin/src/app/pages/template-form-dialog.ts | wc -l
git show 4f09d17^:schema/collaboration-schema.json | wc -l
git show 4f09d17^:schema/collaboration-schema.lock.json | wc -l
```

The browser acceptance tests in aiao-media check that the app runs. They need Docker:

```bash
pnpm nx run aiao-media-e2e:workbench-e2e
```

## Not verified yet

- **Installing outside the repository** (AC#1): build and run it from published artifacts only. The collaboration package is not published, so this is not possible yet.
- **Rebuilding by an independent person** (AC#3): someone who did not take part in development rebuilds it from the documentation and records the steps, problems, and time.

US-528 lists both as candidates: nobody has committed to them yet, and they will be reviewed again once the collaboration package can be installed publicly and an independent person is available. The measurement on this page does not complete them.

## File list

Paths start at the aiao-media repository root. Line counts are added lines.

### Entity definitions (every business)

5 files, 669 lines.

| File                                               | Added lines |
| -------------------------------------------------- | ----------- |
| `packages/api-contracts/src/starter-templates.ts`  | 206         |
| `packages/domain/src/workbench/prompt-template.ts` | 107         |
| `packages/domain/src/workbench/public-template.ts` | 95          |
| `packages/domain/src/workbench/record-checks.ts`   | 224         |
| `packages/domain/src/workbench/template-fields.ts` | 37          |

### Entity definitions (once)

8 files, 310 lines.

| File                                                  | Added lines |
| ----------------------------------------------------- | ----------- |
| `packages/domain/package.json`                        | 17          |
| `packages/domain/project.json`                        | 23          |
| `packages/domain/src/workbench/index.ts`              | 14          |
| `packages/domain/src/workbench/record-values.ts`      | 56          |
| `packages/domain/src/workbench/workbench-entities.ts` | 31          |
| `packages/domain/tsconfig.json`                       | 3           |
| `packages/domain/tsconfig.lib.json`                   | 5           |
| `scripts/schema-manifest.mjs`                         | 161         |

### Pages and forms (every business)

1 file, 87 lines.

| File                                           | Added lines |
| ---------------------------------------------- | ----------- |
| `apps/admin/src/app/entities/template-form.ts` | 87          |

### Pages and forms (once)

17 files, 1,155 lines.

| File                                                  | Added lines |
| ----------------------------------------------------- | ----------- |
| `apps/admin/src/app/entities/collaboration-labels.ts` | 14          |
| `apps/admin/src/app/entities/entity-form.ts`          | 73          |
| `apps/admin/src/app/entities/entity-forms.ts`         | 25          |
| `apps/admin/src/app/entities/entity-registry.ts`      | 53          |
| `apps/admin/src/app/entities/workbench-entities.ts`   | 26          |
| `apps/admin/src/app/i18n/domain-messages.ts`          | 8           |
| `apps/admin/src/app/i18n/page-messages.ts`            | 15          |
| `apps/admin/src/app/i18n/workbench-i18n.ts`           | 80          |
| `apps/admin/src/app/pages/entity-form-dialog.ts`      | 266         |
| `apps/admin/src/app/pages/entity-list-page.ts`        | 167         |
| `apps/admin/src/app/pages/entity-shell.ts`            | 52          |
| `apps/admin/src/app/pages/space-database.ts`          | 79          |
| `apps/admin/src/app/pages/space-empty-state.ts`       | 58          |
| `apps/admin/src/app/pages/space-page.ts`              | 167         |
| `apps/admin/src/app/rx/team-database.ts`              | 55          |
| `apps/admin/src/app/space-pages.ts`                   | 10          |
| `apps/admin/src/app/space-pages.types.ts`             | 7           |

### Shell and sign-in (once)

44 files, 2,759 lines.

| File                                                  | Added lines |
| ----------------------------------------------------- | ----------- |
| `apps/admin/app.config.json`                          | 9           |
| `apps/admin/package.json`                             | 27          |
| `apps/admin/project.json`                             | 31          |
| `apps/admin/proxy.conf.mjs`                           | 10          |
| `apps/admin/scripts/build-offline-worker.mjs`         | 44          |
| `apps/admin/scripts/offline-worker.js`                | 153         |
| `apps/admin/src/app/app-config.ts`                    | 7           |
| `apps/admin/src/app/app-config.types.ts`              | 26          |
| `apps/admin/src/app/app.routes.ts`                    | 69          |
| `apps/admin/src/app/app.ts`                           | 245         |
| `apps/admin/src/app/console/add-member.ts`            | 50          |
| `apps/admin/src/app/console/console-account.ts`       | 100         |
| `apps/admin/src/app/console/console-gate.ts`          | 75          |
| `apps/admin/src/app/console/console-pages.ts`         | 59          |
| `apps/admin/src/app/console/console-session.ts`       | 273         |
| `apps/admin/src/app/console/console-tabs.ts`          | 16          |
| `apps/admin/src/app/console/installation.ts`          | 96          |
| `apps/admin/src/app/console/public-page.ts`           | 52          |
| `apps/admin/src/app/console/reconnect.ts`             | 17          |
| `apps/admin/src/app/console/return-address.ts`        | 29          |
| `apps/admin/src/app/console/workbench-gate.ts`        | 34          |
| `apps/admin/src/app/ops/console-access.ts`            | 22          |
| `apps/admin/src/app/pages/add-member-page.ts`         | 146         |
| `apps/admin/src/app/pages/login-page.ts`              | 137         |
| `apps/admin/src/app/pages/no-access-page.ts`          | 61          |
| `apps/admin/src/app/shell/account-menu.ts`            | 70          |
| `apps/admin/src/app/shell/auth-gate.ts`               | 52          |
| `apps/admin/src/app/shell/base-path-links.ts`         | 38          |
| `apps/admin/src/app/shell/offline-shell.ts`           | 16          |
| `apps/admin/src/app/shell/package-setup.ts`           | 10          |
| `apps/admin/src/app/shell/page-address.ts`            | 13          |
| `apps/admin/src/app/shell/pushable-badge.ts`          | 36          |
| `apps/admin/src/app/shell/space-access-gate.ts`       | 87          |
| `apps/admin/src/app/shell/sync-slot.ts`               | 52          |
| `apps/admin/src/app/shell/sync-workbench.ts`          | 67          |
| `apps/admin/src/app/shell/workbench-menu.ts`          | 220         |
| `apps/admin/src/app/shell/workbench-page-settings.ts` | 18          |
| `apps/admin/src/app/shell/workbench-shell.ts`         | 157         |
| `apps/admin/src/app/shell/workbench-unreachable.ts`   | 59          |
| `apps/admin/src/index.html`                           | 5           |
| `apps/admin/src/main.ts`                              | 34          |
| `apps/admin/src/styles.css`                           | 30          |
| `apps/admin/src/wasm.d.ts`                            | 5           |
| `apps/admin/tsconfig.app.json`                        | 2           |

### Backend (every business)

3 files, 526 lines.

| File                                                | Added lines |
| --------------------------------------------------- | ----------- |
| `apps/workbench/src/import-templates.ts`            | 142         |
| `infra/supabase/workbench/40-publish-templates.sql` | 299         |
| `scripts/supabase/build-template-seed.mjs`          | 85          |

### Backend (once)

33 files, 3,000 lines.

| File                                                     | Added lines |
| -------------------------------------------------------- | ----------- |
| `apps/workbench/package.json`                            | 31          |
| `apps/workbench/project.json`                            | 87          |
| `apps/workbench/scripts/build.mjs`                       | 39          |
| `apps/workbench/src/acting-admin.ts`                     | 73          |
| `apps/workbench/src/cli.ts`                              | 9           |
| `apps/workbench/src/commands.ts`                         | 138         |
| `apps/workbench/src/editor-client.ts`                    | 423         |
| `apps/workbench/src/identity-verifier.ts`                | 66          |
| `apps/workbench/src/install-files.ts`                    | 47          |
| `apps/workbench/src/install.ts`                          | 109         |
| `apps/workbench/src/main.ts`                             | 19          |
| `apps/workbench/src/owner.ts`                            | 58          |
| `apps/workbench/src/refusal.ts`                          | 38          |
| `apps/workbench/src/service.ts`                          | 76          |
| `apps/workbench/src/settings.ts`                         | 49          |
| `apps/workbench/src/workspace.ts`                        | 162         |
| `apps/workbench/tsconfig.json`                           | 27          |
| `deploy/self-hosted/Caddyfile`                           | 45          |
| `deploy/self-hosted/compose.yaml`                        | 69          |
| `infra/supabase/migrations/034-workbench-foundation.sql` | 85          |
| `infra/supabase/workbench/10-host-admission.sql`         | 13          |
| `infra/supabase/workbench/20-member-guards.sql`          | 46          |
| `infra/supabase/workbench/30-members.sql`                | 196         |
| `infra/supabase/workbench/50-stop-write.sql`             | 56          |
| `infra/supabase/workbench/60-lifecycle.sql`              | 162         |
| `infra/supabase/workbench/90-apply.sql`                  | 7           |
| `infra/supabase/workbench/95-assertions.sql`             | 419         |
| `infra/supabase/workbench/name-guard.sql`                | 144         |
| `infra/supabase/workbench/rollback.sql`                  | 18          |
| `scripts/dev/prepare-workbench.mjs`                      | 152         |
| `scripts/release/package-admin.mjs`                      | 30          |
| `scripts/release/prepare-self-hosted.mjs`                | 47          |
| `scripts/supabase/supabase-local.mjs`                    | 60          |

### Tests (every business)

11 files, 2,044 lines.

| File                                                    | Added lines |
| ------------------------------------------------------- | ----------- |
| `apps/admin/src/app/entities/template-form.spec.ts`     | 118         |
| `apps/web-e2e/src/workbench-templates.spec.mts`         | 331         |
| `apps/web-e2e/src/workbench-user.spec.mts`              | 350         |
| `apps/workbench/test/stack/template.mjs`                | 14          |
| `apps/workbench/test/stack/templates.mjs`               | 293         |
| `packages/api-contracts/src/starter-templates.spec.ts`  | 42          |
| `packages/domain/src/workbench/public-template.spec.ts` | 85          |
| `packages/domain/src/workbench/record-checks.spec.ts`   | 132         |
| `packages/domain/src/workbench/template-samples.ts`     | 147         |
| `scripts/supabase/build-template-seed.test.mjs`         | 180         |
| `scripts/supabase/workbench-publish.test.mjs`           | 352         |

### Tests (once)

85 files, 13,771 lines.

| File                                                       | Added lines |
| ---------------------------------------------------------- | ----------- |
| `apps/admin/scripts/build-offline-worker.test.mjs`         | 76          |
| `apps/admin/scripts/offline-worker.test.mjs`               | 255         |
| `apps/admin/scripts/offline-worker.testing.mjs`            | 152         |
| `apps/admin/src/app/app.routes.spec.ts`                    | 221         |
| `apps/admin/src/app/app.spec.ts`                           | 471         |
| `apps/admin/src/app/console/add-member.spec.ts`            | 62          |
| `apps/admin/src/app/console/console-account.spec.ts`       | 122         |
| `apps/admin/src/app/console/console-gate.spec.ts`          | 102         |
| `apps/admin/src/app/console/console-session.spec.ts`       | 462         |
| `apps/admin/src/app/console/console-tabs.spec.ts`          | 45          |
| `apps/admin/src/app/console/console.testing.ts`            | 135         |
| `apps/admin/src/app/console/installation.spec.ts`          | 118         |
| `apps/admin/src/app/console/revoked-role.spec.ts`          | 180         |
| `apps/admin/src/app/entities/entity-registry.spec.ts`      | 50          |
| `apps/admin/src/app/entities/row-numbers.spec.ts`          | 51          |
| `apps/admin/src/app/first-load.spec.ts`                    | 67          |
| `apps/admin/src/app/i18n/workbench-i18n.spec.ts`           | 29          |
| `apps/admin/src/app/pages/add-member-page.spec.ts`         | 132         |
| `apps/admin/src/app/pages/entity-form-dialog.spec.ts`      | 202         |
| `apps/admin/src/app/pages/entity-form.integration.spec.ts` | 95          |
| `apps/admin/src/app/pages/entity-list-page.spec.ts`        | 226         |
| `apps/admin/src/app/pages/entity-shell.spec.ts`            | 69          |
| `apps/admin/src/app/pages/memory-database.testing.ts`      | 21          |
| `apps/admin/src/app/pages/public-pages.spec.ts`            | 511         |
| `apps/admin/src/app/pages/space-database.spec.ts`          | 86          |
| `apps/admin/src/app/pages/space-page.spec.ts`              | 429         |
| `apps/admin/src/app/rx/team-database.spec.ts`              | 155         |
| `apps/admin/src/app/shell/account-menu.spec.ts`            | 141         |
| `apps/admin/src/app/shell/auth-gate.spec.ts`               | 119         |
| `apps/admin/src/app/shell/base-path-links.spec.ts`         | 50          |
| `apps/admin/src/app/shell/offline-shell.spec.ts`           | 32          |
| `apps/admin/src/app/shell/page-address.spec.ts`            | 13          |
| `apps/admin/src/app/shell/pushable-badge.spec.ts`          | 48          |
| `apps/admin/src/app/shell/space-access-gate.spec.ts`       | 138         |
| `apps/admin/src/app/shell/workbench-menu.spec.ts`          | 125         |
| `apps/admin/src/app/shell/workbench-page-settings.spec.ts` | 35          |
| `apps/admin/src/app/shell/workbench-shell.spec.ts`         | 205         |
| `apps/admin/src/app/shell/workbench-unreachable.spec.ts`   | 84          |
| `apps/admin/src/test-setup.ts`                             | 6           |
| `apps/admin/tsconfig.spec.json`                            | 8           |
| `apps/admin/vitest.config.mts`                             | 6           |
| `apps/web-e2e/admin-offline.config.ts`                     | 18          |
| `apps/web-e2e/scripts/admin-offline-server.mjs`            | 183         |
| `apps/web-e2e/scripts/workbench-acceptance.mjs`            | 216         |
| `apps/web-e2e/scripts/workbench-origin.mjs`                | 200         |
| `apps/web-e2e/src/admin-offline.spec.ts`                   | 316         |
| `apps/web-e2e/src/workbench-a11y.spec.mts`                 | 124         |
| `apps/web-e2e/src/workbench-fixture.mts`                   | 323         |
| `apps/web-e2e/src/workbench-members.spec.mts`              | 253         |
| `apps/web-e2e/src/workbench-shell.spec.mts`                | 523         |
| `apps/web-e2e/workbench.config.ts`                         | 26          |
| `apps/workbench/src/bundle.test.ts`                        | 99          |
| `apps/workbench/src/commands.test.ts`                      | 563         |
| `apps/workbench/src/editor-client.test.ts`                 | 269         |
| `apps/workbench/src/identity-verifier.test.ts`             | 91          |
| `apps/workbench/src/install.test.ts`                       | 28          |
| `apps/workbench/src/service.test.ts`                       | 193         |
| `apps/workbench/src/settings.test.ts`                      | 50          |
| `apps/workbench/test/database.ts`                          | 162         |
| `apps/workbench/test/rest.ts`                              | 82          |
| `apps/workbench/test/stack.ts`                             | 66          |
| `apps/workbench/test/stack/acceptance.test.mjs`            | 9           |
| `apps/workbench/test/stack/access.mjs`                     | 55          |
| `apps/workbench/test/stack/desk.ts`                        | 58          |
| `apps/workbench/test/stack/environment.mjs`                | 296         |
| `apps/workbench/test/stack/install.mjs`                    | 192         |
| `apps/workbench/test/stack/lifecycle.mjs`                  | 207         |
| `apps/workbench/test/stack/members.mjs`                    | 259         |
| `apps/workbench/test/stack/stack.mjs`                      | 20          |
| `apps/workbench/test/stack/sync.mjs`                       | 58          |
| `packages/domain/src/workbench/record-sample.ts`           | 34          |
| `packages/domain/src/workbench/samples.ts`                 | 6           |
| `packages/domain/src/workbench/workbench-entities.spec.ts` | 279         |
| `packages/domain/tsconfig.spec.json`                       | 12          |
| `scripts/dev/prepare-workbench.test.mjs`                   | 164         |
| `scripts/release/package-admin.test.mjs`                   | 77          |
| `scripts/release/self-hosted-caddy.test.mjs`               | 171         |
| `scripts/release/self-hosted-config.test.mjs`              | 211         |
| `scripts/release/self-hosted-install.test.mjs`             | 315         |
| `scripts/schema-manifest.spec.mjs`                         | 158         |
| `scripts/supabase/supabase-local.test.mjs`                 | 32          |
| `scripts/supabase/workbench-fixture.mjs`                   | 391         |
| `scripts/supabase/workbench-install.test.mjs`              | 711         |
| `scripts/supabase/workbench-members.test.mjs`              | 446         |
| `scripts/supabase/workbench-name-guard.test.mjs`           | 291         |

### Generated manifests

2 files, 1,820 lines.

| File                                    | Added lines |
| --------------------------------------- | ----------- |
| `schema/collaboration-schema.json`      | 1,711       |
| `schema/collaboration-schema.lock.json` | 109         |
