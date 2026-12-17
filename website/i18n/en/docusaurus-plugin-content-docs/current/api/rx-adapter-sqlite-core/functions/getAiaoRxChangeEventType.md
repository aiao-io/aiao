# getAiaoRxChangeEventType()

```ts
function getAiaoRxChangeEventType(eventType): 'INSERT' | 'DELETE' | 'UPDATE';
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.interface.ts#L33)

把 SQLite 变更类型映射成 AiaoRx 变更事件字符串

## Parameters

| Parameter   | Type                                                                               | Description           |
| ----------- | ---------------------------------------------------------------------------------- | --------------------- |
| `eventType` | [`SQLiteChangeType`](/api/rx-adapter-sqlite-core/enumerations/SQLiteChangeType.md) | SQLite 变更类型枚举值 |

## Returns

`"INSERT"` \| `"DELETE"` \| `"UPDATE"`

变更事件字符串
