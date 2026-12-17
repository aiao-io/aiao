# readActiveBranchToken()

```ts
function readActiveBranchToken(executor): Promise<ActiveBranchToken>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-runtime.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-runtime.ts#L176)

读本实例当前分支的令牌：挂的那套表持有的分支

## Parameters

| Parameter  | Type                                                               | Description            |
| ---------- | ------------------------------------------------------------------ | ---------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 调用方那个事务的执行器 |

## Returns

`Promise`&lt;[`ActiveBranchToken`](/api/rx-plugin-working-tree/interfaces/ActiveBranchToken.md)&gt;

分支 id 与激活态 revision

## Throws

NoActiveBranchError 主表集零 active 分支时

## Throws

AmbiguousActiveBranchError 主表集多 active 分支时

## Throws

AiaoRxError 挂在可写检出位上、而那套表持有的分支不见了时

## Remarks

两个字段来自两张表，但必须在**同一个事务**里读：分开读的话，中间可以插进一次
switch branch，于是令牌里的分支 id 属于旧分支、revision 属于新分支——一个从未存在过的状态。

主表集照旧过「恰好一个 active」的守卫；挂在可写检出位上（US-314 B1.4）按持有键读那一条
（`WorktreeTableSet.heldBranchWhere`）。持有分支不见了就是检出位已经关掉，不能退回主检出位的分支：
那等于把这套表上的写记进别的分支的工作树。
