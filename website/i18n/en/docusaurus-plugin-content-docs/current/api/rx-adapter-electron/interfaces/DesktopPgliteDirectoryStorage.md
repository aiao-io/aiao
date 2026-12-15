# DesktopPgliteDirectoryStorage

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:28

PGlite data directory 桌面存储。

## Remarks

字段名刻意与 [DesktopSqliteFileStorage](/api/rx-adapter-electron/interfaces/DesktopSqliteFileStorage.md) 不同：PGlite 的 data directory 是**一个目录**，
里面有多个文件，绝不能被描述或序列化成单文件数据库。本形状**不属于任何现有适配器**：
Tauri 侧永不支持（没有 Node 主进程可服务 PGlite 的同步 filesystem 契约），
Electron 侧要等 US-208 立起 `pglite-electron`。在那之前把它交给 SQLite 客户端，
会被 [assertDesktopSqliteStorage](/api/rx-adapter-electron/functions/assertDesktopSqliteStorage.md) 以 `unsupported_runtime_engine` 拒绝。

## Properties

### dataDirectoryName \{#datadirectoryname\}

```ts
readonly dataDirectoryName: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:31

应用作用域内的逻辑 data directory 名。

---

### engine \{#engine\}

```ts
readonly engine: "pglite";
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:29
