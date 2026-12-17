# WorkingTreeRevisionSnapshot

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L96)

命令在自己的写事务里读到的三个位的当前值。

## Remarks

与 [WorkingTreeCredentials](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md) 刻意长成不同的形状：两者同形的话，调用方可以把同一个
对象同时当期望值与实际值传进 [findCommitConflict](/api/rx-plugin-working-tree/functions/findCommitConflict.md)，而那正是第 2 条要排除的写法。

## Properties

### headRevision \{#headrevision\}

```ts
readonly headRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L101)

`CommitBranchRef.headRevision` 的当前值

---

### token \{#token\}

```ts
readonly token: ActiveBranchToken;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L98)

事务里读到的 active 分支令牌

---

### workingTreeRevision \{#workingtreerevision\}

```ts
readonly workingTreeRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L104)

`WorkingTreeState.workingTreeRevision` 的当前值
