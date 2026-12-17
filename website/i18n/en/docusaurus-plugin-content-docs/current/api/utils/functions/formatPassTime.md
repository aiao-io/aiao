# formatPassTime()

```ts
function formatPassTime(startDate, endDate, config?): string;
```

Defined in: [utils/src/date/formatPassTime.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/date/formatPassTime.ts#L10)

格式化流逝时间（如"3小时前"）

## Parameters

| Parameter   | Type                                      |
| ----------- | ----------------------------------------- |
| `startDate` | `Date`                                    |
| `endDate`   | `Date`                                    |
| `config?`   | `ParseTimeConfig` \| `FormatPassFunction` |

## Returns

`string`
