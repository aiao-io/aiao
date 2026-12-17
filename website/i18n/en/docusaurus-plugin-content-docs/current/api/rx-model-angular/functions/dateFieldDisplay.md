# dateFieldDisplay()

```ts
function dateFieldDisplay(field): DateFieldDisplay;
```

Defined in: packages/rx-model/dist/entity-date.utils.d.ts:24

取日期字段的显示方式。

## Parameters

| Parameter       | Type                                                                   | Description                                    |
| --------------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| `field`         | \{ `format?`: [`FieldFormat`](/api/rx/type-aliases/FieldFormat.md); \} | 带 `format` 的字段配置（表单字段或列配置均可） |
| `field.format?` | [`FieldFormat`](/api/rx/type-aliases/FieldFormat.md)                   | -                                              |

## Returns

[`DateFieldDisplay`](/api/rx-model-angular/type-aliases/DateFieldDisplay.md)

`format` 是 `dateTime` 时取其 `display`，否则为 `datetime`
