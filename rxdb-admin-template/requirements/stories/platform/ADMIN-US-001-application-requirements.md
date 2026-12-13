---
id: ADMIN-US-001
title: 应用需求管理与结构门禁
status: Done
priority: High
epic: ADMIN-EPIC-001
created: 2026-11-06
updated: 2026-11-30
tags: [admin, requirements, tooling]
dependsOn: []
capabilities: []
---

# 用户故事：应用需求管理与结构门禁

## 作为/我想要/以便

**作为** Admin 应用维护者
**我想要** 用独立的应用故事、派生视图和可执行门禁管理模板孵化
**以便** 分清应用产品工作与平台能力，不把文档统计或上游状态误当成应用交付。

## 范围边界

### In Scope

- 按根 app-template 建立应用完整目录、模板、编号段、初始故事与当前决策。
- 提供 Nx 结构门禁及正负夹具，校验 YAML、依赖、AC、派生视图与本地链接。
- 从应用和根需求入口导航到本目录。

### Out of Scope

- 将平台 US-526～533 迁入本目录或改变其状态。
- 自动认定浏览器能力通过、独立复制或发行。

## 验收标准

| #   | 前置条件             | 操作                       | 预期结果                                                                                                             | 状态 |
| --- | -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 阅读需求入口         | 查看目录、编号、故事与决策 | 目录与模板文件齐全；编号段与根 app-template 一致；平台能力只经 `capabilities` 引用；从应用与根需求入口能导航到本目录 | ✅   |
| 2   | 有合法文档与错误夹具 | 执行 `requirements-test`   | 合法文档通过；字段、ID、AC、依赖环、关闭条件、统计与链接错误被拒绝                                                   | ✅   |
| 3   | 当前需求目录可用     | 执行 `requirements-check`  | 本应用文档一致，无失效本地链接或标题锚点                                                                             | ✅   |

验收证据：

- #1：对照根 [app-template](../../../../requirements/app-template/README.md) 复核本目录的 [README](../../README.md) 与 [CONVENTIONS](../../CONVENTIONS.md)；`capabilities` 引用与派生视图由 `requirements-check` 校验。
- #2：`pnpm nx run rxdb-admin-template:requirements-test`（[门禁测试](../../../scripts/check-requirements.spec.mjs)）。
- #3：`pnpm nx run rxdb-admin-template:requirements-check`。

各条的验证层级见[验收台账](../../verification-report.md)。

## 技术笔记

story YAML 是状态真相源，`dependsOn` 只表示应用内硬依赖；`capabilities` 是平台能力引用，不继承状态。结构门禁保持只读。

## 实现文件

- `rxdb-admin-template/requirements/` — 当前范围、故事、派生视图与工作集模板。
- `rxdb-admin-template/scripts/check-requirements.mjs` — 应用结构门禁。
- `rxdb-admin-template/scripts/check-requirements.spec.mjs` — 真实目录夹具回归。
- `rxdb-admin-template/project.json` — Nx 门禁入口。

## References

- [应用级需求与项目治理办法](../../../../requirements/application-governance.md)
- [ADMIN-EPIC-001](../../epics/ADMIN-EPIC-001.md)
- [PR #199](https://github.com/aiao-io/rxdb/pull/199)

本故事的门禁与需求树位于产品根目录，后续产品归属、三端接线及防止需求副本的新增验收由 [ADMIN-US-004](ADMIN-US-004-product-requirements.md) 承担；原故事关闭状态和历史 PR 不因迁移重写。
