# isStaleEntityRemoveEvent()

```ts
function isStaleEntityRemoveEvent<T>(rx, event): boolean;
```

Defined in: [rx/src/query/stale-event.utils.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/stale-event.utils.ts#L83)

判断一条 DELETE 事件相对实体缓存是否陈旧。

DELETE 事件没有 `patch`，但 `inversePatch` 是删除前的完整快照（含 `updatedAt`），
足以做同样的单调性比较：如果缓存里的实体比这条删除事件更新（说明删除之后又有更新
事件先一步落地、或删除本身是乱序重放的旧事件），就不能让它把较新的缓存实体清掉。

缓存里没有该实体时返回 `false`——无从比较，正常放行删除。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter | Type                                                                                                      | Description                                 |
| --------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                                     | AiaoRx 实例，用于解析实体类型与读取实体缓存 |
| `event`   | [`AiaoRxEntityLocalRemovedEventData`](/api/rx/interfaces/AiaoRxEntityLocalRemovedEventData.md)&lt;`T`&gt; | 本地实体删除事件                            |

## Returns

`boolean`
