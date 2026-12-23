---
id: US-106
title: 三端绑定包装分支命令：建分支、删分支、对比分支与分支列表
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-18
tags: [framework, angular, react, vue, branch, tri-framework, admin]
---

# 用户故事：三端绑定包装分支命令

## 作为/我想要/以便

**作为** 在 Angular / React / Vue 里做分支芯片、分支列表与分支管理页的应用开发者
**我想要** 三端绑定除了已有的切分支与从提交建分支，也包装建分支、删分支、对比分支与分支列表，带同样的异步状态
**以便** 应用不必为这几个命令自写三份薄绑定

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 12（不验证；三端对称）。

## Admin 踩到的症状

[ADMIN-US-227](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（同步工作台内核与三端绑定）与 [ADMIN-US-249](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md)（工作分支与分支芯片）要在三端调用建分支、删分支、对比分支并订阅分支列表。平台三端绑定没有这几样，Admin 只能在产品内核里统一封装，再自带三端薄绑定。

## 平台交付前 Admin 的做法

由产品内核统一封装并自带三端薄绑定（ADMIN-US-227），平台交付后替换内部实现。

## 现状

1. **已包装的命令。** 三端 `useWorkingTree()`（`rx-plugin-working-tree-{angular,react,vue}`）的方法清单就是 [`WorkingTreeCommands`](../../../packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts)（三端的 `WorkingTreeResource` 由它与异步状态合成）：含 `switchBranch`、`checkBranchFromCommit`、`createBranchFromCommit`、导入与导出，不含 `createBranch`、`removeBranch`、`compareBranches` 与分支列表。
2. **同步状态在框架根包。** `useSyncState` 在 `rx-{angular,react,vue}`，与工作树绑定分属两组包。
3. **分支命令在 `VersionManager` 上。** [`VersionManager.compareBranches()`](../../../packages/rx-plugin-history/src/VersionManager.ts) 等方法只能直接调用，没有三端的异步状态。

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
| 1   | 三端各一个用例组件    | 调用 `createBranch`、`removeBranch`  | 异步状态依次经过进行中与完成；失败时错误进状态、不抛到渲染层 | ✅   |
| 2   | 同上                  | 调用 `compareBranches`               | 结果与直接调 `VersionManager.compareBranches()` 一致         | ✅   |
| 3   | 订阅分支列表          | 建分支、删分支、切分支、导入各一次   | 每次之后列表更新，与 `VersionManager` 读回的一致             | ✅   |
| 4   | Angular / React / Vue | 跑同名同断言的用例；运行三端对称检查 | 三端结论一致，字段名与方法名一致                             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：命令层 [`createWorkingTreeCommands()`](../../../packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts) 新增 `createBranch`、`removeBranch`、`compareBranches`、`listBranches` 四个命令与 `createBranchState`、`removeBranchState`、`compareBranchesState`、`branchesState` 四格状态（[`async-state.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/async-state.ts)）；入参与返回值用插件包的 `WorkingTreeBranch`、`WorkingTreeBranchComparison`（[`working-tree-branches.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/working-tree-branches.ts)，即 `AiaoRxBranch` 与 `BranchComparison`）。分支列表由 [`VersionManager.listBranches()`](../../../packages/rx-plugin-history/src/VersionManager.ts) 读；读过一次之后，经同一个入口建分支、删分支、切分支、导入、从提交建分支都重读一次，没读过不重读。三端绑定（`rx-plugin-working-tree-{angular,react,vue}/src/use-working-tree.ts`）只换容器：React 由核心类型合成，Angular / Vue 各补四格与四个方法。
- AC#1～#3（接线）：[`branch-commands.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/branch-commands.spec.ts)：`createBranch` 依次 `loading → success`、入参原样交给 `VersionManager`；`removeBranch` 失败进 `error` 并原样抛给调用方；`compareBranches` 交回的就是 `VersionManager.compareBranches()` 那一份；读过列表之后建、删、切、导入、从提交建分支各重读一次，重读失败只进 `branchesState`，不把成功的命令变成失败。
- AC#2、AC#3（真库）：一致性套件 [`branches.suite.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/testing/branches.suite.ts)（`workingTreeBranchesConformanceSuite`）在 wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron 与 PGlite 上通过：经命令层建分支、切分支、删分支之后，`branchesState` 的分支 id 与 `VersionManager.listBranches()` 读回的一致，激活位跟着切换；`compareBranches()` 与直接调 `VersionManager.compareBranches()` 的结果相等；删激活分支被拒时进 `removeBranchState` 的 `error`，列表不变。导入之后的重读由接线用例覆盖，导入本身在真库上的语义归 US-319、US-332。
- AC#4：三端 `use-working-tree.spec` 末尾同名同断言的「分支命令（US-106）」一组（四条），以及清单守卫（`CHECKLIST` 多四个方法与 `branchesState`、状态键 20 个、初始 20 格全 `idle`，React 另验 20 个方法引用跨 render 稳定）。按 `tri-framework-check` 的步骤比对三端 `index.ts` 的导出（`useWorkingTree` / `WorkingTreeResource` / `useWorktrees` / `WorktreesResource`，三端一致）与资源键（三端用同一份状态键清单断言）。复验：`pnpm nx run-many -t test --projects=rx-plugin-working-tree,rx-plugin-working-tree-angular,rx-plugin-working-tree-react,rx-plugin-working-tree-vue`。
- Admin 已改用（roadmap 批次 23 主线第 3 步）：团队库的分支列表改读平台的 `VersionManager.listBranches()`（[`team-database.ts`](../../../rx-admin-template/packages/collaboration/src/client/team-database.ts) 的 `branchIds()`，原先自己查分支表）；切分支与删分支本来就是调平台的 `VersionManager.switchBranch()` / `removeBranch()`（外加忙时重试与切换前对齐本连接的分支缓存），从提交建分支调 `workingTree.createBranchFromCommit()`（拉取落地时带 `sourceBranchId`，[US-332](../collaboration/US-332-import-into-inactive-branch-or-branch-write-guard.md)）。保留、不换成三端 `useWorkingTree()` 的分支命令：Admin 的分支芯片、分支菜单与分支页是协作包里的一份原生 DOM，不经三端绑定调分支命令；切换与删除都在内核的跨标签页独占段里、由内核记位置与本机记录，界面状态来自内核快照。三端 Admin 应用自带的 `useSyncWorkbench()` / `useSpaceAccess()` 绑定的是内核快照（↑N、↓N、需要处理、停用原因、同步命令与授权），平台没有这些口径，按 [ADMIN-US-227](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 的约定保留、键不变；它们不再含平台已有能力的平行实现。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts` — 命令清单与异步状态
- `packages/rx-plugin-working-tree-{angular,react,vue}/src/use-working-tree.ts` — 三端绑定

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 12
- [US-306 工作树与提交操作](../collaboration/US-306-working-tree-commits.md)：三框架工作树交互面
