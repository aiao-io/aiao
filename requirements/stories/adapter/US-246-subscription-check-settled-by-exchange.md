---
id: US-246
title: 订阅之后的待拉校验由订阅之后的整库批读结清：批读等实时订阅有了结局再发，覆盖了就不再统计
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-12-16
updated: 2026-12-16
tags: [adapter, supabase, sync, realtime, performance]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 只动批读的发出时机与订阅之后那次待拉校验的判定；协议、写入、批读的其余语义不变
- [x] Negotiable (可协商): 只在远端协商出批读时生效，不能批读的远端照旧统计
- [x] Valuable (有价值): Storefront 登录后重载 13 或 16 次请求降到 7 次、回访 11 次降到 5 次，并且是定数
- [x] Estimable (可估算): 适配器一个等待方法，同步插件的批读、整库拉取与订阅校验三处，Storefront 一行配置
- [x] Small (小): 一个 PR（与 Admin 请求预算用例同一 PR）
- [x] Testable (可测试): 适配器与同步插件单测、Admin 集成用例、Storefront 全栈请求预算
-->

# 用户故事：订阅之后的待拉校验由整库批读结清

## 作为/我想要/以便

**作为** 用 Supabase 日志同步、启用了主干批读的应用开发者
**我想要** 连上远端之后紧接着的那次整库拉取，顺带结清实时订阅之后的待拉校验
**以便** 每次打开页面不再为「订阅之前攒下了什么」另发 4 次元数据请求

## 背景

实时订阅这一批有了结局之后，适配器经 `syncState.requestPullableRefresh()` 请求补数一遍（US-236）：订阅之前与断线期间攒下的变更，通知听不见。同步插件按各仓库的游标统计待拉数，Supabase 上是 `rx_backend_id`、`rx_entity_sync_infos`、`rx_caller_buckets`、`rx_pending_change_counts` 4 次请求。

打开页面的应用本来就紧接着拉一轮。Storefront 的整库批读（`rx_sync_exchange`，US-245）一次读回全部仓库，可它常在订阅有结局之前就发出，读不到订阅之前的那一段，统计照旧要做；统计开始之后拉取才结算时，统计作废重数，再多 3 次。2026-12-16 全栈实测登录后重载 13 次（60 ms 延迟用例 16 次）、回访 11 次，其中统计 4 次，重数 3 次，两个库连接时的 RLS 自检 2 次。

[Storefront 同步与缓存优化计划 §3.3](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md#33-启动与重连的后续优化已完成根-us-246) 定下的规则：订阅之后才发起、覆盖全部相关范围、所有分页都成功的读取，可以结清同代订阅校验；读取先于订阅时保留一次补查，避免漏掉中间提交。

## 做法

- **批读等订阅有了结局再发。** Supabase 适配器加 `realtimeSettled()`：`connect()`（或换身份）订阅的那一批频道都有了结局（订阅上或失败）、频道被拆掉，或等满 2 秒时完成；没在订阅时立即完成，不会失败。断线重连建出的那一批不让读取等：Realtime 连不上时重连一批接一批，每批都要等到加入超时。这一批有了结局时先请求待拉校验、再放行等着的读取。同步插件的批读先等它，再读本机进度、发出请求。
- **整库批读记下发出的时刻。** 不带仓库过滤的 `pull()` 一次问齐全部能拉取仓库的那次批读，发出之前把这一刻交给 `SyncManager.markCoveringRead()`；这一轮没有失败、没有下一页时，这一刻就是「读到了哪一刻为止」。
- **订阅之后的校验先看有没有覆盖。** 插件接住请求调 `SyncManager.settleSubscriptionCheck()`（原先直接调 `refreshPullableCount()`）。远端能批读时先等正在跑的、或 2 秒内开始的那次拉取：整库批读发在这次请求之后、这一轮又完整结束，就不再统计；否则照常统计。远端不能批读时立即统计，与从前相同。
- **Storefront 不做连接时的 RLS 自检**（`rlsCheck: false`）：自检每次连接各花一次请求，只看表开没开行级安全；安装步骤装完自动跑 `verify-install`，逐表比对行级安全开关与策略（ADMIN-US-281）。管理端的订单库本来就不做自检。

保护不变：

1. 订阅就绪之前发出的读取不结清：等它结束之后照常统计一次。
2. 拉取没拉完（有失败、还有下一页）不结清。
3. 每次重新订阅（断线重连、换身份、频道重新加入）都各请求一次，只认那之后发出的批读。
4. 2 秒内没有整库拉取（只同步购物车的一轮、不自动同步的应用）照常统计，只是晚一点。
5. 等待期间断开（页面关闭、换号重新载入）就不再统计，等着的批读立即放行。

## 范围边界

### In Scope

- Supabase 适配器：`realtimeSettled()`；订阅批次在有了结局与被拆掉时放行等待者。
- 同步插件：批读等订阅；整库批读记下发出时刻；订阅之后的校验先看覆盖；插件接线改到 `settleSubscriptionCheck()`。
- Storefront：两个库不做连接时的 RLS 自检；请求预算用例改数；新增访客的请求预算用例。
- 适配器文档与包说明。

### Out of Scope

- 不经批读的拉取（通用日志拉取、按区拉取）：订阅之后照常统计。
- 统计本身的请求数：4 次并成 1 次要改 `rx_pending_change_counts` 的协议，属于 [US-244](US-244-supabase-sync-metadata-round-trips.md) 阶段 B 一类的服务端合约变更。
- 协议探测、订阅前查分区、取购物车密钥这几次请求。
- 管理端三端：不启用批读，行为不变。

## 验收标准

| #   | 前置条件                                                              | 操作                                   | 预期结果                                                                                                        | 状态 |
| --- | --------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 启用批读；`connect()` 或换身份订阅的这一批还没有结局                  | 整库拉取或按仓库拉取                   | 批读等这一批都有了结局（订阅上或失败）才发出；频道被拆掉时立即放行；最多等 2 秒；断线重连建出的那一批不等       | ✅   |
| 2   | 同 AC#1；订阅之后发出的整库批读完整结束                               | 订阅之后的待拉校验                     | 不统计，不发 `rx_backend_id`、`rx_entity_sync_infos`、`rx_caller_buckets`、`rx_pending_change_counts`           | ✅   |
| 3   | 批读发在校验请求之前；或这一轮整库拉取有失败、还有下一页              | 订阅之后的待拉校验                     | 等这次拉取结束，照常统计一次                                                                                    | ✅   |
| 4   | 校验请求时没有拉取                                                    | 2 秒内开始整库拉取；或 2 秒内没有      | 前者完整结束就不统计；后者照常统计                                                                              | ✅   |
| 5   | 远端不能批读（没协商出 `bucketExchange`，或适配器不支持）             | 订阅之后的待拉校验                     | 立即统计，与从前相同                                                                                            | ✅   |
| 6   | 上一次订阅已经由批读结清                                              | 重新订阅之后的校验                     | 只认那之后发出的批读，没有就照常统计                                                                            | ✅   |
| 7   | 校验正在等拉取                                                        | 断开                                   | 不再统计                                                                                                        | ✅   |
| 8   | Storefront 全栈：普通用户、单工作台编辑者、每次 RPC 加 60 ms 的编辑者 | 登录后重载、加购、同步结束后结算、回访 | 登录后重载 7 次、加购 3 次、结算 3 次、回访 5 次，三种账号与延迟都是同一序列；没有 RLS 自检，没有订阅之后的统计 | ✅   |
| 9   | Storefront 访客                                                       | 首次打开、重载                         | 首次打开 3 次（协议探测、远端身份、批读），重载 2 次（协议探测、批读）                                          | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1：`packages/rx-adapter-supabase/src/__tests__/review-regressions.spec.ts`「等这一批频道有了结局：realtimeSettled（US-246）」六条（结局之前不完成且待拉校验请求在前、订阅失败也放行、没在订阅时立即完成、断开时放行、断线重连那一批不等、最多两秒）；`packages/rx-plugin-sync/src/__tests__/bucketed-pull.spec.ts`「批读等订阅有了结局再发（US-246）」。
- AC#2～AC#7：`packages/rx-plugin-sync/src/__tests__/SyncManager.orchestration.spec.ts`「订阅有了结局之后的待拉校验（US-246）」逐条对应；`plugin.spec.ts` 的接线用例改到 `settleSubscriptionCheck()`。`pnpm nx test rx-plugin-sync`。
- AC#2（真实 SQL）：`rx-admin-template/packages/collaboration/src/server/storefront-cart.integration.spec.ts`「连上之后整库拉取一轮：批读等订阅有了结局再发，覆盖了订阅之前的变更，订阅之后不再统计（US-246）」，`pnpm nx run admin-collaboration:test-integration`。同一文件的请求预算用例改为等 `settleSubscriptionCheck()`：只同步购物车的一轮没有整库拉取覆盖，校验等满 2 秒照常统计（AC#4 的后一半）。
- AC#8：`rx-admin-template/packages/collaboration/e2e/storefront/checkout.spec.ts`「同步请求预算」三条，逐段断言完整请求序列；打开与回访之后各多等 2.5 秒再收请求，覆盖失效时迟到的统计也记在这一段里。
- AC#9：`rx-admin-template/packages/collaboration/e2e/storefront/catalog.spec.ts`「同步请求预算 · 访客首次打开与重载」。

带日期的运行结果见[验收记录](US-246-evidence.md)。

## 技术笔记

- 先后用 `SyncManager` 自己的刻度比，不用时间：校验请求与批读发出各取一刻。适配器在这一批有了结局时先请求校验、再完成 `realtimeSettled()`，同步插件的批读在它之后才取刻度，所以「批读在请求之后」只取决于批读等没等到这一批的结局。
- 批读先等订阅、再读本机进度：等的期间别的标签页可能已经推进了进度，读进度放在等待之后，请求里的游标更新。
- 2 秒是两处上限：批读最多等订阅 2 秒（频道正常时几十毫秒，Realtime 连不上时频道要等客户端自己的加入超时），订阅之后的校验最多等 2 秒拉取开始。等满都只是退回原来的做法：批读照常发出，校验照常统计。Realtime 一直连不上时只有打开那一次最多多等 2 秒；之后的重连批次不让读取等，它们没有订阅上也不会请求校验。
- `settleSubscriptionCheck()` 只接订阅之后的请求；应用显式调用的 `refreshPullableCount()` 行为不变，不等拉取。
- 「整库」指不带仓库过滤的 `pull()` 用一次批读问齐了全部能拉取的仓库；按仓库拉取（只同步购物车的一轮）只覆盖一个仓库，不结清。
- 订阅之后的校验结清时不动待拉数：那次拉取已经按自己的覆盖范围结算过，之后到达的通知照常累计。

## 实现文件

- `packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts`、`supabase.helpers.ts` — `realtimeSettled()`，订阅批次的结局与放弃
- `packages/rx-plugin-sync/src/bucket-exchange.ts` — 批读等订阅，发出之前交出时刻
- `packages/rx-plugin-sync/src/pull.ts` — 整库批读交出时刻
- `packages/rx-plugin-sync/src/SyncManager.ts` — `markCoveringRead()`、`settleSubscriptionCheck()`，整库拉取完整结束时记下覆盖到的时刻
- `packages/rx-plugin-sync/src/plugin.ts` — 接线
- `rx-admin-template/apps/storefront/src/app/data/databases.ts` — 两个库不做连接时的 RLS 自检
- `rx-admin-template/packages/collaboration/src/server/storefront-cart.integration.spec.ts`、`rx-admin-template/packages/collaboration/e2e/storefront/checkout.spec.ts`、`catalog.spec.ts` — 请求预算
- `website/docs/adapters/supabase.md`、`packages/rx-adapter-supabase/README.md`、`packages/rx-plugin-sync/README.md` — 文档

## References

- [US-236 同步状态统计合并请求](US-236-supabase-sync-status-batching.md)：一批频道只请求一次重算
- [US-245 远端身份核对并进请求](US-245-supabase-backend-check-in-request.md)：批读在请求里核对远端身份
- [US-244 合并元数据往返](US-244-supabase-sync-metadata-round-trips.md)：统计本身的请求数仍是它的范围
- [Storefront 同步与缓存优化计划](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md)
- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
