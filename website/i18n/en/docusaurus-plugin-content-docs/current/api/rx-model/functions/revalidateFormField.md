# revalidateFormField()

```ts
function revalidateFormField(result, fields, __namedParameters, i18n?): FormValidationResult | null;
```

Defined in: [rx-model/src/entity-form/form-validation.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/form-validation.ts#L49)

重新校验已有错误的变更字段，保留其他字段的反馈。

## Parameters

| Parameter           | Type                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------ |
| `result`            | [`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md) \| `null` |
| `fields`            | [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[]                   |
| `__namedParameters` | [`FormFieldChangeEvent`](/api/rx-model/interfaces/FormFieldChangeEvent.md)           |
| `i18n?`             | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                                 |

## Returns

[`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md) \| `null`
