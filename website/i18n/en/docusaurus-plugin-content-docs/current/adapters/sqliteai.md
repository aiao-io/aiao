# SQLiteAI adapter

> **License notice: `@sqliteai/sqlite-wasm`, which this adapter uses, has its own license. For closed-source or commercial use, you need to get a license from its owner yourself.**
>
> - The license file published in its npm package, [LICENSE.md](https://github.com/sqliteai/sqlite-wasm/blob/main/sqlite-wasm/LICENSE.md), is a modified Elastic License 2.0: open-source projects may use it for free; other projects and commercial production use need a commercial license from SQLite Cloud, Inc.
> - Its `package.json` and the `LICENSE` at the root of its GitHub repository say Apache-2.0, which does not match that file.
> - `@aiao/rx-adapter-sqliteai` itself is MIT and contains none of its code or WASM. You install it in your own project. Read its license file before you use it (after installation it is at `node_modules/@sqliteai/sqlite-wasm/LICENSE.md`).

`@aiao/rx-adapter-sqliteai` provides SQLite support with AI extensions, based on [@sqliteai/sqlite-wasm](https://www.npmjs.com/package/@sqliteai/sqlite-wasm). On top of standard SQLite capabilities it builds in vector storage and similarity search, suiting scenarios that need local AI inference or semantic retrieval.

## Installation

```bash npm2yarn
npm install --save-exact @aiao/rx @aiao/rx-adapter-sqliteai @sqliteai/sqlite-wasm@3.50.4-wasm.1.0.0-sync.1.2.4-vector.1.2.0-memory.1.3.6 comlink
```

- `@sqliteai/sqlite-wasm` is a required peer. Your project installs it, and it must be the version above. The adapter is tested only with that version, and the peer is declared as that exact version: every version it publishes is a prerelease, and a range cannot order them reliably. Without a version, pnpm installs a newer one and warns about the peer conflict. npm picks the version the peer asks for on the first install and prints nothing; if you later install the package again on its own, npm installs a newer one with the same warning. `--save-exact` records this exact version in your `package.json`; by default npm records it with a `^`.
- `comlink` is needed only by the Worker file below. Leave it out if you do not use a Worker.

npm and pnpm install missing peers for you by default, so it ends up in your project even if you leave it out of the command. Listing it keeps its version and license visible.

### Vite

The bundler takes the engine code, `sqlite3.wasm`, and the OPFS script from the `@sqliteai/sqlite-wasm` you installed. You do not copy files or set `wasmPath`:

```typescript
// vite.config.ts
import { defineConfig } from 'vite';

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
};

export default defineConfig({
  optimizeDeps: { exclude: ['@aiao/rx-adapter-sqliteai', '@sqliteai/sqlite-wasm'] },
  // Only OPFS persistence needs these two headers; your production server must send them too
  server: { headers },
  preview: { headers }
});
```

On Vite 5, 6, and 7 the development server cannot open the database without `optimizeDeps.exclude`; production builds are not affected. Vite 8 works either way.

### Angular, or hosting the files yourself

Serve `sqlite3.wasm` and `sqlite3-opfs-async-proxy.js` from `node_modules/@sqliteai/sqlite-wasm/sqlite-wasm/jswasm` as static assets (for example under `/sqliteai/`), then tell the adapter where they are:

```typescript
new AiaoRxAdapterSqliteai(db, {
  wasmPath: '/sqliteai/sqlite3.wasm',
  opfsProxyPath: '/sqliteai/sqlite3-opfs-async-proxy.js' // only OPFS needs this one
});
```

Both files must come from the version you installed.

## Basic usage

On the main thread the adapter opens an in-memory database, which is gone after a page reload. To keep data, use [OPFS persistence](#opfs-persistence) below.

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqliteai } from '@aiao/rx-adapter-sqliteai';

const rx = new AiaoRx({
  dbName: 'demo',
  entities: [Article],
  sync: { local: { adapter: 'sqliteai' }, type: SyncType.None }
});

rx.adapter('sqliteai', async db => new AiaoRxAdapterSqliteai(db, {}));

await rx.connect('sqliteai');
```

## Configuration options

```typescript
interface SqliteaiOptions {
  // WASM file path
  wasmPath?: string;
  locateFile?: (name: string) => string;

  // OPFS persistence
  opfs?: boolean;
  opfsProxyPath?: string;
  opfsFallback?: 'memory' | 'throw'; // fallback strategy when OPFS is unavailable, default 'throw'

  // Worker configuration
  worker?: boolean;
  workerInstance?: Worker;
  sharedWorker?: boolean;
  sharedWorkerInstance?: SharedWorker;

  // Performance tuning
  cacheSizeKb?: number; // default 51200 (50MB)
  batchTimeout?: number; // default 16ms (BALANCED)

  // Debugging
  print?: (msg: string) => void;
  printErr?: (msg: string) => void;
}
```

## OPFS persistence

OPFS opens only inside a Worker, and the page needs the two cross-origin isolation headers above. If either is missing, connecting fails with `sqliteai runtime does not provide an OPFS database constructor`.

You write the Worker file. Because it imports `SqliteaiClient`, the bundler packs the `@sqliteai/sqlite-wasm` you installed into that Worker:

```typescript
// sqliteai.worker.ts
import { SqliteaiClient } from '@aiao/rx-adapter-sqliteai';
import { expose } from 'comlink';

expose(new SqliteaiClient());
```

```typescript
rx.adapter(
  'sqliteai',
  async db =>
    new AiaoRxAdapterSqliteai(db, {
      opfs: true,
      worker: true,
      workerInstance: new Worker(new URL('./sqliteai.worker', import.meta.url), { type: 'module' })
    })
);
```

If OPFS cannot be opened, connecting fails by default. To fall back to an in-memory database (data is not persisted), add `opfsFallback: 'memory'`.

## Using with the encryption adapter

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqliteai } from '@aiao/rx-adapter-sqliteai';

const rx = new AiaoRx({
  dbName: 'app',
  entities: [Document],
  sync: { local: { adapter: 'sqliteai' }, type: SyncType.None }
});

rx.adapter('sqliteai', async db => new AiaoRxAdapterSqliteai(db, {}));
rx.init();

const adapter = await rx.connect('sqliteai');
await adapter.encryption.unlock({ passphrase: 'my-passphrase' });
```

## Reference

- [SQLite adapter (wa-sqlite)](./sqlite.md)
- [SQLite WASM adapter](./sqlite-wasm.md)
- [Field encryption](./encrypted.md)
