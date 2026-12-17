# CheckRepositoryUpdatesResult

Defined in: [rx-plugin-sync/src/check-repository-updates.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/check-repository-updates.ts#L38)

仓库更新检查结果。

## Properties

### hasUpdates \{#hasupdates\}

```ts
hasUpdates: boolean;
```

Defined in: [rx-plugin-sync/src/check-repository-updates.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/check-repository-updates.ts#L62)

是否有更新

---

### localLastPullRemoteChangeId \{#locallastpullremotechangeid\}

```ts
localLastPullRemoteChangeId: number | null;
```

Defined in: [rx-plugin-sync/src/check-repository-updates.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/check-repository-updates.ts#L52)

本地最后拉取的远程 changeId

---

### pendingCount \{#pendingcount\}

```ts
pendingCount: number;
```

Defined in: [rx-plugin-sync/src/check-repository-updates.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/check-repository-updates.ts#L57)

待拉取的变更数量

---

### remoteLatestChangeId \{#remotelatestchangeid\}

```ts
remoteLatestChangeId: number;
```

Defined in: [rx-plugin-sync/src/check-repository-updates.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/check-repository-updates.ts#L47)

远程最新的 changeId

---

### repository \{#repository\}

```ts
repository: RepositoryIdentifier;
```

Defined in: [rx-plugin-sync/src/check-repository-updates.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/check-repository-updates.ts#L42)

Repository 标识
