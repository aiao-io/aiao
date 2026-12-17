# readCommitLogPage()

```ts
function readCommitLogPage(executor, branchId, options?): Promise<CommitLogPage>;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L135)

读一个分支的提交历史，翻译成公开面的一页。

## Parameters

| Parameter  | Type                                                                             | Description                                                                       |
| ---------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)               | 调用方那个事务的执行器；本函数**不自己开事务**                                    |
| `branchId` | `string`                                                                         | 要读的分支；调用方（门面）从 active 分支令牌取                                    |
| `options?` | [`CommitLogOptions`](/api/rx-plugin-working-tree/interfaces/CommitLogOptions.md) | 见 [CommitLogOptions](/api/rx-plugin-working-tree/interfaces/CommitLogOptions.md) |

## Returns

`Promise`&lt;[`CommitLogPage`](/api/rx-plugin-working-tree/interfaces/CommitLogPage.md)&gt;

见 [CommitLogPage](/api/rx-plugin-working-tree/interfaces/CommitLogPage.md)

## Throws

AiaoRxError 该分支的 ref 行缺失时（`0004` 没跑完，不是空历史）

## Remarks

ref 行读了两次（一次在这里取 `headCommitId`，一次在 listCommits 里）：两次都是
同一事务内的主键点查。省掉一次的办法是让 `listCommits()` 把 ref 一起回传，而那会让
遍历函数的返回值为了一个展示字段长出第二种形状。
