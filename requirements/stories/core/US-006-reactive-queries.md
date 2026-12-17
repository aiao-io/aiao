---
id: US-006
title: 响应式查询
status: Done
priority: High
epic: epic-001-core-mvp
created: 2025-12-08
updated: 2026-10-06
tags: [core, reactive, rxjs]
---

# 用户故事：响应式查询

## 作为/我想要/以便

**作为** 前端开发者
**我想要** 执行结构化查询并自动接收数据变更通知
**以便** 无需手动刷新即可获得最新数据

## 验收标准

| #   | 前置条件                        | 操作                      | 预期结果                               | 状态 |
| --- | ------------------------------- | ------------------------- | -------------------------------------- | ---- |
| 1   | 调用 `repository.find(options)` | 返回 Observable           | 推送符合条件的数据                     | ✅   |
| 2   | 有新数据被创建                  | 符合现有查询条件          | 查询自动推送更新结果                   | ✅   |
| 3   | 实体 CRUD 事件触发              | `need_refresh_*` 判定通过 | 按需重查或 merge 更新                  | ✅   |
| 4   | 多个相同查询同时存在            | 按 options 缓存键去重     | 复用同一个 `QueryTask`                 | ✅   |
| 5   | 查询 Observable 订阅者归零      | 触发引用计数清零          | 销毁 `QueryTask`                       | ✅   |
| 6   | `QueryCacheEngine` SWR 策略     | 缓存过期                  | 增量同步（元数据 diff → 最小数据拉取） | ✅   |

## 技术笔记

- 查询管道：`Repository.find(options)` → `QueryManager.createTask(...)` → `QueryTask` (RxJS Observable)
- 自动刷新：监听 `ENTITY_LOCAL_CREATE/UPDATE/REMOVE` 事件 → `need_refresh_*` 判定 → 按需重查
- 缓存去重：对归一化后的 `FindOptions` 做 `deterministicStringify` 得到缓存键，相同查询复用 `QueryTask`；fingerprint 只用于结果去重
- SWR 同步：`QueryCacheEngine` 实现 Stale-While-Revalidate 增量同步

## 实现文件

- `packages/rx/src/repository/QueryTask.ts` — 查询任务封装
- `packages/rx/src/repository/QueryManager.ts` — 查询缓存管理
- `packages/rx-plugin-querycache/src/QueryCacheEngine.ts` — SWR 同步策略

## 参考

- [文档: 响应式查询](../../../website/docs/model-query/query-realtime.md)
