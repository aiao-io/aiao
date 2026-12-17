# generate_entity_count_descendants_sql()

```ts
function generate_entity_count_descendants_sql(adapter, metadata, options): GenerateSqlResult;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_tree\_sql.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_tree_sql.ts#L200)

查询子孙节点数量

## Parameters

| Parameter  | Type                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------- |
| `adapter`  | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                  |
| `options`  | [`FindTreeOptions`](/api/rx-plugin-tree/interfaces/FindTreeOptions.md)                      |

## Returns

[`GenerateSqlResult`](/api/rx-adapter-sqlite-core/interfaces/GenerateSqlResult.md)
