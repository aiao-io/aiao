# SupportVFS

```ts
type SupportVFS = 'memory' | 'idb' | 'idb-memory' | 'opfs' | 'fs-handle';
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L15)

支持的 @subframe7536/sqlite-wasm 存储预设

- `memory`: `MemoryVFS` + wa-sqlite.wasm，纯内存
- `idb`: `IDBBatchAtomicVFS` + wa-sqlite-async.wasm，IndexedDB 持久化
- `idb-memory`: `IDBMirrorVFS` + wa-sqlite-async.wasm，内存 + IndexedDB 镜像
- `opfs`: `OPFSCoopSyncVFS` + wa-sqlite.wasm，OPFS（必须 Worker）
- `fs-handle`: `OPFSAnyContextVFS` + wa-sqlite-async.wasm，FileSystemDirectoryHandle
