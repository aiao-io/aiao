# localizeEntityFormFields()

```ts
function localizeEntityFormFields(metadata, fields, i18n?): FormFieldConfig[];
```

Defined in: packages/rx-model/dist/localized-metadata.d.ts:19

更新已打开表单中的显示标签，保留字段配置与调用方的数据状态。

## Parameters

| Parameter  | Type                                                                       | Description              |
| ---------- | -------------------------------------------------------------------------- | ------------------------ |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                 | 表单所属的原实体元数据。 |
| `fields`   | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[] | 已构造的表单字段。       |
| `i18n?`    | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)               | 可检视目录的组件运行时。 |

## Returns

[`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[]

仅命中目录的字段会被克隆并替换显示名。
