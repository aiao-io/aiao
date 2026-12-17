# HistoryItem

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:281](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L281)

历史记录项
表示一个可撤销/重做的操作单元

## Properties

### changeId \{#changeid\}

```ts
changeId: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:282](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L282)

---

### changes \{#changes\}

```ts
changes: AiaoRxChange[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:321](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L321)

该历史项包含的所有变更

---

### count \{#count\}

```ts
count: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:326](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L326)

变更数量

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:331](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L331)

最新变更的时间戳

---

### description \{#description\}

```ts
description: string;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:311](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L311)

描述信息（用于 UI 展示）

#### Example

```ts
- 单条变更：「创建 User」「更新 Todo」「删除 Post」
- 多条变更：「事务: 创建2条, 更新3条」
```

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:297](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L297)

实体名称

---

### fingerprint \{#fingerprint\}

```ts
fingerprint: string;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:287](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L287)

唯一指纹，用于标识该历史项

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:292](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L292)

命名空间

---

### redoInvalidated \{#redoinvalidated\}

```ts
redoInvalidated: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:343](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L343)

Redo 是否失效
true 表示该历史项的 redo 操作已被废弃（任意一个 change 被废弃即为 true）

---

### reverted \{#reverted\}

```ts
reverted: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L337)

是否已撤销
true 表示该历史项已被撤销（任意一个 change 被撤销即为 true）

---

### transactionId \{#transactionid\}

```ts
transactionId: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:316](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L316)

事务ID

---

### type \{#type\}

```ts
type: 'INSERT' | 'UPDATE' | 'DELETE' | 'TRANSACTION';
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:302](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L302)

操作类型
