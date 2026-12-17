# WorktreeTableSetSeed

Defined in: [rx/src/system/worktree-table-set.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L27)

建一套可写检出位的表时铺进去的数据（US-314 B1.5），见适配器的 `createWorktreeTableSet`。

## Remarks

主表集的行原样复制过去，再叠上 [WorktreeTableSetSeed.actions](#actions)；最后成员表的变更触发器挂到 [WorktreeTableSetSeed.branchId](#branchid)。

## Properties

### actions \{#actions\}

```ts
readonly actions: SwitchVersionActions;
```

Defined in: [rx/src/system/worktree-table-set.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L36)

主检出位所在分支走到持有分支的增量。

#### Remarks

补丁是变更日志里的存储形态，加密列是信封；只含这套表的成员实体，落在表集之外的键整笔拒绝。

---

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx/src/system/worktree-table-set.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/worktree-table-set.ts#L29)

持有分支：此后这套表上的写记在它名下
