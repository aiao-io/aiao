# WorktreeAddOptions

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L85)

[WorktreeManager.add](/api/rx-plugin-working-tree/classes/WorktreeManager.md#add) 的选项。

## Properties

### name? \{#name\}

```ts
readonly name?: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L87)

名字（GitHub Desktop 的 Worktree name），缺省用分支 id

---

### owner? \{#owner\}

```ts
readonly owner?: WorktreeOwner;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L95)

归属，缺省 `persistent`。

#### Remarks

`persistent`：与 git、GitHub Desktop 一致，重启之后还在，分支一直被占到 [WorktreeManager.remove](/api/rx-plugin-working-tree/classes/WorktreeManager.md#remove)。
`session`：认领它的标签页（或 Node 进程）一结束，任何一处的 `prune()` 都能回收它；未提交的改动留在分支上。
