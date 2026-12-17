# LoadedSqlite

Defined in: [rx-adapter-wa-sqlite/src/sqlite-load.utils.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite-load.utils.ts#L299)

[waSqliteLoad](/api/rx-adapter-wa-sqlite/functions/sqliteLoad.md) 的返回值：已初始化的 SQLite API 及其注册的 VFS。

## Properties

### lockPolicy? \{#lockpolicy\}

```ts
lockPolicy?: string;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite-load.utils.ts:304](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite-load.utils.ts#L304)

VFS 的锁策略（如 `shared+hint`），供客户端决定是否需要在 BEGIN 前发送 `PRAGMA write_hint;`。

---

### sqlite3 \{#sqlite3\}

```ts
sqlite3: SQLiteAPI;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite-load.utils.ts:300](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite-load.utils.ts#L300)

---

### vfs \{#vfs\}

```ts
vfs: SQLiteVFS;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite-load.utils.ts:302](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite-load.utils.ts#L302)

已通过 `sqlite3.vfs_register` 注册的 VFS 实例；调用方负责在 disconnect 时 `close()` 以释放 IndexedDB/OPFS 句柄。
