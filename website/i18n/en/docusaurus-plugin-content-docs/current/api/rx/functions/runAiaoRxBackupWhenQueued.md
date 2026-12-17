# runAiaoRxBackupWhenQueued()

```ts
function runAiaoRxBackupWhenQueued<T>(queue, task, options): Promise<T>;
```

Defined in: [rx/src/backup/backup-queue.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-queue.ts#L28)

在 adapter 的串行队列里执行备份任务，排队本身有时限、可取消。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                         | Description                |
| --------- | ---------------------------------------------------------------------------- | -------------------------- |
| `queue`   | [`AsyncQueueExecutor`](/api/utils/classes/AsyncQueueExecutor.md)             | adapter 的串行队列         |
| `task`    | () => `Promise`&lt;`T`&gt;                                                   | 轮到时执行的任务           |
| `options` | [`AiaoRxBackupQueueOptions`](/api/rx/interfaces/AiaoRxBackupQueueOptions.md) | 取消信号、排队时限与操作名 |

## Returns

`Promise`&lt;`T`&gt;

任务结果

## Remarks

只有「还在排队」这一段受超时与取消控制：任务一旦开始执行就交给它自己的取消逻辑（归档写入器
会在每次写之前检查信号），否则超时回调会在快照写到一半时把调用方放走，而任务仍占着数据库。
超时或取消后任务轮到时直接跳过，不会在没人等待的情况下再做一次快照。

## Throws

AiaoRxBackupError `aborted` 排队中被取消或被 `clearQueue()` 清出队列；`lock_timeout` 排队超时
