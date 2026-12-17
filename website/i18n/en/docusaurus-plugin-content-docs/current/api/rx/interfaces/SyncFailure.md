# SyncFailure

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L38)

单个仓库的同步失败记录

## Properties

### error \{#error\}

```ts
error: Error;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L47)

失败的根因（嵌套的 `AiaoRxPartialSyncError` 已解包）

---

### repository? \{#repository\}

```ts
repository?: RepositoryIdentifier;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L42)

失败的仓库标识（仓库级聚合场景下始终存在）
