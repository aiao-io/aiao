# SqliteRestoreInput

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L53)

恢复一次需要的全部上下文，由 adapter 提供。

## Properties

### adapterName \{#adaptername\}

```ts
readonly adapterName: string;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L56)

---

### createClient \{#createclient\}

```ts
readonly createClient: () => Promise<SqliteClientLike>;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L59)

按 adapter 当前配置打开目标库的一个新连接。

#### Returns

`Promise`&lt;[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)&gt;

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L55)

目标实例：会被 `init()`，但必须尚未连接。

---

### shadowTablesWritable \{#shadowtableswritable\}

```ts
readonly shadowTablesWritable: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L61)

目标能否写影子表；不能时含影子表的归档在写入目标之前被拒绝。

---

### storage \{#storage\}

```ts
readonly storage: SqliteSupportedBackupStorage;
```

Defined in: [rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/restore-sqlite-database.ts#L57)
