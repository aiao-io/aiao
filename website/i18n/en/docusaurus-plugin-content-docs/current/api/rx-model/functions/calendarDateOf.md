# calendarDateOf()

```ts
function calendarDateOf(instant): string;
```

Defined in: [rx-model/src/entity-date.utils.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-date.utils.ts#L108)

纯日期值的日历日：恰为 UTC 零点时按 UTC 取日，否则按本地取日。

## Parameters

| Parameter | Type   | Description |
| --------- | ------ | ----------- |
| `instant` | `Date` | 有效的时刻  |

## Returns

`string`

ISO 日历日 `YYYY-MM-DD`
