# update_entity_from_sqlite_result()

```ts
function update_entity_from_sqlite_result<T>(adapter, EntityType, sqliteSuccessResult): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction\_sqlite\_result.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction_sqlite_result.ts#L178)

更新实体缓存
只更新已有的实体，委托给 transaction_sqlite_result

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter             | Type                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `adapter`             | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `EntityType`          | `T`                                                                                         |
| `sqliteSuccessResult` | [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)      |

## Returns

`Promise`&lt;`void`&gt;
