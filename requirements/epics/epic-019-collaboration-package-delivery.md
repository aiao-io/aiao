---
id: epic-019-collaboration-package-delivery
status: In Progress
startDate: 2026-12-31
targetDate: TBD
owner: jimmy
---

# 协作包独立交付

## 愿景

协作包 `@aiao/rx-collaboration` 不再依附 Admin 模板：它不认识任何一个应用的业务，应用带着自己的表、测试夹具和页面接进来，只靠交付的文件就能安装、测试和部署。Admin 模板因此可以搬到自己的仓库 aiao-admin-template，协作包留在本仓库，继续供 aiao-media 等产品使用。

## 为什么单列一个 Epic

协作包原来是 Admin 模板的产品私有包，它的故事、契约与决策都写在模板的 `ADMIN-*` 需求里。模板搬走之后，这些需求作为历史随模板走（[D-60](../../rx-admin-template/requirements/decisions.md#d-60模板拆到自己的仓库-aiao-admin-template) 第 5 项），协作包以后的需求要在代码所在的仓库里有归属。[epic-017](epic-017-pr-only-team-data.md) 管平台的团队协作能力，[epic-018](epic-018-server-public-packages.md) 管发布到 npm 的服务端公共包，协作包两者都不是：它是以文件交付的私有包，消费前两者。

协作包以后的故事都归本 Epic，用平台编号（US-344 起）。

## 立项

2026-12-31 产品负责人决定拆分，见 [D-60](../../rx-admin-template/requirements/decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)。先后次序、每一步的做法与完成标准见[拆分计划](../../rx-admin-template/requirements/plans/standalone-repository-tasks.md)，本 Epic 只管计划里留在本仓库的部分。

## 目标

- [x] 安装程序支持应用自己的迁移，协作包不再认识商城（[US-344](../stories/collaboration/US-344-application-migrations-in-collaboration-install.md)）
- [x] 协作包交付测试入口、全栈环境命令与 Edge 函数（[US-345](../stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)）
- [ ] 模板搬走之后，本仓库自己的检查齐全，指向模板的内容清理干净（[US-605](../stories/tooling/US-605-monorepo-after-admin-template-split.md)）
- [ ] 服务端、客户端数据与界面的边界由规则守住，应用可以只用其中一部分（[US-349](../stories/collaboration/US-349-collaboration-package-boundaries.md)，模板搬走之后）

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-344 协作包的安装支持应用自己的迁移，不再认识商城](../stories/collaboration/US-344-application-migrations-in-collaboration-install.md) (High)
- [US-345 协作包交付测试入口、全栈环境命令与 Edge 函数](../stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md) (High)
- [US-605 Admin 模板搬走之后本仓库的检查与清理](../stories/tooling/US-605-monorepo-after-admin-template-split.md) (High)
- [US-349 协作包分清服务端、客户端数据与界面的边界](../stories/collaboration/US-349-collaboration-package-boundaries.md) (Medium)

## 非目标

- 把协作包发布到 npm：接口与测试入口在这几条故事里都会改，拆完再单独评审
- 模板那一侧的改动与建仓：归模板的 [ADMIN-EPIC-012](../../rx-admin-template/requirements/epics/ADMIN-EPIC-012.md)
- 发版前验证所有使用方：与协作包无关的产品也在内，归 [epic-007](epic-007-public-api-gates.md) 的 [US-606](../stories/tooling/US-606-downstream-verified-before-release.md)
- 把已有的 `ADMIN-US-*` 改编成平台编号
