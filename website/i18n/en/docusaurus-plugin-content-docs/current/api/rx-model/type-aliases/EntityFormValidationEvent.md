# EntityFormValidationEvent

```ts
type EntityFormValidationEvent = object;
```

Defined in: [rx-model/src/entity-form/headless.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/headless.ts#L74)

校验完成（包括校验通过）的事件。

## Remarks

应用语言或目录变化后，已有校验错误会按新语言重建并以本事件发布，数据与输入不变。

## Properties

| Property                              | Modifier   | Type                                                                       | Defined in                                       |
| ------------------------------------- | ---------- | -------------------------------------------------------------------------- | ------------------------------------------------ |
| <a id="property-result"></a> `result` | `readonly` | [`FormValidationResult`](/api/rx-model/interfaces/FormValidationResult.md) | packages/rx-model/src/entity-form/headless.ts:74 |
| <a id="property-type"></a> `type`     | `readonly` | `"validationChanged"`                                                      | packages/rx-model/src/entity-form/headless.ts:74 |
