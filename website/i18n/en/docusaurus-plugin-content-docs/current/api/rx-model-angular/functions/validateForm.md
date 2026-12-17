# validateForm()

```ts
function validateForm(fields, data, i18n?): FormValidationResult;
```

Defined in: packages/rx-model/dist/entity-form/form-validation.d.ts:18

校验整份表单数据

## Parameters

| Parameter | Type                                                                       | Description  |
| --------- | -------------------------------------------------------------------------- | ------------ |
| `fields`  | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[] | 表单字段配置 |
| `data`    | [`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md)     | 表单数据     |
| `i18n?`   | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)               | -            |

## Returns

[`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md)

校验结果（是否通过及错误列表）

## Remarks

只读与隐藏字段不参与校验
