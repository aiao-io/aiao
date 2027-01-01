---
id: US-255
title: Electron 与 Tauri 桌面数据库支持全文搜索
status: Backlog
priority: Medium
epic: epic-004-future-features
created: 2026-12-31
updated: 2026-12-31
tags: [adapter, electron, tauri, search, fts5, desktop]
admission: pending
---

# 用户故事：桌面数据库支持全文搜索

## 作为/我想要/以便

**作为** 用 Electron 或 Tauri 适配器做桌面应用的开发者
**我想要** 搜索插件在桌面的本地数据库上能用
**以便** 同一个应用的网页版能搜，安装版也能搜

## 价值待证

[搜索插件的登记表](../../../packages/rx-plugin-search/src/backend/backend-registry.ts)里没有 `sqlite-electron` 与 `sqlite-tauri`：它们的 SQL 在宿主进程里执行，宿主没有注册中文分词用的 `rx_fts_bigram` 函数，装上搜索插件会直接报不支持。这是真实的能力缺口，但还没有应用提出要在桌面数据库上搜索，按 [CONVENTIONS「价值待证」](../../CONVENTIONS.md#价值待证)留在立项池。

**解锁条件**：有一个用 Electron 或 Tauri 适配器的应用要做全文搜索，或 owner 决定补齐桌面能力。

## 范围边界

### In Scope

- Electron（`node:sqlite`）与 Tauri（`rusqlite`）宿主注册 `rx_fts_bigram`，分词结果与浏览器一致
- 搜索插件放行这两个适配器

### Out of Scope

- Electron 上的 PGlite：不经过这条路径
- wa-sqlite 与小程序：前者要重新编译 WASM，后者要真机验证
- 语义搜索与向量检索

## 验收标准

| #   | 前置条件                 | 操作                                     | 预期结果                                               | 状态 |
| --- | ------------------------ | ---------------------------------------- | ------------------------------------------------------ | ---- |
| 1   | 同一份中英文混排的样本   | 在浏览器、Electron、Tauri 上建索引并搜索 | 命中、排序与高亮一致                                   | ⬜   |
| 2   | 已有数据的桌面库         | 升级后第一次打开                         | 索引建好，进度可见；中途退出，下次接着建，不留半份索引 | ⬜   |
| 3   | 宿主版本旧、没有注册函数 | 装搜索插件后打开                         | 在建索引之前报错并点名要升级宿主，不建出缺中文的索引   | ⬜   |
| 4   | 启用提交与分支的桌面库   | 切换分支、恢复、同步后搜索               | 索引跟着数据走，与浏览器结论一致                       | ⬜   |
| 5   | Angular / React / Vue    | 用现有的搜索绑定                         | 不改代码就能用                                         | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待立项。

## 技术笔记

- 分词函数在浏览器侧是 TypeScript。Electron 可以在主进程复用同一份；Tauri 要用 Rust 写一份，用同一份夹具对照，避免两边切词不同。
- 先确认两个宿主自带的 SQLite 都编进了 FTS5。

## 实现文件

- `packages/rx-adapter-electron/`、`packages/rx-adapter-tauri/`、`packages/rx-plugin-search/`

## References

- [US-703 PGlite 全文搜索](../future/US-703-pglite-full-text-search.md)
- [US-326 启用提交能力的库与全文搜索的组合验收](../collaboration/US-326-working-tree-search-index-acceptance.md)
