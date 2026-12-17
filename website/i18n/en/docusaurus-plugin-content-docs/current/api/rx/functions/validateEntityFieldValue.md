# ~~Function: validateEntityFieldValue()~~

```ts
function validateEntityFieldValue(field, value): FieldValidationError | null;
```

Defined in: [rx/src/entity/entity-value.utils.ts:252](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L252)

按 [EntityFieldConfig](/api/rx/interfaces/EntityFieldConfig.md) 校验字段值。

## Parameters

| Parameter | Type                                                           |
| --------- | -------------------------------------------------------------- |
| `field`   | [`EntityFieldConfig`](/api/rx/interfaces/EntityFieldConfig.md) |
| `value`   | `unknown`                                                      |

## Returns

[`FieldValidationError`](/api/rx/interfaces/FieldValidationError.md) \| `null`

## Deprecated

请改用 [validateFieldValue](/api/rx/functions/validateFieldValue.md)——它吃 [EntityFieldDescriptor](/api/rx/type-aliases/EntityFieldDescriptor.md)，
支持 `format` / `enum` 语义并返回 `rule` 与规范化后的 `value`。本函数的签名、行为与输出已冻结，
与 [EntityFieldConfig](/api/rx/interfaces/EntityFieldConfig.md) 一同保留至下一个主版本。
