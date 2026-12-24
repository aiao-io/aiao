---
id: US-008
title: 事务支持
status: Done
priority: Medium
epic: epic-001-core-mvp
created: 2025-12-08
updated: 2026-12-01
tags: [core, transaction, acid]
---

# 用户故事：事务支持

## 作为/我想要/以便

**作为** 开发者
**我想要** 在事务中执行多个操作
**以便** 确保数据完整性（要么全部成功，要么全部回滚）

## 验收标准

| #   | 前置条件       | 操作               | 预期结果                                      | 状态 |
| --- | -------------- | ------------------ | --------------------------------------------- | ---- |
| 1   | 开始事务       | 执行多个 CRUD 操作 | 所有操作作为原子操作执行                      | ✅   |
| 2   | 事务中发生错误 | 触发回滚           | 所有变更撤销                                  | ✅   |
| 3   | 事务进行中     | 事件产生           | 事件入队列缓冲，不立即派发                    | ✅   |
| 4   | 事务 COMMIT    | 成功               | 批量派发所有缓冲事件                          | ✅   |
| 5   | 事务 ROLLBACK  | 执行               | 丢弃所有缓冲事件                              | ✅   |
| 6   | 事务事件类型   | 生命周期变化       | 派发 TRANSACTION_BEGIN, COMMIT, ROLLBACK 事件 | ✅   |

## 技术笔记

- 事务缓冲机制：事务期间事件入队列，COMMIT 批量派发，ROLLBACK 丢弃
- 适配器事务支持：SQLite 和 PGlite 均支持完整 ACID 语义
- PGlite 特有：`SET CONSTRAINTS ALL DEFERRED` 支持延迟约束检查
- 事务串行：适配器 `transaction()` 经并发度 1 的队列串行执行；事务体内必须经 executor 写，事务内再调适配器 `transaction()` 会二次入队而永久挂起（事务内的 `runInTransaction()` 由 executor 门面映射为 `executor.run()` 复用当前事务）
- 只读事务：仓库读方法走 `runInReadTransaction()`，与写同队列、同跨标签页锁，SQLite 系开延迟事务、不拿写锁；是读是写由调用方表明，不看 SQL。`query()` / `rawQuery()` 收到什么语句都可能，仍按写处理
- 事务 ID 追踪：每个事务生成唯一 UUID，记录到 AiaoRxChange 表用于审计
- 触发器动态注入：SQLite 系在每个记日志事务首尾经 `generate_table_set_trigger_sql()` 重建触发器、烙入事务 ID；PGlite 经 `switch_transaction_id` 更新触发器中的事务 ID
- **事务执行器（C2）**：`TransactionExecutor` 是「本事务内」这条判据的唯一落点 —— `transaction(tx => tx.getRepository(X).create(...))`。直接 `entity.save()` 会落回适配器队列并永久挂起
- **mergeChanges 契约**：放在 **executor** 上而非 `adapter.mergeChanges()` 加 executor 形参 —— 「持有 executor 才算在本事务内」必须只有一处判据；同步链路里 4 个事务体（`merge-branch` / `cleanup-expired` / `pull-batch` / `pull-repository`）的主力写都是它
- **迁移形参**：`MigrationType.up(executor)` —— `up()` 是唯一能在事务体内运行的用户代码，必须把 executor 交给用户，否则迁移里的写无路可走

## 实现文件

- `packages/rx/src/transaction/transaction-executor.interface.ts` — `TransactionExecutor` 接口 + `mergeChanges` / `run` 契约
- `packages/rx/src/rx-adapter.ts` — `TransactionFun` 类型 + 适配器 `transaction()` 接口
- `packages/rx/src/rx.interface.ts` — `MigrationType.up(executor)` 签名
- `packages/rx/src/AiaoRx.ts` — migrations 经 executor 仓库执行，外部 migration 也收 executor
- `packages/rx/src/rx-events.ts` — 事务事件类定义
- `packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts` — SQLite executor 实现（门面 Proxy 模式）
- `packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts` — `#run_transaction` 接入 executor；`createUncachedRepository` 避免污染 `repository_cache`；适配器上的 `runInTransaction` 一律新开事务，事务内复用由 executor 门面完成
- `packages/rx-adapter-sqlite-core/src/version/execute-sql-statements.ts` — `SqlStatementSink` 形参放宽，使 executor 与 client 都能传
- `packages/rx-adapter-pglite/src/transaction/PGliteTransactionExecutor.ts` — PGlite executor 实现（状态自持，不从 `tx.closed` 派生）
- `packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts` — 与 sqlite-core 同口径的 executor 接入
- `packages/rx-adapter-wa-sqlite/src/AiaoRxAdapterSqlite.ts` — wa-sqlite 适配器，事务实现继承自 sqlite-core 的 `AiaoRxAdapterSqliteBase`
- `packages/rx-adapter-sqlite-core/src/transaction_sqlite_result.ts` — SQLite 事务结果处理（`forcedUpdate` 时 `structuredClone` 写入 origin，防止 entity 与 origin 共享 `Uint8Array`）
- `packages/rx-adapter-pglite/src/transaction_pglite_result.ts` — PGlite 事务结果处理（同上）
- `packages/rx-adapter-sqlite-core/src/table/trigger_sql.ts` — SQLite 事务 ID 烙入触发器（`generate_table_set_trigger_sql()`）
- `packages/rx-adapter-pglite/src/version/switch_transaction_id.ts` — PGlite 事务 ID 切换

## 测试文件

- `packages/rx-adapter-sqlite-wasm/src/__tests__/transaction-executor.spec.ts` — 隔离契约套件：executor 仓库写入回滚后消失 / 提交后留存；`run()` 复用同一 id；逃逸 executor 抛错
- `packages/rx-adapter-pglite/src/__tests__/transaction-executor.spec.ts` — PGlite 同构用例（含驱动缺陷专门用例：失败路径上 `tx.closed` 不翻转，executor 必须自己 settle）
- `packages/rx-adapter-sqlite-core/src/__tests__/transaction/read-transaction.spec.ts` — 只读入口：开延迟事务、撞锁在事务体之前重来、排队、跨标签页锁、断连报错、过捕获挂载点
- `packages/rx-adapter-electron/src/__tests__/read-beside-writer.spec.ts` — 两条真连接：对方占着写锁时仓库读与变更回查马上返回，写仍等写锁、失败整体回滚；宿主转发变更事件，另一个窗口收到就重查，读到新数据
- `packages/rx-adapter-sqlite-core/src/__tests__/transaction_sqlite_result.spec.ts` — forcedUpdate 时 binary origin 与实体引用隔离
- `packages/rx-adapter-pglite/src/__tests__/transaction_pglite_result.spec.ts` — 同上
- `packages/rx-adapter-sqlite-core/src/__tests__/AiaoRxAdapterSqliteBase.spec.ts` — 回调参数断言改为 executor 身份而非 client 同一性
- `packages/rx/src/__tests__/AiaoRx.migration-watermark.spec.ts` — `up(executor)` 形参适配
- `packages/rx-adapter-pglite/src/__tests__/AiaoRxAdapterPGlite.spec.ts` — 事务处理 + 主键冲突检测

## 参考

- [文档: 事务](../../../website/docs/model-mutation/README.md)
