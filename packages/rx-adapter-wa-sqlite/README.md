# @aiao/rx-adapter-wa-sqlite

Run browser-local SQLite with the `wa-sqlite` WebAssembly engine. `IDBBatchAtomicVFS` is the supported default for persistent, transactional IndexedDB storage.

```sh
pnpm add @aiao/rx @aiao/rx-adapter-wa-sqlite rxjs
```

Serve `dist/wa-sqlite-async.wasm` from the adapter’s installed `wa-sqlite` dependency at `/wa-sqlite/wa-sqlite-async.wasm`. The JavaScript loader and the WASM binary must match.

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

const rx = new AiaoRx({
  dbName: 'app',
  context: { userId: 'current-user' },
  entities: [],
  sync: {
    local: { adapter: 'wa-sqlite' },
    type: SyncType.None
  }
});

rx.adapter(
  'wa-sqlite',
  db =>
    new AiaoRxAdapterWaSqlite(db, {
      vfs: 'IDBBatchAtomicVFS',
      async: true,
      wasmPath: '/wa-sqlite/wa-sqlite-async.wasm'
    })
);

await rx.connect('wa-sqlite');
```

`MemoryVFS` and `MemoryAsyncVFS` are for tests. OPFS-backed VFS options are experimental and have individual worker requirements. Pass `worker` with `workerInstance` or `sharedWorker` with `sharedWorkerInstance`. The caller owns the worker lifecycle. Inspect the exported `WA_SQLITE_VFS_LIST` for the supported configurations.

The adapter pins its upstream `wa-sqlite` archive to an immutable commit and verifies its integrity in the workspace. Backup and restore use the shared SQLite adapter contracts. [Browser setup](https://docs.aiao.io/en/docs/getting-started/install) · [SQLite core](../rx-adapter-sqlite-core/README.md)

[简体中文](https://github.com/aiao-io/aiao/blob/main/packages/rx-adapter-wa-sqlite/README.zh-CN.md)
