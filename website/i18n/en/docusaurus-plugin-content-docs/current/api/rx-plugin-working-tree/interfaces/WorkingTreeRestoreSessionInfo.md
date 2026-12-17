# WorkingTreeRestoreSessionInfo

Defined in: [rx-plugin-working-tree/src/working-tree/restore-command.ts:536](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-command.ts#L536)

当前分支那个尚未结束的恢复会话（contracts/core-api.md §5）。

## Remarks

恰好四个字段，**不带那两个 revision**。它们是 `status()` 判 `restoring` / `conflicted` 的内部依据，
交出去只会多一种算法：调用方拿两个数自己比一遍，而那份比较与 `status.ts` 的那份迟早分岔。
要知道会话还成不成立就读 `status()`，那里的 `restoring` / `conflicted` 是同一份判定的唯一出口。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-command.ts:540](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-command.ts#L540)

会话所属分支

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-command.ts:538](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-command.ts#L538)

会话行主键

---

### status \{#status\}

```ts
readonly status: WorkingTreeRestoreSessionStatus;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-command.ts:544](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-command.ts#L544)

会话状态

---

### targetCommitId \{#targetcommitid\}

```ts
readonly targetCommitId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-command.ts:542](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-command.ts#L542)

这次恢复的来源 commit
