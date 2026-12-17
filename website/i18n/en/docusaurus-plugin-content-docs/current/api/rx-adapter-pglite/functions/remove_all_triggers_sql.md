# remove_all_triggers_sql()

```ts
function remove_all_triggers_sql(adapter, tableSet): string;
```

Defined in: [rx-adapter-pglite/src/table/remove\_trigger\_sql.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table/remove_trigger_sql.ts#L62)

生成删除所有实体触发器的 SQL

遍历所有启用日志的实体(log !== false)，生成删除触发器的 SQL

## Parameters

| Parameter  | Type                                                                           | Description       |
| ---------- | ------------------------------------------------------------------------------ | ----------------- |
| `adapter`  | [`AiaoRxAdapterPGlite`](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGlite.md) | PGlite 适配器实例 |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                      | -                 |

## Returns

`string`

删除所有触发器的 SQL 语句(每个实体的语句用 ---STATEMENT_SEPARATOR--- 分隔)

## Example

```typescript
const sql = remove_all_triggers_sql(adapter);
const statements = sql.split('---STATEMENT_SEPARATOR---');
for (const statement of statements) {
  await adapter.query(statement);
}
```
