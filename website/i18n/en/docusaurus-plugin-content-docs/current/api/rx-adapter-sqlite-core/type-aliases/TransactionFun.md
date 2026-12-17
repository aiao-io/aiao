# TransactionFun

```ts
type TransactionFun = (executor) => Promise<unknown>;
```

Defined in: [rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts:412](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts#L412)

事务回调。

## Parameters

| Parameter  | Type                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `executor` | [`SqliteTransactionExecutor`](/api/rx-adapter-sqlite-core/classes/SqliteTransactionExecutor.md) |

## Returns

`Promise`&lt;`unknown`&gt;

## Remarks

参数是本次事务的 [SqliteTransactionExecutor](/api/rx-adapter-sqlite-core/classes/SqliteTransactionExecutor.md) —— 持有它才算「在本事务内」。
它保留 `execute()` 透传，因此既有的 `transaction(async tx => tx.execute(sql))` 写法不受影响；
跨适配器可移植的入口是 `tx.query()` / `tx.getRepository()`。
