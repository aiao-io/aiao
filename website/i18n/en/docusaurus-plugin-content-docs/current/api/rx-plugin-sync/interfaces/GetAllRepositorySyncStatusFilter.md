# GetAllRepositorySyncStatusFilter

Defined in: [rx-plugin-sync/src/get-all-repository-sync-status.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-all-repository-sync-status.ts#L14)

getAllRepositorySyncStatus 的过滤选项

## Properties

### enabled? \{#enabled\}

```ts
enabled?: boolean;
```

Defined in: [rx-plugin-sync/src/get-all-repository-sync-status.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-all-repository-sync-status.ts#L27)

按启用状态过滤
如果为 true，则仅返回启用的仓库
如果为 false，则仅返回禁用的仓库
如果为 undefined，则返回全部

---

### hasPendingChanges? \{#haspendingchanges\}

```ts
hasPendingChanges?: boolean;
```

Defined in: [rx-plugin-sync/src/get-all-repository-sync-status.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-all-repository-sync-status.ts#L35)

按待处理变更过滤
如果为 true，则仅返回 pushableCount \> 0 或 pullableCount \> 0 的仓库
如果为 false，则仅返回没有待处理变更的仓库
如果为 undefined，则返回全部

---

### syncType? \{#synctype\}

```ts
syncType?: SyncTypeValue[];
```

Defined in: [rx-plugin-sync/src/get-all-repository-sync-status.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-all-repository-sync-status.ts#L19)

按同步类型过滤
如果提供，则仅返回这些同步类型的仓库
