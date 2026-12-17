---
sidebar_label: 'WorkingTreeQueryState⟨T⟩'
---

# WorkingTreeQueryState`<T>`

```ts
type WorkingTreeQueryState<T> =
  | WorkingTreeIdleState
  | WorkingTreeLoadingState
  | WorkingTreeSuccessState<T>
  | WorkingTreeEmptyState<T>
  | WorkingTreeErrorState;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L115)

查询的可观测状态：比命令**恰好多一个** empty（§4）。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Remarks

只有六件事有 empty 语义：`status()` 无未提交变更、`diff()` 无可展示改动、
`listCommits()` 无历史、`commitChanges()` 无变更单元（基线节点）、`restoreSession()`
无未结束会话、`exportCommits()` 那个提交之后没有新提交（US-319）。判据分别是 [isWorkingTreeStatusEmpty](/api/rx-plugin-working-tree/functions/isWorkingTreeStatusEmpty.md)、
[isWorkingTreeDiffEmpty](/api/rx-plugin-working-tree/functions/isWorkingTreeDiffEmpty.md)、[isCommitLogPageEmpty](/api/rx-plugin-working-tree/functions/isCommitLogPageEmpty.md)、`isCommitChangeSetPageEmpty()`、
[isWorkingTreeRestoreSessionEmpty](/api/rx-plugin-working-tree/functions/isWorkingTreeRestoreSessionEmpty.md)、`isCommitExportPageEmpty()`。
