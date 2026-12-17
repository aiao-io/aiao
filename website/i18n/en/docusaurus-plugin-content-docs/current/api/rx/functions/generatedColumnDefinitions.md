# generatedColumnDefinitions()

```ts
function generatedColumnDefinitions(metadata, dialect): string[];
```

Defined in: [rx/src/entity/storage-ddl.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/storage-ddl.ts#L8)

生成只读列的 DDL 片段，不改变可写实体属性集。

## Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |
| `dialect`  | [`StorageDialect`](/api/rx/type-aliases/StorageDialect.md) |

## Returns

`string`[]
