# generate_tree_sql()

```ts
function generate_tree_sql(adapter, metadata, options): GenerateSqlResult;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_tree\_sql.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_tree_sql.ts#L88)

生成树查询

## Parameters

| Parameter  | Type                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------- |
| `adapter`  | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                  |
| `options`  | `TreeOptions`                                                                               |

## Returns

[`GenerateSqlResult`](/api/rx-adapter-sqlite-core/interfaces/GenerateSqlResult.md)
