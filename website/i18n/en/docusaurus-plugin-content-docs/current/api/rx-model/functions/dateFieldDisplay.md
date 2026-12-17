# dateFieldDisplay()

```ts
function dateFieldDisplay(field): DateFieldDisplay;
```

Defined in: [rx-model/src/entity-date.utils.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L49)

取日期字段的显示方式。

## Parameters

| Parameter       | Type                                                                   | Description                                    |
| --------------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| `field`         | \{ `format?`: [`FieldFormat`](/api/rx/type-aliases/FieldFormat.md); \} | 带 `format` 的字段配置（表单字段或列配置均可） |
| `field.format?` | [`FieldFormat`](/api/rx/type-aliases/FieldFormat.md)                   | -                                              |

## Returns

[`DateFieldDisplay`](/api/rx-model/type-aliases/DateFieldDisplay.md)

`format` 是 `dateTime` 时取其 `display`，否则为 `datetime`
