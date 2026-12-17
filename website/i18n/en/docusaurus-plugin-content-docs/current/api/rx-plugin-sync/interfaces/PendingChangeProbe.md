# PendingChangeProbe

Defined in: [rx-plugin-sync/src/scoped-sync.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L219)

待拉数探针：一个仓库（分区实体细到一个区）在游标之后、不是本库推上去的日志条数（US-236）

## Properties

### afterId \{#afterid\}

```ts
readonly afterId: number;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:230](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L230)

游标：只数 id 大于它的日志

---

### bucket \{#bucket\}

```ts
readonly bucket: string | null;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L227)

分区；未分区的日志为 `null`

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L224)

实体名

---

### excludeIds \{#excludeids\}

```ts
readonly excludeIds: readonly number[];
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L233)

本库推上去的远端 id（推送回执写下的 `AiaoRxChange.remoteId`）：落在范围里的不算

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L221)

实体命名空间
