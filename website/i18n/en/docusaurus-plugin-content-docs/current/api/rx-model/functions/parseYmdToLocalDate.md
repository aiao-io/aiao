# parseYmdToLocalDate()

```ts
function parseYmdToLocalDate(ymd): Date | null;
```

Defined in: [rx-model/src/query-builder/utils/date.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/date.ts#L24)

将 YYYY-MM-DD 字符串解析为本地时区的 Date。

## Parameters

| Parameter | Type                              | Description                 |
| --------- | --------------------------------- | --------------------------- |
| `ymd`     | `string` \| `null` \| `undefined` | YYYY-MM-DD 格式的日期字符串 |

## Returns

`Date` \| `null`

本地时区当天 00:00:00 的 Date 对象；输入为空、段数不为 3、任一段 parseInt 结果为 NaN，
或不是存在的日历日期（`2023-02-29`、`2024-04-31`、`2024-13-01`）时返回 null
