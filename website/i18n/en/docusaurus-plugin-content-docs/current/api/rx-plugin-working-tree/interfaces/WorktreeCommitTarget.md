# WorktreeCommitTarget

Defined in: [rx-plugin-working-tree/src/checkout/worktree-target.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-target.ts#L12)

提交视图：当前 active 分支上一个可达提交刚完成时的已跟踪数据。

## Properties

### commitId \{#commitid\}

```ts
readonly commitId: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-target.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-target.ts#L14)

目标提交 id；必须在 active 分支 HEAD 的可达父链上，与 `restore()` 同一口径
