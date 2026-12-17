# count_sql()

```ts
function count_sql(adapter, metadata, options): GenerateSqlResult;
```

Defined in: [rx-adapter-sqlite-core/src/query/count\_sql.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/count_sql.ts#L33)

生成 count 查询

## Parameters

| Parameter  | Type                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `adapter`  | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)                              |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                               |
| `options`  | [`CountOptions`](/api/rx/interfaces/CountOptions.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md), `object`&gt; |

## Returns

[`GenerateSqlResult`](/api/rx-adapter-sqlite-core/interfaces/GenerateSqlResult.md)

## Remarks

给了 `groupBy` 时数的是分组个数：子查询先筛行、分组，外层再数有几组。
