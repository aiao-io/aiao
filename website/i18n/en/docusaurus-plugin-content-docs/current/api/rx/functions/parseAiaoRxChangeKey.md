# parseAiaoRxChangeKey()

```ts
function parseAiaoRxChangeKey(entityKey): readonly [string, string, AiaoRxEntityId];
```

Defined in: [rx/src/sync-contract/VersionManager.utils.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.utils.ts#L17)

解析实体键

## Parameters

| Parameter   | Type     | Description  |
| ----------- | -------- | ------------ |
| `entityKey` | `string` | 实体键字符串 |

## Returns

readonly \[`string`, `string`, [`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)\]

[namespace, entity, entityId]
