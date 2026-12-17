# compileAdvancedIndex()

```ts
function compileAdvancedIndex(metadata, index, dialect): CompiledAdvancedIndex | null;
```

Defined in: [rx/src/entity/advanced-index.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/advanced-index.ts#L118)

编译并验证高级索引；明确排除当前方言时返回 null，生效声明不支持则抛错。

## Parameters

| Parameter  | Type                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                       |
| `index`    | [`EntityIndexMetadataOptions`](/api/rx/interfaces/EntityIndexMetadataOptions.md) |
| `dialect`  | [`StorageDialect`](/api/rx/type-aliases/StorageDialect.md)                       |

## Returns

\| [`CompiledAdvancedIndex`](/api/rx/interfaces/CompiledAdvancedIndex.md)
\| `null`
