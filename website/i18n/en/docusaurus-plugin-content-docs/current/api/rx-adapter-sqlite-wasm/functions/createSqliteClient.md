# createSqliteClient()

```ts
function createSqliteClient(dbName, options, owner?): Promise<SqliteClientLike>;
```

Defined in: [rx-adapter-sqlite-wasm/src/create\_sqlite\_client.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/create_sqlite_client.ts#L48)

创建并初始化 sqlite-wasm 客户端。

## Parameters

| Parameter | Type                                                                       | Description                                                                      |
| --------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `dbName`  | `string`                                                                   | 库名                                                                             |
| `options` | [`SqliteOptions`](/api/rx-adapter-sqlite-wasm/interfaces/SqliteOptions.md) | 适配器配置                                                                       |
| `owner?`  | `string`                                                                   | 持有者键：SharedWorker 上共用一个客户端时，断开凭它只交还自己那一份（`release`） |

## Returns

`Promise`&lt;[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)&gt;

主线程客户端或 Worker / SharedWorker 上那个客户端的远端代理

## Throws

`AiaoRxAdapterSqliteError`：idb VFS 下库名超过 `SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES`
