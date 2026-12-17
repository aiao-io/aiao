# PushRepositoryResult

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:567](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L567)

推送仓库结果

## Properties

### compacted \{#compacted\}

```ts
compacted: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:610](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L610)

被压缩/丢弃的变更数量

---

### error? \{#error\}

```ts
error?: Error;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:581](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L581)

仓库同步失败时的错误信息

---

### failed \{#failed\}

```ts
failed: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:605](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L605)

推送失败的变更数量

---

### failures \{#failures\}

```ts
failures: SyncFailure[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:631](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L631)

本次调用中所有同步失败的仓库（含目标仓自身），按执行顺序排列

#### Remarks

必填而非可选：可选字段会让调用方写 `result.failures ?? []` 兜底，
而「字段缺失」和「没有失败」是两件事。按策略跳过（`skipped`）不算失败，
不进本清单。

---

### originalCount \{#originalcount\}

```ts
originalCount: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:616](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L616)

原始未推送变更数量（压缩前）
关系：originalCount = pushed + failed + rejected + compacted

---

### pushed \{#pushed\}

```ts
pushed: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:591](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L591)

被远端接受（applied）的变更数量（压缩后）

---

### rejected \{#rejected\}

```ts
rejected: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:600](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L600)

被远端拒绝并已在本地落标记的变更数量（压缩后，与 `pushed` 同口径）

#### Remarks

只在回执与水位线一起落库成功时计入；未落库（某批失败、本地提交失败、被依赖阻断）时为 0，
那些条目算进 `failed`，下一轮会原样重推。

---

### relatedResults? \{#relatedresults\}

```ts
relatedResults?: PushRepositoryResult[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:621](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L621)

关联仓库的结果（includeRelated=true 时）

---

### repository \{#repository\}

```ts
repository: RepositoryIdentifier;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:571](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L571)

仓库标识符

---

### skipped? \{#skipped\}

```ts
skipped?: string;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:586](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L586)

仓库被跳过的原因

---

### success? \{#success\}

```ts
success?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:576](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L576)

仓库同步是否成功
