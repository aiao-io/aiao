# readBranchEntries()

```ts
function readBranchEntries(executor, branchId): Promise<WorkingTreeEntry[]>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-runtime.ts:253](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-runtime.ts#L253)

读一条分支当前全部未提交条目，按 `id` 升序

## Parameters

| Parameter  | Type                                                               | Description            |
| ---------- | ------------------------------------------------------------------ | ---------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 调用方那个事务的执行器 |
| `branchId` | `string`                                                           | 要读的分支 id          |

## Returns

`Promise`&lt;`WorkingTreeEntry`[]&gt;

该分支上的全部未提交条目，`id` 升序

## Remarks

**按 `id` 升序**而不是让后端自由排：`CommitChangeSet.sequence` 按这个顺序密集发放，
而内容指纹又吃这个顺序。排序不定的话，同一批变更在两个后端上算出两个指纹，
`assertCommitGraphIntact()` 会把其中一边整条链判成损坏。

与 [readWorkingTreeStateRow](/api/rx-plugin-working-tree/functions/readWorkingTreeStateRow.md) 同一个导出理由：`commit()`（`commit-command.ts`）与
建分支时的条目复制（`commit/branch-commit-rows.ts`）读的是**同一批行、同一个顺序**。
各写一份的话，某一处哪天改了 `orderBy`，两条路径复制出的条目排列就此分家——而指纹吃这个
排列，分家的那天 `assertCommitGraphIntact()` 会把其中一边整条链判成损坏。
