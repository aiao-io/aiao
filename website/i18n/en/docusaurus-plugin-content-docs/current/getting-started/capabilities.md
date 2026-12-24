# Capabilities and examples

The repository contains complete examples for Angular, React, and Vue. Each application uses the same entity model and database capabilities while keeping framework-specific binding code in its own application.

## Start a framework example

```bash
pnpm nx serve dev-rx-angular
pnpm nx serve dev-rx-react
pnpm nx serve dev-rx-vue
```

The examples include entity forms, reactive queries, file management, history, client internationalization, and the Admin shell integration.

## Start the Admin templates

Start Docker first, then run:

```bash
pnpm nx dev rx-admin-template
```

This command starts the Admin templates for all three frameworks together with the local Supabase stack and the collaboration service, then opens a page with the service addresses, test accounts, and sign-in codes. `pnpm nx serve rx-admin-template-<framework>` starts only the frontend, which stops at the sign-in page. See the [Admin template README](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/README.md).

## Workspace checks

Run tasks through Nx.

```bash
pnpm nx test <project>
pnpm nx lint <project>
pnpm nx typecheck <project>
pnpm test-all
```

The final command runs the affected workspace gates. See the repository [contribution guide](https://github.com/aiao-io/aiao/blob/main/CONTRIBUTING.md) for the complete review and quality rules.
