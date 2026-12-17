# readDateFieldParts()

```ts
function readDateFieldParts(value, display): DateFieldParts;
```

Defined in: [rx-model/src/entity-date.utils.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L62)

把存储的日期值拆成日期控件的两段值。

## Parameters

| Parameter | Type                                                                 | Description                           |
| --------- | -------------------------------------------------------------------- | ------------------------------------- |
| `value`   | `unknown`                                                            | 存储的值：ISO 字符串、`Date` 或时间戳 |
| `display` | [`DateFieldDisplay`](/api/rx-model/type-aliases/DateFieldDisplay.md) | 字段的显示方式                        |

## Returns

[`DateFieldParts`](/api/rx-model/interfaces/DateFieldParts.md)

两段值；空值或无法解析的值两段都为 `null`
