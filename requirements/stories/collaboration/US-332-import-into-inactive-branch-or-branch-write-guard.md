---
id: US-332
title: 拉取不再切到主干镜像：远端提交导入到非激活分支，拉取全程不切换
status: Backlog
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-18
tags: [collaboration, working-tree, branch, import, admin]
---

# 用户故事：拉取不再切到主干镜像

## 作为/我想要/以便

**作为** 让用户常驻工作分支、从云端拉取主干版本的应用开发者（Admin 团队空间）
**我想要** 把远端提交导入一条不是当前激活的分支，拉取全程不切换激活分支
**以便** 拉取不必「切到主干镜像 → 导入 → 切回」，省掉每次两次切换，也不再需要在产品里检测并修复落到主干镜像的写入

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 1「导入提交到非激活分支或分支级写保护」（对应验证 V2、V4）中不阻塞 Admin 的那一半。阻塞的那一半（切换进行中的写入不丢）由 [US-323](US-323-switch-branch-writes-never-lost.md) 在本轮修复；本故事产品负责人未排进本轮。

2026-12-18 owner 排进 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 3 步，同日定下做法：导入写进非激活分支，不做分支级写保护。它也是 epic-017 平台化之后团队数据客户端的拉取路径。

## Admin 踩到的症状

- **每次拉取多两次切换（V2）。** 导入只推进激活分支，拉取必须先切到主干镜像、导入、再切回；1 万条记录、落后 100 个版本时，两次切换合计 514～768 毫秒，占一次不带入修改的拉取（1,306～1,727 毫秒）的四成左右。
- **主干镜像上的写入要产品自己兜（V4）。** 拉取窗口里落到主干镜像的写入（经界面之外的在途保存、故意直写），由 Admin 的写脏检测读出条目、在主干镜像上放弃、切回分支重放；V4 的 200 轮里发现并修复 266 条。这套检测靠 ADMIN-US-230、ADMIN-US-236、ADMIN-US-250 三条产品故事维持。

## 平台交付前 Admin 的做法

拉取照旧切换两次；跨标签页锁加遮罩挡住经界面的写入，写脏检测与修复兜住其余落到主干镜像的写入。US-323 交付后切换进行中的写入不再丢失，这套做法即可交付，本故事只省掉切换的耗时与检测的复杂度。

## 现状

- **导入只在主检出位、只推进激活分支。** [`importWorkingTreeCommits()`](../../../packages/rx-plugin-working-tree/src/working-tree/import-command.ts) 挂在可写检出位上返回 `not_main_checkout`，工作树有未提交条目时返回 `dirty_working_tree`。

## 范围边界

### In Scope

- 导入写进非激活分支：推进它的头与变更日志、不动业务表，拉取全程不切换激活分支；之后切到该分支时由物化带上导入的内容。
- 三端绑定对称（Angular / React / Vue）。

### Out of Scope

- 切换进行中的写入落点：[US-323](US-323-switch-branch-writes-never-lost.md)。
- 可写检出位内导入：[US-328](US-328-import-commits-in-writable-checkout.md)。
- 分支级写保护（不采用，见技术笔记）。

## 验收标准

| #   | 前置条件                           | 操作                                             | 预期结果                                                                                                                                 | 状态 |
| --- | ---------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 激活的是工作分支，上面有未提交改动 | 把远端提交导入主干镜像的过程中，经普通写入口保存 | 保存留在工作分支、不落到主干镜像；导入全程激活分支不变                                                                                   | ⬜   |
| 2   | 同 AC#1                            | 导入之后切到主干镜像读头与工作树，再撤销、切回   | 主干镜像的头快进到导入的提交、工作树为空，业务表在切过去时由物化带上；撤销与切分支的语义与 [US-319](US-319-remote-commit-import.md) 一致 | ⬜   |
| 3   | Angular / React / Vue              | 经三端绑定把提交导入非激活分支                   | 三端 API 对称，入参与返回值用插件包同一份类型                                                                                            | ⬜   |
| 4   | 1 万条记录、落后 100 个版本        | 导入非激活分支，与「切换 → 导入 → 切回」对比     | 省掉两次切换的耗时；拉取窗口里没有写入落到主干镜像                                                                                       | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：尚未实现。交付时按 AC 编号补测试文件与复验命令。

## 技术笔记

- 做法（owner 2026-12-18 定）：导入到非激活分支。省掉每次拉取的两次切换，拉取窗口里也没有写入能落到主干镜像；代价是要在不动业务表的前提下推进非激活分支的头与变更日志，切过去时由物化带上。不采用分支级写保护：改动面小，但拉取仍要切换两次。
- 导入在撤销栈上是一步（US-319）；导入到非激活分支时这一步记在哪条分支的撤销栈上，实现时定，证据写进 AC#2。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/import-command.ts` —— 导入
- `packages/rx-plugin-working-tree-{angular,react,vue}/` —— 三端绑定

## References

- [ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 1、V2、V4
- [US-323 切换分支进行中发起的写入不静默丢失](US-323-switch-branch-writes-never-lost.md)、[US-319 导入远端提交](US-319-remote-commit-import.md)
