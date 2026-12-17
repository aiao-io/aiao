# WorkingTreeDiffEntry

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L74)

一条未提交单元在 diff 里的样子。

## Remarks

九个字段与 `CommitChangeSet` 的九列逐一对齐——提交时这批单元原样变成变更集，
两边的字段集对不上就意味着「我看到的」与「我提交的」不是同一批数据。

**不带 `sourceChangeId`。** 它只诊断，且指向的 `rx_change` 行会被删分支级联、
压缩合并与失效清理带走；摊进 diff 等于邀请调用方拿它当重放数据来源。
也不带 `id` 与 `fingerprint`：前者是分页游标的内部载体（见 [WorkingTreeDiff.nextCursor](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiff.md#nextcursor)），
后者是折叠判定用的，两者都不是「这次改了什么」的一部分。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L85)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L88)

实体主键

---

### inversePatch \{#inversepatch\}

```ts
readonly inversePatch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L97)

逆向补丁

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L82)

实体命名空间

---

### operation \{#operation\}

```ts
readonly operation: WorkingTreeEntryOperation;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L91)

操作类型

---

### origin \{#origin\}

```ts
readonly origin: WriteEntryOrigin;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L100)

变更来源；`remote_sync` **不豁免**（硬裁决 6）

---

### patch \{#patch\}

```ts
readonly patch: Record<string, unknown> | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L94)

正向补丁

---

### transactionId \{#transactionid\}

```ts
readonly transactionId: string | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L79)

所属事务 id；单次 `save()` 为 `null`

---

### unitId \{#unitid\}

```ts
readonly unitId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/diff.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/diff.ts#L76)

变更单元 id；完整事务的全部实体共享同一个
