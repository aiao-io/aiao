---
id: US-330
title: 工作树变更流与全部分支的汇总：未提交条数随写入更新，一次读出各分支的头、未提交条数与领先落后
status: Backlog
priority: Low
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-01
tags: [collaboration, working-tree, branch, admin]
---

# 用户故事：工作树变更流与全部分支的汇总

## 作为/我想要/以便

**作为** 在顶栏、侧栏与分支列表上显示「未推送 N 条」、各分支状态的应用开发者
**我想要** 当前分支的工作树状态随每次本地写入推送更新，并能一次读出全部分支各自的头、未提交条数与相对某条分支的领先落后
**以便** 不必在每次写入与命令之后自己重读状态、自己在 `localStorage` 维护一份分支记录

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 11（不验证；计数重算耗时由 ADMIN-US-227 自测）。

## Admin 踩到的症状

- 工作树状态只在命令之后更新，[ADMIN-US-227](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 的内核要在每次本机写入与命令之后重读状态，[ADMIN-US-231](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-231-sync-center.md) 按实体聚合的未推送条数并入同一次重算。
- 没有全部分支的汇总：仅在此设备的分支名称与各分支的未推送数只存在 Admin 自己的本机记录（`localStorage`）里。只清掉了记录、库还在时，[ADMIN-US-249](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md) 只能把带修改的当前分支原地找回，其他分支上只在库里的修改不再列出（Admin 计划「风险」一节）。[ADMIN-US-253](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-253-branch-management.md) 的分支列表同样依赖这份记录。

## 平台交付前 Admin 的做法

内核在每次本机写入与命令之后重读状态并维护本机记录；领先与落后由产品服务端的读取函数返回。

## 现状

1. **只有提交事件流。** [`WorkingTreeManager.commits$`](../../../packages/rxdb-plugin-working-tree/src/working-tree/working-tree-facade.ts) 只在提交时发事件，`status()` 是一次性读取，没有随写入更新的状态流。
2. **对比只能两两做。** [`VersionManager.compareBranches()`](../../../packages/rxdb-plugin-history/src/VersionManager.ts) 一次比两条分支；没有「全部分支、各自的头、未提交条数」的汇总读取。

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
| 1   | 订阅当前分支的工作树状态流           | 保存、撤销、放弃、导入、切分支各一次 | 每次之后推送新状态，未提交条数与 `status()` 读回一致                      | ⬜   |
| 2   | 两个标签页开同一个库                 | 一边保存                             | 另一边的状态流在可写明的时限内推送新状态                                  | ⬜   |
| 3   | 库里有多条分支，各有提交与未提交修改 | 读分支汇总，指定一条基准分支         | 每条分支的头、未提交条数与逐条 `status()`、`compareBranches()` 的结果一致 | ⬜   |
| 4   | 历史长度相差一个数量级的两个库       | 读分支汇总                           | 耗时不随历史长度线性增长（口径写进用例）                                  | ⬜   |
| 5   | Angular / React / Vue                | 经三端绑定订阅状态流、读分支汇总     | 三端 API 对称                                                             | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 未提交条数可以由写入捕获增量维护（捕获时已知落成几个单元），不必每次重扫工作树。
- 领先落后要在提交图上走到公共祖先；分支多、历史长时需要缓存或世代号，与 roadmap「合并图上的 `listCommits({ limit })` 分页」同一个成本问题。

## 实现文件

- `packages/rxdb-plugin-working-tree/src/working-tree/working-tree-facade.ts` — 状态流与分支汇总
- `packages/rxdb-plugin-working-tree/src/working-tree/capture-hook.ts` — 增量维护未提交条数
- `packages/rxdb-plugin-working-tree-{angular,react,vue}/` — 三端绑定

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 11
- [US-106 三端绑定包装分支命令](../framework/US-106-tri-framework-branch-hooks.md)
