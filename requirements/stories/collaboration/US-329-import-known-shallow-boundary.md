---
id: US-329
title: 导入支持已知浅边界：首次载入只取最近一段历史，不必下载主干全部提交
status: Backlog
priority: Low
epic: epic-014-commit-graph-remote-exchange
created: 2026-12-01
updated: 2026-12-01
tags: [collaboration, working-tree, import, history, admin]
---

# 用户故事：导入支持已知浅边界

## 作为/我想要/以便

**作为** 让用户第一次打开一个历史很长的团队库的应用开发者
**我想要** 导入时只收最近一段提交，最早那批提交的父登记为「已知的浅边界」，提交图守卫不把它判成损坏
**以便** 首次载入的耗时与下载量不随主干历史线性增长

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 10（不验证）。

## Admin 踩到的症状

首次进入空间必须下载主干的全部历史：导入不收浅父，一个版本也不能少。历史越长，首次载入越慢、离线可用之前要等得越久。[ADMIN-US-239](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md)（首次载入与离线）与 [ADMIN-US-248](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)（空间规模与配额）都受它约束；5 万版本规模的实测归 ADMIN-US-248。

## 平台交付前 Admin 的做法

首次载入显示进度并可续传（ADMIN-US-239），下发侧按主干位置增量读取（ADMIN-US-248），历史超过阈值时在设置页提示。

## 现状

1. **导入整批拒绝缺父的批次。** [`importWorkingTreeCommits()`](../../../packages/rxdb-plugin-working-tree/src/working-tree/import-command.ts) 要求每个提交的父要么本库已有、要么在批次里排在前面，缺了返回 `missing_parent`；源码注释写明不收「浅」父，支持浅父要先给守卫一份「已知的浅边界」，那是一次规格变更，不在 [US-319](US-319-remote-commit-import.md) 里。
2. **守卫把读不回来的父判成损坏。** [`assertCommitGraphIntact()`](../../../packages/rxdb-plugin-working-tree/src/commit/commit-graph-guard.ts) 把「可达父链指向一个读不回来的提交」判成损坏；收下浅父，下一次 `commit()` 会把这条分支闩成只读。

## 范围边界

### In Scope

- 导入时登记已知浅边界：批次里最早的提交，其父不在本库时登记为浅边界，而不是整批拒绝。
- 提交图守卫认得浅边界：边界之外的父不判损坏；`listCommits()` 走到边界停下并标明「更早的历史未下载」。
- 越过边界的操作给出明确结果：恢复到、对比到、从边界之外的提交建分支，返回明确的拒绝原因。
- 加深：之后导入更早的提交时，浅边界相应后移或撤销。

### Out of Scope

- 下发侧怎么选浅边界的位置：使用方的协议（Admin 见 ADMIN-US-248）。
- 浅边界的跨设备同步：浅边界是本机状态。

## 验收标准

| #   | 前置条件                    | 操作                                     | 预期结果                                                       | 状态 |
| --- | --------------------------- | ---------------------------------------- | -------------------------------------------------------------- | ---- |
| 1   | 空库                        | 导入主干最近一段提交，最早的父不在批次里 | 导入成功，最早那批提交的父登记为浅边界；分支头与业务表等于新头 | ⬜   |
| 2   | AC#1 之后                   | 本地提交、切分支、再导入新提交           | 守卫不报损坏，分支不被闩成只读                                 | ⬜   |
| 3   | AC#1 之后                   | 列出提交历史                             | 走到浅边界停下，结果标明更早的历史未下载                       | ⬜   |
| 4   | AC#1 之后                   | 恢复到、对比到、从边界之外的提交建分支   | 返回明确的拒绝原因，不写一行                                   | ⬜   |
| 5   | AC#1 之后                   | 导入更早的一段提交                       | 浅边界后移；历史连续可查                                       | ⬜   |
| 6   | 六个 SQLite 系后端与 PGlite | 跑 AC#1～AC#5 同一组用例                 | 结论一致                                                       | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 浅边界的存法要让守卫在一次查询里判定（边界集合按提交 ID 索引），不能每次 `commit()` 都沿父链走到根。
- 这是提交图规格变更：守卫、`listCommits()`、恢复、对比与从提交建分支都要认得边界，按 epic-006「commit 取整棵工作树」与 US-319 的快进规则逐项核对。

## 实现文件

- `packages/rxdb-plugin-working-tree/src/working-tree/import-command.ts` — 登记浅边界
- `packages/rxdb-plugin-working-tree/src/commit/commit-graph-guard.ts` — 守卫认得边界
- `packages/rxdb-plugin-working-tree/src/commit/list-commits.ts` — 历史走到边界停下

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 10
- [US-319 导入远端提交](US-319-remote-commit-import.md)
