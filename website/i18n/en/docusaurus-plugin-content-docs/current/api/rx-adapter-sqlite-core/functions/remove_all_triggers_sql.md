# remove_all_triggers_sql()

```ts
function remove_all_triggers_sql(adapter, tableSet): string;
```

Defined in: [rx-adapter-sqlite-core/src/table/remove\_trigger\_sql.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table/remove_trigger_sql.ts#L24)

删掉一套表的全部变更触发器。

## Parameters

| Parameter  | Type                                                                                        | Description        |
| ---------- | ------------------------------------------------------------------------------------------- | ------------------ |
| `adapter`  | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) | SQLite 适配器      |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                                   | 删哪一套表的触发器 |

## Returns

`string`

`DROP TRIGGER IF EXISTS` 语句；这套表里没有记日志的实体时为空串

## Remarks

实体按 table\_set\_logged\_metadata 收窄：影子表集只删成员自己的触发器，主表集的一个都不碰。
