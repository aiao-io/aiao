# PullRepositoryResult

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:497](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L497)

拉取仓库结果

## Extends

- [`SyncProgress`](/api/rx/interfaces/SyncProgress.md)

## Properties

### applied \{#applied\}

```ts
applied: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:531](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L531)

成功应用到本地的变更数量（压缩后）

---

### compacted \{#compacted\}

```ts
compacted: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:526](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L526)

被压缩/丢弃的变更数量

---

### conflictsDeferred \{#conflictsdeferred\}

```ts
conflictsDeferred: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:546](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L546)

延后手动处理的冲突数量

---

### conflictsResolved \{#conflictsresolved\}

```ts
conflictsResolved: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:541](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L541)

自动解决的冲突数量

---

### error? \{#error\}

```ts
error?: Error;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:511](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L511)

仓库同步失败时的错误信息

---

### failures \{#failures\}

```ts
failures: SyncFailure[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:561](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L561)

本次调用中所有同步失败的仓库（含目标仓自身），按执行顺序排列

#### Remarks

必填而非可选：可选字段会让调用方写 `result.failures ?? []` 兜底，
而「字段缺失」和「没有失败」是两件事。按策略跳过（`skipped`）不算失败，
不进本清单。

---

### hasMore \{#hasmore\}

```ts
hasMore: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:536](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L536)

是否还有更多变更需要拉取

---

### historyInvalidated \{#historyinvalidated\}

```ts
historyInvalidated: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L32)

是否有远端变更改写了本地实体数据

为 true 表示 undo/redo 的历史边界已经失效，必须清空撤销历史。

#### Inherited from

[`SyncProgress`](/api/rx/interfaces/SyncProgress.md).[`historyInvalidated`](/api/rx/interfaces/SyncProgress.md#historyinvalidated)

---

### persistedProgress \{#persistedprogress\}

```ts
persistedProgress: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L25)

是否已有写入落库（水位线推进 / `remoteId` 回填 / 变更应用，任意一项）

为 true 表示本次同步的部分成果**不会**被回滚，重试要从当前水位线继续。

#### Inherited from

[`SyncProgress`](/api/rx/interfaces/SyncProgress.md).[`persistedProgress`](/api/rx/interfaces/SyncProgress.md#persistedprogress)

---

### pulled \{#pulled\}

```ts
pulled: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:521](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L521)

从远程拉取的变更数量（压缩前）

---

### relatedResults? \{#relatedresults\}

```ts
relatedResults?: PullRepositoryResult[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:551](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L551)

关联仓库的结果（includeRelated=true 时）

---

### repository \{#repository\}

```ts
repository: RepositoryIdentifier;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:501](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L501)

仓库标识符

---

### skipped? \{#skipped\}

```ts
skipped?: string;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:516](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L516)

仓库被跳过的原因

---

### success? \{#success\}

```ts
success?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:506](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L506)

仓库同步是否成功
