# getAiaoRxChangeEntityIdQueryValues()

```ts
function getAiaoRxChangeEntityIdQueryValues(ids): string[];
```

Defined in: [rx/src/system/change-codec.ts:370](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/change-codec.ts#L370)

把一组 ID 拆成"用于 SQL `IN (...)` 列表"的字符串集合。

字符串 ID 同时放入原始值和带前缀的编码形式 —— 列里可能存的是任意一种
（历史数据只有原值，新写入则是编码形式），IN 列表需要兼容两者
否则会漏掉新格式的记录。

## Parameters

| Parameter | Type                                                                  |
| --------- | --------------------------------------------------------------------- |
| `ids`     | readonly [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)[] |

## Returns

`string`[]
