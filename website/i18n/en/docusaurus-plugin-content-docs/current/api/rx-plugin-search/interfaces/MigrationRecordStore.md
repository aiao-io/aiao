# MigrationRecordStore

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L58)

迁移记录访问抽象。插件不直接依赖 `AiaoRxMigration` entity，方便单测与复用。

## Methods

### listInstallMigrationsForTable() \{#listinstallmigrationsfortable\}

```ts
listInstallMigrationsForTable(tableName): Promise<readonly object[]>;
```

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L64)

列出某个表所有 `fts5__<table>__v1__install__*` 迁移记录。
通常只会有 0 或 1 条——若并存多个不同签名，说明迁移历史被污染，
`installFtsForEntity` 会直接抛 [SearchSchemaMismatchError](/api/rx-plugin-search/classes/SearchSchemaMismatchError.md)（fail-fast，不猜哪条可信）。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `tableName` | `string` |

#### Returns

`Promise`&lt;readonly `object`[]&gt;

---

### recordMigration() \{#recordmigration\}

```ts
recordMigration(name): Promise<void>;
```

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L66)

写入一条迁移记录（幂等可选，调用方保证不重复写入同名记录）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`Promise`&lt;`void`&gt;
