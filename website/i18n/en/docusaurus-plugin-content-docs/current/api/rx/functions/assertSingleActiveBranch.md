# assertSingleActiveBranch()

```ts
function assertSingleActiveBranch(executor): Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/active-branch-guard.ts:375](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/active-branch-guard.ts#L375)

运行期校验：必须**恰好**一行 active；不修复任何东西。

## Parameters

| Parameter  | Type                                                               | Description            |
| ---------- | ------------------------------------------------------------------ | ---------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 调用方那个事务的执行器 |

## Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

唯一的 active 分支

## Throws

[NoActiveBranchError](/api/rx/classes/NoActiveBranchError.md) 一行 active 都没有时——即使 `main` 就在库里

## Throws

[AmbiguousActiveBranchError](/api/rx/classes/AmbiguousActiveBranchError.md) 有多行 active 时

## Remarks

签名里没有建分支的手段，是有意为之：它**拿不到** `instantiate`，于是「顺手激活 `main`」
这条捷径在类型层面就走不通。
