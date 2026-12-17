# PushResult

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L96)

Push 操作结果

## Properties

### compacted \{#compacted\}

```ts
compacted: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L119)

被压缩/丢弃的变更数量
例如：INSERT → DELETE 的变更会被丢弃

---

### failed \{#failed\}

```ts
failed: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L113)

推送失败的变更数量

---

### failures \{#failures\}

```ts
failures: SyncFailure[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L134)

本次推送中所有失败的仓库（按仓库顺序），没有失败时为空数组

与 [PullResult.failures](/api/rx/interfaces/PullResult.md#failures) 同口径：多仓库聚合时不能只留第一个错误，
也不能把「一个仓库失败」折算成 `failed += 1` —— `failed` 的单位是**变更条数**，
混进仓库计数会直接破坏 `originalCount = pushed + failed + rejected + compacted`。

---

### originalCount \{#originalcount\}

```ts
originalCount: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L125)

压缩前的原始变更数量
关系：originalCount = pushed + failed + rejected + compacted

---

### pushed \{#pushed\}

```ts
pushed: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L100)

被远端接受（applied）的变更数量（压缩后）

---

### rejected \{#rejected\}

```ts
rejected: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L108)

被远端拒绝并已在本地落标记的变更数量（压缩后，与 `pushed` 同口径）

#### Remarks

被拒是终态：这些变更越过了水位线，不会再推；详情见 `SyncState.lastRejections`。
