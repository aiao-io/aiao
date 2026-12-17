# PullResult

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L53)

Pull 操作结果

## Extends

- [`SyncProgress`](/api/rx/interfaces/SyncProgress.md)

## Properties

### applied \{#applied\}

```ts
applied: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L68)

成功应用到本地的变更数量（压缩后）

---

### compacted \{#compacted\}

```ts
compacted: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L63)

被压缩/丢弃的变更数量
例如：INSERT → DELETE 的变更会被丢弃

---

### conflictsDeferred \{#conflictsdeferred\}

```ts
conflictsDeferred: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L83)

延后处理的冲突数量

---

### conflictsResolved \{#conflictsresolved\}

```ts
conflictsResolved: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L78)

自动解决的冲突数量

---

### failures \{#failures\}

```ts
failures: SyncFailure[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L90)

本次拉取中所有失败的仓库（按仓库顺序），没有失败时为空数组

多仓库聚合时不能只留第一个错误，否则后面几个仓库的失败无处可查。

---

### hasMore \{#hasmore\}

```ts
hasMore: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L73)

是否还有更多数据需要拉取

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

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L57)

从远程拉取的变更数量（压缩前）
