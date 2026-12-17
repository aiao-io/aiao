# formatDateToYmd()

```ts
function formatDateToYmd(date): string;
```

Defined in: [rx-model/src/query-builder/utils/date.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/date.ts#L7)

将日期格式化为 YYYY-MM-DD 字符串。

## Parameters

| Parameter | Type                                        | Description                                     |
| --------- | ------------------------------------------- | ----------------------------------------------- |
| `date`    | `string` \| `Date` \| `null` \| `undefined` | 要格式化的日期（Date 对象或可解析的日期字符串） |

## Returns

`string`

YYYY-MM-DD 格式的日期字符串；输入为空值或无法解析时返回空字符串
