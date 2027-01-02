---
id: US-245
title: Supabase 日志同步的远端身份核对并进请求：批读与写入在请求里核对，入口与回执落库前不再单独问 rx_backend_id
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-12-16
updated: 2026-12-26
tags: [adapter, supabase, sync, remote-backend, performance]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 只动远端身份的核对时机与写入 RPC 的一个可选参数；批读（rx_sync_exchange）、分区拉取、推送回执的其余语义不变
- [x] Negotiable (可协商): 推迟核对只覆盖第一次往返能在请求里核对的三个入口，其余入口照旧
- [x] Valuable (有价值): 用户端只改购物车的一轮 7 → 3 次请求、结算 5 → 3 次；写入提前两个往返发出；远端被重建时写入整批回滚
- [x] Estimable (可估算): 参考 SQL 一个参数与一个能力位、核心契约三个成员、适配器协商与解析、同步插件入口与推送两处
- [x] Small (小): 一个 PR（与 Admin 请求预算用例同一 PR）
- [x] Testable (可测试): SQL 回归、适配器与同步插件单测、Admin 集成用例的请求预算、用户端全栈用例
-->

# 用户故事：远端身份核对并进请求

## 作为/我想要/以便

**作为** 用 Supabase 日志同步的应用开发者
**我想要** 远端身份在批读与写入的请求里一并核对，不再在每个同步入口、每次回执落库之前单独问一次 `rx_backend_id`
**以便** 一轮同步少三四个往返、写入更早发出，远端被重建时写入也不会落进新库

## 背景

远端身份（[`rx_backend_id()`](../../../docker/sql/02-rx-sync-functions.sql)）保护拉取游标：库重建或 `TRUNCATE rx_change` 之后换一个新值，客户端比对不上就停下（[远端身份迁移说明](../../../website/docs/migration/supabase-remote-backend.md)）。同步插件的做法写在 [`remote-backend.ts`](../../../packages/rx-plugin-sync/src/remote-backend.ts) 文件头：入口比对一次，拉回的每一轮、推送的回执在落库之前再比对一次。入口这一次在 [`SyncManager.#enter()`](../../../packages/rx-plugin-sync/src/SyncManager.ts)：

```ts
async #enter(): Promise<void> {
  await this.verifyRemoteBackend();
```

推送的回执落库之前在 [`persistPushReceipts`](../../../packages/rx-plugin-sync/src/push-repository.ts) 再问一次。批读已经在请求里比对：[`rx_sync_exchange`](../../../docker/sql/04-rx-utils-functions.sql) 收下客户端认定的身份，与数据同一快照比较，对不上只回身份、不回数据：

```sql
IF backend IS DISTINCT FROM p_backend_id THEN
  RETURN jsonb_build_object('backendId', backend);
```

写入不在请求里比对：[`rx_mutations`](../../../docker/sql/04-rx-utils-functions.sql) 不认识预期身份。入口核对之后、写入之前远端被重建时，这一批照样写进新库，回执落库前的复核只能拦下本机的回执与水位。

于是 Admin 用户端只改购物车的一轮（拉、推、拉）是 7 次请求，其中 4 次是 `rx_backend_id`：三个入口各一次，回执落库前一次。[购物车集成用例](../../../rx-admin-template/packages/shop-server/src/server/storefront-cart.integration.spec.ts)「有 %i 个可读工作台的账号只拉本人分区」钉着这组数；结算一轮（访客库批读、下单、用户库批读）5 次，其中 2 次是入口核对。写入是这一轮的第 4 个请求，另一台设备要等它提交才收到通知。

P6（写入回执带回对账增量）评估之后暂缓：它只省推后那次读取，写入仍是第 4 个请求，还要把读取放进全库日志锁的持有时间里（[Storefront 同步与缓存优化计划](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md#5-p6--写入回执带回对账增量已交付根-us-044)）。把身份核对并进请求省得更多，也不碰那把锁。P6 之后由 [US-044](../core/US-044-skip-reconcile-pull-after-push.md) 与条件写入（[US-247](US-247-conditional-push-replaces-pre-pull.md)）一起交付。

## 做法

- **写入在事务里核对。** `rx_mutations` 加可选参数 `p_backend_id uuid`。给了就在入口先比一次 `rx_backend_id()`，远端已换身份时一行不写、不碰日志就拒绝；写完日志之后再比一次：对不上抛 `RX005`，整个事务回滚，业务行、日志、变更历史与实时通知一条不留，错误的 `DETAIL` 是远端当前的身份；对上了响应多带 `backend_id`。不给时与从前逐字相同。比较放在写完日志之后：这时本事务持有 `rx_change` 上的锁，换身份的唯一途径 `TRUNCATE rx_change` 要等本事务结束；之前已提交的轮换，这条语句一定读得到。`rx_server_protocol()` 加 `pushBackendCheck: 1`。
- **契约。** `RemoteMergeOptions.expectedBackendId` 交出调用方认定的身份；`RemoteMergeResult.backendId` 交回远端在写入事务里读到的身份，与预期不同时远端一行未写、`results` 为空；`AiaoRxAdapterRemoteBase.supportsExpectedBackendId` 默认 `false`，Supabase 适配器按协商结果回答。
- **推送。** 适配器支持时每一批都带上 `SyncManager.remoteBackendId`。交回的身份不同就抛 `RemoteBackendMismatchError`、写进 `SyncState.lastError`，回执与推送水位不落；相同就是这批回执属于这个远端的证明，落库之前不再单独问。有被拒的行时对齐要读远端当前行，那次读取不在请求里核对，落库之前照旧问一次。入口推迟了核对、某一批却没能带上预期身份（适配器此刻不支持）时，写入之前先补问。
- **入口推迟核对。** `pullRepository()`、不带 `repositoryFilter` 的 `pull()`（适配器协商出批读）与 `pushRepository()`（适配器支持写入核对）进门时，本地同步记录都绑在同一个远端身份上，就不问远端，以这个身份作为预期；这一次入口的第一次远端往返是批读或带预期身份的写入，在请求里核对。第一次往返不是它们时（带过滤条件、不在主干、快照没拉完、适配器不分区、外键环、不全是整仓同步），在那次往返之前补问。本地还没有同步记录、有未绑定的记录或绑在不同身份上时照旧进门就问。

推迟之后保护不变：

1. 远端身份不复用。`rx_rotate_backend_id()` 每次换成 `gen_random_uuid()`，重建的库也是新值，旧值不会再出现。远端某一刻报出本地绑定的身份，说明从绑定那一刻起它一直是这个库。
2. 每次落库仍被核对过的往返覆盖。推迟的入口里，第一次往返在请求里与本地绑定的身份比对，之后每次往返落库之前的复核照旧；带预期身份的写入本身就是复核。
3. 一次远端往返都没有的入口（没有待推变更的推送）不再问远端身份。远端在此期间被重建，由下一次有往返的入口发现，那时游标与水位都还没动。

## 范围边界

### In Scope

- 参考 SQL：`rx_mutations` 的 `p_backend_id`、`RX005`、响应里的 `backend_id`；`rx_server_protocol()` 的 `pushBackendCheck`；生产权限脚本与 SQL 回归跟上新签名。
- 核心契约：`RemoteMergeOptions.expectedBackendId`、`RemoteMergeResult.backendId`、`AiaoRxAdapterRemoteBase.supportsExpectedBackendId`。
- Supabase 适配器：协商 `pushBackendCheck`，写入带上预期身份，解析回执里的身份与 `RX005`。
- 同步插件：推送按回执里的身份核对、回执落库前按需复核；三个入口推迟核对，第一次往返不在请求里核对时补问。
- Admin：请求预算用例与用户端全栈用例改数；安装集基线同步新签名；计划与路线图改数。
- 适配器文档与迁移说明。

### Out of Scope

- 不经批读的分区拉取（`rx_pull_bucket_changes`、`rx_pull_bucket_snapshot`）与通用日志拉取带回远端标识：仍是 [US-244](US-244-supabase-sync-metadata-round-trips.md) 阶段 B 的候选（AC#6）。
- `push()`、`sync()`、`syncRepository()`、`syncBranches()`、`bulkSync()` 入口：`push()` 先同步分支、`bulkSync()` 逐仓自己核对，进门照旧问。
- 写入回执带回对账增量（P6）、版本条件写入（P7）、省掉推后拉取（[US-044](../core/US-044-skip-reconcile-pull-after-push.md)）。
- 跨入口缓存远端身份：每个入口仍以本地同步记录为预期，在请求里或往返之前核对一次。
- 运行中服务端 SQL 回退到旧版：能力在连接时协商，回退之后的写入报配置错误，重连后按旧协议走。

## 验收标准

| #   | 前置条件                                                                                                             | 操作                                         | 预期结果                                                                                                                                           | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 新服务端；同步过一轮，本地同步记录都绑在当前身份上                                                                   | 只改购物车的一轮（拉、推、拉）               | `rx_sync_exchange` 2 次、`rx_mutations` 1 次，没有 `rx_backend_id`；普通用户与有 0、1、3 个可读工作台的成员相同                                    | ✅   |
| 2   | 入口推迟核对；写入之前远端换了身份                                                                                   | 推送                                         | 远端一行未写（业务行、日志、变更历史）；抛 `RemoteBackendMismatchError` 并写进 `lastError`；回执与推送水位不动；之后重推，这一处修改在远端只写一次 | ✅   |
| 3   | 入口推迟核对；批读之前远端换了身份                                                                                   | 拉取                                         | 抛 `RemoteBackendMismatchError` 并写进 `lastError`；游标、分区进度与本地行都不动                                                                   | ✅   |
| 4   | 入口推迟核对；这一次第一次远端往返不是批读（带过滤条件、不在主干、快照没拉完、适配器不分区、外键环、不全是整仓同步） | 拉取                                         | 那次往返之前问一次远端身份；远端换了身份时与进门核对同样停下                                                                                       | ✅   |
| 5   | 本地还没有同步记录、有未绑定的记录或绑在不同身份上；或入口是 `push()`、`sync()`、`syncRepository()`、`bulkSync()`    | 同步                                         | 进门照旧问远端身份；未绑定的记录绑到它上面，绑在别的身份上时停下                                                                                   | ✅   |
| 6   | 新客户端连旧服务端：`rx_server_protocol()` 没有 `pushBackendCheck`，或连接时的协议探针没答上来                       | 同步                                         | 写入不带 `p_backend_id`；进门与回执落库前照旧单独核对，不拿本地记录里的身份顶替                                                                    | ✅   |
| 7   | 旧客户端连新服务端                                                                                                   | 不带 `p_backend_id` 推送                     | 照旧生效，响应形状不变（没有 `backend_id`）                                                                                                        | ✅   |
| 8   | 推送里有被拒的行                                                                                                     | 推送                                         | 对齐被拒行要读远端当前行，回执落库之前照旧问一次远端身份                                                                                           | ✅   |
| 9   | 入口推迟核对；没有待推的变更                                                                                         | `pushRepository()`                           | 不问远端身份，也不发写入                                                                                                                           | ✅   |
| 10  | Admin 的库按安装步骤升级                                                                                             | 升级之后查三个覆盖函数与安装集               | `rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 仍是 Admin 的版本；安装集基线是新签名                                          | ✅   |
| 11  | 用户端全栈：普通用户与单工作台编辑者，同步结束之后                                                                   | 加入一件商品；同步结束后结算                 | 加购一轮 3 次请求（批读、写入、批读）；结算一轮 3 次（访客库批读、下单、用户库批读）；另一台设备看到同一订单与清空后的购物车                       | ✅   |
| 12  | 实现完成                                                                                                             | 独立安全评审（写入 RPC、执行授权、错误内容） | 结论通过，记录可复验                                                                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

AC#6 的「新客户端连旧服务端照旧」在 0.1.0 仍然有效。之后由 [US-250](./US-250-server-written-change-log.md) 阶段 D 接替：从带阶段 D 的之后的版本起（计划中，哪一版还没定），客户端连到没升级的服务端 SQL 就拒绝同步，不再逐项协商。

验收证据：

- AC#1：`rx-admin-template/packages/shop-server/src/server/storefront-cart.integration.spec.ts`「有 %i 个可读工作台的账号只拉本人分区，共 3 次，只有一次写入（US-245 AC#1）」，`pnpm nx run rx-admin-template-shop-server:test-integration`。
- AC#2：SQL 回归 `push-backend-check`（`pnpm nx run rx-adapter-supabase:sql-security-regressions`，第 1、4 段：身份不符与写入之前轮换，`RX005`、什么都不留）；同一集成用例文件「远端在写入之前换了身份…（US-245 AC#2）」；`packages/rx-plugin-sync/src/__tests__/push-repository.spec.ts`「写入在请求里核对远端身份（US-245）」；`packages/rx-adapter-supabase/src/__tests__/push-backend-check.spec.ts`「远端换了身份（RX005）」。
- AC#3：同一集成用例文件「远端在批读之前换了身份…（US-245 AC#3）」；`packages/rx-plugin-sync/src/__tests__/bucketed-pull.spec.ts`「服务端拒绝一仓时保留本机数据，远端重建时报告身份不匹配」。
- AC#4：`bucketed-pull.spec.ts`「入口推迟的远端身份核对（US-245）」（带过滤条件；批读条件不满足，以一页超过 1000 行为代表，与不在主干、快照没拉完同一出口；适配器不分区）；`pull-sync-infos.spec.ts`「pull() 入口推迟的远端身份核对（US-245）」（不全是整仓同步、不支持按区同步）；`pull-repository.spec.ts`「外键环的登记信息查询与推迟的入口核对（US-245）」。`pnpm nx test rx-plugin-sync`。
- AC#5：`packages/rx-plugin-sync/src/__tests__/SyncManager.orchestration.spec.ts`「第一次远端往返在请求里核对时，入口不问远端（US-245）」与「$operation 先核对远端身份，再交给下游」（含 `bulkSync`）；`remote-backend.spec.ts`「入口推迟核对远端身份（US-245）」。
- AC#6：`push-backend-check.spec.ts`「写入核对远端身份的协商（US-245）」与「没协商出能力却收到预期身份」；`SyncManager.orchestration.spec.ts`「适配器不能在请求里核对时照旧进门就问，不读本地绑定」；`push-repository.spec.ts`「适配器不支持写入核对」。
- AC#7：SQL 回归 `push-backend-check` 第 3 段；`push-backend-check.spec.ts`「不带预期身份：请求与从前逐字相同」；Admin 集成用例里按位置调用 `rx_mutations` 的旧写法照常通过。
- AC#8：`push-repository.spec.ts`「有被拒的行：对齐要读远端当前行，那次读取不在请求里核对，落库之前照旧问一次」。
- AC#9：`SyncManager.orchestration.spec.ts`（`pushRepository` 推迟时不调 `bindRemoteBackend`）与 `push-repository.spec.ts`「没有待推送变更时不核对」。
- AC#10：`packages/rx-collaboration/src/server/install.integration.spec.ts`（「安装步骤的升级：平台脚本与换掉的平台函数同一个事务提交……」）；基线 [`install-baseline.json`](../../../packages/rx-collaboration/supabase/install-baseline.json)。
- AC#11：`rx-admin-template/apps/fullstack-e2e/e2e/storefront/checkout.spec.ts`「同步请求预算」与其余结算、购物车用例（`pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --project=storefront --project=storefront-en e2e/storefront/checkout.spec.ts e2e/storefront/cart.spec.ts`）。
- AC#12：[验收记录](US-245-evidence.md#独立安全评审)，评审结论与五条发现的处置。

带日期的运行结果见[验收记录](US-245-evidence.md)。

## 技术笔记

- `p_backend_id` 是 `rx_mutations` 的第八个参数，带默认值；7 参签名删掉，否则两个重载并存，PostgREST 按命名参数选不出唯一的一个（US-038 加第七个参数时同一做法）。不带它的调用照旧解析到新签名。
- `RX004` 已被 `rx_mutations` 内部的延迟外键重试占用，身份不一致用 `RX005`。PostgREST 把它原样交回（HTTP 400、`code`、`details`），适配器认出它，交回 `{ results: [], backendId }`，不当作写入失败重试。
- 适配器只在协商出 `pushBackendCheck` 时才接受 `expectedBackendId`；没协商出却收到时报配置错误，不悄悄丢掉。服务端在连接之后回退到旧 SQL 时，带 `p_backend_id` 的写入收到 `PGRST202`，报配置错误。
- 推迟核对的状态只活在一次入口里：入口结束（成功或失败）就清掉。第一次往返在请求里核对通过之后，同一入口里其余往返按原有规则在落库之前复核。
- 状态查询（待拉数、`checkRepositoryUpdates`）不经入口，照旧自己核对。
- 写完日志之后那次比较有两个前提：服务端事务是 READ COMMITTED（PostgREST 的默认），每条语句取新快照；这批写了日志，持有 `rx_change` 上的锁。整批被拒时没有写日志、也没有业务写入，比较不与 `TRUNCATE` 互斥，由客户端兜底：有被拒的行就要读远端当前行，回执落库之前照旧单独核对。
- 回执证明的是「写入当时属于这个远端」。远端在最后一批之后、回执落库之前被重建时，这批照常记账，改绑之后不重推，与两次同步之间被重建同一口径（`rebindRemoteBackend()` 本来就不重推已推到旧远端的变更）。
- 授权快照的刷新（`rx.grants.refresh()`）不在远端身份核对之内：入口推迟核对时照旧在进门时刷新，与连接时的 `refreshOnConnect` 同一口径。授权跟着调用者走，不跟游标走。

## 实现文件

- `docker/sql/04-rx-utils-functions.sql`、`docker/sql/production/rx-change-grants.sql` — `p_backend_id`、`RX005`、`pushBackendCheck` 与授权
- `packages/rx-adapter-supabase/src/__tests__/supabase-sql-security-regressions.sql`、`run-supabase-sql-security-regressions.sh` — SQL 回归
- `packages/rx/src/rx-adapter.ts` — 契约成员
- `packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts`、`supabase.helpers.ts` — 协商、请求与回执解析
- `packages/rx-plugin-sync/src/SyncManager.ts`、`remote-backend.ts` — 入口推迟核对
- `packages/rx-plugin-sync/src/push-repository.ts` — 推送按回执核对、回执落库前按需复核
- `packages/rx-plugin-sync/src/bucket-exchange.ts`、`bucketed-pull.ts`、`pull.ts`、`pull-repository.ts` — 第一次往返不是批读时补问
- `rx-admin-template/packages/shop-server/src/server/storefront-cart.integration.spec.ts`、`rx-admin-template/apps/fullstack-e2e/e2e/storefront/checkout.spec.ts`、`packages/rx-collaboration/supabase/install-baseline.json` — Admin 请求预算与安装集
- `website/docs/adapters/supabase.md`、`website/docs/migration/supabase-remote-backend.md` — 文档

## References

- [US-244 合并元数据往返](US-244-supabase-sync-metadata-round-trips.md)：本故事承接它阶段 B 的写入一侧与入口核对，写入途中远端重建、新旧客户端与服务端组合、Admin 升级与独立安全评审分别对应本故事 AC#2、#6～#7、#10、#12；不经批读的分区拉取仍是它的候选
- [US-044 推送之后按回执判定要不要立即对账](../core/US-044-skip-reconcile-pull-after-push.md)
- [Storefront 同步与缓存优化计划](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md)
- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
