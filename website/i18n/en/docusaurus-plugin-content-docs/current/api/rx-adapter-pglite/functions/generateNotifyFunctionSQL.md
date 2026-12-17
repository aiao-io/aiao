# generateNotifyFunctionSQL()

```ts
function generateNotifyFunctionSQL(): string;
```

Defined in: [rx-adapter-pglite/src/table/notify\_function\_sql.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/table/notify_function_sql.ts#L23)

生成 NOTIFY 触发器函数 SQL

创建一个通用的 trigger function，可以在多个表上复用
触发器会：

1. 收集当前事务中的所有变更
2. 批量发送 NOTIFY 消息（包含 operation 和 id 数组）
3. 使用 JSON 格式传递 payload

## Returns

`string`

SQL 语句，创建 notify_change() 函数

## Remarks

函数体按字面量 `id` 取行号，只适用于主键列就叫 `id` 的表。适配器只把它挂在 `rx_change` / `rx_branch` /
`rx_migration` 三张系统表上（`PGliteClient` 也只监听这三个频道）；业务表的变更由变更触发器写进 `rx_change`，
主键列经 `columnName` 改了名的业务表不会走到这里。
