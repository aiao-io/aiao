# ScopedSyncAdapter

Defined in: [rx-plugin-sync/src/scoped-sync.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L52)

按授权分区只读同步（US-033）需要远端适配器提供的协议

## Remarks

适配器六个必需的方法都实现时，同步插件对登记为分区的实体改走「分区快照 + 快照点之后的增量」，
其余实体照旧走通用日志拉取。[ScopedSyncAdapter.getEntitySyncInfos](#getentitysyncinfos) 是可选的批量问法（US-236）。

## Methods

### getBucketChangeCount() \{#getbucketchangecount\}

```ts
getBucketChangeCount(
   namespace,
   entity,
   bucket,
   afterId,
   branchIds,
   ids?
): Promise<number>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L108)

分区在游标之后的日志条数（US-233）

#### Parameters

| Parameter   | Type                | Description                                                 |
| ----------- | ------------------- | ----------------------------------------------------------- |
| `namespace` | `string`            | 实体命名空间                                                |
| `entity`    | `string`            | 实体名                                                      |
| `bucket`    | `string`            | 调用者可读的分区                                            |
| `afterId`   | `number`            | 游标：只数 id 大于它的日志                                  |
| `branchIds` | readonly `string`[] | 只算这些分支，与拉取同口径                                  |
| `ids?`      | readonly `number`[] | 给了就只数这些 id 里落在这个分区的；调用方每批不超过 100 个 |

#### Returns

`Promise`&lt;`number`&gt;

条数；不求值实体同步规则，与 [ScopedSyncAdapter.getBucketSnapshotPoint](#getbucketsnapshotpoint) 同口径

#### Throws

分区此刻已不属于调用者时，同 [ScopedSyncAdapter.getBucketSnapshotPoint](#getbucketsnapshotpoint)

#### Remarks

待拉数靠它：日志 id 是全库共用的序列，拿快照点减游标会把别的实体、别的区的变更都算进来。
不按客户端标识排除自己推的：那个标识每次启动都换，刷新之后认不出上一次会话推的。调用方拿本地记下的
远端 id（推送回执写的 `AiaoRxChange.remoteId`）按 `ids` 再问一次落在这个区的有几条，两次相减。

---

### getBucketSnapshotPoint() \{#getbucketsnapshotpoint\}

```ts
getBucketSnapshotPoint(
   namespace,
   entity,
   bucket,
   branchIds?
): Promise<number>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L85)

分区在给定分支上的日志水位（最大日志 id）

#### Parameters

| Parameter    | Type                | Description                                  |
| ------------ | ------------------- | -------------------------------------------- |
| `namespace`  | `string`            | 实体命名空间                                 |
| `entity`     | `string`            | 实体名                                       |
| `bucket`     | `string`            | 调用者可读的分区                             |
| `branchIds?` | readonly `string`[] | 只算这些分支，与拉取同口径；不传时算全部分支 |

#### Returns

`Promise`&lt;`number`&gt;

#### Throws

分区此刻已不属于调用者时（参考 SQL 报 `42501`）；状态查询据重读 [ScopedSyncAdapter.getCallerBuckets](#getcallerbuckets) 判定撤销

---

### getCallerBuckets() \{#getcallerbuckets\}

```ts
getCallerBuckets(): Promise<string[]>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L54)

当前调用者可读的分区

#### Returns

`Promise`&lt;`string`[]&gt;

---

### getEntitySyncInfo() \{#getentitysyncinfo\}

```ts
getEntitySyncInfo(namespace, entity): Promise<ScopedEntitySyncInfo>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L63)

实体在远端的登记信息

#### Parameters

| Parameter   | Type     | Description  |
| ----------- | -------- | ------------ |
| `namespace` | `string` | 实体命名空间 |
| `entity`    | `string` | 实体名       |

#### Returns

`Promise`&lt;[`ScopedEntitySyncInfo`](/api/rx-plugin-sync/interfaces/ScopedEntitySyncInfo.md)&gt;

`bucketed` 为 `true` 的实体走按区同步

---

### getEntitySyncInfos()? \{#getentitysyncinfos\}

```ts
getEntitySyncInfos ? entities : Promise<ScopedEntitySyncInfo[]>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L74)

一次问齐多个实体的登记信息（US-236），可选

#### Parameters

| Parameter  | Type                                                                            | Description |
| ---------- | ------------------------------------------------------------------------------- | ----------- |
| `entities` | readonly [`RepositoryIdentifier`](/api/rx/interfaces/RepositoryIdentifier.md)[] | 要问的实体  |

#### Returns

`Promise`&lt;[`ScopedEntitySyncInfo`](/api/rx-plugin-sync/interfaces/ScopedEntitySyncInfo.md)[]&gt;

与 `entities` 同序，每一项同 [ScopedSyncAdapter.getEntitySyncInfo](#getentitysyncinfo)

#### Remarks

实现了它，同步状态统计与 `pull()` 每一轮只问一次远端；没实现时逐个并发问 `getEntitySyncInfo`，见 entitySyncInfosOf。

---

### pullBucketChanges() \{#pullbucketchanges\}

```ts
pullBucketChanges(
   sinceId,
   limit,
   namespace,
   entity,
   bucket,
   filter?,
   branchId?
): Promise<RemoteChange[]>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L147)

拉分区在游标之后的增量日志

#### Parameters

| Parameter   | Type                                             | Description                              |
| ----------- | ------------------------------------------------ | ---------------------------------------- |
| `sinceId`   | `number`                                         | 游标：只返回 id 大于它的日志             |
| `limit`     | `number`                                         | 最多返回条数                             |
| `namespace` | `string`                                         | 实体命名空间                             |
| `entity`    | `string`                                         | 实体名                                   |
| `bucket`    | `string`                                         | 调用者可读的分区                         |
| `filter?`   | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md) | 实体同步规则；不再匹配的行以 DELETE 返回 |
| `branchId?` | `string`                                         | 只拉这个分支                             |

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

---

### pullBucketSnapshot() \{#pullbucketsnapshot\}

```ts
pullBucketSnapshot(
   namespace,
   entity,
   bucket,
   filter,
   afterId,
   limit
): Promise<Record<string, unknown>[]>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L127)

读一页分区快照，按 id 升序

#### Parameters

| Parameter   | Type                                                            | Description                                              |
| ----------- | --------------------------------------------------------------- | -------------------------------------------------------- |
| `namespace` | `string`                                                        | 实体命名空间                                             |
| `entity`    | `string`                                                        | 实体名                                                   |
| `bucket`    | `string`                                                        | 调用者可读的分区                                         |
| `filter`    | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md) \| `undefined` | 实体同步规则                                             |
| `afterId`   | `string` \| `null`                                              | 上一页最后一行的 id（`String(row.id)`）；第一页为 `null` |
| `limit`     | `number`                                                        | 每页行数                                                 |

#### Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;[]&gt;
