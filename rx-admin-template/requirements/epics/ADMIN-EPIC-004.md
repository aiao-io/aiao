---
id: ADMIN-EPIC-004
status: Done
startDate: 2026-11-17
targetDate: TBD
owner: jimmy
---

# 协作后端收敛、部署与运维

## 愿景

把协作首版收敛成一套命令成本与历史长度无关、只部署 Supabase 即可运行的 Git 式数据协作后端，按 [D-12](../decisions.md#d-12验收环境用本地自托管-supabase) 在本地自托管 Supabase 预演栈上逐条验收、上线到托管 Supabase 时再复验，长期稳定运行，使 [ADMIN-EPIC-002](ADMIN-EPIC-002.md) 与 [ADMIN-EPIC-003](ADMIN-EPIC-003.md) 的故事具备关闭条件。

## 为什么单列一个 Epic

这是横跨认证团队与数据变更中心两个 Epic 的实现与发布约束，不新增产品能力：存储模型、Supabase 接入方式、部署形态与上线验收同时影响 ADMIN-US-201～216。ADMIN-EPIC-002 的非目标明确不含独立部署，ADMIN-EPIC-003 只负责数据 PR 与合并治理。方向见 [D-09](../decisions.md#d-09协作后端收敛方向)。

## 目标

- [x] 提交改为字段级 ChangeSet，工作区拆表，单次命令成本与历史长度无关（[ADMIN-US-218](../stories/collaboration/ADMIN-US-218-delta-commits-bounded-cost.md)）。
- [x] 读取、实时通知、在线状态与身份校验改用 Supabase 原生能力（[ADMIN-US-219](../stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md)）。
- [x] 命令入口可只部署为 Supabase Edge Function（[ADMIN-US-220](../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md)）。
- [x] 迁移、发布、真实邮箱证据、部署后协作验收与长期运行护栏（[ADMIN-US-217](../stories/collaboration/ADMIN-US-217-production-deployment-operations.md)）。
- [x] 团队任务草稿落在平台 working-tree，编辑复用模型驱动界面（[ADMIN-US-221](../stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md)）。
- [x] `public` 里的 `admin_*` 只读投影在结构上拒绝写入，不取决于表权限（[ADMIN-US-279](../stories/collaboration/ADMIN-US-279-read-only-projection-views.md)，[D-36](../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 第 7 项）。
- [x] 读策略与授权函数同口径：授权函数不认的成员经只读投影也读不到（[ADMIN-US-280](../stories/collaboration/ADMIN-US-280-read-policy-matches-grants.md)）。
- [x] 上线复验：部署手册里本地能验证的事项在 CI 的全新预演栈上逐项复验并留证据，只有托管环境才有的事项留作上线清单（[ADMIN-US-270](../stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md)，D-39）。
- [x] 协作服务端迁到平台：成员与邀请、提交交换、数据 PR 与工作台改由 `@aiao/rx-plugin-team` 承担，协作包只留产品扩展，删掉上移的引擎、命令入口与迁移（[ADMIN-US-290](../stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)，[D-41](../decisions.md#d-41协作服务端迁到平台)、[D-42](../decisions.md#d-42协作服务端迁到平台的做法)）。
- [x] 协作包以文件装进别的仓库：子路径、登录方式与令牌校验可换，与已有业务共用一个数据库（[ADMIN-US-291](../stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md)）。

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-218 差量提交与有界命令成本](../stories/collaboration/ADMIN-US-218-delta-commits-bounded-cost.md) (High)
- [ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](../stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md) (High)
- [ADMIN-US-220 协作服务只部署 Supabase 即可运行](../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md) (High)
- [ADMIN-US-217 协作服务生产部署与运维闭环](../stories/collaboration/ADMIN-US-217-production-deployment-operations.md) (High)
- [ADMIN-US-221 团队任务草稿落在 AiaoRX 工作树](../stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md) (Medium)
- [ADMIN-US-270 上线复验：在本地预演栈上核对配置、发布、邮件、监控、回滚与备份](../stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) (Medium)
- [ADMIN-US-279 只读投影结构上只读：误授权之后登录账号也改不了成员与审核数据](../stories/collaboration/ADMIN-US-279-read-only-projection-views.md) (High)
- [ADMIN-US-280 读策略与授权函数同口径：邮箱未验证的成员读不到工作台数据](../stories/collaboration/ADMIN-US-280-read-policy-matches-grants.md) (Medium)
- [ADMIN-US-290 协作包改用平台的团队协作能力：删掉上移的引擎、命令入口与迁移](../stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) (High)
- [ADMIN-US-291 协作包以文件装进别的仓库，与已有业务共用一个数据库](../stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md) (High)

实施顺序与平台缺口见 [协作后端收敛实施计划](../plans/collaboration-convergence-tasks.md)。迁到平台的阶段、平台前置（根 US-334～US-343）与顺序见 ADMIN-US-290 的「交付阶段」与 [D-42](../decisions.md#d-42协作服务端迁到平台的做法)；按 D-42 第 8 项，本 Epic 为它重开，随它交付再次关闭。

## 非目标

- 不新增协作产品能力；功能缺口在对应故事或 [后续候选](../future-requirements.md#后续候选) 中处理。
- 不建设多区域、自动扩缩容或跨产品的统一运维平台。
- 不在本 Epic 内实现平台 working-tree 的远端提交交换；它在根 requirements 立项，本 Epic 只消费。
