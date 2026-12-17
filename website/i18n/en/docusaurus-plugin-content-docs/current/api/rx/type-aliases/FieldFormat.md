# FieldFormat

```ts
type FieldFormat =
  | ColorFormat
  | CodeFormat
  | CurrencyFormat
  | DateTimeFormat
  | DurationFormat
  | EmailFormat
  | MultilineTextFormat
  | MultiSelectFormat
  | NumberFormat
  | PercentageFormat
  | PhoneFormat
  | PlainTextFormat
  | RatingFormat
  | RichTextFormat
  | SingleSelectFormat
  | UrlFormat;
```

Defined in: [rx/src/entity/cascade-options.interface.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/cascade-options.interface.ts#L143)

字段业务语义与默认渲染方式的判别联合。

## Remarks

只声明在具体属性接口上；四种关系接口一律不接受 `format`。
