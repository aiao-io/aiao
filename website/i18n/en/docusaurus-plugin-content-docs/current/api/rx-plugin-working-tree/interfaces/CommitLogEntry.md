# CommitLogEntry

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L64)

历史里的一个提交节点。

## Remarks

字段是 `Commit` 实体列的**一个子集**：`operationId` 与 `contentFingerprint` 被刻意
挡在外面（见本文件头）。`id` 改叫 `commitId`、`author` 改叫 `authorId`，与
CommitResult.commitId 和 [CommitOptions.authorId](/api/rx-plugin-working-tree/interfaces/CommitOptions.md#authorid) 对齐——同一个概念在
公开面上只该有一个名字。

## Properties

### authorId \{#authorid\}

```ts
readonly authorId: string | null;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L81)

提交者；未记录时为 `null`

---

### changeSetCount \{#changesetcount\}

```ts
readonly changeSetCount: number;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L87)

本次提交的变更单元数

---

### commitId \{#commitid\}

```ts
readonly commitId: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L66)

提交 id

---

### createdAt \{#createdat\}

```ts
readonly createdAt: Date;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L84)

数据库时间

---

### firstParentId \{#firstparentid\}

```ts
readonly firstParentId: string | null;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L72)

第一父；根节点为 `null`

---

### kind \{#kind\}

```ts
readonly kind: CommitKind;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L75)

提交种类；`baseline` / `branch_baseline` 是系统根节点，不是用户提交；`merge` 是导入的合并提交，`parentIds` 有两个及以上

---

### message \{#message\}

```ts
readonly message: string;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L78)

提交消息

---

### parentIds \{#parentids\}

```ts
readonly parentIds: readonly string[];
```

Defined in: [rx-plugin-working-tree/src/commit/commit-log.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-log.ts#L69)

全部父节点，顺序即写入顺序；根节点是空数组，merge 有多个
