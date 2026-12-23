---
id: US-328
title: 可写检出位内导入远端提交：挂在可写检出位上也能快进它持有的分支
status: Backlog
priority: Low
epic: epic-014-commit-graph-remote-exchange
created: 2026-12-01
updated: 2026-12-21
tags: [collaboration, working-tree, worktree, import, admin]
---

# 用户故事：可写检出位内导入远端提交

> owner 2026-12-21 决定撤回并归档：唯一的使用方 ADMIN-US-260 已撤回，没有应用要在可写检出位里拉取。不再计入状态统计与排期，正文保留撤回时的内容；依据与重新立项的条件见 [epic-014](../../epics/epic-014-commit-graph-remote-exchange.md#撤回的故事)。

## 作为/我想要/以便

**作为** 在可写检出位上编辑一条分支、同时要拉取这条分支远端新提交的应用开发者
**我想要** 挂在可写检出位上的实例也能对它持有的分支调用 `importCommits()`
**以便** 用户不必回到主检出位才能拉取

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 9「可写检出位内导出上传的验证与导入提交」（对应 V10）。导出上传一半已由 V10 验证：可写检出位里 `exportCommits()` 导出的版本经 Admin 命令入口上传，服务端接受，不立项。本故事只立导入一半。

## 价值待证

原唯一的使用方 [ADMIN-US-260](../../../rx-admin-template/requirements/archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（工作树并行编辑）在 V10 不通过后不交付（产品负责人已确认），现已撤回并归档（[Admin D-38](../../../rx-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)）：Admin 不提供工作树，入口不出现。Admin 原设计按「回主工作树拉取」，今天没有用户踩到这条路径。按 [CONVENTIONS「价值待证」](../../CONVENTIONS.md#价值待证)留在立项池。

**解锁条件**：出现需要它的新产品场景，即应用要在可写检出位里拉取它持有的分支，且该场景通过 epic-006 的准入评审（[US-241](../../stories/adapter/US-241-sqlite-wasm-cross-connection-write-wait.md) 已交付）。Admin 的 ADMIN-US-260 已撤回，不再作解锁依据。

## 现状

1. **导入只在主检出位。** [`importWorkingTreeCommits()`](../../../packages/rx-plugin-working-tree/src/working-tree/import-command.ts) 在可写检出位上返回 `not_main_checkout`，依据是 epic-006「只有主检出位同步」：

   ```ts
   if (!executor.tableSet.isMain) return { ok: false, reason: 'not_main_checkout' };
   ```

2. **导入不是日志同步。** epic-006 设计指点 12 定的是「多检出位下只有主检出位同步」（owner 定），指日志同步的拉取与推送；提交导入（[US-319](../../stories/collaboration/US-319-remote-commit-import.md)）是另一条路径，`not_main_checkout` 沿用了同一条边界。放开导入要先确认不改变设计指点 12 对日志同步的结论。

## 范围边界

### In Scope

- 挂在可写检出位上时，`importCommits()` 按 US-319 的快进规则推进本检出位持有的分支；主检出位的业务表、工作树与激活分支不动。
- 写入本检出位的表集，活查询与事件按表集路由（US-314）。

### Out of Scope

- 可写检出位上的日志同步（epic-006 设计指点 12 不变）。
- 可写检出位内的导出与上传：V10 已验证可用。

## 验收标准

| #   | 前置条件                                     | 操作                     | 预期结果                                                   | 状态 |
| --- | -------------------------------------------- | ------------------------ | ---------------------------------------------------------- | ---- |
| 1   | 实例挂在可写检出位上，持有分支的工作树为空   | 导入这条分支的远端新提交 | 分支头快进，本表集的业务表等于新头的数据；主检出位一处不动 | ⬜   |
| 2   | 同上，工作树有未提交条目                     | 导入                     | 与主检出位同一口径返回 `dirty_working_tree`，不写一行      | ⬜   |
| 3   | 两个标签页，一个挂主检出位、一个挂可写检出位 | 后者导入，前者同时写入   | 两边的活查询只收到自己那套表上的变更（同 US-314 AC#9）     | ⬜   |
| 4   | 六个 SQLite 系后端与 PGlite                  | 跑 AC#1～AC#3 同一组用例 | 结论一致                                                   | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 导入在撤销栈上是一步（US-319），挂在检出位上时记在本表集持有分支的撤销栈上。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/import-command.ts` — 去掉主检出位限制，按表集写入
- `packages/rx-plugin-working-tree/src/working-tree/testing/worktree.suite.ts` — 六个后端的用例

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 9；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V10
- [US-319 导入远端提交](../../stories/collaboration/US-319-remote-commit-import.md)、[US-314 可写检出位](../../stories/collaboration/US-314-writable-worktrees.md)
