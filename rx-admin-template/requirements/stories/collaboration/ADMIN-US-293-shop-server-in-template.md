---
id: ADMIN-US-293
title: 商城的服务端归模板
status: In Progress
priority: High
epic: ADMIN-EPIC-012
created: 2026-12-31
updated: 2027-01-02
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
| 2   | 搬家前后的用例清单                | 逐条比对标题                                   | 一条不少；改名、拆分的在 PR 里列出                                                                                 | ✅   |
| 3   | 没有任何 git 标签的检出           | 跑商城的升级用例                               | 全部执行，没有跳过；故意漏掉一个函数替换时变红                                                                     | ✅   |
| 4   | 改动一份商城迁移                  | 部署，再做回滚演练                             | 发布清单是 7 份团队 SQL、21 份协作包迁移、6 份商城迁移；回滚时列出改过的那一份                                     | ⚠️   |
| 5   | 订单表被误授权                    | 跑误授权演练                                   | 只读成员与访客写不进；按部署手册恢复之后，误授的权限全部收回                                                       | ⬜   |
| 6   | 干净环境                          | 跑三端全栈（含英文）、用户端、全流程与部署验收 | 全绿                                                                                                               | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1（⚠️，代码两半都做完，部署之后的验收还没跑）：目录服务搬进了 [`packages/shop-server`](../../../packages/shop-server/src/service.ts)，用户端、开发环境、全栈用例与部署脚本都改用它；协作包里的两个接口已经删掉。
  - 与搬家前一样：[`service.spec.ts`](../../../packages/shop-server/src/service.spec.ts) 写死每种答复的状态、内容与全部响应头，两个入口各跑一遍 US-248 的全部用例。两边都还在的时候，另有一份用例把同一个请求同时交给旧接口与新服务逐项比对，除下一条列出的收紧之外全部一致；它随旧接口删掉，守着的行为先补进了 `service.spec.ts`。
  - 与搬家前不同、有意收紧的，也在 `service.spec.ts`：地址逐字匹配，末尾多斜杠或写成百分号编码的从 200 改为 404；GET 与预检之外的方法（HEAD、POST、DELETE）不带令牌时从 401 改为 404。
  - 协作包的入口对原来的地址：[`runtime.spec.ts`](../../../../packages/rx-collaboration/src/server/runtime.spec.ts)「商城的目录不归协作服务」，和不认识的地址逐项相同，没带令牌 401、带了令牌 409，也不去读目录。Node、Edge 与还写着 `catalog: false` 的各一遍。
  - Node 入口经真实 HTTP 的在 [`server.spec.ts`](../../../packages/shop-server/src/server.spec.ts)，打好的两份产物在 [`edge.spec.ts`](../../../packages/shop-server/src/edge.spec.ts)。
  - 在 Edge Runtime 里经站点的地址访问：[`shop-service.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/shop-service.spec.ts)，带 `@edge`，PR 的 CI 在 `e2e-edge` 里跑，要 Docker；搬完之后的提交 `10cd029ac` 上通过（[运行 53225736183](https://github.com/onemoon/aiao/actions/runs/53225736183)）。部署流水线在切换前后经 nginx 取一次清单，取不到或丢了共享缓存的头就失败（`checkStorefront`，[`storefront.spec.mjs`](../../../deploy/scripts/storefront.spec.mjs)）；整条流水线由手动触发的部署验收跑。
  - 复验：`pnpm nx run rx-admin-template-shop-server:test`、`pnpm nx run rx-collaboration:test`。
- AC#2（✅）：搬家前后各用 `vitest list` 列出协作包与商城服务的全部用例标题再比对。搬走 210 条，其中集成 181、单元 20、基准 9，标题都没变；改名两条、换掉一条，连同核对办法写在 PR 里。整个搬走的有 11 个用例文件，另有基准的 2 个；协作包 `team-storage.integration.spec.ts` 里只讲商城触发器的四条拆进 [`catalog-triggers.integration.spec.ts`](../../../packages/shop-server/src/server/catalog-triggers.integration.spec.ts)。
- AC#3（✅）：造旧库的文件随用例搬来，存在 `packages/shop-server/tests/fixtures/shop-releases/`，不读 git 标签，由 [`shop-releases.spec.ts`](../../../packages/shop-server/src/server/shop-releases.spec.ts) 核对内容。升级用例是 [`shop-upgrade.integration.spec.ts`](../../../packages/shop-server/src/server/shop-upgrade.integration.spec.ts) 与 [`install-upgrade.integration.spec.ts`](../../../packages/shop-server/src/server/install-upgrade.integration.spec.ts)；漏掉函数替换的反例是前者的「应用基线漏掉一个函数替换…」。在真库上跑过：CI 的 integration job，提交 `10cd029ac`，商城服务的集成用例全部通过，没有跳过（[运行 53225736183](https://github.com/onemoon/aiao/actions/runs/53225736183)）。那个检出带着标签，所以另外把 `git` 换成一执行就失败的命令，用进程内的 PGlite 跑了 `shop-upgrade` 与 `shop-releases.spec.ts`，全部通过，一次也没有调用它。
- AC#4（⚠️，部署与回滚演练还没跑）：发布清单的数量与次序写死在 [`migrations.spec.mjs`](../../../deploy/scripts/migrations.spec.mjs)「按安装顺序列出」那一条，改过的迁移会列出来见同一文件「目标发布没有的迁移与同名但内容不同的迁移都列出」那一条。六份 SQL 与安装基线搬家时一字未改。
- 守着「协作包不留副本」的有两条，各管一半：协作包按写死的名单扫自己整个包（[`domain-free.spec.ts`](../../../../packages/rx-collaboration/src/domain-free.spec.ts)），商城服务从自己的基线与迁移里读出表名、实体名、函数名与错误码，到装着的协作包的每个文件里找（[`collaboration-package.spec.ts`](../../../packages/shop-server/tests/collaboration-package.spec.ts)）。
- 平台 SQL、协作包或自己的迁移变了，CI 会选中商城服务的集成用例；协作包的任何一个文件变了（含用例与文档），会选中上面第二条守卫：`scripts/ci/affected-inputs.spec.mjs`。复验：`pnpm nx run rx-admin-template-shop-server:test-integration`，要 Docker。

还没做的：

- AC#1 的前半句：用户端部署之后 Node 与 Edge 各验一次。现在的证据是单元用例与打好的产物，部署验收还没有跑过带商城服务的一遍。线上有旧版用户端时，协作函数要最后换，次序见[部署手册第 10 节](../../../deploy/README.md)。
- AC#4 的后半：部署与回滚演练要在预演栈上跑过。
- AC#5：误授权演练还没有带着新位置跑过。
- AC#6：三端全栈、用户端、全流程与部署验收还没有跑过。

## 技术笔记

做法见[拆分计划](../../plans/standalone-repository-tasks.md)的 T11 与 T14。AC#1 的后半句原来写的是答 404，已改定：协作服务对不认识的地址一向没带令牌答 401、带了令牌答 409，不为这两个地址单独破例。搬走的用例只经协作包的测试入口引用它的内部函数，不新增相对路径。

## 实现文件

- `rx-admin-template/packages/shop-server/shop/` — 商城的应用目录：六份迁移、安装基线、回滚说明与全栈夹具
- `rx-admin-template/packages/shop-server/src/server/`、`tests/`、`bench/` — 商城的集成用例、旧版的安装文件与排日志锁的基准
- `rx-admin-template/packages/shop-server/` — 目录服务：`src/catalog.ts` 读公开目录，`src/handler.ts` 两个接口，`src/service.ts` 按环境装配，`src/server.ts` 与 `src/edge.ts` 两个入口
- `rx-admin-template/packages/orders/` — 订单包
- `rx-admin-template/apps/storefront/app.config.json`、`proxy.conf.cjs` — 目录服务的地址与开发代理
- `rx-admin-template/scripts/dev/shop.mjs` — 本地开发的目录服务
- `rx-admin-template/deploy/` — 部署、发布清单与回滚
- `packages/rx-collaboration/` — 搬走的源文件；测试入口 `./testing/server`、`./testing/fixtures`（平台 [US-345](../../../../requirements/stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)）

## References

- [D-60](../../decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)
- [ADMIN-EPIC-012](../../epics/ADMIN-EPIC-012.md)
