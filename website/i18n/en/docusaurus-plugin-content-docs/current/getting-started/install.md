# Installation and initialization

This page lists the core dependencies and the browser setup for the supported SQLite and PGlite adapters. Read [Getting Started](/getting-started/README.md) first if you have not chosen an application path yet.

## Core dependencies

```bash npm2yarn
npm install @aiao/rx rxjs
```

## Choose an adapter

The adapter determines how the local database is executed and persisted.

### SQLite

```bash npm2yarn
npm install @aiao/rx-adapter-wa-sqlite
```

The adapter ships the `wa-sqlite` JavaScript loader together with its WASM binaries, `wa-sqlite-async.wasm` for the asynchronous VFS options and `wa-sqlite.wasm` for the synchronous ones. The loader and the binary must come from the same build, so copy the binary from the adapter you installed and do not mix in one from an upstream release. Save this as `copy-wa-sqlite.mjs` and run `node copy-wa-sqlite.mjs` from the app root. With Yarn Plug’n’Play, run `yarn node copy-wa-sqlite.mjs` instead.

```javascript
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('public/wa-sqlite', { recursive: true });
for (const file of ['wa-sqlite-async.wasm', 'wa-sqlite.wasm']) {
  copyFileSync(new URL(import.meta.resolve(`@aiao/rx-adapter-wa-sqlite/${file}`)), `public/wa-sqlite/${file}`);
}
```

If you only use IndexedDB, `wa-sqlite-async.wasm` is enough.

With Vite you can skip the copy: `import wasmPath from '@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm?url'` gives you the URL to pass as `wasmPath`.

### Serve the browser example with Vite

Place the configuration below in `vite.config.ts`. Vite serves `public/wa-sqlite/wa-sqlite-async.wasm` at `/wa-sqlite/wa-sqlite-async.wasm` when the app runs at the origin root. Use that URL for `wasmPath`. For an app deployed under a subpath, include the app’s base path in the URL.

```typescript
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'public',
  optimizeDeps: { exclude: ['@aiao/rx-adapter-wa-sqlite'] }
});
```

Vite 5, 6, and 7 need the `exclude` entry in development. Without it, the dependency optimizer moves the adapter’s JavaScript and the engine can no longer find the files next to it. Vite 8 works either way.

Enable `experimentalDecorators` in your app’s TypeScript configuration and copy the model, initialization, and read/write examples into your browser entry point, such as `src/main.ts`. Start Vite with your app’s dev script and open the local URL it prints. The example uses `IDBBatchAtomicVFS` with asynchronous WASM on the main thread and persists data in IndexedDB. [Getting Started](/getting-started/README.md)

### PGlite

```bash npm2yarn
npm install @aiao/rx-adapter-pglite @electric-sql/pglite@0.5.12
```

PGlite must be version 0.5.12; see [PGlite adapter](../adapters/pglite.md#installation) for the reason.

Use PGlite when PostgreSQL-compatible SQL and types are a better fit for the application. The adapter documentation covers its worker and persistence options.

## Framework packages

```bash npm2yarn
npm install @aiao/rx-angular
npm install @aiao/rx-react
npm install @aiao/rx-vue
```

Install only the binding used by the application. The core entity, query, and write semantics stay shared across the three bindings.

## Version requirements

The repository currently targets Node.js 26+, pnpm 10+, TypeScript 6, Angular 22, React 19, Vue 3.5, and RxJS 7.8. Check the [compatibility matrix](/compatibility.md) before selecting a package version.
