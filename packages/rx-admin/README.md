# @aiao/rx-admin

Framework-independent admin-shell state for AiaoRX. It provides preferences, themes, layouts, tabs, shortcuts, command palette state, storage helpers, widgets, and the shared i18n wiring used by the Angular, React, and Vue templates.

The package owns state and contracts. Framework packages render the shell and connect lifecycle events to their native reactive systems.

## Run a template from the workspace

```bash
pnpm nx serve rx-admin-template-react
```

## Create the shared runtime

```ts
import { createAdminI18n } from '@aiao/rx-admin';

const i18n = createAdminI18n();
```

An explicit `locale` wins over the device locale. When no explicit choice is stored, the runtime follows the host language and falls back to `zh-Hans`. The same contract is used by all three admin templates.

## Shell state

Use the exported shell, preference, layout, menu, tab, shortcut, palette, theme, and widget modules to build a custom admin surface. The state layer does not require a specific router or component library.

The `@aiao/rx-admin/admin.css` export contains the shared shell styles. Add it only when using the package's visual primitives.

## Framework templates

- `@aiao/rx-admin-angular` for Angular Signals and DI.
- `@aiao/rx-admin-react` for React components and hooks.
- `@aiao/rx-admin-vue` for Vue 3 components and composables.

The templates share application, model, backup, language, and preference behavior. Run core tests with:

```bash
pnpm  nx test rx-admin --run
```

Read the [English admin-shell guide](https://docs.aiao.io/en/docs/admin-shell/) and the [Chinese mirror](https://github.com/aiao-io/aiao/blob/main/packages/rx-admin/README.zh-CN.md) for template setup.
