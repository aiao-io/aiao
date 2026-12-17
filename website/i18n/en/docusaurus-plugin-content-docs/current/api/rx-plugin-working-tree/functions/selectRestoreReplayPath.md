# selectRestoreReplayPath()

```ts
function selectRestoreReplayPath(executor, headCommitId, targetCommitId): Promise<readonly string[] | undefined>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:182](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L182)

选定「恢复到目标节点」要回退的那条确定性路径。

## Parameters

| Parameter        | Type                                                               | Description                    |
| ---------------- | ------------------------------------------------------------------ | ------------------------------ |
| `executor`       | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 当前事务执行器                 |
| `headCommitId`   | `string` \| `null`                                                 | 当前分支 HEAD；空分支为 `null` |
| `targetCommitId` | `string`                                                           | 目标 commit id                 |

## Returns

`Promise`&lt;readonly `string`[] \| `undefined`&gt;

要逐个应用 `inversePatch` 的节点，按重放顺序（HEAD 在前）；
目标不在 HEAD 的**第一父链**上时返回 `undefined`

## Remarks

路径 = **从 HEAD 沿第一父链走到目标之前的那些提交**（US-319 起）。每个提交的 ChangeSet 是相对它第一父的增量，
合并提交也一样，所以业务表在 HEAD 上等于「根 + 第一父链上每个 ChangeSet」——退回目标只要沿这条链倒着撤。
在此之前这里是「HEAD 可达集减去目标可达集」：线性历史上两者逐个相同，合并图上后者会把侧枝提交也算进撤销路径，
而侧枝的 ChangeSet 从没直接落到本分支的业务表上（它们的影响已经折进了合并提交那份增量），撤它们就是撤第二遍。

顺序就是第一父链的回溯序，确定性的：同一张图每次给出同一条路径，「首个不兼容节点」才可能稳定（FR-050）。

返回 `undefined` 而不是抛错：「这个 commit 退不到」是调用方要转成失败出口的一种**判定结果**，不是库坏了。
侧枝上的目标与不可达的目标在这里都是 `undefined`；要分开两者的调用方（`restore()`、提交视图）直接用
`commit/commit-ancestry.ts` 的 `resolveFirstParentReplayPath()`。
