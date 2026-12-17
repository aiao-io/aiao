# formDataToEntityChanges()

```ts
function formDataToEntityChanges(original, formData, fields): Record<string, unknown>;
```

Defined in: [rx-model/src/entity-form/form-data.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/form-data.ts#L34)

计算表单数据相对原实体对象的变更集

## Parameters

| Parameter  | Type                                                               | Description  |
| ---------- | ------------------------------------------------------------------ | ------------ |
| `original` | `Record`&lt;`string`, `unknown`&gt;                                | 原实体对象   |
| `formData` | [`EntityFormData`](/api/rx-model/interfaces/EntityFormData.md)     | 表单数据     |
| `fields`   | [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[] | 表单字段配置 |

## Returns

`Record`&lt;`string`, `unknown`&gt;

发生变化的字段及其解析后的新值

## Remarks

只读字段跳过；表单值与原值都按字段类型解析后比较，
值相同（引用相等或结构化相等）的字段不进入变更集
