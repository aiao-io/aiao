---
id: US-302
title: 撤销/重做
status: Done
priority: Medium
epic: epic-002-data-sync
created: 2025-12-08
updated: 2026-12-27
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
- 基于 `AiaoRxChange.inversePatch` 的 undo（durable，页面刷新后仍可撤销）
- 会话级内存 redo 栈（页面刷新后清空，undo 仍可用）
- 失效逻辑：undo 后执行新操作，清空 redo 栈
- 与 commit 能力、`restoreEntity` 的兼容边界（undo 结果仍走普通 `AiaoRxChange` 路径）

### Out of Scope

- commit 图与 HEAD 持久化 —— 属 [US-305](./US-305-commit-graph-head.md)
- 工作树与提交状态机 —— 属 [US-306](./US-306-working-tree-commits.md)
- 恢复会话语义 —— 属 [US-307](./US-307-restore-session.md)
- 分支切换与跨 realm 冲突检测 —— 属 [US-308](./US-308-branch-isolation-conflict.md)
- change codec 的 bigint/binary 无损表示 —— 属 [US-303](./US-303-bigint-binary-change-codec.md)
- redo 的 durable 化（redo 恒为会话级能力）

## 验收标准

| #   | 前置条件                    | 操作          | 预期结果                                                                                                                                     | 状态 |
| --- | --------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 执行了一系列 CRUD 操作      | 调用 `undo()` | 最后一个操作被反转                                                                                                                           | ✅   |
| 2   | 执行了 undo                 | 调用 `redo()` | 之前撤销的操作被重新应用                                                                                                                     | ✅   |
| 3   | 执行 undo 后进行了新操作    | 检查 redo 栈  | redo 栈被清空（失效逻辑）                                                                                                                    | ✅   |
| 4   | 历史按 `transactionId` 分组 | undo 一个事务 | 该事务内所有变更一起撤销                                                                                                                     | ✅   |
| 5   | `inversePatch` 记录         | 执行 undo     | 通过反转补丁恢复数据                                                                                                                         | ✅   |
| 6   | redo 栈为会话级（内存）     | 页面刷新      | redo 栈清空（undo 仍可用）                                                                                                                   | ✅   |
| 7   | 撤销之后推送越过了那次改动  | 调用 `redo()` | 本机什么都不写。推送有被接受或被拒的，重做历史已清空、不给原因；没有东西可发、还在途中、离线补发越过的，`redoBarrier$` 给出 `passed_by_push` | ✅   |
| 8   | 撤销之后推送没有越过它      | 调用 `redo()` | 改动算待推，下一次推得上去                                                                                                                   | ✅   |

## 技术笔记

- Undo 栈：基于 `AiaoRxChange` 表的 `inversePatch` 实现，按 transactionId 分组
- Redo 栈：会话级内存存储，页面刷新后清空
- 失效逻辑：undo 后执行新操作，清空 redo 栈
- 事务级撤销：同一事务内所有变更一起撤销
- 存储：undo 历史来自数据库中的 `AiaoRxChange` 表（刷新后仍可 undo）；redo 栈仅存在于内存，刷新即清空
- 子分支分叉点：当前分支上不晚于某条子分支分叉点的变更已被子分支继承，undo / redo 都停在那里，原因由 `undoBarrier$` / `redoBarrier$` 给出；
  删掉继承它们的子分支之后限制解除（[US-315](US-315-undo-inherited-change-switch-corruption.md)）
- 推送已经越过的不能重做：redo 沿用变更原来的编号，推送只挑水位线之后的，被越过之后重做回来的改动推不上去、也不算待推。
  点重做时现查一次，写事务里按同一个判定（`undo-redo-apply.ts` 的 `fetchPassedByPush`）再复核，过不去就整笔回滚：
  - 水位线或本标签页的在飞认领越过了它；推送没成功，认领撤掉，限制随之解除
  - 撤销之后推送被拒、退回过远端：重做的编号排在退回那条之前，切换分支照日志重放会得出另一种结果。不分是哪张表哪一行，与清空重做栈同一个范围
- 几张表一起推时，全部表的待推变更用一条查询读出（`push-repository.ts` 的 `loadUnits`）。逐表查的话，读完文件、还没读文件夹时重做
  「移走文件、删掉文件夹」，推送只带上「删文件夹」，远端把文件一起删掉。本标签页另外在读之前把每张表认领到同一个变更号，读完放开
- 本标签页推送有被接受或被拒的，重做栈当场清空，不给原因；别的标签页推送被拒的，退回那条的变更通知一到也清空。
  整轮互相抵消、没有东西可发的，只有上面这道判定拦得住
- 清空之后，只有清空那一刻以后记下的改动能让撤销重新可用。通知会迟到，PGlite 还攒一小段时间才一起派，一条通知里可能两种都有，
  所以逐条按记录时间剔掉之前的（`HistoryManager.isRecordedBeforeClear`），事务里到的也一样。拿整条通知里最早的时间去比，推送刚结束就写的
  那一步会一直不能撤销
- QueryCache 的离线补发不经推送、结清的是同一条水位线：同样先认领再复查，放开认领之后让历史侧重查一次（`SyncHistoryBridge.refreshPushProgress`）。
  补发失败时水位线停在最后结清的那条上，不越过后面撤销掉的变更
- 别的标签页的重做拦不住（认领只在本实例里）。落库推进水位线前，在同一个写事务里复查有没有读表后被重做复活、仍待推、本轮却没读到的
  改动，有就不推进水位线。重做要么先于这个事务提交、被查到，要么排在它后面、读到新水位线而放弃
- 推送（`advanceWatermark`）复查到复活的改动，这张表这一轮的水位线不动。已收下的记着 `remoteId`、被拒的记着 `rejectedAt`，下一轮不会重发
- 离线补发（`advanceUnlessRevived`）没有逐条回执，复查到之后在同一轮里接着认领、判定、补发，发完再推进水位线。远端行还是本机写的
  那一版时按两次改动各自的时间比（见下一条），别人改过或删掉了照原来的冲突规则。只接这一轮开始时已经写下的改动，之后新写的留给下一轮
- 离线补发把哪一行写成了哪一版，整轮跑完也留在本实例内存里：重做沿用原来的时间，补发途中的新写也可能早于那一行写到远端的时刻，
  下一轮不能拿自己刚写的时间判它们输，改用写那一版的本地改动自己的时间比。要动的列在那一版里混着别人的改动时，仍按远端的时间比；
  是不是别人的，拿这批改动开始之前的值去对，不拿中间值；创建、修改的时间与人不比，远端填的是自己的。自定义解决器照常调用。没做完时发过的变更号同样记着，下一次不重判、不重发。刷新页面或换标签页就没有了，见用户文档同步一页的已知限制
- 两个标签页的用例：推送的是 SQLite 与 PGlite（`redo-after-push.spec.ts`），离线补发的在 `redo-during-outbox-replay.spec.ts`（SQLite）。
  PGlite 的离线补发开不出共享数据的第二个实例，用例在 `query-cache-redo-during-replay.spec.ts`，重做发生在本实例里
- 已知缺口：别的标签页在推送途中**撤销**正在推的改动，远端有、本机无，之后不会再推。要堵住得有跨标签页的租约。补救办法写在用户文档的同步一页，三种改动各有用例

## 清空撤销会话在刷新后的效果（Admin 场景）

Admin [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V7（平台缺口 5）在 sqlite-wasm 主线程 + IndexedDB、启用提交能力的库上验证了
[`VersionManager.resetSessionState()`](../../../packages/rx-plugin-history/src/VersionManager.ts) 在刷新之后是否仍然有效。缺口 5 据此不立新故事，结论登记在这里：

- **单个标签页**：导入、存版本、切分支之后各清一次，刷新后在当前分支与编辑所在分支上都没有可撤销的步骤。
- **另一个标签页一直开着**（它在这三步之前就打开了同一个库）：只在三步之后清，刷新后编辑所在分支上仍有一步可撤销，`undo()` 真的撤回了三步之前的一次编辑；每次打开库之后再清一次，就不可撤销。
- **用法结论**：要让某一步之前的历史不可撤销，必须「那一步之后清，并且每次打开库之后也清一次」。只在那一步之后清，在有别的标签页开着时不够。
- **原因（推断，读源码，与实测一致）**：`resetSessionState()` 调 [`HistoryManager.clearAllUndoHistory()`](../../../packages/rx-plugin-history/src/HistoryManager.ts)，清的是内存里的撤销会话；撤销边界取 `rx.firstConnectedAt`，[`AiaoRxTabsGateway`](../../../packages/rx/src/gateway/AiaoRxTabsGateway.ts) 经 Leader 把它告诉后开的标签页并取最早值，一直开着的标签页让刷新后的标签页拿回更早的边界。

复验：`pnpm nx run rx-admin-template-fullstack-e2e:validation -- e2e/validation/v7-undo-boundary.spec.ts`（Admin 的验证项目；数据与结论见 Admin 的[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md)）。

## 实现文件

- `packages/rx-plugin-history/src/HistoryManager.ts` — undo/redo 主流程（`#apply_undo_redo_histories`、按 transactionId 分组、redo 失效）
- `packages/rx-plugin-history/src/redo-stack.ts` — 会话级 redo 栈（内存 `BehaviorSubject`，上限 `MAX_REDO_STACK_SIZE`）
- `packages/rx/src/sync-contract/VersionManager.interface.ts` — `undo(step?)` / `redo(step?)` 接口定义
- `packages/rx/src/system/change.ts` — 变更记录（包含 inversePatch）

## References

- 测试：`packages/rx-plugin-history/src/__tests__/sync-undo.spec.ts` — Undo/Redo 测试
- 测试：`packages/rx-plugin-history/src/__tests__/HistoryManager.spec.ts` — HistoryManager 主流程测试
- 测试：`packages/rx-plugin-history/src/__tests__/undo-push-claim-recheck.spec.ts` — 写事务里按推送认领与水位线复核
- 测试：`packages/rx-adapter-electron/src/__tests__/redo-after-push.spec.ts` — 推送越过之后重做，SQLite 与 PGlite、main 与子分支（AC 7、8）
- 测试：`packages/rx-adapter-electron/src/__tests__/redo-after-push-bucketed.spec.ts` — 按区同步的表，新建重做回来只留在本机时怎样补上
- 测试：`apps/dev-rx-http-server/src/__tests__/redo-during-outbox-replay.spec.ts` — QueryCache 离线补发途中和之后的撤销、重做（AC 7、8）
- 测试：`packages/rx-adapter-pglite/src/__tests__/query-cache/query-cache-redo-during-replay.spec.ts` — 本地是 PGlite 时，离线补发途中重做
- [文档: 撤销/重做](../../../website/docs/collaboration/undo-redo.md)
