---
id: US-007
title: 变更追踪
status: Done
priority: Medium
epic: epic-001-core-mvp
created: 2025-12-08
updated: 2026-12-24
tags: [core, sync, change-tracking]
---

# 用户故事：变更追踪

## 作为/我想要/以便

**作为** 系统
**我想要** 追踪所有实体的变更历史
**以便** 支持数据同步、版本控制和冲突检测

## 验收标准

| #   | 前置条件                       | 操作                             | 预期结果                                                         | 状态 |
| --- | ------------------------------ | -------------------------------- | ---------------------------------------------------------------- | ---- |
| 1   | 实体发生 CRUD 操作             | 生成变更记录                     | `AiaoRxChange` 表记录 patch + inversePatch                       | ✅   |
| 2   | 变更日志存在                   | 执行 push 同步                   | `compactChanges()` 压缩变更（INSERT→DELETE 丢弃）                | ✅   |
| 3   | 本地和远程有冲突变更           | 合并                             | 通过可插拔 `ConflictResolver` 解决（默认 LWW）                   | ✅   |
| 4   | 本地有不再符合同步条件的数据行 | 调用 `cleanupExpired()`          | 删除这些行，不记变更日志，也不同步到远程；还有未推送修改的行保留 | ✅   |
| 5   | `AiaoRxEventMap` 全部事件类型  | 实体/事务/分支/同步/冲突状态变化 | 派发对应事件                                                     | ✅   |

## 技术笔记

- 变更记录：`AiaoRxChange` 表，存储 patch + inversePatch
- 变更压缩：`compact-changes.ts` — INSERT→DELETE 抵消，INSERT→UPDATE\* 合并
- 冲突解决：可插拔 `ConflictResolver`，默认 Last-Write-Wins
- 事件体系：事件清单以 `AiaoRxEventMap` 为准（本地实体、远程实体、事务、分支、同步、冲突、失效、能力启用）
- 过期清理：`cleanup-expired.ts` 删除本地不再符合同步条件（实体的同步 `filter`，或调用时传入的条件）的数据行。它不清理变更日志；变更日志目前没有清理入口，只有删分支时会删掉那条分支的变更记录

## 实现文件

- `packages/rx/src/system/change.ts` — 变更记录
- `packages/rx/src/sync-contract/compact-changes.ts` — Push 变更压缩
- `packages/rx-plugin-sync/src/cleanup-expired.ts` — 清理不再符合同步条件的本地数据行
- `packages/rx/src/rx-events.ts` — 事件类 + `AiaoRxEventMap`

## 参考

- [文档: 同步](../../../website/docs/collaboration/sync.md)
