# writeDateFieldParts()

```ts
function writeDateFieldParts(parts, display, previous?): string | null;
```

Defined in: [rx-model/src/entity-date.utils.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L80)

把日期控件的两段值合成要存储的 ISO 时刻。

## Parameters

| Parameter   | Type                                                                 | Description                              |
| ----------- | -------------------------------------------------------------------- | ---------------------------------------- |
| `parts`     | [`DateFieldParts`](/api/rx-model/interfaces/DateFieldParts.md)       | 两段值                                   |
| `display`   | [`DateFieldDisplay`](/api/rx-model/type-aliases/DateFieldDisplay.md) | 字段的显示方式                           |
| `previous?` | `unknown`                                                            | 纯时间写入时的原值，用来保留它的本地日期 |

## Returns

`string` \| `null`

ISO 时刻字符串；当前显示方式必需的一段为空时为 `null`

## Throws

RangeError 日历日不是存在的 `YYYY-MM-DD`，或时刻不是合法的 `HH:mm`
