---
id: US-044
title: 推送请求带回对账读取：写入与推后那次读取在同一个事务里，推后拉取不再单独请求，撤权清理照样清干净
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-12-14
updated: 2026-12-26
tags: [core, sync, push, bucket, supabase, performance]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 只加一个写入并读取的服务端函数、契约上的可选字段与同步插件的暂存；不带读取的推送与从前逐字相同
- [x] Negotiable (可协商): 服务端声明 mutationsReconcile 才启用，没声明时照旧
- [x] Valuable (有价值): 推后那次拉取不再发请求；Admin 用户端加购一轮与条件写入（US-247）合起来只剩一个请求
- [x] Estimable (可估算): 一个 SQL 函数、契约三处可选字段、适配器一个分支、同步插件的暂存与取用
- [x] Small (小): 与 US-247、US-248 同一个 PR（Storefront 同步优化 P6～P8）
- [x] Testable (可测试): 适配器与同步插件单测、Admin 真实 SQL 集成用例、Storefront 全栈请求预算、SQL 安全回归
-->

# 用户故事：推送请求带回对账读取

## 作为/我想要/以便

**作为** 用分区同步直写实体（[US-034](US-034-bucketed-entity-local-writes.md)）的应用开发者
**我想要** 推送的那个请求顺带读回推后对账要的那一段
**以便** 推后那次拉取不再单独发请求，又不留下撤权之后清不掉的行、不漏掉推送期间别处写的变更

## 立项

立项时价值待证，留在立项池（Supabase 第二轮标准化讨论稿建议 4）。owner 随后在 Storefront 同步优化里定下实现 P6～P8（[计划 §5](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md#5-p6--写入回执带回对账增量已交付根-us-044)），与条件写入（[US-247](../adapter/US-247-conditional-push-replaces-pre-pull.md)）、公开目录的共享快照（[US-248](../adapter/US-248-public-snapshot-by-version.md)）同一个 PR。

原稿的做法是「按回执与变更通知判定要不要立即对账」：要求变更频道在整个窗口里一直已订阅，还要接受服务端没发出通知时这一行停在旧值。改成写入请求本身带回读取之后，这两条都不需要了：读到的是日志本身，不靠通知。

## 改动之前

推后对账是应用自己做的。Admin 用户端只改了购物车的一轮是「拉购物车 → 推送 → 再拉购物车」（ADMIN-US-288），远端身份核对并进请求（[US-245](../adapter/US-245-supabase-backend-check-in-request.md)）之后是 3 个请求。推后那次拉取做两件事：

1. 取回本机刚推上去的变更，建立分区行映射 `AiaoRxSyncBucketRow`。映射只在拉取落库时建（`applyScopedBatch`），撤权清理只认映射（[`removeBucketScopeInTransaction`](../../../packages/rx-plugin-sync/src/bucketed-scope-cleanup.ts)）。推送回执只带远端分配的 `remoteId`，不带分区，推送时建不了。
2. 收下推送期间别处写的变更：另一台设备的修改、服务端命令的结果（结算清空购物车）。

推前那次拉取在本故事里不动，它由条件写入（US-247）替换。

## 做法

- **服务端**：`rx_mutations_reconcile(p_backend_id, p_requests, p_limit, p_conditional, …)`（`docker/sql/04-rx-utils-functions.sql`）。先比远端身份，对不上只回身份、一行不写；拿锁与写入之前先核对请求（最多 4 个范围、每页 1～100 行、游标是非负整数、分区按服务端登记推出来，不合规报 `22023`），因为读取发生在日志追加锁持有期间；写入照常走 `rx_mutations`（逐项回执，写入事务里再核对远端身份）；写完在同一个事务里按 `p_requests`（每项是命名空间、实体、分区与本机游标）读一页，读法与批读 `rx_sync_exchange` 相同，以调用者身份受 RLS 与列权限约束。应答是 `{ mutations, exchange }`。`rx_server_protocol()` 声明 `mutationsReconcile: 1`，函数只授给 `authenticated`。
- **契约**（`@aiao/rx`）：`RemoteMergeOptions.reconcile`（读取范围、每页上限，可选 `conditional`）、`RemoteMergeResult.reconcile`（读到的页，与批读同形）、`AiaoRxAdapterRemoteBase.supportsMergeReconcile`（默认 `false`）。
- **Supabase 适配器**：连接时协商出 `mutationsReconcile`，`supportsMergeReconcile` 为 `true`。`mergeChanges` 收到 `reconcile` 就改调 `rx_mutations_reconcile`：回执照常校验，读回的页按批读的规则校验（逐项对应请求、不越界、远端身份与调用者对得上）。没协商出能力、或没带预期远端身份时报 `SupabaseConfigError`，一个请求都不发。
- **同步插件**：条件推送（US-247）的写入带上这个仓库按本机进度的读取范围，读回的页暂存在 `SyncManager`（`stashRead`）。紧接着的拉取读同一范围、同一游标时取走它（`takeStashedRead`），走与批读首页相同的落库路径，不发请求；范围或游标对不上、或放了 30 秒以上，就作废、照常请求。暂存只用一次。

**游标不会越过别人的改动。** 读取在写入之后的同一个事务里，从本机推前的游标读起。写日志的事务持有日志追加锁直到提交（[同步游标](../../../website/docs/adapters/supabase.md#同步游标)），所以本事务的日志之前的 id 都已提交、这条读取语句读得到；之后的 id 要等本事务提交才分配。推前读到 105，另一台设备写了 106，本机这次写 107：带回的页是 106、107，游标落到 107 时 106 已经落库。

**原稿的两个风险。**

- 映射与撤权清理：带回的页照常经拉取落库，映射建在原来的位置（推后那次拉取），撤权页（`revoked`）照常触发清理，与改动之前相同。
- 没收到通知不等于没有变更：读的是日志本身，不靠通知。

## 范围边界

### In Scope

- 服务端函数 `rx_mutations_reconcile` 与协议声明 `mutationsReconcile`；生产权限脚本与 Admin 安装集基线登记它。
- 契约的三处可选字段，适配器的实现，同步插件的暂存与取用。
- Admin 用户端：购物车的一轮推后拉取用带回的那一页，请求预算用例改数（与 US-247 同一 PR）。

### Out of Scope

- 推前那次拉取：由 [US-247](../adapter/US-247-conditional-push-replaces-pre-pull.md) 的条件写入替换。
- 结算、取消这类服务端命令之后的对账：它们走完整的一轮，由应用决定。
- 不带读取的推送（`rx_mutations`）：响应与语义不变。

## 验收标准

| #   | 前置条件                                                                     | 操作                                 | 预期结果                                                                                                             | 状态 |
| --- | ---------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 服务端声明了 `mutationsReconcile`；推送带着预期远端身份与读取范围            | 推送                                 | 一个请求（`rx_mutations_reconcile`）：回执与从游标起读的那一页出自同一个事务；回执照常校验，读回的页按批读的规则校验 | ✅   |
| 2   | 同 AC#1，推送之后紧接着拉取同一个仓库，游标没变                              | 拉取                                 | 用暂存的那一页落库，不发请求；不记作整库读取                                                                         | ✅   |
| 3   | 暂存的那一页与这次拉取的范围或游标不同，或放了 30 秒以上                     | 拉取                                 | 作废，照常请求                                                                                                       | ✅   |
| 4   | 推前读到游标；另一台设备随后写了一条                                         | 本机推送（不带条件），带回读取       | 带回的页从游标读起，含另一台设备那条与本机这次的，按日志顺序；本机的改动照常写入                                     | ✅   |
| 5   | 服务端没声明 `mutationsReconcile`，或推送没带预期远端身份                    | 带读取的推送                         | `supportsMergeReconcile` 为 `false`；直接调用时报 `SupabaseConfigError`，一个请求都不发                              | ✅   |
| 6   | 匿名身份                                                                     | 调用 `rx_mutations_reconcile`        | 无执行权限（`insufficient_privilege`），一行不写                                                                     | ✅   |
| 7   | Admin 用户端只改了购物车，同步过一轮；普通用户与有一个、三个可读工作台的账号 | 加购一轮（条件推送，再拉一次购物车） | 一个请求（`rx_mutations_reconcile`），推后拉取用带回的那一页；全栈请求预算的加购段只有它                             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

AC#5 里「服务端没声明 `mutationsReconcile`」的一半在 0.1.0 仍然有效。之后由 [US-250](../adapter/US-250-server-written-change-log.md) 阶段 D 接替：从带阶段 D 的之后的版本起（计划中，哪一版还没定），客户端连到没升级的服务端 SQL 就拒绝同步。

验收证据：

- AC#1、AC#5：`packages/rx-adapter-supabase/src/__tests__/merge-reconcile.spec.ts`「写入带回读取与条件写入的协商（US-044、US-247）」与「mergeChanges 带回读取（US-044）、做条件写入（US-247）」。`pnpm nx run rx-adapter-supabase:test`。
- AC#2、AC#3：`packages/rx-plugin-sync/src/__tests__/SyncManager.orchestration.spec.ts`「推送请求里带回的读取（US-044）」；`bucketed-pull.spec.ts`「推送请求里刚带回同一段：直接用它落库，不再请求，也不记整库读取的时刻」；`push-repository.spec.ts`「条件推送（US-247）」里「写入带着本机游标与条件；回执照常落库，带回的那一段暂存给紧接着的拉取」。`pnpm nx test rx-plugin-sync`。
- AC#4（真实 SQL）：`rx-admin-template/packages/shop-server/src/server/storefront-cart.integration.spec.ts`「写入带回的读取从游标起：游标之后另一台设备的改动在那一页里（p_conditional = false，US-044）」。`pnpm nx run rx-admin-template-shop-server:test-integration`。
- AC#6：`packages/rx-adapter-supabase/src/__tests__/supabase-sql-security-regressions.sql` 的匿名同步协议用例（`anon-sync-protocol`，拒绝清单含 `rx_mutations_reconcile`，核对 `anon-protocol-reconcile` 一行未写）。`pnpm nx run rx-adapter-supabase:sql-security-regressions`。
- AC#7：同一集成文件「有 %i 个可读工作台的账号：条件推送的一轮只有一个请求…（US-247）」；全栈 `rx-admin-template/apps/fullstack-e2e/e2e/storefront/checkout.spec.ts`「同步请求预算」。

带日期的运行结果见[验收记录](../adapter/US-247-evidence.md)。

## 技术笔记

- 读取发生在日志追加锁持有期间：`p_limit` 要小。同步插件每页 100 行（`RECONCILE_PAGE_LIMIT`），超出的部分 `hasMore` 为真，拉取照常续页。
- 暂存按「范围与游标完全相同」匹配：别的仓库、游标已经前进（另一个标签页拉过）都不用它。30 秒只是让那次拉取晚一点，不影响对错：那一页是写入当时的远端，之后的变更由下一次拉取补上。
- 适配器在读回的页对得上时按它跟随实时订阅的分区，与批读相同。
- 远端在写入事务里换了身份（`RX005`）时整个事务回滚，适配器交回 `{ results: [], backendId }`，同步插件报 `RemoteBackendMismatchError`，与 US-245 同一口径。

## 实现文件

- `docker/sql/04-rx-utils-functions.sql`、`docker/sql/production/rx-change-grants.sql` — `rx_mutations_reconcile` 与授权，`rx_server_protocol()` 声明 `mutationsReconcile`
- `packages/rx/src/rx-adapter.ts` — `RemoteMergeOptions.reconcile`、`RemoteMergeResult.reconcile`、`supportsMergeReconcile`
- `packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts`、`bucket-exchange.ts` — 协商、调用与应答校验（`parseMergeAndRead`）
- `packages/rx-plugin-sync/src/push-repository.ts`、`SyncManager.ts`、`bucket-exchange.ts` — 带上读取范围、暂存与取用
- `packages/rx-collaboration/supabase/install-baseline.json` — Admin 安装集登记新函数
- `rx-admin-template/apps/storefront/src/app/storefront.ts` 与请求预算用例

## References

- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
- [US-034 分区实体的本地写入](US-034-bucketed-entity-local-writes.md)
- [US-245 远端身份核对并进请求](../adapter/US-245-supabase-backend-check-in-request.md)
- [US-247 条件写入代替推前读取](../adapter/US-247-conditional-push-replaces-pre-pull.md)
- [Storefront 同步与缓存优化计划](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md)
