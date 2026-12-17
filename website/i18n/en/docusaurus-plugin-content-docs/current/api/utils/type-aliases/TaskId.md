# TaskId

```ts
type TaskId = string | number;
```

Defined in: [utils/src/async/AsyncQueueExecutor.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/async/AsyncQueueExecutor.ts#L2)

任务去重标识。相同 id 的任务在前一次未结算前会复用同一个 Promise。
