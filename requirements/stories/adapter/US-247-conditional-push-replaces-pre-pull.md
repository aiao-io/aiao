---
id: US-247
title: 条件写入代替推前读取：远端在本机游标之后有别的客户端的改动时一行不写、交回那一段，本机裁决之后再推
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-12-16
updated: 2026-12-26
tags: [adapter, supabase, sync, push, concurrency, performance]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 只加推送的一个选项与服务端的条件分支；不带条件的推送与从前相同
- [x] Negotiable (可协商): 只在远端能写入并读取（US-044）、能批读、本机快照已拉完时生效，否则照原来的先拉后推
- [x] Valuable (有价值): Admin 用户端加购一轮从 3 个请求降到 1 个；两台设备并发时多一个请求，仍按编辑时刻收敛
- [x] Estimable (可估算): SQL 一个分支与分区锁、同步插件一个推送选项与冲突循环、结算命令一行锁、用户端一行调用
- [x] Small (小): 与 US-044、US-248 同一个 PR（Storefront 同步优化 P6～P8）
- [x] Testable (可测试): 同步插件与适配器单测、Admin 真实 SQL 双连接交错用例、Storefront 全栈请求预算
-->

# 用户故事：条件写入代替推前读取

## 作为/我想要/以便

**作为** 用分区同步直写实体的应用开发者
**我想要** 推送只在远端没有别人的新改动时才写，有的话把那一段交回来
**以便** 平常一个请求写完，两台设备并发时仍按编辑时刻收敛，不靠每次先拉一遍

## 背景

推送入口按行标识插入或覆盖，不比编辑时刻。两台设备离线改同一行时，要留下编辑时刻靠后的那一次（ADMIN-US-285 AC#4），所以 Admin 用户端每次推送之前先拉一次购物车：拉取时平台按编辑时刻裁决（`LWWConflictResolver`），本机的改动更早就被远端取代、不再推送。推后对账由 [US-044](../core/US-044-skip-reconcile-pull-after-push.md) 并进写入请求之后，加购一轮还剩推前读与写入两个请求，绝大多数时候推前读什么都读不到。

[Storefront 计划 §6](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md#6-p7--用版本条件写入减少推前往返已交付根-us-247) 列了条件写入的前提：版本比较、写入、日志追加与回执在同一个事务；先查水位再写有竞争窗口；购物车写入与结算清空要参与同一个并发约束，并用双连接交错验证锁顺序。owner 随后定下 P6～P8 一起实现。

## 做法

- **服务端**（`rx_mutations_reconcile` 的 `p_conditional`，US-044 的同一个函数）：拿锁之前先核对请求（范围、每页行数、游标与分区，见 US-044），分区按服务端登记推出来，登录用户只能是 `user:<自己>`。按推出来的分区取事务级咨询锁（键是 `hashtext('rx_bucket')` 与分区名，按分区名排序依次取），再看每个范围在游标之后有没有别的客户端写的日志：按日志的 `clientId` 认（`p_changes` 第一条的 `clientId`，没有就报错），本客户端早先推上去的不算。有就一行不写，应答 `{ conflict: true, exchange }`，`exchange` 是从游标读起的那一页；没有才写，写完照 US-044 读一页。比较、写入、日志追加与回执都在同一个事务里，不先查水位再写；判定要求读已提交隔离级别，别的级别报错。
- **清空同一分区的命令取同一把锁**：Admin 的结算 `storefront_place_order` 在 `admin-checkout:<用户>` 之后、写订单拿日志锁之前取本人分区 `user:<用户>` 的锁。结算与条件写入因此对同一个账号串行：条件写入在锁上等结算提交，拿到锁时看得到结算删掉的购物车行，判为有别人的改动。
- **契约与同步插件**：`pushRepository(namespace, entity, { conditional: true })`（`PushRepositoryOptions.conditional`，默认 `false`）。能做条件写入的前提是：适配器 `supportsMergeReconcile` 与 `supportsExpectedBackendId` 都为真、这个仓库走批读、本机有进度且快照已拉完、不级联（`includeRelated: false`）。
  - 写成了：一个请求，回执照常落库，带回的那一页暂存（US-044）。
  - 远端有别的改动（`remote`）：一行没写、回执与水位不动；拉这个仓库（用暂存的那一页，不再请求），按编辑时刻裁决之后再带条件推一次。连着 2 次撞上就照常推送（不带条件），那时已经拉过，等于原来的先拉后推。
  - 做不了条件写入（`ineligible`）：拉一次，再照常推送。
  - 途中的拉取有仓库失败：停下抛出，没经过裁决的改动不推。先拉下来的改动改写了本地数据时，即使这次一行没推上去也清空撤销历史。
  - 分成多批时只有第一批带条件；每一批都带回读取，暂存的是最后一批写完之后的那一段。
- **Admin 用户端**：`#pushCart` 改为 `pushRepository('public', 'CartItem', { includeRelated: false, conditional: true })`，不再自己先拉。

**锁顺序。** 条件写入：分区锁 → 业务行与 `admin-cart:<用户>` → 日志追加锁。结算：`admin-checkout:<用户>` → 分区锁 → 订单与日志追加锁。两者都在拿任何行锁与日志锁之前先拿分区锁，`admin-checkout` 只有结算自己拿，所以不会互锁。不带条件的推送不拿分区锁，它与条件写入、结算之间仍是改动之前的锁顺序（行锁 → `admin-cart` → 日志锁）。

## 范围边界

### In Scope

- `rx_mutations_reconcile` 的条件分支与分区锁。
- 契约 `PushRepositoryOptions.conditional`；同步插件的条件推送、冲突之后的拉取与重推、做不了时照原来的先拉后推。
- Admin：结算取分区锁；用户端改用条件推送；请求预算与双连接交错用例。

### Out of Scope

- 不带条件的推送与直接写表：不参与分区锁，窗口与改动之前相同（推前拉取之后、推送之前落库的别处改动，照旧按行标识覆盖）。
- 级联推送（`includeRelated: true`）：一次推多个仓库，条件只能覆盖一个范围，照原来的先拉后推。
- 推送之外的写入路径（服务端命令）：要参与就取同一把分区锁，由应用决定。

## 验收标准

| #   | 前置条件                                                                                                             | 操作                                       | 预期结果                                                                                               | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 远端能写入并读取、能批读，本机快照已拉完，游标之后远端没有别的客户端的改动                                           | `pushRepository(…, { conditional: true })` | 一个请求写完（`p_conditional` 为真，带本机游标）；回执照常落库，带回的那一页暂存；不先拉               | ✅   |
| 2   | 游标之后远端有别的客户端的改动                                                                                       | 条件推送                                   | 一行不写，回执与水位不动；用交回的那一页拉取落库、按编辑时刻裁决，再带条件推一次                       | ✅   |
| 3   | 本机没有进度、快照没拉完、远端不能写入并读取、不能批读，或要级联推送                                                 | 条件推送                                   | 不发条件写入；拉这个仓库一次，再照常推送                                                               | ✅   |
| 4   | 连着两次撞上远端的新改动                                                                                             | 条件推送                                   | 拉过之后照常推送，不再带条件                                                                           | ✅   |
| 5   | 途中的拉取有仓库失败                                                                                                 | 条件推送                                   | 停下抛出那个失败，没经过裁决的改动不推                                                                 | ✅   |
| 6   | 同一账号两台设备各改同一行：B 先改先联网，A 后改，A 的游标落在 B 的改动之前                                          | A 条件推送                                 | 第一次一行不写，第二次写成，共两个请求；两台设备与服务端都是编辑时刻靠后的 A 的数量                    | ✅   |
| 7   | 一个命令像结算那样拿着本人分区的锁、删掉购物车的一行、停在提交之前；本机改了那一行的数量                             | 条件推送，随后命令提交                     | 推送在锁上等着、没写；命令提交之后判为有别人的改动，落库裁决再推，被删的行按被拒回到云端，不会被写回去 | ✅   |
| 8   | 一个连接拿着本人分区的锁                                                                                             | 结算                                       | 结算等它提交之后照常完成，购物车清空                                                                   | ✅   |
| 9   | Admin 用户端，同步过一轮；普通用户与有一个、三个可读工作台的账号                                                     | 加购一轮                                   | 一个请求（`rx_mutations_reconcile`）；全栈请求预算的加购段只有它                                       | ✅   |
| 10  | 请求里写别人的分区、范围超过 4 个、每页超过 100 行、游标为空，或带条件却没有客户端标识；另一个连接正拿着那个分区的锁 | 调用 `rx_mutations_reconcile`              | 拿锁之前报 `22023`，不陪着等那把锁，一行不写                                                           | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

AC#3 里「远端不能写入并读取、不能批读」是没升级的服务端 SQL 才有的情形，在 0.1.0 仍然先拉后推。之后由 [US-250](./US-250-server-written-change-log.md) 阶段 D 接替：从带阶段 D 的之后的版本起（计划中，哪一版还没定），客户端连到它就拒绝同步。其余几种照旧先拉后推。

验收证据：

- AC#1～AC#5：`packages/rx-plugin-sync/src/__tests__/SyncManager.orchestration.spec.ts`「条件推送（US-247）」逐条对应；`push-repository.spec.ts`「条件推送（US-247）」（写入带着游标与条件、没写时水位不动、做不了时交回 `ineligible`、多批只有第一批带条件）。`pnpm nx test rx-plugin-sync`。
- AC#1、AC#2（适配器）：`packages/rx-adapter-supabase/src/__tests__/merge-reconcile.spec.ts`「mergeChanges 带回读取（US-044）、做条件写入（US-247）」。
- AC#2（真实 SQL）：`rx-admin-template/packages/shop-server/src/server/storefront-cart.integration.spec.ts`「写入带回的读取从游标起：游标之后另一台设备的改动在那一页里（p_conditional = true，US-247）」。
- AC#6、AC#7、AC#9：同一文件「另一台设备在本机游标之后改过购物车…（US-247）」「清空同一个分区的命令拿着分区锁时…（US-247）」「有 %i 个可读工作台的账号：条件推送的一轮只有一个请求…（US-247）」。`pnpm nx run rx-admin-template-shop-server:test-integration`。
- AC#8：`rx-admin-template/packages/shop-server/src/server/storefront.integration.spec.ts`「结算先取本人分区的写锁（与平台条件写入同一把，US-247）…」。
- AC#10：`storefront-cart.integration.spec.ts`「条件写入的请求不合规（…）：拿锁之前报 22023，一行不写（US-247）」五条；同步插件里「判定能做条件写入之后、写入之前本地绑定的远端身份没了：报内部错误，不改成普通推送」。
- AC#9（全栈）：`rx-admin-template/apps/fullstack-e2e/e2e/storefront/checkout.spec.ts`「同步请求预算」。

带日期的运行结果见[验收记录](US-247-evidence.md)。

## 技术笔记

- 别的客户端按日志的 `clientId` 认：本客户端上一轮推上去、还没拉回的改动不算冲突，所以连续两轮加购不会互相挡。写入重试（网关超时之后重发同一批）同理：第一次其实已经写进去时，重发看到的是自己的日志，照常按幂等键交回第一次的回执。
- 分区锁是事务级咨询锁，按分区名排序依次取，同一个请求里的多个分区不会与另一个条件写入交叉等待。锁的是服务端推出来的分区，请求里写别人的分区、或塞一堆分区名都拿不到锁（独立安全评审）。
- 条件写入不是授权边界：调用方可以不带条件，也可以直接调 `rx_mutations`，安全边界仍是 RLS。它保证的是参与者之间的先后。
- 冲突时交回的那一页与写成时一样经 US-044 的暂存给拉取用，所以撞上一次只多一个请求。
- 用户端的推后拉取（`#cartRound` 的再拉一次购物车）用的是带回的那一页；完整的一轮（`#userRound`）读购物车与订单两个仓库，范围对不上暂存，照常批读。

## 实现文件

- `docker/sql/04-rx-utils-functions.sql` — `rx_mutations_reconcile` 的条件分支与分区锁
- `packages/rx/src/sync-contract/VersionManager.interface.ts` — `PushRepositoryOptions.conditional`
- `packages/rx-plugin-sync/src/push-repository.ts` — 条件读取范围、按批带条件、`remote` / `ineligible`
- `packages/rx-plugin-sync/src/SyncManager.ts` — 冲突之后的拉取与重推
- `rx-admin-template/packages/shop-server/shop/migrations/202612130286_storefront_checkout.sql` — 结算取本人分区的锁
- `rx-admin-template/apps/storefront/src/app/storefront.ts` — 购物车改用条件推送
- `website/docs/adapters/supabase.md`、`website/docs/collaboration/sync.md`、`packages/rx-plugin-sync/README.md`、`packages/rx-adapter-supabase/README.md` — 文档

## References

- [US-044 推送请求带回对账读取](../core/US-044-skip-reconcile-pull-after-push.md)：条件写入用的是同一个函数，冲突时交回的那一页同样暂存
- [US-245 远端身份核对并进请求](US-245-supabase-backend-check-in-request.md)
- [Storefront 同步与缓存优化计划](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md)
- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
