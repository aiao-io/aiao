# getTableColumnIndexName()

```ts
function getTableColumnIndexName(metadata, property, tableSet): string;
```

Defined in: [rx-adapter-sqlite-core/src/table-name-resolver.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table-name-resolver.ts#L138)

列（或关系列）索引名：`idx_<物理表名>_<属性名>`，跟着物理表名走，所以各套天然不撞。

## Parameters

| Parameter  | Type                                                                                                                                                        | Description      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                                                  | 实体元数据       |
| `property` | \| [`EntityPropertyMetadata`](/api/rx/type-aliases/EntityPropertyMetadata.md) \| [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) | 属性或关系元数据 |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                                                                                                   | 表集             |

## Returns

`string`

索引名
