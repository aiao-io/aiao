# EntityFormValidationEvent

```ts
type EntityFormValidationEvent = object;
```

Defined in: packages/rx-model/dist/entity-form/headless.d.ts:58

校验完成（包括校验通过）的事件。

## Remarks

应用语言或目录变化后，已有校验错误会按新语言重建并以本事件发布，数据与输入不变。

## Properties

| Property                              | Modifier   | Type                                                                               | Defined in                                          |
| ------------------------------------- | ---------- | ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| <a id="property-result"></a> `result` | `readonly` | [`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md) | packages/rx-model/dist/entity-form/headless.d.ts:60 |
| <a id="property-type"></a> `type`     | `readonly` | `"validationChanged"`                                                              | packages/rx-model/dist/entity-form/headless.d.ts:59 |
