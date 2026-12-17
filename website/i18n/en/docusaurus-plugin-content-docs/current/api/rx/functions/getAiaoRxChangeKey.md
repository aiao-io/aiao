# getAiaoRxChangeKey()

```ts
function getAiaoRxChangeKey<T>(change): string;
```

Defined in: [rx/src/sync-contract/VersionManager.utils.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.utils.ts#L9)

构造业务实体的唯一键（用于 deletes/updates/inserts Map）

## Type Parameters

| Type Parameter                                                                                     |
| -------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md) |

## Parameters

| Parameter | Type | Description       |
| --------- | ---- | ----------------- |
| `change`  | `T`  | AiaoRxChange 实例 |

## Returns

`string`

格式: "namespace:entity:entityId"
