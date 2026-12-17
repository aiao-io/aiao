# transitionMetadata()

```ts
function transitionMetadata(metadataOptions, options?): EntityMetadata;
```

Defined in: [rx/src/entity/metadata-transition.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-transition.ts#L140)

将元数据选项(metadataOptions)转换为实体元数据(metadata)

该函数执行以下操作：

1. 收集实体原型链上的所有元数据选项
2. 创建属性映射、关系映射和索引映射
3. 处理实体继承关系
4. 设置显示名称、默认值属性、外键关系和外键名称
5. 添加辅助方法如isForeignKey

## Parameters

| Parameter         | Type                                                                                                                                                                                                                                                                              | Description                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `metadataOptions` | [`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md)                                                                                                                                                                                                            | 实体元数据选项，包含实体的基本配置     |
| `options?`        | \| [`EntityType`](/api/rx/type-aliases/EntityType.md) \| [`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md) \| [`AbstractEntityType`](/api/rx/type-aliases/AbstractEntityType.md) \| [`EntityMetadataOptions`](/api/rx/interfaces/EntityMetadataOptions.md)[] | 可选的目标类，用于获取原型链上的元数据 |

## Returns

[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)
