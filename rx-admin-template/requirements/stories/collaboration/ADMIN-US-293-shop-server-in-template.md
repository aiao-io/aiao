---
id: ADMIN-US-293
title: 商城的服务端归模板
status: Done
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
| 1   | 用户端已部署，Node 与 Edge 各一次 | 访问商品目录的清单与快照                       | 状态码、内容与响应头和搬家前一样；协作包的入口对原来的地址和对任何不认识的地址一样答复：没带令牌 401，带了令牌 409 | ✅   |
| 2   | 搬家前后的用例清单                | 逐条比对标题                                   | 一条不少；改名、拆分的在 PR 里列出                                                                                 | ✅   |
| 3   | 没有任何 git 标签的检出           | 跑商城的升级用例                               | 全部执行，没有跳过；故意漏掉一个函数替换时变红                                                                     | ✅   |
| 4   | 改动一份商城迁移                  | 部署，再做回滚演练                             | 发布清单是 7 份团队 SQL、21 份协作包迁移、6 份商城迁移；回滚时列出改过的那一份                                     | ✅   |
| 5   | 订单表被误授权                    | 跑误授权演练                                   | 只读成员与访客写不进；按部署手册恢复之后，误授的权限全部收回                                                       | ✅   |
| 6   | 干净环境                          | 跑三端全栈（含英文）、用户端、全流程与部署验收 | 全绿                                                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1（✅）：目录服务搬进了 [`packages/shop-server`](../../../packages/shop-server/src/service.ts)，用户端、开发环境、全栈用例与部署脚本都改用它；协作包里的两个接口已经删掉。
  - 与搬家前一样：[`service.spec.ts`](../../../packages/shop-server/src/service.spec.ts) 写死每种答复的状态、内容与全部响应头，两个入口各跑一遍 US-248 的全部用例。两边都还在的时候，另有一份用例把同一个请求同时交给旧接口与新服务逐项比对，除下一条列出的收紧之外全部一致；它随旧接口删掉，守着的行为先补进了 `service.spec.ts`。
  - 与搬家前不同、有意收紧的，也在 `service.spec.ts`：地址逐字匹配，末尾多斜杠或写成百分号编码的从 200 改为 404；GET 与预检之外的方法（HEAD、POST、DELETE）不带令牌时从 401 改为 404。
  - 协作包的入口对原来的地址：[`runtime.spec.ts`](../../../../packages/rx-collaboration/src/server/runtime.spec.ts)「商城的目录不归协作服务」，和不认识的地址逐项相同，没带令牌 401、带了令牌 409，也不去读目录。Node、Edge 与还写着 `catalog: false` 的各一遍。
  - Node 入口经真实 HTTP 的在 [`server.spec.ts`](../../../packages/shop-server/src/server.spec.ts)，打好的两份产物在 [`edge.spec.ts`](../../../packages/shop-server/src/edge.spec.ts)。
  - 在 Edge Runtime 里经站点的地址访问：[`shop-service.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/shop-service.spec.ts)，带 `@edge`，PR 的 CI 在 `e2e-edge` 里跑，要 Docker；搬完之后的提交 `d15d898e1` 上通过（[运行 53230096744](https://github.com/onemoon/aiao/actions/runs/53230096744)）。部署流水线在切换前后经 nginx 取一次清单，取不到或丢了共享缓存的头就失败（`checkStorefront`，[`storefront.spec.mjs`](../../../deploy/scripts/storefront.spec.mjs)）；整条流水线由手动触发的部署验收跑。
  - 部署之后 Node 与 Edge 各一次：在部署验收的预演栈上，经 nginx、网关与 Edge Runtime 读清单与快照，再在同一台机器上另起 Node 入口，对同一个库读一遍。状态码与内容逐字相同，缓存头与内容类型也相同。同一次还问了协作函数的两个旧地址：没带令牌 401、带了令牌 409，状态、内容与响应头都和不认识的地址一样。用的是一次性核对提交 `ccc714aa0`，没有合入（[运行 53245605920](https://github.com/onemoon/aiao/actions/runs/53245605920)，日志里 `VERIFY` 开头的行）。
    - 响应头比了 7 个，两个不同，所以那次运行的结论是失败：`Access-Control-Expose-Headers` 被网关的跨源设置改写（`deploy/local/kong.template.yml`），`Vary` 多出的几项不是商城服务写的。网关与运行时另加的 `Via`、`Content-Encoding`、`X-Kong-*` 等没有比。
    - 那次比的是搬家后的两个入口，搬家前的部署没有留下响应头可比。部署之后也和以前一样，是这样推出来的：服务本身的答复逐项比对过；新地址与原来的地址走同一个网关服务，网关的设置没有改，nginx 新加的规则也不增删响应头。
  - 复验：`pnpm nx run rx-admin-template-shop-server:test`、`pnpm nx run rx-collaboration:test`。
- AC#2（✅）：搬家前后各用 `vitest list` 列出协作包与商城服务的全部用例标题再比对。搬走 210 条，其中集成 181、单元 20、基准 9，标题都没变；改名两条、换掉一条，连同核对办法写在 PR 里。整个搬走的有 11 个用例文件，另有基准的 2 个；协作包 `team-storage.integration.spec.ts` 里只讲商城触发器的四条拆进 [`catalog-triggers.integration.spec.ts`](../../../packages/shop-server/src/server/catalog-triggers.integration.spec.ts)。
- AC#3（✅）：造旧库的文件随用例搬来，存在 `packages/shop-server/tests/fixtures/shop-releases/`，不读 git 标签，由 [`shop-releases.spec.ts`](../../../packages/shop-server/src/server/shop-releases.spec.ts) 核对内容。升级用例是 [`shop-upgrade.integration.spec.ts`](../../../packages/shop-server/src/server/shop-upgrade.integration.spec.ts) 与 [`install-upgrade.integration.spec.ts`](../../../packages/shop-server/src/server/install-upgrade.integration.spec.ts)；漏掉函数替换的反例是前者的「应用基线漏掉一个函数替换…」。在真库上跑过：CI 的 integration job，提交 `d15d898e1`，商城服务的集成用例全部通过，没有跳过（[运行 53230096744](https://github.com/onemoon/aiao/actions/runs/53230096744)）。那个检出带着标签，所以另外把 `git` 换成一执行就失败的命令，用进程内的 PGlite 跑了 `shop-upgrade` 与 `shop-releases.spec.ts`，全部通过，一次也没有调用它。
- AC#4（✅）：发布清单的数量与次序写死在 [`migrations.spec.mjs`](../../../deploy/scripts/migrations.spec.mjs)「按安装顺序列出」那一条，改过的迁移会列出来见同一文件「目标发布没有的迁移与同名但内容不同的迁移都列出」那一条。六份 SQL 与安装基线搬家时一字未改。
  - 在预演栈上跑过：发布第二版之前给 `202612140288_order_emails.sql` 加一行注释，第二版的发布清单是 34 份，次序是 7 份团队 SQL、21 份协作包迁移、6 份商城迁移；回滚时只列出这一份，写着「内容与目标发布不同」和它的回滚办法。与 AC#1 是同一个一次性提交、同一次运行。平常的回滚演练前后发布同一份源码，没有迁移可列，所以要另改一份。
- AC#5（✅）：[`projection-guard.spec.ts`](../../../apps/fullstack-e2e/e2e/projection-guard.spec.ts) 的第二条用例。对整个 `public` 误授权之后，只读成员与访客经 PostgREST 对订单、订单项、订单副本与公开目录各发插入、更新、删除，对购物车发的是别人的那一行：插入被行级安全拒绝，更新与删除命中 0 行，内容摘要不变。按部署手册恢复之后，`public` 里表、视图与序列授给访客、登录账号与所有人的权限，与误授权之前逐条相同；函数的执行权由随后的安装集核对管。
  - 通过：提交 `d9b791865`，[运行 53263507516](https://github.com/onemoon/aiao/actions/runs/53263507516)。
  - 反例都变红：
    - 关掉订单表的行级安全（[运行 53245880683](https://github.com/onemoon/aiao/actions/runs/53245880683)，用例的前一版）。
    - 放开购物车的插入策略（[运行 53263511239](https://github.com/onemoon/aiao/actions/runs/53263511239)）。插入越过了策略，撞上购物车的唯一约束才停下。用例原来要求插入返回新行，数据库会连读策略一起检查，这种放开看不出来，已改成不要求返回。
    - 第一条用例恢复时只重跑订单那一份商城迁移：第二条在核对起点时列出 41 项没收回的授权（[运行 53246632486](https://github.com/onemoon/aiao/actions/runs/53246632486)，用例的前一版）。
    - 第二条用例恢复时只重跑那一份：最后的逐条比对变红（[运行 53263514558](https://github.com/onemoon/aiao/actions/runs/53263514558)）。
  - 复验：`pnpm nx run rx-admin-template-fullstack-e2e:e2e:guard`，要 Docker。
- AC#6（✅）：提交 `d15d898e1`。CI 整套 64 项全绿，含三端全栈与英文、用户端与英文、全流程和 `@edge`（[运行 53230096744](https://github.com/onemoon/aiao/actions/runs/53230096744)）；部署验收与误授权演练通过（[运行 53230352366](https://github.com/onemoon/aiao/actions/runs/53230352366)）。
- 守着「协作包不留副本」的有两条，各管一半：协作包按写死的名单扫自己整个包（[`domain-free.spec.ts`](../../../../packages/rx-collaboration/src/domain-free.spec.ts)），商城服务从自己的基线与迁移里读出表名、实体名、函数名与错误码，到装着的协作包的每个文件里找（[`collaboration-package.spec.ts`](../../../packages/shop-server/tests/collaboration-package.spec.ts)）。
- 平台 SQL、协作包或自己的迁移变了，CI 会选中商城服务的集成用例；协作包的任何一个文件变了（含用例与文档），会选中上面第二条守卫：`scripts/ci/affected-inputs.spec.mjs`。复验：`pnpm nx run rx-admin-template-shop-server:test-integration`，要 Docker。

没有验证的：

- Edge Runtime、真库、目录里有商品，三样凑在一起的情况。部署验收的库里公开目录是空的；带商品的内容在 `service.spec.ts` 里用的是假上游，用户端的全栈用例在 CI 里走 Node 入口。
- 真实站点上的换版次序。线上有旧版用户端时，协作函数要最后换，次序见[部署手册第 10 节](../../../deploy/README.md)；预演栈一次换两个函数，没有这一段。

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
