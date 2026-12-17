# formatDateValue()

```ts
function formatDateValue(v, i18n?): string;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:86

格式化日期值为本地字符串

## Parameters

| Parameter | Type                                                         | Description                                  |
| --------- | ------------------------------------------------------------ | -------------------------------------------- |
| `v`       | `unknown`                                                    | 待格式化的日期值                             |
| `i18n?`   | [`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md) | 显式配置的格式化运行时；省略时保留原日期格式 |

## Returns

`string`

包含时分秒的本地化日期字符串
