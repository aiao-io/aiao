# 计划与验收记录

实施计划、带日期的验收记录、指南与证据数据。当前范围与状态以[需求索引](../README.md)、`status-overview.md`、`roadmap.md` 和各 story 为准；验收记录、历史记录与证据数据只陈述当时的事实，不写故事现在是什么状态，也不作为当前状态的派生视图。

| 类别     | 文件名                        | 回答的问题                                                               |
| -------- | ----------------------------- | ------------------------------------------------------------------------ |
| 实施计划 | `<主题>-tasks.md`             | 已确定的方案、实施切片与任务清单；运行日志与测量结果放验收记录或证据数据 |
| 验收记录 | `<主题>-verification.md`      | 某一天验证了什么、证据来自哪一层                                         |
| 历史记录 | 文件顶部注明「历史记录」      | 已冻结的过程记录，不再维护；现行边界见它顶部指向的文档                   |
| 指南     | `<主题>.md`，不带日期         | 随代码演进的操作步骤，被故事 AC 引用，改代码时同步维护                   |
| 证据数据 | `evidence/<主题>-<日期>.json` | 验收记录与故事引用的原始测量数据，见下文「证据数据」                     |

产品规则整理在对应 story；计划记录研究结论、依赖与实施切片，不能替代实现证据。

## 实施计划

- [拆成独立仓库：方案与实施计划](standalone-repository-tasks.md)（实施中）：模板搬到自己的仓库 aiao-admin-template、协作包留在本仓库；六项决策、商城服务端搬家、协作包交付测试与部署件、本仓库的回归保障、发版前验证所有使用方、预演、随 0.1.0 切换与删除条件、退回点；对应 ADMIN-US-005、ADMIN-US-293，方向见 D-60。
- [ADMIN-US-290 阶段 E2 与 F 的构建计划](us290-e2-tasks.md)（已交付，历史计划）：客户端改用平台客户端、组合入口、常设扩展、下载与回执改走平台、上移对象的删除、全栈用例的传输层改动清单与切片顺序；方向见 D-42、D-49。
- [混合写入：订单服务端优先、商品仅经 PR、用户端](mixed-write-tasks.md)：安装集、服务端优先的订单、商品与公开投影、管理端的订单管理、用户端（独立的 Angular 应用、购物车、离线也能发起的下单）、两端的行为与串联用例、实施切片、按推荐写成待确认的几项，附 SQL 原型；对应 ADMIN-US-279～287，方向见 D-36 与它的修订、D-37。
- [统一工作台与外壳减负：改动清单](unified-workbench-tasks.md)：2026-12-01 的四项拍板、按推荐写成待确认的做法、新的信息架构、ADMIN-EPIC-006～010 逐条故事的处置（保留、改写、并入、新增、不交付）、平台缺口与实施顺序；方向见 D-25、D-26，与下一条计划冲突的部分以它为准。
- [同步、空间与分支体验重做：方案与实施计划](sync-workbench-redesign-tasks.md)：三种数据通道方案的比较与取舍、用户词汇、信息架构、角色模型、44 条故事的地图与九个交付阶段、30 条旧故事的处置、平台缺口与替代做法、待产品负责人确认的决策；对应 ADMIN-US-225～268，方向见 D-14～D-24。
- [协作后端收敛实施计划](collaboration-convergence-tasks.md)：差量提交与拆表、Supabase 原生读取与实时、只部署 Supabase、与平台 working-tree 的结合方式及平台缺口，对应 ADMIN-US-217～221。
- [Supabase 接入标准化：评估与实施计划](supabase-standardization-tasks.md)：Admin 需求与平台标准做法的逐项对照、平台缺口与故事、ADMIN-US-222～224 的顺序；方向见 D-11，D-14 修订了其中第 3 条。
- [Supabase 第二轮标准化计划](supabase-standardization-plan.md)：实体写入模式、安装集、服务端职责与 P0～P3 请求优化；承接仓库根目录原 `PLAN.md`。
- [Storefront 同步与缓存优化计划](storefront-sync-optimization.md)：P4～P8 的实测结果、批量读取协议、实时通知范围与后续解锁条件；承接仓库根目录原 `PLAN-SYNC-V2.md`。
- [Nexus 参考优化实施清单](nexus-template-optimization-tasks.md)：T01～T05 的方案与验收条件；T03 按 D-13 用 planning 夹具验收（ADMIN-US-101）。
- [应用模板孵化实施清单](incubation-tasks.md)：ADMIN-EPIC-001 首批故事的任务清单。

## 验收记录

- [ADMIN-US-290 阶段 E2 与 F 的运行记录](us290-verification.md)：CI 与临时检查、C24 复测、改动一万条记录的测量，各自的日期、提交与运行编号。
- [混合写入设计验证记录](mixed-write-verification.md)：2026-12-11 在三套一次性栈上对设计疑点的逐条验证、证据所在的层、推断与没有验证的部分；是立项之前的设计验证，不是任何故事的验收。
- [全库咨询锁并发基准记录](append-lock-benchmark-verification.md)：平台日志锁在购物车、结算、成员建单与发布合并混合并发时的锁占用、排队与各类耗时，饱和点与现实负载的对照，以及采样本身对吞吐的影响；是根 roadmap 批次 23 副线的验证项，不是任何故事的验收。
- [阶段 0 技术验证记录](sync-workbench-validation-verification.md)：ADMIN-US-226 十项验证的结论、实测数据、复验命令与处置。
- [工作台目标规模复测记录](workbench-scale-verification.md)：ADMIN-US-248 AC#1 在 5 万个主干版本上逐项对照预算表的实测、与 1000 个版本的增幅、超标项（团队页体积）的处置与合并总量上限的结论。
- [应用模板孵化基线本地验收](incubation-verification.md)：ADMIN-US-001 / ADMIN-US-002 的命令与结果。
- [完整客户端国际化本地验收](client-i18n-verification.md)：ADMIN-US-003 六项 AC 的三端实现、单测、构建与浏览器证据。
- [产品需求迁移验收](product-requirements-verification.md)：需求与门禁提升至产品根目录后的链接、回归、三端任务和 affected 验证（ADMIN-US-004）。
- [Nexus 参考 Dashboard 三端验收记录](nexus-dashboard-verification.md)：T01～T05 的三端结果、测试入口、复验命令及证据边界。
- [Dashboard 大日志量优化记录](dashboard-performance-verification.md)：T04 的方法、预算与前后测量。
- [三端构建体积与后端懒加载验收](bundle-size-verification.md)：T05 的首屏成本与懒加载结果。
- [需求优化复核](requirements-refinement-verification.md)：十项评审发现到共享契约、故事 AC 与性能脚本回归的映射；需求完善不代表协作功能完成。

## 需求评审

- [2026-12-06 Admin 产品需求深度评审](requirements-review-2026-12-06.md)：共享工作台的交付阻塞、待裁决边界与建议验收顺序。

## 历史记录

- [协作实现与验收记录](collaboration-implementation.md)：协作首版（ADMIN-US-201～216）在 2026-11-16～17 的实现与验收记录，已冻结；现行实现边界见[协作包 README](../../../packages/rx-collaboration/README.md)。

## 指南

- [三端页面扩展指南](custom-pages-navigation.md)：以 Dashboard 为例的懒加载页面、菜单、面包屑、页签、命令面板和搜索分页偏好的可复现步骤，ADMIN-US-102 AC#1 按它验收。接入一组新业务的步骤在[产品 README](../../README.md#接入一组新业务)。

## 证据数据

`evidence/` 下的 JSON 是测量当时的原始数据，入库后不再改写数值。文件名里的日期是本地日期（UTC+8），文件内的 `generatedAt` 是 UTC，所以 2026-11-18 的文件 `generatedAt` 可能落在 2026-11-17。多数文件没有记录被测代码的提交与产生它的命令；带 `baselineCommit` 的两份所记提交已不在当前仓库历史里。被测代码与复验命令以引用它的记录或故事为准：

| 文件                                                                                                                                                                            | 产生方式                                                                                                                                  | 引用方                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bundle-size-2026-11-16.json`                                                                                                                                                   | 三端 production 构建产物统计                                                                                                              | [三端构建体积与后端懒加载验收](bundle-size-verification.md)                                                                                            |
| `dashboard-performance-2026-11-16.json`                                                                                                                                         | `apps/react/scripts/profile-dashboard-activity.mjs`                                                                                       | [Dashboard 大日志量优化记录](dashboard-performance-verification.md)                                                                                    |
| `product-requirements-2026-11-16.json`                                                                                                                                          | 迁移当天的需求、目录与 Nx 接线快照                                                                                                        | [产品需求迁移验收](product-requirements-verification.md)                                                                                               |
| `collaboration-2026-11-16.json`                                                                                                                                                 | 协作首版当天的检查结果快照，逐 AC 数组只是当日状态，不作状态来源                                                                          | [协作实现与验收记录](collaboration-implementation.md)                                                                                                  |
| `collaboration-baseline-2026-11-17.json`、`collaboration-slice-{a,b,c,d,e}-2026-11-17.json`、`collaboration-slice-d-ac1-2026-11-17.json`、`collaboration-ac1-*-2026-11-18.json` | `rx-collaboration:benchmark-growth`（`scripts/workspace-growth-benchmark.mjs`）                                                           | [协作后端收敛实施计划](collaboration-convergence-tasks.md) 3.1 节、[ADMIN-US-218](../stories/collaboration/ADMIN-US-218-delta-commits-bounded-cost.md) |
| `collaboration-edge-resource-2026-11-18.json`、`collaboration-edge-resource-exchange-2026-11-18.json`                                                                           | `rx-collaboration:benchmark-edge`（`scripts/edge-resource-benchmark.mjs`）                                                                | [ADMIN-US-220](../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md) AC#3、收敛计划 4 节                                                  |
| `collaboration-edge-contract-2026-11-18.json`                                                                                                                                   | `contract.integration.spec.ts` 对 Node 与 Edge 两个入口的规范化结果                                                                       | [ADMIN-US-220](../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md) AC#2                                                                 |
| `append-lock-concurrency-2026-12-19.json`、`append-lock-concurrency-dense-2026-12-19.json`、`append-lock-sampler-check-2026-12-19.json`                                         | `rx-admin-template-shop-server:benchmark-append-lock`（`bench/append-lock.bench.ts`，量的时候还在协作包里）；后两份是一次接一次采样的对照 | [全库咨询锁并发基准记录](append-lock-benchmark-verification.md)                                                                                        |
