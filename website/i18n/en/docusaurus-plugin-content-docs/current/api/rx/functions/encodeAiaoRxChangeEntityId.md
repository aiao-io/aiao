# encodeAiaoRxChangeEntityId()

```ts
function encodeAiaoRxChangeEntityId(id): string;
```

Defined in: [rx/src/system/change-codec.ts:350](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/change-codec.ts#L350)

把 `AiaoRxEntityId` 包成带有版本号的字符串。**所有** id 一律包信封 —— string /
number / bigint 都带前缀、版本号与类型 tag，靠 tag 在反序列化时区分。

（「字符串走原始通道」是 [getAiaoRxChangeEntityIdQueryValues](/api/rx/functions/getAiaoRxChangeEntityIdQueryValues.md) 的行为，不是这里的。）

加上前缀 [RX\_CHANGE\_ENTITY\_ID\_PREFIX](/api/rx/variables/RX_CHANGE_ENTITY_ID_PREFIX.md) 是为了**防止碰撞**：
`1` 和 `'1'` 在某些 NoSQL 存储里会合并成同一个 JSON key，
加上前缀后两个都会被独立编码。

## Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `id`      | [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md) |

## Returns

`string`
