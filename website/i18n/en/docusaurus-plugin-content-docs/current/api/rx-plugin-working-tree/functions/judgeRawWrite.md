# judgeRawWrite()

```ts
function judgeRawWrite(sql, context): RawWriteJudgment;
```

Defined in: [rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts:782](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts#L782)

判定一次 raw 调用该不该下发

## Parameters

| Parameter | Type                                                                                           | Description                        |
| --------- | ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| `sql`     | `string`                                                                                       | 原始语句，可以是以分号分隔的语句批 |
| `context` | [`RawWriteJudgmentContext`](/api/rx-plugin-working-tree/interfaces/RawWriteJudgmentContext.md) | 能力位与版本化域                   |

## Returns

[`RawWriteJudgment`](/api/rx-plugin-working-tree/type-aliases/RawWriteJudgment.md)

落在第几步、放行还是拒绝；**纯函数**，不读全局状态、不改 `context`

## Remarks

语句批整批判定，不只看第一条：追加一条语句是最省事的一种绕过方式，判定只看第一条的话，
前面放一条无害语句就够了。

## Example

```ts
judgeRawWrite('UPDATE post SET "remoteId" = \'r1\'', { capabilityEnabled: true, domain });
// → `{ kind: 'allow', step: 4, reason: 'untracked_only' }`
```
