# parseExclusionViolation()

```ts
function parseExclusionViolation(cause): ParsedExclusionViolation | undefined;
```

Defined in: [rx/src/system/exclusion-violation.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L97)

从原始数据库错误里解析区间排他违约。

## Parameters

| Parameter | Type      | Description          |
| --------- | --------- | -------------------- |
| `cause`   | `unknown` | 适配器抛出的原始错误 |

## Returns

\| [`ParsedExclusionViolation`](/api/rx/interfaces/ParsedExclusionViolation.md)
\| `undefined`

约束名与冲突键原文；不是区间排他违约时为 `undefined`
