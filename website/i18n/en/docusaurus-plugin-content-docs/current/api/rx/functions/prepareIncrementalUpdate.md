# prepareIncrementalUpdate()

```ts
function prepareIncrementalUpdate<T, RT>(task, data): IncrementalUpdateContext<T>;
```

Defined in: [rx/src/query/merge-update.utils.ts:289](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/merge-update.utils.ts#L289)

为一批 UPDATE 事件准备增量合并上下文。

这是**插件实现增量合并的入口原语**：插件（如树查询）拿到 task 与本批事件后，
先调它得到 `{ cache, classification }`，再按自己的 task 类型决定怎么改 `task.result`。

它封住三处纯内部装配——完整实体怎么反序列化、where 判定器是哪个、缓存怎么建。
这三处不外泄有实际约束力：where 判定必须基于**完整实体**，patch/inversePatch 只是
增量字段，复合 where 下拿裸 patch 判定会因字段缺失恒判 false，让 newlyUnmatchedIds
漏算、count 静默偏差。各插件自行接线就是各写一份判定，漂移了也不会报错。

进基线后受兼容承诺约束，见 `website/docs/versioning.md`。

## Type Parameters

| Type Parameter                                                                                 | Default type |
| ---------------------------------------------------------------------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | -            |
| <a id="type-parameter-rt"></a> `RT`                                                            | `unknown`    |

## Parameters

| Parameter | Type                                                                                                        | Description                                               |
| --------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `task`    | [`QueryTask`](/api/rx/classes/QueryTask.md)&lt;`T`, `RT`&gt;                                                | 正在合并的查询任务；`task.options.where` 为空时视为全匹配 |
| `data`    | [`AiaoRxEntityLocalUpdatedEventData`](/api/rx/interfaces/AiaoRxEntityLocalUpdatedEventData.md)&lt;`T`&gt;[] | 本批本地 UPDATE 事件                                      |

## Returns

[`IncrementalUpdateContext`](/api/rx/interfaces/IncrementalUpdateContext.md)&lt;`T`&gt;
