# assertWorkingTreeWritePreconditions()

```ts
function assertWorkingTreeWritePreconditions(executor, check): Promise<ActiveBranchToken | undefined>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:264](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L264)

在业务写所在的事务里核对前置条件

## Parameters

| Parameter  | Type                                                                                           | Description                  |
| ---------- | ---------------------------------------------------------------------------------------------- | ---------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                             | 业务写所在的事务             |
| `check`    | [`WorkingTreeWritePreconditionCheck`](/api/rx/interfaces/WorkingTreeWritePreconditionCheck.md) | 核心交来的预期分支与要写的行 |

## Returns

`Promise`&lt;[`ActiveBranchToken`](/api/rx-plugin-working-tree/interfaces/ActiveBranchToken.md) \| `undefined`&gt;

核对预期分支时读到的令牌；没带预期分支为 `undefined`

## Throws

[StaleActiveBranchError](/api/rx-plugin-working-tree/classes/StaleActiveBranchError.md) 预期分支对不上；此时一条记录都没读

## Throws

[WorkingTreeRecordBaselineChangedError](/api/rx-plugin-working-tree/classes/WorkingTreeRecordBaselineChangedError.md) 有记录的基线已变；列出全部不符的条目

## Remarks

令牌读一次、记录按实体读一次：查询数与批内行数无关（AC#12）。返回的令牌交给捕获复用，捕获不再二次现读。
