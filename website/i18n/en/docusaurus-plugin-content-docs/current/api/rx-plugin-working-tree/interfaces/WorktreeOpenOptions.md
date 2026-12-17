# WorktreeOpenOptions

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L73)

[WorktreeManager.open](/api/rx-plugin-working-tree/classes/WorktreeManager.md#open) 的选项。

## Properties

### owner? \{#owner\}

```ts
readonly owner?: WorktreeOwner;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L81)

归属，缺省 `session`。

#### Remarks

`session`：打开它的标签页（或 Node 进程）一结束，任何一处的 `prune()` 都能回收它。
`persistent`：刷新之后仍在登记里，用 [WorktreeManager.attach](/api/rx-plugin-working-tree/classes/WorktreeManager.md#attach) 再打开；不用了显式 `close()`。
