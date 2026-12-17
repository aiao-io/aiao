# buildFormFields()

```ts
function buildFormFields(metadata, mode, i18n?): FormFieldConfig[];
```

Defined in: [rx-model/src/entity-form/form-fields.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/form-fields.ts#L19)

根据实体元数据和表单模式构建表单字段列表

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `mode`     | [`FormMode`](/api/rx-model/type-aliases/FormMode.md)       | 表单模式    |
| `i18n?`    | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)       | -           |

## Returns

[`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[]

表单字段配置列表

## Remarks

创建模式排除计算字段且不含系统字段；编辑模式追加只读的系统字段；查看模式全部字段设为只读
