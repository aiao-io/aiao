# Admin 产品需求

当前交付：[91/93 已交付]。部署与真实邮件相关的验收按 [D-12](decisions.md#d-12验收环境用本地自托管-supabase) 在本地自托管 Supabase 上完成，示例实体替换按 [D-13](decisions.md#d-13示例实体替换用-planning-夹具验收) 用 planning 夹具验收；协作首版（ADMIN-US-201～216）、部署与运维（ADMIN-US-217、ADMIN-US-220）、Supabase 接入标准化（ADMIN-US-222～224）与示例实体替换（ADMIN-US-101）都已 `Done`。状态真相源为 `stories/<domain>/ADMIN-US-*.md` 的 YAML `status`，其余视图由故事派生。首发基于当前数据与本机记录格式。预演版本的升级故事已归档。见 [D-31](decisions.md#d-31首发无需旧版本升级)。

## 当前范围

以 `rx-admin-template` 为产品根目录，在当前 Nx 工作区统一维护 Angular / React / Vue 三端 Admin 应用模板的需求。应用需求基线、统一配置、国际化、页面扩展、产品根需求与协作后端收敛已按本地同层证据交付。协作首版（ADMIN-US-201～216）与部署运维（ADMIN-US-217、ADMIN-US-220）按 D-12 在本地自托管 Supabase 上验收；产品尚未部署到托管 Supabase，上线复验按 D-39 也在预演栈上完成（[ADMIN-US-270](stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md)），只有托管环境才有的事项留在部署手册第 10 节的上线清单。默认资产样例保留，第二组业务 planning 夹具按[接入路径](../README.md#接入一组新业务)接入（ADMIN-US-101）。

协作产品模型固定为：**团队空间 → 任务草稿/分支 → 持续提交 → 数据 PR → 讨论、差异与最终候选 → 审核 → 有权限成员原子合并到共享数据**。本目录的故事只描述目标行为和验收条件，不把现有 AiaoRX 插件、Supabase 适配器或交互原型当作已经完成的应用闭环；协作实现记录见 [协作实现与验收记录](plans/collaboration-implementation.md)。

下一批次（ADMIN-EPIC-006～010，51 条故事，交付 46 条，另 5 条按 [D-38](decisions.md#d-38撤回受阻的五条故事并归档) 撤回并归档；阶段 0 的技术验证已收口（ADMIN-US-226），进度见[状态总览](status-overview.md)）重做同步与分支体验：所有人进入同一个共享工作台，每人在自己的分支上修改与推送，推送与拉取合成一个按钮，按角色显隐，分支管理，主干保护与审核精简，压缩合并，工作台具备概览、搜索、实体与未推送修改的导出和云端重建之后下线本机工作台库（旧本机数据不做过渡，工作台不提供从备份文件恢复，见 [D-29](decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)）。交付后的产品模型是 **共享工作台 → 主干 → 自己的分支 → 推送 / 拉取 → 变更请求 → 压缩合并进主干**。方向见 [D-14～D-24](decisions.md#d-14单一数据通道) 与 2026-12-01 的 [D-25](decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)；方案与故事地图见[实施计划](plans/sync-workbench-redesign-tasks.md)，受影响故事的处置见[统一工作台改动清单](plans/unified-workbench-tasks.md)；共用规则见[共享契约的下一版规则](collaboration-contract.md#下一版规则)，C12 优先。阶段 0 的技术验证决定后续故事按原设计交付、改做法还是改 Blocked。这批故事交付之前，上面的首版模型仍是已交付行为。

再下一批（[ADMIN-EPIC-011](epics/ADMIN-EPIC-011.md) 的 9 条故事，另有 2 条安全收口归 ADMIN-EPIC-004，11 条都已交付：服务端的迁移、三端订单页、用户端应用与全流程用例，全栈 e2e 与 `test (integration)` 在 PR CI 上通过；ADMIN-US-288 与 ADMIN-US-289 是之后追加的用户端同步优化与订单页标准实体列表，见[状态总览](status-overview.md#admin-epic-011-混合写入与访客读取)）按 [D-36](decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 让两种写入方式并存：订单经服务端命令写入、本机照常离线操作（[D-37](decisions.md#d-37本地优先订单服务端优先本机可离线)），商品仅经变更请求进主干，主干上标为公开的商品不登录就能看。产品另加一个 Angular 用户端：访客看公开商品，登录的普通用户有同步的购物车、能下单（离线也能发起），订单由成员在管理端处理。仅经变更请求的实体仍只走提交交换，管理端三端仍然全站先登录。

正在进行：模板拆到自己的仓库 aiao-admin-template（[ADMIN-EPIC-012](epics/ADMIN-EPIC-012.md)，2 条故事，依据 [D-60](decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)）。搬走之前，下文写的目录、命令与共用工作区照旧。

范围依据见 [D-01](decisions.md#d-01在当前仓库孵化)、D-60 和 [D-06](decisions.md#d-06数据协作的产品模型)。

## 导航

| 文档                                                             | 用途                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------- |
| [CONVENTIONS.md](CONVENTIONS.md)                                 | 编号段、引用规则与应用门禁                                |
| [status-overview.md](status-overview.md)                         | 故事状态与统计                                            |
| [roadmap.md](roadmap.md)                                         | 当前批次、协作闭环顺序与前置                              |
| [协作包的契约](../../packages/rx-collaboration/docs/contract.md) | 协作包的现行规则：状态、并发、合并预览与审核              |
| [collaboration-contract.md](collaboration-contract.md)           | 商品、订单、购物车与用户端的规则（C14）；协作包规则的历史 |
| [decisions.md](decisions.md)                                     | 生效决策与执行条件                                        |
| [capability-matrix.md](capability-matrix.md)                     | 当前能力与未验边界                                        |
| [verification-report.md](verification-report.md)                 | 本地验收证据与待验项                                      |
| [ac-continuity.md](ac-continuity.md)                             | 旧 AC 去向与证据入口                                      |
| [future-requirements.md](future-requirements.md)                 | 长期目标与后续候选                                        |
| [epics/ADMIN-EPIC-001.md](epics/ADMIN-EPIC-001.md)               | 应用模板孵化范围                                          |
| [epics/ADMIN-EPIC-002.md](epics/ADMIN-EPIC-002.md)               | 认证与团队工作区                                          |
| [epics/ADMIN-EPIC-003.md](epics/ADMIN-EPIC-003.md)               | 数据变更中心与合并治理                                    |
| [epics/ADMIN-EPIC-004.md](epics/ADMIN-EPIC-004.md)               | 协作后端收敛、部署与运维                                  |
| [epics/ADMIN-EPIC-005.md](epics/ADMIN-EPIC-005.md)               | Supabase 接入标准化                                       |
| [epics/ADMIN-EPIC-006.md](epics/ADMIN-EPIC-006.md)               | 显式同步与外壳同步工作台                                  |
| [epics/ADMIN-EPIC-007.md](epics/ADMIN-EPIC-007.md)               | 工作台与按角色显隐                                        |
| [epics/ADMIN-EPIC-008.md](epics/ADMIN-EPIC-008.md)               | 分支与工作树                                              |
| [epics/ADMIN-EPIC-009.md](epics/ADMIN-EPIC-009.md)               | 主干保护与审核精简                                        |
| [epics/ADMIN-EPIC-010.md](epics/ADMIN-EPIC-010.md)               | 本机工作台库下线                                          |
| [epics/ADMIN-EPIC-011.md](epics/ADMIN-EPIC-011.md)               | 混合写入与访客读取                                        |
| [epics/ADMIN-EPIC-012.md](epics/ADMIN-EPIC-012.md)               | 独立仓库                                                  |
| [stories/story.template.md](stories/story.template.md)           | 新故事模板                                                |
| [stories/collaboration/](stories/collaboration)                  | 认证、团队和数据协作故事                                  |
| [plans/README.md](plans/README.md)                               | 实施计划与验收记录                                        |
| [reviews/README.md](reviews/README.md)                           | 待处理 review 工作集                                      |
| [code-scanning/README.md](code-scanning/README.md)               | CodeQL 告警工作集                                         |

## 平台与应用

根 [requirements](../../requirements/README.md) 管可复用平台能力，本目录管应用级集成与产品体验；通用治理规则见[应用级需求与项目治理办法](../../requirements/application-governance.md)，目录结构和文件模板见[应用级需求模板](../../requirements/app-template/README.md)。故事使用 `capabilities: [rx:US-XXX]` 引用平台能力（编号对着[提交进来的平台故事清单](external/rx-platform-stories.json)核对，更新办法见 [CONVENTIONS](CONVENTIONS.md#工作流)），应用内前置写 `dependsOn`，不复制平台故事或继承其完成状态。

本目录是三个应用及其 E2E 的产品需求唯一真相源，共用 `ADMIN-*` 前缀；认证、团队权限和数据 PR 的行为必须在 Angular、React、Vue 三端保持同一业务状态、权限规则和验收结果。应用入口与启动命令见 [产品 README](../README.md)。结构门禁只证明文档一致性，不能替代浏览器操作、Supabase RLS、跨设备同步或原子合并验收。

## 产品归属与校验

产品包含 `rx-admin-template-angular`、`rx-admin-template-react`、`rx-admin-template-vue`、对应三个 E2E 项目、用户端 `rx-admin-template-storefront`（ADMIN-US-283，Angular 一个页面），以及三端全栈用例项目 `rx-admin-template-fullstack-e2e`（[ADMIN-US-225](stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)：带真实协作后端的一次性栈，三端跑同一份外壳与协作用例；用户端的用例与管理端配用户端的全流程用例也由它运行，Playwright 项目见 [CONVENTIONS](CONVENTIONS.md#多应用产品归属)）。跨端行为只建一条产品故事，框架专属入口和证据写入同一故事，不按框架复制状态。

```bash
pnpm nx run rx-admin-template:requirements-check
pnpm nx run rx-admin-template:requirements-test
```

三端的同名门禁入口依赖上述产品任务；各应用 `test` 自动带入统一门禁。产品需求目录变化通过 Nx 依赖进入三端和 E2E 的 affected 范围。迁移与验证见 [ADMIN-US-004](stories/platform/ADMIN-US-004-product-requirements.md)。
