# WorkingTreeDiff

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L119)

一次 `diff()` 的全部回答（contracts/core-api.md §3）。

## Properties

### baseHeadCommitId \{#baseheadcommitid\}

```ts
readonly baseHeadCommitId: string | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L124)

比较的左端：工作树基于的那个 commit；分支还没有任何提交时为 `null`

---

### branchId \{#branchid\}

```ts
readonly branchId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L121)

摊开的是哪条分支

---

### commitBatchCount? \{#commitbatchcount\}

```ts
readonly commitBatchCount?: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L142)

整棵工作树对应的提交批数，只在传入 `commitLimit` 时返回。

---

### entries \{#entries\}

```ts
readonly entries: readonly WorkingTreeDiffEntry[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L133)

实体粒度的行；事务粒度下恒为空数组

---

### granularity \{#granularity\}

```ts
readonly granularity: WorkingTreeDiffGranularity;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L130)

本次实际使用的粒度

---

### nextCursor \{#nextcursor\}

```ts
readonly nextCursor: string | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L139)

续读游标；本页已到末尾时为 `null`

---

### transactions \{#transactions\}

```ts
readonly transactions: readonly WorkingTreeDiffTransaction[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L136)

事务粒度的组；实体粒度下恒为空数组

---

### workingTreeRevision \{#workingtreerevision\}

```ts
readonly workingTreeRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L127)

比较的右端：当前工作树 revision
