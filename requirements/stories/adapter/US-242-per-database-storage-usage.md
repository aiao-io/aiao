---
id: US-242
title: 按库读取本机存储占用：「此设备上的数据」能列出每个库各占多少
status: Backlog
priority: Low
epic: epic-015-identity-scoped-sync
created: 2026-12-01
updated: 2026-12-01
tags: [adapter, storage, device-data, admin]
---

# 用户故事：按库读取本机存储占用

## 作为/我想要/以便

**作为** 给用户一个「此设备上的数据」页面、让他决定移除哪些本机副本的应用开发者
**我想要** 适配器能读出一个库在本机占用的字节数（含可写检出位的影子表、全文索引等附属对象）
**以便** 页面按库列出真实占用，而不是只给整个站点的估算总量

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 18（不验证，非阻塞）。

## Admin 踩到的症状

[ADMIN-US-234](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-234-device-only-content-protection.md) 的「此设备上的数据」要列出各空间副本的占用，平台没有按库读取占用的入口，用户分不出哪个空间占得多、移除哪个能腾出空间。

## 平台交付前 Admin 的做法

只显示 `navigator.storage.estimate()` 给出的站点总量并标明是估算值，不读 IndexedDB 的内部结构（ADMIN-US-234）。

## 现状

适配器接口上与本机存储有关的只有删除：[`RxDBAdapter`](../../../packages/rxdb/src/rxdb-adapter.ts) 的 `dropStorage?()` 与 `canDropStorage?()`（US-313 为只读检出位的快照库加入），没有读取占用的方法。

## 范围边界

### In Scope

- 适配器的可选方法：读出当前库在本机的占用字节数，覆盖主表、可写检出位的影子表集、全文索引与系统表。
- SQLite 系的 IndexedDB 与 OPFS VFS、PGlite（IndexedDB）各自给出实现；做不到的后端明确报告不支持，不回退成站点估算。

### Out of Scope

- 站点级配额申请与持久存储（`navigator.storage.persist()`）：使用方自己调用。
- 外置文件（`rxdb-plugin-storage` 的 OPFS 文件）：不随库计入，文档写明。

## 验收标准

| #   | 前置条件                   | 操作       | 预期结果                                                   | 状态 |
| --- | -------------------------- | ---------- | ---------------------------------------------------------- | ---- |
| 1   | 一个有数据的库             | 读占用     | 返回字节数；写入一批数据后再读，数值增长且量级与写入量相符 | ⬜   |
| 2   | 库里有可写检出位与全文索引 | 读占用     | 数值包含影子表集与索引；移除检出位后数值下降               | ⬜   |
| 3   | 同一站点下两个库           | 分别读占用 | 各自只算自己的存储，互不包含                               | ⬜   |
| 4   | 不支持的后端               | 调用       | 明确报告不支持（能力判断或类型化错误），不返回估算值       | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- SQLite 可以用 `page_count × page_size` 算库文件大小；IndexedDB VFS 的块存储另有开销，要在用例里写明误差口径。

## 实现文件

- `packages/rxdb/src/rxdb-adapter.ts` — 可选方法的签名
- `packages/rxdb-adapter-sqlite-wasm/`、`packages/rxdb-adapter-wa-sqlite/`、`packages/rxdb-adapter-pglite/` — 各自实现与用例

## References

- [ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 18
- [US-042 从此设备移除此账户数据](../core/US-042-remove-account-data-from-device.md)
