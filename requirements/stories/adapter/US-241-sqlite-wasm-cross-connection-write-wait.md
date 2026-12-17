---
id: US-241
title: sqlite-wasm 主线程 + IndexedDB 上同一个库的多条连接争写锁时等待或串行，不以 database is locked 失败
status: Done
priority: Medium
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-17
tags: [adapter, sqlite-wasm, indexeddb, multi-tab, worktree, admin]
---

# 用户故事：sqlite-wasm 主线程上多条连接的写入等待

## 作为/我想要/以便

**作为** 用 sqlite-wasm 主线程传输 + IndexedDB 存储、让同一个库在多个标签页里同时打开的应用开发者（Admin 团队空间）
**我想要** 两条连接同时写同一个库文件时，后到的一方在有界时间内等到写锁（或被平台串行起来），超时才以带类型的错误失败，且不留半笔
**以便** 一个标签页挂主检出位、另一个挂可写检出位，或两个标签页共用主检出位时，写入不会随机报 `database is locked`

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 8「可写检出位在 Admin 场景的准入评审与存储组合证据」（对应 V10）。准入评审的结论记在 [epic-006](../../epics/epic-006-working-tree-commits.md#admin-场景的准入评审)；存储组合证据的失败立为本故事，并从 [US-314](../collaboration/US-314-writable-worktrees.md) 链接过来。

## Admin 踩到的症状

- **主检出位 + 可写检出位（V10）。** 同一浏览器上下文的两个页面，一个挂主检出位、一个挂可写检出位，各自写入、存版本、切分支，主检出位同时拉取：成功的写入都留在各自的分支上、互不改动，但两条连接争同一个库文件的写锁，主检出位 20 轮里 10 轮、可写检出位 20 轮里 17 轮以 `database is locked` 失败（失败语句含触发器建表与激活版本号的 `UPDATE`）。
- **两个标签页共用主检出位、不加协调（V3）。** 甲 161 轮报 `database is locked`。
- **受影响的产品故事。** [ADMIN-US-260](../../../rx-admin-template/requirements/archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（工作树并行编辑）当时因此不交付并标 Blocked（产品负责人已确认），后已撤回并归档（[Admin D-38](../../../rx-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)），Admin 不提供工作树；共用主检出位的多标签页靠 [ADMIN-US-250](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 的跨标签页锁把写入串行起来才避开。

## 平台交付前 Admin 的做法

工作树不做替代实现：入口不出现，用户切换分支串行处理。共用主检出位时，产品用 Web Locks 互斥把同一空间的写入、切换与拉取串行起来（ADMIN-US-250）。

## 现状

1. **主线程传输下每个标签页各开一条连接，平台不串行。** 跨标签页串行事务的锁名只在 SharedWorker 传输下给出：

   [`AiaoRxAdapterSqlite.sharedClientLockName()`](../../../packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts)

   ```ts
   return this.#transport.sharedWorker ? `rx-sqlite-shared-client:${ADAPTER_NAME}:${this.#dbName}` : undefined;
   ```

   返回 `undefined` 时 sqlite-core 的 `#withSharedClientLock()` 直接跑任务，不拿锁。

2. **sqlite-wasm 撞锁不重试。** [`executeHelper`](../../../packages/rx-adapter-sqlite-wasm/src/execute_helper.ts) 把执行错误原样包成 `AiaoRxAdapterSqliteError` 抛出；wa-sqlite 有有限次数的 `SQLITE_BUSY` 重试（[`stepWithBusyRetry()`](../../../packages/rx-adapter-wa-sqlite/src/execute_helper.ts)，上限 `MAX_BUSY_RETRIES`），sqlite-wasm 没有对应实现。
3. **US-314 的跨连接证据不在这个组合上。** 它的跨连接用例在 wa-sqlite（`packages/rx-adapter-wa-sqlite/src/__tests__/worktree-cross-connection.spec.ts`）与 SharedWorker 共用连接（两个包的 `shared-client.spec.ts`）上。

## 范围边界

### In Scope

- sqlite-wasm 主线程传输 + IndexedDB（`vfs: 'idb'`）上，同一个库文件的多条连接争写锁时，后到的一方有界等待或由平台串行；超过上限以带类型的错误失败（不是原样的 SQLite 消息），事务整笔回滚。
- 等待上限与错误码写进 TSDoc 与适配器文档；与 wa-sqlite 的重试语义对齐或写明差异。
- 浏览器层用例：两个页面，一个挂主检出位、一个挂可写检出位（V10 的拓扑）；两个页面共用主检出位。

### Out of Scope

- 激活分支变更的跨标签页通知、多标签页的产品级协调（[US-325](../collaboration/US-325-multi-tab-main-checkout-browser-evidence.md) 只补证据）。
- 其他 VFS（OPFS、内存）与其他后端：按现有合同，出现同类症状另立。

## 验收标准

| #   | 前置条件                                                                             | 操作                                                    | 预期结果                                                                     | 状态 |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------- | ---- |
| 1   | sqlite-wasm 主线程 + IndexedDB；两个页面开同一个库，一个挂主检出位、一个挂可写检出位 | 各自写入、提交、切分支，20 轮；主检出位同时导入远端提交 | 零次 `database is locked`；两边的数据与激活分支互不改动（同 US-314 AC#9）    | ✅   |
| 2   | 同一个组合，两个页面共用主检出位                                                     | 两边同时持续写入                                        | 零次 `database is locked`；每条写入要么成功、要么以带类型的超时错误失败      | ✅   |
| 3   | 一方长时间持有写事务，超过等待上限                                                   | 另一方写入                                              | 以带类型的错误失败，错误码写进文档；这笔写入不留业务行、工作树条目与变更日志 | ✅   |
| 4   | 适配器文档                                                                           | 读多连接一节                                            | 写明等待上限、错误码，以及与 wa-sqlite 重试语义的异同                        | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收入口为 `pnpm nx run rx-admin-template-fullstack-e2e:validation --args='e2e/validation/v10-worktree.spec.ts'` 与 `pnpm nx test rx-adapter-sqlite-wasm`。

- AC#1、AC#2 覆盖两个页面分别挂主检出位与可写检出位、以及两个页面共用主检出位。两类同时写入各跑 20 轮，分支与业务行按预期保存。
- AC#3 在一页开启写事务并写入关联数据，另一页请求在等待结束后收到 `lock_timeout`。释放后检查业务数据、工作树条目和变更日志仅包含持锁方的修改，重试能写入。
- AC#4 的等待和错误码见[适配器文档](../../../packages/rx-adapter-sqlite-wasm/README.md#主线程-indexeddb-的多连接写入)。完整适配器套件通过 1,111 例，分支覆盖率 87.09%。

## 技术笔记

主线程 IndexedDB 用 VFS 每次等待控制底层锁请求，默认 250 毫秒。事务序幕遇到 `SQLITE_BUSY` 时复用 SQLite Core 的 7 次退避，总退避 2775 毫秒。耗尽后在业务回调开始前交回 `AiaoRxAdapterSqliteError` 的 `lock_timeout`。适配器保留显式的 `idbLockTimeout`。用例在 Chromium 内真实打开 `vfs: 'idb'` 的独立连接。

VFS 的跨连接锁现由适配器实现，协议与锁名不变；等待超时之后迟到的锁、开读时没拿到访问锁的处理见 [US-249](US-249-idb-lock-late-grant.md)。

## 实现文件

- `packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts` — 主线程 IndexedDB 的锁等待配置和类型化错误
- `packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts` — 事务序幕重试
- `rx-admin-template/packages/collaboration/e2e/validation/v10-worktree.spec.ts` — 两页并发与超时的浏览器验证

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 8；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V3、V10
- [US-314 可写检出位](../collaboration/US-314-writable-worktrees.md)、[US-325 多标签页共用主检出位的浏览器级证据](../collaboration/US-325-multi-tab-main-checkout-browser-evidence.md)
