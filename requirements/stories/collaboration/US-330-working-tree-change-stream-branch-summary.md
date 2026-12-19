---
id: US-330
title: 工作树变更流与全部分支的汇总：未提交条数随写入更新，一次读出各分支的头、未提交条数与领先落后
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-18
tags: [collaboration, working-tree, branch, admin]
---

# 用户故事：工作树变更流与全部分支的汇总

## 作为/我想要/以便

**作为** 在顶栏、侧栏与分支列表上显示「未推送 N 条」、各分支状态的应用开发者
**我想要** 当前分支的工作树状态随每次本地写入推送更新，并能一次读出全部分支各自的头、未提交条数与相对某条分支的领先落后
**以便** 不必在每次写入与命令之后自己重读状态、自己在 `localStorage` 维护一份分支记录

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 11（不验证；计数重算耗时由 ADMIN-US-227 自测）。

## Admin 踩到的症状

- 工作树状态只在命令之后更新，[ADMIN-US-227](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 的内核要在每次本机写入与命令之后重读状态，[ADMIN-US-231](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-231-sync-center.md) 按实体聚合的未推送条数并入同一次重算。
- 没有全部分支的汇总：仅在此设备的分支名称与各分支的未推送数只存在 Admin 自己的本机记录（`localStorage`）里。只清掉了记录、库还在时，[ADMIN-US-249](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md) 只能把带修改的当前分支原地找回，其他分支上只在库里的修改不再列出（Admin 计划「风险」一节）。[ADMIN-US-253](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-253-branch-management.md) 的分支列表同样依赖这份记录。

## 平台交付前 Admin 的做法

内核在每次本机写入与命令之后重读状态并维护本机记录；领先与落后由产品服务端的读取函数返回。

## 现状

1. **只有提交事件流。** [`WorkingTreeManager.commits$`](../../../packages/rx-plugin-working-tree/src/working-tree/working-tree-facade.ts) 只在提交时发事件，`status()` 是一次性读取，没有随写入更新的状态流。
2. **对比只能两两做。** [`VersionManager.compareBranches()`](../../../packages/rx-plugin-history/src/VersionManager.ts) 一次比两条分支；没有「全部分支、各自的头、未提交条数」的汇总读取。

## 范围边界

### In Scope

- 当前分支的工作树状态流：本地写入（含撤销、放弃、导入、切分支）之后推送新的未提交条数与按实体的分布；同一个库在别的标签页的写入也要反映出来。
- 分支汇总：一次读出全部分支的 ID、名称、头、未提交条数，以及相对调用方指定分支的领先与落后提交数；成本不随历史长度线性增长。
- 三端绑定暴露这两样，API 对称。

### Out of Scope

- 与远端比的领先落后：远端头由使用方的协议提供，平台只比本地分支。

## 验收标准

| #   | 前置条件                             | 操作                                 | 预期结果                                                                  | 状态 |
| --- | ------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------- | ---- |
| 1   | 订阅当前分支的工作树状态流           | 保存、撤销、放弃、导入、切分支各一次 | 每次之后推送新状态，未提交条数与 `status()` 读回一致                      | ✅   |
| 2   | 两个标签页开同一个库                 | 一边保存                             | 另一边的状态流在可写明的时限内推送新状态                                  | ✅   |
| 3   | 库里有多条分支，各有提交与未提交修改 | 读分支汇总，指定一条基准分支         | 每条分支的头、未提交条数与逐条 `status()`、`compareBranches()` 的结果一致 | ✅   |
| 4   | 历史长度相差一个数量级的两个库       | 读分支汇总                           | 耗时不随历史长度线性增长（口径写进用例）                                  | ✅   |
| 5   | Angular / React / Vue                | 经三端绑定订阅状态流、读分支汇总     | 三端 API 对称                                                             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：[`WorkingTreeManager.status$`](../../../packages/rx-plugin-working-tree/src/working-tree/working-tree-facade.ts)（实例字段）在订阅时推一次，之后每次本库实体事件（含网关从同一个库其他标签页转发的）与经本入口的 `commit()` / `discard()` / `restore()` / `importCommits()` / `enable()` 之后重读，同一轮合成一次读、内容变了才推；推的是 `status()` 加按实体分布的 `WorkingTreeLiveStatus`（[`live-status.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/live-status.ts)）。未提交条数读的是捕获时增量维护的 `entryCount` 冗余列，不重扫工作树。[`branchSummary(baseBranchId)`](../../../packages/rx-plugin-working-tree/src/working-tree/branch-summary.ts) 对分支、分支头、工作树状态各一次整表读，领先落后按 git 的 `paint_down_to_common` 涂色（[`commit-ahead-behind.ts`](../../../packages/rx-plugin-working-tree/src/commit/commit-ahead-behind.ts)）。三端绑定：`useWorkingTreeStatus()`（共用 [`watchWorkingTreeStatus()`](../../../packages/rx-plugin-working-tree/src/working-tree/status-feed.ts)），`useWorkingTree()` 加 `branchSummary` 与 `branchSummaryState`。
- AC#1、AC#3：一致性套件 [`branches.suite.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/testing/branches.suite.ts)「工作树状态流与分支汇总（US-330）」在 wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron 与 PGlite 上通过。AC#1：订阅之后保存、撤销、放弃、切分支、导入（另一个库导出的提交）各一次，每次之后推出的那一份去掉 `byEntity` 与此刻 `status()` 逐字段相等，`byEntity` 给出实体与条数。AC#3：主干两个提交加一条未提交、一条分支领先两个提交、一条分支只有两条未提交，`branchSummary(main)` 每条分支的 `headCommitId` 与切过去之后 `listCommits().headCommitId` 一致、`entryCount` 与 `status().entryCount` 一致，`ahead` / `behind` 与两边 `listCommits()` 可达集合的差集大小一致；基准分支不存在时报错。
- AC#2：[`working-tree-status-cross-connection.spec.ts`](../../../packages/rx-adapter-wa-sqlite/src/__tests__/working-tree-status-cross-connection.spec.ts)：两条真实连接开同一个 IndexedDB 库（wa-sqlite 主线程），A 保存一条，B 的 `status$` 推出未提交条数 1，从 A 的保存事务提交到 B 推出的时限断言为 2 秒，推出的那一份与 B 自己读回的 `status()` 一致。另一个标签页里的 `commit()` 不写变更日志、网关不转发，写进了文档的边界。
- AC#4：[`commit-ahead-behind.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/commit/commit-ahead-behind.spec.ts)，口径是「读到的提交行数」：分叉点之上各有 4 / 3 个提交，公共历史 100 与 1000 个提交时读到的行数相同（且少于 20 行）；300 步随机合并图上每一对头与按可达集合算的结果一致。前提（父不晚于子创建）与时钟回拨的局限写在源码与文档里。
- AC#5：三端 `use-working-tree-status.spec` 同名同断言（订阅即 `loading`、干净落 `empty`、有未提交落 `success`、流出错落 `error`、作用域销毁即退订），三端 `use-working-tree.spec` 的「分支汇总（US-330）」一组与清单守卫（21 格状态、`branchSummary` / `branchSummaryState`）；三端 `index.ts` 运行时导出都是 `useWorkingTree`、`useWorkingTreeStatus`、`useWorktrees`。
- 文档：[工作树插件文档](../../../website/docs/plugins/rx-plugin-working-tree/README.md)「`status$`」「`branchSummary()`」两节与框架绑定的行为约定。
- Admin 已改用（roadmap 批次 23 主线第 3 步）：读非激活分支的头与未提交条数不再切过去读 `status()`——拉取前读主干镜像的头、头修订号与未提交条数（写脏检测与导入凭据），带走续做时读新分支上的条目数（原 `entryCountOn()` 切过去读，已删），都改读 `branchSummary()`（[`team-tasks.ts`](../../../rx-admin-template/packages/collaboration/src/client/team-tasks.ts) 的 `mirrorRow()` / `entryCountOf()`）。保留、不换成 `status$` / `useWorkingTreeStatus()` 的：Admin 的 ↑N 是「云端已确认头之后的本机版本加工作树条目，按记录折叠」，`pushableByEntity` 同一口径，平台的未提交条数与按实体分布只是其中工作树那一半；重算的触发仍订阅写入事件（`TeamDatabase.onWrite()`），因为要知道这次写的是哪条记录、是不是本页写的（保存即得名、首次保存的说明、落点的事后核对），状态流不带这些；分支的落后数按云端与本机落地的主干版本算（第一父链、一次合并计 1），不用汇总里按可达提交集计的 `behind`（旧合并带进来的侧枝也计在内，口径不同）。三端 Admin 应用的 `useSyncWorkbench()` / `useSpaceAccess()` 绑定的是这些产品口径的内核快照，键不变（[ADMIN-US-227](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 技术笔记）。

## 技术笔记

- 未提交条数可以由写入捕获增量维护（捕获时已知落成几个单元），不必每次重扫工作树。
- 领先落后要在提交图上走到公共祖先；分支多、历史长时需要缓存或世代号，与 roadmap「合并图上的 `listCommits({ limit })` 分页」同一个成本问题。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/working-tree-facade.ts` — 状态流与分支汇总
- `packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts` — 增量维护未提交条数
- `packages/rx-plugin-working-tree-{angular,react,vue}/` — 三端绑定

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 11
- [US-106 三端绑定包装分支命令](../framework/US-106-tri-framework-branch-hooks.md)
