# CommitLogPage

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L98)

一次 `listCommits()` 的结果。

## Remarks

`entries` 为空是**有语义的空**（这个分支还没有历史），因此它是三端 empty 状态的两个
来源之一（tri-framework-api.md §4）。刚跑完 `0004`、一次都没提交过的库就是这个状态，
不是错误。

## Properties

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L100)

这一页读的是哪个分支；恒为读取时刻的 active 分支

---

### entries \{#entries\}

```ts
readonly entries: readonly CommitLogEntry[];
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L106)

提交节点，子先于父：线性历史上最新在前；合并提交带进来的侧枝排在合并提交之后，任何祖先都不排在它的子前面

---

### headCommitId \{#headcommitid\}

```ts
readonly headCommitId: string | null;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L103)

该分支当前的 HEAD；一次都没提交过时为 `null`
