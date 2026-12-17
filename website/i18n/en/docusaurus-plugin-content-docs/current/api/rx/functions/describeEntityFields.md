# describeEntityFields()

```ts
function describeEntityFields(metadata, resolve): EntityFieldsDescriptor;
```

Defined in: [rx/src/entity/entity-field.utils.ts:556](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-field.utils.ts#L556)

生成一个实体的完整字段描述。

## Parameters

| Parameter  | Type                                                                       | Description                                                     |
| ---------- | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                 | 已完成 `transitionMetadata()` 的实体元数据                      |
| `resolve`  | [`EntityMetadataResolver`](/api/rx/type-aliases/EntityMetadataResolver.md) | 关系目标解析器；返回 `undefined` 直接抛错，不猜测主键类型（D7） |

## Returns

[`EntityFieldsDescriptor`](/api/rx/interfaces/EntityFieldsDescriptor.md)

严格 JSON-safe 的字段描述；`fields` 顺序恒为
`propertyMap` → `computedPropertyMap` → `relationMap`，各组内保持 Map 插入顺序（INV-6）

## Throws

[EntityRelationResolutionError](/api/rx/classes/EntityRelationResolutionError.md) 关系目标缺主键或主键类型不受支持

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 关系目标未注册
