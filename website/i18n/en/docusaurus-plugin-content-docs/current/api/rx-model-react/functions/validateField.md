# validateField()

```ts
function validateField(field, value, i18n?): FieldValidationError | null;
```

Defined in: packages/rx-model/dist/entity-form/form-validation.d.ts:10

校验单个表单字段值

## Parameters

| Parameter | Type                                                                   | Description    |
| --------- | ---------------------------------------------------------------------- | -------------- |
| `field`   | [`FormFieldConfig`](/api/rx-model-react/interfaces/FormFieldConfig.md) | 表单字段配置   |
| `value`   | `unknown`                                                              | 待校验的字段值 |
| `i18n?`   | [`ModelI18n`](/api/rx-model-react/interfaces/ModelI18n.md)             | -              |

## Returns

[`FieldValidationError`](/api/rx-model-react/interfaces/FieldValidationError.md) \| `null`

校验错误；校验通过时返回 null
