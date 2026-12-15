# extractEntityFields()

```ts
function extractEntityFields(metadata): EntityFieldConfig[];
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:69

从实体元数据中提取全部业务字段配置

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

## Returns

[`EntityFieldConfig`](/api/rx-model-angular/interfaces/EntityFieldConfig.md)[]

字段配置列表

## Remarks

跳过系统字段，依次收集普通属性、计算属性与关系字段
