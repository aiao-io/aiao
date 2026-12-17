---
sidebar_label: 'FindOptions⟨T, U, W⟩'
---

# FindOptions`<T, U, W>`

Defined in: [rx/src/repository/query-options.interface.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L47)

Find 查询选项

## Type Parameters

| Type Parameter                                                                                 | Default type                                                                      |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                |
| <a id="type-parameter-u"></a> `U`                                                              | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`InstanceType`&lt;`T`&gt;&gt; |
| <a id="type-parameter-w"></a> `W` _extends_ `string`                                           | `string`                                                                          |

## Properties

### groupBy? \{#groupby\}

```ts
groupBy?: string[];
```

Defined in: [rx/src/repository/query-options.interface.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L58)

分组字段列表（对应 SQL GROUP BY）
数组元素为列名字符串，由适配器负责标识符转义

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx/src/repository/query-options.interface.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L69)

获取数据量

#### Default

```ts
100;
```

---

### localCacheFirst? \{#localcachefirst\}

```ts
localCacheFirst?: boolean;
```

Defined in: [rx/src/repository/query-options.interface.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L85)

本地缓存优先（stale-while-revalidate）

#### Remarks

仅对 `sync.type === SyncType.QueryCache` 的实体有效，其余同步策略忽略本字段。
优先级：**调用 &gt; 配置（`sync.local.localCacheFirst`）&gt; `false`**。
该值参与查询任务的缓存键，同一 `where` 的两种模式互不复用。

---

### offlineFallback? \{#offlinefallback\}

```ts
offlineFallback?: boolean;
```

Defined in: [rx/src/repository/query-options.interface.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L97)

离线降级

#### Remarks

仅对 `sync.type === SyncType.QueryCache` 的实体有效，其余同步策略忽略本字段。
打开后**只有网络故障**（连不上远端）会降级成本地缓存，判据见 `isNetworkError`；
远端给出的非 2xx 是「远端的回答」，照常上抛。本地也没有缓存时抛
[NetworkOfflineError](/api/rx/classes/NetworkOfflineError.md)，而不是静默返回空集。
该值参与查询任务的缓存键，同一 `where` 的两种模式互不复用。

---

### offset? \{#offset\}

```ts
offset?: number;
```

Defined in: [rx/src/repository/query-options.interface.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L75)

分页偏离量

#### Default

```ts
0;
```

---

### onSyncStats? \{#onsyncstats\}

```ts
onSyncStats?: (stats) => void;
```

Defined in: [rx/src/repository/query-options.interface.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L110)

QueryCache 增量同步完成后的统计回调

#### Parameters

| Parameter | Type                                           |
| --------- | ---------------------------------------------- |
| `stats`   | [`SyncStats`](/api/rx/interfaces/SyncStats.md) |

#### Returns

`void`

#### Remarks

仅对 `sync.type === SyncType.QueryCache` 的实体有效。
同步范围是整个 `where`，与 `limit` 无关，用 `remoteCount` / `pulledCount`
观测拉取放大。

函数没有可靠的值身份，因此**不进**查询任务的缓存键：同一 `where` 的并发查询
会复用同一个任务，此时只有先到的那次调用的回调会被触发。

---

### orderBy? \{#orderby\}

```ts
orderBy?: OrderBy<W>[];
```

Defined in: [rx/src/repository/query-options.interface.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L53)

---

### projection? \{#projection\}

```ts
projection?: string[];
```

Defined in: [rx/src/repository/query-options.interface.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L63)

投影字段列表（对应 SQL 列选择）
指定需要返回的列名，缺省返回所有列（SELECT *）

---

### where \{#where\}

```ts
where: U;
```

Defined in: [rx/src/repository/query-options.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L52)
