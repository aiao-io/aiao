# describeCronParts()

```ts
function describeCronParts(expression): CronPartsDescription;
```

Defined in: [utils/src/cron/describeCron.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/cron/describeCron.ts#L356)

将 cron 表达式中各字段翻译为中文标签

字段语法与取值范围见 [parseCron](/api/utils/functions/parseCron.md)。

## Parameters

| Parameter    | Type     | Description       |
| ------------ | -------- | ----------------- |
| `expression` | `string` | cron 表达式字符串 |

## Returns

[`CronPartsDescription`](/api/utils/interfaces/CronPartsDescription.md)

各字段的中文描述，值为 null 表示该字段为通配符，5 段表达式不含 second

## Throws

`Error` 表达式非法

## Example

```ts
describeCronParts('0 9 * * 1-5');
// `{ minute: '整点', hour: '9 点', day: null, month: null, dow: '周一到周五' }`
```
