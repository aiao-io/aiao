# US-044、US-247 与 US-248 验收记录

[US-044](../core/US-044-skip-reconcile-pull-after-push.md)（写入带回对账读取）、[US-247](US-247-conditional-push-replaces-pre-pull.md)（条件写入代替推前读取）与 [US-248](US-248-public-snapshot-by-version.md)（公开目录按版本共享快照）的带日期运行记录。三条故事在同一个 PR 里交付、用同一组全栈请求预算验收，记录放在一起。故事正文的验收证据只写复验入口。

## 改动之前的基线

2026-12-16 在 `next-1216` 的 `d9c56f81a`（US-245、US-246 已在其中）上跑 Storefront 请求预算，三种账号与延迟同一序列（见 [US-246 验收记录](US-246-evidence.md)）：

| 段落       | 次数 | 请求序列                                                                                                                                                            |
| ---------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登录后重载 |    7 | `rx_server_protocol`、`rx_sync_exchange`（访客库）；`rx_server_protocol`、`rx_caller_buckets`、`storefront_cart_key`、`rx_backend_id`、`rx_sync_exchange`（用户库） |
| 加购       |    3 | `rx_sync_exchange`、`rx_mutations`、`rx_sync_exchange`                                                                                                              |
| 结算       |    3 | `rx_sync_exchange`、`storefront_place_order`、`rx_sync_exchange`                                                                                                    |
| 回访       |    5 | `rx_server_protocol`、`rx_sync_exchange`；`rx_server_protocol`、`rx_caller_buckets`、`rx_sync_exchange`                                                             |
| 访客首次   |    3 | `rx_server_protocol`、`rx_backend_id`、`rx_sync_exchange`                                                                                                           |
| 访客重载   |    2 | `rx_server_protocol`、`rx_sync_exchange`                                                                                                                            |

## 改动之后的请求序列

同一组用例。`catalog:manifest`、`catalog:snapshot` 是协作服务上公开目录的版本清单与共享快照（HTTP GET，不是 RPC）；全栈用例前面没有 CDN，每次都到命令入口。

| 段落       | RPC | 另有 GET | 请求序列                                                                                                                                                            |
| ---------- | --: | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登录后重载 |   6 |        1 | `rx_server_protocol`、`catalog:manifest`（访客库）；`rx_server_protocol`、`rx_caller_buckets`、`storefront_cart_key`、`rx_backend_id`、`rx_sync_exchange`（用户库） |
| 加购       |   1 |        0 | `rx_mutations_reconcile`                                                                                                                                            |
| 结算       |   2 |        1 | `catalog:manifest`、`storefront_place_order`、`rx_sync_exchange`                                                                                                    |
| 回访       |   4 |        1 | `rx_server_protocol`、`catalog:manifest`；`rx_server_protocol`、`rx_caller_buckets`、`rx_sync_exchange`                                                             |
| 访客首次   |   2 |        2 | `rx_server_protocol`、`rx_backend_id`、`catalog:manifest`、`catalog:snapshot`                                                                                       |
| 访客重载   |   1 |        1 | `rx_server_protocol`、`catalog:manifest`                                                                                                                            |

打开那一轮的调度用时（`storefront:start` 到 `storefront:end`，单次样本）：无延迟 223～243 ms（改动之前 237～254 ms），60 ms 延迟 638 ms（改动之前 634 ms）。加购那一轮 191～257 ms。

## 验收时的测试结果

2026-12-16 至 2026-12-17 在 `next-1216` 的工作区（`d9c56f81a` 加三条故事的改动）上运行。全栈用例每次起自己的一次性 Supabase 栈，适配器的测试栈跑完即拆。

| 检查                      | 复验命令                                                                                                                                                                                                                                    | 结果                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase 适配器（隔离栈） | `pnpm nx run rx-adapter-supabase:test`                                                                                                                                                                                                      | 71 个文件、967 条通过，语句覆盖 95.76%、分支 90.71%；新增的写入并读取、共享快照与清单校验用例先报红（`supportsMergeReconcile` 不存在、批读不看清单、清单形状不查）                                                                           |
| SQL 安全回归              | `pnpm nx run rx-adapter-supabase:sql-security-regressions`                                                                                                                                                                                  | 通过；匿名同步协议用例含 `rx_mutations_reconcile` 无执行权限、一行未写                                                                                                                                                                       |
| 同步插件单测              | `pnpm nx test rx-plugin-sync`                                                                                                                                                                                                               | 45 个文件、840 条通过，语句覆盖 95.79%、分支 89.05%；条件推送、暂存与「途中丢了远端身份」的用例先报红                                                                                                                                        |
| Admin 集成                | `pnpm nx run admin-collaboration:test-integration`                                                                                                                                                                                          | 23 个文件、342 条通过；新增条件推送请求预算、两台设备收敛、分区锁交错、结算等锁、写入带回的读取覆盖游标之后的并发改动（带条件与不带条件各一条）、请求核对五条                                                                                |
| 协作包与用户端单测        | `pnpm nx run admin-collaboration:test`、`pnpm nx run rx-admin-template-storefront:test`                                                                                                                                                     | 202 个文件、3526 条通过；19 个文件、183 条通过（「另一个标签页刚记下的下单」两条在假库改成共用活查询之后先报红，现查本机库之后转绿）                                                                                                         |
| Storefront 全栈（中英文） | `pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --project=storefront --project=storefront-en e2e/storefront/`                                                                                                                           | 76 个通过（8.9 分钟）；请求预算三条按上表的完整序列断言                                                                                                                                                                                      |
| 请求预算重复              | 同上，`e2e/storefront/checkout.spec.ts --grep "同步请求预算" --repeat-each=10`                                                                                                                                                              | 30 个通过（三条各 10 遍）                                                                                                                                                                                                                    |
| 用户端配管理端的全流程    | `--project=fullflow-react --project=fullflow-angular e2e/fullflow/`                                                                                                                                                                         | 18 个通过（Vue 留给 CI）                                                                                                                                                                                                                     |
| Lint、类型检查            | `pnpm nx run-many -t lint typecheck spec-typecheck -p rx rx-plugin-sync rx-adapter-supabase admin-collaboration rx-admin-template-storefront`                                                                                               | 通过                                                                                                                                                                                                                                         |
| 仓库门禁                  | `pnpm test-scripts`、`pnpm audit:requirements`、`pnpm audit:api-surface`、`node scripts/audit/package-graph.mjs --check`、`pnpm audit:legacy-names`、`pnpm audit:persisted-identifiers`、`pnpm audit:core-boundary`、`pnpm nx format:check` | 通过；API 表面新增 `SupabasePublicSnapshot`、`SupabasePublicSnapshotManifest`、`SupabasePublicSnapshotRequest`、`SupabasePublicSnapshotSource` 四个类型导出，只插入这四条；受信调用点 `alignRejectedEntities` 的登记行号随条件推送的改动刷新 |

## 独立安全评审

2026-12-17 由一个只读的独立评审代理审阅三条故事的改动（`rx_mutations_reconcile`、结算取分区锁、两个不要求令牌的目录接口、适配器与同步插件），只读代码、不跑测试。结论与处理：

| 发现                                                                          | 严重度 | 处理                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 分区锁的键与个数取自请求原文：能拿别人分区的锁、能在一个事务里拿成千上万把锁  | 高     | 已修：拿锁与写入之前核对请求（最多 4 个范围、每页 1～100 行、游标非空），分区按服务端登记推出来，锁推出来的分区。集成用例五条，别人正拿着那个分区的锁时也立刻报 `22023`                                                           |
| 写后读取在日志追加锁持有期间，读取规模由调用者定                              | 中     | 已修：同上的服务端上限，拒绝空游标（快照读）                                                                                                                                                                                      |
| 快照地址按版本长期缓存，没绑定远端身份：远端重建之后同一个版本号取到旧快照    | 中     | 已修：地址带远端身份与每页行数，命令入口带着请求里的身份批读，身份不对回 409                                                                                                                                                      |
| 无令牌的快照接口：版本写法宽松、上游错误一律 503、没有超时                    | 低～中 | 已修：只认三个参数、十进制规范写法与小写 UUID；上游 10 秒超时，5xx、429、连不上回 503，其余非 2xx 按内部错误回 500 并上报。没采纳「版本不一致回 409」：清单最多陈旧 30 秒，第一次打开的访客会连着失败，改为交回现在的快照且不缓存 |
| 条件判定：客户端标识为空时服务端写的日志被当成自己的；隔离级别没有断言        | 低     | 已修：带条件却没有客户端标识报 `22023`，不是读已提交报错。「只认第一条的客户端标识」只会多拉一次，不改；条件写入不是授权边界（故事写明）                                                                                          |
| 条件推送途中本地绑定的远端身份没了时，静默改成普通推送                        | 低     | 已修：报内部错误，不写。「连着两次撞上就照常推送」是设计（故事写明，那时已经拉过）                                                                                                                                                |
| 客户端只检查清单版本是不是数字：负数会让本机一直当成没有变化                  | 低     | 已修：清单的远端身份、版本表与版本（非负安全整数）不对时报 `SupabaseDataError`                                                                                                                                                    |
| 只有带 Origin 的请求才回 `Vary: Origin`，共享缓存可能存下没有跨源许可的那一份 | 低     | 已修：两个目录地址恒发 `Vary: Origin`                                                                                                                                                                                             |
| （推测）访客库的每页行数不是 1000 时，快照首页过不了批读的校验                | —      | 已修：快照请求带每页行数，命令入口按它读                                                                                                                                                                                          |

评审确认没有问题的：锁顺序（条件推送与结算都先拿分区锁，没有新的环）、读取不越权（`rx_sync_exchange` 只认 `public` 与本人分区）、函数没有动态 SQL 且 `search_path` 固定、只授给 `authenticated`、`STABLE` 的批读在写入之后的新快照里读得到本事务的日志。

## 全栈复跑发现的用户端缺陷

全栈请求预算里编辑者无延迟那一条偶发失败，加了临时日志重复跑定位到两种：

- **刚下的单停在「待提交」**：用户端的待提交队列读 `findAll` 那条页面也订阅着的活查询，新订阅先拿到它上一次的结果，刚记下的下单要等它赶上（实测几十毫秒）。结算那一轮在这之前读队列就漏提交，订单停到下一轮。访客库改成看清单之后这一轮前面变快，撞上的机会变多。已修：队列改为现查本机库（`getAdapter('sqlite-wasm')` 的仓储 `find`）；单测的假库改成与平台一样共用活查询，原有「另一个标签页刚记下的下单」两条用例先报红、修后转绿。
- **结算之后多一轮**：下单产生的实时通知晚于那一轮的个人分区拉取开始时，按「拉取期间的新提示仍然补跑」多跑一轮。这是计划 §4 写明的既有取舍，与本 PR 无关，用例没有放宽。
