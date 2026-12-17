# quoteLiteral()

```ts
function quoteLiteral(value): string;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L200)

把字符串拼成 SQL 字符串字面量。

## Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `value`   | `string` | 字符串原文  |

## Returns

`string`

单引号包裹、内部单引号已加倍的字面量

## Throws

AiaoRxError 值含 NUL 时

## Remarks

同 [quoteIdentifier](/api/rx-adapter-pglite/functions/quoteIdentifier.md)，复用核心的 [sqlStringLiteral](/api/rx/functions/sqlStringLiteral.md) 以保证全仓只有一套
「哪些输入不转义而是拒绝」的判据。
