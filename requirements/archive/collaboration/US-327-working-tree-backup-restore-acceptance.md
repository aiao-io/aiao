---
id: US-327
title: 启用提交能力的库的备份与恢复组合验收：分支、分支头、版本历史与未提交修改原样回来
status: Backlog
priority: Low
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-21
tags: [collaboration, working-tree, backup, restore, admin]
---

# 用户故事：启用提交能力的库的备份与恢复组合验收

> owner 2026-12-21 决定撤回并归档：唯一的使用方 ADMIN-US-268 已收窄为导出与云端重建、不做文件恢复，平台没有第二个要备份版本库的使用方。不再计入状态统计与排期，正文保留撤回时的内容；依据与重新立项的条件见 [epic-006](../../epics/epic-006-working-tree-commits.md#撤回的故事)。

## 作为/我想要/以便

**作为** 给启用了提交能力的库做本机备份与恢复的应用开发者
**我想要** 平台承诺并用自己的套件证明：恢复之后分支、各分支头、版本历史、未提交修改与身份绑定和备份前一致，之后的保存、提交与导入照常
**以便** 备份恢复不只对普通业务表成立，对版本库同样成立

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 7（对应 V9 与 ADMIN-US-268 的五项补充观测）。V9 通过，本故事登记 Admin 的实测并承接平台层的组合验收。

## 价值待证

Admin 今天踩不到失败：V9 通过，ADMIN-US-268 不因它阻塞。唯一的使用方 [ADMIN-US-268](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-268-backup-restore-cloud-reconcile.md)（备份恢复与云端核对）在 Admin 侧本身仍是价值待证，所在阶段 8 需产品负责人单独确认。按 [CONVENTIONS「价值待证」](../../CONVENTIONS.md#价值待证)留在立项池。

**解锁条件**：ADMIN-US-268 解锁排期，或出现第二个要备份版本库的使用方。Admin 的 D-29（2026-12-06）之后 ADMIN-US-268 收窄为导出与云端重建、不做文件恢复，Admin 不再是使用方，本故事只等第二个使用方。

## Admin 的实测（V9）

sqlite-wasm 主线程 + IndexedDB，三条分支（已存版本与未存修改）的空间库 `adapter.backup()` 后恢复到空库：

- 各分支头、版本历史、未存修改条数与数据逐项一致；之后保存、存版本、拉取都成功。
- 补充观测一：甲空间的归档恢复进乙空间的库，平台**不拒绝**。Admin 由产品清单核对空间标识，这是跨空间恢复的唯一防线（ADMIN-US-268 的设计）。
- 补充观测二：另一个标签页开着同一个库时备份给出快照，没有 `target_busy`。
- 补充观测三：恢复目标多装搜索插件可用，数据一致。
- 补充观测四：恢复出的库再次打开时 `enableIfEmpty()` 返回 `already_enabled`，分支不变。
- 补充观测五：300 条记录的归档 403800 字节，导出前后 JS 堆读数无变化（Chromium 只给粗粒度读数）。

复验：`pnpm nx run rx-collaboration-e2e:validation -- e2e/validation/v9-backup-restore.spec.ts`（Admin 的验证项目），重跑的数据写在 `apps/rx-collaboration-e2e/evidence/v9-backup-restore.json`（不进 Git），本故事引用的那一次在 Admin 的 `requirements/plans/evidence/sync-workbench-validation/v9-backup-restore.json`。

## 现状

1. **备份恢复不承诺版本库。** [US-217](../../stories/adapter/US-217-local-database-backup-restore.md) 的独立性检查写明「不依赖工作树 / commit graph」，它的验收没有启用提交能力的库。
2. **兼容核对不看作用域。** [`assertAiaoRxBackupCompatible()`](../../../packages/rx/src/backup/backup-manifest.ts) 只比适配器、系统表版本与实体结构指纹；身份绑定由 [US-040](../../stories/core/US-040-restore-identity-binding.md) 核对，同一身份下不同作用域（Admin 的空间）之间的恢复不拒绝。
3. **多标签页备份的口径。** `target_busy` 的定义包括「备份源的存储还被其他连接持有，快照看不到它们的提交」（`packages/rx/src/backup/backup-error.ts`），V9 在另一个标签页开着时拿到的是快照，没有触发它。

## 范围边界

### In Scope

- 平台套件：启用提交能力、有多条分支与未提交修改的库，备份后恢复到空库，逐项比对分支、分支头、版本历史、未提交修改与身份绑定，之后保存、提交、导入照常。
- 恢复出的库打开时 `enableIfEmpty()` 返回 `already_enabled`、不动任何分支。
- 恢复目标与导出时装的插件集合不同（多装或少装搜索、history）时的行为写进文档：哪些组合可用、哪些被拒。
- 另一个标签页开着同一个库时备份的结果写进文档：快照还是 `target_busy`，与 US-217 的定义对齐。

### Out of Scope

- 同一身份下跨作用域（跨空间）恢复的拒绝：平台不拒绝，由使用方核对（Admin 见 ADMIN-US-268）。是否把整库作用域（[US-039](../../stories/core/US-039-instance-access-scope.md)）并进恢复核对另行评估，不在本故事。
- 云端核对与恢复后的补拉：使用方的协议。

## 验收标准

| #   | 前置条件                                         | 操作                           | 预期结果                                                             | 状态                                                |
| --- | ------------------------------------------------ | ------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------- |
| 1   | 启用提交能力的库有多条分支、已提交与未提交的修改 | 备份后恢复到空库               | 分支、各分支头、版本历史、未提交修改与身份绑定和备份前一致           | ⚠️ Admin V9 在 sqlite-wasm 上实测通过；平台套件未建 |
| 2   | AC#1 恢复出的库                                  | 保存、提交、导入远端提交各一次 | 都成功，结果与在原库上做一致                                         | ⚠️ Admin V9 实测通过；平台套件未建                  |
| 3   | AC#1 恢复出的库                                  | 重开并调用 `enableIfEmpty()`   | 返回 `already_enabled`，不改动任何分支                               | ⚠️ Admin V9 实测通过；平台套件未建                  |
| 4   | 恢复目标与导出时装的插件集合不同                 | 恢复并打开                     | 结果与文档写明的组合表一致：可用的组合数据一致，不可用的组合明确拒绝 | ⬜                                                  |
| 5   | 另一个标签页开着同一个库                         | 备份                           | 结果与文档写明的口径一致（快照或 `target_busy`），不出现半份归档     | ⬜                                                  |
| 6   | US-217 支持备份恢复的后端                        | 跑 AC#1～AC#3 同一组用例       | 结论一致                                                             | ⬜                                                  |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：平台套件待建；现有证据是 Admin 的 V9 用例，见上节。

## 技术笔记

- 提交能力的表随整库归档（V9 恢复后分支与历史一致即是这个结果，属实测推断，未逐表核对源码）；平台套件要核对的是恢复后能力守卫与分支激活态读回正确，不是另做一份导出。
- 插件集合的组合表与 [US-314](../../stories/collaboration/US-314-writable-worktrees.md) 的表集指纹同一口径：指纹不同时挂载会重建，恢复路径要给出同样明确的结论。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/testing/` — 版本库的备份恢复用例
- `packages/rx/src/backup/` — 兼容核对与 `target_busy` 口径（如需调整）
- `website/docs/` 备份恢复文档 — 插件组合表与多标签页口径

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 7；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V9
- [US-217 本地数据库一致性备份与恢复](../../stories/adapter/US-217-local-database-backup-restore.md)、[US-040 恢复归档时核对身份绑定](../../stories/core/US-040-restore-identity-binding.md)
