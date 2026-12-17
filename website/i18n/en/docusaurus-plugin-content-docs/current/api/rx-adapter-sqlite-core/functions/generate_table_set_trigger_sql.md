# generate_table_set_trigger_sql()

```ts
function generate_table_set_trigger_sql(adapter, tableSet, branchId, transactionId?): string;
```

Defined in: [rx-adapter-sqlite-core/src/table/trigger\_sql.ts:285](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/table/trigger_sql.ts#L285)

只重建一套表的变更触发器：表集与分支都由调用方给，不碰分支表。

## Parameters

| Parameter        | Type                                                                                        | Description                                               |
| ---------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `adapter`        | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) | SQLite 适配器                                             |
| `tableSet`       | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                                   | 重建哪一套表的触发器                                      |
| `branchId`       | `string`                                                                                    | 触发器写进变更日志的分支                                  |
| `transactionId?` | `` `${string}-${string}-${string}-${string}-${string}` ``                                   | 烙进触发器的事务 id；只有每个记日志事务首尾那两次重建才给 |

## Returns

`string`

每个实体先 `DROP TRIGGER IF EXISTS` 再 `CREATE TRIGGER`；这套表里没有记日志的实体时为空串

## Remarks

每个记日志事务首尾、切分支、`withTriggersDisabled` 之后、系统迁移、建表集都走这一个入口（US-314 B1.3）。
「改激活态」与它拆开：只有真正的切分支才写 `rx_branch`（`version/switch_branch.ts`）。

不吞异常：任一实体的触发器生成失败都要让调用方那次写整体回滚，否则那张表会在没有触发器的状态下
继续接受写入，静默丢掉历史、撤销重做与同步。
