# extractSystemFields()

```ts
function extractSystemFields(metadata, i18n?): EntityFieldConfig[];
```

Defined in: packages/rx-model/dist/entity-field.utils.d.ts:76

从实体元数据中提取系统字段配置

## Parameters

| Parameter  | Type                                                         | Description |
| ---------- | ------------------------------------------------------------ | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)   | 实体元数据  |
| `i18n?`    | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md) | -           |

## Returns

[`EntityFieldConfig`](/api/rx-model-angular/interfaces/EntityFieldConfig.md)[]

系统字段配置列表

## Remarks

始终包含只读的 id 字段，并按元数据中实际存在的属性补充时间戳与审计字段
