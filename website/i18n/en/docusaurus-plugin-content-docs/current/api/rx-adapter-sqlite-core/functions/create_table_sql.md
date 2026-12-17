# create_table_sql()

```ts
function create_table_sql(adapter, metadata, tableSet): string;
```

Defined in: [rx-adapter-sqlite-core/src/table/create\_table\_sql.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table/create_table_sql.ts#L337)

计算创建表的 sql

## Parameters

| Parameter  | Type                                                                                        | Description        |
| ---------- | ------------------------------------------------------------------------------------------- | ------------------ |
| `adapter`  | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) | 适配器实例         |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                  | 实体元数据         |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                                   | 建在哪一套业务表里 |

## Returns

`string`
