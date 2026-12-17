# exclusionTriggerNames()

```ts
function exclusionTriggerNames(constraintName): readonly [string, string];
```

Defined in: [rx/src/entity/exclusion-constraint.ts:278](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L278)

SQLite 侧一条排他的两个触发器名：约束名加 `_i`（插入）/ `_u`（更新），仍以 `ex_` 起头、进漂移比对。

## Parameters

| Parameter        | Type     |
| ---------------- | -------- |
| `constraintName` | `string` |

## Returns

readonly \[`string`, `string`\]
