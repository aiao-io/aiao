# revalidateFormField()

```ts
function revalidateFormField(result, fields, __namedParameters, i18n?): FormValidationResult | null;
```

Defined in: packages/rx-model/dist/entity-form/form-validation.d.ts:20

重新校验已有错误的变更字段，保留其他字段的反馈。

## Parameters

| Parameter           | Type                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `result`            | [`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md) \| `null` |
| `fields`            | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[]                   |
| `__namedParameters` | [`FormFieldChangeEvent`](/api/rx-model-angular/interfaces/FormFieldChangeEvent.md)           |
| `i18n?`             | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)                                 |

## Returns

[`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md) \| `null`
