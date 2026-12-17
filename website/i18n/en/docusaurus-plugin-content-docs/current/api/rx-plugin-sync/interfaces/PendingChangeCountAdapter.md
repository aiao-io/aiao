# PendingChangeCountAdapter

Defined in: [rx-plugin-sync/src/scoped-sync.ts:248](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L248)

一次数清多个仓库待拉数的远端适配器（US-236），可选能力

## Remarks

实现了它，同步状态统计一轮只问一次远端，单仓的 `checkRepositoryUpdates` 也经它数未分区日志；没实现时逐个探针用
`getChangeCount` 与 [ScopedSyncAdapter.getBucketChangeCount](/api/rx-plugin-sync/interfaces/ScopedSyncAdapter.md#getbucketchangecount) 数，有并发上限。口径相同：游标之后、给定分支上、
不是本库推上去的变更；分区此刻已不属于调用者时数出 0。

只有它与 `getBucketChangeCount` 能按远端实际存在的 id 排除本库推上去的变更。没实现时未分区日志只能拿总数减去
本库推上去的 id 个数：远端日志删掉了其中几条（运维裁剪、重新登记时的清理）就会少数、把别人的变更抵掉。
日志会被裁剪的远端应当实现它。

## Methods

### countPendingChanges() \{#countpendingchanges\}

```ts
countPendingChanges(probes, branchIds): Promise<number[]>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L256)

数清一批探针

#### Parameters

| Parameter   | Type                                                                                    | Description                                    |
| ----------- | --------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `probes`    | readonly [`PendingChangeProbe`](/api/rx-plugin-sync/interfaces/PendingChangeProbe.md)[] | 探针                                           |
| `branchIds` | readonly `string`[]                                                                     | 只数这些分支（当前分支及其祖先），与拉取同口径 |

#### Returns

`Promise`&lt;`number`[]&gt;

与 `probes` 同序的条数
