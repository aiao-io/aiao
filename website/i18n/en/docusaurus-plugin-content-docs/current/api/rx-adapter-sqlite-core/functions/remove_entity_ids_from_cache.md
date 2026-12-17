# remove_entity_ids_from_cache()

```ts
function remove_entity_ids_from_cache<T>(adapter, EntityType, ids): void;
```

Defined in: [rx-adapter-sqlite-core/src/transaction\_sqlite\_result.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction_sqlite_result.ts#L192)

从缓存中移除已删除实体（按 id），并将其状态标记为 removed

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter    | Type                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------- |
| `adapter`    | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `EntityType` | `T`                                                                                         |
| `ids`        | [`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"idType"`&gt;[]     |

## Returns

`void`
