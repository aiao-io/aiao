---
id: ADMIN-US-283
title: 用户端应用：一个 Angular 页面，不登录就能看公开商品，内容自动更新
status: Done
priority: Medium
epic: ADMIN-EPIC-011
created: 2026-12-11
updated: 2026-12-15
tags: [admin, storefront, visitor, catalog, sync, offline, angular]
dependsOn: [ADMIN-US-282]
capabilities: [rx:US-033]
---

# 用户故事：用户端应用与公开商品

## 作为/我想要/以便

**作为** 没有账号的访客
**我想要** 打开用户端就能看到主干上标为公开的商品的名称、分类与售价，像普通网站一样不用点任何同步按钮
**以便** 公开的内容不需要先注册或被邀请才能看，管理端合并的改动我这边自己就会更新

## 背景

- 来源：[D-36](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 第 4 项与它 2026-12-12 的修订（用户端），规则见[共享契约](../../collaboration-contract.md#c14写入模式直写实体与公开投影) C14「用户端」，设计见[实施计划](../../plans/mixed-write-tasks.md#用户端)。归属 [ADMIN-EPIC-011](../../epics/ADMIN-EPIC-011.md)，前置 [ADMIN-US-282](ADMIN-US-282-catalog-via-pr-public-projection.md)；[ADMIN-US-285](ADMIN-US-285-storefront-login-cart.md) 与 [ADMIN-US-286](ADMIN-US-286-storefront-checkout-my-orders.md) 在它之上加登录、购物车与下单。
- 产品负责人的三句话：「我期望 rx-admin-template 可以只做一个用户端页面，使用 angular。用来配合管理端，完整测试整个过程」「设计一些普通用户在用户端的行为，来验证串联整个设计」「期望用户端不需要像管理端一样 push pull，看起来就像是一个普通的网站」。承载形式选的是独立的 Angular 应用。
- 现状：产品只有管理端的三个应用，全站先登录（[D-10](../../decisions.md#d-10全站登录与全局会话) 第 1 条）。用户端是产品的第四个应用，管理端不为它开任何例外。原先的做法是三端各加一个登录门之外的公开商品页，已由修订撤回。
- 用户端只做 Angular 一端。它不是管理端的第四个实现，是另一个应用，三端对称不适用。
- 读法是产品负责人早先的选择：只读的本机库经分区同步读公开投影，完成过一次同步之后离线可看。
- 自动同步是这次修订定的：用户端不出现推送、拉取与刷新，数据自动进出本机。契约 C07 的显式边界只约束管理端。
- 设计验证（[验证记录](../../plans/mixed-write-verification.md#计划的安装集上观察到的)）：不登录的 AiaoRX 实例经分区同步把公开商品拉进本机库；访客要成本价得到「列不存在」；访客调分区函数只得到 `public`。这些是客户端协议层与 PostgREST 层的结果。用户端的界面、自动同步与离线都没有验证。
- 不改写已交付的 AC：管理端的登录门不变，原先对 [ADMIN-US-201](ADMIN-US-201-supabase-email-otp-session.md) AC#1 与 [ADMIN-US-223](ADMIN-US-223-platform-supabase-session.md) AC#1 的例外不再需要。

## 范围边界

### In Scope

- 产品里新增一个 Angular 应用（用户端），只有一个页面；登记进产品归属、Nx 依赖、需求门禁的成员清单、本地开发环境、全栈用例的一次性栈与发布流水线
- 页面的商品区：列出公开商品的名称、分类、售价，可按名称筛选，有空态、载入中与出错三种状态
- 访客库：不绑定账号的只读本机库，只登记公开商品这一个只读实体，经 `public` 分区同步；客户端没有会话，用公开配置里的地址与公开密钥
- 自动同步：打开页面、回到前台、联网恢复时自动拉取，页面可见时定时拉取。页面没有推送、拉取、刷新这类入口，在线时不显示同步状态
- 离线：完成过一次同步之后离线可看，写明离线与内容的时间；从未同步过时写明首次打开需要联网
- 撤下的商品：下一次自动同步时从页面消失；在那之前离线看到的是旧内容
- 中英文两种界面语言，纳入既有的无障碍检查

### Out of Scope

- 登录与购物车（ADMIN-US-285），下单与我的订单（ADMIN-US-286）
- React 与 Vue 的用户端
- 管理端的任何改动：三端仍然全站先登录，没有登录门之外的页面
- 商品详情页、全文搜索、图片
- 访客的实时通知：访客加入不了私有频道，靠定时与事件拉取
- 搜索引擎收录与服务端渲染

## 验收标准

| #   | 前置条件                                                                                             | 操作                                                                                                                                                       | 预期结果                                                                                                                                   | 状态 |
| --- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 部署完成；主干上有两条公开商品与一条内部商品；浏览器没有任何会话                                     | 打开用户端                                                                                                                                                 | 不要求登录；列出两条公开商品的名称、分类、售价；没有内部商品，页面与它发出的请求里都没有成本价与工作台标识；页面上没有推送、拉取、刷新入口 | ✅   |
| 2   | 同 AC#1，页面开着                                                                                    | 合并者在管理端把一条公开商品改价并合并；访客不做任何操作                                                                                                   | 一个定时周期之内页面显示新售价                                                                                                             | ✅   |
| 3   | 同 AC#1，页面开着                                                                                    | 合并者把一条公开商品改成内部并合并，把内部那条改成公开并合并；访客不做任何操作                                                                             | 一个定时周期之内前者消失、后者出现                                                                                                         | ✅   |
| 4   | 访客打开过用户端并完成一次同步                                                                       | 断网后重新打开页面                                                                                                                                         | 显示上次同步到的商品，写明离线与内容的时间；不显示出错                                                                                     | ✅   |
| 5   | 从未打开过用户端的浏览器，断网                                                                       | 打开页面                                                                                                                                                   | 显示首次打开需要联网的说明，不显示半截数据                                                                                                 | ✅   |
| 6   | 访客完成过一次同步，列表里有甲、乙两条公开商品；访客随后离线，期间合并者把甲改成内部、把乙删除并合并 | 访客离线重新打开页面；联网后不做任何操作；再次断网并重新打开页面                                                                                           | 离线时仍列出甲、乙并写明内容的时间；联网后自动同步，两条都消失，页面上看不出哪一条是改为内部、哪一条是被删除；之后再离线打开也不出现       | ✅   |
| 7   | 页面开着；夹具让服务端不可达                                                                         | 等待两个定时周期；恢复之后再等一个周期                                                                                                                     | 页面保留已有内容，写明暂时连不上、会自动重试，不弹出阻断操作的错误；恢复之后提示消失，内容更新                                             | ✅   |
| 8   | 访客持有公开密钥，并知道公开商品的记录标识                                                           | 绕过界面：读主干记录、成员、邀请、工作台订单、别人的购物车与订单副本；写公开投影；请求工作台分区与个人分区的日志与快照；调用授权函数、存在性探针与下单函数 | 全部被拒或得到空；数据不变                                                                                                                 | ✅   |
| 9   | 管理端三端；浏览器没有任何会话                                                                       | 依次打开管理端的实体页、变更请求页、订单页                                                                                                                 | 都进入登录页，登录后回到原地址：管理端的登录门没有因为用户端开任何例外                                                                     | ✅   |
| 10  | 同一个浏览器里管理员已登录管理端                                                                     | 打开用户端，再回到管理端                                                                                                                                   | 用户端显示公开商品，不带出管理端的登录身份；回到管理端后会话、身份与本机库都没有变化                                                       | ✅   |
| 11  | 产品结构                                                                                             | 运行需求门禁，以及用户端的 lint、类型检查、单测与构建                                                                                                      | 用户端登记为产品成员，全部通过；管理端三端的产物里没有用户端的代码                                                                         | ✅   |
| 12  | 用户端，中英文两种界面语言                                                                           | 运行同一份用例：AC#1～AC#7 的界面部分与无障碍检查                                                                                                          | 两种语言都通过，文案齐全                                                                                                                   | ✅   |
| 13  | 用户端与管理端同源部署（夹具：同一个源下按路径分开）；两边各打开一次并完成同步                       | 断网后分别重新打开两边的页面；联网后再各打开一次                                                                                                           | 用户端显示上次同步到的公开商品，管理端照常离线冷启动；两边的离线外壳互不顶替，用户端的地址不会打开管理端的外壳，反之亦然                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（分支 `claude/rx-admin-template-features-43826c`，代码截至提交 `8458ed322`）：

- 各层怎么跑：用户端应用 `apps/storefront`（Nx 项目 `rx-admin-template-storefront`）的单元用例由 `rx-admin-template-storefront:test` 运行，PR CI 在 `8458ed322` 上通过。浏览器一层的用例在 [`e2e/storefront/`](../../../apps/fullstack-e2e/e2e/storefront/)，由 Playwright 项目 `storefront`（中文）与 `storefront-en`（英文，只跑带 `@bilingual` 的）运行，CI 里分别是三片与两片。一次性栈上的用户端用 `build-e2e` 的产物，定时周期缩到 5 秒，托管在自己的端口上（`browser-server.mjs` 的起始端口 + 6）；同源部署的用例另用一个端口（起始端口 + 7），Angular 管理端在站点根、用户端（`build-e2e-shop`）在 `/shop/`。集成用例需要 Docker，PR CI 的 `test (integration)` 任务在 `8458ed322` 上通过。产品代码自 `8458ed322` 之后没有改动（之后的提交只改了文档、CI 的分片计划与 bom 的 spec-typecheck 配置）；全栈 e2e 与三端比对在 PR CI run [49127494951](https://github.com/aiao-io/aiao/actions/runs/49127494951)（`3df7946f8`）上通过，下面引用的全栈用例在所列的每个 Playwright 项目上都通过。
- AC#1（✅，全栈 e2e 与单元）：
  - 全栈 e2e（`storefront`、`storefront-en`，run 49127494951 上通过）：[`catalog.spec.ts`](../../../apps/fullstack-e2e/e2e/storefront/catalog.spec.ts)「访客打开用户端：不要求登录，列出公开商品的名称、分类与售价，没有内部商品；页面与请求里没有成本价与工作台标识，没有推送、拉取、刷新入口（AC#1）」。用例先等每一个发往 Supabase 与 `/collaboration-api` 的请求（地址与请求体）和响应体都读完，再断言其中没有成本价、工作台标识与内部商品的标识，也核对公开配置的往返，并做无障碍检查。全流程 [`storefront-admin.spec.ts`](../../../apps/fullstack-e2e/e2e/fullflow/storefront-admin.spec.ts)「上架：管理员在分支上新增公开商品甲、乙，推送之后公开投影还没有它们，合并之后用户端（访客）不做任何操作就出现两条，只有名称、分类与售价（ADMIN-US-282 AC#1，ADMIN-US-283 AC#1、AC#2）」（`fullflow-react`、`fullflow-angular`、`fullflow-vue`，run 49127494951 上通过）经管理端界面真实合并，在用户端看结果。
  - 单元：[`storefront.spec.ts`](../../../apps/storefront/src/app/storefront.spec.ts)「在线读到公开配置：打开访客库的本地部分、阶段为可用；第一轮自动同步拉取公开商品并记下内容时间」；[`catalog-section.spec.ts`](../../../apps/storefront/src/app/sections/catalog-section.spec.ts)「列表：名称、分类与两位小数的售价；按名称筛选（不分大小写），筛不出时写明关键字」，以及「商品区的状态（ADMIN-US-283 AC#1、AC#4、AC#5、AC#7）」下的模板标题「%s」，取「启动中」「部署没配好」「首次打开读不到公开配置」「可用、从没同步过、在线：第一轮还在进行」「可用、从没同步过、离线」「可用、从没同步过、连不上」「同步过、没有公开商品」「同步过、有商品」「离线时照样列出上次同步到的商品」；[`app.spec.ts`](../../../apps/storefront/src/app/app.spec.ts)「在线且正常：不显示任何同步状态」；[`messages.spec.ts`](../../../apps/storefront/src/app/i18n/messages.spec.ts)「页面上没有推送、拉取、刷新入口的词条（契约 C14「用户端」）」。
- AC#2（✅，全栈 e2e 与单元）：
  - 全栈 e2e（`storefront`、`storefront-en`，run 49127494951 上通过）：`catalog.spec.ts`「合并者改了一件公开商品的售价：访客不做任何操作，一个周期之内显示新售价（AC#2）」。这里用夹具 `/__storefront-product` 直接写主干记录代替合并，触发的是同一个发布触发器。经管理端界面真实合并的是全流程「改价：管理员合并一次改价；抢在用户端更新之前按旧价结算被拒、指出甲的价格已变、购物车不变、没有生成订单；用户端不做任何操作，商品与购物车随后显示新价，按新价结算生成订单（ADMIN-US-283 AC#2，ADMIN-US-285 AC#5，ADMIN-US-286 AC#5）」与上面的「上架」一步（`fullflow-react`、`fullflow-angular`、`fullflow-vue`，run 49127494951 上通过）。
  - 单元：[`auto-sync.spec.ts`](../../../apps/storefront/src/app/sync/auto-sync.spec.ts)「打开页面就同步一轮，之后页面可见时每个周期一轮」「页面不可见时不定时；回到前台先补一轮，再重新计时」「离线时不发起同步、记下离线；联网恢复立即补一轮」。发布本身在 [ADMIN-US-282](ADMIN-US-282-catalog-via-pr-public-projection.md) 的集成用例里。
- AC#3（✅，全栈 e2e 与单元）：全栈 e2e（`storefront`、`storefront-en`，run 49127494951 上通过）`catalog.spec.ts`「一件公开商品改成内部、一件内部商品改成公开：一个周期之内前者消失、后者出现（AC#3）」，两处改动由夹具完成；全流程「撤下：管理员合并把甲改成内部；抢在用户端更新之前结算被拒、指出甲已下架、没有生成订单；用户端不做任何操作，甲从商品里消失、购物车里标为已下架；已生成的订单在两端都不受影响；移除甲之后乙单独结算成功（ADMIN-US-283 AC#3，ADMIN-US-285 AC#5，ADMIN-US-286 AC#6）」（`fullflow-react`、`fullflow-angular`、`fullflow-vue`，run 49127494951 上通过）经管理端合并。「内部商品改成公开」只在 `catalog.spec.ts` 里由夹具完成。单元同 AC#2。
- AC#4（✅，全栈 e2e 与单元）：全栈 e2e（`storefront`、`storefront-en`，run 49127494951 上通过）`catalog.spec.ts`「完成过一次同步之后断网重开：显示上次同步到的商品，写明离线与内容的时间，不显示出错（AC#4）」，做无障碍检查。单元：`app.spec.ts`「离线：写明离线与内容的时间（按界面语言格式化），不显示出错」；[`public-config.spec.ts`](../../../apps/storefront/src/app/data/public-config.spec.ts)「离线时用上次读到的那份，不发请求」；[`offline-shell.spec.ts`](../../../apps/storefront/src/app/data/offline-shell.spec.ts)「离线时导航回放外壳文档」；`catalog-section.spec.ts` 的模板标题「%s」取「离线时照样列出上次同步到的商品」。
- AC#5（✅，全栈 e2e 与单元）：全栈 e2e（`storefront`、`storefront-en`，run 49127494951 上通过）`catalog.spec.ts`「从没同步过的浏览器断网打开：显示首次打开需要联网的说明，不显示半截数据（AC#5）」，做无障碍检查。从没打开过用户端的浏览器断网时连页面都打不开（没有缓存的外壳），所以用例按「外壳已缓存、公开商品从没拉到过」来做：先在服务端不可达时打开一次，再断网重开。单元：`app.spec.ts`「离线且这台设备上从没同步过：只写离线，不编造内容时间」；`catalog-section.spec.ts`「首次打开需要联网与出错写明原因，不显示半截数据」；`storefront.spec.ts`「首次打开又离线：阶段为首次打开需要联网；联网恢复之后自动重新启动，不用刷新页面（AC#5）」「首次打开时在线却连不上服务：每个定时周期重试启动，连上之后照常载入（AC#5、AC#7）」「页面卸载之后不再重试启动」；`public-config.spec.ts`「从没读到过又离线：首次打开需要联网」。
- AC#6（✅，全栈 e2e）：`catalog.spec.ts`（`storefront`、`storefront-en`，run 49127494951 上通过）「离线期间甲改成内部、乙被删除：离线时仍列出两条并写明内容的时间；联网后两条都消失，再离线打开也不出现（AC#6）」，离线期间的改动由夹具写主干记录。两条移除事件除标识之外没有差别，由 ADMIN-US-282 AC#12 的集成用例核对。
- AC#7（✅，全栈 e2e 与单元）：全栈 e2e（`storefront`、`storefront-en`，run 49127494951 上通过）`catalog.spec.ts`「服务端不可达：保留已有内容，写明暂时连不上、会自动重试，不弹阻断操作的错误；恢复之后提示消失、内容更新（AC#7）」，做无障碍检查。单元：`storefront.spec.ts`「一轮拉取失败（连不上）：保留已有内容与内容时间，状态为暂时连不上；下一轮成功之后提示消失、内容时间更新（AC#7）」；`auto-sync.spec.ts`「失败时保留状态为暂时连不上、下一个周期自动重试，成功之后提示消失」；`app.spec.ts`「在线却连不上：写明暂时连不上、会自动重试；离线优先于连不上」。
- AC#8（✅，全栈 e2e 与集成）：
  - 全栈 e2e（`react`、`angular`、`vue`，带 `@local-fixture`，只持公开密钥经网关请求，不开浏览器页面，run 49127494951 上通过）：[`mixed-write-gateway.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/mixed-write-gateway.spec.ts)「访客只持有公开密钥、知道公开商品的标识，绕过界面：读不到主干记录、成员、邀请、工作台订单、别人的购物车与订单副本，写不进公开投影；请求工作台分区与个人分区的日志与快照、调用授权函数、存在性探针、推送、下单、取消与订单命令都被拒；数据不变（ADMIN-US-283 AC#8；ADMIN-US-284 AC#4、ADMIN-US-285 AC#10、ADMIN-US-286 AC#13 的访客一侧）」把整张清单跑一遍。另有 [`shell/catalog.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/catalog.spec.ts)「访客与登录的非成员经网关写不进公开投影，取不到成本价，读不到工作台的主干记录（ADMIN-US-282 AC#11、AC#12 的网关一侧）」（`react`、`angular`、`vue`，run 49127494951 上通过）。
  - 集成（数据库层，身份按 PostgREST 的访客角色注入）：[`catalog-publish.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/catalog-publish.integration.spec.ts)「管理员、只读成员、登录的非成员与访客对公开投影的插入、更新、删除都被拒或命中 0 行」「经平台的推送入口（rx_mutations 的插入、修改、删除）与批量写入口（rx_batch_upsert / update / delete）指向公开投影：全部被拒或命中 0 行，投影与 public 日志不变」，以及「甲从未公开、乙改为内部、丙公开过已删除：登录的非成员与访客读投影没有成本价一列，三者都不在投影与快照里；日志只留乙与丙公开期间的事件与一条移除事件，两条移除事件除标识外没有差别；日志、快照与通知里没有工作台标识与字段内容；探针对登录账号回答不存在、对访客拒绝」；[`install.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/install.integration.spec.ts)「分区函数：访客只得到 public；非成员与邮箱未验证的成员得到 public 与自己的 user: 区；三名成员另得到这个工作台」「授权函数：访客被拒；邮箱未验证的成员得到空；非成员只得到自己的个人分区；成员另得到这个工作台与自己的权限」「非成员、邮箱未验证的成员与访客请求这个工作台分区的日志与快照：被拒，原因是分区未授权，不返回任何行；成员读得到」；[`orders.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/orders.integration.spec.ts)「非成员、邮箱未验证的成员与访客：读不到订单与订单项，命令被拒，工作台分区的日志与快照被拒」；[`storefront.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/storefront.integration.spec.ts)「访客与邮箱未验证的账号写购物车被拒；授权函数对访客拒绝执行、对邮箱未验证的账号不交出个人分区（AC#10）」「访客与邮箱未验证的账号调用下单与取消都被拒；以别的账号为发起人提交下单与取消被拒；没有生成或改动任何订单（AC#13、AC#23）」。
  - 访客读成员、邀请、别人的购物车与订单副本，以及个人分区的日志与快照，只在上面的网关用例里；它在 run 49127494951 的 `react`、`angular`、`vue` 上通过。
- AC#9（✅，全栈 e2e）：[`space-routes.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/space-routes.spec.ts)「浏览器没有任何会话：依次打开实体页、变更请求页与订单页，都进入登录页、地址里带着原地址，登录后回到原地址（ADMIN-US-283 AC#9：管理端的登录门没有因为用户端开任何例外）」，带 `@bilingual`，在 `react`、`angular`、`vue` 与 `react-en`、`angular-en`、`vue-en` 上跑，run 49127494951 上六个项目都通过。`/entities/assets/AssetCategory`、`/pulls`、`/orders` 各用一个新的浏览器上下文，落到 `/login`，`redirect` 参数解码之后等于原地址（Vue Router 的查询串不转义 `/`，React 与 Angular 转义成 `%2F`，用例比对解码之后的值），验证码登录之后地址相同。
- AC#10（✅，全栈 e2e）：[`two-apps.spec.ts`](../../../apps/fullstack-e2e/e2e/storefront/two-apps.spec.ts) 的模板标题「管理员已登录管理端，同一个浏览器打开用户端：显示公开商品与「登录」，不带出管理端的身份；回到管理端会话、身份与本机库都没有变化（ADMIN-US-283 AC#10，${name}）」，`name` 取「跨源」与「同源」，只在 `storefront`（中文）上跑，run 49127494951 上两条都通过。管理端有一条未推送的修改（↑1）并开着订单页；用户端不显示管理员的邮箱；回到管理端刷新之后账号与 ↑1 都在，管理端的本机库一个不少。管理端一侧只用 Angular 的产物。访客会话层的选项（见技术笔记）没有直接的单元用例，`storefront.spec.ts` 里它是替身。
- AC#11（✅，门禁、单元、构建与部署验收）：
  - 产品成员与用户端自己的目标：需求门禁的成员清单（`scripts/check-requirements.mjs` 的 `PRODUCT_MEMBERS`）有 `storefront`。PR CI 在 `8458ed322` 上：`rx-admin-template-storefront:test` 通过，它依赖需求门禁（`requirements-check`、`requirements-test`）与 `admin-isolation-check`；`rx-admin-template-storefront:build:production` 通过；用户端的 `lint` 与 `typecheck` 通过（同一个 CI 任务因别的产品的 `aiao-bom:spec-typecheck` 失败而标红，与本故事无关）。
  - 依赖图（单元，`admin-isolation-check` 运行 [`check-admin-isolation.spec.mjs`](../../../apps/storefront/scripts/check-admin-isolation.spec.mjs)）：「当前工作区：管理端三端都不依赖、不打包用户端（ADMIN-US-283 AC#11）」对真实工作区；合成依赖图的「三端只依赖协作包与平台：通过；全栈用例项目依赖用户端不算」「任一端经别的项目间接依赖用户端：写出整条依赖链」「依赖了全栈用例项目（它依赖用户端）也算依赖用户端」「构建配置把用户端的目录当作资源、或隐式依赖用户端：依赖图看不到，按目标配置查出来」「项目根目录下的配置文件写了用户端的路径或包名（例如打包别名）：列出该文件」「「storefront」作为普通词出现（例如订单来源的文案）不算指向用户端」「依赖图里缺了用户端或任一端（项目改了名）：报错，不当作通过」「项目根目录下的配置文件：只取根目录这一层的配置，不进源码目录」。
  - 产物（单元，`rx-admin-template:deploy-test` 运行 [`deploy/scripts/admin-isolation.spec.mjs`](../../../deploy/scripts/admin-isolation.spec.mjs)，PR CI 在 `8458ed322` 上通过）：「管理端产物里没有用户端的代码（ADMIN-US-283 AC#11，第 7 步对预览、第 8 步对当前版本）」下的「干净的管理端发布目录（带着原样拷进来的外壳 Service Worker）：通过，报出扫过的文件数」「脚本里有用户端的标记：失败，写明文件与标记」「用户端的文件拷进了管理端产物：按文件名认出」「站点根下用户端自己的子路径目录不扫，更深处同名的目录照扫」「wasm、图片、字体等二进制文件不读」「一个可扫描的文件都没有：失败（空目录证明不了什么）」；「用户端的标记只属于用户端」下的「管理端三端与订单包的源码、协作包编译后的客户端与共享代码、管理端外壳的 Service Worker 里都没有任何一个标记」（协作包查的是装好的包里的 `dist`；`8458ed322` 那次查的是它的 `src`）「每个标记都在用户端打进产物的源码里（src、public 与 app.config.json），标记不会过时」。
  - 部署验收：CI 发布验收 run [49111420981](https://github.com/aiao-io/aiao/actions/runs/49111420981)（`8458ed322`）九步全部成功。工作流第 2 步运行 `deploy-local`：它的第 7 步对经 `staged` 链接的三端预览目录、第 8 步切换之后对经 `current` 链接的三端目录，逐个读脚本、页面、样式与 JSON，找 `deploy/scripts/lib/stack.mjs` 的 `storefrontMarkers`，三端都没有一处，第 7 步的日志写明三端产物里没有用户端的代码。
- AC#12（✅，全栈 e2e 与单元）：
  - 全栈 e2e：`catalog.spec.ts` 的每一条（AC#1～AC#7）都带 `@bilingual`，在 `storefront` 与 `storefront-en` 各跑一遍，run 49127494951 上两个项目都通过；无障碍检查（`support.ts` 的 `expectAccessible`）在 AC#1 的在线列表、AC#4 的离线、AC#5 的首次打开与 AC#7 的连不上四种状态上。
  - 单元：`messages.spec.ts`「两种语言逐键对齐，没有空词条」「同一个词条两种语言的参数相同」「页面与提示引用的每个词条在两种语言里都有」「两种语言都能格式化每个词条（ICU 语法正确），英文里没有中文」；`app.spec.ts`「英文界面：离线行与内容时间写成英文」；`catalog-section.spec.ts`「英文界面：同样的状态写成英文」，以及模板标题「「加入购物车」的可访问名称含按钮上看得见的文字（WCAG 2.5.3 名称含标签，axe label-content-name-mismatch）：%s」，取 `zh-CN` 与 `en-US`；[`text-contrast.spec.ts`](../../../apps/storefront/src/app/text-contrast.spec.ts)「页面模板里有文字的元素都不用 text-warning / text-info / text-success / text-error，语气色只给装饰图标」。
- AC#13（✅，全栈 e2e 与单元）：
  - 全栈 e2e（`storefront`，中文，同源端口，run 49127494951 上通过）：`two-apps.spec.ts`「同源部署：两边各打开一次并完成同步之后断网重开：用户端显示上次同步到的公开商品，管理端照常离线冷启动；两边的离线外壳互不顶替（ADMIN-US-283 AC#13）」。用例核对 Service Worker 恰好注册在 `/` 与 `/shop/`、管理端的缓存里没有 `/shop/` 的地址、用户端的缓存里没有 `/shop/` 之外的地址；断网、关掉所有标签页之后各自重开，每个页面上都没有另一个应用的 testid。管理端一侧只用 Angular 的产物。
  - 单元：协作包 [`collaboration-sw.spec.ts`](../../../../packages/rx-collaboration/src/client/collaboration-sw.spec.ts)「协作页面的离线 Service Worker：同源部署的另一个应用（ADMIN-US-283 AC#13）」下的模板标题「子路径下另一个应用的资源不拦截、不缓存、离线也不由它回放：%s」（取「用户端的入口」「用户端的样式」「用户端的 wasm」「用户端的图标」「部署在别的子路径」）与「页面交来的清单里子路径下另一个应用的资源不预取」；用户端 `offline-shell.spec.ts`「注册在页面所在的目录：同源部署在 /shop/ 时 scope 是 /shop/，单独部署时是站点根」「管理端外壳的导航回退不接管用户端的地址（同源部署在 /shop/）」「缓存前缀与管理端不同：激活时只清自己前缀下的旧缓存」。
- 发布流水线里的用户端（不对应某一条 AC）：本地预演把用户端挂在三端每个站点的 `/shop/` 下，`deploy-local` 第 7、8 步核对它，单元是 [`deploy/scripts/storefront.spec.mjs`](../../../deploy/scripts/storefront.spec.mjs)「首页是本次发布的、按子路径构建、子路径下的地址回到用户端、脚本与离线外壳按 JavaScript 下发、同源公开配置正确」等；run 49111420981 里这两步都通过。
- 复验：
  - `pnpm nx run rx-admin-template-storefront:test`
  - `pnpm nx run rx-admin-template:deploy-test`
  - `pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --project=storefront --project=storefront-en`

## 技术笔记

- 应用的位置与名字：`rx-admin-template/apps/storefront`，Nx 项目 `rx-admin-template-storefront`。按推荐写成，登记在[实施计划](../../plans/mixed-write-tasks.md#按推荐写成待确认)第 14 项，待确认。它只依赖产品的协作包与平台公共包，不导入管理端应用的 `src/*`（产品 [AGENTS](../../../AGENTS.md)）。
- 访客库以匿名身份读取公开投影（名称、分类、售价）。它经平台的分区只读协议拉取 `public` 分区：平台的生产权限脚本只把这套协议的执行权给访客，日志协议、推送与存在性探针都不给（平台 US-225）。库名以 `storefront-visitor` 开头，摘要取自 `app.config.json` 的 `visitorDbName` 与项目 origin。升级前的固定库保留给原项目。实体是 `PublishedCatalogItem`，每一轮自动同步拉取一次 `public` 分区的全部公开商品（[`databases.ts`](../../../apps/storefront/src/app/data/databases.ts)、[`storefront.ts`](../../../apps/storefront/src/app/storefront.ts)）。
- 没有会话的客户端：访客不登录，不保存也不刷新令牌。登录之后的客户端与会话归 ADMIN-US-285。按 supabase-js 的选项核实之后的做法（2026-12-13）：访客库的远端适配器用一个单独的会话层 `createVisitorSession()`（[`session.ts`](../../../apps/storefront/src/app/data/session.ts)）。它是平台会话层 `SupabaseSession`，开了 `visitor: true`，没有会话时以访客（anon）身份访问。交给 supabase-js `createClient` 的 `auth` 选项是 `persistSession: false`（会话只在内存，不写本机存储）、`autoRefreshToken: false`（不刷新令牌）与 `detectSessionInUrl: false`。存储键是 `aiao.storefront.visitor` 与 `aiao.storefront.visitor-auth`，与用户端的登录会话（`aiao.storefront.session`、`aiao.storefront.auth`）和管理端（`admin-collaboration-session:*`、`admin-collaboration-auth:*`）都不同。登录与否都不改变访客库的身份；启动不需要联网。
- 自动同步的时机：打开页面、回到前台、联网恢复，以及页面可见时的定时（周期 60 秒，产品负责人 2026-12-24 确认，登记在[实施计划](../../plans/mixed-write-tasks.md#按推荐写成待确认)第 15 项；落在 `app.config.json` 的 `syncIntervalSeconds`。全栈用例的 `build-e2e` 与 `build-e2e-shop` 产物换上 `src/e2e-fixture/app-config.ts`，周期缩到 5 秒；单个页面可以在载入之前往 `localStorage` 的 `storefront-e2e.sync-interval-seconds` 写一个秒数另设周期，ADMIN-US-285 AC#3 的实时通知用例用它把第二台设备调成 10 分钟，正式产物不含这个开关）。访客加入不了私有频道，没有实时通知。这是契约 C07 显式边界的例外，只对用户端成立（契约 C14「用户端」）。同步用的是平台现成的入口，由用户端在这些时机调用（[`auto-sync.ts`](../../../apps/storefront/src/app/sync/auto-sync.ts)）；一轮拉取失败时保留已有内容与内容时间，状态是「暂时连不上」，下一个周期自动重试，成功之后提示消失，不打断页面。AC#7 把关。
- 用户端从同源的 `/collaboration-api/config` 读取并缓存 Supabase 地址与公开密钥，不调用协作命令。完成过一次同步后，回访时直接用缓存配置打开访客库。首个本地查询结果返回前保留标题与筛选框，不显示载入提示或空态。商品展示不等待配置刷新、会话确认或远端同步，身份确认前不可加购。
- 在线时并行刷新公开配置，离线或服务不可达时沿用本机配置。服务返回无效配置时显示配置错误。有效配置的项目 origin 变化时，关闭旧访客库，切换到新项目的访客库、商品缓存和会话再启动远端同步。
- 首次打开（AC#5，落地补的行为）：启动时读不到公开配置、本机也没有缓存，阶段是「首次打开需要联网」。之后在 `online` 事件上、并且每个定时周期重试启动一次，后一条照顾「在线却连不上服务」；连上之后照常载入，不用刷新页面。页面卸载时取消重试。
- 离线：管理端三端有离线可用的应用外壳（工作台的离线冷启动靠它）。用户端要有同样的外壳缓存；协作包的那一套能不能脱离工作台单独使用，实现时核实，不能就给用户端单配。同源部署（[ADMIN-US-285](ADMIN-US-285-storefront-login-cart.md) AC#12 允许）时两边的外壳不能互相顶替：管理端的外壳以 scope `/` 注册（协作包的 [`offline-shell.ts`](../../../../packages/rx-collaboration/src/client/offline-shell.ts)），用户端不能原样复用 `prepareOfflineShell()`，要用自己的脚本、更窄的 scope 与独立的缓存前缀，管理端外壳的导航回退也不能接管用户端的地址。AC#4～AC#6、AC#13 把关。落地（2026-12-13）：
  - 用户端单配：Service Worker 是 [`storefront-sw.js`](../../../apps/storefront/public/storefront-sw.js)，注册在页面的 base 所在的目录（单独一个源时是 `/`，同源部署在 `/shop/` 时是 `/shop/`），缓存前缀 `storefront-shell-v1`，只应答自己 scope 之内的导航与静态资源，公开配置与 Supabase 的请求不经它（[`offline-shell.ts`](../../../apps/storefront/src/app/data/offline-shell.ts)）。
  - 管理端外壳随之收窄（协作包 [`collaboration-sw.js`](../../../../packages/rx-collaboration/public/collaboration-sw.js)）：导航回退只认工作台的路由（含三端登记的订单页 `/orders`），静态资源只认管理端产物的位置，即站点根下的文件与 `assets/`、`sqlite-wasm/`、`media/` 三个目录。改之前，用户端的外壳接管 `/shop/` 的页面之前，管理端外壳会把 `/shop/` 下的资源缓存进自己的缓存。因此子路径不能与工作台的路由或这三个目录同名，两份 README 都写了。开发服务器的路径（`/src`、`/@vite`）不再被它缓存。
- 撤下与离线：访客库是本机副本，服务端撤下一条商品之后，离线的访客在下一次成功同步之前仍看得到它。这是「可离线看」的代价，页面离线时写明内容的时间，不另加过期失效。移除靠 `public` 分区日志里保留的移除事件（[ADMIN-US-282](ADMIN-US-282-catalog-via-pr-public-projection.md) AC#12）：改为内部与删除在访客这一侧是同一种移除。AC#3 验在线，AC#6 验撤下发生在离线期间。按推荐写成，登记在[实施计划](../../plans/mixed-write-tasks.md#按推荐写成待确认)第 10 项，待确认。
- 运行环境多出来的东西：发布流水线多一个静态产物；本地开发多一个端口（落地为 4210：推荐的 4209 已是开发导航的端口，见[实施计划的实现记录](../../plans/mixed-write-tasks.md#实现记录2026-12-13)；管理端是 4206～4208）；全栈用例的一次性栈多起一个静态服务。用户端只有一端，全栈用例里它是单独的一组用例；与管理端对着跑的串联用例归 ADMIN-US-286。落地（2026-12-13）：
  - 全栈用例的一次性栈：用户端在起始端口 + 6；另有一个同源部署的端口（起始端口 + 7），Angular 管理端的产物在站点根，按 `--base-href /shop/` 构建的用户端（`build-e2e-shop`）在 `/shop/`，这个端口登记进允许的来源。用户端的 Playwright 项目是 `storefront` 与 `storefront-en`，不参与三端比对。
  - 本地预演与发布流水线：第 5 步按子路径构建用户端（`--baseHref=/shop/`），第 6 步拷进 `releases/<发布 ID>/web/storefront/`，nginx 把三端每个站点的 `/shop/` 交给同一状态（`current` / `staged`）的用户端，第 7 步对预览、第 8 步对切换后的当前版本核对它，同时逐个扫描三端的产物里有没有用户端的代码（见下一条）。托管上线的两种做法（单独一个源，或管理端站点的子路径）见部署手册第 10 节第 10 条。
- 产品结构（AC#11）：`admin-isolation-check` 是用户端的一个不缓存的 Nx 目标，`test` 依赖它（[`check-admin-isolation.mjs`](../../../apps/storefront/scripts/check-admin-isolation.mjs)）。它用 Nx 的项目依赖图，沿管理端三端各自的传递依赖找用户端，找到就失败并写出整条依赖链；依赖图看不到的路径另按目标配置、隐式依赖与项目根目录下的配置文件查。用户端 `test` 的输入包括管理端三端与产品的 `packages/**`，管理端一改，affected 就会选中这项检查；只改平台包时 affected 不选它，主干的全量运行照样会跑。依赖图之外，发布流水线逐个扫描管理端的产物：`deploy-local` 第 7 步对经 `staged` 链接的三端预览目录、第 8 步对切换之后经 `current` 链接的三端目录，读脚本、页面、样式、JSON、Web 应用清单与源码映射（二进制文件不读），找用户端独有的标记 `storefrontMarkers`（[`deploy/scripts/lib/stack.mjs`](../../../deploy/scripts/lib/stack.mjs)：下单与取消的 RPC 名、购物车与订单副本的表名、`storefront-sw.js` 与离线外壳的缓存前缀、本机存储的前缀与库名），文件内容或相对路径里有一处就失败并写明文件与标记；第 8 步失败时随之切回上一个发布。站点根下用户端自己的 `/shop/` 目录不扫；一个可读的文本产物都没有时同样失败。标记只取用户端源码里有、管理端三端与协作包客户端里都没有的字符串，单元用例两边都核对，标记过时会先在单元用例里失败。
- 接受的残余：产物扫描只认得 `storefrontMarkers` 里的字符串，用户端里不含任何标记的纯界面代码（例如一个只有模板的组件）进了管理端的产物，扫描看不出来。接受的理由：这种代码要进管理端的产物，只能经项目依赖、构建配置的资源或路径别名，这几条路径都由依赖图那一层的检查拦下；标记覆盖的是用户端独有的数据路径（下单、购物车、订单副本、离线外壳与本机存储），它们一旦进了管理端，后果是管理端带着用户端的写入面，这正是扫描要拦的。
- 浏览器用例的已知取舍：`catalog.spec.ts` 里的改价、改可见范围与删除由夹具直接写主干记录，代替管理端的合并（触发的是同一个发布触发器）；经管理端界面合并的一条链在 ADMIN-US-286 AC#18 的全流程里。同一个浏览器里的两个应用（AC#10、AC#13）只用 Angular 管理端的产物：三端的外壳出自协作包的同一份 `collaboration-sw.js`，会话层也是协作包的同一份，三端之间的差别在界面，三端对称由管理端自己的三端比对把关。AC#9 的登录门比对 `redirect` 参数解码之后的值：Vue Router 的查询串不转义 `/`，React 与 Angular 转义成 `%2F`，都是同一个原地址。

## 实现文件

- `rx-admin-template/apps/storefront/`（新增）— 用户端应用：
  - `src/app/storefront.ts`（页面模型：启动与阶段、访客库与自动同步的每一轮、内容时间、首次打开的重试）、`src/app/app.ts`（页面与顶部的状态行）、`src/app/sections/catalog-section.ts`（商品区：载入中、首次打开、出错、空态、筛不出与列表）
  - `src/app/data/databases.ts`（访客库）、`src/app/data/session.ts`（访客会话层 `createVisitorSession()`）、`src/app/data/public-config.ts`（公开配置与缓存）、`src/app/data/offline-shell.ts` 与 `public/storefront-sw.js`（离线外壳）
  - `src/app/sync/auto-sync.ts`（自动同步的时机）、`src/app/model/entities.ts`（公开商品实体）、`src/app/i18n/messages.ts`（中英文词条）、`app.config.json`（库名、存储前缀、定时周期）
  - `src/e2e-fixture/app-config.ts`（全栈用例构建的配置：5 秒的周期与单页另设周期的开关）、`src/app/text-contrast.spec.ts`（文字不用语气色）
  - `scripts/check-admin-isolation.mjs` 与它的用例、`project.json`（`build`、`build-e2e`、`build-e2e-shop`、`admin-isolation-check`）、`README.md`
- `packages/rx-collaboration/public/collaboration-sw.js` — 管理端外壳只认自己产物的位置与工作台的路由，不碰同源子路径下的用户端
- `rx-admin-template/AGENTS.md`、`rx-admin-template/requirements/CONVENTIONS.md`「多应用产品归属」、`rx-admin-template/scripts/check-requirements.mjs` 的成员清单 — 产品多一个成员
- `packages/rx-collaboration/scripts/browser-server.mjs`、`scripts/e2e-fixtures.mjs`（`/__storefront-product` 等夹具）、`playwright.config.ts`（`storefront`、`storefront-en` 项目）、`rx-admin-template/apps/fullstack-e2e/project.json` — 一次性栈多起用户端与同源部署的端口；仓库根 `scripts/ci/plan-e2e-jobs.mjs` — CI 的分片
- `rx-admin-template/apps/fullstack-e2e/e2e/storefront/catalog.spec.ts`、`two-apps.spec.ts`、`support.ts` — 用户端的用例（AC#1～AC#7、AC#10、AC#12、AC#13）；`e2e/shell/space-routes.spec.ts`（AC#9）；`e2e/shell/mixed-write-gateway.spec.ts`（AC#8）；`e2e/fullflow/storefront-admin.spec.ts`（经管理端合并的上架、改价、撤下）
- `rx-admin-template/scripts/dev/services.mjs`、`dashboard.mjs` 与本地开发入口 — 开发服务器 4210
- `rx-admin-template/deploy/scripts/deploy-local.mjs`、`deploy/scripts/storefront.spec.mjs`、`deploy/local/nginx.conf` — 发布流水线与本地预演的 `/shop/`
- `rx-admin-template/deploy/scripts/lib/stack.mjs`（`storefrontMarkers`、`storefrontLeaks`、`checkAdminIsolation`）与 `deploy/scripts/admin-isolation.spec.mjs` — 第 7、8 步扫描管理端三端的产物（AC#11）
- `rx-admin-template/README.md`、`rx-admin-template/deploy/README.md` — 用户端的说明

## References

- [D-36 按实体定写入模式](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读)
- [共享契约 C14](../../collaboration-contract.md#c14写入模式直写实体与公开投影)
- [混合写入实施计划](../../plans/mixed-write-tasks.md)与[验证记录](../../plans/mixed-write-verification.md)
- [平台 US-033 按授权分区同步](../../../../requirements/stories/core/US-033-identity-scoped-read-sync.md)
- [平台 US-225 Supabase 日志同步的访问底线](../../../../requirements/stories/adapter/US-225-supabase-sync-protocol-access-baseline.md)
- [ADMIN-EPIC-011](../../epics/ADMIN-EPIC-011.md)
