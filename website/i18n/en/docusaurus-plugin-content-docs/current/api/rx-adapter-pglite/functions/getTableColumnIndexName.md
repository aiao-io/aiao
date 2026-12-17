# getTableColumnIndexName()

```ts
function getTableColumnIndexName(metadata, property): string;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:310](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L310)

获取表列索引名称

## Parameters

| Parameter  | Type                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                                                  |
| `property` | \| [`EntityPropertyMetadata`](/api/rx/type-aliases/EntityPropertyMetadata.md) \| [`EntityRelationMetadata`](/api/rx/type-aliases/EntityRelationMetadata.md) |

## Returns

`string`
