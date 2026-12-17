# WorktreeCommitViewPlan

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commit-view.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commit-view.ts#L36)

提交视图打得开时，往回推要走的路。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commit-view.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commit-view.ts#L38)

当前 active 分支

---

### path \{#path\}

```ts
readonly path: readonly string[];
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commit-view.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commit-view.ts#L40)

要反向应用的提交，按重放顺序（HEAD 在前），不含目标提交自身
