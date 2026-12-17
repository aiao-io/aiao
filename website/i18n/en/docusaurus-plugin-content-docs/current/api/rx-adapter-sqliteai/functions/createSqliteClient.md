# createSqliteClient()

```ts
function createSqliteClient(dbName, options): Promise<SqliteClientLike>;
```

Defined in: [rx-adapter-sqliteai/src/create\_sqlite\_client.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/create_sqlite_client.ts#L26)

创建 SqliteAI 客户端实例并完成初始化。

如果 `options` 中指定了 worker / sharedWorker，会通过 `wrapWithComlinkEndpoint` 为这次连接租用
worker 的一条独立子端口；否则在主线程直接 new。释放后同一个 worker 可以再连：恢复先用一条连接写库，
之后的 `connect()` 再开一条。

返回类型是 [SqliteClientLike](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md) 而非具体的 `SqliteaiClient`：worker 模式下拿到的是
Comlink 远端代理，它把每个方法都 Promise 化，断言成实现类会让 `beginTransactionSql(): string`
这类同步签名在跨线程模式下变成谎报（SQLC-040）。

## Parameters

| Parameter | Type                                                                        | Description                                          |
| --------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| `dbName`  | `string`                                                                    | 数据库名（用于持久化文件名归一化）                   |
| `options` | [`SqliteaiOptions`](/api/rx-adapter-sqliteai/interfaces/SqliteaiOptions.md) | SqliteAI 适配器选项（含 OPFS / worker / 缓存大小等） |

## Returns

`Promise`&lt;[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)&gt;

已 `init` 完成、可直接执行 SQL 的客户端（主线程实例或其远端代理）

## Throws

worker / sharedWorker 模式下传入 `locateFile` / `print` / `printErr` 等函数型选项时抛错
