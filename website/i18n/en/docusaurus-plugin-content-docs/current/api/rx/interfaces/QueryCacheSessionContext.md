---
sidebar_label: 'QueryCacheSessionContext⟨T⟩'
---

# QueryCacheSessionContext`<T>`

Defined in: [rx/src/repository/query-cache-engine.interface.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L91)

建会话需要的一切，全部由核心备好后注入。

## Type Parameters

| Type Parameter                                                                                 | Description |
| ---------------------------------------------------------------------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

## Properties

### entityName \{#entityname\}

```ts
entityName: string;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L95)

元数据里的实体名（打包压缩后 `EntityType.name` 不可靠）

---

### EntityType \{#entitytype\}

```ts
EntityType: T;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L93)

实体类

---

### localCacheFirst \{#localcachefirst\}

```ts
localCacheFirst: boolean;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L97)

`sync.local.localCacheFirst`，由调用点在联合类型已收窄处取出

---

### pendingWriteIds \{#pendingwriteids\}

```ts
pendingWriteIds: QueryCachePendingWriteIds;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L114)

查询出站队列此刻占着哪些 id。

#### Remarks

生产实现是 `@aiao/rx-plugin-sync` 的 `pendingQueryCacheWriteIds`，它经 `localAdapter$`
读本地适配器上的 `rx_change` / `rx_sync` 系统表（自 US-025 阶段 C 起不再经
`versionManager`，阶段 D 起随出站队列一起出核心）。**由核心注入**而不是让插件自己去问，
是 B5 的全部内容：读路径插件对写回出站的实现保持零依赖 —— 两个插件谁都不认识谁，
只在 `Repository` 这一行相遇。

---

### reachability \{#reachability\}

```ts
reachability: ReachabilityMonitor;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L101)

远端可达性监视器

---

### syncStaleTime \{#syncstaletime\}

```ts
syncStaleTime: number | undefined;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L99)

`sync.local.syncStaleTime`；`undefined` 表示用实现侧的缺省窗口

---

### syncState \{#syncstate\}

```ts
syncState: SyncStateHub;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L103)

同步状态面板
