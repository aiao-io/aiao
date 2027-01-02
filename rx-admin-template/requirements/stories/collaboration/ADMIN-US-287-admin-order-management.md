---
id: ADMIN-US-287
title: 管理端订单管理：成员处理用户下的订单，订单不分分支
status: Done
priority: Medium
epic: ADMIN-EPIC-011
created: 2026-12-12
updated: 2026-12-15
tags: [admin, orders, server-first, branch, permission, collaboration]
dependsOn: [ADMIN-US-284]
capabilities: [rx:US-033, rx:US-234]
---

# 用户故事：管理端订单管理

## 作为/我想要/以便

**作为** 工作台里有编辑权的成员
**我想要** 在管理端的订单页看到全部订单（含用户在用户端下的），按状态筛选并处理它们，不管我当前在哪条分支上
**以便** 订单只有一份，处理订单不受我正在改哪个版本的商品影响

## 背景

- 来源：[D-36](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 2026-12-12 的修订（用户端）第 7 项。产品负责人补充：「对应的后台管理也需要跟上」，并问：「假设用户用的是 main 分支的数据，在这里下单。我们后台管理有个订单管理系统，那么我们后台切版本了，该怎么办？用户的订单不可能分 main 分支 dev 分支」。规则见[共享契约](../../collaboration-contract.md#c14写入模式直写实体与公开投影) C14「直写实体」，设计见[实施计划](../../plans/mixed-write-tasks.md#管理端的订单管理)。归属 [ADMIN-EPIC-011](../../epics/ADMIN-EPIC-011.md)，前置 [ADMIN-US-284](ADMIN-US-284-direct-write-orders.md)，[ADMIN-US-286](ADMIN-US-286-storefront-checkout-my-orders.md) 依赖本故事。
- 订单不属于任何分支。分支与版本只管仅经 PR 的实体，例如商品；订单是服务端优先的实体，在单独的表与单独的本机库（订单库）里，不进工作台副本（D-36 第 1 项、D-37）。成员切到哪条分支、主干走到哪个版本，订单管理看到与处理的都是同一批订单。这条规则设计里原本就有，本故事把它写成验收。
- 订单也不跟随商品。用户端只认主干上公开的商品，订单明细存的是下单时的品名与单价。商品之后在主干或某条分支上改名、改价、撤下、删除，已有的订单不变；订单页不按当前分支去读商品。
- 与 ADMIN-US-284 的分工：284 交付订单的表、订单命令、订单库与订单页的增删改和同步；本故事在它上面加订单的生命周期（状态、处理备注、来源与下单人）、处理订单的命令与管理界面。
- 与 ADMIN-US-286 的分工：用户订单由 286 的下单命令产生，处理结果回到用户端也归 286。本故事的用例用夹具造出带下单人的订单，不依赖用户端。
- 设计验证没有覆盖这条故事的任何一项。

## 范围边界

### In Scope

- 订单的状态：待处理、已确认、已完成、已取消；处理备注（用户订单的备注下单的用户看得到）；来源（成员、用户）与用户邮箱（管理者在线可见完整邮箱）
- 用户订单的规则由服务端的订单命令校验，违反时这一个操作被拒并写明原因：明细与金额不可改；状态只能从待处理到已确认、从已确认到已完成，待处理与已确认可以取消，已完成与已取消不能再改；只有已取消的才能删除，且要 manage，订单副本随之删除。成员自己建的订单不受这些约束
- 用户订单不能伪造或改换身份：来源为用户的订单只由下单命令产生；成员的订单命令不接受来源与下单人，也不能改来源、下单人、订单号、下单时间与用户订单的订单项；订单表对客户端只读
- 订单页升级为订单管理：列表有订单号、来源、下单人、状态、合计、下单时间，可按状态与来源筛选，写明待处理的用户订单有几张；订单详情有明细、合计、状态与处理备注，用户订单的备注旁写明下单的用户看得到；状态动作有确认、完成、取消；持有 manage 的成员对已取消的用户订单另有删除
- 处理都是订单操作：照 ADMIN-US-284，离线也能做，记在本机、标为未推送，显式推送之后由服务端裁决，按操作给回执
- 订单与分支无关：在主干或任何工作分支上，订单页的内容、未推送的订单修改与它的计数都相同；切换、新建、更新分支，恢复到历史版本，主干前进，都不改变它们
- 明细是快照：商品之后的任何修改不改变已有的订单
- 只读成员只看，没有状态动作
- 三端结果、文案与 testid 一致，中英文两种界面语言，纳入既有的无障碍检查

### Out of Scope

- 用户端与下单、取消两条命令，处理结果回到用户端（ADMIN-US-283、285、286）
- 订单的处理记录时间线（谁在什么时候改了状态）：平台有远端变更历史，另立
- 新订单的自动拉取、声音或邮件提醒：管理端的显式边界不变，新订单靠页面上的待拉取提示与拉取
- 从订单跳到商品，或按当前分支显示商品现在的样子
- 批量处理；发货、物流、退款

## 验收标准

| #   | 前置条件                                                                                                                 | 操作                                                                                                                                                                                                                      | 预期结果                                                                                                                                                                                                                 | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 工作台有成员建的订单与用户下的订单（夹具：带下单人的订单），状态各异；三端已有订单页                                     | 编辑者打开订单页并拉取；按状态筛选，再按来源筛选                                                                                                                                                                          | 列出全部订单，每行有订单号、来源、下单人、状态、合计与下单时间；用户订单的下单人是脱敏邮箱，成员建的订单没有下单人；筛选结果正确；页面写明待处理的用户订单有几张                                                         | ✅   |
| 2   | 一张待处理的用户订单                                                                                                     | 编辑者打开它，点确认并写一句处理备注，查看页面，再点推送；随后点完成并推送；另一名成员拉取                                                                                                                                | 详情有明细的品名、单价与数量，合计，状态与处理备注，备注旁写明下单的用户看得到。推送之前这次处理标为未推送、只在此设备；推送之后服务端的状态依次是已确认、已完成，记在编辑者名下；另一名成员拉取之后看到同样的状态与备注 | ✅   |
| 3   | 一张待处理与一张已确认的用户订单；另有已完成与已取消的各一张                                                             | 编辑者把前两张取消并写原因，推送；查看后两张                                                                                                                                                                              | 前两张变成已取消；已完成与已取消的订单没有任何状态动作                                                                                                                                                                   | ✅   |
| 4   | 一张待处理的用户订单、一张已取消的用户订单与一张成员建的订单                                                             | 编辑者查看三者的列表行与详情                                                                                                                                                                                              | 待处理的用户订单没有删除入口，明细与金额只读；已取消的用户订单对编辑者也没有删除入口，删除要 manage（AC#15）；成员建的订单照 ADMIN-US-284 可以改、可以删                                                                 | ✅   |
| 5   | 一张已确认的用户订单；一张成员建的订单                                                                                   | 编辑者绕过界面在本机删除用户订单、改它的明细与金额、把状态改回待处理，各自推送；对成员建的订单做同样的修改并推送                                                                                                          | 用户订单的三个操作都被服务端拒绝并写明原因，本机撤掉这些操作、进被拒清单（按操作的回执，ADMIN-US-284 AC#18）；成员建的订单的修改成功                                                                                     | ✅   |
| 6   | 只读成员                                                                                                                 | 打开订单页并拉取；再绕过界面改一张用户订单的状态                                                                                                                                                                          | 看得到全部订单与详情，没有状态动作与处理备注的入口；绕过界面的修改被拒                                                                                                                                                   | ✅   |
| 7   | 编辑者在主干上，订单页有 2 条未推送的订单修改；工作台另有一条工作分支，分支上有未推送的商品修改                          | 依次切到工作分支、新建一条分支、更新分支、回到主干；每一步之后查看订单页与商品的实体页                                                                                                                                    | 订单页的列表、未推送标记与条数每一步都不变；实体页的内容与顶栏的 ↑N 随分支变化；订单的未推送条数不计入任何分支的 ↑N                                                                                                      | ✅   |
| 8   | 编辑者停在工作分支上，不回主干                                                                                           | 打开订单页，拉取，处理一张用户订单并推送                                                                                                                                                                                  | 与在主干上相同：看得到全部订单，处理成功；分支的头、分支上的修改与变更请求都不变                                                                                                                                         | ✅   |
| 9   | 订单页有订单；主干在云端有新版本                                                                                         | 拉取主干的新版本；把主干恢复到一个历史版本并合并；每一步之后查看订单页，再查看主干历史与审计日志                                                                                                                          | 订单都在，内容不变；订单不出现在主干历史、版本对比与审计日志里                                                                                                                                                           | ✅   |
| 10  | 一张用户订单含商品甲。之后分四轮：管理端合并把甲改名并改价；合并把甲改成内部；合并删除甲；在一条没有合并的分支上把甲改名 | 每一轮之后，在主干与那条分支上分别查看这张订单                                                                                                                                                                            | 明细始终是下单时的品名与单价，合计不变；四轮、两处位置看到的都相同                                                                                                                                                       | ✅   |
| 11  | 订单表单里有未保存的输入；另有已保存、未推送的订单修改                                                                   | 切换分支；保存或放弃输入之后再切换                                                                                                                                                                                        | 第一次切换照契约 C07 被拦下并定位到表单；之后可以切换，已保存未推送的订单修改不受影响                                                                                                                                    | ✅   |
| 12  | 有订单与日志的库；记下同步登记表与这些日志的内容与时间戳                                                                 | 连续两次执行产品迁移                                                                                                                                                                                                      | 第二次不产生任何变更：订单、同步登记表、已有日志的内容与时间戳都不变，没有新日志                                                                                                                                         | ✅   |
| 13  | 三端（Angular / React / Vue），中英文两种界面语言                                                                        | 运行同一份用例：AC#1～AC#4、AC#6～AC#11、AC#15 的界面部分与无障碍检查                                                                                                                                                     | 三端结果、文案与 testid 一致；任一端的订单页缺少其中一项即失败                                                                                                                                                           | ✅   |
| 14  | 普通用户 U 有一张待处理的用户订单与它的订单副本（夹具）；编辑者                                                          | 编辑者绕过界面做五件事：调用建单命令，声称来源为用户、下单人是 U；调用改单命令，把 U 的订单的来源改成成员建的；改 U 的订单的下单人、订单号与下单时间；给 U 的订单加一条订单项、删一条、改一条的数量；经 REST 直接写订单表 | 全部被服务端拒绝并写明原因；服务端的订单、订单项与日志不变；U 的订单副本不变，没有多出订单                                                                                                                               | ✅   |
| 15  | 两张已取消与一张已完成的用户订单；工作台有持有 manage 的管理员与编辑者                                                   | 管理员在订单页删除第一张已取消的订单并推送；再绕过界面删除已完成的那张并推送；编辑者绕过界面删除第二张已取消的订单并推送；另一名成员拉取                                                                                  | 第一张连同订单项从服务端消失，下单人的订单副本随之删除，另一名成员拉取之后本机也没有它；删除已完成的被拒；编辑者没有 manage，删除被拒，本机回到云端的状态                                                                | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（分支 `claude/rx-admin-template-features-43826c`，提交 `8458ed322`）：服务端与 [ADMIN-US-284](ADMIN-US-284-direct-write-orders.md) 在同一个迁移里落地；订单管理的界面（列表、筛选、详情、状态动作、处理备注与删除）在协作包的订单页里，三端共用。单元用例在本机跑通；集成用例需要 Docker，在本机与 PR CI 的 `test (integration)` 任务（提交 `8458ed322`）上都已跑通。部署验收 `admin-deploy-acceptance` 在 `8458ed322` 上的运行 49111420981 九步全部成功，第 1 步 `migration-check` 先经订单命令写进一张订单，再走第二次安装，比对数据与结构。三端全栈用例都已写好、过了类型检查（`rx-admin-template-fullstack-e2e:typecheck`），在 PR CI 的全栈 e2e 分片上运行。`8458ed322` 之后产品代码没有再改（之后的提交只动了文档、CI 的分片安排与 bom 的 spec-typecheck 配置）；全栈 e2e 与三端比对在 `3df7946f8` 上的 PR CI 运行 [49127494951](https://github.com/aiao-io/aiao/actions/runs/49127494951) 里都已通过，下文引用的全栈用例在所列的每个 Playwright 项目上都通过。AC#5、AC#12、AC#14 不涉及界面，单元、集成用例与部署验收就是全部证据。

- 实现：迁移 [`202612130284_orders.sql`](../../../packages/shop-server/shop/migrations/202612130284_orders.sql)（与 ADMIN-US-284 共用）。订单表带状态、处理备注、来源与下单人（`customerId`、脱敏的 `customerEmail`）。订单命令 `public.admin_order_command(jsonb)` 的 `confirm`、`complete`、`cancel`、`note` 不带修订号，两种来源都按状态机裁决；成员建的订单的 `update` 带修订号，`order.status` 可以是四种状态中的任何一种；用户订单的规则（明细与金额、来源、下单人、订单号、下单时间不可改，改单不能带状态，只有已取消的才能删除且要 manage）都在命令里。界面在 [`order-view.ts`](../../../packages/orders/src/order-view.ts)，状态机 `transitionTarget()`、改单的输入 `OrderUpdateDraft` 与按操作的回执在 [`order-book.ts`](../../../packages/orders/src/order-book.ts)。
- 复验（在 `packages/rx-collaboration` 下）：
  - 单元：`pnpm exec vitest run src/client/space-leave.spec.ts src/space-features.spec.ts`，订单的用例在 `rx-admin-template/packages/orders` 目录跑 `pnpm exec vitest run src/order-book.spec.ts src/order-view.spec.ts src/order-database.spec.ts`。
  - 集成（需要 Docker，CI 的 `test (integration)` 任务）：在 `rx-admin-template/packages/shop-server` 目录跑 `pnpm exec vitest run --config vitest.integration.config.mts src/server/orders.integration.spec.ts src/server/storefront.integration.spec.ts`，订单的用例在 `rx-admin-template/packages/orders` 目录跑 `pnpm exec vitest run --config vitest.integration.config.mts src/order-book.integration.spec.ts`。
  - 全栈 e2e（PR CI 的全栈分片）：`pnpm nx run rx-admin-template-fullstack-e2e:e2e -- orders`（按文件名选中，本故事的是 `e2e/shell/orders-management.spec.ts`、`orders.spec.ts` 与 `orders.a11y.spec.ts`；带 `@local-fixture` 的只在本机拓扑跑，用户订单由夹具 `/__customer-orders` 写入并生成下单人的订单副本）、`-- mixed-write-gateway`，以及管理端配用户端的全流程 `e2e/fullflow/storefront-admin.spec.ts`。下文「六个项目」指 Playwright 项目 `react`、`angular`、`vue`、`react-en`、`angular-en`、`vue-en`（订单页的用例都带 `@bilingual`）；「三个项目」指 `react`、`angular`、`vue`（网关用例不带 `@bilingual`）；「全流程项目」指 `fullflow-react`、`fullflow-angular`、`fullflow-vue`。
  - 部署验收：`admin-deploy-acceptance` 第 1 步 `pnpm exec nx run rx-admin-template:migration-check`（[`migration-check.mjs`](../../../deploy/scripts/migration-check.mjs)），摘要的基线在 `deploy/evidence/local-preview-2026-12-13/ac1-migration-check.json`。
- AC#1～AC#4 ✅（列表、筛选、详情、状态动作与删除入口）：
  - 单元：[`order-view.spec.ts`](../../../packages/orders/src/order-view.spec.ts)「列表有订单号、来源、下单人、状态、合计与下单时间；按状态与来源筛选；写明待处理的用户订单有几张」「用户订单的详情写明处理备注下单的用户看得到；确认并写备注记成未推送的操作，推送之后服务端依次已确认」「已完成与已取消的订单没有状态动作；已取消的用户订单对编辑者没有删除入口，持有成员管理权时才有；成员建的订单可以改、可以删」「只写处理备注要先写备注；被服务端拒绝的操作进被拒清单，核对之后移出」；[`order-book.spec.ts`](../../../packages/orders/src/order-book.spec.ts)「状态动作与处理备注：确认并写备注、再完成；已完成的订单状态动作被拒；用户订单的明细修改与未取消的删除被服务端拒绝」「状态机（两种来源一样）：确认只对待处理、完成只对已确认、取消与备注只对待处理与已确认」。
  - 集成（AC#2、AC#3 的服务端一半）：[`orders.integration.spec.ts`](../../../packages/shop-server/src/server/orders.integration.spec.ts)「待处理 → 已确认（带处理备注）→ 已完成；待处理与已确认可以取消；已完成与已取消不能再有任何状态动作」。确认与完成之后记在编辑者名下（`updatedBy`）这一层没有断言，只在全栈用例里最后一次推送之后核对。
  - 全栈 e2e（六个项目，另带 `@local-fixture`）：[`orders-management.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/orders-management.spec.ts)「订单管理：列表每行有订单号、来源、下单人、状态、合计与下单时间（用户订单的下单人是脱敏邮箱，成员建的没有），按状态与来源筛选，写明待处理的用户订单有几张；详情有明细的品名、单价与数量；确认并写处理备注之后标为未推送、只在此设备，推送后再完成并推送，另一名成员拉取后相同；待处理与已确认的取消并写原因；已完成与已取消的没有状态动作，已取消的用户订单只有持有成员管理权的能删（ADMIN-US-287 AC#1～AC#4）」，在 49127494951 的六个项目上都通过。
  - 全栈 e2e，用户端下的真实订单（全流程项目）：[`storefront-admin.spec.ts`](../../../apps/fullstack-e2e/e2e/fullflow/storefront-admin.spec.ts)「处理：编辑者在订单页拉取，看到这张订单，标明来自用户下单与下单人的脱敏邮箱，明细与合计和用户端一致、落在商品所属的工作台；确认并写处理备注、推送，用户端不做任何操作显示已确认与备注；再完成、推送，用户端显示已完成（ADMIN-US-286 AC#2、AC#3，ADMIN-US-287 AC#1、AC#2）」，在 49127494951 的全流程项目上都通过。
- AC#5 ✅（用户订单的规则在本机与服务端；AC 的操作本身就是绕过界面，没有界面部分）：
  - 集成：[`order-book.integration.spec.ts`](../../../packages/orders/src/order-book.integration.spec.ts)「已确认的用户订单：本机删除、改明细与金额、把状态改回待处理，各自推送，都被拒（state、invalid、invalid）并写明原因，进被拒清单，订单回到云端的状态；已确认的成员建的订单改明细与金额、把状态改回待处理、删除各自推送都生效」：订单簿经生产的命令发送（`orderCommandSender()`）对着临时库上真实的订单命令，「把状态改回待处理」经订单簿的改单（`OrderBook.update()` 带 `status`）记下，与界面之外的调用者做法相同。`orders.integration.spec.ts`「编辑者删除、改明细与金额、改订单号、把状态改回待处理：都被拒并写明原因；已确认的成员建的订单同样的修改（改明细与金额、把状态改回待处理、删除）照常生效」「成员建的订单改状态只经改单（带修订号）：四种中的任何一种都行，基于旧修订号的被拒（已被他人修改），不认识的状态值与别的字段被拒（不合规则）；用户订单的改单带状态照旧被拒」「状态动作与处理备注对成员建的订单同样按状态机裁决（它们不带修订号，状态机是唯一的并发裁决，契约 C14）：不合规的被拒并写明原因；两名成员同时处理，后到的确认与取消被拒，先到的完成不被覆盖；用户订单照旧」。
  - 单元：`order-book.spec.ts`「成员建的订单（AC#5）：改单（带修订号）可以把状态改成四种中的任何一种，把已完成的改回待处理；状态动作与处理备注照样按状态机，已完成的再确认在本机不改状态、推送按状态规则被拒」「用户订单的改单带着状态（绕过界面把已确认的改回待处理）：本机先叠上，推送被拒（不合规则）并写明原因、进被拒清单，订单回到云端的状态」「两人同时处理同一张成员建的订单（契约 C14）：先到的生效；后到的确认按状态机被拒并写明原因，后到的改状态（旧修订号）按已被他人修改被拒，先到的处理不被覆盖」「替身服务端与迁移同一套改单规则：成员建的订单改成不认识的状态、改订单号与金额之外的字段，都被拒（不合规则）」「被拒的改单带着状态（已被他人修改）：重新编辑的初值带着被拒的状态；表单里没有状态这一项，保存时照样记下状态的变化，推送生效」。
  - 集成用例的本机存储是内存的订单存储（`MemoryOrderStore`）；订单簿在真实订单库上记下并推送由 ADMIN-US-284 的 `order-database.spec.ts`「在线打开：连上远端读授权快照；有 edit 时订单操作的记下、改与删都落在本机库，订单簿在真实订单库上记下并推送（ADMIN-US-284 AC#1）」验。成员建的订单「把状态改回待处理」的口径已由实现定下，见技术笔记「改单带状态，状态动作按状态机」。
- AC#6 ✅（只读成员）：
  - 单元：`order-view.spec.ts`「只读成员：没有新增、编辑、删除与状态动作的入口，推送停用并写明原因；读得到全部订单」。
  - 集成：`orders.integration.spec.ts`「只读成员改用户订单的状态被拒（没有编辑权）；两名成员同时处理同一张订单，先到的生效，后到的按状态规则被拒」。
  - 全栈 e2e（六个项目，另带 `@local-fixture`）：[`orders.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/orders.spec.ts)「只读成员：读得到全部订单，没有新增、编辑、删除与状态动作的入口，推送停用并写明原因；直接调用订单命令被拒（没有编辑权），直接写订单表被拒（ADMIN-US-284 AC#3，ADMIN-US-287 AC#6）」；全流程项目：`storefront-admin.spec.ts`「隔离：第二个用户在用户端登录，看不到第一个人的购物车与订单，绕过界面也读不到；只读成员在订单页看得到用户订单与脱敏邮箱，没有处理入口、推送停用（ADMIN-US-286 AC#12，ADMIN-US-287 AC#6）」。两者在 49127494951 上都通过（六个项目与全流程项目）。
- AC#7～AC#10 ✅（订单与分支、版本、商品无关）：只有全栈用例（六个项目），`orders-management.spec.ts`「订单与分支无关：主干上有 2 条未推送的订单修改，依次切到有未推送修改的工作分支、新建一条分支、更新工作分支、回到主干，每一步订单页的列表、未推送标记与条数都不变；实体页的内容与顶栏的 ↑N 随分支变化，订单不计入任何分支的 ↑N（ADMIN-US-287 AC#7）」「停在工作分支上不回主干：打开订单页、拉取、处理一张用户订单并推送，与在主干上相同；分支的头、分支上的修改与变更请求都不变（ADMIN-US-287 AC#8）」「主干在云端有新版本：拉取主干的新版本、把主干恢复到一个历史版本并合并，每一步之后订单页的订单都在、内容不变；订单不出现在主干历史、版本对比与审计日志里（ADMIN-US-287 AC#9）」「明细是快照：商品甲在主干上被改名并改价、改成内部、删除，又在一条没有合并的分支上被改名，每一轮之后在主干与那条分支上看到的订单明细都是下单时的品名与单价，合计不变（ADMIN-US-287 AC#10）」（AC#8、AC#10 另带 `@local-fixture`）。订单不进提交存储、订单库不随分支切换，本来就由设计保证（技术笔记），这几条只能在浏览器里验收；四条在 49127494951 的六个项目上都通过。
- AC#11 ✅（未保存的处理备注拦下切换分支）：
  - 单元：[`space-leave.spec.ts`](../../../../packages/rx-collaboration/src/client/space-leave.spec.ts)「不在对话框里的输入框（订单页的处理备注）标出有未保存的输入时，焦点回到它；撤掉标记之后不再找它」；`order-view.spec.ts`「表单里有未保存的输入时报给工作台（切换分支照契约 C07 被拦下）；关闭表单之后撤销」「处理备注里有未保存的输入：切换分支或离开被拦下时焦点回到这个输入框（ADMIN-US-287 AC#11，契约 C07）；记下之后不再拦」。
  - 全栈 e2e（六个项目）：`orders-management.spec.ts`「订单的处理备注里有未保存的输入时切换分支被拦下（契约 C07），位置不变、输入原样；保存或放弃输入之后可以切换，已保存未推送的订单修改不受影响（ADMIN-US-287 AC#11）」，并核对焦点回到那条输入；在 49127494951 的六个项目上都通过。
- AC#13 ✅（三端一致、中英文、无障碍）：
  - 单元：`order-view.spec.ts`「订单页里有文字的元素都不用 text-warning / text-info / text-success / text-error：结果待确认、待拉取、推送停用的原因、用户订单的备注提示、推送汇总与被拒清单、表单里被拒的原因与格式错误，语气只给装饰图标」。
  - 全栈 e2e（六个项目）：[`orders.a11y.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/orders.a11y.spec.ts)「订单页：空列表、带本机标记的列表与订单详情、新建订单的对话框、被拒清单 axe 零违规（ADMIN-US-284 AC#16、ADMIN-US-287 AC#13）」；上面各条订单页的全栈用例都带 `@bilingual`，三端结果按 `rx-admin-template/scripts/framework-parity.mjs` 分语言比对。这些全栈用例在 49127494951 的六个项目上都通过，`gate` 任务的三端比对也通过。
- AC#14 ✅（防冒充）：
  - 集成：`orders.integration.spec.ts`「U 的待处理订单：冒充 U 建单，改来源、下单人、订单号与下单时间，加、删、改订单项，经 REST 直接写订单表，全部被拒；订单、订单项、日志与 U 的订单副本都不变，U 没有多出订单（ADMIN-US-287 AC#14）」。夹具建的用户订单经 `admin_private.order_changed()` 生成了 U 的订单副本；五件事都以编辑者的身份执行，命令经 `admin_order_command`，直接写表（订单表、订单项表与伪造一条订单副本）在数据库层以登录角色与令牌声明执行，判定结果是报错或命中 0 行。
  - 「经 REST」在数据库层模拟：用例在事务里 `SET LOCAL ROLE authenticated` 并写入 `request.jwt.claims`，这正是 PostgREST 处理一个请求的做法，判定的是同一套表权限、行级安全与函数权限（与 [ADMIN-US-281](ADMIN-US-281-mixed-install-set.md) AC#6 的 REST 一半同一个口径），集成用例即为这一条的全部证据。经网关、用真实令牌的全栈用例（三个项目，`@local-fixture`）[`mixed-write-gateway.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/mixed-write-gateway.spec.ts)「编辑者经网关直接写订单表与订单项表：插入一张声称来源是用户、下单人是 U 的订单，改 U 的订单的来源、下单人、订单号与下单时间，给它加、删、改订单项，删掉它，全部被拒或命中 0 行；服务端的订单、订单项与日志不变，U 的订单副本不变、没有多出订单（ADMIN-US-287 AC#14 的 REST 部分）」是额外的一层，在 49127494951 的三个项目上也通过，不计入它的状态。
- AC#15 ✅（清理已取消的用户订单）：
  - 单元：`order-book.spec.ts`「已取消的用户订单：没有成员管理权的删除被拒，有的删除生效」。
  - 集成：`orders.integration.spec.ts`「管理员删除已取消的用户订单：连同订单项消失；删除已完成的被拒；编辑者删除已取消的被拒（要 manage）」，并核对被删订单的副本消失、其余的副本还在；[`storefront.integration.spec.ts`](../../../packages/shop-server/src/server/storefront.integration.spec.ts)「成员处理之后副本跟着变，用户看得到处理备注；用户订单被删除之后副本消失（AC#3、AC#20）」。
  - 全栈 e2e（六个项目，另带 `@local-fixture`）：`orders-management.spec.ts`「清理已取消的用户订单：管理员删除第一张已取消的，连同订单项从服务端消失、下单人的订单副本随之删除，另一名成员拉取之后本机也没有；绕过界面删除已完成的被拒；编辑者没有成员管理权，删除第二张已取消的被拒、本机回到云端的状态（ADMIN-US-287 AC#15）」；全流程项目：`storefront-admin.spec.ts`「删除：管理员在订单页删除这张已取消的用户订单并推送；用户端不做任何操作，片刻之后「我的订单」里它消失，别的订单还在；服务端的订单、订单项与订单副本都被删除（ADMIN-US-286 AC#20，ADMIN-US-287 AC#15）」。两者在 49127494951 上都通过（六个项目与全流程项目）。编辑者那一步的「绕过界面」做法：界面从不给没有 manage 的成员删除入口，用例先给编辑者 manage、用夹具冻结此设备的授权快照，再由管理员收回 manage，编辑者在页面上删除并推送。
- AC#12 ✅（服务端集成用例与部署验收）：`orders.integration.spec.ts`「有历史数据的库连续两次执行产品迁移：订单、同步登记表与已有日志的内容与时间戳都不变，没有新日志」。订单表与本故事追加的列在同一个迁移里，这一条同时是 ADMIN-US-284 AC#22 的证据。部署验收：`migration-check.mjs` 的 `seedWorkspaceLogs()` 以初始管理员经 `admin_order_command` 建一张带订单项的订单，之后第二次安装（全量重跑产品迁移），摘要的 `secondRunSucceeded`、`workspaceLogsSeeded`、`dataUnchanged`（全部产品表与平台的 `rx_change`、`rx_sync_entity` 等逐表行数与内容摘要，含日志的时间戳）、`productDumpIdentical` 与 `catalogIdentical` 都为真。

## 技术笔记

- 为什么订单不分分支。工作台的分支与版本建在提交图上，只装仅经 PR 的实体；它们在工作台库里，切换分支换的是这个库的工作树。订单在另一个本机库（订单库）里，按「身份 × 工作台」建，不随分支切换而变；服务端的订单表也不在提交存储里。平台的 working-tree 本来就不让同步进来的数据进工作树（见 ADMIN-US-284 的背景）。所以这里不需要新机制，要的是把「切到哪里都一样」验收掉：AC#7～AC#9。
- 用户端只认主干。公开投影只在合并进主干时变化（[ADMIN-US-282](ADMIN-US-282-catalog-via-pr-public-projection.md) AC#1）：分支上还没合并的商品，用户看不到也下不了单。成员在分支上改的是「下一个版本的商品」，用户买的是「主干上已经公开的商品」，两者靠订单明细的快照解耦。AC#10 把关。
- 订单页在工作台外壳里，外壳上有分支芯片。订单页不显示任何与分支相关的状态；要不要在页面上写明「订单不随分支变化」，按推荐写成不写（入口旁已经有「直接生效，不经变更请求」），登记在[实施计划](../../plans/mixed-write-tasks.md#按推荐写成待确认)，待确认。
- 未保存输入照契约 C07：切换分支之前被拦下并定位到表单。已记下而未推送的订单操作在订单库里，与分支无关。AC#11 把关。新建与修改订单的表单是模态对话框，开着时够不到分支芯片；能挡住切换的只有订单详情里行内的处理备注。它不在对话框里，所以 `space-leave.ts` 加了 `markUnsavedInput()`：备注有未保存的输入时带上 `data-unsaved-input`，`focusOpenForm()` 没有开着的对话框时把焦点交给它，记下之后撤掉标记。
- 订单表的列：本故事给 ADMIN-US-284 的订单表追加来源与下单人、状态、处理备注。下单人记用户标识与脱敏邮箱，脱敏的口径与审计相同；持有 `read` 和 `manage` 的成员在线时经 `admin_order_emails` 查看完整邮箱，其他情况显示副本中的脱敏邮箱。成员因此拿得到下单人的用户标识，购物车的行标识不能由用户标识按公开公式派生（[ADMIN-US-285](ADMIN-US-285-storefront-login-cart.md)）。
- 用户订单的规则在服务端的订单命令里校验（[D-37](../../decisions.md#d-37本地优先订单服务端优先本机可离线)）：违反时这一个操作被拒并写明原因，进被拒清单，不影响同一次推送里别的操作。界面上按同一套规则显隐入口，服务端是最终的裁决。AC#4、AC#5、AC#14、AC#15 把关。用户订单的改单与状态动作被拒之后只能核对、移出清单，不提供重新编辑（ADMIN-US-284 的被拒清单）。
- 改单带状态，状态动作按状态机（AC#5 的口径，由实现定下，契约 C14「并发」）。成员建的订单的改单带着修订号，可以把状态改成待处理、已确认、已完成、已取消中的任何一种（AC#5 的「把状态改回待处理」）；修订号旧了就按已被他人修改被拒，状态值不是这四种写明「订单状态只能是待处理、已确认、已完成或已取消」，订单号、金额与状态之外的字段写明「改单只能改订单号、金额与状态；工作台归属不能修改」。确认、完成、取消与处理备注不带修订号，两种来源都按状态机裁决，状态机是它们唯一的并发裁决：两人同时处理时后到的按状态规则被拒，离线记下的确认在别人已完成之后推送同样被拒，不会把已完成悄悄改回已确认。用户订单的改单带状态照旧被拒（不合规则），状态只经状态动作改变。「成员自己建的订单不受这些约束」落到实现上是：明细与金额随时可改，状态可以经改单改成任何一种，任何状态都能删除，删除不要 manage；状态动作仍按状态机。订单页不给改状态的入口，按状态机（`transitionTarget()`）显隐状态动作与处理备注；改状态只经订单簿的改单（`OrderBook.update()` 的 `OrderUpdateDraft.status`）记下，即 AC#5 的「绕过界面」。从被拒清单重新编辑带状态的改单时，表单没有状态这一项，保存时沿用被拒的状态（`OrderRevision.draft`），不悄悄丢掉。替身服务端 `FakeOrderServer`（`order.testing.ts`）与迁移同一套改单规则。
- 防冒充（AC#14）。订单副本按下单人生成（[ADMIN-US-286](ADMIN-US-286-storefront-checkout-my-orders.md)），所以「来源为用户」本身就带着权限：谁能写出来源为用户、下单人是某人的订单，它就会出现在那个人的「我的订单」里；把用户订单的来源改成成员建的，又能绕开上面的规则。订单表对客户端只读，成员只能经订单命令写入，而这些命令不接受来源与下单人，也不改它们；来源为用户的订单只由下单命令产生。用户订单的订单项一并受管，随所属订单的删除级联删除时除外。
- 清理（AC#15）。任何邮箱都能注册，用户订单若一律不能删除，垃圾订单只能取消、永久留在每个成员的订单库里。所以已取消的用户订单可以删除，要 manage：删除是订单命令，与成员建的订单同一条路（含 [ADMIN-US-284](ADMIN-US-284-direct-write-orders.md) 对发起人的核对），订单项级联删除，订单副本在同一个事务里删掉。只限已取消，没处理完的订单不会消失。功能权限表（契约 C08，[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)）因此多一行 `orders-delete-cancelled`（要 edit 与 manage，没有时入口不出现），已在 242 的背景里写明由本故事追加。按推荐写成，登记在[实施计划](../../plans/mixed-write-tasks.md#按推荐写成待确认)，待确认。
- 处理备注给下单的用户看：ADMIN-US-286 的订单副本带着它。成员容易把它当内部备注写，所以用户订单的备注入口旁写明下单的用户看得到，成员建的订单没有这句。备选是拆成内部备注与给用户的说明两列，只有后者进副本，登记在[实施计划](../../plans/mixed-write-tasks.md#按推荐写成待确认)，待确认。AC#2 把关。
- 新订单怎样到成员眼前：管理端的显式边界不变。用户下单之后，订单页照 ADMIN-US-284 提示有待拉取的变更，成员点拉取才看到。备选是订单页自动拉取新订单，那要先修订契约 C07，登记在实施计划的待确认里。
- 额外工作树的标签页里订单页开不开放，实现时按契约 C11 的入口表定；开放的话内容与主工作树的标签页相同。
- 同步登记经 [ADMIN-US-281](ADMIN-US-281-mixed-install-set.md) 的辅助步骤，AC#12 把关。
- 交付前过独立安全评审（ADMIN-EPIC-011）：本故事改了订单表的写入规则。
- 落地记录（2026-12-13）：本故事的列、命令与规则没有另起迁移，与 ADMIN-US-284 合在 `202612130284` 里，订单命令只有一处定义，全量重跑到任何一个文件都不会出现「成员能改用户订单」的旧版本。处理订单是同一个入口 `admin_order_command(jsonb)` 的 `confirm`、`complete`、`cancel`、`note` 四种 `type`；成员建的订单改状态走 `update` 的 `order.status`。按规则被拒以回执返回：状态不允许是 `state`，改了不可改的字段是 `invalid`，删除已取消的用户订单而没有 manage 是 `forbidden`。只读成员调用以 42501（`detail` 为 `forbidden`）报出。用例的用户订单由夹具直接写入、不经用户端：集成用例的 `customerOrder()` 与全栈夹具 `/__customer-orders`（`shop/fixtures.mjs` 的 `insertCustomerOrders()`）都在同一个事务里调用 `admin_private.order_changed()`，下单人因此有订单副本，AC#14、AC#15 才验得到副本不变与随之删除。

## 实现文件

- `rx-admin-template/packages/shop-server/shop/migrations/202612140288_order_emails.sql` 与 `rx-admin-template/packages/orders/src/order-emails.ts` 按工作台、订单和管理权限读取当前邮箱。
- `rx-admin-template/packages/orders/src/order-entities.ts` 与 `order-list.ts` 定义独立订单库模型，驱动同步、状态操作、表单校验和列表视图。

- `rx-admin-template/packages/shop-server/shop/migrations/202612130284_orders.sql`（与 ADMIN-US-284 共用，已登记进 `shop/migrations.json`）— 订单的状态、处理备注、来源与下单人，处理订单的命令与用户订单的规则（含防冒充与清理）
- `rx-admin-template/packages/orders/src/order-view.ts` — 订单管理的列表、筛选、详情、状态动作、处理备注与删除入口，文字保持正文颜色；`order-book.ts` — 状态机 `transitionTarget()`、改单带状态（`OrderUpdateDraft`，重新编辑时沿用被拒的状态）与按操作的回执；`order.testing.ts` — `FakeOrderServer` 与迁移同一套改单与状态规则；`space-leave.ts` — `markUnsavedInput()`（处理备注拦下切换分支时回到输入）
- `rx-admin-template/packages/orders/src/order-messages.ts`、`messages.ts` — 改单与状态被拒的说明的英文
- `rx-admin-template/packages/orders/src/order-features.ts` — 功能权限表的 `orders-delete-cancelled` 一行
- `rx-admin-template/apps/{react,angular,vue}/src/app/pages/orders-page.*` 与 `space-pages.ts` — 三端只给宿主元素与订单库工厂（ADMIN-US-284）
- 用例：`rx-admin-template/packages/shop-server/src/server/orders.integration.spec.ts`（与 ADMIN-US-284 共用）、`rx-admin-template/packages/orders/src/order-book.integration.spec.ts`、`rx-admin-template/packages/shop-server/src/server/storefront.integration.spec.ts`（集成）；`src/client/space-leave.spec.ts`、`rx-admin-template/packages/orders/src/{order-book,order-view}.spec.ts`（单元）；`e2e/shell/orders-management.spec.ts`、`orders.spec.ts`、`orders.a11y.spec.ts`、`orders-support.ts`、`mixed-write-gateway.spec.ts` 与 `e2e/fullflow/storefront-admin.spec.ts`（全栈，夹具是 `e2e/shell/orders-support.ts` 的 `customerOrders()` 与商城服务的 `shop/fixtures.mjs`）
- `rx-admin-template/deploy/README.md` — 订单的状态与用户订单的规则；`shop/migrations.json` — 本迁移的摘要；`deploy/scripts/migration-check.mjs` — 部署验收第 1 步经订单命令写进一张订单之后比对第二次安装（AC#12）

## References

- [D-36 按实体定写入模式](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读)
- [共享契约 C14](../../collaboration-contract.md#c14写入模式直写实体与公开投影)
- [混合写入实施计划](../../plans/mixed-write-tasks.md)
- [ADMIN-US-284 订单服务端优先](ADMIN-US-284-direct-write-orders.md)
- [D-37 本地优先：订单服务端优先、本机可离线](../../decisions.md#d-37本地优先订单服务端优先本机可离线)
- [平台 US-033 按授权分区同步](../../../../requirements/stories/core/US-033-identity-scoped-read-sync.md)
- [平台 US-234 Supabase 租户内成员权限](../../../../requirements/stories/adapter/US-234-supabase-tenant-member-permissions.md)
- [ADMIN-EPIC-011](../../epics/ADMIN-EPIC-011.md)
