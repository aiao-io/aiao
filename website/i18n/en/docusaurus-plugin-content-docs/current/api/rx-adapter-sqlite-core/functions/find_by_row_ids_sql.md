# find_by_row_ids_sql()

```ts
function find_by_row_ids_sql(metadata, tableSet, rowIds): GenerateSqlResult;
```

Defined in: [rx-adapter-sqlite-core/src/query/find\_by\_row\_ids\_sql.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/find_by_row_ids_sql.ts#L9)

生成 findByRowIds 查询

## Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)  |
| `rowIds`   | `bigint`[]                                                 |

## Returns

[`GenerateSqlResult`](/api/rx-adapter-sqlite-core/interfaces/GenerateSqlResult.md)
