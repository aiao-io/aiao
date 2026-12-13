---
id: US-243
title: 不建库判断本机库是否存在、有无内容
status: Backlog
priority: Low
epic: epic-015-identity-scoped-sync
created: 2026-12-01
updated: 2026-12-01
tags: [adapter, storage, device-data, admin]
---

# 用户故事：不建库判断本机库是否存在、有无内容

## 作为/我想要/以便

**作为** 要判断此设备上有没有某个旧库、里面有没有内容的应用开发者（迁移本机数据、清理旧库）
**我想要** 适配器在不连接、不建出任何文件的前提下，报告某个库「不存在 / 存在但为空 / 存在且有数据」
**以便** 判断本身不会给全新账号建出一个空库

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 19（不验证，非阻塞）。

## Admin 踩到的症状

工作台库下线时，[ADMIN-US-267](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md) 要判断此设备有没有旧的工作台库、里面有没有内容。适配器只能连上再数，连接本身就会建库：全新账号会短暂建出一个空库。

## 平台交付前 Admin 的做法

连接一次并计数，为空就断开并 `dropStorage()`，结果记进本机状态（ADMIN-US-267）。

## 现状

[`RxDBAdapter`](../../../packages/rxdb/src/rxdb-adapter.ts) 只有 `dropStorage?()` 与 `canDropStorage?()`；判断存在与否只能连接，而连接会按库名建出存储。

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
| 1   | 从未建过的库名                     | 判断 | 返回不存在；判断之后站点存储里没有这个库的任何文件或对象仓库 | ⬜   |
| 2   | 建过、没有业务数据的库             | 判断 | 返回存在但为空                                               | ⬜   |
| 3   | 有业务数据的库，另一个标签页正连着 | 判断 | 返回存在且有数据；另一个标签页的读写不受影响                 | ⬜   |
| 4   | 不支持的后端                       | 调用 | 明确报告不支持，不退回「连接一次」                           | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 「为空」的判据要写清：只看业务表、还是连系统表与能力水位行一起看。使用方关心的是有没有用户数据，建议只看业务表。

## 实现文件

- `packages/rxdb/src/rxdb-adapter.ts` — 可选方法的签名
- `packages/rxdb-adapter-sqlite-wasm/`、`packages/rxdb-adapter-wa-sqlite/`、`packages/rxdb-adapter-pglite/` — 各自实现与用例

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 19
- [US-042 从此设备移除此账户数据](../core/US-042-remove-account-data-from-device.md)
