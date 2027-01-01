---
id: ADMIN-US-293
title: 商城的服务端归模板
status: In Progress
priority: High
epic: ADMIN-EPIC-012
created: 2026-12-31
updated: 2027-01-01
tags: [admin, storefront, orders, install, packaging]
dependsOn: [ADMIN-US-291]
capabilities: [rx:US-344]
---

# 用户故事：商城的服务端归模板

## 作为/我想要/以便

**作为** 拿模板做自己产品的开发者
**我想要** 商品目录、订单与购物车的服务端代码和模板的其他部分放在一起
**以便** 改业务不用动协作包，换成自己的业务时也知道该改哪里

## 范围边界

### In Scope

- 商城的 6 份迁移、安装基线、回滚说明、目录服务、集成用例、夹具与基准搬进模板的 `packages/`
- 目录服务是模板自己的一个小服务，有 Node 与 Edge 两个入口；用户端改用它的地址
- 开发环境、部署、发布清单、误授权演练都带上模板的迁移
- 商城的升级用例不依赖 git 标签

### Out of Scope

- 协作包的安装程序怎么接受应用的迁移：归平台 [US-344](../../../../requirements/stories/collaboration/US-344-application-migrations-in-collaboration-install.md)
- 改商城的行为、界面文案或数据结构

## 验收标准

| #   | 前置条件                          | 操作                                           | 预期结果                                                                                                           | 状态 |
| --- | --------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 用户端已部署，Node 与 Edge 各一次 | 访问商品目录的清单与快照                       | 状态码、内容与响应头和搬家前一样；协作包的入口对原来的地址和对任何不认识的地址一样答复：没带令牌 401，带了令牌 409 | ⚠️   |
| 2   | 搬家前后的用例清单                | 逐条比对标题                                   | 一条不少；改名、拆分的在 PR 里列出                                                                                 | ⬜   |
| 3   | 没有任何 git 标签的检出           | 跑商城的升级用例                               | 全部执行，没有跳过；故意漏掉一个函数替换时变红                                                                     | ⬜   |
| 4   | 改动一份商城迁移                  | 部署，再做回滚演练                             | 发布清单是 7 份团队 SQL、21 份协作包迁移、6 份商城迁移；回滚时列出改过的那一份                                     | ⬜   |
| 5   | 订单表被误授权                    | 跑误授权演练                                   | 只读成员与访客写不进；按部署手册恢复之后，误授的权限全部收回                                                       | ⬜   |
| 6   | 干净环境                          | 跑三端全栈（含英文）、用户端、全流程与部署验收 | 全绿                                                                                                               | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1（⚠️，前半句的代码做完，部署之后的验收还没跑；后半句留给下一个 PR）：目录服务搬进了 [`packages/shop-server`](../../../packages/shop-server/src/service.ts)，用户端、开发环境、全栈用例与部署脚本都改用它。
  - 与搬家前一样：[`parity.spec.ts`](../../../packages/shop-server/src/parity.spec.ts) 把同一个请求同时交给协作包原来的接口与新服务，逐项比对状态、内容、响应头与发给上游的请求，Node 与 Edge 两个入口各一遍。协作包的接口删掉时这份用例一起删。
  - 与搬家前不同、有意收紧的，列在同一份用例里：地址逐字匹配，末尾多斜杠或写成百分号编码的从 200 改为 404；GET 与预检之外的方法（HEAD、POST、DELETE）不带令牌时从 401 改为 404。
  - 每种状态与缓存头：[`service.spec.ts`](../../../packages/shop-server/src/service.spec.ts)，两个入口各跑一遍 US-248 的全部用例。Node 入口经真实 HTTP 的在 [`server.spec.ts`](../../../packages/shop-server/src/server.spec.ts)，打好的两份产物在 [`edge.spec.ts`](../../../packages/shop-server/src/edge.spec.ts)。
  - 在 Edge Runtime 里经站点的地址访问：[`shop-service.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/shop-service.spec.ts)，带 `@edge`，PR 的 CI 在 `e2e-edge` 里跑，要 Docker。部署流水线在切换前后经 nginx 取一次清单，取不到或丢了共享缓存的头就失败（`checkStorefront`，[`storefront.spec.mjs`](../../../deploy/scripts/storefront.spec.mjs)）；整条流水线由手动触发的部署验收跑。
  - 复验：`pnpm nx run rx-admin-template-shop-server:test`。

还没做的：

- AC#1 的前半句：用户端部署之后 Node 与 Edge 各验一次。现在的证据是单元用例与打好的产物，部署验收还没有跑过带商城服务的一遍。
- AC#1 的后半句：协作包的两条路由下一个 PR 才删。标准原来写的是答 404，已改定：协作服务对不认识的地址一向没带令牌答 401、带了令牌答 409，不为这两个地址单独破例。
- AC#2～AC#6 归拆分计划的 T14。

## 技术笔记

做法见[拆分计划](../../plans/standalone-repository-tasks.md)的 T11 与 T14。搬走的用例只经协作包的测试入口引用它的内部函数，不新增相对路径。

## 实现文件

- `rx-admin-template/packages/shop-server/` — 目录服务：`src/catalog.ts` 读公开目录，`src/handler.ts` 两个接口，`src/service.ts` 按环境装配，`src/server.ts` 与 `src/edge.ts` 两个入口
- `rx-admin-template/packages/orders/` — 订单包
- `rx-admin-template/apps/storefront/app.config.json`、`proxy.conf.cjs` — 目录服务的地址与开发代理
- `rx-admin-template/scripts/dev/shop.mjs` — 本地开发的目录服务
- `rx-admin-template/deploy/` — 部署、发布清单与回滚
- `packages/rx-collaboration/` — 搬走的源文件

## References

- [D-60](../../decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)
- [ADMIN-EPIC-012](../../epics/ADMIN-EPIC-012.md)
