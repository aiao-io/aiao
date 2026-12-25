---
id: admin-workbench-cost
title: 'Integration cost log: React Admin app template'
sidebar_label: Integration cost (admin-workbench-cost)
description: Source baseline, dependencies, style entry points, and the pending real-world integration cost validation for the React Admin app template (US-528)
---

# Integration cost log: React Admin app template

The integration vehicle is [rx-admin-template-react](https://github.com/aiao-io/aiao/tree/main/rx-admin-template/apps/react).
The template is currently incubating inside the Nx workspace and provides a default asset scenario, model-driven pages, search, the admin shell, and team collaboration. It has no backup or restore page: you can export unpushed changes as a list, and pushed content is rebuilt from the cloud.
See its [README](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/README.md) for the app scope and acceptance entry points.

This document records the code and engineering baseline of the existing template. The actual new business code, developer integration time, out-of-repo install of the published artifacts, and independent re-assembly by a trier are still to be validated,
corresponding to AC#1–#3 of [US-528](https://github.com/aiao-io/aiao/blob/main/requirements/stories/domain/US-528-admin-consumer-example.md).

## Closed-loop scope and evidence

[`ENTITIES`](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/src/app/entities/asset-entities.ts)
registers asset categories, assets, and maintenance records. The model UI provides lists, details, forms, validation, and query filters; the app additionally wires navigation, sign-in, full-text search, and collaboration.
[`createTeamDatabase`](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/src/app/rx/team-database.ts)
uses sqlite-wasm on the main thread with IndexedDB to support full-text search.

The in-repo browser closed loop is covered by the full-stack e2e project `rx-admin-template-fullstack-e2e` (throwaway Supabase stack, requires Docker):

```bash
pnpm nx run rx-admin-template-fullstack-e2e:e2e:react
```

These commands validate the template wiring through workspace sources and in-repo dependencies; they do not prove the published tarballs install and run outside the repo.
The current app batch does not implement independent replication, nor does it substitute browser tests for public-package consumer acceptance.

## Current dependency entry points

The direct dependencies are as listed in the template [package.json](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/package.json):

| Package                                                   | Role in the template                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@aiao/rx`                                                | Entities, metadata, and database                                                                 |
| `@aiao/rx-adapter-sqlite-wasm`                            | Adapter used by current local persistence and search                                             |
| `@aiao/rx-react`                                          | Provider and reactive queries                                                                    |
| `@aiao/rx-model-react`                                    | Model-driven entity UI                                                                           |
| `@aiao/rx-admin` / `@aiao/rx-admin-react`                 | Admin shell, layout, and preferences                                                             |
| `@aiao/rx-plugin-history`                                 | Form history and undo / redo                                                                     |
| `@aiao/rx-plugin-search` / `@aiao/rx-plugin-search-react` | Full-text search                                                                                 |
| `@aiao/rx-collaboration`                                  | Shared workbench and collaboration code for the three apps; a private package in this repository |
| `@aiao/rx-plugin-sync`                                    | Sync                                                                                             |
| `@aiao/rx-i18n` / `@aiao/rx-i18n-react`                   | Chinese and English text                                                                         |
| `@aiao/rx-devtools`                                       | Debug entry for development mode                                                                 |
| `@aiao/rx-test`                                           | E2E database isolation naming helper for the current repo                                        |
| `lucide-react` / `rxjs`                                   | Icons and the reactive runtime                                                                   |

Style development dependencies are Tailwind, daisyUI, and `@tailwindcss/vite`. React, React DOM, React Router, Vite, TypeScript,
and the related types and tooling come from the current workspace configuration. This list records the in-repo wiring, not a complete standalone project dependency table validated by an out-of-repo install.

## Source baseline

The measurement target is the template's existing `src/`, excluding `*.spec.*` / `*.test.*`; blank lines and comments are included. The baseline on 2026-12-24 is **2,798 lines**,
which is not the amount of new business code, and cannot be directly subtracted from a minimal CRUD page to derive savings.

| File                                            | Lines |
| ----------------------------------------------- | ----- |
| `src/app/app-config.ts`                         | 40    |
| `src/app/app.tsx`                               | 157   |
| `src/app/entities/asset-entities.ts`            | 126   |
| `src/app/entities/catalog-entities.ts`          | 52    |
| `src/app/entities/collaboration-labels.ts`      | 23    |
| `src/app/entities/entity-labels.ts`             | 23    |
| `src/app/entities/entity-registry.ts`           | 47    |
| `src/app/entities/planning-entities.ts`         | 79    |
| `src/app/entities/workbench-entities.ts`        | 44    |
| `src/app/i18n/domain-messages.ts`               | 107   |
| `src/app/i18n/page-messages.ts`                 | 35    |
| `src/app/i18n/workbench-i18n.ts`                | 123   |
| `src/app/pages/asset-category-create.tsx`       | 38    |
| `src/app/pages/entity-list-page.tsx`            | 137   |
| `src/app/pages/entity-shell.tsx`                | 42    |
| `src/app/pages/legacy-redirect.tsx`             | 13    |
| `src/app/pages/login-page.tsx`                  | 30    |
| `src/app/pages/orders-page.tsx`                 | 51    |
| `src/app/pages/space-page.tsx`                  | 147   |
| `src/app/router.tsx`                            | 83    |
| `src/app/rx/order-database.ts`                  | 35    |
| `src/app/rx/team-database.ts`                   | 49    |
| `src/app/shell/account-menu.tsx`                | 31    |
| `src/app/shell/auth-gate.ts`                    | 30    |
| `src/app/shell/examples/sync-group-example.tsx` | 125   |
| `src/app/shell/pushable-badge.tsx`              | 33    |
| `src/app/shell/space-access-gate.tsx`           | 60    |
| `src/app/shell/sync-slot.tsx`                   | 49    |
| `src/app/shell/sync-workbench.ts`               | 39    |
| `src/app/shell/workbench-menu.tsx`              | 184   |
| `src/app/shell/workbench-page-settings.ts`      | 18    |
| `src/app/shell/workbench-shell.ts`              | 196   |
| `src/app/shell/workbench-unreachable.tsx`       | 53    |
| `src/app/space-pages.ts`                        | 24    |
| `src/app/validation/fake-vtable-editors.ts`     | 21    |
| `src/app/validation/fake-vtable.ts`             | 246   |
| `src/e2e-fixture/app-config.ts`                 | 24    |
| `src/e2e-fixture/fixture-mode.ts`               | 48    |
| `src/e2e-fixture/fixture-page.tsx`              | 12    |
| `src/e2e-fixture/space-access.json`             | 8     |
| `src/e2e-fixture/space-pages.ts`                | 23    |
| `src/main-root.ts`                              | 7     |
| `src/main.tsx`                                  | 34    |
| `src/styles.css`                                | 45    |
| `src/test-setup.ts`                             | 7     |

Re-verify the current source count at the repository root:

```bash
python3 - <<'PY'
from pathlib import Path

root = Path('rx-admin-template/apps/react')
total = 0
for source in sorted((root / 'src').rglob('*')):
    if not source.is_file() or '.spec.' in source.name or '.test.' in source.name:
        continue
    count = len(source.read_text().splitlines())
    total += count
    print(source.relative_to(root), count)
print('total', total)
PY
```

`app.config.json`, HTML, Vite config, tests, requirement gates, and documentation are outside this `src/` scope.
The actual business integration cost still requires recording changed files, incremental line counts, dependencies, configuration steps, and time spent under the same task before AC#2 can be closed.

## Style entry points

The template [styles.css](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/src/styles.css)
uses the following entries and then declares the available themes through the daisyUI plugin:

```css
@import 'tailwindcss';
@import '@aiao/rx-model-react/tailwind.css';
@import '@aiao/rx-admin-react/tailwind.css';
@import '@aiao/rx-admin/admin.css';
```

Tailwind must scan the utility classes used inside the package components. For the model components' published build style requirements see the
[`@aiao/rx-model-react` README](https://github.com/aiao-io/aiao/blob/main/packages/rx-model-react/README.md);
both the in-package style sources and the published artifact styles need re-verification in an actual consuming project — do not assume out-of-repo resources are complete based on the current workspace build alone.

## Open acceptance items

- AC#1: install the actual published tarballs in isolation, confirm dependencies, styles, and WASM, and get entry, editing, filtering, and refresh-reopen working.
- AC#2: record the new code and integration work for the same real business task; the template's total code listing only provides a baseline.
- AC#3: have a trier re-assemble it independently from the docs, recording steps, problems, time spent, and manual wiring saved.

These acceptance items stay in US-528 and are not marked complete by the app rename or the template's local regression passing.
