# extractEntityFields()

```ts
function extractEntityFields(metadata): EntityFieldConfig[];
```

Defined in: [rx-model/src/entity-field.utils.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-field.utils.ts#L167)

从实体元数据中提取全部业务字段配置

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

## Returns

[`EntityFieldConfig`](/api/rx-model/interfaces/EntityFieldConfig.md)[]

字段配置列表

## Remarks

跳过系统字段，依次收集普通属性、计算属性与关系字段
