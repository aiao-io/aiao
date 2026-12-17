# calendarDateOf()

```ts
function calendarDateOf(instant): string;
```

Defined in: packages/rx-model/dist/entity-date.utils.d.ts:51

纯日期值的日历日：恰为 UTC 零点时按 UTC 取日，否则按本地取日。

## Parameters

| Parameter | Type   | Description |
| --------- | ------ | ----------- |
| `instant` | `Date` | 有效的时刻  |

## Returns

`string`

ISO 日历日 `YYYY-MM-DD`
