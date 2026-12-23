---
id: US-243
title: 不建库判断本机库是否存在、有无内容
status: Done
priority: High
epic: epic-015-identity-scoped-sync
created: 2026-12-01
updated: 2026-12-18
tags: [adapter, storage, device-data, admin]
---

# 用户故事：不建库判断本机库是否存在、有无内容

## 作为/我想要/以便

**作为** 要判断此设备上有没有某个旧库、里面有没有内容的应用开发者（迁移本机数据、清理旧库）
**我想要** 适配器在不连接、不建出任何文件的前提下，报告某个库「不存在 / 存在但为空 / 存在且有数据」
**以便** 判断本身不会给全新账号建出一个空库

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 19（不验证，非阻塞）。

## Admin 踩到的症状

工作台库下线时，[ADMIN-US-267](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md) 要判断此设备有没有旧的工作台库、里面有没有内容。适配器只能连上再数，连接本身就会建库：全新账号会短暂建出一个空库。

## 平台交付前 Admin 的做法

连接一次并计数，为空就断开并 `dropStorage()`，结果记进本机状态（ADMIN-US-267）。

## 现状

[`AiaoRxAdapter`](../../../packages/rx/src/rx-adapter.ts) 只有 `dropStorage?()` 与 `canDropStorage?()`；判断存在与否只能连接，而连接会按库名建出存储。

## 范围边界

### In Scope

- 适配器的可选方法（或与适配器同包的静态函数）：按库名与存储配置报告不存在、存在但为空、存在且有数据三种结果，不建出任何文件、不留下任何存储。
- SQLite 系的 IndexedDB 与 OPFS VFS、PGlite（IndexedDB）各自实现。
- 别的标签页正连着这个库时也能判断，不打断对方。

### Out of Scope

- 列出此设备上的全部库：按身份的库名由使用方管理（US-035）。

## 验收标准

| #   | 前置条件                           | 操作 | 预期结果                                                     | 状态 |
| --- | ---------------------------------- | ---- | ------------------------------------------------------------ | ---- |
| 1   | 从未建过的库名                     | 判断 | 返回不存在；判断之后站点存储里没有这个库的任何文件或对象仓库 | ✅   |
| 2   | 建过、没有业务数据的库             | 判断 | 返回存在但为空                                               | ✅   |
| 3   | 有业务数据的库，另一个标签页正连着 | 判断 | 返回存在且有数据；另一个标签页的读写不受影响                 | ✅   |
| 4   | 不支持的后端                       | 调用 | 明确报告不支持，不退回「连接一次」                           | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 「为空」的判据：只看业务表（`rx.config.entities` 去掉系统表，在主表集上的表）；系统表、能力水位行、身份绑定行都不算数据。存储不在就不开连接；在的话临时开一条与正常连接同一种的连接只发只读语句，PGlite 起一个从 IndexedDB 读入、一个字节都不写回的探查实例（`ProbeIdbFs`）。
- AC#1：[shared-storage-inspection.suite.ts](../../../packages/rx-adapter-sqlite-core/src/__tests__/shared-storage-inspection.suite.ts)「AC#1」判断之后直接看站点存储（`IDBBatchAtomicVFS` 共用库的记录、`indexedDB.databases()`、OPFS 根目录），没有这个库的任何记录或文件；[storage-inspection.spec.ts](../../../packages/rx-adapter-pglite/src/__tests__/storage-inspection.spec.ts)「AC#1」同；wa-sqlite / sqlite-wasm 的 `drop-storage.spec.ts` 另验 `IDBMirrorVFS` 与 OPFS 路径不建文件。
- AC#2：同一套件与 PGlite spec「AC#2」；连过一次的实例 `init()` 把系统表补进 `config.entities` 也仍是空库：[storage-inspection.spec.ts](../../../packages/rx-adapter-sqlite-core/src/__tests__/worktree/storage-inspection.spec.ts)。
- AC#3：同一套件与 PGlite spec「AC#3」：同页另一个实例连着并写，判断报有数据，之后它照常写读（PGlite 另验关掉再开数据完整；它提交事务时不落盘，用例等数据写进 IndexedDB 之后才判断）；跨上下文见 [identity-data-removal-cross-context.spec.ts](../../../packages/rx-adapter-wa-sqlite/src/__tests__/identity-data-removal-cross-context.spec.ts)「US-243 AC#3」（专用 Worker 连着并写）。
- AC#4：方法缺席即不支持：Electron 与 Tauri 共享套件「AC#4」（库在宿主进程里，宿主没有不建库判断存储的请求，没有 `inspectStorage()`；Tauri 在 Rust 宿主的 `conformance/setup.spec.ts` 登记 `storageInspectionSuite`，本机 `pnpm nx run rx-adapter-tauri:test-conformance` 通过）；认不出本库存储的配置明确拒绝、不退回连接一次：wa-sqlite `AccessHandlePoolVFS`、sqlite-wasm `fs-handle`、PGlite `opfs-ahp://`（各自 spec），Electron PGlite 覆写为 `unsupported_operation`。
- 后端：wa-sqlite（IndexedDB / OPFS VFS）、sqlite-wasm（idb / opfs）、sqlite / sqliteai（OPFS）、PGlite（idb）在真 Chromium 跑通。Admin 的旧工作台库按 D-11 第 4 条不打开、不探测、不删除（ADMIN-US-267 已不再「连接一次并计数」），没有需要换成本入口的替代做法。

## 技术笔记

- 「为空」的判据要写清：只看业务表、还是连系统表与能力水位行一起看。使用方关心的是有没有用户数据，建议只看业务表。

## 实现文件

- `packages/rx/src/rx-adapter.ts` — 可选方法 `inspectStorage()` 与返回类型 `AiaoRxStorageState`
- `packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts`（`inspectSqliteStorage()` / `storageExists()`）、`src/worktree/drop-storage.ts`（`indexedDatabaseExists()` / `opfsFileExists()`）
- `packages/rx-adapter-wa-sqlite/src/drop-storage.utils.ts`（`idbVfsFileExists()`）与 wa-sqlite / sqlite-wasm / sqlite / sqliteai 的 `inspectStorage()` / `storageExists()`
- `packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts`、`src/backup/pglite-restore-fs.ts`（`ProbeIdbFs`）
- `packages/rx-adapter-sqlite-core/src/__tests__/shared-storage-inspection.suite.ts` — 共享套件 `storageInspectionSuite`；PGlite 同名 spec `storage-inspection.spec.ts`；Electron 与 Tauri（`packages/rx-adapter-tauri/conformance/setup.spec.ts`）按「不支持」登记

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 19
- [US-042 从此设备移除此账户数据](../core/US-042-remove-account-data-from-device.md)
