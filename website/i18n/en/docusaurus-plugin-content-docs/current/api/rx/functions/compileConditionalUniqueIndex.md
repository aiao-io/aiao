# compileConditionalUniqueIndex()

```ts
function compileConditionalUniqueIndex(metadata, index): CompiledConditionalUniqueIndex;
```

Defined in: [rx/src/entity/conditional-unique-index.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/conditional-unique-index.ts#L64)

编译条件唯一索引。

## Parameters

| Parameter  | Type                                                                             | Description                             |
| ---------- | -------------------------------------------------------------------------------- | --------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                       | `transitionMetadata()` 产出的实体元数据 |
| `index`    | [`EntityIndexMetadataOptions`](/api/rx/interfaces/EntityIndexMetadataOptions.md) | 声明了 `where` 的索引                   |

## Returns

[`CompiledConditionalUniqueIndex`](/api/rx/interfaces/CompiledConditionalUniqueIndex.md)

确定性索引名、物理列与 where 谓词

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 没有 `unique`、列不存在、where 不在单行白名单内、
索引 `name` 不合 `[a-z][a-z0-9_]*` 或整名超 63 字节时（AC#9 / AC#15）
