# RepositorySyncStatus

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L34)

仓库同步状态

## Properties

### branchId \{#branchid\}

```ts
branchId: string;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L43)

分支 ID

---

### enabled \{#enabled\}

```ts
enabled: boolean;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L53)

是否启用同步

---

### lastPulledAt \{#lastpulledat\}

```ts
lastPulledAt: Date | null;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L68)

最后一次拉取时间戳

---

### lastPullRemoteChangeId \{#lastpullremotechangeid\}

```ts
lastPullRemoteChangeId: number | null;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L73)

最后一次拉取到的远端 changeId

---

### lastPushedAt \{#lastpushedat\}

```ts
lastPushedAt: Date | null;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L63)

最后一次推送时间戳

---

### lastPushedChangeId \{#lastpushedchangeid\}

```ts
lastPushedChangeId: number | null;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L58)

最后一次推送的 changeId

---

### pullableCount \{#pullablecount\}

```ts
pullableCount: number;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L83)

可供拉取的变更数量

---

### pushableCount \{#pushablecount\}

```ts
pushableCount: number;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L78)

待推送的记录数：一个事务一条，不在事务里的变更各一条（与操作历史同口径）

---

### repository \{#repository\}

```ts
repository: RepositoryIdentifier;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L38)

仓库标识

---

### syncType \{#synctype\}

```ts
syncType: SyncTypeValue;
```

Defined in: [rx-plugin-sync/src/get-repository-sync-status.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/get-repository-sync-status.ts#L48)

同步类型
