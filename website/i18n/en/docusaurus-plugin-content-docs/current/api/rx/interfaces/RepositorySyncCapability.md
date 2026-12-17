# RepositorySyncCapability

Defined in: [rx/src/sync-contract/sync-type-utils.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L95)

某个同步类型的同步能力

## Properties

### offlineWrite \{#offlinewrite\}

```ts
readonly offlineWrite: boolean;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L116)

远端不可达时能否先落本地、恢复连接后重放

#### Remarks

与 [RepositorySyncCapability.push](#push) 正交：`querycache` 的远端契约是纯 REST
（`create` / `update` / `delete` / `findByIds` / `fetchMetadata`），没有 changelog
端点，但它有本地行缓存可写、有出站队列可重放。

---

### pull \{#pull\}

```ts
readonly pull: boolean;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L97)

能否从远端拉取

---

### push \{#push\}

```ts
readonly push: boolean;
```

Defined in: [rx/src/sync-contract/sync-type-utils.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-type-utils.ts#L106)

能否走 changelog 推送管道（`remoteAdapter.mergeChanges`）

#### Remarks

这个字段问的是**管道**，不是「能不能把本地改动送到远端」。离线写回推请看
[RepositorySyncCapability.offlineWrite](#offlinewrite)。
