# WorkingTreeEntryRow

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L75)

折叠之后落盘的那一行（`rx_working_tree_entry` 的可变部分）

## Remarks

不含 `id` / `branch` / `createdAt` / `updatedAt`：那四个字段由存储层与唯一约束决定，
折叠规则对它们没有意见。把它们放进来只会逼着纯函数去编造主键与时间戳。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L80)

实体名

---

### entityId \{#entityid\}

```ts
readonly entityId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L83)

实体主键

---

### fingerprint \{#fingerprint\}

```ts
readonly fingerprint: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L95)

最新一次写入后的指纹

---

### inversePatch \{#inversepatch\}

```ts
readonly inversePatch: WorkingTreePatch;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L92)

**首次捕获**的逆向 patch

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L77)

实体所属命名空间

---

### operation \{#operation\}

```ts
readonly operation: WorkingTreeEntryOperation;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L86)

折叠后相对 HEAD 的净操作

---

### origin \{#origin\}

```ts
readonly origin: WriteEntryOrigin;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L98)

最新一次写入的来源

---

### patch \{#patch\}

```ts
readonly patch: WorkingTreePatch;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L89)

最新合成的正向 patch

---

### sourceChangeId \{#sourcechangeid\}

```ts
readonly sourceChangeId: number | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L107)

最新一次写入的来源 change；仅诊断

---

### transactionId \{#transactionid\}

```ts
readonly transactionId: string | null;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L104)

最新一次写入所属的事务

---

### unitId \{#unitid\}

```ts
readonly unitId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry.ts#L101)

最新一次写入所属的原子单元
