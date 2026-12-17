# isStaleEntityEvent()

```ts
function isStaleEntityEvent<T>(rx, event): boolean;
```

Defined in: [rx/src/query/stale-event.utils.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/stale-event.utils.ts#L62)

判断一条实体变更事件相对实体缓存是否陈旧。

缓存里没有该实体时返回 `false`——无从比较，且此时事件正是唯一的信息来源。
DELETE 事件的 `patch` 是 `null`，同样落到「无从判断 → 不拦」。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter | Type                                                                                          | Description                                 |
| --------- | --------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                         | AiaoRx 实例，用于解析实体类型与读取实体缓存 |
| `event`   | [`AiaoRxEntityLocalEventData`](/api/rx/type-aliases/AiaoRxEntityLocalEventData.md)&lt;`T`&gt; | 本地实体变更事件                            |

## Returns

`boolean`
