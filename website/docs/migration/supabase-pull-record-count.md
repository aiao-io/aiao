# Supabase 待拉数按记录计

US-226 让对端的待拉数（`pullableCount$`、顶栏的 ↓N）与本端的待推数、操作历史同一口径：一个事务算一条记录，不在事务里的变更各算一条。一次 `saveMany()` 批量添加 10 条，对端显示 1 条待拉，不再是 10。

## 变化

| 对象                                               | 变化                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rx_mutations`（04）                               | 推送的日志记下载荷里的 `transactionId`（`rx_change."transactionId"`，列早已存在）；不是 uuid 整批拒绝（`22P02`）。行换区补的那条移除沿用原变更的事务 |
| 随外键删掉、置空的子行                             | 整批源变更同属一个客户端事务时，记进这个事务                                                                                                         |
| 一次推送里改了几次的记录                           | 0.1.0 起合成一条日志，记最后那次修改的事务                                                                                                           |
| `rx_server_protocol()`（04）                       | 多声明一个能力位 `pullRecordCount: 1`                                                                                                                |
| `rx_change_broadcast`（02）                        | 实时通知的每条变更多一个 `transactionId`（不在事务里的为 `null`），仍只有元数据、没有行内容                                                          |
| `rx_pending_change_counts`（02）                   | 按记录数：`COUNT(DISTINCT COALESCE("transactionId"::text, id::text))`，排除本库推上去的 id 照旧                                                      |
| `@aiao/rx-adapter-supabase`                        | 推送载荷带上本地变更的 `transactionId`；连接时协商 `pullRecordCount`（`adapter.pullRecordCount`），声明了才把通知里的事务交给远端事件                |
| `@aiao/rx`                                         | 远端事件的实体多一个可选的 `transactionId`；`PullResult` 与 `PullRepositoryResult` 多一个必填的 `pulledRecords`                                      |
| `@aiao/rx-plugin-history` / `@aiao/rx-plugin-sync` | 实时累加按事务去重（一个结算窗口里同一事务只计一次，大事务分成几条广播也只算一条）；拉取没拉完时按 `pulledRecords` 扣减                              |

服务端直接写业务表、由触发器记下的日志没有客户端事务，照旧各算一条。

## 升级

### 1. 更新服务端 SQL

改动都在 02 与 04 里，没有表结构变化、函数签名不变：执行[升级 Supabase 服务端到 0.1.0](/migration/supabase-server-change-log.md#升级命令)那一条命令。02 与 04 每次执行都会把覆盖过的 `rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 恢复成平台默认，覆盖过它们的部署把自己的覆盖放进命令里 `your-overrides.sql` 那一行；Admin 按它自己的安装步骤升级（平台脚本与三个覆盖同一个事务提交）。

旧客户端不发 `transactionId`，新 SQL 照常收下它们的推送，那些日志各算一条。

### 2. 升级客户端

这一项先后不限，但还是先升级服务端：[计划中的 0.1.0 客户端](/migration/supabase-server-change-log.md#010-的客户端计划中)连到没升级的服务端会拒绝同步。0.0.33 及更早的客户端连到没升级的服务端时，`rx_server_protocol()` 里没有 `pullRecordCount`，实时累加与按水位线重算都照旧按行计（批量添加 10 条，对端 ↓10），连接与同步不报错。

`PullResult` / `PullRepositoryResult` 多了必填的 `pulledRecords`：自己构造这两个结果对象的代码（测试替身、自定义同步编排）要补上这一项：同一事务的变更算一条，不在事务里的各算一条。

## 验证

以一个登录用户执行：

```sql
SELECT public.rx_server_protocol()->>'pullRecordCount';
-- 1

SELECT public.rx_pending_change_counts(
  '[{"namespace":"public","entity":"Todo","bucket":null,"afterId":0,"excludeIds":[]}]',
  ARRAY['main']
);
-- [<main 分支上 Todo 的未分区日志按记录数>]
```
