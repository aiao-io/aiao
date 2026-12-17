# compileGeneratedColumn()

```ts
function compileGeneratedColumn(metadata, column, dialect): CompiledGeneratedColumn;
```

Defined in: [rx/src/entity/generated-column.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/generated-column.ts#L72)

编译生成列，验证只读边界、命名和允许的 JSON 标量来源。

## Parameters

| Parameter  | Type                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                           |
| `column`   | [`EntityGeneratedColumnMetadataOptions`](/api/rx/interfaces/EntityGeneratedColumnMetadataOptions.md) |
| `dialect`  | [`StorageDialect`](/api/rx/type-aliases/StorageDialect.md)                                           |

## Returns

[`CompiledGeneratedColumn`](/api/rx/interfaces/CompiledGeneratedColumn.md)
