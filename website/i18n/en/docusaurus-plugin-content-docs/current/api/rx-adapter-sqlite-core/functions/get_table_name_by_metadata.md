# get_table_name_by_metadata()

```ts
function get_table_name_by_metadata(metadata, tableSet): string;
```

Defined in: [rx-adapter-sqlite-core/src/table-name-resolver.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table-name-resolver.ts#L76)

实体在给定表集里的物理表名。

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)  | 表集        |

## Returns

`string`

未加引号的物理表名
