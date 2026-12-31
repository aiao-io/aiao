---
id: ADMIN-EPIC-012
status: In Progress
startDate: 2026-12-31
targetDate: TBD
owner: jimmy
---

# 独立仓库

## 愿景

Admin 模板搬到自己的仓库 aiao-admin-template：克隆下来就能安装、构建、测试和部署，不需要旁边有 aiao 的检出。平台包从 npm 安装，协作包以文件安装，商城的服务端归模板自己。

## 为什么单列一个 Epic

[ADMIN-EPIC-001](ADMIN-EPIC-001.md) 交付的是仓内孵化的模板，明确不含独立复制与仓外安装。[D-60](../decisions.md#d-60模板拆到自己的仓库-aiao-admin-template) 结束孵化，工作横跨两个仓库：协作包那一侧的改动留在 aiao，归平台的 [epic-019](../../../requirements/epics/epic-019-collaboration-package-delivery.md)；本 Epic 只管随模板走的部分。

## 目标

- [ ] 商城的迁移、目录服务、测试与夹具归模板（[ADMIN-US-293](../stories/collaboration/ADMIN-US-293-shop-server-in-template.md)）
- [ ] 模板在自己的仓库里构建、测试与部署，每天对着平台的最新代码回归（[ADMIN-US-005](../stories/platform/ADMIN-US-005-standalone-repository.md)）

## 故事

本清单只列范围，状态见 [status-overview](../status-overview.md)。

- [ADMIN-US-293 商城的服务端归模板](../stories/collaboration/ADMIN-US-293-shop-server-in-template.md) (High)
- [ADMIN-US-005 模板在自己的仓库里构建、测试与部署](../stories/platform/ADMIN-US-005-standalone-repository.md) (High)

先后次序、每一步的做法与完成标准见[拆分计划](../plans/standalone-repository-tasks.md)。

## 非目标

- 改模板的功能，升级工具版本：切换当天与冻结提交一致，之后再做
- 从模板生成新项目的脚手架
- 托管上线（[D-39](../decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270)）
