# DesktopSqliteFileStorage

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:13

SQLite 单文件桌面存储。

## Remarks

`databaseName` 是**应用作用域内的逻辑名**，不是文件系统路径：renderer 无从得知、
也不需要得知物理根目录。物理位置由 host 在自己的应用数据目录内解析（AC#3）。

## Properties

### databaseName \{#databasename\}

```ts
readonly databaseName: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:16

应用作用域内的逻辑数据库名，例如 `app.sqlite3`。

---

### engine \{#engine\}

```ts
readonly engine: "sqlite";
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:14
