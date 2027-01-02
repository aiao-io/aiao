---
id: US-226
title: Supabase 待拉数按记录计：一个事务一条
status: Done
priority: High
epic: epic-004-future-features
created: 2026-11-24
updated: 2026-12-26
tags: [adapter, supabase, sync, pull, realtime, sql]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 本地待推数已按记录计（见「现状」），本故事只补远端与拉取这一半
- [x] Negotiable (可协商): 远端计数走新 RPC 还是 PostgREST 聚合留待实现时定；旧服务端按能力位协商（见技术笔记）
- [x] Valuable (有价值): 一次批量操作在对端显示 1 条待拉记录，与操作历史、待推数同一口径
- [x] Estimable (可估算): 参考 SQL 两处 + 计数 RPC + 生产升级脚本 + 适配器推送载荷 / 通知解析 / 计数 + 同步插件累计与结算
- [ ] Small (小): 跨 SQL、适配器与同步插件三层，一个 PR 偏大
- [x] Testable (可测试): 真栈两个客户端对照，SQL 回归断言日志行的 transactionId
-->

# 用户故事：Supabase 待拉数按记录计

## 作为/我想要/以便

**作为** 在多个客户端之间做日志同步（`SyncType.Full` / `SyncType.Filter`）的用户
**我想要** 对端的待拉数（Pull 徽标）按记录计：一个事务一条，不在事务里的变更各一条
**以便** 一次批量添加 10 条在对端显示 1 条待拉记录，与本端的待推数、操作历史同一口径

## 立项

2026-12-18 owner 准入，同日定下新客户端连旧服务端时的处理：按能力位协商，旧服务端照旧按行计（见技术笔记「旧服务端」）。

## 现状

本地一侧已经按记录计。[`countAiaoRxChangeRecords`](../../../packages/rx/src/sync-contract/change-records.ts) 把待推变更分成「不在事务里的」与「按 `transactionId` 分组」两次数，历史插件的 [`updatePushableCount`](../../../packages/rx-plugin-history/src/undo-redo-apply.ts) 与同步插件的 `calculatePushableCount`（[`get-repository-sync-status.ts`](../../../packages/rx-plugin-sync/src/get-repository-sync-status.ts)）都用它；`count({ groupBy })` 由 [`count_sql`](../../../packages/rx-adapter-sqlite-core/src/query/count_sql.ts) 与 PGlite 的 [`generate_count_sql`](../../../packages/rx-adapter-pglite/src/query/query_sql.ts) 执行。dev-rx-supabase 的 Todo 页批量添加 10 条，Push 显示 1。

远端一侧按行计，三处都拿不到事务：

1. **日志不记事务。** `rx_change` 有 `"transactionId" uuid` 列（[`01-rx-system-tables.sql`](../../../docker/sql/01-rx-system-tables.sql)），但写日志的唯一入口 [`rx_insert_changes`](../../../docker/sql/04-rx-utils-functions.sql) 的列清单里没有它：

   ```sql
   INSERT INTO public.rx_change (
     namespace, entity, bucket, "entityId", type, patch, "inversePatch",
     "branchId", "clientId", "localId", "createdAt", "updatedAt",
   ```

   推送载荷也不带：[`build_merge_changes_payload`](../../../packages/rx-adapter-supabase/src/supabase.merge-changes.ts) 给 `p_changes` 的每条只有 `namespace`、`entity`、`entityId`、`type`、`branchId`、`patch`、`inversePatch`、`clientId`、`localId`、`createdAt`、`updatedAt`。

2. **实时通知不带事务。** [`rx_change_broadcast`](../../../docker/sql/02-rx-sync-functions.sql) 的载荷只有 `namespace`、`entity`、`entityId`、`type`、`branchId`、`clientId`、`createdAt`、`bucket`；同步插件收到通知按条累加（[`sync-listeners.ts`](../../../packages/rx-plugin-sync/src/sync-listeners.ts) 的 `sm.history.incrementPullableCount(count)`）。

3. **重算按行数。** 订阅恢复后按水位线重算，走适配器的 [`getChangeCount`](../../../packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts)，是 PostgREST 的行计数：

   ```ts
   let query = this.#client.from('rx_change').select('id', { count: 'exact' }).gt('id', sinceId).is('bucket', null);
   ```

   PostgREST 默认不开聚合，数不了 `COUNT(DISTINCT "transactionId")`。

复验方式：上面的符号逐个 grep；dev-rx-supabase 两个浏览器以登录身份打开 Todo 页，一边批量添加 10 条并推送，另一边 Pull 徽标加 10。

## 范围边界

### In Scope

- 推送载荷带上本地变更的 `transactionId`，`rx_insert_changes` 校验它是 uuid 并落库。
- `rx_change_broadcast` 的载荷带 `transactionId`；适配器解析后交给远端事件。
- 远端按记录计数的入口，与 `getChangeCount` 同口径（水位线、分支、`bucket IS NULL`、仓库过滤），供重算使用。
- `rx_server_protocol()` 加一个能力位声明按记录计数；适配器连接时协商，服务端声明了才按记录计，没声明照旧按行计。
- Admin 的库按 Admin 的安装步骤升级平台 SQL（Admin 覆盖的三个函数不被换回平台默认）。
- 同步插件：实时累加按 `transactionId` 去重（同一结算窗口内同一事务只计一次，事务可能跨多条广播），拉取结算按记录数扣减。
- 生产升级脚本（`docker/sql/production/`）与迁移文档；`RepositorySyncStatus.pullableCount`、`pullableCount$` 的文档改为记录数。
- dev-rx-supabase：对端批量添加 10 条并推送后，本端 Pull 徽标显示 1。

### Out of Scope

- 本地待推数（已按记录计，见「现状」）。
- HTTP 适配器：没有 changelog（`getChangeCount` 抛 `HttpChangelogUnsupportedError`），不涉及待拉数。
- 直接写业务表产生的日志（触发器写入，没有客户端事务）：照旧各算一条，不为它们合成事务。

## 验收标准

| #   | 前置条件                                          | 操作                                              | 预期结果                                                                                                | 状态 |
| --- | ------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 客户端 A 以登录身份连着远端                       | `saveMany` 写 10 条并推送                         | 远端 `rx_change` 新增 10 行，`transactionId` 相同且等于本地事务                                         | ✅   |
| 2   | 客户端 B 以登录身份订阅着实时通知                 | A 完成 AC#1 的推送                                | B 的 `pullableCount$` 加 1                                                                              | ✅   |
| 3   | 同 AC#2，事务超过一条广播（200 条）               | A 一个事务写 500 条并推送                         | B 的 `pullableCount$` 只加 1                                                                            | ✅   |
| 4   | B 未订阅期间 A 推送了 AC#1 的批次                 | B 重新订阅、按水位线重算                          | B 的 `pullableCount$` 为 1                                                                              | ✅   |
| 5   | A 推送了 3 条不在事务里的单条变更                 | B 收到通知                                        | B 的 `pullableCount$` 加 3                                                                              | ✅   |
| 6   | 服务端直接写业务表（触发器记日志）                | B 收到通知                                        | 每条日志各算一条                                                                                        | ✅   |
| 7   | B 待拉 2 条记录                                   | B 拉取完整                                        | `pullableCount$` 归零                                                                                   | ✅   |
| 8   | 推送载荷里 `transactionId` 不是 uuid              | 调 `rx_mutations`                                 | 整批拒绝（22P02），日志一行不写                                                                         | ✅   |
| 9   | dev-rx-supabase 两个浏览器以登录身份              | 一边批量添加 10 条并推送，另一边看 Pull 徽标      | 显示 1                                                                                                  | ✅   |
| 10  | 旧服务端：`rx_server_protocol()` 没声明按记录计数 | A 完成 AC#1 的推送，B 订阅着；之后 B 重新订阅重算 | B 的 `pullableCount$` 两次都按行计为 10，与今天一致；连接与同步不报错                                   | ✅   |
| 11  | Admin 的库按安装步骤升级平台 SQL                  | 升级之后查三个覆盖函数                            | `rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 仍是 Admin 的版本，安装集基线已同步 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

AC#10 的「旧服务端照旧按行计」在 0.1.0 仍然有效。之后由 [US-250](./US-250-server-written-change-log.md) 阶段 D 接替：从带阶段 D 的之后的版本起（计划中，哪一版还没定），客户端连到没升级的服务端 SQL 就拒绝同步，不再按旧口径计数。

验收证据：

- 实现：参考 SQL 的 [`rx_insert_changes`](../../../docker/sql/04-rx-utils-functions.sql) 落库 `transactionId`（`(c->>'transactionId')::uuid`，行换区补的移除沿用原事务；`rx_mutations` 补的级联删除在整批源日志同属一个事务时记进它），`rx_server_protocol()` 声明 `pullRecordCount: 1`；[`rx_change_broadcast`](../../../docker/sql/02-rx-sync-functions.sql) 的通知多一个 `transactionId`，`rx_pending_change_counts` 按 `COUNT(DISTINCT COALESCE("transactionId"::text, id::text))` 数。适配器推送载荷带上本地变更的事务、连接时协商 `pullRecordCount`、声明了才把通知里的事务交给远端事件（核心远端事件实体多一个可选的 `transactionId`）。历史插件 `incrementPullableRecords()` 在一个结算窗口里按事务去重，结算与重置开启新窗口；同步插件的三条拉取路径（单仓、整库批量、分区）按事务累计 `pulledRecords`（`PullResult` / `PullRepositoryResult` 的新必填字段，跨页、跨实体、跨分区一起数），拉取没拉完时按它扣减。重算走的就是 `rx_pending_change_counts`（Supabase 实现了批量计数，`getChangeCount` 的行计数只用来取水位，不改）。迁移说明见 [supabase-pull-record-count](../../../website/docs/migration/supabase-pull-record-count.md)。
- AC#1、#8：SQL 回归 `pull-record-count`（[`supabase-sql-security-regressions.sql`](../../../packages/rx-adapter-supabase/src/__tests__/supabase-sql-security-regressions.sql) 的 `test_pull_record_count`）：一个事务 10 条加 3 条单独的，日志里 10 行带同一个 `transactionId`、3 行为空，通知里 10 条都带这个事务；`rx_pending_change_counts` 数出 4（排除单独那 3 条的 id 之后是 1）；`transactionId` 为 `not-a-uuid` 整批 `22P02`、日志一行不写；`rx_server_protocol()` 声明 `pullRecordCount`。`realtime-notifications` 的通知字段白名单加上 `transactionId`，其余仍只有元数据。全量 59 项回归全部通过。
- AC#1～#7：真栈用例 [`pull-record-count.spec.ts`](../../../packages/rx-adapter-supabase/src/__tests__/pull-record-count.spec.ts)，两个客户端以同一身份各开一个本地库：A `saveMany` 10 条推送，远端 10 行的 `transactionId` 都等于 A 本地那条变更的事务（AC#1），B 的 `pullableCount$` 稳定在 1、`refreshPullableCount()` 重算也是 1（AC#2、#4）；一个事务 500 条（分成 200 + 200 + 100 三条广播）B 只加 1（AC#3）；三次单独 `save()` B 加 3、重算 3（AC#5）；直接写业务表、触发器记下的 2 条日志各算一条（AC#6）；每一步之后 B 拉取完整、计数归零（AC#7）。
- AC#9：[`sync-counts.spec.ts`](../../../apps/dev-rx-supabase-e2e/src/sync-counts.spec.ts) 的「US-226 AC#9」：另一个浏览器上下文点「批量添加 → 添加 10 条」并推送，本页顶栏 ↓ 不刷新是 1、刷新之后按远端日志重算还是 1，拉取后归零；同文件的 AC#14～#16 照常通过。在本 checkout 的隔离栈上以 `REMOTE_E2E=true REMOTE_E2E_COUNTS=true` 跑。
- AC#10：同一份真栈用例在服务端没有声明 `pullRecordCount` 时跑「旧服务端」那一条：把改动之前的 02、04 重放进栈里（`rx_server_protocol()` 没有 `pullRecordCount`），A 一个事务推 10 条，B 实时累加与重算都是 10，连接与同步不报错；之后换回新 SQL。适配器单测另钉协商（声明了才为 `true`）与解析（没声明时即使通知带了事务也不认）。
- AC#11：Admin 协作包的安装集集成用例 [`install.integration.spec.ts`](../../../packages/rx-collaboration/src/server/install.integration.spec.ts) 26 项全部通过，含「安装步骤的升级：平台脚本与换掉的平台函数同一个事务提交……」与安装集核对（`rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 是产品迁移的版本）；改动没有新增或改签名的函数，[安装集基线](../../../packages/rx-collaboration/supabase/install-baseline.json)比对一致，不需要重新生成。
- 单测：核心 `PullResult` 夹具补字段；[`change-record-tally.spec.ts`](../../../packages/rx-plugin-sync/src/__tests__/change-record-tally.spec.ts)、`pull-repository.spec.ts`「pulledRecords 按记录计」（同一事务跨页只算一条）、`sync-listeners.spec.ts`、`HistoryManager.spec.ts`（同一窗口同一事务只计一次、结算与重置开新窗口）、`sync-history-bridge.spec.ts`（结算按 `pulledRecords`）、`handle-supabase-change.spec.ts`、`merge-reconcile.spec.ts`（协商）、`merge-changes-transaction.spec.ts`（推送载荷）。

## 技术笔记

- **旧服务端。** 新客户端连没跑升级脚本的服务端时，计数入口不存在。`rx_server_protocol()` 加一个能力位，沿用 `bucketExchange` / `pushBackendCheck` 的协商先例：服务端声明了才按记录计；没声明时实时累加与重算都照旧按行计，已部署的库行为不变（AC#10）。不走连接即报错：待拉数只是计数口径，不值得让只升客户端的部署连不上。
- **Admin 的库。** 本故事改 02 与 04，Admin 的库重跑平台 SQL 会把它覆盖的三个函数换回平台默认（见 [caller_buckets 覆盖迁移](../../../rx-admin-template/packages/shop-server/shop/migrations/202612130281_caller_buckets.sql)文件头）；升级走 Admin 的安装步骤，在同一事务里重建三个函数并同步 Admin 的[安装集基线](../../../packages/rx-collaboration/supabase/install-baseline.json)（AC#11）。
- **事务跨广播。** 广播按 bucket 每 200 条聚合一条（`rx_change_broadcast` 的 `/ 200 AS batch`），一个大事务会分成多条广播，去重不能只在单条广播内做。
- **计数入口。** 候选是新 RPC（`SECURITY INVOKER`，与 `getChangeCount` 同口径的过滤 + `COUNT(DISTINCT COALESCE("transactionId"::text, id::text))`）；PostgREST 聚合需要部署方开 `db-aggregates-enabled`，不能作为默认路径。
- **观察（未复验根因）：** dev-rx-supabase 里推送 10 条之后重新加载，本端的待拉数多出 10，疑似重算把本端自己推送的日志也数了进去。实现时一并核对 `getChangeCount` 的过滤。

## 实现文件

- `docker/sql/02-rx-sync-functions.sql` — 广播载荷、计数入口
- `docker/sql/04-rx-utils-functions.sql` — `rx_insert_changes` 落库 `transactionId`
- `docker/sql/production/` — 升级脚本
- `packages/rx-adapter-supabase/` — 推送载荷、通知解析、记录计数
- `packages/rx-plugin-sync/` — 实时累加去重、拉取结算
- `packages/rx-plugin-history/` — `pullableCount$` 的结算口径
- `apps/dev-rx-supabase/`、`apps/dev-rx-supabase-e2e/` — demo 与端到端验收
- `packages/rx-collaboration/supabase/` — Admin 的安装步骤与安装集基线

## References

- [US-225 Supabase 日志同步的访问底线](./US-225-supabase-sync-protocol-access-baseline.md) — 实时通知只带元数据的来由
