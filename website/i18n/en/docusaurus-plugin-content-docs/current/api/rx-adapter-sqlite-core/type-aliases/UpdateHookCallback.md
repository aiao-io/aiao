# UpdateHookCallback

```ts
type UpdateHookCallback = (type, dbName, tableName, rowId) => void;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L32)

SQLite update_hook 通知回调

## Parameters

| Parameter   | Type                                                                               |
| ----------- | ---------------------------------------------------------------------------------- |
| `type`      | [`SQLiteChangeType`](/api/rx-adapter-sqlite-core/enumerations/SQLiteChangeType.md) |
| `dbName`    | `string`                                                                           |
| `tableName` | `string`                                                                           |
| `rowId`     | `bigint`                                                                           |

## Returns

`void`
