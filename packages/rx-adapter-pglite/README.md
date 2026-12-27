# @aiao/rx-adapter-pglite

Run PostgreSQL locally with PGlite. Use this adapter for PostgreSQL types and SQL semantics, or for a self-contained in-memory database in tests.

```sh
pnpm add @aiao/rx @aiao/rx-adapter-pglite @electric-sql/pglite@0.5.12 rxjs
```

Keep `@electric-sql/pglite` at 0.5.12. From 0.5.15 on it uses a different internal file system implementation, and the adapter’s restore and cleanup stop working.

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';

const rx = new AiaoRx({
  dbName: 'demo',
  entities: [],
  sync: {
    type: SyncType.None,
    local: { adapter: 'pglite' }
  }
});

rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { store: 'memory' }));
await rx.connect('pglite');

// Release resources on shutdown.
await rx.disconnect('pglite');
```

Choose `store: 'idb'` for persistent browser storage, and open a database in only one tab: with two tabs, the one that writes to storage last overwrites what the other has saved, without an error. [Open a database in only one tab](https://docs.aiao.io/en/docs/adapters/pglite#open-a-database-in-only-one-tab) Register your entity classes in `entities` before connecting. Inside a transaction, use the callback executor’s `getRepository(Entity)` for all reads and writes that belong to that transaction.

From 0.0.32 on, with `store: 'idb'`, the data is already in IndexedDB when `save()` or a transaction returns. If it cannot be written there (for example, when the quota is used up), the call throws an `AiaoRxAdapterPGliteError` with code `DURABILITY_LOST`: the transaction is committed, but a reload loses it. Do not save again; once there is space, the next read or write, or disconnecting, writes it. Until then, reads still work, but writes do not run and throw code `STORAGE_NOT_WRITABLE`; repeat those after freeing up space. Pass `relaxedDurability: true` to write in the background instead, if you can accept losing the last few writes on reload. [When writes reach storage](https://docs.aiao.io/en/docs/adapters/pglite#when-writes-reach-storage)

For OPFS storage, pass `dataDir: 'opfs-ahp://<name>'` instead of `store`; PGlite then runs in a Worker. With Vite, set `optimizeDeps.exclude: ['@aiao/rx-adapter-pglite']` and `worker.format: 'es'`; Vite 6 needs `worker.format` for production builds even if you do not use OPFS. With Angular CLI, create the Worker yourself and pass it with the `worker` option. If the Worker cannot start or cannot open the database, `connect()` throws an `AiaoRxAdapterPGliteError` with code `WORKER_START_FAILED`. Open a database in only one tab. [OPFS mode](https://docs.aiao.io/en/docs/adapters/pglite#opfs-mode-experimental)

`backup()` streams a database archive. Restore with `restorePGliteDatabase()` into an empty, disconnected target. For a memory target, give the returned `database` handle to the same instance through the adapter’s `restoredDatabase` option before connecting. Back up external files separately. [Adapter guide](https://docs.aiao.io/en/docs/adapters) · [Runnable transaction example](../../scripts/examples/ai-local/main.ts)

[简体中文](https://github.com/aiao-io/aiao/blob/main/packages/rx-adapter-pglite/README.zh-CN.md)
