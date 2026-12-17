# US-246 验收记录

[US-246](US-246-subscription-check-settled-by-exchange.md) 的带日期运行记录。故事正文的验收证据只写复验入口，这里记每次实际跑出的结果。

## 改动之前的基线

2026-12-16 在 `next-1216` 的 `c402cb8d4`（US-245 已在其中）上跑 Storefront 请求预算的三条全栈用例，每条用例的各段请求序列取自报告附件 `rpc`：

| 用例                              | 登录后重载 | 加购 | 结算 | 回访 |
| --------------------------------- | ---------: | ---: | ---: | ---: |
| 普通用户，无延迟                  |         13 |    3 |    3 |   11 |
| 单工作台编辑者，无延迟            |         13 |    3 |    3 |   11 |
| 单工作台编辑者，每次 RPC 加 60 ms |         16 |    3 |    3 |   11 |

- 无延迟时，用户库的批读在订阅有结局之前发出，订阅之后照旧统计 4 次（`rx_backend_id`、`rx_entity_sync_infos`、`rx_caller_buckets`、`rx_pending_change_counts`）。
- 60 ms 延迟时订阅先有结局，统计先开始，拉取结算之后统计作废重数，多出 3 次。新建的用户库那一遍快照还没拉完，第一遍不发 `rx_pending_change_counts`。
- 两个库连接时各一次 `rx_check_rls`。

## 改动之后的请求序列

同一组用例，三种账号与延迟的序列完全相同：

| 段落       | 次数 | 请求序列                                                                                                                                                            |
| ---------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登录后重载 |    7 | `rx_server_protocol`、`rx_sync_exchange`（访客库）；`rx_server_protocol`、`rx_caller_buckets`、`storefront_cart_key`、`rx_backend_id`、`rx_sync_exchange`（用户库） |
| 加购       |    3 | `rx_sync_exchange`、`rx_mutations`、`rx_sync_exchange`                                                                                                              |
| 结算       |    3 | `rx_sync_exchange`、`storefront_place_order`、`rx_sync_exchange`                                                                                                    |
| 回访       |    5 | `rx_server_protocol`、`rx_sync_exchange`；`rx_server_protocol`、`rx_caller_buckets`、`rx_sync_exchange`                                                             |
| 访客首次   |    3 | `rx_server_protocol`、`rx_backend_id`、`rx_sync_exchange`                                                                                                           |
| 访客重载   |    2 | `rx_server_protocol`、`rx_sync_exchange`                                                                                                                            |

打开那一轮的调度用时（`storefront:start` 到 `storefront:end`，单次样本）：无延迟 237～254 ms（改动之前 228～254 ms），60 ms 延迟 634 ms（改动之前 835 ms）。

## 验收时的测试结果

2026-12-16 在 `next-1216` 的工作区（`c402cb8d4` 加本故事的改动）上运行。全栈用例每次起自己的一次性 Supabase 栈，适配器的测试栈跑完即拆。

| 检查                      | 复验命令                                                                                                                                                                                       | 结果                                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase 适配器（隔离栈） | `pnpm nx run rx-adapter-supabase:test`                                                                                                                                                         | 69 个文件、941 条通过，语句覆盖 95.31%；新增 6 条先报红（`realtimeSettled` 不存在；重连那一批让批读等到超时）                                                                   |
| 同步插件单测              | `pnpm nx test rx-plugin-sync`                                                                                                                                                                  | 45 个文件、818 条通过，语句覆盖 95.73%、分支 88.49%；新增 12 条先报红（`settleSubscriptionCheck` 不存在、批读不等订阅）                                                         |
| Admin 集成                | `pnpm nx run admin-collaboration:test-integration`                                                                                                                                             | 23 个文件、329 条通过；新增「连上之后整库拉取一轮…（US-246）」与「撤权时本机还有没推上去的改动」                                                                                |
| 协作包与用户端单测        | `pnpm nx run admin-collaboration:test`、`pnpm nx run rx-admin-template-storefront:test`                                                                                                        | 202 个文件、3506 条通过；18 个文件、181 条通过                                                                                                                                  |
| Storefront 全栈（中英文） | `pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --project=storefront --project=storefront-en e2e/storefront/`                                                                              | 76 个通过（9.2 分钟），含新增的访客请求预算与两个标签页的撤权用例；请求预算三条按上表的完整序列断言                                                                             |
| 最终产物复跑              | 同上，`--grep "同步请求预算\|两个标签页\|实时通知"`；`--project=fullflow-react --project=fullflow-angular e2e/fullflow/`                                                                       | 断线重连那一批不等的改动之后重建产物复跑：预算三条、访客预算、两个标签页、实时通知 6 个通过，请求序列与上表相同；用户端配管理端的全流程 React、Angular 18 个通过（Vue 留给 CI） |
| Lint、类型检查            | `pnpm nx run-many -t lint -p rx-plugin-sync rx-adapter-supabase admin-collaboration rx-admin-template-storefront`、`-t typecheck`                                                              | 通过                                                                                                                                                                            |
| 仓库门禁                  | `pnpm audit:requirements`、`pnpm audit:api-surface`、`node scripts/audit/package-graph.mjs --check`、`pnpm audit:legacy-names`、`pnpm audit:persisted-identifiers`、`pnpm audit:core-boundary` | 通过；插件源码改了，包组合摘要随之重生成（三份生成物只差摘要一行）                                                                                                              |
