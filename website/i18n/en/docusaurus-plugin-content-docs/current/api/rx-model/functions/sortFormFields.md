# sortFormFields()

```ts
function sortFormFields(fields): FormFieldConfig[];
```

Defined in: [rx-model/src/entity-form/form-fields.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/form-fields.ts#L39)

按字段的 order 升序排序

## Parameters

| Parameter | Type                                                               | Description  |
| --------- | ------------------------------------------------------------------ | ------------ |
| `fields`  | [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[] | 表单字段配置 |

## Returns

[`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[]

排序后的字段列表

## Remarks

未设置 order 的字段按 0 处理，返回新数组而不修改原数组
