---
id: epic-017-pr-only-team-data
status: In Progress
startDate: 2026-12-18
targetDate: TBD
owner: jimmy
---

# 仅经 PR 的团队数据：Supabase 上的提交图交换、数据 PR 与团队协作

## 愿景

团队共享数据只能经「任务分支 → 提交 → 数据 PR → 绑定候选的审核 → 原子合并」改变，任何客户端（包括管理员与合并者）都不能直写。这套能力落在 `packages/*`：在 Supabase 上只靠参考 SQL、RLS、Realtime 与一个命令入口即可部署，应用给实体声明写入模式即可使用，而不是复制 Admin 的产品私有协作包。

## 为什么单列一个 Epic

- [epic-015](epic-015-identity-scoped-sync.md) 的写入模式目标「实体声明只读、直写或仅经 PR」里，仅经 PR **尚无故事认领**；同一个 epic 把 Admin 协作链路的演进留给 Admin 自己（Admin D-14）。把这条链路做成可复用能力是另一件事，单列。
- [epic-014](epic-014-commit-graph-remote-exchange.md) 只交付了本地一半（导入远端提交、回写式 discard / restore），非目标写明推送协议与服务端由使用方负责（Admin 见其协作包），三方字段级合并「平台需要时另立故事」。
- 今天仓库里唯一的实现在 Admin 协作包（`private: true`）：纯 TypeScript 领域引擎、`admin_private` 下的表、RLS 只读投影、Edge Function 与 Node 两个命令入口；规则在 Admin [协作契约](../../rx-admin-template/requirements/collaboration-contract.md) C01～C06 里逐条验收过。

## 立项

2026-11-28 owner 定方向：应用连 Supabase 要有一套标准逻辑，`rx-adapter-supabase` 能解决的由它解决；Admin 里有而平台没有的场景，列故事补齐、做成可复用。连接层的缺口（会话层、整库一个作用域、只接身份与授权）登记在 epic-015（[US-237](../stories/adapter/US-237-supabase-session-layer.md)、[US-039](../stories/core/US-039-instance-access-scope.md)、[US-238](../stories/adapter/US-238-supabase-adapter-identity-grants-only.md)）；本 Epic 登记日志同步 + RLS 直写给不了的那部分。

## 已定的边界

- **日志同步不替代提交图。** 日志同步按行传最终状态，不保留提交 ID、父链与原作者，也表达不了「只有合并能改共享数据」；同一个实体不同时走日志同步与提交交换（epic-015 非目标）。仅经 PR 的实体与直写实体可以在同一个部署里并存，各走各的通道（[Admin D-36](../../rx-admin-template/requirements/decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读)）；把主干上公开的记录写进只读投影、再经日志同步下行，是合并的只读下游，不算第二条写通道。
- **服务端权威。** 共享数据、共享头与合并审计只在服务端事务里写；本地判定只是快速失败。
- **规则以 Admin 协作契约的现行版本与下一版规则为准。** 现行版本 C01～C06 是 Admin 已交付的行为；[下一版规则](../../rx-admin-template/requirements/collaboration-contract.md#下一版规则)修订 C01～C06（C02、C03、C05 按 Admin D-15、D-16、D-19、D-20）并新增 C07～C11，随 Admin 对应故事交付生效。平台故事按验收时契约的生效版本取规则；审核绑定合并预览、审核聚合与共享数据唯一写入口（C04～C06）不被便捷入口放宽（Admin D-19）。[ADMIN-US-264](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md) 的「保留已有批准」是按空间显式开启、默认关闭的选项（D-19），平台化时同样只作选项、不作默认。
- **Admin 不等平台。** Admin 仅经 PR 的实体只走提交交换 + 服务端权威合并（[Admin 决策](../../rx-admin-template/requirements/decisions.md#d-14单一数据通道) D-14；D-36 把它修订为按实体定写入模式，直写实体另走日志同步），协作私有包按同步工作台重做蓝图继续演进；本 Epic 的故事不是 Admin 的前置。owner 2026-12-18 已决定迁移：平台交付之后由 Admin 改用平台包（[ADMIN-US-290](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)），在那之前协作包照常演进。
- **迁移成本随 Admin 下一版规则增长。** 平台化今天要承接的是 C01～C06；Admin 下一版规则落地后，迁移面还包括 C07～C11（同步词汇与计量、空间与角色、分支生命周期与可见性、主干保护与直接推送、工作树），以及接替（D-20）、合并预览惰性重算与批准的阶段归入（D-19）、自助建空间的定义者函数（D-21）与个人空间。这些先落在 Admin 私有协作包里，每多交付一条，迁到平台的工作量只增不减；协作包提交通道的字段类型限制也随之带入（Admin 由 ADMIN-US-246 在启动期报出）。三条平台故事（US-321、US-322、US-239）不因此改变范围，迁移面在每条开工时按契约的生效版本重新评审。
- **迁移面的平台缺口单列十条故事。** 迁移评审（Admin [D-42](../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)）核对：Admin 协作包的 35 种命令里 19 种归平台、16 种是产品功能，两部分共用一次加载、一套锁与一种合并形状，平台只交付 C01～C06 时 Admin 删不掉引擎。owner 2026-12-19 定：必须在平台事务里成立的规则归平台（压缩合并、审批阶段前置、组合命令、预览生命周期、schema 部署登记与检查、只读查询、实时），平台另给事务内扩展点，Admin 的分支登记、转交、接替记录、讨论、通知、配额、完整审计、目录与订单作为扩展挂上去；授权函数归应用，平台拆开授权快照。这些登记为 US-334～US-343。决策 3「平台给默认、应用可配」与 C04～C06 不放宽照旧适用：新增的选项（压缩合并、阶段前置、成员规则、关掉成员会话登记）不设时保持今天的行为。

## 目标

- [x] 提交图远端交换：服务端存提交与引用，按预期头比较交换上传、分页下载，与 working-tree 的导出 / 导入对接（[US-321](../stories/collaboration/US-321-supabase-commit-exchange.md)）
- [x] 仅经 PR 写入：实体声明写入模式；数据 PR、绑定候选的检查与审核、三方字段合并、原子合并与审计（[US-322](../stories/collaboration/US-322-pr-only-write-mode.md)）
- [x] 团队成员、邀请与协作实时：六项权限的授予与撤回、邀请绑定已验证邮箱、撤权即时生效、私有频道的业务通知与在线成员（[US-239](../stories/adapter/US-239-supabase-team-membership-realtime.md)）
- [ ] 应用规则进得了平台的事务：上传、建 PR、审核与合并的事务内扩展点，约束错误映射，导出按连接的存储（[US-334](../stories/collaboration/US-334-team-server-extension-seam.md)）
- [x] 应用可以独占授权函数：授权快照拆成成员表与作用域、默认授权函数两部分（[US-335](../stories/collaboration/US-335-team-grants-split-app-owned.md)）
- [ ] 合并形状可选压缩：主干只写单父版本、按主干序号分页下载、客户端落地单父的合并（[US-336](../stories/collaboration/US-336-team-squash-merge-trunk-paging.md)）
- [ ] 审批阶段带前置：按 `after` 并行、人数上限 100、指定审核人须持有 review（[US-337](../stories/collaboration/US-337-team-policy-stage-prerequisites.md)）
- [ ] 组合命令全有或全无：一步送审、一键合并、批准并合并与自动合并（[US-338](../stories/collaboration/US-338-team-composite-commands-auto-merge.md)）
- [ ] 预览生命周期：审核者刷新、审核中推送当场重算、关闭后撤销阻塞、描述与草稿、改指来源、记录数上限（[US-339](../stories/collaboration/US-339-team-pull-preview-lifecycle.md)）
- [ ] schema 由部署登记：部署身份的幂等登记、可关掉的成员会话登记、预演与更强的检查（[US-340](../stories/collaboration/US-340-team-schema-deploy-registration-checks.md)）
- [x] 成员规则可配：最后一名管理员须保留的权限、邀请可授予的组合、邀请列表（[US-341](../stories/collaboration/US-341-team-member-rules-invitation-list.md)）
- [ ] 只读查询：回执、分页筛选的 PR 列表与审核收件箱、候选结果与旧候选、审计（[US-342](../stories/collaboration/US-342-team-read-receipts-pull-pages-audit.md)）
- [ ] 实时补齐：上传之后广播、可扩展的在线信息、扩展角色发事件、撤权写明是否失去 read（[US-343](../stories/collaboration/US-343-team-realtime-upload-broadcast-presence.md)）

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-321 Supabase 上的提交图远端交换：服务端存提交与引用，按预期头上传、分页下载，跨设备保留提交身份](../stories/collaboration/US-321-supabase-commit-exchange.md) (High) — 前置 US-239
- [US-322 仅经 PR 写入：实体声明写入模式，共享数据只能经绑定候选的审核与原子合并改变](../stories/collaboration/US-322-pr-only-write-mode.md) (High) — 前置 US-321、US-239
- [US-239 Supabase 团队成员、邀请与协作实时：邀请绑定已验证邮箱、撤权即时生效、私有频道的业务通知与在线成员](../stories/adapter/US-239-supabase-team-membership-realtime.md) (High)
- [US-334 团队协作服务端的事务内扩展点：应用的检查、合并阻塞与副作用在平台的同一个事务里生效](../stories/collaboration/US-334-team-server-extension-seam.md) (High) — 前置 US-322
- [US-335 团队授权快照拆成两部分：成员表与作用域照装，默认授权函数可以不装，应用独占 rx_caller_grants()](../stories/collaboration/US-335-team-grants-split-app-owned.md) (High) — 前置 US-239
- [US-336 团队工作台可选压缩合并：主干只写单父版本，下载按主干序号分页，客户端落地单父的合并](../stories/collaboration/US-336-team-squash-merge-trunk-paging.md) (High) — 前置 US-322
- [US-337 合并规则的审批阶段带前置：阶段按 after 并行，所需人数上限 100，指定审核人须持有 review](../stories/collaboration/US-337-team-policy-stage-prerequisites.md) (High) — 前置 US-322
- [US-338 数据 PR 的组合命令：一步送审、一键合并、批准并合并与自动合并都在一个事务里，全有或全无](../stories/collaboration/US-338-team-composite-commands-auto-merge.md) (High) — 前置 US-322
- [US-339 数据 PR 的预览生命周期：审核者刷新过期预览、审核中推送当场重算、关闭后仍可撤销阻塞、描述与草稿、改指来源与记录数上限](../stories/collaboration/US-339-team-pull-preview-lifecycle.md) (High) — 前置 US-334、US-338
- [US-340 团队 schema 由部署登记：部署身份的幂等登记、可关掉的成员会话登记、导出的预演与可扩展的记录检查](../stories/collaboration/US-340-team-schema-deploy-registration-checks.md) (High) — 前置 US-322
- [US-341 团队成员规则可配：最后一名管理员须保留的权限、邀请可授予的权限组合，以及给 manage 成员的邀请列表](../stories/collaboration/US-341-team-member-rules-invitation-list.md) (High) — 前置 US-239
- [US-342 团队协作的只读查询：按操作 ID 查回执、分页筛选的 PR 列表与审核收件箱、候选的结果与旧候选、给 manage 成员的审计](../stories/collaboration/US-342-team-read-receipts-pull-pages-audit.md) (Medium) — 前置 US-322
- [US-343 团队实时补齐：上传之后广播、在线信息可由应用扩展、扩展角色可发事件、撤权事件写明是否失去 read](../stories/collaboration/US-343-team-realtime-upload-broadcast-presence.md) (Medium) — 前置 US-239

## 非目标

- CRDT 与自动合并：冲突按 git 方式由用户裁决（同 epic-015）。
- 由实体配置生成 RLS；在浏览器里持有 service role 或其他绕过 RLS 的凭据。
- 多区域部署、跨组织共享、组织层级。

## 解锁记录

立项时具名使用方只有 Admin，它已有可用的产品实现，三条故事按 [CONVENTIONS「价值待证」](../CONVENTIONS.md#价值待证)留在立项池。

2026-12-18 owner 决定把 Admin 协作包的服务端迁到平台（US-321、US-322 解锁条件的第二条），三条一并解锁，同日冻结下一节的三项决策。排期见 [roadmap 批次 23](../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 4 步：US-239 → US-321 → US-322；平台交付之后由 Admin 另立故事迁移（主线第 5 步）。

三条故事都已交付（US-239、US-321、US-322）。Admin 改用平台包是 roadmap 批次 23 主线第 5 步，由 Admin 的 [ADMIN-US-290](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 承接；迁移评审列出的平台缺口按 owner 2026-12-19 的决定（Admin [D-42](../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)）登记为 US-334～US-343，本 Epic 继续进行。顺序：US-334、US-335、US-341 先做（解锁 Admin 阶段 A 与 M），再做 US-336～US-340（解锁阶段 C），最后 US-342、US-343（解锁阶段 E1、E2），见 [roadmap 批次 23](../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 5 步。

## 已冻结的决策

owner 2026-12-18 定。

1. **服务端形态：TypeScript 领域引擎。** Edge Function 与 Node 两个命令入口共用一个引擎，沿用 Admin D-09 第 1 条「不改写为 PL/pgSQL」；Admin 的单测、PostgreSQL 集成用例与全栈 e2e 是现成的回归基线。平台的 Supabase 部署因此从「只装参考 SQL」变成「参考 SQL 加一个函数」；验签与错误上报用 epic-018 的 `@aiao/supabase-jwt`、`@aiao/error-reporting`，批次 23 里排在本 Epic 之前。不采用 PL/pgSQL RPC：三方字段合并、候选、审核聚合与检查都要用 SQL 重写，现有的 TS 用例作废。
2. **包划分：一个新插件包加三端绑定。** `rx-plugin-team`（US-321 开工时定名：成员与实时、提交交换与数据 PR 都按团队分区、都在团队的权限之下，US-239 已以这个名字建包与三端绑定，改名只有搬迁成本）：主入口是客户端（写入模式声明、上传队列、导入、PR 与审核客户端），`./server` 子路径是领域引擎与 fetch 风格的命令入口，SQL 迁移随包发布；三端绑定 `rx-plugin-team-{angular,react,vue}`，API 对称。沿用 epic-018「不按 client/server 拆包」的守则，前端产物不引入 `./server`。
3. **合并规则：平台给默认，应用可配。** 默认取 Admin 现行规则（要求修改阻塞、不能自审、批准随权限代次失效）；审批阶段、主干保护档位与保留已有批准的开关（默认关）由应用按工作台配置；任何配置都不放宽候选绑定、审核聚合与唯一写入口（C04～C06）。
