# findCurrentSyncRecord()

```ts
function findCurrentSyncRecord(rx, namespace, entity, tableSet?): Promise<AiaoRxSync | undefined>;
```

Defined in: [rx/src/sync-contract/sync-record-utils.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/sync-record-utils.ts#L50)

**`Internal`**

读取某个 repository 在**当前分支**上的同步记录（只读，不创建）

## Parameters

| Parameter   | Type                                                      | Default value         | Description                                                                   |
| ----------- | --------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `rx`        | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                     | `undefined`           | AiaoRx 实例                                                                   |
| `namespace` | `string`                                                  | `undefined`           | 命名空间                                                                      |
| `entity`    | `string`                                                  | `undefined`           | 实体名                                                                        |
| `tableSet?` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md) | `rx.worktreeTableSet` | 按哪一套表持有的分支找记录，缺省是本实例挂的那套；QueryCache 出站队列传主表集 |

## Returns

`Promise`&lt;[`AiaoRxSync`](/api/rx/classes/AiaoRxSync.md) \| `undefined`&gt;

同步记录；从未同步过（记录尚未懒创建）时返回 `undefined`

## Remarks

资格判定（pullIneligibility / pushIneligibility）需要 `enabled`，
但它必须发生在**碰远端之前**，而 [getOrCreateSyncRecord](/api/rx/functions/getOrCreateSyncRecord.md) 的调用点在拉/推流程内部、
已经晚了。这里刻意只读不创建：判定阶段就写一条系统记录，会让「问一句能不能同步」
变成一次写事务。
