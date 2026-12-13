---
id: US-106
title: 三端绑定包装分支命令：建分支、删分支、对比分支与分支列表
status: Backlog
priority: Low
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-01
tags: [framework, angular, react, vue, branch, tri-framework, admin]
---

# 用户故事：三端绑定包装分支命令

## 作为/我想要/以便

**作为** 在 Angular / React / Vue 里做分支芯片、分支列表与分支管理页的应用开发者
**我想要** 三端绑定除了已有的切分支与从提交建分支，也包装建分支、删分支、对比分支与分支列表，带同样的异步状态
**以便** 应用不必为这几个命令自写三份薄绑定

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 12（不验证；三端对称）。

## Admin 踩到的症状

[ADMIN-US-227](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（同步工作台内核与三端绑定）与 [ADMIN-US-249](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md)（工作分支与分支芯片）要在三端调用建分支、删分支、对比分支并订阅分支列表。平台三端绑定没有这几样，Admin 只能在产品内核里统一封装，再自带三端薄绑定。

## 平台交付前 Admin 的做法

由产品内核统一封装并自带三端薄绑定（ADMIN-US-227），平台交付后替换内部实现。

## 现状

1. **已包装的命令。** 三端 `useWorkingTree()`（`rxdb-plugin-working-tree-{angular,react,vue}`）的方法清单就是 [`WorkingTreeCommands`](../../../packages/rxdb-plugin-working-tree/src/working-tree/working-tree-commands.ts)（三端的 `WorkingTreeResource` 由它与异步状态合成）：含 `switchBranch`、`checkBranchFromCommit`、`createBranchFromCommit`、导入与导出，不含 `createBranch`、`removeBranch`、`compareBranches` 与分支列表。
2. **同步状态在框架根包。** `useSyncState` 在 `rxdb-{angular,react,vue}`，与工作树绑定分属两组包。
3. **分支命令在 `VersionManager` 上。** [`VersionManager.compareBranches()`](../../../packages/rxdb-plugin-history/src/VersionManager.ts) 等方法只能直接调用，没有三端的异步状态。

## 范围边界

### In Scope

- 三端绑定新增 `createBranch`、`removeBranch`、`compareBranches` 的包装，带与现有命令同形的异步状态（进行中、结果、错误）。
- 分支列表作为可订阅的值：建分支、删分支、切分支、导入之后自动更新。
- 入参与返回值用插件包同一份类型，三端不重定义（三端 API 对称）。

### Out of Scope

- 全部分支的汇总（各分支头、未提交条数、领先落后）：[US-330](../collaboration/US-330-working-tree-change-stream-branch-summary.md)。

## 验收标准

| #   | 前置条件              | 操作                                 | 预期结果                                                     | 状态 |
| --- | --------------------- | ------------------------------------ | ------------------------------------------------------------ | ---- |
| 1   | 三端各一个用例组件    | 调用 `createBranch`、`removeBranch`  | 异步状态依次经过进行中与完成；失败时错误进状态、不抛到渲染层 | ⬜   |
| 2   | 同上                  | 调用 `compareBranches`               | 结果与直接调 `VersionManager.compareBranches()` 一致         | ⬜   |
| 3   | 订阅分支列表          | 建分支、删分支、切分支、导入各一次   | 每次之后列表更新，与 `VersionManager` 读回的一致             | ⬜   |
| 4   | Angular / React / Vue | 跑同名同断言的用例；运行三端对称检查 | 三端结论一致，字段名与方法名一致                             | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 实现文件

- `packages/rxdb-plugin-working-tree/src/working-tree/working-tree-commands.ts` — 命令清单与异步状态
- `packages/rxdb-plugin-working-tree-{angular,react,vue}/src/use-working-tree.ts` — 三端绑定

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 12
- [US-306 工作树与提交操作](../collaboration/US-306-working-tree-commits.md)：三框架工作树交互面
