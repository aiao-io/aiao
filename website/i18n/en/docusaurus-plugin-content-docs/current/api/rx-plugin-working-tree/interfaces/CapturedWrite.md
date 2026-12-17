# CapturedWrite

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L33)

一次被捕获的写

## Remarks

与持久化行同形而不共用一个类型：捕获是**这一次**写的事实，行是**折叠之后**的状态。
两次写同一个实体产生两个 `CapturedWrite`，却只有一行。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L38)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L41)

实体主键

---

### fingerprint \{#fingerprint\}

```ts
readonly fingerprint: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L53)

写入后的实体指纹

---

### inversePatch \{#inversepatch\}

```ts
readonly inversePatch: WorkingTreePatch;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L50)

逆向 patch；`insert` 为 `null`

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L35)

实体所属命名空间

---

### operation \{#operation\}

```ts
readonly operation: WorkingTreeEntryOperation;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L44)

这一次写是什么操作

---

### origin \{#origin\}

```ts
readonly origin: WriteEntryOrigin;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L56)

这一次写的来源

---

### patch \{#patch\}

```ts
readonly patch: WorkingTreePatch;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L47)

正向 patch；`delete` 为 `null`

---

### sourceChangeId \{#sourcechangeid\}

```ts
readonly sourceChangeId: number | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L65)

触发这次捕获的 `AiaoRxChange`；**仅诊断**，不得作为重放数据来源

---

### transactionId \{#transactionid\}

```ts
readonly transactionId: string | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L62)

所属事务；无显式事务时为 `null`

---

### unitId \{#unitid\}

```ts
readonly unitId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L59)

所属原子单元；完整事务的全部实体共享同一个
