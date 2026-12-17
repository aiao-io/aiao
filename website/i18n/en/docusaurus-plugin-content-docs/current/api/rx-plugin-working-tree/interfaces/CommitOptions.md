# CommitOptions

Defined in: [rx-plugin-working-tree/src/working-tree/commit-command.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-command.ts#L69)

一次 `commit()` 的入参（contracts/core-api.md §4）。

## Remarks

**`authorId` 与 `operationId` 都是必填。** 作者可选的话，一条历史里会同时存在
有作者与无作者的 commit，而后者在多设备场景里永远说不清是谁提交的；操作 id 可选的话，
幂等键只能由内容合成，于是「同样内容的两次提交」会被判成同一次（见
`commit/commit-idempotency.ts`）。

**没有 selection 入参**——这是 v1 硬裁决 1，不是签名未完成（FR-041）。

## Extends

- [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md)

## Properties

### authorId \{#authorid\}

```ts
readonly authorId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-command.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-command.ts#L71)

提交作者；落进不可变历史的 `Commit.author`

---

### expectedBranch \{#expectedbranch\}

```ts
readonly expectedBranch: ActiveBranchToken;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L80)

捕获时的 active 分支身份

#### Inherited from

[`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md).[`expectedBranch`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md#expectedbranch)

---

### expectedHeadRevision \{#expectedheadrevision\}

```ts
readonly expectedHeadRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L83)

捕获时的 HEAD 推进 revision

#### Inherited from

[`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md).[`expectedHeadRevision`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md#expectedheadrevision)

---

### expectedWorkingTreeRevision \{#expectedworkingtreerevision\}

```ts
readonly expectedWorkingTreeRevision: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-conflict.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-conflict.ts#L86)

捕获时的工作树 revision

#### Inherited from

[`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md).[`expectedWorkingTreeRevision`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md#expectedworkingtreerevision)

---

### limit? \{#limit\}

```ts
readonly limit?: WorkingTreeCommitLimit;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-command.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-command.ts#L83)

单个提交的上限（US-324）；给了就把整棵工作树按序拆成若干连续提交，不给即今天的一次提交

#### Remarks

只收上限，不收任何条目过滤：拆的是整棵工作树，最后一个提交之后工作树为空（epic-006「无选择性提交」）。
每一段是独立的事务；中途冲突或中断时已落库的段保留，剩余条目仍在工作树里，重读状态后再提交即接着拆。

---

### operationId \{#operationid\}

```ts
readonly operationId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/commit-command.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/commit-command.ts#L74)

调用方的操作 id；同一次逻辑提交的重试必须带同一个值
