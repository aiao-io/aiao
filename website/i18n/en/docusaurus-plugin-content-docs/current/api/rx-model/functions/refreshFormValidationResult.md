# refreshFormValidationResult()

```ts
function refreshFormValidationResult(result, fields, i18n?): FormValidationResult;
```

Defined in: [rx-model/src/entity-form/form-validation.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/form-validation.ts#L72)

按当前字段标签和语言重放已显示的校验错误，保留解析失败时的原输入。

## Parameters

| Parameter | Type                                                                       | Description                |
| --------- | -------------------------------------------------------------------------- | -------------------------- |
| `result`  | [`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md) | 最近一次已显示的校验结果。 |
| `fields`  | [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[]         | 当前显示字段。             |
| `i18n?`   | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                       | 当前组件运行时。           |

## Returns

[`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md)

文案已刷新的结果；未知的外部错误保持原文。
