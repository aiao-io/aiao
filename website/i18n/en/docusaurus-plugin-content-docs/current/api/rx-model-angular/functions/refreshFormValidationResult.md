# refreshFormValidationResult()

```ts
function refreshFormValidationResult(result, fields, i18n?): FormValidationResult;
```

Defined in: packages/rx-model/dist/entity-form/form-validation.d.ts:28

按当前字段标签和语言重放已显示的校验错误，保留解析失败时的原输入。

## Parameters

| Parameter | Type                                                                               | Description                |
| --------- | ---------------------------------------------------------------------------------- | -------------------------- |
| `result`  | [`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md) | 最近一次已显示的校验结果。 |
| `fields`  | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[]         | 当前显示字段。             |
| `i18n?`   | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)                       | 当前组件运行时。           |

## Returns

[`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md)

文案已刷新的结果；未知的外部错误保持原文。
