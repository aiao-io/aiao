# MERGE_BRANCH_FAILED

```ts
const MERGE_BRANCH_FAILED: 'MERGE_BRANCH_FAILED';
```

Defined in: [rx/src/rx-events.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L94)

分支合并失败事件类型

## Remarks

**失败不等于回滚。** `merge_branch` 的 `normal` 策略逐条调用 `adapter.mergeChanges`，
每次调用各自是一个事务，但整个循环没有边界：第 k 条失败时前 k-1 条已落库，
且触发器已在目标分支生成对应的 `AiaoRxChange`。收到本事件只能推断「合并没走完」，
不能推断「数据回到了合并前」。
