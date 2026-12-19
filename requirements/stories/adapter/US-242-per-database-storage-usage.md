---
id: US-242
title: 按库读取本机存储占用：「此设备上的数据」能列出每个库各占多少
status: Done
priority: High
epic: epic-015-identity-scoped-sync
created: 2026-12-01
updated: 2026-12-18
tags: [adapter, storage, device-data, admin]
---

# 用户故事：按库读取本机存储占用

## 作为/我想要/以便

**作为** 给用户一个「此设备上的数据」页面、让他决定移除哪些本机副本的应用开发者
**我想要** 适配器能读出一个库在本机占用的字节数（含可写检出位的影子表、全文索引等附属对象）
**以便** 页面按库列出真实占用，而不是只给整个站点的估算总量

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 18（不验证，非阻塞）。

## Admin 踩到的症状

[ADMIN-US-234](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-234-device-only-content-protection.md) 的「此设备上的数据」要列出各空间副本的占用，平台没有按库读取占用的入口，用户分不出哪个空间占得多、移除哪个能腾出空间。

## 平台交付前 Admin 的做法

只显示 `navigator.storage.estimate()` 给出的站点总量并标明是估算值，不读 IndexedDB 的内部结构（ADMIN-US-234）。

## 现状

适配器接口上与本机存储有关的只有删除：[`AiaoRxAdapter`](../../../packages/rx/src/rx-adapter.ts) 的 `dropStorage?()` 与 `canDropStorage?()`（US-313 为只读检出位的快照库加入），没有读取占用的方法。

## 范围边界

### In Scope

- 适配器的可选方法：读出当前库在本机的占用字节数，覆盖主表、可写检出位的影子表集、全文索引与系统表。
- SQLite 系的 IndexedDB 与 OPFS VFS、PGlite（IndexedDB）各自给出实现；做不到的后端明确报告不支持，不回退成站点估算。

### Out of Scope

- 站点级配额申请与持久存储（`navigator.storage.persist()`）：使用方自己调用。
- 外置文件（`rx-plugin-storage` 的 OPFS 文件）：不随库计入，文档写明。

## 验收标准

| #   | 前置条件                   | 操作       | 预期结果                                                   | 状态 |
| --- | -------------------------- | ---------- | ---------------------------------------------------------- | ---- |
| 1   | 一个有数据的库             | 读占用     | 返回字节数；写入一批数据后再读，数值增长且量级与写入量相符 | ✅   |
| 2   | 库里有可写检出位与全文索引 | 读占用     | 数值包含影子表集与索引；移除检出位后数值下降               | ✅   |
| 3   | 同一站点下两个库           | 分别读占用 | 各自只算自己的存储，互不包含                               | ✅   |
| 4   | 不支持的后端               | 调用       | 明确报告不支持（能力判断或类型化错误），不返回估算值       | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 口径：SQLite 系 `(page_count - freelist_count) × page_size`（在用的页，空闲页不算，所以删表后下降；文件要等 `VACUUM` 才缩小），PGlite `pg_database_size(current_database())`。误差口径写在用例里：一批写入的增长不低于写入字节数、不超过它的 4 倍（业务表与变更日志各一份，加上页的填充率），IndexedDB 系 VFS 每块的键与记录开销不在读数里。没连着时也能读：不连接实例、不建库，本机没有这个库时为 0。
- AC#1：[shared-storage-usage.suite.ts](../../../packages/rx-adapter-sqlite-core/src/__tests__/shared-storage-usage.suite.ts)「AC#1」，[storage-usage.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/storage-usage.spec.ts)「AC#1」。
- AC#2：同一套件「读数包含可写检出位的影子表集；移除检出位之后下降」「读数包含全文索引；删掉之后下降」（FTS5 虚表；npm `wa-sqlite` 的预编译 wasm 没编进 FTS5，该后端改为核对引擎确实建不出 FTS5 虚表）；PGlite spec 用影子表集与 GIN 全文索引。
- AC#3：同一套件与 PGlite spec「两个库各算各的」：写进一个库，另一个库的读数逐字节不变。
- AC#4：方法缺席即不支持（`AiaoRxAdapterLocalBase.storageUsage?()`），没有回退到站点估算；认不出本库存储的后端在没连着时明确拒绝：[storage-inspection.spec.ts](../../../packages/rx-adapter-sqlite-core/src/__tests__/worktree/storage-inspection.spec.ts)「认不出本库存储的后端」，Electron 与 Tauri（库在宿主进程里）在共享套件「没连着」用例里拒绝，PGlite `opfs-ahp://` 拒绝；没连着时能读的后端读出与连着时同一个数（同一用例）。
- 后端：共享套件在 wa-sqlite（IndexedDB VFS）、sqlite-wasm（idb）、sqlite / sqliteai（OPFS）、Electron、Tauri 本机跑通。Tauri 走 Rust 宿主（`conformance/setup.spec.ts` 登记 `storageUsageSuite`），本机 macOS arm64 上 `pnpm nx run rx-adapter-tauri:test-conformance` 通过，读数含 FTS5 全文索引（rusqlite 内置的 SQLite 编进了 FTS5）。
- Admin「此设备上的数据」的占用从 `navigator.storage.estimate()` 的站点估算换成工作台副本按库读出的占用（ADMIN-US-234 背景「平台入口替换」；协作包单测 `device-data.spec.ts` 断言文案，本机通过；Admin 全栈 e2e 的同一断言由 PR #12 的 CI 验证）。

## 技术笔记

- SQLite 可以用 `page_count × page_size` 算库文件大小；IndexedDB VFS 的块存储另有开销，要在用例里写明误差口径。

## 实现文件

- `packages/rx/src/rx-adapter.ts` — 可选方法 `storageUsage()` 的签名与口径
- `packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts` — SQLite 系的实现：连着读本连接，没连着经 `storageExists()` 判断后临时开一条只读连接；各后端（wa-sqlite / sqlite-wasm / sqlite / sqliteai）覆写 `storageExists()`
- `packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts`、`src/backup/pglite-restore-fs.ts` — PGlite 的实现与只读探查文件系统 `ProbeIdbFs`
- `packages/rx-adapter-sqlite-core/src/__tests__/shared-storage-usage.suite.ts` — 共享套件 `storageUsageSuite`，六个 SQLite 系后端登记；PGlite 同名 spec `storage-usage.spec.ts`
- Admin：`rx-admin-template/packages/collaboration/src/client/device-copy.ts` 的 `workbenchCopyUsage()`，「此设备上的数据」显示工作台副本的占用

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 18
- [US-042 从此设备移除此账户数据](../core/US-042-remove-account-data-from-device.md)
