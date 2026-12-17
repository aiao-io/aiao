# WriteEntranceRequest

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L75)

交给 [classifyWriteEntrance](/api/rx-plugin-working-tree/functions/classifyWriteEntrance.md) 的一次写

## Remarks

入口身份与列集**缺一不可**：只有入口表达不了矩阵行 4，只有列集表达不了行 6 与行 9 的相反结论。

## Properties

### capabilityEnabled \{#capabilityenabled\}

```ts
readonly capabilityEnabled: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L98)

这个数据库启用提交能力了吗

---

### columns \{#columns\}

```ts
readonly columns: WriteColumns;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L86)

这次写碰了哪些列

---

### entrance \{#entrance\}

```ts
readonly entrance:
  | "unknown"
  | "crud"
  | "domain_recompute"
  | "remote_entity_apply"
  | "cleanup_expired"
  | "projection_rewrite"
  | "metadata_only_prefetch"
  | "query_cache_maintenance"
  | "raw_write"
  | "bulk_write"
  | "notify_external_update";
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L77)

谁在写

---

### operation \{#operation\}

```ts
readonly operation: WriteOperation;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L83)

写的是哪一种操作

---

### targetClass \{#targetclass\}

```ts
readonly targetClass: "system" | "versioned" | "untracked";
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L80)

写的是哪一类表

---

### untrackedFields \{#untrackedfields\}

```ts
readonly untrackedFields: readonly string[];
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L95)

目标表上不构成业务净变化的列名

#### Remarks

由调用方从 `VersionedDomainView.untrackedFieldsOf()` 取来注入。判定自带一份就是在建
spec.md 明令禁止的第二份清单。
