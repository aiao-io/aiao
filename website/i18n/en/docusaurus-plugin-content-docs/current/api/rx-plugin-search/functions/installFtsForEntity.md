# installFtsForEntity()

```ts
function installFtsForEntity(plan, executor, migrationStore): Promise<InstallFtsResult>;
```

Defined in: [rx-plugin-search/src/core/fts5-runtime.ts:253](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-runtime.ts#L253)

执行单个 entity 的 FTS5 安装；幂等。

行为：

- 若已存在同签名 install 记录 → `already_installed`，无副作用
- 若已存在不同签名 install 记录 → 抛 [SearchSchemaMismatchError](/api/rx-plugin-search/classes/SearchSchemaMismatchError.md)
- 否则按 DDL → triggers → backfill → 两条 migration 记录的顺序执行

调用方负责把多个 entity 的安装包进 `adapter.transaction(...)`，本函数自身
不开事务——部分适配器/dialect 不允许 DDL 出现在事务中。

## Parameters

| Parameter        | Type                                                                               |
| ---------------- | ---------------------------------------------------------------------------------- |
| `plan`           | [`FtsInstallPlan`](/api/rx-plugin-search/interfaces/FtsInstallPlan.md)             |
| `executor`       | [`RuntimeSqlExecutor`](/api/rx-plugin-search/interfaces/RuntimeSqlExecutor.md)     |
| `migrationStore` | [`MigrationRecordStore`](/api/rx-plugin-search/interfaces/MigrationRecordStore.md) |

## Returns

`Promise`&lt;[`InstallFtsResult`](/api/rx-plugin-search/interfaces/InstallFtsResult.md)&gt;
