---
id: US-302
title: 撤销/重做
status: Done
priority: Medium
epic: epic-002-data-sync
created: 2025-12-08
updated: 2026-12-01
tags: [collaboration, undo]
---

# 用户故事：撤销/重做

## 作为/我想要/以便

**作为** 用户
**我想要** 撤销和重做我的操作
**以便** 我可以轻松纠正错误

## 范围边界

### In Scope

- 事务级撤销/重做：按 `transactionId` 分组，同一事务内所有变更一起撤销或重做
- 基于 `RxDBChange.inversePatch` 的 undo（durable，页面刷新后仍可撤销）
- 会话级内存 redo 栈（页面刷新后清空，undo 仍可用）
- 失效逻辑：undo 后执行新操作，清空 redo 栈
- 与 commit 能力、`restoreEntity` 的兼容边界（undo 结果仍走普通 `RxDBChange` 路径）

### Out of Scope

- commit 图与 HEAD 持久化 —— 属 [US-305](./US-305-commit-graph-head.md)
- 工作树与提交状态机 —— 属 [US-306](./US-306-working-tree-commits.md)
- 恢复会话语义 —— 属 [US-307](./US-307-restore-session.md)
- 分支切换与跨 realm 冲突检测 —— 属 [US-308](./US-308-branch-isolation-conflict.md)
- change codec 的 bigint/binary 无损表示 —— 属 [US-303](./US-303-bigint-binary-change-codec.md)
- redo 的 durable 化（redo 恒为会话级能力）

## 验收标准

| #   | 前置条件                    | 操作          | 预期结果                   | 状态 |
| --- | --------------------------- | ------------- | -------------------------- | ---- |
| 1   | 执行了一系列 CRUD 操作      | 调用 `undo()` | 最后一个操作被反转         | ✅   |
| 2   | 执行了 undo                 | 调用 `redo()` | 之前撤销的操作被重新应用   | ✅   |
| 3   | 执行 undo 后进行了新操作    | 检查 redo 栈  | redo 栈被清空（失效逻辑）  | ✅   |
| 4   | 历史按 `transactionId` 分组 | undo 一个事务 | 该事务内所有变更一起撤销   | ✅   |
| 5   | `inversePatch` 记录         | 执行 undo     | 通过反转补丁恢复数据       | ✅   |
| 6   | redo 栈为会话级（内存）     | 页面刷新      | redo 栈清空（undo 仍可用） | ✅   |

## 技术笔记

- Undo 栈：基于 `RxDBChange` 表的 `inversePatch` 实现，按 transactionId 分组
- Redo 栈：会话级内存存储，页面刷新后清空
- 失效逻辑：undo 后执行新操作，清空 redo 栈
- 事务级撤销：同一事务内所有变更一起撤销
- 存储：undo 历史来自数据库中的 `RxDBChange` 表（刷新后仍可 undo）；redo 栈仅存在于内存，刷新即清空
- 子分支分叉点：当前分支上不晚于某条子分支分叉点的变更已被子分支继承，undo / redo 都停在那里，原因由 `undoBarrier$` / `redoBarrier$` 给出；
  删掉继承它们的子分支之后限制解除（[US-315](US-315-undo-inherited-change-switch-corruption.md)）

## 清空撤销会话在刷新后的效果（Admin 场景）

Admin [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V7（平台缺口 5）在 sqlite-wasm 主线程 + IndexedDB、启用提交能力的库上验证了
[`VersionManager.resetSessionState()`](../../../packages/rxdb-plugin-history/src/VersionManager.ts) 在刷新之后是否仍然有效。缺口 5 据此不立新故事，结论登记在这里：

- **单个标签页**：导入、存版本、切分支之后各清一次，刷新后在当前分支与编辑所在分支上都没有可撤销的步骤。
- **另一个标签页一直开着**（它在这三步之前就打开了同一个库）：只在三步之后清，刷新后编辑所在分支上仍有一步可撤销，`undo()` 真的撤回了三步之前的一次编辑；每次打开库之后再清一次，就不可撤销。
- **用法结论**：要让某一步之前的历史不可撤销，必须「那一步之后清，并且每次打开库之后也清一次」。只在那一步之后清，在有别的标签页开着时不够。
- **原因（推断，读源码，与实测一致）**：`resetSessionState()` 调 [`HistoryManager.clearAllUndoHistory()`](../../../packages/rxdb-plugin-history/src/HistoryManager.ts)，清的是内存里的撤销会话；撤销边界取 `rxdb.firstConnectedAt`，[`RxDBTabsGateway`](../../../packages/rxdb/src/gateway/RxDBTabsGateway.ts) 经 Leader 把它告诉后开的标签页并取最早值，一直开着的标签页让刷新后的标签页拿回更早的边界。

复验：`pnpm nx run rxdb-admin-template-fullstack-e2e:validation -- e2e/validation/v7-undo-boundary.spec.ts`（Admin 的验证项目；数据与结论见 Admin 的[阶段 0 验证记录](../../../rxdb-admin-template/requirements/plans/sync-workbench-validation-verification.md)）。

## 实现文件

- `packages/rxdb-plugin-history/src/HistoryManager.ts` — undo/redo 主流程（`#apply_undo_redo_histories`、按 transactionId 分组、redo 失效）
- `packages/rxdb-plugin-history/src/redo-stack.ts` — 会话级 redo 栈（内存 `BehaviorSubject`，上限 `MAX_REDO_STACK_SIZE`）
- `packages/rxdb/src/sync-contract/VersionManager.interface.ts` — `undo(step?)` / `redo(step?)` 接口定义
- `packages/rxdb/src/system/change.ts` — 变更记录（包含 inversePatch）

## References

- 测试：`packages/rxdb-plugin-history/src/__tests__/sync-undo.spec.ts` — Undo/Redo 测试
- 测试：`packages/rxdb-plugin-history/src/__tests__/HistoryManager.spec.ts` — HistoryManager 主流程测试
- [文档: 撤销/重做](../../../website/docs/collaboration/undo-redo.md)
