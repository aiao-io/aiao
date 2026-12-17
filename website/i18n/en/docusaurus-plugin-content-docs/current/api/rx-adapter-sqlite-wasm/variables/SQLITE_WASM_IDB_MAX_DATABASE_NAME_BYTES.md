# SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES

```ts
const SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES: 46 = 46;
```

Defined in: [rx-adapter-sqlite-wasm/src/database-name.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/database-name.ts#L16)

idb 与 idb-memory VFS 下库名（`rx.config.dbName`，含 `@0_1` 后缀）的 UTF-8 字节上限。

## Remarks

两个 VFS 都把库存成 `<库名>.sqlite.db`；SQLite 打开时要给回滚日志的 `-journal` 后缀留位置（与日志模式无关），
连同它不能超过 VFS 的 64 字节路径上限，所以库名至多 46 字节（两个 VFS 都在真实浏览器里量过：46 字节能打开，
47 字节 `sqlite3_open_v2` 只报打不开）。
按身份派生库名时把它交给 `getAiaoRxIdentityDatabaseName` 的 `maxBytes`，在算名字时就报清楚。
