---
id: US-248
title: 公开目录按版本共享快照：访客先看版本清单，本机已是最新就不发请求，第一次打开取能被 CDN 缓存的快照
status: Done
priority: Medium
epic: epic-015-identity-scoped-sync
created: 2026-12-16
updated: 2027-01-01
tags: [adapter, supabase, sync, cache, performance]
---

<!--
INVEST 检查清单:
- [x] Independent (独立): 适配器一个可选的读取来源；不配置时批读与从前相同
- [x] Negotiable (可协商): 只用于公开分区的批读与匿名调用者，清单对不上时照常批读
- [x] Valuable (有价值): 访客重载与登录用户的每一轮都省掉公开目录的批读；第一次打开的快照由 CDN 共享，不再每个访客各读一遍数据库
- [x] Estimable (可估算): 适配器一个选项与读取前的分支，Admin 命令入口两个只读接口，用户端一个读取来源与一行配置
- [x] Small (小): 与 US-044、US-247 同一个 PR（Storefront 同步优化 P6～P8）
- [x] Testable (可测试): 适配器、命令入口与用户端单测，Storefront 全栈请求预算
-->

# 用户故事：公开目录按版本共享快照

## 作为/我想要/以便

**作为** 有公开商品目录、访客不登录就能看的应用开发者
**我想要** 访客的本机库先看一份能被 CDN 缓存的版本清单，第一次打开取按版本共享的快照
**以便** 目录没变时不发请求，第一次打开的访客不再各自让数据库读一遍整个目录

## 背景

访客库经批读（`rx_sync_exchange`，`bucketExchange: 'public'`）同步公开目录。目录绝大多数时候没变，可每次打开、前台定时、结算之前都要发一次批读；登录的用户也带着访客库，每一轮同样发一次。第一次打开的访客各读一遍整个目录的快照。

[Storefront 计划 §7](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md#7-p8--公开商品按发布版本共享缓存已交付根-us-248) 原定等一周基线再决定。owner 随后定下 P6～P8 一起实现，清单在共享缓存里最多陈旧 30 秒，浏览器不另外缓存。

## 做法

- **版本**：公开目录在公开分区的日志水位（`rx_bucket_snapshot_point`，主干）。目录的任何发布、下架、改价都会写日志，水位随之前进；快照的起点就是同一个水位，导入之后从它接着拉增量。不另设发布版本，也不靠文件生成时间。
- **适配器选项** `publicSnapshot`（`SupabasePublicSnapshotSource`：`manifest()` 与 `snapshot(namespace, entity, version)`），只在 `bucketExchange: 'public'` 且调用者匿名时使用。批读公开分区之前先取清单：
  - 清单的远端身份不是本机绑定的那一个，或清单没有这个实体：照常批读（远端身份以批读为准）；
  - 本机游标不小于清单的版本：交回空的 `changes` 页，不发请求；
  - 本机还没有快照（游标为空）：取清单版本的快照（请求带着远端身份与这次批读的每页行数），按批读的规则校验之后交回，不发批读；快照的远端身份不符或形状不对时报 `SupabaseDataError`；
  - 清单的形状不对（没有远端身份或版本表、版本不是非负整数）：报 `SupabaseDataError`，不当成「没有变化」；
  - 本机游标落后于清单：照常批读，从游标拉增量（下架的商品由此删掉）；
  - 清单或快照取不到：错误原样抛出，这一轮按暂时连不上处理，本机已有的目录照常显示，不换成别的读法。
  - 登录的调用者照常按自己的身份批读：共享快照是匿名调用者看到的那一份，行级安全与列权限可能不同。
- **Admin 命令入口**（Node 与 Edge Function 共用）：两个不要求令牌的只读接口，以公开密钥经 PostgREST 读，与访客自己读到的完全相同，不碰服务端密钥；地址用入口自己访问 Supabase 的那一个（`SUPABASE_URL`），不是下发给浏览器的地址。
  - `GET /catalog/manifest`：`{ backendId, versions: { 'public:PublishedCatalogItem': <水位> } }`，`Cache-Control: public, max-age=0, s-maxage=30`。
  - `GET /catalog/snapshot?backend=<远端身份>&version=<水位>&limit=<每页行数>`：带着请求里的远端身份批读快照首页（一次请求），答 `{ backendId, version, page }`。地址里有远端身份，远端重建之后同一个版本号是另一个地址。版本与请求的相同时 `public, max-age=31536000, s-maxage=3600, immutable`；请求之后又发布过时交回更新的快照、不缓存（`no-store`）；远端身份不是现在的回 409；参数缺了、多了、写法不规范（版本只认十进制规范写法）或超出范围回 409；上游 5xx、429、连不上或超时（10 秒）回 503 与 `Retry-After: 1`；上游答别的非 2xx（公开密钥不对、函数没部署）按内部错误回 500 并上报。错误都不缓存。
  - 两个地址都带 `Vary: Origin`：共享缓存按来源分开存，不带 Origin 的请求存下的那一份不会交给跨源的浏览器。
- **模板的商城服务**（2027-01-01 起）：Admin 模板把这两个接口搬进了自己的 `packages/shop-server`（[ADMIN-US-293](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-293-shop-server-in-template.md)），状态、内容与响应头和上面写的一样。Admin 命令入口里的两个留到下一个 PR 删。
- **用户端**：`app.config.json` 的 `catalogPath`（`/shop-api/catalog`，与公开配置同一个源），访客库的适配器配上 `catalogSnapshotSource(catalogPath)`。离线外壳不接管这两个地址，由 HTTP 缓存处理。

**陈旧与清除。** 清单在 CDN 上最多 30 秒，加上访客自己的定时（60 秒），新上架与改价最晚约 90 秒出现在已打开的页面上；结算由服务端按当前售价裁决，不受影响。同一个版本的快照内容不会变，浏览器可以一直用；共享缓存只存 1 小时，商品下架之后，旧版本的快照地址在 CDN 上最多还能取到 1 小时。快照只有匿名调用者读得到的行与列：PostgREST 按 `anon` 的行级安全与列权限读出，不含内部价格、成员或个人数据。

## 范围边界

### In Scope

- 适配器的 `publicSnapshot` 选项与读取前的分支，导出 `SupabasePublicSnapshotSource`、`SupabasePublicSnapshotManifest`、`SupabasePublicSnapshot`。
- Admin 命令入口的两个接口与缓存头，英文词条。
- 用户端的读取来源、配置项与请求预算用例改数。

### Out of Scope

- 快照首页之外的续页：超过一页（1000 行）的目录照常经 `rx_pull_bucket_snapshot` 续拉。
- CDN 的清除接口：共享缓存的时长已经限定了旧版本的可访问期限，不主动清除。
- 登录用户的个人分区、工作台数据：始终在各自的认证上下文里读。

## 验收标准

| #   | 前置条件                                                                     | 操作                                             | 预期结果                                                                                                                                                               | 状态 |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 访客库配了 `publicSnapshot`；本机游标不小于清单的版本                        | 拉取公开目录                                     | 交回空的 `changes` 页，不发批读，不取快照                                                                                                                              | ✅   |
| 2   | 同上；本机还没有快照                                                         | 拉取公开目录                                     | 取清单版本的快照，按批读的规则校验之后落库，不发批读                                                                                                                   | ✅   |
| 3   | 本机游标落后于清单；或清单没有这个实体；或清单的远端身份不是本机绑定的那一个 | 拉取公开目录                                     | 照常批读                                                                                                                                                               | ✅   |
| 4   | 调用者已登录；或没配置 `publicSnapshot`                                      | 拉取公开分区                                     | 照常批读，不取清单                                                                                                                                                     | ✅   |
| 5   | 快照的远端身份不符或形状不对；或清单取不到                                   | 拉取公开目录                                     | 前者报 `SupabaseDataError`，后者原样抛出；都不发批读                                                                                                                   | ✅   |
| 6   | 命令入口装配了公开目录                                                       | 不带令牌 `GET /catalog/manifest`                 | 以公开密钥经入口自己的 Supabase 地址读远端身份与水位；`Cache-Control: public, max-age=0, s-maxage=30`                                                                  | ✅   |
| 7   | 同上                                                                         | `GET /catalog/snapshot?backend=&version=&limit=` | 版本相同时交回快照、浏览器长期缓存、共享缓存 1 小时；版本已前进时交回新的、不缓存；远端身份不对或参数不合规 409；上游不可用 503；上游配置错误 500 并上报；错误都不缓存 | ✅   |
| 8   | 命令入口没装配公开目录                                                       | 请求这两个地址                                   | 没有这两个接口，照常要求令牌                                                                                                                                           | ✅   |
| 9   | Storefront 访客                                                              | 第一次打开、重载                                 | 第一次打开：协议探测、远端身份、清单、快照，没有批读；重载：协议探测、清单，没有批读                                                                                   | ✅   |
| 10  | Storefront 登录的用户，同步过一轮                                            | 登录后重载、结算、回访                           | 访客库每一轮只取清单，不发批读                                                                                                                                         | ✅   |
| 11  | 清单的版本是负数、小数或不是数字，或清单没有远端身份、版本表                 | 拉取公开目录                                     | 报 `SupabaseDataError`，不当成「没有变化」，不发批读                                                                                                                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～AC#5、AC#11：`packages/rx-adapter-supabase/src/__tests__/public-snapshot.spec.ts`「公开分区按版本共享快照（US-248）」逐条对应。`pnpm nx run rx-adapter-supabase:test`。
- AC#6～AC#8：`packages/rx-collaboration/src/server/handler.spec.ts`「公开目录的版本清单与共享快照（US-248）」。`pnpm nx run rx-collaboration:test`。
- AC#6、AC#7 在商城服务上：`rx-admin-template/packages/shop-server/src/service.spec.ts`「公开目录的版本清单与共享快照（US-248）」，Node 与 Edge 两个入口各一遍。命令入口的接口删掉之后，这两条与 AC#8 由它接替。`pnpm nx run rx-admin-template-shop-server:test`。
- 用户端的读取来源：`rx-admin-template/apps/storefront/src/app/data/catalog-snapshot.spec.ts`；访客库配上它：`storefront.spec.ts`；离线外壳不接管：`offline-shell.spec.ts`。`pnpm nx run rx-admin-template-storefront:test`。
- AC#9：`rx-admin-template/apps/fullstack-e2e/e2e/storefront/catalog.spec.ts`「同步请求预算 · 访客首次打开与重载」。
- AC#10：`rx-admin-template/apps/fullstack-e2e/e2e/storefront/checkout.spec.ts`「同步请求预算」。

带日期的运行结果见[验收记录](US-247-evidence.md)。

## 技术笔记

- 空的 `changes` 页让同步插件照常结算这一轮：没有失败、没有下一页，整库读取的时刻照常记下（US-246）。
- 快照比清单新（清单陈旧的那 30 秒里又发布过）时照收：快照自带起点，游标落在更新的水位上；之后的清单不会比它新，下一轮照样不发请求。
- 清单与快照都带远端身份：远端重建之后清单对不上本机绑定的身份，照常批读，由批读报远端已重建（US-245）。

## 实现文件

- `packages/rx-adapter-supabase/src/supabase.interface.ts`、`AiaoRxAdapterSupabase.ts` — 选项与读取前的分支
- `packages/rx-collaboration/src/server/catalog-snapshot.ts`、`handler.ts`、`runtime.ts`、`src/messages.ts` — 两个接口、装配与英文词条
- `rx-admin-template/packages/shop-server/src/` — 模板自己的两个接口
- `rx-admin-template/apps/storefront/src/app/data/catalog-snapshot.ts`、`databases.ts`、`storefront.ts`、`app.config.json`、`app-config.types.ts` — 用户端
- `rx-admin-template/apps/fullstack-e2e/e2e/storefront/catalog.spec.ts`、`checkout.spec.ts` — 请求预算

## References

- [US-245 远端身份核对并进请求](US-245-supabase-backend-check-in-request.md)
- [US-246 订阅之后的待拉校验由批读结清](US-246-subscription-check-settled-by-exchange.md)
- [Storefront 同步与缓存优化计划](../../../rx-admin-template/requirements/plans/storefront-sync-optimization.md)
- [epic-015 按身份授权的同步与本机数据隔离](../../epics/epic-015-identity-scoped-sync.md)
