# WorkingTreeRecordConflict

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L74)

一条基线已变的记录

## Properties

### current \{#current\}

```ts
readonly current: Readonly<Record<string, unknown>> | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L94)

这条记录此刻的落库值；已不存在时为 `null`

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L79)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: AiaoRxEntityId;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L82)

实体主键

---

### fields \{#fields\}

```ts
readonly fields: readonly WorkingTreeRecordFieldConflict[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L91)

冲突字段；`missing` 时为空

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L76)

实体命名空间

---

### operation \{#operation\}

```ts
readonly operation: WorkingTreeWriteOperation;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L85)

这条写的操作种类

---

### reason \{#reason\}

```ts
readonly reason: WorkingTreeRecordConflictReason;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L88)

不符的原因
