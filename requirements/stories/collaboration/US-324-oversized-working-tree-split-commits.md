---
id: US-324
title: 超限拆分：工作树的净变更超过单个提交的上限时，整棵工作树按序拆成几个提交
status: Done
priority: Medium
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-07
tags: [collaboration, working-tree, commit, admin]
---

# 用户故事：超限拆分

## 作为/我想要/以便

**作为** 把本地提交上传到有单次上限的远端（条数上限、请求体上限）的应用开发者（Admin 显式推送）
**我想要** 工作树的净变更超过一个提交能承载的上限时，平台把整棵工作树按给定上限按序拆成几个连续提交，每个提交单独成立
**以便** 大批量修改（批量导入、迁移本机数据、一次改上万条）不必先导出差异、放弃、再按批重放，也不会因为超限而推不上去

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 2（对应 V5 的补充观测）。根 [epic-006](../../epics/epic-006-working-tree-commits.md) 的非目标把「暂存区与任何形式的选择性提交」列为已裁决，本故事只立「超限拆分」（Admin D-23）：调用方只给上限，不挑子集。

## Admin 踩到的症状

- 单个版本的上限是 Admin 协作包的两条限制：[`maxChanges`](../../../rx-admin-template/packages/collaboration/src/records.ts)（10000 项变更）与 [`requestBodyLimit`](../../../rx-admin-template/packages/collaboration/src/commit.ts)（单个请求体 4 MiB）。超过任一条，这次推送被服务端拒绝。
- V6 实测（1 万条记录的资产样例）：每条改全部可编辑字段时约 3600 条就先撞 4 MiB，5000 条一档请求体 5.30 MiB 被拒。
- 平台的 `commit(message)` 只能提交整棵工作树（epic-006「commit 取整棵工作树」），超限时没有出路。[ADMIN-US-229](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-229-explicit-push.md)（显式推送）、[ADMIN-US-239](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md)（导入本机数据）、[ADMIN-US-261](../../../rx-admin-template/requirements/archive/collaboration/ADMIN-US-261-direct-push-to-main.md)（直接推送）、[ADMIN-US-267](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)（迁入个人空间）都会碰到。

## 平台交付前 Admin 的做法

导出工作树差异、放弃，再按批重放并逐批存成版本，在本机拆完后按普通推送逐批上传；批量写入口在写入前先分批（ADMIN-US-229、ADMIN-US-239、ADMIN-US-267）。超限分批的逐字一致对照（V5 的补充观测）在 ADMIN-US-229 步骤三开工前补测；在那之前超限按 ADMIN-US-229 步骤二的预检拦下。

## 现状

1. **提交取整棵工作树。** `commit(message)` 把 HEAD 之后的全部未提交变更打成一个提交点，没有子集（epic-006 愿景与非目标）。
2. **平台对单个提交没有大小上限，也没有拆分入口。** 上限来自使用方的交换协议（上面两条 Admin 限制），平台不知道它，也就没有超限时按序拆开的能力。
3. **选择性提交的成本论证同样适用于拆分。** epic-006 写明关系模型里选择性提交要算外键闭包；按序拆分也要保证每个中间提交单独成立（被引用的行先于引用它的行建出，删除反序）。

## 范围边界

### In Scope

- 提交时给出上限（条数，可选的估算字节数），平台把整棵工作树按序拆成若干连续提交，最后一个提交之后工作树为空。
- 每个中间提交单独成立：关联记录的写入顺序、删除与修改交叉都不让中间状态违反唯一键与引用。
- 中断可续：拆到第 k 个提交时中断，剩余条目仍在工作树里，重跑接着拆，不丢不重。
- 三端绑定的 `commit` 带同一组选项，API 对称。

### Out of Scope

- 暂存区、按行或按字段挑选提交内容（epic-006 已裁决的非目标）。
- 上传与推送本身：由使用方的交换协议负责（Admin 协作包；平台化见 [epic-017](../../epics/epic-017-pr-only-team-data.md)）。

## 验收标准

| #   | 前置条件                                               | 操作                                   | 预期结果                                                                              | 状态 |
| --- | ------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------- | ---- |
| 1   | 工作树有超过上限的未提交条目                           | 按上限拆分提交                         | 得到若干连续提交，各自不超过上限，合起来等于原工作树；之后工作树为空，HEAD 是最后一个 | ✅   |
| 2   | 工作树含互相引用的新建记录、删除与修改交叉、唯一键转让 | 按上限拆分提交，逐个检出或导入中间提交 | 每个中间提交的数据都不违反唯一键与引用                                                | ✅   |
| 3   | 拆到一半时中断（进程退出或事务失败）                   | 重开后再次拆分提交                     | 已完成的提交保留，剩余条目仍在工作树里并接着拆完；没有条目丢失或重复                  | ✅   |
| 4   | 调用方                                                 | 查看拆分入口的签名                     | 只接受上限，不接受条目过滤；与 epic-006「无选择性提交」的裁决一致                     | ✅   |
| 5   | 六个 SQLite 系后端与 PGlite                            | 跑 AC#1～AC#3 同一组用例               | 结论一致                                                                              | ✅   |
| 6   | Angular / React / Vue                                  | 经三端绑定按上限拆分提交               | 三端 API 对称，状态与错误语义一致                                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～AC#3 通过六个后端的 [`workingTreeCommitBatchesConformanceSuite`](../../../packages/rx-plugin-working-tree/src/working-tree/testing/commit-batches.suite.ts)。用同一套夹具检出关联记录与单列唯一值转让的中间提交，向新设备导入复合唯一键和条件唯一键的转让版本。后续单条超限时首批也未写入。第二段事务失败或两个批次之间出现另一个写入时，已落库的段与剩余修改都保留。每个后端的完整 `worktree-conformance.spec.ts` 各 71 项通过。
- AC#4 的签名类型断言和复合外键改指、条数与 UTF-8 字节上限、成环的几条放进同一个提交（超过上限或重放会丢行的拒绝）见 [`commit-batches.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/commit-batches.spec.ts)。条件唯一索引的前后值见 [`commit-batch-conditions.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/commit-batch-conditions.spec.ts)。工作树插件全量 1,578 项通过，四项覆盖率均超过 90%。
- AC#6：三端 `useWorkingTree().commit()` 原样带上 `limit`、原样交回 `batches`：`rx-plugin-working-tree-{react,angular,vue}/src/__tests__/use-working-tree.spec.*`

## 技术笔记

- 互换唯一值、互相引用的几条排不出先后，单独提交哪一条都不成立，所以整组放进同一个提交，重放时由适配器排先后（核心 `unique-write-order.ts`）；
  组外的条目次序不变。组里既有要删的父行、又有要先从它下面挪走的子行时拒绝：重放先执行删除，子行会被外键级联一起删掉。
- 拆分顺序的判据与选择性提交相同（外键闭包），但不把「挑哪些」交给调用方：平台按依赖排好整棵工作树，再按上限切段。
- 条数上限好算；字节上限依赖使用方的编码，只能给估算，先只承诺条数，字节估算作可选项。
- 拆分前在一个事务快照内规划全部批次。复合键从业务行补足增量补丁省略的值，条件唯一键的改动前后分别按索引谓词判定。提供上限仍无法排出有效顺序，或有单条超过字节上限时，工作树保留原状。
- 中间提交与普通提交同形，导出与导入走普通提交的路径。

## 公开面

- `CommitOptions.limit?: WorkingTreeCommitLimit`（`{ maxEntries: number; maxBytes?: number }`）：给了就由 `workingTree.commit(message, options)` 把整棵工作树按依赖排好、按上限拆成连续提交，每一段一个事务，每写入一段经 `commits$` 发一次。不给即今天的一次提交。
- `CommitResult` 两个变体各多一个只在给了 `limit` 时出现的 `batches?: WorkingTreeCommitBatch[]`（`{ commitId, changeSetCount }`）：成功时列出全部段（`commitId` 是最后一段、`changeSetCount` 是总和）；冲突时列出冲突之前已落库的段。
- 每一段的操作 id 是调用方操作 id 加本段第一条条目的 id；中断后重读状态、带新凭据再调一次即接着拆。
- `diff({ commitLimit })` 可同时返回整棵工作树的 `commitBatchCount`。它与真正提交使用同一套规划，即使结果中的差异明细只取一页，批数也覆盖全树。
- 三端绑定沿用 `commit(message, options)` 和 `diff(options)`，参数与结果原样传递。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/commit-command.ts` — 拆分提交与只读预览共用的规划入口
- `packages/rx-plugin-working-tree/src/working-tree/commit-batches.ts`、`commit-batch-rows.ts`、`commit-batch-conditions.ts` — 依赖顺序、当前行和条件唯一索引
- `packages/rx-plugin-working-tree/src/working-tree/testing/` — 六个后端的用例
- `packages/rx-plugin-working-tree-{angular,react,vue}/` — 三端绑定

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 2；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V6
- [epic-006 非目标](../../epics/epic-006-working-tree-commits.md#非目标)：暂存区与选择性提交（已裁决）
