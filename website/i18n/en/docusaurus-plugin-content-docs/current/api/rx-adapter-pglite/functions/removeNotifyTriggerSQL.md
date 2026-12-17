# removeNotifyTriggerSQL()

```ts
function removeNotifyTriggerSQL(tableName): string;
```

Defined in: [rx-adapter-pglite/src/table/notify\_function\_sql.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table/notify_function_sql.ts#L108)

移除表的 NOTIFY 触发器

## Parameters

| Parameter   | Type     | Description |
| ----------- | -------- | ----------- |
| `tableName` | `string` | 表名        |

## Returns

`string`

SQL 语句，删除触发器
