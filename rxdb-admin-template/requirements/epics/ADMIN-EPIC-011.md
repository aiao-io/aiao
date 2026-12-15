---
id: ADMIN-EPIC-011
status: Done
startDate: 2026-12-13
targetDate: TBD
owner: jimmy
---

# 混合写入与访客读取

## 愿景

模板里并存几种写入方式，按实体区分：订单这类不需要审核的数据经服务端命令直接生效，成员离线时先记在本机、推送即对成员生效；商品这类需要把关的数据仅经变更请求进主干；用户自己的购物车直写在个人分区。[D-37](../decisions.md#d-37本地优先订单服务端优先本机可离线) 定了本地优先的原则：订单服务端优先、本机照常离线操作，用户端离线也能下单。主干上标为公开的商品不登录就能看，内部商品与成本价不出工作台。

产品在管理端之外多一个用户端：一个 Angular 应用、一个页面，像普通网站一样自动同步。访客在上面看公开商品，登录的普通用户有同步的购物车、能下单、能看到成员的处理结果。它配合管理端把上架、下单、处理的全过程跑通，整套设计由此串联验收（[D-36 的修订](../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读)）。

## 为什么单列一个 Epic

[D-36](../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 修订了单一数据通道（D-14）与全站先登录（D-10）两条已定的边界，同时改动安装集、服务端的授权面与对外的读路径。ADMIN-EPIC-006～010 都建立在「全产品数据只走提交交换」之上，这组故事挂不进其中任何一个。故事之间有硬顺序：安装集在前，商品与公开投影、订单各自依赖它；用户端依赖公开投影，购物车在用户端之上；管理端的订单管理在订单之上；下单要等购物车与订单管理都交付。

两条与本 Epic 无依赖的安全收口归 [ADMIN-EPIC-004](ADMIN-EPIC-004.md)：只读投影结构上只读（[ADMIN-US-279](../stories/collaboration/ADMIN-US-279-read-only-projection-views.md)，同时是安装集的前置）与读策略同口径（[ADMIN-US-280](../stories/collaboration/ADMIN-US-280-read-policy-matches-grants.md)）。

ADMIN-US-281、ADMIN-US-282、ADMIN-US-284、ADMIN-US-285、ADMIN-US-286 与 ADMIN-US-287 改动服务端的授权面与对外的读写路径，按 [ADMIN-EPIC-009](ADMIN-EPIC-009.md) 的做法以独立安全评审通过为交付前提：发现登记在仓库根 `requirements/reviews/admin-collaboration/`，有未关闭的发现不合入。

规则见[共享契约](../collaboration-contract.md#c14写入模式直写实体与公开投影) C14，订单改成服务端优先见 [D-37](../decisions.md#d-37本地优先订单服务端优先本机可离线)，设计与顺序见[实施计划](../plans/mixed-write-tasks.md)，立项之前的设计验证见[验证记录](../plans/mixed-write-verification.md)。

## 目标

- [x] 安装集加入平台的日志同步 SQL，授权与分区各只有一个来源，装完有核对（[ADMIN-US-281](../stories/collaboration/ADMIN-US-281-mixed-install-set.md)）
- [x] 商品作为工作台实体仅经变更请求进主干，公开商品随合并写进只读的公开投影（[ADMIN-US-282](../stories/collaboration/ADMIN-US-282-catalog-via-pr-public-projection.md)）
- [x] 用户端是独立的 Angular 应用，只有一个页面，访客经只读的访客库看公开投影，内容自动更新（[ADMIN-US-283](../stories/collaboration/ADMIN-US-283-visitor-public-catalog-page.md)）
- [x] 订单服务端优先：订单与订单项只经服务端命令写入，按工作台分区、按成员权限裁决；成员本机的订单库装只读副本与离线时记下的操作，三端有订单页（[ADMIN-US-284](../stories/collaboration/ADMIN-US-284-direct-write-orders.md)）
- [x] 管理端的订单页升级为订单管理：成员按状态筛选并处理用户下的订单；订单不分分支，成员在哪条分支上看到与处理的都是同一批（[ADMIN-US-287](../stories/collaboration/ADMIN-US-287-admin-order-management.md)）
- [x] 登录的普通用户在用户端有购物车：直写在自己的个人分区，跨设备自动同步（[ADMIN-US-285](../stories/collaboration/ADMIN-US-285-storefront-login-cart.md)）
- [x] 用户下单（离线也能发起），订单进工作台由成员处理，结果自动回到用户端；管理端三端各配用户端跑通同一份全流程用例（[ADMIN-US-286](../stories/collaboration/ADMIN-US-286-storefront-checkout-my-orders.md)）
- [x] 用户端只改了购物车时这一轮只同步购物车，一次加购的平台请求从 25 / 28 次降到 16 / 18 次（普通用户 / 有一个工作台的成员）；补跑合并期间的全部时机，联网恢复不再丢掉重连（[ADMIN-US-288](../stories/collaboration/ADMIN-US-288-storefront-scoped-auto-sync.md)）
- [x] 独立订单库使用三端标准实体列表，保留订单操作与历史隔离（[ADMIN-US-289](../stories/collaboration/ADMIN-US-289-orders-entity-list.md)）

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-281 安装集加入平台的日志同步 SQL：安装顺序、分区函数与安装集核对](../stories/collaboration/ADMIN-US-281-mixed-install-set.md) (High)
- [ADMIN-US-282 商品仅经变更请求进主干，公开商品随合并发布到只读的公开投影](../stories/collaboration/ADMIN-US-282-catalog-via-pr-public-projection.md) (High)
- [ADMIN-US-283 用户端应用：一个 Angular 页面，不登录就能看公开商品，内容自动更新](../stories/collaboration/ADMIN-US-283-visitor-public-catalog-page.md) (Medium)
- [ADMIN-US-284 订单服务端优先：订单与订单项只经服务端命令写入，本机照常离线操作](../stories/collaboration/ADMIN-US-284-direct-write-orders.md) (Medium)
- [ADMIN-US-287 管理端订单管理：成员处理用户下的订单，订单不分分支](../stories/collaboration/ADMIN-US-287-admin-order-management.md) (Medium)
- [ADMIN-US-289 独立订单库复用资产页的实体管理交互](../stories/collaboration/ADMIN-US-289-orders-entity-list.md) (High)
- [ADMIN-US-285 用户端登录与购物车：普通用户的购物车直写在个人分区，跨设备自动同步](../stories/collaboration/ADMIN-US-285-storefront-login-cart.md) (Medium)
- [ADMIN-US-286 用户端下单与我的订单：结算是服务端命令、离线也能发起，订单进工作台由成员处理，结果自动回到用户端](../stories/collaboration/ADMIN-US-286-storefront-checkout-my-orders.md) (Medium)
- [ADMIN-US-288 用户端按时机选同步范围：只改了购物车时这一轮只同步购物车](../stories/collaboration/ADMIN-US-288-storefront-scoped-auto-sync.md) (Medium)

实施顺序见[实施计划](../plans/mixed-write-tasks.md#实施切片)，落地时与设计的差别见[实现记录](../plans/mixed-write-tasks.md#实现记录2026-12-13)。

## 非目标

- 改平台的 demo（`apps/dev-rxdb-supabase`），或把它的 SQL 装进 Admin 的库
- 改公共包，例如给适配器加授权函数名选项
- 保留「只装产品迁移」的部署形态
- 把订单、购物车与仅经 PR 的实体放进同一个本机库
- 成员直写订单表：订单只经服务端命令写入（D-37）
- 按实体的写权限：「只有管理员能改商品，编辑者能改别的实体」
- 通用的发布机制与异步发布
- demo 订单的其余四张表：客户、证件、分类与联结表
- React 与 Vue 的用户端；在管理端的登录门上开例外
- 把用户端做成完整的商城：支付、收货信息、库存、退款
